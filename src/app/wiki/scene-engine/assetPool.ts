import * as T from "three";
import type { ThemeMode } from "../../../design/theme";
import { createConfiguredGLTFLoader } from "../../three/gltfLoader";

export const DEFAULT_MAX_GLB_PROTOTYPES = 3;
export const DEFAULT_MAX_GLB_PROTOTYPE_BYTES = 16 * 1024 * 1024;

interface GlbPrototypeEntry {
  readonly url: string;
  readonly promise: Promise<T.Group>;
  scene: T.Group | null;
  refCount: number;
  approxBytes: number;
  disposed: boolean;
}

export interface GlbPrototypeCacheStats {
  readonly entries: number;
  readonly totalBytes: number;
  readonly activeRefs: number;
  readonly urls: readonly string[];
}

const glbPrototypeCache = new Map<string, GlbPrototypeEntry>();
const ownedSceneLeases = new WeakMap<T.Object3D, () => void>();
const protectedPrototypeGeometries = new WeakSet<T.BufferGeometry>();
const leaseFinalizer =
  typeof FinalizationRegistry !== "undefined"
    ? new FinalizationRegistry<() => void>((release) => {
        release();
      })
    : null;

let maxGlbPrototypes = DEFAULT_MAX_GLB_PROTOTYPES;
let maxGlbPrototypeBytes = DEFAULT_MAX_GLB_PROTOTYPE_BYTES;

type GlbSceneFetcher = (url: string) => Promise<T.Group>;
const defaultGlbSceneFetcher: GlbSceneFetcher = async (url) => {
  const handle = createConfiguredGLTFLoader();
  try {
    const gltf = await handle.loadAsync(url);
    return gltf.scene;
  } finally {
    handle.release();
  }
};
let glbSceneFetcher: GlbSceneFetcher = defaultGlbSceneFetcher;

const studioEnvCache = new WeakMap<T.WebGLRenderer, Map<ThemeMode, T.WebGLRenderTarget>>();
const contactShadowTextureCache = new Map<ThemeMode, T.CanvasTexture>();

function registerPrototypeGeometries(root: T.Object3D): void {
  root.traverse((obj) => {
    const geo = (obj as unknown as { geometry?: T.BufferGeometry | undefined }).geometry;
    if (geo) protectedPrototypeGeometries.add(geo);
  });
}

/** True if `geo` is a shared read-only prototype BufferGeometry owned by the GLB LRU cache. */
export function isProtectedPrototypeGeometry(geo: T.BufferGeometry): boolean {
  return protectedPrototypeGeometries.has(geo);
}

function estimateGroupBytes(root: T.Object3D): number {
  const seenGeos = new Set<T.BufferGeometry>();
  let bytes = 0;
  root.traverse((obj) => {
    const geo = (obj as unknown as { geometry?: T.BufferGeometry | undefined }).geometry;
    if (!geo || seenGeos.has(geo)) return;
    seenGeos.add(geo);
    for (const attr of Object.values(geo.attributes)) {
      const arr = attr?.array;
      if (arr && typeof arr.byteLength === "number") bytes += arr.byteLength;
    }
    const idxArr = geo.index?.array;
    if (idxArr && typeof idxArr.byteLength === "number") bytes += idxArr.byteLength;
  });
  return bytes;
}

function disposePrototypeGroup(root: T.Group): void {
  const protectedTextures = new Set<T.Texture>(contactShadowTextureCache.values());
  const geometries = new Set<T.BufferGeometry>();
  const materials = new Set<T.Material>();
  const textures = new Set<T.Texture>();
  const instances = new Set<T.InstancedMesh>();

  root.traverse((obj) => {
    if (obj instanceof T.InstancedMesh) instances.add(obj);
    const { geometry, material } = obj as unknown as {
      geometry?: T.BufferGeometry | undefined;
      material?: T.Material | T.Material[] | undefined;
    };
    if (geometry && typeof geometry.dispose === "function") geometries.add(geometry);
    if (material) {
      for (const mat of Array.isArray(material) ? material : [material]) {
        if (!mat || typeof mat.dispose !== "function") continue;
        materials.add(mat);
        for (const val of Object.values(mat as unknown as Record<string, unknown>)) {
          if (val && typeof val === "object" && "isTexture" in val && (val as T.Texture).isTexture) {
            textures.add(val as T.Texture);
          }
        }
      }
    }
  });

  for (const inst of instances) inst.dispose();
  for (const geo of geometries) geo.dispose();
  for (const tex of textures) {
    if (protectedTextures.has(tex)) continue;
    tex.dispose();
    if (typeof ImageBitmap !== "undefined" && tex.image instanceof ImageBitmap) {
      try {
        tex.image.close();
      } catch {
        // Ignore already-closed bitmap.
      }
    }
  }
  for (const mat of materials) mat.dispose();
}

function touchEntry(entry: GlbPrototypeEntry): void {
  if (glbPrototypeCache.get(entry.url) !== entry) return;
  glbPrototypeCache.delete(entry.url);
  glbPrototypeCache.set(entry.url, entry);
}

function totalPrototypeBytes(): number {
  let sum = 0;
  for (const entry of glbPrototypeCache.values()) sum += entry.approxBytes;
  return sum;
}

function evictOverflowGlbPrototypes(): void {
  let bytes = totalPrototypeBytes();
  if (glbPrototypeCache.size <= maxGlbPrototypes && bytes <= maxGlbPrototypeBytes) return;
  for (const [url, entry] of [...glbPrototypeCache.entries()]) {
    if (glbPrototypeCache.size <= maxGlbPrototypes && bytes <= maxGlbPrototypeBytes) break;
    // Never evict prototypes that are currently in-flight or leased by any mounted scene.
    if (entry.refCount > 0 || !entry.scene) continue;
    glbPrototypeCache.delete(url);
    bytes -= entry.approxBytes;
    if (!entry.disposed) {
      entry.disposed = true;
      disposePrototypeGroup(entry.scene);
      entry.scene = null;
    }
  }
}

function getOrCreatePrototypeEntry(url: string): GlbPrototypeEntry {
  const existing = glbPrototypeCache.get(url);
  if (existing && !existing.disposed) {
    touchEntry(existing);
    return existing;
  }
  const entry: GlbPrototypeEntry = {
    url,
    promise: Promise.resolve(new T.Group()),
    scene: null,
    refCount: 0,
    approxBytes: 0,
    disposed: false,
  };
  const pending = glbSceneFetcher(url)
    .then((scene) => {
      if (entry.disposed) {
        disposePrototypeGroup(scene);
        return scene;
      }
      entry.scene = scene;
      registerPrototypeGeometries(scene);
      entry.approxBytes = estimateGroupBytes(scene);
      evictOverflowGlbPrototypes();
      return scene;
    })
    .catch((err) => {
      if (glbPrototypeCache.get(url) === entry) {
        glbPrototypeCache.delete(url);
      }
      throw err;
    });
  (entry as { promise: Promise<T.Group> }).promise = pending;
  glbPrototypeCache.set(url, entry);
  return entry;
}

/**
 * Load and cache a parsed GLB scene prototype in the bounded LRU pool.
 * Concurrent requests for the same URL share one network fetch and one Draco GLB parse.
 */
export function loadCachedGlbPrototype(url: string): Promise<T.Group> {
  return getOrCreatePrototypeEntry(url).promise;
}

/**
 * Release the prototype-cache refcount lease bound to a scene returned by `loadOwnedGlbScene`.
 * Automatically invoked by `disposeThreeTree` in `rendererLifecycle.ts` (and backed by FinalizationRegistry).
 */
export function releaseOwnedGlbSceneLease(obj: T.Object3D): void {
  const release = ownedSceneLeases.get(obj);
  if (!release) return;
  ownedSceneLeases.delete(obj);
  release();
}

/**
 * Clone a cached GLB prototype with caller-owned geometry and material clones so
 * callers can mutate and dispose trees freely without corrupting the shared prototype cache.
 * Holds an active refcount lease on the prototype until the returned root is disposed via `disposeThreeTree`
 * (or `releaseOwnedGlbSceneLease`), preventing premature eviction of in-use prototypes/shared ImageBitmaps.
 */
export async function loadOwnedGlbScene(url: string, signal?: AbortSignal): Promise<T.Group | null> {
  if (signal?.aborted) return null;
  const entry = getOrCreatePrototypeEntry(url);
  entry.refCount += 1;
  let leaseHeld = true;
  const releaseLease = () => {
    if (!leaseHeld) return;
    leaseHeld = false;
    entry.refCount = Math.max(0, entry.refCount - 1);
    evictOverflowGlbPrototypes();
  };

  let prototype: T.Group;
  try {
    prototype = await entry.promise;
  } catch (err) {
    releaseLease();
    throw err;
  }
  if (signal?.aborted) {
    releaseLease();
    return null;
  }
  touchEntry(entry);

  const protectedTextures = new Set<T.Texture>(contactShadowTextureCache.values());
  registerPrototypeGeometries(prototype);
  const cloned = prototype.clone(true);
  const matMap = new Map<T.Material, T.Material>();
  const texMap = new Map<T.Texture, T.Texture>();

  const cloneTex = (tex: T.Texture): T.Texture => {
    if (protectedTextures.has(tex)) return tex;
    let next = texMap.get(tex);
    if (!next) {
      next = tex.clone();
      next.needsUpdate = true;
      texMap.set(tex, next);
    }
    return next;
  };

  const cloneMat = (mat: T.Material): T.Material => {
    let next = matMap.get(mat);
    if (!next) {
      next = mat.clone();
      const record = next as unknown as Record<string, unknown>;
      for (const [key, val] of Object.entries(record)) {
        if (val && typeof val === "object" && "isTexture" in val && (val as T.Texture).isTexture) {
          record[key] = cloneTex(val as T.Texture);
        }
      }
      matMap.set(mat, next);
    }
    return next;
  };

  cloned.traverse((obj) => {
    const mesh = obj as T.Mesh;
    if (!mesh.isMesh) return;
    // Share read-only prototype BufferGeometry across mounts (~50% VBO reduction + WeakMap siliconSplitCache hits).
    // `disposeThreeTree` skips protected prototype geometries; `disposePrototypeGroup` frees them on LRU eviction.
    if (mesh.material) {
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cloneMat) : cloneMat(mesh.material);
    }
  });

  ownedSceneLeases.set(cloned, releaseLease);
  leaseFinalizer?.register(cloned, releaseLease);
  return cloned;
}

export function getGlbPrototypeCacheStats(): GlbPrototypeCacheStats {
  let activeRefs = 0;
  for (const entry of glbPrototypeCache.values()) activeRefs += entry.refCount;
  return {
    entries: glbPrototypeCache.size,
    totalBytes: totalPrototypeBytes(),
    activeRefs,
    urls: [...glbPrototypeCache.keys()],
  };
}

/** Unit-test hook for bounded LRU & refcount verification without network GLTF fetches. */
export function configureGlbPrototypeCacheForTest(opts?: {
  maxEntries?: number | undefined;
  maxBytes?: number | undefined;
  fetcher?: GlbSceneFetcher | undefined;
  reset?: boolean | undefined;
}): void {
  if (opts?.reset) {
    for (const entry of glbPrototypeCache.values()) {
      if (entry.scene && !entry.disposed) {
        entry.disposed = true;
        disposePrototypeGroup(entry.scene);
        entry.scene = null;
      }
    }
    glbPrototypeCache.clear();
    maxGlbPrototypes = DEFAULT_MAX_GLB_PROTOTYPES;
    maxGlbPrototypeBytes = DEFAULT_MAX_GLB_PROTOTYPE_BYTES;
    glbSceneFetcher = defaultGlbSceneFetcher;
  }
  if (opts?.maxEntries !== undefined) maxGlbPrototypes = opts.maxEntries;
  if (opts?.maxBytes !== undefined) maxGlbPrototypeBytes = opts.maxBytes;
  if (opts?.fetcher !== undefined) glbSceneFetcher = opts.fetcher;
}

/**
 * Warm paper dual-softbox studio rig replacing noisy RoomEnvironment ceiling stripes.
 * Produces serene, even architectural highlights on metallic silicon and ceramic blocks.
 */
function createStudioSoftboxScene(theme: ThemeMode): { scene: T.Scene; dispose: () => void } {
  const envScene = new T.Scene();
  const isBasalt = theme === "basalt";
  envScene.background = new T.Color(isBasalt ? 0x161d1b : 0xf2efe7);

  const geos: T.BufferGeometry[] = [];
  const mats: T.Material[] = [];
  const panelGeo = new T.PlaneGeometry(1, 1);
  geos.push(panelGeo);

  const addSoftbox = (
    pos: [number, number, number],
    look: [number, number, number],
    scale: [number, number],
    color: number,
    intensity: number,
  ) => {
    const mat = new T.MeshBasicMaterial({ color, side: T.DoubleSide });
    mat.color.multiplyScalar(intensity);
    mats.push(mat);
    const mesh = new T.Mesh(panelGeo, mat);
    mesh.position.set(...pos);
    mesh.scale.set(scale[0], scale[1], 1);
    mesh.lookAt(...look);
    envScene.add(mesh);
  };

  // Overhead diffused skylight softbox
  addSoftbox([0, 12, 0], [0, 0, 0], [18, 14], isBasalt ? 0xdbe7e5 : 0xfffdf6, isBasalt ? 1.5 : 2.1);
  // Warm architectural key softbox (front-left)
  addSoftbox([-10, 7, 10], [0, 0, 0], [11, 8], isBasalt ? 0xe5efe9 : 0xfff7e6, isBasalt ? 1.7 : 2.2);
  // Cool rim fill softbox (back-right)
  addSoftbox([11, 5, -9], [0, 0, 0], [10, 7], isBasalt ? 0x89b3b8 : 0xdde8f2, isBasalt ? 1.2 : 1.15);
  // Subtle bounce floor card
  addSoftbox([0, -7, 0], [0, 0, 0], [22, 22], isBasalt ? 0x1e2825 : 0xdcd8cc, 0.75);

  return {
    scene: envScene,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

/**
 * Acquire a per-renderer cached Studio PMREM environment texture for porcelain or basalt mode.
 * Avoids regenerating PMREM on theme toggles or repeated scene mounts on the same renderer.
 */
export function acquireStudioEnvironment(renderer: T.WebGLRenderer, theme: ThemeMode): T.Texture {
  let byTheme = studioEnvCache.get(renderer);
  if (!byTheme) {
    byTheme = new Map();
    studioEnvCache.set(renderer, byTheme);
  }
  const existing = byTheme.get(theme);
  if (existing) return existing.texture;

  const pmrem = new T.PMREMGenerator(renderer);
  const rig = createStudioSoftboxScene(theme);
  // 与硬件页相同。默认 256px 环境贴图下保持在 PMREM 的 20 个采样点以内。
  const rt = pmrem.fromScene(rig.scene, 0.04);
  rig.dispose();
  pmrem.dispose();
  byTheme.set(theme, rt);
  return rt.texture;
}

export function releaseStudioEnvironment(renderer: T.WebGLRenderer): void {
  const byTheme = studioEnvCache.get(renderer);
  if (!byTheme) return;
  for (const rt of byTheme.values()) {
    rt.dispose();
  }
  byTheme.clear();
  studioEnvCache.delete(renderer);
}

function getContactShadowTexture(theme: ThemeMode): T.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const cached = contactShadowTextureCache.get(theme);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(64, 64, 14, 64, 64, 62);
  if (theme === "basalt") {
    grad.addColorStop(0, "rgba(0, 0, 0, 0.56)");
    grad.addColorStop(0.58, "rgba(0, 0, 0, 0.24)");
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  } else {
    grad.addColorStop(0, "rgba(23, 33, 31, 0.20)");
    grad.addColorStop(0.58, "rgba(23, 33, 31, 0.07)");
    grad.addColorStop(1, "rgba(23, 33, 31, 0)");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const texture = new T.CanvasTexture(canvas);
  texture.needsUpdate = true;
  contactShadowTextureCache.set(theme, texture);
  return texture;
}

/** Globally cached shared textures (e.g. baked contact shadow maps) that `disposeThreeTree` must never dispose. */
export function getProtectedSharedTextures(): Iterable<T.Texture> {
  return contactShadowTextureCache.values();
}

export interface ContactShadowPlate {
  readonly mesh: T.Mesh<T.PlaneGeometry, T.MeshBasicMaterial>;
  updateTheme(theme: ThemeMode): void;
  dispose(): void;
}

/** Soft baked architectural contact shadow grounding hardware trays on paper/basalt surfaces. */
export function createContactShadowPlate(width: number, depth: number, theme: ThemeMode): ContactShadowPlate {
  const geometry = new T.PlaneGeometry(width, depth);
  const material = new T.MeshBasicMaterial({
    map: getContactShadowTexture(theme),
    transparent: true,
    opacity: 1,
    depthWrite: false,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -1;
  return {
    mesh,
    updateTheme(nextTheme: ThemeMode) {
      material.map = getContactShadowTexture(nextTheme);
      material.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
