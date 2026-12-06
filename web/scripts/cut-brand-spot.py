# Cuts web/public/images/brand/spot-van-dog.webp out of the designer's night scene (web/public/images/brand/source/scene-night-van-original.png, not in git).
# Run from the repo root: uv run --with numpy --with scipy --with pillow python web/scripts/cut-brand-spot.py [source.png] [out.webp]

import sys, numpy as np
from PIL import Image
from scipy import ndimage as ndi

SRC = sys.argv[1] if len(sys.argv) > 1 else 'web/public/images/brand/source/scene-night-van-original.png'
OUT = sys.argv[2] if len(sys.argv) > 2 else 'web/public/images/brand/spot-van-dog.webp'
BOX = (40, 1039, 847.5, 1653)            # the crop of the JAM-484 spot, found by matching
W, H = 480, 365
KEYS = np.array([(27, 9, 19), (107, 41, 76), (191, 106, 150)], float)  # night, maroon, pink hills
TOL = 12

im = Image.open(SRC).convert('RGB')
x0, y0, x1, y1 = 40, 1039, 848, 1653
c = np.asarray(im.crop((x0, y0, x1, y1))).astype(float)
h, w, _ = c.shape
d = np.linalg.norm(c[:, :, None, :] - KEYS[None, None], axis=3)   # h,w,3
bg = np.zeros((h, w), bool); cls = np.full((h, w), -1)
border = np.zeros((h, w), bool); border[0] = border[-1] = border[:, 0] = border[:, -1] = True
for k in range(len(KEYS)):
    core = d[..., k] <= TOL
    lab, n = ndi.label(core)                       # 4-connected regions of this one hill colour
    touching = np.unique(lab[border & core])
    keep = np.isin(lab, touching[touching > 0])
    # A hill region closed in by the drawing (between the dog's legs) is background too,
    # but only for the hill colours that the drawing never uses (maroon, pink). The night
    # colour is the dog's tail, so an enclosed night region stays.
    if k > 0:
        sizes = ndi.sum(core, lab, range(1, n + 1))
        big = np.nonzero(sizes >= 50)[0] + 1
        keep |= np.isin(lab, big)
    bg |= keep; cls[keep] = k

# The anti-aliased seam between two hills: a pixel that lies between two keys and has
# background of both colours within 2 px.
near = [ndi.binary_dilation(cls == k, iterations=2) for k in range(len(KEYS))]
alpha = np.where(bg, 0.0, 1.0); rgb = c.copy()
for i in range(len(KEYS)):
    for j in range(i + 1, len(KEYS)):
        a, b = KEYS[i], KEYS[j]; ab = b - a
        t = np.clip(((c - a) @ ab) / (ab @ ab), 0, 1)
        off = np.linalg.norm(c - (a + t[..., None] * ab), axis=2)
        seam = (~bg) & (off <= TOL) & near[i] & near[j]
        alpha[seam] = 0
# The anti-aliased edge of the ink outline against a hill: unmix against black.
edge = (~bg) & (alpha > 0) & ndi.binary_dilation(bg, structure=np.ones((3, 3)))
for k in range(len(KEYS)):
    B = KEYS[k]
    m = edge & ndi.binary_dilation(cls == k, structure=np.ones((3, 3)))
    t = np.clip((c @ B) / (B @ B), 0, 1)           # c ≈ t·B + (1-t)·black
    off = np.linalg.norm(c - t[..., None] * B, axis=2)
    on = m & (off <= TOL)
    alpha[on] = np.minimum(alpha[on], 1 - t[on]); rgb[on] = 0

# Keep only the drawing itself: drop specks of hill seam that are not joined to it.
lab, n = ndi.label(alpha > 0, structure=np.ones((3, 3)))
sizes = ndi.sum(alpha > 0, lab, range(1, n + 1))
alpha[~np.isin(lab, np.nonzero(sizes >= 2000)[0] + 1)] = 0

# Downscale with premultiplied alpha.
def rs(ch):
    return np.asarray(Image.fromarray(ch.astype(np.float32), 'F').resize((W, H), Image.LANCZOS, box=(BOX[0]-x0, BOX[1]-y0, BOX[2]-x0, BOX[3]-y0)))
A = np.clip(rs(alpha), 0, 1)
P = [rs(rgb[..., i] * alpha) for i in range(3)]
out = np.zeros((H, W, 4))
for i in range(3):
    out[..., i] = np.where(A > 1e-3, P[i] / np.maximum(A, 1e-3), 0)
out[..., 3] = A
out = np.clip(np.round(out * [1, 1, 1, 255]), 0, 255).astype(np.uint8)
Image.fromarray(out, 'RGBA').save(OUT, 'WEBP', quality=90, alpha_quality=100, method=6)
if len(sys.argv) > 3:
    Image.fromarray(((1 - bg) * 255).astype(np.uint8)).save(sys.argv[3])
