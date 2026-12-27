'use strict';
/*
  Voice commands: turns heard words into one command. No page, mic or game code in here, so it can be tested with node.

  VoiceCommands.aliases(names, known)      what each seat can be called -> [[['logan'], ['seat','one'], ...], ...]
  VoiceCommands.grammar(aliases)           the phrases the speech engine listens for
  VoiceCommands.parse(words, aliases)      -> { type, ... } or null.  Strict: an unknown word inside a command rejects it.
  VoiceCommands.soundAlike(word, vocab)    closest word the engine knows, for unusual names
*/
(root => {
  const WAKE = 'rabbit';
  const UNK = '[unk]';
  const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
    'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const say = n => n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '')
    : 'one hundred' + (n % 100 ? ' ' + say(n % 100) : '');

  // no "lose", "take", "hit"...: next to "loses" and "takes" they only split the engine's confidence in a noisy room
  const LOSE = ['loses', 'lost'], GAIN = ['gains', 'gained'], TAKE = ['takes', 'took'], GET = ['gets', 'got'];
  const HIT = ['hits'], DEAL = ['deals'];
  const EVERYONE = [['everyone'], ['everybody'], ['each', 'player']];
  const OTHERS = [['everyone', 'else'], ['everybody', 'else'], ['each', 'opponent']];   // everyone but the active player
  const DICE = [4, 6, 8, 10, 12, 20, 100];
  const PHRASES = {
    pass: ['pass turn', 'pass the turn', 'next turn', 'end turn', 'next player'],
    undo: ['undo', 'undo that'],
    pause: ['pause the game', 'pause the clock'],           // not the bare words: table chatter turns into them too easily
    resume: ['resume the game', 'resume the clock'],
    coin: ['flip a coin', 'coin flip'],
    cancel: ['never mind', 'cancel']
  };

  // "Guest 1" -> ['guest', 'one'],  "Mary-Kate" -> ['mary', 'kate']
  const words = s => String(s || '').toLowerCase().replace(/\d+/g, n => ' ' + (+n <= 199 ? say(+n) : '') + ' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter(Boolean);

  // ---------- names ----------
  // a rough spelling of how a word sounds
  const sound = w => w.replace(/'/g, '').replace(/ph/g, 'f').replace(/gh/g, 'g').replace(/wh/g, 'w').replace(/ck/g, 'k').replace(/sch|sh/g, 'S').replace(/tch|ch/g, 'C').replace(/th/g, 'T')
    .replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k').replace(/x/g, 'ks').replace(/z/g, 's').replace(/j|g(?=[eiy])/g, 'J')
    .replace(/ee|ea|ie|ey$|y$|y/g, 'i').replace(/ay|ai|ei|ae/g, 'e').replace(/oo|ou|ew/g, 'u').replace(/(.)\1+/g, '$1').replace(/(?<=.[^aeiou])e$/, '').replace(/(?<=[aeiou])h/, '');
  const vowel = c => 'aeiou'.includes(c);
  function distance(a, b, max) {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i]; let best = i;
      for (let j = 1; j <= b.length; j++) {
        const swap = a[i - 1] === b[j - 1] ? 0 : vowel(a[i - 1]) && vowel(b[j - 1]) ? 0.5 : 1.2;
        next[j] = Math.min(row[j - 1] + swap, row[j] + 1, next[j - 1] + 1);
        best = Math.min(best, next[j]);
      }
      if (best > max) return Infinity;
      row = next;
    }
    return row[b.length];
  }
  function soundAlike(word, vocab) {
    if (vocab.has(word)) return word;
    const key = sound(word);
    let best = null, score = Infinity;
    for (const w of vocab) {
      if (w.length < 3 || Math.abs(w.length - word.length) > 3) continue;
      const k = sound(w);
      let d = distance(key, k, Math.min(score, 3));
      if (d === Infinity) continue;
      d += Math.abs(w.length - word.length) * 0.1 + (k[0] === key[0] ? 0 : 0.5);
      if (d < score) { score = d; best = w; }
    }
    return score <= Math.max(1.2, key.length * 0.35) ? best : null;
  }

  // vocab: Set of words the engine knows. A name nobody can be called by still answers to "seat three" / "player three".
  function aliases(names, vocab) {
    const own = names.map(n => {
      const w = words(n.say || n.name);
      return w.length && w.every(x => vocab.has(x)) ? w : null;
    });
    const count = {};
    own.forEach(w => { if (w) count[w.join(' ')] = (count[w.join(' ')] || 0) + 1; });
    return own.map((w, i) => {
      const out = [['seat', say(i + 1)], ['player', say(i + 1)]];
      if (w && count[w.join(' ')] === 1 && w[0] !== WAKE) out.unshift(w);
      return out;
    });
  }

  // ---------- what the engine listens for ----------
  // It learns which word can follow which from these, so every pairing has to appear once; whole sentences are not needed.
  function grammar(al) {
    const out = new Set();
    const nums = Array.from({ length: 100 }, (_, i) => i);
    const who = [...al.flat(), ...EVERYONE, ...OTHERS].map(a => a.join(' '));
    const seats = al.flat().map(a => a.join(' '));
    for (const list of Object.values(PHRASES)) for (const p of list) { out.add(p); out.add(WAKE + ' ' + p); }
    for (const d of DICE) { out.add(`${WAKE} roll a d ${say(d)}`); out.add(`roll a d ${say(d)}`); }
    for (const w of who) {
      out.add(`${WAKE} ${w}`);
      for (const v of [...LOSE, ...GAIN, ...TAKE, ...GET]) out.add(`${w} ${v}`);
    }
    for (const s of seats) {
      for (const v of [...HIT, ...DEAL]) { out.add(`${s} ${v}`); }
      out.add(`${s} is at`); out.add(`${s} is the monarch`); out.add(`${s} is out`); out.add(`${s} concedes`); out.add(`${s} becomes the monarch`);
      out.add(`commander damage from ${s}`); out.add(`commander damage to ${s}`); out.add(`damage to ${s}`);
      for (const v of HIT) out.add(`${v} ${s} for`);
    }
    for (const i of nums) {
      const n = say(i);
      out.add(`is at ${n}`);
      if (i < 1 || i > 60) continue;                 // "for nine" plus chatter is otherwise heard as "for ninety"
      for (const v of [...LOSE, ...GAIN, ...TAKE, ...GET, ...DEAL]) out.add(`${v} ${n}`);
      out.add(`for ${n}`);
      out.add(`${n} life`); out.add(`${n} damage`); out.add(`${n} commander damage`); out.add(`${n} poison`);
    }
    out.add('poison counters'); out.add('poison counter'); out.add(WAKE); out.add(UNK);
    return [...out];
  }

  // ---------- parsing ----------
  function parse(input, al) {
    const t = (Array.isArray(input) ? input : String(input).split(/\s+/)).filter(Boolean);
    while (t.length && t[t.length - 1] === UNK) t.pop();       // chatter after the command is fine, inside it is not
    let p = 0;
    const eat = (...ws) => { if (ws.every((w, i) => t[p + i] === w)) { p += ws.length; return true; } return false; };
    const any = list => list.some(w => eat(w));
    const end = c => (p === t.length ? c : null);
    const text = t.join(' ');
    for (const [type, list] of Object.entries(PHRASES)) if (list.includes(text)) return { type };

    const num = () => {
      let n = 0, seen = false;
      if (t[p] === 'one' && t[p + 1] === 'hundred') { p += 2; n = 100; seen = true; }
      const tens = TENS.indexOf(t[p]);
      if (tens > 1) {
        p++; n += tens * 10; seen = true;
        const o = ONES.indexOf(t[p]);
        if (o > 0 && o < 10) { p++; n += o; }
      } else {
        const o = ONES.indexOf(t[p]);
        if (o >= 0) { p++; n += o; seen = true; }
      }
      return seen ? n : null;
    };
    const seat = () => {
      let best = -1, len = 0;
      al.forEach((list, i) => list.forEach(a => { if (a.length > len && a.every((w, k) => t[p + k] === w)) { best = i; len = a.length; } }));
      if (best < 0) return null;
      p += len; return best;
    };

    if (eat('roll', 'a', 'd')) { const n = num(); return DICE.includes(n) ? end({ type: 'dice', sides: n }) : null; }

    let who = null;
    if (OTHERS.some(a => eat(...a))) who = 'others';
    else if (EVERYONE.some(a => eat(...a))) who = 'all';
    else who = seat();
    if (who === null) return null;
    const one = typeof who === 'number';

    if (any(LOSE)) { const n = num(); if (!n) return null; eat('life'); return end({ type: 'life', who, n: -n }); }
    if (any(GAIN)) { const n = num(); if (!n) return null; eat('life'); return end({ type: 'life', who, n }); }
    if (any(TAKE) || any(GET)) {
      const n = num(); if (!n) return null;
      if (eat('poison')) { any(['counters', 'counter']); return end({ type: 'poison', who, n }); }
      if (eat('commander', 'damage')) {
        if (!one) return null;
        if (p === t.length) return { type: 'cmd', who, from: null, n };
        if (!eat('from')) return null;
        const from = seat();
        return from === null || from === who ? null : end({ type: 'cmd', who, from, n });
      }
      eat('damage');
      return end({ type: 'life', who, n: -n });
    }
    if (!one) return null;
    if (any(HIT)) {
      const to = seat(); if (to === null || !eat('for')) return null;
      const n = num(); if (!n) return null;
      eat('damage');
      return end({ type: 'life', who: to, n: -n });
    }
    if (any(DEAL)) {
      const n = num(); if (!n) return null;
      const cmd = eat('commander');
      if (!eat('damage', 'to')) return null;
      const to = seat(); if (to === null || to === who) return null;
      return end(cmd ? { type: 'cmd', who: to, from: who, n } : { type: 'life', who: to, n: -n });
    }
    if (eat('is', 'at')) { const n = num(); return n === null ? null : (eat('life'), end({ type: 'set', who, n })); }
    if (eat('is', 'the', 'monarch') || eat('becomes', 'the', 'monarch')) return end({ type: 'monarch', who });
    if (eat('is', 'out') || eat('concedes')) return end({ type: 'out', who });
    return null;
  }

  // the words after the last "rabbit", or null if it was not said
  const afterWake = list => { const i = list.lastIndexOf(WAKE); return i < 0 ? null : list.slice(i + 1); };

  // People keep talking after (and around) a command, and that chatter gets squeezed into the nearest known words.  So take
  // the longest command the words START with and ignore the rest, unless the next word would have changed its meaning.
  const CHANGES = new Set(['commander', 'poison', 'from', 'hundred']);
  function lead(list, al) {
    let i = 0;
    while (list[i] === UNK && i < 2) i++;
    const l = list.slice(i);
    for (let n = l.length; n > 0; n--) {
      const c = parse(l.slice(0, n), al);
      if (c && i && c.who === undefined) return null;    // "...rabbit. Can we undo that" is not a command
      if (c) return CHANGES.has(l[n]) ? null : { cmd: c, words: l.slice(0, n).filter(w => w !== UNK) };
    }
    return null;
  }
  // From the engine's words with confidences [{ word, conf }] to { cmd, words } or null.  A doubtful word counts as unknown.
  // "gains" and "gained" share the engine's belief between them but mean the same, so those need only half of it.
  const SURE = 0.7, SURE_ALONE = 0.9, SURE_VERB = 0.4;
  const VERBS = new Set([...LOSE, ...GAIN, ...TAKE, ...GET]);
  function hear(heard, al, needWake) {
    const list = heard.map(w => (w.conf >= (VERBS.has(w.word) ? SURE_VERB : SURE) ? w.word : UNK));
    const starts = needWake ? [] : [0, 1, 2, 3];      // without the wake word (holding), a clipped word or two may come first
    list.forEach((w, i) => { if (w === WAKE) starts.push(i + 1); });
    for (const s of starts) {
      const r = lead(list.slice(s), al);
      if (!r) continue;
      // "the rabbit on the..." sounds exactly like "rabbit, undo": straight after the wake word it has to be "undo that"
      if (needWake && r.words.length === 1 && r.cmd.type === 'undo') continue;
      if (r.words.length === 1 && heard.find((w, i) => i >= s && w.word === r.words[0]).conf < SURE_ALONE) continue;
      return r;
    }
    return null;
  }

  const api = { WAKE, UNK, words, say, aliases, grammar, parse, lead, hear, afterWake, soundAlike };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VoiceCommands = api;
})(typeof window !== 'undefined' ? window : globalThis);
