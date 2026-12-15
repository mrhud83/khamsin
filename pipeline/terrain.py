# Builds the eroded terrain: height map, normals, baked sun shadow, sky occlusion and a deposit mask.
import numpy as np, json, sys, time
from numba import njit, prange
from PIL import Image

R = 2048
HALF = 14000.0
CELL = 2 * HALF / R
OUT = sys.argv[1] if len(sys.argv) > 1 else '../public/data'
SUN = np.array([-0.83, 0.37, 0.36]); SUN /= np.linalg.norm(SUN)
rng = np.random.default_rng(7)

def perlin(x, y, seed):
    r = np.random.default_rng(seed)
    perm = r.permutation(256).astype(np.int32); perm = np.concatenate([perm, perm])
    ang = r.random(256) * 2 * np.pi; gx, gy = np.cos(ang), np.sin(ang)
    xi = np.floor(x).astype(np.int64); yi = np.floor(y).astype(np.int64)
    xf = x - xi; yf = y - yi
    u = xf * xf * xf * (xf * (xf * 6 - 15) + 10); v = yf * yf * yf * (yf * (yf * 6 - 15) + 10)
    X = xi & 255; Y = yi & 255
    def g(ix, iy, dx, dy):
        h = perm[perm[ix] + iy]; return gx[h] * dx + gy[h] * dy
    n00 = g(X, Y, xf, yf); n10 = g(X + 1, Y, xf - 1, yf); n01 = g(X, Y + 1, xf, yf - 1); n11 = g(X + 1, Y + 1, xf - 1, yf - 1)
    return ((n00 + u * (n10 - n00)) * (1 - v) + (n01 + u * (n11 - n01)) * v) * 1.5

def fbm(x, y, oct, seed, gain=0.5, lac=2.03):
    s = 0; a = 0.5
    for i in range(oct):
        s = s + a * perlin(x, y, seed + i); x = x * lac + 17.1; y = y * lac - 9.7; a *= gain
    return s

def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

t0 = time.time()
c = (np.arange(R) + 0.5) * CELL - HALF
X, Z = np.meshgrid(c, c)
wx = X + 900 * fbm(X / 4200 + 11.3, Z / 4200 - 4.1, 3, 10)
wz = Z + 900 * fbm(X / 4200 - 7.7, Z / 4200 + 19.4, 3, 20)
rr = np.hypot(wx, wz) + 1e-3
r = np.hypot(X, Z)

# where the mountains stand: an arc to the north, east and west; the south opens onto the dune sea
m = smooth(3300, 6400, rr)
m *= 1 - 0.95 * smooth(0.30, 0.85, wz / rr)
m = np.maximum(m, 0.9 * (1 - smooth(1300, 3000, np.hypot(X - 3400, (Z + 5200) * 1.2))))
m = np.maximum(m, 0.7 * (1 - smooth(700, 2100, np.hypot(X + 5200, (Z - 2600) * 1.3))))   # an outlier massif to the west

# uplift: broad ridged structure; erosion will carve the detail
s = 0; a = 1.0; f = 1 / 5200.0; norm = 0; prev = 1.0
px, pz = wx, wz
for i in range(6):
    v = np.clip(1 - np.abs(perlin(px * f, pz * f, 40 + i)), 0, 1) ** 1.6
    s = s + v * a * prev; norm += a; prev = np.clip(v * 1.5, 0, 1); a *= 0.5; f *= 2.05; px = px + 913.7; pz = pz - 411.3
s /= norm
H = (160 + 1900 * s ** 1.2 + 220 * fbm(wx / 6000, wz / 6000, 3, 60)) * (m * m * (3 - 2 * m))
H += 30 * fbm(X / 900, Z / 900, 5, 70) * m
H = H.astype(np.float64)
print('base', time.time() - t0, H.max())

@njit(cache=True)
def erode(H, H0, maxd, n, seed, inertia, capacity, deposition, erosion, evaporation, gravity, min_slope, radius, maxlife):
    Rr = H.shape[0]
    np.random.seed(seed)
    dep = np.zeros_like(H)
    # brush
    offs = []; wts = []
    wsum = 0.0
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            d = np.sqrt(dx * dx + dy * dy)
            if d <= radius:
                w = 1 - d / radius; offs.append((dx, dy)); wts.append(w); wsum += w
    for it in range(n):
        x = np.random.random() * (Rr - 3) + 1; y = np.random.random() * (Rr - 3) + 1
        dx = 0.0; dy = 0.0; speed = 1.0; water = 1.0; sed = 0.0
        for life in range(maxlife):
            ix = int(x); iy = int(y); u = x - ix; v = y - iy
            h00 = H[iy, ix]; h10 = H[iy, ix + 1]; h01 = H[iy + 1, ix]; h11 = H[iy + 1, ix + 1]
            gx = (h10 - h00) * (1 - v) + (h11 - h01) * v; gy = (h01 - h00) * (1 - u) + (h11 - h10) * u
            hgt = h00 * (1 - u) * (1 - v) + h10 * u * (1 - v) + h01 * (1 - u) * v + h11 * u * v
            dx = dx * inertia - gx * (1 - inertia); dy = dy * inertia - gy * (1 - inertia)
            l = np.sqrt(dx * dx + dy * dy)
            if l < 1e-9: break
            dx /= l; dy /= l
            x += dx; y += dy
            if x < 1 or x >= Rr - 2 or y < 1 or y >= Rr - 2: break
            jx = int(x); jy = int(y); u2 = x - jx; v2 = y - jy
            nh = H[jy, jx] * (1 - u2) * (1 - v2) + H[jy, jx + 1] * u2 * (1 - v2) + H[jy + 1, jx] * (1 - u2) * v2 + H[jy + 1, jx + 1] * u2 * v2
            dh = nh - hgt
            cap = max(-dh, min_slope) * speed * water * capacity
            if sed > cap or dh > 0:
                amt = min(dh, sed) if dh > 0 else (sed - cap) * deposition
                sed -= amt
                H[iy, ix] += amt * (1 - u) * (1 - v); H[iy, ix + 1] += amt * u * (1 - v); H[iy + 1, ix] += amt * (1 - u) * v; H[iy + 1, ix + 1] += amt * u * v
                dep[iy, ix] += amt
            else:
                amt = min((cap - sed) * erosion, -dh)
                for k in range(len(offs)):
                    ox, oy = offs[k]; qx = ix + ox; qy = iy + oy
                    if qx >= 0 and qx < Rr and qy >= 0 and qy < Rr:
                        d = amt * wts[k] / wsum
                        H[qy, qx] = max(H[qy, qx] - d, H0[qy, qx] - maxd)
                sed += amt
            speed = min(np.sqrt(max(speed * speed + dh * -gravity, 0.0)), 6.0)
            water *= (1 - evaporation)
            if water < 0.01: break
    return dep

@njit(cache=True, parallel=True)
def thermal(H, iters, talus):
    Rr = H.shape[0]
    for it in range(iters):
        D = np.zeros_like(H)
        for y in prange(1, Rr - 1):
            for x in range(1, Rr - 1):
                h = H[y, x]; mx = 0.0; bx = 0; by = 0
                for oy in range(-1, 2):
                    for ox in range(-1, 2):
                        if ox == 0 and oy == 0: continue
                        d = (h - H[y + oy, x + ox]) / np.sqrt(ox * ox + oy * oy)
                        if d > mx: mx = d; bx = ox; by = oy
                if mx > talus:
                    D[y, x] -= (mx - talus) * 0.25
        for y in prange(1, Rr - 1):
            for x in range(1, Rr - 1):
                # receive from steeper neighbours
                h = H[y, x]; g = 0.0
                for oy in range(-1, 2):
                    for ox in range(-1, 2):
                        if ox == 0 and oy == 0: continue
                        d = (H[y + oy, x + ox] - h) / np.sqrt(ox * ox + oy * oy)
                        if d > talus: g += (d - talus) * 0.25 / 8.0 * 2.0
                D[y, x] += g
        H += D

# heights in cell units for the droplet model
Hc = H / CELL
t0 = time.time()
H0 = Hc.copy()
dep = erode(Hc, H0, 9.0, 2600000, 3, 0.06, 5.0, 0.25, 0.32, 0.012, 4.0, 0.01, 3, 90)
thermal(Hc, 30, 0.95)
dep2 = erode(Hc, H0, 10.0, 900000, 5, 0.04, 4.0, 0.3, 0.22, 0.02, 4.0, 0.01, 2, 60)
dep = dep + dep2
H = Hc * CELL
print('erosion', time.time() - t0, H.min(), H.max())

# the citadel's shelf: level ground under and around it, blending out
flatK = 1 - smooth(2350, 3300, np.hypot(X, Z * 1.08))
H = H * (1 - flatK) + 0.0 * flatK
H = np.maximum(H, -5)

# dunes (laid over the eroded land; they do not exist on rock)
def dune(t):
    t = t - np.floor(t); k = 0.72
    v = np.where(t < k, t / k, (1 - t) / (1 - k)); return v * v * (3 - 2 * v)
rock = smooth(40, 160, H)
dAmp = (1 - rock) * smooth(2500, 4200, r)
w1 = 1.6 * perlin(X / 1900, Z / 1900, 80) + 0.5 * perlin(X / 600 + 5, Z / 600, 81)
u1 = (X * 0.42 + Z * 0.91) / 620 + w1
a1 = 0.55 + 0.45 * perlin(X / 2400 + 40, Z / 2400, 82)
u2 = (X * 0.55 + Z * 0.83) / 190 + 1.1 * perlin(X / 520 + 9, Z / 520 - 3, 83)
D = dAmp * (58 * a1 * dune(u1) + 10 * dune(u2) * (0.4 + 0.6 * dune(u1 + 0.3)) + 16 * perlin(X / 3100 - 8, Z / 3100 + 2, 84))
# sand banked against the mountain feet
D += 26 * smooth(0, 1, 1 - np.abs(rock - 0.35) / 0.35) * (0.5 + 0.5 * perlin(X / 700, Z / 700, 85)) * smooth(2500, 4200, r)
H = H + D
H += 2.5 * smooth(1700, 2500, r) * (1 - dAmp) * (1 - rock) * fbm(X / 260, Z / 260, 3, 90)
hmin, hmax = float(H.min()), float(H.max())
print('range', hmin, hmax)

# normals
gz, gx = np.gradient(H, CELL)
nl = np.sqrt(gx * gx + gz * gz + 1); nx = -gx / nl; nz = -gz / nl; ny = 1 / nl

@njit(cache=True, parallel=True)
def bake(H, cell, sx, sy, sz):
    Rr = H.shape[0]
    sh = np.ones_like(H); ao = np.ones_like(H)
    hl = np.sqrt(sx * sx + sz * sz); dx = sx / hl; dz = sz / hl; slope = sy / hl
    for j in prange(Rr):
        for i in range(Rr):
            h0 = H[j, i]; s = 1.0; t = cell * 1.2
            for k in range(90):
                fx = i + dx * t / cell; fy = j + dz * t / cell
                if fx < 0 or fy < 0 or fx > Rr - 1.001 or fy > Rr - 1.001: break
                x0 = int(fx); y0 = int(fy); tx = fx - x0; ty = fy - y0
                hh = (H[y0, x0] * (1 - tx) + H[y0, x0 + 1] * tx) * (1 - ty) + (H[y0 + 1, x0] * (1 - tx) + H[y0 + 1, x0 + 1] * tx) * ty
                ray = h0 + 1.5 + slope * t
                pen = (ray - hh) / (t * 0.03)
                if pen < s: s = pen
                if s <= 0: break
                t *= 1.07
                if ray > 2600: break
            sh[j, i] = min(max(s, 0.0), 1.0)
            occ = 0.0
            for a in range(12):
                ax = np.cos(a * 0.5236); az = np.sin(a * 0.5236); mx = 0.0
                for rad in (2.0, 5.0, 11.0, 24.0, 50.0):
                    fx = i + ax * rad; fy = j + az * rad
                    if fx < 0 or fy < 0 or fx > Rr - 1.001 or fy > Rr - 1.001: continue
                    e = (H[int(fy), int(fx)] - h0) / (rad * cell)
                    if e > mx: mx = e
                occ += mx / np.sqrt(1 + mx * mx)
            ao[j, i] = min(max(1 - occ / 12 * 1.1, 0.0), 1.0)
    return sh, ao
sh, ao = bake(H, CELL, SUN[0], SUN[1], SUN[2])

# deposit mask: where water dropped sediment (fans, gully floors) -> sand in the shader
from numpy.fft import rfft2, irfft2
def blur(a, s):
    k = np.fft.fftfreq(R)[:, None] ** 2 + np.fft.rfftfreq(R)[None, :] ** 2
    return irfft2(rfft2(a) * np.exp(-2 * (np.pi ** 2) * (s ** 2) * k), s=a.shape)
dm = blur(np.clip(dep, 0, None), 1.5); dm = np.clip(dm / (np.percentile(dm, 97) + 1e-9), 0, 1)

import os
os.makedirs(OUT, exist_ok=True)
q = np.clip((H - hmin) / (hmax - hmin) * 65535, 0, 65535).astype(np.uint16)
hp = np.zeros((R, R, 3), np.uint8); hp[..., 0] = q >> 8; hp[..., 1] = q & 255
Image.fromarray(hp).save(f'{OUT}/terrain_h.png', optimize=True)
nm = np.zeros((R, R, 4), np.uint8)
nm[..., 0] = np.clip((nx * 0.5 + 0.5) * 255, 0, 255); nm[..., 1] = np.clip((nz * 0.5 + 0.5) * 255, 0, 255); nm[..., 2] = np.clip(dm * 255, 0, 255); nm[..., 3] = 255
Image.fromarray(nm[..., :3]).save(f'{OUT}/terrain_n.webp', quality=92, method=4)
lm = np.zeros((R, R, 3), np.uint8); lm[..., 0] = sh * 255; lm[..., 1] = ao * 255
Image.fromarray(lm).save(f'{OUT}/terrain_l.webp', quality=90, method=4)
json.dump({'res': R, 'half': HALF, 'hmin': hmin, 'hmax': hmax}, open(f'{OUT}/terrain.json', 'w'))
np.save('../build/terrain_h.npy', H.astype(np.float32))
# preview
pv = (np.clip(nx * SUN[0] + ny * SUN[1] + nz * SUN[2], 0, 1) * sh * 0.85 + 0.15 * ao)
Image.fromarray((np.clip(pv, 0, 1) ** 0.6 * 255).astype(np.uint8)).resize((1024, 1024)).save('../build/terrain_preview.jpg')
print('done', time.time() - t0)
