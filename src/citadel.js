import * as THREE from 'three';
import { buildCityDetails } from './city-details.js';

// The citadel is modelled and lit offline (pipeline/citadel_gen.py, citadel_bake.py):
// real recessed openings, galleries and stairs, with path-traced sky light and sun bounce stored per vertex.
export const HM_HALF = 3300, HM_CX = 600, HM_CZ = 0, HM_RES = 2048;

// Lower the podium and spread the apparent slope of the upper keep. Apply the profile
// before chunking and before building the height map so roofs and collision agree.
function terraceHeight(y) {
  const podium = 40, lowerKeep = 170, crest = 744;
  if (y <= 0) return y;
  if (y <= podium) return y * 0.45;
  if (y <= lowerKeep) return 18 + (y - podium) * 0.85;
  if (y <= crest) return 128.5 + (y - lowerKeep) * 0.56;
  return 449.94 + (y - crest) * 0.025;
}

export async function loadCitadel(renderer, terrain) {
  const meta = await (await fetch('data/citadel.json')).json();
  // the mesh travels as bytes packed into a lossless image
  const bmp = await createImageBitmap(await (await fetch('data/citadel.png')).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
  const cg = cv.getContext('2d', { willReadFrequently: true }); cg.drawImage(bmp, 0, 0);
  const rgba = cg.getImageData(0, 0, bmp.width, bmp.height).data;
  const bytes = new Uint8Array(Math.ceil(meta.bytes / 4) * 4);
  for (let i = 0, j = 0; i < meta.bytes; i += 3, j += 4) { bytes[i] = rgba[j]; if (i + 1 < meta.bytes) bytes[i + 1] = rgba[j + 1]; if (i + 2 < meta.bytes) bytes[i + 2] = rgba[j + 2]; }
  const buf = bytes.buffer; cv.width = cv.height = 1;
  const nv = meta.verts, nq = meta.quads;
  let o = 0;
  const p16 = new Int16Array(buf, o, nv * 3); o += nv * 6;
  const info = new Uint8Array(buf, o, nv * 2); o += nv * 2;
  const A = new Uint8Array(buf, o, nv * 3); o += nv * 3;
  const B = new Uint8Array(buf, o, nv * 3); o += nv * 3;
  o += (4 - (o % 4)) % 4;
  const quads = new Uint32Array(buf, o, nq * 4);
  const pos = new Float32Array(nv * 3), ps = meta.posScale, pc = meta.posCentre;
  for (let i = 0; i < nv; i++) for (let a = 0; a < 3; a++) pos[i * 3 + a] = (p16[i * 3 + a] / 32767) * ps[a] + pc[a];
  for (let i = 1; i < pos.length; i += 3) pos[i] = terraceHeight(pos[i]);
  const idx = new Uint32Array(nq * 6);
  for (let i = 0, k = 0; i < nq; i++) { const a = quads[i * 4], b = quads[i * 4 + 1], c = quads[i * 4 + 2], d = quads[i * 4 + 3]; idx[k++] = a; idx[k++] = b; idx[k++] = c; idx[k++] = a; idx[k++] = c; idx[k++] = d; }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aInfo', new THREE.BufferAttribute(info, 2, false));
  geometry.setAttribute('aA', new THREE.BufferAttribute(A, 3, true));
  geometry.setAttribute('aB', new THREE.BufferAttribute(B, 3, true));
  geometry.setIndex(new THREE.BufferAttribute(idx, 1));
  // the same vertices cut into a grid of pieces, so only what is in view is drawn
  const GX = 6, GZ = 5, b0 = meta.bounds[0], b1 = meta.bounds[1], cell = new Uint8Array(nq), counts = new Uint32Array(GX * GZ);
  for (let i = 0; i < nq; i++) { const a = quads[i * 4], c = quads[i * 4 + 2];
    const cx = Math.min(GX - 1, Math.max(0, Math.floor((((pos[a * 3] + pos[c * 3]) / 2 - b0[0]) / (b1[0] - b0[0])) * GX)));
    const cz = Math.min(GZ - 1, Math.max(0, Math.floor((((pos[a * 3 + 2] + pos[c * 3 + 2]) / 2 - b0[2]) / (b1[2] - b0[2])) * GZ)));
    cell[i] = cz * GX + cx; counts[cell[i]]++; }
  const chunks = [];
  for (let c = 0; c < GX * GZ; c++) {
    if (!counts[c]) continue;
    const ix = new Uint32Array(counts[c] * 6); let k = 0; const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (let i = 0; i < nq; i++) if (cell[i] === c) { ix.set(idx.subarray(i * 6, i * 6 + 6), k); k += 6;
      for (let q = 0; q < 4; q++) { const v = quads[i * 4 + q] * 3; for (let a = 0; a < 3; a++) { const p = pos[v + a]; if (p < mn[a]) mn[a] = p; if (p > mx[a]) mx[a] = p; } } }
    const cg = new THREE.BufferGeometry();
    for (const n of ['position', 'aInfo', 'aA', 'aB']) cg.setAttribute(n, geometry.attributes[n]);
    cg.setIndex(new THREE.BufferAttribute(ix, 1));
    const ctr = new THREE.Vector3((mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2);
    cg.boundingSphere = new THREE.Sphere(ctr, Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2);
    chunks.push(cg);
  }

  const details = buildCityDetails();
  chunks.push(details);

  // top-down height map rendered from the mesh itself: collision, contact shade on the ground, sand at wall feet
  const rt = new THREE.WebGLRenderTarget(HM_RES, HM_RES, { depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
    vertexShader: `out float vY; void main(){ vY = position.y; gl_Position = vec4((position.x - ${HM_CX.toFixed(1)})/${HM_HALF.toFixed(1)}, (position.z - ${HM_CZ.toFixed(1)})/${HM_HALF.toFixed(1)}, -position.y/1300.0, 1.0); }`,
    fragmentShader: `precision highp float; in float vY; out vec4 o; void main(){ float h = clamp((vY + 100.0)/1200.0, 0.0, 1.0)*255.0; o = vec4(floor(h)/255.0, fract(h), 0.0, 1.0); }`,
  });
  const sc = new THREE.Scene(); const m = new THREE.Mesh(geometry, mat); m.frustumCulled = false;
  const detailHeight = new THREE.Mesh(details, mat); detailHeight.frustumCulled = false;
  sc.add(m, detailHeight);
  const prev = renderer.getRenderTarget(), pc0 = renderer.getClearColor(new THREE.Color()), pa = renderer.getClearAlpha();
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(sc, new THREE.Camera());
  const px = new Uint8Array(HM_RES * HM_RES * 4); renderer.readRenderTargetPixels(rt, 0, 0, HM_RES, HM_RES, px);
  renderer.setRenderTarget(prev); renderer.setClearColor(pc0, pa); rt.dispose(); mat.dispose();
  const hm = new Float32Array(HM_RES * HM_RES), half16 = new Uint16Array(HM_RES * HM_RES), hcell = (HM_HALF * 2) / HM_RES;
  for (let j = 0; j < HM_RES; j++) for (let i = 0; i < HM_RES; i++) {
    const q = j * HM_RES + i;
    const th = terrain.height(HM_CX - HM_HALF + (i + 0.5) * hcell, HM_CZ - HM_HALF + (j + 0.5) * hcell);
    const h = px[q * 4 + 3] > 0 ? Math.max(th, ((px[q * 4] + px[q * 4 + 1] / 255) / 255) * 1200 - 100) : th;
    hm[q] = h; half16[q] = THREE.DataUtils.toHalfFloat(h);
  }
  const heightTex = new THREE.DataTexture(half16, HM_RES, HM_RES, THREE.RedFormat, THREE.HalfFloatType);
  heightTex.minFilter = heightTex.magFilter = THREE.LinearFilter; heightTex.needsUpdate = true;
  const sampleHM = (x, z) => {
    const fx = (x - HM_CX + HM_HALF) / hcell - 0.5, fz = (z - HM_CZ + HM_HALF) / hcell - 0.5;
    if (fx < 0 || fz < 0 || fx > HM_RES - 1.001 || fz > HM_RES - 1.001) return -1e9;
    const x0 = fx | 0, z0 = fz | 0, q = z0 * HM_RES + x0;
    // the higher of the surrounding cells: walls are vertical, never a ramp
    return Math.max(hm[q], hm[q + 1], hm[q + HM_RES], hm[q + HM_RES + 1]);
  };
  return { geometry, details, chunks, heightTex, sampleHM, beacons: meta.beacons.map((b) => new THREE.Vector3(b[0], terraceHeight(b[1]), b[2])), solids: meta.solids, triCount: nq * 2, aScale: meta.aScale };
}

