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
  for (const s of ['', 'logan', 'logan loses', 'logan gets five', 'logan [unk] five', '[unk] logan loses five', 'logan loses five ash', 'logan loses zero',
    'everyone hits ash for two', 'ash takes two commander damage from ash', 'roll a d seven', 'logan loses five six', 'logan loses a creature']) assert.equal(p(s), null, s);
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
  assert.deepEqual(h('rabbit logan takes seven commander ash'), { type: 'cmd', who: 0, from: null, n: 7 }, 'half a commander damage call asks who it was from');
  assert.equal(h('rabbit add five damage'), null, 'not plus five');
  assert.deepEqual(h('robot logan:0.4 loses five'), { type: 'life', who: null, n: -5 }, 'unclear name: ask');
  assert.equal(h('rabbit [unk] undo that'), null, 'talk about undoing');
  assert.deepEqual(h('rabbit undo'), { type: 'undo' });
  assert.equal(h('rabbit rae goes to thirty to'), null);
  assert.equal(h('rabbit undo:0.8'), null, 'one word has to be clear');
  assert.equal(h('rabbit:0.3 pass turn'), null);
  assert.equal(h('rabbit next rae'), null);
  assert.deepEqual(h('rabbit my i logan loses five'), { type: 'life', who: 0, n: -5 }, 'noise after the wake word');
  assert.equal(h('rabbit everyone my ash loses five'), null, 'not just ash');
  assert.deepEqual(h('rabbit rae goes to thirty two:0.5'), { type: 'set', who: 2, n: 32 });
});
test('many ways to say it', () => {
  const same = (want, list) => { for (const s of list.split(' / ')) assert.deepEqual(p(s), want, s); };
  same({ type: 'life', who: 0, n: -5 }, 'logan loses five / logan lost five life / logan minus five / logan is down five / logan goes down by five / logan takes five / logan took five damage / logan pays five life / logan gets hit for five / hit logan for five / ash hits logan for five / ash swings at logan for five / ash deals five damage to logan / five damage to logan / deal five to logan / minus five logan / take five from logan / take five life off logan / subtract five from logan / logan five damage / logan just lost five / logan takes five from ash / logan gets five damage');
  same({ type: 'life', who: 4, n: 3 }, 'ash gains three / ash gained three life / ash plus three / ash is up three / ash goes up by three / ash heals three / ash gets three life / heal ash for three / give ash three life / add three to ash / plus three ash / add three life to ash');
  same({ type: 'set', who: 0, n: 30 }, 'logan is at thirty / logan is now at thirty / logan at thirty / logan goes to thirty / logan drops to thirty / logan is down to thirty / logan has thirty life / set logan to thirty / put logan at thirty / logan life is thirty / logan life total is thirty / set logan life total to thirty');
  same({ type: 'life', who: null, n: -5 }, 'minus five / lose five / i take five / i lost five life / hit me for five / five damage / take five damage from ash');
  same({ type: 'cmd', who: 0, from: 4, n: 7 }, 'logan takes seven commander damage from ash / logan takes seven commander from ash / ash hits logan for seven commander / ash commander hits logan for seven / logan takes seven from ash commander / seven commander damage to logan from ash / ash hits logan with his commander for seven');
  same({ type: 'pass' }, 'pass / pass turn / next / next player / end my turn / my turn is over / pass turn please');
  same({ type: 'undo' }, "undo that / take that back / oops / scratch that / that's wrong");
  same({ type: 'out', who: 4 }, 'ash is dead / ash died / ash scoops / kill ash');
  same({ type: 'life', who: [0, 4], n: -2 }, 'logan and ash lose two / hit logan and ash for two');
  same({ type: 'life', who: [0, 1, 3, 4], n: -2 }, 'everyone but rae loses two / everybody except rae takes two');
  assert.deepEqual(p('logan drains ash for three'), { type: 'drain', who: 4, from: 0, n: 3 });
  assert.deepEqual(p('rae has three poison'), { type: 'poison', who: 2, n: 3, set: true });
  assert.deepEqual(p('give rae a poison counter'), { type: 'poison', who: 2, n: 1 });
  assert.deepEqual(p('logan spends two energy'), { type: 'energy', who: 0, n: -2 });
  assert.deepEqual(V.lead('logan loses five and ash gains five'.split(' '), al).cmd.list, [{ type: 'life', who: 0, n: -5 }, { type: 'life', who: 4, n: 5 }]);
  assert.deepEqual(V.lead('minus five logan ash'.split(' '), al).cmd, { type: 'life', who: 0, n: -5 });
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
