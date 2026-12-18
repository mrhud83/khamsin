// All sound is synthesised: wing thrum, hub whine, wind over the canopy, cabin rattle.
export class Sound {
  constructor() { this.ok = false; }
  start() {
    if (this.ok) return;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.c = new AC(); this.ok = true;
    const noiseBuf = c.createBuffer(1, c.sampleRate * 3, c.sampleRate); const d = noiseBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b0 = 0.997 * b0 + w * 0.03; b1 = 0.96 * b1 + w * 0.12; b2 = 0.6 * b2 + w * 0.4; d[i] = (b0 * 3 + b1 + b2 * 0.25) * 0.5; }
    this.noiseBuf = noiseBuf;
    const noise = () => { const s = c.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.start(0, Math.random() * 2); return s; };
    this.master = c.createGain(); this.master.gain.value = 0;
    this.cabin = c.createBiquadFilter(); this.cabin.type = 'lowpass'; this.cabin.frequency.value = 1400; this.cabin.Q.value = 0.4;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5;
    this.cabin.connect(comp); comp.connect(this.master); this.master.connect(c.destination);
    // wing beat: air shoved by each stroke (noise gated by the beat) plus the structural thump
    this.beatOsc = c.createOscillator(); this.beatOsc.type = 'sine'; this.beatOsc.frequency.value = 7;
    const shaper = c.createWaveShaper(); const curve = new Float32Array(256); for (let i = 0; i < 256; i++) { const x = i / 127.5 - 1; curve[i] = Math.pow(Math.abs(x), 2.2); } shaper.curve = curve;
    this.beatOsc.connect(shaper);
    this.whoosh = c.createGain(); this.whoosh.gain.value = 0; this.whooshDepth = c.createGain(); this.whooshDepth.gain.value = 0;
    shaper.connect(this.whooshDepth); this.whooshDepth.connect(this.whoosh.gain);
    this.whooshF = c.createBiquadFilter(); this.whooshF.type = 'bandpass'; this.whooshF.frequency.value = 260; this.whooshF.Q.value = 0.7;
    noise().connect(this.whooshF); this.whooshF.connect(this.whoosh); this.whoosh.connect(this.cabin);
    this.thump = c.createOscillator(); this.thump.type = 'triangle'; this.thump.frequency.value = 28;
    this.thump2 = c.createOscillator(); this.thump2.type = 'sine'; this.thump2.frequency.value = 56;
    this.thumpG = c.createGain(); this.thumpG.gain.value = 0; this.thump.connect(this.thumpG); this.thump2.connect(this.thumpG); this.thumpG.connect(this.cabin);
    // hub turbine whine
    this.wh1 = c.createOscillator(); this.wh1.type = 'sawtooth'; this.wh2 = c.createOscillator(); this.wh2.type = 'sawtooth';
    this.whF = c.createBiquadFilter(); this.whF.type = 'bandpass'; this.whF.frequency.value = 900; this.whF.Q.value = 3;
    this.whG = c.createGain(); this.whG.gain.value = 0; this.wh1.connect(this.whF); this.wh2.connect(this.whF); this.whF.connect(this.whG); this.whG.connect(this.cabin);
    // wind
    this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 400; this.windF.Q.value = 0.5;
    this.windG = c.createGain(); this.windG.gain.value = 0; noise().connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.cabin);
    // rattle
    this.ratF = c.createBiquadFilter(); this.ratF.type = 'highpass'; this.ratF.frequency.value = 2600;
    this.ratG = c.createGain(); this.ratG.gain.value = 0; this.ratD = c.createGain(); this.ratD.gain.value = 0; shaper.connect(this.ratD); this.ratD.connect(this.ratG.gain);
    noise().connect(this.ratF); this.ratF.connect(this.ratG); this.ratG.connect(this.cabin);
    // Sand against glazing and low-frequency ground wash.
    this.gritF = c.createBiquadFilter(); this.gritF.type = 'bandpass';
    this.gritF.frequency.value = 2650; this.gritF.Q.value = 0.7;
    this.gritG = c.createGain(); this.gritG.gain.value = 0;
    noise().connect(this.gritF); this.gritF.connect(this.gritG); this.gritG.connect(this.master);
    this.washF = c.createBiquadFilter(); this.washF.type = 'lowpass'; this.washF.frequency.value = 145;
    this.washG = c.createGain(); this.washG.gain.value = 0;
    noise().connect(this.washF); this.washF.connect(this.washG); this.washG.connect(this.cabin);
    // weapons and explosions bypass the cabin filter; their own filter follows the camera
    this.fxF = c.createBiquadFilter(); this.fxF.type = 'lowpass'; this.fxF.frequency.value = 9000;
    const fxComp = c.createDynamicsCompressor(); fxComp.threshold.value = -10; fxComp.ratio.value = 4;
    this.fxF.connect(fxComp); fxComp.connect(this.master);
    for (const o of [this.beatOsc, this.thump, this.thump2, this.wh1, this.wh2]) o.start();
    this.master.gain.linearRampToValueAtTime(0.7, c.currentTime + 1.5);
  }
  update(s, inside) {
    if (!this.ok) return;
    const t = this.c.currentTime, k = 0.08;
    const set = (p, v) => p.setTargetAtTime(v, t, k);
    set(this.beatOsc.frequency, Math.max(0.3, s.beat * 0.5));   // |sin| doubles the rate
    const p = s.power, alive = s.crashed ? 0 : 1;
    set(this.whooshDepth.gain, (0.25 + 0.75 * p) * alive * (inside ? 0.9 : 1.3));
    set(this.whooshF.frequency, 160 + 260 * p);
    set(this.thump.frequency, Math.max(8, s.beat * 3)); set(this.thump2.frequency, Math.max(16, s.beat * 6));
    set(this.thumpG.gain, (0.05 + 0.16 * p) * alive * Math.min(1, s.beat / 3));
    set(this.wh1.frequency, 260 + 420 * p); set(this.wh2.frequency, 263 + 426 * p); set(this.whF.frequency, 700 + 900 * p);
    set(this.whG.gain, (0.012 + 0.03 * p) * alive);
    const v = Math.min(1, s.speed / 110);
    const flare = (s.brake || 0) * Math.min(1,v*3.3);
    set(this.windF.frequency, 240 + 900*v + 460*flare);
    set(this.windG.gain, 0.02 + (0.55*v*v + 0.28*flare)*(inside ? 0.7 : 1));
    const wash = Math.max(0,1-s.agl/34)*Math.min(1,s.beat/5)*alive;
    set(this.washG.gain, wash*(0.32+0.38*v));
    set(this.gritG.gain, (inside ? 0.085 : 0.14)*s.grit*(0.4+v));
    set(this.ratD.gain, inside ? (0.05*p+0.10*s.damage*s.damage+0.045*wash)*alive : 0);
    set(this.cabin.frequency, inside ? 1500 : 7000);
    set(this.fxF.frequency, inside ? 3200 : 11000);
  }
  bump(str) {
    if (!this.ok) return;
    const c = this.c, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(90, c.currentTime); o.frequency.exponentialRampToValueAtTime(30, c.currentTime + 0.25);
    g.gain.setValueAtTime(0.6 * str, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.4);
    o.connect(g); g.connect(this.master); o.start(); o.stop(c.currentTime + 0.45);
  }
  click() {
    if (!this.ok) return;
    const c = this.c, o = c.createOscillator(), g = c.createGain();
    o.type = 'square'; o.frequency.value = 1800; g.gain.setValueAtTime(0.06, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.04);
    o.connect(g); g.connect(this.master); o.start(); o.stop(c.currentTime + 0.05);
  }

  // ---------------------------------------------------------------- combat
  burst(t, { f = 1200, q = 0.7, type = 'bandpass', gain = 0.5, attack = 0.003, decay = 0.1, dur, to = this.fxF, rate = 1 }) {
    const c = this.c, s = c.createBufferSource(); s.buffer = this.noiseBuf; s.playbackRate.value = rate;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    s.connect(fl); fl.connect(g); g.connect(to); s.start(t, Math.random() * 2, dur || attack + decay + 0.05);
    return fl;
  }
  tone(t, f0, f1, gain, dur, type = 'sine', to = this.fxF) {
    const c = this.c, o = c.createOscillator(), g = c.createGain(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(to); o.start(t); o.stop(t + dur + 0.02);
  }
  gun(inside) {
    if (!this.ok) return;
    const t = this.c.currentTime + Math.random() * 0.004;
    this.burst(t, { f: inside ? 900 : 1700, q: 0.6, gain: inside ? 0.38 : 0.5, decay: 0.07, rate: 0.9 + Math.random() * 0.2 });
    this.burst(t, { f: 3800, q: 1.2, type: 'highpass', gain: inside ? 0.06 : 0.16, decay: 0.03 });
    this.tone(t, 150, 48, inside ? 0.5 : 0.35, 0.09);
  }
  cannon(inside) {
    if (!this.ok) return;
    const t = this.c.currentTime;
    this.burst(t, { f: inside ? 500 : 800, q: 0.5, gain: 0.8, attack: 0.002, decay: 0.24, type: 'lowpass' });
    this.burst(t, { f: 2400, q: 0.8, gain: 0.22, decay: 0.06 });
    this.tone(t, 95, 30, 0.9, 0.28);
    this.tone(t + 0.02, 220, 70, 0.25, 0.12, 'triangle');
  }
  distantGun(dist) {
    if (!this.ok || dist > 1400) return;
    const t = this.c.currentTime + dist / 343, v = 0.22 / (1 + dist / 120);
    this.burst(t, { f: Math.max(300, 1400 - dist), q: 0.7, gain: v, decay: 0.07 });
  }
  boom(size, dist) {
    if (!this.ok) return;
    const c = this.c, t = c.currentTime + Math.min(4, dist / 343);
    const near = 1 / (1 + dist / 220), v = Math.min(1.2, (0.4 + 0.8 * size) * near);
    if (v < 0.01) return;
    const lp = 180 + 2200 * near * Math.min(1, size);
    // the blast, the rolling rumble and, close by, the crackle of burning debris
    this.burst(t, { f: lp, type: 'lowpass', q: 0.4, gain: v, attack: 0.008, decay: 0.6 + 1.4 * size, rate: 0.6 });
    this.burst(t + 0.05, { f: lp * 0.5, type: 'lowpass', q: 0.3, gain: v * 0.6, attack: 0.15, decay: 2.2 + 1.5 * size, rate: 0.45, dur: 4.5 });
    this.tone(t, 62, 24, v * 1.1, 0.9 + size * 0.6);
    if (near > 0.3) for (let i = 0; i < 10; i++) this.burst(t + 0.15 + Math.random() * 1.4, { f: 2500 + Math.random() * 2000, q: 2, gain: 0.04 * near * size, decay: 0.02 });
  }
  hullHit() {
    if (!this.ok) return;
    const t = this.c.currentTime;
    for (const f of [520, 1310, 2290, 3410]) this.tone(t, f * (0.95 + Math.random() * 0.1), f * 0.9, 0.09, 0.18 + Math.random() * 0.1, 'triangle', this.master);
    this.burst(t, { f: 1800, q: 0.9, gain: 0.35, decay: 0.05, to: this.master });
    this.tone(t, 120, 50, 0.45, 0.12, 'sine', this.master);
  }
  whiz() {
    if (!this.ok) return;
    const c = this.c, t = c.currentTime;
    const f = this.burst(t, { f: 4200, q: 4, gain: 0.12, attack: 0.03, decay: 0.16 });
    f.frequency.setValueAtTime(4200, t); f.frequency.exponentialRampToValueAtTime(1300, t + 0.18);
  }
  alarm() {
    if (!this.ok) return;
    const t = this.c.currentTime;
    this.tone(t, 1180, 1180, 0.07, 0.13, 'square', this.master);
    this.tone(t + 0.16, 880, 880, 0.07, 0.13, 'square', this.master);
  }
}
