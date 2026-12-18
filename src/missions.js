import * as THREE from 'three';

export const sorties = [
  {id:'race', name:'South Passage', role:'Time trial', limit:26,
    brief:'Thread all three spans, then brake below 12 m/s inside the gold zone. You have 26 seconds. Hold Dash down the straight.'},
  {id:'evade', name:'Ghost Signal', role:'Evasion', limit:55,
    brief:'Two hunters are on your tail. Stay below 40 m at over 35 m/s for 10 seconds total. Bank left, then right while low. No guns.'},
  {id:'strike', name:'Sever the Line', role:'Intercept', limit:90, armed:true,
    brief:'Destroy the gold command ship. Then put 450 m between you and every surviving escort before the 90-second window closes.'},
  {id:'rescue', name:'Last Beacon', role:'Rescue', limit:75,
    brief:'Pass under the first span. Hover over the beacon at 5–30 m and under 8 m/s for 3 seconds. Then climb to 90 m to evacuate.'},
  {id:'endless', name:'Citadel Patrol', role:'Dogfight', armed:true,
    brief:'Hold the citadel against successive waves. Clear a wave to repair your hull. Skim below 30 m at speed to charge a dash.'}
];

const key=id=>'khamsin.best.1.'+id;
export function best(id){
  try { return Number(localStorage.getItem(key(id))) || 0; } catch { return 0; }
}

export class Sortie {
  constructor(spec,c){
    this.spec=spec;
    this.id=spec.id;
    this.elapsed=this.hold=this.turns=0;
    this.nav=new THREE.Vector3();
    this.done=false;
    this.label='';
    const {flight:f,world:w}=c;
    const start=w.course.start;
    if(this.id==='race'||this.id==='rescue'||this.id==='evade'){
      f.pos.copy(start);
      const back=this.id==='evade';
      if(back) f.pos.y=w.groundHeight(f.pos.x,f.pos.z)+36.2;
      f.heading=back?Math.PI:0;
      f.quat.setFromAxisAngle(new THREE.Vector3(0,1,0),f.heading);
      f.speed=f.fwdSpeed=back?42:36;
      f.vel.set(0,0,back?42:-36);
      f.agl=f.pos.y-w.groundHeight(f.pos.x,f.pos.z)-2.2;
      if(!back){
        c.runGate=0;
        const z=this.id==='race'?start.z-790:start.z-334;
        this.zone=new THREE.Vector3(start.x,w.groundHeight(start.x,z)+16,z);
        this.radius=this.id==='race'?61:39;
      }
    }
    if(this.id==='strike'||this.id==='evade'){
      const strike=this.id==='strike';
      const forward=new THREE.Vector3(0,0,-1).applyQuaternion(f.quat);
      const right=new THREE.Vector3(1,0,0).applyQuaternion(f.quat);
      for(const i of strike?[0,-1,1]:[-1,1]){
        const p=f.pos.clone().addScaledVector(forward,strike?785-90*Math.abs(i):-260)
          .addScaledVector(right,i*99);
        p.y=Math.max(w.groundHeight(p.x,p.z)+85,f.pos.y+(strike?32:65));
        const ship=c.raiders.spawn(p,f.pos.clone().sub(p),1);
        if(!i) this.leader=ship;
      }
    }
    c.notice(spec.name+' · '+spec.role);
    this.tick(0,c);
  }

  finish(win,reason){
    if(this.done)return;
    this.done=true;
    this.win=win;
    this.reason=reason;
    if(win){
      const prev=best(this.id);
      this.record=!prev||this.elapsed<prev;
      if(this.record)try{localStorage.setItem(key(this.id),String(this.elapsed));}catch{}
    }
  }

  tick(dt,c){
    if(this.done||this.id==='endless')return;
    const f=c.flight;
    this.elapsed+=dt;
    this.left=Math.max(0,this.spec.limit-this.elapsed);
    if(c.dead||f.crashed||c.downed) return;
    if(!this.left)return this.finish(false,'Time expired');
    const speed=Math.hypot(f.vel.x,f.vel.z);
    if(this.id==='evade'){
      const low=f.agl<40 && !f.onGround;
      this.masked=low&&speed>35;
      if(this.masked){
        this.hold+=dt;
        if((this.turns===0&&f.roll>0.28)||(this.turns===1&&f.roll< -0.28)){
          this.turns++;
          c.sound.click();
        }
      }
      this.label=this.masked?['Bank left  ←','Bank right  →','Signal fading'][this.turns]:!low?'Descend below 40 m':'Accelerate past 35 m/s';
      this.progress=this.hold/10;
      if(this.turns===2&&this.masked&&this.hold>=10-1e-6)this.finish(true,'Pursuit lost');
    }else if(this.id==='strike'){
      if(!this.leaderHit){
        this.label='Intercept command';
        if(this.leader.state!=='fly')this.finish(false,'Command ship lost');
      }else{
        let gap=Infinity;
        for(const ship of c.raiders.list)if(ship.state==='fly')gap=Math.min(gap,ship.pos.distanceTo(f.pos));
        this.label='Escape  '+Math.round(Math.min(450,gap))+' / 450 m';
        this.progress=gap/450;
        if(gap>=450)this.finish(true,'Command silenced');
      }
    }else if(c.runGate>=0){
      this.label=this.id==='race'?'Span '+(c.runGate+1)+' / 3':'Under the first span';
    }else if(this.id==='race'){
      this.range=Math.hypot(f.pos.x-this.zone.x,f.pos.z-this.zone.z);
      this.label=this.range<=this.radius?'Brake below 12 m/s':f.pos.z<this.zone.z?'Turn back to zone':'Brake now';
      if(this.range<=this.radius && f.speed<12)this.finish(true,'Passage clear');
    }else if(!this.rescued){
      this.range=Math.hypot(f.pos.x-this.zone.x,f.pos.z-this.zone.z);
      const here=this.range<=this.radius;
      const level=f.agl>=5&&f.agl<=30;
      this.hold=here&&level&&f.speed<8?this.hold+dt:0;
      this.progress=this.hold/3;
      this.label=!here?'Reach beacon':!level?'Hold 5–30 m clearance':f.speed>=8?'Brake below 8 m/s':'Hoisting crew';
      if(this.hold>=3-1e-6){
        this.rescued=true;
        c.sound.click(); c.notice('Crew aboard · Climb');
      }
    }else{
      this.progress=f.agl/90;
      this.label='Climb to 90 m';
      if(f.agl>=90)this.finish(true,'Crew evacuated');
    }
  }

  draw(g,cam,W,H,c){
    if(this.done||this.id==='endless'||c.downed)return;
    const f=c.flight;
    g.save();
    const narrow=W<560, y=H<490?24:Math.max(34,Math.min(56,H*.057));
    g.translate(W/2,y);
    g.textAlign='center';
    g.shadowColor='rgba(10,7,4,.96)';g.shadowBlur=4;
    g.font='500 '+(narrow?10:12)+'px Arial,sans-serif';
    if('letterSpacing' in g)g.letterSpacing=narrow?'0.45px':'1.2px';
    g.fillStyle='#fff3d8';
    g.fillText(this.label.toUpperCase(),0,0,Math.min(320,W-132));
    if('letterSpacing' in g)g.letterSpacing='0px';
    // A fixed central clock keeps the readout steady as the numbers change.
    g.font=(narrow?'10':'11')+'px monospace';
    const offset=narrow?73:88;
    const speed=this.id==='evade'?Math.hypot(f.vel.x,f.vel.z):f.speed;
    g.fillText(Math.round(f.agl)+' M AGL',-offset,17);
    g.fillText(Math.round(speed)+' M/S',offset,17);
    g.fillStyle=this.left<=6?'#ff936c':'#ffda98';
    g.fillText(this.left.toFixed(1)+' S',0,17);
    for(const side of [-1,1])g.fillRect(side*offset*.5,12,2,2);
    if(this.progress!=null){
      const w=offset*2+18;
      g.fillStyle='#271c10aa';g.fillRect(-w/2,24,w,2);
      g.fillStyle='#ffd68c';g.fillRect(-w/2,24,w*Math.min(1,this.progress),2);
      if(this.id==='evade')g.fillText(Math.min(10,this.hold).toFixed(1)+' / 10 S',0,39);
    }
    g.restore();
    if(!this.zone||c.runGate>=0||this.rescued)return;
    // Project perimeter markers at ground level, independent of screen size.
    g.save();g.fillStyle='#ffd487';g.shadowColor='#290f01';g.shadowBlur=3;
    for(let i=0;i<24;i++){
      const a=i*Math.PI/12;
      const p=this.nav.set(this.zone.x+Math.cos(a)*this.radius,this.zone.y-15,this.zone.z+Math.sin(a)*this.radius).project(cam);
      if(p.z<1&&p.z>=-1&&Math.abs(p.x)<1&&Math.abs(p.y)<1)
        g.fillRect((p.x+1)*W/2-1,(1-p.y)*H/2-3,2,6);
    }
    g.restore();
    const v=this.nav.copy(this.zone).project(cam);
    const front=v.z<1 && v.z>=-1;
    const dx=v.x*W/2,dy=-v.y*H/2;
    g.save(); g.translate(W/2,H/2);
    g.strokeStyle=g.fillStyle='#ffda8c';g.lineWidth=1.4;
    g.shadowColor='#150d06';g.shadowBlur=3;
    if(front && Math.abs(dx)<W*.43 && Math.abs(dy)<H*.38){
      g.translate(dx,dy);g.beginPath();g.arc(0,0,14,0,Math.PI*2);g.stroke();
      g.font='11px monospace';g.textAlign='center';
      g.fillText(Math.round(this.range)+' m',0,31);
    }else if(this.range>this.radius){
      g.rotate(Math.atan2(front?dy:-dy,front?dx:-dx));
      g.translate(Math.min(W,H)*.34,0);
      g.beginPath();g.moveTo(9,0);g.lineTo(-5,6);g.lineTo(-5,-6);g.closePath();g.fill();
    }
    g.restore();
  }
}
