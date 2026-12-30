import * as THREE from "three";

// All locations come from the closed model. GLB axes are X right, Y up,
// Z towards the front. A3 and GB200 have their network ports at +Z.
export const rackKey = (key) => (key === "gb200-nvl72" ? "cabinet-48u" : "cabinet");

// The isolated part is recentered, so use the original connector face or
// mounting position before the drawer moves. +Z front, -Z rear, 0 internal.
const panelKinds = new Set(["intake", "drives", "fans", "psu", "network", "riser"]);
const optionalPanels = new Set(["io", "nvswitch", "bus", "cooling"]);
export function panelSide(part) {
  if (!part) return 0;
  if (part.userData.panelSide) return part.userData.panelSide;
  const { kind, exterior, ports, inlets, schematicExit, home } = part.userData;
  if (!panelKinds.has(kind) && !(exterior && optionalPanels.has(kind))) return 0;
  const anchor = ports?.[0] ?? inlets?.[0] ?? schematicExit;
  return (anchor?.[2] ?? home?.z ?? part.position.z) < 0 ? -1 : 1;
}

export function mountPosition(rack, model, index) {
  const { slotBase, pitch, mountZ, computeUnits } = rack.userData;
  const { height, depth, rackUnits } = model.userData;
  const slot = computeUnits ? computeUnits[index] - 1 : index * rackUnits;
  return new THREE.Vector3(0, slotBase + (slot + rackUnits / 2) * pitch - height / 2, mountZ - depth / 2);
}

export function ports(model) {
  model.updateWorldMatrix(true, true);
  const inverse = model.matrixWorld.clone().invert();
  const network = [],
    power = [];
  let schematic;
  model.traverse((node) => {
    const data = node.userData;
    const point = (xyz) => new THREE.Vector3(...xyz).applyMatrix4(node.matrixWorld).applyMatrix4(inverse);
    if (data.ports) network.push(...data.ports.map(point));
    if (data.inlets) power.push(...data.inlets.map(point));
    if (data.schematicExit) schematic = point(data.schematicExit);
  });
  return { network, power, schematic };
}

// Selected leads only. Each one starts at a model connector and goes
// to the nearest PDU outlet or the network bundle on the correct face.
export function rackLeads(rack, model, positions) {
  const { mountZ, computeUnits, outletY, outletX, outletZ, trunkX, trunkZ } = rack.userData;
  if (computeUnits) return []; // The 48U system uses fixed blind mates.
  const { network, power } = ports(model);
  // The rear-panel numbering may run right to left in model coordinates.
  // Choose the physical ends for cable routing without changing port IDs.
  const leftToRight = (a, b) => a.x - b.x;
  network.sort(leftToRight);
  power.sort(leftToRight);
  const leads = [];
  for (const [index,at] of positions.entries()) {
    for (const sign of [-1, 1]) {
      const ac = sign < 0 ? power[0] : power.at(-1);
      if (ac) {
        const pin = ac.clone().add(at);
        const endY = outletY.reduce((a, b) => (Math.abs(pin.y - a) < Math.abs(pin.y - b) ? a : b));
        const depth = Math.min(pin.z - 0.31, outletZ - 0.22);
        leads.push({
          index, power: true,
          sign,
          points: [
            pin,
            new THREE.Vector3(pin.x, pin.y, depth),
            new THREE.Vector3(sign * 2.24, endY - 0.073, depth - 0.06),
            new THREE.Vector3(sign * outletX, endY, outletZ),
          ],
        });
      }
      if (!network.length) continue;
      const pin = (sign < 0 ? network[0] : network.at(-1)).clone().add(at);
      const front = pin.z > 0,
        z = front ? mountZ + 0.57 : trunkZ - 0.18;
      leads.push({
        index, power: false,
        sign,
        points: [
          pin,
          new THREE.Vector3(pin.x, pin.y, z),
          new THREE.Vector3(sign * 2.18, pin.y + 0.15, z),
          new THREE.Vector3(sign * trunkX, pin.y + 0.49, front ? mountZ + 0.28 : trunkZ),
        ],
      });
    }
  }
  return leads;
}

// Keep the exterior *meshes* of nested trays. Dropping a host or drawer
// wholesale would also remove its fan bank or its network panel.
const exterior = new Set(["lid", "drives", "psu", "network", "drawer", "intake", "bridge"]);
export function pruneShell(root) {
  function retain(node) {
    const { kind, exterior: visible } = node.userData;
    const show = visible ?? (!kind || exterior.has(kind));
    for (const child of [...node.children]) {
      if (child.isMesh ? !show : !retain(child)) node.remove(child);
    }
    return node.children.length > 0;
  }
  retain(root);
  return root;
}

// One draw call per exterior mesh for all copies of a tray in the rack.
export function populateRack(rack, model, count) {
  const positions = Array.from({ length: count }, (_, i) => mountPosition(rack, model, i));
  const group = instanceShells(pruneShell(model.clone(true)), positions, true);
  return { group, positions };
}

// Both the single-rack view and the 48-server view use the *same* mesh,
// materials, and local transforms. Never edit or re-parent a cached GLB.
export function instanceShells(shell, positions, castShadow = false) {
  const group = new THREE.Group();
  shell.updateMatrixWorld(true);
  const transform = new THREE.Matrix4();
  shell.traverseVisible((node) => {
    if (!node.isMesh) return;
    const mesh = new THREE.InstancedMesh(node.geometry, node.material, positions.length);
    mesh.name = node.name;
    mesh.receiveShadow = true;
    mesh.castShadow = castShadow;
    for (const [i, position] of positions.entries()) {
      mesh.setMatrixAt(i, transform.makeTranslation(position).multiply(node.matrixWorld));
    }
    group.add(mesh);
  });
  return group;
}

// A single-use service view can remove a contiguous set of instances
// without cloning any geometry or masking adjacent equipment.
export function removeInstances(mesh, start, count) {
  const matrices = mesh.instanceMatrix;
  const stride = matrices.itemSize;
  matrices.array.copyWithin(start * stride, (start + count) * stride, mesh.count * stride);
  mesh.count -= count;
  matrices.needsUpdate = true;
  mesh.boundingBox = mesh.boundingSphere = null;
}

// Tight architectural deploy clearance envelope above chassis top (eliminates sky-high y=8.22 floating spread).
export const DEPLOY_CHASSIS_CLEARANCE_Y = 1.65;

// Compact per-part travel scale used ONLY when deploy overlay is active (standalone /#/hardware stays untouched).
export function deployTravelScale(modelKey, part) {
  const kind = part?.userData?.kind;
  if (modelKey === "atlas-800i-a3") {
    if (kind === "psu") return [0.18, 0.14, 0.24];
    if (kind === "drawer" || kind === "cooling") return [0.24, 0.22, 0.24];
    if (kind === "network" || kind === "io" || kind === "drives" || kind === "fans") return [0.24, 0.24, 0.26];
    return [0.24, 0.22, 0.24];
  }
  if (kind === "psu" || kind === "network" || kind === "io") return [0.24, 0.22, 0.26];
  return [0.25, 0.24, 0.25];
}

// The two faces of an A3 cold plate occupy the same X/Z slot. In a rank
// diagram lay the two real drawer groups side by side, with the top and
// bottom halves opened towards the reader. Do not modify the GLB template.
export function unfoldDrawers(server, embedded, spread) {
  const chassisTop = server.userData?.height || 4.42;
  const baseClearance = 0.34;
  const deployHeight = chassisTop + baseClearance + spread * (DEPLOY_CHASSIS_CLEARANCE_Y - baseClearance);
  for (const drawer of server.children.filter((n) => n.userData.drawer && n.userData.drawer !== "K")) {
    const group = drawer.children.find((n) => n.userData.kind === "board");
    const side = drawer.userData.drawer === "A2" ? -1 : 1;
    const height = embedded ? 0.15 : deployHeight;
    const z = embedded ? 0 : 0.62;
    const xOffset = embedded ? 1.32 : 1.24;
    group.position.set(side * xOffset, height, z).sub(drawer.position);
    for (const node of group.children) {
      if (node.isMesh) {
        node.visible = false;
        continue;
      }
      const slot = node.userData.slot;
      node.quaternion.identity();
      node.position.set(slot > 2 ? 0.552 : -0.552, 0, slot % 2 ? -0.845 : 0.845);
    }
  }
}

// A slot in each two-card riser would hide the lower Duo card. In the
// deployment diagram put all four in view and anchor both ranks to each PCB.
export function unfoldRisers(board) {
  board.position.x = board.position.z = 0;
  const cards = board.children.filter((child) => child.userData.kind === "npu");
  for (const mesh of board.children) if (mesh.isMesh) mesh.visible = false;
  cards
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((card, i) => {
      card.position.set((i - 1.5) * 1.345, 0, 0);
    });
}
