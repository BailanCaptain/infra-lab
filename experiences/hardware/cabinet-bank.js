import * as THREE from "three";
import { addInstancedBoxes } from "./level-builders.js";
import { removeInstances } from "./assembly-layout.js";
import { cabinetRow, slotCenter } from "./superpod-catalog.js";

// Millimetres. Every detail of the same finish shares a single instanced
// draw call across the row, calibrated 1:1 to our single-rack GLB finishes
// (Recess, Charcoal, Lid / sage grey, Silver / warm satin, Copper, Contacts).
const finishes = {
  void: 0x1f2725, body: 0x333d3a, edge: 0x4a5753, plate: 0x7e8e87,
  rim: 0x9aa39f, alloy: 0xb8beb8, nickel: 0xccd1cc, grip: 0xac4c3e,
  copper: 0xbb7f60, supply: 0x4d8398, return: 0xa65243,
  latch: 0x8fa352, link: 0x1f9e8e, ferrule: 0xb89960,
};
const offsets = (count, pitch) =>
  Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * pitch);
const sides = [-1, 1];

// This is the port field shared by the two A3 systems. The cable anchors
// in a3-supernode.js also use these exact coordinates.
export function lingQuFace() {
  const sockets = Array.from({ length: 48 }, (_, i) => [
    (i % 16 - 7.5) * 21.9 + (Math.floor(i % 16 / 4) - 1.5) * 11.4,
    [27.7, -9.8, -27.4][Math.floor(i / 16)],
  ]);
  return { sockets, fans: offsets(4, 78.4), power: [19.8, -19.8] };
}

function batch(root, resources) {
  const { unitBox, cabinetMats } = resources;
  const jobs = new Map();
  const trays = new Map();
  let current;
  function beginTray(slot) {
    current = slot;
  }
  const add = (finish, shape, box) => {
    const key = finish + shape;
    if (!jobs.has(key)) jobs.set(key, { finish, shape, boxes: [] });
    const job = jobs.get(key);
    if (current) {
      if (!trays.has(current)) trays.set(current,new Map());
      const ranges = trays.get(current);
      if (!ranges.has(job)) ranges.set(job,{start:job.boxes.length, count:0});
      ranges.get(job).count++;
    }
    job.boxes.push(box);
  };
  function draw() {
    const disk = new THREE.CylinderGeometry(.5, .5, 1, 20).rotateX(Math.PI / 2);
    const materials = new Map();
    for (const job of jobs.values()) {
      const { finish, shape, boxes } = job;
      const shared = cabinetMats?.[finish];
      if (!shared && !materials.has(finish)) {
        const mat = new THREE.MeshStandardMaterial({
          color: finishes[finish], roughness: .60, metalness: .22,
          emissive: finish === "link" || finish === "latch" ? finishes[finish] : 0,
          emissiveIntensity: .46,
        });
        materials.set(finish, mat);
      }
      const mesh = addInstancedBoxes(root, shared ?? materials.get(finish), boxes, shape === "disk" ? disk : unitBox);
      mesh.name = "cabinet-" + finish + "-" + shape;
      mesh.userData.ownGeo = shape === "disk";
      mesh.userData.ownMat = !shared;
      job.mesh=mesh;
      job.boxes.length=0;
    }
  }
  // Geometry is batched by finish across the entire rack. Remove only
  // this slot's ranges when its full assembly takes their place.
  function releaseTray(slot) {
    for (const [job,range] of trays.get(slot)) removeInstances(job.mesh,range.start,range.count);
    trays.clear();
  }
  return { add, draw, beginTray, releaseTray };
}

// Each face uses local coordinates looking directly at it. On the rear
// both the x direction and the surface normal are reversed.
function face(add, x, y, z, sign = 1) {
  function box(material, dx, dy, dz, w, h, d, shape = "box") {
    add(material, shape, [x + sign * dx, y + dy, z + sign * dz, w, h, d]);
  }
  function disk(material, dx, dy, dz, w, d) {
    box(material, dx, dy, dz, w, w, d, "disk");
  }
  function fan(x, y, w, detailed) {
    // Both product families have removable square fan modules. Only the
    // larger interconnect fans have a clearly visible hub behind the mesh.
    const open = w - 9;
    const latch = y + w / 2 - 10;
    box("body", x, y, 5, w, w, 10);
    box("void", x, y - 2, 11, open, open, 4);
    if (w > 90) {
      disk("plate", x, y - 2, 13, w * .43, 2);
      disk("edge", x, y - 2, 14, w * .33, 2);
    }
    if (detailed) {
      for (const t of offsets(11, open / 12)) {
        box("body", x + t, y - 2, 16, 1.8, open, 2);
        box("body", x, y - 2 + t, 16, open, 1.8, 2);
      }
    }
    box("rim", x, latch, 18, 23, 8, 4);
    box("latch", x, latch, 21, 16, 3, 3);
  }
  return { box, disk, fan };
}

function shell(add, spec, x, detailed) {
  const h = spec.height, w = spec.width, d = spec.depth;
  const base = (h - spec.units * spec.pitch) / 2;
  const { box } = face(add, x, 0, 0);
  // Split side panels, toe kick, mounting rails, levelling feet and canopy.
  for (const side of sides) {
    box("body", side * (w / 2 - 11), h / 2, 0, 15, h - 89, d - 18);
    for (const offset of sides) {
      box("plate", side * (w / 2 - 5), h / 2 + offset * (h - 170) / 4, 0, 10, (h - 182) / 2, d - 120);
      box("edge", side * 283, (h + 32) / 2, offset * (d / 2 - 26), 32, h - 61, 50);
      box("void", side * 272, h / 2, offset * (d / 2 - 33), 16, h - 2 * base, 16);
      box("rim", side * 297, (h + 32) / 2, offset * (d / 2 - 9), 3, h - 66, 16);
      box("void", side * 251, 24, offset * (d / 2 - 76), 53, 48, 54);
      box("edge", side * 251, 6, offset * (d / 2 - 76), 71, 12, 68);
      if (detailed) {
        for (let i = 0; i < spec.units; i++) {
          box("alloy", side * 281, base + (i + .5) * spec.pitch, offset * (d / 2 - 1), 6, 6, 2);
        }
      }
    }
    box("body", 0, h - base / 2, side * (d / 2 - 23), w - 5, base - 1, 46);
    box("edge", 0, h - base + 8, side * (d / 2 - 6), w - 66, 8, 10);
    box("plate", 0, (base + 34) / 2, side * (d / 2 - 35), w - 8, base - 34, 63);
    box("void", 0, h - 8, side * (d / 2 - 155), 420, 12, 121);
    for (const t of offsets(7, 15)) box("edge", 0, h - 3, side * (d / 2 - 155) + t, 427, 5, 5);
  }
  box("plate", 0, h - 19, 0, w - 7, 30, d - 35);
  box("edge", 0, 48, 0, w - 19, 20, d - 98);
}

function powerShelf({ box }, is950, extension) {
  const xs = is950 ? offsets(3, 149) : offsets(4, 104);
  const ys = offsets(is950 ? 2 : 3, 43);
  box("alloy", 0, 0, -4, 528, is950 ? 93 : 130, 8);
  box(is950 ? "plate" : "nickel", -227, 0, 4, 54, is950 ? 84 : 120, 8);
  if (!extension) {
    if (!is950) {
      for (const dx of [-235, -219]) for (const dy of [16, 33]) {
        box("void", dx, dy, 10, 13, 13, 5);
      }
    }
    box("link", -239, is950 ? 14 : 47, 10, 5, 5, 4);
  }
  for (const x of xs) for (const y of ys) {
    if (!is950) {
      // Main and extension shelves in 900 A3 WP 07 figs. 4-19 and 4-20.
      box("rim", x + 26, y, 6, 101, 40, 12);
      for (const dy of [-12, 12]) box("void", x + 30, y + dy, 13, 68, 10, 4);
      box("body", x + 28, y, 16, 92, 12, 5);
      box("latch", x + 28, y, 20, 19, 3, 3);
      continue;
    }
    const w = 145;
    box("plate", x + 30, y, 6, w, 39, 12);
    box("void", x + 25, y, 13, w - 26, 24, 4);
    box("rim", x + 23, y, 16, w - 44, 5, 3);
    box("latch", x + 22 + w / 2, y, 16, 6, 13, 6);
  }
}

function lingQu(front, rear, detailed) {
  const { sockets, fans, power } = lingQuFace();
  const { box } = front;
  box("alloy", 0, 0, -6, 442, 88.1, 12);
  for (const side of sides) box("rim", side * 232, 16, 3, 21, 48, 6);
  for (const [x, y] of sockets) {
    box("void", x, y, 2, 18, 13, 4);
    if (detailed) box("ferrule", x, y - 5, 5, 13, 1.7, 2);
  }
  box("link", 202, 5, 3, 6, 5, 4);
  rear.box("rim", 0, 0, -6, 442, 88, 12);
  // The four fan modules have a square screen and a central handle.
  for (const x of fans) {
    rear.box("void", x, 0, 4, 75, 77, 8);
    if (detailed) {
      for (const y of offsets(10, 7)) rear.box("body", x, y, 9, 74, 2, 2);
    }
    rear.box("rim", x, 0, 10, 76, 8, 5);
    rear.box("nickel", x, 0, 13, 21, 6, 4);
  }
  for (const y of power) {
    rear.box("plate", 187.5, y, 4, 56, 35, 8);
    rear.box("void", 203, y - 3, 10, 19, 14, 5);
    rear.box("alloy", 175, y, 12, 22, 5, 5);
  }
  rear.box("alloy", -187.5, 0, 4, 55, 74, 8);
  for (const y of [-26, -8, 14]) rear.box("void", -204, y, 10, 14, 12, 5);
}

// 900 A3 WP 07 figs. 6-2, 6-6 and 6-39. Drawer centres are relative
// to the middle of the 352.8 mm enclosure. The K drawer spans two banks.
export const liquidDrawers = [
  { id: "A2", center: 132.3, height: 88.2 },
  { id: "A1", center: 44.1, height: 88.2 },
  { id: "K", center: -88.2, height: 176.4 },
];

function drawerFace({ box, disk, fan }, id, detailed) {
  const host = id === "K";
  const bank = host ? -43 : 0;
  box("edge", 0, 0, -12, 536, host ? 175 : 87, 24);
  for (const x of offsets(5, 82)) fan(x, bank, 80, detailed);
  const row = host ? 44 : 0;
  for (const side of sides) {
    box("body", side * 235, row, 5, 50, 76, 10);
    box("alloy", side * 216, row - 12, 15, 9, 22, 15);
    if (detailed) {
      box("void", side * 235, row + 18, 11, 44, 12, 3);
      box("rim", side * 235, row + 18, 13, 34, 6, 2);
      disk("edge", side * 216, row - 12, 23, 6, 2);
    }
  }
  if (!host) return;
  for (const x of offsets(10, 17)) {
    box("void", x - 121, row, 5, 14, 73, 10);
    if (detailed) {
      box("rim", x - 121, row - 15, 12, 8, 26, 4);
      box("latch", x - 121, row - 29, 14, 7, 2, 2);
      for (const y of offsets(5, 4.5)) box("plate", x - 121, row + 13 + y, 11, 10, 2, 2);
    }
  }
  for (const dy of [27, 2, -23]) {
    for (const [x, w] of [[24,105],[156,66]]) {
      box("void", x, row + dy, 4, w, 20, 9);
      if (detailed) for (const y of [-8, 0, 8]) box("rim", x, row + dy + y, 10, w, 2, 2);
    }
  }
  for (const side of sides) {
    box("body", side * 235, bank, 5, 50, 76, 10);
    for (const dx of [-11, 11]) {
      if (side < 0) box("void", -235 + dx, bank + 20, 13, 17, 15, 6);
      else box("void", 235 + dx, row + 28, 13, 13, 6, 6);
      box("link", -235 + dx, row + 22, 14, 5, 4, 5);
    }
  }
  box("void", 235, row + 17, 13, 16, 8, 6);
  for (const y of [-8, 7]) disk("void", 237, bank + y, 13, 7, 6);
}

// Looking at the rear, PIC1/3/5/7 are below PIC2/4/6/8. Only PIC8
// carries the eight parameter-network ports (figs. 6-10 and 6-11).
export const liquidCouplings = {A2:[151,108], A1:[65,22], K:[-69,-112]};
export const liquidPorts = {supply:242,return:192};

function liquidRear(rear, detailed) {
  rear.box("alloy", 0, 0, -10, 536, 352.8, 20);
  for (const [column, x] of offsets(4, 79).entries()) {
    rear.box("plate", x, 0, 4, 72, 337, 8);
    for (const side of sides) {
      const pic = 2 * column + (side > 0 ? 2 : 1);
      const cy = side * 84;
      rear.box("void", x - 10, cy, 9, 43, 153, 4);
      if (detailed) {
        for (const t of offsets(19, 8)) rear.box("edge", x - 10, cy + t, 12, 42, 2, 2);
      }
      for (const dy of offsets(8, 19.5)) {
        rear.box("nickel", x + 23, cy + dy, 10, 17, 15, 4);
        rear.box(pic === 8 ? "ferrule" : "void", x + 23, cy + dy, 13, 12, 10, 3);
      }
    }
  }
  for (const y of Object.values(liquidCouplings).flat()) {
    for (const dx of Object.values(liquidPorts)) {
      const x = -dx;
      rear.disk("edge", x, y, 9, 35, 18);
      rear.disk("rim", x, y, 22, 21, 12);
      if (detailed) rear.disk("body", x, y, 28, 13, 2);
    }
  }
  for (const y of [141, 53, -71, -119]) rear.box("body", 220, y, 6, 43, 27, 12);
}

// The 950 front has CPU drawers with drive trays, solid NPU blades and two
// separate I/O blades. The four additional L1 blades mount vertically behind.
function blade({ box, disk }, part, detailed) {
  box("edge", 0, 0, -7, 530, 46.5, 14);
  if (part === "cpu") {
    // WP 01 figs. 7-4 / 7-9, table 7-1. Four disk bays between
    // two risers. Front service ports are spaced for readability.
    box("body",0,0,4,516,43,8);
    for (const s of sides) {
      for (const y of [-10,10]) {
        box("alloy",s*145,y,11,121,16,10);
        box("plate",s*145,y,17,97,10,3);
        if(detailed)for (const dx of offsets(14,6)) box("void",s*145+dx,y,19,3,7,1);
        box("nickel",s*38,y,12,72,17,11);
        box("edge",s*38,y,18,66,14,3);
        box("rim",s*38,y,20,48,6,3);
        box("latch",s*38-24,y,22,6,3,2);
      }
      disk("alloy",s*249,-8,10,13,6);
      disk("void",s*249,-8,14,8,4);
      box("void",s*226,10,11,17,12,5);
      box("alloy",s*211,-1,17,6,35,21);
    }
    disk("void",-247,9,12,10,5);
    for(const x of [-229,-221])box("void",x,-9,11,6,15,6);
    box("void",226,-9,11,13,7,5);
    disk("link",247,10,10,5,4);
  } else if (part === "npu") {
    box("plate", 0, 0, 4, 516, 42, 9);
    for (const x of offsets(detailed ? 27 : 9, detailed ? 5 : 15)) {
      box("body", -175 + x, 0, 10, detailed ? 2.5 : 8, 32, 3);
    }
    // WP 01 tables 8-1 / 8-2. Two service jacks, Mini RJ45, the two
    // drive sockets, a pull handle and three indicators. Spacing schematic.
    for (const x of [-247,247]) {
      disk("alloy", x, -6, 11, 14, 6);
      disk("body", x, -6, 15, 8, 4);
    }
    for (const x of [-79,-59]) {
      disk("alloy", x, 0, 10, 11, 5);
      disk("void", x, 0, 13, 7, 3);
    }
    box("void", -32, 0, 11, 18, 12, 5);
    for (const x of [12,87]) box("rim", x, 0, 15, 10, 21, 18);
    box("alloy", 49.5, 0, 24, 85, 11, 5);
    box("nickel", 132, 0, 11, 54, 11, 4);
    for (const x of [187,211]) {
      disk("rim", x, 0, 11, 16, 5);
      disk(x === 187 ? "latch" : "body", x, 0, 14, 10, 4);
    }
  } else if (part === "management") {
    box("body", 123, 0, 5, 256, 44, 10);
    box("rim", -114, 0, 6, 226, 13, 12);
  } else {
    box("void", 0, 0, 4, 511, 42, 9);
    for (const x of offsets(8, 54)) box("edge", x, 0, 11, 40, 28, 6);
  }
  box("link", 241, 7, 14, 5, 4, 4);
}

// The origin is the centre of the Phoenix mating plane. Keep x in
// cabinet coordinates. The power tongue projects 185 mm beyond this
// plane, beside the vertical interconnects rather than through them.
function bladeMates({box},detailed) {
  for (const x of offsets(4,90)){
    box("alloy",x,0,25,75,34,36);
    box("void",x,0,5,66,25,10);
    if (detailed) {
      for (const dy of [-6,6]) {
        box("ferrule",x,dy,1,55,4,2);
        for(const dx of offsets(8,7))box("edge",x+dx,dy,.5,1,5,1);
      }
      for(const s of sides)box("body",x+s*34,11,28,4,9,27);
    }
  }
  box("alloy",-187,1,15,22,24,27);
  box("void",-187,1,1,17,18,2);
  for(const s of sides){
    box("alloy",-232+s*14,0,-72,5,31,176);
    box("copper",-232+s*8,0,-82,5,22,167);
    box("body",-232+s*8,0,-172,11,29,26);
    box("ferrule",-232+s*5,0,-176,4,19,18);
  }
}
function bladeWater({box,disk}) {
  for(const [i,x] of [215,246].entries()){
    box("alloy",x,0,41,30,32,45);
    disk("body",x,0,21,26,21);
    disk(i?"return":"supply",x,0,6,18,12);
  }
}

function interconnect({ box, disk, fan }, rear, detailed) {
  box("body", 0, 0, -5, 530, 238, 10);
  // 950 WP 01 fig. 11-9. The independent controller is at front left,
  // the power button at front right. The back is serviced separately.
  for (const x of offsets(3, 108)) for (const y of [-54, 54]) fan(x, y, 102, detailed);
  for (const x of [-189, 189]) {
    box("grip", x, 0, 12, 9, 142, 24);
    disk("alloy", Math.sign(x) * 243, -101, 4, 12, 8);
  }
  box("rim", -231, 27, 5, 34, 157, 10);
  box("plate", -231, 27, 11, 28, 149, 4);
  for (const y of [-33, -14]) box("void", -231, y, 15, 15, 13, 5);
  box("link", -237, 16, 15, 5, 18, 5);
  disk("rim", 219, 65, 5, 15, 9);
  disk("link", 219, 65, 10, 6, 2);
  rear.box("alloy", 0, 0, -6, 530, 238, 12);
  // WP 01, rear panel of the L2 device. The coolant couplings are
  // on the left, two fields of 16 × 4 in the centre and power on the right.
  for (const x of [-229, -175]) {
    rear.disk("rim", x, 48, 7, 36, 14);
    rear.disk("nickel", x, 48, 17, 24, 8);
  }
  rear.box("body", 235, 48, 7, 50, 42, 14);
  for (const x of offsets(16, 21)) for (const y of offsets(8, 25)) {
    rear.box("void", x + 29, y + Math.sign(y) * 3, 3, 12, 23, 6);
    if (detailed) rear.box("plate", x + 29, y + Math.sign(y) * 3, 7, 6, 17, 3);
  }
}

function rearBlades(add, x, spec) {
  const rear = face(add, x, spec.height / 2, rearDepth(spec, "compute", "npu"), -1);
  rear.box("body", 0, 0, -365, 396, spec.units * spec.pitch, 8);
  // WP 01 §10. Each vertical L1 blade has eight PICs with four ports each.
  for (const dx of offsets(4, 90)) {
    rear.box("rim", dx, 0, -185, 79.3, 1018, 370);
    rear.box("body", dx, 0, 4, 70, 978, 8);
    for (const row of offsets(8, 97)) {
      rear.box("alloy", dx, row, 10, 53, 90, 5);
      for (const dy of offsets(4, 21)) rear.box("void", dx, row + dy, 15, 29, 16, 6);
    }
    for (const port of [-16, 16]) rear.disk("nickel", dx + port, -435, 19, 24, 22);
    for (const dy of [-474, 474]) rear.box("grip", dx, dy, 22, 58, 10, 32);
  }
  for (const dx of [-237, 237]) rear.box("rim", dx, 0, 0, 32, 1550, 37);
}

function trim({ box }, part, h, is950) {
  if (part === "ge") {
    // Optional S5736-S48T4XC, fig. 4-15. Four 2×6 banks plus four SFP+.
    box("alloy", 0, 0, 0, 442, h - 2, 10);
    for (const y of [-8, 8]) {
      for (const bank of offsets(4, 92)) for (const x of offsets(6, 14.7)) {
        box("void", bank + x - 20, y, 8, 13, 13, 6);
      }
      for (const x of [170, 186]) box("plate", x, y, 8, 14, 12, 6);
      box("void", 205, y, 8, 11, 11, 5);
    }
  } else if (part === "guide") {
    box("void", 0, 0, -9, 489, h - 1, 18);
    box("body", 0, 0, 3, 517, h * .63, 16);
  } else {
    box("plate", 0, 0, -10, 531, h - 3, 19);
    box("edge", 0, h / 2 - 4, 0, 530, 2, 2);
    for (const x of [-203, 203]) {
      if (is950 && h > 150) box("grip", x, 0, 9, 8, h * .52, 18);
      if (!is950) box("body", x * 1.16, 0, 1, 28, 17, 6);
    }
  }
}


// Allow both a whole row and a single cabinet. The example 800I servers
// have their own GLB-derived faces and raycast targets in a3-supernode.js.
export const faceDepth = spec => spec.mountZ ?? spec.depth / 2 - 50;

// H × W × D. Depth for a 950 blade ends at its Phoenix connector. Projecting
// handles, the rear power connector and cable clearances are excluded.
const bladeEnvelope = [46.5, 530, 780];
export const envelopes = {
  node: [352.8, 536, 900], lingqu: [88.1, 442, 600], link: [238, 530, 1085],
  npu: bladeEnvelope, cpu: bladeEnvelope, io: bladeEnvelope,
};

// The extracted device uses the same panel builders as its parent rack.
// Shells use mm. A local conversion keeps original decimetre GLB transforms
// unscaled on both the released drawer and its children.
export function addComputePanel(group, resources, panel) {
  const { add, draw } = batch(group, resources);
  const rear = panel === "rear";
  const local = face((finish, shape, xyz) => add(finish, shape, xyz.map(v => v / 100)),
    0, 0, 0, rear ? -1 : 1);
  if (rear) liquidRear(local, true);
  else if (panel === "npu" || panel === "cpu") blade(local, panel, true);
  else if (panel === "mates") bladeMates(local,true);
  else if (panel === "water") bladeWater(local);
  else drawerFace(local, panel, true);
  draw();
}

// Pin the callouts to the equipment, including the deeply recessed rear
// panels of the air-cooled bus equipment. The cabinet outline is not a port.
export function rearDepth(spec, type, part) {
  const z = faceDepth(spec);
  if (spec.key === "atlas-950" && part === "npu") return z - bladeEnvelope[2] - 370;
  if (envelopes[part]) return z - envelopes[part][2];
  if (spec.key !== "atlas-950" && type === "fabric" && part !== "power") return z - envelopes.lingqu[2];
  return -z;
}

export function buildBank(spec, resources, selected = null) {
  const root = new THREE.Group();
  root.name = spec.key + (selected ? "-" + selected.type + "-" + selected.index : "-row");
  const { add, draw, beginTray, releaseTray } = batch(root, resources);
  const row = selected ? [{ ...selected, x: 0 }] : cabinetRow(spec);
  const is950 = spec.key === "atlas-950";
  const detailed = Boolean(selected);
  const z = faceDepth(spec);
  for (const { type, x } of row) {
    // The 42U example instances its original GLB racks, PDUs and ToRs.
    if (spec.key !== "atlas-800i-a3") shell(add, spec, x, detailed);
    const hasL1 = is950 && type === "compute";
    for (const slot of spec[type]) {
      const { part, size } = slot;
      const y = slotCenter(spec, slot);
      const h = size * spec.pitch;
      if (part === "server") continue;
      if (detailed) beginTray(["node","npu","cpu"].includes(part) ? slot : null);
      const front = face(add, x, y, z);
      const env = envelopes[part];
      const rear = face(add, x, y, rearDepth(spec, type, part), -1);
      if (env) {
        const [height, width, depth] = env;
        // Leave a millimetre at each end for the independently drawn face,
        // avoiding coplanar surfaces when viewed at a shallow angle.
        front.box("plate", 0, 0, -depth / 2, width, height - 1, depth - 2);
      } else {
        front.box("void", 0, 0, -40, 535, h - 1, 75);
        if (!hasL1 && part !== "guide" && !(is950 && part === "blank")) rear.box("void", 0, 0, -40, 535, h - 1, 75);
      }
      if (part === "node") {
        for (const { id, center } of liquidDrawers) drawerFace(face(add, x, y + center, z), id, detailed);
        liquidRear(rear, detailed);
      }
      else if (part === "lingqu") lingQu(front, rear, detailed);
      else if (part === "link") interconnect(front, rear, detailed);
      else if (part === "power") {
        powerShelf(front, is950, slot.at === 42 && !is950);
        rear.box("edge", 0, 0, -3, 510, h - 3, 10);
        for (const dx of offsets(4, 74)) rear.box("body", dx, 0, 5, 66, h * .7, 10);
      } else if (hasL1 && ["cpu", "npu", "io", "management"].includes(part)) {
        blade(front, part, detailed);
        if (part==="cpu"||part==="npu"){
          const back=face(add,x,y+22-bladeEnvelope[0]/2,z-bladeEnvelope[2]);
          bladeMates(back,detailed);
          bladeWater(back);
        }
      } else {
        trim(front, part, h, is950);
        // 950 filler panels slide in from the front. Their handles must
        // not reappear behind the interconnect devices.
        if (!is950 && part === "blank") trim(rear, part, h, false);
      }
    }
    beginTray(null);
    if (hasL1) rearBlades(add, x, spec);
  }
  draw();
  return { root, row, releaseTray };
}
