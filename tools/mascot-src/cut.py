"""Cut animation layers out of the flat master illustration.

Run from the project root:  python -I tools/mascot-src/cut.py
Writes assets/mascot/*.webp and assets/mascot/manifest.json.

What it makes (all in the master's 1254 x 1254 pixel space):
  base.webp        master with the five cards removed and the holes filled from the surrounding smoke
  card-<name>.webp each mana card cut on its measured outline (plus its ink edge), tightly cropped
  eye-<l|r>-glow.webp  the red eye pixels only, for glow pulses
  eye-<l|r>-lid.webp   a dark socket-colored cover over each eye, for blinks and narrowing
Nothing here invents new art: every layer is pixels from master.png, except the hole fill behind the cards.
"""
import json, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'tools', 'mascot-src')
OUT = os.path.join(ROOT, 'assets', 'mascot')
os.makedirs(OUT, exist_ok=True)

master = Image.open(os.path.join(SRC, 'master.png')).convert('RGB')
W, H = master.size
quads = {k: v for k, v in json.load(open(os.path.join(SRC, 'cards.json'))).items() if not k.startswith('_')}


def grow(quad, px):
    """Push each corner of a quad away from its centre by px pixels."""
    c = np.mean(quad, axis=0)
    out = []
    for p in quad:
        d = np.array(p, float) - c
        out.append(tuple(c + d * (1 + px / np.linalg.norm(d))))
    return out


def poly_mask(points, feather=0.0):
    m = Image.new('L', (W, H), 0)
    ImageDraw.Draw(m).polygon(points, fill=255)
    if feather:
        m = m.filter(ImageFilter.GaussianBlur(feather))
    return m


def push_pull_fill(img, known):
    """Fill unknown pixels by pyramid averaging of the known ones (smooth, no seams)."""
    levels = [(img * known[..., None], known.astype(float))]
    while min(levels[-1][1].shape) > 2:
        c, w = levels[-1]
        h2, w2 = c.shape[0] // 2 * 2, c.shape[1] // 2 * 2
        c, w = c[:h2, :w2], w[:h2, :w2]
        c = c.reshape(h2 // 2, 2, w2 // 2, 2, 3).sum((1, 3))
        w = w.reshape(h2 // 2, 2, w2 // 2, 2).sum((1, 3))
        levels.append((c, w))
    up = None
    for c, w in reversed(levels):
        avg = c / np.maximum(w, 1e-6)[..., None]
        if up is not None:
            # smooth (bilinear) upsampling, so coarse levels do not leave blocks
            pad = np.stack([np.asarray(Image.fromarray(up[..., k].astype(np.float32), 'F')
                                       .resize((avg.shape[1], avg.shape[0]), Image.BILINEAR)) for k in range(3)], -1)
            a = np.clip(w, 0, 1)[..., None]
            avg = avg * a + pad * (1 - a)
        up = avg
    return up


arr = np.asarray(master, dtype=float)
manifest = {'size': [W, H], 'source': 'tools/mascot-src/master.png', 'cards': {}, 'eyes': {}, 'layers': []}

# ---- cards ----
# The rabbit's ear tip overlaps the skull and green cards: keep fur (and its ink outline) out of those cuts.
fur = (arr.min(axis=2) > 185)
# only where the ear really is: below the skull card's middle, above the green card's middle
yy = np.arange(H)[:, None]
fur &= ((yy > 200) & (np.arange(W)[None, :] < 1000)) | ((yy < 560) & (yy > 480))
fur_keep = Image.fromarray((fur * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(13)).filter(ImageFilter.GaussianBlur(1))
fur_keep = np.asarray(fur_keep, float) / 255
OVERLAPS_EAR = {'skull', 'green'}
hole = np.zeros((H, W))
for name, q in quads.items():
    cut = grow(q, 6)            # include the black ink edge around the bright rim
    m = np.asarray(poly_mask(cut, 1.2), float) / 255
    hm = np.asarray(poly_mask(grow(q, 9)), float) / 255
    if name in OVERLAPS_EAR:
        m = m * (1 - fur_keep); hm = hm * (1 - fur_keep)
    hole = np.maximum(hole, hm)
    m = Image.fromarray((m * 255).astype(np.uint8))
    xs, ys = [p[0] for p in cut], [p[1] for p in cut]
    box = (int(min(xs)) - 3, int(min(ys)) - 3, int(max(xs)) + 4, int(max(ys)) + 4)
    rgba = master.copy(); rgba.putalpha(m)
    rgba.crop(box).save(os.path.join(OUT, f'card-{name}.webp'), lossless=True)
    c = np.mean(q, axis=0)
    top = (np.array(q[0]) + np.array(q[1])) / 2
    angle = float(np.degrees(np.arctan2(top[1] - c[1], top[0] - c[0])) + 90)
    manifest['cards'][name] = {
        'file': f'card-{name}.webp', 'x': box[0], 'y': box[1], 'w': box[2] - box[0], 'h': box[3] - box[1],
        'cx': round(float(c[0]), 1), 'cy': round(float(c[1]), 1), 'angle': round(angle, 1), 'quad': q,
    }

known = hole < .5
filled = push_pull_fill(arr, known)
# the pyramid fill is blocky at coarse levels; blur it so the hole reads as soft glowing smoke
filled = np.asarray(Image.fromarray(np.clip(filled, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(6)), float)
# soften the fill with a little of the master's own grain so it is not a flat smear
noise = np.asarray(master.filter(ImageFilter.GaussianBlur(0)).convert('L'), float)
grain = (noise - np.asarray(master.filter(ImageFilter.GaussianBlur(6)).convert('L'), float))[..., None] * 0.25
base = np.where(known[..., None], arr, np.clip(filled, 0, 255))
# feather the seam
seam = np.asarray(Image.fromarray((~known * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2)), float)[..., None] / 255
base = arr * (1 - seam) + base * seam
base = np.where(known[..., None] & (seam < .01), arr, base)
Image.fromarray(base.astype(np.uint8)).save(os.path.join(OUT, 'base.webp'), quality=92)

# ---- eyes ----
eye_boxes = {'l': (515, 555, 615, 690), 'r': (715, 615, 815, 720)}
r, g, b = arr[..., 0], arr[..., 1], arr[..., 2]
red = (r > 110) & (r > g * 2.0) & (r > b * 1.8)
for side, (x0, y0, x1, y1) in eye_boxes.items():
    sub = np.zeros((H, W), bool); sub[y0:y1, x0:x1] = True
    em = Image.fromarray(((red & sub) * 255).astype(np.uint8))
    em = em.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(1))
    bb = em.getbbox()
    pad = 6
    box = (bb[0] - pad, bb[1] - pad, bb[2] + pad, bb[3] + pad)
    glow = master.copy(); glow.putalpha(em)
    glow.crop(box).save(os.path.join(OUT, f'eye-{side}-glow.webp'), lossless=True)
    lid_m = em.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(1.5))
    lid = Image.new('RGB', (W, H), (16, 5, 8)); lid.putalpha(lid_m)
    lid.crop(box).save(os.path.join(OUT, f'eye-{side}-lid.webp'), lossless=True)
    manifest['eyes'][side] = {'glow': f'eye-{side}-glow.webp', 'lid': f'eye-{side}-lid.webp',
                              'x': box[0], 'y': box[1], 'w': box[2] - box[0], 'h': box[3] - box[1]}

manifest['layers'] = [
    {'id': 'base', 'file': 'base.webp', 'z': 0, 'note': 'master minus cards; breathing / head warp applied in shader'},
    {'id': 'eyes', 'z': 10, 'note': 'glow (additive) then lid (alpha, top-down wipe) per eye'},
    {'id': 'cards', 'z': 20, 'note': 'five cards, pivot at cx/cy'},
]
# Regions used by the warp shader, in master pixels (measured on the master, adjust after art changes)
manifest['rig'] = {
    'brimY': 770,           # paws and big-hat brim: nothing below this moves
    'body': {'cx': 600, 'cy': 470, 'rx': 380, 'ry': 380},  # falloff region for breathing / head motion
    'neck': [650, 720],     # head tilt pivot
    'hatOpening': [640, 790],
    'hatBase': [627, 1165, 430, 72],   # centre x, y and radii of the summoning circle under the big hat
    'ear': {'cx': 990, 'cy': 360, 'rx': 200, 'ry': 175, 'pivot': [840, 410]},  # floppy-ear warp region and root
}
manifest['missing'] = [
    'rabbit separated from the big hat (with the hidden body painted in) - needed for a true emergence entrance',
    'empty big hat opening / interior',
    'wearable top hat as its own layer, plus the head and ears painted underneath it',
    'left and right paws/arms on their own, in grip, lift and toss poses',
    'ears as separate layers (floppy ear bend)',
    'mouth variants: neutral, confused, yawn, glare',
    'closed and half-closed eyelid drawings (current blink is a socket-colored cover)',
    'baby rabbit (body, ears, paws) for the hat surprise',
]
json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1)
print('wrote', OUT)
