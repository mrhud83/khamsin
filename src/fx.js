import * as THREE from 'three';
import { ATMO } from './world.js';

// Combat effects: lit volumetric-looking smoke, black-body fire, tracers, sparks, flashes and tumbling debris.
// Particles are simulated on the CPU and drawn as two instanced billboard sets: alpha-blended smoke
// (sorted back to front) and additive light (fire, tracers, sparks, flashes).

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const R = Math.random;
const rr = (a, b) => a + (b - a) * R();

// ------------------------------------------------------------------ puff atlas
// 4x4 tiles of billowing puffs. RG = surface normal (for sun lighting), B = fine detail, A = density.
function makeAtlas() {
  const TILES = 4, TS = 128, N = TILES * TS;
  const data = new Uint8Array(N * N * 4);
  let seed = 11; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const perm = new Uint8Array(512); for (let i = 0; i < 256; i++) perm[i] = i;
  for (let i = 255; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; const t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  for (let i = 0; i < 256; i++) perm[256 + i] = perm[i];
  const vals = new Float32Array(256); for (let i = 0; i < 256; i++) vals[i] = rnd();
  const lat = (x, y) => vals[perm[(perm[x & 255] + (y & 255)) & 511]];
  const vn = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y); let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = lat(xi, yi), b = lat(xi + 1, yi), c = lat(xi, yi + 1), d = lat(xi + 1, yi + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (x, y) => { let v = 0, a = 0.5, f = 1; for (let o = 0; o < 5; o++) { v += a * vn(x * f, y * f); f *= 2.03; a *= 0.5; } return v / 0.96875; };
  const dens = new Float32Array(TS * TS), det = new Float32Array(TS * TS);
  for (let t = 0; t < TILES * TILES; t++) {
    const blobs = [], nb = 7 + ((rnd() * 6) | 0);
    for (let k = 0; k < nb; k++) { const a = rnd() * 6.283, r = Math.sqrt(rnd()) * 0.40; blobs.push([Math.cos(a) * r, Math.sin(a) * r, 0.2 + rnd() * 0.22, 0.55 + rnd() * 0.45]); }
    const ox = rnd() * 200, oy = rnd() * 200;
    for (let j = 0; j < TS; j++) for (let i = 0; i < TS; i++) {
      const x = ((i + 0.5) / TS) * 2 - 1, y = ((j + 0.5) / TS) * 2 - 1;
      let d = 0; for (const b of blobs) { const dx = x - b[0], dy = y - b[1]; d += b[3] * Math.exp(-(dx * dx + dy * dy) / (b[2] * b[2])); }
      const n = fbm(x * 2.4 + ox, y * 2.4 + oy), n2 = fbm(x * 7.5 + oy, y * 7.5 + ox);
      let v = d * 0.7 + (n - 0.5) * 1.25 + (n2 - 0.5) * 0.4 - 0.12;
      v *= 1 - smooth(0.55, 0.97, Math.hypot(x, y));
      dens[j * TS + i] = clamp(v * 1.5, 0, 1); det[j * TS + i] = n2;
    }
    const tx = (t % TILES) * TS, ty = Math.floor(t / TILES) * TS;
    for (let j = 0; j < TS; j++) for (let i = 0; i < TS; i++) {
      const x = ((i + 0.5) / TS) * 2 - 1, y = ((j + 0.5) / TS) * 2 - 1;
      const D = (a, b) => dens[clamp(b, 0, TS - 1) * TS + clamp(a, 0, TS - 1)];
      const gx = D(i + 2, j) - D(i - 2, j), gy = D(i, j + 2) - D(i, j - 2);
      let nx = x * 0.85 - gx * 3.2, ny = y * 0.85 - gy * 3.2, nz = 0.55;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l;
      const o = ((ty + j) * N + tx + i) * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255); data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(det[j * TS + i] * 255); data[o + 3] = Math.round(dens[j * TS + i] * 255);
    }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------------ shaders
const PART_VERT = /* glsl */`
precision highp float;
in vec4 aPS; in vec4 aP2; in vec4 aC; in vec4 aV;
uniform float uPixel;
${ATMO}
out vec2 vUv; out vec2 vQ; out vec3 vR; out vec3 vU; out vec3 vB; out vec4 vC; out float vA; out float vSun; out float vAge; out float vKind;
out vec3 vFogT; out vec3 vFogS; out float vNear;
void main(){
  vec3 cr = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 cu = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 cb = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  float kind = floor(aP2.z / 16.0);
  float tile = aP2.z - kind*16.0;
  float dist = length(aPS.xyz - cameraPosition);
  float a = aP2.w;
  float size = aPS.w;
  float minS = dist*uPixel*2.2;
  if (size < minS) { a *= (kind > 0.5 && kind < 1.5) ? size/minS : (size*size)/(minS*minS); size = minS; }
  vec3 w;
  if (kind > 0.5 && kind < 1.5) {
    // streak along its velocity: tracers and sparks
    vec3 dir = normalize(aV.xyz);
    vec3 side = cross(dir, normalize(cameraPosition - aPS.xyz));
    float sl = length(side);
    side = sl > 1e-4 ? side/sl : cr;
    w = aPS.xyz - dir*(0.5 - position.y)*aV.w + side*position.x*size;
    vR = cr; vU = cu;
  } else {
    float c = cos(aP2.x), s = sin(aP2.x);
    vR = cr*c + cu*s; vU = -cr*s + cu*c;
    w = aPS.xyz + (vR*position.x + vU*position.y)*size;
  }
  vB = cb;
  vUv = (uv + vec2(mod(tile, 4.0), floor(tile/4.0)))*0.25;
  vQ = uv;
  vC = aC; vA = a; vSun = aV.x; vAge = aP2.y; vKind = kind;
  vNear = smoothstep(1.5, 9.0, dist);
  vec3 f0 = applyFog(vec3(0.0), w);
  vFogS = f0; vFogT = applyFog(vec3(1.0), w) - f0;
  gl_Position = projectionMatrix*viewMatrix*vec4(w, 1.0);
}`;

const BLACKBODY = /* glsl */`
vec3 blackbody(float T){
  vec3 c = vec3(0.55, 0.06, 0.01)*smoothstep(0.0, 0.25, T);
  c = mix(c, vec3(1.0, 0.36, 0.06), smoothstep(0.15, 0.5, T));
  c = mix(c, vec3(1.0, 0.72, 0.32), smoothstep(0.45, 0.8, T));
  c = mix(c, vec3(1.0, 0.93, 0.80), smoothstep(0.78, 1.0, T));
  return c;
}`;
const SMOKE_FRAG = /* glsl */`
precision highp float;
uniform sampler2D uAtlas;
${ATMO}
${BLACKBODY}
in vec2 vUv; in vec2 vQ; in vec3 vR; in vec3 vU; in vec3 vB; in vec4 vC; in float vA; in float vSun; in float vAge; in float vKind;
in vec3 vFogT; in vec3 vFogS; in float vNear;
out vec4 o;
void main(){
  vec4 t = texture(uAtlas, vUv);
  // erode the puff as it ages so it breaks up rather than simply fading
  float d = clamp((t.a - vAge*0.32*(1.0 - t.b*0.6)) / max(0.25, 1.0 - vAge*0.32), 0.0, 1.0);
  float alpha = d*vA*vNear;
  vec3 emit = vec3(0.0);
  if (vKind > 2.5) {
    // flame: white-hot where the puff is dense and young, cooling through orange to red, then to soot
    float T = clamp(d*1.25 + (t.b - 0.5)*0.9 - vAge*1.2, 0.0, 1.0);
    emit = blackbody(T)*T*T*vC.a*d*vA*vNear;
    alpha *= smoothstep(0.08, 0.75, vAge)*0.8 + (1.0 - T)*0.15;
    if (alpha < 0.004 && dot(emit, vec3(1.0)) < 0.004) discard;
  } else if (alpha < 0.004) discard;
  vec2 nxy = t.rg*2.0 - 1.0;
  float nz = sqrt(max(0.0, 1.0 - dot(nxy, nxy)));
  vec3 n = normalize(vR*nxy.x + vU*nxy.y + vB*nz);
  float ndl = dot(n, uSunDir);
  float lit = clamp(ndl*0.6 + 0.4, 0.0, 1.0);
  // light that has to cross the whole puff is lost; thin edges glow when backlit
  float thin = 1.0 - t.a;
  float back = pow(max(dot(-vB, uSunDir), 0.0), 6.0)*thin;
  vec3 albedo = vC.rgb;
  vec3 amb = fogColor(normalize(vec3(n.x, abs(n.y) + 0.3, n.z)))*mix(0.62, 1.05, n.y*0.5 + 0.5);
  vec3 sun = uSunColor*vSun*max(uSunDir.y + 0.05, 0.0)/max(uSunDir.y + 0.05, 0.05);
  vec3 col = albedo*(sun*(lit*0.42 + back*1.4) + amb*0.95);
  // fire inside the column lights it from within
  float heat = vKind > 2.5 ? 0.0 : vC.a;
  col += vec3(1.0, 0.34, 0.07)*heat*(0.25 + 2.2*t.a*t.a)*3.2;
  col = (col*vFogT + vFogS)*alpha + emit*vFogT;
  o = vec4(col, alpha);
}`;

const GLOW_FRAG = /* glsl */`
precision highp float;
uniform sampler2D uAtlas;
in vec2 vUv; in vec2 vQ; in vec3 vR; in vec3 vU; in vec3 vB; in vec4 vC; in float vA; in float vSun; in float vAge; in float vKind;
in vec3 vFogT; in vec3 vFogS; in float vNear;
out vec4 o;
${BLACKBODY}
void main(){
  vec3 col;
  if (vKind < 0.5) {
    vec4 t = texture(uAtlas, vUv);
    float T = clamp(t.a*1.35 - vAge*0.95 - (1.0 - t.b)*0.35*vAge, 0.0, 1.0);
    col = blackbody(T)*T*T*vC.a*vA;
  } else if (vKind < 1.5) {
    float x = abs(vQ.x*2.0 - 1.0);
    float core = exp(-x*x*7.0);
    float along = smoothstep(0.0, 0.85, vQ.y)*(1.0 - smoothstep(0.96, 1.0, vQ.y)*0.5);
    col = vC.rgb*vC.a*core*along*vA;
  } else {
    vec2 p = vQ*2.0 - 1.0; float r2 = dot(p, p);
    float edge = max(0.0, 1.0 - r2); edge *= edge;
    col = vC.rgb*vC.a*vA*(exp(-r2*5.0)*0.8 + exp(-r2*45.0))*edge;
  }
  col *= vFogT*vNear;
  o = vec4(col, 1.0);
}`;

// ------------------------------------------------------------------ pool
class Pool {
  constructor(max, material) {
    this.max = max; this.n = 0; this.cursor = 0;
    const F = (k) => new Float32Array(max * k);
    this.f = {
      p: [F(3), 3], v: [F(3), 3], s0: [F(1), 1], s1: [F(1), 1], gk: [F(1), 1], rot: [F(1), 1], rv: [F(1), 1],
      age: [F(1), 1], life: [F(1), 1], drag: [F(1), 1], buoy: [F(1), 1], grav: [F(1), 1], tile: [F(1), 1],
      col: [F(4), 4], hk: [F(1), 1], a0: [F(1), 1], sun: [F(1), 1], wind: [F(1), 1], len: [F(1), 1], kind: [F(1), 1], ground: [F(1), 1],
    };
    for (const k in this.f) this[k] = this.f[k][0];
    const q = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = q.index; g.setAttribute('position', q.attributes.position); g.setAttribute('uv', q.attributes.uv);
    const A = (name) => { const a = new THREE.InstancedBufferAttribute(new Float32Array((max + 512) * 4), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    this.aPS = A('aPS'); this.aP2 = A('aP2'); this.aC = A('aC'); this.aV = A('aV');
    g.instanceCount = 0;
    this.geo = g;
    this.mesh = new THREE.Mesh(g, material); this.mesh.frustumCulled = false;
    this.keys = new Float64Array(max);
    this.extra = [];   // one-frame streaks (bullets in flight)
  }
  copy(dst, src) { for (const k in this.f) { const [a, s] = this.f[k]; for (let i = 0; i < s; i++) a[dst * s + i] = a[src * s + i]; } }
  spawn(o) {
    let i;
    if (this.n < this.max) i = this.n++; else { i = this.cursor; this.cursor = (this.cursor + 1) % this.max; }
    const { p, v } = this;
    p[i * 3] = o.p.x; p[i * 3 + 1] = o.p.y; p[i * 3 + 2] = o.p.z;
    v[i * 3] = o.v ? o.v.x : 0; v[i * 3 + 1] = o.v ? o.v.y : 0; v[i * 3 + 2] = o.v ? o.v.z : 0;
    this.s0[i] = o.s0; this.s1[i] = o.s1 ?? o.s0; this.gk[i] = o.gk ?? 1.2;
    this.rot[i] = o.rot ?? R() * 6.283; this.rv[i] = o.rv ?? rr(-0.3, 0.3);
    this.age[i] = 0; this.life[i] = o.life; this.drag[i] = o.drag ?? 1; this.buoy[i] = o.buoy ?? 0; this.grav[i] = o.grav ?? 0;
    this.tile[i] = o.tile ?? ((R() * 16) | 0);
    const c = o.c || [1, 1, 1]; this.col[i * 4] = c[0]; this.col[i * 4 + 1] = c[1]; this.col[i * 4 + 2] = c[2]; this.col[i * 4 + 3] = o.heat ?? o.I ?? 0;
    this.hk[i] = o.hk ?? 1; this.a0[i] = o.a ?? 1; this.sun[i] = o.sun ?? 1; this.wind[i] = o.wind ?? 1; this.len[i] = o.len ?? 0; this.kind[i] = o.kind ?? 0;
    this.ground[i] = o.ground ?? -1e9;
    return i;
  }
  update(dt, wind, groundHeight) {
    const { p, v } = this;
    for (let i = 0; i < this.n;) {
      const a = (this.age[i] += dt);
      if (a >= this.life[i]) { this.n--; if (i !== this.n) this.copy(i, this.n); continue; }
      const dr = Math.exp(-this.drag[i] * dt), wk = this.wind[i];
      const i3 = i * 3;
      v[i3] = wind.x * wk + (v[i3] - wind.x * wk) * dr;
      v[i3 + 1] = v[i3 + 1] * dr + (this.buoy[i] - this.grav[i]) * dt;
      v[i3 + 2] = wind.z * wk + (v[i3 + 2] - wind.z * wk) * dr;
      p[i3] += v[i3] * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += v[i3 + 2] * dt;
      this.rot[i] += this.rv[i] * dt;
      if (this.ground[i] > -1e8) {
        // particles that live near the ground (sparks, debris dust) bounce or spread over it
        const g = groundHeight(p[i3], p[i3 + 2]) + this.ground[i];
        if (p[i3 + 1] < g) {
          p[i3 + 1] = g;
          if (this.kind[i] === 1) { v[i3 + 1] = Math.abs(v[i3 + 1]) * 0.28; v[i3] *= 0.55; v[i3 + 2] *= 0.55; }
          else if (v[i3 + 1] < 0) v[i3 + 1] = 0;
        }
      }
      i++;
    }
  }
  upload(camPos, camFwd, sorted) {
    const n = this.n, { p } = this;
    let order = null;
    if (sorted && n > 1) {
      const keys = this.keys;
      for (let i = 0; i < n; i++) {
        const d = (p[i * 3] - camPos.x) * camFwd.x + (p[i * 3 + 1] - camPos.y) * camFwd.y + (p[i * 3 + 2] - camPos.z) * camFwd.z;
        keys[i] = Math.floor(clamp(60000 - d, 0, 120000) * 16) * 16384 + i;
      }
      order = keys.subarray(0, n).sort();
    }
    const PS = this.aPS.array, P2 = this.aP2.array, C = this.aC.array, V = this.aV.array;
    for (let k = 0; k < n; k++) {
      const i = order ? order[k] % 16384 : k;
      const t = this.age[i] / this.life[i];
      const s0 = this.s0[i], s1 = this.s1[i];
      const size = s0 + (s1 - s0) * (1 - Math.exp(-this.age[i] * this.gk[i]));
      // fade in fast, thin out as the puff grows, fade before death
      let a = this.a0[i] * smooth(0, 0.05, t) * (1 - smooth(0.45, 1, t));
      if (this.kind[i] === 0 && s1 > s0) a *= Math.sqrt(s0 / size) * 0.6 + 0.4;
      const o4 = k * 4;
      PS[o4] = p[i * 3]; PS[o4 + 1] = p[i * 3 + 1]; PS[o4 + 2] = p[i * 3 + 2]; PS[o4 + 3] = size;
      P2[o4] = this.rot[i]; P2[o4 + 1] = t; P2[o4 + 2] = this.tile[i] + 16 * this.kind[i]; P2[o4 + 3] = a;
      C[o4] = this.col[i * 4]; C[o4 + 1] = this.col[i * 4 + 1]; C[o4 + 2] = this.col[i * 4 + 2];
      C[o4 + 3] = this.col[i * 4 + 3] * Math.exp(-this.age[i] * this.hk[i]);
      if (this.kind[i] === 1) {
        // streak: aligned to velocity, length grows with speed
        const vx = this.v[i * 3], vy = this.v[i * 3 + 1], vz = this.v[i * 3 + 2], sp = Math.hypot(vx, vy, vz) || 1;
        V[o4] = vx / sp; V[o4 + 1] = vy / sp; V[o4 + 2] = vz / sp; V[o4 + 3] = Math.max(this.s0[i] * 2, sp * this.len[i]);
        PS[o4 + 3] = this.s0[i];
      } else { V[o4] = this.sun[i]; V[o4 + 1] = 0; V[o4 + 2] = 0; V[o4 + 3] = 0; }
    }
    let m = n;
    for (const e of this.extra) {
      if (m >= this.max + 512) break;
      const o4 = m * 4;
      PS[o4] = e[0]; PS[o4 + 1] = e[1]; PS[o4 + 2] = e[2]; PS[o4 + 3] = e[3];
      P2[o4] = 0; P2[o4 + 1] = 0; P2[o4 + 2] = 16; P2[o4 + 3] = 1;
      C[o4] = e[4]; C[o4 + 1] = e[5]; C[o4 + 2] = e[6]; C[o4 + 3] = e[7];
      V[o4] = e[8]; V[o4 + 1] = e[9]; V[o4 + 2] = e[10]; V[o4 + 3] = e[11];
      m++;
    }
    this.extra.length = 0;
    this.geo.instanceCount = m;
    for (const a of [this.aPS, this.aP2, this.aC, this.aV]) { a.clearUpdateRanges(); a.addUpdateRange(0, m * 4); a.needsUpdate = true; }
  }
}

// ------------------------------------------------------------------ debris
function shardGeometry() {
  // a torn panel: a bent, uneven plate with some thickness
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.8 + 0.4 * Math.sin(i * 7.1)), p.getY(i) * 0.22, p.getZ(i) * (0.7 + 0.5 * Math.cos(i * 3.3)));
  g.computeVertexNormals();
  return g;
}

// MeshStandard materials that sit in the same air as the terrain
export function hazeMaterial(mat, uniforms) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 hw = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          hw = instanceMatrix*hw;
        #endif
          vHazeW = (modelMatrix*hw).xyz; }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeW;\n' + ATMO)
      .replace('#include <fog_fragment>', 'gl_FragColor.rgb = applyFog(gl_FragColor.rgb, vHazeW);');
  };
  mat.customProgramCacheKey = () => 'haze-' + mat.type;
  return mat;
}

export class FX {
  constructor(world, quality) {
    this.world = world;
    this.scene = new THREE.Scene();        // transparent effects
    this.solid = new THREE.Scene();        // lit debris (shares the enemies' lights)
    const atlas = makeAtlas();
    const u = { ...world.shared, uAtlas: { value: atlas }, uPixel: { value: 0.001 } };
    this.uniforms = u;
    const smokeMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PART_VERT, fragmentShader: SMOKE_FRAG, uniforms: u, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
    const glowMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PART_VERT, fragmentShader: GLOW_FRAG, uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const lite = quality.msaa < 4;
    this.smoke = new Pool(lite ? 1800 : 3200, smokeMat);
    this.glow = new Pool(lite ? 1600 : 2800, glowMat);
    this.smoke.mesh.renderOrder = 1; this.glow.mesh.renderOrder = 2;
    this.scene.add(this.smoke.mesh, this.glow.mesh);
    this.wakeTime = 0; this.wakeRate = lite ? 11 : 20;
    this.wind = new THREE.Vector3(5.5, 0, -1.8);
    this.burners = [];
    this.flashes = [];
    this.shake = 0;
    this.sunCache = new Map();

    // debris: torn panels that tumble, bounce and keep smoking for a while
    const DMAX = 220;
    const dMat = hazeMaterial(new THREE.MeshStandardMaterial({ color: 0x2c2620, roughness: 0.72, metalness: 0.55, envMapIntensity: 0.7 }), world.shared);
    this.debrisMesh = new THREE.InstancedMesh(shardGeometry(), dMat, DMAX);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.debrisMesh.count = 0; this.debrisMesh.frustumCulled = false;
    this.solid.add(this.debrisMesh);
    this.debris = [];
    this.DMAX = DMAX;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3(); this._v = new THREE.Vector3(); this._e = new THREE.Euler();
  }

  sunFactor(p) {
    // direct sun at a point; cached on a coarse grid so emitters do not march every frame
    const key = `${Math.round(p.x / 40)},${Math.round(p.y / 30)},${Math.round(p.z / 40)}`;
    let s = this.sunCache.get(key);
    if (s === undefined) { s = this.world.sunAt(p); if (this.sunCache.size > 4000) this.sunCache.clear(); this.sunCache.set(key, s); }
    return s;
  }
  downwash(dt, fl) {
    const dust = Math.min(1.5,this.world.shared.uDust.value);
    const force = (1-smooth(2,34,fl.agl)) * Math.min(1,fl.beat/5) * dust;
    if (fl.crashed || force < 0.03) { this.wakeTime = 0; return; }
    this.wakeTime += dt*this.wakeRate*Math.min(1,force*1.8);
    const c = Math.cos(fl.heading), s = Math.sin(fl.heading);
    while (this.wakeTime >= 1) {
      this.wakeTime--;
      for (const side of [-1,1]) {
        const out = side*rr(3,7), back = rr(4,9);
        const x = fl.pos.x + c*out + s*back, z = fl.pos.z - s*out + c*back;
        const y = this.world.groundHeight(x,z);
        if (Math.abs(y-(fl.pos.y-fl.agl-2.2)) > 5) continue;
        const p = new THREE.Vector3(x,y+0.7,z);
        const kick = side*rr(7,17)*force;
        const v = new THREE.Vector3(c*kick+s*6,rr(1.2,4.5)*force,-s*kick+c*6);
        this.puff(p,{ v, s0:rr(3,6), s1:rr(15,26), life:rr(1.7,3.1), drag:0.82,
          buoy:0.8, c:[0.69,0.48,0.29], a:Math.min(0.51,force*0.40), rv:-side*0.54, wind:1.3 });
      }
    }
  }
  clearSunCache() { this.sunCache.clear(); }

  // ---------------------------------------------------------------- recipes
  puff(p, o) { return this.smoke.spawn({ p, sun: this.sunFactor(p), ...o }); }
  // flames live with the smoke so soot can hide them and they cool into it
  fire(p, o) { return this.smoke.spawn({ p, kind: 3, sun: this.sunFactor(p), a: 1, ...o }); }
  spark(p, v, o = {}) { return this.glow.spawn({ p, v, kind: 1, s0: o.w ?? 0.06, life: o.life ?? rr(0.3, 0.9), drag: o.drag ?? 0.6, grav: o.grav ?? 9.81, c: o.c || [1.0, 0.55, 0.2], I: o.I ?? 26, len: o.len ?? 0.03, ground: o.ground ?? 0.05, wind: 0 }); }
  flash(p, size, I, c = [1, 0.7, 0.42], life = 0.12) { return this.glow.spawn({ p, kind: 2, s0: size, s1: size * 1.3, gk: 8, life, I, c, drag: 0, wind: 0 }); }
  streak(p, dir, len, width, c, I) { this.glow.extra.push([p.x, p.y, p.z, width, c[0], c[1], c[2], I, dir.x, dir.y, dir.z, len]); }

  light(p, I, life, c = [1, 0.6, 0.3]) { this.flashes.push({ p: p.clone(), I, life, t: 0, c }); }

  muzzle(p, dir, vel, big = false) {
    const v = this._v.copy(dir).multiplyScalar(big ? 22 : 12).add(vel);
    this.glow.spawn({ p: p.clone().addScaledVector(dir, big ? 0.9 : 0.5), v, kind: 0, s0: big ? 1.6 : 0.8, s1: big ? 2.6 : 1.3, gk: 14, life: big ? 0.09 : 0.05, I: big ? 60 : 40, drag: 8, wind: 0, tile: (R() * 16) | 0, hk: 0 });
    this.flash(p.clone().addScaledVector(dir, 0.3), big ? 2.6 : 1.4, big ? 30 : 16, [1, 0.72, 0.42], 0.05);
    if (R() < (big ? 1 : 0.35)) this.puff(p.clone().addScaledVector(dir, 1.2), { v: this._v.copy(vel).multiplyScalar(0.92).addScaledVector(dir, 4), s0: big ? 0.9 : 0.4, s1: big ? 4.5 : 2.2, gk: 1.4, life: big ? 1.6 : 0.9, drag: 2.2, a: big ? 0.45 : 0.28, c: [0.42, 0.4, 0.37], wind: 0.6 });
  }

  // bullet strikes metal: hot sparks, a puff of paint and smoke
  hitSparks(p, dir, vel) {
    const n = 5 + ((R() * 5) | 0);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(rr(-1, 1), rr(-0.4, 1), rr(-1, 1)).normalize().multiplyScalar(rr(12, 45)).addScaledVector(dir, -rr(5, 20)).addScaledVector(vel, 0.8);
      this.spark(p, v, { life: rr(0.25, 0.7), I: rr(18, 40), w: 0.05 });
    }
    this.flash(p, 2.2, 22, [1, 0.8, 0.55], 0.06);
    this.puff(p, { v: vel.clone().multiplyScalar(0.8), s0: 0.6, s1: 3.2, gk: 2, life: 1.2, drag: 2.5, a: 0.5, c: [0.16, 0.15, 0.14], wind: 0.6 });
  }

  // a round striking sand or stone
  groundHit(p, big = false) {
    const sandC = [0.52, 0.41, 0.29];
    for (let i = 0; i < (big ? 9 : 3); i++) {
      this.puff(p.clone().add(this._v.set(rr(-1, 1), 0.3, rr(-1, 1))), { v: new THREE.Vector3(rr(-3, 3), rr(4, 11) * (big ? 1.6 : 1), rr(-3, 3)), s0: big ? 2.5 : 0.9, s1: big ? 11 : 4.5, gk: 1.1, life: rr(1.6, 3.2), drag: 1.6, grav: 4, a: 0.6, c: sandC, wind: 0.8, ground: 0.4 });
    }
    for (let i = 0; i < (big ? 8 : 2); i++) this.spark(p, new THREE.Vector3(rr(-6, 6), rr(8, 20), rr(-6, 6)), { life: rr(0.15, 0.4), I: 14, w: 0.04 });
  }

  // a fireball in the air or on the ground. scale 1 is an aircraft's fuel and munitions.
  explosion(p, scale = 1, opts = {}) {
    const ground = !!opts.ground;
    const base = opts.vel ? opts.vel.clone().multiplyScalar(0.35) : new THREE.Vector3();
    const s = scale;
    this.flash(p.clone().add(this._v.set(0, 2 * s, 0)), 30 * s, 60, [1, 0.78, 0.5], 0.16);
    this.flash(p, 12 * s, 120, [1, 0.88, 0.7], 0.07);
    this.light(p.clone().add(this._v.set(0, 4 * s, 0)), 9.0e4 * s * s, 1.6, [1, 0.55, 0.22]);
    // fireball: rolling lobes thrown outward, hot cores turning to soot
    const nf = Math.round(46 * s);
    for (let i = 0; i < nf; i++) {
      const d = new THREE.Vector3(rr(-1, 1), ground ? rr(0.05, 1) : rr(-0.8, 1), rr(-1, 1)).normalize();
      const sp = rr(4, 34) * Math.sqrt(s);
      const q = p.clone().addScaledVector(d, rr(0, 3) * s);
      const big = R() < 0.35;
      this.fire(q, { v: d.multiplyScalar(sp).add(base), s0: (big ? rr(5, 8) : rr(2.5, 4.5)) * s, s1: (big ? rr(14, 22) : rr(7, 12)) * s, gk: rr(1.6, 3.2), life: rr(0.9, 2.2), I: rr(8, 16), drag: 2.2, buoy: rr(5, 10), wind: 0.25, hk: 0, rv: rr(-1.2, 1.2), tile: (R() * 16) | 0 });
    }
    // soot rolling out of the fireball, lit from inside at first
    const ns = Math.round(28 * s);
    for (let i = 0; i < ns; i++) {
      const d = new THREE.Vector3(rr(-1, 1), ground ? rr(0.2, 1) : rr(-0.6, 1), rr(-1, 1)).normalize();
      const q = p.clone().addScaledVector(d, rr(1, 6) * s);
      const grey = rr(0.035, 0.09);
      this.puff(q, { v: d.multiplyScalar(rr(4, 16) * Math.sqrt(s)).add(base), s0: rr(6, 10) * s, s1: rr(22, 38) * s, gk: rr(0.35, 0.7), life: rr(7, 13), drag: 0.9, buoy: rr(2.2, 4.5), a: rr(0.75, 0.95), c: [grey * 1.1, grey, grey * 0.9], heat: rr(1.0, 2.2), hk: rr(1.4, 2.4), wind: 1, rv: rr(-0.25, 0.25), ground: ground ? 1 : -1e9 });
    }
    // burning fragments arcing out, each with a thin trail of sparks
    const ne = Math.round(70 * s);
    for (let i = 0; i < ne; i++) {
      const v = new THREE.Vector3(rr(-1, 1), ground ? rr(0.2, 1.2) : rr(-1, 1), rr(-1, 1)).normalize().multiplyScalar(rr(15, 70) * Math.sqrt(s)).add(base);
      this.spark(p, v, { life: rr(1.0, 3.2), I: rr(14, 34), w: rr(0.07, 0.16), drag: 0.35, len: 0.04, c: [1, 0.48, 0.14] });
    }
    // torn panels and spars
    const nd = Math.round((opts.debris ?? 14) * Math.min(1.5, s));
    for (let i = 0; i < nd; i++) this.addDebris(p, new THREE.Vector3(rr(-1, 1), ground ? rr(0.3, 1.3) : rr(-0.5, 1), rr(-1, 1)).normalize().multiplyScalar(rr(10, 42)).add(base), rr(0.25, 1.1) * Math.min(1.4, s), R() < 0.45);
    if (ground) {
      // sand thrown up and the shock rolling out across the ground
      const sandC = [0.55, 0.44, 0.31];
      const g0 = this.world.groundHeight(p.x, p.z);
      for (let i = 0; i < 26 * s; i++) {
        const a = (i / (26 * s)) * Math.PI * 2 + rr(-0.1, 0.1);
        const d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
        this.puff(new THREE.Vector3(p.x + d.x * 4 * s, g0 + 1.5, p.z + d.z * 4 * s), { v: d.clone().multiplyScalar(rr(25, 45) * Math.sqrt(s)).setY(rr(1, 4)), s0: 4 * s, s1: rr(14, 22) * s, gk: 0.8, life: rr(3.5, 6), drag: 1.5, a: 0.55, c: sandC, wind: 1, ground: 1.5 });
      }
      for (let i = 0; i < 12 * s; i++) {
        this.puff(p.clone().add(this._v.set(rr(-3, 3), 0, rr(-3, 3))), { v: new THREE.Vector3(rr(-5, 5), rr(14, 32) * Math.sqrt(s), rr(-5, 5)), s0: 3 * s, s1: rr(10, 16) * s, gk: 0.9, life: rr(3, 5), drag: 1.2, grav: 6, a: 0.7, c: [0.47, 0.37, 0.26], wind: 1, ground: 1 });
      }
      // the wreck keeps burning: a column of black smoke leaning with the wind
      this.burners.push({ p: p.clone().setY(g0 + 0.8), t: 0, life: opts.burn ?? rr(14, 22), acc: 0, accF: 0, s });
    }
    this.shake = Math.max(this.shake, 1);
    return this;
  }

  addDebris(p, v, size, smoking) {
    let d;
    if (this.debris.length >= this.DMAX) d = this.debris.shift(); else d = {};
    Object.assign(d, {
      p: p.clone(), v, q: new THREE.Quaternion().setFromEuler(this._e.set(R() * 6, R() * 6, R() * 6)),
      w: new THREE.Vector3(rr(-9, 9), rr(-9, 9), rr(-9, 9)), s: new THREE.Vector3(size * rr(0.7, 1.4), size * rr(0.6, 1.2), size * rr(0.7, 1.4)),
      t: 0, life: rr(20, 34), rest: false, smoke: smoking ? rr(1.5, 4) : 0, acc: 0, burning: smoking && R() < 0.6,
    });
    this.debris.push(d);
  }

  update(dt, camPos, camFwd, pixelAngle) {
    const gh = this.world.groundHeight;
    this.uniforms.uPixel.value = pixelAngle;
    // lingering wreck fires
    for (let i = this.burners.length - 1; i >= 0; i--) {
      const b = this.burners[i]; b.t += dt;
      if (b.t > b.life) { this.burners.splice(i, 1); continue; }
      const k = 1 - smooth(b.life * 0.5, b.life, b.t);
      b.acc += dt * 16 * k; b.accF += dt * 22 * k;
      while (b.acc > 1) {
        b.acc -= 1;
        const grey = rr(0.03, 0.07);
        this.puff(b.p.clone().add(this._v.set(rr(-2, 2) * b.s, rr(1, 3), rr(-2, 2) * b.s)), { v: new THREE.Vector3(rr(-1, 1), rr(5, 9), rr(-1, 1)), s0: 3 * b.s, s1: rr(16, 28) * b.s, gk: 0.3, life: rr(9, 15), drag: 0.6, buoy: 1.2, a: 0.8 * k, c: [grey * 1.1, grey, grey * 0.92], heat: 1.6, hk: 2.2, wind: 1.1 });
      }
      while (b.accF > 1) {
        b.accF -= 1;
        this.fire(b.p.clone().add(this._v.set(rr(-3, 3) * b.s, rr(0, 1), rr(-3, 3) * b.s)), { v: new THREE.Vector3(rr(-1, 1), rr(3, 7), rr(-1, 1)), s0: rr(1.5, 3) * b.s, s1: rr(3.5, 6) * b.s, gk: 2.5, life: rr(0.5, 1.0), I: rr(7, 12) * k, drag: 1.5, buoy: 4, wind: 0.6, hk: 0 });
      }
      if (b.t < 2 || R() < dt * 6) this.light(b.p.clone().setY(b.p.y + 4), 2600 * b.s * k * rr(0.75, 1.15), 0.14, [1, 0.5, 0.2]);
    }
    // debris physics
    const m = this._m, mesh = this.debrisMesh;
    let k = 0;
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i]; d.t += dt;
      if (d.t > d.life) { this.debris.splice(i, 1); continue; }
      if (!d.rest) {
        d.v.y -= 9.81 * dt; d.v.multiplyScalar(Math.exp(-0.08 * dt));
        d.p.addScaledVector(d.v, dt);
        this._q.setFromEuler(this._e.set(d.w.x * dt, d.w.y * dt, d.w.z * dt)); d.q.multiply(this._q);
        const g = gh(d.p.x, d.p.z) + 0.15 * d.s.y;
        if (d.p.y < g) {
          d.p.y = g;
          if (d.v.y < -4) { d.v.y = -d.v.y * 0.25; d.v.x *= 0.45; d.v.z *= 0.45; d.w.multiplyScalar(0.5); this.puff(d.p.clone(), { v: new THREE.Vector3(0, 2, 0), s0: 1, s1: 4, gk: 1.2, life: 2, drag: 2, a: 0.4, c: [0.52, 0.42, 0.3] }); }
          else { d.rest = true; d.v.set(0, 0, 0); }
        }
        if (d.smoke > 0 && d.t < d.smoke + 3) {
          d.acc += dt * 30;
          while (d.acc > 1) {
            d.acc -= 1;
            const g2 = rr(0.04, 0.1);
            this.puff(d.p.clone().addScaledVector(d.v, -rr(0, 1) / 30), { v: d.v.clone().multiplyScalar(0.25), s0: 0.6 + d.s.x * 0.8, s1: 4 + d.s.x * 5, gk: 0.7, life: rr(3, 6), drag: 1.2, buoy: 1.2, a: 0.7 * (1 - smooth(d.smoke, d.smoke + 3, d.t)), c: [g2, g2 * 0.95, g2 * 0.9], heat: 0, wind: 1 });
            if (d.burning && R() < 0.35) this.fire(d.p.clone(), { v: d.v.clone().multiplyScalar(0.8), s0: 0.4 + d.s.x * 0.6, s1: 0.8 + d.s.x, gk: 4, life: 0.12, I: 12, drag: 1, wind: 0, hk: 0 });
          }
        }
      }
      // wreckage settles into the sand before it is cleared
      const sink = smooth(d.life - 3, d.life, d.t);
      this._s.copy(d.s).multiplyScalar(1 - sink);
      m.compose(d.p, d.q, this._s); mesh.setMatrixAt(k++, m);
    }
    mesh.count = k; mesh.instanceMatrix.needsUpdate = true;
    // short-lived light from flashes and fires
    for (let i = this.flashes.length - 1; i >= 0; i--) { const f = this.flashes[i]; f.t += dt; if (f.t > f.life) this.flashes.splice(i, 1); }
    this.shake = Math.max(0, this.shake - dt * 1.8);
    this.smoke.update(dt, this.wind, gh); this.glow.update(dt, this.wind, gh);
    this.smoke.upload(camPos, camFwd, true); this.glow.upload(camPos, camFwd, false);
  }

  // the brightest few transient lights, for lighting the aircraft and nearby enemies
  brightest(p, n, out) {
    out.length = 0;
    for (const f of this.flashes) {
      const e = 1 - f.t / f.life;
      const I = f.I * e * e;
      const d2 = Math.max(25, f.p.distanceToSquared(p));
      out.push({ p: f.p, I, c: f.c, w: I / d2 });
    }
    out.sort((a, b) => b.w - a.w); out.length = Math.min(out.length, n);
    return out;
  }

  clear() {
    this.wakeTime = 0;
    this.smoke.n = 0; this.glow.n = 0; this.burners.length = 0; this.debris.length = 0; this.flashes.length = 0; this.debrisMesh.count = 0;
  }
}

export { rr, smooth, clamp };
