// The opening crosses a shelf cut by a canyon and two detached sandstone towers.
// All relief is sampled by both the rendered surface and flight collision.
const formations = [
  [-1330, 3420, 360, 490, 370, -0.29],
  [-1175, 3300, 214, 250, 363, 0.27],
  [-837, 3330, 162, 274, 326, 0.55],
  [-711, 3180, 183, 236, 282, 0.45],
  [-1640, 3160, 465, 572, 603, 0.30],
  [-2010, 2770, 660, 477, 652, -0.49],
  [-445, 2485, 233, 334, 439, 0.62],
  [-169, 2290, 238, 265, 338, -0.22],
  [-1990, 2080, 464, 335, 428, -0.42],
  // Offset buttresses and detached stacks frame the southbound escape.
  [-265, 3050, 225, 398, 306, -0.31],
  [-74, 3230, 90, 149, 155, 0.26],
  [1060, 2780, 311, 445, 408, -0.33],
  [867, 2940, 114, 159, 205, 0.18],
  [1110, 3550, 514, 427, 556, 0.28],
  [682, 3650, 132, 218, 248, -0.36],
].map(([x, z, rx, rz, height, angle], seed) => ({
  x, z, rx, rz, height, seed, c: Math.cos(angle), s: Math.sin(angle),
  radius: Math.hypot(rx, rz) * 1.30,
}));

export const cliffBounds = { west: -3190, east: 1490, south: 4330, north: 1570 };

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

    // Several joint planes define the stack. Erosion varies around those
    // planes, with angular corners and a different outline at each hard bed.
    const planes = Math.max(u * 1.04, -u * 0.85, v * 0.93, -v * 1.12,
      u * 0.67 + v * 0.60, -u * 0.61 + v * 0.68,
      -u * 0.58 - v * 0.69, u * 0.72 - v * 0.52);
    if (planes > 1.38) continue;
    const wide = noise(u * 3.6 + f.seed * 7, v * 4.1 + 13);
    const joints = noise(u * 9.4 + v * 2.4 + 19, v * 2.5 + f.seed * 7);
    const chip = noise(dx / 19 + f.seed * 6, dz / 14 + 13);
    const erodedShelf = fade((430 - f.height) / 115);
    const cut = (1 - fade(Math.abs(joints - 0.50) / 0.22)) * (0.087 - 0.030 * erodedShelf);
    const r = planes + (wide - 0.51) * 0.20 + (chip - 0.48) * (0.047 - 0.026*erodedShelf);
    const talus = 0.30 * fade((1.27 - r) / 0.67);
    const lowerBed = 0.21 * fade((0.94 - r - cut * 0.7) / (0.094 + 0.09*erodedShelf));
    const middleBed = 0.25 * fade((0.79 - r - cut) / (0.073 + 0.11*erodedShelf));
    const cap = 0.22 * fade((0.650 - r - cut * 1.2 + v * 0.042) / (0.055 + 0.14*erodedShelf));
    const split = (1 - fade(Math.abs(u + v * 0.36 + 0.20) / 0.13)) * fade((v - 0.05) / 0.50);
    const crown = (wide - 0.48) * 0.069 + (chip - 0.51) * (0.043 - 0.024*erodedShelf)
      - split * (0.07 - 0.035*erodedShelf) - v * 0.018;
    // Joint-bounded slabs break the talus into ledges instead of isolated spikes.
    const slab = Math.max(Math.abs(joints-0.52)*1.5, Math.abs(wide-0.51)*1.8);
    const bench = fade((0.51-slab)/0.16) * fade((1.13-r)/0.07) * fade((r-0.73)/0.16);
    const fragments = fade((1.16 - r) / 0.13) * fade((r - 0.78) / 0.19)
      * fade((chip - 0.48) / 0.40) * 0.025 + bench * (0.034 + 0.022*chip);
    // Water follows joints through the soft beds and fans out near the foot.
    const drainage = noise(u*5.3 + wide*1.3 + f.seed, v*2.2);
    const slot = 1 - fade(Math.abs(drainage - 0.49) / (0.047 + 0.045*r));
    const incision = slot * fade((r-0.28)/0.30) * fade((1.19-r)/0.28);
    relief = Math.max(relief, f.height * (talus - 0.104*incision + lowerBed + middleBed + cap + fragments
      + crown * fade((1.21 - r) / 0.58)));
  }
  const edge = Math.min(x - cliffBounds.west, cliffBounds.east - x, z - cliffBounds.north, cliffBounds.south - z);
  return relief * fade(edge / 135);
}
