import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// The spans must stay out of the terrain height map. A height map would turn
// every opening into an invisible wall. Use the same boxes for stone and hits.
export function causeway(ground) {
  const gates = [], pieces = [], blocks = [];
  const startZ = 2100;
  let x = 0, relief = Infinity, top = 0;
  // Find a level approach across the southern basin, clear of tall buildings.
  for (let column=-6;column<=6;column++) {
    let hi=-Infinity, lo=Infinity;
    for (let dz=0;dz<870;dz+=6) for (const dx of [-26,0,26]) {
      const h = ground(column*100+dx,startZ-dz);
      hi = Math.max(hi,h); lo = Math.min(lo,h);
    }
    const cost = hi-lo+0.18*Math.max(0,hi-50)+Math.abs(column)*0.45;
    if (cost < relief) { relief = cost; top = hi; x = column*100; }
  }
  function block(cx,cy,cz,w,h,d,bronze=false) {
    const geom = new THREE.BoxGeometry(w,h,d).toNonIndexed();
    geom.translate(cx,cy,cz); geom.deleteAttribute('uv'); geom.deleteAttribute('normal');
    const n = geom.attributes.position.count;
    const info = new Float32Array(n*2), sky = new Float32Array(n*3), bounce = new Float32Array(n*3);
    for(let j=0;j<n;j++) {
      info.set([bronze?8:0,(pieces.length*73)%251],j*2);
      const ao = geom.attributes.position.getY(j) > cy ? 0.51 : 0.28;
      sky.set([ao,ao*0.96,ao*0.89],j*3); bounce.set([0.21,0.16,0.11],j*3);
    }
    geom.setAttribute('aInfo',new THREE.BufferAttribute(info,2));
    geom.setAttribute('aA',new THREE.BufferAttribute(sky,3));
    geom.setAttribute('aB',new THREE.BufferAttribute(bounce,3));
    geom.computeBoundingBox(); blocks.push(geom.boundingBox); pieces.push(geom);
  }
  for (let i=0;i<3;i++) {
    const z = startZ-200-i*230, lintel = top+51-i*6;
    gates.push({x,z,lintel});
    for(const side of [-1,1]) {
      const foot = x+side*46;
      const bottom = Math.min(top,ground(foot,z))-16;
      block(foot,(lintel+bottom)/2,z,28,lintel-bottom,21);
      block(foot,lintel-3,z,33,6,25);
      block(foot,lintel-7,z,30,2,23,true);
      for (let n=0;n<4;n++) {
        block(foot+side*(6-n*4),lintel-21,z+11,1.4,26,1.7,true);
      }
      block(foot+side*19,lintel-15,z,10,36,15);
    }
    block(x,lintel+5,z,142,10,21);
    block(x,lintel+11,z,146,2,24,true);
    block(x,lintel+13,z,144,2,23);
    for(let n=-6;n<=6;n++) block(x+10*n,lintel+15,z,4,2,19);
  }
  const geometry = mergeGeometries(pieces);
  pieces.forEach(g=>g.dispose());
  const line = new THREE.Ray(), hit = new THREE.Vector3();
  function blocked(a,b,r=0) {
    if (Math.min(a.z,b.z)>1920+r || Math.max(a.z,b.z)<1420-r ||
        Math.min(a.x,b.x)>x+75+r || Math.max(a.x,b.x)<x-75-r) return false;
    const length = a.distanceTo(b);
    line.origin.copy(a); line.direction.subVectors(b,a).normalize();
    for(const box of blocks) {
      if (r) {
        if (box.distanceToPoint(b)<=r) return true;
      } else if (box.containsPoint(a) || (line.intersectBox(box,hit) && hit.distanceTo(a)<=length)) return true;
    }
    return false;
  }
  return { geometry, gates, blocked, start:new THREE.Vector3(x,top+21,startZ) };
}
