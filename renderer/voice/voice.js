'use strict';
/*
  The listening half of voice commands: mic -> offline speech engine (a worker) -> heard words -> VoiceCommands.parse.
  Audio never leaves this process and is never written down; only the last second is kept in memory, for hold-to-talk.

  Two recognizers share one model:
    wake   hears everything while the table is up; words count only after "rabbit"
    hold   fed only while a finger is held on the rabbit; no wake word needed

  A noisy table may never go quiet, so a command is not left waiting for silence: once the words after "rabbit" make a
  whole command and have not changed for SETTLE ms, it is taken.

  Voice.start(aliases) / Voice.stop()      Voice.hold(true|false)
  Voice.on = { state(s, detail), listen(on), partial(text), command(cmd, text), miss(text) }
  states: off, loading, ready, error
*/
(() => {
  const V = window.VoiceCommands;
  const RATE = 16000;
  const SETTLE = 650, WAKE_WINDOW = 6000, HOLD_TAIL = 350;
  const on = { state() {}, listen() {}, partial() {}, command() {}, miss() {} };
  let worker = null, ready = null, wanted = false, state = 'off', starting = null;
  let stream = null, audio = null, node = null;
  let aliases = [], wakeId = '', holdId = '', serial = 0;
  let recent = [];                                   // last second of audio, so holding does not clip the first word
  let listening = false, armedUntil = 0, wakeText = '', soFar = '', wakeSince = 0, flushing = false, windowTimer = 0;
  let holding = false, holdWords = [], holdReleased = false, holdTimer = 0;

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
        if (m.recognizerId === wakeId) heardWake(m);
        else if (m.recognizerId === holdId) heardHold(m);
      };
      send({ action: 'load', modelUrl: '../../assets/voice/model.tar.gz' });
    });
    ready.catch(() => { worker?.terminate(); worker = null; ready = null; });
    return ready;
  }

  function makeRecognizers() {
    for (const id of [wakeId, holdId]) if (id) send({ action: 'remove', recognizerId: id });
    const g = JSON.stringify(V.grammar(aliases));
    serial++; wakeId = 'wake' + serial; holdId = 'hold' + serial;
    for (const recognizerId of [wakeId, holdId]) {
      send({ action: 'create', recognizerId, sampleRate: RATE, grammar: g });
      send({ action: 'set', recognizerId, key: 'words', value: true });
    }
    reset();
  }
  function reset() {
    armedUntil = 0; wakeText = soFar = ''; flushing = false; holding = false; holdReleased = false; holdWords = [];
    clearTimeout(windowTimer); clearTimeout(holdTimer); setListening(false);
  }

  const feed = (recognizerId, data) => send({ action: 'audioChunk', recognizerId, data, sampleRate: RATE });
  function onAudio(block) {
    recent.push(block); if (recent.length > 8) recent.shift();
    if (holding || holdReleased) { feed(holdId, block); return; }
    feed(wakeId, block);
    settle();
  }
  const finish = id => send({ action: 'retrieveFinalResult', recognizerId: id });

  async function openMic() {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (!wanted) return closeMic();
    audio = new AudioContext({ sampleRate: RATE });
    await audio.audioWorklet.addModule('voice/mic-worklet.js');
    if (!wanted) return closeMic();
    node = new AudioWorkletNode(audio, 'mic-tap', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    node.port.onmessage = e => onAudio(e.data);
    audio.createMediaStreamSource(stream).connect(node);
    await audio.resume();
    stream.getAudioTracks()[0].onended = () => { if (wanted) { closeMic(); setState('error', 'The microphone was unplugged'); } };
  }
  function closeMic() {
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
      if (wakeText) { flushing = true; finish(wakeId); } else { armedUntil = 0; setListening(false); }
    }, WAKE_WINDOW);
  }
  function command(heard, needWake) {
    const r = V.hear(heard, aliases, needWake);
    if (r) { armedUntil = 0; clearTimeout(windowTimer); setListening(false); if (r.cmd.type !== 'cancel') on.command(r.cmd, r.words.join(' ')); }
    return !!r;
  }
  const readable = list => list.filter(w => w !== V.UNK && w !== V.WAKE).slice(0, 9).join(' ');
  function heardWake(m) {
    if (m.event === 'partialresult') {
      const text = m.result.partial;
      wakeText = text;
      const list = text.split(' ').filter(Boolean), after = V.afterWake(list) || (Date.now() < armedUntil ? list : null);
      if (!after) return;
      if (!listening) wake();
      // the command so far; its clock restarts whenever it changes, not when chatter after it does
      const r = V.lead(after, aliases), key = r ? r.words.join(' ') : '';
      if (key !== soFar) { soFar = key; wakeSince = Date.now(); }
      on.partial(r ? key : readable(after));
      return;
    }
    // a finished stretch of speech
    wakeText = soFar = '';
    const wasFlush = flushing; flushing = false;
    const heard = m.result.result || [], list = heard.map(w => w.word), after = V.afterWake(list);
    const armed = listening && Date.now() < armedUntil + 1500;
    if ((after || armed) && command(heard, !!after)) return;
    const words = after || (armed ? list : null);
    if (!words) { if (listening && Date.now() >= armedUntil) setListening(false); return; }
    const real = words.filter(w => w !== V.UNK);
    if (!words.length) { wake(); return; }                      // just "rabbit": keep listening for the rest
    if (!real.length && !wasFlush) return;                       // only chatter so far
    armedUntil = 0; clearTimeout(windowTimer); setListening(false);
    on.miss(readable(words));
  }
  // called with every block of audio: take a finished command without waiting for the room to go quiet
  function settle() {
    if (listening && !flushing && soFar && Date.now() - wakeSince >= SETTLE) { flushing = true; finish(wakeId); }
  }

  // ---------- hold to talk ----------
  function hold(down) {
    if (state !== 'ready') return false;
    if (down) {
      if (holding || holdReleased) return false;
      holding = true; holdWords = []; armedUntil = 0; clearTimeout(windowTimer);
      if (wakeText) { wakeText = soFar = ''; finish(wakeId); }
      recent.forEach(b => feed(holdId, b));
      setListening(true); on.partial('');
    } else if (holding) {
      holding = false; holdReleased = true;
      holdTimer = setTimeout(() => finish(holdId), HOLD_TAIL);   // the end of the last word
    }
    return true;
  }
  let holdPartial = '', holdDone = 0;
  function heardHold(m) {
    if (m.event === 'partialresult') {
      holdPartial = m.result.partial;
      on.partial(readable([...holdWords.map(w => w.word), ...holdPartial.split(' ')].filter(Boolean)));
      return;
    }
    holdWords.push(...(m.result.result || []));
    if (!holdReleased) return;
    clearTimeout(holdDone);
    const done = () => {
      const heard = holdWords;
      holdReleased = false; holdWords = [];
      if (command(heard, false)) return;
      setListening(false);
      on.miss(readable(heard.map(w => w.word)));
    };
    // a natural pause can end just before the release; give the real ending a moment to arrive
    if (V.hear(holdWords, aliases, false)) done(); else holdDone = setTimeout(done, 250);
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
        const why = e.name === 'NotFoundError' ? 'No microphone found' : e.name === 'NotAllowedError' ? 'Windows is blocking the microphone (Settings > Privacy > Microphone)'
          : e.name === 'NotReadableError' ? 'Another app is using the microphone' : 'Voice could not start: ' + e.message;
        wanted = false; setState('error', why);
      } finally { starting = null; if (!wanted && state === 'loading') setState('off'); }
    })();
    return starting;
  }
  function stop() {
    wanted = false; reset(); closeMic();
    if (state !== 'error') setState('off');
  }

  window.Voice = { start, stop, hold, on, get state() { return state; }, get listening() { return listening; } };
})();
