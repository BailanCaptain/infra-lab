import * as T from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { getTheme, type ThemeMode } from "../../design/theme";
import {
  type ContactShadowPlate,
  createContactShadowPlate,
  isProtectedPrototypeGeometry,
  loadOwnedGlbScene,
} from "./scene-engine/assetPool";
import {
  CLAY_SPECS,
  type ClayPartKey,
  classifyGlbClayPart,
  getMonographPalette,
} from "./scene-engine/monographPalette";
import { createShadedBoxGeometry, disposeThreeTree } from "./scene-engine/rendererLifecycle";
import { scenePalette, subscribeSceneTheme } from "./scene-palette";

/** GLM EP16: 288 routed experts per MoE layer, 18 resident on each card. */
export const EXPERTS_PER_CARD = 18;

/** Threshold on 910B NPU local X separating central SoC die (|x|<0.115) from illustrative flanking HBM regions (|x|>=0.115). */
export const NPU_HBM_X_THRESHOLD = 0.115;

interface CachedSiliconSplitBuffers {
  readonly diePos: Float32Array | null;
  readonly dieNorm: Float32Array | null;
  readonly hbmPos: Float32Array | null;
  readonly hbmNorm: Float32Array | null;
  readonly dieTriangles: number;
  readonly hbmTriangles: number;
}

/** Prototype-keyed WeakMap cache: splits each GLB silicon geometry once instead of 8x/16x per mount, and auto-GCs with WP4 LRU eviction. */
const siliconSplitCache = new WeakMap<T.BufferGeometry, CachedSiliconSplitBuffers>();

function computeCachedSiliconSplit(geometry: T.BufferGeometry): CachedSiliconSplitBuffers {
  const cached = siliconSplitCache.get(geometry);
  if (cached) return cached;
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = nonIndexed.getAttribute("position");
  const norm = nonIndexed.getAttribute("normal");
  const diePos: number[] = [];
  const dieNorm: number[] = [];
  const hbmPos: number[] = [];
  const hbmNorm: number[] = [];
  for (let i = 0; i + 2 < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const isHbm = Math.abs(cx) >= NPU_HBM_X_THRESHOLD;
    const targetPos = isHbm ? hbmPos : diePos;
    const targetNorm = isHbm ? hbmNorm : dieNorm;
    for (let k = 0; k < 3; k++) {
      targetPos.push(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k));
      if (norm) targetNorm.push(norm.getX(i + k), norm.getY(i + k), norm.getZ(i + k));
    }
  }
  if (nonIndexed !== geometry) nonIndexed.dispose();
  const entry: CachedSiliconSplitBuffers = {
    diePos: diePos.length > 0 ? new Float32Array(diePos) : null,
    dieNorm: diePos.length > 0 && dieNorm.length === diePos.length ? new Float32Array(dieNorm) : null,
    hbmPos: hbmPos.length > 0 ? new Float32Array(hbmPos) : null,
    hbmNorm: hbmPos.length > 0 && hbmNorm.length === hbmPos.length ? new Float32Array(hbmNorm) : null,
    dieTriangles: diePos.length / 9,
    hbmTriangles: hbmPos.length / 9,
  };
  siliconSplitCache.set(geometry, entry);
  return entry;
}

/** Geometrically separate central SoC die triangles from the flanking HBM region triangles in atlas-800t-a2.glb. */
export function splitSiliconDieAndHbm(geometry: T.BufferGeometry): {
  die: T.BufferGeometry | null;
  hbm: T.BufferGeometry | null;
  dieTriangles: number;
  hbmTriangles: number;
} {
  const cached = computeCachedSiliconSplit(geometry);
  const build = (p: Float32Array | null, n: Float32Array | null) => {
    if (!p || p.length === 0) return null;
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
    if (n && n.length === p.length) g.setAttribute("normal", new T.Float32BufferAttribute(n, 3));
    else g.computeVertexNormals();
    return g;
  };
  return {
    die: build(cached.diePos, cached.dieNorm),
    hbm: build(cached.hbmPos, cached.hbmNorm),
    dieTriangles: cached.dieTriangles,
    hbmTriangles: cached.hbmTriangles,
  };
}

/** Chamfered architectural plinth geometry replacing zero-bevel plastic boxes. */
function createRoundedTrayGeometry(
  width: number,
  height: number,
  depth: number,
  radius: number,
): T.BufferGeometry {
  const hw = width / 2;
  const hd = depth / 2;
  const r = Math.min(radius, hw * 0.45, hd * 0.45);
  const shape = new T.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
  const bevel = Math.min(0.028, height * 0.25);
  const geo = new T.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, height - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  return geo;
}

/** The same dismantled Atlas NPU modules as TP/DP/EP, remapped to Architectural Clay / Anodized Basalt. */
export async function parallelHardware(kind: number, signal: AbortSignal, allCards = false) {
  const glbScene = await loadOwnedGlbScene(
    `${import.meta.env.BASE_URL}experiences/whole/assets/atlas-800t-a2.glb`,
    signal,
  );
  if (!glbScene) return null;
  const detached: T.BufferGeometry[] = [];
  const extraMaterials: T.Material[] = [];
  const contactShadows: ContactShadowPlate[] = [];
  const originals: T.Object3D[] = [];
  glbScene.traverse((object) => {
    if (object.userData.kind === "npu") originals.push(object);
  });
  const group = new T.Group();
  let unsubTheme: (() => void) | undefined;
  const dispose = () => {
    unsubTheme?.();
    unsubTheme = undefined;
    for (const shadow of contactShadows) {
      shadow.mesh.removeFromParent();
      shadow.dispose();
    }
    const ownedDetached = detached.filter((g) => !isProtectedPrototypeGeometry(g));
    disposeThreeTree([glbScene, group], { extraResources: [...ownedDetached, ...extraMaterials] });
  };
  if (signal.aborted) {
    dispose();
    return null;
  }
  if (originals.length !== 8) {
    dispose();
    throw new Error("Atlas 母版应包含 8 个 NPU 模组");
  }
  // DP, EP and P/D span two machines; other mechanisms use one machine or one NPU.
  const boards = kind === 6 || kind === 7 || kind === 10 ? 2 : 1;
  const isolated = kind === 9;
  group.position.set(0, boards === 2 ? 2.85 : 1.85, -1.6);
  // Retain architectural overhead angle on the hardware tray while matrices stay at 8–12 deg.
  group.rotation.x = 0.36;
  group.scale.setScalar(boards === 2 ? 0.86 : 1.28);

  const initTheme: ThemeMode = getTheme();
  const initBasalt = initTheme === "basalt";
  const clayMaterials = new Map<ClayPartKey, T.MeshStandardMaterial>();
  (Object.keys(CLAY_SPECS) as ClayPartKey[]).forEach((key) => {
    const spec = CLAY_SPECS[key];
    clayMaterials.set(
      key,
      new T.MeshStandardMaterial({
        color: initBasalt ? spec.basalt : spec.porcelain,
        roughness: spec.roughness,
        metalness: spec.metalness,
      }),
    );
  });
  const initMonograph = getMonographPalette(initBasalt);
  const creaseMat = new T.LineBasicMaterial({
    color: initBasalt ? "#8A96A8" : "#4B535E",
    transparent: true,
    opacity: initBasalt ? 0.54 : 0.56,
    depthWrite: false,
    toneMapped: false,
  });
  const dimmedCreaseMat = new T.LineBasicMaterial({
    color: initMonograph.outlineInk,
    transparent: true,
    opacity: initBasalt ? 0.22 : 0.24,
    depthWrite: false,
    toneMapped: false,
  });
  const dimmedClayMat = new T.MeshStandardMaterial({
    color: initBasalt ? "#1B212B" : "#E6E3DC",
    roughness: 0.9,
    metalness: 0.02,
    transparent: true,
    opacity: initBasalt ? 0.44 : 0.48,
  });
  const hccsBridgeMat = new T.MeshStandardMaterial({
    color: kind === 5 ? initMonograph.comm : initMonograph.roles.output.ink,
    roughness: 0.42,
    metalness: 0.24,
    transparent: true,
    opacity: initBasalt ? 0.86 : 0.78,
  });
  const railAccent = new T.MeshStandardMaterial({
    color: initBasalt ? "#39434F" : "#C9C6BE",
    roughness: 0.72,
    metalness: 0.14,
  });
  extraMaterials.push(
    ...clayMaterials.values(),
    creaseMat,
    dimmedCreaseMat,
    dimmedClayMat,
    hccsBridgeMat,
    railAccent,
  );

  const updateTheme = (basalt: boolean) => {
    const mode: ThemeMode = basalt ? "basalt" : "porcelain";
    for (const [key, material] of clayMaterials) {
      const spec = CLAY_SPECS[key];
      material.color.set(basalt ? spec.basalt : spec.porcelain);
    }
    const nextMono = getMonographPalette(basalt);
    creaseMat.color.set(basalt ? "#8A96A8" : "#4B535E");
    creaseMat.opacity = basalt ? 0.54 : 0.56;
    dimmedCreaseMat.color.set(nextMono.outlineInk);
    dimmedCreaseMat.opacity = basalt ? 0.22 : 0.24;
    dimmedClayMat.color.set(basalt ? "#1B212B" : "#E6E3DC");
    dimmedClayMat.opacity = basalt ? 0.44 : 0.48;
    hccsBridgeMat.color.set(kind === 5 ? nextMono.comm : nextMono.roles.output.ink);
    hccsBridgeMat.opacity = basalt ? 0.86 : 0.78;
    railAccent.color.set(basalt ? "#39434F" : "#C9C6BE");
    for (const shadow of contactShadows) {
      shadow.updateTheme(mode);
      shadow.mesh.material.opacity = basalt ? 0.44 : 0.68;
    }
  };
  unsubTheme = subscribeSceneTheme((theme) => {
    updateTheme(theme === "basalt");
  });

  const remapToClay = (rootObj: T.Object3D, skipCooler: boolean, inactiveCard = false) => {
    const removeList: T.Object3D[] = [];
    const additions: { parent: T.Object3D; mesh: T.Mesh }[] = [];
    rootObj.traverse((o) => {
      if (
        skipCooler &&
        (o.userData.kind === "cooler" ||
          (isolated && (o.userData.kind === "ihs" || o.name.includes("Lettering"))))
      ) {
        removeList.push(o);
        return;
      }
      if (o instanceof T.Mesh) {
        if (inactiveCard) {
          o.material = dimmedClayMat;
          return;
        }
        const singleMat = Array.isArray(o.material) ? o.material[0] : o.material;
        const matName = (singleMat?.name ?? "").toLowerCase();
        // Split merged Silicon / mirror die into central SoC die vs illustrative flanking HBM regions by vertex X coordinate.
        if ((matName.includes("silicon") || matName.includes("die")) && o.parent) {
          const split = splitSiliconDieAndHbm(o.geometry);
          if (split.die && split.hbm) {
            const dieMesh = new T.Mesh(split.die, clayMaterials.get("die")!);
            dieMesh.position.copy(o.position);
            dieMesh.rotation.copy(o.rotation);
            dieMesh.scale.copy(o.scale);
            const hbmMesh = new T.Mesh(split.hbm, clayMaterials.get("hbm")!);
            hbmMesh.position.copy(o.position);
            hbmMesh.rotation.copy(o.rotation);
            hbmMesh.scale.copy(o.scale);
            additions.push({ parent: o.parent, mesh: dieMesh }, { parent: o.parent, mesh: hbmMesh });
            removeList.push(o);
            detached.push(o.geometry);
            return;
          }
          split.die?.dispose();
          split.hbm?.dispose();
        }
        const convert = (old: T.Material) => {
          const partKey = classifyGlbClayPart(old.name ?? "", o.name ?? "");
          return clayMaterials.get(partKey)!;
        };
        o.material = Array.isArray(o.material) ? o.material.map(convert) : convert(o.material);
      }
    });
    for (const r of removeList) r.removeFromParent();
    for (const add of additions) add.parent.add(add.mesh);
  };

  const addBox = (
    size: [number, number, number],
    position: [number, number, number],
    material: T.Material,
  ) => {
    const m = new T.Mesh(new T.BoxGeometry(...size), material);
    m.position.set(...position);
    group.add(m);
    return m;
  };
  const addRounded = (
    size: [number, number, number],
    position: [number, number, number],
    material: T.Material,
    radius = 0.16,
    withCrease = false,
  ) => {
    const geo = createRoundedTrayGeometry(size[0], size[1], size[2], radius);
    const mesh = new T.Mesh(geo, material);
    mesh.position.set(...position);
    group.add(mesh);
    if (withCrease) {
      const edges = new T.LineSegments(new T.EdgesGeometry(geo, 32), creaseMat);
      edges.position.copy(mesh.position);
      group.add(edges);
    }
    return mesh;
  };

  const chassisMat = clayMaterials.get("chassis")!;
  const pcbMat = clayMaterials.get("pcb")!;
  const recessMat = clayMaterials.get("recess")!;
  const isParallel = kind <= 7;
  const boardCenters = Array.from({ length: boards }, (_, b) => (boards === 2 ? (b - 0.5) * 8.1 : 0));
  for (const ox of isolated ? [] : boardCenters) {
    const shadow = createContactShadowPlate(8.35, 5.15, initTheme);
    shadow.mesh.position.set(ox, -0.14, 0.08);
    shadow.mesh.material.opacity = initBasalt ? 0.44 : 0.68;
    group.add(shadow.mesh);
    contactShadows.push(shadow);

    addRounded([7.56, 0.22, 4.46], [ox, 0, 0], chassisMat, 0.2, true);
    addRounded([7.1, 0.09, 4.14], [ox, 0.16, 0], pcbMat, 0.12, true);
    for (const x of [-3.72, 3.72]) addRounded([0.12, 0.36, 4.38], [ox + x, 0.18, 0], chassisMat, 0.04);
    addRounded([7.44, 0.34, 0.12], [ox, 0.17, -2.18], chassisMat, 0.04);
    addBox([6.8, 0.04, 0.05], [ox, 0.22, 2.22], railAccent);
    for (const x of [-2.8, 2.8]) addRounded([0.68, 0.18, 0.18], [ox + x, 0.08, 2.3], recessMat, 0.04);
  }
  const selected =
    kind === 10
      ? [0, 8]
      : allCards || boards === 2
        ? Array.from({ length: boards * 8 }, (_, i) => i)
        : kind === 8 || kind === 9
          ? [0]
          : kind === 0 || kind === 5
            ? [0, 1, 2, 3]
            : [0, 3];
  const points: T.Vector3[] = [],
    payloads: T.InstancedMesh[] = [],
    chips: T.Mesh<T.BoxGeometry, T.MeshStandardMaterial>[] = [];
  const modules = boardCenters.flatMap((ox, b) =>
    originals.map((original, slot) => ({ original, ox, index: b * 8 + slot, slot })),
  );
  const isFourOfEightTray = !isolated && boards === 1 && (kind === 0 || kind === 5);
  modules.forEach(({ original, ox, index, slot }) => {
    if (isolated && slot !== 0) return;
    const isCardActive = selected.includes(index);
    const dimInactiveCard = isFourOfEightTray && !isCardActive;
    const x = isolated ? 0 : ox + ((slot % 4) - 1.5) * 1.75,
      z = isolated ? 0 : Math.floor(slot / 4) * 1.95 - 0.98;
    const part = original.clone(true);
    remapToClay(part, true, dimInactiveCard);
    part.position.set(0, 0, 0);
    const bounds = new T.Box3().setFromObject(part),
      size = bounds.getSize(new T.Vector3());
    part.scale.multiplyScalar(1.3 / Math.max(size.x, size.z / 1.1));
    // Subtle vertical relief after stripping the cooler so bare die/HBM wafers read crisply under orthographic projection.
    if (!dimInactiveCard) part.scale.y *= 1.32;
    const b = new T.Box3().setFromObject(part),
      center = b.getCenter(new T.Vector3());
    const moduleTop = 0.28 + b.max.y - b.min.y;
    part.position.set(x - center.x, 0.28 - b.min.y, z - center.z);
    group.add(part);
    // Subtle architectural slot frame under each NPU module for crisp structure separation.
    const slotBaseGeo = new T.BoxGeometry(1.36, 0.04, 1.38);
    const slotFrameGeo = new T.EdgesGeometry(slotBaseGeo);
    slotBaseGeo.dispose();
    const slotFrame = new T.LineSegments(slotFrameGeo, dimInactiveCard ? dimmedCreaseMat : creaseMat);
    slotFrame.position.set(x, 0.24, z);
    group.add(slotFrame);

    if (!isCardActive) return;
    // Subtle semantic tint veil (12–18% visual weight, zero neon bloom).
    const chipMat = new T.MeshStandardMaterial({
      color: typeof document !== "undefined" ? scenePalette(document.documentElement).chip : "#596577",
      emissive: "#000000",
      emissiveIntensity: 0.14,
      roughness: 0.65,
      metalness: 0.05,
      transparent: true,
      opacity: isolated ? 0.0 : 0.08,
      depthWrite: false,
    });
    const chip = addBox([0.62, 0.025, 0.66], [x, moduleTop + 0.035, z], chipMat) as T.Mesh<
      T.BoxGeometry,
      T.MeshStandardMaterial
    >;
    chips.push(chip);
    const isCache = kind === 3;
    const geometry = isParallel
      ? createShadedBoxGeometry(0.132, 0.096, 0.11, (nx, ny, nz) =>
          ny > 0.5 ? 1.06 : nz > 0.5 ? 0.88 : Math.abs(nx) > 0.5 ? 0.74 : 0.66,
        )
      : new T.BoxGeometry(0.18, 0.16, 0.18);
    const payloadMat = isParallel
      ? new T.MeshBasicMaterial({
          color: "#ffffff",
          vertexColors: true,
          transparent: kind === 2,
          opacity: 1,
          toneMapped: false,
        })
      : new T.MeshStandardMaterial({
          color: initMonograph.roles.kv.ink,
          metalness: 0.12,
          roughness: 0.55,
        });
    const payload = new T.InstancedMesh(
      geometry,
      payloadMat,
      kind === 0 ? 32 : kind === 6 ? 16 + EXPERTS_PER_CARD : kind === 7 ? EXPERTS_PER_CARD : 16,
    );
    const matrix = new T.Matrix4();
    const tmpColor = new T.Color();
    const expertStart = kind === 6 ? 16 : kind === 7 ? 0 : Infinity;
    // Calibrated architectural slate/amber resident blocks (zero candy colors).
    const slateTones = ["#687382", "#7E8997", "#5A6574", "#8D97A5"];
    for (let i = 0; i < payload.count; i++) {
      const j = i - expertStart;
      payload.setMatrixAt(
        i,
        j >= 0
          ? matrix.makeTranslation(
              x + ((j % 6) - 2.5) * 0.196,
              moduleTop + (kind === 7 ? 0.095 : 0.24),
              z + (Math.floor(j / 6) - 1) * (kind === 7 ? 0.305 : 0.22),
            )
          : matrix.makeTranslation(
              x + ((i % 4) - 1.5) * 0.2 + (isCache ? (i % 4 < 2 ? -0.06 : 0.06) : 0),
              moduleTop + (isParallel ? 0.11 + Math.floor(i / 16) * 0.12 : 0.25 + Math.floor(i / 16) * 0.2),
              z + ((Math.floor(i / 4) % 4) - 1.5) * 0.2,
            ),
      );
      if (kind === 6) {
        const slate = slateTones[((i % 4) + Math.floor(i / 4) + index) % 4]!;
        payload.setColorAt(
          i,
          tmpColor.set(i < 16 ? slate : index < 8 ? initMonograph.roles.weight.ink : initMonograph.comm),
        );
      } else if (kind === 7) {
        const step = ((j % 6) + Math.floor(j / 6) + index) % 4;
        payload.setColorAt(i, tmpColor.set(slateTones[step]!));
      } else if (isCache) {
        payload.setColorAt(
          i,
          tmpColor.set(i % 4 < 2 ? initMonograph.roles.kv.ink : initMonograph.roles.output.ink),
        );
      } else if (isParallel) {
        const step = ((i % 4) + Math.floor(i / 4) + index) % 4;
        payload.setColorAt(i, tmpColor.set(slateTones[step]!));
      }
    }
    group.add(payload);
    payloads.push(payload);
    points.push(new T.Vector3(x, moduleTop + 0.75, z));
    if (kind === 0)
      for (let i = 0; i < 4; i++)
        addBox(
          [0.13, 0.12, 0.16],
          [x + 0.62, moduleTop + 0.13, z + (i - 1.5) * 0.2],
          clayMaterials.get("hbm")!,
        );
  });
  // Intra-node HCCS communication bridge rail linking active Cards 0–3 on 4-of-8 trays (TP4 / PP4).
  if (isFourOfEightTray) {
    const railZ = -1.78;
    const railY = 0.27;
    addBox([5.36, 0.045, 0.085], [0, railY, railZ], hccsBridgeMat);
    for (let slot = 0; slot < 4; slot++) {
      const cardX = (slot - 1.5) * 1.75;
      addBox([0.075, 0.045, 0.24], [cardX, railY, railZ + 0.12], hccsBridgeMat);
    }
  }
  let hostPoint: T.Vector3 | undefined;
  if (kind === 8) {
    group.children.forEach((part) => {
      part.position.x -= 4.1;
    });
    points.forEach((point) => {
      point.x -= 4.1;
    });
    let hostSource: T.Object3D | undefined;
    glbScene.traverse((part) => {
      if (part.userData.kind === "host") hostSource = part;
    });
    if (!hostSource) {
      dispose();
      throw new Error("Atlas 母版缺少主机内存板");
    }
    const host = hostSource.clone(true);
    remapToClay(host, false);
    host.position.set(0, 0, 0);
    const bounds = new T.Box3().setFromObject(host),
      size = bounds.getSize(new T.Vector3());
    host.scale.multiplyScalar(7.2 / Math.max(size.x, size.z / 0.6));
    const scaled = new T.Box3().setFromObject(host),
      center = scaled.getCenter(new T.Vector3());
    host.position.set(4.1 - center.x, 0.25 - scaled.min.y, -center.z);
    group.add(host);
    group.updateMatrixWorld(true);
    let memory: T.Object3D | undefined;
    host.traverse((part) => {
      if (!memory && part.userData.kind === "memory") memory = part;
    });
    hostPoint = group.worldToLocal(new T.Box3().setFromObject(memory ?? host).getCenter(new T.Vector3()));
    hostPoint.y += 0.2;
  }
  // Merge static clay mesh parts without losing contact shadows, creases, or independent weight/cache tensors.
  group.updateMatrixWorld(true);
  const shadowMeshes = new Set(contactShadows.map((s) => s.mesh));
  const batches = new Map<T.Material, T.Mesh[]>();
  group.traverse((o) => {
    if (
      !(o instanceof T.Mesh) ||
      o instanceof T.InstancedMesh ||
      Array.isArray(o.material) ||
      chips.includes(o as (typeof chips)[number]) ||
      shadowMeshes.has(o as T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>)
    )
      return;
    const items = batches.get(o.material) ?? [];
    items.push(o);
    batches.set(o.material, items);
  });
  const inverse = group.matrixWorld.clone().invert();
  for (const [material, meshes] of batches) {
    if (meshes.length < 2) continue;
    const parts = meshes.map((m) => {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      for (const attr of Object.keys(g.attributes)) {
        if (attr !== "position" && attr !== "normal") g.deleteAttribute(attr);
      }
      if (!g.getAttribute("normal")) g.computeVertexNormals();
      return g.applyMatrix4(inverse.clone().multiply(m.matrixWorld));
    });
    const merged = mergeGeometries(parts, false);
    parts.forEach((p) => {
      p.dispose();
    });
    if (!merged) continue;
    meshes.forEach((m) => {
      detached.push(m.geometry);
      m.removeFromParent();
    });
    group.add(new T.Mesh(merged, material));
  }
  return { group, points, payloads, chips, dispose, updateTheme, boards, boardCenters, hostPoint };
}
