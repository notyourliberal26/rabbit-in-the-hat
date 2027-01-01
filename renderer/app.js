'use strict';
/* Rabbit in the Hat — Commander Night table app (renderer). */

// ---------- storage (Electron bridge, with a localStorage fallback for plain-browser previews) ----------
const store = window.hat || {
  get: async n => JSON.parse(localStorage.getItem('rith-' + n) || 'null'),
  set: async (n, v) => (v === null ? localStorage.removeItem('rith-' + n) : localStorage.setItem('rith-' + n, JSON.stringify(v)), true),
  autocomplete: async q => (await (await fetch('https://api.scryfall.com/cards/autocomplete?q=' + encodeURIComponent(q))).json()).data || [],
  card: async n => { const r = await (await fetch('https://api.scryfall.com/cards/named?fuzzy=' + encodeURIComponent(n))).json(); return r.object === 'error' ? { error: r.details } : r; },
  fullscreen: async () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())
};

// mana-glow colors from the mascot's cards, plus a few extras
const COLORS = ['#f4ecd0', '#2f8cff', '#b14dff', '#ff1a35', '#3ddc5a', '#ffcf3a', '#ff7a1a', '#22d3c5', '#ff4fd8', '#9a918c'];
const uid = () => Math.random().toString(36).slice(2, 10);
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? el.style.setProperty(sk, sv) : (el.style[sk] = sv);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : String(k));
  return el;
}

function fmtDur(ms, long) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  if (long) return hh ? `${hh}h ${mm}m` : `${mm}m`;
  return (hh ? hh + ':' + String(mm).padStart(2, '0') : mm) + ':' + String(ss).padStart(2, '0');
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// Press-and-hold repeats, for life buttons and counters. One handler per finger.
function holdable(el, fn) {
  // fn() usually re-renders the drawer, which removes this very button from the page. A removed element
  // never gets its pointerup, so the release is also watched on the window; otherwise the repeat never ends.
  let t1, t2;
  const ends = ['pointerup', 'pointercancel', 'blur'];
  const stop = () => {
    clearTimeout(t1); clearInterval(t2); t1 = t2 = null;
    ends.forEach(ev => window.removeEventListener(ev, stop, true));
  };
  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    stop();
    ends.forEach(ev => window.addEventListener(ev, stop, true));
    el.setPointerCapture?.(e.pointerId);
    fn(1);
    let n = 0;
    t1 = setTimeout(() => { t2 = setInterval(() => fn(++n > 8 ? 5 : 1), 140); }, 450);
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => el.addEventListener(ev, stop));
  el.addEventListener('contextmenu', e => e.preventDefault());
}

// The mascot: a looping video if an animated file was dropped into assets/, otherwise the WebGL rig
// (renderer/mascot.js), otherwise the still image.  opts go to MascotRig.create (entrance, personality).
let MASCOT = '../assets/mascot.webp';
function mascotEl(cls = '', opts = {}) {
  if (/\.(webm|mp4)$/i.test(MASCOT)) {
    const v = h('video', { class: 'mascot ' + cls, src: MASCOT, autoplay: true, loop: true, muted: true, playsinline: true });
    v.muted = true;
    return v;
  }
  if (window.MascotRig && /mascot\.webp$/.test(MASCOT)) {
    const r = MascotRig.create(Object.assign({ motion: settings.mascotMotion || 'auto' }, opts));
    r.el._rig = r;
    r.el.classList.add('mascot');
    if (cls) r.el.classList.add(...cls.split(' ').filter(Boolean));
    return r.el;
  }
  return h('img', { class: 'mascot ' + cls, src: MASCOT, alt: '' });
}
// the live rig inside the table medallion, if there is one
const hubRig = () => $('#table .hub-mascot .rig')?._rig;
// a jolt on the table mascot when something big happens
function mascotJolt() {
  const m = $('#table .hub-mascot');
  if (!m) return;
  m.classList.remove('jolt'); void m.offsetWidth; m.classList.add('jolt');
}

const pips = colors => h('span', { class: 'pips' }, (colors && colors.length ? colors : ['C']).map(c => h('i', { class: 'pip ' + c })));

// ---------- data ----------
let roster = { players: [] };
let games = [];
let game = null;
let settings = { life: 40, count: 4, mascotMotion: 'full' };   // mascot always full motion unless changed in the dev panel

const findPlayer = id => roster.players.find(p => p.id === id);
const findDeck = (p, id) => p && p.decks.find(d => d.id === id);
const saveRoster = () => store.set('roster', roster);
const saveGames = () => store.set('games', games);
const saveSettings = () => store.set('settings', settings);
let saveGameTimer;
function saveGame() { clearTimeout(saveGameTimer); saveGameTimer = setTimeout(() => store.set('current', game), 250); }

// ---------- screens ----------
function go(name) {
  if (name !== 'table') Voice.stop();
  store.awake?.(name === 'table');
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === name));
  if (name === 'home') renderHome();
  if (name === 'setup') renderSetup();
  if (name === 'roster') renderRoster();
  if (name === 'stats') renderStats();
}
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]');
  if (g) go(g.dataset.go);
  const a = e.target.closest('[data-action]');
  if (a && a.dataset.action === 'lookup') openLookup();
  if (a && a.dataset.action === 'fullscreen') store.fullscreen();
  if (a && a.dataset.action === 'mic') micPicker();
  if (a && a.dataset.action === 'replay-intro') $('#home-mascot .rig')?._rig?.entrance();
});
document.addEventListener('contextmenu', e => { if (!e.target.closest('input')) e.preventDefault(); });

function renderHome() {
  const r = $('#resume-btn');
  r.hidden = !game;
  if (game) $('.lbl', r).textContent = 'Resume: ' + game.seats.map(s => s.name).join(', ');
}
$('#resume-btn').addEventListener('click', () => { if (game) openTable(); });

// ---------- modals ----------
function modal({ title, body, actions = [], wide, rot = 0, onClose, closable = true }) {
  const root = $('#modal-root');
  const box = h('div', { class: 'modal' + (wide ? ' wide' : '') });
  const setRot = r => {
    box.style.transform = r ? `rotate(${r}deg)` : '';
    box.style.width = r % 180 ? 'min(640px, 92vh)' : '';
    box.style.maxHeight = r % 180 ? '92vw' : '';
  };
  let curRot = rot;
  setRot(curRot);
  const close = () => {
    back.remove(); onClose && onClose();
    // a knockout that came due while this was open gets asked now
    if (game) setTimeout(() => game && game.seats.forEach((_, i) => scheduleKoCheck(i)), 200);
  };
  const head = h('div', { class: 'modal-head' }, h('h3', null, title || ''),
    h('button', { title: 'Turn around', onclick: () => setRot(curRot = (curRot + 180) % 360) }, '⟲'),
    closable ? h('button', { onclick: close }, '✕') : null);
  const bodyEl = h('div', { class: 'modal-body' }, body);
  const acts = actions.length ? h('div', { class: 'modal-actions' }, actions.map(a =>
    h('button', { class: 'big ' + (a.cls || ''), onclick: () => { if (a.fn && a.fn() === false) return; if (!a.keep) close(); } }, a.label))) : null;
  box.append(head, bodyEl, acts || '');
  const back = h('div', { class: 'modal-back', onpointerdown: e => { if (e.target === back && closable) close(); } }, box);
  root.append(back);
  return { close, body: bodyEl, box, setTitle: t => (head.firstChild.textContent = t) };
}
const anyModal = () => $('#modal-root').children.length > 0;
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && anyModal()) $('#modal-root').lastElementChild.remove();
});

function confirmBox(title, text, yesLabel, fn, cls = 'danger') {
  modal({ title, body: h('p', { style: { fontSize: '20px' } }, text), actions: [{ label: 'Cancel' }, { label: yesLabel, cls, fn }] });
}

// ---------- table geometry ----------
// Seats go clockwise as seen from above: top row left→right, right end, bottom row right→left, left end.
function geometry(n) {
  const g = { 3: [1, 2, 0, 0], 4: [2, 2, 0, 0], 5: [2, 3, 0, 0], 6: [3, 3, 0, 0], 7: [3, 3, 0, 1], 8: [3, 3, 1, 1] }[n];
  const [top, bottom, left, right] = g;
  const seats = [];
  for (let i = 0; i < top; i++) seats.push({ zone: 'top', i, rot: 180 });
  if (right) seats.push({ zone: 'right', i: 0, rot: 270 });
  for (let i = bottom - 1; i >= 0; i--) seats.push({ zone: 'bottom', i, rot: 0 });
  if (left) seats.push({ zone: 'left', i: 0, rot: 90 });
  return { top, bottom, left, right, seats };
}

// Builds the grid; cell(seatIndex, rot) makes each seat's element, hub is the middle strip.
function buildTable(n, cell, hub, hubSize = '94px') {
  const g = geometry(n);
  const cols = [g.left ? '21%' : null, '1fr', g.right ? '21%' : null].filter(Boolean).join(' ');
  const tbl = h('div', { class: 'tbl', style: { gridTemplateColumns: cols } });
  const topRow = h('div', { class: 'row' }), botRow = h('div', { class: 'row' });
  const slots = { top: [], bottom: [] };
  g.seats.forEach((s, si) => {
    const el = cell(si, s.rot);
    if (s.zone === 'top' || s.zone === 'bottom') slots[s.zone][s.i] = el;
    else s.el = el;
  });
  slots.top.forEach(e => topRow.append(e));
  slots.bottom.forEach(e => botRow.append(e));
  const leftSeat = g.seats.find(s => s.zone === 'left');
  const rightSeat = g.seats.find(s => s.zone === 'right');
  if (leftSeat) tbl.append(h('div', { class: 'end seat-wrap', style: { display: 'grid' } }, leftSeat.el));
  tbl.append(h('div', { class: 'center', style: { gridTemplateRows: `1fr ${hubSize} 1fr` } }, topRow, hub, botRow));
  if (rightSeat) tbl.append(h('div', { class: 'end seat-wrap', style: { display: 'grid' } }, rightSeat.el));
  return tbl;
}

// ---------- setup ----------
// A seat holds { playerId, deckId } for a roster player, or null (a guest at game start).
let setupSeats = [];
const lastDeckFor = p => (findDeck(p, p.lastDeckId) ? p.lastDeckId : p.decks.length === 1 ? p.decks[0].id : null);

function persistSetup() {
  settings.seats = setupSeats.slice(0, 8).map(s => (s ? { playerId: s.playerId, deckId: s.deckId || null } : null));
  saveSettings();
}
function loadLineup(lineup) {
  settings.count = Math.min(8, Math.max(3, lineup.length));
  setupSeats = lineup.map(s => (s && findPlayer(s.playerId) ? { playerId: s.playerId, deckId: s.deckId || null } : null));
  persistSetup(); renderSetup();
}
function shuffleSeats() {
  const n = settings.count, a = setupSeats.slice(0, n);
  while (a.length < n) a.push(null);
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  setupSeats.splice(0, n, ...a);
  persistSetup(); renderSetup();
}

function renderSetup() {
  const count = settings.count;
  const chipRow = (id, items, cur, fn) => {
    const el = $(id); el.innerHTML = '';
    items.forEach(([v, label]) => el.append(h('button', { class: 'chip' + (v === cur ? ' on' : ''), onclick: () => { fn(v); saveSettings(); renderSetup(); } }, label)));
  };
  chipRow('#count-chips', [3, 4, 5, 6, 7, 8].map(v => [v, v]), count, v => (settings.count = v));
  chipRow('#life-chips', [[20, '20'], [30, '30'], [40, '40']], settings.life, v => (settings.life = v));
  $('#quick-row').replaceChildren(
    settings.lastLineup ? h('button', { class: 'chip', onclick: () => loadLineup(settings.lastLineup) }, 'Last lineup') : '',
    h('button', { class: 'chip', onclick: shuffleSeats }, 'Shuffle seats'),
    h('button', { class: 'chip', onclick: () => { setupSeats = []; persistSetup(); renderSetup(); } }, 'Clear'));
  const filled = setupSeats.slice(0, count).filter(Boolean).length;
  $('#start-btn').textContent = filled < count ? `Start · ${count - filled} guest${count - filled === 1 ? '' : 's'}` : 'Start game';

  const map = $('#seatmap'); map.innerHTML = '';
  const laptop = h('div', { class: 'laptop-tag' }, 'laptop');
  map.append(buildTable(count, (si, rot) => {
    const s = setupSeats[si];
    const p = s && findPlayer(s.playerId);
    const d = p && findDeck(p, s.deckId);
    const slot = h('button', { class: 'slot' + (p ? ' filled' : ''), onclick: () => pickSeat(si),
      style: { '--pc': p ? p.color : '', backgroundImage: d && d.art ? `url("${d.art}")` : '' } },
      p ? [h('div', { class: 'sname' }, p.name), h('div', { class: 'sdeck' }, d ? d.nick || d.commander : 'no deck'), h('div', { class: 'schange' }, 'tap to change')]
        : [h('div', { class: 'splus' }, '+'), h('div', { class: 'sdeck' }, 'Seat ' + (si + 1) + ' · guest')]);
    return h('div', { class: 'seat r' + rot }, h('div', { class: 'panel bare' }, slot));
  }, laptop, '48px'));
}

function pickSeat(si) {
  const seatOf = id => setupSeats.findIndex((s, i) => s && s.playerId === id && i < settings.count);
  const m = modal({ title: '', wide: true, body: h('div') });
  const put = (p, deckId) => {
    // picking someone already seated moves them here and swaps the two seats
    const was = seatOf(p.id);
    if (was >= 0 && was !== si) setupSeats[was] = setupSeats[si] || null;
    setupSeats[si] = { playerId: p.id, deckId };
    persistSetup(); m.close(); renderSetup();
  };
  const showPlayers = () => {
    m.setTitle('Seat ' + (si + 1) + ': who sits here?');
    const grid = h('div', { class: 'pick-grid' });
    roster.players.forEach(p => {
      const at = seatOf(p.id), d = findDeck(p, lastDeckFor(p));
      grid.append(h('button', {
        class: 'pick' + (at === si ? ' chosen' : ''), style: { '--pc': p.color },
        onclick: () => put(p, lastDeckFor(p))
      }, p.name, h('small', null, (d ? d.nick || d.commander : 'no deck') + (at >= 0 && at !== si ? ` · in seat ${at + 1} (swap)` : ''))));
    });
    grid.append(h('button', { class: 'pick add', onclick: () => editPlayer(null, p => put(p, null)) }, '+ New player'));
    m.body.replaceChildren(grid, h('div', { class: 'modal-actions', style: { padding: '16px 0 0' } },
      h('button', { class: 'big', onclick: () => { setupSeats[si] = null; persistSetup(); m.close(); renderSetup(); } }, setupSeats[si] ? 'Empty seat (guest)' : 'Leave as guest')));
  };
  const showDecks = p => {
    m.setTitle(p.name + ': which deck?');
    const cur = setupSeats[si] && setupSeats[si].deckId;
    const grid = h('div', { class: 'pick-grid' });
    p.decks.forEach(d => grid.append(h('button', {
      class: 'pick art' + (d.id === cur ? ' chosen' : ''), style: { backgroundImage: d.art ? `url("${d.art}")` : '' },
      onclick: () => put(p, d.id)
    }, h('span', null, d.nick || d.commander), h('small', null, d.nick ? d.commander + ' ' : '', pips(d.colors)))));
    grid.append(h('button', { class: 'pick add', onclick: () => editDeck(p, null, d => put(p, d.id)) }, '+ New deck'));
    grid.append(h('button', { class: 'pick' + (!cur ? ' chosen' : ''), onclick: () => put(p, null) }, 'Skip', h('small', null, 'no deck tracked')));
    m.body.replaceChildren(grid, h('div', { class: 'modal-actions', style: { padding: '16px 0 0' } },
      h('button', { class: 'big', onclick: showPlayers }, 'Swap player'),
      h('button', { class: 'big', onclick: () => { setupSeats[si] = null; persistSetup(); m.close(); renderSetup(); } }, 'Empty seat')));
  };
  const cur = setupSeats[si] && findPlayer(setupSeats[si].playerId);
  cur ? showDecks(cur) : showPlayers();
}

$('#start-btn').addEventListener('click', () => {
  const seats = Array.from({ length: settings.count }, (_, i) => setupSeats[i] || null);
  startWith(seats);
});

function startWith(seats) {
  const go_ = () => newGame(seats);
  if (game) confirmBox('Replace the game in progress?', 'The unfinished game will be thrown away.', 'Start new game', go_);
  else go_();
}

function newGame(seats) {
  const n = seats.length;
  const used = new Set(seats.map(s => s && findPlayer(s.playerId)?.color).filter(Boolean));
  const spare = COLORS.filter(c => !used.has(c));
  let guestNo = 0;
  game = {
    id: uid(), createdAt: Date.now(), startedAt: null, startLife: settings.life,
    turn: -1, firstSeat: -1, round: 1, turnStartedAt: null, pausedAt: null, pausedTotal: 0, monarch: null, outCount: 0,
    seats: seats.map(s => {
      const p = s && findPlayer(s.playerId), d = p && findDeck(p, s.deckId);
      if (p) p.lastDeckId = d ? d.id : null;
      const who = p ? { playerId: p.id, name: p.name, color: p.color }
        : { playerId: 'guest-' + uid(), name: 'Guest ' + ++guestNo, color: spare.shift() || '#9a918c', guest: true };
      return {
        ...who, deckId: d ? d.id : null,
        commander: d ? d.commander : '', art: d ? d.art : '', colors: d ? d.colors : [],
        life: settings.life, poison: 0, cmd: Array(n).fill(0), energy: 0, exp: 0,
        out: false, outRound: null, outHow: null, outBy: null, outOrder: null, turns: 0, turnMs: 0, ack: false
      };
    })
  };
  settings.lastLineup = seats.map(s => (s ? { playerId: s.playerId, deckId: s.deckId || null } : null));
  saveSettings(); saveRoster();
  undoStack = [];
  saveGame();
  openTable();
  setTimeout(chooseFirst, 300);
}

// Same people, same seats, same decks.
function rematch() {
  const lineup = settings.lastLineup;
  if (!lineup) { go('setup'); return; }
  settings.count = lineup.length;
  newGame(lineup.map(s => (s && findPlayer(s.playerId) ? s : null)));
}

// ---------- live table ----------
let undoStack = [], lastUndoKey = '', lastUndoAt = 0;
function pushUndo(key) {
  const now = Date.now();
  if (key === lastUndoKey && now - lastUndoAt < 2500) { lastUndoAt = now; return; }
  lastUndoKey = key; lastUndoAt = now;
  undoStack.push(JSON.stringify(game));
  if (undoStack.length > 60) undoStack.shift();
}
function undo() {
  const snap = undoStack.pop();
  if (!snap) { toast('Nothing to undo'); return; }
  const keepClock = { turnStartedAt: game.turnStartedAt, pausedAt: game.pausedAt, pausedTotal: game.pausedTotal };
  const prev = JSON.parse(snap);
  if (prev.turn === game.turn) Object.assign(prev, keepClock);
  game = prev; lastUndoKey = '';
  saveGame(); openTable(); toast('Undone');
}

const seatEls = [];
const drawers = [];
let deltaState = [];
let pickMode = false;

function seatRot(si) { return geometry(game.seats.length).seats[si].rot; }

function openTable() {
  store.awake?.(true); // keep the laptop screen on during a game
  $$('.screen').forEach(s => s.classList.toggle('active', s.id === 'table'));
  const n = game.seats.length;
  seatEls.length = 0; drawers.length = n; drawers.fill(null);
  deltaState = game.seats.map(() => ({ sum: 0, t: null }));
  const hub = buildHub();
  const tbl = buildTable(n, (si, rot) => {
    const panel = buildPanel(si);
    seatEls[si] = panel;
    return h('div', { class: 'seat r' + rot }, panel);
  }, hub, 'var(--hub)');
  $('#table').replaceChildren(tbl);
  game.seats.forEach((_, si) => renderPanel(si));
  renderHub();
  voiceSync();
}

function buildPanel(si) {
  const s = game.seats[si];
  const panel = h('div', { class: 'panel', style: { '--pc': s.color } });
  const minus = h('button', { class: 'tap minus' }, '−');
  const plus = h('button', { class: 'tap plus' }, '+');
  holdable(minus, k => changeLife(si, -k));
  holdable(plus, k => changeLife(si, +k));
  panel.append(
    h('div', { class: 'art', style: { backgroundImage: s.art ? `url("${s.art}")` : '' } }),
    // hellfire: summoning circle, rising embers, flames along the bottom, a heartbeat when low, hit flashes
    h('div', { class: 'fx' }, h('i', { class: 'rune' }), h('i', { class: 'embers' }), h('i', { class: 'flame' }), h('i', { class: 'vig' }), h('i', { class: 'hit' })),
    h('div', { class: 'p-head' }, h('span', { class: 'p-name' }, s.name), h('span', { class: 'p-cmd' }, s.commander), h('span', { class: 'p-flags' }), h('span', { class: 'p-time' })),
    h('div', { class: 'p-life' }, minus, plus, h('div', { class: 'life-num' }), h('div', { class: 'delta' })),
    h('div', { class: 'p-foot' },
      h('button', { class: 'cmd-btn', onclick: () => openDrawer(si, 'cmd') }, 'Cmdr', h('span', { class: 'badge' })),
      h('button', { class: 'poi-btn', onclick: () => openDrawer(si, 'poison') }, 'Poison', h('span', { class: 'badge' })),
      h('button', { onclick: () => openDrawer(si, 'more') }, 'More'),
      h('button', { class: 'done-btn', onclick: () => passTurn() }, h('span', null, 'Pass turn'), h('b', null, '›')))
  );
  return panel;
}

function renderPanel(si) {
  const s = game.seats[si], p = seatEls[si];
  if (!p) return;
  const lethal = isLethal(s);
  p.classList.toggle('active', game.turn === si);
  p.classList.toggle('out', s.out);
  p.classList.toggle('low', !s.out && s.life <= 10);
  p.classList.toggle('lethal', !s.out && lethal);
  const ln = $('.life-num', p);
  ln.textContent = s.life;
  ln.classList.toggle('low', s.life <= 10 && s.life > 0);
  ln.classList.toggle('dead', s.life <= 0);
  const maxCmd = Math.max(...s.cmd);
  const cb = $('.cmd-btn .badge', p);
  cb.textContent = s.cmd.some(x => x) ? ' ' + maxCmd : '';
  cb.classList.toggle('hot', maxCmd >= 15);
  const pb = $('.poi-btn .badge', p);
  pb.textContent = s.poison ? ' ' + s.poison : '';
  pb.classList.toggle('hot', s.poison >= 7);
  $('.p-flags', p).textContent = (game.monarch === si ? '👑' : '') + (lethal && !s.out ? '💀' : '');
  $('.done-btn', p).hidden = game.turn !== si;
  $('.out-tag', p)?.remove();
  if (s.out) {
    const by = s.outBy != null ? game.seats[s.outBy]?.name : null;
    p.append(h('div', { class: 'out-tag' }, h('b', null, 'OUT'), h('span', null, `round ${s.outRound}` + (by ? ` · by ${by}` : '') + (s.outHow ? ` · ${s.outHow}` : ''))));
  }
  $('.pick-tap', p)?.remove();
  if (pickMode && !s.out) {
    p.append(h('button', { class: 'pick-tap', style: { position: 'absolute', inset: 0, zIndex: 6, background: 'rgba(143,107,255,.25)', border: 0, fontSize: '28px', fontWeight: 700 },
      onclick: () => { pickMode = false; startFirstTurn(si); } }, 'Tap: I go first'));
  }
  if (drawers[si]) renderDrawer(si);
}

function showDelta(si, d) {
  const st = deltaState[si];
  st.sum += d;
  const el = $('.delta', seatEls[si]);
  el.textContent = (st.sum > 0 ? '+' : '') + st.sum;
  el.className = 'delta show ' + (st.sum < 0 ? 'neg' : 'pos');
  if (st.sum === 0) el.classList.remove('show');
  clearTimeout(st.t);
  st.t = setTimeout(() => { st.sum = 0; el.classList.remove('show'); }, 1700);
}

function changeLife(si, d) {
  const s = game.seats[si];
  pushUndo(si + ':life');
  s.life += d;
  showDelta(si, d);
  afterChange(si);
  boardEvent(si, d < 0 ? 'damage' : 'heal', d);
}

function afterChange(si) {
  const s = game.seats[si];
  if (!isLethal(s)) s.ack = false;
  renderPanel(si);
  saveGame();
  scheduleKoCheck(si);
}

// the table rabbit and the player's board react to what just happened
function boardEvent(si, kind, n) {
  hubRig()?.feel(kind, n);
  const fx = $('.fx', seatEls[si]);
  if (fx) {
    fx.classList.remove('dmg', 'heal', 'poi', 'crown'); void fx.offsetWidth;
    fx.classList.add({ damage: 'dmg', cmd: 'dmg', heal: 'heal', poison: 'poi', monarch: 'crown' }[kind] || 'dmg');
  }
  rabbitMood();
}
// leans toward whoever's turn it is; gets a heartbeat as someone gets close to dying
function rabbitMood() {
  const r = hubRig();
  if (!r || !game) return;
  const alive = game.seats.filter(s => !s.out);
  const low = alive.length > 1 ? Math.min(...alive.map(s => (isLethal(s) ? 0 : s.life))) : 99;
  r.danger(Math.max(0, Math.min(1, (13 - low) / 13)));
  $('#table .hub-mascot')?.classList.toggle('peril', low <= 10);
  const m = $('#table .hub-mascot'), p = seatEls[game.turn];
  if (m && p && game.turn >= 0) {
    const a = m.getBoundingClientRect(), b = p.getBoundingClientRect();
    r.lean(((b.left + b.width / 2) - (a.left + a.width / 2)) / (innerWidth / 3));
  } else r.lean(0);
}

const isLethal = s => s.life <= 0 || s.poison >= 10 || s.cmd.some(x => x >= 21);
const koTimers = [];
function scheduleKoCheck(si) {
  clearTimeout(koTimers[si]);
  koTimers[si] = setTimeout(() => {
    const s = game && game.seats[si];
    if (!s || s.out || s.ack || !isLethal(s) || anyModal()) return;
    askKnockout(si);
  }, 1400);
}

function askKnockout(si) {
  const s = game.seats[si];
  const cmdFrom = s.cmd.findIndex(x => x >= 21);
  const how = cmdFrom >= 0 ? 'commander damage' : s.poison >= 10 ? 'poison' : 'life';
  let by = cmdFrom >= 0 ? cmdFrom : null;
  const grid = h('div', { class: 'pick-grid' });
  const draw = () => {
    grid.replaceChildren(...game.seats.map((o, i) => i === si ? null : h('button', {
      class: 'pick' + (by === i ? ' chosen' : ''), style: { borderLeft: `8px solid ${o.color}` }, disabled: o.out && by !== i,
      onclick: () => { by = by === i ? null : i; draw(); }
    }, o.name, h('small', null, o.commander))).filter(Boolean));
  };
  draw();
  modal({
    title: `${s.name} is out?`, rot: seatRot(si) % 180 ? 0 : seatRot(si), wide: true,
    body: h('div', null, h('p', { style: { fontSize: '20px', marginTop: 0 } }, `Lethal ${how}. Who took them out? (optional)`), grid),
    actions: [
      { label: 'Not yet', fn: () => { s.ack = true; saveGame(); } },
      { label: 'Knock out', cls: 'danger', fn: () => knockOut(si, how, by) }
    ],
    onClose: () => { if (!s.out) s.ack = true; }
  });
}

function knockOut(si, how, by) {
  pushUndo('ko' + si + Date.now());
  const s = game.seats[si];
  s.out = true; s.outHow = how; s.outBy = by; s.outRound = game.round; s.outOrder = ++game.outCount;
  mascotJolt();
  hubRig()?.react('reap');
  if (game.monarch === si) game.monarch = by;
  drawers[si] = null; renderDrawerShell(si);
  const alive = game.seats.filter(x => !x.out);
  if (game.turn === si && alive.length > 1) passTurn(true);
  game.seats.forEach((_, i) => renderPanel(i));
  renderHub(); saveGame();
  if (alive.length === 1) setTimeout(() => winnerShow(game.seats.indexOf(alive[0])), 400);
}

function revive(si) {
  pushUndo('rv' + si + Date.now());
  const s = game.seats[si];
  s.out = false; s.outHow = s.outBy = s.outRound = s.outOrder = null; s.ack = isLethal(s);
  game.outCount = Math.max(0, game.outCount - 1);
  afterChange(si); renderHub();
}

// ---------- drawers (counters inside a panel) ----------
function openDrawer(si, tab) { drawers[si] = tab; renderDrawerShell(si); }

function renderDrawerShell(si) {
  const p = seatEls[si];
  $('.drawer', p)?.remove();
  if (!drawers[si]) return;
  p.append(h('div', { class: 'drawer' }));
  renderDrawer(si);
}

function counterRow(label, color, get, set, hotAt) {
  const val = h('div', { class: 'val' + (hotAt && get() >= hotAt ? ' hot' : '') }, get());
  const minus = h('button', { class: 'm' }, '−'), plus = h('button', { class: 'p' }, '+');
  holdable(minus, k => set(-k));
  holdable(plus, k => set(+k));
  return h('div', { class: 'ctr', style: { '--oc': color } }, h('div', { class: 'lbl' }, label), h('span', { class: 'spacer' }), minus, val, plus);
}

function renderDrawer(si) {
  const s = game.seats[si], p = seatEls[si];
  const d = $('.drawer', p);
  if (!d) return;
  const tab = drawers[si];
  const tabs = [['cmd', 'Cmdr'], ['poison', 'Poison'], ['more', 'More']];
  const body = h('div', { class: 'drawer-body cols' });
  if (tab === 'cmd') {
    game.seats.forEach((o, i) => {
      if (i === si) return;
      const row = counterRow(o.name, o.color, () => s.cmd[i], k => {
        const next = Math.max(0, s.cmd[i] + k);
        const real = next - s.cmd[i];
        if (!real) return;
        pushUndo(si + ':cmd' + i);
        s.cmd[i] = next; s.life -= real; showDelta(si, -real); afterChange(si);
        boardEvent(si, real > 0 ? 'cmd' : 'heal', real);
      }, 21);
      body.append(row);
    });
  } else if (tab === 'poison') {
    body.append(counterRow('Poison', 'var(--slime)', () => s.poison, k => {
      const next = Math.max(0, s.poison + k); if (next === s.poison) return;
      const up = next > s.poison;
      pushUndo(si + ':poison'); s.poison = next; afterChange(si);
      if (up) boardEvent(si, 'poison', k);
    }, 10));
  } else {
    body.append(
      counterRow('Energy', 'var(--gold)', () => s.energy, k => { pushUndo(si + ':en'); s.energy = Math.max(0, s.energy + k); afterChange(si); }),
      counterRow('Experience', 'var(--violet)', () => s.exp, k => { pushUndo(si + ':xp'); s.exp = Math.max(0, s.exp + k); afterChange(si); }),
      h('button', { class: 'wide', onclick: () => { pushUndo('mon'); game.monarch = game.monarch === si ? null : si; game.seats.forEach((_, i) => renderPanel(i)); saveGame();
        if (game.monarch === si) boardEvent(si, 'monarch'); } },
        game.monarch === si ? '👑 Give up the crown' : '👑 Become the monarch'),
      s.out ? h('button', { class: 'wide', onclick: () => revive(si) }, '↺ Bring back into the game')
        : h('button', { class: 'wide', style: { color: 'var(--pink-deep)' }, onclick: () => { drawers[si] = null; renderDrawerShell(si); askKnockout(si); } }, '💀 Knock out / concede')
    );
  }
  d.replaceChildren(
    h('div', { class: 'drawer-head' },
      h('div', { class: 'drawer-tabs' }, tabs.map(([k, l]) => h('button', { class: k === tab ? 'on' : '', onclick: () => { drawers[si] = k; renderDrawer(si); } }, l))),
      h('button', { onclick: () => { drawers[si] = null; renderDrawerShell(si); } }, '✕')),
    tab === 'cmd' ? h('div', { class: 'hint', style: { margin: 0, fontSize: '14px' } }, s.name + ': damage taken from each commander (also comes off life)') : '',
    body
  );
  // energy/xp/poison numbers live on the panel too
  if (s.energy || s.exp) $('.p-flags', p).textContent += (s.energy ? ` ⚡${s.energy}` : '') + (s.exp ? ` ✧${s.exp}` : '');
}

// ---------- turns and clocks ----------
function buildHub() {
  return h('div', { class: 'hub' },
    h('div', { class: 'hub-left' },
      h('button', { onclick: openMenu, title: 'Menu' }, 'Menu'),
      h('button', { onclick: undo, title: 'Undo' }, '↶'),
      h('button', { class: 'pause-btn', onclick: togglePause }, '⏸')),
    h('div', { class: 'mid' },
      h('div', { class: 'mid-side' }, h('div', { class: 'who flip' }), h('div', { class: 'clock flip' }), heardStrip()),
      hubMascot(),
      h('div', { class: 'mid-side' }, h('div', { class: 'who main' }), h('div', { class: 'clock main' }), heardStrip())),
    h('div', { class: 'hub-right' },
      h('button', { class: 'mic-btn', onclick: toggleVoice, title: 'Voice commands' }, '🎤'),
      h('button', { onclick: openLookup, title: 'Card lookup' }, '🔍'),
      h('button', { class: 'pass', onclick: () => passTurn() }, 'Pass turn >')));
}

function now() { return game.pausedAt || Date.now(); }
function gameElapsed() { return game.startedAt ? now() - game.startedAt - game.pausedTotal : 0; }
function turnElapsed() { return game.turnStartedAt ? now() - game.turnStartedAt : 0; }

function renderHub() {
  const hub = $('#table .hub');
  if (!hub || !game) return;
  const cur = game.seats[game.turn];
  const label = cur ? `${cur.name}'s turn` : 'Who goes first?';
  $('.who.main', hub).textContent = label;
  $('.who.flip', hub).textContent = label;
  $('.who.main', hub).style.color = cur ? cur.color : '';
  hub.classList.toggle('paused', !!game.pausedAt);
  $('.pause-btn', hub).textContent = game.pausedAt ? '▶' : '⏸';
  hubRig()?.focus(cur && !cur.out ? cur.colors : []);   // the active player's mana cards glow
  rabbitMood();
  tick();
}

// Everyone's clock only runs on their own turn; the totals show who is eating the night.
function seatTotal(i) { return game.seats[i].turnMs + (i === game.turn ? turnElapsed() : 0); }
function slowestSeat() {
  let best = -1, bestMs = 60000; // nobody is "slowest" until someone has used a minute
  game.seats.forEach((_, i) => { const t = seatTotal(i); if (t > bestMs) { best = i; bestMs = t; } });
  return best;
}

function tick() {
  if (!game || !$('#table').classList.contains('active')) return;
  const hub = $('#table .hub');
  if (!hub) return;
  const te = turnElapsed();
  $$('.clock', hub).forEach(clock => clock.replaceChildren(
    h('span', { class: 'turnclock' }, game.turn >= 0 ? fmtDur(te) : '-:--'),
    ` · round ${game.round} · game ${fmtDur(gameElapsed())}`));
  const slow = slowestSeat();
  seatEls.forEach((p, i) => {
    if (!p) return;
    const t = $('.p-time', p);
    t.textContent = '⏳ ' + fmtDur(seatTotal(i));
    t.classList.toggle('running', i === game.turn && !game.pausedAt);
    p.classList.toggle('slowest', i === slow);
  });
}
setInterval(tick, 500);

function togglePause() {
  if (!game || game.turn < 0) return;
  if (game.pausedAt) {
    const d = Date.now() - game.pausedAt;
    game.pausedTotal += d; game.turnStartedAt += d; game.pausedAt = null;
    toast('Back to it');
  } else { game.pausedAt = Date.now(); toast('Paused — snack break'); }
  renderHub(); saveGame();
}

function startFirstTurn(si) {
  game.firstSeat = si; game.turn = si; game.round = 1;
  game.startedAt = Date.now(); game.turnStartedAt = Date.now(); game.pausedAt = null; game.pausedTotal = 0;
  game.seats.forEach((_, i) => renderPanel(i));
  renderHub(); saveGame();
  toast(`${game.seats[si].name} goes first!`);
}

function passTurn(skipUndo) {
  if (!game || game.turn < 0) return;
  if (game.pausedAt) togglePause();
  if (!skipUndo) pushUndo('turn' + Date.now());
  const n = game.seats.length;
  const cur = game.seats[game.turn];
  cur.turns++; cur.turnMs += turnElapsed();
  let i = game.turn, guard = 0;
  do { i = (i + 1) % n; if (i === game.firstSeat) game.round++; } while (game.seats[i].out && ++guard < n);
  const prev = game.turn;
  game.turn = i; game.turnStartedAt = Date.now();
  renderPanel(prev); renderPanel(i); renderHub(); saveGame();
  hubRig()?.feel('turn');
}

function chooseFirst() {
  const m = modal({
    title: 'Who goes first?', closable: true,
    body: h('div', { class: 'hat-show' }, mascotEl('', { personality: false }), h('p', { style: { fontSize: '20px', margin: 0 } }, 'Pull a name out of the hat, or tap your own panel.')),
    actions: [
      { label: 'I\'ll tap a panel', fn: () => { pickMode = true; game.seats.forEach((_, i) => renderPanel(i)); } },
      { label: '🎩 Pull from the hat', cls: 'gold', fn: () => hatSpin() }
    ]
  });
  return m;
}

function hatSpin() {
  const alive = game.seats.map((s, i) => i).filter(i => !game.seats[i].out);
  const winner = alive[Math.floor(Math.random() * alive.length)];
  let step = 0, delay = 70;
  const total = alive.length * 3 + alive.indexOf(winner);
  const spin = () => {
    seatEls.forEach(p => p.classList.remove('picking'));
    const si = alive[step % alive.length];
    seatEls[si].classList.add('picking');
    if (step >= total) {
      setTimeout(() => { seatEls[si].classList.remove('picking'); startFirstTurn(si); }, 700);
      return;
    }
    step++; delay *= 1.09;
    setTimeout(spin, delay);
  };
  spin();
}

// ---------- menu, dice, end of game ----------
function openMenu() {
  const m = modal({
    title: 'Menu',
    body: h('div', { class: 'pick-grid' },
      h('button', { class: 'pick', onclick: () => { m.close(); openLookup(); } }, '🔍 Card lookup'),
      h('button', { class: 'pick', onclick: () => { m.close(); openDice(); } }, '🎲 Dice & coin'),
      h('button', { class: 'pick', onclick: () => { m.close(); voiceHelp(); } }, '🎤 Voice commands'),
      h('button', { class: 'pick', onclick: () => { m.close(); micPicker(); } }, '🎚 Microphone'),
      h('button', { class: 'pick', onclick: () => { m.close(); togglePause(); } }, game.pausedAt ? '▶ Resume clock' : '⏸ Pause clock'),
      h('button', { class: 'pick', onclick: () => { m.close(); undo(); } }, '↶ Undo last change'),
      game.turn < 0 ? h('button', { class: 'pick', onclick: () => { m.close(); chooseFirst(); } }, '🎩 Pick first player') : null,
      h('button', { class: 'pick', onclick: () => store.fullscreen() }, '⛶ Full screen'),
      h('button', { class: 'pick', onclick: () => { m.close(); go('home'); } }, '🏠 Home (game is kept)'),
      h('button', { class: 'pick', style: { color: 'var(--gold)' }, onclick: () => { m.close(); endGameDialog(); } }, '🏁 End game'))
  });
}

function openDice() {
  const out = h('div', { style: { fontSize: '80px', fontWeight: 700, textAlign: 'center', minHeight: '110px', color: 'var(--gold)' } }, '🎲');
  const roll = (label, fn) => h('button', { class: 'pick', onclick: () => {
    let k = 0; const iv = setInterval(() => { out.textContent = fn(); if (++k > 8) { clearInterval(iv); out.textContent = fn(); } }, 60);
  } }, label);
  const rnd = n => () => 1 + Math.floor(Math.random() * n);
  modal({
    title: 'Dice & coin',
    body: h('div', null, out, h('div', { class: 'pick-grid' },
      roll('Coin flip', () => (Math.random() < .5 ? 'Heads' : 'Tails')),
      roll('d6', rnd(6)), roll('d20', rnd(20)),
      roll('Random player', () => { const a = game.seats.filter(s => !s.out); return a[Math.floor(Math.random() * a.length)].name; })))
  });
}

function endGameDialog() {
  let pick = null;
  const grid = h('div', { class: 'pick-grid' });
  const draw = () => grid.replaceChildren(...game.seats.map((s, i) => h('button', {
    class: 'pick' + (pick === i ? ' chosen' : ''), style: { borderLeft: `8px solid ${s.color}` }, onclick: () => { pick = i; draw(); }
  }, s.name, h('small', null, s.out ? 'out' : s.commander))),
  h('button', { class: 'pick' + (pick === 'draw' ? ' chosen' : ''), onclick: () => { pick = 'draw'; draw(); } }, '🤝 Draw', h('small', null, 'nobody wins')));
  draw();
  modal({
    title: 'End game — who won?', wide: true, body: grid,
    actions: [
      { label: 'Throw game away', cls: 'danger', fn: () => { confirmBox('Throw this game away?', 'It will not count in the stats.', 'Throw away', () => { game = null; store.set('current', null); go('home'); }); } },
      { label: 'Save', fn: () => { if (pick === null) { toast('Pick a winner or Draw'); return false; } finishGame(pick === 'draw' ? null : pick); } },
      { label: 'Save & rematch', cls: 'gold', fn: () => { if (pick === null) { toast('Pick a winner or Draw'); return false; } finishGame(pick === 'draw' ? null : pick, true); } }
    ]
  });
}

function timeTable() {
  const rows = game.seats.map((s, i) => ({ s, ms: seatTotal(i), turns: s.turns + (i === game.turn ? 1 : 0) })).sort((a, b) => b.ms - a.ms);
  return h('table', { class: 'st time-table' },
    h('tr', null, h('th', null, 'Time at the table'), h('th', { class: 'n' }, 'Total'), h('th', { class: 'n' }, 'Turns'), h('th', { class: 'n' }, 'Avg')),
    rows.map((r, k) => h('tr', null,
      h('td', { style: { color: r.s.color } }, (k === 0 && r.ms > 60000 ? '🐢 ' : '') + r.s.name),
      h('td', { class: 'n' }, fmtDur(r.ms)), h('td', { class: 'n' }, r.turns), h('td', { class: 'n' }, r.turns ? fmtDur(r.ms / r.turns) : '–'))));
}

function winnerShow(si) {
  const s = game.seats[si];
  const win = mascotEl('pop', { entrance: false, personality: false });
  win._rig?.focus(s.colors); win._rig?.react('orbit'); win._rig?.react('surge');
  modal({
    title: '', closable: true, rot: seatRot(si) === 180 ? 180 : 0,
    body: h('div', { class: 'hat-show' },
      win,
      h('div', { class: 'big-name', style: { color: s.color } }, s.name + ' wins!'),
      h('div', { style: { fontSize: '22px', color: 'var(--muted)' } }, s.commander || ''),
      h('div', { style: { fontSize: '18px', color: 'var(--muted)' } }, `${game.round} round${game.round === 1 ? '' : 's'} · ${fmtDur(gameElapsed(), true)}`),
      timeTable()),
    actions: [{ label: 'Back to table' }, { label: 'Save', fn: () => finishGame(si) }, { label: 'Save & rematch', cls: 'gold', fn: () => finishGame(si, true) }]
  });
}

function finishGame(winnerSi, again) {
  if (game.turn >= 0 && !game.pausedAt) { const c = game.seats[game.turn]; c.turns++; c.turnMs += turnElapsed(); }
  const n = game.seats.length;
  const record = {
    id: game.id, date: game.startedAt || game.createdAt, endedAt: Date.now(), durationMs: gameElapsed(),
    rounds: game.round, startLife: game.startLife, winner: winnerSi == null ? null : game.seats[winnerSi].playerId,
    players: game.seats.map((s, i) => ({
      playerId: s.playerId, guest: !!s.guest, name: s.name, deckId: s.deckId, commander: s.commander, colors: s.colors,
      place: i === winnerSi ? 1 : s.out ? n - s.outOrder + 1 : 2,
      out: s.out, outRound: s.outRound, outHow: s.outHow, outBy: s.outBy != null ? game.seats[s.outBy].playerId : null,
      finalLife: s.life, turns: s.turns, turnMs: s.turnMs, firstPlayer: i === game.firstSeat,
      cmdDealt: game.seats.reduce((a, o) => a + (o.cmd[i] || 0), 0)
    }))
  };
  games.push(record);
  saveGames();
  game = null; store.set('current', null);
  $('#modal-root').replaceChildren();
  if (again) { toast('Saved. Rematch!'); rematch(); return; }
  go('stats');
  toast('Game saved to the stats');
}

// ---------- card lookup ----------
function openLookup() {
  const input = h('input', { type: 'text', placeholder: 'Card name…', autocomplete: 'off', spellcheck: 'false' });
  const sugg = h('div', { class: 'suggest' });
  const result = h('div');
  let t;
  input.addEventListener('input', () => {
    clearTimeout(t);
    const q = input.value.trim();
    if (q.length < 2) { sugg.replaceChildren(); return; }
    t = setTimeout(async () => {
      try {
        const list = await store.autocomplete(q);
        if (input.value.trim() !== q) return;
        sugg.replaceChildren(...list.slice(0, 8).map(name => h('button', { onclick: () => show(name) }, name)));
      } catch { sugg.replaceChildren(h('div', { class: 'hint' }, 'No connection to Scryfall.')); }
    }, 220);
  });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && input.value.trim()) show(input.value.trim()); });
  async function show(name) {
    sugg.replaceChildren(); input.value = name; input.blur();
    result.replaceChildren(h('p', { class: 'hint' }, 'Pulling it out of the hat…'));
    let c;
    try { c = await store.card(name); } catch { c = { error: 'No connection to Scryfall.' }; }
    if (c.error) { result.replaceChildren(h('p', { class: 'hint' }, c.error)); return; }
    const faces = c.card_faces && !c.image_uris ? c.card_faces : [c];
    const textFaces = c.card_faces || [c];
    result.replaceChildren(h('div', { class: 'lookup-card' },
      h('div', { class: 'faces' }, faces.map(f => f.image_uris ? h('img', { src: f.image_uris.normal, alt: f.name }) : null)),
      h('div', { class: 'oracle' }, textFaces.map(f => h('div', null,
        h('h4', null, f.name, ' ', h('span', { style: { color: 'var(--muted)', fontSize: '18px' } }, f.mana_cost || '')),
        h('div', { class: 'tl' }, f.type_line || ''),
        h('p', null, f.oracle_text || ''),
        f.power != null ? h('div', { class: 'pt' }, f.power + '/' + f.toughness) : null,
        f.loyalty != null ? h('div', { class: 'pt' }, 'Loyalty ' + f.loyalty) : null)),
        h('div', { class: 'legal' }, 'Commander: ' + (c.legalities?.commander === 'legal' ? 'legal' : (c.legalities?.commander || '?').replace('_', ' '))))));
  }
  modal({ title: 'Card lookup', wide: true, body: h('div', null, h('div', { class: 'field', style: { marginBottom: 0 } }, input), sugg, result) });
  setTimeout(() => input.focus(), 50);
}

// Commander search used when adding decks: resolves to {commander, colors, art}.
function commanderSearch(onPick, initial = '') {
  const input = h('input', { type: 'text', placeholder: 'Search your commander…', value: initial, autocomplete: 'off', spellcheck: 'false' });
  const sugg = h('div', { class: 'suggest' });
  let t;
  input.addEventListener('input', () => {
    clearTimeout(t);
    const q = input.value.trim();
    if (q.length < 2) { sugg.replaceChildren(); return; }
    t = setTimeout(async () => {
      try {
        const list = await store.autocomplete(q);
        if (input.value.trim() !== q) return;
        sugg.replaceChildren(...list.slice(0, 7).map(name => h('button', { onclick: () => choose(name) }, name)));
      } catch { sugg.replaceChildren(h('div', { class: 'hint' }, 'Offline: the name will be saved as typed.')); }
    }, 220);
  });
  async function choose(name) {
    input.value = name; sugg.replaceChildren(h('div', { class: 'hint' }, 'Looking it up…'));
    let c;
    try { c = await store.card(name); } catch { c = null; }
    sugg.replaceChildren();
    if (!c || c.error) { onPick({ commander: name, colors: [], art: '' }); return; }
    const img = c.image_uris || (c.card_faces && c.card_faces[0].image_uris) || {};
    onPick({ commander: c.name, colors: c.color_identity || [], art: img.art_crop || '' });
  }
  return { el: h('div', null, input, sugg), input, typed: () => input.value.trim() };
}

// ---------- roster ----------
function editPlayer(p, done) {
  const isNew = !p;
  const draft = p ? { ...p } : { id: uid(), name: '', color: COLORS[roster.players.length % COLORS.length], decks: [] };
  const name = h('input', { type: 'text', value: draft.name, placeholder: 'Name', autocomplete: 'off' });
  const spoken = h('input', { type: 'text', value: draft.say || '', placeholder: 'Same as the name', autocomplete: 'off' });
  const spokenHint = h('div', { class: 'hint' });
  const drawSpoken = async () => { spokenHint.textContent = await spokenNote(spoken.value.trim() || name.value.trim()); };
  let spokenTimer; for (const el of [name, spoken]) el.addEventListener('input', () => { clearTimeout(spokenTimer); spokenTimer = setTimeout(drawSpoken, 300); });
  drawSpoken();
  const sw = h('div', { class: 'swatches' });
  const drawSw = () => sw.replaceChildren(...COLORS.map(c => h('button', { class: 'swatch' + (c === draft.color ? ' on' : ''), style: { background: c }, onclick: () => { draft.color = c; drawSw(); } })));
  drawSw();
  modal({
    title: isNew ? 'New player' : 'Edit player',
    body: h('div', null, h('div', { class: 'field' }, h('label', null, 'Name'), name),
      h('div', { class: 'field' }, h('label', null, 'Voice name (what you call them out loud)'), spoken, spokenHint),
      h('div', { class: 'field' }, h('label', null, 'Color'), sw)),
    actions: [
      !isNew ? { label: 'Delete', cls: 'danger', fn: () => { confirmBox(`Delete ${p.name}?`, 'Their decks go too. Past games stay in the stats.', 'Delete', () => { roster.players = roster.players.filter(x => x.id !== p.id); saveRoster(); renderRoster(); }); } } : null,
      { label: 'Save', cls: 'gold', fn: () => {
        draft.name = name.value.trim(); draft.say = spoken.value.trim();
        if (!draft.name) { toast('Give them a name'); return false; }
        if (isNew) roster.players.push(draft); else Object.assign(p, draft);
        saveRoster(); renderRoster(); done && done(isNew ? draft : p);
      } }
    ].filter(Boolean)
  });
  setTimeout(() => name.focus(), 50);
}

function editDeck(p, d, done) {
  const isNew = !d;
  let picked = d ? { commander: d.commander, colors: d.colors, art: d.art } : null;
  const preview = h('div');
  const drawPreview = () => preview.replaceChildren(picked ? h('div', { class: 'deck', style: { backgroundImage: picked.art ? `url("${picked.art}")` : '', marginTop: '10px' } },
    h('b', null, picked.commander), h('small', null, pips(picked.colors))) : '');
  const search = commanderSearch(r => { picked = r; drawPreview(); }, d ? d.commander : '');
  const nick = h('input', { type: 'text', value: d ? d.nick || '' : '', placeholder: 'e.g. "Bunny tribal"', autocomplete: 'off' });
  drawPreview();
  modal({
    title: isNew ? `New deck for ${p.name}` : 'Edit deck', wide: true,
    body: h('div', null, h('div', { class: 'field' }, h('label', null, 'Commander'), search.el), preview,
      h('div', { class: 'field', style: { marginTop: '14px' } }, h('label', null, 'Deck nickname (optional)'), nick)),
    actions: [
      !isNew ? { label: 'Delete deck', cls: 'danger', fn: () => { confirmBox('Delete this deck?', 'Past games stay in the stats.', 'Delete', () => { p.decks = p.decks.filter(x => x.id !== d.id); saveRoster(); renderRoster(); }); } } : null,
      { label: 'Save deck', cls: 'gold', fn: () => {
        if (!picked && search.typed()) picked = { commander: search.typed(), colors: [], art: '' };
        if (!picked) { toast('Pick a commander'); return false; }
        const deck = d || { id: uid() };
        Object.assign(deck, picked, { nick: nick.value.trim() });
        if (isNew) p.decks.push(deck);
        saveRoster(); renderRoster(); done && done(deck);
      } }
    ].filter(Boolean)
  });
  setTimeout(() => search.input.focus(), 50);
}

function renderRoster() {
  const list = $('#roster-list');
  if (!roster.players.length) {
    list.replaceChildren(h('div', { class: 'empty' }, mascotEl('', { entrance: false }), h('p', null, 'No one in the hat yet. Add your regulars and their decks.')));
    return;
  }
  list.replaceChildren(...roster.players.map(p => h('div', { class: 'player-card', style: { '--pc': p.color } },
    h('div', { class: 'pc-head' }, h('h3', null, p.name), h('button', { class: 'pill', onclick: () => editPlayer(p) }, 'Edit')),
    h('div', { class: 'deck-row' },
      p.decks.map(d => h('button', { class: 'deck', style: { backgroundImage: d.art ? `url("${d.art}")` : '' }, onclick: () => editDeck(p, d) },
        h('b', null, d.nick || d.commander), h('small', null, d.nick ? d.commander + ' ' : '', pips(d.colors)))),
      h('button', { class: 'deck add', onclick: () => editDeck(p, null) }, '+ Add deck')))));
}
$('#add-player-btn').addEventListener('click', () => editPlayer(null));

// ---------- stats ----------
let statsRange = 'all';
function renderStats() {
  const rangeEl = $('#stats-range');
  rangeEl.replaceChildren(...[['night', 'Last night'], ['30', '30 days'], ['all', 'All time']].map(([k, l]) =>
    h('button', { class: 'chip' + (statsRange === k ? ' on' : ''), onclick: () => { statsRange = k; renderStats(); } }, l)));
  let list = games.slice().sort((a, b) => b.date - a.date);
  if (statsRange === '30') list = list.filter(g => g.date > Date.now() - 30 * 864e5);
  if (statsRange === 'night' && list.length) {
    // a "night" is every game within 12 hours before the latest one
    const last = list[0].date;
    list = list.filter(g => g.date > last - 12 * 36e5);
  }
  const body = $('#stats-body');
  if (!list.length) {
    body.replaceChildren(h('div', { class: 'empty' }, mascotEl('', { entrance: false }), h('p', null, 'No games yet. Finish a game and it lands here.')));
    return;
  }
  const P = new Map(), D = new Map();
  for (const g of list) for (const pl of g.players) {
    if (pl.guest) continue;
    const p = P.get(pl.playerId) || { name: pl.name, games: 0, wins: 0, kills: 0, turns: 0, turnMs: 0, places: 0 };
    p.name = findPlayer(pl.playerId)?.name || pl.name;
    p.games++; if (g.winner === pl.playerId) p.wins++;
    p.turns += pl.turns || 0; p.turnMs += pl.turnMs || 0; p.places += pl.place || 0;
    P.set(pl.playerId, p);
    if (pl.outBy) { const k = P.get(pl.outBy) || { name: '', games: 0, wins: 0, kills: 0, turns: 0, turnMs: 0, places: 0 }; k.kills++; P.set(pl.outBy, k); }
    const key = pl.deckId || 'x' + pl.playerId + pl.commander;
    if (!pl.commander) continue;
    const d = D.get(key) || { commander: pl.commander, owner: pl.name, colors: pl.colors, games: 0, wins: 0 };
    d.games++; if (g.winner === pl.playerId) d.wins++;
    D.set(key, d);
  }
  const pct = (w, n) => (n ? Math.round((w / n) * 100) : 0);
  const players = [...P.values()].filter(p => p.games).sort((a, b) => pct(b.wins, b.games) - pct(a.wins, a.games) || b.wins - a.wins);
  const decks = [...D.values()].sort((a, b) => b.wins - a.wins || pct(b.wins, b.games) - pct(a.wins, a.games));
  const longest = list.reduce((a, g) => (g.durationMs > a.durationMs ? g : a), list[0]);
  const avgMs = list.reduce((a, g) => a + g.durationMs, 0) / list.length;
  const avgRounds = list.reduce((a, g) => a + g.rounds, 0) / list.length;
  const killer = [...P.values()].sort((a, b) => b.kills - a.kills)[0];
  const slow = players.filter(p => p.turns).sort((a, b) => b.turnMs / b.turns - a.turnMs / a.turns)[0];
  const nameOf = id => findPlayer(id)?.name || list.flatMap(g => g.players).find(p => p.playerId === id)?.name || '?';

  body.replaceChildren(
    h('div', { class: 'tiles' },
      h('div', { class: 'tile' }, h('div', { class: 'k' }, 'Games'), h('div', { class: 'v' }, list.length)),
      h('div', { class: 'tile' }, h('div', { class: 'k' }, 'Avg game'), h('div', { class: 'v' }, fmtDur(avgMs, true)), h('div', { class: 's' }, avgRounds.toFixed(1) + ' rounds')),
      h('div', { class: 'tile' }, h('div', { class: 'k' }, 'Longest game'), h('div', { class: 'v' }, fmtDur(longest.durationMs, true)), h('div', { class: 's' }, new Date(longest.date).toLocaleDateString())),
      killer && killer.kills ? h('div', { class: 'tile' }, h('div', { class: 'k' }, 'Most knockouts'), h('div', { class: 'v' }, killer.name), h('div', { class: 's' }, killer.kills + ' KOs')) : null,
      slow ? h('div', { class: 'tile' }, h('div', { class: 'k' }, 'Slowest turns'), h('div', { class: 'v' }, slow.name), h('div', { class: 's' }, fmtDur(slow.turnMs / slow.turns) + ' a turn')) : null),
    h('div', { class: 'stat-grid' },
      h('div', { class: 'card-box' }, h('h3', null, 'Players'),
        h('table', { class: 'st' }, h('tr', null, h('th', null, 'Player'), h('th', { class: 'n' }, 'Games'), h('th', { class: 'n' }, 'Wins'), h('th', { class: 'n' }, 'Win %'), h('th', { class: 'n' }, 'KOs'), h('th', { class: 'n' }, 'Avg turn'), h('th', { class: 'n' }, 'Total time')),
          players.map(p => h('tr', null,
            h('td', null, p.name, h('div', { class: 'bar-mini' }, h('i', { style: { width: pct(p.wins, p.games) + '%' } }))),
            h('td', { class: 'n' }, p.games), h('td', { class: 'n' }, p.wins), h('td', { class: 'n' }, pct(p.wins, p.games) + '%'),
            h('td', { class: 'n' }, p.kills), h('td', { class: 'n' }, p.turns ? fmtDur(p.turnMs / p.turns) : '–'), h('td', { class: 'n' }, fmtDur(p.turnMs)))))),
      h('div', { class: 'card-box' }, h('h3', null, 'Decks'),
        h('table', { class: 'st' }, h('tr', null, h('th', null, 'Commander'), h('th', { class: 'n' }, 'Games'), h('th', { class: 'n' }, 'Wins'), h('th', { class: 'n' }, 'Win %')),
          decks.map(d => h('tr', null,
            h('td', null, d.commander, ' ', pips(d.colors), h('div', { class: 'hint', style: { fontSize: '14px' } }, d.owner)),
            h('td', { class: 'n' }, d.games), h('td', { class: 'n' }, d.wins), h('td', { class: 'n' }, pct(d.wins, d.games) + '%'))))),
      h('div', { class: 'card-box', style: { gridColumn: '1 / -1' } }, h('h3', null, 'Games'),
        list.map(g => {
          const w = g.players.find(p => p.playerId === g.winner);
          return h('div', { class: 'game-row' },
            h('div', null,
              h('div', { class: 'gw' }, w ? `🏆 ${nameOf(w.playerId)}` + (w.commander ? ` · ${w.commander}` : '') : '🤝 Draw'),
              h('div', { class: 'gd' }, `${new Date(g.date).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · ${g.players.length} players · ${g.rounds} rounds · ${fmtDur(g.durationMs, true)} · ` +
                g.players.slice().sort((a, b) => a.place - b.place).map(p => nameOf(p.playerId)).join(', '))),
            h('button', { title: 'Delete game', onclick: () => confirmBox('Delete this game?', 'It comes out of the stats for good.', 'Delete', () => { games = games.filter(x => x.id !== g.id); saveGames(); renderStats(); }) }, '🗑'));
        })))
  );
}

// ---------- voice commands ----------
// Say "Rabbit" and a command, or hold a finger on the table rabbit and talk.  Listening: voice/voice.js, meaning: voice/commands.js.
let vocab = null;
const loadVocab = () => vocab || (vocab = fetch('../assets/voice/words.txt').then(r => r.text()).then(t => new Set(t.split('\n'))).catch(() => { vocab = null; return new Set(); }));
const likeCache = new Map();
// a name as words the engine knows, with sound-alikes for the ones it does not
function spokenWords(name, known) {
  return VoiceCommands.words(name).map(w => {
    if (known.has(w)) return w;
    if (!likeCache.has(w)) likeCache.set(w, VoiceCommands.soundAlike(w, known));
    return likeCache.get(w);
  });
}
async function spokenNote(name) {
  if (!name) return '';
  const known = await loadVocab();
  if (!known.size) return '';
  const w = VoiceCommands.words(name), s = spokenWords(name, known);
  if (!s.length || s.includes(null)) return 'The rabbit does not know that word. Type something that sounds like it, using ordinary words.';
  return s.join(' ') === w.join(' ') ? `The rabbit knows "${s.join(' ')}".` : `The rabbit will listen for "${s.join(' ')}". If that sounds wrong, type a closer sound-alike.`;
}
async function voiceSync() {
  if (settings.voice === false || !game) { Voice.stop(); return; }
  const known = await loadVocab();
  if (!known.size) { Voice.on.state('error', 'The voice files are missing (run: npm run voice)'); return; }
  if (!game || !$('#table').classList.contains('active')) return;
  drawMic();
  Voice.start(VoiceCommands.aliases(game.seats.map(s => {
    const w = spokenWords(findPlayer(s.playerId)?.say || s.name, known);
    return { name: s.name, say: w.includes(null) ? ' ' : w.join(' ') };
  }), known));
}
function drawMic() {
  const b = $('#table .mic-btn');
  if (!b) return;
  b.className = 'mic-btn ' + Voice.state + (Voice.listening ? ' live' : '');
}
function toggleVoice() {
  settings.voice = Voice.state === 'off' || Voice.state === 'error';
  saveSettings(); voiceSync();
  toast(settings.voice ? 'Voice on: say "Rabbit" or "Robot" and a command, or hold the rabbit' : 'Voice off: the microphone is closed');
}
Voice.on.note = text => toast(text);
Voice.on.state = (s, why) => { drawMic(); if (s === 'error') toast(why); };

// The strip over the names in the hub, one copy facing each side of the table: what is being heard, then what was done.
const heardStrip = () => h('button', { class: 'heard', hidden: true, onclick: undoHeard });
let heardTimer, heardSnap = null;
function showHeard(text, { undoable = false, ms = 5000, cls = '', small = '' } = {}) {
  clearTimeout(heardTimer); stopAsking();
  heardSnap = undoable ? undoStack[undoStack.length - 1] : null;
  $$('#table .heard').forEach(el => {
    el.hidden = false; el.className = 'heard ' + cls;
    el.replaceChildren(h('b', null, text), undoable || small ? h('small', null, small || 'tap here to undo') : '');
  });
  if (ms) heardTimer = setTimeout(hideHeard, ms);
}
function hideHeard() { clearTimeout(heardTimer); stopAsking(); heardSnap = null; $$('#table .heard').forEach(el => { el.hidden = true; }); }
function undoHeard() {
  if ($('#table .voice-pick')) return hideHeard();
  if (!heardSnap) return;
  const ours = heardSnap === undoStack[undoStack.length - 1];
  hideHeard();
  if (ours) undo(); else toast('Something else changed since. Use ↶ to step back');
}
Voice.on.listen = on => {
  hubRig()?.listen(on); drawMic();
  $('#table .hub')?.classList.toggle('listening', on);
  if (on) showHeard('Listening…', { ms: 0, cls: 'live' }); else if ($('#table .heard.live')) hideHeard();
};
Voice.on.partial = text => { if (Voice.listening) showHeard(text || 'Listening…', { ms: 0, cls: 'live' }); };
Voice.on.miss = text => { hubRig()?.feel('huh'); showHeard(text === 'undo' ? 'Say "undo that"' : text ? `Didn't get that: "${text}"` : 'Didn\'t catch that', { ms: 3000, cls: 'miss' }); };
Voice.on.command = cmd => {
  if (!game || !$('#table').classList.contains('active')) return;
  if (cmd.who === null || cmd.from === null) return askPlayer(cmd);
  doVoice(cmd);
};
function doVoice(cmd) {
  const r = runVoice(cmd);
  hubRig()?.feel(r.no ? 'huh' : 'heard');
  showHeard(r.no || r.did, { undoable: !!r.undoable, cls: r.no ? 'miss' : 'done' });
}

// The amount was clear but not the player ("minus five", "I take three", a name that was not recognized): every player's
// panel becomes one big button, and the tapped one gets it.
const stopAsking = () => $$('#table .voice-pick').forEach(el => el.remove());
function askPlayer(cmd) {
  const key = cmd.who === null ? 'who' : 'from';
  const signed = (cmd.n < 0 ? '−' : '+') + Math.abs(cmd.n);
  const what = key === 'from' ? `${game.seats[cmd.who].name}: ${cmd.n} commander damage` : cmd.type === 'life' ? signed + ' life' : cmd.type === 'set' ? `Life total ${cmd.n}`
    : cmd.type === 'cmd' ? `${cmd.n} commander damage from ${game.seats[cmd.from].name}` : cmd.type === 'drain' ? `${game.seats[cmd.from].name} drains ${cmd.n}` : `${cmd.set ? cmd.n : signed} ${cmd.type === 'exp' ? 'experience' : cmd.type}`;
  hubRig()?.feel('heard');
  showHeard(what + (key === 'from' ? ' from who?' : ' for who?'), { ms: 9000, cls: 'live', small: 'tap a player, or tap here to cancel' });
  game.seats.forEach((s, i) => {
    if (s.out || i === (key === 'who' ? cmd.from : cmd.who)) return;
    seatEls[i].append(h('button', { class: 'voice-pick', onclick: () => doVoice({ ...cmd, [key]: i }) }, h('b', null, key === 'from' ? s.name : what), h('span', null, key === 'from' ? 'tap if it was them' : `tap for ${s.name}`)));
  });
}

// Does one command.  -> { did, undoable } or { no: why not }
function runVoice(c, more = false) {
  const seats = game.seats, name = i => seats[i].name;
  const oneStep = () => { if (more) return; lastUndoKey = ''; pushUndo('voice' + Date.now()); };
  if (c.type === 'many') {      // "Logan loses five and Ash gains five": one undo step for both
    const done = [];
    for (const x of c.list) {
      const r = runVoice(x, done.some(d => d.undoable));
      if (r.no) return done.length ? { did: done.map(d => d.did).join(', ') + '. ' + r.no, undoable: done.some(d => d.undoable) } : r;
      done.push(r);
    }
    return { did: done.map(d => d.did).join(', '), undoable: done.some(d => d.undoable) };
  }
  if (typeof c.who === 'number' && seats[c.who].out) return { no: name(c.who) + ' is already out' };
  const list = Array.isArray(c.who) ? c.who.filter(i => !seats[i].out) : c.who === 'all' || c.who === 'others' ? seats.map((_, i) => i).filter(i => !seats[i].out && !(c.who === 'others' && i === game.turn)) : [c.who];
  if (c.who === 'others' && game.turn < 0) return { no: 'Nobody has a turn yet' };
  if (c.who !== undefined && !list.length) return { no: 'They are already out' };
  const label = Array.isArray(c.who) ? (list.length > 2 && list.length === seats.filter(s => !s.out).length - 1 ? 'Everyone but ' + name(seats.findIndex((s, i) => !s.out && !list.includes(i))) : list.map(name).join(' & ')) : c.who === 'all' ? 'Everyone' : c.who === 'others' ? `Everyone but ${seats[game.turn]?.name}` : seats[c.who]?.name;
  const signed = n => (n < 0 ? '−' : '+') + Math.abs(n);
  switch (c.type) {
    case 'pass': {
      if (game.turn < 0) return { no: 'Pick who goes first' };
      passTurn(); return { did: `${name(game.turn)}'s turn`, undoable: true };
    }
    case 'undo': if (!undoStack.length) return { no: 'Nothing to undo' }; undo(); return { did: 'Undone' };
    case 'pause': case 'resume':
      if (game.turn < 0) return { no: 'The clock has not started' };
      if (!!game.pausedAt === (c.type === 'pause')) return { no: c.type === 'pause' ? 'Already paused' : 'Already running' };
      togglePause(); return { did: c.type === 'pause' ? 'Paused' : 'Clock running' };
    case 'coin': return { did: 'Coin: ' + (Math.random() < .5 ? 'heads' : 'tails') };
    case 'dice': return { did: `d${c.sides}: ${1 + Math.floor(Math.random() * c.sides)}` };
    case 'life': case 'set': {
      const by = i => (c.type === 'set' ? c.n - seats[i].life : c.n);
      if (c.type === 'set' && list.every(i => !by(i))) return { did: `${label} is at ${c.n}` };
      oneStep();
      for (const i of list) { const d = by(i); if (!d) continue; seats[i].life += d; showDelta(i, d); afterChange(i); boardEvent(i, d < 0 ? 'damage' : 'heal', d); }
      return { did: c.type === 'set' ? `${label} is at ${c.n}` : `${label} ${signed(c.n)}`, undoable: true };
    }
    case 'drain': {
      if (seats[c.from].out) return { no: name(c.from) + ' is already out' };
      oneStep();
      const change = (i, d) => { seats[i].life += d; showDelta(i, d); afterChange(i); boardEvent(i, d < 0 ? 'damage' : 'heal', d); };
      const took = list.filter(i => i !== c.from);
      took.forEach(i => change(i, -c.n));
      change(c.from, c.n);
      return { did: `${c.who === 'all' || c.who === 'others' ? 'Everyone else' : label} −${c.n}, ${name(c.from)} +${c.n}`, undoable: true };
    }
    case 'poison': case 'energy': case 'exp': {
      oneStep();
      for (const i of list) {
        const was = seats[i][c.type], d = Math.max(0, c.set ? c.n : was + c.n) - was;
        seats[i][c.type] += d; afterChange(i);
        if (c.type === 'poison' && d > 0) boardEvent(i, 'poison', d);
      }
      const what = c.type === 'exp' ? 'experience' : c.type;
      return { did: `${label}: ${c.set ? 'now ' + c.n : signed(c.n)} ${what}`, undoable: true };
    }
    case 'cmd': {
      oneStep();
      const s = seats[c.who];
      s.cmd[c.from] += c.n; s.life -= c.n; showDelta(c.who, -c.n); afterChange(c.who); boardEvent(c.who, 'cmd', c.n);
      return { did: `${label}: ${c.n} from ${name(c.from)}'s commander`, undoable: true };
    }
    case 'monarch':
      if (game.monarch === c.who) return { did: `${label} is already the monarch` };
      oneStep(); game.monarch = c.who; seats.forEach((_, i) => renderPanel(i)); saveGame(); boardEvent(c.who, 'monarch');
      return { did: `👑 ${label}`, undoable: true };
    case 'out':   // never by voice alone: this only opens the question
      if (anyModal()) return { no: 'Close the open window first' };
      askKnockout(c.who); return { did: `${label} out? Tap to confirm` };
  }
  return { no: 'Didn\'t catch that' };
}

// the table medallion; holding a finger on it is hold-to-talk (a quick tap still pokes the rabbit)
function hubMascot() {
  const el = h('div', { class: 'hub-mascot' }, mascotEl());
  let timer = 0, held = false;
  const up = () => {
    clearTimeout(timer);
    ['pointerup', 'pointercancel', 'blur'].forEach(ev => window.removeEventListener(ev, up, true));
    if (held) { held = false; Voice.hold(false); }
  };
  el.addEventListener('pointerdown', () => {
    up();
    ['pointerup', 'pointercancel', 'blur'].forEach(ev => window.addEventListener(ev, up, true));
    timer = setTimeout(() => {
      held = Voice.hold(true);
      if (!held) toast(Voice.state === 'loading' ? 'The rabbit is still waking up' : 'Voice is off. Tap 🎤 to turn it on');
    }, 350);
  });
  return el;
}

// Pick the microphone.  The bar shows what the picked one hears, so it is easy to tell which is which.
function micPicker() {
  const list = h('div', { class: 'mic-list' }), bar = h('i'), note = h('p', { class: 'hint' }, '');
  let stream = null, audio = null, frame = 0, serial = 0, heard = false;
  const close = () => { cancelAnimationFrame(frame); stream?.getTracks().forEach(t => t.stop()); audio?.close(); stream = audio = null; bar.style.width = '0'; };
  async function listen() {
    const mine = ++serial; close(); heard = false;
    note.textContent = 'Opening the microphone…';
    try {
      const got = await Voice.openMic(settings.mic);
      if (mine !== serial) return got.stream.getTracks().forEach(t => t.stop());
      stream = got.stream; audio = new AudioContext();
      const tap = audio.createAnalyser(), data = new Float32Array(1024); tap.fftSize = 1024;
      audio.createMediaStreamSource(stream).connect(tap);
      note.textContent = (got.missing ? `${settings.mic.label} is not connected. Using ${got.used}. ` : '') + 'Say something: the bar should jump.';
      let level = 0;
      const draw = () => {
        if (mine !== serial) return;
        frame = requestAnimationFrame(draw);
        tap.getFloatTimeDomainData(data);
        const db = 20 * Math.log10(Math.sqrt(data.reduce((s, x) => s + x * x, 0) / data.length) + 1e-6);
        level = Math.max(Math.min(1, Math.max(0, (db + 60) / 50)), level * .92);
        bar.style.width = (level * 100).toFixed(1) + '%';
        if (!heard && level > .5) { heard = true; note.textContent = (got.missing ? `${settings.mic.label} is not connected. ` : '') + `${got.used || 'The microphone'} hears you.`; }
      };
      draw();
    } catch (e) { if (mine === serial) note.textContent = Voice.whyNot(e); }
  }
  async function draw() {
    const mics = await Voice.mics(), cur = settings.mic;
    const on = cur && (mics.find(d => d.id === cur.id) || mics.find(d => d.label === cur.label));
    const row = (mic, label, picked, off) => h('button', { class: 'pick' + (picked ? ' on' : ''), disabled: !!off, onclick: () => choose(mic) }, label);
    list.replaceChildren(row(null, 'Windows default', !cur), ...mics.map((d, i) => row(d, d.label || `Microphone ${i + 1}`, d === on)),
      cur && !on ? row(cur, `${cur.label} (not connected)`, true, true) : '');
  }
  async function choose(mic) {
    settings.mic = mic; saveSettings(); draw(); listen();
    await Voice.useMic(mic);
    if (Voice.state === 'error' && settings.voice !== false) voiceSync();      // it may work now
  }
  const changed = () => { draw(); if (!stream?.active) listen(); };
  navigator.mediaDevices.addEventListener('devicechange', changed);
  // the window can also go away with Escape, which skips onClose
  const m = modal({
    title: 'Microphone', body: h('div', null, list, h('div', { class: 'mic-level' }, bar), note), actions: [{ label: 'Done', cls: 'gold' }]
  });
  const gone = new MutationObserver(() => {
    if (m.box.isConnected) return;
    gone.disconnect(); serial++; close(); navigator.mediaDevices.removeEventListener('devicechange', changed);
  });
  gone.observe($('#modal-root'), { childList: true });
  draw(); listen().then(draw);
}

function voiceHelp() {
  const who = game.seats.find(s => !s.guest)?.name || game.seats[0].name, other = game.seats.find(s => s.name !== who)?.name || 'Ash';
  const row = (what, ...say) => h('div', { class: 'say' }, h('b', null, what), ...say.map(s => h('span', null, s[0] === '…' ? s : `"${s}"`)));
  modal({
    title: 'Voice commands', wide: true, rot: 0,
    body: h('div', null,
      h('p', { class: 'hint', style: { fontSize: '16px', marginTop: 0 } }, 'Say "Rabbit" or "Robot" and then the command. These are examples: most normal ways of saying it work. When it is loud, hold a finger on the rabbit and just say the command. The sound stays on this laptop: nothing is recorded or sent anywhere.'),
      h('div', { class: 'say-grid' },
        row('Turns', 'Rabbit, pass turn', 'next player', 'undo that', 'take that back', 'pause the game', 'resume the game'),
        row('Lose life', `${who} loses five`, `${who} minus five`, `hit ${who} for five`, `${other} hits ${who} for six`, `five damage to ${who}`),
        row('Gain life', `${who} gains three`, `${who} plus three`, `heal ${who} for three`, `give ${who} three life`),
        row('Life total', `${who} is at twenty`, `${who} goes to twenty`, `set ${who} to twenty`),
        row('Just the number', 'minus five', 'gain three', 'I take two', '…then tap the player it is for'),
        row('More than one', 'everyone loses two', 'each opponent loses one', `${who} and ${other} lose two`, `everyone but ${who} loses three`, `${who} loses five and ${other} gains five`),
        row('Commander damage', `${who} takes seven commander damage from ${other}`, `${other} hits ${who} for seven commander`),
        row('Counters', `${who} gets two poison`, `${who} gets three energy`, `${who} is the monarch`),
        row('Other', `${other} drains ${who} for two`, 'roll a d twenty', 'flip a coin', `${who} is dead`, 'never mind')),
      h('p', { class: 'hint' }, 'If a name is not recognized, set a voice name in Roster, or use "seat one", "seat two" (seats count clockwise from the far left).')),
    actions: [{ label: 'Microphone', fn: () => { micPicker(); } }, { label: settings.voice === false ? 'Turn voice on' : 'Turn voice off', fn: toggleVoice }, { label: 'Got it', cls: 'gold' }]
  });
}

// ---------- keyboard ----------
document.addEventListener('keydown', e => {
  if (anyModal() || e.target.closest('input')) return;
  if (!$('#table').classList.contains('active')) return;
  if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); passTurn(); }
  if (e.key.toLowerCase() === 'z' && e.ctrlKey) undo();
});

// ---------- dev: mascot action panel (Ctrl+Shift+M, only when running from source) ----------
function mascotDevPanel() {
  let panel = null;
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm')) return;
    if (panel) { panel.remove(); panel = null; return; }
    const out = h('pre', { class: 'dev-out' }, '');
    const btn = (label, fn) => h('button', { class: 'chip', onclick: fn }, label);
    panel = h('div', { class: 'dev-panel' },
      h('b', null, 'Mascot (dev)'),
      ...MascotRig.actions.map(a => btn(a, () => MascotRig.playAll(a))),
      ...Object.keys(MascotRig.missing).map(a => h('button', { class: 'chip', disabled: true, title: 'needs art: ' + MascotRig.missing[a] }, a + ' (no art)')),
      btn('Replay entrance', () => MascotRig.entranceAll()),
      btn('Motion: ' + (settings.mascotMotion || 'auto'), async e => {
        const order = ['auto', 'full', 'gentle', 'still'];
        settings.mascotMotion = order[(order.indexOf(settings.mascotMotion || 'auto') + 1) % order.length];
        await store.set('settings', settings);
        e.target.textContent = 'Motion: ' + settings.mascotMotion;
        $('#home-mascot').replaceChildren(mascotEl());
      }),
      btn('Frame stats', () => { out.textContent = [...MascotRig.live].map(r => JSON.stringify(r.stats())).join('\n'); }),
      out);
    document.body.append(panel);
  });
}

// ---------- boot ----------
(async function boot() {
  roster = (await store.get('roster')) || { players: [] };
  games = (await store.get('games')) || [];
  settings = Object.assign(settings, (await store.get('settings')) || {});
  Voice.useMic(settings.mic || null);
  game = await store.get('current');
  setupSeats = (settings.seats || []).map(s => (s && findPlayer(s.playerId) ? s : null));
  try { MASCOT = (await store.mascot?.()) || MASCOT; } catch {}
  $('#home-mascot').replaceChildren(mascotEl());
  renderHome();
  try { if (await store.dev?.()) mascotDevPanel(); } catch {}
})();
