import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { ThemeMode } from "../../../design/theme";

const glbPrototypeCache = new Map<string, Promise<T.Group>>();
const studioEnvCache = new WeakMap<T.WebGLRenderer, Map<ThemeMode, T.WebGLRenderTarget>>();
const contactShadowTextureCache = new Map<ThemeMode, T.CanvasTexture>();

/**
 * Load and cache a parsed GLB scene prototype in memory for the full session.
 * Concurrent requests for the same URL share one network fetch and one GLB parse.
 */
export function loadCachedGlbPrototype(url: string): Promise<T.Group> {
  const existing = glbPrototypeCache.get(url);
  if (existing) return existing;
  const pending = new GLTFLoader()
    .loadAsync(url)
    .then((gltf) => gltf.scene)
    .catch((err) => {
      glbPrototypeCache.delete(url);
      throw err;
    });
  glbPrototypeCache.set(url, pending);
  return pending;
}

/**
 * Clone a cached GLB prototype with caller-owned geometry and material clones so
 * callers can mutate
 * and dispose trees freely without corrupting the shared prototype cache.
 */
export async function loadOwnedGlbScene(url: string, signal?: AbortSignal): Promise<T.Group | null> {
  if (signal?.aborted) return null;
  const prototype = await loadCachedGlbPrototype(url);
  if (signal?.aborted) return null;
  const cloned = prototype.clone(true);
  const geoMap = new Map<T.BufferGeometry, T.BufferGeometry>();
  const matMap = new Map<T.Material, T.Material>();
  const texMap = new Map<T.Texture, T.Texture>();

  const cloneTex = (tex: T.Texture): T.Texture => {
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
    if (mesh.geometry) {
      let nextGeo = geoMap.get(mesh.geometry);
      if (!nextGeo) {
        nextGeo = mesh.geometry.clone();
        geoMap.set(mesh.geometry, nextGeo);
      }
      mesh.geometry = nextGeo;
    }
    if (mesh.material) {
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(cloneMat) : cloneMat(mesh.material);
    }
  });
  return cloned;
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
  const rt = pmrem.fromScene(rig.scene, 0.045);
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
