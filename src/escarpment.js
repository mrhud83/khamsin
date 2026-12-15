// Eroded sandstone benches on the opening flight path. Heights are in metres.
// Each footprint has a talus apron, two hard beds, and a broken cap.
const formations = [
  [-1285, 3390, 375, 465, 382, -0.38],
  [-1090, 3320, 216, 235, 406, 0.28],
  [-1575, 3150, 495, 610, 592, 0.31],
  [-1975, 2790, 685, 500, 650, -0.57],
  [-485, 2510, 257, 337, 439, 0.58],
  [-300, 2320, 375, 280, 306, -0.23],
  [-1920, 2100, 515, 275, 410, -0.37],
].map(([x, z, rx, rz, height, angle], seed) => ({
  x, z, rx, rz, height, seed, c: Math.cos(angle), s: Math.sin(angle),
  radius: Math.max(rx, rz) * 1.26,
}));

export const cliffBounds = { west: -2980, east: 270, south: 4240, north: 1620 };

function fade(t) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

function hash(x, z) {
  let v = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967295;
}

function noise(x, z) {
  const i = Math.floor(x), j = Math.floor(z);
  const u = fade(x - i), v = fade(z - j);
  const a = hash(i, j), b = hash(i, j + 1);
  return (a + (hash(i + 1, j) - a) * u) * (1 - v) + (b + (hash(i + 1, j + 1) - b) * u) * v;
}

export function rockRelief(x, z) {
  if (x <= cliffBounds.west || x >= cliffBounds.east || z <= cliffBounds.north || z >= cliffBounds.south) return 0;
  let relief = 0;
  for (const f of formations) {
    const dx = x - f.x, dz = z - f.z;
    if (Math.abs(dx) > f.radius || Math.abs(dz) > f.radius) continue;
    const u = (dx * f.c + dz * f.s) / f.rx;
    const v = (dz * f.c - dx * f.s) / f.rz;
    const broad = noise(dx / 119 + f.seed * 13, dz / 103 - f.seed * 17);
    const broken = noise(dx / 32 - f.seed * 6, dz / 39 + 4);
    const r = (Math.abs(u) ** 2.6 + Math.abs(v) ** 2.6) ** (1 / 2.6)
      + 0.24 * (broad - 0.5) + 0.09 * (broken - 0.5);
    const slope = 0.27 * fade((1.18 - r) / 0.65);
    const bench = 0.29 * fade((0.90 - r) / 0.16);
    const cliff = 0.34 * fade((0.69 - r) / 0.125);
    const cap = 0.12 * fade((0.51 - r) / 0.19);
    const joint = 1 - Math.abs(2 * noise(u * 12.5 + v * 1.1, v * 3.8 + f.seed * 11) - 1);
    const gully = fade((joint - 0.77) / 0.23) * fade((r - 0.31) / 0.23);
    const eroded = (broad - 0.49) * 0.13 + (broken - 0.52) * 0.066 - gully * 0.08;
    relief = Math.max(relief, f.height * (slope + bench + cliff + cap + eroded * fade((1.12 - r) / 0.57)));
  }
  const edge = Math.min(x - cliffBounds.west, cliffBounds.east - x, z - cliffBounds.north, cliffBounds.south - z);
  return relief * fade(edge / 110);
}
