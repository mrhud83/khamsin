import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// South processional terraces and the projecting masonry on the gallery front.
// Coordinates are in the same world metres as the rendered citadel height map.
export function buildCityDetails() {
  const pieces = [];
  let stone = 0;
  function add(geometry, x, y, z, type) {
    const piece = geometry.index ? geometry.toNonIndexed() : geometry;
    if (piece !== geometry) geometry.dispose();
    piece.translate(x, y, z);
    piece.deleteAttribute('normal').deleteAttribute('uv');
    const count = piece.attributes.position.count;
    const info = new Float32Array(count * 2);
    const sky = new Float32Array(count * 3);
    const bounce = new Float32Array(count * 3);
    const shade = 0.31 + ((stone * 31) % 19) / 180;
    const variation = (stone++ * 73) % 251;
    for (let i = 0; i < count; i++) {
      info.set([type, variation], i * 2);
      sky.set([shade, shade * 0.96, shade * 0.91], i * 3);
      bounce.set([0.22, 0.19, 0.15], i * 3);
    }
    piece.setAttribute('aInfo', new THREE.BufferAttribute(info, 2));
    piece.setAttribute('aA', new THREE.BufferAttribute(sky, 3));
    piece.setAttribute('aB', new THREE.BufferAttribute(bounce, 3));
    pieces.push(piece);
  }

  function block(x, y, z, w, h, d, type = 0, bevel = 0) {
    const g = bevel ? new RoundedBoxGeometry(w, h, d, 1, bevel) : new THREE.BoxGeometry(w, h, d);
    add(g, x, y, z, type);
  }

  for (const side of [-1, 1]) {
    // Layered plinths, octagonal shafts, bronze grilles and shadowing cornices.
    for (let row = 0; row < 3; row++) {
      const x = side * (189 + 24 * row);
      for (let i = 0; i < 9; i++) {
        const z = 970 - i * 20;
        const tall = i % 3 === 0;
        const height = tall ? 15 : 8;
        block(x, 18.95, z, 8.5, 1.9, 8.8, 0, 0.37);
        block(x, 20.45, z, 6.8, 1.2, 6.8, 0, 0.22);
        add(new THREE.CylinderGeometry(2.05, 2.60, height, 8), x, 21 + height / 2, z, 0);
        block(x, 21.25 + height, z, 6.1, 1.12, 6.1, 0, 0.18);
        block(x, 22 + height, z, 6.7, 0.52, 6.7, 0, 0.12);
        if (tall) {
          block(x, 38.6, z, 3.8, 1.8, 3.8, 8, 0.18);
          block(x, 39.76, z, 4.5, 0.61, 4.5, 0, 0.13);
        }
      }
      // Stepped seat wall between walks, with breaks into the terraces.
      for (let i = 0; i < 4; i++) {
        const z = 957 - i * 45;
        block(x + side * 10, 19.58, z, 4.6, 3.16, 32, 0, 0.22);
        block(x + side * 10, 21.38, z, 5.3, 0.7, 32.8, 0, 0.17);
      }
    }
    // Screen of stone mullions across the gallery wings. Align the projecting
    // pieces with the slope of the existing south facade.
    for (let i = 0; i < 18; i++) {
      const x = side * (120 + i * 23.5);
      // Recessed sill, deep lintel and brass sun fins at low-pass height.
      block(x+side*11.75, 29.3, 639.6, 19.5, 1.2, 5.8, 0);
      block(x+side*11.75, 46.1, 640.4, 19.5, 1.4, 6.7, 0);
      for (let j=0;j<5;++j) {
        block(x+side*(4+j*3.8), 42.8, 641.3, 0.39, 5.35, 2.35, 8);
      }
      block(x, 37.5, 641, 3.9, 22, 8.7, 0, 0.43);
      block(x, 48.5, 637.3, 6.1, 2.2, 7.0, 0, 0.22);
      block(x, 27.1, 646, 6.5, 2.4, 8.8, 0, 0.20);
      block(x + side * 8.5, 37.8, 638.8, 7.2, 4.1, 3.4, 8, 0.11);
      for (const off of [-2, 0, 2]) block(x + side * 8.5 + off, 37.8, 641, 0.44, 3.06, 0.95, 8);
    }
    block(side * 325, 51.65, 633.2, 431, 2.6, 12, 0, 0.45);
    block(side * 325, 53.35, 633.6, 432, 1.0, 13, 0, 0.18);
    for (let i = 0; i < 12; i++) {
      const x = side * (119 + i * 36);
      block(x, 51.8, 640.5, 5.1, 1.2, 3.6, 8, 0.13);
    }
  }

  // Tapered piers follow the original keep's batter. They divide the
  // continuous south fin wall into deep bays with a shadowed foot and cap.
  function pier(x, z, bottom, top, width, depth, setback) {
    const geom = new THREE.BoxGeometry(width,top-bottom,depth);
    const p = geom.attributes.position;
    for (let j=0;j<p.count;j++) {
      if (p.getY(j)>0) {
        p.setX(j,p.getX(j)*0.69);
        p.setZ(j,p.getZ(j)-setback);
      }
    }
    add(geom,x,(top+bottom)/2,z,0);
    block(x,bottom+2,z+0.5,width+4,4.4,depth+3,0,0.20);
    block(x,top-1.7,z-setback,width*0.80,1.25,depth+1.1,8);
    block(x,top,z-setback,width*0.88,2.3,depth+1.9,0,0.16);
  }
  for (const side of [-1,1]) {
    for (const [offset,width,projection] of [[66,27,34],[144,13,20],[219,15,21],
      [310,39,42],[404,17,22],[481,14,19],[570,32,34],[655,17,25]]) {
      pier(side*offset,332,18,128.5,width,projection,54.6);
    }
    // Smaller supports and bronze ventilation slots under the next terrace.
    for (const [offset,w] of [[74,18],[181,14],[291,28],[420,17]]) {
      pier(-40+side*offset,166,128.5,201.3,w,19,44.2);
    }
    for (const offset of [94,267,460,556]) {
      pier(side*offset,655,18,60.5,offset===94?23:12,15,25);
    }
    // Service balconies recessed between the two inner pairs of piers.
    for (const y of [48,85]) {
      const z = 330-(y-18)*0.42/0.85;
      block(side*106,y,z+3,69,2.4,13,0,0.15);
      block(side*106,y+2,z+9,69,1.9,1.25,8);
      for (let j=0;j<8;j++) {
        block(side*(81+7*j),y-3,z+2,1.7,5,9,8);
      }
    }
  }
  // Central gate: deep returns, offset bronze leaves, clerestory and a
  // stepped stone hood. Its solid back is the existing south wall.
  block(0,56,334,96,76,11,6);
  for (const sign of [-1,1]) {
    block(sign*21,49,340,40,62,2.1,8);
    block(sign*47,57,338,10,78,25,0,0.31);
    for(let j=0;j<4;j++) block(sign*(6+10*j),49,341.4,0.9,61,1.1,8);
    for(let j=0;j<3;j++) block(sign*21,27+j*22,341.9,40,1.5,1.2,8);
  }
  block(0,95,313,113,8,82,0,0.44);
  block(0,101,311,108,4.3,75,0,0.24);
  block(0,104,309,102,1.8,70,8);

  // Recessed air galleries cut into the sloping wings. A dark rear plane
  // sits behind projecting stone ribs, interrupted by solid structural bays.
  function gallery(x, y, z, height, setback, width, slots) {
    function slab(dx, start, end, span, depth, projection, material=0) {
      const shape = new THREE.BoxGeometry(span,end-start,depth);
      const p = shape.attributes.position;
      for(let i=0;i<p.count;i++) {
        const rise = p.getY(i) + (start+end)/2;
        p.setZ(i,p.getZ(i)-setback*rise/height+projection-depth/2);
      }
      add(shape,x+dx,y+(start+end)/2,z,material);
    }
    slab(0,0,height,width,28,0);
    slab(0,4,height-6,width-7,2,0.75,6);
    const pitch = (width-10)/slots;
    for(let i=0;i<=slots;i++) {
      const dx = (i-slots/2)*pitch;
      slab(dx,3,height-5,pitch*0.68,11,9,2);
    }
    slab(0,0,5,width,17,10);
    slab(0,height-6,height,width,19,11);
    for(const s of [-1,1]) slab(s*(width/2-2.8),1,height-1,5.6,17,10);
    block(x,y+1+height,z-setback-13,width+2,3,50,0,0.55);
  }
  for (const side of [-1,1]) {
    gallery(side*210,62,352,66.5,45,144,13);
    gallery(side*424,32,369,96.5,62,161,16);
    gallery(-50+side*317,129,204,72,52,146,13);
    gallery(-53+side*465,129,195,54,42,121,11);
  }

  // Paired sandstone aprons flank the portal. Each bed tapers and leans
  // back towards the keep. Recessed backing catches shadows in the gaps.
  function apron(side, bottom, top, inner, outer, depth, offset) {
    const [y0, z0] = bottom;
    const [y1, z1] = top;
    const width = outer - inner;
    const shape = new RoundedBoxGeometry(width, y1-y0, depth, 1, 0.65);
    const vertices = shape.attributes.position;
    for (let i = 0; i < vertices.count; i++) {
      const y = vertices.getY(i) + (y0+y1)/2;
      const t = (y-128.5)/224;
      const lateral = (inner+outer)/2 + vertices.getX(i);
      const x = -62 - 28*t + side*(lateral*(1-0.25*t));
      const front = THREE.MathUtils.lerp(z0,z1,(y-y0)/(y1-y0));
      vertices.setXYZ(i,x,y,front + offset + vertices.getZ(i) - depth/2);
    }
    add(shape,0,0,0,0);
  }
  for (const side of [-1,1]) {
    const beds = [[128,194],[163,169],[202,141],[276,57],[347,-34]];
    for (let i=1; i<beds.length; i++) {
      const base = beds[i-1], cap = beds[i];
      apron(side,base,cap,53,222,70,-5);
      const inset = i === 2 ? 2 : 0;
      apron(side,[base[0]+0.8,base[1]-0.8],[cap[0]-0.8,cap[1]+0.8],55,207,12,inset);
      apron(side,base,cap,213,228,29,5);
    }
    // A pair of stepped drip edges interrupts the long plane of the apron.
    // Leave the slot beneath the cap open to throw a deep horizontal shadow.
    apron(side,[193,147],[196,145],57,207,13,5);
    apron(side,[198,144],[200,143],57,207,10,3);
    apron(side,[335,-18],[343,-29],54,209,27,15);
    apron(side,[327,-8],[332,-14],55,207,14,-1);
    block(-90+side*106,348,-52,136,6,55,0,0.9);
    block(-90+side*106,352,-54,129,2.4,48,0,0.4);
    // Stepped flank buttresses break the continuous bands of openings.
    for (const [x,width] of [[268,61],[398,43]]) {
      pier(-57 + side*x,178,128.5,201,width,41,49);
    }
    pier(-70+side*247,45,201,276,48,34,38);
  }

  // Heavy battered walls have a sloping base and a recessed joint below
  // each coping. The projecting caps cast real shadows across the terraces.
  function bastion(x, z, bottom, top, width, depth, rake) {
    const height = top-bottom;
    const mass = new RoundedBoxGeometry(width,height,depth,1,1.2);
    const pos = mass.attributes.position;
    for (let i=0;i<pos.count;i++) {
      const t = pos.getY(i)/height + 0.5;
      pos.setX(i,pos.getX(i)*(1-2*rake*t/width));
      pos.setZ(i,pos.getZ(i)*(1-2*rake*t/depth));
    }
    add(mass,x,bottom+height/2,z,0);
    const w = width-2*rake, d = depth-2*rake;
    block(x,top+1.6,z,w-4,3.5,d-4,8);
    block(x,top+5,z,w+6,4.2,d+6,0,0.65);
  }
  bastion(-95,-230,333,424,351,256,24);
  bastion(-95,-230,430,449,282,187,7);
  block(-95,456,-230,267,2,169,0,0.45);
  for (const side of [-1,1]) {
    // Extend the upper shield to the coping with a deep central cleft.
    apron(side,[353,-35],[424,-111],49,221,68,0);
    block(-95+side*91,427,-114,123,7,44,0,0.8);
    // Offset shoulders shelter the side stairs from the prevailing wind.
    const flank = -79 + side*241;
    block(flank,339,-159,87,5,229,0,0.7);
    block(flank-side*37,345,-168,10,9,198,0,0.55);
    for (const [along,span] of [[-234,55],[-157,77],[-92,42]]) {
      block(flank+side*38,344,along,8,7,span,0,0.48);
    }
    bastion(-79+side*241,-163,258,329,138,317,22);
    bastion(-56+side*364,-122,173,247,147,394,25);
    bastion(-40+side*498,-85,111,182,135,480,20);
    // Anchor the tall screens and break the lower grille into galleries.
    for (const [x,w] of [[116,56],[312,109],[552,88]]) {
      pier(side*x,351,18,128,w,70,61);
      block(side*x,131,263,w*0.79,6,110,0,0.7);
    }
  }

  const merged = mergeGeometries(pieces);
  for (const geometry of pieces) geometry.dispose();
  return merged;
}
