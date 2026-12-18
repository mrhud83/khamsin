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

  const merged = mergeGeometries(pieces);
  for (const geometry of pieces) geometry.dispose();
  return merged;
}
