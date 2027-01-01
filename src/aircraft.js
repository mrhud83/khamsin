import * as THREE from 'three';
import { Kit, M, v3, boxUV } from './kit.js';
import { MeshBVH } from 'three-mesh-bvh';
import { buildAtlas, buildGlassDirt, Mfd, DIALS } from './instruments.js';
import { SURFACE_SAMPLING } from './surface-sampling.js';

// Cabin coordinates: floor at y = 0, pilot eye at (0, 1.495, -0.26), nose toward -z. Metres.
const BODY_OFFSET = v3(0, -1.0, -3.0);
export const EYE_LOCAL = v3(0, 1.495, -0.26).add(BODY_OFFSET);

const NOSE = { z: -3.32, brow: -1.85, lo: [0.32, 0.175], hi: [0.53, 2.095], k: [0.25, 0.015] };
// Keep the glass and both rails on the same plane between the shoulder
// hoop and header. The rails taper in width only, avoiding a grazing crease.
const roofHeight = z => THREE.MathUtils.lerp(2.04, NOSE.hi[1], (z+0.45)/(NOSE.brow+0.45));
const RINGS = [
  { z: 1.0, a: [1.22, 0.52], b: [1.20, 1.50], c: [0.62, 1.92], ch: [1.12, 0.12], k: [0.55, -0.30], fl: 1.02 },
  { z: -0.45, a: [0.88, 0.23], b: [1.17, 1.41], c: [0.74, 2.04], ch: [0.84, 0.10], k: [0.51, -0.30], fl: 0.77 },
  { z: -1.65, a: [0.695, 0.17], b: [1.023, 1.02], c: [0.71, roofHeight(-1.08)], roof: -1.08, ch: [0.68, 0.105], k: [0.36, -0.23], fl: 0.64 },
  { z: -2.59, a: [0.46, 0.15], b: [0.802, 0.66], c: [0.69, roofHeight(-1.52)], roof: -1.52, cheek: -2.31, ch: [0.425, 0.09], k: [0.25, -0.14], fl: 0.405 },
];
const INSTRUMENT = { y: 0.66, z: -1.30, scale: 0.69 };
const P = (r, key, s = 1) => v3(r[key][0] * s, r[key][1], (key === "c" ? r.roof : key === "b" ? r.cheek : null) ?? r.z);

function loadSet(loader, name, aniso) {
  const mk = (suffix, srgb) => {
    const t = loader.load(`tex/${name}_${suffix}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; return t;
  };
  return { map: mk('c', true), normalMap: mk('n', false), roughnessMap: mk('r', false) };
}

function std(set, o = {}) {
  const m = new THREE.MeshStandardMaterial({
    map: set?.map ?? null, normalMap: set?.normalMap ?? null, roughnessMap: set?.roughnessMap ?? null,
    color: o.color ?? 0xffffff, roughness: o.rough ?? 1, metalness: o.metal ?? 0, envMapIntensity: o.env ?? 0.55,
    emissive: o.emissive ?? 0x000000, emissiveIntensity: o.ei ?? 1, side: o.side ?? THREE.FrontSide,
  });
  if (o.ns) m.normalScale.set(o.ns, o.ns);
  m.userData.uvScale = o.uv ?? 0.5;
  return m;
}

// painted hull skin: the scanned worn paint with panel seams, rivet lines, dust runs and markings drawn over it
function hullSkin(baseTex, aniso, ready) {
  const S = 2048, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = aniso;
  const paint = () => {
    const img = baseTex.image;
    g.drawImage(img, 0, 0, S, S);
    g.globalCompositeOperation = 'multiply'; g.fillStyle = '#958c7b'; g.fillRect(0, 0, S, S);
    g.globalCompositeOperation = 'source-over';
    let s = 99; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    // panels tinted individually
    const xs = [0, 420, 700, 1180, 1500, 2048], ys = [0, 300, 760, 1020, 1480, 1740, 2048];
    for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ys.length - 1; j++) {
      g.fillStyle = rnd() < 0.55 ? `rgba(30,22,14,${0.03 + rnd() * 0.13})` : `rgba(255,236,200,${0.03 + rnd() * 0.10})`;
      g.fillRect(xs[i], ys[j], xs[i + 1] - xs[i], ys[j + 1] - ys[j]);
    }
    // dust runs
    for (let i = 0; i < 180; i++) {
      const x = rnd() * S, y = rnd() * S, l = 60 + rnd() * 380, w = 2 + rnd() * 16;
      const gr = g.createLinearGradient(0, y, 0, y + l); gr.addColorStop(0, `rgba(206,170,118,${0.22 + rnd() * 0.3})`); gr.addColorStop(1, 'rgba(196,160,110,0)');
      g.fillStyle = gr; g.fillRect(x, y, w, l);
    }
    // seams and rivets
    g.strokeStyle = 'rgba(12,10,8,0.9)'; g.lineWidth = 7;
    for (const x of xs) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, S); g.stroke(); }
    for (const y of ys) { g.beginPath(); g.moveTo(0, y); g.lineTo(S, y); g.stroke(); }
    g.strokeStyle = 'rgba(255,245,220,0.22)'; g.lineWidth = 1.5;
    for (const x of xs) { g.beginPath(); g.moveTo(x + 3, 0); g.lineTo(x + 3, S); g.stroke(); }
    for (const y of ys) { g.beginPath(); g.moveTo(0, y + 3); g.lineTo(S, y + 3); g.stroke(); }
    for (const x of xs) for (let y = 12; y < S; y += 34) for (const o of [-14, 14]) { g.fillStyle = 'rgba(25,20,15,0.6)'; g.beginPath(); g.arc(x + o, y, 3.2, 0, 7); g.fill(); g.fillStyle = 'rgba(255,245,225,0.35)'; g.beginPath(); g.arc(x + o - 1, y - 1, 1.4, 0, 7); g.fill(); }
    for (const y of ys) for (let x = 12; x < S; x += 34) for (const o of [-14, 14]) { g.fillStyle = 'rgba(25,20,15,0.6)'; g.beginPath(); g.arc(x, y + o, 3.2, 0, 7); g.fill(); }
    // chipped edges along seams
    for (let i = 0; i < 700; i++) { const x = xs[(rnd() * xs.length) | 0] + (rnd() - 0.5) * 26, y = rnd() * S; g.fillStyle = rnd() < 0.5 ? `rgba(190,180,165,${0.3 + rnd() * 0.5})` : `rgba(40,30,24,${0.3 + rnd() * 0.5})`; g.fillRect(x, y, 2 + rnd() * 12, 2 + rnd() * 22); }
    // oil and soot blooms
    for (let i = 0; i < 26; i++) { const x = rnd() * S, y = rnd() * S, r = 60 + rnd() * 200; const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, `rgba(14,11,9,${0.10 + rnd() * 0.18})`); gr.addColorStop(1, 'rgba(14,11,9,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r * 2.5, r * 2, r * 5); }
    // access hatches and stencils
    g.strokeStyle = 'rgba(20,16,12,0.8)'; g.lineWidth = 2.5;
    g.strokeRect(820, 380, 240, 170); g.strokeRect(1560, 1120, 170, 240); g.beginPath(); g.arc(250, 1260, 70, 0, 7); g.stroke();
    g.fillStyle = 'rgba(40,30,22,0.75)'; g.font = '700 54px "Arial Narrow", Arial, sans-serif'; g.fillText('K·17', 780, 950);
    g.font = '600 22px Arial, sans-serif'; g.fillText('HUB SERVICE — LOCK WINGS', 1210, 1440); g.fillText('DUST SEAL 4B', 840, 590); g.fillText('LIFT POINT', 170, 1370);
    g.fillStyle = 'rgba(150,40,26,0.8)'; g.fillRect(1210, 1456, 250, 8);
    tex.needsUpdate = true;
  };
  g.fillStyle = '#6f675b'; g.fillRect(0, 0, S, S);
  ready.then(() => { if (baseTex.image?.width) paint(); });
  return tex;
}

// Contact shade for the airframe and cabin: short-range occlusion ray-traced once at load and stored per vertex,
// so every bracket, seat rail and panel darkens what it sits on.
function bakeContactShade(built) {
  const meshes = Object.values(built).filter((m) => !m.material.transparent && !(m.material.emissiveIntensity > 0 && m.material.emissive.getHex() !== 0));
  let total = 0; for (const m of meshes) total += m.geometry.attributes.position.count;
  const all = new Float32Array(total * 3); let o = 0;
  for (const m of meshes) { all.set(m.geometry.attributes.position.array, o); o += m.geometry.attributes.position.array.length; }
  const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(all, 3));
  const bvh = new MeshBVH(bg, { maxLeafTris: 8 });
  const ray = new THREE.Ray(), N = new THREE.Vector3(), T = new THREE.Vector3(), B = new THREE.Vector3();
  const DIRS = []; { let s = 7; const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); for (let i = 0; i < 10; i++) { const u = (i + r()) / 10, v = r(), rr = Math.sqrt(u), ph = v * 6.2832; DIRS.push([rr * Math.cos(ph), rr * Math.sin(ph), Math.sqrt(1 - u)]); } }
  const FAR = 0.42, cache = new Map();
  for (const m of meshes) {
    const P = m.geometry.attributes.position, Nn = m.geometry.attributes.normal, col = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) {
      const px = P.getX(i), py = P.getY(i), pz = P.getZ(i), nx = Nn.getX(i), ny = Nn.getY(i), nz = Nn.getZ(i);
      const key = `${Math.round(px * 400)},${Math.round(py * 400)},${Math.round(pz * 400)},${Math.round(nx * 4)},${Math.round(ny * 4)},${Math.round(nz * 4)}`;
      let ao = cache.get(key);
      if (ao === undefined) {
        N.set(nx, ny, nz).normalize(); T.set(Math.abs(N.y) < 0.9 ? 0 : 1, Math.abs(N.y) < 0.9 ? 1 : 0, 0).cross(N).normalize(); B.crossVectors(N, T);
        ray.origin.set(px, py, pz).addScaledVector(N, 0.012);
        let occ = 0;
        for (const d of DIRS) {
          ray.direction.set(0, 0, 0).addScaledVector(T, d[0]).addScaledVector(B, d[1]).addScaledVector(N, d[2]).normalize();
          const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, FAR);
          if (h) occ += 1 - h.distance / FAR;
        }
        ao = 1 - 0.8 * (occ / DIRS.length); ao = 0.3 + 0.7 * ao * ao; cache.set(key, ao);
      }
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = ao;
    }
    m.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
    m.material = m.material.clone(); m.material.vertexColors = true;
  }
  bg.dispose();
}

// The hull's panel layout is painted once from nose to tail. Wrap it around
// the body with the sole UV seam on the underside.
function mapHullSkin(geometry) {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const circumference = new Float32Array(3);
  for (let start = 0; start < position.count; start += 3) {
    for (let i = 0; i < 3; i++) {
      const v = start + i;
      circumference[i] = Math.atan2(position.getX(v), position.getY(v) - 0.75) / (2 * Math.PI) + 0.5;
    }
    const seam = Math.max(...circumference) - Math.min(...circumference) > 0.5;
    for (let i = 0; i < 3; i++) {
      const v = start + i;
      const axial = (position.getZ(v) - min.z) / (max.z - min.z);
      uv.setXY(v, axial, circumference[i] + (seam && circumference[i] < 0.5 ? 1 : 0));
    }
  }
  uv.needsUpdate = true;
}

function finishScannedMaterial(material, authoredColor = false) {
  const channels = [
    ['map_fragment', 'map', !authoredColor],
    ['normal_fragment_maps', 'normalMap', true],
    ['roughnessmap_fragment', 'roughnessMap', true],
  ].filter(([, name, enabled]) => enabled && material[name]);
  if (channels.length === 0) return;
  const previous = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  material.customProgramCacheKey = () => cacheKey + '|scans:' + channels.map(([, name]) => name).join(',');
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + SURFACE_SAMPLING);
    for (const [chunk, name] of channels) {
      const lookup = new RegExp('texture(?:2D)?(?=\\s*\\(\\s*' + name + '\\s*,)', 'g');
      const source = THREE.ShaderChunk[chunk];
      const finish = source.replace(lookup, 'sampleSurface');
      if (finish === source) throw new Error('Missing material lookup for ' + name);
      shader.fragmentShader = shader.fragmentShader.replace('#include <' + chunk + '>', finish);
    }
  };
}

// Keep the scan's microstructure and vary wear at the scale of the actual assembly.
function finishCabinMaterial(material, exposedMetal, dustRetention, localPart = false) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uExposedMetal = { value: exposedMetal };
    shader.uniforms.uDustRetention = { value: dustRetention };
    shader.uniforms.uLocalPart = { value: Number(localPart) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCabinPosition;\nvarying vec3 vCabinNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCabinPosition = position;\nvCabinNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vCabinPosition;
        varying vec3 vCabinNormal;
        uniform float uExposedMetal, uDustRetention, uLocalPart;

        float cabinHash(vec3 p) {
          p = fract(p*0.1031 + 0.13);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y)*p.z);
        }
        float cabinNoise(vec3 p) {
          vec3 i = floor(p), f = fract(p);
          f = f*f*(3.0 - 2.0*f);
          vec4 a = vec4(cabinHash(i), cabinHash(i + vec3(1,0,0)), cabinHash(i + vec3(0,1,0)), cabinHash(i + vec3(1,1,0)));
          vec4 b = vec4(cabinHash(i + vec3(0,0,1)), cabinHash(i + vec3(1,0,1)), cabinHash(i + vec3(0,1,1)), cabinHash(i + vec3(1,1,1)));
          vec4 s = mix(a,b,f.z);
          return mix(mix(s.x,s.y,f.x),mix(s.z,s.w,f.x),f.y);
        }

        // Irregular, tapered cuts set into the metal, in the part's own coordinates.
        vec2 cuts(vec2 p, float scale, float seed) {
          vec2 cell = floor(p * scale);
          float key = cabinHash(vec3(cell, seed));
          vec2 shift = vec2(cabinHash(vec3(cell, seed + 4.0)), cabinHash(vec3(cell, seed - 7.0))) - 0.5;
          vec2 q = fract(p * scale) - 0.5 - shift*0.34;
          float a = (key - 0.5)*1.34;
          q = mat2(cos(a), -sin(a), sin(a), cos(a))*q;
          float end = mix(0.11, 0.30, key);
          float taper = 1.0 - smoothstep(end*0.37, end, abs(q.x));
          float shape = q.y + 0.09*q.x*q.x;
          float width = mix(0.008, 0.024, key) * taper;
          float aa = clamp(fwidth(shape), 0.003, 0.085);
          float gate = smoothstep(0.29, 0.74, key) * taper;
          float score = (1.0 - smoothstep(width, width + aa, abs(shape))) * gate;
          float lip = (1.0 - smoothstep(width, width + aa, abs(shape - width - 0.012))) * gate;
          return vec2(score, lip) * (1.0 - smoothstep(0.15, 0.65, length(fwidth(p))*scale));
        }
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec3 p = vCabinPosition;
        vec3 n = normalize(vCabinNormal);
        float broadWear = cabinNoise(p*7.0);
        float specks = cabinNoise(p*vec3(105.0, 87.0, 53.0));
        float edge = smoothstep(18.0, 100.0, length(fwidth(n))/max(0.001, length(fwidth(p))));
        float up = smoothstep(0.15, 0.85, n.y);
        float seam = 0.0;
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          seam = 1.0 - smoothstep(0.47, 0.83, vColor.r);
        #endif
        float sill = up * smoothstep(0.31, 0.68, abs(p.x));
        float well = up * (1.0 - smoothstep(0.07, 0.17, p.y));
        float dust = uDustRetention * (max(sill, well)*0.76 + seam*0.27) * (0.35 + 0.55*broadWear) * (1.0 - uLocalPart*0.72);
        float grip = 1.0 - smoothstep(0.11, 0.31, abs(p.y - 0.73));
        float contact = mix(max(grip*0.76, max(sill, well)), 0.77, uLocalPart);
        float chips = smoothstep(0.52, 0.76, specks*0.68 + broadWear*0.32) * edge;
        vec2 p1 = p.xy + p.z*vec2(0.62, -0.27);
        vec2 p2 = vec2(dot(p, vec3(0.59, 0.74, 0.52)), dot(p, vec3(-0.66, 0.49, 0.27)));
        vec2 cut = cuts(p1, 17.0, 2.1)*0.87 + cuts(p2, 32.0, -9.1)*0.52;
        cut *= uExposedMetal*(0.20 + 0.80*max(contact, edge*0.92))*(0.68 + 0.52*broadWear);
        float polished = uExposedMetal*(edge*0.35 + contact*0.24)*smoothstep(0.42, 0.69, broadWear);
        float exposed = clamp(uExposedMetal*chips*0.87 + cut.y + polished, 0.0, 0.72);
        // Handling leaves broad satin patches. Keep the footprint of exposed
        // metal wide enough to resolve as the pilot looks across a panel.
        float rubbed = contact * smoothstep(0.38,0.74,broadWear) * uExposedMetal;
        roughnessFactor = mix(roughnessFactor,0.46,rubbed*0.52);
        diffuseColor.rgb *= (0.81 + 0.34*broadWear) * (1.0 - cut.x*0.48);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.139, 0.094, 0.054), dust);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.28, 0.245, 0.194), exposed);
        roughnessFactor = clamp(mix(mix(roughnessFactor, 0.95, dust), 0.23, exposed) + cut.x*0.12, 0.21, 1.0);
      `)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor*(1.0 - dust), 0.88, exposed);
      `);
  };
}

// Two independent fracture fans, anchored to the outboard corners of the
// windscreen. Generating once avoids subpixel procedural sparkle in flight.
function fractureMask(){
  const cv = document.createElement('canvas'); cv.width = cv.height = 1024;
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0,0,1024,1024);
  g.globalCompositeOperation = 'lighter';
  let seed = 71;
  const rand = () => (seed = seed*16807 % 2147483647)/2147483647;
  for (const [x,y,colour] of [[123,240,'#ff0000'],[932,610,'#00ff00']]) {
    g.strokeStyle = colour;
    for (let i=0; i<14; ++i) {
      let a = (i+rand()*0.55)*Math.PI/7, px = x, py = y;
      const n = 4+Math.floor(rand()*12);
      for (let j=0; j<n; ++j) {
        a += (rand()-0.5)*0.68;
        const span = 5+rand()*16;
        g.beginPath(); g.moveTo(px,py);
        px += Math.cos(a)*span; py += Math.sin(a)*span;
        g.lineTo(px,py); g.lineWidth = 0.65+1.8*(1-j/n); g.stroke();
        if (rand()<0.28) {
          g.beginPath(); g.moveTo(px,py);
          g.lineTo(px+Math.cos(a+0.72)*23,py+Math.sin(a+0.72)*23);
          g.lineWidth=0.85; g.stroke();
        }
      }
    }
  }
  return new THREE.CanvasTexture(cv);
}

function glassMaterial(envCube, dirt, sunDirection) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { uCracks: { value: fractureMask() }, uDamage: { value: 0 },
      uGround: { value: null }, uMap: { value: new THREE.Vector3() },
      uEnv: { value: envCube }, uDirt: { value: dirt }, uSunDir: { value: sunDirection }, uSunVis: { value: 1 }, uInside: { value: 1 }, uMirror: { value: null }, uPane: { value: new THREE.Vector4() }, uInvRise: { value: 1/(NOSE.hi[1]-NOSE.lo[1]) } },
    vertexShader: `in float paneKind; flat out float kind; out vec3 vW; out vec3 vN; out vec2 vUv; out vec3 vL; out vec3 vEye; out vec3 vLocalNormal;
      void main(){
        vec4 w = modelMatrix*vec4(position,1.0);
        kind = paneKind; vW = w.xyz; vL = position; vLocalNormal = normal;
        vN = normalize(mat3(modelMatrix)*normal);
        vEye = transpose(mat3(modelMatrix))*(cameraPosition - modelMatrix[3].xyz);
        vUv = uv; gl_Position = projectionMatrix*viewMatrix*w;
      }`,
    fragmentShader: `precision highp float; in vec3 vW; in vec3 vN; in vec2 vUv; in vec3 vL; in vec3 vEye; in vec3 vLocalNormal; flat in float kind; out vec4 o;
      ${SURFACE_SAMPLING}
      uniform sampler2D uCracks, uGround;
      uniform vec3 uMap;
      uniform float uDamage;
      uniform samplerCube uEnv; uniform sampler2D uDirt; uniform vec3 uSunDir; uniform sampler2D uMirror; uniform vec4 uPane; uniform float uSunVis, uInside, uInvRise;
      void main(){
        vec3 V = normalize(cameraPosition - vW); vec3 N = normalize(vN); if (dot(N, V) < 0.0) N = -N;
        float ndv = max(dot(N, V), 0.0);
        float fres = 0.04 + 0.96*pow(1.0 - ndv, 5.0);
        vec3 R = reflect(-V, N);
        vec3 env = texture(uEnv, R).rgb;
        // Trace a coarse height-field silhouette on the reflected ray. The
        // sky cubemap still provides the horizon beyond the surveyed basin.
        float horizon = 0.0;
        float reach = 9.0;
        for(int i=0;i<7;i++){
          vec3 rp = vW + R*reach;
          vec2 coord = (rp.xz-uMap.xy)*uMap.z + 0.5;
          float terrain = textureLod(uGround,coord,0.0).r;
          float inside = 1.0-smoothstep(0.46,0.5,max(abs(coord.x-0.5),abs(coord.y-0.5)));
          float blur = 1.2+reach*0.055;
          horizon = max(horizon,inside*smoothstep(-blur,blur,terrain-rp.y));
          reach *= 2.65;
        }
        vec3 masonry = vec3(0.19,0.117,0.058)*(0.26+0.85*uSunVis);
        // Sunward haze and reflected cliffs sweep across the side glass as
        // the craft banks. Keep the highlight broad enough for phone pixels.
        float glint = max(dot(R,uSunDir),0.0);
        vec3 solar = vec3(1.0,0.78,0.48)*uSunVis;
        env += solar*(0.31*pow(glint,9.0)+1.28*pow(glint,96.0));
        env = mix(env,masonry,horizon*0.95);
        vec3 localN = normalize(vLocalNormal);
        vec3 reflected = reflect(normalize(vL - vEye), localN);
        // The forward pane has a dedicated perspective view. Other panes
        // see the opposite windows above the dark sill.
        float front = step(1.5,kind);
        vec2 st = vec2(0.5-vL.x/uPane.x,(vL.y-uPane.y)*uInvRise);
        float openView = smoothstep(-0.48,0.08,reflected.y+0.2*(vL.y-1.2));
        vec3 sideLight = mix(vec3(0.014,0.011,0.008),env,0.24+openView*0.73);
        // Stable projection in the aircraft frame avoids sliding dirt on turns.
        vec2 duv = kind < 0.5 ? vL.zy : (kind < 1.5 ? vL.xz : vL.xy);
        vec3 d1 = sampleSurface(uDirt, duv*0.85).rgb, d2 = sampleSurface(uDirt, duv*2.7 + 0.31).rgb;
        float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
        float seal = 1.0 - smoothstep(0.005, 0.092, edge + d1.r*0.045);
        // A wiped centre and dry residue around the pressure seals.
        float wipe = length((st-vec2(0.5,0.56))*vec2(1.0,1.45));
        float border = mix(0.78,smoothstep(0.22,0.56,wipe),front);
        float film = (0.14*d1.r+0.12*d2.r)*(0.52+border)+0.48*seal;
        float scratches = (d2.g*0.55 + d1.g*0.35);
        float speck = smoothstep(0.065,0.41,d1.b+0.38*d2.b)*0.053;
        float toSun = clamp(dot(-V, uSunDir), 0.0,1.0);
        float graze = 1.0-abs(dot(N,uSunDir));
        float rake = uSunVis*(0.24+0.76*graze)*(0.45+0.55*border);
        // Narrow scattering lobe. Scuffs resolve near the sun, falling
        // away on cleaner parts of the glass and outside the light path.
        float bloomBand = pow(toSun,16.0)+0.42*pow(glint,14.0);
        float litScuff = (0.16 + 0.64*bloomBand)*(0.5+0.75*d1.r);
        float streak = smoothstep(0.04,0.34,d1.g+0.52*d2.g)*litScuff;
        scratches *= litScuff;
        vec3 dustCol = vec3(0.75, 0.67, 0.54);
        float glare = uSunVis*(0.05*pow(toSun, 8.0) + 0.58*pow(toSun, 88.0) + 4.1*pow(toSun, 510.0));
        // Two air/glass surfaces with a faint displaced second image.
        vec2 offset = (d1.rg-vec2(0.38,0.0))*0.003;
        vec3 imageA = texture(uMirror,st+offset).rgb;
        vec3 imageB = texture(uMirror,st+offset+vec2(0.001,0.005)).rgb;
        vec3 mirrored = mix(imageA,imageB,0.22);
        // Compress hot lamp reflections independently of the dark dashboard.
        mirrored = 3.25*mirrored/(1.0+mirrored*1.35);
        vec3 inside = mix(sideLight,mirrored,front);
        float f = 2.0*fres/(1.0+fres);
        float rim = seal*seal;
        float path = inversesqrt(0.56+0.44*ndv*ndv);
        float scatter = (film+speck)*(0.035+0.09*uSunVis+0.26*rake+0.24*glare);
        float reflective = min(0.69,f*(1.36+0.43*border));
        vec3 col = mix(env,inside,uInside)*reflective*vec3(0.94,0.985,1.0);
        col += dustCol*scatter + vec3(0.012,0.034,0.028)*rim;
        col += vec3(1.0,0.91,0.77)*scratches*(0.025+glare*0.36+f*0.19);
        col += solar*(streak*0.12+speck*1.42)*(rake+0.95*pow(toSun,5.0)+glint*glint*0.47);
        col += solar*film*(0.14*pow(toSun,3.0)+0.18*glint*glint);
        float a = clamp((1.0-uInside)*0.30+mix(f,reflective,0.52)+0.025*path+film*0.14+rim*0.23+speck*0.24,0.0,0.97);
        vec2 breaks = texture(uCracks,vUv).rg;
        float fracture = dot(breaks,smoothstep(vec2(0.33,0.65),vec2(0.42,0.75),vec2(uDamage)));
        fracture *= front;
        col += fracture*(vec3(0.13,0.135,0.125)+0.045*glare);
        a += (1.0-a)*fracture*0.49;
        o = vec4(col, a);
      }`,
  });
}

export function buildAircraft(renderer, envCube, quality, sunDirection) {
  const aniso = Math.min(renderer.capabilities.getMaxAnisotropy(), quality.aniso);
  const materialLoads = new THREE.LoadingManager();
  const ready = new Promise((resolve) => { materialLoads.onLoad = resolve; });
  const loader = new THREE.TextureLoader(materialLoads);
  const S = (n) => loadSet(loader, n, aniso);
  const paintSet = S('Metal012'), dark = S('Metal027'), brushed = S('Metal009'), plastic = S('Plastic006'), lea = S('Leather030'), leaB = S('Leather026'), fab = S('Fabric066'), plate = S('DiamondPlate008C'), rub = S('Rubber004'), quilt = S('MetalPlates006');
  const atlas = buildAtlas();
  const mfd = new Mfd();
  const skin = hullSkin(paintSet.map, aniso, ready);
  const hullNormal = paintSet.normalMap.clone();
  hullNormal.repeat.set(13, 5);

  const mats = {
    hull: std({ map: skin, normalMap: hullNormal, roughnessMap: null }, { color: 0xe6dfd2, rough: 0.66, metal: 0.3, uv: 2.4, env: 0.5, ns: 0.8 }),
    hullDark: std(dark, { color: 0x8c8478, rough: 0.8, metal: 0.7, uv: 0.7, env: 0.9 }),
    frame: std({ normalMap: dark.normalMap, roughnessMap: dark.roughnessMap }, {
      color: 0x31322f, rough: 0.77, metal: 0.37, uv: 0.32, env: 0.54, ns: 0.25,
    }),
    trim: std(brushed, { color: 0x75624c, rough: 0.68, metal: 0.49, uv: 0.28, env: 0.43, ns: 0.28 }),
    steel: std(brushed, { color: 0x786b5a, rough: 0.86, metal: 0.74, uv: 0.24, env: 0.57, ns: 0.42 }),
    black: std(plastic, { color: 0x6a6256, rough: 0.97, metal: 0.02, uv: 0.23, env: 0.40 }),
    panel: std({ normalMap: paintSet.normalMap }, {
      color: 0x362d22, rough: 0.81, metal: 0.21, uv: 0.32, env: 0.37, ns: 0.13,
    }),
    leather: std(lea, { color: 0xb08c64, rough: 1, uv: 0.3, env: 0.7 }),
    leatherB: std(leaB, { color: 0xc5bcad, rough: 1, uv: 0.24, env: 0.49, ns: 0.60 }),
    fabric: std(fab, { color: 0xb0a684, rough: 1, uv: 0.28, env: 0.7 }),
    strap: std(fab, { color: 0x4a4638, rough: 1, uv: 0.12, env: 0.25 }),
    quilt: std(quilt, { color: 0xcfc4a8, rough: 1, metal: 0.15, uv: 0.5, env: 0.7 }),
    floor: std({ normalMap: plate.normalMap }, { color: 0x443c30, rough: 0.92, metal: 0.27, uv: 0.59, env: 0.40, ns: 0.18 }),
    mat: std({ normalMap: fab.normalMap }, { color: 0x29251e, rough: 0.96, uv: 0.24, env: 0.42, ns: 0.27 }),
    rubber: std(rub, { color: 0x51483a, rough: 1, uv: 0.25, env: 0.33, ns: 0.22 }),
    grip: std({ normalMap: rub.normalMap, roughnessMap: rub.roughnessMap }, {
      color: 0x5c4a34, rough: 0.83, metal: 0.04, env: 0.46, ns: 0.19,
    }),
    red: std(paintSet, { color: 0xa32418, rough: 0.8, metal: 0.2, uv: 0.4 }),
    brass: std(brushed, { color: 0xb08a44, rough: 0.6, metal: 1, uv: 0.2, env: 1 }),
    atlas: new THREE.MeshStandardMaterial({ map: atlas.tex, emissiveMap: atlas.tex, emissive: 0xffe2b0, emissiveIntensity: 0.58, roughness: 0.6 }),
    lampR: new THREE.MeshStandardMaterial({ color: 0x3a0906, emissive: new THREE.Color(1.0, 0.10, 0.04), emissiveIntensity: 2.6, roughness: 0.4 }),
    lampA: new THREE.MeshStandardMaterial({ color: 0x3a2206, emissive: new THREE.Color(1.0, 0.55, 0.12), emissiveIntensity: 2.2, roughness: 0.4 }),
    lampG: new THREE.MeshStandardMaterial({ color: 0x0a2a0c, emissive: new THREE.Color(0.44, 0.67, 0.34), emissiveIntensity: 0.93, roughness: 0.4 }),
    lampOff: new THREE.MeshStandardMaterial({ color: 0x2a1512, roughness: 0.35 }),
    exhaust: new THREE.MeshStandardMaterial({ color: 0x0c0b0a, roughness: 0.9, metalness: 0.4 }),
  };
  mats.atlas.userData.keepUV = true;
  for (const k of ['lampR', 'lampA', 'lampG', 'lampOff', 'exhaust']) mats[k].userData.uvScale = 1;
  // interior parts take less sky light than the open hull
  const dirt = buildGlassDirt();
  const glassMat = glassMaterial(envCube, dirt, sunDirection);
  const dialGlass = new THREE.MeshPhysicalMaterial({ color: 0x000000, transparent: true, opacity: 0.16, roughness: 0.04, metalness: 0, envMapIntensity: 1.2, depthWrite: false });

  const root = new THREE.Group();
  const body = new THREE.Group(); body.position.copy(BODY_OFFSET); root.add(body);
  const kit = new Kit();
  const axisAt = (p) => v3(-p.x, 1.05 - p.y, 0); // "inward" at a point on the canopy

  // ---------------------------------------------------------------- canopy frame + glass
  const glassPts = [];
  const pane = (pts, gasket = true) => {
    const uvs = pts.length === 4 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [1, 0], [0.5, 1]];
    // Side glazing spans several polygons without a seal at the joins.
    // Dirt is projected in cabin space. UV edges only drive seals and cracks.
    const side = pts.every(p => p.x * pts[0].x > 0);
    glassPts.push({ pts, side, smoothSide: side && !gasket, uvs: side && !gasket ? pts.map(() => [0.5, 0.5]) : uvs });
    // rubber gasket just inside the frame line
    if (!gasket) return;
    const cen = v3(0, 0, 0); pts.forEach((p) => cen.add(p)); cen.multiplyScalar(1 / pts.length);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i].clone().lerp(cen, 0.045), b = pts[(i + 1) % pts.length].clone().lerp(cen, 0.045);
      kit.beam('rubber', a, b, 0.022, 0.016, axisAt(cen), 0.004, 0.004);
    }
  };
  const strut = (a, b, w = 0.058, h = 0.07) => {
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const up = axisAt(mid);
    const f = kit.beam('frame', a, b, w, h, up, 0.008, h / 2 - 0.014);
    // Inner pressure strip and inset seal run the length of the extrusion.
    const start = a.clone().lerp(b, 0.021), end = b.clone().lerp(a, 0.021);
    const flange = f.xa.clone().multiplyScalar(w * 0.31);
    const lip = f.ya.clone().multiplyScalar(h - 0.018);
    kit.beam('trim', start.clone().add(flange).add(lip), end.clone().add(flange).add(lip), 0.012, 0.009, up, 0.002);
    flange.multiplyScalar(-1);
    kit.beam('rubber', start.add(flange).add(lip), end.add(flange).add(lip), 0.014, 0.010, up, 0.002);
    // Recessed fasteners are dull at the centre and catch light on their shoulders.
    const n = Math.floor(f.len / 0.19);
    for (let i = 1; i < n; i++) {
      const p = a.clone().lerp(b, i / n).addScaledVector(f.ya, h - 0.012);
      const m = new THREE.Matrix4().makeBasis(f.xa, f.ya, f.dir).setPosition(p);
      kit.push('steel', new THREE.CylinderGeometry(0.0065, 0.0075, 0.006, 6), m);
    }
  };
  const node = (p) => {
    const up = axisAt(p).normalize(), q = p.clone().addScaledVector(up, 0.044);
    kit.box('frame', 0.103, 0.065, 0.108, q.x, q.y, q.z, 0, 0, Math.atan2(-up.x, up.y), 0.014);
  };

  // Few, heavy members: two full hoops behind the pilot's shoulders, then long unbroken side glass running forward
  // to splayed pillars supporting a continuous overhead light. The side panes crease without a frame.
  const HV = 0.121, HH = 0.113;
  for (const s of [1, -1]) {
    for (let i = 0; i < 3; i++) {
      const A = RINGS[i], B = RINGS[i + 1], open = i >= 1;
      pane([P(A, 'a', s), P(B, 'a', s), P(B, 'b', s), P(A, 'b', s)], !open);
      // The diagonal from the shoulder to the chine must be an actual
      // triangle edge or the bent quad can pass through its brace.
      pane([P(A, 'c', s), P(A, 'b', s), P(B, 'b', s), P(B, 'c', s)], !open);
      strut(P(A, 'a', s), P(B, 'a', s), 0.056, 0.05); strut(P(A, 'c', s), P(B, 'c', s), 0.062, 0.052);
      if (!open) strut(P(A, 'b', s), P(B, 'b', s));
    }
    const R3 = RINGS[3], lo = v3(NOSE.lo[0] * s, NOSE.lo[1], NOSE.z), hi = v3(NOSE.hi[0] * s, NOSE.hi[1], NOSE.brow);
    // Chine from the shoulder to the prow.
    for (const [a,b] of [[P(RINGS[1],'b',s),P(RINGS[2],'b',s)],
      [P(RINGS[2],'b',s),P(R3,'b',s)], [P(R3,'b',s),lo]]) {
      strut(a,b,0.024,0.027);
    }
    strut(P(RINGS[1],'c',s),P(RINGS[2],'b',s),0.051,0.049);
    for (let i=0;i<3;i++) {
      const a=P(RINGS[i],'a',s), b=P(RINGS[i+1],'a',s);
      kit.beam('hull',a,b,0.154,0.085,v3(s,0,0),0.014);
      kit.beam('hullDark',a.clone().add(v3(0,-0.11,0)),b.clone().add(v3(0,-0.11,0)),0.064,0.10,v3(s,0,0),0.01);
    }
    // quarter panes between the last ring and the pillar
    // Follow the chine all the way to the lower windshield corner.
    pane([P(R3, 'a', s), lo, P(R3, 'b', s)], false);
    pane([P(R3, 'b', s), lo, hi], false);
    pane([P(R3, 'b', s), hi, P(R3, 'c', s)], false);
    // A low sill joins the nose and side glass, leaving the upper quarters open.
    const sill = [P(RINGS[1], 'a', s), P(RINGS[2], 'a', s), P(R3, 'a', s), lo];
    for (let i = 0; i < sill.length - 1; i++) {
      const inward = v3(-s*0.033, -0.030, 0.007);
      kit.beam('panel', sill[i].clone().add(inward), sill[i+1].clone().add(inward),
        0.044, 0.054, v3(-s*0.71, 0.70, 0), 0.006);
    }
    strut(P(R3, 'a', s), lo, 0.056, 0.05); strut(P(R3, 'c', s), hi, 0.062, 0.052);
    strut(lo, hi, 0.037, 0.038);
    // Inner flange of the windscreen post: the seal sits between it and the pane.
    const upper = hi.clone().lerp(lo, 0.026).add(v3(-s*0.019, 0, 0.022));
    const lower = lo.clone().lerp(hi, 0.026).add(v3(-s*0.019, 0, 0.022));
    kit.beam('trim', lower, upper, 0.015, 0.014, v3(0, 0, 1), 0.003);
    for (const y of [0.13, 0.43, 0.74, 0.93]) {
      const fastener = lower.clone().lerp(upper, y).add(v3(0, 0, 0.008));
      kit.cyl('steel', 0.0043, 0.0053, 0.004, fastener.x, fastener.y, fastener.z, Math.PI/2, 0, 0, 8);
    }                                                   // the windscreen pillar
    // A pressed-metal cheek closes the lower bay and carries the floor and controls.
    const lowerFace = [RINGS[2], R3].map(r => P(r, 'ch', s));
    kit.poly('hull', [P(RINGS[2], 'a', s), P(R3, 'a', s), lowerFace[1], lowerFace[0]],
      v3(s*5, 0.16, -1.9));
    kit.poly('panel', [P(RINGS[2], 'a', s), P(R3, 'a', s), lowerFace[1], lowerFace[0]]
      .map(p => p.clone().add(v3(-s*0.009, 0, 0))), v3(0, 0.19, -1.9));
    for (const r of [RINGS[0], RINGS[1]]) { strut(P(r, 'a', s), P(r, 'b', s), HV, HH); strut(P(r, 'b', s), P(r, 'c', s), HV, HH); for (const key of ['a', 'b', 'c']) node(P(r, key, s)); }
    node(hi); node(lo); node(P(R3, 'c', s)); node(P(R3, 'a', s));
  }
  // The roof shares every rail vertex with the side panes. One continuous
  // UV field and shared roof normals keep intermediate stations frameless.
  const browL = v3(-NOSE.hi[0], NOSE.hi[1], NOSE.brow);
  const browR = v3(NOSE.hi[0], NOSE.hi[1], NOSE.brow);
  const roof = RINGS.slice(1).map(r => [P(r,'c',-1),P(r,'c',1)]);
  roof.push([browL,browR]);
  for (let i=1;i<roof.length;i++) {
    const [l,r] = roof[i-1], [nextL,nextR] = roof[i];
    const pts = [l,r,nextR,nextL];
    const uvs = pts.map(p => [p.x<0 ? 0 : 1,(p.z-roof[0][0].z)/(NOSE.brow-roof[0][0].z)]);
    glassPts.push({ pts, uvs, roofPane:true });
  }
  pane([v3(-NOSE.lo[0], NOSE.lo[1], NOSE.z), v3(NOSE.lo[0], NOSE.lo[1], NOSE.z), browR, browL], false);
  for (const r of [RINGS[0], RINGS[1]]) strut(P(r, 'c', -1), P(r, 'c', 1), 0.135, 0.092);
  strut(browL, browR, 0.042, 0.038);
  kit.beam('trim', browL.clone().add(v3(0.017, -0.027, 0.036)),
    browR.clone().add(v3(-0.017, -0.027, 0.036)), 0.015, 0.011, v3(0, 0, 1), 0.003);
  strut(v3(-NOSE.lo[0], NOSE.lo[1], NOSE.z), v3(NOSE.lo[0], NOSE.lo[1], NOSE.z), 0.10, 0.085);
  // Captive latches and compression plates on the windscreen header.
  for (const s of [-1,1]) {
    kit.box('frame',0.156,0.064,0.055,s*0.389,2.085,-1.815,0,0,0,0.009);
    kit.box('trim',0.122,0.026,0.016,s*0.389,2.077,-1.778,0,0,0,0.004);
    for (const dx of [-0.047,0.047])
      kit.cyl('steel',0.009,0.011,0.01,s*0.389+dx,2.078,-1.766,Math.PI/2,0,0,6);
  }
  // sensor boss under the windscreen
  kit.cyl('hullDark', 0.05, 0.07, 0.12, 0, NOSE.lo[1] - 0.12, NOSE.z - 0.03, Math.PI / 2, 0, 0, 12);
  kit.cyl('exhaust', 0.036, 0.036, 0.02, 0, NOSE.lo[1] - 0.12, NOSE.z - 0.095, Math.PI / 2, 0, 0, 12);
  // solid roof between the first two hoops
  kit.poly('hull', [P(RINGS[0], 'c', -1), P(RINGS[0], 'c', 1), P(RINGS[1], 'c', 1), P(RINGS[1], 'c', -1)], v3(0, 9, 0));
  kit.poly('quilt', [P(RINGS[0], 'c', -1).add(v3(0, -0.02, 0)), P(RINGS[0], 'c', 1).add(v3(0, -0.02, 0)), P(RINGS[1], 'c', 1).add(v3(0, -0.02, 0)), P(RINGS[1], 'c', -1).add(v3(0, -0.02, 0))], v3(0, -9, 0));

  // ---------------------------------------------------------------- lower hull shell, liner, floor
  const shell = (off, mk, inward) => {
    const rings = RINGS.map((r) => [P(r, 'a', 1), P(r, 'ch', 1), P(r, 'k', 1), P(r, 'k', -1), P(r, 'ch', -1), P(r, 'a', -1)].map((p) => p.multiply(v3(off, 1, 1)).add(v3(0, inward ? 0.02 : 0, 0))));
    rings.push([v3(NOSE.lo[0], NOSE.lo[1], NOSE.z), v3(NOSE.lo[0], NOSE.lo[1] - 0.02, NOSE.z), v3(NOSE.k[0], NOSE.k[1], NOSE.z), v3(-NOSE.k[0], NOSE.k[1], NOSE.z), v3(-NOSE.lo[0], NOSE.lo[1] - 0.02, NOSE.z), v3(-NOSE.lo[0], NOSE.lo[1], NOSE.z)]);
    // leave the chin window open: build the a-ch strip only for the first two bays
    for (let i = 0; i < rings.length - 1; i++) {
      const A = rings[i], B = rings[i + 1];
      const cen = v3(0, 0.6, (A[0].z + B[0].z) / 2);
      for (let k = 0; k < 5; k++) {
        if (i === 2 && (k === 0 || k === 4)) continue;
        kit.poly(mk, [A[k], A[k + 1], B[k + 1], B[k]], cen, !inward);
      }
    }
    kit.poly(mk, [rings[4][1], rings[4][2], rings[4][3], rings[4][4]], v3(0, 0.3, inward ? 0 : -9));
  };
  shell(1.0, 'hull', false);
  // cabin liner (inside faces) for the two rear bays
  for (const s of [1, -1]) for (let i = 0; i < 2; i++) {
    const A = RINGS[i], B = RINGS[i + 1];
    const fa = v3(A.fl * s, 0, A.z), fb = v3(B.fl * s, 0, B.z);
    const ma = v3(A.a[0] * s * 0.965, A.a[1] * 0.58, A.z), mb = v3(B.a[0] * s * 0.965, B.a[1] * 0.58, B.z);
    const ta = v3(A.a[0] * s * 0.965, A.a[1] - 0.02, A.z), tb = v3(B.a[0] * s * 0.965, B.a[1] - 0.02, B.z);
    kit.poly('panel', [fa, fb, mb, ma], v3(0, 0.5, (A.z + B.z) / 2));
    kit.poly('quilt', [ma, mb, tb, ta], v3(0, 0.5, (A.z + B.z) / 2));
    kit.beam('frame', ma.clone().add(v3(-s * 0.012, 0, 0)), mb.clone().add(v3(-s * 0.012, 0, 0)), 0.03, 0.02, v3(-s, 0, 0));
  }
  // third bay: metal foot-well side under the chin glass
  for (const s of [1, -1]) kit.poly('panel', [v3(RINGS[2].fl * s, 0, RINGS[2].z), v3(RINGS[3].fl * s, 0.13, RINGS[3].z), P(RINGS[3], 'ch', s), P(RINGS[2], 'ch', s)], v3(0, 0.6, -2.2));
  // floor
  for (let i = 0; i < 2; i++) { const A = RINGS[i], B = RINGS[i + 1]; kit.poly('floor', [v3(-A.fl, 0, A.z), v3(A.fl, 0, A.z), v3(B.fl, 0, B.z), v3(-B.fl, 0, B.z)], v3(0, 9, 0)); }
  kit.poly('floor', [v3(-RINGS[2].fl, 0, RINGS[2].z), v3(RINGS[2].fl, 0, RINGS[2].z), v3(RINGS[3].fl, 0.13, RINGS[3].z), v3(-RINGS[3].fl, 0.13, RINGS[3].z)], v3(0, 9, 0));
  kit.poly('panel', [v3(-RINGS[3].fl, 0.13, RINGS[3].z), v3(RINGS[3].fl, 0.13, RINGS[3].z), v3(NOSE.lo[0], NOSE.lo[1], NOSE.z + 0.01), v3(-NOSE.lo[0], NOSE.lo[1], NOSE.z + 0.01)], v3(0, 9, 0));
  // The foot wells are strapped into recessed channels on either side of the keel.
  for (const s of [-1, 1]) {
    kit.box('mat', 0.26, 0.015, 1.13, s*0.27, 0.011, -0.79, 0, 0, 0, 0.006);
    kit.beam('trim', v3(s*0.45, 0.026, -1.40), v3(s*0.45, 0.026, -0.16), 0.022, 0.014, v3(0, 1, 0), 0.002);
    kit.beam('panel', v3(s*0.105, 0.037, -1.59), v3(s*0.105, 0.037, -0.15), 0.023, 0.027, v3(0, 1, 0), 0.003);
    for (let i = 0; i < 5; i++) {
      const z = -0.29 - i*0.22;
      kit.cyl('steel', 0.006, 0.008, 0.004, s*0.453, 0.041, z, 0, 0, 0, 8);
    }
    for (let i = 0; i < 12; i++) {
      kit.box('rubber', 0.216, 0.009, 0.010, s*0.28, 0.023, -0.27 - i*0.057, 0, 0, 0, 0.003);
    }
    const z = -1.34;
    kit.box('frame', 0.25, 0.022, 0.16, s*0.275, 0.046, z, 0.10, 0, 0, 0.007);
    kit.box('trim', 0.195, 0.007, 0.025, s*0.275, 0.059, z + 0.055, 0.10, 0, 0, 0.002);
    // Layered heel tray, captive bolts, and the pedal linkage under its cover.
    kit.box('frame', 0.202, 0.040, 0.341, s*0.217, 0.044, -1.31, 0.11, 0, 0, 0.011);
    kit.box('panel', 0.174, 0.014, 0.281, s*0.217, 0.069, -1.30, 0.11, 0, 0, 0.008);
    for (const dx of [-0.072, 0.072]) {
      const x = s*0.217 + dx;
      kit.beam('trim', v3(x, 0.081, -1.43), v3(x, 0.095, -1.18), 0.011, 0.009, v3(0, 1, 0), 0.003);
      for (const z of [-1.42, -1.20]) kit.cyl('steel', 0.006, 0.007, 0.007, x, 0.091, z, 0, 0, 0, 8);
    }
    kit.tube('steel', [v3(s*0.125, 0.085, -1.2), v3(s*0.126, 0.087, -1.40),
      v3(s*0.146, 0.127, -1.56), v3(s*0.170, 0.154, -1.63)], 0.010, 8, 18);
  }

  // ---------------------------------------------------------------- rear bulkhead
  {
    const z = 0.98, r = RINGS[0];
    const pts = [v3(-r.fl, 0, z), v3(r.fl, 0, z), v3(r.a[0], r.a[1], z), v3(r.b[0], r.b[1], z), v3(r.c[0], r.c[1], z), v3(-r.c[0], r.c[1], z), v3(-r.b[0], r.b[1], z), v3(-r.a[0], r.a[1], z)];
    const cen = v3(0, 1.0, z);
    for (let i = 0; i < pts.length; i++) kit.poly('quilt', [cen, pts[i], pts[(i + 1) % pts.length]], v3(0, 1, -5));
    // hatch with a porthole, frames, lever
    for (const [x1, y1, x2, y2] of [[-0.36, 0.08, -0.36, 1.72], [0.36, 0.08, 0.36, 1.72], [-0.36, 1.72, 0.36, 1.72], [-0.36, 0.08, 0.36, 0.08]]) kit.beam('frame', v3(x1, y1, z - 0.03), v3(x2, y2, z - 0.03), 0.06, 0.05, v3(0, 0, -1));
    kit.box('panel', 0.66, 1.58, 0.03, 0, 0.9, z - 0.02);
    kit.torus('steel', 0.13, 0.022, 0, 1.38, z - 0.045);
    kit.cyl('exhaust', 0.125, 0.125, 0.01, 0, 1.38, z - 0.04, Math.PI / 2, 0, 0, 20);
    for (let i = 0; i < 8; i++) kit.cyl('steel', 0.008, 0.008, 0.012, Math.cos(i * 0.785) * 0.13, 1.38 + Math.sin(i * 0.785) * 0.13, z - 0.066, Math.PI / 2, 0, 0, 6);
    kit.box('steel', 0.035, 0.22, 0.03, 0.26, 0.95, z - 0.06, 0, 0, 0.35); kit.cyl('red', 0.022, 0.022, 0.09, 0.3, 1.05, z - 0.075, 0, 0, 0.35, 10);
    kit.decal('atlas', 0.16, 0.044, 0, 1.6, z - 0.037, atlas.placards.EMERGENCY, 0, Math.PI, 0);
    kit.decal('atlas', 0.12, 0.033, 0.26, 0.78, z - 0.037, atlas.placards.PULL, 0, Math.PI, 0);
    // extinguisher
    kit.cyl('red', 0.055, 0.055, 0.34, -0.72, 0.5, z - 0.09, 0, 0, 0, 16); kit.sph('red', 0.055, -0.72, 0.67, z - 0.09, 1, 0.7, 1); kit.cyl('steel', 0.018, 0.022, 0.06, -0.72, 0.73, z - 0.09);
    kit.box('black', 0.07, 0.02, 0.03, -0.72, 0.77, z - 0.1); kit.box('strap', 0.13, 0.03, 0.125, -0.72, 0.42, z - 0.085, 0, 0, 0, 0.004); kit.box('strap', 0.13, 0.03, 0.125, -0.72, 0.6, z - 0.085, 0, 0, 0, 0.004);
    // first aid box, canteens, folded jump seat
    kit.box('fabric', 0.3, 0.2, 0.1, 0.74, 1.2, z - 0.07, 0, 0, 0, 0.02); kit.box('red', 0.09, 0.03, 0.004, 0.74, 1.2, z - 0.122); kit.box('red', 0.03, 0.09, 0.004, 0.74, 1.2, z - 0.122);
    for (const x of [0.62, 0.8]) { kit.cyl('steel', 0.05, 0.05, 0.2, x, 0.56, z - 0.08, 0, 0, 0, 14); kit.cyl('black', 0.02, 0.022, 0.035, x, 0.68, z - 0.08); kit.box('strap', 0.12, 0.025, 0.12, x, 0.56, z - 0.08, 0, 0, 0, 0.004); }
    kit.box('fabric', 0.42, 0.42, 0.05, -0.72, 1.12, z - 0.06, 0.06, 0, 0, 0.02); kit.tube('steel', [v3(-0.94, 0.86, z - 0.05), v3(-0.94, 1.36, z - 0.08), v3(-0.5, 1.36, z - 0.08), v3(-0.5, 0.86, z - 0.05)], 0.012, 6, 24);
    // cable looms up to the roof
    for (const x of [-0.46, 0.46, 0.5]) kit.tube('rubber', [v3(x, 0.02, z - 0.05), v3(x + 0.02, 0.9, z - 0.06), v3(x, 1.7, z - 0.06), v3(x * 0.8, 1.86, z - 0.3)], 0.011, 6, 24);
  }

  // ---------------------------------------------------------------- pilot seat
  {
    kit.box('steel', 0.05, 0.03, 0.9, -0.2, 0.025, 0.1); kit.box('steel', 0.05, 0.03, 0.9, 0.2, 0.025, 0.1);          // rails
    for (const s of [-1, 1]) { kit.tube('steel', [v3(s * 0.2, 0.04, -0.2), v3(s * 0.22, 0.3, -0.14), v3(s * 0.22, 0.36, 0.3), v3(s * 0.2, 0.04, 0.4)], 0.016, 6, 20); }
    kit.box('panel', 0.5, 0.05, 0.5, 0, 0.36, 0.08, 0.04);
    kit.box('leather', 0.48, 0.1, 0.48, 0, 0.43, 0.07, 0.05, 0, 0, 0.035);
    kit.box('panel', 0.5, 0.78, 0.04, 0, 0.86, 0.42, 0.2);
    kit.box('leather', 0.44, 0.34, 0.09, 0, 0.66, 0.335, 0.2, 0, 0, 0.035); kit.box('leather', 0.44, 0.32, 0.085, 0, 0.99, 0.40, 0.2, 0, 0, 0.035);
    for (const s of [-1, 1]) kit.box('leather', 0.07, 0.66, 0.12, s * 0.24, 0.84, 0.35, 0.2, -s * 0.3, 0, 0.03);
    kit.box('leatherB', 0.26, 0.17, 0.09, 0, 1.3, 0.47, 0.12, 0, 0, 0.035);
    kit.box('steel', 0.03, 0.12, 0.02, -0.07, 1.17, 0.47, 0.15); kit.box('steel', 0.03, 0.12, 0.02, 0.07, 1.17, 0.47, 0.15);
    // harness: straps over the shoulders, buckles resting on the cushion
    for (const s of [-1, 1]) {
      kit.box('strap', 0.045, 0.6, 0.006, s * 0.13, 0.9, 0.325, 0.2, 0, 0, 0.002);
      kit.box('strap', 0.045, 0.006, 0.26, s * 0.16, 0.487, 0.02, 0.05, s * 0.25, 0, 0.002);
      kit.box('steel', 0.055, 0.012, 0.05, s * 0.13, 0.492, -0.1, 0.05, s * 0.25, 0);
    }
    kit.cyl('steel', 0.035, 0.035, 0.014, 0, 0.495, -0.12, 0.05, 0, 0, 14);
  }

  // Raised maintenance cover, inset defroster and clamped feed pipes on
  // the sloping deck visible between the gauges and the forward sill.
  kit.with(M(0,0.126,-2.53,0.13,0,0), () => {
    kit.box('frame',0.46,0.048,0.71,0,0.025,0,0,0,0,0.017);
    kit.box('trim',0.388,0.013,0.49,0,0.051,0.031,0,0,0,0.006);
    kit.box('black',0.344,0.014,0.424,0,0.061,0.026,0,0,0,0.006);
    for(let j=0;j<7;j++) kit.box('panel',0.319,0.025,0.03,0,0.074,j*0.055-0.14,0.48,0,0,0.004);
    for(const s of [-1,1]){
      kit.tube('trim',[v3(s*0.22,0.01,-0.43),v3(s*0.264,0.045,-0.29),
        v3(s*0.277,0.054,0.34),v3(s*0.2,0.017,0.49)],0.019,8,12);
      for(const z of [-0.17,0.245]){
        kit.box('steel',0.123,0.021,0.035,s*0.252,0.076,z,0,0,0,0.005);
        kit.cyl('brass',0.011,0.012,0.012,s*0.21,0.09,z,0,0,0,6);
      }
    }
  });

  // ---------------------------------------------------------------- instrument binnacle
  const panelM = M(0, INSTRUMENT.y, INSTRUMENT.z, -0.15, 0, 0)
    .multiply(new THREE.Matrix4().makeScale(INSTRUMENT.scale, INSTRUMENT.scale, INSTRUMENT.scale));
  const panel = new THREE.Group(); panel.applyMatrix4(panelM); body.add(panel);
  const needles = {}; let ball, mfdMesh;
  const dyn = [];   // dynamic meshes added to `panel`
  kit.with(panelM, () => {
    kit.box('panel', 0.62, 0.35, 0.18, 0, -0.005, -0.01, 0, 0, 0, 0.021);
    for (const [x, width, depth] of [[-0.192, 0.181, 0.026], [0, 0.178, 0.017], [0.192, 0.181, 0.029]]) {
      kit.box('black', width, 0.295, depth, x, 0, 0.070, 0, 0, 0, 0.005);
    }
    kit.box('trim', 0.51, 0.007, 0.012, 0, -0.149, 0.088, 0, 0, 0, 0.002);
    for (const x of [-0.31, 0.31]) {
      kit.box('frame', 0.027, 0.15, 0.116, x, -0.025, -0.044, 0, 0, 0, 0.009);
      kit.cyl('steel', 0.011, 0.012, 0.009, x*1.05, -0.054, -0.022, 0, 0, Math.PI / 2, 10);
    }
    // Riveted cheek plates and the wiring harness underneath the gauge tray.
    for (const side of [-1,1]) {
      kit.box('panel',0.038,0.19,0.14,side*0.283,-0.192,-0.014,0.22,0,0,0.007);
      kit.cyl('steel',0.018,0.018,0.012,side*0.283,-0.218,0.064,Math.PI/2,0,0,8);
      kit.tube('rubber',[v3(side*0.245,-0.153,0.015),v3(side*0.229,-0.256,0.047),
        v3(side*0.161,-0.310,0.024),v3(side*0.122,-0.385,-0.052)],0.013,8,20);
    }
    // Recessed placard and fasteners on the master caution hood.
    kit.with(M(0,0.175,0.045,0.1,0,0), () => {
      kit.box('frame',0.176,0.008,0.1,0,0.02,0.004,0,0,0,0.003);
      kit.decal('atlas',0.125,0.033,0,0.025,0.004,atlas.placards.EMERGENCY,-Math.PI/2,0,0);
      for (const s of [-1,1]) {
        kit.box('trim',0.018,0.011,0.259,s*0.279,0.019,0,0,0,0,0.004);
        for (const z of [-0.101,0.101])
          kit.cyl('steel',0.011,0.012,0.009,s*0.279,0.027,z,0,0,0,6);
      }
    });
    // A rolled lip, binding and tied-down duct behind the instrument hood.
    kit.box('leatherB', 0.64, 0.032, 0.29, 0, 0.175, 0.045, 0.10, 0, 0, 0.014);
    kit.tube('rubber', [v3(-0.313, 0.154, 0.172), v3(-0.286, 0.172, 0.193),
      v3(0, 0.176, 0.198), v3(0.286, 0.172, 0.193), v3(0.313, 0.154, 0.172)], 0.008, 8, 24);
    for (const side of [-1, 1]) {
      kit.tube('rubber', [v3(side*0.28, 0.127, -0.065), v3(side*0.36, 0.103, -0.120),
        v3(side*0.49, 0.02, -0.220), v3(side*0.53, -0.23, -0.286)], 0.017, 8, 20);
      kit.box('steel', 0.059, 0.014, 0.026, side*0.475, 0.040, -0.202, -0.35, side*0.32, 0, 0.003);
    }
    kit.box('leatherB', 0.028, 0.2, 0.2, -0.312, 0.08, 0.07, 0, 0, 0.05, 0.012); kit.box('leatherB', 0.028, 0.2, 0.2, 0.312, 0.08, 0.07, 0, 0, -0.05, 0.012);
    for (const [x, y] of [[-0.275, 0.14], [0.275, 0.14], [-0.275, -0.14], [0.275, -0.14], [0, 0.142], [0, -0.142]]) kit.cyl('steel', 0.006, 0.006, 0.006, x, y, 0.086, Math.PI / 2, 0, 0, 6);
    const gauge = (key, u, v, r) => {
      kit.box('panel', r * 2.3, r * 2.3, 0.006, u, v, 0.086, 0, 0, 0, 0.003);
      kit.torus('black', r * 1.02, r * 0.13, u, v, 0.094);
      kit.torus('brass', r*1.04, r*0.042, u, v, 0.094+r*0.12);
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) kit.cyl('steel', r * 0.07, r * 0.07, 0.004, u + sx * r * 0.98, v + sy * r * 0.98, 0.0905, Math.PI / 2, 0, 0, 6);
      const rc = atlas.rects[key];
      const g = new THREE.CircleGeometry(r * 0.97, 40); const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, rc[0] + (uv.getX(i) - 0.5) * 2 * rc[2], rc[1] + (uv.getY(i) - 0.5) * 2 * rc[2]);
      kit.keep.add('atlas'); kit.push('atlas', g, M(u, v, 0.0895));
      const nd = new THREE.Group(); nd.position.set(u, v, 0.0925);
      const ng = new THREE.BoxGeometry(r * 0.95, r * 0.05, 0.0015); ng.translate(r * 0.33, 0, 0);
      nd.add(new THREE.Mesh(ng, needleMat)); const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.12, r * 0.12, 0.004, 12).rotateX(Math.PI / 2), mats.black); nd.add(cap);
      panel.add(nd); needles[key] = nd;
      const gl = new THREE.Mesh(new THREE.CircleGeometry(r * 0.97, 24), dialGlass); gl.position.set(u, v, 0.099); gl.renderOrder = 3; panel.add(gl);
    };
    const needleMat = new THREE.MeshStandardMaterial({ color: 0xf2e7cd, emissive: 0xff9a3c, emissiveIntensity: 0.5, roughness: 0.5 });
    gauge('ias', -0.193, 0.082, 0.057);
    gauge('alt', 0.193, 0.082, 0.057);
    gauge('vsi', -0.242, -0.011, 0.024);
    gauge('beat', -0.156, -0.011, 0.024);
    gauge('agl', 0.151, -0.011, 0.024);
    gauge('pwr', 0.238, -0.011, 0.024);
    // attitude ball
    kit.torus('black', 0.056, 0.008, 0, 0.062, 0.094); kit.box('panel', 0.128, 0.128, 0.006, 0, 0.062, 0.086, 0, 0, 0, 0.003);
    const bg = new THREE.SphereGeometry(0.052, 40, 24); const buv = bg.attributes.uv, rb = atlas.rects.ball;
    for (let i = 0; i < buv.count; i++) buv.setXY(i, rb[0] + buv.getX(i) * rb[2], rb[1] + buv.getY(i) * rb[3]);
    ball = new THREE.Mesh(bg, mats.atlas); const ballHold = new THREE.Group(); ballHold.position.set(0, 0.062, 0.064); ballHold.add(ball); panel.add(ballHold);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.004, 0.002), new THREE.MeshStandardMaterial({ color: 0xd98a1c, emissive: 0xd9701c, emissiveIntensity: 0.9 })); wing.position.set(0, 0.062, 0.117); panel.add(wing);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.0535, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), dialGlass); dome.position.set(0, 0.062, 0.066); dome.renderOrder = 3; panel.add(dome);
    // display
    kit.box('panel', 0.19, 0.115, 0.012, 0, -0.078, 0.084, 0, 0, 0, 0.004);
    mfdMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.168, 0.094), new THREE.MeshBasicMaterial({ map: mfd.tex, color: new THREE.Color(1.5, 1.5, 1.5) })); mfdMesh.position.set(0, -0.078, 0.0908); panel.add(mfdMesh);
    const mfdGlass = dialGlass.clone(); mfdGlass.envMapIntensity = 0.12; mfdGlass.opacity = Math.min(dialGlass.opacity, 0.12);
    const mg = new THREE.Mesh(new THREE.PlaneGeometry(0.168, 0.094), mfdGlass); mg.position.set(0, -0.078, 0.092); mg.renderOrder = 3; panel.add(mg);
    for (let i = 0; i < 5; i++) { kit.box('black', 0.014, 0.012, 0.006, -0.064 + i * 0.032, -0.136, 0.088, 0, 0, 0, 0.002); }
    // lit button matrices
    const lamps = ['lampOff', 'lampR', 'lampOff', 'lampR', 'lampOff', 'lampOff',
      'lampOff', 'lampOff', 'lampOff', 'lampA', 'lampOff', 'lampOff'];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
      const x = -0.262 + i * 0.03, y = -0.05 - j * 0.03;
      kit.box('black', 0.027, 0.027, 0.008, x, y, 0.087, 0, 0, 0, 0.003);
      kit.box(lamps[(i * 3 + j) % 12], 0.019, 0.019, 0.006, x, y, 0.092, 0, 0, 0, 0.003);
    }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
      const x = 0.172 + i * 0.03, y = -0.05 - j * 0.03;
      kit.box('black', 0.027, 0.027, 0.008, x, y, 0.087, 0, 0, 0, 0.003);
      kit.box(['lampOff', 'lampOff', 'lampG', 'lampOff', 'lampOff', 'lampOff', 'lampA', 'lampOff'][i * 2 + j], 0.019, 0.019, 0.006, x, y, 0.092, 0, 0, 0, 0.003);
    }
    // toggles under the right matrix
    for (let i = 0; i < 5; i++) {
      const x = 0.166 + i * 0.026;
      kit.cyl('steel', 0.007, 0.007, 0.006, x, -0.122, 0.087, Math.PI / 2, 0, 0, 8);
      kit.cyl('steel', 0.0028, 0.004, 0.022, x, -0.122 + (i % 2 ? 0.005 : -0.005), 0.098, Math.PI / 2 + (i % 2 ? -0.45 : 0.45), 0, 0, 6);
    }
    kit.decal('atlas', 0.05, 0.014, -0.217, -0.136, 0.0848, atlas.placards.MASTER); kit.decal('atlas', 0.05, 0.014, 0.218, -0.142, 0.0848, atlas.placards['WING LOCK']);
    kit.decal('atlas', 0.04, 0.011, -0.135, 0.004, 0.0848, atlas.placards.LIFT); kit.decal('atlas', 0.04, 0.011, 0.135, 0.004, 0.0848, atlas.placards.TRIM);
    // two rotary knobs
    for (const x of [-0.118, 0.118]) { kit.cyl('black', 0.014, 0.016, 0.018, x, -0.105, 0.094, Math.PI / 2, 0, 0, 14); kit.box('steel', 0.003, 0.012, 0.002, x, -0.099, 0.1035); }
  });
  // Stack the secondary banks beneath the main dials to clear the side glass. A gauge on each bank
  // reports wing sweep and brake load without a separate HUD.
  const bankNeedles = [];
  for (const side of [-1,1]) {
    const bank = panelM.clone().multiply(M(side*0.248,-0.323,0.041,-0.15,-side*0.29,0));
    kit.with(bank, () => {
      kit.box('frame',0.223,0.301,0.161,0,0,0,0,0,0,0.022);
      kit.box('panel',0.209,0.274,0.036,0,0,0.077,0,0,0,0.009);
      kit.box('black',0.177,0.123,0.012,0,0.048,0.096,0,0,0,0.005);
      kit.box('leatherB',0.218,0.022,0.21,0,0.142,0.018,0,0,0,0.009);
      for (const x of [-0.09,0.09]) for(const y of [-0.116,0.116])
        kit.cyl('steel',0.006,0.006,0.008,x,y,0.096,Math.PI/2,0,0,6);
      for(let j=0;j<11;j++){
        const t=(j-5)*0.36;
        kit.box(j>8?'red':'trim',0.003,j%2?0.009:0.016,0.003,
          Math.sin(t)*0.053,0.042+Math.cos(t)*0.053,0.104,0,0,-t);
      }
      kit.decal('atlas',0.082,0.018,0,-0.026,0.096,atlas.placards[side>0?'DAMPER':'WING LOCK']);
      for(let j=-1;j<=1;j++){
        const x=j*0.056;
        kit.cyl('steel',0.021,0.022,0.009,x,-0.078,0.1,Math.PI/2,0,0,12);
        kit.cyl(j===1&&side<0?'red':'black',0.015,0.019,0.029,x,-0.078,0.115,Math.PI/2,0,0,12);
        kit.box('trim',0.003,0.014,0.002,x,-0.073,0.13,0,0,j*0.49);
      }
      kit.tube('steel',[v3(side*0.095,-0.12,0.03),v3(side*0.13,-0.11,0.129),
        v3(side*0.13,0.10,0.129),v3(side*0.095,0.115,0.03)],0.009,8,18);
    });
    const hub = new THREE.Group(); hub.applyMatrix4(bank.clone().multiply(M(0,0.042,0.108))); body.add(hub);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.005,0.054,0.003).translate(0,0.019,0),mats.lampA);
    hub.add(hand); bankNeedles.push(hand);
  }
  // pedestal and knee panel
  kit.box('frame', 0.155, 0.60, 0.13, 0, 0.33, -1.34, -0.08, 0, 0, 0.014);
  kit.box('panel', 0.232, 0.029, 0.39, 0, 0.028, -1.27, 0, 0, 0, 0.007);
  kit.box('panel', 0.192, 0.325, 0.018, 0, 0.265, -1.21, 0.22, 0, 0, 0.008);
  for (const s of [-1, 1]) {
    kit.beam('trim', v3(s*0.085, 0.39, -1.24), v3(s*0.085, 0.12, -1.18), 0.01, 0.008, v3(0, 0, 1), 0.002);
  }
  kit.with(M(0, 0.47, -1.30, -0.82, 0, 0).multiply(new THREE.Matrix4().makeScale(0.67, 0.67, 0.67)), () => {
    kit.box('panel', 0.26, 0.24, 0.05, 0, 0, 0, 0, 0, 0, 0.01); kit.box('black', 0.24, 0.22, 0.006, 0, 0, 0.027);
    for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) {
      const x = -0.09 + i * 0.036, y = 0.06 - j * 0.05;
      kit.cyl('steel', 0.007, 0.007, 0.006, x, y, 0.031, Math.PI / 2, 0, 0, 8);
      kit.cyl('steel', 0.0028, 0.004, 0.024, x, y + ((i + j) % 3 ? 0.006 : -0.006), 0.043, Math.PI / 2 + ((i + j) % 3 ? -0.5 : 0.5), 0, 0, 6);
    }
    const pk = ['BATT', 'GEN 1', 'GEN 2', 'NAV', 'BEACON', 'HYD'];
    pk.forEach((t, i) => kit.decal('atlas', 0.032, 0.009, -0.09 + i * 0.036, 0.086, 0.0305, atlas.placards[t]));
    // guarded switch and trim wheel
    kit.box('red', 0.03, 0.05, 0.022, -0.085, -0.07, 0.04, 0.5, 0, 0, 0.004);
    kit.cyl('black', 0.045, 0.045, 0.016, 0.06, -0.065, 0.03, 0, 0, Math.PI / 2, 20);
    for (let i = 0; i < 16; i++) kit.box('steel', 0.017, 0.006, 0.004, 0.06, -0.065 + Math.sin(i * 0.3927) * 0.045, 0.03 + Math.cos(i * 0.3927) * 0.045, -i * 0.3927);
    kit.decal('atlas', 0.04, 0.011, -0.085, -0.03, 0.0305, atlas.placards.ARM); kit.decal('atlas', 0.04, 0.011, 0.0, -0.065, 0.0305, atlas.placards.DAMPER);
  });
  // conduit from binnacle down the pedestal
  for (const s of [-1, 1]) {
    kit.tube('rubber', [v3(s*0.10, 0.68, -1.45), v3(s*0.12, 0.55, -1.46),
      v3(s*0.11, 0.19, -1.41), v3(s*0.21, 0.04, -1.38)], 0.011, 7, 20);
  }

  // ---------------------------------------------------------------- side consoles
  for (const s of [-1, 1]) {
    const x = s * 0.601;
    kit.box('panel', 0.28, 0.228, 1.32, x, 0.114, -0.34, 0, 0, 0, 0.018);
    kit.box('black', 0.25, 0.008, 1.26, x, 0.232, -0.34);
    kit.box('leatherB', 0.27, 0.036, 0.33, x, 0.251, 0.17, 0, 0, 0, 0.015);
    kit.with(M(0, -0.367, 0.18), () => {
      // radio stack: knobs, a small window, toggles
      for (let i = 0; i < 3; i++) {
        const z = -0.25 - i * 0.2;
        kit.box('panel', 0.22, 0.012, 0.16, x, 0.612, z, 0, 0, 0, 0.004);
        kit.cyl('black', 0.016, 0.018, 0.022, x - 0.07, 0.628, z + 0.04, 0, 0, 0, 14); kit.cyl('black', 0.012, 0.014, 0.02, x + 0.07, 0.628, z + 0.04, 0, 0, 0, 12);
        kit.box(i === 1 ? 'lampA' : 'lampG', 0.07, 0.004, 0.022, x, 0.619, z + 0.04);
        for (let k = 0; k < 4; k++) { kit.cyl('steel', 0.0055, 0.0055, 0.005, x - 0.07 + k * 0.045, 0.62, z - 0.04, 0, 0, 0, 8); kit.cyl('steel', 0.0025, 0.0035, 0.02, x - 0.07 + k * 0.045, 0.631, z - 0.04 + (k % 2 ? 0.005 : -0.005), k % 2 ? 0.45 : -0.45, 0, 0, 6); }
        kit.decal('atlas', 0.05, 0.014, x, 0.6195, z - 0.068, atlas.placards[['COMM 1', 'COMM 2', 'NAV', 'VENT', 'HEAT', 'CABIN'][i + (s > 0 ? 3 : 0)]], -Math.PI / 2, 0, s > 0 ? 0 : 0);
      }
      for (let i = 0; i < 8; i++) kit.cyl('steel', 0.005, 0.005, 0.004, x + s * -0.13, 0.61, -1.12 + i * 0.18, 0, 0, 0, 6);
    });
    // kick strip and conduit along the console foot
    kit.tube('rubber', [v3(x - s * 0.17, 0.03, 0.3), v3(x - s * 0.17, 0.035, -0.6), v3(x - s * 0.15, 0.03, -1.15), v3(s * 0.5, 0.03, -1.5)], 0.013, 6, 24);
    // Grab handle on the door.
    const h0 = P(RINGS[0], 'b', s).lerp(P(RINGS[1], 'b', s), 0.3), h1 = P(RINGS[0], 'b', s).lerp(P(RINGS[1], 'b', s), 0.7);
    kit.tube('steel', [h0.clone().add(v3(-s * 0.05, -0.04, 0)), h0.clone().add(v3(-s * 0.11, -0.08, -0.03)), h1.clone().add(v3(-s * 0.11, -0.08, 0.03)), h1.clone().add(v3(-s * 0.05, -0.04, 0))], 0.011, 6, 20);
    // door latch on the sill
    kit.box('steel', 0.03, 0.03, 0.16, s * 0.99, 0.403, 0.2); kit.box('red', 0.035, 0.035, 0.06, s * 0.993, 0.417, 0.3, 0, 0, 0, 0.008);
  }
  // Stow the checklist and handset beside the seat, below the window.
  kit.decal('atlas', 0.141, 0.194, 0.61, 0.237, -0.71, atlas.rects.sheet, -Math.PI / 2, 0, -0.12);
  kit.box('black', 0.049, 0.032, 0.16, -0.61, 0.253, -0.73, 0, 0.12, 0, 0.010);

  // ---------------------------------------------------------------- overhead panel
  kit.with(M(0, 1.845, 0.22, 0.03, 0, 0), () => {
    kit.box('panel', 0.86, 0.06, 1.05, 0, 0, 0, 0, 0, 0, 0.015); kit.box('black', 0.82, 0.006, 1.0, 0, -0.032, 0);
    for (let r = 0; r < 4; r++) for (let i = 0; i < 9; i++) {
      const x = -0.32 + i * 0.08, z = -0.4 + r * 0.17;
      if (r < 2) { kit.cyl('steel', 0.007, 0.007, 0.006, x, -0.036, z, 0, 0, 0, 8); kit.cyl('steel', 0.003, 0.004, 0.024, x, -0.048, z + ((i + r) % 2 ? 0.006 : -0.006), (i + r) % 2 ? -0.45 : 0.45, 0, 0, 6); }
      else { kit.cyl('black', 0.011, 0.011, 0.014, x, -0.04, z, 0, 0, 0, 10); kit.cyl((i * 7 + r) % 11 === 0 ? 'lampA' : 'steel', 0.005, 0.005, 0.004, x, -0.049, z, 0, 0, 0, 8); }
    }
    const names = ['PWR A', 'PWR B', 'FUEL', 'DUST FILTER', 'COOLANT', 'IGNITION', 'SEAL', 'GEAR', 'TEST'];
    names.forEach((t, i) => kit.decal('atlas', 0.06, 0.016, -0.32 + i * 0.08, -0.0355, -0.31, atlas.placards[t], Math.PI / 2, 0, Math.PI));
    kit.cyl('black', 0.05, 0.05, 0.02, -0.3, -0.04, 0.36, 0, 0, 0, 20); kit.cyl('lampOff', 0.04, 0.04, 0.006, -0.3, -0.052, 0.36, 0, 0, 0, 20);
    kit.cyl('black', 0.05, 0.05, 0.02, 0.3, -0.04, 0.36, 0, 0, 0, 20); kit.cyl('lampOff', 0.04, 0.04, 0.006, 0.3, -0.052, 0.36, 0, 0, 0, 20);
    kit.box('red', 0.05, 0.03, 0.12, 0, -0.045, 0.36, 0, 0, 0, 0.01); kit.decal('atlas', 0.09, 0.025, 0, -0.0355, 0.28, atlas.placards.RELEASE, Math.PI / 2, 0, Math.PI);
  });
  // standby compass clamped to the new brow
  kit.box('black', 0.101, 0.034, 0.056, 0, NOSE.hi[1] - 0.045, NOSE.brow + 0.028, 0, 0, 0, 0.009);

  // ---------------------------------------------------------------- pedals (static frames) and controls (dynamic)
  const pedals = [];
  for (const s of [-1, 1]) {
    kit.box('steel', 0.03, 0.03, 0.3, s * 0.2, 0.03, -1.55);
    const pg = new THREE.Group(); pg.position.set(s * 0.218, 0.067, -1.57);
    const shoe = new THREE.Shape();
    shoe.moveTo(-0.064, -0.076);
    for (const [x, y] of [[0.027,-0.081],[0.062,-0.045],[0.060,0.062],[0.036,0.085],[-0.045,0.085],[-0.070,0.056]]) shoe.lineTo(x, y);
    shoe.closePath();
    const plate = new THREE.ExtrudeGeometry(shoe, { depth: 0.016, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.004, bevelSegments: 2 });
    boxUV(plate, 0.23);
    const treadPlate = new THREE.Mesh(plate, mats.trim);
    treadPlate.position.set(0, 0.24, 0.011);
    treadPlate.rotation.x = -0.39;
    pg.add(treadPlate);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.26, 0.02), mats.steel); arm.position.y = 0.13; pg.add(arm);
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.097, 0.119, 0.006), mats.rubber);
    pad.position.set(0, 0.24, 0.032);
    pad.rotation.x = -0.39;
    pg.add(pad);
    arm.geometry = arm.geometry.toNonIndexed();
    boxUV(arm.geometry, 0.24);
    for (let i = 0; i < 5; i++) {
      const tread = new THREE.Mesh(new THREE.BoxGeometry(0.101, 0.006, 0.004), mats.trim);
      tread.position.set(0, 0.195 + i * 0.022, 0.038 - (i - 2) * 0.0090);
      tread.rotation.x = pad.rotation.x;
      pg.add(tread);
    }
    pg.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    body.add(pg); pedals.push(pg);
  }
  // control levers: a stout arm rising beside each knee, carrying a thick horizontal grip turned in toward the centre
  const mkStick = (x, grip) => {
    const sx = Math.sign(x);
    const pivotZ = -1.21;
    kit.box('panel', 0.146, 0.055, 0.206, x, 0.04, pivotZ, 0, 0, 0, 0.015);
    kit.box('frame', 0.136, 0.038, 0.179, x, 0.077, pivotZ, 0, 0, 0, 0.010);
    kit.cyl('trim', 0.041, 0.041, 0.158, x, 0.091, pivotZ, 0, 0, Math.PI / 2, 20);
    const g = new THREE.Group(); g.position.set(x, 0.091, pivotZ);
    const add = (geo, mat, px, py, pz, rz = 0, rx = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(px, py, pz); m.rotation.set(rx, 0, rz); g.add(m); return m; };
    const lever = new THREE.Shape();
    lever.moveTo(-0.047, 0.03);
    for (const [u, v] of [[0.045, 0.03], [0.040, 0.21], [0.021, 0.46],
      [0.030, 0.631], [0.047, 0.669], [-0.043, 0.67], [-0.034, 0.482], [-0.051, 0.22]]) lever.lineTo(u, v);
    lever.closePath();
    const profile = new THREE.ExtrudeGeometry(lever, {
      depth: 0.039, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 2,
    });
    boxUV(profile, 0.28);
    add(profile, mats.frame, 0, 0, -0.021);
    const spine = add(new THREE.BoxGeometry(0.018, 0.42, 0.011), mats.trim, -0.015, 0.355, 0.022, -0.026);
    add(new THREE.CylinderGeometry(0.047, 0.049, 0.026, 24), mats.trim, 0, 0.105, 0.022, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.023, 0.027, 0.029, 16), mats.frame, 0, 0.105, 0.041, 0, Math.PI / 2);
    for (const y of [0.15, 0.24, 0.54, 0.62]) {
      add(new THREE.CylinderGeometry(0.012, 0.014, 0.009, 10), mats.steel, -0.005, y, 0.031, 0, Math.PI / 2);
    }
    add(new THREE.CylinderGeometry(0.041, 0.041, 0.092, 24), mats.frame, 0, 0.69, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.031, 0.032, 0.25, 28), mats.grip, -sx * 0.16, 0.69, 0, Math.PI / 2);
    for (let i = 0; i < 15; i++) {
      const rib = add(new THREE.TorusGeometry(0.031, 0.0021, 5, 28), mats.rubber, -sx * (0.058 + i * 0.0155), 0.69, 0);
      rib.rotation.y = Math.PI / 2;
    }
    for (const u of [0.049, 0.276]) {
      add(new THREE.CylinderGeometry(0.037, 0.034, 0.023, 28), mats.brass, -sx * u, 0.69, 0, Math.PI / 2);
    }
    add(new THREE.CylinderGeometry(0.038, 0.036, 0.028, 24), mats.frame, -sx * 0.295, 0.69, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.008, 0.008, 0.01, 10), grip ? mats.lampR : mats.lampA, -sx * 0.05, 0.735, 0.005);
    add(new THREE.BoxGeometry(0.012, 0.03, 0.05), mats.red, -sx * 0.1, 0.675, -0.045);
    g.scale.x = 0.82;
    for (const part of g.children) part.position.y *= 0.85;
    profile.scale(1, 0.85, 1);
    spine.geometry.scale(1, 0.85, 1);
    g.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    body.add(g); return g;
  };
  const stickR = mkStick(0.378, true), stickL = mkStick(-0.378, false);

  // ---------------------------------------------------------------- aft fuselage
  // rounded sections (superellipse), many stations: a smooth tapering boom rather than a folded box
  const NSEC = 12;
  const sec = (z, w, yt, yb) => { const cy = (yt + yb) / 2, hh = (yt - yb) / 2, o = []; const S = (v) => Math.sign(v) * Math.pow(Math.abs(v), 0.81);
    for (let k = 0; k < NSEC; k++) { const t = ((k + 0.5) / NSEC) * Math.PI * 2; o.push(v3(w * S(Math.sin(t)), cy + hh * S(Math.cos(t)), z)); } return o; };
  const keys = [[1.0, 1.24, 1.94, -0.30], [2.3, 1.48, 2.22, -0.48], [4.6, 1.38, 2.13, -0.42], [6.1, 0.95, 1.77, -0.03], [8.4, 0.49, 1.49, 0.53], [11.9, 0.14, 1.32, 1.04]];
  const aft = [];
  for (let i = 0; i < keys.length - 1; i++) {
    const p0 = keys[Math.max(0, i - 1)], p1 = keys[i], p2 = keys[i + 1], p3 = keys[Math.min(keys.length - 1, i + 2)];
    for (let j = 0; j < 4; j++) { const t = j / 4, t2 = t * t, t3 = t2 * t;
      const c = (k) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t3);
      aft.push(sec(p1[0] + (p2[0] - p1[0]) * t, c(1), c(2), c(3))); }
  }
  aft.push(sec(...keys[keys.length - 1]));
  kit.loft('hull', aft, true);
  { const e = aft[aft.length - 1]; for (let i = 1; i < NSEC - 1; i++) kit.poly('hull', [e[0], e[i], e[i + 1]], v3(0, 1.1, 20)); }
  // frames standing proud of the skin, and stringers along the boom
  for (const zi of [2, 5, 8, 11, 14, 17]) { const r = aft[zi]; for (let k = 0; k < NSEC; k++) kit.beam('hullDark', r[k], r[(k + 1) % NSEC], 0.07, 0.03, v3(0, 1.1, r[k].z).sub(r[k]).normalize(), 0.006, -0.012); }
  for (const k of [1,4,7,10]) for (let i = 0; i < aft.length - 1; i++) kit.beam('hullDark', aft[i][k], aft[i + 1][k], 0.045, 0.025, v3(0, 1.1, aft[i][k].z).sub(aft[i][k]).normalize(), 0.004, -0.01);
  // collar where the canopy meets the fuselage
  { const r = RINGS[0]; const col = [v3(r.c[0], r.c[1], 0.99), v3(r.b[0], r.b[1], 0.99), v3(r.a[0], r.a[1], 0.99), v3(r.ch[0], r.ch[1], 0.99), v3(r.k[0], r.k[1], 0.99)];
    for (const s of [1, -1]) for (let i = 0; i < col.length - 1; i++) kit.beam('hullDark', col[i].clone().multiply(v3(s, 1, 1)), col[i + 1].clone().multiply(v3(s, 1, 1)), 0.09, 0.05, v3(-s, 0.2, 0), 0.01, -0.035);
    kit.beam('hullDark', v3(-r.c[0], r.c[1], 0.99), v3(r.c[0], r.c[1], 0.99), 0.09, 0.05, v3(0, -1, 0), 0.01, -0.035); }
  // dorsal spine, intakes, exhaust grilles, antenna
  kit.box('hull', 0.5, 0.2, 4.6, 0, 2.12, 3.4, -0.035, 0, 0, 0.05);
  kit.box('hullDark', 0.36, 0.1, 0.9, 0, 2.26, 1.8, 0.05, 0, 0, 0.03);
  kit.cyl('steel', 0.006, 0.012, 0.9, 0, 2.6, 5.0, -0.3, 0, 0, 6); kit.cyl('steel', 0.004, 0.008, 0.5, 0.15, 2.45, 4.3, -0.4, 0, 0.2, 6);
  for (const s of [1, -1]) {
    // Deep shoulder inlets and a stepped, slotted engine shroud.
    const pod = [[0.41,1.04,1.15,0.08,0.20],[1.32,1.29,1.02,0.39,0.77],
      [2.18,1.39,0.95,0.44,0.83],[4.58,1.30,1.00,0.40,0.72],
      [5.63,1.01,1.06,0.35,0.51],[6.22,0.92,1.09,0.23,0.36]];
    const sections=pod.map(([z,x,y,w,h])=>sec(z,w,y+h,y-h).map(p=>p.add(v3(s*x,0,0))));
    kit.loft('hull',sections);
    for(const ring of [sections[0],sections.at(-1)]) {
      const out=v3(s*1.05,1.1,ring===sections[0]?-10:15);
      for(let j=1;j<ring.length-1;j++) kit.poly('exhaust',[ring[0],ring[j],ring[j+1]],out);
      ring.forEach((p,i)=>kit.beam('steel',p,ring[(i+1)%NSEC],0.052,0.052,v3(0,0,1),0.007));
    }
    for (let i=0;i<13;i++) {
      const z=2.22+i*0.166;
      kit.box('exhaust',0.14,0.67,0.125,s*(1.77-i*0.009),1.05,z,0.26,0,0,0.012);
      kit.box('hullDark',0.12,0.71,0.038,s*(1.82-i*0.009),1.05,z-0.06,0.26,s*0.28,0,0.007);
    }
    for (let i=0;i<5;i++) kit.box('steel',0.38,0.026,0.055,s*0.92,0.89+i*0.093,6.23,0.27);
    kit.beam('hullDark',v3(s*1.53,0.53,1.16),v3(s*1.54,0.51,4.78),0.16,0.21,v3(s,0,0),0.028);
    kit.beam('hull',v3(s*1.39,1.71,1.34),v3(s*1.37,1.57,5.34),0.28,0.27,v3(s,0,0),0.042);
    // Scissored tail planes swept back from a narrow, articulated boom.
    for(const sign of [-1,1]){
      const base=v3(s*0.31,1.04+sign*0.13,9.18);
      const tip=v3(s*(sign>0?1.54:0.98),1.14+(sign>0?1.62:-1.15),11.56);
      const chord=(p,len,w)=>[v3(-w,0,0),v3(w,0,0),v3(w*0.25,0,len),v3(-w*0.25,0,len)].map(v=>v.add(p));
      const rings=[chord(base,2.16,0.095),chord(tip,0.52,0.036)];
      kit.loft('hull',rings);
      kit.poly('hullDark',rings[1],tip.clone().add(v3(s,sign,0)));
      kit.beam('hullDark',base,tip,0.074,0.097,v3(s,0,0),0.012);
      kit.beam('steel',base.clone().add(v3(0,0,1.68)),tip.clone().add(v3(0,0,0.38)),0.035,0.045,v3(s,0,0),0.005);
    }
    // step, hand hold and steps on the side
    kit.box('steel', 0.1, 0.02, 0.3, s * 1.2, 0.05, 0.3); kit.tube('steel', [v3(s * 1.25, 0.85, 1.25), v3(s * 1.31, 0.9, 1.3), v3(s * 1.31, 1.25, 1.3), v3(s * 1.25, 1.3, 1.25)], 0.012, 6, 16);
    kit.decal('atlas', 0.5, 0.045, s * 1.75, 1.43, 3.7, atlas.rects.hazard, 0, s * Math.PI / 2, 0);
    kit.decal('atlas', 0.2, 0.055, s * 1.165, 0.3, -0.1, atlas.placards['NO STEP'], 0, s * Math.PI / 2 + 0.09 * -s, 0);
  }
  // Four folding outriggers. The hinge is at the shoulder and the pads
  // settle at y=-1.2 in body space, matching the physics contact plane.
  const gearLegs = [];
  for(const side of [-1,1]) for(const aftPair of [false,true]){
    const hinge=new THREE.Group(), leg=new Kit();
    hinge.position.set(side*(aftPair?0.85:0.82),0.16,aftPair?4.92:0.12);
    body.add(hinge);
    const knee=v3(side*0.89,-0.46,0.16), foot=v3(side*1.12,-1.25,-0.14);
    leg.beam('hullDark',v3(0,0,0),knee,0.25,0.18,v3(0,0,1),0.031);
    leg.beam('hullDark',knee,foot,0.136,0.137,v3(0,0,1),0.018);
    leg.beam('steel',v3(0,-0.1,0.65),foot,0.085,0.085,v3(0,0,1),0.016);
    leg.beam('hullDark',v3(0,-0.1,0.65),foot.clone().lerp(v3(0,-0.1,0.65),0.39),0.14,0.14,v3(0,0,1),0.023);
    for(const p of [knee,foot])leg.cyl('steel',0.113,0.113,0.215,p.x,p.y,p.z,Math.PI/2,0,0,12);
    leg.box('hullDark',0.39,0.12,1.04,foot.x,-1.30,foot.z,0,0,0,0.043);
    leg.box('steel',0.37,0.104,0.32,foot.x,-1.245,foot.z-0.59,0.47,0,0,0.022);
    leg.build(mats,hinge); gearLegs.push(hinge);
  }
  // Armoured cradle for the chin turret.
  kit.cyl('hullDark',0.44,0.32,0.24,0,-0.154,-2.65,0,0,0,16);
  kit.cyl('steel',0.33,0.34,0.057,0,-0.272,-2.65,0,0,0,16);
  for(const s of [-1,1]) kit.beam('hull',v3(s*0.48,0.04,-1.71),v3(s*0.23,-0.19,-2.89),0.19,0.15,v3(s,0,0),0.025);
  // belly details
  kit.box('hullDark', 0.7, 0.12, 1.6, 0, -0.38, 1.6, 0, 0, 0, 0.04); kit.cyl('lampR', 0.04, 0.04, 0.03, 0, -0.46, 1.0, 0, 0, 0, 12);
  const stations = [1.45, 2.48, 3.51, 4.54];
  for (const z of stations) for (const s of [1, -1]) {
    // wing hubs
    kit.cyl('hullDark', 0.3, 0.34, 0.5, s * 1.02, 2.0, z, 0, 0, Math.PI / 2 + s * 0.12, 20);
    kit.torus('steel', 0.31, 0.03, s * 1.27, 2.03, z, 0, Math.PI / 2, 0); kit.cyl('steel', 0.14, 0.2, 0.2, s * 1.34, 2.04, z, 0, 0, Math.PI / 2, 16);
    for (let i = 0; i < 8; i++) kit.cyl('steel', 0.018, 0.018, 0.03, s * 1.285, 2.03 + Math.sin(i * 0.785) * 0.24, z + Math.cos(i * 0.785) * 0.24, 0, 0, Math.PI / 2, 6);
    kit.tube('rubber', [v3(s * 0.7, 2.18, z + 0.3), v3(s * 0.95, 2.3, z + 0.34), v3(s * 1.2, 2.22, z + 0.2)], 0.022, 6, 10);
  }

  const built = kit.build(mats, body);
  mapHullSkin(built.hull.geometry);
  bakeContactShade(built);
  for (const [name, wear, dust] of [
    ['frame', 0.80, 0.28], ['panel', 0.58, 0.32], ['steel', 0.58, 0.22], ['trim', 0.61, 0.17],
    ['black', 0.0, 0.12], ['floor', 0.64, 0.43], ['mat', 0.0, 0.18], ['leatherB', 0.0, 0.10],
  ]) if (built[name]) finishCabinMaterial(built[name].material, wear, dust);
  for (const [name, strength] of [['frame', 0.80], ['steel', 0.65], ['trim', 0.73], ['red', 0.38]]) {
    finishCabinMaterial(mats[name], strength, 0.07, true);
  }
  for (const [name, material] of Object.entries(mats)) {
    if (name === 'atlas') continue;
    finishScannedMaterial(material, name === 'hull');
    if (built[name] && built[name].material !== material) {
      finishScannedMaterial(built[name].material, name === 'hull');
    }
  }

  // Off-axis reflection frustum. Its near plane is the windshield itself,
  // so the camera behind the glass cannot see the outside of the nose.
  const mirror = new THREE.PerspectiveCamera();
  const mirrorRT = new THREE.WebGLRenderTarget(quality.mobile ? 112 : 192, quality.mobile ? 224 : 384,
    { type: THREE.HalfFloatType });
  const base = v3(0, NOSE.lo[1], NOSE.z);
  const axis = v3(0, NOSE.hi[1]-base.y, NOSE.brow-base.z);
  const height = axis.length(), half = NOSE.hi[0];
  axis.normalize();
  const normal = v3(0,-axis.z,axis.y), eye = v3(), aim = v3();
  glassMat.uniforms.uPane.value.set(2*half,base.y,axis.y,axis.z);
  glassMat.uniforms.uMirror.value = mirrorRT.texture;
  function reflectCabin(scene, camera) {
    body.worldToLocal(eye.copy(camera.position)).sub(base);
    const near = eye.dot(normal), h = eye.dot(axis);
    if (near < 0.05) return;
    mirror.projectionMatrix.makePerspective(eye.x-half,eye.x+half,height-h,-h,near,near+5);
    mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    mirror.position.copy(eye).addScaledVector(normal,-2*near).add(base).applyMatrix4(body.matrixWorld);
    mirror.up.copy(axis).transformDirection(body.matrixWorld);
    mirror.lookAt(aim.copy(normal).transformDirection(body.matrixWorld).add(mirror.position));
    const previous = renderer.getRenderTarget();
    glassMat.visible = false;
    renderer.setRenderTarget(mirrorRT);
    renderer.clear();
    renderer.render(scene,mirror);
    renderer.setRenderTarget(previous);
    glassMat.visible = true;
  }

  // glass panes as one mesh
  {
    const Pp = [], Nn = [], Uu = [], kinds = [];
    // Blend the side glazing across the unframed bends. Join only
    // coincident points between the frame rails, preserving the flat windshield.
    const normals = new Map();
    const key = (p, roofPane) => (roofPane ? 'roof' : 'side') + p.toArray().join(',');
    for (const { pts, smoothSide, roofPane } of glassPts) {
      if (!smoothSide && !roofPane) continue;
      const n = pts[1].clone().sub(pts[0]).cross(pts.at(-1).clone().sub(pts[0])).normalize();
      if (roofPane ? n.y < 0 : n.x*pts[0].x < 0) n.negate();
      for (const p of pts) {
        const k = key(p,roofPane);
        if (!normals.has(k)) normals.set(k,v3(0,0,0));
        normals.get(k).add(n);
      }
    }
    for (const n of normals.values()) n.normalize();
    for (const { pts, uvs, side, smoothSide, roofPane } of glassPts) {
      const n = new THREE.Vector3().subVectors(pts[1], pts[0]).cross(new THREE.Vector3().subVectors(pts[pts.length - 1], pts[0])).normalize();
      const order = pts.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2];
      for (const i of order) {
        const normal = smoothSide || roofPane ? normals.get(key(pts[i],roofPane)) : n;
        kinds.push(side ? 0 : roofPane ? 1 : 2);
        Pp.push(pts[i].x, pts[i].y, pts[i].z);
        Nn.push(normal.x, normal.y, normal.z);
        Uu.push(uvs[i][0], uvs[i][1]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('paneKind',new THREE.Float32BufferAttribute(kinds,1));
    g.setAttribute('position', new THREE.Float32BufferAttribute(Pp, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(Uu, 2));
    const glass = new THREE.Mesh(g, glassMat); glass.renderOrder = 5; body.add(glass);
  }

  // ---------------------------------------------------------------- wings
  // Each wing is a real, solid, flexing blade: a stiff leading spar with a membrane that twists and lags toward the tip,
  // re-shaped every frame. A light trailing echo stands in for shutter smear without hiding the blade.
  const WL = 12.1, NS = 18, NC = 5;
  // a long, straight, parallel-sided blade: narrow neck at the root, chamfered square tip
  const lead = (x) => 0.10 + 0.20 * Math.min(1, Math.max(0, (x - 0.5) / 0.7)) - 0.16 * Math.max(0, (x - (WL - 0.35)) / 0.35);
  const trail = (x) => -0.10 - 0.24 * Math.min(1, Math.max(0, (x - 0.5) / 0.9)) + 0.10 * Math.max(0, (x - (WL - 0.35)) / 0.35);
  function makeWingGeo() {
    const nv = (NS + 1) * (NC + 1) * 2, pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), base = new Float32Array(nv * 3), idx = [];
    let k = 0;
    for (let side = 0; side < 2; side++) for (let i = 0; i <= NS; i++) for (let j = 0; j <= NC; j++) {
      const x = 0.35 + (i / NS) * (WL - 0.35) * (0.999), f = j / NC;
      const zc = lead(x) + (trail(x) - lead(x)) * f;                       // +z is the leading edge in hub space after the flip below
      const th = (0.055 * Math.exp(-f * 7) + 0.009) * (1 - 0.6 * i / NS) * (j === 0 || j === NC ? 0.3 : 1) * (i === NS ? 0.3 : 1);
      base[k * 3] = x; base[k * 3 + 1] = side ? -th : th; base[k * 3 + 2] = -zc;
      uv[k * 2] = x / WL; uv[k * 2 + 1] = f; k++;
    }
    const n1 = NC + 1, off = (NS + 1) * n1;
    for (let i = 0; i < NS; i++) for (let j = 0; j < NC; j++) { const a = i * n1 + j, b2 = a + n1; idx.push(a, a + 1, b2, a + 1, b2 + 1, b2, off + a, off + b2, off + a + 1, off + a + 1, off + b2, off + b2 + 1); }
    const g = new THREE.BufferGeometry();
    pos.set(base); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    g.computeVertexNormals(); g.userData.base = base; return g;
  }
  // shape a blade for one instant: flap about the root, bend that grows toward the tip and lags the stroke, twist that follows the air
  function poseWing(g, flap, bend, twist) {
    const base = g.userData.base, p = g.attributes.position.array;
    for (let k = 0; k < base.length; k += 3) {
      const x = base[k], t = Math.max(0, (x - 0.35) / (WL - 0.35));
      const ang = flap + bend * t * t * 0.5, tw = twist * (0.25 + 0.75 * t);
      const y0 = base[k + 1], z0 = base[k + 2] + 0.06;
      const y1 = y0 * Math.cos(tw) - z0 * Math.sin(tw), z1 = y0 * Math.sin(tw) + z0 * Math.cos(tw) - 0.06;
      const xr = 0.35 + (x - 0.35);
      p[k] = xr * Math.cos(ang) - y1 * Math.sin(ang); p[k + 1] = xr * Math.sin(ang) + y1 * Math.cos(ang) + bend * t * t * (WL * 0.5) * 0.0; p[k + 2] = z1;
    }
    g.attributes.position.needsUpdate = true; g.computeVertexNormals();
  }
  const rootG = new THREE.CylinderGeometry(0.09, 0.12, 0.5, 12).rotateZ(Math.PI / 2); rootG.translate(0.2, 0, 0);
  const wingTex = (() => {
    const c = document.createElement('canvas'); c.width = 2048; c.height = 256; const g = c.getContext('2d');
    let sd = 5; const rnd = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296);
    g.fillStyle = '#a79d8a'; g.fillRect(0, 0, 2048, 256);
    for (let i = 0; i < 900; i++) { g.fillStyle = rnd() < 0.5 ? `rgba(60,48,34,${rnd() * 0.10})` : `rgba(255,244,222,${rnd() * 0.10})`; g.fillRect(rnd() * 2048, rnd() * 256, 20 + rnd() * 160, 2 + rnd() * 10); }
    // transverse panel breaks, each panel a slightly different metal
    const xs = [0, 150, 330, 560, 800, 1040, 1280, 1500, 1720, 1900, 2048];
    for (let i = 0; i < xs.length - 1; i++) { g.fillStyle = rnd() < 0.5 ? `rgba(40,30,20,${0.04 + rnd() * 0.14})` : `rgba(255,246,228,${0.04 + rnd() * 0.12})`; g.fillRect(xs[i], 0, xs[i + 1] - xs[i], 256); }
    // long inset panel on the trailing half, a stiffening rib near the leading edge
    g.fillStyle = 'rgba(52,44,34,0.34)'; g.fillRect(330, 120, 1500, 96);
    g.strokeStyle = 'rgba(18,14,10,0.85)'; g.lineWidth = 3; g.strokeRect(330, 120, 1500, 96);
    g.fillStyle = 'rgba(30,24,18,0.55)'; g.fillRect(0, 0, 2048, 14); g.fillStyle = 'rgba(255,248,232,0.25)'; g.fillRect(0, 14, 2048, 3);
    g.fillStyle = 'rgba(24,19,14,0.6)'; g.fillRect(100, 56, 1860, 4);
    g.strokeStyle = 'rgba(16,13,10,0.8)'; g.lineWidth = 3; for (const x of xs) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 256); g.stroke(); }
    for (const x of xs) for (let y = 14; y < 256; y += 22) { g.fillStyle = 'rgba(20,16,12,0.6)'; g.fillRect(x + 6, y, 3, 3); }
    // sand-blast toward the tip and leading edge, oil thrown out from the hub
    let gr = g.createLinearGradient(0, 0, 2048, 0); gr.addColorStop(0, 'rgba(18,14,10,0.6)'); gr.addColorStop(0.12, 'rgba(18,14,10,0.12)'); gr.addColorStop(0.6, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(226,206,170,0.35)'); g.fillStyle = gr; g.fillRect(0, 0, 2048, 256);
    for (let i = 0; i < 140; i++) { const x = rnd() * 2048, l = 30 + rnd() * 200; gr = g.createLinearGradient(x, 0, x + l, 0); gr.addColorStop(0, `rgba(40,30,22,${0.1 + rnd() * 0.25})`); gr.addColorStop(1, 'rgba(40,30,22,0)'); g.fillStyle = gr; g.fillRect(x, rnd() * 256, l, 1 + rnd() * 5); }
    g.fillStyle = 'rgba(196,120,40,0.8)'; g.fillRect(2010, 0, 38, 256);       // tip band
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  })();
  const wingNormal = brushed.normalMap.clone();
  wingNormal.repeat.set(5, 1);
  const wingMat = new THREE.MeshStandardMaterial({
    map: wingTex, normalMap: wingNormal, normalScale: new THREE.Vector2(0.25, 0.34),
    roughness: 0.58, metalness: 0.48, envMapIntensity: 0.66, side: THREE.DoubleSide,
  });
  const ghostMat = wingMat.clone();
  finishScannedMaterial(wingMat, true);
  finishScannedMaterial(ghostMat, true);
  ghostMat.transparent = true; ghostMat.opacity = 0.13; ghostMat.depthWrite = false; ghostMat.side = THREE.DoubleSide;
  const wings = [];
  const NG = Math.min(3, quality.wingGhosts);
  stations.forEach((z,rear) => {
    // Mirror one dynamic vertex buffer per pair at the hubs.
    const pair = Array.from({length:NG},makeWingGeo);
    for (const s of [-1,1]) {
    const hub = new THREE.Group(); hub.position.set(s * 1.36, 2.04, z); hub.scale.x = s; body.add(hub);
    const piv = new THREE.Group(); hub.add(piv);
    const blades = [];
    for (let i = 0; i < NG; i++) {
      const g = pair[i];
      const m = new THREE.Mesh(g, i === 0 ? wingMat : ghostMat); m.castShadow = i === 0; m.frustumCulled = false; m.renderOrder = i === 0 ? 0 : 3; piv.add(m);
      blades.push({ g, m });
    }
    const rt = new THREE.Mesh(rootG, mats.steel); rt.castShadow = true; piv.add(rt);
    wings.push({ hub, piv, blades, rear, s, rt });
  }});

  // Sand bounce enters low through the right side glass. Place it off-axis so
  // the pedals, grip collars and instrument edges catch the light independently.
  const bounce = new THREE.PointLight(0xffd298, 0, 4.2, 2);
  bounce.position.set(0.68, 0.50, -0.68); body.add(bounce);
  const skyBounce = new THREE.PointLight(0xd5e1ee, 0.24, 3.8, 2);
  skyBounce.position.set(-0.48, 0.94, -0.36); body.add(skyBounce);
  const glow = new THREE.PointLight(0xffac63, 0.025, 0.72, 2);
  glow.position.set(-0.06, 0.86, -1.03); body.add(glow);

  let phase = 0, extension = 0;
  const qa = new THREE.Quaternion(), ea = new THREE.Euler();
  function update(dt, s) {
    const brake = s.brake || 0;
    const gearTarget = 1-THREE.MathUtils.smoothstep(s.agl + Math.min(0,s.vs)*1.5,3,14);
    extension += THREE.MathUtils.clamp(gearTarget-extension,-dt*1.45,dt*1.45);
    for(const hinge of gearLegs){
      hinge.rotation.x = -(1-extension)*1.53;
      hinge.rotation.y = -Math.sign(hinge.position.x)*(1-extension)*0.67;
      hinge.visible = extension>0.001;
    }
    const hz = s.beat;
    const step = dt * hz * Math.PI * 2;
    phase += step;
    const amp = Math.min(0.114 + 0.27*s.power, 0.26 + s.agl*0.046);
    const sweep = s.sweep;
    ghostMat.opacity = 0.145*(1-sweep)*Math.min(1,hz*0.22);
    for (const w of wings) {
      w.piv.rotation.order = 'YZX';
      w.piv.rotation.set(0, THREE.MathUtils.lerp(0.24-w.rear*0.177,-1.262-w.rear*0.085,sweep), 0);
      for (let i = 0; i < w.blades.length; i++) {
        const b = w.blades[i];
        b.m.visible = i===0 || ghostMat.opacity>0.035;
        if (!b.m.visible) continue;
        const ph = phase - i * Math.min(0.46,hz*0.062) + w.rear * Math.PI*0.83;
        const k = 1 - sweep * 0.94;
        const flap = (0.095 + amp * Math.sin(ph) + brake*0.31) * k + (w.rear-1.5)*0.034*sweep;
        const bend = amp * 0.14 * Math.sin(ph - 1.15) * k;                  // the tip arrives late, as a flexible blade does
        const twist = 0.34 * Math.cos(ph) * (0.4 + 0.6 * s.power) * k - 0.10 * s.fwd + brake*0.91;
        if(w.s<0) poseWing(b.g, flap, bend, twist);
        if (i === 0) w.rt.rotation.z = flap;

      }
    }
    // needles (canvas angle a -> mesh rotation -a)
    const setN = (k, v) => { const d = DIALS[k]; const cv = Math.min(d.max, Math.max(d.min, v)); needles[k].rotation.z = -(d.a0 + ((cv - d.min) / (d.max - d.min)) * (d.a1 - d.a0)); };
    setN('ias', s.speed); setN('alt', (s.alt / 100) % 10); setN('vsi', s.vs); setN('beat', s.beat); setN('pwr', s.power * 100); setN('agl', s.agl);
    // attitude ball: undo aircraft pitch and roll
    ea.set(s.pitch, 0, s.roll, 'YXZ'); qa.setFromEuler(ea).invert();
    ball.quaternion.copy(qa);
    ball.rotateY(Math.PI / 2);
    bankNeedles[0].rotation.z = 1.8 - 3.6*s.sweep;
    bankNeedles[1].rotation.z = 1.8 - 3.6*(s.brake || 0);
    mfd.update(dt, s);
    // controls
    stickR.rotation.set(s.inPitch * 0.14 - s.inRoll * 0.05, 0, 0);
    stickL.rotation.set(s.inPitch * 0.14 + s.inRoll * 0.05 + s.inLift * 0.06, 0, 0);
    pedals[0].rotation.x = s.inYaw * 0.2; pedals[1].rotation.x = -s.inYaw * 0.2;
    // lighting response
    glassMat.uniforms.uSunVis.value = s.sun;
    glassMat.uniforms.uDamage.value = s.damage;
    // Broad sky and warm reflected light on opposite sides of the cabin.
    const daylight = THREE.MathUtils.clamp(1 + s.daylight, 0, 1);
    const ground = 1 / (1 + s.agl / 150);
    // Keep reflected sand light outside the footwell. The sky source stays
    // above the canopy, so it grazes the coaming and falls off below it.
    bounce.position.x = THREE.MathUtils.damp(bounce.position.x, 1.18*s.sunX+0.64*s.indirect.side, 5, dt);
    bounce.position.y = 0.59;
    bounce.position.z = -0.2;
    bounce.intensity = 0.18 + daylight*(0.35+1.3*s.indirect.energy+(0.58+ground*0.7)*s.sun*s.cabinSun);
    skyBounce.position.set(-0.62*bounce.position.x,2.12,-1.12);
    skyBounce.intensity = 0.42+daylight*(1.04*s.indirect.sky+0.34*s.sun);
    glow.intensity = 0.068+0.029*(1-s.sun);
  }
  function setInside(v) { glassMat.uniforms.uInside.value = v ? 1 : 0; }
  return { root, body, ready, update, reflectCabin, setInside, glassMat, mats, built, phaseRef: () => phase };
}

