import * as THREE from 'three';

// The land is built offline (pipeline/terrain.py): uplift, hydraulic and thermal erosion, dunes, baked sun shadow and sky occlusion.
export async function loadTerrain() {
  const meta = await (await fetch('data/terrain.json')).json();
  const R = meta.res, half = meta.half, cell = (2 * half) / R;
  const bmp = await createImageBitmap(await (await fetch('data/terrain_h.png')).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = document.createElement('canvas'); cv.width = cv.height = R;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
  const px = g.getImageData(0, 0, R, R).data;
  const H = new Float32Array(R * R), k = (meta.hmax - meta.hmin) / 65535;
  for (let i = 0; i < R * R; i++) H[i] = meta.hmin + (px[i * 4] * 256 + px[i * 4 + 1]) * k;
  const edge = (x, z) => { const e = Math.max(Math.abs(x), Math.abs(z)) / half; if (e < 0.8) return 1; const t = Math.min(1, (e - 0.8) / 0.2); return 1 - t * t * (3 - 2 * t) * 0.92; };
  const height = (x, z) => {
    let fx = (x + half) / cell - 0.5, fz = (z + half) / cell - 0.5;
    fx = Math.min(R - 1.001, Math.max(0, fx)); fz = Math.min(R - 1.001, Math.max(0, fz));
    const x0 = fx | 0, z0 = fz | 0, tx = fx - x0, tz = fz - z0, o = z0 * R + x0;
    return ((H[o] * (1 - tx) + H[o + 1] * tx) * (1 - tz) + (H[o + R] * (1 - tx) + H[o + R + 1] * tx) * tz) * edge(x, z);
  };
  const tex = (name) => new Promise((res) => new THREE.TextureLoader().load(`data/${name}.webp`, (t) => { t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; res(t); }));
  const [nTex, lTex] = await Promise.all([tex('terrain_n'), tex('terrain_l')]);
  const coord = (t) => Math.sign(t) * (0.5 * Math.abs(t) + 0.5 * Math.abs(t) ** 3) * half;
  function geometry(N) {
    const n1 = N + 1, pos = new Float32Array(n1 * n1 * 3), cs = new Float32Array(n1);
    for (let i = 0; i < n1; i++) cs[i] = coord((i / N) * 2 - 1);
    let q = 0;
    for (let j = 0; j < n1; j++) for (let i = 0; i < n1; i++) { pos[q++] = cs[i]; pos[q++] = height(cs[i], cs[j]); pos[q++] = cs[j]; }
    const idx = new Uint32Array(N * N * 6); q = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = j * n1 + i, b = a + 1, c = a + n1, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
    return geo;
  }
  return { H, R, half, cell, height, geometry, nTex, lTex };
}
