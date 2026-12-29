import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { applyUnifiedToneMapping } from "../../three/stageCalibration";
import { scenePalette, subscribeSceneTheme } from "../scene-palette";
import {
  acquireStudioEnvironment,
  getProtectedSharedTextures,
  isProtectedPrototypeGeometry,
  releaseOwnedGlbSceneLease,
  releaseStudioEnvironment,
} from "./assetPool";
import { type GpuTier, isFusedOnDemand, probeGpuTier, recommendedDpr } from "./gpuFuse";

export type ScenePalette = ReturnType<typeof scenePalette>;
export type DualTone = readonly [porcelain: number, basalt: number];

export interface ManagedLightsConfig {
  hemi: { sky: DualTone; ground: DualTone; intensity: DualTone };
  key: { color: DualTone; intensity: DualTone; position: readonly [number, number, number] };
  rim?: { color: DualTone; intensity: DualTone; position: readonly [number, number, number] } | undefined;
}

export interface ManagedSceneRendererOptions {
  scene?: T.Scene | undefined;
  alpha?: boolean | undefined;
  antialias?: boolean | undefined;
  maxPixelRatio?: number | undefined;
  minHardwareDpr?: number | undefined;
  exposure?: DualTone | undefined;
  envIntensity?: DualTone | undefined;
  clearPaper?: boolean | undefined;
  syncHostBackground?: boolean | undefined;
  lights?: ManagedLightsConfig | undefined;
  observeTarget?: HTMLElement | undefined;
  onResize?: ((width: number, height: number) => void) | undefined;
  onThemeChange?: ((palette: ScenePalette) => void) | undefined;
}

export interface DisposeThreeTreeOptions {
  renderer?: T.WebGLRenderer | undefined;
  disposeTextures?: boolean | undefined;
  skipGeometries?: ReadonlySet<T.BufferGeometry> | undefined;
  skipTextures?: ReadonlySet<T.Texture> | undefined;
  skipObjects?: ReadonlySet<T.Object3D> | undefined;
  extraResources?: Iterable<{ dispose(): void }> | undefined;
}

export interface ManagedDisposeOptions {
  controls?: OrbitControls | undefined;
  disposeTree?: boolean | undefined;
  skipObjects?: ReadonlySet<T.Object3D> | undefined;
  extraResources?: Iterable<{ dispose(): void }> | undefined;
  removeCanvas?: boolean | undefined;
}

export interface ManagedSceneRenderer {
  readonly scene: T.Scene;
  readonly renderer: T.WebGLRenderer;
  readonly gpuTier: GpuTier;
  readonly fused: boolean;
  getPalette(): ScenePalette;
  isDisposed(): boolean;
  setGpuTier(tier: GpuTier): void;
  setResizeHandler(fn: (width: number, height: number) => void, target?: HTMLElement): void;
  syncSize(): void;
  onTheme(fn: (palette: ScenePalette) => void): () => void;
  dispose(options?: ManagedDisposeOptions): void;
}

const isTextureValue = (v: unknown): v is T.Texture =>
  !!v && typeof v === "object" && "isTexture" in v && !!(v as T.Texture).isTexture;

const orbitConnectedRoots = new WeakMap<OrbitControls, EventTarget>();

/**
 * Unbind Three.js r185 OrbitControls capture `keydown` (`_interceptControlDown`) and `keyup`
 * (`_interceptControlUp`, registered while Control is held) listeners from the original connected
 * root (`document`) and `ownerDocument`, even when React 19 detaches an inline/portal host first.
 */
export function unbindOrbitControlsDocumentListeners(
  controls: OrbitControls | undefined,
  explicitRoot?: EventTarget | null,
): void {
  if (!controls) return;
  const savedRoot = explicitRoot ?? orbitConnectedRoots.get(controls);
  const ownerDoc = controls.domElement?.ownerDocument;
  const orbitPriv = controls as OrbitControls & {
    _interceptControlDown?: EventListener;
    _interceptControlUp?: EventListener;
  };
  if (orbitPriv._interceptControlDown) {
    savedRoot?.removeEventListener("keydown", orbitPriv._interceptControlDown, { capture: true });
    ownerDoc?.removeEventListener("keydown", orbitPriv._interceptControlDown, { capture: true });
  }
  if (orbitPriv._interceptControlUp) {
    savedRoot?.removeEventListener("keyup", orbitPriv._interceptControlUp, { capture: true });
    ownerDoc?.removeEventListener("keyup", orbitPriv._interceptControlUp, { capture: true });
  }
  orbitConnectedRoots.delete(controls);
}

function disposeWebGLRenderer(renderer: T.WebGLRenderer): void {
  releaseStudioEnvironment(renderer);
  renderer.dispose();
  try {
    renderer.forceContextLoss();
  } catch {
    // Ignore environments where forceContextLoss is unavailable or already lost.
  }
}

/** Recursively dispose unique geometries, materials, owned textures, InstancedMeshes, and optional renderer. */
export function disposeThreeTree(
  root: T.Object3D | readonly T.Object3D[],
  options: DisposeThreeTreeOptions = {},
): void {
  const roots = Array.isArray(root) ? root : [root];
  const disposeTextures = options.disposeTextures !== false;
  const protectedTextures = new Set<T.Texture>(options.skipTextures);
  for (const tex of getProtectedSharedTextures()) protectedTextures.add(tex);
  const geometries = new Set<T.BufferGeometry>();
  const materials = new Set<T.Material>();
  const textures = new Set<T.Texture>();
  const instances = new Set<T.InstancedMesh>();
  const stack: T.Object3D[] = [];

  const leasedObjects = new Set<T.Object3D>();

  for (const item of roots) {
    if (item instanceof T.Scene) {
      if (isTextureValue(item.environment)) protectedTextures.add(item.environment);
      if (isTextureValue(item.background)) protectedTextures.add(item.background);
    }
    stack.push(item);
  }
  while (stack.length > 0) {
    const obj = stack.pop()!;
    if (options.skipObjects?.has(obj)) continue;
    leasedObjects.add(obj);
    for (const child of obj.children) stack.push(child);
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
        if (disposeTextures) {
          for (const val of Object.values(mat as unknown as Record<string, unknown>)) {
            if (isTextureValue(val)) textures.add(val);
          }
        }
      }
    }
  }
  for (const instance of instances) instance.dispose();
  for (const geo of geometries) {
    if (!options.skipGeometries?.has(geo) && !isProtectedPrototypeGeometry(geo)) geo.dispose();
  }
  for (const tex of textures) if (!protectedTextures.has(tex)) tex.dispose();
  for (const mat of materials) mat.dispose();
  if (options.extraResources) for (const res of options.extraResources) res.dispose();
  for (const leased of leasedObjects) releaseOwnedGlbSceneLease(leased);
  if (options.renderer) disposeWebGLRenderer(options.renderer);
}

/** Shared lifecycle base: WebGLRenderer + AgX + GPU tier DPR + Studio PMREM + lights + ResizeObserver + theme. */
export function createManagedSceneRenderer(
  host: HTMLElement,
  opts: ManagedSceneRendererOptions = {},
): ManagedSceneRenderer {
  const scene = opts.scene ?? new T.Scene();
  const renderer = new T.WebGLRenderer({ alpha: opts.alpha ?? true, antialias: opts.antialias ?? true });
  const gpuTier = probeGpuTier(renderer);
  const fused = isFusedOnDemand(gpuTier);
  let activeTier: GpuTier = gpuTier;
  const applyDprForTier = (tier: GpuTier) => {
    const tierDpr = recommendedDpr(tier);
    const floored =
      opts.minHardwareDpr !== undefined && tier === "L0" ? Math.max(tierDpr, opts.minHardwareDpr) : tierDpr;
    const cap = opts.maxPixelRatio !== undefined ? Math.min(floored, opts.maxPixelRatio) : floored;
    renderer.setPixelRatio(cap);
  };
  applyDprForTier(activeTier);
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.dataset.gpuTier = activeTier;

  const envIntensity: DualTone = opts.envIntensity ?? [0.36, 0.45];
  let hemi: T.HemisphereLight | undefined;
  let keyLight: T.DirectionalLight | undefined;
  let rimLight: T.DirectionalLight | undefined;
  if (opts.lights) {
    const cfg = opts.lights;
    hemi = new T.HemisphereLight(cfg.hemi.sky[0], cfg.hemi.ground[0], cfg.hemi.intensity[0]);
    keyLight = new T.DirectionalLight(cfg.key.color[0], cfg.key.intensity[0]);
    keyLight.position.set(...cfg.key.position);
    scene.add(hemi, keyLight);
    if (cfg.rim) {
      rimLight = new T.DirectionalLight(cfg.rim.color[0], cfg.rim.intensity[0]);
      rimLight.position.set(...cfg.rim.position);
      scene.add(rimLight);
    }
  }

  let palette = scenePalette(host);
  let disposed = false;
  let observeTarget: HTMLElement = opts.observeTarget ?? host;
  let resizeHandler = opts.onResize;
  let observer: ResizeObserver | null = null;
  let resizeRaf = 0;
  const themeListeners = new Set<(next: ScenePalette) => void>();
  if (opts.onThemeChange) themeListeners.add(opts.onThemeChange);

  const applyTheme = (next: ScenePalette) => {
    palette = next;
    const idx = palette.isBasalt ? 1 : 0;
    host.dataset.theme = palette.theme;
    if (opts.syncHostBackground) host.style.background = palette.paper;
    if (opts.clearPaper) {
      const paper = palette.paper || (palette.isBasalt ? "#0F1117" : "#F7F6F2");
      scene.background = new T.Color(paper);
      renderer.setClearColor(paper, 1);
    }
    applyUnifiedToneMapping(renderer, "wiki-scene", palette.theme, opts.exposure?.[idx]);
    if (opts.lights && hemi && keyLight) {
      const cfg = opts.lights;
      hemi.color.setHex(cfg.hemi.sky[idx]);
      hemi.groundColor.setHex(cfg.hemi.ground[idx]);
      hemi.intensity = cfg.hemi.intensity[idx];
      keyLight.color.setHex(cfg.key.color[idx]);
      keyLight.intensity = cfg.key.intensity[idx];
      if (cfg.rim && rimLight) {
        rimLight.color.setHex(cfg.rim.color[idx]);
        rimLight.intensity = cfg.rim.intensity[idx];
      }
    }
    // Pre-baked Studio PMREM is generated once per renderer+theme (~0 per-frame cost),
    // so retain scene.environment even under L2 fused software/integrated GPUs to avoid flat grey clay PBR.
    scene.environment = acquireStudioEnvironment(renderer, palette.theme);
    scene.environmentIntensity = envIntensity[idx];
  };
  applyTheme(palette);

  const syncSize = () => {
    if (disposed) return;
    resizeHandler?.(Math.max(1, observeTarget.clientWidth), Math.max(1, observeTarget.clientHeight));
  };
  const attachObserver = () => {
    observer?.disconnect();
    observer = null;
    if (!resizeHandler || typeof ResizeObserver === "undefined") return;
    observer = new ResizeObserver(() => {
      if (disposed) return;
      if (typeof requestAnimationFrame === "undefined") return syncSize();
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        syncSize();
      });
    });
    observer.observe(observeTarget);
  };
  if (resizeHandler) attachObserver();

  const unsubTheme = subscribeSceneTheme(() => {
    if (disposed) return;
    applyTheme(scenePalette(host));
    for (const listener of themeListeners) listener(palette);
  });

  return {
    scene,
    renderer,
    gpuTier,
    fused,
    getPalette: () => palette,
    isDisposed: () => disposed,
    setGpuTier(nextTier: GpuTier) {
      if (disposed || nextTier === activeTier) return;
      activeTier = nextTier;
      host.dataset.gpuTier = nextTier;
      applyDprForTier(nextTier);
      syncSize();
    },
    setResizeHandler(fn, target) {
      resizeHandler = fn;
      if (target) observeTarget = target;
      attachObserver();
    },
    syncSize,
    onTheme(fn) {
      themeListeners.add(fn);
      return () => {
        themeListeners.delete(fn);
      };
    },
    dispose(disposeOpts = {}) {
      if (disposed) return;
      disposed = true;
      if (resizeRaf && typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = 0;
      }
      unsubTheme();
      themeListeners.clear();
      observer?.disconnect();
      observer = null;
      disposeOpts.controls?.dispose();
      unbindOrbitControlsDocumentListeners(disposeOpts.controls);
      if (disposeOpts.disposeTree !== false) {
        disposeThreeTree(scene, {
          renderer,
          skipObjects: disposeOpts.skipObjects,
          extraResources: disposeOpts.extraResources,
        });
      } else {
        if (disposeOpts.extraResources) for (const res of disposeOpts.extraResources) res.dispose();
        disposeWebGLRenderer(renderer);
      }
      if (disposeOpts.removeCanvas !== false) renderer.domElement.remove();
      if (opts.syncHostBackground) host.style.removeProperty("background");
      delete host.dataset.theme;
    },
  };
}

export interface OrbitCameraOptions {
  frustum: readonly [halfW: number, halfH: number, far?: number];
  polar?: readonly [min: number, max: number] | undefined;
  azimuth?: readonly [min: number, max: number] | undefined;
  rotateSpeed?: number | undefined;
}

/** Construct a pan/zoom-locked OrthographicCamera + OrbitControls pair with angular bounds. */
export function createOrbitCamera(domElement: HTMLElement, opts: OrbitCameraOptions) {
  const [hw, hh, far = 100] = opts.frustum;
  const camera = new T.OrthographicCamera(-hw, hw, hh, -hh, 0.1, far);
  const controlsConnectedRoot = domElement.getRootNode();
  const controls = new OrbitControls(camera, domElement);
  orbitConnectedRoots.set(controls, controlsConnectedRoot);
  controls.enablePan = controls.enableZoom = false;
  if (opts.polar) [controls.minPolarAngle, controls.maxPolarAngle] = opts.polar;
  if (opts.azimuth) [controls.minAzimuthAngle, controls.maxAzimuthAngle] = opts.azimuth;
  if (opts.rotateSpeed !== undefined) controls.rotateSpeed = opts.rotateSpeed;
  return { camera, controls };
}

/** Update an orthographic camera frustum symmetrically from viewport dimensions and half-height. */
export function syncOrthoFrustum(
  camera: T.OrthographicCamera,
  width: number,
  height: number,
  halfHeight: number,
) {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const halfWidth = (halfHeight * safeWidth) / safeHeight;
  camera.top = halfHeight;
  camera.bottom = -halfHeight;
  camera.left = -halfWidth;
  camera.right = halfWidth;
  camera.updateProjectionMatrix();
}

/** Build a BoxGeometry with per-face grayscale vertex shading derived from face normals. */
export function createShadedBoxGeometry(
  width: number,
  height: number,
  depth: number,
  shade: (nx: number, ny: number, nz: number) => number,
): T.BoxGeometry {
  const geometry = new T.BoxGeometry(width, height, depth);
  const normal = geometry.getAttribute("normal");
  const colors = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i++) {
    const s = shade(normal.getX(i), normal.getY(i), normal.getZ(i));
    colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = s;
  }
  geometry.setAttribute("color", new T.BufferAttribute(colors, 3));
  return geometry;
}

export interface PointerPickTarget {
  object: T.Object3D;
  action: () => void;
}

const isVisibleInHierarchy = (obj: T.Object3D | null): boolean => {
  for (let p = obj; p; p = p.parent) if (!p.visible) return false;
  return true;
};

/** Bind click-vs-drag raycast picking and rAF-throttled hover cursor updates to a renderer canvas. */
export function bindPointerPick({
  domElement,
  camera,
  targets,
  isDisposed,
  idleCursor = "",
}: {
  domElement: HTMLElement;
  camera: T.Camera;
  targets: readonly PointerPickTarget[];
  isDisposed: () => boolean;
  idleCursor?: string | undefined;
}): () => void {
  const raycaster = new T.Raycaster();
  const pointer = new T.Vector2();
  let downAt: { x: number; y: number } | null = null;
  let hoverRaf = 0;
  let pendingMove: PointerEvent | null = null;

  const hitTarget = (event: PointerEvent): PointerPickTarget | undefined => {
    if (!targets.length) return undefined;
    const rect = domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return undefined;
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    let best: PointerPickTarget | undefined;
    let bestDist = Infinity;
    for (const entry of targets) {
      if (!isVisibleInHierarchy(entry.object)) continue;
      for (const hit of raycaster.intersectObject(entry.object, true)) {
        if (!(hit.object as T.Mesh).isMesh || !isVisibleInHierarchy(hit.object)) continue;
        if (hit.distance < bestDist) {
          bestDist = hit.distance;
          best = entry;
        }
      }
    }
    return best;
  };

  const onPointerDown = (e: PointerEvent) => {
    downAt = { x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!targets.length) return;
    if (e.buttons !== 0) {
      domElement.style.cursor = "grabbing";
      return;
    }
    pendingMove = e;
    if (hoverRaf) return;
    hoverRaf = requestAnimationFrame(() => {
      hoverRaf = 0;
      if (isDisposed() || !pendingMove) return;
      domElement.style.cursor = hitTarget(pendingMove) ? "pointer" : idleCursor;
      pendingMove = null;
    });
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!downAt) return;
    const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
    downAt = null;
    if (moved > 5) return;
    hitTarget(e)?.action();
  };

  domElement.addEventListener("pointerdown", onPointerDown);
  domElement.addEventListener("pointermove", onPointerMove);
  domElement.addEventListener("pointerup", onPointerUp);
  return () => {
    cancelAnimationFrame(hoverRaf);
    hoverRaf = 0;
    pendingMove = null;
    domElement.removeEventListener("pointerdown", onPointerDown);
    domElement.removeEventListener("pointermove", onPointerMove);
    domElement.removeEventListener("pointerup", onPointerUp);
  };
}
