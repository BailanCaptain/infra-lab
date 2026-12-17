// North corner (u,v) and footprint on the isometric floor. These measurements
// also drive the artwork, hit testing, contact shadows and clearance checks.
export const equipment = {
  4: [-107, 57, 40, 42],
  5: [25, 102, 42, 38],
  6: [126, 45, 58, 43],
  7: [211, -46, 54, 42],
  8: [249, -151, 48, 47],
  request: [-122, -175, 29, 61],
  network: [-55, -173, 52, 27],
  hardware: [118, -177, 56, 28],
  benchmark: [82, -114, 72, 39],
};

export const posts = [
  [-100, -70],
  [-65, -68],
  [-66, -151],
  [24, -151],
  [110, -151],
  [206, -151],
];

// The atlas and the runtime both align these pixels with the contact point.
export const actorCell = { width: 42, height: 60, footX: 21, footY: 53 };

export const project = (u, v, z = 0) => [264 + u - v, 312 + (u + v) * 0.5 - z];
export const floorUV = (x, y, z = 0) => [y - 312 + (x - 264) * 0.5 + z, y - 312 - (x - 264) * 0.5 + z];

// The bench light and its halo share the same point above the memory slots.
export const probeLamp = project(equipment.hardware[0] + 45, equipment.hardware[1] + 11, 56);

// The bench runs a calibration tone. The diagnostic monitor shows an
// irregular trace. The artwork and the live beams use the same samples.
export function referenceWave(t) {
  return 0.5 + 0.31 * Math.sin(4 * Math.PI * t);
}

export function scopeTrace(t) {
  return 0.5 + Math.sin(t * 15.2) * 0.23 + Math.sin(t * 32) * 0.105 + Math.sin(t * 54) * 0.045;
}
