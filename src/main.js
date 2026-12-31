import { sorties, Sortie, best } from './missions.js';
import * as THREE from 'three';
import { renderSize, adaptiveScale } from './resolution.js';
import { buildWorld, TIME_OF_DAY } from './world.js';
import { buildAircraft, EYE_LOCAL } from './aircraft.js';
import { Mfd } from './instruments.js';
import { Flight } from './flight.js';
import { Sound } from './audio.js';
import { Recorder } from './recorder.js';
import { Post, daylightExposure } from './post.js';
import { Combat } from './combat.js';

const $ = (id) => document.getElementById(id);
const canvas = $('c');
const coarse = matchMedia('(pointer: coarse)').matches;
const quality = coarse
  ? { mobile:true, aniso: 2, terrainN: 320, shadowRes: 1536, nearShadowHalf: 220, msaa: 2, wingGhosts: 2, acShadow: 1024 }
  : { mobile:false, aniso: 4, terrainN: 544, shadowRes: 2560, nearShadowHalf: 260, msaa: 4, wingGhosts: 2, acShadow: 1536 };
const debug = location.hash === '#debug';

const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.autoClear = false;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
const post = new Post(renderer, quality);
const camW = new THREE.PerspectiveCamera(62, 1, 2, 160000);
const camC = new THREE.PerspectiveCamera(62, 1, 0.035, 80);
const resolution = $('resolution');
resolution.value = 'auto';
const maxDimension = Math.min(renderer.capabilities.maxTextureSize,
  renderer.getContext().getParameter(renderer.getContext().MAX_RENDERBUFFER_SIZE));
let resScale = 1;
resolution.addEventListener('change', () => {
  resScale = 1; frameAvg = 16; scaleT = 0; needsResize = true;
});
function size() {
  const [w,h] = renderSize(innerWidth,innerHeight,devicePixelRatio || 1,coarse,resolution.value,resScale,maxDimension);
  $('render-size').value = w + ' × ' + h;
  const adaptive = resolution.value === "auto";
  if (post.adaptive !== adaptive || canvas.width !== w || canvas.height !== h || post.w !== w || post.h !== h) {
    renderer.setSize(w, h, false);
    post.resize(w, h, adaptive);
  }
  needsResize = false;
  camW.aspect = camC.aspect = innerWidth / innerHeight; camW.updateProjectionMatrix(); camC.updateProjectionMatrix();
}
let needsResize = false;
addEventListener('resize', () => { needsResize = true; });

// ------------------------------------------------------------------ input
const keys = {};
const inp = { pitch: 0, roll: 0, yaw: 0, lift: 0, boost: 0, brake: 0 };
const look = { yaw: 2.5, pitch: 0.16, tyaw: 2.5, tpitch: 0.16 };
const cameraSelect = $('scene-camera'), lensSelect = $('scene-lens');
const cameraViews = [...cameraSelect.options].map((option) => option.value);
const exteriorShots = {
  chase: { yaw: 0, pitch: 0.12, distance: 1, fov: 52 },
  wing: { yaw: 1.20, pitch: 0.12, distance: 1.38, fov: 42 },
  front: { yaw: Math.PI - 0.20, pitch: 0.08, distance: 1.48, fov: 41 },
  high: { yaw: -0.58, pitch: 0.63, distance: 3.45, fov: 53 },
};
let view = 'chase', started = false, paused = false;
const fire = { mg: false, cannon: false, mouseMg: false, mouseCannon: false, btnMg: false, btnCannon: false };
let combat = null, recorder = null;
let exposureEV = 0.15;
const touch = { l: null, r: null, lx: 0, ly: 0, boost: false, brake: 0 };
addEventListener('keydown', (e) => {
  if (e.repeat || !started) return;
  if(combat?.sortie?.done||combat?.overShown){
    if(e.code==='KeyR')restartMission();
    if(e.code==='Escape')chooseMission();
    return;
  }
  if (e.code === 'KeyG') { toggleScene(); return; }
  
  if (e.code === 'Escape' && !$('scene-panel').hidden) { toggleScene(false); return; }
  if (e.target instanceof Node && $('scene-panel').contains(e.target)) return;
  keys[e.code] = true;
  if (e.code === 'KeyC' || e.code === 'KeyV') toggleView();
  if (e.code === 'KeyR' && combat && combat.dead) restartMission();
  if (e.code === 'KeyT') { flight.assist = !flight.assist; sound.click(); }
  if (e.code === 'KeyF') { look.tyaw = 0; look.tpitch = cockpitLook; }
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; for (const k in fire) fire[k] = false; });
function resetLook() {
  look.tyaw = look.yaw = 0;
  look.tpitch = look.pitch = view === 'cockpit' ? cockpitLook : exteriorShots[view].pitch;
  chaseYaw.v = flight.heading;
}
function setView(next) {
  releasePointer();
  view = next;
  cameraSelect.value = next;
  $('pilot-field').hidden = next !== 'cockpit';
  $('scene-lens-field').hidden = next === 'cockpit';
  resetLook();
}
function toggleView() {
  setView(cameraViews[(cameraViews.indexOf(view) + 1) % cameraViews.length]);
  sound.click();
}
function toggleScene(open = $('scene-panel').hidden) {
  if (open && document.pointerLockElement) document.exitPointerLock();
  releasePointer();
  for (const code in keys) keys[code] = false;
  resetStick();
  touch.r = null;
  touch.brake = 0;
  for (const k in fire) fire[k] = false;
  $('bGun').classList.remove('on'); $('bCannon').classList.remove('on');
  paused = open;
  $('scene-panel').hidden = !open;
  $('scene-toggle').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('scene-open', open);
  if (!open && $('scene-panel').contains(document.activeElement)) $('scene-toggle').focus();
}
let dragging = false;
const pointer = new THREE.Vector2();
let aiming = false, tap = null;
function aimAt(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.set(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height);
  aiming = true;
}
function releasePointer() {
  dragging = aiming = false; tap = null;
  fire.mouseMg = fire.mouseCannon = false;
}
addEventListener('blur',releasePointer);
canvas.addEventListener('contextmenu', e=>e.preventDefault());
canvas.addEventListener('pointerdown', e=>{
  if (!started || paused || e.pointerType==='touch') return;
  e.preventDefault();
  canvas.setPointerCapture(e.pointerId);
  if (e.button===1 || (e.button===0 && e.altKey)) {
    dragging = true; aiming = false; return;
  }
  aimAt(e);
  if (e.button===0) { fire.mouseMg = true; tap = pointer.clone(); }
  if (e.button===2) fire.mouseCannon = true;
});
canvas.addEventListener('pointermove',e=>{
  if (!started || paused || e.pointerType==='touch') return;
  if (!dragging) { aimAt(e); return; }
  look.tyaw -= e.movementX*0.0024; look.tpitch -= e.movementY*0.0024;
  const lim = view==='cockpit' ? 2.5 : 1e9;
  look.tyaw = Math.max(-lim,Math.min(lim,look.tyaw));
  look.tpitch = Math.max(-1.25,Math.min(1.3,look.tpitch));
});
canvas.addEventListener('pointerup',e=>{
  if (e.pointerType==='touch') return;
  fire.mouseMg = fire.mouseCannon = dragging = false;
});
canvas.addEventListener('pointercancel',releasePointer);
canvas.addEventListener('pointerleave',e=>{
  if (e.pointerType!=='touch' && !canvas.hasPointerCapture(e.pointerId)) releasePointer();
});
canvas.addEventListener('wheel', (e) => { chaseDist = Math.max(12, Math.min(90, chaseDist * (1 + Math.sign(e.deltaY) * 0.1))); }, { passive: true });
// touch: left stick pitch/roll, right half drags the view, buttons for lift
function resetStick() {
  touch.l = null;
  touch.lx = touch.ly = 0;
  touch.boost = false;
  $('stick').classList.remove('dashing');
  $('knob').style.transform = '';
}
function bindTouch() {
  const pad = $('stick'), knob = $('knob');
  function setStick(t) {
    const rect = pad.getBoundingClientRect();
    const radius = rect.width / 2;
    const dx = (t.clientX - rect.left - radius) / radius;
    const dy = (t.clientY - rect.top - radius) / radius;
    const distance = Math.hypot(dx, dy);
    const x = dx / Math.max(1, distance);
    const y = dy / Math.max(1, distance);
    // Soft centre for lining up shots, full authority near the rim.
    const amount = THREE.MathUtils.clamp((distance - 0.09) / 0.91, 0, 1);
    const response = amount * (0.52 + 0.48 * amount) / Math.max(distance, 0.09);
    touch.lx = dx * response;
    touch.ly = dy * response;
    // A wider release threshold lets the pilot steer through a dash.
    touch.boost = touch.boost ? dy <= -0.76 && y < -0.55 : dy <= -0.95 && y < -0.80;
    pad.classList.toggle('dashing', touch.boost);
    const travel = radius - knob.offsetWidth / 2;
    knob.style.transform = `translate(${x * travel}px,${y * travel}px)`;
  }
  pad.addEventListener('touchstart', e => {
    e.preventDefault();
    if (touch.l !== null) return;
    touch.l = e.changedTouches[0].identifier;
    setStick(e.changedTouches[0]);
  }, { passive: false });
  pad.addEventListener('touchmove', e => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === touch.l) setStick(t);
  }, { passive: false });
  function endStick(e) {
    for (const t of e.changedTouches) if (t.identifier === touch.l) resetStick();
  }
  pad.addEventListener('touchend', endStick);
  pad.addEventListener('touchcancel', endStick);
  addEventListener('blur', () => { resetStick(); touch.brake = 0; });
  let last = null, touchAim = false;
  canvas.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; touch.r = t.identifier; touchAim = fire.btnMg; if (touchAim) aimAt(t); else aiming=false; last = [t.clientX, t.clientY]; }, { passive: true });
  canvas.addEventListener('touchmove', (e) => { for (const t of e.changedTouches) if (t.identifier === touch.r && last) { if (touchAim || fire.btnMg) { touchAim=true; aimAt(t); continue; } look.tyaw -= (t.clientX - last[0]) * 0.005; look.tpitch -= (t.clientY - last[1]) * 0.005; look.tpitch = Math.max(-1.25, Math.min(1.3, look.tpitch)); if (view === 'cockpit') look.tyaw = Math.max(-2.5, Math.min(2.5, look.tyaw)); last = [t.clientX, t.clientY]; } }, { passive: true });
  const endLook = e => {
    for (const t of e.changedTouches) if (t.identifier === touch.r) {
      touch.r=null; last=null; touchAim=false; aiming=false;
    }
  };
  canvas.addEventListener('touchend',endLook);
  canvas.addEventListener('touchcancel',endLook);
  const hold = (id, key) => { const b = $(id); b.addEventListener('touchstart', (e) => { e.preventDefault(); touch[key] = 1; }, { passive: false }); const off = () => { touch[key] = 0; }; b.addEventListener('touchend', off); b.addEventListener('touchcancel', off); };
  hold('bBrake','brake');
}
function bindFireButtons() {
  // pointer events cover touch and mouse; each button tracks its own pointers so both can be held at once
  for (const [id, key] of [['bGun', 'btnMg'], ['bCannon', 'btnCannon']]) {
    const b = $(id), held = new Set();
    const down = (e) => { e.preventDefault(); held.add(e.pointerId); try { b.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } fire[key] = true; b.classList.add('on'); };
    const up = (e) => { held.delete(e.pointerId); if (!held.size) { fire[key] = false; b.classList.remove('on'); } };
    b.addEventListener('pointerdown', down); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }
}
function readInput(dt) {
  const k = (c) => (keys[c] ? 1 : 0);
  let p = k('KeyS') + k('ArrowDown') - k('KeyW') - k('ArrowUp');
  let r = k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft');
  let y = k('KeyQ') - k('KeyE');
  let l = k('Space') - (k('ControlLeft') | k('KeyX') | k('KeyZ'));
  let b = k('ShiftLeft') | k('ShiftRight');
  if (touch.l !== null) {
    // Command a bounded bank and pitch instead of continuously rolling.
    // Ease out of the dive as the thumb approaches the dash zone.
    const dive = 1 - THREE.MathUtils.smoothstep(-touch.ly, 0.56, 0.93);
    const targetPitch = touch.boost ? 0 : touch.ly * dive * 0.52;
    p += (targetPitch - flight.pitch) * 2.7;
    r += (touch.lx * 0.92 + flight.roll) * 1.85;
    y -= touch.lx * 0.38;
    if (touch.boost) b = 1;
    const hover = 1 - THREE.MathUtils.smoothstep(flight.fwdSpeed, 4, 22);
    l += Math.max(hover * touch.ly, flight.agl < 3 ? Number(touch.boost) : -1);
  }
  const gp = navigator.getGamepads ? navigator.getGamepads()[0] : null;
  if (gp) {
    const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v);
    r += dz(gp.axes[0] || 0); p += dz(gp.axes[1] || 0); y -= dz(gp.axes[2] || 0);
    l += (gp.buttons[7] ? gp.buttons[7].value : 0) - (gp.buttons[6] ? gp.buttons[6].value : 0); b = Math.max(b, gp.buttons[0] && gp.buttons[0].pressed ? 1 : 0);
  }
  inp.brake = !!(k('KeyB') || touch.brake || gp?.buttons[3]?.pressed);
  if (inp.brake) b = 0;
  inp.dash = b > 0;
  fire.mg = !!(keys.KeyJ || keys.Enter || fire.mouseMg || fire.btnMg || (gp && gp.buttons[5] && gp.buttons[5].pressed) || (gp && gp.buttons[2] && gp.buttons[2].pressed));
  fire.cannon = !!(keys.KeyK || fire.mouseCannon || fire.btnCannon || (gp && gp.buttons[4] && gp.buttons[4].pressed) || (gp && gp.buttons[1] && gp.buttons[1].pressed));
  const cl = (v) => Math.max(-1, Math.min(1, v));
  const s = Math.min(1, dt * 7);
  inp.pitch += (cl(p) - inp.pitch) * s; inp.roll += (cl(r) - inp.roll) * s; inp.yaw += (cl(y) - inp.yaw) * s; inp.lift += (cl(l) - inp.lift) * s; inp.boost += (b - inp.boost) * (1 - Math.exp(-dt * 10));
}

// ------------------------------------------------------------------ world
let world, craft, flight, acScene, sunLight;
const sound = new Sound();
let chaseDist = 26;
const chaseYaw = { v: 0 };
const headOff = new THREE.Vector3(), headVel = new THREE.Vector3();
let time = 0, cabinSun = 1, sunVis = 1;
const cockpitLook = -0.139;
let inspect = 0;
const pilotAngle = $('pilot-angle');
const weather = $('weather');
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler();

let selected=sorties.find(mission => mission.id === 'endless');
let hintRemaining = 0;
// Each insignia describes the manoeuvre through the same 36-unit aperture.
const insignia={
  race:'M3 26H33M6 23V16A12 12 0 0 1 30 16V23M11 23V16A7 7 0 0 1 25 16V23M18 33V16M14 20L18 16L22 20',
  evade:'M3 16Q18 1 33 16Q18 31 3 16ZM14 16A4 4 0 1 0 22 16A4 4 0 1 0 14 16M7 31L29 3',
  strike:'M18 3L33 18L18 33L3 18ZM18 10V1M18 26V35M10 18H1M26 18H35M14 18L18 14L22 18L18 22Z',
  rescue:'M3 27H33M8 31H28M12 17A6 6 0 1 1 24 17A6 6 0 0 1 12 17M18 3V11M8 8A14 14 0 0 0 5 22M28 8A14 14 0 0 1 31 22',
  endless:'M3 27L18 5L33 27L18 21ZM3 17L18 11L33 17M18 21V33M10 28L18 25L26 28'
};
const missionButtons=sorties.map((spec,i)=>{
  const button=document.createElement('button');
  button.type='button';
  button.innerHTML='<small></small><svg viewBox="0 0 36 36" aria-hidden="true"><path d="'+insignia[spec.id]+'"/></svg><strong>'+spec.name+'</strong><span>'+spec.role+'</span><i></i>';
  button.onclick=()=>selectMission(spec);
  $('sorties').append(button);
  return button;
});
function selectMission(spec){
  selected=spec;
  missionButtons.forEach((b,i)=>{
    b.setAttribute('aria-pressed',String(sorties[i]===spec));
    const cleared=best(sorties[i].id)>0;
    b.firstElementChild.textContent=cleared?'✓':'0'+(i+1);
    b.classList.toggle('cleared',cleared);
  });
  $('brief').textContent=coarse?spec.brief:spec.brief.replace('Hold Dash','Hold Shift')
    .replace('brake below','hold B to brake below').replace('Hover over','Use B to slow. Hover over');
  $('progress').textContent=sorties.filter(s=>s.limit&&best(s.id)).length+' / 4 cleared';
  const record=best(spec.id);
  $('record').textContent=record?'Best flight  '+record.toFixed(2)+' s':'';
}
selectMission(selected);
function chooseMission(){
  toggleScene(false);
  if(recorder?.on) recorder.stop();
  started=false;
  combat.started=false;
  combat.reset(); respawn(); setView('chase');
  look.tyaw=look.yaw=2.5; look.tpitch=look.pitch=0.16;
  document.body.classList.remove('objective');
  for(const id of ['status','fire','scene-controls'])$(id).classList.add('hide');
  $('intro').classList.remove('gone'); $('intro').inert=false;
  selectMission(selected);
  $('begin').focus({preventScroll:true});
}
function restartMission(){
  if (!started) {
    hintRemaining = 6;
    document.body.classList.add('show-controls');
  }
  tap = null;
  aiming = false;
  toggleScene(false);
  started=true;
  $('intro').inert=true;
  $('intro').classList.add('gone');
  $('scene-controls').classList.remove('hide');
  $('status').classList.remove('hide');
  $('fire').classList.toggle('hide',!selected.armed);
  document.body.classList.toggle('objective',selected.id!=='endless');
  $('result').textContent='Shot down';
  $('resultDetail').textContent='';
  $('over').classList.remove('win');
  for(const k in inp) inp[k]=0;
  acc=0; inspect=0; deathView=false;
  respawn();
  flight.assist=true;
  combat.reset(); combat.started=true;
  combat.sortie=new Sortie(selected,combat);
  sunVis=world.sunAt(flight.pos);
  setView('cockpit');
}
function debrief(m){
  combat.overShown=true;
  releasePointer();
  $('banner').classList.remove('show');
  $('result').textContent=selected.name+(m.win?'  /  Complete':'  /  Failed');
  $('overStats').textContent=m.reason;
  $('resultDetail').textContent=m.elapsed.toFixed(2)+' s   ·   '+Math.round(combat.health)+'% hull'+(m.record?'   ·   Personal best':'');
  $('over').classList.toggle('win',m.win);
  $('over').classList.remove('hide');
  document.body.classList.add('over');
  if(m.win)sound.click();
  $('again').focus({preventScroll:true});
}
function respawn() {
  post.releaseHistory();
  flight.reset();
  resetLook();
  headOff.set(0, 0, 0);
  headVel.set(0, 0, 0);
  sunVis = world.sunAt(flight.pos);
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

  // Capture the current sky for the canopy and aircraft reflections.
  const cubeRT = new THREE.WebGLCubeRenderTarget(coarse ? 128 : 256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(world.sky.geometry, world.skyMat.clone());
  envSky.material.uniforms = { ...world.skyMat.uniforms, uDisc: { value: 0 } };
  envSky.frustumCulled = false; envSky.renderOrder = -10; envScene.add(envSky);
  const gnd = new THREE.Mesh(new THREE.CircleGeometry(4000, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
  gnd.position.y = -30; envScene.add(gnd);
  const cubeCam = new THREE.CubeCamera(1, 9000, cubeRT);
  const pm = new THREE.PMREMGenerator(renderer);
  let envTarget;
  acScene = new THREE.Scene();
  function refreshReflections() {
    const day = world.shared.uDaylight.value;
    gnd.material.color.setRGB(0.31, 0.255, 0.184).multiplyScalar(1 + Math.min(0, day)*0.70 + Math.max(0, day)*0.60);
    cubeCam.update(renderer, envScene);
    const previous = envTarget;
    envTarget = pm.fromCubemap(cubeRT.texture);
    acScene.environment = envTarget.texture;
    previous?.dispose();
  }
  refreshReflections();
  craft = buildAircraft(renderer, cubeRT.texture, quality, world.sunDirection);
  craft.glassMat.uniforms.uGround = world.shared.uHM;
  const center = world.shared.uHMC.value;
  craft.glassMat.uniforms.uMap.value.set(center.x,center.y,0.5/world.shared.uHMHalf.value);
  await craft.ready;
  acScene.add(craft.root);
  sunLight = new THREE.DirectionalLight(new THREE.Color().fromArray(TIME_OF_DAY.rim.color).multiplyScalar(1 / 2.7), 2.7 * Math.PI);
  sunLight.castShadow = true; sunLight.shadow.mapSize.set(quality.acShadow, quality.acShadow);
  const sc = sunLight.shadow.camera; sc.left = -15; sc.right = 15; sc.top = 15; sc.bottom = -15; sc.near = 1; sc.far = 60; sc.updateProjectionMatrix();
  sunLight.shadow.bias = -0.0006; sunLight.shadow.normalBias = 0.019; sunLight.shadow.radius = 1.6;
  acScene.add(sunLight); acScene.add(sunLight.target);

  flight = new Flight(world.groundHeight);
  combat = new Combat({ renderer, world, flight, craft, sound, acScene, quality, coarse });
  world.shared.uDust.value = 0.83;
  $('scene-toggle').addEventListener('click', () => toggleScene());
  bindFireButtons();
  $('gate-run').addEventListener('click', chooseMission);
  $('missions').addEventListener('click', chooseMission);
  $('again').addEventListener('click', restartMission);
  $('restart').addEventListener('click', () => { toggleScene(false); restartMission(); });
  recorder = new Recorder({
    canvas, hud: hudc, sound, combat,
    note: (t) => { $('recNote').textContent = t; },
    onChange: (on, saved) => {
      document.body.classList.toggle('rec', on);
      $('recBtn').textContent = on ? 'Stop and save' : 'Record video';
      if (saved) $('recSave').hidden = false;
    },
  });
  if (!recorder.ok) { $('recBtn').disabled = true; $('recBtn').textContent = 'Recording not supported'; }
  // Record closes the menu and films from the next frame; pressing it while filming stops and saves
  $('recBtn').addEventListener('click', () => { if (recorder.on) { recorder.stop(); return; } toggleScene(false); recorder.start(); });
  $('recSave').addEventListener('click', () => recorder.save());
  $('recdot').addEventListener('click', () => recorder.stop());
  window.__rec = recorder;
  renderer.compile(acScene, camC); renderer.compile(world.scene, camW); renderer.compile(combat.raiders.scene, camW); renderer.compile(combat.fx.scene, camW);
  window.__combat = combat; window.__camW = camW;
  bar.style.width = '100%';
  window.__ready = true;
  $('loading').classList.add('hide'); $('begin').classList.remove('hide');
  if (coarse) { document.body.classList.add('touch'); bindTouch(); }
  $('begin').addEventListener('click', () => {sound.start();restartMission();});
  if (debug) { started = true; setView('cockpit'); $('intro').classList.add('gone'); $('scene-controls').classList.remove('hide'); for (const id of ['status', 'fire']) $(id).classList.remove('hide'); combat.reset(); combat.started = true; }
  last = performance.now();
  if (!window.__hold) requestAnimationFrame(frame);
}

function bindSceneControls(refreshReflections) {
  const timeSelect = $('scene-time'), dust = $('scene-dust'), exposure = $('scene-exposure');
  let timeOfDay = 'rim';
  timeSelect.value = timeOfDay;
  let pending = 0;
  function updateTime() {
    cancelAnimationFrame(pending);
    if (timeSelect.value === timeOfDay) return;
    // Let the select paint before loading the new terrain shadows.
    pending = requestAnimationFrame(() => {
      timeOfDay = timeSelect.value;
      world.setTimeOfDay(TIME_OF_DAY[timeOfDay]);
      sunLight.color.setRGB(world.sunColor.x, world.sunColor.y, world.sunColor.z).multiplyScalar(1 / 2.7);
      sunVis = world.sunAt(flight.pos);
      combat.fx.clearSunCache();
      refreshReflections();
    });
  }
  function updateLevels() {
    $('angle-value').value = pilotAngle.value + '°' + (pilotAngle.value === '74' ? ' · Wide' : '');
    world.shared.uDust.value = Number(dust.value) / 100;
    exposureEV = Number(exposure.value);
    $('scene-dust-value').value = dust.value + '%';
    $('scene-exposure-value').value = (exposureEV > 0 ? '+' : '') + exposureEV.toFixed(1) + ' EV';
  }
  $('scene-toggle').addEventListener('click', () => toggleScene());
  timeSelect.addEventListener('change', updateTime);
  pilotAngle.addEventListener('input', updateLevels);
  dust.addEventListener('input', updateLevels);
  exposure.addEventListener('input', updateLevels);
  cameraSelect.addEventListener('change', () => setView(cameraSelect.value));
  $('scene-reset').addEventListener('click', () => {
    timeSelect.value = 'rim';
    $('sampling').value = 'standard'; pilotAngle.value = 74; weather.value = '1';
    dust.value = 100;
    exposure.value = 0;
    lensSelect.value = 'auto';
    chaseDist = 26;
    updateTime();
    updateLevels();
    setView('cockpit');
  });
}

// ------------------------------------------------------------------ frame
let last = 0, acc = 0, frameAvg = 16, scaleT = 0;
const state = {};
let deathView = false;
function simulate(dt) {
  if(combat.overShown)return;
  if (hintRemaining > 0) {
    hintRemaining = Math.max(0, hintRemaining - dt);
    if (!hintRemaining) document.body.classList.remove('show-controls');
  }
  readInput(dt);
  if (combat.downed && !combat.dead) { combat.downT = (combat.downT || 0) + dt; combat.downInput(inp, combat.downT); flight.assist = false; }
  if (!combat.downed && !combat.dead) flight.updateSkim(dt, inp.dash);
  else flight.surge = 0;
  acc += dt; const h = 1 / 120; let n = 0;
  const beforeZ = flight.pos.z, beforeSweep = flight.sweep;
  const prevGround = flight.onGround, prevCrash = flight.crashed;
  while (acc >= h && n < 8) { flight.step(h, inp); acc -= h; n++; }
  if (n === 8) acc = 0;
  if (beforeSweep < 0.88 && flight.sweep >= 0.88) sound.bump(0.54);
  if (beforeSweep > 0.42 && flight.sweep <= 0.42) sound.bump(0.38);
  if (!flight.crashed && world.course.blocked(flight.pos,flight.pos,2.6)) flight.crash();
  if (flight.crashed) { restartMission(); return; }
  if (!prevGround && flight.onGround) sound.bump(0.3 + flight.hardLanding);
  if (combat.runGate >= 0 && !flight.crashed) combat.checkGate(beforeZ);
  if (!prevCrash && flight.crashed) sound.bump(1.6);
  if (!combat.dead) combat.fx.downwash(dt, flight);
  // Use the last displayed camera so a click matches the image under the cursor.
  combat.pointer = tap || (aiming ? pointer : null);
  combat.update(dt, fire.mg || !!tap, fire.cannon, camW, view);
  if (combat.health <= 0) { restartMission(); return; }
  const mission=combat.sortie;
  if(mission && mission.id!=='endless'){
    mission.tick(dt,combat);
    if(mission.done)debrief(mission);
  }
  if (!selected.armed || combat.didFireMG || fire.mouseMg || combat.dead || combat.downed) tap = null;
  // shot down: cut to a slow orbit over the wreck
  if (combat.dead && !deathView) { deathView = true; setView('high'); }
  if (!combat.dead) deathView = false;
  if (combat.dead) { look.tyaw += dt * 0.12; }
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
    tmpV2.x += -Math.sin(look.yaw) * 0.115; tmpV2.z += (1 - Math.cos(look.yaw)) * 0.05;
    camC.position.copy(tmpV2).applyMatrix4(craft.root.matrixWorld);
    // Narrow displays see more of the overhead canopy. Re-aim that wider vertical
    // field over the nose while retaining the pilot's look and the aircraft's attitude.
    const portraitFraming = 1 - THREE.MathUtils.smoothstep(camC.aspect, 0.53, 1.05);
    inspect = THREE.MathUtils.damp(inspect, keys.KeyI ? 1 : 0, 9, dt);
    const pitch = THREE.MathUtils.lerp(look.pitch - 0.024 * portraitFraming,-0.436,inspect);
    tmpE.set(pitch, look.yaw*(1-inspect), flight.rates.z * -0.02, 'YXZ'); tmpQ.setFromEuler(tmpE);
    camC.quaternion.copy(flight.quat).multiply(tmpQ);
    const landscapeFov = Number(pilotAngle.value) + 5 * THREE.MathUtils.smoothstep(flight.fwdSpeed, 60, 148) + flight.surge * 2;
    // Preserve peripheral glass on narrow screens.
    const wide = THREE.MathUtils.lerp(landscapeFov,98 + (landscapeFov-74)*0.72,portraitFraming);
    camC.fov = THREE.MathUtils.lerp(wide, 36+48*portraitFraming, inspect);
  } else {
    // chase: yaw follows the aircraft with a soft spring; the mouse orbits
    let dy = flight.heading - chaseYaw.v; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); chaseYaw.v += dy * Math.min(1, dt * 2.4);
    const shot = exteriorShots[view];
    const yaw = chaseYaw.v + shot.yaw + look.yaw, pit = look.pitch;
    tmpV.set(Math.sin(yaw) * Math.cos(pit), Math.sin(pit), Math.cos(yaw) * Math.cos(pit)).multiplyScalar(chaseDist * shot.distance);
    camC.position.copy(flight.pos).add(tmpV); camC.position.y += 2.0;
    const g = world.groundHeight(camC.position.x, camC.position.z) + 2.5; if (camC.position.y < g) camC.position.y = g;
    tmpV2.copy(flight.pos); tmpV2.y += 1.2;
    // Leave clear space on the left for the mission board on wide screens.
    if(!started && camC.aspect>1.18){
      const shift=Math.min(8.4, (camC.aspect-1.18)*17);
      tmpV2.x-=Math.cos(yaw)*shift;
      tmpV2.z+=Math.sin(yaw)*shift;
    } camC.up.set(0, 1, 0); camC.lookAt(tmpV2);
    const portraitFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(shot.fov / 2)) / camC.aspect));
    camC.fov = Math.max(shot.fov + Math.min(10, sp * 0.08), Math.min(88, portraitFov));
    if (started && lensSelect.value !== 'auto') {
      // Super 35 active gate. Portrait uses the full gate height, then crops its sides.
      const gateHeight = 24.9 / Math.max(1, camC.aspect);
      camC.fov = THREE.MathUtils.radToDeg(2 * Math.atan(gateHeight / (2 * Number(lensSelect.value))));
    }
  }
  if (combat && combat.shake > 0.001) {
    // recoil, hits and nearby blasts shake the view
    const k = combat.shake * combat.shake * (view === 'cockpit' ? 0.022 : 0.015), t = time * 47;
    tmpE.set(Math.sin(t) * k + (Math.random() - 0.5) * k, Math.sin(t * 1.37 + 2) * k, Math.sin(t * 0.83 + 4) * k * 0.6, 'YXZ');
    camC.quaternion.multiply(tmpQ.setFromEuler(tmpE));
  }
  camC.near = view === 'cockpit' ? 0.035 : 2; camC.far = view === 'cockpit' ? 80 : 160000;
  camC.updateProjectionMatrix(); camC.updateMatrixWorld(true);
  camW.position.copy(camC.position); camW.quaternion.copy(camC.quaternion); camW.fov = camC.fov; camW.updateProjectionMatrix(); camW.updateMatrixWorld(true);
}
function render(dt) {
  if (!paused) time += dt;
  world.shared.uTime.value = time; world.updateTraffic(time);
  // how much sun reaches the aircraft (mountain and citadel shadows)
  const air = world.weatherAt(flight.pos, Number(weather.value), time);
  combat.grit = air.grit;
  const sv = world.sunAt(flight.pos)*air.light; sunVis += (sv - sunVis) * Math.min(1, dt * 6);
  sunLight.intensity = 2.7 * Math.PI * sunVis;
  sunLight.target.position.copy(flight.pos); sunLight.position.copy(flight.pos).addScaledVector(world.sunDirection, 30); sunLight.target.updateMatrixWorld();
  // sun through the canopy onto the cabin floor: strongest when the sun is high in the pilot's sky
  tmpV.copy(world.sunDirection).applyQuaternion(tmpQ.copy(flight.quat).invert()); cabinSun = Math.max(0.25, tmpV.y + 0.4);
  Object.assign(state, { speed: flight.speed, alt: flight.pos.y, agl: flight.agl, vs: flight.vs, beat: flight.beat, power: flight.power, pitch: flight.pitch, roll: flight.roll, heading: flight.heading, headingDeg: -flight.heading * 180 / Math.PI, x: flight.pos.x, z: flight.pos.z, sweep: flight.sweep, brake: flight.brake, fwd: Math.min(1, flight.fwdSpeed / 60), inPitch: inp.pitch, inRoll: inp.roll, inYaw: inp.yaw, inLift: inp.lift, sun: sunVis, cabinSun, sunX: tmpV.x, indirect: world.cabinLight(flight.pos,flight.heading,air.light,dt), grit: air.grit, damage: 1-combat.health/100, raiders: combat.raiders.list, terrainAlert: flight.terrainAlert, charge: flight.charge, surge: flight.surge, daylight: world.shared.uDaylight.value, assist: flight.assist, crashed: flight.crashed });
  craft.update(dt, state);
  craft.setInside(view === 'cockpit');
  acScene.environmentIntensity = view === 'cockpit' ? 0.69 : 0.87;
  sound.update(state, view === 'cockpit');
  // focus of the near shadow map: ahead of the camera, on the ground
  tmpV.set(0, 0, -1).applyQuaternion(camW.quaternion); tmpV2.copy(camW.position).addScaledVector(tmpV, 150); tmpV2.y = Math.min(tmpV2.y, 220);
  world.updateNearShadow(tmpV2);
  world.shared.uCraftP.value.copy(flight.pos); world.shared.uCraftF.value.set(0, 0, -1).applyQuaternion(flight.quat);

  // sun position on screen for the lens glare
  tmpV.copy(camW.position).addScaledVector(world.sunDirection, 1000).project(camW);
  const fu = post.final.uniforms; fu.sunUv.value.set(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5);
  const edge = Math.max(Math.abs(tmpV.x), Math.abs(tmpV.y));
  const onScreen = tmpV.z < 1 && world.sunDirection.y > 0 ? 1 - THREE.MathUtils.smoothstep(edge, 0.93, 1.16) : 0;
  fu.sunVis.value = onScreen * sunVis;
  // exposure: the pilot's eye opens up slightly in shade
  const expT = daylightExposure(sunVis) * 2 ** exposureEV;
  post.exposure += (expT - post.exposure) * Math.min(1, dt * (expT < post.exposure ? 2.5 : 1.0));

  const temporal = view === 'cockpit' && $('sampling').value === 'temporal';
  if (!temporal && post.history) post.releaseHistory();
  const target = temporal ? post.beginExterior(camW) : post.main;
  world.renderAir(camW,post.w,post.h);
  renderer.setRenderTarget(target); renderer.clear();
  renderer.render(world.scene, camW);
  renderer.render(combat.raiders.scene, camW);
  if (view === 'cockpit') {
    renderer.render(combat.fx.scene, camW);
    if (temporal) post.endExterior(camW);
    renderer.clearDepth();
    renderer.render(acScene, camC);
  }
  else { renderer.render(acScene, camC); renderer.render(combat.fx.scene, camW); }
  post.render();
  drawHud();
  if (recorder) recorder.frame();
}
const hudc = $('hudc'), hudg = hudc.getContext('2d');
function drawHud() {
  const d = Math.min(1.5, devicePixelRatio || 1), W = innerWidth, H = innerHeight;
  if (hudc.width !== Math.round(W * d) || hudc.height !== Math.round(H * d)) { hudc.width = Math.round(W * d); hudc.height = Math.round(H * d); }
  hudg.setTransform(d, 0, 0, d, 0, 0);
  combat.drawHud(hudg, camW, W, H, view);
  combat.sortie?.draw(hudg,camW,W,H,combat);
}
function frame(now) {
  requestAnimationFrame(frame);
  if (needsResize) size();
  const raw = now - last; last = now;
  const dt = Math.min(0.05, raw / 1000);
  if (started && !paused) simulate(dt); else if (started) { /* paused behind the options panel */ } else if (flight) { // idle orbit behind the title
    flight.step(1 / 120, { pitch: 0, roll: 0.0, yaw: 0, lift: 0, boost: 0 }); if (flight.crashed || flight.pos.z < 940) flight.reset();
  }
  placeCameras(dt);
  render(dt);
  // Ignore title, menu, background-tab and loading costs. Record at one size.
  if (resolution.value !== 'auto' || !started || paused || debug || recorder?.on || document.hidden || raw > 500) return;
  // Ignore allocation frames and allow longer for recovery.
  if (scaleT < 0) { scaleT += dt; return; }
  frameAvg += (raw - frameAvg) * 0.085;
  scaleT += dt;
  const next = adaptiveScale(resScale,frameAvg,scaleT);
  if (next !== resScale) {
    resScale=next; needsResize=true; frameAvg=16; scaleT=-0.35;
  } else if (frameAvg>18.2 && scaleT>1.1) scaleT=0;
}

// debug hooks used by the headless frame checks
window.__shot = (o) => {
  if (needsResize) size();
  if (o.pos) { flight.pos.set(...o.pos); flight.quat.setFromEuler(new THREE.Euler(o.pitch || 0, o.yaw || 0, o.roll || 0, 'YXZ')); flight.vel.set(0, 0, -(o.speed ?? 40)).applyQuaternion(flight.quat); flight.speed = o.speed ?? 40; flight.fwdSpeed = flight.speed; flight.pitch = o.pitch || 0; flight.roll = o.roll || 0; flight.heading = o.yaw || 0; flight.agl = flight.pos.y - 2.2 - world.groundHeight(flight.pos.x, flight.pos.z); }
  view = o.view || view; look.yaw = look.tyaw = o.lookYaw || 0; look.pitch = look.tpitch = o.lookPitch ?? cockpitLook; chaseYaw.v = (o.yaw || 0) + (o.orbit || 0); if (o.dist) chaseDist = o.dist;
  sunVis = world.sunAt(flight.pos); post.exposure = daylightExposure(sunVis) * 2 ** exposureEV; headOff.set(0, 0, 0);
  for (let i = 0; i < (o.frames || 3); i++) { if (o.step) { if (o.fly) flight.step(1 / 60, inp); combat.update(1 / 60, !!o.mg, !!o.cannon, camW, view); } placeCameras(0.016); if (o.fov) { camC.fov = camW.fov = o.fov; camC.updateProjectionMatrix(); camW.updateProjectionMatrix(); } render(0.016); }
  return canvas.toDataURL('image/jpeg', 0.92);
};
// run the real per-frame simulation without drawing (headless checks)
window.__step = (n, dt = 1 / 60) => { for (let i = 0; i < n; i++) { time += dt; world.shared.uTime.value = time; simulate(dt); } return { view, dead: combat.dead, downed: combat.downed, crashed: flight.crashed, y: flight.pos.y, agl: flight.agl, hp: combat.health, wave: combat.wave, raiders: combat.raiders.list.length, over: !$('over').classList.contains('hide') }; };
window.__keys = keys;
// step the fight without drawing (headless checks)
window.__sim = (n, o = {}) => { for (let i = 0; i < n; i++) { if (o.fly) flight.step(1 / 60, inp); time += 1 / 60; world.shared.uTime.value = time; combat.update(1 / 60, !!o.mg, !!o.cannon, camW, view); } };
init();

