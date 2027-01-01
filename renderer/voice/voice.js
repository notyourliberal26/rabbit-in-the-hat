'use strict';
/*
  The listening half of voice commands: mic -> offline speech engine (a worker) -> heard words -> VoiceCommands.parse.
  Audio never leaves this process and is never written down; only the last second is kept in memory, for hold-to-talk.

  Two listening modes share one model, and each runs a pair of recognizers on the same audio: [0] knows every phrasing,
  [1] only the plain core ones, which holds up better in a noisy room.  VoiceCommands.hearBoth picks between them.
    wake   hears everything while the table is up; words count only after "rabbit" or "robot"
    hold   fed only while a finger is held on the rabbit; no wake word needed

  A noisy table may never go quiet, so a command is not left waiting for silence: once the words after "rabbit" make a
  whole command and have not changed for SETTLE ms, it is taken.

  Voice.start(aliases) / Voice.stop()      Voice.hold(true|false)
  Voice.mics() -> [{ id, label }]          Voice.useMic({ id, label } | null)   null = the Windows default
  Voice.openMic(mic) -> { stream, used, missing }   also used by the level bar on the microphone screen
  Voice.on = { note(text), state(s, detail), listen(on), partial(text), command(cmd, text), miss(text) }
  states: off, loading, ready, error
*/
(() => {
  const V = window.VoiceCommands;
  const RATE = 16000;
  const SETTLE = 650, SETTLE_OPEN = 1300, SETTLE_CORE = 400, WAKE_WINDOW = 6000, HOLD_TAIL = 350;
  const on = { note() {}, state() {}, listen() {}, partial() {}, command() {}, miss() {} };
  let worker = null, ready = null, wanted = false, state = 'off', starting = null;
  let stream = null, audio = null, node = null;
  let aliases = [], wakeIds = [], holdIds = [], serial = 0;
  let recent = [];                                   // last second of audio, so holding does not clip the first word
  let listening = false, armedUntil = 0, windowTimer = 0;
  const blank = () => ({ text: '', key: '', open: false, since: 0 });
  let live = [blank(), blank()];                     // what each of the pair makes of the speech so far
  let finals = null, finalTimer = 0;                 // [words, words] while collecting the finished result of both
  let holding = false, holdReleased = false, holdWords = [[], []], holdLive = ['', ''], holdReplies = 0, holdTimer = 0, holdDone = 0;

  const setState = (s, detail) => { state = s; on.state(s, detail); };
  const setListening = v => { if (v !== listening) { listening = v; on.listen(v); } };
  const send = m => worker.postMessage(m);

  function loadEngine() {
    if (ready) return ready;
    ready = new Promise((res, rej) => {
      worker = new Worker('voice/engine.js');
      worker.onerror = e => rej(new Error(e.message || 'the speech engine did not start'));
      worker.onmessage = ({ data: m }) => {
        if (!m) return;
        if (m.event === 'load') return res();
        if (m.event === 'error') { console.warn('voice:', m.error); return rej(new Error(m.error)); }
        const w = wakeIds.indexOf(m.recognizerId), h = holdIds.indexOf(m.recognizerId);
        if (w >= 0) heardWake(m, w); else if (h >= 0) heardHold(m, h);
      };
      send({ action: 'load', modelUrl: '../../assets/voice/model.tar.gz' });
    });
    ready.catch(() => { worker?.terminate(); worker = null; ready = null; });
    return ready;
  }

  function makeRecognizers() {
    for (const recognizerId of [...wakeIds, ...holdIds]) send({ action: 'remove', recognizerId });
    const grammars = [V.grammar(aliases), V.grammar(aliases, true)].map(g => JSON.stringify(g));
    serial++;
    wakeIds = ['wake' + serial, 'wakecore' + serial]; holdIds = ['hold' + serial, 'holdcore' + serial];
    for (const ids of [wakeIds, holdIds]) ids.forEach((recognizerId, i) => {
      send({ action: 'create', recognizerId, sampleRate: RATE, grammar: grammars[i] });
      send({ action: 'set', recognizerId, key: 'words', value: true });
    });
    reset();
  }
  function reset() {
    armedUntil = 0; live = [blank(), blank()]; finals = null; holding = false; holdReleased = false; holdWords = [[], []];
    clearTimeout(finalTimer); clearTimeout(holdDone);
    clearTimeout(windowTimer); clearTimeout(holdTimer); setListening(false);
  }

  const feed = (ids, data) => ids.forEach(recognizerId => send({ action: 'audioChunk', recognizerId, data, sampleRate: RATE }));
  function onAudio(block) {
    recent.push(block); if (recent.length > 8) recent.shift();
    if (holding || holdReleased) { feed(holdIds, block); return; }
    feed(wakeIds, block);
    settle();
  }
  const finish = ids => ids.forEach(recognizerId => send({ action: 'retrieveFinalResult', recognizerId }));

  // ---------- which microphone ----------
  let chosen = null, usedId = '', turn = 0;
  const bare = s => s.replace(/^(Default|Communications) - /, '');
  async function inputs() {
    return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'communications').map(d => ({ id: d.deviceId, label: bare(d.label) }));
  }
  const mics = async () => (await inputs()).filter(d => d.id !== 'default');
  // the id can change when a mic moves to another USB port, the name does not
  const find = (list, mic) => mic && (list.find(d => d.id === mic.id) || list.find(d => d.label && d.label === mic.label));
  async function openStream(mic) {
    const found = find(await mics(), mic);
    const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    if (found) audio.deviceId = { exact: found.id };
    const s = await navigator.mediaDevices.getUserMedia({ audio });
    return { stream: s, used: bare(s.getAudioTracks()[0].label), missing: !!mic && !found, id: found?.id || '' };
  }
  async function openMic() {
    const mine = ++turn, stale = () => !wanted || mine !== turn;
    const got = await openStream(chosen);
    if (stale()) return got.stream.getTracks().forEach(t => t.stop());
    stream = got.stream; usedId = got.id;
    if (got.missing) on.note(`${chosen.label} is not connected. Using ${got.used || 'the Windows default'}`);
    const ctx = audio = new AudioContext({ sampleRate: RATE });
    await ctx.audioWorklet.addModule('voice/mic-worklet.js');
    if (stale()) return;
    node = new AudioWorkletNode(ctx, 'mic-tap', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    node.port.onmessage = e => onAudio(e.data);
    ctx.createMediaStreamSource(stream).connect(node);
    await ctx.resume();
    if (stale()) return;
    stream.getAudioTracks()[0].onended = () => { if (wanted) reopen('The microphone was unplugged'); };      // carry on with the default one
  }
  async function reopen(problem) {
    reset(); closeMic();
    const mine = turn;
    try { await openMic(); if (wanted && mine + 1 === turn && state !== 'ready') setState('ready'); } catch (e) {
      if (mine + 1 !== turn) return;
      closeMic(); wanted = false; setState('error', problem || whyNot(e));
    }
  }
  async function useMic(mic) {
    chosen = mic;
    if (state === 'ready') await reopen();
    else if (starting) { await starting; if (state === 'ready') await reopen(); }
  }
  // the chosen mic was plugged back in
  navigator.mediaDevices.addEventListener('devicechange', async () => {
    if (state !== 'ready' || !chosen || usedId) return;
    if (find(await mics(), chosen) && state === 'ready' && !usedId) { await reopen(); if (usedId) on.note(`Using ${chosen.label} again`); }
  });
  const whyNot = e => e.name === 'NotFoundError' ? 'No microphone found' : e.name === 'NotAllowedError' ? 'Windows is blocking the microphone (Settings > Privacy > Microphone)'
    : e.name === 'NotReadableError' ? 'Another app is using the microphone' : 'Voice could not start: ' + e.message;
  function closeMic() {
    turn++;
    if (node) node.port.onmessage = null;
    stream?.getTracks().forEach(t => { t.onended = null; t.stop(); });
    audio?.close().catch(() => {});
    stream = audio = node = null; recent = [];
  }

  // ---------- wake word ----------

  function wake() {
    setListening(true);
    armedUntil = Date.now() + WAKE_WINDOW;
    clearTimeout(windowTimer);
    windowTimer = setTimeout(() => {   // said "rabbit" and then nothing that makes sense
      if (!listening || holding) return;
      if (live.some(x => x.text)) collect(); else { armedUntil = 0; setListening(false); }
    }, WAKE_WINDOW);
  }
  function command(pair, needWake) {
    const r = V.hearBoth(pair[0], pair[1], aliases, needWake);
    if (r) { armedUntil = 0; clearTimeout(windowTimer); setListening(false); if (r.cmd.type !== 'cancel') on.command(r.cmd, r.words.join(' ')); }
    return !!r;
  }
  const readable = list => list.filter(w => w !== V.UNK && !V.isWake(w)).slice(0, 9).join(' ');
  const armed = () => listening && Date.now() < armedUntil + 1500;

  function heardWake(m, k) {
    if (m.event === 'partialresult') {
      const x = live[k]; x.text = m.result.partial;
      const list = x.text.split(' ').filter(Boolean), after = V.afterWake(list) || (Date.now() < armedUntil ? list : null);
      if (!after) return;
      if (!listening) wake();
      // the command so far; its clock restarts whenever it changes, not when chatter after it does
      const r = V.lead(after, aliases), key = r ? r.words.join(' ') : '';
      if (key !== x.key) { x.key = key; x.since = Date.now(); }
      x.open = !!r?.open;                                        // "minus five..." may still be followed by a name
      if (k === 0 || !live[0].text) on.partial(r ? key : readable(after));
      return;
    }
    // a finished stretch of speech
    const heard = m.result.result || [];
    live[k] = blank();
    if (!finals) {
      if (!V.afterWake(heard.map(w => w.word)) && !(armed() && heard.length)) {
        if (listening && Date.now() >= armedUntil) setListening(false);
        return;
      }
      collect([wakeIds[1 - k]]);                                  // the other one is given the same ending
    }
    finals[k] = [...(finals[k] || []), ...heard];
    if (finals[0] && finals[1]) decide();
  }
  // ask for the finished words now, and act once both have answered
  function collect(ids = wakeIds) {
    finals = [null, null]; finish(ids);
    clearTimeout(finalTimer); finalTimer = setTimeout(decide, 1500);
  }
  function decide() {
    if (!finals) return;
    const pair = finals.map(x => x || []); finals = null; clearTimeout(finalTimer);
    const lists = pair.map(x => x.map(w => w.word)), after = lists.map(V.afterWake), woke = after[0] || after[1];
    if (command(pair, !!woke)) return;
    const words = woke || lists[0];
    if (woke && !after.some(a => a?.length)) { wake(); return; }  // just "rabbit": keep listening for the rest
    if (!words.some(w => w !== V.UNK) && Date.now() < armedUntil) return;      // only chatter so far
    armedUntil = 0; clearTimeout(windowTimer); setListening(false);
    on.miss(readable(words));
  }
  // called with every block of audio: take a finished command without waiting for the room to go quiet
  function settle() {
    if (!listening || finals) return;
    const now = Date.now();
    if (live.some((x, k) => x.key && now - x.since >= (x.open ? SETTLE_OPEN : SETTLE) + (k ? SETTLE_CORE : 0))) collect();
  }

  // ---------- hold to talk ----------
  function hold(down) {
    if (state !== 'ready') return false;
    if (down) {
      if (holding || holdReleased) return false;
      holding = true; holdWords = [[], []]; holdLive = ['', '']; holdReplies = 0; armedUntil = 0; clearTimeout(windowTimer);
      if (live.some(x => x.text)) { live = [blank(), blank()]; finish(wakeIds); }
      finals = null; clearTimeout(finalTimer);
      recent.forEach(b => feed(holdIds, b));
      setListening(true); on.partial('');
    } else if (holding) {
      holding = false; holdReleased = true;
      holdTimer = setTimeout(() => { holdReplies = 0; finish(holdIds); }, HOLD_TAIL);   // the end of the last word
    }
    return true;
  }
  function heardHold(m, k) {
    if (m.event === 'partialresult') {
      holdLive[k] = m.result.partial;
      if (k === 0) on.partial(readable([...holdWords[0].map(w => w.word), ...holdLive[0].split(' ')].filter(Boolean)));
      return;
    }
    holdWords[k].push(...(m.result.result || []));
    if (!holdReleased) return;
    holdReplies++;
    clearTimeout(holdDone);
    const done = () => {
      const pair = holdWords;
      holdReleased = false; holdWords = [[], []];
      if (command(pair, false)) return;
      setListening(false);
      on.miss(readable(pair[0].map(w => w.word)));
    };
    // a natural pause can end just before the release; give the real ending a moment to arrive
    if (holdReplies >= 2 && V.hearBoth(holdWords[0], holdWords[1], aliases, false)) done(); else holdDone = setTimeout(done, holdReplies >= 2 ? 250 : 800);
  }

  // ---------- on / off ----------
  async function start(al) {
    const same = JSON.stringify(al) === JSON.stringify(aliases);
    aliases = al; wanted = true;
    if (state === 'ready') { if (!same) makeRecognizers(); return; }
    if (starting) return starting;
    setState('loading');
    starting = (async () => {
      try {
        await loadEngine();
        if (!wanted) return;
        makeRecognizers();
        await openMic();
        if (wanted) setState('ready');
      } catch (e) {
        closeMic();
        wanted = false; setState('error', whyNot(e));
      } finally { starting = null; if (!wanted && state === 'loading') setState('off'); }
    })();
    return starting;
  }
  function stop() {
    wanted = false; reset(); closeMic();
    if (state !== 'error') setState('off');
  }

  window.Voice = { start, stop, hold, on, mics, useMic, openMic: openStream, whyNot, get state() { return state; }, get listening() { return listening; } };
})();
