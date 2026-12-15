import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1);
export function M(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)).clone(), new THREE.Vector3(sx, sy, sz));
}
export const v3 = (x, y, z) => new THREE.Vector3(x, y, z);

// Collects small parts per material and merges them into a handful of meshes.
export class Kit {
  constructor() { this.b = {}; this.base = new THREE.Matrix4(); this.keep = new Set(); }
  with(m, fn) { const prev = this.base; this.base = prev.clone().multiply(m); fn(); this.base = prev; }
  push(mk, g, m) {
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(m ? this.base.clone().multiply(m) : this.base);
    (this.b[mk] || (this.b[mk] = [])).push(g);
    return g;
  }
  box(mk, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0, r) {
    if (r === undefined) r = Math.min(0.005, Math.min(w, h, d) * 0.3);
    const g = r > 0.0006 ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d);
    return this.push(mk, g, M(x, y, z, rx, ry, rz));
  }
  cyl(mk, rt, rb, h, x, y, z, rx = 0, ry = 0, rz = 0, seg = 14) { return this.push(mk, new THREE.CylinderGeometry(rt, rb, h, seg), M(x, y, z, rx, ry, rz)); }
  sph(mk, r, x, y, z, sx = 1, sy = 1, sz = 1, seg = 12) { return this.push(mk, new THREE.SphereGeometry(r, seg, Math.max(6, seg >> 1)), M(x, y, z, 0, 0, 0, sx, sy, sz)); }
  torus(mk, R, r, x, y, z, rx = 0, ry = 0, rz = 0, seg = 28) { return this.push(mk, new THREE.TorusGeometry(R, r, 8, seg), M(x, y, z, rx, ry, rz)); }
  beam(mk, p1, p2, w, h, up, r, shift = 0) {
    const dir = new THREE.Vector3().subVectors(p2, p1); const len = dir.length(); dir.normalize();
    const u = (up || v3(0, 1, 0)).clone();
    const xa = new THREE.Vector3().crossVectors(u, dir); if (xa.lengthSq() < 1e-8) xa.set(1, 0, 0); xa.normalize();
    const ya = new THREE.Vector3().crossVectors(dir, xa);
    const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5).addScaledVector(ya, shift);
    const m = new THREE.Matrix4().makeBasis(xa, ya, dir).setPosition(mid);
    if (r === undefined) r = Math.min(0.006, Math.min(w, h) * 0.3);
    const g = r > 0.0006 ? new RoundedBoxGeometry(w, h, len, 2, r) : new THREE.BoxGeometry(w, h, len);
    this.push(mk, g, m);
    return { xa, ya, dir, len, mid };
  }
  tube(mk, pts, rad, seg = 6, tub) {
    const c = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.3);
    return this.push(mk, new THREE.TubeGeometry(c, tub || pts.length * 6, rad, seg, false), null);
  }
  // flat-shaded polygon (3 or 4 points); normal made to face `toward` (or away from it)
  poly(mk, pts, toward, away = false, uvs) {
    const [a, b, c, d] = pts;
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(pts[pts.length - 1], a)).normalize();
    const cen = new THREE.Vector3(); pts.forEach((p) => cen.add(p)); cen.multiplyScalar(1 / pts.length);
    let flip = false;
    if (toward) { const s = n.dot(new THREE.Vector3().subVectors(toward, cen)); flip = away ? s > 0 : s < 0; }
    if (flip) n.negate();
    const order = pts.length === 4 ? (flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]) : (flip ? [0, 2, 1] : [0, 1, 2]);
    const P = [], N = [], U = [];
    for (const i of order) { P.push(pts[i].x, pts[i].y, pts[i].z); N.push(n.x, n.y, n.z); const uv = uvs ? uvs[i] : [0, 0]; U.push(uv[0], uv[1]); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    return this.push(mk, g, null);
  }
  // quads between successive rings of points; faces point away from each ring pair's centroid
  loft(mk, rings, closed = true, inward = false) {
    for (let i = 0; i < rings.length - 1; i++) {
      const A = rings[i], B = rings[i + 1], n = A.length;
      const cen = new THREE.Vector3(); A.forEach((p) => cen.add(p)); B.forEach((p) => cen.add(p)); cen.multiplyScalar(0.5 / n);
      for (let k = 0; k < (closed ? n : n - 1); k++) {
        const k2 = (k + 1) % n;
        this.poly(mk, [A[k], A[k2], B[k2], B[k]], cen, !inward);
      }
    }
  }
  // rectangle in the current base plane with atlas uv rect [u,v,w,h]
  decal(mk, w, h, x, y, z, rect, rx = 0, ry = 0, rz = 0) {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, rect[0] + uv.getX(i) * rect[2], rect[1] + uv.getY(i) * rect[3]);
    this.keep.add(mk);
    return this.push(mk, g, M(x, y, z, rx, ry, rz));
  }
  build(mats, parent) {
    const out = {};
    for (const mk of Object.keys(this.b)) {
      const mat = mats[mk]; if (!mat) throw new Error('no material ' + mk);
      const g = mergeGeometries(this.b[mk], false);
      if (!this.keep.has(mk) && !mat.userData.keepUV) boxUV(g, mat.userData.uvScale || 0.5);
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = !mat.transparent; mesh.receiveShadow = !mat.transparent;
      parent.add(mesh); out[mk] = mesh;
    }
    return out;
  }
}

// world-scale box projection, chosen per triangle so nothing stretches
export function boxUV(g, scale) {
  const p = g.attributes.position, uv = g.attributes.uv;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    n.subVectors(b, a).cross(c.clone().sub(a));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? a : k === 1 ? b : c;
      if (ax >= ay && ax >= az) uv.setXY(i + k, v.z / scale, v.y / scale);
      else if (ay >= az) uv.setXY(i + k, v.x / scale, v.z / scale);
      else uv.setXY(i + k, v.x / scale, v.y / scale);
    }
  }
  uv.needsUpdate = true;
}
