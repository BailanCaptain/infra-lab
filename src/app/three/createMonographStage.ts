import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  createFrameFuse,
  type FrameFuse,
  type GpuTier,
  isFusedOnDemand,
  probeGpuTier,
  recommendedDpr,
} from "../wiki/scene-engine/gpuFuse";
import { applyUnifiedToneMapping, STAGE_EXPOSURE_TOKENS } from "./stageCalibration";

export type MonographTheme = "porcelain" | "basalt";
export type MonographStageProfile = "hardware" | "hardware-embedded" | "hardware-deploy" | "workbench";

export const MONOGRAPH_BG_HEX: Readonly<Record<MonographTheme, string>> = Object.freeze({
  porcelain: "#F7F6F2",
  basalt: "#0F1117",
});

export interface MonographLightingRig {
  readonly hemisphere: THREE.HemisphereLight;
  readonly key: THREE.DirectionalLight;
  readonly fill: THREE.DirectionalLight;
  readonly rim: THREE.DirectionalLight;
}

export interface MonographStageOptions {
  readonly canvas?: HTMLCanvasElement | undefined;
  readonly container?: HTMLElement | null | undefined;
  readonly prependCanvas?: boolean | undefined;
  readonly theme?: MonographTheme | undefined;
  readonly profile?: MonographStageProfile | undefined;
  readonly alpha?: boolean | undefined;
  readonly antialias?: boolean | undefined;
  readonly powerPreference?: WebGLPowerPreference | undefined;
  readonly fog?: { readonly near: number; readonly far: number } | false | undefined;
  readonly maxDpr?: number | undefined;
  readonly minDpr?: number | undefined;
  readonly pmremSigma?: number | undefined;
  readonly disablePmremOnLowTier?: boolean | undefined;
  readonly shadowMap?:
    | {
        readonly enabled?: boolean | undefined;
        readonly autoUpdate?: boolean | undefined;
        readonly type?: THREE.ShadowMapType | undefined;
        readonly mapSize?: number | undefined;
        readonly normalBias?: number | undefined;
        readonly bias?: number | undefined;
        readonly radius?: number | undefined;
      }
    | undefined;
  readonly onRender?: ((now: number, dtMs: number) => boolean | void) | undefined;
  readonly onResize?: ((width: number, height: number, dpr: number) => void) | undefined;
  readonly onPause?: (() => void) | undefined;
  readonly onContextLost?: ((event: Event) => void) | undefined;
  readonly onContextRestored?: (() => void) | undefined;
  readonly onTierChange?: ((tier: GpuTier) => void) | undefined;
}

export interface MonographStage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly lights: MonographLightingRig;
  readonly envTarget: THREE.WebGLRenderTarget | null;
  readonly frameFuse: FrameFuse;
  getTheme(): MonographTheme;
  setTheme(theme: MonographTheme): void;
  getProfile(): MonographStageProfile;
  setProfile(profile: MonographStageProfile): void;
  getTier(): GpuTier;
  getPixelRatio(): number;
  isVisible(): boolean;
  isDisposed(): boolean;
  isContextLost(): boolean;
  invalidate(updateShadows?: boolean): void;
  syncSize(): { readonly width: number; readonly height: number; readonly dpr: number };
  rebuildEnvironment(): THREE.WebGLRenderTarget | null;
  dispose(options?: { readonly forceContextLoss?: boolean }): void;
}

type MonographEnvKind = "room" | "studio-softbox";

interface CachedEnvironmentEntry {
  readonly target: THREE.WebGLRenderTarget;
  refCount: number;
}

const pmremCacheByRenderer = new WeakMap<
  THREE.WebGLRenderer,
  Map<MonographEnvKind, CachedEnvironmentEntry>
>();

function createStudioSoftboxScene(): THREE.Scene {
  const studio = new THREE.Scene();
  const enclosureGeo = new THREE.BoxGeometry(22, 16, 22);
  const enclosureMat = new THREE.MeshBasicMaterial({ color: 0xe6e4de, side: THREE.BackSide });
  studio.add(new THREE.Mesh(enclosureGeo, enclosureMat));

  // Dual overhead & lateral studio softboxes for crisp anodized basalt / ceramic rim highlights
  const keyPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(11, 7),
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
  );
  keyPanel.position.set(-4.5, 6.8, 5.5);
  keyPanel.lookAt(0, 0, 0);
  studio.add(keyPanel);

  const rimPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(12, 4.5),
    new THREE.MeshBasicMaterial({ color: 0xf0f5ff, side: THREE.DoubleSide }),
  );
  rimPanel.position.set(5.5, 4.8, -6.5);
  rimPanel.lookAt(0, 0, 0);
  studio.add(rimPanel);

  const fillPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(9, 4),
    new THREE.MeshBasicMaterial({ color: 0xf6f2ea, side: THREE.DoubleSide }),
  );
  fillPanel.position.set(6.5, 2.2, 4.5);
  fillPanel.lookAt(0, 0, 0);
  studio.add(fillPanel);

  const floorBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 18),
    new THREE.MeshBasicMaterial({ color: 0xd8d3c9, side: THREE.DoubleSide }),
  );
  floorBounce.rotation.x = -Math.PI / 2;
  floorBounce.position.y = -6.5;
  studio.add(floorBounce);

  return studio;
}

function disposeSimpleScene(scene: THREE.Scene): void {
  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) m?.dispose?.();
    }
  });
}

/**
 * Bake and ref-count a single PMREM per (WebGLRenderer, envKind).
 * Pairs DFG LUT cleanup with RenderTarget disposal so Three.js never leaks
 * retained renderer references after context loss or unmount.
 */
export function acquireMonographEnvironment(
  renderer: THREE.WebGLRenderer,
  sigma = 0.04,
  kind: MonographEnvKind = "room",
): { readonly target: THREE.WebGLRenderTarget; release(): void } {
  let byKind = pmremCacheByRenderer.get(renderer);
  if (!byKind) {
    byKind = new Map();
    pmremCacheByRenderer.set(renderer, byKind);
  }
  const cached = byKind.get(kind);
  if (cached) {
    cached.refCount += 1;
    let released = false;
    return {
      target: cached.target,
      release() {
        if (released) return;
        released = true;
        cached.refCount -= 1;
        if (cached.refCount <= 0) {
          byKind?.delete(kind);
          if (byKind?.size === 0) pmremCacheByRenderer.delete(renderer);
          cached.target.dispose();
        }
      },
    };
  }

  const room = kind === "studio-softbox" ? createStudioSoftboxScene() : new RoomEnvironment();
  let lookup: THREE.IUniform<THREE.Texture> | undefined;
  room.traverse((object) => {
    if (object instanceof THREE.Mesh && object.material instanceof THREE.MeshStandardMaterial) {
      object.material.onBeforeCompile = ({ uniforms }) => {
        lookup = uniforms.dfgLUT;
      };
    }
  });
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target: THREE.WebGLRenderTarget;
  try {
    target = pmrem.fromScene(room, sigma);
    const lut = lookup?.value;
    target.addEventListener("dispose", () => lut?.dispose());
  } finally {
    if (room instanceof RoomEnvironment) room.dispose();
    else disposeSimpleScene(room);
    pmrem.dispose();
  }

  const entry: CachedEnvironmentEntry = { target, refCount: 1 };
  byKind.set(kind, entry);
  let released = false;
  return {
    target,
    release() {
      if (released) return;
      released = true;
      entry.refCount -= 1;
      if (entry.refCount <= 0) {
        byKind?.delete(kind);
        if (byKind?.size === 0) pmremCacheByRenderer.delete(renderer);
        entry.target.dispose();
      }
    },
  };
}

interface ProfileLightingValues {
  readonly exposure: number;
  readonly envIntensity: number;
  readonly hemiSky: number | string;
  readonly hemiGround: number | string;
  readonly hemiIntensity: number;
  readonly keyColor: number | string;
  readonly keyIntensity: number;
  readonly keyPos: readonly [number, number, number];
  readonly fillColor: number | string;
  readonly fillIntensity: number;
  readonly fillPos: readonly [number, number, number];
  readonly rimColor: number | string;
  readonly rimIntensity: number;
  readonly rimPos: readonly [number, number, number];
}

export function resolveMonographLighting(
  profile: MonographStageProfile,
  theme: MonographTheme,
): ProfileLightingValues {
  const night = theme === "basalt";
  const exposure = STAGE_EXPOSURE_TOKENS[profile][theme];
  if (profile === "workbench") {
    return {
      exposure,
      envIntensity: night ? 0.68 : 0.53,
      hemiSky: night ? 0xeef3ff : 0xfffefa,
      hemiGround: night ? 0xbacbe7 : 0xe4ddd3,
      hemiIntensity: night ? 0.2 : 0.32,
      keyColor: night ? 0xeef3ff : 0xfff9f0,
      keyIntensity: night ? 1.18 : 1.12,
      keyPos: [-4.5, 8, 5.5],
      fillColor: night ? 0xbacbe7 : 0xf0f5ff,
      fillIntensity: night ? 0.52 : 0.42,
      fillPos: [5.5, 3.5, 4],
      rimColor: night ? 0xd5e3ff : 0xf7faff,
      rimIntensity: night ? 1.05 : 0.78,
      rimPos: [2.5, 5.5, -6.5],
    };
  }
  if (profile === "hardware-deploy") {
    return {
      exposure,
      envIntensity: night ? 0.72 : 0.48,
      hemiSky: night ? "#d8e3f5" : "#faf8f4",
      hemiGround: night ? "#161b26" : "#c8c2b8",
      hemiIntensity: night ? 0.72 : 1.15,
      keyColor: night ? "#eef4ff" : "#fffaf0",
      keyIntensity: night ? 2.05 : 2.15,
      keyPos: [-8.5, 22, 14],
      fillColor: night ? "#8ea4c9" : "#e6eef9",
      fillIntensity: night ? 0.64 : 0.68,
      fillPos: [12, 12, -8],
      rimColor: night ? "#c8dcff" : "#f7f3eb",
      rimIntensity: night ? 1.38 : 0.92,
      rimPos: [2, 9, -16],
    };
  }
  const embedded = profile === "hardware-embedded";
  return {
    exposure,
    envIntensity: night ? 0.54 : 0.38,
    hemiSky: embedded ? "#f0f5ff" : "#f8f6ef",
    hemiGround: "#858c96",
    hemiIntensity: embedded ? 0.9 : 1.78,
    keyColor: embedded ? "#fffdf6" : "#fff8eb",
    keyIntensity: embedded ? 2.08 : 2.75,
    keyPos: [-9, 24, 15],
    fillColor: "#dde7f5",
    fillIntensity: embedded ? 0.42 : 1.15,
    fillPos: [12, 15, -10],
    rimColor: embedded ? "#dae8ff" : "#f2e8dc",
    rimIntensity: embedded ? 1.25 : 0.7,
    rimPos: [0, 8, -18],
  };
}

export function applyMonographRigTheme(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  lights: MonographLightingRig,
  profile: MonographStageProfile,
  theme: MonographTheme,
  alpha: boolean,
): void {
  const cfg = resolveMonographLighting(profile, theme);
  const bgHex = MONOGRAPH_BG_HEX[theme];
  if (!alpha) {
    if (scene.background instanceof THREE.Color) scene.background.set(bgHex);
    else scene.background = new THREE.Color(bgHex);
  }
  if (scene.fog instanceof THREE.Fog) {
    scene.fog.color.set(bgHex);
  }
  applyUnifiedToneMapping(renderer, profile, theme);
  scene.environmentIntensity = cfg.envIntensity;

  lights.hemisphere.color.set(cfg.hemiSky);
  lights.hemisphere.groundColor.set(cfg.hemiGround);
  lights.hemisphere.intensity = cfg.hemiIntensity;
  lights.key.color.set(cfg.keyColor);
  lights.key.intensity = cfg.keyIntensity;
  lights.fill.color.set(cfg.fillColor);
  lights.fill.intensity = cfg.fillIntensity;
  lights.rim.color.set(cfg.rimColor);
  lights.rim.intensity = cfg.rimIntensity;
}

export function computeMonographPixelRatio(
  tier: GpuTier,
  opts: { readonly minDpr?: number; readonly maxDpr?: number; readonly devicePixelRatio?: number },
): number {
  const deviceDpr =
    opts.devicePixelRatio ?? (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const fused = recommendedDpr(tier, deviceDpr);
  const maxDpr = opts.maxDpr ?? 2;
  const clampedHigh = Math.min(fused, maxDpr);
  if (tier === "L2" || tier === "L3") return Math.min(1, maxDpr);
  const minDpr = opts.minDpr ?? 1;
  return Math.min(maxDpr, Math.max(minDpr, clampedHigh));
}

export function createMonographStage(options: MonographStageOptions = {}): MonographStage {
  let profile: MonographStageProfile = options.profile ?? "hardware";
  const alpha = Boolean(options.alpha);
  let theme: MonographTheme = options.theme === "basalt" ? "basalt" : "porcelain";

  const renderer = new THREE.WebGLRenderer({
    ...(options.canvas ? { canvas: options.canvas } : {}),
    antialias: options.antialias ?? true,
    alpha,
    ...(options.powerPreference ? { powerPreference: options.powerPreference } : {}),
  });

  if (options.container && options.prependCanvas && !options.canvas) {
    options.container.prepend(renderer.domElement);
  }

  renderer.shadowMap.enabled = Boolean(options.shadowMap?.enabled);
  renderer.shadowMap.autoUpdate = options.shadowMap?.autoUpdate ?? false;
  if (options.shadowMap?.type !== undefined) {
    renderer.shadowMap.type = options.shadowMap.type;
  }

  const scene = new THREE.Scene();
  const initBg = MONOGRAPH_BG_HEX[theme];
  scene.background = alpha ? null : new THREE.Color(initBg);
  if (options.fog) {
    scene.fog = new THREE.Fog(initBg, options.fog.near, options.fog.far);
  }

  const initLights = resolveMonographLighting(profile, theme);
  const hemisphere = new THREE.HemisphereLight(
    initLights.hemiSky,
    initLights.hemiGround,
    initLights.hemiIntensity,
  );
  const key = new THREE.DirectionalLight(initLights.keyColor, initLights.keyIntensity);
  key.position.set(...initLights.keyPos);
  key.castShadow = false;
  if (options.shadowMap?.mapSize) {
    key.shadow.mapSize.set(options.shadowMap.mapSize, options.shadowMap.mapSize);
  }
  if (options.shadowMap?.normalBias !== undefined) key.shadow.normalBias = options.shadowMap.normalBias;
  if (options.shadowMap?.bias !== undefined) key.shadow.bias = options.shadowMap.bias;
  if (options.shadowMap?.radius !== undefined) key.shadow.radius = options.shadowMap.radius;

  const fill = new THREE.DirectionalLight(initLights.fillColor, initLights.fillIntensity);
  fill.position.set(...initLights.fillPos);
  const rim = new THREE.DirectionalLight(initLights.rimColor, initLights.rimIntensity);
  rim.position.set(...initLights.rimPos);
  scene.add(hemisphere, key, fill, rim);
  const lights: MonographLightingRig = { hemisphere, key, fill, rim };

  applyMonographRigTheme(scene, renderer, lights, profile, theme, alpha);

  let disposed = false;
  let contextLost = false;
  let inViewport = true;
  let rafId = 0;
  let lastFrameTs = 0;
  let currentDpr = 1;
  let envHandle: { readonly target: THREE.WebGLRenderTarget; release(): void } | null = null;

  const initialTier = probeGpuTier(renderer);
  const frameFuse = createFrameFuse(initialTier, (nextTier) => {
    if (disposed) return;
    const dprOpts = {
      ...(options.minDpr !== undefined ? { minDpr: options.minDpr } : {}),
      ...(options.maxDpr !== undefined ? { maxDpr: options.maxDpr } : {}),
    };
    currentDpr = computeMonographPixelRatio(nextTier, dprOpts);
    renderer.setPixelRatio(currentDpr);
    if (options.disablePmremOnLowTier !== false && isFusedOnDemand(nextTier) && envHandle) {
      scene.environment = null;
      envHandle.release();
      envHandle = null;
    }
    options.onTierChange?.(nextTier);
  });

  const baseDprOpts = {
    ...(options.minDpr !== undefined ? { minDpr: options.minDpr } : {}),
    ...(options.maxDpr !== undefined ? { maxDpr: options.maxDpr } : {}),
  };
  currentDpr = computeMonographPixelRatio(frameFuse.getTier(), baseDprOpts);
  renderer.setPixelRatio(currentDpr);

  function envKindForProfile(p: MonographStageProfile): MonographEnvKind {
    return p === "hardware-deploy" ? "studio-softbox" : "room";
  }

  function rebuildEnvironment(): THREE.WebGLRenderTarget | null {
    if (envHandle) {
      scene.environment = null;
      envHandle.release();
      envHandle = null;
    }
    if (options.disablePmremOnLowTier !== false && isFusedOnDemand(frameFuse.getTier())) {
      scene.environment = null;
      return null;
    }
    envHandle = acquireMonographEnvironment(renderer, options.pmremSigma ?? 0.04, envKindForProfile(profile));
    scene.environment = envHandle.target.texture;
    return envHandle.target;
  }

  rebuildEnvironment();

  function cancelPendingFrame() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameTs = 0;
  }

  function tick(now: number) {
    rafId = 0;
    if (disposed || contextLost || !inViewport || (typeof document !== "undefined" && document.hidden)) {
      return;
    }
    const dtMs = lastFrameTs ? Math.min(100, Math.max(0, now - lastFrameTs)) : 0;
    lastFrameTs = now;
    const t0 = typeof performance !== "undefined" ? performance.now() : now;
    const keepGoing = options.onRender?.(now, dtMs);
    const frameDur = (typeof performance !== "undefined" ? performance.now() : now) - t0;
    if (Number.isFinite(frameDur) && frameDur > 0) {
      frameFuse.recordFrame(frameDur);
    }
    if (keepGoing) {
      invalidate(false);
    }
  }

  function invalidate(updateShadows = false) {
    if (disposed || contextLost) return;
    if (updateShadows) renderer.shadowMap.needsUpdate = true;
    const docHidden = typeof document !== "undefined" && document.hidden;
    if (!rafId && !docHidden && inViewport) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function syncSize() {
    const targetEl = options.container ?? renderer.domElement;
    const rect = targetEl.getBoundingClientRect();
    const width = Math.max(1, rect.width || targetEl.clientWidth || 1);
    const height = Math.max(1, rect.height || targetEl.clientHeight || 1);
    currentDpr = computeMonographPixelRatio(frameFuse.getTier(), baseDprOpts);
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(width, height, false);
    options.onResize?.(width, height, currentDpr);
    return { width, height, dpr: currentDpr };
  }

  const abort = new AbortController();
  const { signal } = abort;

  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.hidden) {
      cancelPendingFrame();
      options.onPause?.();
    } else {
      invalidate(false);
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange, { signal });
  }

  const onContextLost = (ev: Event) => {
    ev.preventDefault();
    contextLost = true;
    cancelPendingFrame();
    frameFuse.recordContextLoss();
    options.onContextLost?.(ev);
  };
  const onContextRestored = () => {
    if (disposed) return;
    contextLost = false;
    rebuildEnvironment();
    options.onContextRestored?.();
    invalidate(true);
  };
  renderer.domElement.addEventListener("webglcontextlost", onContextLost, { signal });
  renderer.domElement.addEventListener("webglcontextrestored", onContextRestored, { signal });

  let intersectionObserver: IntersectionObserver | null = null;
  const observeEl = options.container ?? renderer.domElement;
  if (typeof IntersectionObserver === "function" && observeEl) {
    intersectionObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        const nextVisible = entry.isIntersecting;
        if (nextVisible === inViewport) return;
        inViewport = nextVisible;
        if (!inViewport) {
          cancelPendingFrame();
          options.onPause?.();
        } else {
          invalidate(false);
        }
      },
      { threshold: 0 },
    );
    intersectionObserver.observe(observeEl);
  }

  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver === "function" && observeEl && options.onResize) {
    resizeObserver = new ResizeObserver(() => {
      if (!disposed) syncSize();
    });
    resizeObserver.observe(observeEl);
  }

  return {
    renderer,
    scene,
    lights,
    get envTarget() {
      return envHandle?.target ?? null;
    },
    frameFuse,
    getTheme: () => theme,
    setTheme(nextTheme: MonographTheme) {
      if (disposed) return;
      theme = nextTheme === "basalt" ? "basalt" : "porcelain";
      applyMonographRigTheme(scene, renderer, lights, profile, theme, alpha);
      invalidate(false);
    },
    getProfile: () => profile,
    setProfile(nextProfile: MonographStageProfile) {
      if (disposed || profile === nextProfile) return;
      const prevKind = envKindForProfile(profile);
      profile = nextProfile;
      const cfg = resolveMonographLighting(profile, theme);
      applyMonographRigTheme(scene, renderer, lights, profile, theme, alpha);
      lights.key.position.set(...cfg.keyPos);
      lights.fill.position.set(...cfg.fillPos);
      lights.rim.position.set(...cfg.rimPos);
      if (envKindForProfile(profile) !== prevKind) {
        rebuildEnvironment();
      }
      invalidate(true);
    },
    getTier: () => frameFuse.getTier(),
    getPixelRatio: () => currentDpr,
    isVisible: () => inViewport,
    isDisposed: () => disposed,
    isContextLost: () => contextLost,
    invalidate,
    syncSize,
    rebuildEnvironment,
    dispose(disposeOpts?: { readonly forceContextLoss?: boolean }) {
      if (disposed) return;
      disposed = true;
      abort.abort();
      cancelPendingFrame();
      intersectionObserver?.disconnect();
      intersectionObserver = null;
      resizeObserver?.disconnect();
      resizeObserver = null;
      scene.environment = null;
      envHandle?.release();
      envHandle = null;
      key.shadow.dispose();
      if (disposeOpts?.forceContextLoss !== false && !contextLost) {
        renderer.forceContextLoss?.();
      }
      renderer.dispose();
    },
  };
}
