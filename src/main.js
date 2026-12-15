import * as THREE from 'three';
import { buildWorld, SUN_DIR, SUN_COLOR } from './world.js';
import { buildAircraft, EYE_LOCAL } from './aircraft.js';
import { Mfd } from './instruments.js';
import { Flight } from './flight.js';
import { Sound } from './audio.js';
import { Post } from './post.js';

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const coarse = matchMedia('(pointer: coarse)').matches;
const quality = coarse
  ? { aniso: 4, terrainN: 384, shadowRes: 2048, nearShadowHalf: 220, msaa: 2, maxDpr: 1.25, wingGhosts: 5, acShadow: 1024 }
  : { aniso: 8, terrainN: 720, shadowRes: 4096, nearShadowHalf: 260, msaa: 4, maxDpr: 1.5, wingGhosts: 9, acShadow: 2048 };
const debug = location.hash === '#debug';

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.autoClear = false;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
const post = new Post(renderer, quality);
const camW = new THREE.PerspectiveCamera(62, 1, 2, 160000);
const camC = new THREE.PerspectiveCamera(62, 1, 0.035, 80);
let resScale = 1;
function size() {
  const dpr = Math.min(devicePixelRatio || 1, quality.maxDpr) * resScale;
  const w = Math.max(2, Math.round(innerWidth * dpr)), h = Math.max(2, Math.round(innerHeight * dpr));
  renderer.setPixelRatio(1); renderer.setSize(w, h, false); post.resize(w, h);
  camW.aspect = camC.aspect = innerWidth / innerHeight; camW.updateProjectionMatrix(); camC.updateProjectionMatrix();
}
addEventListener('resize', size);

// ------------------------------------------------------------------ input
const keys = {};
const inp = { pitch: 0, roll: 0, yaw: 0, lift: 0, boost: 0 };
const look = { yaw: 2.5, pitch: 0.16, tyaw: 2.5, tpitch: 0.16 };
let view = 'chase', started = false, paused = false, helpOn = true;
const touch = { l: null, r: null, lx: 0, ly: 0, rx: 0, ry: 0, up: 0, down: 0, boost: 0 };
addEventListener('keydown', (e) => {
  if (e.repeat) return; keys[e.code] = true;
  if (!started) return;
  if (e.code === 'KeyC' || e.code === 'KeyV') toggleView();
  if (e.code === 'KeyH') { helpOn = !helpOn; $('hud').classList.toggle('hide', !helpOn); }
  if (e.code === 'KeyR') respawn();
  if (e.code === 'KeyT') { flight.assist = !flight.assist; sound.click(); }
  if (e.code === 'KeyF') { look.tyaw = 0; look.tpitch = -0.06; }
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
function toggleView() { view = view === 'cockpit' ? 'chase' : 'cockpit'; look.tyaw = look.yaw = 0; look.tpitch = look.pitch = view === 'cockpit' ? -0.06 : 0.12; sound.click(); }
let dragging = false;
canvas.addEventListener('mousedown', () => { if (!started) return; dragging = true; try { const p = canvas.requestPointerLock && canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* refused */ } });
addEventListener('mouseup', () => { dragging = false; });
addEventListener('mousemove', (e) => {
  if (!started) return;
  if (document.pointerLockElement === canvas || dragging) {
    look.tyaw -= e.movementX * 0.0024; look.tpitch -= e.movementY * 0.0024;
    const lim = view === 'cockpit' ? 2.5 : 1e9;
    look.tyaw = Math.max(-lim, Math.min(lim, look.tyaw)); look.tpitch = Math.max(-1.25, Math.min(1.3, look.tpitch));
  }
});
addEventListener('wheel', (e) => { chaseDist = Math.max(12, Math.min(90, chaseDist * (1 + Math.sign(e.deltaY) * 0.1))); }, { passive: true });
// touch: left stick pitch/roll, right half drags the view, buttons for lift
function bindTouch() {
  const pad = $('stick'), knob = $('knob');
  const setStick = (t) => { const r = pad.getBoundingClientRect(); let x = (t.clientX - (r.left + r.width / 2)) / (r.width / 2), y = (t.clientY - (r.top + r.height / 2)) / (r.height / 2); const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } touch.lx = x; touch.ly = y; knob.style.transform = `translate(${x * 34}px,${y * 34}px)`; };
  pad.addEventListener('touchstart', (e) => { e.preventDefault(); touch.l = e.changedTouches[0].identifier; setStick(e.changedTouches[0]); }, { passive: false });
  pad.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === touch.l) setStick(t); }, { passive: false });
  const endL = (e) => { for (const t of e.changedTouches) if (t.identifier === touch.l) { touch.l = null; touch.lx = touch.ly = 0; knob.style.transform = ''; } };
  pad.addEventListener('touchend', endL); pad.addEventListener('touchcancel', endL);
  let last = null;
  canvas.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; touch.r = t.identifier; last = [t.clientX, t.clientY]; }, { passive: true });
  canvas.addEventListener('touchmove', (e) => { for (const t of e.changedTouches) if (t.identifier === touch.r && last) { look.tyaw -= (t.clientX - last[0]) * 0.005; look.tpitch -= (t.clientY - last[1]) * 0.005; look.tpitch = Math.max(-1.25, Math.min(1.3, look.tpitch)); if (view === 'cockpit') look.tyaw = Math.max(-2.5, Math.min(2.5, look.tyaw)); last = [t.clientX, t.clientY]; } }, { passive: true });
  const hold = (id, key) => { const b = $(id); b.addEventListener('touchstart', (e) => { e.preventDefault(); touch[key] = 1; }, { passive: false }); const off = () => { touch[key] = 0; }; b.addEventListener('touchend', off); b.addEventListener('touchcancel', off); };
  hold('bUp', 'up'); hold('bDown', 'down'); hold('bBoost', 'boost');
  $('bView').addEventListener('click', toggleView);
}
function readInput(dt) {
  const k = (c) => (keys[c] ? 1 : 0);
  let p = k('KeyS') + k('ArrowDown') - k('KeyW') - k('ArrowUp');
  let r = k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft');
  let y = k('KeyQ') - k('KeyE');
  let l = k('Space') - (k('ControlLeft') | k('KeyX') | k('KeyZ'));
  let b = k('ShiftLeft') | k('ShiftRight');
  p += touch.ly; r += touch.lx; l += touch.up - touch.down; b = Math.max(b, touch.boost);
  const gp = navigator.getGamepads ? navigator.getGamepads()[0] : null;
  if (gp) {
    const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v);
    r += dz(gp.axes[0] || 0); p += dz(gp.axes[1] || 0); y -= dz(gp.axes[2] || 0);
    l += (gp.buttons[7] ? gp.buttons[7].value : 0) - (gp.buttons[6] ? gp.buttons[6].value : 0); b = Math.max(b, gp.buttons[0] && gp.buttons[0].pressed ? 1 : 0);
  }
  const cl = (v) => Math.max(-1, Math.min(1, v));
  const s = Math.min(1, dt * 7);
  inp.pitch += (cl(p) - inp.pitch) * s; inp.roll += (cl(r) - inp.roll) * s; inp.yaw += (cl(y) - inp.yaw) * s; inp.lift += (cl(l) - inp.lift) * s; inp.boost += (b - inp.boost) * Math.min(1, dt * 3);
}

// ------------------------------------------------------------------ world
let world, craft, flight, acScene, sunLight, dust;
const sound = new Sound();
let chaseDist = 26;
const chaseYaw = { v: 0 };
const headOff = new THREE.Vector3(), headVel = new THREE.Vector3();
let fade = 0, fadeT = 1, time = 0, cabinSun = 1, sunVis = 1;
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler();

function respawn() { flight.reset(); fade = 0; look.tyaw = look.yaw = 0; }

function buildDust() {
  // wind-borne sand streaking past, wrapped in a box around the camera
  const N = coarse ? 1500 : 4500, pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) { pos[i * 3] = Math.random(); pos[i * 3 + 1] = Math.random(); pos[i * 3 + 2] = Math.random(); seed[i] = Math.random(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const m = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uAmt: { value: 0 }, uSun: { value: 1 }, uPx: { value: 1 } },
    vertexShader: `in float aSeed; uniform float uTime, uAmt, uPx; uniform vec3 uCam; out float vA;
      void main(){ const float B = 160.0; vec3 wind = vec3(9.0, 0.4, 3.0);
        vec3 p = position*B + wind*uTime*(0.6 + aSeed) + vec3(0.0, sin(uTime*0.7 + aSeed*40.0)*1.5, 0.0);
        p = mod(p - uCam, B) - B*0.5 + uCam;
        vec4 mv = viewMatrix*vec4(p, 1.0); gl_Position = projectionMatrix*mv;
        float d = -mv.z; gl_PointSize = clamp(uPx*(0.04 + 0.07*aSeed)/max(d, 0.5), 1.0, 4.0);
        vA = uAmt * smoothstep(B*0.5, B*0.3, d) * smoothstep(1.0, 6.0, d) * (0.3 + 0.7*aSeed); }`,
    fragmentShader: `precision highp float; in float vA; out vec4 o; uniform float uSun;
      void main(){ vec2 c = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.1, length(c))*vA; o = vec4(vec3(0.95, 0.80, 0.60)*(0.35 + 0.75*uSun)*a*0.5, a*0.5); }`,
  });
  const p = new THREE.Points(g, m); p.frustumCulled = false; return p;
}

async function init() {
  size();
  const bar = $('bar'), stage = $('stage');
  const labels = { materials: 'Loading scanned materials', terrain: 'Raising the mountains', light: 'Casting mountain shadows', citadel: 'Raising the citadel', aircraft: 'Assembling the aircraft' };
  let stageI = 0;
  const progress = async (s, p) => { if (stage) { stage.textContent = labels[s] || s; stageI = ['materials', 'terrain', 'citadel', 'light', 'aircraft'].indexOf(s); bar.style.width = `${Math.round(((stageI + (p || 0)) / 5.4) * 100)}%`; } await new Promise((r) => setTimeout(r, 16)); };
  world = await buildWorld(renderer, quality, progress);
  Mfd.solids = world.solids.filter((b) => b[2] * b[3] > 9000);
  await progress('aircraft', 0);

  // sky captured once as the aircraft's reflection and fill light
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(world.sky.geometry, world.skyMat.clone()); envSky.material.uniforms.uSunDir = world.shared.uSunDir; envSky.material.uniforms.uDisc = { value: 0 }; envSky.material.uniforms.uTime = world.shared.uTime;
  envSky.frustumCulled = false; envScene.add(envSky);
  const gnd = new THREE.Mesh(new THREE.CircleGeometry(4000, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.62, 0.47, 0.31) })); gnd.position.y = -30; envScene.add(gnd);
  const cubeCam = new THREE.CubeCamera(1, 9000, cubeRT); cubeCam.update(renderer, envScene);
  const pm = new THREE.PMREMGenerator(renderer); const envMap = pm.fromCubemap(cubeRT.texture).texture;

  acScene = new THREE.Scene(); acScene.environment = envMap; acScene.environmentIntensity = 1.0;
  craft = buildAircraft(renderer, cubeRT.texture, quality);
  acScene.add(craft.root);
  sunLight = new THREE.DirectionalLight(new THREE.Color(SUN_COLOR.x, SUN_COLOR.y, SUN_COLOR.z).multiplyScalar(1 / 2.7), 2.7 * Math.PI);
  sunLight.castShadow = true; sunLight.shadow.mapSize.set(quality.acShadow, quality.acShadow);
  const sc = sunLight.shadow.camera; sc.left = -11; sc.right = 11; sc.top = 11; sc.bottom = -11; sc.near = 1; sc.far = 60; sc.updateProjectionMatrix();
  sunLight.shadow.bias = -0.0006; sunLight.shadow.normalBias = 0.012; sunLight.shadow.radius = 1.6;
  acScene.add(sunLight); acScene.add(sunLight.target);
  dust = buildDust(); world.scene.add(dust);

  flight = new Flight(world.groundHeight);
  renderer.compile(acScene, camC); renderer.compile(world.scene, camW);
  bar.style.width = '100%';
  window.__ready = true;
  $('loading').classList.add('hide'); $('begin').classList.remove('hide');
  if (coarse) { document.body.classList.add('touch'); bindTouch(); }
  $('begin').addEventListener('click', () => {
    started = true; view = 'cockpit'; look.tyaw = look.yaw = 0; look.tpitch = look.pitch = -0.06; flight.reset(); sound.start(); $('intro').classList.add('gone'); $('hud').classList.remove('hide'); fadeT = 1;
    setTimeout(() => { if (helpOn) { $('hud').classList.add('dim'); } }, 14000);
  });
  if (debug) { started = true; $('intro').classList.add('gone'); }
  last = performance.now();
  if (!window.__hold) requestAnimationFrame(frame);
}

// ------------------------------------------------------------------ frame
let last = 0, acc = 0, frameAvg = 16, scaleT = 0;
const state = {};
function simulate(dt) {
  readInput(dt);
  acc += dt; const h = 1 / 120; let n = 0;
  const prevGround = flight.onGround, prevCrash = flight.crashed;
  while (acc >= h && n < 8) { flight.step(h, inp); acc -= h; n++; }
  if (n === 8) acc = 0;
  if (!prevGround && flight.onGround) sound.bump(0.3 + flight.hardLanding);
  if (!prevCrash && flight.crashed) { sound.bump(1.6); fadeT = 0; }
  if (flight.crashed && flight.crashT > 1.6) { respawn(); fadeT = 1; }
}
function placeCameras(dt) {
  craft.root.position.copy(flight.pos); craft.root.quaternion.copy(flight.quat); craft.root.updateMatrixWorld(true);
  const s = Math.min(1, dt * 12); look.yaw += (look.tyaw - look.yaw) * s; look.pitch += (look.tpitch - look.pitch) * s;
  const sp = flight.speed;
  if (view === 'cockpit') {
    // the head lags the airframe a little and shakes with the wing beat
    tmpV.copy(flight.accelBody).multiplyScalar(-0.0016); tmpV.y += 9.81 * 0.0016; tmpV.clampLength(0, 0.05);
    headVel.addScaledVector(tmpV.sub(headOff), dt * 90).multiplyScalar(Math.max(0, 1 - dt * 12)); headOff.addScaledVector(headVel, dt);
    const ph = craft.phaseRef(), vib = 0.0012 * (0.3 + flight.power) * Math.min(1, flight.beat / 4);
    tmpV2.copy(EYE_LOCAL).add(headOff); tmpV2.y += Math.sin(ph) * vib + Math.sin(ph * 2.0 + 1.0) * vib * 0.5; tmpV2.x += Math.sin(ph * 0.5 + 2.0) * vib * 0.4;
    // lean into the look direction a little, like a pilot peering round a frame
    tmpV2.x += -Math.sin(look.yaw) * 0.06; tmpV2.z += (1 - Math.cos(look.yaw)) * 0.05;
    camC.position.copy(tmpV2).applyMatrix4(craft.root.matrixWorld);
    tmpE.set(look.pitch, look.yaw, flight.rates.z * -0.02, 'YXZ'); tmpQ.setFromEuler(tmpE);
    camC.quaternion.copy(flight.quat).multiply(tmpQ);
    camC.fov = 66 + Math.min(8, sp * 0.06);
  } else {
    // chase: yaw follows the aircraft with a soft spring; the mouse orbits
    let dy = flight.heading - chaseYaw.v; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); chaseYaw.v += dy * Math.min(1, dt * 2.4);
    const yaw = chaseYaw.v + look.yaw, pit = look.pitch;
    tmpV.set(Math.sin(yaw) * Math.cos(pit), Math.sin(pit), Math.cos(yaw) * Math.cos(pit)).multiplyScalar(chaseDist);
    camC.position.copy(flight.pos).add(tmpV); camC.position.y += 2.0;
    const g = world.groundHeight(camC.position.x, camC.position.z) + 2.5; if (camC.position.y < g) camC.position.y = g;
    tmpV2.copy(flight.pos); tmpV2.y += 1.2; camC.up.set(0, 1, 0); camC.lookAt(tmpV2);
    camC.fov = 52 + Math.min(10, sp * 0.08);
  }
  camC.near = view === 'cockpit' ? 0.035 : 2; camC.far = view === 'cockpit' ? 80 : 160000;
  camC.updateProjectionMatrix(); camC.updateMatrixWorld(true);
  camW.position.copy(camC.position); camW.quaternion.copy(camC.quaternion); camW.fov = camC.fov; camW.updateProjectionMatrix(); camW.updateMatrixWorld(true);
}
function render(dt) {
  time += dt;
  world.shared.uTime.value = time; world.updateTraffic(time);
  // how much sun reaches the aircraft (mountain and citadel shadows)
  const sv = world.sunAt(flight.pos); sunVis += (sv - sunVis) * Math.min(1, dt * 6);
  sunLight.intensity = 2.7 * Math.PI * sunVis;
  sunLight.target.position.copy(flight.pos); sunLight.position.copy(flight.pos).addScaledVector(SUN_DIR, 30); sunLight.target.updateMatrixWorld();
  // sun through the canopy onto the cabin floor: strongest when the sun is high in the pilot's sky
  tmpV.copy(SUN_DIR).applyQuaternion(tmpQ.copy(flight.quat).invert()); cabinSun = Math.max(0.25, tmpV.y + 0.4);
  Object.assign(state, { speed: flight.speed, alt: flight.pos.y, agl: flight.agl, vs: flight.vs, beat: flight.beat, power: flight.power, pitch: flight.pitch, roll: flight.roll, heading: flight.heading, headingDeg: -flight.heading * 180 / Math.PI, x: flight.pos.x, z: flight.pos.z, sweep: flight.sweep, fwd: Math.min(1, flight.fwdSpeed / 60), inPitch: inp.pitch, inRoll: inp.roll, inYaw: inp.yaw, inLift: inp.lift, sun: sunVis, cabinSun, assist: flight.assist, crashed: flight.crashed });
  craft.update(dt, state);
  craft.setInside(view === 'cockpit');
  sound.update(state, view === 'cockpit');
  // focus of the near shadow map: ahead of the camera, on the ground
  tmpV.set(0, 0, -1).applyQuaternion(camW.quaternion); tmpV2.copy(camW.position).addScaledVector(tmpV, 150); tmpV2.y = Math.min(tmpV2.y, 220);
  world.updateNearShadow(tmpV2);
  world.shared.uCraftP.value.copy(flight.pos); world.shared.uCraftF.value.set(0, 0, -1).applyQuaternion(flight.quat);
  const du = dust.material.uniforms; du.uTime.value = time; du.uCam.value.copy(camW.position); du.uPx.value = post.h * 1.2;
  du.uAmt.value = Math.max(0, 1 - flight.agl / 500) * 0.55; du.uSun.value = sunVis;

  fade += (fadeT - fade) * Math.min(1, dt * (fadeT > fade ? 1.2 : 5));
  // sun position on screen for the lens glare
  tmpV.copy(camW.position).addScaledVector(SUN_DIR, 1000).project(camW);
  const fu = post.final.uniforms; fu.sunUv.value.set(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5);
  const onScreen = tmpV.z < 1 && Math.abs(tmpV.x) < 1.3 && Math.abs(tmpV.y) < 1.3 ? 1 : 0;
  fu.sunVis.value += (onScreen * sunVis - fu.sunVis.value) * Math.min(1, dt * 6);
  // exposure: the pilot's eye opens up slightly in shade
  const expT = 0.66 + 0.22 * (1 - sunVis);
  post.exposure += (expT - post.exposure) * Math.min(1, dt * (expT < post.exposure ? 2.5 : 1.0));

  renderer.setRenderTarget(post.main); renderer.clear();
  renderer.render(world.scene, camW);
  if (view === 'cockpit') renderer.clearDepth();
  renderer.render(acScene, camC);
  post.render(time, fade);
}
function frame(now) {
  requestAnimationFrame(frame);
  const raw = now - last; last = now;
  const dt = Math.min(0.05, raw / 1000);
  if (started && !paused) simulate(dt); else if (flight) { // idle orbit behind the title
    flight.step(1 / 120, { pitch: 0, roll: 0.0, yaw: 0, lift: 0, boost: 0 }); if (flight.crashed || flight.pos.z < 2300) flight.reset();
  }
  placeCameras(dt);
  render(dt);
  // hold frame rate by scaling resolution
  frameAvg += (raw - frameAvg) * 0.05; scaleT += dt;
  if (scaleT > 2.5 && !debug) { scaleT = 0; const old = resScale; if (frameAvg > 24 && resScale > 0.55) resScale = Math.max(0.55, resScale * 0.86); else if (frameAvg < 15 && resScale < 1) resScale = Math.min(1, resScale * 1.1); if (old !== resScale) size(); }
}

// debug hooks used by the headless frame checks
window.__shot = (o) => {
  if (o.pos) { flight.pos.set(...o.pos); flight.quat.setFromEuler(new THREE.Euler(o.pitch || 0, o.yaw || 0, o.roll || 0, 'YXZ')); flight.vel.set(0, 0, -(o.speed ?? 40)).applyQuaternion(flight.quat); flight.speed = o.speed ?? 40; flight.fwdSpeed = flight.speed; flight.pitch = o.pitch || 0; flight.roll = o.roll || 0; flight.heading = o.yaw || 0; flight.agl = flight.pos.y - 2.2 - world.groundHeight(flight.pos.x, flight.pos.z); }
  view = o.view || 'cockpit'; look.yaw = look.tyaw = o.lookYaw || 0; look.pitch = look.tpitch = o.lookPitch ?? -0.06; chaseYaw.v = (o.yaw || 0) + (o.orbit || 0); if (o.dist) chaseDist = o.dist;
  sunVis = world.sunAt(flight.pos); post.exposure = 0.66 + 0.22 * (1 - sunVis); fade = fadeT = 1; headOff.set(0, 0, 0);
  for (let i = 0; i < (o.frames || 3); i++) { placeCameras(0.016); if (o.fov) { camC.fov = camW.fov = o.fov; camC.updateProjectionMatrix(); camW.updateProjectionMatrix(); } render(0.016); }
  return canvas.toDataURL('image/jpeg', 0.92);
};
init();
