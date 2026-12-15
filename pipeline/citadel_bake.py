# Builds the citadel mesh in Blender, path-traces sky light and sun bounce per vertex, writes a compact binary.
import bpy, sys, json, time, math, struct
import numpy as np
sys.path.insert(0, '.')
import citadel_gen as CG
from mathutils import Vector

SPP = int(sys.argv[sys.argv.index('--') + 1]) if '--' in sys.argv else 64
OUT = '../public/data'
SUN = np.array([-0.83, 0.37, 0.36]); SUN /= np.linalg.norm(SUN)
t0 = time.time()
TH = np.load('../build/terrain_h.npy'); TR = TH.shape[0]; THALF = 14000.0; TCELL = 2 * THALF / TR
def th(x, z):
    fx = (x + THALF) / TCELL - 0.5; fz = (z + THALF) / TCELL - 0.5
    return TH[int(np.clip(round(fz), 0, TR - 1)), int(np.clip(round(fx), 0, TR - 1))]
g, solids, beacons = CG.build(terrain=th)
Q, T, Rn = g.arrays()
nq = len(Q)
print('quads', nq, time.time() - t0)

# split large faces so per-vertex light has enough samples to show gradients and contact shade
L = 30.0
e1 = np.maximum(np.linalg.norm(Q[:, 1] - Q[:, 0], axis=1), np.linalg.norm(Q[:, 2] - Q[:, 3], axis=1))
e2 = np.maximum(np.linalg.norm(Q[:, 3] - Q[:, 0], axis=1), np.linalg.norm(Q[:, 2] - Q[:, 1], axis=1))
nu = np.clip(np.ceil(e1 / L).astype(int), 1, 24); nv = np.clip(np.ceil(e2 / L).astype(int), 1, 24)
big = (nu > 1) | (nv > 1)
outQ = [Q[~big]]; outT = [T[~big]]; outR = [Rn[~big]]
for a_, b_ in set(zip(nu[big].tolist(), nv[big].tolist())):
    m = big & (nu == a_) & (nv == b_); q = Q[m]
    for i in range(a_):
        for j in range(b_):
            def P_(u, v): return (q[:, 0] * (1 - u) + q[:, 1] * u)[:, :] * (1 - v) + (q[:, 3] * (1 - u) + q[:, 2] * u) * v
            u0, u1, v0, v1 = i / a_, (i + 1) / a_, j / b_, (j + 1) / b_
            outQ.append(np.stack([P_(u0, v0), P_(u1, v0), P_(u1, v1), P_(u0, v1)], axis=1)); outT.append(T[m]); outR.append(Rn[m])
Q = np.concatenate(outQ); T = np.concatenate(outT); Rn = np.concatenate(outR); nq = len(Q)
print('after split', nq)
# weld corners that share position and surface type
P = Q.reshape(-1, 3)
key = np.concatenate([np.round(P * 20).astype(np.int64), np.repeat(T, 4)[:, None].astype(np.int64), np.repeat((Rn * 255).astype(np.int64), 4)[:, None]], axis=1)
_, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
V = P[first]; VT = np.repeat(T, 4)[first]; VR = np.repeat(Rn, 4)[first]
F = inv.reshape(-1, 4)
print('verts', len(V), time.time() - t0)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
def to_b(v): return np.stack([v[:, 0], -v[:, 2], v[:, 1]], axis=1)
def make(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(verts)); me.vertices.foreach_set('co', to_b(verts).astype(np.float32).ravel())
    n = len(faces); k = faces.shape[1]
    me.loops.add(n * k); me.loops.foreach_set('vertex_index', faces.astype(np.int32).ravel())
    me.polygons.add(n); me.polygons.foreach_set('loop_start', np.arange(0, n * k, k, dtype=np.int32)); me.polygons.foreach_set('loop_total', np.full(n, k, np.int32))
    me.update(calc_edges=True); me.validate()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob); return ob
def mat(name, col):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    d = nt.nodes.new('ShaderNodeBsdfDiffuse'); d.inputs['Color'].default_value = (*col, 1)
    o = nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(d.outputs[0], o.inputs[0]); return m
cit = make('citadel', V, F)
cit.data.materials.append(mat('stone', (0.60, 0.52, 0.42))); cit.data.materials.append(mat('void', (0.05, 0.045, 0.04))); cit.data.materials.append(mat('cloth', (0.35, 0.10, 0.06)))
mi = np.where(T == CG.T_VOID, 1, np.where(T == CG.T_FABRIC, 2, 0)).astype(np.int32)
cit.data.polygons.foreach_set('material_index', mi)
# ground: the terrain around the site, so light bounces off the sand
s = 4; sub = TH[::s, ::s]; n = sub.shape[0]
c = (np.arange(n) * s + 0.5) * TCELL - THALF
m = np.abs(c) < 4600; ci = np.where(m)[0]; k = len(ci)
gx, gz = np.meshgrid(c[ci], c[ci]); gy = sub[np.ix_(ci, ci)]
gv = np.stack([gx.ravel(), gy.ravel(), gz.ravel()], axis=1)
ii, jj = np.meshgrid(np.arange(k - 1), np.arange(k - 1)); a = (jj * k + ii).ravel()
gf = np.stack([a, a + k, a + k + 1, a + 1], axis=1)
gnd = make('ground', gv, gf); gnd.data.materials.append(mat('sand', (0.58, 0.47, 0.35)))

sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = SPP
sc.cycles.max_bounces = 5; sc.cycles.diffuse_bounces = 5; sc.cycles.use_denoising = False
sc.render.threads_mode = 'AUTO'
world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
bg = world.node_tree.nodes['Background']
sun = bpy.data.lights.new('sun', 'SUN'); sun.angle = math.radians(1.2)
so = bpy.data.objects.new('sun', sun); sc.collection.objects.link(so)
d = Vector((-SUN[0], SUN[2], -SUN[1]))   # light travel direction in Blender axes
so.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
bpy.context.view_layer.objects.active = cit
for o in sc.objects: o.select_set(False)
cit.select_set(True)
sc.render.bake.target = 'VERTEX_COLORS'

def bake(name, sky, sunE, filt):
    bg.inputs['Color'].default_value = (*sky, 1); bg.inputs['Strength'].default_value = 1.0
    sun.energy = sunE
    ca = cit.data.color_attributes.new(name, 'FLOAT_COLOR', 'POINT')
    cit.data.color_attributes.active_color = ca
    t = time.time()
    bpy.ops.object.bake(type='DIFFUSE', pass_filter=filt, target='VERTEX_COLORS')
    arr = np.zeros(len(V) * 4, np.float32); ca.data.foreach_get('color', arr)
    print('bake', name, time.time() - t, flush=True)
    return arr.reshape(-1, 4)[:, :3]
A = bake('A', (0.72, 0.80, 1.0), 0.0, {'DIRECT', 'INDIRECT'})
B = bake('B', (0, 0, 0), 3.0, {'INDIRECT'})
C = bake('C', (0, 0, 0), 3.0, {'DIRECT'})
# calibrate: open horizontal surfaces define 1.0
lumA = A @ np.array([0.3, 0.5, 0.2]); lumC = C.mean(axis=1)
aRef = np.percentile(lumA, 99.5); cRef = np.percentile(lumC, 99.0) / SUN[1]
print('refs', aRef, cRef)
A = A / aRef; B = B / cRef
print('A mean', A.mean(axis=0), 'B mean', B.mean(axis=0), 'B p99', np.percentile(B, 99))

A8 = np.clip(A / 1.6 * 255, 0, 255).astype(np.uint8); B8 = np.clip(np.sqrt(np.clip(B, 0, 1.0)) * 255, 0, 255).astype(np.uint8)
lo = V.min(axis=0) - 1; hi = V.max(axis=0) + 1; PC = (lo + hi) / 2; PS = (hi - lo) / 2
P16 = np.clip(np.round((V - PC) / PS * 32767), -32767, 32767).astype(np.int16)
meta = {'verts': int(len(V)), 'quads': int(nq), 'aScale': 1.6, 'posScale': PS.tolist(), 'posCentre': PC.tolist(), 'beacons': beacons,
        'bounds': [V.min(axis=0).tolist(), V.max(axis=0).tolist()],
        'solids': [[round(float(x), 1) for x in (b.cx, b.cz, b.hx, b.hz, b.y0, b.y1)] for b in solids if b.hx * b.hz > 2500]}
with open(f'{OUT}/citadel.bin', 'wb') as f:
    f.write(P16.tobytes())
    f.write(np.stack([VT, (VR * 255).astype(np.uint8)], axis=1).astype(np.uint8).tobytes())
    f.write(A8.tobytes()); f.write(B8.tobytes())
    pad = (4 - f.tell() % 4) % 4; f.write(b'\0' * pad)
    f.write(F.astype(np.uint32).tobytes())
json.dump(meta, open(f'{OUT}/citadel.json', 'w'))
print('done', time.time() - t0, 'verts', len(V), 'quads', nq, meta['bounds'])
