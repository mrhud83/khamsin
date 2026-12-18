import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hazeMaterial, rr, smooth, clamp } from './fx.js';

// Raiders: four-winged gunships with a smoked bubble canopy, chin guns and a hostile red sensor eye.
// Every part is an InstancedMesh, so a whole swarm costs a handful of draw calls.

const R = Math.random;
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
export const WING_LEN = 7.6;
const HUBS = [[0.98, 0.62, -0.55, 0], [0.98, 0.58, 1.25, 1]];   // x, y, z, rear
export const MUZZLES = [v3(0.62, -0.78, -4.1), v3(-0.62, -0.78, -4.1)];
const EYE = v3(0, -0.12, -4.32);

function prep(g) {
  g = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  return g;
}
function slab(pts, thick, ax, ay, origin, bevel = 0.03) {
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 8 });
  g.translate(0, 0, -thick / 2);
  const az = new THREE.Vector3().crossVectors(ax, ay);
  g.applyMatrix4(new THREE.Matrix4().makeBasis(ax, ay, az).setPosition(origin));
  return g;
}
const at = (g, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => g.applyMatrix4(new THREE.Matrix4().compose(v3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), v3(sx, sy, sz)));

function liveryTexture() {
  const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  let sd = 31; const rnd = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
  // u = around the hull (0 top, .25 right, .5 belly, .75 left); v = nose (bottom of canvas) to tail (top)
  const Y = (v) => (1 - v) * H, X = (u) => u * W;
  g.fillStyle = '#3d3a31'; g.fillRect(0, 0, W, H);
  // counter-shaded belly in pale sand
  let gr = g.createLinearGradient(X(0.25), 0, X(0.75), 0);
  gr.addColorStop(0, 'rgba(150,132,104,0)'); gr.addColorStop(0.28, 'rgba(150,132,104,0.95)'); gr.addColorStop(0.72, 'rgba(150,132,104,0.95)'); gr.addColorStop(1, 'rgba(150,132,104,0)');
  g.fillStyle = gr; g.fillRect(X(0.25), 0, X(0.5), H);
  // broken disruptive pattern on the back
  for (let i = 0; i < 26; i++) {
    g.fillStyle = rnd() < 0.5 ? 'rgba(92,80,58,0.85)' : 'rgba(30,29,25,0.8)';
    const u = rnd() < 0.5 ? rnd() * 0.22 : 0.78 + rnd() * 0.22, v = rnd();
    g.beginPath(); g.moveTo(X(u), Y(v));
    for (let k = 0; k < 6; k++) g.lineTo(X(u + (rnd() - 0.5) * 0.12), Y(v + (rnd() - 0.5) * 0.18));
    g.closePath(); g.fill();
  }
  // rust-red band ahead of the tail and the hostile sigil on each flank
  g.fillStyle = '#7c2414'; g.fillRect(0, Y(0.72), W, H * 0.05);
  g.fillStyle = 'rgba(20,16,12,0.9)'; g.fillRect(0, Y(0.725), W, 3); g.fillRect(0, Y(0.77), W, 3);
  for (const u of [0.25, 0.75]) {
    g.save(); g.translate(X(u), Y(0.5)); g.fillStyle = '#86281a';
    g.beginPath(); g.moveTo(0, -46); g.lineTo(40, 26); g.lineTo(-40, 26); g.closePath(); g.fill();
    g.fillStyle = '#1b1712'; g.beginPath(); g.arc(0, 8, 13, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#c94a26'; g.beginPath(); g.arc(0, 8, 5, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  // panel lines: rings and longitudinal seams, with rivet rows
  g.strokeStyle = 'rgba(12,10,8,0.75)'; g.lineWidth = 2;
  for (const v of [0.13, 0.24, 0.36, 0.47, 0.6, 0.69, 0.82, 0.9]) { g.beginPath(); g.moveTo(0, Y(v)); g.lineTo(W, Y(v)); g.stroke(); for (let x = 6; x < W; x += 13) { g.fillStyle = 'rgba(14,12,9,0.6)'; g.fillRect(x, Y(v) + 4, 2, 2); } }
  for (let k = 0; k < 16; k++) { const x = X(k / 16 + 0.03); g.beginPath(); g.moveTo(x, Y(0.13)); g.lineTo(x, Y(0.9)); g.stroke(); }
  // access hatches
  for (let i = 0; i < 14; i++) { const u = rnd(), v = 0.15 + rnd() * 0.7; g.strokeStyle = 'rgba(10,8,6,0.7)'; g.strokeRect(X(u), Y(v), 18 + rnd() * 40, 14 + rnd() * 26); }
  // exhaust soot and oil dragged aft, sand-blasted nose
  for (let i = 0; i < 90; i++) {
    const x = rnd() * W, v0 = 0.3 + rnd() * 0.5, l = 40 + rnd() * 200;
    gr = g.createLinearGradient(0, Y(v0), 0, Y(v0) - l); gr.addColorStop(0, `rgba(16,13,10,${0.15 + rnd() * 0.3})`); gr.addColorStop(1, 'rgba(16,13,10,0)');
    g.fillStyle = gr; g.fillRect(x, Y(v0) - l, 2 + rnd() * 7, l);
  }
  gr = g.createLinearGradient(0, H, 0, Y(0.22)); gr.addColorStop(0, 'rgba(196,176,140,0.55)'); gr.addColorStop(1, 'rgba(196,176,140,0)'); g.fillStyle = gr; g.fillRect(0, Y(0.22), W, H - Y(0.22));
  for (let i = 0; i < 2600; i++) { g.fillStyle = rnd() < 0.5 ? `rgba(220,200,165,${rnd() * 0.25})` : `rgba(10,8,6,${rnd() * 0.25})`; g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2, 1 + rnd() * 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function wingTexture() {
  const W = 1024, H = 192, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  let sd = 77; const rnd = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
  // a dragonfly membrane rendered in doped fabric over a lattice of spars
  g.fillStyle = '#5a5141'; g.fillRect(0, 0, W, H);
  let gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, 'rgba(30,26,20,0.5)'); gr.addColorStop(0.5, 'rgba(120,104,80,0.25)'); gr.addColorStop(1, 'rgba(30,26,20,0.4)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(24,20,15,0.9)'; g.lineWidth = 3;
  const veins = [0.16, 0.33, 0.52, 0.7, 0.86];
  for (const v of veins) { g.beginPath(); g.moveTo(0, v * H); for (let x = 0; x <= W; x += 32) g.lineTo(x, v * H + Math.sin(x * 0.01 + v * 9) * 5); g.stroke(); }
  g.lineWidth = 1.6;
  for (let x = 20; x < W; x += 22 + rnd() * 26) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (rnd() - 0.5) * 14, H); g.stroke(); }
  g.fillStyle = 'rgba(16,13,10,0.95)'; g.fillRect(0, 0, W, 12);                    // leading-edge spar
  g.fillStyle = 'rgba(230,214,180,0.25)'; g.fillRect(0, 12, W, 2);
  // hostile tip bands
  g.fillStyle = '#8a2a16'; g.fillRect(W - 120, 0, 52, H); g.fillStyle = '#c8b48c'; g.fillRect(W - 68, 0, 18, H); g.fillStyle = '#8a2a16'; g.fillRect(W - 50, 0, 50, H);
  for (let i = 0; i < 1600; i++) { g.fillStyle = rnd() < 0.5 ? `rgba(225,205,170,${rnd() * 0.2})` : `rgba(8,6,4,${rnd() * 0.25})`; g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 3, 1 + rnd() * 2); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

function buildRaider() {
  // fuselage: a lathe from nose to tail, squashed into a deep, narrow hull
  const prof = [[0.0, 4.45], [0.22, 4.38], [0.5, 4.12], [0.78, 3.62], [0.98, 2.95], [1.1, 2.1], [1.14, 1.1], [1.1, 0.1], [0.98, -0.8], [0.74, -1.65], [0.5, -2.45], [0.36, -3.3], [0.3, -4.0], [0.2, -4.45], [0.0, -4.6]];
  const curve = new THREE.SplineCurve(prof.map(([r, y]) => new THREE.Vector2(r, y)));
  const lpts = curve.getPoints(44).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y));
  lpts[0].x = 0; lpts[lpts.length - 1].x = 0;
  const lathe = new THREE.LatheGeometry(lpts, 36);
  lathe.rotateX(-Math.PI / 2); lathe.scale(0.9, 0.86, 1);
  const hullGeo = prep(lathe);

  const paint = [];
  // wing nacelles
  for (const [x, y, z] of HUBS) for (const s of [1, -1]) {
    paint.push(prep(at(new THREE.SphereGeometry(1, 20, 12), s * (x - 0.22), y, z, 0, 0, 0, 0.42, 0.34, 0.78)));
  }
  // dorsal spine with intake
  paint.push(prep(at(new THREE.SphereGeometry(1, 20, 10), 0, 0.82, 0.6, 0, 0, 0, 0.42, 0.32, 1.9)));
  // tail: swept fin and stabilisers
  paint.push(prep(slab([[0, 0], [1.4, 0], [2.05, 1.75], [1.55, 1.82], [0.35, 0.42]], 0.07, v3(0, 0, 1), v3(0, 1, 0), v3(0, 0.12, 2.75))));
  for (const s of [1, -1]) paint.push(prep(slab([[0, 0], [1.1, 0], [1.5, 1.45], [1.12, 1.52], [0.3, 0.2]], 0.06, v3(0, 0, 1), v3(s, 0, 0), v3(0, -0.05, 3.0))));
  // canopy sill fairing
  paint.push(prep(at(new THREE.TorusGeometry(1, 0.06, 6, 40), 0, 0.52, -2.05, Math.PI / 2, 0, 0, 0.66, 1.42, 1)));
  const paintGeo = mergeGeometries(paint);

  const dark = [];
  for (const m of MUZZLES) {
    const s = Math.sign(m.x);
    dark.push(prep(at(new THREE.CylinderGeometry(0.2, 0.22, 1.9, 14), s * 0.62, -0.74, -2.35, Math.PI / 2)));          // gun pod
    dark.push(prep(at(new THREE.CylinderGeometry(0.06, 0.06, 1.0, 10), s * 0.62, -0.78, -3.6, Math.PI / 2)));          // barrel
    dark.push(prep(at(new THREE.CylinderGeometry(0.09, 0.09, 0.22, 10), s * 0.62, -0.78, -4.08, Math.PI / 2)));        // muzzle brake
    dark.push(prep(at(new THREE.BoxGeometry(0.12, 0.42, 0.6), s * 0.4, -0.52, -2.2)));                                // pylon
    dark.push(prep(at(new THREE.CylinderGeometry(0.28, 0.28, 0.3, 16), s * 0.62, -0.78, -1.3, 0, 0, Math.PI / 2)));    // ammo drum
  }
  for (const [x, y, z] of HUBS) for (const s of [1, -1]) {
    dark.push(prep(at(new THREE.CylinderGeometry(0.2, 0.24, 0.5, 16), s * x, y, z, 0, 0, Math.PI / 2)));             // flapping hub
    dark.push(prep(at(new THREE.CylinderGeometry(0.1, 0.12, 0.42, 10), s * (x - 0.42), y - 0.32, z, 0, 0, 0.6 * s))); // actuator
  }
  for (const s of [1, -1]) {
    // exhausts either side of the spine
    dark.push(prep(at(new THREE.CylinderGeometry(0.16, 0.2, 0.9, 14, 1, true), s * 0.46, 0.5, 2.0, Math.PI / 2)));
    // landing skids
    const skid = new THREE.CatmullRomCurve3([v3(s * 0.85, -1.45, -2.3), v3(s * 0.9, -1.55, -1.6), v3(s * 0.9, -1.55, 1.4), v3(s * 0.88, -1.45, 2.0)]);
    dark.push(prep(new THREE.TubeGeometry(skid, 16, 0.06, 6)));
    for (const z of [-1.2, 1.0]) dark.push(prep(at(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6), s * 0.72, -1.15, z, 0, 0, 0.42 * s)));
  }
  // canopy frame ribs
  dark.push(prep(at(new THREE.TorusGeometry(1, 0.035, 6, 36, Math.PI), 0, 0.56, -2.05, 0, Math.PI / 2, 0, 1, 0.6, 1.42)));
  for (const z of [-2.75, -1.55]) dark.push(prep(at(new THREE.TorusGeometry(1, 0.035, 6, 24, Math.PI), 0, 0.56, z, 0, 0, 0, 0.52, 0.56, 1)));
  const darkGeo = mergeGeometries(dark);

  const glassGeo = prep(at(new THREE.SphereGeometry(1, 30, 18), 0, 0.56, -2.05, 0, 0, 0, 0.64, 0.58, 1.42));
  const eyeGeo = mergeGeometries([prep(at(new THREE.SphereGeometry(0.16, 14, 10), EYE.x, EYE.y, EYE.z)), ...[1, -1].map((s) => prep(at(new THREE.CircleGeometry(0.15, 14), s * 0.46, 0.5, 2.46)))]);

  // wing: a long tapered blade, root at the hub, leading edge forward (-z)
  const wing = slab([[0, -0.18], [0.5, -0.36], [2.5, -0.5], [5.6, -0.46], [7.2, -0.3], [WING_LEN, 0.0], [7.3, 0.34], [5.6, 0.62], [2.6, 0.7], [0.7, 0.5], [0, 0.2]], 0.045, v3(1, 0, 0), v3(0, 0, 1), v3(0, 0, 0), 0.02);
  const wuv = wing.attributes.uv, wp = wing.attributes.position;
  for (let i = 0; i < wuv.count; i++) wuv.setXY(i, wp.getX(i) / WING_LEN, (wp.getZ(i) + 0.5) / 1.2);
  return { hullGeo, paintGeo, darkGeo, glassGeo, eyeGeo, wingGeo: prep(wing) };
}

export class Raiders {
  constructor(world, loader, aniso) {
    this.world = world;
    this.scene = new THREE.Scene();
    const geo = buildRaider();
    const load = (n, srgb, rep) => { const t = loader.load(`./tex/${n}.jpg`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; if (rep) t.repeat.set(rep[0], rep[1]); return t; };
    const u = world.shared;
    const mk = (m) => hazeMaterial(m, u);
    const mats = {
      hull: mk(new THREE.MeshStandardMaterial({ map: liveryTexture(), normalMap: load('Metal012_n', false, [6, 4]), roughnessMap: load('Metal012_r', false, [6, 4]), normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.85, metalness: 0.4, envMapIntensity: 0.8 })),
      paint: mk(new THREE.MeshStandardMaterial({ color: 0x5a5444, normalMap: load('Metal012_n', false, [2, 2]), roughnessMap: load('Metal012_r', false, [2, 2]), roughness: 0.85, metalness: 0.35, envMapIntensity: 0.8 })),
      dark: mk(new THREE.MeshStandardMaterial({ color: 0x2c2924, map: load('Metal027_c', true, [2, 2]), normalMap: load('Metal027_n', false, [2, 2]), roughnessMap: load('Metal027_r', false, [2, 2]), roughness: 0.7, metalness: 0.75, envMapIntensity: 0.9 })),
      glass: mk(new THREE.MeshStandardMaterial({ color: 0x14110d, roughness: 0.08, metalness: 0.9, envMapIntensity: 1.6 })),
      wing: mk(new THREE.MeshStandardMaterial({ map: wingTexture(), normalMap: load('Metal009_n', false, [6, 1]), normalScale: new THREE.Vector2(0.3, 0.3), roughness: 0.62, metalness: 0.35, envMapIntensity: 0.7, side: THREE.DoubleSide })),
      eye: mk(new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 0.9, 0.25) })),
    };
    this.mats = mats;
    this.MAX = 16;
    const inst = (g, m, n) => { const im = new THREE.InstancedMesh(g, m, n); im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.count = 0; im.setColorAt(0, new THREE.Color(1, 1, 1)); this.scene.add(im); return im; };
    this.parts = [inst(geo.hullGeo, mats.hull, this.MAX), inst(geo.paintGeo, mats.paint, this.MAX), inst(geo.darkGeo, mats.dark, this.MAX), inst(geo.glassGeo, mats.glass, this.MAX), inst(geo.eyeGeo, mats.eye, this.MAX)];
    this.wings = inst(geo.wingGeo, mats.wing, this.MAX * 4 + 24);
    this.wingGeo = geo.wingGeo;
    this.list = [];
    this.loose = [];   // wings torn off, tumbling
    this.sun = new THREE.DirectionalLight(0xffffff, 1); this.scene.add(this.sun, this.sun.target);
    this.flashLights = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xffa050, 0, 0, 2); this.scene.add(l); return l; });
    this._m = new THREE.Matrix4(); this._m2 = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._q2 = new THREE.Quaternion(); this._v = new THREE.Vector3(); this._v2 = new THREE.Vector3(); this._c = new THREE.Color();
    this._x = new THREE.Vector3(); this._y = new THREE.Vector3(); this._z = new THREE.Vector3(); this._one = new THREE.Vector3(1, 1, 1); this._e = new THREE.Euler();
  }

  spawn(p, dir, wave) {
    if (this.list.length >= this.MAX) return null;
    const e = {
      pos: p.clone(), dir: dir.clone().normalize(), speed: rr(44, 52), quat: new THREE.Quaternion(), bank: 0,
      hp: 100 + wave * 12, maxHp: 100 + wave * 12, state: 'fly', mode: 'attack', modeT: 0, phase: R() * 6.28,
      offset: new THREE.Vector3(rr(-1, 1), rr(-0.3, 0.6), rr(-1, 1)).normalize().multiplyScalar(rr(80, 220)),
      cool: rr(1.5, 4), burst: 0, shotT: 0, gun: 0, wingOn: [true, true, true, true],
      maxSpeed: rr(58, 66) + Math.min(10, wave * 1.5), turn: rr(0.72, 0.85) + Math.min(0.25, wave * 0.03),
      accuracy: Math.max(0.006, 0.02 - wave * 0.0018), spin: 0, spinRate: 0, roll: 0, t: 0, smokeAcc: 0, fireAcc: 0,
      char: 0, hitFlash: 0, pitchFall: 0, lastHitBy: null, popT: rr(1, 3),
    };
    this.orient(e, 0);
    this.list.push(e);
    return e;
  }

  orient(e, bank) {
    const f = e.dir;
    this._x.crossVectors(f, this._v.set(0, 1, 0));
    if (this._x.lengthSq() < 1e-6) this._x.set(1, 0, 0);
    this._x.normalize(); this._y.crossVectors(this._x, f);
    this._z.copy(f).negate();
    this._m.makeBasis(this._x, this._y, this._z); e.quat.setFromRotationMatrix(this._m);
    e.quat.multiply(this._q.setFromAxisAngle(this._v.set(0, 0, 1), bank));
  }

  // world position of a point given in raider coordinates
  local(e, p, out) { return out.copy(p).applyQuaternion(e.quat).add(e.pos); }

  update(dt, ctx) {
    const { player, fx, gh, shoot, time, sound } = ctx;
    const toP = this._v2;
    for (const e of this.list) {
      e.t += dt; e.hitFlash = Math.max(0, e.hitFlash - dt * 6);
      if (e.state === 'fly') {
        const prevDir = this._v.copy(e.dir);
        toP.subVectors(player.pos, e.pos); const dist = toP.length();
        const lead = clamp(dist / 260, 0, 2.2);
        const target = new THREE.Vector3().copy(player.pos).addScaledVector(player.vel, lead * 0.7);
        if (e.mode === 'attack') {
          target.addScaledVector(e.offset, clamp((dist - 160) / 700, 0, 1));
          // overshoot: break away, then come round again
          if (dist < 70 || (dist < 160 && e.dir.dot(toP) < 0)) { e.mode = 'extend'; e.modeT = rr(2.5, 4.5); e.ext = e.pos.clone().addScaledVector(e.dir, 600).add(new THREE.Vector3(rr(-250, 250), rr(-40, 160), rr(-250, 250))); }
        } else {
          target.copy(e.ext); e.modeT -= dt; if (e.modeT <= 0) e.mode = 'attack';
        }
        if (player.dead) { target.copy(e.pos).addScaledVector(e.dir, 400); target.y = Math.max(target.y, gh(target.x, target.z) + 250); }
        const want = target.sub(e.pos).normalize();
        // keep spacing in the swarm
        for (const o of this.list) {
          if (o === e || o.state !== 'fly') continue;
          const d = this._x.subVectors(e.pos, o.pos), l = d.length();
          if (l < 55 && l > 0.01) want.addScaledVector(d, ((55 - l) / 55) * 1.2 / l);
        }
        // terrain and citadel: look ahead and climb early
        let g = gh(e.pos.x, e.pos.z);
        for (const s of [1.5, 3, 5]) g = Math.max(g, gh(e.pos.x + e.dir.x * e.speed * s, e.pos.z + e.dir.z * e.speed * s));
        const floor = g + 75;
        if (e.pos.y < floor) want.y += (floor - e.pos.y) / 25;
        if (e.pos.y > 2200) want.y -= 0.5;
        want.normalize();
        const ang = Math.acos(clamp(e.dir.dot(want), -1, 1));
        const maxT = e.turn * dt * (e.pos.y < floor - 30 ? 2 : 1);
        if (ang > 1e-4) {
          const axis = this._x.crossVectors(e.dir, want);
          if (axis.lengthSq() < 1e-8) axis.set(0, 1, 0); axis.normalize();
          e.dir.applyAxisAngle(axis, Math.min(ang, maxT)).normalize();
        }
        const spT = e.mode === 'extend' ? e.maxSpeed : dist > 650 ? e.maxSpeed * 1.25 : dist > 450 ? e.maxSpeed : clamp(player.speed + 10, 38, e.maxSpeed);
        e.speed += (spT - e.speed) * Math.min(1, dt * 0.7);
        e.pos.addScaledVector(e.dir, e.speed * dt);
        // bank into the turn like a fixed-wing, flap harder when climbing
        const yawRate = (prevDir.x * e.dir.z - prevDir.z * e.dir.x) / Math.max(dt, 1e-4);
        const bankT = clamp(Math.atan((e.speed * -yawRate) / 9.81), -1.15, 1.15);
        e.bank += (bankT - e.bank) * Math.min(1, dt * 2.5);
        this.orient(e, e.bank);
        e.phase += dt * (6.2 + 3 * Math.max(0, e.dir.y)) * Math.PI * 2 * 0.55;
        if (this.world.course.blocked(e.pos,e.pos,3) || e.pos.y < gh(e.pos.x, e.pos.z) + 2) { this.kill(e, ctx, null); this.impact(e, ctx); continue; }

        // guns: short bursts when the player sits in front of the nose
        e.cool -= dt;
        if (!player.dead && dist < player.visibility && !this.world.course.blocked(e.pos,player.pos)) {
          const tof = dist / 640;
          const aim = this._x.copy(player.pos).addScaledVector(player.vel, tof).sub(e.pos).normalize();
          const inCone = e.dir.dot(aim) > Math.cos(0.11);
          if (e.burst <= 0 && e.cool <= 0 && inCone && e.mode === 'attack') { e.burst = 3 + ((R() * 4) | 0); e.shotT = 0; }
          if (e.burst > 0) {
            e.shotT -= dt;
            if (e.shotT <= 0) {
              e.shotT = 0.085; e.burst--; e.gun ^= 1;
              const mz = this.local(e, MUZZLES[e.gun], new THREE.Vector3());
              const d = aim.clone();
              if (!inCone) d.copy(e.dir);
              const sp = e.accuracy * (0.7 + dist / 350) * 2;
              d.x += (R() - 0.5) * sp; d.y += (R() - 0.5) * sp; d.z += (R() - 0.5) * sp; d.normalize();
              shoot(mz, d, e);
              fx.muzzle(mz, d, this._y.copy(e.dir).multiplyScalar(e.speed));
              if (e.burst <= 0) e.cool = rr(1.8, 3.4) * Math.max(0.6, 1 - ctx.wave * 0.05);
            }
          }
        } else e.burst = 0;
        // damaged but flying: a thin trail of grey smoke
        if (e.hp < e.maxHp * 0.55) {
          e.smokeAcc += dt * 18;
          while (e.smokeAcc > 1) { e.smokeAcc -= 1; const p = this.local(e, this._y.set(rr(-0.4, 0.4), 0.6, 2.2), new THREE.Vector3()); fx.puff(p, { v: e.dir.clone().multiplyScalar(e.speed * 0.6), s0: 0.8, s1: 5, gk: 0.9, life: rr(2.5, 4), drag: 1.3, a: 0.45, c: [0.2, 0.19, 0.18], wind: 1 }); }
        }
      } else if (e.state === 'fall') {
        // out of control: gravity takes over, the hull rolls and the nose drops into a spiral
        const v = this._y.copy(e.dir).multiplyScalar(e.speed);
        v.y -= 9.81 * dt * 1.15; v.multiplyScalar(Math.exp(-0.05 * dt));
        e.speed = v.length(); e.dir.copy(v).normalize();
        e.dir.applyAxisAngle(this._x.set(0, 1, 0), e.spiral * dt);
        e.spinRate += (e.spinTarget - e.spinRate) * Math.min(1, dt * 0.8);
        e.roll += e.spinRate * dt;
        e.pos.addScaledVector(e.dir, e.speed * dt);
        this.orient(e, e.roll);
        e.phase += dt * 2.5 * Math.PI * 2 * 0.3;
        e.char = Math.min(1, e.char + dt * 0.25);
        // fire pouring out of the engine bay and a wing root, a black column behind
        e.fireAcc += dt * 70; e.smokeAcc += dt * 75;
        const vel = this._x.copy(e.dir).multiplyScalar(e.speed);
        while (e.fireAcc > 1) {
          e.fireAcc -= 1;
          const src = R() < 0.6 ? this._v.set(rr(-0.5, 0.5), 0.5, rr(0.8, 2.2)) : this._v.set(e.fireSide * 1.0, 0.6, rr(-0.8, 1.2));
          const p = this.local(e, src, new THREE.Vector3());
          fx.fire(p, { v: vel.clone().multiplyScalar(0.9).add(this._y.set(rr(-2, 2), rr(1, 4), rr(-2, 2))), s0: rr(1.2, 2.2), s1: rr(3, 5.5), gk: 3, life: rr(0.25, 0.5), I: rr(10, 16), drag: 1.5, buoy: 3, wind: 0.2, hk: 0, rv: rr(-2, 2) });
        }
        while (e.smokeAcc > 1) {
          e.smokeAcc -= 1;
          const p = this.local(e, this._v.set(rr(-0.6, 0.6), rr(0.2, 0.8), rr(1, 2.5)), new THREE.Vector3());
          const grey = rr(0.03, 0.07);
          fx.puff(p, { v: vel.clone().multiplyScalar(rr(0.45, 0.7)), s0: rr(2.2, 3.4), s1: rr(14, 24), gk: rr(0.3, 0.55), life: rr(13, 20), drag: 0.8, buoy: 0.9, a: rr(0.8, 0.97), c: [grey * 1.1, grey, grey * 0.9], heat: rr(0.5, 0.9), hk: rr(3.5, 5), wind: 1, rv: rr(-0.3, 0.3) });
        }
        // secondary detonations as tanks and ammunition cook off
        e.popT -= dt;
        if (e.popT <= 0) { e.popT = rr(0.8, 2.2); const p = this.local(e, this._v.set(rr(-1, 1), rr(0, 1), rr(-2, 2)), new THREE.Vector3()); fx.explosion(p, 0.28, { vel, debris: 3 }); sound && sound.boom(0.35, p.distanceTo(player.pos)); }
        if (e.pos.y < gh(e.pos.x, e.pos.z) + 1.2 || e.t > 40) { this.impact(e, ctx); }
      }
    }
    this.list = this.list.filter((e) => e.state !== 'dead');
    this.updateLoose(dt, ctx);
    this.write(time);
  }

  damage(e, amount, ctx, hitPos, by) {
    if (e.state !== 'fly') return false;
    e.hp -= amount; e.hitFlash = 1; e.lastHitBy = by;
    // a raider under fire breaks off and jinks
    if (e.mode === 'attack' && R() < 0.12) { e.mode = 'extend'; e.modeT = rr(1.5, 2.5); e.ext = e.pos.clone().addScaledVector(e.dir, 400).add(new THREE.Vector3(rr(-300, 300), rr(-80, 150), rr(-300, 300))); }
    if (e.hp <= 0) { this.kill(e, ctx, hitPos); return true; }
    return false;
  }

  kill(e, ctx, hitPos) {
    if (e.state !== 'fly') return;
    e.state = 'fall'; e.t = 0;
    e.fireSide = R() < 0.5 ? 1 : -1;
    e.spinTarget = rr(1.2, 3.2) * (R() < 0.5 ? 1 : -1); e.spinRate = e.spinTarget * 0.2; e.roll = e.bank;
    e.spiral = rr(-0.6, 0.6);
    e.dir.y -= 0.12; e.dir.normalize();
    const vel = this._x.copy(e.dir).multiplyScalar(e.speed);
    ctx.fx.explosion(this.local(e, this._v.set(e.fireSide * 0.8, 0.5, 0.5), new THREE.Vector3()), 0.45, { vel, debris: 6 });
    ctx.sound && ctx.sound.boom(0.5, e.pos.distanceTo(ctx.player.pos));
    // a wing often tears away
    if (R() < 0.6) {
      const k = ((R() * 4) | 0);
      e.wingOn[k] = false;
      const side = k % 2 === 0 ? 1 : -1;
      const m = this.wingMatrix(e, k, new THREE.Matrix4());
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); m.decompose(p, q, s);
      const out = this._v.set(side, 0.3, 0).applyQuaternion(e.quat);
      this.loose.push({ p, q, v: vel.clone().addScaledVector(out, rr(8, 16)), w: new THREE.Vector3(rr(-6, 6), rr(-6, 6), rr(-6, 6)), t: 0, rest: false, smoke: true });
      e.spinTarget = 4 * side * (R() < 0.3 ? -1 : 1);
    }
  }

  impact(e, ctx) {
    e.state = 'dead';
    const g = ctx.gh(e.pos.x, e.pos.z);
    const p = e.pos.clone(); p.y = Math.max(p.y, g + 1);
    ctx.fx.explosion(p, 1.15, { ground: true, vel: this._x.copy(e.dir).multiplyScalar(e.speed * 0.5), debris: 18 });
    ctx.sound && ctx.sound.boom(1.2, p.distanceTo(ctx.player.pos));
    ctx.onImpact && ctx.onImpact(e, p);
  }

  updateLoose(dt, ctx) {
    for (let i = this.loose.length - 1; i >= 0; i--) {
      const w = this.loose[i]; w.t += dt;
      if (w.t > 30) { this.loose.splice(i, 1); continue; }
      if (w.rest) continue;
      // a blade flutters down: heavy drag, fast tumble
      w.v.y -= 9.81 * dt; w.v.multiplyScalar(Math.exp(-0.6 * dt));
      w.p.addScaledVector(w.v, dt);
      this._q.setFromEuler(this._e.set(w.w.x * dt, w.w.y * dt, w.w.z * dt)); w.q.multiply(this._q);
      if (w.smoke && R() < 0.6) ctx.fx.puff(w.p.clone(), { v: w.v.clone().multiplyScalar(0.3), s0: 0.6, s1: 4, gk: 1, life: 3, drag: 1.2, a: 0.5, c: [0.08, 0.075, 0.07], wind: 1 });
      if (w.p.y < ctx.gh(w.p.x, w.p.z) + 0.3) { w.rest = true; w.p.y = ctx.gh(w.p.x, w.p.z) + 0.3; ctx.fx.groundHit(w.p, false); }
    }
  }

  wingMatrix(e, k, out) {
    const hub = HUBS[k >> 1], side = k % 2 === 0 ? 1 : -1, rear = hub[3];
    const beat = e.state === 'fly' ? 1 : 0.35;
    const flap = (0.12 + 0.42 * beat * Math.sin(e.phase + rear * 2.1)) + (e.state === 'fall' ? Math.sin(e.t * 13 + k) * 0.25 : 0);
    const sweep = (rear ? -0.22 : 0.18) - 0.15 * clamp((e.speed - 45) / 20, 0, 1);
    this._m2.compose(this._v.set(side * hub[0], hub[1], hub[2]), this._q.setFromEuler(this._e.set(0, side * sweep, side * flap, 'YZX')), this._one);
    if (side < 0) this._m2.multiply(this._m.makeRotationZ(Math.PI));
    out.compose(e.pos, e.quat, this._one).multiply(this._m2);
    return out;
  }

  write() {
    const m = this._m, c = this._c;
    let n = 0, nw = 0;
    const W = this.wings;
    for (const e of this.list) {
      m.compose(e.pos, e.quat, this._one);
      const ch = 1 - 0.85 * e.char, hit = e.hitFlash;
      for (let k = 0; k < this.parts.length; k++) {
        const im = this.parts[k];
        im.setMatrixAt(n, m);
        if (k === 4) c.setRGB(e.state === 'fly' ? 1 : Math.max(0, 1 - e.t * 2), e.state === 'fly' ? 1 : 0, 0);
        else c.setRGB(ch + hit * 0.6, ch + hit * 0.45, ch + hit * 0.3);
        im.setColorAt(n, c);
      }
      for (let k = 0; k < 4; k++) {
        if (!e.wingOn[k]) continue;
        W.setMatrixAt(nw, this.wingMatrix(e, k, this._m2.clone()));
        c.setRGB(ch, ch, ch); W.setColorAt(nw, c); nw++;
      }
      n++;
    }
    for (const w of this.loose) { m.compose(w.p, w.q, this._one); W.setMatrixAt(nw, m); c.setRGB(0.35, 0.33, 0.3); W.setColorAt(nw, c); nw++; if (nw >= W.instanceMatrix.count) break; }
    for (const im of [...this.parts, W]) { im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true; }
    for (const im of this.parts) im.count = n;
    W.count = nw;
  }

  clear() { this.list.length = 0; this.loose.length = 0; this.write(); }
}
