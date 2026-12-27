const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const V = require('../../renderer/voice/commands.js');
const wordsFile = path.join(__dirname, '../../assets/voice/words.txt');
const vocab = new Set(fs.readFileSync(wordsFile, 'utf8').split('\n'));
const al = V.aliases(['Logan', 'Guest 1', 'Rae', 'Jo', 'Ash'].map(name => ({ name })), vocab);
const p = s => V.parse(s, al);

test('turns, clock, undo', () => {
  assert.deepEqual(p('pass turn'), { type: 'pass' });
  assert.deepEqual(p('undo that'), { type: 'undo' });
  assert.deepEqual(p('pause the game'), { type: 'pause' });
  assert.equal(p('resume'), null);
  assert.deepEqual(p('resume the game'), { type: 'resume' });
});
test('life', () => {
  assert.deepEqual(p('logan loses five'), { type: 'life', who: 0, n: -5 });
  assert.deepEqual(p('ash gains twenty three life'), { type: 'life', who: 4, n: 23 });
  assert.deepEqual(p('guest one takes twelve damage'), { type: 'life', who: 1, n: -12 });
  assert.deepEqual(p('seat three loses two'), { type: 'life', who: 2, n: -2 });
  assert.deepEqual(p('everyone loses one'), { type: 'life', who: 'all', n: -1 });
  assert.deepEqual(p('each opponent loses two'), { type: 'life', who: 'others', n: -2 });
  assert.deepEqual(p('everyone else gains one'), { type: 'life', who: 'others', n: 1 });
  assert.deepEqual(p('logan hits ash for nine'), { type: 'life', who: 4, n: -9 });
  assert.deepEqual(p('rae is at one hundred four'), { type: 'set', who: 2, n: 104 });
});
test('counters', () => {
  assert.deepEqual(p('jo takes seven commander damage from ash'), { type: 'cmd', who: 3, from: 4, n: 7 });
  assert.deepEqual(p('ash deals seven commander damage to jo'), { type: 'cmd', who: 3, from: 4, n: 7 });
  assert.deepEqual(p('jo takes seven commander damage'), { type: 'cmd', who: 3, from: null, n: 7 });
  assert.deepEqual(p('rae gets two poison counters'), { type: 'poison', who: 2, n: 2 });
  assert.deepEqual(p('logan is the monarch'), { type: 'monarch', who: 0 });
  assert.deepEqual(p('ash is out'), { type: 'out', who: 4 });
  assert.deepEqual(p('roll a d twenty'), { type: 'dice', sides: 20 });
});
test('half-heard or odd commands do nothing', () => {
  for (const s of ['', 'logan', 'logan loses', 'loses five', 'logan [unk] five', '[unk] logan loses five', 'logan loses five ash', 'logan loses zero',
    'everyone hits ash for two', 'ash takes two commander damage from ash', 'roll a d seven', 'logan loses five six', 'pass']) assert.equal(p(s), null, s);
  assert.deepEqual(p('logan loses five [unk] [unk]'), { type: 'life', who: 0, n: -5 });
});
test('wake word', () => {
  assert.equal(V.afterWake(['logan', 'loses', 'five']), null);
  assert.deepEqual(V.afterWake(['[unk]', 'rabbit', 'rabbit', 'undo']), ['undo']);
});
test('chatter around a command', () => {
  const h = (s, wake = true) => V.hear(s.split(' ').map(w => { const [word, conf] = w.split(':'); return { word, conf: +(conf || 1) }; }), al, wake)?.cmd ?? null;
  assert.deepEqual(h('six is rabbit logan loses five one guest'), { type: 'life', who: 0, n: -5 });
  assert.deepEqual(h('rabbit pass turn damage rabbit end'), { type: 'pass' });
  assert.deepEqual(h('rabbit rabbit undo that'), { type: 'undo' });
  assert.equal(h('the rabbit undo [unk]'), null, 'the rabbit on the screen');
  assert.deepEqual(h('undo', false), { type: 'undo' });
  assert.deepEqual(h('logan loses five', false), { type: 'life', who: 0, n: -5 });
  assert.equal(h('logan loses five'), null, 'no wake word');
  assert.equal(h('rabbit logan loses five:0.5'), null, 'doubtful word');
  assert.equal(h('rabbit logan takes seven commander ash'), null, 'half a commander damage call is not plain damage');
  assert.equal(h('rabbit [unk] undo that'), null, 'talk about undoing');
  assert.equal(h('rabbit undo:0.8'), null, 'one word has to be clear');
  assert.equal(h('rabbit:0.5 pass turn'), null);
});
test('names', () => {
  const two = V.aliases([{ name: 'Sam' }, { name: 'sam' }, { name: 'Xqzt' }, { name: 'Xqzt', say: 'Zelda' }], vocab);
  assert.equal(two[0].some(a => a[0] === 'sam'), false, 'two players with one name are ambiguous');
  assert.deepEqual(two[2], [['seat', 'three'], ['player', 'three']]);
  assert.deepEqual(two[3][0], ['zelda']);
  for (const n of ['kaitlynne', 'jaxxon', 'braeden', 'siobhann', 'rhysand', 'notyourliberal']) console.log(n, '->', V.soundAlike(n, vocab));
});
test('every word in the grammar is one the engine knows', () => {
  const miss = new Set(V.grammar(al).flatMap(x => x.split(' ')).filter(w => w !== V.UNK && !vocab.has(w)));
  assert.deepEqual([...miss], []);
});
