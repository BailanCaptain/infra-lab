import * as THREE from 'three';

/**
 * Per-model physical DeviceAnchor adapter + shared Architectural Clay remapper
 * + chamfered Monograph plinth builder for Track 6.5 (3D Hardware Deployment View).
 *
 * Consumed identically by deploy-overlay-3d.js, stage-runtime.js picking,
 * communication arcs, adaptive labels, deploy-hud.js, and deploy-cluster.js.
 */

const MODEL_DEVICE_SPECS = {
  'atlas-800i-a3': {
    deviceKind: 'die',
    deviceWord: 'Die',
    memoryKind: 'HBM',
    splitAxis: 'z',
    // Verified in atlas-800i-a3.glb: two silicon dies separate along LOCAL Z (-0.125 and +0.085)
    dieCentersZ: [-0.125, 0.085],
    splitThreshold: -0.02,
    centerX: 0,
    footprintW: 0.36,
    footprintD: 0.174,
    embeddedFootprintW: 0.38,
    embeddedFootprintD: 0.178,
    clearPlanePadY: 0.014,
  },
  'atlas-800t-a2': {
    deviceKind: 'rank',
    deviceWord: 'Rank',
    memoryKind: 'HBM',
    splitAxis: 'none',
    dieCentersZ: [-0.05],
    splitThreshold: 0,
    centerX: 0,
    footprintW: 0.4,
    footprintD: 0.38,
    embeddedFootprintW: 0.44,
    embeddedFootprintD: 0.4,
    clearPlanePadY: 0.016,
  },
  'atlas-800-3000': {
    deviceKind: 'chip',
    deviceWord: 'Chip',
    memoryKind: 'LPDDR4X',
    splitAxis: 'z',
    // Verified in atlas-800-3000.glb: Chip 0 at z=-0.48, Chip 1 at z=+0.36
    dieCentersZ: [-0.48, 0.36],
    splitThreshold: -0.06,
    centerX: 0.06,
    footprintW: 0.3,
    footprintD: 0.34,
    embeddedFootprintW: 0.3,
    embeddedFootprintD: 0.34,
    clearPlanePadY: 0.014,
  },
  'ascend-950dt': {
    deviceKind: 'package',
    deviceWord: 'Rank',
    memoryKind: '高速内存',
    splitAxis: 'none',
    dieCentersZ: [-0.02],
    splitThreshold: 0,
    centerX: 0,
    footprintW: 0.4,
    footprintD: 0.38,
    embeddedFootprintW: 0.44,
    embeddedFootprintD: 0.4,
    clearPlanePadY: 0.016,
  },
};

// Both packages occupy one device anchor. The memory layout is SKU-specific.
MODEL_DEVICE_SPECS['ascend-950pr'] = MODEL_DEVICE_SPECS['ascend-950dt'];
const DEFAULT_DEVICE_SPEC = MODEL_DEVICE_SPECS['atlas-800t-a2'];

/**
 * Proportional low-profile slab height cap (kills the legacy 4:1 chimney pillar).
 */
export function computeProportionalSlabMaxH(colW, colD) {
  return Math.min(0.46, 1.15 * Math.min(colW, colD));
}

/**
 * Return the true memory technology name for a hardware model.
 * PCIe 300I Duo uses LPDDR4X and must NEVER be labeled "HBM".
 */
export function getMemoryKindForModel(modelKey) {
  return MODEL_DEVICE_SPECS[modelKey]?.memoryKind ?? 'HBM';
}

/**
 * Resolve true device capacity from the structured plan/spec (NEVER parse from legacy card ID strings like "950dt-128g").
 */
export function resolveDeviceCapacityGiB(plan) {
  if (!plan) return 64;
  if (typeof plan.totalDeviceGiB === 'number' && Number.isFinite(plan.totalDeviceGiB) && plan.totalDeviceGiB > 0) {
    return plan.totalDeviceGiB;
  }
  if (typeof plan.cardGiB === 'number' && Number.isFinite(plan.cardGiB) && plan.cardGiB > 0) {
    return plan.cardGiB;
  }
  if (plan.targetModel === 'ascend-950pr' || plan.cardId === '950pr-128g') return 119.21;
  if (plan.targetModel === 'ascend-950dt' || plan.cardId === '950dt-128g') return 144;
  if (plan.targetModel === 'atlas-800-3000' || plan.cardId === '310p-24g') return 24;
  return 64;
}

/**
 * Resolve a physical DeviceAnchor in part-local coordinates for rendering, picking, arcs, and labels.
 */
export function resolveDeviceAnchor(modelKey, slotIndex, deviceIndex, topY, opts = {}) {
  const spec = MODEL_DEVICE_SPECS[modelKey] ?? DEFAULT_DEVICE_SPEC;
  const embedded = Boolean(opts.embedded);
  const dIdx = Math.max(0, Math.min(spec.dieCentersZ.length - 1, Math.trunc(deviceIndex || 0)));
  const isPcie = modelKey === 'atlas-800-3000';

  const footprintW = embedded ? spec.embeddedFootprintW : spec.footprintW;
  const footprintD = embedded ? spec.embeddedFootprintD : spec.footprintD;
  const maxSlabH = computeProportionalSlabMaxH(footprintW, footprintD);

  const packageCenter = spec.deviceKind === 'package' ? opts.ihs : null;
  const lx = packageCenter?.x ?? spec.centerX;
  const ly = (Number.isFinite(topY) ? topY : 0.62) + spec.clearPlanePadY;
  const lz = packageCenter?.z ?? spec.dieCentersZ[dIdx];

  // Communication port relative to colGroup origin (sits neatly on pedestal edge)
  const portZ = isPcie
    ? 0
    : spec.splitAxis === 'z'
      ? dIdx === 0
        ? -footprintD * 0.52
        : footprintD * 0.52
      : slotIndex < 4
        ? footprintD * 0.45
        : -footprintD * 0.45;

  return {
    modelKey,
    physicalSlot: slotIndex,
    logicalDevice: dIdx,
    deviceKind: spec.deviceKind,
    deviceWord: spec.deviceWord,
    memoryKind: spec.memoryKind,
    isPcie,
    splitAxis: spec.splitAxis,
    splitThreshold: spec.splitThreshold,
    allocationSurface: {
      center: [lx, ly, lz],
      footprintW,
      footprintD,
      maxSlabH,
      normal: [0, 1, 0],
    },
    communicationPort: [0, 0.026, portZ],
  };
}

/**
 * Shared raycast picking helper mapping a part-local hit point to logical device index (0 or 1).
 * Fixes Atlas 800I A3 to split along LOCAL Z (-0.02 threshold) rather than local X.
 */
export function pickDeviceIndexOnPart(modelKey, localPoint, deviceCount = 2) {
  if (deviceCount <= 1 || !localPoint) return 0;
  const spec = MODEL_DEVICE_SPECS[modelKey] ?? DEFAULT_DEVICE_SPEC;
  if (spec.splitAxis === 'z') {
    return localPoint.z < spec.splitThreshold ? 0 : 1;
  }
  if (spec.splitAxis === 'x') {
    return localPoint.x < spec.splitThreshold ? 0 : 1;
  }
  return 0;
}

/**
 * Architectural Clay (Porcelain) & Anodized Basalt (Night) material palette.
 * Calibrated across the Atlas servers, the legacy 3000 and both 950 packages.
 */
export const DEPLOY_CLAY_PALETTE = {
  porcelain: {
    chassis: { color: '#EAE7DF', roughness: 0.78, metalness: 0.05 },
    chassisLight: { color: '#F0EDE6', roughness: 0.76, metalness: 0.04 },
    heatsink: { color: '#D9D5CB', roughness: 0.62, metalness: 0.14 },
    copper: { color: '#C8B8A2', roughness: 0.56, metalness: 0.22 },
    pcb: { color: '#DFDCD2', roughness: 0.84, metalness: 0.02 },
    substrate: { color: '#2D333B', roughness: 0.58, metalness: 0.12 },
    die: { color: '#20262E', roughness: 0.36, metalness: 0.26 },
    bezel: { color: '#5A626D', roughness: 0.72, metalness: 0.10 },
    recess: { color: '#3E454E', roughness: 0.86, metalness: 0.04 },
    contacts: { color: '#BAA784', roughness: 0.48, metalness: 0.28 },
    coolant: { color: '#CFD3D8', roughness: 0.66, metalness: 0.12 },
    lettering: { color: '#7A818A', roughness: 0.82, metalness: 0.02 },
    accent: { color: '#BDB7AA', roughness: 0.72, metalness: 0.06 },
  },
  basalt: {
    chassis: { color: '#212733', roughness: 0.72, metalness: 0.10 },
    chassisLight: { color: '#28303F', roughness: 0.70, metalness: 0.10 },
    heatsink: { color: '#2E3747', roughness: 0.56, metalness: 0.22 },
    copper: { color: '#5A4D3E', roughness: 0.52, metalness: 0.28 },
    pcb: { color: '#1B212C', roughness: 0.80, metalness: 0.05 },
    substrate: { color: '#0E1218', roughness: 0.54, metalness: 0.16 },
    die: { color: '#131922', roughness: 0.34, metalness: 0.30 },
    bezel: { color: '#151A24', roughness: 0.68, metalness: 0.14 },
    recess: { color: '#0B0E14', roughness: 0.86, metalness: 0.04 },
    contacts: { color: '#827050', roughness: 0.46, metalness: 0.32 },
    coolant: { color: '#333E50', roughness: 0.60, metalness: 0.18 },
    lettering: { color: '#838FA2', roughness: 0.80, metalness: 0.04 },
    accent: { color: '#384254', roughness: 0.68, metalness: 0.10 },
  },
};

/**
 * Classify any GLB material + node name across all 4 Ascend GLBs into its Architectural Clay role.
 */
export function classifyDeployClayPart(materialName = '', nodeName = '') {
  const mat = String(materialName || '').toLowerCase();
  const node = String(nodeName || '').toLowerCase();
  if (mat.includes('pcb') || mat.includes('jade')) return 'pcb';
  if (mat.includes('substrate') || mat.includes('olive')) return 'substrate';
  if (mat.includes('silicon') || mat.includes('die')) return 'die';
  if (mat.includes('copper') || mat.includes('heatpipe')) return 'copper';
  if (mat.includes('silver') || mat.includes('satin') && !mat.includes('champagne') || node.includes('ihs')) {
    return 'heatsink';
  }
  if (mat.includes('contact') || mat.includes('brass') || mat.includes('champagne')) return 'contacts';
  if (mat.includes('coolant') || mat.includes('slate')) return 'coolant';
  if (mat.includes('recess') || mat.includes('shadow')) return 'recess';
  if (mat.includes('charcoal')) return 'bezel';
  if (mat.includes('lettering') || mat.includes('cream')) return 'lettering';
  if (mat.includes('vermilion') || mat.includes('moss') || mat.includes('accent')) return 'accent';
  if (mat.includes('porcelain') || mat.includes('ivory')) return 'chassisLight';
  return 'chassis';
}

function cloneAndSnapshotMeshMaterial(mesh) {
  if (!mesh.material) return;
  if (Array.isArray(mesh.material)) {
    if (!mesh.userData.deployMatCloned) {
      if (!mesh.userData.ownMat) {
        mesh.material = mesh.material.map((m) => (m ? m.clone() : m));
        mesh.userData.ownMat = true;
      }
      mesh.userData.deployMatCloned = true;
      mesh.userData.origClaySnapshots = mesh.material.map((m) => captureMatSnapshot(m));
    }
    return;
  }
  if (!mesh.userData.deployMatCloned) {
    if (!mesh.userData.ownMat) {
      mesh.material = mesh.material.clone();
      mesh.userData.ownMat = true;
    }
    mesh.userData.deployMatCloned = true;
    mesh.userData.origClaySnapshot = captureMatSnapshot(mesh.material);
    if (mesh.userData.origEmissive === undefined && mesh.material.emissive) {
      mesh.userData.origEmissive = mesh.material.emissive.getHex();
    }
    if (mesh.material.color) {
      mesh.userData.origBaseColor = mesh.material.color.getHex();
    }
    mesh.userData.origOpacity = mesh.material.opacity;
    mesh.userData.origTransparent = mesh.material.transparent;
    mesh.userData.origDepthWrite = mesh.material.depthWrite;
  }
}

function captureMatSnapshot(mat) {
  if (!mat) return null;
  return {
    name: mat.name || '',
    color: mat.color ? mat.color.getHex() : null,
    roughness: mat.roughness,
    metalness: mat.metalness,
    emissive: mat.emissive ? mat.emissive.getHex() : null,
    opacity: mat.opacity,
    transparent: mat.transparent,
    depthWrite: mat.depthWrite,
    bumpScale: mat.bumpScale,
  };
}

function applySingleClayMaterial(mat, nodeName, palette) {
  if (!mat || !mat.isMeshStandardMaterial) return;
  const role = classifyDeployClayPart(mat.name, nodeName);
  const spec = palette[role] ?? palette.chassis;
  mat.color.set(spec.color);
  mat.roughness = spec.roughness;
  mat.metalness = spec.metalness;
  if (mat.emissive) mat.emissive.setHex(0x000000);
  if (typeof mat.bumpScale === 'number') mat.bumpScale = Math.min(mat.bumpScale, 0.003);
  mat.needsUpdate = true;
}

function restoreSingleClayMaterial(mat, snap) {
  if (!mat || !snap) return;
  if (mat.color && snap.color !== null) mat.color.setHex(snap.color);
  if (snap.roughness !== undefined) mat.roughness = snap.roughness;
  if (snap.metalness !== undefined) mat.metalness = snap.metalness;
  if (mat.emissive && snap.emissive !== null) mat.emissive.setHex(snap.emissive);
  if (snap.opacity !== undefined) mat.opacity = snap.opacity;
  if (snap.transparent !== undefined) mat.transparent = snap.transparent;
  if (snap.depthWrite !== undefined) mat.depthWrite = snap.depthWrite;
  if (snap.bumpScale !== undefined) mat.bumpScale = snap.bumpScale;
  mat.needsUpdate = true;
}

/**
 * Clone-before-remap Architectural Clay (Porcelain) or Anodized Basalt (Night)
 * onto an instantiated server/chassis subtree. Shared GLB template caches are NEVER mutated.
 */
export function applyArchitecturalClay(root, theme = 'porcelain') {
  if (!root) return;
  const palette = theme === 'basalt' ? DEPLOY_CLAY_PALETTE.basalt : DEPLOY_CLAY_PALETTE.porcelain;
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    cloneAndSnapshotMeshMaterial(obj);
    if (Array.isArray(obj.material)) {
      for (const m of obj.material) applySingleClayMaterial(m, obj.name, palette);
    } else {
      applySingleClayMaterial(obj.material, obj.name, palette);
    }
  });
}

/**
 * Cleanly restore original GLB material properties when leaving deploy mode.
 */
export function restoreArchitecturalClay(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.material || !obj.userData.deployMatCloned) return;
    if (Array.isArray(obj.material) && Array.isArray(obj.userData.origClaySnapshots)) {
      obj.material.forEach((m, i) => restoreSingleClayMaterial(m, obj.userData.origClaySnapshots[i]));
    } else if (obj.userData.origClaySnapshot) {
      restoreSingleClayMaterial(obj.material, obj.userData.origClaySnapshot);
    }
    obj.userData.deployEmissive = undefined;
  });
}

export const PLINTH_COLORS = {
  porcelain: {
    top: '#F0EDE6',
    bevel: '#E4E0D7',
    rim: '#D6D1C6',
  },
  basalt: {
    top: '#1C222E',
    bevel: '#273041',
    rim: '#364359',
  },
};

/**
 * Build a quiet, chamfered architectural mineral plinth slab (ZERO busy gridlines!).
 * Top deck sits at local y = 0; chamfered skirt extends downward to y = -totalH.
 */
export function createChamferedPlinth(width, depth, totalH = 0.24, theme = 'porcelain') {
  const group = new THREE.Group();
  group.name = 'monograph-chamfered-plinth';
  const colors = theme === 'basalt' ? PLINTH_COLORS.basalt : PLINTH_COLORS.porcelain;

  const topH = Math.min(0.055, totalH * 0.28);
  const inset = Math.min(0.16, Math.min(width, depth) * 0.032);

  const topMat = new THREE.MeshStandardMaterial({
    color: colors.top,
    roughness: 0.9,
    metalness: 0.02,
  });
  const bevelMat = new THREE.MeshStandardMaterial({
    color: colors.bevel,
    roughness: 0.84,
    metalness: 0.04,
  });
  const rimMat = new THREE.LineBasicMaterial({
    color: colors.rim,
    transparent: true,
    opacity: 0.62,
  });

  // Top flat mineral deck (y: -topH .. 0)
  const topGeo = new THREE.BoxGeometry(width - inset * 2, topH, depth - inset * 2);
  const topMesh = new THREE.Mesh(topGeo, topMat);
  topMesh.position.y = -topH * 0.5;
  topMesh.receiveShadow = true;
  topMesh.castShadow = false;
  topMesh.userData.ownGeo = true;
  topMesh.userData.ownMat = true;

  // Chamfered 45-degree beveled frustum skirt (y: -totalH .. -topH)
  const hw0 = (width - inset * 2) * 0.5;
  const hd0 = (depth - inset * 2) * 0.5;
  const hw1 = width * 0.5;
  const hd1 = depth * 0.5;
  const yTop = -topH;
  const yBot = -totalH;
  const verts = new Float32Array([
    // Top-to-bevel chamfer strip (+Z, -Z, +X, -X)
    -hw0, yTop, hd0, -hw1, yBot, hd1, hw1, yBot, hd1,
    -hw0, yTop, hd0, hw1, yBot, hd1, hw0, yTop, hd0,
    hw0, yTop, -hd0, hw1, yBot, -hd1, -hw1, yBot, -hd1,
    hw0, yTop, -hd0, -hw1, yBot, -hd1, -hw0, yTop, -hd0,
    hw0, yTop, hd0, hw1, yBot, hd1, hw1, yBot, -hd1,
    hw0, yTop, hd0, hw1, yBot, -hd1, hw0, yTop, -hd0,
    -hw0, yTop, -hd0, -hw1, yBot, -hd1, -hw1, yBot, hd1,
    -hw0, yTop, -hd0, -hw1, yBot, hd1, -hw0, yTop, hd0,
    // Bottom cap
    -hw1, yBot, -hd1, hw1, yBot, -hd1, hw1, yBot, hd1,
    -hw1, yBot, -hd1, hw1, yBot, hd1, -hw1, yBot, hd1,
  ]);
  const bevelGeo = new THREE.BufferGeometry();
  bevelGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  bevelGeo.computeVertexNormals();
  const bevelMesh = new THREE.Mesh(bevelGeo, bevelMat);
  bevelMesh.receiveShadow = true;
  bevelMesh.castShadow = false;
  bevelMesh.userData.ownGeo = true;
  bevelMesh.userData.ownMat = true;

  // Quiet hairline bevel crease along top deck perimeter (zero gridlines)
  const rimPts = [
    new THREE.Vector3(-hw0, 0.002, -hd0),
    new THREE.Vector3(hw0, 0.002, -hd0),
    new THREE.Vector3(hw0, 0.002, hd0),
    new THREE.Vector3(-hw0, 0.002, hd0),
  ];
  const rimGeo = new THREE.BufferGeometry().setFromPoints(rimPts);
  const rimLoop = new THREE.LineLoop(rimGeo, rimMat);
  rimLoop.userData.ownGeo = true;
  rimLoop.userData.ownMat = true;

  group.add(topMesh, bevelMesh, rimLoop);
  group.userData.plinthRefs = { topMat, bevelMat, rimMat };
  return group;
}

export function updateChamferedPlinthTheme(plinthGroup, theme = 'porcelain') {
  const refs = plinthGroup?.userData?.plinthRefs;
  if (!refs) return;
  const colors = theme === 'basalt' ? PLINTH_COLORS.basalt : PLINTH_COLORS.porcelain;
  refs.topMat.color.set(colors.top);
  refs.bevelMat.color.set(colors.bevel);
  refs.rimMat.color.set(colors.rim);
}
