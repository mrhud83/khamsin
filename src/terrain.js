import * as THREE from 'three';
import { cliffBounds, rockRelief } from './escarpment.js';

// The land is built offline (pipeline/terrain.py): uplift, hydraulic and thermal erosion, dunes, baked sun shadow and sky occlusion.
export async function loadTerrain(sunDir) {
  const meta = await (await fetch('data/terrain.json')).json();
  const R = meta.res, half = meta.half, cell = (2 * half) / R;
  const bmp = await createImageBitmap(await (await fetch('data/terrain_h.png')).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = document.createElement('canvas'); cv.width = cv.height = R;
  const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
  const px = g.getImageData(0, 0, R, R).data;
  const H = new Float32Array(R * R), k = (meta.hmax - meta.hmin) / 65535;
  for (let i = 0; i < R * R; i++) H[i] = meta.hmin + (px[i * 4] * 256 + px[i * 4 + 1]) * k;
  const edge = (x, z) => { const e = Math.max(Math.abs(x), Math.abs(z)) / half; if (e < 0.8) return 1; const t = Math.min(1, (e - 0.8) / 0.2); return 1 - t * t * (3 - 2 * t) * 0.92; };
  const baseHeight = (x, z) => {
    let fx = (x + half) / cell - 0.5, fz = (z + half) / cell - 0.5;
    fx = Math.min(R - 1.001, Math.max(0, fx)); fz = Math.min(R - 1.001, Math.max(0, fz));
    const x0 = fx | 0, z0 = fz | 0, tx = fx - x0, tz = fz - z0, o = z0 * R + x0;
    return ((H[o] * (1 - tx) + H[o + 1] * tx) * (1 - tz) + (H[o + R] * (1 - tx) + H[o + R + 1] * tx) * tz) * edge(x, z);
  };
  // Re-light the eroded heightfield for the current sun. The old bake's
  // high sun cannot cast the long ridge shadows visible at this angle.
  const lightRes = Math.min(R, 1024);
  const lightCell = (2 * half) / lightRes;
  const baseSamples = new Float32Array(lightRes * lightRes);
  const currentLight = new Uint8Array(lightRes * lightRes * 2);
  const curvatureRadii = [55, 155];
  for (let j = 0; j < lightRes; j++) {
    const z = (j + 0.5) * lightCell - half;
    for (let i = 0; i < lightRes; i++) {
      const x = (i + 0.5) * lightCell - half;
      const h = baseHeight(x, z), k = j * lightRes + i;
      baseSamples[k] = h;
      // Concavity isolates the eroded gullies and talus fans at mountain scale.
      let concavity = 0;
      if (h > 70) {
        for (const radius of curvatureRadii) {
          const surround = baseHeight(x + radius, z) + baseHeight(x - radius, z)
            + baseHeight(x, z + radius) + baseHeight(x, z - radius);
          concavity += (surround * 0.25 - h) / radius;
        }
      }
      currentLight[k * 2 + 1] = Math.round(Math.max(0, Math.min(255, 128 + concavity * 310)));
    }
  }
  const reliefTex = new THREE.DataTexture(currentLight, lightRes, lightRes, THREE.RGFormat);
  reliefTex.minFilter = THREE.LinearMipmapLinearFilter;
  reliefTex.magFilter = THREE.LinearFilter;
  reliefTex.generateMipmaps = true;

  const shadowCache = new Map();
  function setSun(direction) {
    const key = direction.toArray().join(',');
    let shadow = shadowCache.get(key);
    if (!shadow) {
      shadow = new Uint8Array(baseSamples.length);
      if (direction.y > 0) {
        const rays = [];
        for (let d = lightCell; d <= 18000; d *= 1.28) {
          rays.push({ x: d * direction.x, z: d * direction.z, y: d * direction.y + lightCell * 0.23, penumbra: Math.max(3.0, d * 0.012) });
        }
        for (let j = 0; j < lightRes; j++) {
          const z = (j + 0.5) * lightCell - half;
          for (let i = 0; i < lightRes; i++) {
            const k = j * lightRes + i, h = baseSamples[k];
            const x = (i + 0.5) * lightCell - half;
            let sun = 1;
            for (const step of rays) {
              const clearance = h + step.y - baseHeight(x + step.x, z + step.z);
              sun = Math.min(sun, 0.5 + clearance / step.penumbra);
              if (sun <= 0 || h + step.y > meta.hmax + step.penumbra) break;
            }
            shadow[k] = Math.round(Math.max(0, sun) * 255);
          }
        }
      }
      shadowCache.set(key, shadow);
    }
    for (let i = 0; i < shadow.length; i++) currentLight[i * 2] = shadow[i];
    reliefTex.needsUpdate = true;
  }
  setSun(sunDir);
  const tex = (name) => new Promise((res) => new THREE.TextureLoader().load(`data/${name}.webp`, (t) => { t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; res(t); }));
  const [nTex, lTex] = await Promise.all([tex('terrain_n'), tex('terrain_l')]);
  const coord = (t) => Math.sign(t) * (0.5 * Math.abs(t) + 0.5 * Math.abs(t) ** 3) * half;
  const height = (x, z) => baseHeight(x, z) + rockRelief(x, z);

  function mesh(xs, zs, sample, hole) {
    const nx = xs.length, nz = zs.length;
    const pos = new Float32Array(nx * nz * 3);
    const relief = new Float32Array(nx * nz);
    const omitted = hole ? (hole.right - hole.left) * (hole.far - hole.near) : 0;
    const indices = new Uint32Array(((nx - 1) * (nz - 1) - omitted) * 6);
    let index = 0;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i, x = xs[i], z = zs[j], y = sample(x, z, i, j);
        pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
        relief[k] = Math.min(1, Math.max(0, (y - baseHeight(x, z)) / 46));
        if (i === nx - 1 || j === nz - 1) continue;
        if (hole && i >= hole.left && i < hole.right && j >= hole.near && j < hole.far) continue;
        indices[index++] = k; indices[index++] = k + nx; indices[index++] = k + 1;
        indices[index++] = k + 1; indices[index++] = k + nx; indices[index++] = k + nx + 1;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aRelief', new THREE.BufferAttribute(relief, 1));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    if (!hole) geo.computeVertexNormals();
    return geo;
  }

  function geometry(n) {
    const axis = Array.from({ length: n + 1 }, (_, i) => coord(i / n * 2 - 1));
    const left = axis.findIndex(v => v >= cliffBounds.west) - 1;
    const right = axis.findIndex(v => v >= cliffBounds.east);
    const near = axis.findIndex(v => v >= cliffBounds.north) - 1;
    const far = axis.findIndex(v => v >= cliffBounds.south);
    const step = n >= 500 ? 9 : 16;
    const refine = (a, b) => {
      const values = [];
      for (let i = a; i < b; i++) {
        const width = axis[i + 1] - axis[i], segments = Math.ceil(width / step);
        for (let j = 0; j < segments; j++) values.push({ value: axis[i] + width * j / segments, i, t: j / segments });
      }
      values.push({ value: axis[b], i: b - 1, t: 1 });
      return values;
    };
    const xx = refine(left, right), zz = refine(near, far);
    const lerpHeight = (a, b, t) => a + (b - a) * t;
    const patch = mesh(xx.map(v => v.value), zz.map(v => v.value), (x, z, i, j) => {
      // Match the coarse mesh's straight boundary edges to the metre.
      if (j === 0 || j === zz.length - 1) {
        const a = xx[i];
        return lerpHeight(baseHeight(axis[a.i], z), baseHeight(axis[a.i + 1], z), a.t);
      }
      if (i === 0 || i === xx.length - 1) {
        const a = zz[j];
        return lerpHeight(baseHeight(x, axis[a.i]), baseHeight(x, axis[a.i + 1]), a.t);
      }
      return height(x, z);
    });
    return { basin: mesh(axis, axis, baseHeight, { left, right, near, far }), patch };
  }
  return { H, R, half, cell, height, geometry, nTex, lTex, reliefTex, setSun };
}
