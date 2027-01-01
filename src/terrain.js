import * as THREE from 'three';
import { fbm, noise2 } from './noise.js';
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
  // Wadi Rum, Jordan. Mapzen Terrain Tiles (SRTM-derived elevation), via
  // https://registry.opendata.aws/terrain-tiles/. SRTM data courtesy of the
  // U.S. Geological Survey. Cropped to the 28 km basin.
  const reference = await createImageBitmap(await (await fetch('data/wadi-rum.png')).blob(),
    { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const D = reference.width;
  cv.width = cv.height = D;
  g.drawImage(reference, 0, 0);
  reference.close(); bmp.close();
  const samples = g.getImageData(0, 0, D, D).data;
  const dem = new Float32Array(D * D);
  for (let i = 0; i < dem.length; i++) dem[i] = (samples[i * 4] * 256 + samples[i * 4 + 1]) / 16;
  cv.width = cv.height = 1;
  const interpolate = (data, res, x, z) => {
    const fx = Math.min(res - 1.001, Math.max(0, (x / (2 * half) + 0.5) * res - 0.5));
    const fz = Math.min(res - 1.001, Math.max(0, (z / (2 * half) + 0.5) * res - 0.5));
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, at = j * res + i;
    return (data[at] * (1-u) + data[at+1] * u) * (1-v)
      + (data[at+res] * (1-u) + data[at+res+1] * u) * v;
  };
  const edge = (x, z) => { const e = Math.max(Math.abs(x), Math.abs(z)) / half; if (e < 0.8) return 1; const t = Math.min(1, (e - 0.8) / 0.2); return 1 - t * t * (3 - 2 * t) * 0.92; };
  const baseHeight = (x, z) => {
    const h = interpolate(H, R, x, z);
    if (Math.abs(x) < 3000 && Math.abs(z) < 3000) return h;
    const radius = Math.hypot(x, z);
    if (radius < 3600) return h;
    const mix = THREE.MathUtils.smoothstep(radius, 3600, 7900) * 0.94
      * (1 - THREE.MathUtils.smoothstep(z / radius, 0.24, 0.77));
    const field = Math.max(0, interpolate(dem, D, x, z) - 815) * 1.40;
    return (h * (1 - mix) + field * mix) * edge(x, z);
  };
  const maxHeight = Math.max(meta.hmax, dem.reduce((max, h) => Math.max(max, (h-815)*1.4), 0));
  // Re-light the eroded heightfield for the current sun. The old bake's
  // high sun cannot cast the long ridge shadows visible at this angle.
  const lightRes = Math.min(R, 1024);
  const lightCell = (2 * half) / lightRes;
  const baseSamples = new Float32Array(lightRes * lightRes);
  const currentLight = new Uint8Array(lightRes * lightRes * 4);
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
      const dx = (baseHeight(x - 30, z) - baseHeight(x + 30, z)) / 60;
      const dz = (baseHeight(x, z - 30) - baseHeight(x, z + 30)) / 60;
      const normalLength = Math.hypot(dx, dz, 1);
      currentLight[k * 4 + 2] = Math.round((dx / normalLength * 0.5 + 0.5) * 255);
      currentLight[k * 4 + 3] = Math.round((dz / normalLength * 0.5 + 0.5) * 255);
      currentLight[k * 4 + 1] = Math.round(Math.max(0, Math.min(255, 128 + concavity * 310)));
    }
  }
  const reliefTex = new THREE.DataTexture(currentLight, lightRes, lightRes, THREE.RGBAFormat);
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
              if (sun <= 0 || h + step.y > maxHeight + step.penumbra) break;
            }
            shadow[k] = Math.round(Math.max(0, sun) * 255);
          }
        }
      }
      shadowCache.set(key, shadow);
    }
    for (let i = 0; i < shadow.length; i++) currentLight[i * 4] = shadow[i];
    reliefTex.needsUpdate = true;
  }
  setSun(sunDir);
  const tex = (name) => new Promise((res) => new THREE.TextureLoader().load(`data/${name}.webp`, (t) => { t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; res(t); }));
  const [nTex, lTex] = await Promise.all([tex('terrain_n'), tex('terrain_l')]);
  const coord = (t) => Math.sign(t) * (0.5 * Math.abs(t) + 0.5 * Math.abs(t) ** 3) * half;
  // Remap two different surveyed Wadi Rum massifs into the approach.
  // Preserve their drainage and shoulders. Feather only the outer foothills.
  function ridge(x,z) {
    if (z > -1240 || z < -3930 || x < -3310 || x > 3650) return 0;
    const west = x < 0;
    const u = (x - (west ? -1960 : 2180))/(west ? 1350 : 1470);
    const v = (z - (west ? -2700 : -2380))/(west ? 1230 : 1140);
    if (Math.abs(u)>=1 || Math.abs(v)>=1) return 0;
    const i = (west ? 549 : 313) + (west ? 43*u+9*v+6 : -68*u+9*v);
    const j = (west ? 430 : 364) + (west ? 47*v-8*u : 59*v+8*u);
    const px = ((i+0.5)/D-0.5)*2*half, pz = ((j+0.5)/D-0.5)*2*half;
    const h = interpolate(dem,D,px,pz);
    const rim = Math.max(Math.abs(u),Math.abs(v));
    const fade = 1-THREE.MathUtils.smoothstep(rim,0.61,1);
    const edge = h-0.25*(interpolate(dem,D,px+91,pz)+interpolate(dem,D,px-91,pz)
      +interpolate(dem,D,px,pz+91)+interpolate(dem,D,px,pz-91));
    const lift = Math.max(0,h-(west ? 956 : 1010)+Math.min(26,Math.max(-26,edge*0.44)));
    // Preserve the surveyed drainage while breaking the smooth DEM shoulders
    // with a second, finer sample of the same weathered rock.
    const toe = THREE.MathUtils.smoothstep(lift, 18, 145);
    const detailX = px*2.31 + 1220, detailZ = pz*2.31 - 370;
    const fine = interpolate(dem,D,detailX,detailZ);
    const broad = (interpolate(dem,D,detailX+65,detailZ) + interpolate(dem,D,detailX-65,detailZ)
      + interpolate(dem,D,detailX,detailZ+65) + interpolate(dem,D,detailX,detailZ-65))*0.25;
    const rib = THREE.MathUtils.clamp(fine-broad,-48,42);
    // Talus shoulders connect the high outcrops. Use the same eroded
    // profile for collision, the sun atlas and the visible silhouette.
    const shoulder = Math.max(0,1 - u*u - v*v);
    const warp = fbm(x/310,z/340,3);
    const channel = Math.abs(noise2((x+z*0.37)/118 + warp*1.2,z/235));
    const scree = fbm(x/81,z/88,3);
    const heightBand = shoulder*(west ? 460 : 310);
    const erosion = (warp*190 - channel*137 + scree*110 + rib*0.68);
    const massif = lift*(west ? 1.19 : 1.26) + heightBand + erosion*Math.max(shoulder,toe);
    return fade*Math.max(0,massif);
  }
  const height = (x,z) => {
    const h = baseHeight(x,z)+rockRelief(x,z), mass = ridge(x,z);
    return mass > 0 ? Math.max(h,mass) : h;
  };

  function mesh(xs, zs, sample, holes = []) {
    const nx = xs.length, nz = zs.length;
    const pos = new Float32Array(nx * nz * 3);
    const relief = new Float32Array(nx * nz);
    const omitted = holes.reduce((sum,h)=>sum+(h.right-h.left)*(h.far-h.near),0);
    const indices = new Uint32Array(((nx - 1) * (nz - 1) - omitted) * 6);
    let index = 0;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i, x = xs[i], z = zs[j], y = sample(x, z, i, j);
        pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
        relief[k] = Math.min(1, Math.max(0, (y - baseHeight(x, z)) / 46));
        if (i === nx - 1 || j === nz - 1) continue;
        if (holes.length && holes.some(h=>i>=h.left && i<h.right && j>=h.near && j<h.far)) continue;
        indices[index++] = k; indices[index++] = k + nx; indices[index++] = k + 1;
        indices[index++] = k + 1; indices[index++] = k + nx; indices[index++] = k + nx + 1;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.userData.columns = nx;
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aRelief', new THREE.BufferAttribute(relief, 1));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    if (!holes.length) geo.computeVertexNormals();
    return geo;
  }

  function geometry(n) {
    const axis = Array.from({ length: n + 1 }, (_, i) => coord(i / n * 2 - 1));
    const left = axis.findIndex(v => v >= cliffBounds.west) - 1;
    const right = axis.findIndex(v => v >= cliffBounds.east);
    const near = axis.findIndex(v => v >= cliffBounds.north) - 1;
    const far = axis.findIndex(v => v >= cliffBounds.south);
    let step = n >= 500 ? 9 : 16;
    const refine = (a, b) => {
      const values = [];
      for (let i = a; i < b; i++) {
        const width = axis[i + 1] - axis[i], segments = Math.ceil(width / step);
        for (let j = 0; j < segments; j++) values.push({ value: axis[i] + width * j / segments, i, t: j / segments });
      }
      values.push({ value: axis[b], i: b - 1, t: 1 });
      return values;
    };
    function detail({left,right,near,far}) {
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
      return patch;
    }
    const south = {left,right,near,far};
    const north = {left:axis.findIndex(x=>x>=-3310)-1,right:axis.findIndex(x=>x>=3650),
      near:axis.findIndex(z=>z>=-3930)-1,far:axis.findIndex(z=>z>=-1240)};
    const patch = detail(south);
    step = n>=500 ? 12 : 18;
    const ridgeMesh = detail(north);
    return { basin:mesh(axis,axis,baseHeight,[south,north]),patch,ridgeMesh };
  }
  return { H, R, half, cell, height, geometry, nTex, lTex, reliefTex, setSun };
}

// Partition an indexed height field into cullable tiles, preserving holes.
// The first index of each six-index cell is its north-west vertex.
export function terrainTiles(geo, span=112) {
  const nx=geo.userData.columns, stride=Math.ceil(nx/span);
  const src=geo.index.array, pos=geo.attributes.position;
  const cell=i=>Math.floor(src[i]/nx/span)*stride+Math.floor(src[i]%nx/span);
  const counts=new Uint32Array(stride*Math.ceil(pos.count/nx/span));
  for(let i=0;i<src.length;i+=6) counts[cell(i)]+=6;
  const parts=Array.from(counts,n=>new Uint32Array(n));
  counts.fill(0);
  for(let i=0;i<src.length;i+=6){
    const k=cell(i);
    for(let j=0;j<6;j++) parts[k][counts[k]++]=src[i+j];
  }
  const point=new THREE.Vector3();
  return parts.filter(a=>a.length).map(indices=>{
    const tile=new THREE.BufferGeometry();
    for(const [name,attribute] of Object.entries(geo.attributes)) tile.setAttribute(name,attribute);
    tile.setIndex(new THREE.BufferAttribute(indices,1));
    const box=new THREE.Box3();
    for(let i=0;i<indices.length;i+=6){
      for(let j=0;j<4;j++) box.expandByPoint(point.fromBufferAttribute(pos,indices[i+(j===3?5:j)]));
    }
    tile.boundingBox=box;
    tile.boundingSphere=box.getBoundingSphere(new THREE.Sphere());
    return tile;
  });
}
