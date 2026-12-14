import type * as T from "three";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { type GLTF, GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export interface DracoDecoderPaths {
  readonly js: string;
  readonly wasm: string;
}

export interface ConfiguredGLTFLoaderOptions {
  baseUrl?: string | undefined;
  manager?: T.LoadingManager | undefined;
}

export interface ConfiguredGLTFLoaderHandle {
  readonly loader: GLTFLoader;
  load(
    url: string,
    onLoad: (gltf: GLTF) => void,
    onProgress?: ((event: ProgressEvent) => void) | undefined,
    onError?: ((error: unknown) => void) | undefined,
  ): void;
  loadAsync(url: string, onProgress?: ((event: ProgressEvent) => void) | undefined): Promise<GLTF>;
  release(): void;
}

const IDLE_DRACO_WORKER_TTL_MS = 30_000;

let sharedDraco: DRACOLoader | null = null;
let sharedDracoKey = "";
let inFlightCount = 0;
let activeConsumers = 0;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function resolveDefaultBaseUrl(): string {
  const envBase = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL;
  return typeof envBase === "string" && envBase.length > 0 ? envBase : "./";
}

export function resolveDracoDecoderPaths(baseUrl?: string): DracoDecoderPaths {
  const raw = typeof baseUrl === "string" && baseUrl.length > 0 ? baseUrl : resolveDefaultBaseUrl();
  const normalized = raw.endsWith("/") ? raw : `${raw}/`;
  return {
    js: `${normalized}draco/draco_wasm_wrapper.js`,
    wasm: `${normalized}draco/draco_decoder.wasm`,
  };
}

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function computeWorkerLimit(): number {
  if (typeof navigator !== "undefined" && Number.isFinite(navigator.hardwareConcurrency)) {
    return Math.min(2, Math.max(1, navigator.hardwareConcurrency >> 1));
  }
  return 2;
}

function createResilientDracoLoader(paths: DracoDecoderPaths): DRACOLoader {
  // Pass { js, wasm } config object so DRACOLoader sets dep_js = null and never fetches draco_decoder.js.
  const draco = new DRACOLoader().setDecoderPath(paths).setWorkerLimit(computeWorkerLimit());
  const internal = draco as unknown as {
    decoderPending: Promise<void> | null;
    _initDecoder: () => Promise<void>;
  };
  if (typeof internal._initDecoder === "function") {
    const origInit = internal._initDecoder.bind(draco);
    internal._initDecoder = () => {
      const pending = origInit();
      const guarded = pending.catch((err) => {
        if (internal.decoderPending === pending || internal.decoderPending === guarded) {
          internal.decoderPending = null;
        }
        throw err;
      });
      internal.decoderPending = guarded;
      return guarded;
    };
  }
  return draco;
}

function ensureSharedDraco(baseUrl?: string): DRACOLoader {
  clearIdleTimer();
  const paths = resolveDracoDecoderPaths(baseUrl);
  const key = `${paths.js}|${paths.wasm}`;
  if (!sharedDraco || (sharedDracoKey !== key && inFlightCount === 0)) {
    sharedDraco?.dispose();
    sharedDraco = createResilientDracoLoader(paths);
    sharedDracoKey = key;
  }
  return sharedDraco;
}

function scheduleIdleDracoTrim(): void {
  if (inFlightCount > 0 || activeConsumers > 0 || !sharedDraco || idleTimer !== null) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (inFlightCount === 0 && activeConsumers === 0 && sharedDraco) {
      sharedDraco.dispose();
      sharedDraco = null;
      sharedDracoKey = "";
    }
  }, IDLE_DRACO_WORKER_TTL_MS);
}

/**
 * Warm up the shared Draco WASM decoder + worker ahead of a high-intent 3D route entry
 * (e.g. nav hover or WikiScene preload margin). Safe no-op in non-browser/SSR environments.
 */
export function preloadDracoDecoder(baseUrl?: string): void {
  if (typeof window === "undefined" || typeof Worker === "undefined") return;
  try {
    const draco = ensureSharedDraco(baseUrl) as DRACOLoader & {
      _initDecoder?: () => Promise<void>;
    };
    if (typeof draco._initDecoder === "function") {
      void draco._initDecoder().catch(() => {});
    } else {
      draco.preload();
    }
    scheduleIdleDracoTrim();
  } catch {
    // Ignore speculative preload failures; real loadAsync will surface actionable errors.
  }
}

/**
 * Create a GLTFLoader bound to the process-wide shared Draco decoder pool.
 * Callers must invoke `release()` on dispose so idle Draco workers can be reclaimed after 30s
 * without ever terminating workers needed by concurrent scenes.
 */
export function createConfiguredGLTFLoader(
  opts: ConfiguredGLTFLoaderOptions = {},
): ConfiguredGLTFLoaderHandle {
  activeConsumers += 1;
  let released = false;
  const loader = new GLTFLoader(opts.manager);
  loader.setDRACOLoader(ensureSharedDraco(opts.baseUrl));

  return {
    loader,
    load(url, onLoad, onProgress, onError) {
      inFlightCount += 1;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        inFlightCount = Math.max(0, inFlightCount - 1);
        scheduleIdleDracoTrim();
      };
      loader.setDRACOLoader(ensureSharedDraco(opts.baseUrl));
      loader.load(
        url,
        (gltf) => {
          done();
          onLoad(gltf);
        },
        onProgress,
        (err) => {
          done();
          onError?.(err);
        },
      );
    },
    async loadAsync(url, onProgress) {
      inFlightCount += 1;
      loader.setDRACOLoader(ensureSharedDraco(opts.baseUrl));
      try {
        return await loader.loadAsync(url, onProgress);
      } finally {
        inFlightCount = Math.max(0, inFlightCount - 1);
        scheduleIdleDracoTrim();
      }
    },
    release() {
      if (released) return;
      released = true;
      activeConsumers = Math.max(0, activeConsumers - 1);
      scheduleIdleDracoTrim();
    },
  };
}

/** Reset internal shared Draco state (unit test helper). */
export function resetSharedDracoLoaderForTest(): void {
  clearIdleTimer();
  sharedDraco?.dispose();
  sharedDraco = null;
  sharedDracoKey = "";
  inFlightCount = 0;
  activeConsumers = 0;
}
