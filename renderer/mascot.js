'use strict';
/*
  Mascot rig — draws the layered mascot with WebGL and runs its moves on one requestAnimationFrame clock.

  Layers come from assets/mascot/ (made by tools/mascot-src/cut.py from the approved master):
    base   master with the cards removed; breathing / head motion is a smooth warp of the region above the hat brim
    eyes   red glow (additive, for intensity) and a socket-colored lid (top-down wipe, for blinks and narrowing)
    cards  the five mana cards, each moving on its own pivot
  plus procedural effects: smoke pulse (in the base shader), card auras and sparks (soft additive sprites).

  States: loading -> entrance -> idle -> personality -> idle.  Actions need art to exist; ones that need layers we
  do not have yet (yawn, hatSurprise) are listed in MascotRig.missing and are never scheduled.

  MascotRig.create({ entrance, personality, motion })   motion: 'auto' | 'full' | 'gentle' | 'still'
  'auto' is full motion, or gentle (breathing, blinks, card float; no entrance, actions or sparks) under prefers-reduced-motion. -> { el, play(name), entrance(), destroy(), stats() }
*/
(() => {
  const ROOT = '../assets/mascot/';
  const SIZE = 1254;
  const TAU = Math.PI * 2;

  // ---------- easing / timing helpers ----------
  const clamp01 = x => (x < 0 ? 0 : x > 1 ? 1 : x);
  const seg = (t, a, b) => clamp01((t - a) / (b - a));
  const lerp = (a, b, t) => a + (b - a) * t;
  const E = {
    inOut: t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
    out: t => 1 - (1 - t) ** 3,
    in: t => t * t * t,
    back: t => { const c = 1.9, c3 = c + 1; return 1 + c3 * (t - 1) ** 3 + c * (t - 1) ** 2; }
  };
  // envelope: ramps up over [a,b], holds, ramps down over [c,d]
  const env = (t, a, b, c, d, f = E.inOut) => (t < b ? f(seg(t, a, b)) : t < c ? 1 : 1 - f(seg(t, c, d)));
  const rand = (a, b) => a + Math.random() * (b - a);

  // ---------- shared assets ----------
  let assetsP = null;
  function loadAssets() {
    if (assetsP) return assetsP;
    const img = f => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = ROOT + f; });
    assetsP = fetch(ROOT + 'manifest.json').then(r => r.json()).then(async m => {
      const files = ['base.webp', ...Object.values(m.cards).map(c => c.file), ...Object.values(m.eyes).flatMap(e => [e.glow, e.lid])];
      const images = {};
      await Promise.all(files.map(async f => { images[f] = await img(f); }));
      return { m, images };
    });
    return assetsP;
  }

  // ---------- shaders ----------
  const VS = `attribute vec2 pos; attribute vec2 uvIn; varying vec2 uv;
    void main(){ uv = uvIn; gl_Position = vec4(pos, 0.0, 1.0); }`;
  const NOISE = `
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }`;
  const FS_BASE = `precision mediump float; varying vec2 uv; uniform sampler2D tex;
    uniform float lift, tilt, brim, aura, reveal, time, earAng, squash; uniform vec2 neck, earPivot; uniform vec4 body, ear;
    uniform vec4 holes[5];   // card homes: x, y, radius (uv), how far the card is away (0..1)
    ${NOISE}
    vec2 rot(vec2 p, vec2 c, float a){ vec2 r = p - c; return c + vec2(r.x * cos(a) - r.y * sin(a), r.x * sin(a) + r.y * cos(a)); }
    void main(){
      vec2 d = (uv - body.xy) / body.zw;
      float w = smoothstep(1.0, 0.5, length(d)) * smoothstep(brim, brim - 0.13, uv.y);
      vec2 q = uv;
      // ear: a soft region around the floppy ear swings about its root (applied before the head motion it rides on)
      float we = smoothstep(1.0, 0.45, length((uv - ear.xy) / ear.zw));
      q = rot(q, earPivot, -earAng * we);
      q.y += lift * w;
      // squash and stretch on the hat brim (taps, flinches): squash > 0 is shorter and wider
      q.y = brim + (q.y - brim) * (1.0 + squash * w);
      q.x = body.x + (q.x - body.x) * (1.0 - squash * 0.6 * w);
      q = rot(q, neck, -tilt * w);
      vec4 c = texture2D(tex, q);
      float smoke = clamp((c.r - max(c.g, c.b)) * 2.4, 0.0, 1.0);
      c.rgb += c.rgb * smoke * aura;
      // where a card has left its spot, its painted aura would hang there like a ghost: sink it into dark smoke
      for (int i = 0; i < 5; i++) {
        float k = holes[i].w * smoothstep(holes[i].z, holes[i].z * 0.45, length((uv - holes[i].xy) * vec2(1.0, 1.0)));
        float n = vnoise(uv * 14.0 + time * 0.4);
        c.rgb = mix(c.rgb, vec3(0.16, 0.015, 0.03) * (0.6 + 0.8 * n) + c.rgb * 0.1, k * 0.92);
      }
      // entrance: everything above a noisy line rising from the bottom is still smoke-dark
      float line = 1.08 - reveal * 1.16 + (vnoise(vec2(uv.x * 9.0, time * 1.5)) - 0.5) * 0.05;
      float vis = smoothstep(line - 0.015, line + 0.015, uv.y);
      float edge = (1.0 - abs(uv.y - line) / 0.03) * step(abs(uv.y - line), 0.03) * step(0.001, reveal) * step(reveal, 0.999);
      gl_FragColor = vec4(c.rgb * vis + vec3(1.0, 0.18, 0.1) * edge * 0.9, 1.0);
    }`;
  const FS_SPRITE = `precision mediump float; varying vec2 uv; uniform sampler2D tex;
    uniform float alpha, wipe, dissolve, boost; uniform vec3 edgeColor;
    ${NOISE}
    void main(){
      vec4 c = texture2D(tex, uv);
      float k = 1.0 - smoothstep(wipe - 0.05, wipe + 0.05, uv.y);
      float n = vnoise(uv * 7.0) * 0.65 + vnoise(uv * 19.0) * 0.35;
      float keep = smoothstep(dissolve - 0.02, dissolve + 0.02, n);
      float rim = (1.0 - smoothstep(0.0, 0.09, n - dissolve)) * step(dissolve, n) * step(0.0, dissolve);
      gl_FragColor = c * vec4(vec3(boost), 1.0) * alpha * k * keep + vec4(edgeColor * rim * c.a * alpha * 1.6, 0.0);
    }`;
  // the summoning circle under the big hat at the start of the entrance (storyboard frames 1-3)
  const FS_RING = `precision mediump float; varying vec2 uv; uniform float alpha, time;
    void main(){ float d = length(uv * 2.0 - 1.0);
      float r = 0.0;
      r += exp(-pow((d - 0.96) * 38.0, 2.0));
      r += 0.8 * exp(-pow((d - 0.80) * 45.0, 2.0)) * (0.6 + 0.4 * sin(atan(uv.y - 0.5, uv.x - 0.5) * 12.0 + time * 3.0));
      r += 0.6 * exp(-pow((d - 0.58) * 40.0, 2.0));
      r += 0.35 * smoothstep(0.6, 0.0, d);
      gl_FragColor = vec4(vec3(1.0, 0.16, 0.22) * r * alpha, 0.0); }`;
  const FS_GLOW = `precision mediump float; varying vec2 uv; uniform vec3 color; uniform float alpha;
    void main(){ float d = length(uv * 2.0 - 1.0); float a = pow(clamp(1.0 - d, 0.0, 1.0), 2.2);
      gl_FragColor = vec4(color * a * alpha, 0.0); }`;

  const CARD_COLORS = {
    white: [1.0, 0.86, 0.62], blue: [0.25, 0.5, 1.0], skull: [0.7, 0.3, 1.0], green: [0.35, 0.95, 0.35], red: [1.0, 0.15, 0.2]
  };
  // seconds; these work on the layers we have.  reap is event-only (a player knocked out), never random.
  const ACTIONS = { glare: 2.5, cardTrick: 4.0, orbit: 4.0, surge: 3.0, reap: 3.0 };
  const WEIGHTS = { glare: 25, cardTrick: 25, orbit: 20, surge: 20 };   // yawn 30 / hatSurprise 20 wait on art
  // mana color letters (Scryfall color identity) -> the card that stands for it
  const COLOR_CARD = { W: 'white', U: 'blue', B: 'skull', R: 'red', G: 'green' };
  const MISSING = { yawn: 'mouth + paw poses', hatSurprise: 'separate wearable hat, paws and the baby rabbit' };

  // piecewise eased keyframes: keys(p, [[p0, v0], [p1, v1], ...]) with p in 0..1
  const keys = (p, k) => { for (let i = 1; i < k.length; i++) if (p <= k[i][0]) return lerp(k[i - 1][1], k[i][1], E.inOut(seg(p, k[i - 1][0], k[i][0]))); return k[k.length - 1][1]; };
  // idle loop after the storyboard (idle 9 frames, 4.44 s): settle, compress, inhale, peak with ears up, cards drift up
  // together with a magic pulse, exhale, ears relax, cards return
  const IDLE = 4.5;
  const BREATH = [[0, 0], [0.12, -0.35], [0.4, 1], [0.55, 1], [0.85, 0], [1, 0]];
  const EAR_UP = [[0, 0], [0.3, 0], [0.42, 1], [0.6, 1], [0.78, 0], [1, 0]];
  const CARDS_UP = [[0, 0], [0.32, 0], [0.5, 1], [0.62, 1], [0.92, 0], [1, 0]];

  const live = new Set();

  function create(opts = {}) {
    const o = Object.assign({ entrance: true, personality: true, motion: 'auto' }, opts);
    const mode = o.motion === 'auto' ? (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'gentle' : 'full') : o.motion;
    const still = mode === 'still', gentle = mode === 'gentle';
    if (gentle) { o.entrance = false; o.personality = false; }
    const el = document.createElement('div');
    el.className = 'rig';
    const fallback = document.createElement('img');
    fallback.src = '../assets/mascot.webp'; fallback.alt = ''; fallback.className = 'rig-still';
    const canvas = document.createElement('canvas');
    el.append(fallback, canvas);

    const api = { el, play, entrance: () => !gentle && !still && startEntrance(), destroy, stats, mode, get state() { return state; }, get fx() { return fx; },   // fx: read-only, for the dev panel / tests

      // react: play a move now, or as soon as the current one ends (events from the game; at most 3 waiting)
      react(name) { if (gentle || still || !ACTIONS[name]) return; if (pending.length < 3) pending.push(name); },
      // poke: a tap in the middle of the rabbit (same as tapping its face)
      poke() { tapAt(627, 560); },
      // focus: brighten the cards of these mana colors (e.g. the active player's commander), [] to clear
      focus(colors) { focusSet = new Set((colors || []).map(c => COLOR_CARD[c]).filter(Boolean)); },
      // feel: something happened on the board. kind: damage | heal | poison | cmd | monarch | turn, n: how much
      feel,
      // lean: -1 (left) .. 1 (right), toward the active player.  danger: 0..1, how close someone is to dying
      lean(v) { fx.leanT = Math.max(-1, Math.min(1, v || 0)); },
      danger(v) { fx.dangerT = clamp01(v || 0); },
      // listen: ear up, eyes bright, circle lit while a voice command is being heard
      listen(v) { fx.listenT = v ? 1 : 0; } };
    let pending = [], focusSet = new Set();
    // the reactive layer: short impulses that ride on top of whatever move is playing (taps and board events)
    const fx = { sq: 0, sqV: 0, hop: 0, hopV: 0, eyeKick: 0, heal: 0, hat: 0, shake: 0, annoy: 0, lastTap: -9,
      danger: 0, dangerT: 0, lean: 0, leanT: 0, hurt: 0, bigAt: -99, listen: 0, listenT: 0 };
    const kick = v => { fx.sqV += v; };
    const burst = (x, y, n, color, speed = 160) => {
      for (let i = 0; i < n; i++) {
        const a = rand(0, TAU), v = rand(0.4, 1) * speed;
        sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 40, life: 0, max: rand(0.4, 0.9), size: rand(10, 22), color });
      }
    };
    const cardBy = n => A && A.cards.find(c => c.n === n);
    function flare(n, amt = 1) { const c = cardBy(n); if (c) c.fl = Math.min(1.5, (c.fl || 0) + amt); return c; }
    function flick(c) {
      c.flick = 0; c.flickDir = c.cx < 627 ? -1 : 1; c.fl = Math.min(1.5, (c.fl || 0) + 1);
      burst(c.px ?? c.cx, c.py ?? c.cy, 14, CARD_COLORS[c.n], 260);
    }
    // a tap at master coordinates: a card spins, the hat thumps, the rabbit gets more and more annoyed (Hearthstone-style)
    function tapAt(x, y) {
      if (gentle || still || !A || state === 'entrance') return;
      burst(x, y, 5, [1, 0.4, 0.15], 120);
      const busy = action && (action.name === 'orbit' || action.name === 'cardTrick');
      const card = !busy && A.cards.find(c => c.px != null && Math.hypot(x - c.px, y - c.py) < Math.max(c.w, c.h) * 0.42 * (c.psc || 1));
      if (card) { flick(card); kick(0.5); return; }
      if (y > A.m.rig.brimY + 20) {
        fx.hat = 1; kick(1.3);
        const [hx, hy] = A.m.rig.hatOpening;
        for (let i = 0; i < 16; i++) sparks.push({ x: hx + rand(-170, 170), y: hy + rand(-10, 30), vx: rand(-40, 40), vy: rand(-320, -140), life: 0, max: rand(0.6, 1.3), size: rand(12, 26), color: Math.random() < 0.7 ? [1, 0.25, 0.1] : [1, 0.6, 0.2] });
        return;
      }
      fx.annoy = Math.min(10, fx.annoy + 1); fx.lastTap = clock;
      kick(1.1 + fx.annoy * 0.08); blinkT = 0; fx.eyeKick += 0.25;
      const a = Math.round(fx.annoy);
      if (a === 4) api.react('glare');
      if (a >= 6) fx.shake = Math.min(1.2, 0.6 + (a - 6) * 0.2);
      if (a >= 9) { api.react('surge'); fx.annoy = 3; }
    }
    function feel(kind, n = 1) {
      if (gentle || still || !A) return;
      n = Math.abs(n) || 1;
      if (kind === 'damage' || kind === 'cmd') {
        kick(0.45 + Math.min(n, 10) * 0.1); fx.eyeKick += 0.35; fx.shake = Math.max(fx.shake, Math.min(0.5, n * 0.06));
        fx.hurt += n;
        if (kind === 'cmd') flare('red', 0.8);
        if (fx.hurt >= 10 && clock - fx.bigAt > 6) { fx.bigAt = clock; fx.hurt = 0; api.react(n >= 10 ? 'surge' : 'glare'); }
      } else if (kind === 'heal') {
        fx.heal = Math.min(1, fx.heal + 0.3); flare('white', 0.4); flare('green', 0.4);
      } else if (kind === 'poison') {
        const c = flare('green', 1); fx.eyeKick += 0.3; kick(0.4);
        if (c) burst(c.px ?? c.cx, c.py ?? c.cy, 10, [0.35, 1, 0.3], 180);
      } else if (kind === 'monarch') {
        const c = flare('white', 1.2); kick(0.6);
        if (c) burst(c.px ?? c.cx, c.py ?? c.cy, 18, [1, 0.8, 0.3], 240);
      } else if (kind === 'heard') {
        kick(0.9); fx.eyeKick += 0.5; fx.hopV -= 2; ['white', 'blue', 'skull', 'green', 'red'].forEach(c => flare(c, 0.5));
      } else if (kind === 'huh') {
        fx.shake = Math.max(fx.shake, 0.7); blinkT = 0;
      } else if (kind === 'turn') {
        fx.hopV -= 3.2; kick(0.5);
      }
    }
    el.addEventListener('pointerdown', e => {
      // offsetX is in the element's own (unrotated) space, so this works inside turned-around modals too
      const w = canvas.clientWidth || el.clientWidth;
      if (!w || e.target !== canvas) return api.poke();
      tapAt(e.offsetX / w * SIZE, e.offsetY / (canvas.clientHeight || w) * SIZE);
    });
    let gl, progs, tex = {}, buf, A, raf = 0, destroyed = false;
    let state = 'loading', clock = 0, last = 0, visible = true, goneFor = 0;
    let action = null, nextActionAt = rand(20, 45), lastAction = '', firstTrick = true;
    let ent = null, blinkAt = rand(1.5, 4), blinkT = -1;
    const frames = [];
    let sparks = [];

    if (!still) live.add(api);
    loadAssets().then(a => { if (!destroyed) init(a); }).catch(() => { state = 'fallback'; });

    function init(a) {
      A = a;
      gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: true });
      if (!gl) { state = 'fallback'; return; }
      const compile = (vs, fs) => {
        const p = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
          const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
          gl.attachShader(p, s);
        }
        gl.bindAttribLocation(p, 0, 'pos'); gl.bindAttribLocation(p, 1, 'uvIn');
        gl.linkProgram(p);
        const u = {};
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
        return { p, u };
      };
      try { progs = { base: compile(VS, FS_BASE), sprite: compile(VS, FS_SPRITE), glow: compile(VS, FS_GLOW), ring: compile(VS, FS_RING) }; }
      catch (e) { console.warn('mascot shader', e); state = 'fallback'; return; }
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      for (const [f, im] of Object.entries(A.images)) {
        const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        tex[f] = t;
      }
      buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
      gl.enable(gl.BLEND);
      // each card idles on its own period / phase so they never move in step
      const names = Object.keys(A.m.cards);
      A.cards = names.map((n, i) => ({ n, ...A.m.cards[n], period: 3.2 + i * 0.63, phase: i * 1.37, rotPeriod: 4.1 + i * 0.47, glowPeriod: 2.6 + i * 0.71 }));
      if (o.entrance && !still) startEntrance(); else state = 'idle';
      const io = new IntersectionObserver(es => { visible = es[0].isIntersecting; });
      io.observe(el); api._io = io;
      el.classList.add('ready');
      if (still) { resize(); render(0); return; }
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const px = Math.min(SIZE, Math.round(el.clientWidth * dpr));
      if (px > 0 && canvas.width !== px) { canvas.width = px; canvas.height = px; }
      gl.viewport(0, 0, canvas.width, canvas.height);
    }

    function loop(now) {
      if (destroyed) return;
      raf = requestAnimationFrame(loop);
      const dtMs = now - last; last = now;
      if (!el.isConnected) { goneFor += dtMs; if (goneFor > 3000) destroy(); return; }
      goneFor = 0;
      if (document.hidden || !visible || el.clientWidth === 0) return;   // paused: the clock simply stops
      const dt = Math.min(dtMs, 50) / 1000;                                 // no catch-up bursts after a pause
      frames.push(dtMs); if (frames.length > 600) frames.shift();
      clock += dt;
      resize();
      update(dt);
      render(clock);
    }

    // ---------- state machine ----------
    function startEntrance() { ent = { t0: clock }; action = null; state = 'entrance'; sparks = []; }
    function play(name) {
      if (gentle || still) return false;
      if (MISSING[name]) { console.info(`mascot: "${name}" needs art that does not exist yet: ${MISSING[name]}`); return false; }
      if (!ACTIONS[name] || state === 'entrance' || action) return false;
      const a = { name, t0: clock, dur: ACTIONS[name] };
      if (name === 'cardTrick') {
        const names = A.cards.map(c => c.n);
        a.card = firstTrick ? 'red' : names[Math.floor(Math.random() * names.length)];
        firstTrick = false;
      }
      action = a; state = 'personality'; return true;
    }
    function pickAction() {
      const pool = Object.entries(WEIGHTS).filter(([n]) => n !== lastAction);
      let r = Math.random() * pool.reduce((s, [, w]) => s + w, 0);
      for (const [n, w] of pool) { if ((r -= w) <= 0) return n; }
      return pool[0][0];
    }

    function update(dt) {
      if (state === 'entrance' && clock - ent.t0 >= 3.0) { state = 'idle'; ent = null; nextActionAt = clock + rand(20, 45); }
      if (action && clock - action.t0 >= action.dur) {
        lastAction = action.name; action = null; state = 'idle'; nextActionAt = clock + rand(20, 45);
      }
      if (state === 'idle' && pending.length) play(pending.shift());
      if (state === 'idle' && o.personality && clock >= nextActionAt) play(pickAction());
      for (const c of A.cards) {
        c.f = (c.f || 0) + ((focusSet.has(c.n) ? 1 : 0) - (c.f || 0)) * Math.min(1, dt * 2.5);
        c.fl = (c.fl || 0) * Math.exp(-dt * 1.6);
        if (c.flick >= 0) { c.flick += dt; if (c.flick > 0.9) c.flick = -1; }
      }
      // springs: squash (whole rabbit) and hop (cards), lightly damped so they wobble
      fx.sqV += (-260 * fx.sq - 9 * fx.sqV) * dt; fx.sq += fx.sqV * dt;
      fx.hopV += (-120 * fx.hop - 7 * fx.hopV) * dt; fx.hop += fx.hopV * dt;
      fx.sq = Math.max(-0.12, Math.min(0.12, fx.sq));
      const decay = k => Math.exp(-dt * k);
      fx.eyeKick *= decay(3); fx.heal *= decay(0.6); fx.hat *= decay(2.5); fx.shake *= decay(2.2); fx.hurt *= decay(0.35);
      if (clock - fx.lastTap > 2) fx.annoy = Math.max(0, fx.annoy - dt * 1.2);
      fx.danger += (fx.dangerT - fx.danger) * Math.min(1, dt * 1.5);
      fx.lean += (fx.leanT - fx.lean) * Math.min(1, dt * 2);
      fx.listen += (fx.listenT - fx.listen) * Math.min(1, dt * 9);
      // a little green and white shimmer rising while life is being gained
      if (fx.heal > 0.15 && Math.random() < dt * 30 * fx.heal) {
        sparks.push({ x: rand(350, 900), y: rand(650, 900), vx: rand(-10, 10), vy: rand(-110, -50), life: 0, max: rand(1, 1.8), size: rand(10, 18), color: Math.random() < 0.5 ? [0.4, 1, 0.45] : [1, 0.92, 0.7] });
      }
      // blinks every 3-7 s, 180 ms, never during the entrance
      if (blinkT < 0 && clock >= blinkAt && state !== 'entrance') { blinkT = 0; }
      if (blinkT >= 0) { blinkT += dt; if (blinkT > 0.18) { blinkT = -1; blinkAt = clock + rand(3, 7); } }
      // sparks: a few embers rising out of the smoke ring
      const want = gentle ? 0 : (el.clientWidth < 260 ? 8 : 18) + Math.round(14 * fx.danger);
      if (sparks.length < want && Math.random() < dt * 6) {
        const ang = rand(0, TAU), rad = rand(470, 580);
        sparks.push({ x: 627 + Math.cos(ang) * rad, y: 640 + Math.sin(ang) * rad * 0.95, vx: rand(-8, 8), vy: rand(-38, -16),
          life: 0, max: rand(2.5, 5), size: rand(10, 22), color: Math.random() < .75 ? [1, .22, .12] : Math.random() < .5 ? [1, .55, .15] : [.7, .25, 1] });
      }
      for (const s of sparks) { s.life += dt; s.x += s.vx * dt; s.y += s.vy * dt; s.vx += Math.sin(clock * 2 + s.y * .02) * dt * 6; }
      sparks = sparks.filter(s => s.life < s.max);
    }

    // ---------- drawing ----------
    const verts = new Float32Array(16);
    const X = x => (x / SIZE) * 2 - 1, Y = y => 1 - (y / SIZE) * 2;
    function quad(box, pivot, dx, dy, ang, sc) {
      const [x, y, w, h] = box, [px, py] = pivot, c = Math.cos(ang), s = Math.sin(ang);
      const pts = [[x, y, 0, 0], [x + w, y, 1, 0], [x, y + h, 0, 1], [x + w, y + h, 1, 1]];
      pts.forEach(([qx, qy, u, v], i) => {
        const rx = (qx - px) * sc, ry = (qy - py) * sc;
        verts[i * 4] = X(px + rx * c - ry * s + dx); verts[i * 4 + 1] = Y(py + rx * s + ry * c + dy);
        verts[i * 4 + 2] = u; verts[i * 4 + 3] = v;
      });
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    function sprite(file, box, pivot, { dx = 0, dy = 0, ang = 0, sc = 1, alpha = 1, wipe = 1.1, dissolve = -1, boost = 1, edge = [0, 0, 0], add = false } = {}) {
      const P = progs.sprite; gl.useProgram(P.p);
      gl.blendFunc(gl.ONE, add ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
      gl.bindTexture(gl.TEXTURE_2D, tex[file]);
      gl.uniform1f(P.u.alpha, alpha); gl.uniform1f(P.u.wipe, wipe); gl.uniform1f(P.u.dissolve, dissolve);
      gl.uniform1f(P.u.boost, boost); gl.uniform3fv(P.u.edgeColor, edge);
      quad(box, pivot, dx, dy, ang, sc);
    }
    function glow(cx, cy, r, color, alpha) {
      const P = progs.glow; gl.useProgram(P.p);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniform3fv(P.u.color, color); gl.uniform1f(P.u.alpha, alpha);
      quad([cx - r, cy - r, r * 2, r * 2], [cx, cy], 0, 0, 0, 1);
    }

    function render(t) {
      if (!gl) return;
      const m = A.m, rig = m.rig;
      const et = ent ? t - ent.t0 : 99;                // entrance time
      const at = action ? t - action.t0 : 0;           // action time
      const is = n => action && action.name === n;

      // idle channels (continuous; actions add on top)
      const ph = (t % IDLE) / IDLE;
      const cardsUp = keys(ph, CARDS_UP);
      let lift = 0.007 * keys(ph, BREATH);
      let earAng = -0.07 * keys(ph, EAR_UP) - 0.012 * Math.sin(TAU * t / 2.9) * 0.5;
      let tilt = 0.006 * Math.sin(TAU * t / 7.3);
      let aura = 0.16 + 0.1 * Math.sin(TAU * t / 6) + 0.14 * cardsUp;
      let eye = 0.22 + 0.08 * Math.sin(t * 1.3);
      let lid = blinkT >= 0 ? Math.sin(Math.PI * clamp01(blinkT / 0.18)) : 0;
      let reveal = 1, ring = 0;
      const C0 = 627, C1 = 560;                           // orbit centre, roughly the rabbit's face
      const ember = (x, y, vx, vy, max, size, color) => sparks.push({ x, y, vx, vy, life: 0, max, size, color });
      if (is('surge')) {
        // hellfire surge: smoke flares, the summoning circle lights, embers burst upward, eyes blaze
        const g = env(at, 0, 0.6, 1.8, 3.0);
        aura += 1.1 * g; eye += 1.0 * g; lift += 0.006 * g; ring = 0.85 * g; earAng -= 0.08 * g;
        if (at < 1.9 && Math.random() < 0.9) {
          const ang = rand(0, TAU), rad = rand(380, 600);
          ember(C0 + Math.cos(ang) * rad, 700 + Math.sin(ang) * rad * 0.7, rand(-25, 25), rand(-260, -120), rand(0.8, 1.6), rand(14, 30), Math.random() < .7 ? [1, .25, .1] : [1, .6, .2]);
        }
      }
      if (is('reap')) {
        // a player is out: the skull card swells in purple, the others dim, the rabbit stares
        const g = env(at, 0, 0.4, 2.0, 3.0);
        lid = Math.max(lid, 0.3 * g); eye += 1.4 * g; aura += 0.5 * g; lift -= 0.01 * g;
      }
      if (is('orbit')) eye += 0.4 * env(at, 0, 0.5, 3.2, 4.0);

      if (ent) {
        // empty-hat-first reveal, energy gathers at the opening, rabbit springs up, cards spiral out, eyes flare
        reveal = et < 0.35 ? lerp(0, 0.3, E.out(seg(et, 0, 0.35))) : et < 0.8 ? 0.3 : lerp(0.3, 1, E.out(seg(et, 0.8, 1.25)));
        lift += et < 0.8 ? -0.05 : -0.05 * (1 - E.back(seg(et, 0.8, 1.25)));
        aura += env(et, 0.35, 0.8, 1.1, 1.6) * 0.8;
        eye += env(et, 2.15, 2.4, 2.5, 3.0) * 1.4;
        earAng += -0.18 * env(et, 0.95, 1.2, 1.25, 1.7, E.out);   // ears trail the spring up
        if (et > 0.35 && et < 1.2 && Math.random() < 0.5) {
          const [hx, hy] = rig.hatOpening;
          sparks.push({ x: hx + rand(-160, 160), y: hy + rand(-10, 20), vx: rand(-30, 30), vy: rand(-140, -60), life: 0, max: rand(.5, 1.2), size: rand(12, 26), color: [1, .3, .15] });
        }
      }
      if (is('glare')) {
        const g = env(at, 0, 0.5, 1.6, 2.5);
        lift -= 0.012 * g; lid = Math.max(lid, 0.36 * g); eye += 1.2 * g; aura += 0.4 * g;
      }
      if (is('cardTrick')) {
        const c = A.cards.find(k => k.n === action.card);
        tilt += (c.cx < 627 ? -1 : 1) * 0.03 * env(at, 0, 0.7, 3.1, 4.0);
      }

      // reactive layer on top of everything above
      const sq = fx.sq;
      tilt += 0.022 * fx.lean + fx.shake * 0.028 * Math.sin(t * 41);
      eye += fx.eyeKick + 0.16 * fx.annoy + 0.25 * fx.heal;
      lid = Math.max(lid, Math.min(0.42, 0.065 * fx.annoy), 0.16 * fx.heal);
      earAng += 0.09 * Math.min(1, fx.annoy / 4) - 0.05 * fx.heal;          // annoyed: the ear flattens back
      aura += 0.07 * fx.annoy + 0.6 * fx.hat;
      ring = Math.max(ring, 0.9 * fx.hat, 0.8 * fx.listen);
      earAng -= fx.listen * (0.15 + 0.02 * Math.sin(t * 9)); lift += 0.012 * fx.listen; tilt += 0.02 * fx.listen; eye += 0.7 * fx.listen;
      if (fx.danger > 0.01) {
        // someone is close to dying: a heartbeat in the smoke and the eyes
        const hp = t % 1.05;
        const beat = Math.exp(-(((hp - 0.08) / 0.05) ** 2)) + 0.65 * Math.exp(-(((hp - 0.3) / 0.05) ** 2));
        aura += fx.danger * (0.25 + 0.55 * beat); eye += fx.danger * (0.3 + 0.3 * beat);
      }

      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      // base
      const B = progs.base; gl.useProgram(B.p);
      gl.blendFunc(gl.ONE, gl.ZERO);
      gl.bindTexture(gl.TEXTURE_2D, tex['base.webp']);
      gl.uniform1f(B.u.lift, lift); gl.uniform1f(B.u.tilt, tilt); gl.uniform1f(B.u.brim, rig.brimY / SIZE);
      gl.uniform1f(B.u.aura, aura); gl.uniform1f(B.u.reveal, reveal); gl.uniform1f(B.u.time, t);
      gl.uniform2f(B.u.neck, rig.neck[0] / SIZE, rig.neck[1] / SIZE);
      gl.uniform4f(B.u.body, rig.body.cx / SIZE, rig.body.cy / SIZE, rig.body.rx / SIZE, rig.body.ry / SIZE);
      const ear = rig.ear || { cx: 990, cy: 360, rx: 200, ry: 175, pivot: [840, 410] };
      gl.uniform4f(B.u.ear, ear.cx / SIZE, ear.cy / SIZE, ear.rx / SIZE, ear.ry / SIZE);
      gl.uniform2f(B.u.earPivot, ear.pivot[0] / SIZE, ear.pivot[1] / SIZE);
      gl.uniform1f(B.u.earAng, earAng); gl.uniform1f(B.u.squash, sq);
      const holes = new Float32Array(20);
      A.cards.forEach((c, i) => {
        let away = 0;
        if (is('orbit')) away = env(at, 0.35, 0.9, 3.1, 3.7);
        if (is('cardTrick') && action.card === c.n) away = E.inOut(seg(at, 0.7, 1.5)) * (1 - E.inOut(seg(at, 3.1, 4.0)));
        if (ent) away = Math.max(away, 1 - E.out(seg(et, 1.0 + i * 0.1, 1.5 + i * 0.1)));
        holes.set([c.cx / SIZE, c.cy / SIZE, 195 / SIZE, away], i * 4);
      });
      gl.uniform4fv(B.u['holes[0]'], holes);
      quad([0, 0, SIZE, SIZE], [0, 0], 0, 0, 0, 1);

      // summoning circle under the big hat while the entrance gathers
      if ((ent && et < 1.8) || ring > 0.01) {
        const P = progs.ring; gl.useProgram(P.p); gl.blendFunc(gl.ONE, gl.ONE);
        gl.uniform1f(P.u.alpha, ent ? env(et, 0, 0.3, 0.9, 1.8) : ring); gl.uniform1f(P.u.time, t);
        const base = rig.hatBase || [627, 1165, 430, 72];
        quad([base[0] - base[2], base[1] - base[3], base[2] * 2, base[3] * 2], [base[0], base[1]], 0, 0, 0, 1);
      }

      // eyes ride the same head motion as the warp (approximately: they sit near the body centre)
      if (reveal > 0.7) {
        const headDy = -lift * SIZE * 0.92 + 130 * sq, headRot = tilt;
        for (const side of ['l', 'r']) {
          const e = m.eyes[side], box = [e.x, e.y, e.w, e.h], piv = rig.neck;
          sprite(e.glow, box, piv, { dy: headDy, ang: headRot, alpha: clamp01(eye), boost: 1.4, add: true });
          if (lid > 0.001) sprite(e.lid, box, piv, { dy: headDy, ang: headRot, wipe: lerp(-0.06, 1.06, lid) });
        }
      }

      // cards
      for (const c of A.cards) {
        let k = 1, dx = 0, dy = 0, ang = 0, sc = 1, alpha = 1, dissolve = -1;
        dy = Math.sin(TAU * t / c.period + c.phase) * 9 - 16 * cardsUp;
        ang = Math.sin(TAU * t / c.rotPeriod + c.phase) * 3.2 * Math.PI / 180;
        if (ent) {
          const i = A.cards.indexOf(c), p = E.out(seg(et, 1.0 + i * 0.1, 1.5 + i * 0.1));
          const [hx, hy] = rig.hatOpening;
          const spin = (1 - p) * Math.PI * 1.2 * (c.cx < 627 ? -1 : 1);
          const ox = hx - c.cx, oy = hy - c.cy;   // start inside the hat opening, spiral out to home
          dx = (ox * Math.cos(spin) - oy * Math.sin(spin)) * (1 - p) + dx * p;
          dy = (ox * Math.sin(spin) + oy * Math.cos(spin)) * (1 - p) + dy * p;
          sc = lerp(0.25, 1, p); alpha = clamp01(p * 3); ang += (1 - p) * 4; k = p;
          if (p <= 0) continue;
        }
        if (is('cardTrick') && action.card === c.n) {
          // pulled toward the paw on its side, spun, dissolved, brought back, sent home
          const paw = c.cx < 627 ? [430, 640] : [830, 650];
          const go = E.inOut(seg(at, 0.7, 1.5)) * (1 - E.inOut(seg(at, 3.1, 4.0)));
          dx = lerp(dx, paw[0] - c.cx, go); dy = lerp(dy, paw[1] - c.cy, go);
          sc = lerp(1, 1.12, go);
          ang += E.inOut(seg(at, 1.5, 3.1)) * TAU;
          dissolve = at < 2.2 ? lerp(-0.1, 1.1, E.in(seg(at, 1.5, 2.2))) : lerp(1.1, -0.1, E.out(seg(at, 2.2, 3.1)));
          if (at > 1.9 && at < 2.3 && Math.random() < 0.7) {
            sparks.push({ x: c.cx + dx + rand(-50, 50), y: c.cy + dy + rand(-60, 60), vx: rand(-90, 90), vy: rand(-120, 20), life: 0, max: rand(.5, 1), size: rand(14, 28), color: CARD_COLORS[c.n] });
          }
        }
        let boost = 1, glowMul = 1;
        if (is('orbit')) {
          // every card sweeps once around the rabbit (a short pull in first), facing along its path, and lands home
          const th = TAU * E.inOut(seg(at, 0.4, 3.6));
          const rf = 1 - 0.08 * env(at, 0, 0.4, 0.5, 1.0) + 0.05 * Math.sin(Math.PI * seg(at, 0.4, 3.6));
          const vx = c.cx - C0, vy = c.cy - C1;
          dx += (vx * rf * Math.cos(th) - vy * rf * Math.sin(th)) - vx;
          dy += (vx * rf * Math.sin(th) + vy * rf * Math.cos(th)) - vy;
          ang += th;
          glowMul += 0.6 * Math.sin(Math.PI * seg(at, 0.4, 3.6));
          if (at > 0.5 && at < 3.5 && Math.random() < 0.18) ember(c.cx + dx, c.cy + dy, rand(-20, 20), rand(-40, 10), rand(.4, .9), rand(10, 20), CARD_COLORS[c.n]);
        }
        if (is('reap')) {
          const g = env(at, 0, 0.4, 2.0, 3.0);
          if (c.n === 'skull') { sc *= 1 + 0.35 * g; dx += (C0 - c.cx) * 0.22 * g; dy += (C1 - c.cy) * 0.22 * g; glowMul += 2.2 * g; ang -= ang * g; }
          else { boost = 1 - 0.45 * g; glowMul *= 1 - 0.7 * g; }
        }
        if (is('surge')) glowMul += 0.8 * env(at, 0, 0.6, 1.8, 3.0);
        // taps and board events: flare, a quick spin when tapped, a hop on a new turn, healing lifts white and green
        const fl = c.fl || 0;
        glowMul *= 1 + 2.2 * fl; sc *= 1 + 0.07 * Math.min(1, fl);
        if (c.flick >= 0) {
          const p = c.flick / 0.9;
          ang += c.flickDir * TAU * E.out(p); sc *= 1 + 0.22 * Math.sin(Math.PI * p); dy -= 46 * Math.sin(Math.PI * p);
        }
        dy -= 40 * fx.hop * (1 + 0.15 * A.cards.indexOf(c));
        if (c.n === 'white' || c.n === 'green') { glowMul *= 1 + 1.5 * fx.heal; dy -= 18 * fx.heal; }
        c.px = c.cx + dx; c.py = c.cy + dy; c.psc = sc;
        // the active player's colors: brighter, a touch bigger; the rest dim a little while any card is focused
        const f = c.f || 0, anyF = A.cards.reduce((mx, k) => Math.max(mx, k.f || 0), 0);
        sc *= 1 + 0.06 * f; glowMul *= 1 + 1.1 * f - 0.4 * anyF * (1 - f); boost *= 1 - 0.2 * anyF * (1 - f);
        const pulse = 0.3 + 0.12 * Math.sin(TAU * t / c.glowPeriod + c.phase) + 0.22 * cardsUp;
        glow(c.cx + dx, c.cy + dy, 150 * sc, CARD_COLORS[c.n], pulse * glowMul * k * (dissolve > 0 ? 1 - dissolve * 0.6 : 1));
        sprite(c.file, [c.x, c.y, c.w, c.h], [c.cx, c.cy], { dx, dy, ang, sc, alpha, dissolve, boost, edge: CARD_COLORS[c.n] });
      }

      // sparks
      for (const s of sparks) {
        const f = Math.sin(Math.PI * clamp01(s.life / s.max));
        glow(s.x, s.y, s.size, s.color, 0.55 * f);
      }
    }

    function stats() {
      if (!frames.length) return null;
      const a = frames.slice().sort((x, y) => x - y);
      const avg = a.reduce((s, x) => s + x, 0) / a.length;
      return { frames: a.length, avgMs: +avg.toFixed(2), fps: +(1000 / avg).toFixed(1), p95Ms: +a[Math.floor(a.length * 0.95)].toFixed(2), maxMs: +a[a.length - 1].toFixed(2), px: canvas.width };
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true; cancelAnimationFrame(raf); live.delete(api);
      api._io && api._io.disconnect();
      if (gl) { const ext = gl.getExtension('WEBGL_lose_context'); ext && ext.loseContext(); }
    }
    return api;
  }

  window.MascotRig = {
    create,
    live,
    actions: Object.keys(ACTIONS),
    missing: MISSING,
    playAll: name => [...live].forEach(r => r.play(name)),
    reactAll: name => [...live].forEach(r => r.react(name)),
    entranceAll: () => [...live].forEach(r => r.entrance())
  };
})();
