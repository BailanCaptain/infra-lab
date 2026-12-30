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

// 950 WP 01, table 11-5. Look at the rear and count down each column
// before moving right. Both the cages and the exterior use this array.
export const linkFace = {
  sockets: offsets(16, 21).flatMap(x => offsets(8, 25).reverse()
    .map(y => [x + 29, y + Math.sign(y) * 3])),
  fans: offsets(3, 108).flatMap(x => [-54, 54].map(y => [x, y])),
  water: [229, 175],
};

function batch(root, resources) {
  const { unitBox, cabinetMats } = resources;
  const jobs = new Map();
  const trays = new Map();
  let current;
  function beginTray(slot) {
    current = slot;
  }
  const add = (finish, shape, box, makeTube) => {
    const key = finish + shape;
    if (!jobs.has(key)) jobs.set(key, { finish, shape, boxes: [], makeTube });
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
    let disk;
    const materials = new Map();
    for (const job of jobs.values()) {
      const { finish, shape, boxes, makeTube } = job;
      const shared = cabinetMats?.[finish];
      if (!shared && !materials.has(finish)) {
        const mat = new THREE.MeshStandardMaterial({
          color: finishes[finish], roughness: .60, metalness: .22,
          emissive: finish === "link" || finish === "latch" ? finishes[finish] : 0,
          emissiveIntensity: .46,
        });
        materials.set(finish, mat);
      }
      if (shape === "disk") disk ??= new THREE.CylinderGeometry(.5, .5, 1, 20).rotateX(Math.PI / 2);
      const geometry = makeTube ? makeTube() : shape === "disk" ? disk : unitBox;
      const mesh = addInstancedBoxes(root, shared ?? materials.get(finish), boxes, geometry);
      mesh.name = makeTube ? "rack-lead-" + finish : "cabinet-" + finish + "-" + shape;
      mesh.userData.ownGeo = geometry !== unitBox;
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
  // The same curved harness recurs at multiple ports. Generate a single
  // tube per bend profile, then instance it along with that slot's panel.
  function lead(material, diameter, dx, dy, dz, path) {
    const origin = [x + sign * dx, y + dy, z + sign * dz, 1, 1, 1];
    const key = "lead-" + sign + "-" + diameter + "-" + path.join("/");
    add(material, key, origin, () => {
      const route = path.map(([a,b,c]) => new THREE.Vector3(sign * a, b, sign * c));
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(route), 12, diameter/2, 6, false);
    });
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
  return { box, disk, fan, lead };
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

// The same physical panel can contain several removable units. A rack
// batches the entire face. The bench keeps the PSU, controller, fan wall
// and port bank individually movable, without duplicating the drawings.
function lingQu(place, detailed) {
  const { sockets, fans, power } = lingQuFace();
  const { box, disk } = place("network", 1);
  box("body", 0, 0, -4, 442, 88.1, 8);
  for (const side of sides) {
    box("rim", side * 231, 16, 3, 20, 48, 6);
    if (detailed) for (const y of [1, 31]) disk("void", side * 232, y, 6, 7, 1);
    box("plate", side * 205, 0, 2, 21, 70, 4);
  }
  for (const x of offsets(4, 99)) {
    box("plate", x, 27.7, .6, 87, 16, 1.2);
    box("plate", x, -18.6, .6, 87, 34, 1.2);
    if (detailed) {
      for (const dx of offsets(16, 5.4)) box("void", x + dx, 9, 1, 3, 11, 2);
    }
  }
  for (const [x, y] of sockets) {
    box("alloy", x, y, 2, 20, 14, 2);
    box("void", x, y, 3.5, 17.5, 11.5, 1);
    if (detailed) {
      box("ferrule", x, y - 4, 4.5, 13, 1.6, 1);
      box("link", x - 5, y + 7.5, 3.5, 4, 1.6, 2);
    }
  }
  box("link", 202, 5, 5, 6, 5, 2);
  for (const s of sides) place("shell", -1).box("edge", 0, s*42, -3, 442, 4, 6);
  const rear = place("fans", -1);
  for (const x of fans) {
    rear.box("void", x, 0, 4, 75, 77, 8);
    if (detailed) {
      rear.disk("plate", x, 0, 9, 31, 2);
      for (const t of offsets(10, 7)) {
        rear.box("plate", x, t, 11, 74, 1.5, 1.5);
        rear.box("body", x + t, 0, 10, 1.8, 74, 1.5);
      }
      rear.box("link", x + 30, 29, 12, 5, 5, 2);
    }
    rear.box("rim", x, 0, 13, 76, 8, 3);
    rear.box("plate", x, 0, 15, 21, 6, 2);
  }
  const psu = place("power", -1);
  for (const y of power) {
    psu.box("plate", 187.5, y, 4, 56, 35, 8);
    psu.box("void", 203, y - 3, 10, 19, 14, 5);
    psu.box("alloy", 175, y, 12, 22, 5, 5);
    if (detailed) {
      for (const x of offsets(6, 4)) psu.box("body", 175 + x, y, 9, 2, 26, 2);
      psu.box("link", 197, y + 10, 9, 5, 3, 2);
    }
  }
  const control = place("management", -1);
  control.box("alloy", -187.5, 0, 4, 55, 74, 8);
  for (const y of [-26, -8, 14]) {
    control.box("void", -204, y, 10, 14, 12, 5);
    if (detailed) control.box("ferrule", -204, y - 4, 13, 10, 2, 1);
  }
  control.box("body", -170, 0, 10, 7, 52, 5);
  control.box("link", -188, 25, 10, 4, 4, 4);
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
export const phoenixOffsets = offsets(4,90);
function bladeMates({box},detailed) {
  for (const x of phoenixOffsets){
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

function interconnect(place, detailed) {
  const { box, disk } = place("shell", 1);
  // Leave the service apertures open during the extraction. A solid plate
  // under the fascia would block the removable fan modules and controller.
  box("body", 216, 0, -5, 98, 238, 10);
  box("body", -187, 0, -5, 40, 238, 10);
  box("body", -236, -86, -5, 58, 66, 10);
  box("body", -236, 113, -5, 58, 12, 10);
  for (const s of sides) box("body", 0, s*115, -5, 334, 8, 10);
  // 950 WP 01 fig. 11-9 and table 11-2. Separate MPU310 at left,
  // two rows of hot-swap fan modules and the power button at right.
  const { fan } = place("fans", 1);
  place("fans", 1).box("edge", 0, 0, -4, 330, 218, 8);
  for (const [x, y] of linkFace.fans) fan(x, y, 102, detailed);
  for (const x of [-189, 189]) {
    box("grip", x, 0, 23, 10, 142, 10);
    for (const y of [-66, 66]) box("rim", x, y, 9, 10, 10, 18);
    disk("alloy", Math.sign(x) * 243, -101, 4, 12, 8);
  }
  const control = place("management", 1);
  control.box("rim", -231, 27, 5, 34, 157, 10);
  control.box("plate", -231, 27, 11, 28, 149, 4);
  for (const y of [-33, -14]) control.box("void", -231, y, 15, 15, 13, 5);
  control.box("void", -231, 5, 15, 14, 6, 5);
  for (const y of [16, 23, 30]) control.box("link", -237, y, 15, 4, 4, 4);
  control.box("body", -231, 67, 15, 8, 53, 7);
  disk("rim", 219, 65, 5, 15, 9);
  disk("link", 219, 65, 10, 6, 2);
  // Fig. 11-14. Blind-mate coolant fittings at left, one DC tongue at right.
  const water = place("cooling", -1);
  for (const [i, x] of linkFace.water.entries()) {
    water.disk("rim", -x, 48, 7, 36, 14);
    water.disk("nickel", -x, 48, 17, 24, 8);
    water.disk(i ? "return" : "supply", -x, 48, 22, 20, 3);
    water.disk("body", -x, 48, 24, 13, 2);
  }
  const power = place("power", -1);
  power.box("body", 235, 48, 7, 50, 42, 14);
  for (const side of sides) {
    power.box("copper", 235 + side * 7, 48, 18, 6, 34, 14);
    power.box("edge", 235 + side * 12, 48, 18, 4, 38, 16);
  }
  const rear = place("network", -1);
  rear.box("alloy", 29, 0, -4, 340, 234, 8);
  for (const [x, w] of [[-203, 124], [232, 66]]) {
    const frame = x<0 ? water : power;
    frame.box("plate", x, 0, -4, w, 238, 8);
    if (detailed) for (const t of offsets(11, 7)) {
      frame.box("body", x, t - 55, 1, w - 18, 4, 2);
    }
  }
  for (const [x, y] of linkFace.sockets) {
    rear.box("void", x, y, 3, 12, 23, 6);
    if (detailed) {
      rear.box("plate", x, y, 6.5, 10, 20, 1);
      rear.box("body", x, y, 7.5, 7, 15, 1);
      rear.box("link", x + 8, y + 7, 1, 3, 4, 2);
      rear.box("ferrule", x - 3, y, 8.5, 1, 12, 1);
    }
  }
}

function rearBlades(add, x, spec, detailed) {
  const rear = face(add, x, spec.height / 2, rearDepth(spec, "compute", "npu"), -1);
  rear.box("body", 0, 0, -365, 396, spec.units * spec.pitch, 8);
  // WP 01 §10. Each vertical L1 blade has eight PICs with four ports each.
  for (const dx of offsets(4, 90)) {
    rear.box("rim", dx, 0, -185, 79.3, 1018, 370);
    rear.box("body", dx, 0, 4, 70, 978, 8);
    for (const row of offsets(8, 97)) {
      rear.box("alloy", dx, row, 10, 53, 90, 5);
      for (const dy of offsets(4, 21)) {
        rear.box("void", dx, row + dy, 15, 29, 16, 6);
        if (detailed) {
          rear.box("plate", dx, row + dy, 19, 22, 13, 2);
          rear.box("body", dx, row + dy, 21, 15, 8, 2);
          rear.box("link", dx + 19, row + dy, 14, 4, 4, 3);
        }
      }
    }
    // WP 01 fig. 10-6 and table 10-1. This is the service face of the
    // orthogonal blade, accessible from the back of the compute cabinet.
    for (const [i, port] of [-16, 16].entries()) {
      rear.disk("nickel", dx + port, -435, 19, 24, 22);
      rear.disk(i ? "supply" : "return", dx + port, -435, 31, 19, 4);
      rear.disk("body", dx + port, -435, 34, 11, 3);
      rear.box("rim", dx + port, 426, 11, 21, 16, 6);
      rear.box("void", dx + port, 426, 15, 15, 11, 3);
      rear.disk("rim", dx, i ? 496 : -496, 8, 12, 8);
      rear.lead(i ? "supply" : "return", 10, dx+port, -435, 34,
        [[0,0,0],[0,0,17],[port, -14,35],[port,-51,36],[port,-101-i*26,36]]);
    }
    rear.disk("void", dx, 404, 12, 8, 6);
    rear.box("link", dx + 18, 404, 12, 6, 4, 4);
    for (const dy of [-474, 474]) rear.box("grip", dx, dy, 22, 58, 10, 32);
  }
  for (const [i, flow] of ["return","supply"].entries()) {
    rear.box(flow, 0, -536-i*26, 70, 472, 17, 17);
  }
  for (const dx of [-237, 237]) rear.box("rim", dx, 0, 0, 32, 1550, 37);
}

// Installed services only. A short sample of the fibres terminates at
// the side channels; a full patching schedule would obscure the sockets.
// Leads are removed with their own device, never carried onto the bench.
function installedLeads(part, front, rear, showFibres) {
  if (part === "lingqu") {
    for (const y of lingQuFace().power) {
      rear.lead("body", 7, 203, y-3, 12, [[0,0,0],[0,0,27],[16,-7,49],[41,-11,65]]);
    }
    if (showFibres) {
      const [left, right] = [lingQuFace().sockets[0],lingQuFace().sockets[15]];
      for (const [x,y] of [left, right]) {
        const side = Math.sign(x);
        front.lead("supply", 5, x, y, 4, [[0,0,0],[0,0,16],[side*13,-6,28],[side*40,-19,30],[side*67,-26,27]]);
      }
    }
  } else if (part === "link") {
    for (const [i,x] of linkFace.water.entries()) {
      rear.lead(i ? "return" : "supply", 13, -x, 48, 25,
        [[0,0,0],[0,0,25],[-8,8,43],[i ? -49 : -22,13,62]]);
    }
    for (const [x,y] of [linkFace.sockets[7],linkFace.sockets[127]]) {
      const side = Math.sign(x);
      rear.lead("supply", 6, x, y, 8,
        [[0,0,0],[0,0,23],[side*10,6,42],[side*205-x,23,57]]);
    }
  } else if (part === "node") {
    for (const y of Object.values(liquidCouplings).flat()) {
      for (const [flow,x] of Object.entries(liquidPorts)) {
        rear.lead(flow, 11, -x, y, 29, [[0,0,0],[0,0,17],[0,7,38],[flow==="supply" ? -13 : 20,13,57]]);
      }
    }
  }
}

function serviceChannels(add, spec, type, x, showFibres) {
  const slots = spec[type].filter(slot => ["node","lingqu","link"].includes(slot.part));
  if (!slots.length) return;
  const { part } = slots[0];
  const first = slotCenter(spec, slots[0]), last = slotCenter(spec, slots.at(-1));
  const cy = (first+last)/2, span = last-first+envelopes[part][0];
  const rear = face(add, x, cy, rearDepth(spec, type, part), -1);
  if (part === "lingqu") {
    rear.box("edge", 244, 0, 77, 14, span, 14);
    if (showFibres) {
      const front = face(add, x, cy, faceDepth(spec));
      for (const side of sides) front.box("supply", side*248, 0, 31, 8, span, 8);
    }
  } else if (part === "link") {
    rear.box("supply", -251, 0, 87, 18, span, 18);
    rear.box("return", -224, 0, 87, 18, span, 18);
    rear.box("copper", 235, 0, 20, 8, span, 16);
    for (const side of sides) rear.box("supply", side*205, 0, 65, 9, span, 10);
  } else {
    rear.box("supply", -255, 0, 86, 15, span, 15);
    rear.box("return", -172, 0, 86, 15, span, 15);
  }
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

function fabricPanels(part, place, detailed) {
  (part === "link" ? interconnect : lingQu)(place, detailed);
}

// Section origins can be anywhere inside the device. Restore the two
// mounting planes in each section's local space before instancing.
export function addFabricPanels(part, sections, resources) {
  const [height, , depth] = envelopes[part];
  const batches = new Map();
  fabricPanels(part, (section, side) => {
    const group = sections[section];
    if (!batches.has(group)) batches.set(group, batch(group, resources));
    const { add } = batches.get(group);
    const { x, y, z } = group.position;
    return face((finish, shape, xyz) => add(finish, shape, xyz.map(v => v / 100)),
      -100 * x, height / 2 - 100 * y, side * depth / 2 - 100 * z, side);
  }, true);
  for (const { draw } of batches.values()) draw();
}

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
  // The 800I row already has eight interactive links from a3-supernode.
  const showFibres = detailed || spec.key !== "atlas-800i-a3";
  for (const { type, x } of row) {
    // The 42U example instances its original GLB racks, PDUs and ToRs.
    if (spec.key !== "atlas-800i-a3") shell(add, spec, x, detailed);
    serviceChannels(add, spec, type, x, showFibres);
    const hasL1 = is950 && type === "compute";
    for (const slot of spec[type]) {
      const { part, size } = slot;
      const y = slotCenter(spec, slot);
      const h = size * spec.pitch;
      if (part === "server") continue;
      if (detailed) beginTray(["node", "npu", "cpu", "lingqu", "link"].includes(part) ? slot : null);
      const front = face(add, x, y, z);
      const env = envelopes[part];
      const rear = face(add, x, y, rearDepth(spec, type, part), -1);
      installedLeads(part, front, rear, showFibres);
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
      else if (part === "lingqu" || part === "link") {
        fabricPanels(part, (_, side) => side === 1 ? front : rear, detailed);
      }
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
    if (hasL1) rearBlades(add, x, spec, detailed);
  }
  draw();
  return { root, row, releaseTray };
}
