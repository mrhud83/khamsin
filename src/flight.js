import * as THREE from 'three';

const G = 9.81;
const GEAR = 2.2;           // metres from the reference point down to the landing pads
const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3(), _a = new THREE.Vector3(), _vb = new THREE.Vector3();
const _dq = new THREE.Quaternion(), _e = new THREE.Euler(), _qi = new THREE.Quaternion(), _qt = new THREE.Quaternion();
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// A flapping-wing craft flies like a helicopter at low speed and like a heavy, stable aeroplane fast.
export class Flight {
  constructor(groundHeight) {
    this.ground = groundHeight;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.quat = new THREE.Quaternion();
    this.rates = new THREE.Vector3();        // x pitch, y yaw, z roll (body, rad/s)
    this.accelBody = new THREE.Vector3();
    this.assist = true;
    this.reset();
  }
  reset() {
    const x = -238, z = 1065, heading = -0.205;
    this.pos.set(x, Math.max(168, this.ground(x, z) + 58), z);
    this.quat.setFromEuler(_e.set(0, heading, 0, 'YXZ'));
    this.vel.set(0, 0, -46).applyQuaternion(this.quat); this.rates.set(0, 0, 0);
    this.charge = this.surge = this.terrainAlert = 0;
    this.holdAltitude = null;
    this.dashHeld = false; this.brake = 0;
    this.power = 0.45; this.beat = 7; this.sweep = 0; this.onGround = false; this.crashed = false; this.crashT = 0;
    this.pitch = 0; this.roll = 0; this.heading = heading; this.vs = 0; this.speed = 46; this.agl = this.pos.y - GEAR - this.ground(x, z); this.fwdSpeed = 46; this.hardLanding = 0;
  }
  updateSkim(dt, dash) {
    if (this.crashed || this.onGround) {
      this.charge = this.surge = this.terrainAlert = 0;
      this.dashHeld = dash;
      return;
    }
    this.surge = Math.max(0, this.surge - dt / 1.65);
    // A full reserve survives the climb out. Require a new press to spend it.
    if (this.charge >= 1 && dash && !this.dashHeld) {
      this.surge = 1;
      this.charge = 0;
    } else if (this.charge < 1 && this.surge === 0) {
      const skimming = this.agl > 0 && this.agl < 30 && this.fwdSpeed >= 25;
      this.charge = clamp(this.charge + dt * (skimming ? 0.5 : -0.22), 0, 1);
    }
    this.dashHeld = dash;
    // Predict clearance along actual velocity, including sideslip.
    this.terrainAlert = Math.max(0, this.terrainAlert - dt);
    const p = this.pos, v = this.vel;
    if (this.speed > 12) for (let i = 1; i <= 8; ++i) {
      const t = i * 0.2;
      const clearance = p.y + v.y*t - GEAR - this.ground(p.x + v.x*t, p.z + v.z*t);
      if (clearance < Math.min(4, this.agl - 0.4)) {
        this.terrainAlert = 0.32;
        break;
      }
    }
  }
  step(dt, inp) {
    if (this.crashed) { this.crashT += dt; this.vel.multiplyScalar(Math.max(0, 1 - 3 * dt)); this.beat += (0 - this.beat) * Math.min(1, dt * 2); return; }
    const q = this.quat;
    _f.set(0, 0, -1).applyQuaternion(q); _u.set(0, 1, 0).applyQuaternion(q); _r.set(1, 0, 0).applyQuaternion(q);
    _e.setFromQuaternion(q, 'YXZ'); this.pitch = _e.x; this.roll = _e.z; this.heading = _e.y;
    this.fwdSpeed = this.vel.dot(_f); this.speed = this.vel.length();

    // attitude: rate command with assist
    const fast = clamp((this.fwdSpeed - 12) / 40, 0, 1);
    const rush = THREE.MathUtils.smoothstep(this.fwdSpeed, 42, 142);
    const turn = G * Math.tan(clamp(this.roll, -1.2, 1.2));
    let tp = inp.pitch * 0.85, ty = inp.yaw * 0.75, tr = -inp.roll * 1.5;
    if (this.assist && !this.onGround) {
      if (Math.abs(inp.roll) < 0.05) tr += -this.roll * 1.4;
      if (Math.abs(inp.pitch) < 0.05) tp += (-this.pitch) * 0.9;
      tp = clamp(tp, (-1.15 - this.pitch) * 3, (1.15 - this.pitch) * 3);
      // coordinated turn: bank turns the nose
      ty += clamp(turn * (1 + 1.4*rush) / Math.max(this.fwdSpeed, 22), -0.9, 0.9) * fast;
    }
    if (this.onGround) { tp *= 0.15; tr *= 0.15; }
    const k = Math.min(1, dt * 3.6);
    this.rates.x += (tp - this.rates.x) * k; this.rates.y += (ty - this.rates.y) * k; this.rates.z += (tr - this.rates.z) * k;
    _dq.setFromEuler(_e.set(this.rates.x * dt, this.rates.y * dt, this.rates.z * dt, 'YXZ'));
    q.multiply(_dq).normalize();

    // lift from the wing beat
    this.brake = THREE.MathUtils.damp(this.brake, inp.brake ? 1 : 0, 6, dt);
    if (inp.brake) this.surge = 0;
    const boost = inp.brake ? 0 : inp.boost;
    const vsT = inp.lift * 15 + (this.assist ? this.fwdSpeed * Math.sin(this.pitch) * 0.85 * (1 - this.brake) : 0);
    let a = (G + (vsT - this.vel.y) * 1.5) / Math.max(_u.y, 0.4);
    if (this.onGround && inp.lift <= 0) a = Math.min(a, 2.0);
    a = clamp(a, 0, 26);
    this.power += (a / 26 - this.power) * Math.min(1, dt * 3.5);
    const beatT = this.onGround && inp.lift <= 0 ? 0.8 : 3.5 + 8.5 * this.power;
    this.beat += (beatT - this.beat) * Math.min(1, dt * 2.5);
    this.sweep += ((Math.max(boost*0.97, this.surge, fast*0.28)*(1-this.brake)) - this.sweep) * Math.min(1, dt * 3.8);
    _a.copy(_u).multiplyScalar(26 * this.power);
    _a.y -= G;
    // Carry speed after a dive or dash, but leave slow approaches and hover alone.
    const cruise = this.assist && !this.onGround && !inp.brake
      ? 4.9 * THREE.MathUtils.smoothstep(this.fwdSpeed, 16, 34) : 0;
    _a.addScaledVector(_f, cruise + boost * (44 - cruise) + this.surge * 58);
    // Match the assisted turn rate with lateral thrust so the nose and path agree.
    if (this.assist && rush > 0) {
      const side = -turn * 1.4*rush;
      _a.x += Math.cos(this.heading)*side;
      _a.z -= Math.sin(this.heading)*side;
    }
    // drag in body axes: slippery nose-on, draggy sideways
    _qi.copy(q).invert(); _vb.copy(this.vel).applyQuaternion(_qi);
    _vb.set(-0.022 * _vb.x * Math.abs(_vb.x) - 0.25 * _vb.x, -0.012 * _vb.y * Math.abs(_vb.y) - 0.1 * _vb.y, -0.0017 * _vb.z * Math.abs(_vb.z) - 0.035 * _vb.z);
    _a.add(_vb.applyQuaternion(q));
    // Broadside wings dissipate horizontal velocity while retaining lift.
    const horizontal = Math.hypot(this.vel.x,this.vel.z);
    const drag = this.brake * Math.min(2.6, 22 / Math.max(1,horizontal) + 0.0054*horizontal);
    _a.x -= this.vel.x * drag;
    _a.z -= this.vel.z * drag;
    // Compensate for vertical thrust and bank while the thumb commands speed.
    // Keep the captured altitude through the entire stroke, including dash.
    if (inp.levelFlight && !this.onGround) {
      this.holdAltitude ??= this.pos.y;
      const error = this.holdAltitude - this.pos.y;
      _a.y = clamp(9 * error - 6 * this.vel.y, -G, 16);
    } else {
      this.holdAltitude = null;
    }
    this.accelBody.copy(_a).applyQuaternion(_qi);
    this.vel.addScaledVector(_a, dt);
    this.pos.addScaledVector(this.vel, dt);
    this.vs = this.vel.y;

    // ground and walls
    const h = this.ground(this.pos.x, this.pos.z);
    this.agl = this.pos.y - GEAR - h;
    const hn = this.ground(this.pos.x + _f.x * 5, this.pos.z + _f.z * 5);
    if (hn > this.pos.y + _f.y * 5 + 0.4 && this.speed > 9) { this.crash(); return; }
    if (this.agl < 0) {
      const e = 2.5;
      const gx = (this.ground(this.pos.x + e, this.pos.z) - this.ground(this.pos.x - e, this.pos.z)) / (2 * e);
      const gz = (this.ground(this.pos.x, this.pos.z + e) - this.ground(this.pos.x, this.pos.z - e)) / (2 * e);
      const ny = 1 / Math.hypot(gx, 1, gz);
      const vn = (-gx * this.vel.x + this.vel.y - gz * this.vel.z) * ny;   // speed into the surface (negative = into)
      if (vn < -9 || (ny < 0.72 && this.speed > 14) || this.speed > 58) { this.crash(); return; }
      if (ny < 0.72) { // steep face: slide off it
        this.pos.x -= gx * ny * (-this.agl) * 0.8; this.pos.z -= gz * ny * (-this.agl) * 0.8;
        this.vel.x += gx * ny * vn * 1.3; this.vel.z += gz * ny * vn * 1.3; this.vel.y = Math.max(this.vel.y, 0);
        this.pos.y = Math.max(this.pos.y, this.ground(this.pos.x, this.pos.z) + GEAR - 0.5);
      } else {
        if (!this.onGround) this.hardLanding = Math.min(1, -vn / 8);
        this.pos.y = h + GEAR; if (this.vel.y < 0) this.vel.y = 0;
        const fr = Math.max(0, 1 - 4.5 * dt); this.vel.x *= fr; this.vel.z *= fr;
        // settle onto the gear
        _e.setFromQuaternion(q, 'YXZ'); _qt.setFromEuler(_e.set(-Math.atan(gz * Math.cos(_e.y) + gx * Math.sin(_e.y)) * -1 * 0, _e.y, 0, 'YXZ'));
        q.slerp(_qt, Math.min(1, dt * 5));
        this.onGround = true;
      }
    } else if (this.agl > 0.15) this.onGround = false;
    this.agl = Math.max(0, this.pos.y - GEAR - this.ground(this.pos.x, this.pos.z));
    if (this.pos.y > 4200) this.vel.y = Math.min(this.vel.y, 0);
  }
  crash() { this.crashed = true; this.crashT = 0; }
}

