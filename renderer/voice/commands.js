'use strict';
/*
  Voice commands: turns heard words into one command. No page, mic or game code in here, so it can be tested with node.

  VoiceCommands.aliases(names, known)      what each seat can be called -> [[['logan'], ['seat','one'], ...], ...]
  VoiceCommands.grammar(aliases)           the phrases the speech engine listens for
  VoiceCommands.parse(words, aliases)      -> { type, ... } or null.  Strict: an unknown word inside a command rejects it.
  To add a way of saying something, add a line to PATTERNS: the grammar and the parser are both made from it.
  VoiceCommands.soundAlike(word, vocab)    closest word the engine knows, for unusual names
*/
(root => {
  const WAKES = ['rabbit', 'robot'];
  const isWake = w => WAKES.includes(w);
  const UNK = '[unk]';
  const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
    'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const say = n => n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '')
    : 'one hundred' + (n % 100 ? ' ' + say(n % 100) : '');

  const EVERYONE = ['everyone', 'everybody', 'each player', 'every player', 'all players', 'the table', 'the whole table'];
  const OTHERS = ['everyone else', 'everybody else', 'each opponent', 'every opponent', 'all opponents', 'all my opponents', 'my opponents',
    'each other player', 'every other player', 'all other players', 'the opponents', 'the other players'];      // all but the active player
  const BUT = ['everyone but', 'everybody but', 'everyone except', 'everybody except'];
  const ME = ['i', 'me', "i'm"];                            // nobody knows who is talking, so the table asks
  const DICE = [4, 6, 8, 10, 12, 20, 100];
  const SKIP = new Set(['please', 'just', 'now', 'then', 'also']);      // said in passing, never changes the meaning

  // ---------- the ways to say things ----------
  // (a|b) one of these   [a] optional   {who} player(s)   {by} the other player   {n} amount   {m} amount, or "a" = 1   {t} life total
  const LIFE = '[life|damage|points|life points|points of life|points of damage]';
  const LOSE = "(loses|lose|lost|losing|is losing|takes|take|took|taking|is taking|suffers|suffered|pays|pay|paid|drops|dropped|drops by|minus|down|is down|down by|is down by|goes down|goes down by|went down|went down by|hit for|is hit for|gets hit for|got hit for|was hit for)";
  const GAIN = '(gains|gain|gained|gaining|is gaining|heals|heal|healed|heals for|healed for|recovers|plus|up|is up|up by|is up by|goes up|goes up by|went up|went up by)';
  const HIT = '(hits|hit|attacks|attack|attacked|swings at|swing at|smacks|smacked|damages)';
  const GET = '(gets|get|got|takes|take|took|gains|gain|gained|receives)';
  const SPEND = '(loses|lose|lost|pays|pay|paid|spends|spend|spent|uses|used|removes)';
  const CMDR = '(commander|general)';
  const CDMG = '(commander|general|commander damage|general damage)';
  const kinds = { poison: '(poison|infect|toxic) [counter|counters]', energy: 'energy [counter|counters]', exp: 'experience [counter|counters]' };
  const PATTERNS = [
    // commander damage
    ['cmd', `{who} (takes|take|took|taking|gets|get|got|loses|lose|lost|suffers|is hit for|gets hit for|got hit for) {n} ${CDMG} [from {by}]`],
    ['cmd', `{who} (takes|take|took|taking|gets|got|loses|lost) {n} [damage|${CDMG}] from {by} [is] ${CMDR}`],
    ['cmd', `{by} [is] ${CMDR} ${HIT} {who} for {n} [damage|${CDMG}]`],
    ['cmd', `{by} [is] ${CMDR} (deals|deal|dealt|does|did) {n} [damage|${CDMG}] to {who}`],
    ['cmd', `{by} ${HIT} {who} for {n} ${CDMG}`],
    ['cmd', `{by} ${HIT} {who} with [his|her|their|the] ${CMDR} for {n} [damage]`],
    ['cmd', `{by} (deals|deal|dealt|does|did) {n} ${CDMG} to {who}`],
    ['cmd', `[add|put|deal] {n} ${CDMG} (to|on) {who} [from {by}]`],
    ['cmd', `[add] {n} ${CDMG} from {by} (to|on) {who}`],
    // counters
    ...Object.entries(kinds).flatMap(([type, k]) => [
      [type, `{who} ${GET} {m} ${k}`],
      [type, `{who} ${SPEND} {m} ${k}`, { sign: -1 }],
      [type, `{who} (has|is at) {t} ${k}`, { set: true }],
      [type, `give {who} {m} ${k}`],
      [type, `[add|put|plus] {m} ${k} (to|on|for) {who}`],
      [type, `(remove|take|minus) {m} ${k} (from|off) {who}`, { sign: -1 }]]),
    ['poison', 'poison {who} for {n}'],
    // life down
    ['life', `{who} ${LOSE} {n} ${LIFE} [from {by}]`, { sign: -1 }],
    ['life', `{who} (gets|get|got) {n} (damage|points of damage)`, { sign: -1 }],
    ['life', `{who} (loses|lose|lost|pays|paid|takes|took) a (life|damage|point of damage)`, { n: -1 }],
    ['life', `{who} {n} damage`, { sign: -1 }],
    ['life', `{by} ${HIT} {who} for {n} ${LIFE}`, { sign: -1 }],
    ['life', `{by} (deals|deal|dealt|does|did) {n} [damage|points of damage] to {who}`, { sign: -1 }],
    ['life', `(hit|hits|attack|smack|damage) {who} for {n} ${LIFE}`, { sign: -1 }],
    ['life', `[add|deal|deals|do|put] {n} (damage|points of damage) (to|on|for) {who}`, { sign: -1 }],
    ['life', `(deal|deals|do) {n} to {who}`, { sign: -1 }],
    ['life', `(take|took|lose|lost) {n} damage [from {by}]`, { sign: -1 }],
    ['life', `(minus|subtract|remove|take|take away|lose|down) {n} [life|points] (from|off|for|on|to) {who}`, { sign: -1 }],
    ['life', `(minus|down) {n} {who}`, { sign: -1 }],
    ['life', `(minus|subtract|remove|take|take away|lose|loses|lost|down) {n} ${LIFE}`, { sign: -1 }],
    ['life', `{n} damage`, { sign: -1 }],
    ['drain', `{by} (drains|drain|drained) {who} for {n} ${LIFE}`],
    // life up
    ['life', `{who} ${GAIN} {n} [life|points|life points|points of life]`],
    ['life', `{who} (gets|get|got|gets back) {n} (life|life points|points of life)`],
    ['life', `{who} (gains|gain|gained|gets) a life`, { n: 1 }],
    ['life', `(plus|add|gain|heal|up) {n} [life|points] (to|for) {who}`],
    ['life', `(plus|up) {n} {who}`],
    ['life', `give {who} {n} [life|points of life]`],
    ['life', `heal {who} [for|by] {n} [life]`],
    ['life', `(plus|add|gain|gains|gained|heal|up) {n} [life|points|life points]`],
    // life total
    ['set', `{who} (is at|at|is on|is down to|is up to|down to|up to|goes to|goes down to|goes up to|goes back to|went to|went down to|went up to|drops to|dropped to|falls to|has|sits at|is sitting at|should be at|should be|should have) {t} [life]`],
    ['set', `{who} [is] life [total] (is|is at|goes to|should be|to) {t}`],
    ['set', `(set|put|change|make) {who} [life|life total] (to|at|back to|back at|down to|up to) {t} [life]`],
    ['set', `(set|make) {who} {t}`],
    // the rest
    ['monarch', `{who} (is|becomes|became|gets|takes|took|steals|stole|has) [the] (monarch|crown)`],
    ['monarch', `(make|give) {who} [the] (monarch|crown)`],
    ['out', `{who} (is out|is dead|dies|died|concedes|conceded|scoops|scooped|is eliminated|is knocked out|loses the game|lost the game|is out of the game)`],
    ['out', `(knock out|eliminate|kill) {who}`],
    ['pass', "(pass|pass turn|pass the turn|pass my turn|pass it|i pass|i pass the turn|next|next turn|next player|next player's turn|go to the next player|go to next turn|end turn|end the turn|end my turn|i end my turn|turn over|my turn is over|i'm done|i am done|done with my turn|your turn|your go|move on)"],
    ['undo', "(undo|undo that|undo it|undo the last one|take that back|take it back|go back|scratch that|oops|whoops|revert that|that's wrong|that was wrong|that's not right|not that)"],
    ['pause', '(pause the game|pause game|pause the clock|pause the timer|stop the clock|stop the timer|freeze the clock|hold the clock)'],   // not bare "pause": chatter turns into it too easily
    ['resume', '(resume the game|resume game|resume the clock|continue the game|continue the clock|start the clock|start the clock again|start the timer|restart the clock)'],
    ['coin', '(flip a coin|flip the coin|flip coin|coin flip|toss a coin|coin toss|heads or tails)'],
    ['dice', `(roll|roll a|throw a) d {t}`],
    ['dice', `roll a {t} sided (die|dice)`],
    ['dice', '(roll a die|roll a dice|roll the dice|roll the die|roll dice)', { sides: 20 }],
    ['cancel', '(never mind|cancel|cancel that|forget it|stop listening)']
  ].map(([type, text, extra = {}]) => ({ type, seq: compile(text), extra }));

  // The more words the engine knows, the more ways chatter can be mistaken for them.  So a second recognizer listens for only
  // these, the plainest way to say each thing; it still hears them in a noisy room when the full one is lost.
  const CORE = [
    '{who} (loses|lost|gains|gained|takes|took|minus|plus) {n} [life|damage]',
    '{by} hits {who} for {n}',
    '{who} (takes|took) {n} commander damage from {by}',
    '{by} deals {n} [commander] damage to {who}',
    '{n} damage to {who}',
    '{who} gets {n} poison [counters]',
    '{who} is at {t}', '{who} is the monarch', '{who} is out',
    '(pass turn|pass the turn|next turn|end turn|next player|undo that|take that back|never mind)'
  ].map(compile);

  // pattern text -> nested arrays: 'word' | { slot } | { any: [seq], opt }
  function compile(text) {
    const tok = text.match(/\{\w+\}|[()[\]|]|[a-z']+/g);
    let i = 0;
    const seq = () => {
      const out = [];
      while (i < tok.length && !'|)]'.includes(tok[i])) {
        const x = tok[i++];
        if (x === '(' || x === '[') {
          const any = [seq()];
          while (tok[i] === '|') { i++; any.push(seq()); }
          i++;
          out.push({ any, opt: x === '[' });
        } else out.push(x[0] === '{' ? { slot: x.slice(1, -1) } : x);
      }
      return out;
    };
    return seq();
  }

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
      if (w && count[w.join(' ')] === 1 && !isWake(w[0])) out.unshift(w);
      return out;
    });
  }

  // ---------- what the engine listens for ----------
  // It only learns which word can follow which, so this lists every such pair the patterns allow.
  const MAX_CHANGE = 60;                       // "for nine" plus chatter is otherwise heard as "for ninety"
  function grammar(al, core = false) {
    const out = new Set(), sp = a => a.join(' ');
    const add = (prev, w) => { for (const p of prev) out.add(p ? p + ' ' + w : w); };
    const lastOf = list => new Set(list.map(x => x.split(' ').pop()));
    const seats = al.flat().map(sp);
    const group = core ? ['everyone', 'everybody', 'each player', 'everyone else', 'everybody else', 'each opponent'] : [...EVERYONE, ...OTHERS];
    const but = core ? [] : BUT, me = core ? [] : ME;
    const firstNum = max => [...ONES, ...TENS.filter((t, i) => t && i * 10 <= max)];
    for (const x of [...seats, ...group]) out.add(x);
    for (const t of TENS.filter(Boolean)) for (const o of ONES.slice(1, 10)) out.add(`${t} ${o}`);
    for (const x of ['one hundred', 'a hundred']) { out.add(x); for (const w of firstNum(99)) out.add(`hundred ${w}`); }
    for (const b of but) for (const s of seats) out.add(`${b} ${s}`);
    if (!core) for (const a of lastOf(seats)) for (const b of seats) if (!b.endsWith(' ' + a)) out.add(`${a} and ${b}`);
    const slot = (name, prev) => {
      if (name === 'who' || name === 'by') {
        const list = name === 'by' ? seats : [...seats, ...group, ...me, ...but];
        for (const x of list) add(prev, x);
        return lastOf(name === 'by' ? seats : [...seats, ...group, ...me]);
      }
      const nums = firstNum(name === 't' ? 99 : MAX_CHANGE);
      for (const x of nums) add(prev, x);
      if (name === 'm') for (const x of ['a', 'an', 'another']) add(prev, x);
      return new Set([...nums, ...(name === 't' ? ['hundred'] : []), ...(name === 'm' ? ['a', 'an', 'another'] : [])]);
    };
    const walk = (seq, prev) => {
      for (const el of seq) {
        if (typeof el === 'string') { add(prev, el); prev = new Set([el]); }
        else if (el.slot) prev = slot(el.slot, prev);
        else {
          const next = new Set(el.opt ? prev : []);
          for (const a of el.any) for (const w of walk(a, prev)) next.add(w);
          prev = next;
        }
      }
      return prev;
    };
    for (const p of core ? CORE : PATTERNS.map(x => x.seq)) for (const w of walk(p, new Set(['', ...WAKES]))) out.add(w);
    if (!core) for (const w of lastOf(seats)) { out.add(`${w} just`); out.add(`${w} now`); }
    if (!core) for (const x of ['is now', 'now at', 'now has', 'just lost', 'just gained', 'just took', 'turn please', 'that please', 'life please', 'damage please', 'life and', 'damage and']) out.add(x);
    for (const w of WAKES) { out.add(w); out.add(w + 's'); if (!core) out.add('hey ' + w); }        // "rabbits" so that it is not taken for the wake word
    out.add(UNK);
    return [...out];
  }

  // ---------- parsing ----------
  const startsWith = (t, p, ws) => ws.every((w, k) => t[p + k] === w);
  const PHR = list => list.map(x => x.split(' '));
  const [everyone, others, but, me] = [EVERYONE, OTHERS, BUT, ME].map(PHR);
  // every way to read a player (or players) at p -> [[value, next position]], longest first
  function players(t, p, al, many) {
    const out = [];
    const seat = q => {
      const r = [];
      al.forEach((list, i) => list.forEach(a => { if (startsWith(t, q, a)) r.push([i, q + a.length]); }));
      return r.sort((a, b) => b[1] - a[1]);
    };
    if (many) {
      for (const x of others) if (startsWith(t, p, x)) out.push(['others', p + x.length]);
      for (const x of everyone) if (startsWith(t, p, x)) out.push(['all', p + x.length]);
      for (const x of me) if (startsWith(t, p, x)) out.push([null, p + x.length]);
      for (const x of but) if (startsWith(t, p, x)) for (const [i, q] of seat(p + x.length)) out.push([al.map((_, k) => k).filter(k => k !== i), q]);
    }
    for (const [i, q] of seat(p)) {
      if (many) {
        const list = [i]; let e = q;
        while (true) {
          const nx = t[e] === 'and' ? seat(e + 1)[0] : null;
          if (!nx || list.includes(nx[0])) break;
          list.push(nx[0]); e = nx[1];
          out.push([[...list], e]);
        }
      }
      out.push([i, q]);
    }
    return out.sort((a, b) => b[1] - a[1]);
  }
  function number(t, p) {
    const small = q => {
      const tens = TENS.indexOf(t[q]), o = ONES.indexOf(t[q + 1]);
      if (t[q] && tens > 1) return o > 0 && o < 10 ? [tens * 10 + o, q + 2] : [tens * 10, q + 1];
      const x = ONES.indexOf(t[q]);
      return x >= 0 ? [x, q + 1] : null;
    };
    if ((t[p] === 'one' || t[p] === 'a') && t[p + 1] === 'hundred') {
      const r = small(t[p + 2] === 'and' ? p + 3 : p + 2);
      return r ? [100 + r[0], r[1]] : [100, p + 2];
    }
    if (t[p] === 'one' && TENS.indexOf(t[p + 1]) > 1) { const r = small(p + 1); return [100 + r[0], r[1]]; }      // "one twenty"
    return small(p);
  }
  // walks a pattern; calls done(env, position) for every way it fits and stops at the first that returns something
  function fit(seq, i, t, p, env, al, done) {
    if (i === seq.length) return done(env, p);
    const el = seq[i], go = (q, e = env) => fit(seq, i + 1, t, q, e, al, done);
    if (typeof el === 'string') return t[p] === el ? go(p + 1) : null;
    if (el.any) {
      for (const a of el.any) { const r = fit(a, 0, t, p, env, al, (e, q) => go(q, e)); if (r) return r; }
      return el.opt ? go(p) : null;
    }
    if (el.slot === 'who' || el.slot === 'by') {
      for (const [v, q] of players(t, p, al, el.slot === 'who')) { const r = go(q, { ...env, [el.slot]: v }); if (r) return r; }
      return null;
    }
    if (el.slot === 'm' && ['a', 'an', 'another'].includes(t[p]) && t[p + 1] !== 'hundred') return go(p + 1, { ...env, n: 1 });
    const n = number(t, p);
    return n && (n[0] > 0 || el.slot === 't') ? go(n[1], { ...env, n: n[0] }) : null;
  }
  // who: a seat index, [indexes], 'all', 'others', or null when it has to be asked
  function build({ type, extra }, env) {
    const { who, by } = env, n = extra.n ?? env.n;
    if (type === 'dice') { const sides = extra.sides || n; return DICE.includes(sides) ? { type, sides } : null; }
    if (['pass', 'undo', 'pause', 'resume', 'coin', 'cancel'].includes(type)) return { type };
    if (by !== undefined && (by === who || Array.isArray(who) && who.includes(by))) return null;
    const to = who === undefined ? null : who;
    if (type === 'monarch' || type === 'out') return typeof to === 'number' ? { type, who: to } : null;
    if (type === 'set') return { type, who: to, n };
    if (type === 'drain') return { type, who: to, from: by, n };
    if (type === 'cmd') return to === null && by === undefined || to !== null && typeof to !== 'number' ? null : { type, who: to, from: by ?? null, n };
    if (extra.set) return { type, who: to, n, set: true };
    return { type, who: to, n: n * (extra.sign || 1) };
  }
  function parse(input, al) {
    const t = (Array.isArray(input) ? input : String(input).split(/\s+/)).filter(w => w && !SKIP.has(w));
    while (t.length && t[t.length - 1] === UNK) t.pop();       // chatter after the command is fine, inside it is not
    if (!t.length) return null;
    for (const p of PATTERNS) {
      const r = fit(p.seq, 0, t, 0, {}, al, (env, q) => (q === t.length ? build(p, env) : null));
      if (r) return r;
    }
    return null;
  }

  // the words after the last wake word, or null if it was not said
  const afterWake = list => { const i = list.findLastIndex(isWake); return i < 0 ? null : list.slice(i + 1); };

  // People keep talking after (and around) a command, and that chatter gets squeezed into the nearest known words.  So take
  // the longest command the words START with and ignore the rest, unless the next word would have changed its meaning.
  const CHANGES = new Set(['commander', 'general', 'poison', 'infect', 'toxic', 'energy', 'experience', 'hundred']);
  const MAX_WORDS = 18;
  function lead(list, al) {
    let i = 0;
    while (list[i] === UNK && i < 2) i++;
    const l = list.slice(i).filter(w => !SKIP.has(w));
    for (let n = Math.min(l.length, MAX_WORDS); n > 0; n--) {
      if (l[n - 1] === UNK) continue;
      const c = parse(l.slice(0, n), al);
      if (!c) continue;
      if (i && c.who === undefined) return null;         // "...rabbit. Can we undo that" is not a command
      if (CHANGES.has(l[n]) || l[n] === 'damage' && c.n > 0) return null;
      // "goes to thirty t(w)o", "takes twenty (something)": 30 or 32?  Better to miss it than to guess
      if (TENS.indexOf(l[n - 1]) > 1 && l[n] && l[n] !== UNK && l[n] !== 'and' && !isWake(l[n])) return null;
      const words = l.slice(0, n);
      if (l[n] === 'and' && c.who !== undefined) {       // "Logan loses five and Ash gains five", "...and gains two"
        const r = lead(l.slice(n + 1), al), c2 = r?.cmd;
        if (c2 && c2.type !== 'many' && c2.who !== undefined && !(c2.who === null && c.who === null)) {
          return { cmd: { type: 'many', list: [c, { ...c2, who: c2.who ?? c.who }] }, words: [...words, 'and', ...r.words] };
        }
      }
      return { cmd: c, words, open: l[n] === 'and' || c.who === null || c.from === null };
    }
    return null;
  }
  // From the engine's words with confidences [{ word, conf }] to { cmd, words } or null.  A doubtful word counts as unknown.
  // Names and numbers have to be clear.  The other words have many near-twins that mean the same ("loses", "lose", "lost"),
  // which share the engine's belief between them, so less is asked of those.
  const SURE = 0.6, SURE_ALONE = 0.9, SURE_OTHER = 0.35;
  const NUMBERS = new Set([...ONES, ...TENS.filter(Boolean), 'hundred']);
  const noVerb = (r, al) => NUMBERS.has(r.words[players(r.words, 0, al, true)[0]?.[1]]);      // "Logan twenty damage"
  function hear(heard, al, needWake) {
    const exact = new Set([...NUMBERS, ...al.flat(2)]);
    const list = heard.map((w, i) => {
      // "thirty t(w)o": better a slightly doubtful 32 than a confident 30
      const unit = ONES.indexOf(w.word) % 10 > 0 && i > 0 && TENS.indexOf(heard[i - 1].word) > 1;
      return w.conf >= (exact.has(w.word) && !unit ? SURE : SURE_OTHER) ? w.word : UNK;
    });
    // Where a command may start: right after a wake word, or up to three words later if those were just noise.  Holding
    // needs no wake word, and a clipped word or two may come first.
    const starts = [], real = new Set([...al.flat(2), 'everyone', 'everybody', 'but', 'except', 'and', 'each', 'every', 'all']);
    const from = [...(needWake ? [] : [0]), ...list.flatMap((w, i) => (isWake(w) ? [i + 1] : []))];
    for (const s of from) for (let k = 0; k <= 3 && (!k || s + k <= list.length && !real.has(list[s + k - 1])); k++) starts.push([s + k, k]);
    let ask = null;
    for (const [s, skipped] of starts) {
      const r = lead(list.slice(s), al);
      if (!r) continue;
      if (skipped && needWake && (r.cmd.who === undefined || r.cmd.who === null || r.words.length < 3 || !real.has(r.words[0])
        || heard.slice(s, s + r.words.length).some(w => w.conf < SURE)
        || noVerb(r, al))) continue;      // "...rabbit (something) Logan twenty damage" has no verb: too thin
      if (r.words.length === 1) {
        const at = list.indexOf(r.words[0], s);
        // "the rabbit on the..." sounds exactly like "rabbit, undo", so with anything after it, it has to be "undo that"
        if (needWake && r.words[0] === 'undo' && at < list.length - 1) continue;
        if (heard[at].conf < SURE_ALONE || (list[at + 1] && list[at + 1] !== UNK && !SKIP.has(list[at + 1]))) continue;   // "next Rae heals..." is not "next"
      }
      if (r.cmd.who !== null && r.cmd.from !== null) return r;
      ask ||= r;                                       // a later start may still have the whole thing
    }
    return ask;
  }

  // the full recognizer's words and the core one's -> { cmd, words } or null
  function hearBoth(full, core, al, needWake) {
    const whole = r => r && r.cmd.who !== null && r.cmd.from !== null;
    const a = hear(full, al, needWake); if (whole(a)) return a;
    let b = hear(core, al, needWake);
    if (b && noVerb(b, al)) b = null;                  // the core one squeezes chatter into this too easily
    return whole(b) ? b : a || b;
  }

  const api = { hearBoth, WAKES, isWake, UNK, words, say, aliases, grammar, parse, lead, hear, afterWake, soundAlike };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.VoiceCommands = api;
})(typeof window !== 'undefined' ? window : globalThis);
