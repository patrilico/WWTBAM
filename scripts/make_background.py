"""Renders an original 3840x2160 game-show studio backdrop to assets/images/background.jpg.
Needs Pillow and numpy. Run: python scripts/make_background.py"""
import math, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 3840, 2160
CX = W // 2
rng = np.random.default_rng(7)

def blur(img, r):
    return img.filter(ImageFilter.GaussianBlur(r))

def to_arr(img):
    return np.asarray(img, dtype=np.float32) / 255.0

def layer():
    return Image.new('RGB', (W, H), (0, 0, 0))

# --- base: deep navy wall with a soft central glow ---
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
dx = (xx - CX) / (W * 0.55)
dy = (yy - H * 0.36) / (H * 0.7)
r = np.sqrt(dx * dx + dy * dy)
glow = np.clip(1 - r, 0, 1) ** 1.6
base = np.zeros((H, W, 3), np.float32)
base[..., 0] = 0.010 + 0.035 * glow
base[..., 1] = 0.020 + 0.150 * glow
base[..., 2] = 0.055 + 0.330 * glow

# --- back wall: curved neon strips (arcs concentric around the centre) ---
neon = layer()
d = ImageDraw.Draw(neon)
for i, (rad, col, wid) in enumerate([(900, (40, 120, 255), 10), (1120, (30, 90, 230), 8), (1340, (25, 200, 220), 6),
                                      (1560, (30, 90, 230), 8), (1780, (40, 120, 255), 10), (2000, (25, 200, 220), 6)]):
    box = [CX - rad * 1.55, 1180 - rad * 0.62, CX + rad * 1.55, 1180 + rad * 0.62]
    d.arc(box, 180, 360, fill=col, width=wid)
# vertical LED pillars
for k in range(-7, 8):
    if k == 0:
        continue
    x = CX + k * 255
    h = 1050 - abs(k) * 55
    for y in range(0, h, 6):
        f = (1 - y / h)
        c = (int(30 * f + 10), int(110 * f + 20), int(255 * f + 30))
        d.line([(x, y + 40), (x, y + 44)], fill=c, width=7)
neon_a = to_arr(neon)
bloom = to_arr(blur(neon, 22)) * 1.8 + to_arr(blur(neon, 60)) * 1.2

# --- central halo rings behind the host area ---
halo = layer()
d = ImageDraw.Draw(halo)
for rad, col, wid in [(430, (255, 190, 80), 7), (520, (120, 210, 255), 4), (640, (255, 190, 80), 3), (780, (60, 140, 255), 3)]:
    d.ellipse([CX - rad, 830 - rad, CX + rad, 830 + rad], outline=col, width=wid)
for a in range(0, 360, 6):
    ra = math.radians(a)
    x1, y1 = CX + 360 * math.cos(ra), 830 + 360 * math.sin(ra)
    x2, y2 = CX + 440 * math.cos(ra), 830 + 440 * math.sin(ra)
    d.line([(x1, y1), (x2, y2)], fill=(255, 215, 130), width=4)
halo_a = to_arr(halo) * 0.55 + to_arr(blur(halo, 18)) * 1.4

# --- floor: perspective ellipses and radial rays, brightest near the front ---
floor = layer()
d = ImageDraw.Draw(floor)
FY = 1750
for i in range(1, 13):
    rx = i * 190
    ry = rx * 0.17
    col = (255, 196, 90) if i % 3 == 0 else (70, 150, 255)
    d.ellipse([CX - rx, FY - ry, CX + rx, FY + ry], outline=col, width=5 if i % 3 == 0 else 3)
for a in np.linspace(0, 2 * math.pi, 72, endpoint=False):
    x2 = CX + 2300 * math.cos(a)
    y2 = FY + 2300 * 0.17 * math.sin(a)
    d.line([(CX, FY), (x2, y2)], fill=(28, 66, 150), width=2)
for k in range(24):
    f = k / 23
    d.ellipse([CX - 560 + k * 14, FY - 95 + k * 2.4, CX + 560 - k * 14, FY + 95 - k * 2.4], fill=(int(120 + 110 * f), int(70 + 90 * f), int(10 + 30 * f)))
d.ellipse([CX - 560, FY - 95, CX + 560, FY + 95], outline=(255, 214, 120), width=8)
floor_a = to_arr(floor)
fade = np.clip((yy - 1150) / 500, 0, 1)[..., None]
floor_a = floor_a * (0.35 + 0.65 * fade)
floor_glow = to_arr(blur(floor, 26)) * 1.5 * fade

# floor sheen
sheen = np.zeros((H, W, 3), np.float32)
fr = np.sqrt(((xx - CX) / 2200) ** 2 + ((yy - FY) / 330) ** 2)
sheen[..., 0] = np.clip(1 - fr, 0, 1) ** 2 * 0.10
sheen[..., 1] = np.clip(1 - fr, 0, 1) ** 2 * 0.28
sheen[..., 2] = np.clip(1 - fr, 0, 1) ** 2 * 0.55

# --- soft light cones from the top ---
cones = np.zeros((H, W, 3), np.float32)
for k, (x0, tilt, col) in enumerate([(CX - 1500, 0.35, (0.3, 0.6, 1.0)), (CX - 700, 0.12, (0.35, 0.8, 1.0)),
                                      (CX + 700, -0.12, (0.35, 0.8, 1.0)), (CX + 1500, -0.35, (0.3, 0.6, 1.0))]):
    t = yy / H
    center = x0 + tilt * yy
    wdt = 40 + 420 * t
    prof = np.exp(-((xx - center) / wdt) ** 2) * (1 - t) ** 1.2 * 0.11
    for c in range(3):
        cones[..., c] += prof * col[c]

img = base + neon_a * 0.95 + bloom * 0.55 + halo_a + floor_a * 0.9 + floor_glow * 0.7 + sheen + cones

# vignette, tonemap, dither
vr = np.sqrt(((xx - CX) / (W * 0.62)) ** 2 + ((yy - H * 0.5) / (H * 0.68)) ** 2)
img *= np.clip(1.15 - vr ** 2.2 * 0.85, 0.12, 1)[..., None]
img = 1 - np.exp(-img * 1.35)
img += (rng.random((H, W, 1), dtype=np.float32) - 0.5) / 255 * 2.2
out = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8))
target = os.path.join(os.path.dirname(__file__), '..', 'assets', 'images', 'background.jpg')
out.save(target, quality=90, optimize=True, progressive=True)
print('wrote', os.path.abspath(target), out.size)
