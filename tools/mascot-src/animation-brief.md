# Rabbit in the Hat — mascot animation implementation brief

## Mission
Implement a polished, cute-horror Magic: The Gathering companion mascot in the existing app. Use the approved artwork as the visual source of truth. Aim for continuous 60 FPS rendering on capable devices, not a slideshow of generated poses. Inspect the existing app framework, dependencies, layout and conventions before selecting an implementation. Preserve existing functionality and avoid unrelated refactors.

## Reference assets and current status
- `master.png`: approved final five-card illustration. Use as the static fallback and art reference.
- `hat-surprise-reference.png`: nine-pose storyboard for the baby-rabbit gag. Reference only; do not play it as a finished animation.
- The earlier prototype GIFs/sheets are not production assets. They have too few poses and inconsistent geometry.
- No clean, independently rigged transparent layers are supplied yet. Do not claim they exist or fake a rig by crossfading full illustrations. Prepare or request missing art; show a working partial implementation with the master fallback if necessary.

## Non-negotiable art direction
White rabbit, glowing red eyes, dark eye sockets, mischievous horror expression, bold comic outlines, black top hats with red accents, red/purple magical smoke. Preserve the approved proportions, floppy ear, fur silhouette, shading and lower hat emblem. There are TWO hats: the large stationary magician's hat the mascot emerges from, and the small wearable top hat on its head. Exactly five floating mana cards, one each: white sun (cream), blue water drop, black skull (dark purple aura), red flame, green tree. Never duplicate the skull or add a sixth card. Keep all five visible in the resting composition. Keep the master icon unchanged. No text or new branding inside the mascot. For public release, confirm permission to use MTG symbols and emblem; do not imply official affiliation.

## Asset preparation / rig
Use a common coordinate system (suggested 1248 × 1248 reference space; normalize coordinates to actual master dimensions). Export tightly cropped RGBA PNG or lossless WebP layers with explicit registration offsets, or use full-size transparent layers initially. Preserve clean alpha and painted edges. Reconstruct hidden areas under hats, paws and ears so movement never reveals holes. Do not simply remove black pixels globally: black is part of the artwork.

| Layer | Required movement / pivot |
|---|---|
| Background aura | subtle independent pulse; fixed center |
| Lower hat rear / opening | stationary; mask defines emergence |
| Rabbit torso / neck | breathing, vertical emergence; base pivot |
| Head | slight tilt, look direction; neck pivot |
| Left and right ears | separate roots; floppy ear bend / secondary motion |
| Eye sockets, pupils/glow, eyelids | blink, look, intensity; preserve sockets |
| Mouth / expression variants | neutral, confused, yawn, glare |
| Left and right arms/paws | shoulder and wrist pivots; grip, lift, toss |
| Wearable hat | brim grip anchor, head attachment anchor; independent rotation |
| Lower hat front rim / body | foreground occlusion, fixed baseline |
| Five mana cards | individual center pivots, independent transforms |
| Baby rabbit | small white innocent rabbit; separate ears/paws if practical |
| Smoke, energy, sparks | separate procedural or transparent effects |

Recommended draw order: background aura, rear cards/effects, lower hat rear, masked rabbit body, head/ears/eyes, wearable hat (adjust depth when lifted), lower hat front, paws over brim, foreground cards/effects. Baby and hand may need dynamic depth ordering. Use a clipping mask so the rabbit emerges from inside the lower hat, not through its front. Maintain hand-to-hat and hand-to-baby attachment during grips. If raster transforms distort expressions, commission/draw replacement facial and arm poses or use mesh deformation. Do not substitute generic clipart.

## Runtime architecture
Prefer the existing stack. For a simple web app use layered DOM/CSS transforms and Web Animations API or a single requestAnimationFrame timeline; for complex mesh/IK motion consider PixiJS or an existing Rive/Spine runtime only if compatible and justified. Do not assume proprietary rig files are available. Animate transforms and opacity; avoid layout changes and expensive per-frame filters. Use elapsed time, not frame counts, with eased keyframes and interpolation. A 60 Hz display has ~16.7 ms/frame; target that budget rather than promising fixed FPS on all devices.

States: `loading -> entrance -> idle -> personality -> idle`. Personality variants: `hatSurprise`, `yawn`, `glare`, `cardTrick`. A single foreground action owns body/hat/arm channels; card float and ambient magic run continuously on separate channels unless explicitly overridden. Start idle only after entrance completes. Choose a random action after 20–45 seconds of visible idle, avoid immediate repeats, and reset timer after returning to idle. Suggested weights: surprise 20%, yawn 30%, glare 25%, card trick 25%. Never overlap actions. Pause timers and rendering when hidden/offscreen; resume without catch-up bursts. Respect prefers-reduced-motion with static master or minimal non-flashing effects. Clean up timers, animations and listeners on unmount. Entrance plays once per mascot mount/session according to existing app UX, not on every render.

## Motion timelines (seconds; adjustable after visual testing)
All actions begin and end in the same neutral pose. Use eased anticipation, overshoot and settle; keep the lower hat baseline fixed. Values below are creative defaults, not mandatory exact measurements.

### 1. Entrance — 3.0 s, once
| Time | Action |
|---|---|
| 0–0.35 | Empty lower hat appears from dark red smoke; slight scale overshoot. |
| 0.35–0.8 | Energy gathers inside opening; anticipation. |
| 0.8–1.25 | Main rabbit springs upward through opening; ears trail and paws catch brim. |
| 1.0–1.8 | Five cards spiral outward into their individual idle positions, staggered. |
| 1.45–2.15 | Wearable top hat drops from above, lands on head, bounces once; ears react. |
| 2.15–3.0 | Brief eye glow, magic dissipates into ambient pulse; settle into idle. |

### 2. Idle — 5 s seamless breathing loop
- Subtle body/head rise and fall (~1–2% mascot height or less), small scale changes anchored at base. Paws remain attached to brim.
- Ears follow breathing with slight lag; occasional independent twitch. Natural blink every ~3–7 seconds with fast close/open (~150–220 ms total); not synchronized with breathing.
- Each card floats ~1–2% of canvas height and rotates ~2–5 degrees with distinct phase/period (3–6 s). Keep cards clear of face and each other.
- Each card emits its matching mana color, with slow independent intensity pulses. Ambient red/purple smoke curls and sparse sparks; avoid rapid flashes. Keep eye glow subtle.
- Continuous phase across state transitions; no jump or reset of card positions.

### 3. Hat surprise — 6 s (signature gag)
The baby is hidden UNDER THE SMALL HAT ON THE MAIN RABBIT'S HEAD. It never emerges from the large lower hat and never sits on top of the wearable hat.
| Time | Action |
|---|---|
| 0–0.6 | Main rabbit feels movement on its head; hat wiggles, ears twitch, eyes glance up. |
| 0.6–1.4 | Raises one paw, grips brim, lifts wearable hat off head; other paw can brace on lower brim. |
| 1.4–2.0 | Tiny ears and then baby rabbit pop up from the newly exposed head area. Main rabbit looks confused. |
| 2.0–2.8 | Hold for comic timing; baby blinks innocently, main rabbit looks sideways/up at it. |
| 2.8–3.6 | Main rabbit uses free paw to pick up baby around torso; keep wearable hat held in other paw. |
| 3.6–4.25 | Quick cartoon toss in a smooth arc out of frame; no impact or injury shown. |
| 4.25–5.25 | Main rabbit plops wearable hat back onto head, small squash/bounce and ear follow-through. |
| 5.25–6.0 | Paws return to brim, deadpan look forward, seamless idle. |
Keep both arms anatomically coherent. Do not let hat disappear between poses. Baby stays hidden until reveal, exits completely and is reset invisibly for next run. Cards remain floating throughout.

### 4. Sleepy yawn — 3 s
0–0.5 eyelids droop; 0.5–1.4 head tilts, mouth opens, paw covers yawn; 1.4–2.1 eyes squeeze closed, ears droop; 2.1–3.0 mouth closes, paw returns, ears shake gently and settle. Preserve cute-horror style.

### 5. Creepy glare — 2.5 s
0–0.5 head lowers and eyes narrow; 0.5–1.6 hold stare, red eye glow and nearby energy intensify smoothly; 1.6–2.5 head lifts and glow returns to baseline. No strobe or full-screen flash.

### 6. Card trick — 4 s
0–0.7 glance toward one existing mana card; 0.7–1.5 lift paw and attract that card toward it; 1.5–2.2 rotate card and dissolve it briefly in matching magic; 2.2–3.1 reappear the SAME card (no duplicate); 3.1–4.0 send it smoothly back to its current orbit position and return paw to brim. Other four cards continue floating. Choose card randomly or start with red. Hat tip is incorporated into hat surprise; optional separate hat tip only after the four personality actions are complete.

## Developer deliverables
1. Inspect project and report selected rendering approach, file locations and any missing assets before changing code.
2. Create an isolated reusable mascot component with configuration for size, enabled/paused, reduced motion and optional entrance. Expose a development-only action selector and replay entrance button for testing.
3. Supply layer manifest with source paths, offsets, pivots, z-order, masks and expression variants. Use actual measured coordinates after art preparation; do not invent completed layers.
4. Implement timelines and state controller, integrate at the intended mascot location without breaking existing app layout.
5. Provide a standalone preview/test route or local HTML demo if practical. Include actual animated previews (GIF or preferably WebM/MP4 for 60 FPS) and sprite sheets only if useful for fallback. GIF previews are not the runtime source of truth; GIF timing granularity and palette limits apply.
6. Document installation, dependencies, integration, asset licensing considerations, known gaps and how to add future animations. Report what was actually tested.

## Acceptance checklist
- [ ] Approved master matches resting silhouette and palette; exactly five distinct mana cards.
- [ ] Entrance starts with empty lower hat, rabbit emerges, cards arrive, wearable hat lands.
- [ ] Idle is genuinely continuous, no visible seams, frame jumps or whole-image crossfades.
- [ ] Baby appears beneath wearable hat only; lift, confused reaction, grab, toss, replacement all readable.
- [ ] Yawn, glare and card trick each return to idle without popping or duplicate cards.
- [ ] No exposed cutout holes, detached paws, floating hat during grip, inconsistent anatomy or clipped ears/cards at supported sizes.
- [ ] Test each action repeatedly, including random scheduling, hidden tab, unmount/remount and reduced motion.
- [ ] Profile on representative desktop/mobile; report measured frame pacing and device/browser, not just target FPS.
- [ ] Static fallback works while assets load or if animation is unavailable.

## Instruction to Claude
Use this document as the implementation contract. Prioritize art consistency and smooth idle first, then entrance, then the signature hat surprise, then the other three actions. If the required transparent art is missing, identify the missing pieces explicitly and build the reusable animation infrastructure without pretending the final rig is finished. Do not replace the approved artwork with an unrelated redesign. Make reasonable technical decisions within the existing project and report them.
