import * as THREE from 'three';
import { FX, rr, clamp } from './fx.js';
import { Raiders } from './enemies.js';
import { EYE_LOCAL } from './aircraft.js';

const R = Math.random;
const MG = { rate: 15, speed: 880, dmg: 9, life: 2.1, spread: 0.0035 };
const CANNON = { rate: 2.4, speed: 540, dmg: 55, splash: 17, splashDmg: 45, life: 3.2, fuse: 8 };
const ENEMY_ROUND = { speed: 640, life: 1.6 };
// guns under the nose, in aircraft coordinates
const TRUNNION = new THREE.Vector3(0,-1.36,-5.65);
const BARRELS = [new THREE.Vector3(0.165,0,1.16),new THREE.Vector3(-0.165,0,1.16)];
const LOCAL_AXIS = new THREE.Vector3(0,0,1);
const CANNON_POS = new THREE.Vector3(0, -1.85, -4.6);
const HIT_CENTRE = new THREE.Vector3(0, -0.6, -2.4);
const PLAYER_R = 3.6, RAIDER_R = 4.3;

function segSphere(p0, p1, c, r) {
  // closest approach of segment p0-p1 to c; returns t in [0,1] or -1
  const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
  const fx = p0.x - c.x, fy = p0.y - c.y, fz = p0.z - c.z;
  const L = dx * dx + dy * dy + dz * dz || 1e-9;
  const t = clamp(-(fx * dx + fy * dy + fz * dz) / L, 0, 1);
  const x = fx + dx * t, y = fy + dy * t, z = fz + dz * t;
  return x * x + y * y + z * z <= r * r ? t : -1;
}

export class Combat {
  constructor({ renderer, world, flight, craft, sound, acScene, quality, coarse }) {
    this.world = world; this.flight = flight; this.craft = craft; this.sound = sound; this.acScene = acScene; this.coarse = coarse;
    this.fx = new FX(world, quality);
    const loader = new THREE.TextureLoader();
    this.raiders = new Raiders(world, loader, Math.min(renderer.capabilities.getMaxAnisotropy(), 8));
    this.raiders.scene.add(this.fx.solid);
    this.bullets = []; this.hostile = [];
    this.health = 100; this.kills = 0; this.wave = 0; this.breakT = 4; this.mgT = 0; this.canT = 0;
    this.hurt = 0; this.hitMark = 0; this.warn = 0; this.downed = false; this.dead = false; this.deadT = 0; this.shake = 0;
    this.firingMG = false; this.firingCannon = false; this.gunHeat = 0; this.whizT = 0; this.alarmT = 0; this.bannerT = 0;
    this.target = null; this.started = false; this.smokeAcc = 0; this.fireAcc = 0;
    this._v = new THREE.Vector3(); this._v2 = new THREE.Vector3(); this._f = new THREE.Vector3(); this._e = new THREE.Vector3(); this._lights = [];
    this.pointer = null;
    this.aimPoint = new THREE.Vector3();
    this.sight = new THREE.Raycaster();
    this._inverse = new THREE.Quaternion();
    this.mount = new THREE.Group();
    this.mount.position.copy(TRUNNION);
    this.craft.root.add(this.mount);
    const iron = new THREE.MeshStandardMaterial({color:0x393632,metalness:0.72,roughness:0.62});
    this.mount.add(new THREE.Mesh(new THREE.SphereGeometry(0.255,20,12),iron));
    for (const end of BARRELS) {
      for (const [radius,len,z] of [[0.105,0.54,0.39],[0.056,0.52,0.88],[0.081,0.13,1.095]]) {
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(radius,radius,len,10),iron);
        tube.rotation.x = Math.PI/2; tube.position.set(end.x,0,z);
        this.mount.add(tube);
      }
    }
    this.buildCockpitKit();
    this.$ = (id) => document.getElementById(id);
  }

  // ---------------------------------------------------------------- cockpit hardware
  buildCockpitKit() {
    const body = this.craft.body;
    // master warning: a red lens on the instrument hood, with a lamp that floods the cabin when it flashes
    this.warnMat = new THREE.MeshStandardMaterial({ color: 0x2a0503, emissive: new THREE.Color(1, 0.06, 0.02), emissiveIntensity: 0, roughness: 0.3 });
    const housing = new THREE.MeshStandardMaterial({ color: 0x1b1916, roughness: 0.8, metalness: 0.3 });
    const g = new THREE.Group(); g.position.set(0, 0.816, -1.244); g.rotation.x = -0.35; body.add(g);
    for (const x of [-0.105, 0.105]) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.03, 0.034), housing); box.position.x = x; g.add(box);
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.02, 0.006), this.warnMat); lens.position.set(x, 0.002, 0.018); g.add(lens);
    }
    this.warnLight = new THREE.PointLight(0xff1a08, 0, 2.6, 2); this.warnLight.position.set(0, 0.858, -1.13); body.add(this.warnLight);
    // muzzle flash lighting the nose and lower glazing
    this.gunLight = new THREE.PointLight(0xffb36b, 0, 9, 2); this.gunLight.position.set(0, -0.9, -2.6); body.add(this.gunLight);
    // explosions nearby light the airframe and the cockpit
    this.boomLight = new THREE.PointLight(0xff8a40, 0, 0, 2); this.acScene.add(this.boomLight);
  }

  reset() {
    this.sortie=null; this.target=null; this.repaired=false;
    for (const b of this.bullets) b.dead = true;
    this.bullets.length = 0; this.hostile.length = 0;
    this.raiders.clear(); this.fx.clear();
    this.health = 100; this.kills = 0; this.wave = 0; this.breakT = 3.5; this.hurt = 0; this.warn = 0;
    this.downed = false; this.dead = false; this.deadT = 0; this.overShown = false;
    this.spawnGuard = 8; this.repairDelay = 0;
    this.runGate = -1; this.downT = 0; this.bannerT = 0;
    this.shake = this.hitMark = this.mgT = this.canT = 0;
    this.$('banner').classList.remove('show');
    this.craft.root.visible = true;
    this.$('over').classList.add('hide');
    document.body.classList.remove('over');
    this.updateStatus();
  }

  notice(text) {
    const b = this.$('banner'); b.textContent = text;
    b.classList.add('show'); this.bannerT = 2.5;
  }
  checkGate(beforeZ) {
    const fl = this.flight, gate = this.world.course.gates[this.runGate];
    if (beforeZ <= gate.z || fl.pos.z > gate.z) return;
    if (Math.abs(fl.pos.x-gate.x)>29 || fl.pos.y>gate.lintel-2.6) {
      if(this.sortie) this.sortie.finish(false,'Missed span '+(this.runGate+1));
      else this.notice('Span missed · Circle back');
      return;
    }
    this.sound.click();
    this.runGate++;
    if(this.sortie && (this.runGate===3||this.sortie.id==='rescue')){
      this.runGate=-1;
      this.notice(this.sortie.id==='race'?'Brake in the zone':'Beacon ahead · Slow down');
    } else if (this.runGate === 3) {
      this.runGate = -1; this.breakT = 4; fl.charge = 1;
      this.notice('Passage clear · Surge ready');
    } else this.notice('Span '+this.runGate+' / 3 · Keep low');
  }

  // ---------------------------------------------------------------- frame
  update(dt, fireMG, fireCannon, cam, view) {
    if (this.started) {
      this.spawnGuard = Math.max(0, this.spawnGuard - dt);
      this.repairDelay = Math.max(0, this.repairDelay - dt);
      if (!this.repairDelay && this.health > 0) this.health = Math.min(100, this.health + 3 * dt);
    }
    const fl = this.flight, fx = this.fx, gh = this.world.groundHeight;
    const q = fl.quat;
    const fwd = this._f.set(0, 0, -1).applyQuaternion(q);
    const eye = this._e.copy(EYE_LOCAL).applyQuaternion(q).add(fl.pos);
    const player = { pos: (this._pp || (this._pp = new THREE.Vector3())).copy(HIT_CENTRE).applyQuaternion(q).add(fl.pos), vel: fl.vel, speed: fl.speed, dead: this.downed || this.dead };
    this.player = player;
    const grit = this.grit || 0;
    player.visibility = this.sortie?.masked ? 95 : 540-365*grit;

    // waves
    if (this.started && !this.dead && (!this.sortie || this.sortie.id==="endless")) {
      const active = this.raiders.list.length;
      if (active === 0) {
        if (this.wave > 0 && !this.repaired) { this.repaired = true; this.health = Math.min(100, this.health + 35); }
        this.breakT -= dt;
        if (this.breakT <= 0) { this.startWave(); this.repaired = false; this.breakT = 5; }
      }
    }

    // weapons
    const armed = !this.sortie || this.sortie.spec.armed;
    if (armed) this.trackSight(cam,eye,fwd);
    this.mgT = Math.max(-0.001, this.mgT - dt); this.canT = Math.max(-0.001, this.canT - dt);
    const canFire = armed && !this.downed && !this.dead && !fl.crashed;
    let fired = false;
    this.didFireMG = canFire && fireMG && this.mgT <= 0;
    if (this.didFireMG) while (this.mgT <= 0) { this.mgT += 1 / MG.rate; this.fireGun(eye, fwd, this.gunIdx = (this.gunIdx ^ 1) || 0, view); fired = true; }
    if (canFire && fireCannon && this.canT <= 0) { this.canT = 1 / CANNON.rate; this.fireCannon(eye, fwd, view); fired = true; }
    this.gunLight.intensity = Math.max(0, this.gunLight.intensity - dt * 120);
    if (fired) this.shake = Math.max(this.shake, 0.08);

    // our rounds
    const list = this.raiders.list;
    for (const b of this.bullets) {
      if (b.dead) continue;
      b.t += dt;
      const p0 = b.p.clone();
      if (b.kind === 'cannon') b.v.y -= 9.81 * 0.5 * dt;
      b.p.addScaledVector(b.v, dt);
      if (this.world.course.blocked(p0,b.p)) {
        if (b.kind==='cannon') this.detonate(b.p.clone(),null,b.v,true);
        else fx.groundHit(b.p.clone(),false);
        b.dead = true; continue;
      }
      let hit = false;
      for (const e of list) {
        if (e.state !== 'fly') continue;
        if (b.kind === 'cannon') {
          const t = segSphere(p0, b.p, e.pos, CANNON.fuse);
          if (t >= 0) { this.detonate(p0.lerp(b.p, t), e, b.v); hit = true; break; }
        } else {
          const t = segSphere(p0, b.p, e.pos, RAIDER_R);
          if (t >= 0) {
            const hp = p0.lerp(b.p, t);
            const dir = this._v.copy(b.v).normalize();
            fx.hitSparks(hp, dir, this._v2.copy(e.dir).multiplyScalar(e.speed));
            const killed = this.raiders.damage(e, MG.dmg, this.ctx(), hp, 'mg');
            this.hitMark = 1; if (killed) this.onKill(e);
            hit = true; break;
          }
        }
      }
      if (!hit) {
        const g = gh(b.p.x, b.p.z);
        if (b.p.y < g) {
          const hp = b.p.clone(); hp.y = g + 0.2;
          if (b.kind === 'cannon') this.detonate(hp, null, b.v, true); else if (hp.distanceToSquared(fl.pos) < 2500 * 2500) fx.groundHit(hp, false);
          hit = true;
        }
      }
      if (hit || b.t > b.life) { b.dead = true; continue; }
      // the tracer: a bright head with a fading tail
      const d = this._v.copy(b.v).sub(fl.vel); const sp = d.length(); d.divideScalar(sp || 1);
      const len = Math.min(b.t * sp, b.kind === 'cannon' ? 12 : 15);
      if (b.kind === 'cannon') fx.streak(b.p, d, len, 0.2, [1, 0.62, 0.3], 60);
      else fx.streak(b.p, d, len, 0.09, [1, 0.7, 0.36], 42);
    }
    this.bullets = this.bullets.filter((b) => !b.dead);

    // their rounds
    for (const b of this.hostile) {
      if (b.dead) continue;
      b.t += dt;
      const p0 = b.p.clone(); b.p.addScaledVector(b.v, dt);
      if (this.world.course.blocked(p0,b.p)) { b.dead = true; continue; }
      if (!this.downed && !this.dead) {
        const t = segSphere(p0, b.p, player.pos, PLAYER_R);
        if (t >= 0) { this.hitPlayer(p0.lerp(b.p, t), b); b.dead = true; continue; }
        // a near miss cracks past the canopy
        if (!b.whizzed && segSphere(p0, b.p, player.pos, 16) >= 0 && this.whizT <= 0) { b.whizzed = true; this.whizT = 0.12; this.sound.whiz && this.sound.whiz(); }
      }
      if (b.p.y < gh(b.p.x, b.p.z)) { if (b.p.distanceToSquared(fl.pos) < 1200 * 1200) fx.groundHit(b.p.clone(), false); b.dead = true; continue; }
      if (b.t > b.life) { b.dead = true; continue; }
      const d = this._v.copy(b.v).sub(fl.vel); const sp = d.length(); d.divideScalar(sp || 1);
      fx.streak(b.p, d, Math.min(b.t * sp, 20), 0.1, [0.55, 1, 0.45], 40);
    }
    this.hostile = this.hostile.filter((b) => !b.dead);
    this.whizT -= dt;

    // raiders
    this.raiders.update(dt, this.ctx());
    // ramming
    if (!this.downed && !this.dead) for (const e of list) {
      if (e.state === 'fly' && e.pos.distanceToSquared(player.pos) < 7.5 * 7.5) {
        this.raiders.kill(e, this.ctx(), e.pos); this.onKill(e); this.damagePlayer(45, e.pos);
      }
    }

    // our own airframe when hurt: smoke, then fire
    this.updateOwnDamage(dt, view);

    // death: wait for the wreck to hit the ground
    if ((fl.crashed || (this.downed && fl.onGround)) && !this.dead && this.started) this.dead = true;
    if (this.dead) { this.deadT += dt; if (this.deadT > 2.6 && !this.overShown) this.showOver(); }

    // warning lamp: flashes below 30% hull
    const low = !this.dead && this.health < 30 && this.started;
    this.warnT = (this.warnT || 0) + dt;
    const on = low && (this.warnT * 3.2) % 1 < 0.55;
    this.warn = on ? 1 : 0;
    this.warnMat.emissiveIntensity = on ? 9 : (low ? 0.4 : 0);
    this.warnLight.intensity = on ? 1.6 : 0;
    if (low) { this.alarmT -= dt; if (this.alarmT <= 0) { this.alarmT = 1 / 1.6; this.sound.alarm && this.sound.alarm(); } } else this.alarmT = 0;

    this.hurt = Math.max(0, this.hurt - dt * 1.8); this.hitMark = Math.max(0, this.hitMark - dt * 5);
    this.shake = Math.max(0, this.shake - dt * 2.5);
    this.bannerT -= dt; if (this.bannerT <= 0) this.$('banner').classList.remove('show');

    // effects and transient lights
    const camFwd = this._v.set(0, 0, -1).applyQuaternion(cam.quaternion);
    const pix = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / Math.max(1, innerHeight);
    fx.update(dt, cam.position, camFwd, pix);
    const lights = fx.brightest(fl.pos, 3, this._lights);
    this.raiders.flashLights.forEach((l, i) => { const f = lights[i]; if (f) { l.position.copy(f.p); l.intensity = f.I; l.color.setRGB(f.c[0], f.c[1], f.c[2]); } else l.intensity = 0; });
    // the four raiders nearest the camera cast shadows on the ground
    const near = this.raiders.list.slice().sort((a, b) => a.pos.distanceToSquared(cam.position) - b.pos.distanceToSquared(cam.position));
    const RP = this.world.shared.uRaidP.value, RF = this.world.shared.uRaidF.value;
    for (let i = 0; i < 4; i++) { const e = near[i]; if (e) { RP[i].copy(e.pos); RF[i].copy(e.dir); } else RP[i].set(0, 1e6, 0); }
    // the two strongest also light the sand and stone
    const sh = this.world.shared;
    for (let i = 0; i < 2; i++) {
      const f = lights[i], B = i ? sh.uBoom1.value : sh.uBoom0.value, BC = i ? sh.uBoomC1.value : sh.uBoomC0.value;
      if (f) { B.set(f.p.x, f.p.y, f.p.z, f.I); BC.set(f.c[0], f.c[1], f.c[2]); } else B.w = 0;
    }
    const f0 = lights[0];
    if (f0) { this.boomLight.position.copy(f0.p); this.boomLight.intensity = f0.I; this.boomLight.color.setRGB(f0.c[0], f0.c[1], f0.c[2]); } else this.boomLight.intensity = 0;
    const ws = this.world.sunDirection;
    this.raiders.sun.position.copy(fl.pos).addScaledVector(ws, 100); this.raiders.sun.target.position.copy(fl.pos); this.raiders.sun.target.updateMatrixWorld();
    const sc = this.world.sunColor; this.raiders.sun.color.setRGB(sc.x, sc.y, sc.z).multiplyScalar(1 / 2.7); this.raiders.sun.intensity = ws.y > 0 ? 2.7 * Math.PI : 0;
    this.raiders.scene.environment = this.acScene.environment; this.raiders.scene.environmentIntensity = 0.85;
    this.shake = Math.max(this.shake, fx.shake * clamp(1 - (this.lastBoomDist || 1e9) / 700, 0, 1) * 0.6);
    this.updateStatus();
  }

  ctx() {
    return {
      player: this.player, fx: this.fx, gh: this.world.groundHeight, time: 0, sound: this.sound, wave: this.wave,
      shoot: (p, d, e) => { this.hostile.push({ p, v: d.multiplyScalar(ENEMY_ROUND.speed).addScaledVector(e.dir, e.speed), t: 0, life: ENEMY_ROUND.life, dmg: 2.2 + this.wave * 0.3 }); this.sound.distantGun && this.sound.distantGun(p.distanceTo(this.player.pos)); },
      onImpact: (e, p) => { this.lastBoomDist = p.distanceTo(this.player.pos); this.fx.shake = Math.max(this.fx.shake, 1); },
    };
  }

  startWave() {
    this.wave++;
    const n = Math.min(3 + this.wave * 2, 14);
    const fl = this.flight, gh = this.world.groundHeight;
    const groups = this.wave < 3 ? 1 : 2;
    let left = n;
    for (let gI = 0; gI < groups; gI++) {
      const k = gI === groups - 1 ? left : Math.ceil(n / groups); left -= k;
      const a = fl.heading + (this.wave === 1 ? rr(-0.6, 0.6) : rr(-Math.PI, Math.PI));
      const dir = new THREE.Vector3(-Math.sin(a), 0, -Math.cos(a));
      const c = fl.pos.clone().addScaledVector(dir, rr(1050, 1350));
      c.y = Math.max(gh(c.x, c.z) + 160, fl.pos.y + rr(-30, 140));
      for (let i = 0; i < k; i++) {
        const p = c.clone().add(new THREE.Vector3(rr(-90, 90), rr(-30, 50), rr(-90, 90)));
        p.y = Math.max(p.y, gh(p.x, p.z) + 120);
        this.raiders.spawn(p, fl.pos.clone().sub(p), this.wave);
      }
    }
    const b = this.$('banner'); b.textContent = `Wave ${this.wave} · ${n} raiders inbound`; b.classList.add('show'); this.bannerT = 3.2;
    this.sound.click();
  }

  trackSight(cam,eye,fwd) {
    if (this.pointer) {
      this.sight.setFromCamera(this.pointer,cam);
      const ray = this.sight.ray;
      const origin = ray.origin, dir = ray.direction;
      // Converge both barrels on the first terrain crossing instead of a
      // fixed plane. Refine the crossing so close strafing hits follow the sight.
      let near = 0, far = MG.speed*MG.life;
      const p = this.aimPoint;
      for (let t=3; t<far; t+=Math.min(10,2+t*0.013)) {
        ray.at(t,p);
        if (p.y<=this.world.groundHeight(p.x,p.z) || this.world.course.blocked(p,p,0.1)) {
          far=t;
          for(let j=0;j<6;j++){
            const mid = (near+far)*0.5;
            ray.at(mid,p);
            if(p.y<=this.world.groundHeight(p.x,p.z) || this.world.course.blocked(p,p,0.1)) far=mid;
            else near=mid;
          }
          break;
        }
        near=t;
      }
      this.target = this.pickTarget(origin,dir,far);
      ray.at(far,p);
    } else {
      this.target = this.pickTarget(eye,fwd);
      this.aimPoint.copy(eye).addScaledVector(fwd,450);
    }
    const fl=this.flight;
    const local = this._v2.copy(this.target ? this.target.pos : this.aimPoint).sub(fl.pos)
      .applyQuaternion(this._inverse.copy(fl.quat).invert()).sub(TRUNNION).normalize();
    this.mount.quaternion.setFromUnitVectors(LOCAL_AXIS,local);
  }
  pickTarget(eye, fwd, range=1400) {
    // the raider nearest the gunsight, within a narrow cone, for lead and gentle aim assist
    let best = null, bestA = this.pointer ? (this.coarse ? 0.055 : 0.016) : (this.coarse ? 0.1 : 0.065);
    for (const e of this.raiders.list) {
      if (e.state !== 'fly') continue;
      const d = this._v.subVectors(e.pos, eye); const dist = d.length();
      if (dist > Math.min(1400,range+RAIDER_R) || this.world.course.blocked(eye,e.pos)) continue;
      const a = Math.acos(clamp(d.dot(fwd) / dist, -1, 1));
      if (a < bestA) { bestA = a; best = e; }
    }
    return best;
  }
  leadPoint(e, from, speed, out) {
    // solve for the intercept in two passes
    out.copy(e.pos);
    const ev = this._v.copy(e.dir).multiplyScalar(e.speed).sub(this.flight.vel);
    for (let i = 0; i < 2; i++) { const t = out.distanceTo(from) / speed; out.copy(e.pos).addScaledVector(ev, t); }
    return out;
  }

  fireGun(eye, fwd, idx, view) {
    const fl = this.flight;
    const g = BARRELS[idx].clone().applyQuaternion(this.mount.quaternion).add(TRUNNION).applyQuaternion(fl.quat).add(fl.pos);
    let aim;
    if (this.target) aim = this.leadPoint(this.target, g, MG.speed, new THREE.Vector3());
    else aim = this.aimPoint.clone();
    const d = aim.sub(g).normalize();
    d.x += (R() - 0.5) * MG.spread * 2; d.y += (R() - 0.5) * MG.spread * 2; d.z += (R() - 0.5) * MG.spread * 2; d.normalize();
    this.bullets.push({ p: g.clone(), v: d.clone().multiplyScalar(MG.speed).addScaledVector(fl.vel,this.pointer && !this.target ? 0 : 1), t: 0, life: MG.life, kind: 'mg' });
    this.fx.muzzle(g, d, fl.vel, false);
    this.gunLight.intensity = view === 'cockpit' ? 5 : 3;
    this.sound.gun && this.sound.gun(view === 'cockpit');
  }
  fireCannon(eye, fwd, view) {
    const fl = this.flight;
    const g = CANNON_POS.clone().applyQuaternion(fl.quat).add(fl.pos);
    let aim;
    if (this.target) aim = this.leadPoint(this.target, g, CANNON.speed, new THREE.Vector3());
    else aim = this.pointer ? this.aimPoint.clone() : eye.clone().addScaledVector(fwd, 600);
    const d = aim.sub(g).normalize();
    this.bullets.push({ p: g.clone(), v: d.clone().multiplyScalar(CANNON.speed).addScaledVector(fl.vel,this.pointer && !this.target ? 0 : 1), t: 0, life: CANNON.life, kind: 'cannon' });
    this.fx.muzzle(g, d, fl.vel, true);
    this.gunLight.intensity = 9;
    this.shake = Math.max(this.shake, 0.22);
    this.sound.cannon && this.sound.cannon(view === 'cockpit');
  }

  detonate(p, direct, v, ground = false) {
    const fx = this.fx;
    if (ground) fx.explosion(p, 0.32, { ground: true, burn: 2.5, debris: 2 });
    else { fx.explosion(p, 0.36, { debris: 2 }); }
    this.sound.boom && this.sound.boom(0.45, p.distanceTo(this.flight.pos));
    if (direct) { const k = this.raiders.damage(direct, CANNON.dmg, this.ctx(), p, 'cannon'); this.hitMark = 1; if (k) this.onKill(direct); }
    for (const e of this.raiders.list) {
      if (e === direct || e.state !== 'fly') continue;
      const dd = e.pos.distanceTo(p);
      if (dd < CANNON.splash) { const k = this.raiders.damage(e, CANNON.splashDmg * (1 - dd / CANNON.splash), this.ctx(), p, 'cannon'); this.hitMark = 1; if (k) this.onKill(e); }
    }
  }

  onKill(ship) {
    if(ship && ship===this.sortie?.leader){
      this.sortie.leaderHit=true;
      this.notice('Command down · Break away');
    }
    this.kills++;
    this.killFlash = 1;
  }

  hitPlayer(p, b) {
    this.fx.hitSparks(p, this._v.copy(b.v).normalize(), this.flight.vel);
    this.damagePlayer(b.dmg, p);
    this.sound.hullHit && this.sound.hullHit();
  }
  damagePlayer(n, from) {
    if (this.downed || this.dead || !this.started) return;
    if (this.spawnGuard > 0) return;
    this.repairDelay = 5;
    n *= 0.36;
    this.health = Math.max(0, this.health - n);
    this.hurt = Math.min(1, this.hurt + 0.35 + n * 0.02);
    this.shake = Math.max(this.shake, 0.3 + n * 0.01);
    if (this.health <= 0) this.downed = true;
  }
  goDown() {
    this.downed = true;
    this.fx.explosion(this._v.copy(this.player.pos), 0.4, { vel: this.flight.vel, debris: 6 });
    this.sound.boom && this.sound.boom(0.8, 0);
    this.downT = 0;
  }
  wreck() {
    // the aircraft hits the ground: fireball, the airframe is gone
    this.dead = true; this.downed = true; this.deadT = 0;
    const p = this.flight.pos.clone();
    this.fx.explosion(p, 1.3, { ground: true, vel: this.flight.vel, debris: 22, burn: 30 });
    this.sound.boom && this.sound.boom(1.5, 0);
    this.craft.root.visible = false;
    this.health = 0;
  }
  showOver() {
    this.overShown = true;
    if(this.sortie && this.sortie.id!=='endless'){
      this.sortie.finish(false,'Aircraft lost');
      return;
    }
    this.$('overStats').textContent = `Wave ${Math.max(1, this.wave)} · ${this.kills} raider${this.kills === 1 ? '' : 's'} down`;
    this.$('over').classList.remove('hide');
    document.body.classList.add('over');
  }

  // the stricken aircraft: what the input looks like while falling
  downInput(inp, t) {
    inp.pitch = 0.55; inp.roll = 0.85 + Math.sin(t * 2) * 0.15; inp.yaw = 0.3; inp.lift = -1; inp.boost = 0;
  }

  updateOwnDamage(dt, view) {
    if (this.dead) return;
    const fl = this.flight, fx = this.fx;
    const smoke = this.downed ? 1 : clamp((55 - this.health) / 40, 0, 1);
    const fire = this.downed ? 1 : clamp((28 - this.health) / 20, 0, 1);
    if (smoke <= 0) return;
    this.smokeAcc += dt * (8 + 30 * smoke); this.fireAcc += dt * 50 * fire;
    // from the wing roots and engine bay behind the cabin, never inside it
    const src = () => new THREE.Vector3(rr(-0.9, 0.9), rr(0.6, 1.1), rr(0.2, 1.6)).applyQuaternion(fl.quat).add(fl.pos);
    while (this.smokeAcc > 1) {
      this.smokeAcc -= 1;
      const grey = this.downed ? rr(0.03, 0.07) : rr(0.12, 0.2) * (1 - fire * 0.7);
      fx.puff(src(), { v: fl.vel.clone().multiplyScalar(0.7), s0: 1.0 + smoke, s1: 6 + 8 * smoke, gk: 0.8, life: rr(3, 6 + 4 * smoke), drag: 1.1, buoy: 1, a: 0.5 + 0.4 * smoke, c: [grey, grey * 0.97, grey * 0.94], heat: fire * 1.6, hk: 2.5, wind: 1 });
    }
    while (this.fireAcc > 1) {
      this.fireAcc -= 1;
      fx.fire(src(), { v: fl.vel.clone().multiplyScalar(0.85), s0: rr(0.9, 1.6), s1: rr(2.2, 3.8), gk: 3, life: rr(0.25, 0.5), I: rr(9, 14), drag: 2.5, buoy: 2, wind: 0.3, hk: 0 });
    }
  }

  updateStatus() {
    const h = Math.round(this.health);
    if (h !== this._h) { this._h = h; this.$('hpFill').style.transform = `scaleX(${h / 100})`; this.$('hp').classList.toggle('low', h < 30); }
    const s = `${this.kills}`;
    if (s !== this._k) { this._k = s; this.$('kills').textContent = s; }
    const w = this.runGate >= 0 ? `G${this.runGate+1}/3` : `W${Math.max(1, this.wave)}`;
    if (w !== this._w) { this._w = w; this.$('waveLbl').textContent = w; }
  }

  // ---------------------------------------------------------------- overlay: sight, target brackets, threat arrows, hurt
  drawHud(g, cam, W, H, view) {
    g.clearRect(0, 0, W, H);
    if (!this.started) return;
    const fl = this.flight;
    const proj = (p, out) => { out.copy(p).project(cam); return out; };
    const sx = (v) => (v.x * 0.5 + 0.5) * W, sy = (v) => (-v.y * 0.5 + 0.5) * H;
    const v = this._v;
    if (!this.dead && !this.downed) {
      if (this.runGate >= 0) {
        const gate = this.world.course.gates[this.runGate];
        v.set(gate.x,gate.lintel-20,gate.z).project(cam);
        if (v.z < 1 && Math.abs(v.x)<0.95 && Math.abs(v.y)<0.9 && Math.abs(gate.z-fl.pos.z)>45) {
          g.save(); g.translate(sx(v),sy(v)); g.strokeStyle='rgba(255,229,160,0.85)';
          g.lineWidth=1.5; g.beginPath(); g.moveTo(-16,-6); g.lineTo(-16,5); g.lineTo(-10,5);
          g.moveTo(16,-6); g.lineTo(16,5); g.lineTo(10,5); g.stroke();
          g.fillStyle='#ffe8be';g.font='11px monospace';g.textAlign='center';
          g.shadowColor='#251604';g.shadowBlur=3;
          g.fillText(Math.round(Math.hypot(fl.pos.x-gate.x,fl.pos.z-gate.z))+' m',0,21);g.restore();
        }
      }
      // The cue stays clear of the targeting diamond and is included in recordings.
      if (fl.charge > 0 || fl.surge > 0 || fl.terrainAlert > 0) {
        g.save();
        g.translate(W/2, Math.max(102,H*0.205));
        g.textAlign = 'center'; g.font = '500 11px Arial,sans-serif';
        if('letterSpacing' in g)g.letterSpacing='2px';
        g.shadowColor = '#160e07'; g.shadowBlur = 4;
        g.fillStyle = fl.terrainAlert ? '#ffad70' : '#ffe2a4';
        const cue = fl.terrainAlert ? 'PULL UP' : fl.surge ? 'SURGE' :
          fl.charge >= 1 ? (this.coarse ? 'DASH READY' : 'SHIFT READY') : 'SKIM';
        g.fillText(cue, 0, 0);
        if (!fl.terrainAlert) {
          g.fillRect(-35, 5, 70*(fl.surge || fl.charge), 2);
          g.globalAlpha = 0.36; g.fillRect(-35, 5, 70, 2);
        }
        g.restore();
      }
      // gunsight at the guns' convergence, wherever the pilot is looking
      const eye = this._e.copy(EYE_LOCAL).applyQuaternion(fl.quat).add(fl.pos);
      const fwd = this._f.set(0, 0, -1).applyQuaternion(fl.quat);
      if (this.pointer) v.set(this.pointer.x,this.pointer.y,0);
      else proj(eye.clone().addScaledVector(fwd, 450), v);
      if ((!this.sortie || this.sortie.spec.armed) && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1) {
        const x = sx(v), y = sy(v);
        g.strokeStyle = 'rgba(255,243,216,0.94)'; g.lineWidth = 1.5;
        g.beginPath(); for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; g.moveTo(x + Math.cos(a - 0.39) * 13, y + Math.sin(a - 0.39) * 13); g.arc(x, y, 13, a - 0.39, a + 0.39); } g.stroke();
        g.fillStyle = 'rgba(255,236,200,0.9)'; g.fillRect(x - 1, y - 1, 2, 2);
        if (this.hitMark > 0) {
          g.strokeStyle = `rgba(255,120,80,${this.hitMark})`; g.lineWidth = 2; g.beginPath();
          for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { g.moveTo(x + a * 7, y + b * 7); g.lineTo(x + a * 13, y + b * 13); }
          g.stroke();
        }
      }
    }
    // raiders: corner brackets when visible, arrows at the edge when not
    const cx = W / 2, cy = H / 2, rad = Math.min(W, H) * 0.42;
    const camFwd = this._f.set(0, 0, -1).applyQuaternion(cam.quaternion);
    for (const e of this.dead ? [] : this.raiders.list) {
      if (e.state !== 'fly') continue;
      const dist = e.pos.distanceTo(cam.position);
      const command = e===this.sortie?.leader;
      if (!command && dist > 2600) continue;
      const isT = e === this.target;
      proj(e.pos, v);
      const ahead = this._v2.subVectors(e.pos, cam.position).dot(camFwd) > 0;
      if (ahead && Math.abs(v.x) < 1 && Math.abs(v.y) < 1) {
        const x = sx(v), y = sy(v);
        const s = clamp(1400 / dist * 6, 9, 30);
        if(command) {
          g.save(); g.fillStyle='#ffdd87'; g.font='600 10px Arial,sans-serif';
          g.shadowBlur=4; g.shadowColor='#120d04'; g.textAlign='center';
          g.fillText('COMMAND',x,y-s-6); g.restore();
        }
        g.strokeStyle = command ? '#ffdb77' : isT ? 'rgba(255,166,93,0.98)' : 'rgba(251,126,85,0.8)'; g.lineWidth = isT ? 1.8 : 1.2;
        g.beginPath();
        for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { g.moveTo(x + a * s, y + b * s * 0.55); g.lineTo(x + a * s, y + b * s); g.lineTo(x + a * s * 0.55, y + b * s); }
        g.stroke();
        if (isT && !this.downed) {
          // where to put the sight to hit it
          const lp = this.leadPoint(e, this._e.copy(EYE_LOCAL).applyQuaternion(fl.quat).add(fl.pos), MG.speed, new THREE.Vector3());
          proj(lp, v);
          if (v.z < 1) { const lx = sx(v), ly = sy(v); g.fillStyle = 'rgba(255,90,60,0.9)'; g.beginPath(); g.moveTo(lx, ly - 4); g.lineTo(lx + 4, ly); g.lineTo(lx, ly + 4); g.lineTo(lx - 4, ly); g.closePath(); g.fill(); }
          g.fillStyle = 'rgba(255,200,170,0.85)'; g.font = '11px monospace'; g.textAlign = 'left';
          g.fillText(`${Math.round(dist)} m`, x + s + 4, y + 3);
        }
      } else if (dist < 1600) {
        // off screen: an arrow on a ring, brighter the closer it is
        let dx = v.x, dy = -v.y; if (!ahead) { dx = -dx; dy = -dy; }
        const a = Math.atan2(dy * H, dx * W);
        const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
        const al = clamp(1.2 - dist / 1600, 0.25, 0.95);
        g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = command ? "#ffdb77" : `rgba(255,139,85,${al})`;
        g.beginPath(); g.moveTo(9, 0); g.lineTo(-4, -6); g.lineTo(-1, 0); g.lineTo(-4, 6); g.closePath(); g.fill(); g.restore();
      }
    }
    // hurt: red at the edges of vision; low hull pulses outside the cockpit too
    const pulse = this.health < 30 && !this.dead ? (view === 'cockpit' ? 0.1 : 0.22) * this.warn : 0;
    const red = Math.max(this.hurt * 0.55, pulse);
    if (red > 0.01) {
      const gr = g.createRadialGradient(cx, cy, Math.min(W, H) * 0.32, cx, cy, Math.hypot(W, H) * 0.55);
      gr.addColorStop(0, 'rgba(160,10,0,0)'); gr.addColorStop(1, `rgba(150,8,0,${red})`);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
  }
}
