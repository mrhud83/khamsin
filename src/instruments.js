import * as THREE from 'three';

// One canvas atlas holds every printed face in the cockpit: dials, the attitude ball skin, placards.
const A = 2048;
const INK = '#e9dfc6';

function dial(g, cx, cy, R, o) {
  g.save(); g.translate(cx, cy);
  const grad = g.createRadialGradient(0, 0, R * 0.1, 0, 0, R);
  grad.addColorStop(0, '#17150f'); grad.addColorStop(1, '#0a0907');
  g.fillStyle = grad; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
  const a0 = o.a0, a1 = o.a1;
  const ang = (v) => a0 + ((v - o.min) / (o.max - o.min)) * (a1 - a0);
  // coloured arcs
  for (const [v0, v1, col] of o.arcs || []) {
    g.strokeStyle = col; g.lineWidth = R * 0.07; g.beginPath(); g.arc(0, 0, R * 0.9, ang(v0), ang(v1)); g.stroke();
  }
  g.strokeStyle = INK; g.fillStyle = INK; g.lineCap = 'butt';
  const n = Math.round((o.max - o.min) / o.minor);
  for (let i = 0; i <= n; i++) {
    const v = o.min + i * o.minor, a = ang(v);
    const major = Math.abs(v / o.major - Math.round(v / o.major)) < 1e-6;
    g.lineWidth = major ? R * 0.035 : R * 0.016;
    const r0 = major ? R * 0.74 : R * 0.82;
    g.beginPath(); g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); g.lineTo(Math.cos(a) * R * 0.94, Math.sin(a) * R * 0.94); g.stroke();
    if (major) {
      g.font = `600 ${R * 0.17}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(Math.round(v * (o.scale || 1))), Math.cos(a) * R * 0.58, Math.sin(a) * R * 0.58);
    }
  }
  g.font = `600 ${R * 0.13}px "Arial Narrow", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#b9ae93';
  g.fillText(o.label, 0, R * 0.30); if (o.unit) { g.font = `${R * 0.095}px Arial, sans-serif`; g.fillText(o.unit, 0, -R * 0.26); }
  // wear: faint dust ring and a few specks
  g.globalAlpha = 0.10; g.strokeStyle = '#c9b48a'; g.lineWidth = R * 0.05; g.beginPath(); g.arc(0, 0, R * 0.97, 0, 7); g.stroke();
  g.restore();
  return ang;
}

export const DIALS = {
  ias: { min: 0, max: 140, major: 20, minor: 5, a0: Math.PI * 0.75, a1: Math.PI * 2.25, label: 'AIRSPEED', unit: 'm/s', arcs: [[0, 70, '#4f7d46'], [70, 110, '#c79a2a'], [110, 140, '#b53324']] },
  alt: { min: 0, max: 10, major: 1, minor: 0.2, a0: -Math.PI / 2, a1: Math.PI * 1.5, label: 'ALT', unit: 'x100 m' },
  vsi: { min: -20, max: 20, major: 10, minor: 5, a0: Math.PI * 0.2, a1: Math.PI * 1.8, label: 'CLIMB', arcs: [[-20, -12, '#b53324']] },
  beat: { min: 0, max: 14, major: 2, minor: 1, a0: Math.PI * 0.75, a1: Math.PI * 2.25, label: 'BEAT Hz', arcs: [[2, 10, '#4f7d46'], [12, 14, '#b53324']] },
  pwr: { min: 0, max: 100, major: 20, minor: 10, a0: Math.PI * 0.75, a1: Math.PI * 2.25, label: 'POWER %', arcs: [[85, 100, '#c79a2a']] },
  agl: { min: 0, max: 500, major: 100, minor: 25, a0: Math.PI * 0.75, a1: Math.PI * 2.25, label: 'GROUND', unit: 'm', arcs: [[0, 40, '#b53324']] },
};

const PLACARDS = ['LIFT', 'BEAT', 'TRIM', 'PWR A', 'PWR B', 'FUEL', 'DUST FILTER', 'WING LOCK', 'GEAR', 'CABIN', 'SEAL', 'COOLANT', 'BATT', 'GEN 1', 'GEN 2', 'NAV', 'BEACON', 'COMM 1', 'COMM 2', 'IGNITION', 'HYD', 'DAMPER', 'STOW', 'NO STEP', 'EMERGENCY', 'RELEASE', 'PULL', 'VENT', 'HEAT', 'MASTER', 'ARM', 'TEST'];

export function buildAtlas() {
  const c = document.createElement('canvas'); c.width = c.height = A;
  const g = c.getContext('2d');
  g.fillStyle = '#0b0a08'; g.fillRect(0, 0, A, A);
  const rects = {}, angs = {};
  const keys = Object.keys(DIALS);
  keys.forEach((k, i) => {
    const cx = 200 + (i % 3) * 400, cy = 200 + Math.floor(i / 3) * 400;
    angs[k] = dial(g, cx, cy, 190, DIALS[k]);
    rects[k] = [cx / A, 1 - cy / A, 190 / A];
  });
  // attitude ball skin (equirect) at x 1200..2048, y 0..424
  const bx = 1200, bw = 848, bh = 424;
  g.fillStyle = '#b9c4c9'; g.fillRect(bx, 0, bw, bh / 2); g.fillStyle = '#4a2f1c'; g.fillRect(bx, bh / 2, bw, bh / 2);
  g.strokeStyle = '#f2ead6'; g.fillStyle = '#f2ead6'; g.lineWidth = 5; g.beginPath(); g.moveTo(bx, bh / 2); g.lineTo(bx + bw, bh / 2); g.stroke();
  g.font = '600 20px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let p = -80; p <= 80; p += 10) {
    if (!p) continue;
    const y = bh / 2 - (p / 180) * bh; g.lineWidth = 3;
    for (let rep = 0; rep < 4; rep++) {
      const x = bx + bw * (rep / 4 + 0.125) + (rep % 2 ? 0 : 0);
      const wl = p % 30 === 0 ? 46 : 26;
      g.strokeStyle = p > 0 ? '#27333a' : '#f2ead6'; g.fillStyle = g.strokeStyle;
      g.beginPath(); g.moveTo(x - wl, y); g.lineTo(x + wl, y); g.stroke();
      if (p % 30 === 0) g.fillText(String(Math.abs(p)), x + wl + 22, y);
    }
  }
  rects.ball = [bx / A, 1 - bh / A, bw / A, bh / A];
  // placards, at x 0..1190, y 900..
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const pl = {};
  PLACARDS.forEach((t, i) => {
    const w = 190, h = 52, x = 8 + (i % 6) * 197, y = 900 + Math.floor(i / 6) * 60;
    const red = t === 'EMERGENCY' || t === 'RELEASE' || t === 'PULL' || t === 'NO STEP';
    g.fillStyle = red ? '#7d1c14' : '#15130f'; g.fillRect(x, y, w, h);
    g.strokeStyle = red ? '#e9dfc6' : '#8f8672'; g.lineWidth = 2; g.strokeRect(x + 3, y + 3, w - 6, h - 6);
    g.fillStyle = INK; g.font = '600 26px "Arial Narrow", Arial, sans-serif'; g.fillText(t, x + w / 2, y + h / 2 + 1);
    pl[t] = [x / A, 1 - (y + h) / A, w / A, h / A];
  });
  // checklist sheet (clipboard), x 1250..1750, y 500..1180
  const sx = 1250, sy = 500, sw = 500, sh = 680;
  g.fillStyle = '#d8cfb6'; g.fillRect(sx, sy, sw, sh);
  g.fillStyle = '#2a2620'; g.font = '700 30px Arial, sans-serif'; g.textAlign = 'left'; g.fillText('PRE-FLIGHT', sx + 30, sy + 50);
  g.font = '22px Arial, sans-serif';
  ['Dust filters ........ CLEAR', 'Wing locks ............. OFF', 'Hub pressure ........ GREEN', 'Dampers ................. SET', 'Cabin seal ......... CLOSED', 'Beat governor ........ AUTO', 'Trim ................. NEUTRAL', 'Beacon .................... ON', 'Harness ............ LOCKED', 'Gear ........... AS REQUIRED', 'Storm watch ...... CHECKED', 'Water ........... 2 x FULL'].forEach((t, i) => {
    g.fillText(t, sx + 30, sy + 110 + i * 42);
    g.strokeStyle = '#5a5246'; g.lineWidth = 2; g.strokeRect(sx + sw - 60, sy + 96 + i * 42, 24, 24);
    if (i < 9) { g.beginPath(); g.moveTo(sx + sw - 57, sy + 108 + i * 42); g.lineTo(sx + sw - 50, sy + 118 + i * 42); g.lineTo(sx + sw - 34, sy + 92 + i * 42); g.stroke(); }
  });
  g.globalAlpha = 0.25; g.fillStyle = '#8a6b3c'; g.beginPath(); g.ellipse(sx + 380, sy + 560, 70, 50, 0.4, 0, 7); g.fill(); g.globalAlpha = 1;
  rects.sheet = [sx / A, 1 - (sy + sh) / A, sw / A, sh / A];
  // hazard stripe strip x 1250..2040, y 1230..1290
  for (let i = 0; i < 20; i++) { g.fillStyle = i % 2 ? '#c8a224' : '#14120e'; g.beginPath(); g.moveTo(1250 + i * 40, 1290); g.lineTo(1290 + i * 40, 1290); g.lineTo(1310 + i * 40, 1230); g.lineTo(1270 + i * 40, 1230); g.fill(); }
  rects.hazard = [1270 / A, 1 - 1290 / A, 740 / A, 60 / A];

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  return { tex, rects, angs, placards: pl };
}

// multi-function display, redrawn a few times per second
export class Mfd {
  constructor() {
    this.c = document.createElement('canvas'); this.c.width = 384; this.c.height = 216;
    this.g = this.c.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.c); this.tex.colorSpace = THREE.SRGBColorSpace;
    this.t = 0.12;
  }
  update(dt, s) {
    this.t += dt; if (this.t < 0.12) return; this.t = 0;
    const g = this.g, W = 384, H = 216, am = '#f4c47a', dim = '#996337';
    g.fillStyle = '#100b06'; g.fillRect(0, 0, W, H);
    g.strokeStyle = dim; g.lineWidth = 1;
    // plan view: citadel footprint rotated to heading-up
    g.save(); g.translate(120, 118); g.rotate(s.heading);
    const k = 0.03; g.translate(-s.x * k, -s.z * k); g.lineWidth = 1;
    g.strokeStyle = am;
    for (const [x, z, hx, hz] of Mfd.solids) g.strokeRect((x - hx) * k, (z - hz) * k, hx * 2 * k, hz * 2 * k);
    // Heading-up traffic, limited to the outer 2.67 km ring.
    g.fillStyle = '#ff7951';
    for (const e of s.raiders) {
      if (e.state !== 'fly' || Math.hypot(e.pos.x-s.x, e.pos.z-s.z)*k > 80) continue;
      g.beginPath(); g.arc(e.pos.x*k, e.pos.z*k, 4, 0, Math.PI*2); g.fill();
    }
    g.restore();
    g.fillStyle = '#100b06'; g.fillRect(232, 0, 152, H);
    g.strokeStyle = dim; g.beginPath(); g.moveTo(232, 0); g.lineTo(232, H); g.stroke();
    // range rings and own-ship mark
    g.strokeStyle = dim; for (const r of [40, 80]) { g.beginPath(); g.arc(120, 118, r, 0, 7); g.stroke(); }
    g.strokeStyle = am; g.lineWidth = 2; g.beginPath(); g.moveTo(120, 106); g.lineTo(112, 128); g.lineTo(120, 122); g.lineTo(128, 128); g.closePath(); g.stroke();
    g.fillStyle = am; g.font = '500 16px monospace'; g.textAlign = 'left';
    const hd = ((s.headingDeg % 360) + 360) % 360;
    g.fillText('HDG ' + String(Math.round(hd)).padStart(3, '0'), 244, 26);
    g.fillText('ALT ' + String(Math.round(s.alt)).padStart(4, ' '), 244, 52);
    g.fillText('AGL ' + String(Math.round(s.agl)).padStart(4, ' '), 244, 78);
    g.fillText('IAS ' + String(Math.round(s.speed)).padStart(4, ' '), 244, 104);
    g.fillText('BEAT ' + s.beat.toFixed(1), 244, 130);
    g.fillStyle = s.terrainAlert ? '#ff5a3a' : s.brake > 0.2 ? am : s.charge || s.surge ? '#ffdf9a' : dim;
    g.fillText(s.terrainAlert ? 'PULL UP' : s.brake > 0.2 ? 'BRAKE' : s.surge ? 'SURGE' : s.charge >= 1 ? 'DASH READY' :
      s.charge ? 'SKIM ' + Math.floor(s.charge * 100) + '%' : 'TERRAIN', 244, 164);
    g.fillStyle = s.assist ? am : dim; g.fillText('STAB ' + (s.assist ? 'ON' : 'OFF'), 244, 190);
    // Bearing marks on the outer ring of the cockpit repeater.
    g.save();g.translate(120,118);g.fillStyle=am;
    for(let i=0;i<24;i++){
      g.fillRect(-1,-80,2,i%6===0?8:3);
      g.rotate(Math.PI/12);
    }
    g.restore();
    // heading tape
    g.fillStyle = am; g.font = '11px "Courier New", monospace'; g.textAlign = 'center';
    for (let d = -40; d <= 40; d += 10) { const v = Math.round((hd + d) / 10) * 10; const x = 120 + (v - hd) * 2.4; if (x > 14 && x < 226) { g.fillRect(x, 14, 1, 6); g.fillText(String(((v % 360) + 360) % 360 / 10 | 0).padStart(2, '0'), x, 11); } }
    // scanlines
    g.fillStyle = 'rgba(0,0,0,0.22)'; for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
    this.tex.needsUpdate = true;
  }
}

// scratches, wiped dust and specks for the canopy glass
export function buildGlassDirt() {
  const S = 1024, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  let s = 7; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  // R: dust film (soft blotches + wipe arcs)  G: scratches  B: specks
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 260; i++) {
    const x = rnd() * S, y = rnd() * S, r = 30 + rnd() * 150;
    for (const [ox, oy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, `rgba(${(20 + rnd() * 40) | 0},0,0,1)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  }
  for (let i = 0; i < 26; i++) { // wipe arcs
    g.strokeStyle = `rgba(${(14 + rnd() * 22) | 0},0,0,1)`; g.lineWidth = 6 + rnd() * 26;
    g.beginPath(); g.arc(rnd() * S, S + rnd() * 300, 300 + rnd() * 700, Math.PI * (1.15 + rnd() * 0.2), Math.PI * (1.5 + rnd() * 0.35)); g.stroke();
  }
  for (let i = 0; i < 520; i++) { // scratches
    const x = rnd() * S, y = rnd() * S, a = rnd() * Math.PI, l = 8 + rnd() * rnd() * 240;
    g.strokeStyle = `rgba(0,${(60 + rnd() * 190) | 0},0,1)`; g.lineWidth = 0.6 + rnd() * 0.9;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * l * 0.5 + (rnd() - 0.5) * 20, y + Math.sin(a) * l * 0.5 + (rnd() - 0.5) * 20, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(0,0,${(80 + rnd() * 175) | 0},1)`; const r = 0.5 + rnd() * rnd() * 2.6; g.beginPath(); g.arc(rnd() * S, rnd() * S, r, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}

Mfd.solids = [];

