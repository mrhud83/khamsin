# Generates the citadel as real geometry (numpy quads). Original design: a battered sandstone
# megastructure of stacked terraces with fin-walled galleries, colossal niches, loggias, portals,
# stairs, colonnades, a viaduct, ramparts and a walled town.  Units: metres, y up, +z south.
import numpy as np, math

T_WALL, T_FIN, T_TOWN, T_PAD, T_FABRIC, T_VOID, T_PAVE = 0, 2, 3, 4, 5, 6, 7

class Geo:
    def __init__(self):
        self.q = []; self.t = []; self.r = []
    def quad(self, a, b, c, d, t, rnd, hint=None):
        a, b, c, d = (np.asarray(p, float) for p in (a, b, c, d))
        if hint is not None:
            n = np.cross(b - a, d - a)
            if np.dot(n, hint) < 0: b, d = d, b
        self.q.append((a, b, c, d)); self.t.append(t); self.r.append(rnd)
    def prism(self, q0, q1, t, rnd, cap=True, bottom=False):
        q0 = [np.asarray(p, float) for p in q0]; q1 = [np.asarray(p, float) for p in q1]
        cen = (sum(q0) + sum(q1)) / 8
        for k in range(4):
            k2 = (k + 1) % 4
            f = (q0[k] + q0[k2] + q1[k] + q1[k2]) / 4
            self.quad(q0[k], q0[k2], q1[k2], q1[k], t, rnd, f - cen)
        if cap: self.quad(q1[0], q1[1], q1[2], q1[3], t, rnd, sum(q1) / 4 - cen)
        if bottom: self.quad(q0[0], q0[1], q0[2], q0[3], t, rnd, sum(q0) / 4 - cen)
    def box(self, cx, cz, hx, hz, y0, y1, t, rnd, ins=0.0, bottom=False):
        q0 = [(cx - hx, y0, cz + hz), (cx + hx, y0, cz + hz), (cx + hx, y0, cz - hz), (cx - hx, y0, cz - hz)]
        q1 = [(cx - hx + ins, y1, cz + hz - ins), (cx + hx - ins, y1, cz + hz - ins), (cx + hx - ins, y1, cz - hz + ins), (cx - hx + ins, y1, cz - hz + ins)]
        self.prism(q0, q1, t, rnd, True, bottom)
    def arrays(self):
        return np.array(self.q, np.float32), np.array(self.t, np.uint8), np.array(self.r, np.float32)

class Wall:
    """A battered wall face with its own (u along, v up-slope, d outward) coordinates."""
    def __init__(self, A, B, C, D):
        A, B, C, D = (np.asarray(p, float) for p in (A, B, C, D))
        self.mb = (A + B) / 2; mt = (C + D) / 2
        self.w0 = np.linalg.norm(B - A); self.w1 = np.linalg.norm(C - D)
        self.U = (B - A) / self.w0
        W = mt - self.mb; self.L = np.linalg.norm(W); self.W = W / self.L
        self.N = np.cross(self.U, self.W); self.N /= np.linalg.norm(self.N)
        self.rise = self.W[1]          # metres of height per metre of slope length
    def p(self, u, v, d=0.0):
        k = 1 - (v / self.L) * (1 - self.w1 / self.w0)
        return self.mb + self.U * ((u - self.w0 / 2) * k) + self.W * v + self.N * d
    def umin(self, v):  # usable u range at slope position v (in bottom-u units)
        return 0.0, self.w0

def rect(g, w, u0, u1, v0, v1, d, t, rnd, nu=1, nv=1):
    for i in range(nu):
        for j in range(nv):
            a0 = u0 + (u1 - u0) * i / nu; a1 = u0 + (u1 - u0) * (i + 1) / nu
            b0 = v0 + (v1 - v0) * j / nv; b1 = v0 + (v1 - v0) * (j + 1) / nv
            g.quad(w.p(a0, b0, d), w.p(a1, b0, d), w.p(a1, b1, d), w.p(a0, b1, d), t, rnd, w.N)

def recess(g, w, u0, u1, v0, v1, iu0, iu1, iv0, iv1, depth, t, rnd, tback, d0=0.0):
    """Cell [u0,u1]x[v0,v1] with an opening [iu0,iu1]x[iv0,iv1] sunk `depth` into the wall."""
    P = lambda u, v, d=d0: w.p(u, v, d)
    g.quad(P(u0, v0), P(u1, v0), P(iu1, iv0), P(iu0, iv0), t, rnd, w.N)
    g.quad(P(iu0, iv1), P(iu1, iv1), P(u1, v1), P(u0, v1), t, rnd, w.N)
    g.quad(P(u0, v0), P(iu0, iv0), P(iu0, iv1), P(u0, v1), t, rnd, w.N)
    g.quad(P(iu1, iv0), P(u1, v0), P(u1, v1), P(iu1, iv1), t, rnd, w.N)
    b = d0 - depth
    g.quad(P(iu0, iv0), P(iu1, iv0), P(iu1, iv0, b), P(iu0, iv0, b), t, rnd, w.W)       # sill
    g.quad(P(iu0, iv1), P(iu1, iv1), P(iu1, iv1, b), P(iu0, iv1, b), t, rnd, -w.W)      # head
    g.quad(P(iu0, iv0), P(iu0, iv1), P(iu0, iv1, b), P(iu0, iv0, b), t, rnd, w.U)       # left jamb
    g.quad(P(iu1, iv0), P(iu1, iv1), P(iu1, iv1, b), P(iu1, iv0, b), t, rnd, -w.U)      # right jamb
    g.quad(P(iu0, iv0, b), P(iu1, iv0, b), P(iu1, iv1, b), P(iu0, iv1, b), tback, rnd, w.N)

def bar(g, w, u0, u1, v0, v1, d0, d1, t, rnd, taper=0.0):
    """A solid bar standing off the wall between depths d0 (root) and d1 (face); taper thins it toward the top."""
    q0 = [w.p(u0, v0, d0), w.p(u1, v0, d0), w.p(u1, v0, d1), w.p(u0, v0, d1)]
    dt = d0 + (d1 - d0) * (1 - taper)
    q1 = [w.p(u0, v1, d0), w.p(u1, v1, d0), w.p(u1, v1, dt), w.p(u0, v1, dt)]
    g.prism(q0, q1, t, rnd, True, True)

# ---------------------------------------------------------------- wall treatments
def tr_plain(g, w, v0, v1, rnd, R):
    nu = max(1, int(w.w0 / 14)); nv = max(1, int((v1 - v0) / 12))
    rect(g, w, 0, w.w0, v0, v1, 0, T_WALL, rnd, nu, nv)
    if w.w0 > 70 and (v1 - v0) > 16:
        sp = 26 + R.random() * 12; n = int((w.w0 - 24) / sp)
        off = (w.w0 - n * sp) / 2
        for i in range(n + 1):
            u = off + i * sp
            bar(g, w, u - 2.6, u + 2.6, v0, v0 + (v1 - v0) * 0.86, -0.3, 3.4, T_WALL, rnd, taper=0.7)

def tr_windows(g, w, v0, v1, rnd, R, cw=5.8, chh=7.6):
    nv = max(1, int((v1 - v0) / chh)); nu = max(1, int(w.w0 / cw))
    du = w.w0 / nu; dv = (v1 - v0) / nv
    grp = 6 + int(R.random() * 5)
    for j in range(nv):
        rowon = (j % 3 != 2) and j > 0 and j < nv - 0
        a = 0
        while a < nu:
            on = rowon and (a % (grp + 2) < grp) and a > 0 and a < nu - 1
            if on:
                u0 = a * du; b0 = v0 + j * dv
                recess(g, w, u0, u0 + du, b0, b0 + dv, u0 + du * 0.40, u0 + du * 0.60, b0 + dv * 0.22, b0 + dv * 0.74, 1.5, T_WALL, rnd, T_VOID)
                a += 1
            else:
                # merge a run of solid cells into one quad per ~2 cells
                e = a + 1
                while e < nu and e - a < 2 and not (rowon and (e % (grp + 2) < grp) and e > 0 and e < nu - 1): e += 1
                rect(g, w, a * du, e * du, v0 + j * dv, v0 + (j + 1) * dv, 0, T_WALL, rnd)
                a = e
        if j % 3 == 2 and j < nv - 1:   # string course under each pair of floors
            bar(g, w, 0, w.w0, v0 + (j + 1) * dv - 1.1, v0 + (j + 1) * dv, -0.2, 0.9, T_WALL, rnd)

def tr_niches(g, w, v0, v1, rnd, R):
    h = v1 - v0
    cw = 15.0; nu = max(1, int(w.w0 / cw)); du = w.w0 / nu
    nb = 2 if h > 70 else 1
    for b in range(nb):
        b0 = v0 + h * b / nb; b1 = v0 + h * (b + 1) / nb; hh = b1 - b0
        for a in range(nu):
            u0 = a * du
            if a == 0 or a == nu - 1:
                rect(g, w, u0, u0 + du, b0, b1, 0, T_WALL, rnd, 1, max(1, int(hh / 12))); continue
            recess(g, w, u0, u0 + du, b0, b1, u0 + du * 0.24, u0 + du * 0.76, b0 + hh * 0.10, b0 + hh * 0.86, 4.2, T_WALL, rnd, T_WALL)
            # a slit window deep in each niche, and a low sill block
            ws = Wall(w.p(u0 + du * 0.24, b0 + hh * 0.10, -4.2), w.p(u0 + du * 0.76, b0 + hh * 0.10, -4.2), w.p(u0 + du * 0.76, b0 + hh * 0.86, -4.2), w.p(u0 + du * 0.24, b0 + hh * 0.86, -4.2))
            rect(g, ws, ws.w0 * 0.42, ws.w0 * 0.58, ws.L * 0.18, ws.L * 0.8, 0.05, T_VOID, rnd)
            bar(g, w, u0 + du * 0.24, u0 + du * 0.76, b0 + hh * 0.10, b0 + hh * 0.10 + 1.6, -4.2, -1.0, T_WALL, rnd)
        bar(g, w, 0, w.w0, b1 - 1.4, b1, -0.2, 1.1, T_WALL, rnd)

def tr_fins(g, w, v0, v1, rnd, R, hero=False):
    h = v1 - v0
    nb = 3 if h > 95 else (2 if h > 44 else 1)
    sp = (4.6 if hero else 5.4) + R.random() * 1.2; fw = 1.5; depth = 3.4 if hero else 2.8
    m = 9.0
    for b in range(nb):
        b0 = v0 + h * b / nb + 2.2; b1 = v0 + h * (b + 1) / nb - 2.0
        # sunk slot
        rect(g, w, 0, m, v0 + h * b / nb, v0 + h * (b + 1) / nb, 0, T_WALL, rnd, 1, max(1, int(h / nb / 12)))
        rect(g, w, w.w0 - m, w.w0, v0 + h * b / nb, v0 + h * (b + 1) / nb, 0, T_WALL, rnd, 1, max(1, int(h / nb / 12)))
        rect(g, w, m, w.w0 - m, v0 + h * b / nb, b0, 0, T_WALL, rnd, max(1, int(w.w0 / 30)), 1)
        rect(g, w, m, w.w0 - m, b1, v0 + h * (b + 1) / nb, 0, T_WALL, rnd, max(1, int(w.w0 / 30)), 1)
        nseg = max(1, int((w.w0 - 2 * m) / 24))
        rect(g, w, m, w.w0 - m, b0, b1, -depth, T_VOID if hero else T_WALL, rnd, nseg, max(1, int((b1 - b0) / 12)))
        g.quad(w.p(m, b0, 0), w.p(w.w0 - m, b0, 0), w.p(w.w0 - m, b0, -depth), w.p(m, b0, -depth), T_WALL, rnd, w.W)
        g.quad(w.p(m, b1, 0), w.p(w.w0 - m, b1, 0), w.p(w.w0 - m, b1, -depth), w.p(m, b1, -depth), T_WALL, rnd, -w.W)
        g.quad(w.p(m, b0, 0), w.p(m, b1, 0), w.p(m, b1, -depth), w.p(m, b0, -depth), T_WALL, rnd, w.U)
        g.quad(w.p(w.w0 - m, b0, 0), w.p(w.w0 - m, b1, 0), w.p(w.w0 - m, b1, -depth), w.p(w.w0 - m, b0, -depth), T_WALL, rnd, -w.U)
        n = int((w.w0 - 2 * m - 4) / sp); off = (w.w0 - n * sp) / 2
        for i in range(n + 1):
            u = off + i * sp
            bar(g, w, u - fw / 2, u + fw / 2, b0, b1, -depth, 1.1, T_FIN, rnd, taper=0.25)
        # a walkway slab half way up the tall bands
        if b1 - b0 > 30:
            vm = (b0 + b1) / 2
            bar(g, w, m, w.w0 - m, vm - 0.5, vm + 0.5, -depth, 0.2, T_WALL, rnd)

def tr_loggia(g, w, v0, v1, rnd, R):
    h = v1 - v0
    lv0 = v0 + h * 0.34; lv1 = min(v1 - 6, lv0 + 13.0)
    if lv1 - lv0 < 6: return tr_plain(g, w, v0, v1, rnd, R)
    tr_windows_band(g, w, v0, lv0, rnd, R)
    tr_windows_band(g, w, lv1, v1, rnd, R)
    m = 12.0; depth = 8.0
    rect(g, w, 0, m, lv0, lv1, 0, T_WALL, rnd); rect(g, w, w.w0 - m, w.w0, lv0, lv1, 0, T_WALL, rnd)
    rect(g, w, m, w.w0 - m, lv0, lv1, -depth, T_VOID, rnd, max(1, int(w.w0 / 30)), 1)
    g.quad(w.p(m, lv0, 0), w.p(w.w0 - m, lv0, 0), w.p(w.w0 - m, lv0, -depth), w.p(m, lv0, -depth), T_PAVE, rnd, w.W)
    g.quad(w.p(m, lv1, 0), w.p(w.w0 - m, lv1, 0), w.p(w.w0 - m, lv1, -depth), w.p(m, lv1, -depth), T_WALL, rnd, -w.W)
    g.quad(w.p(m, lv0, 0), w.p(m, lv1, 0), w.p(m, lv1, -depth), w.p(m, lv0, -depth), T_WALL, rnd, w.U)
    g.quad(w.p(w.w0 - m, lv0, 0), w.p(w.w0 - m, lv1, 0), w.p(w.w0 - m, lv1, -depth), w.p(w.w0 - m, lv0, -depth), T_WALL, rnd, -w.U)
    sp = 8.5; n = int((w.w0 - 2 * m) / sp); off = (w.w0 - n * sp) / 2
    for i in range(n + 1):
        u = off + i * sp
        bar(g, w, u - 1.0, u + 1.0, lv0, lv1, -2.6, -0.4, T_WALL, rnd)
    bar(g, w, m, w.w0 - m, lv0, lv0 + 1.2, -0.5, 0.4, T_WALL, rnd)   # balustrade

def tr_windows_band(g, w, v0, v1, rnd, R):
    if v1 - v0 < 9: rect(g, w, 0, w.w0, v0, v1, 0, T_WALL, rnd, max(1, int(w.w0 / 14)), 1)
    else: tr_windows(g, w, v0, v1, rnd, R)

def tr_portal(g, w, v0, v1, rnd, R, count=1):
    h = v1 - v0
    pw = min(46.0, w.w0 * 0.22 / count); ph = min(h * 0.72, 58.0)
    seg = w.w0 / count
    for c in range(count):
        s0 = c * seg; cu = s0 + seg / 2
        side = (seg - pw - 16) / 2
        if side > 20:
            ws0 = SubWall(w, s0, s0 + side); tr_windows_band(g, ws0, v0, v1, rnd, R)
            ws1 = SubWall(w, s0 + seg - side, s0 + seg); tr_windows_band(g, ws1, v0, v1, rnd, R)
        else:
            rect(g, w, s0, s0 + side, v0, v1, 0, T_WALL, rnd, 1, max(1, int(h / 12))); rect(g, w, s0 + seg - side, s0 + seg, v0, v1, 0, T_WALL, rnd, 1, max(1, int(h / 12)))
        # three nested frames stepping inward to a dark mouth
        u0, u1 = s0 + side, s0 + seg - side
        a0, a1, b1 = cu - pw / 2 - 8, cu + pw / 2 + 8, v0 + ph + 8
        d = 0.0
        outer = (u0, u1, v0, v1)
        for k in range(3):
            i0, i1, it = cu - pw / 2 - 8 + k * 4, cu + pw / 2 + 8 - k * 4, v0 + ph + 8 - k * 4
            P = lambda u, v: w.p(u, v, d)
            o0, o1, ob, ot = outer
            g.quad(P(o0, ob), P(i0, ob), P(i0, it), P(o0, ot), T_WALL, rnd, w.N)
            g.quad(P(i1, ob), P(o1, ob), P(o1, ot), P(i1, it), T_WALL, rnd, w.N)
            g.quad(P(i0, it), P(i1, it), P(o1, ot), P(o0, ot), T_WALL, rnd, w.N)
            dd = d - (2.5 if k < 2 else 9.0)
            g.quad(w.p(i0, v0, d), w.p(i0, it, d), w.p(i0, it, dd), w.p(i0, v0, dd), T_WALL, rnd, w.U)
            g.quad(w.p(i1, v0, d), w.p(i1, it, d), w.p(i1, it, dd), w.p(i1, v0, dd), T_WALL, rnd, -w.U)
            g.quad(w.p(i0, it, d), w.p(i1, it, d), w.p(i1, it, dd), w.p(i0, it, dd), T_WALL, rnd, -w.W)
            outer = (i0, i1, v0, it); d = dd
        g.quad(w.p(outer[0], v0, d), w.p(outer[1], v0, d), w.p(outer[1], outer[3], d), w.p(outer[0], outer[3], d), T_VOID, rnd, w.N)

class SubWall(Wall):
    """A slice [ua, ub] of a parent wall, exposing the same interface."""
    def __init__(self, w, ua, ub):
        self.par = w; self.ua = ua; self.w0 = ub - ua; self.w1 = self.w0; self.L = w.L; self.U = w.U; self.W = w.W; self.N = w.N; self.rise = w.rise
    def p(self, u, v, d=0.0): return self.par.p(self.ua + u, v, d)

TREAT = {'plain': tr_plain, 'windows': tr_windows, 'niches': tr_niches, 'fins': tr_fins, 'loggia': tr_loggia}

class Block:
    def __init__(self, cx, cz, wx, wz, y0, y1, batter, faces='pppp', roof=True, dress=True, t=T_WALL, cornice=True, plinth=True, solid=True):
        self.cx, self.cz, self.hx, self.hz, self.y0, self.y1, self.batter = cx, cz, wx / 2, wz / 2, y0, y1, batter
        self.faces = faces; self.roof = roof; self.dress = dress; self.t = t; self.cornice = cornice; self.plinth = plinth; self.solid = solid
        h = y1 - y0; self.ins = min(batter * h, min(self.hx, self.hz) * 0.8)
        self.rx, self.rz = self.hx - self.ins, self.hz - self.ins
    def height(self, x, z):
        d = np.minimum(self.hx - np.abs(x - self.cx), self.hz - np.abs(z - self.cz))
        return np.where(d < 0, -1e9, self.y0 + np.minimum(self.y1 - self.y0, d / max(self.batter, 1e-3)))

FACE = {'p': 'plain', 'w': 'windows', 'n': 'niches', 'f': 'fins', 'F': 'herofins', 'l': 'loggia', 'g': 'portal', 'G': 'portal3', 'x': 'none'}

def emit_block(g, b, R, hide=None):
    rnd = R.random()
    b.rnd = rnd
    cx, cz, hx, hz, y0, y1, ins = b.cx, b.cz, b.hx, b.hz, b.y0, b.y1, b.ins
    lo = [(cx - hx, y0, cz + hz), (cx + hx, y0, cz + hz), (cx + hx, y0, cz - hz), (cx - hx, y0, cz - hz)]
    hi = [(cx - hx + ins, y1, cz + hz - ins), (cx + hx - ins, y1, cz + hz - ins), (cx + hx - ins, y1, cz - hz + ins), (cx - hx + ins, y1, cz - hz + ins)]
    for k in range(4):     # s, e, n, w
        k2 = (k + 1) % 4
        w = Wall(lo[k], lo[k2], hi[k2], hi[k])
        tr = FACE[b.faces[k]]
        if tr == 'none': continue
        L = w.L
        pl = 5.5 / w.rise if (b.plinth and L > 30) else 0.0
        co = 3.0 / w.rise if (b.cornice and L > 22) else 0.0
        if b.t != T_WALL:
            rect(g, w, 0, w.w0, 0, L, 0, b.t, rnd, max(1, int(w.w0 / 16)), max(1, int(L / 12))); continue
        if pl > 0:
            rect(g, w, 0, w.w0, 0, pl, 1.6, T_WALL, rnd, max(1, int(w.w0 / 16)), 1)
            g.quad(w.p(0, pl, 0), w.p(w.w0, pl, 0), w.p(w.w0, pl, 1.6), w.p(0, pl, 1.6), T_WALL, rnd, w.W)
            g.quad(w.p(0, 0, 0), w.p(0, pl, 0), w.p(0, pl, 1.6), w.p(0, 0, 1.6), T_WALL, rnd, -w.U)
            g.quad(w.p(w.w0, 0, 0), w.p(w.w0, pl, 0), w.p(w.w0, pl, 1.6), w.p(w.w0, 0, 1.6), T_WALL, rnd, w.U)
        v0, v1 = pl, L - co
        if tr == 'herofins': tr_fins(g, w, v0, v1, rnd, R, hero=True)
        elif tr == 'portal': tr_portal(g, w, v0, v1, rnd, R, 1)
        elif tr == 'portal3': tr_portal(g, w, v0, v1, rnd, R, 3)
        else: TREAT[tr](g, w, v0, v1, rnd, R)
        if co > 0:
            # cornice: a projecting band with a shadowed underside
            g.quad(w.p(0, v1, 0), w.p(w.w0, v1, 0), w.p(w.w0, v1 + co * 0.3, 1.8), w.p(0, v1 + co * 0.3, 1.8), T_WALL, rnd, -w.W)
            rect(g, w, 0, w.w0, v1 + co * 0.3, L, 1.8, T_WALL, rnd, max(1, int(w.w0 / 16)), 1)
            g.quad(w.p(0, L, 0), w.p(w.w0, L, 0), w.p(w.w0, L, 1.8), w.p(0, L, 1.8), T_WALL, rnd, w.W)
            g.quad(w.p(0, v1, 0), w.p(0, L, 0), w.p(0, L, 1.8), w.p(0, v1 + co * 0.3, 1.8), T_WALL, rnd, -w.U)
            g.quad(w.p(w.w0, v1, 0), w.p(w.w0, L, 0), w.p(w.w0, L, 1.8), w.p(w.w0, v1 + co * 0.3, 1.8), T_WALL, rnd, w.U)
    if b.roof:
        rx, rz = b.rx, b.rz
        nx = max(1, int(rx * 2 / 22)); nz = max(1, int(rz * 2 / 22))
        tt = T_PAD if b.t == T_PAD else (T_TOWN if b.t == T_TOWN else T_WALL)
        for i in range(nx):
            for j in range(nz):
                x0 = cx - rx + 2 * rx * i / nx; x1 = cx - rx + 2 * rx * (i + 1) / nx
                z0 = cz - rz + 2 * rz * j / nz; z1 = cz - rz + 2 * rz * (j + 1) / nz
                g.quad((x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0), tt, rnd, (0, 1, 0))

def parapet(g, b, R, h=2.8, t=2.4, typ=T_WALL):
    rx, rz, y = b.rx, b.rz, b.y1
    for (cx, cz, wx, wz) in [(0, rz - t / 2, rx * 2, t), (0, -rz + t / 2, rx * 2, t), (rx - t / 2, 0, t, rz * 2 - 2 * t), (-rx + t / 2, 0, t, rz * 2 - 2 * t)]:
        g.box(b.cx + cx, b.cz + cz, wx / 2, wz / 2, y, y + h, typ, b.rnd, 0.15)

def stairs(g, cx, z_top, width, y_top, y_bot, R, run=1.5, rise=0.75, dirz=1):
    """Real steps descending toward dirz, with stepped cheek walls."""
    n = int((y_top - y_bot) / rise); rnd = R.random()
    for i in range(n):
        y1 = y_top - i * rise; z0 = z_top + dirz * i * run; z1 = z_top + dirz * (i + 1) * run
        g.quad((cx - width / 2, y1, z0), (cx + width / 2, y1, z0), (cx + width / 2, y1, z1), (cx - width / 2, y1, z1), T_PAVE, rnd, (0, 1, 0))
        g.quad((cx - width / 2, y1, z1), (cx + width / 2, y1, z1), (cx + width / 2, y1 - rise, z1), (cx - width / 2, y1 - rise, z1), T_WALL, rnd, (0, 0, dirz))
    L = n * run
    for s in (-1, 1):
        k = 7
        for j in range(k):
            za = z_top + dirz * L * j / k; zb = z_top + dirz * L * (j + 1) / k
            yt = y_top - (y_top - y_bot) * j / k + 3.0
            g.box(cx + s * (width / 2 + 7), (za + zb) / 2, 7, abs(zb - za) / 2, y_bot - 6, yt, T_WALL, rnd, 0.3)
    return [Block(cx, z_top + dirz * L * (j + 0.5) / 6, width + 28, L / 6, y_bot - 6, y_top - (y_top - y_bot) * (j + 0.5) / 6, 0.0) for j in range(6)]

def colonnade(g, x0, z0, x1, z1, y, h, R, sp=11.0, cw=3.2):
    L = math.hypot(x1 - x0, z1 - z0); n = max(1, int(L / sp)); rnd = R.random()
    for i in range(n + 1):
        x = x0 + (x1 - x0) * i / n; z = z0 + (z1 - z0) * i / n
        g.box(x, z, cw / 2 + 0.5, cw / 2 + 0.5, y, y + 1.6, T_WALL, rnd, 0.1)
        g.box(x, z, cw / 2, cw / 2, y + 1.6, y + h - 2.2, T_WALL, rnd, 0.35)
        g.box(x, z, cw / 2 + 0.3, cw / 2 + 0.3, y + h - 2.2, y + h - 1.0, T_WALL, rnd, -0.5)
    mx, mz = (x0 + x1) / 2, (z0 + z1) / 2
    hx = abs(x1 - x0) / 2 + cw; hz = abs(z1 - z0) / 2 + cw
    g.box(mx, mz, max(hx, cw * 0.75), max(hz, cw * 0.75), y + h - 1.0, y + h + 2.6, T_WALL, rnd, 0.0, bottom=True)

def build(seed=20261215, terrain=None):
    R = np.random.default_rng(seed)
    g = Geo()
    blocks = []
    def add(*a, **k):
        b = Block(*a, **k); blocks.append(b); return b
    Y = 40.0   # top of the platform

    # platform in two battered steps
    add(0, -30, 2760, 2100, -10, 22, 1.15, 'pppp', dress=False, cornice=False)
    add(0, -30, 2600, 1950, 22, Y, 0.8, 'pppp', dress=False)
    # the keep
    add(0, -160, 1380, 980, Y, 170, 0.42, 'FnFn')
    add(-40, -190, 1010, 710, 170, 300, 0.34, 'wflf')
    add(-70, -210, 700, 490, 300, 436, 0.28, 'fnfn')
    add(-90, -220, 470, 330, 436, 560, 0.24, 'gwww')
    add(-95, -226, 290, 210, 560, 664, 0.2, 'ffff')
    add(-95, -230, 160, 120, 664, 744, 0.16, 'nnnn')
    for x, zw, top in [(-152, 96, 900), (-95, 116, 980), (-38, 96, 876)]:
        add(x, -230, 18, zw, 744, top, 0.02, 'pppp', dress=False, cornice=False, plinth=False)
    # wings
    add(-1010, 60, 480, 840, Y, 100, 0.4, 'wwnF')
    add(-1020, 30, 330, 570, 100, 176, 0.3, 'ffwf')
    add(-1030, -40, 184, 270, 176, 262, 0.24, 'nwnw')
    add(990, -40, 520, 940, Y, 94, 0.4, 'wFnw')
    add(1000, -80, 360, 610, 94, 184, 0.3, 'wfwf')
    add(1010, -210, 204, 296, 184, 280, 0.24, 'fnfn')
    # south gallery: the hero fin wall, with an upper storey
    add(0, 566, 1220, 176, Y, 90, 0.5, 'FwLw'.replace('L', 'l'))
    add(0, 566, 820, 92, 90, 114, 0.4, 'fpfp')
    add(-430, 772, 390, 172, Y, 74, 0.5, 'Fwww')
    add(430, 772, 390, 172, Y, 74, 0.5, 'Fwww')
    # mid ziggurats flanking the forecourt
    for s in (-1, 1):
        add(s * 850, 720, 310, 310, Y, 84, 0.4, 'nnnn')
        add(s * 850, 720, 210, 210, 84, 116, 0.36, 'ffff')
        add(s * 850, 720, 120, 120, 116, 142, 0.3, 'wwww')
    # north hangars, landing deck, control tower
    add(-350, -790, 800, 270, Y, 104, 0.36, 'wwGw')
    add(-350, -790, 470, 140, 104, 138, 0.3, 'fwfw')
    add(520, -790, 580, 320, Y, 50, 0.5, 'pppp', t=T_PAD, dress=False, cornice=False, plinth=False)
    add(880, -830, 66, 66, Y, 150, 0.1, 'wwww')
    add(880, -830, 96, 96, 150, 164, -0.2, 'wwww', dress=False)
    # corner bastions
    for sx in (-1, 1):
        for sz in (-1, 1):
            add(sx * 1160, sz * 850 - 30, 196, 196, Y, 124, 0.3, 'ffff' if sz > 0 else 'nnnn')
            add(sx * 1160, sz * 850 - 30, 104, 104, 124, 170, 0.2, 'wwww')

    main = list(blocks)
    # shoulder annexes: lower slabs abutting the big tiers so the mass interlocks
    for b in main[2:20]:
        hgt = b.y1 - b.y0
        if hgt < 40 or b.hx < 90: continue
        for k in range(int(2 + R.random() * 3)):
            side = int(R.random() * 4)
            frac = 0.45 + R.random() * 0.3
            ln = (b.hx if side in (0, 2) else b.hz) * (0.25 + R.random() * 0.4)
            out = 30 + R.random() * 60
            pos = (R.random() * 2 - 1) * ((b.hx if side in (0, 2) else b.hz) - ln) * 0.8
            if side == 0: c = (b.cx + pos, b.cz + b.hz + out / 2 - 14, ln * 2, out + 28)
            elif side == 2: c = (b.cx + pos, b.cz - b.hz - out / 2 + 14, ln * 2, out + 28)
            elif side == 1: c = (b.cx + b.hx + out / 2 - 14, b.cz + pos, out + 28, ln * 2)
            else: c = (b.cx - b.hx - out / 2 + 14, b.cz + pos, out + 28, ln * 2)
            fc = ''.join(R.choice(list('wwfnp')) for _ in range(4))
            add(c[0], c[1], c[2], c[3], b.y0, b.y0 + hgt * frac, 0.3, fc)

    # roof structures, two generations deep
    def dress(b, depth):
        if not b.dress or b.t != T_WALL: return
        rx, rz = b.rx, b.rz
        if rx < 26 or rz < 26: return
        area = rx * rz * 4
        n = int(np.clip(area / 22000, 1, 10)) if depth == 0 else int(np.clip(area / 9000, 0, 3))
        for i in range(n):
            w = 22 + R.random() * min(110, rx * 0.7); d = 20 + R.random() * min(90, rz * 0.7)
            px = (R.random() * 2 - 1) * max(0, rx - w / 2 - 12); pz = (R.random() * 2 - 1) * max(0, rz - d / 2 - 12)
            # keep clear of the footprint of anything standing on this roof
            x, z = b.cx + px, b.cz + pz
            if any(abs(o.y0 - b.y1) < 1 and abs(x - o.cx) < o.hx + w / 2 + 6 and abs(z - o.cz) < o.hz + d / 2 + 6 for o in blocks): continue
            h = 7 + R.random() * (22 if depth == 0 else 9)
            fc = ''.join(R.choice(list('wwwpf')) for _ in range(4)) if h > 14 else 'pppp'
            nb = add(x, z, w, d, b.y1, b.y1 + h, 0.25, fc, cornice=h > 12, plinth=False)
            nb.gen = depth + 1
            if depth == 0: dress(nb, 1)
    for b in list(blocks): dress(b, 0)

    # ramparts with towers, south gate
    RX, RZ0, RZ1 = 1640, -1420, 1330
    add(-RX / 2 - 85, RZ1, RX - 170, 44, -8, 58, 0.22, 'wpwp', dress=False)
    add(RX / 2 + 85, RZ1, RX - 170, 44, -8, 58, 0.22, 'wpwp', dress=False)
    add(0, RZ0, RX * 2, 44, -8, 58, 0.22, 'pppp', dress=False)
    add(-RX, (RZ0 + RZ1) / 2, 44, RZ1 - RZ0, -8, 58, 0.22, 'pppp', dress=False)
    add(RX, (RZ0 + RZ1) / 2, 44, RZ1 - RZ0, -8, 58, 0.22, 'pppp', dress=False)
    for x in np.linspace(-RX, RX, 13):
        for z in (RZ0, RZ1):
            if z == RZ1 and abs(x) < 200: continue
            add(x, z, 76, 76, -8, 92, 0.16, 'wwww', dress=False)
    for z in np.linspace(RZ0, RZ1, 11)[1:-1]:
        for x in (-RX, RX): add(x, z, 76, 76, -8, 92, 0.16, 'wwww', dress=False)
    for s in (-1, 1):
        add(s * 130, RZ1, 112, 112, -8, 138, 0.14, 'nnnn')
        add(s * 130, RZ1, 70, 70, 138, 166, 0.12, 'wwww', dress=False)
    add(0, RZ1, 150, 40, 70, 104, 0.0, 'fpfp', dress=False, plinth=False)   # bridge over the gate
    # pylons along the processional way
    for i in range(9):
        for s in (-1, 1): add(s * 96, RZ1 + 150 + i * 120, 15, 15, -8, 70, 0.05, 'pppp', dress=False, cornice=False, plinth=False)
    # viaduct east to the mountains
    for i in range(34):
        x = RX + 70 + i * 62
        add(x, 220, 16, 30, -30, 60, 0.06, 'pppp', dress=False, cornice=False, plinth=False)
    add(RX + 70 + 33 * 31, 220, 34 * 62, 36, 60, 68, 0.0, 'pppp', dress=False, plinth=False, cornice=False)

    for b in blocks: emit_block(g, b, R)
    for b in blocks:
        if b.t == T_WALL and b.roof and b.rx > 16 and b.rz > 16 and b.cornice: parapet(g, b, R)

    extra_solids = []
    # grand stair up the south face of the platform, flanked by colonnades to the gallery
    zt = -30 + 1050 - 0.8 * 18 - 1.15 * 0   # top edge of upper platform step (approx)
    extra_solids += stairs(g, 0, 990, 190, Y, -4, R)
    colonnade(g, -112, 960, -112, 680, Y, 26, R); colonnade(g, 112, 960, 112, 680, Y, 26, R)
    # colonnaded court between keep and gallery
    colonnade(g, -560, 440, 560, 440, Y, 22, R, sp=12)
    # small roof plant: vents, tanks, kiosks, pipe runs, masts
    def small(b, count):
        for i in range(count):
            rx, rz = b.rx - 6, b.rz - 6
            if rx < 4 or rz < 4: return
            x = b.cx + (R.random() * 2 - 1) * rx; z = b.cz + (R.random() * 2 - 1) * rz
            if any(abs(o.y0 - b.y1) < 1 and abs(x - o.cx) < o.hx + 5 and abs(z - o.cz) < o.hz + 5 for o in blocks): continue
            k = R.random(); rnd = R.random()
            if k < 0.45: g.box(x, z, 1.2 + R.random() * 3.5, 1.2 + R.random() * 3.5, b.y1, b.y1 + 1.5 + R.random() * 4, T_WALL, rnd, 0.1)
            elif k < 0.6:   # vent tower with a dark throat
                w = 2 + R.random() * 2; h = 7 + R.random() * 12
                g.box(x, z, w, w, b.y1, b.y1 + h, T_WALL, rnd, 0.4); g.box(x, z, w + 0.6, w + 0.6, b.y1 + h, b.y1 + h + 1.2, T_VOID, rnd, 0.0, bottom=True)
            elif k < 0.75:  # long pipe / duct run
                L = 12 + R.random() * 40
                if R.random() < 0.5: g.box(x, z, L / 2, 0.8, b.y1 + 0.6, b.y1 + 2.0, T_FIN, rnd, 0, bottom=True)
                else: g.box(x, z, 0.8, L / 2, b.y1 + 0.6, b.y1 + 2.0, T_FIN, rnd, 0, bottom=True)
            elif k < 0.9:   # sunk-looking court: a low rim round a paved panel
                w = 8 + R.random() * 16; d = 8 + R.random() * 16
                g.quad((x - w, b.y1 + 0.08, z + d), (x + w, b.y1 + 0.08, z + d), (x + w, b.y1 + 0.08, z - d), (x - w, b.y1 + 0.08, z - d), T_PAVE, rnd, (0, 1, 0))
                for (ax, az, ww, dd) in [(0, d, w, 0.6), (0, -d, w, 0.6), (w, 0, 0.6, d), (-w, 0, 0.6, d)]: g.box(x + ax, z + az, ww, dd, b.y1, b.y1 + 1.3, T_WALL, rnd, 0.05)
            else:           # mast
                g.box(x, z, 0.5, 0.5, b.y1, b.y1 + 14 + R.random() * 16, T_FIN, rnd, 0.3)
    for b in blocks:
        if b.t == T_WALL and b.roof and b.dress: small(b, int(np.clip(b.rx * b.rz * 4 / 1400, 3, 130)))

    # banners on the gate towers and the keep portal, pylons
    banners = []
    def banner(x, y0, y1, z, w, axis, rnd):
        if axis == 'z': g.quad((x - w / 2, y0, z), (x + w / 2, y0, z), (x + w / 2, y1, z), (x - w / 2, y1, z), T_FABRIC, rnd, (0, 0, 1))
        else: g.quad((x, y0, z - w / 2), (x, y0, z + w / 2), (x, y1, z + w / 2), (x, y1, z - w / 2), T_FABRIC, rnd, (1, 0, 0))
    for s in (-1, 1):
        banner(s * 130, 60, 128, RZ1 + 58.5, 16, 'z', 0.1)
        for i in range(9): banner(s * 96 - s * 8.2, 22, 64, RZ1 + 150 + i * 120, 9, 'x', 0.3 + 0.05 * (i % 3))
    for i in range(5): banner(-330 + i * 120 - 90, 300, 360, -220 + 155 - 0.28 * 30 + 1.5, 12, 'z', 0.2)

    # landing-deck furniture and beacons
    beacons = [(-95, 646, -230), (880, 168, -830), (-1030, 214, -40), (1010, 224, -210)]
    for sx in (-1, 1):
        for sz in (-1, 1): beacons.append((sx * 1160, 174, sz * 850 - 30))
    for s in (-1, 1): beacons.append((s * 130, 170, RZ1))
    for (x, z) in [(290, -690), (750, -690), (290, -890), (750, -890)]:
        g.box(x, z, 0.6, 0.6, 50, 62, T_FIN, 0.5, 0.2); beacons.append((x, 63, z))
    for i in range(26):
        x = 300 + R.random() * 440; z = -900 + R.random() * 60
        g.box(x, z, 1.5 + R.random() * 3, 1.5 + R.random() * 2.5, 50, 51.5 + R.random() * 3.5, T_FIN if R.random() < 0.4 else T_WALL, R.random(), 0.02)

    # ------------------------------------------------------------ the town: walled compounds on a street grid
    town = []
    th = terrain if terrain is not None else (lambda x, z: 0.0)
    for gx in np.arange(-2500, 2501, 44.0):
        for gz in np.arange(-2300, 2500, 40.0):
            if abs(gx) < RX + 70 and RZ0 - 70 < gz < RZ1 + 70: continue
            if abs(gx) < 150 and gz > 0: continue
            if 150 < gz < 290 and gx > RX: continue      # under the viaduct
            r = math.hypot(gx, gz * 1.05)
            dens = 1 - np.clip((r - 2050) / 640, 0, 1)
            quarter = 0.5 + 0.5 * math.sin(gx * 0.0031 + 1.3) * math.cos(gz * 0.0042 - 0.4)
            street = (round(gx / 44) % 7 == 0) or (round(gz / 40) % 6 == 0)
            if street or R.random() > dens * (0.78 + 0.22 * quarter): continue
            y = float(th(gx, gz))
            if y > 20: continue
            rnd = R.random()
            W, D = 36 + R.random() * 5, 32 + R.random() * 5
            x, z = gx + (R.random() - 0.5) * 3, gz + (R.random() - 0.5) * 3
            # compound wall
            for (ax, az, ww, dd) in [(0, D / 2, W / 2, 0.6), (0, -D / 2, W / 2, 0.6), (W / 2, 0, 0.6, D / 2), (-W / 2, 0, 0.6, D / 2)]:
                g.box(x + ax, z + az, ww, dd, y - 2, y + 2.6 + rnd * 1.2, T_TOWN, rnd, 0.1)
            # rooms against the walls, leaving a court
            nrm = 4 + int(R.random() * 4)
            for k in range(nrm):
                side = int(R.random() * 4)
                w = 9 + R.random() * 14; d = 8 + R.random() * 8; h = 3.6 + R.random() * R.random() * 12
                if side == 0: bx, bz, hw, hd = x + (R.random() - 0.5) * (W - w), z + D / 2 - d / 2 - 0.5, w / 2, d / 2
                elif side == 1: bx, bz, hw, hd = x + (R.random() - 0.5) * (W - w), z - D / 2 + d / 2 + 0.5, w / 2, d / 2
                elif side == 2: bx, bz, hw, hd = x + W / 2 - d / 2 - 0.5, z + (R.random() - 0.5) * (D - w), d / 2, w / 2
                else: bx, bz, hw, hd = x - W / 2 + d / 2 + 0.5, z + (R.random() - 0.5) * (D - w), d / 2, w / 2
                rr = R.random()
                g.box(bx, bz, hw, hd, y - 2, y + h, T_TOWN, rr, 0.35)
                # roof parapet and a few roof boxes
                for (ax, az, ww, dd) in ([(0, hd - 0.7, hw - 0.4, 0.3), (0, -hd + 0.7, hw - 0.4, 0.3), (hw - 0.7, 0, 0.3, hd - 0.4), (-hw + 0.7, 0, 0.3, hd - 0.4)] if R.random() < 0.3 else []):
                    g.box(bx + ax, bz + az, ww, dd, y + h, y + h + 0.8, T_TOWN, rr, 0.0)
                if R.random() < 0.35: g.box(bx + (R.random() - 0.5) * hw, bz + (R.random() - 0.5) * hd, 1.6, 1.6, y + h, y + h + 2.2 + R.random() * 2, T_TOWN, R.random(), 0.1)
                if R.random() < 0.12:   # wind tower
                    g.box(bx, bz, 1.7, 1.7, y + h, y + h + 7 + R.random() * 6, T_TOWN, R.random(), 0.2)
                if h > 6: town.append(Block(bx, bz, hw * 2, hd * 2, y - 2, y + h, 0.05))
            if R.random() < 0.22:   # an awning in the court
                aw = 5 + R.random() * 5
                ax, az = x + (R.random() - 0.5) * 12, z + (R.random() - 0.5) * 10
                g.quad((ax - aw, y + 3.4, az + 3), (ax + aw, y + 3.4, az + 3), (ax + aw, y + 4.0, az - 3), (ax - aw, y + 4.0, az - 3), T_FABRIC, 0.5 + 0.5 * R.random(), (0, 1, 0))
    solids = [b for b in blocks if b.solid] + extra_solids + town
    return g, solids, beacons

if __name__ == '__main__':
    g, solids, beacons = build()
    q, t, r = g.arrays()
    print('quads', len(q), 'solids', len(solids))
