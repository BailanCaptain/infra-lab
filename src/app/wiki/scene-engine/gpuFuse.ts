import type * as T from "three";

export type GpuTier = "L0" | "L1" | "L2" | "L3";

const SESSION_KEY = "infra-lab-gpu-tier";
const LEGACY_SESSION_KEY = "infer-lab-gpu-tier";
const SOFTWARE_RENDERER_RE = /swiftshader|llvmpipe|microsoft basic render|software|mesa offscreen|lavapipe/i;

/** 45fps ceiling (22.22ms/frame) over 12 consecutive slow frames triggers step-down fusion. */
export const SLOW_FRAME_THRESHOLD_MS = 22.22;
export const SLOW_FRAME_STREAK_LIMIT = 12;

let cachedProbeTier: GpuTier | null = null;

function readSessionTier(): GpuTier | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      window.sessionStorage.getItem(SESSION_KEY) ?? window.sessionStorage.getItem(LEGACY_SESSION_KEY);
    if (raw === "L0" || raw === "L1" || raw === "L2" || raw === "L3") return raw;
  } catch {
    // Ignore restricted sessionStorage environments.
  }
  return null;
}

export function persistGpuTier(tier: GpuTier): void {
  cachedProbeTier = tier;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(SESSION_KEY, tier);
  } catch {
    // Ignore storage quota or sandbox errors.
  }
}

function inspectGlRendererString(gl: WebGLRenderingContext | WebGL2RenderingContext | null): string {
  if (!gl) return "";
  try {
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    if (!info) return "";
    const raw = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    return typeof raw === "string" ? raw : "";
  } catch {
    return "";
  }
}

export function isSoftwareRendererString(rendererName: string): boolean {
  return SOFTWARE_RENDERER_RE.test(rendererName);
}

/**
 * Probe active GPU capability tier:
 * - L0: Hardware accelerated WebGL2/WebGPU (full DPR up to 2, studio IBL, smooth animation)
 * - L1: Balanced hardware (DPR <= 1.5, reduced overhead)
 * - L2: Software rasterizer / fused low-FPS (DPR = 1, no PMREM/heavy shading, on-demand 0 rAF)
 * - L3: WebGL unavailable / unrecoverable context loss (static / 2D fallback)
 */
export function probeGpuTier(renderer?: T.WebGLRenderer | null): GpuTier {
  const stored = readSessionTier();
  if (stored === "L2" || stored === "L3") {
    cachedProbeTier = stored;
    return stored;
  }
  if (renderer) {
    const gl = renderer.getContext();
    const rendererStr = inspectGlRendererString(gl);
    if (rendererStr && isSoftwareRendererString(rendererStr)) {
      persistGpuTier("L2");
      return "L2";
    }
    const tier: GpuTier = stored ?? cachedProbeTier ?? "L0";
    cachedProbeTier = tier;
    return tier;
  }
  if (cachedProbeTier) return cachedProbeTier;
  if (typeof document === "undefined") return "L0";

  let probeCanvas: HTMLCanvasElement | null = null;
  let hwGl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  let anyGl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  const releaseContext = (gl: WebGLRenderingContext | WebGL2RenderingContext | null) => {
    if (!gl) return;
    try {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // Ignore context loss errors in restricted or stubbed environments.
    }
  };

  try {
    probeCanvas = document.createElement("canvas");
    hwGl =
      probeCanvas.getContext("webgl2", { failIfMajorPerformanceCaveat: true }) ??
      probeCanvas.getContext("webgl", { failIfMajorPerformanceCaveat: true });
    if (!hwGl) {
      anyGl = probeCanvas.getContext("webgl2") ?? probeCanvas.getContext("webgl");
      if (!anyGl) {
        persistGpuTier("L3");
        return "L3";
      }
      persistGpuTier("L2");
      return "L2";
    }
    const name = inspectGlRendererString(hwGl);
    if (name && isSoftwareRendererString(name)) {
      persistGpuTier("L2");
      return "L2";
    }
    cachedProbeTier = "L0";
    return "L0";
  } catch {
    return "L2";
  } finally {
    releaseContext(hwGl);
    if (anyGl && anyGl !== hwGl) releaseContext(anyGl);
    if (probeCanvas) {
      probeCanvas.width = 0;
      probeCanvas.height = 0;
    }
  }
}

export function recommendedDpr(
  tier: GpuTier,
  devicePixelRatio = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
): number {
  if (tier === "L2" || tier === "L3") return 1;
  if (tier === "L1") return Math.min(devicePixelRatio, 1.5);
  return Math.min(devicePixelRatio, 2);
}

export function isFusedOnDemand(tier: GpuTier): boolean {
  return tier === "L2" || tier === "L3";
}

export interface FrameFuse {
  getTier(): GpuTier;
  recordFrame(durationMs: number): GpuTier;
  recordContextLoss(): GpuTier;
  resetStreak(): void;
}

/** Runtime EMA / streak circuit breaker stepping down L0 -> L1 -> L2 on sustained <45fps. */
export function createFrameFuse(initialTier: GpuTier, onFuse?: (nextTier: GpuTier) => void): FrameFuse {
  let tier: GpuTier = initialTier;
  let slowStreak = 0;
  let contextLosses = 0;

  const stepDown = (next: GpuTier) => {
    if (next === tier) return;
    tier = next;
    slowStreak = 0;
    if (tier === "L2" || tier === "L3") {
      persistGpuTier(tier);
    }
    onFuse?.(tier);
  };

  return {
    getTier: () => tier,
    resetStreak: () => {
      slowStreak = 0;
    },
    recordFrame: (durationMs: number) => {
      if (tier === "L2" || tier === "L3") return tier;
      if (durationMs > SLOW_FRAME_THRESHOLD_MS) {
        slowStreak += 1;
        if (slowStreak >= SLOW_FRAME_STREAK_LIMIT) {
          stepDown(tier === "L0" ? "L1" : "L2");
        }
      } else {
        slowStreak = Math.max(0, slowStreak - 1);
      }
      return tier;
    },
    recordContextLoss: () => {
      contextLosses += 1;
      if (contextLosses >= 2) {
        stepDown("L3");
      }
      return tier;
    },
  };
}
