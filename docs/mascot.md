# Mascot rig

## How it is built

- **Renderer:** plain WebGL in one `<canvas>` (`renderer/mascot.js`, no libraries). Each mascot on screen is its
  own rig with its own `requestAnimationFrame` loop. Motion runs on elapsed time, capped at 50 ms a frame, so
  there is no catch-up burst after a pause.
- **Art:** `tools/mascot-src/cut.py` cuts layers out of the approved `master.png` (1254 × 1254) into
  `assets/mascot/`, and writes `manifest.json`. Run it again after changing `cards.json` or the master:
  `python -I tools/mascot-src/cut.py`.
- **Fallback:** `assets/mascot.webp` sits under the canvas. It shows while the layers load and stays if WebGL
  or a shader fails.
- **Pausing:** the loop stops drawing when the window is hidden, when the mascot is off screen
  (IntersectionObserver), or when its screen is not shown. A rig removed from the page for 3 s destroys
  itself and releases its WebGL context.

## Layers (`assets/mascot/manifest.json`)

All coordinates are in master pixels. Draw order, back to front:

| z | Layer | File | Pivot / registration | Moves |
|---|---|---|---|---|
| 0 | Base | `base.webp` (full frame) | 0,0 | Ear lift: a warp inside `rig.ear`, swinging on its root. Breathing lift and head tilt. These are a smooth warp inside the `rig.body` ellipse, above `rig.brimY` (770), pivoting on `rig.neck` (650,720). It also does the smoke pulse (red pixels brighten) and the entrance reveal mask. The holes under the cards are filled from the surrounding smoke. |
| 10 | Eye glow ×2 | `eye-l-glow.webp`, `eye-r-glow.webp` | `eyes.l/r` x,y,w,h | Drawn additively for intensity. Follows the head motion. |
| 11 | Eye lid ×2 | `eye-l-lid.webp`, `eye-r-lid.webp` | same boxes | A cover in the socket color, wiped top-down. Blinks every 3–7 s (180 ms); narrows the eyes for the glare. |
| 15 | Card auras | procedural | card cx,cy | Glow in the mana color, each card on its own pulse period. |
| 20 | Cards ×5 | `card-<white/blue/skull/green/red>.webp` | `cards.<n>` x,y,w,h; pivot cx,cy | Float of ±15 px and ±3.2°, with periods of 3.2–5.7 s, each on its own phase. Used by the entrance spiral and the card trick. |
| 30 | Sparks | procedural | – | Embers rising from the smoke ring. More of them during the entrance and the card-trick dissolve. |

## States and moves

`loading → entrance → idle → personality → idle`

| Move | Length | Status |
|---|---|---|
| Entrance | 3.0 s | **Partial**, following `storyboards/entrance.gif`. A summoning circle glows under the big hat while the hat shows through a smoky reveal. Energy gathers at the opening, then the rabbit rises with its ear trailing. The cards spiral out of the hat with a stagger, and the eyes flare. No separate wearable-hat drop (storyboard frame 6): the art has no hat layer. |
| Idle | 4.5 s loop | Follows `storyboards/idle-breathing.gif`: a small dip, inhale, a peak where the ear lifts and all five cards drift up together with a magic pulse, then exhale, ear relaxes, cards return. Each card also keeps its own small float. Plus head sway, blinks, smoke pulse and sparks. No mouth opening at the peak (frames 4–5): no mouth art. |
| Glare | 2.5 s | The head lowers, the lids narrow the eyes, and eye glow and smoke rise, then everything returns. |
| Card trick | 4.0 s | The head leans toward a card. That card moves to the paw, spins, dissolves in its own color, comes back and returns home. The first trick uses red. No raised paw: there is no paw layer. |
| Card orbit | 4.0 s | Random move, and on the winner screen. All five cards pull in, sweep once around the rabbit facing along their path, and land home. Their painted auras sink into dark smoke while they are away. |
| Hellfire surge | 3.0 s | Random move, and after the orbit when someone wins. The smoke flares, the summoning circle lights, embers burst upward, the ear lifts and the eyes blaze. |
| Reap | 3.0 s | Never random: plays on the table medallion when a player is knocked out. The skull card swells and drifts in with a big purple glow, the other cards dim, and the rabbit stares. |
| Yawn | 3.0 s | **Not playable:** needs mouth and paw art. |
| Hat surprise | 6.0 s | **Not playable:** needs the wearable hat, paws and the baby rabbit. |

The scheduler picks a move 20–45 s into a visible idle, never the same one twice in a row: glare 25, card trick
25, orbit 20, surge 20. Yawn (30) and hat surprise (20) come in once their art exists.

## Reactive layer (taps and the board)

Short impulses that ride on top of whatever move is playing, so the rabbit answers at once even mid-move: a
squash-and-stretch spring on the hat brim (a `squash` warp in the base shader), a hop spring for the cards, eye
flashes, a shake, per-card flares and flicks, a heartbeat, and a lean.

- **Tapping** (Hearthstone-style; the tap point is hit-tested in master pixels):
  - a card: it spins once, pops and bursts in its own color
  - the big hat: it thumps, the summoning circle flashes, embers shoot out of the opening
  - the rabbit: squash, blink, embers at the finger. Taps in quick succession make it angrier: the eyes narrow,
    the ear flattens, the smoke rises; at 4 it glares, from 6 it shakes, at 9 it erupts in a surge and calms to 3.
    It cools off about a level a second after 2 s without taps.
- **The board** (`rig.feel(kind, n)`, called by `boardEvent()` in app.js, which also flashes that player's board):
  - `damage` / `cmd`: a flinch sized to the hit; 10+ within a few seconds glares, a single 10+ hit surges.
    Commander damage also flares the red card.
  - `heal`: the white and green cards glow and lift, the eyes soften, green and white motes rise.
  - `poison`: the green card flares and bursts. `monarch`: the white card flares with gold sparks.
  - `turn`: the cards hop.
- `rig.lean(v)`: the head leans toward the active player's side of the table.
- `rig.danger(v)`: 0..1 from the lowest life at the table (13 or less starts it). The smoke and eyes beat like a
  heart, and more embers rise. The medallion ring also spins faster (`.hub-mascot.peril`).

Game hooks (`renderer/app.js`):

- `rig.react(name)`: queues a move to play as soon as the current one ends (up to 3). Knockouts call it with
  `'reap'`; the winner screen calls it with `'orbit'`, then `'surge'`.
- `rig.focus(colors)`: takes Scryfall color letters (W U B R G) and brightens those cards while the others dim a
  little. The table sets it to the active player's commander colors on every turn; the winner screen uses the
  winner's colors.
- Tapping a rabbit reacts at the tap point (see the reactive layer). `rig.poke()` is a tap on the face.
- Every mascot element carries its rig as `el._rig`.

Motion modes come from `settings.mascotMotion` (default `full`):

- `auto`: full, or gentle under prefers-reduced-motion
- `full`
- `gentle`: breathing, blinks and card float; no entrance, moves or sparks
- `still`: one frame

## Missing art (ask for these as transparent PNG, aligned to master.png at 1254 × 1254)

1. The rabbit separated from the big hat, with the hidden lower body painted in. Needed for a real
   rise-through-the-opening entrance.
2. The empty big hat: the opening and inside, plus a separate front rim to cover the rabbit.
3. The wearable top hat as its own layer, with the head, fur and ear roots painted underneath it.
4. Left and right paws/arms on their own: resting on the brim, gripping, lifting and tossing poses.
5. The ears as separate layers, for the floppy-ear bend and twitches.
6. Mouth variants: neutral, confused, yawn and glare.
7. Closed and half-closed eyelids drawn in style. Today's blink is a socket-colored cover.
8. The baby rabbit: body, ears and paws, in its innocent poses.

Once 3, 4 and 8 exist, hat surprise can be built; 4 and 6 unlock yawn; 1 and 2 finish the entrance.
`hat-surprise-reference.png` in the handoff is a single 437 × 388 image, not the nine-pose storyboard the brief
describes.

## Storyboards (`tools/mascot-src/storyboards/`)

Motion references only, never drawn in the app. They are 438 px and have captions burned in, so they can't be
cut into layers.

- `idle-breathing.gif`: 9 frames, 4.44 s. The idle loop follows it.
- `entrance.gif`: 9 frames. The entrance follows it, except the top-hat drop.
- `idle-setup-frame1.webp`: only the first frame of another sheet came through.

## Known gaps

- The head motion is a warp of the flat art. Small amounts read as breathing, but it cannot turn the head or
  change the expression.
- The eyes follow the warp only approximately. A large tilt would separate them from their sockets, so the
  tilt stays small.
- The holes under the cards are filled with blurred smoke. They show only while a card is away (during the
  card trick), and then as soft glow.
- Not tested on a real touchscreen laptop. Frame pacing was measured only on the dev PC.
- MTG mana symbols and the planeswalker emblem are in the art. Fine for a private table app; get permission
  before any public release.

## Adding a move

1. Add its length to `ACTIONS` and its weight to `WEIGHTS` in `renderer/mascot.js`. Remove it from `MISSING`.
2. In `render()`, add an `if (is('name')) { ... }` block. It reads `at` (seconds into the move) and adjusts
   the channels (`lift`, `tilt`, `aura`, `eye`, `lid`, and per card `dx/dy/ang/sc/dissolve`). Use `env()`
   and `seg()` so the move starts and ends on the neutral pose.
3. For a new layer, cut it in `cut.py`, add it to the manifest, and include it in `loadAssets()`.
4. Try it from the dev panel (Ctrl+Shift+M).

## Measured

On the dev PC (Electron 38, Windows 11, a 240 Hz monitor), with the home rig at 680 px and the table medallion
at 156 px running together, frames averaged 4.16 ms (240 fps). The 95th percentile was 4.3 ms and the worst
frame 8.3 ms.
