import { pageShortTitle } from "../../content/wiki/param-display";
import { PRIMARY_READING_STOP_IDS, PRIMARY_READING_STOP_SET } from "../../content/wiki/reading-paths";
import type { RegistryEntry, TocPartId, WikiGraphEdge } from "../../content/wiki/schema";
import type { TocPart } from "../../content/wiki/toc";

export const CONSTELLATION_W = 1680;
export const CONSTELLATION_H = 960;
export const CONSTELLATION_CX = 840;
export const CONSTELLATION_CY = 480;
/** Maximum distance for resting 40-stop spine trajectory arcs (prevents 750px straight cross-center chords). */
export const SPINE_40_TRAJECTORY_MAX_DIST = 380;
/** Bump whenever solver physics, sector wells, or tier sizing change to invalidate build-precomputed coords. */
export const CONSTELLATION_SOLVER_VERSION = 1;

export const DEFAULT_PARAM_HUB_IDS: ReadonlySet<string> = new Set([
  "core-cli-params",
  "ascend-env-and-serve",
  "kv-cache-memory-profiling",
  "acl-graph",
  "hccl-buffer",
  "ascend-config-system",
  "npugraph-ex",
  "cpu-binding",
]);

export interface PrecomputedConstellationCoords {
  readonly revision: string;
  readonly solverVersion: number;
  readonly pageIds: readonly string[];
  readonly coords: readonly number[];
  readonly edgeCount: number;
  readonly inputHash: string;
}

const PRIMARY_READING_STOP_INDEX: ReadonlyMap<string, number> = new Map(
  PRIMARY_READING_STOP_IDS.map((id, idx) => [id, idx]),
);

/**
 * Explicit zero-truncation semantic callsigns for every Spine-40 star (exact order of PRIMARY_READING_STOP_IDS).
 * Used by Spine40OrbitalStage and concise galaxy star labels — zero mid-word slicing, zero "...".
 */
export const SPINE_40_ORBITAL_LABELS: Readonly<Record<string, string>> = {
  // 第一幕 (4)
  "request-overview": "穿过模型全景",
  token: "Token 与分词",
  embedding: "Embedding 嵌入",
  "matmul-and-weights": "矩阵乘与权重",
  // 第二幕 (6)
  "attention-qkv": "Attention QKV",
  rope: "RoPE 旋转位置",
  gqa: "GQA",
  "mlp-residual-norm": "MLP 与残差",
  "layers-and-hidden": "多层隐藏态",
  moe: "MoE 稀疏专家",
  // 第三幕 (2)
  "lm-head": "lm_head",
  sampling: "Sampling 采样",
  // 第四幕 (4)
  prefill: "Prefill & Decode",
  "kv-cache": "KV Cache",
  "request-journey": "请求端到端",
  "streaming-output": "流式输出",
  // 第五幕 (6)
  "continuous-batching": "Continuous Batch",
  "paged-attention": "PagedAttention",
  "block-table": "Block Table",
  "chunked-prefill": "Chunked Prefill",
  "prefix-caching": "Prefix Caching",
  "vllm-scheduler": "V1 调度器",
  // 第六幕 (7)
  "hf-model-anatomy": "HF 目录配置",
  quantization: "低比特量化",
  "roofline-and-metrics": "Roofline 判读",
  "hardware-devices": "昇腾四族硬件",
  "memory-hierarchy-and-data-movement": "五级存储搬运",
  "ai-core": "AI Core",
  "ascend-flash-attention": "FlashAttention",
  // 第七幕 (6)
  "collective-communication": "集合通信",
  "tensor-parallel": "Tensor Parallel",
  "pipeline-parallel": "Pipeline Parallel",
  "data-parallel": "Data Parallel",
  "expert-parallel": "Expert Parallel",
  "pd-disaggregation": "PD 分离",
  // 第八幕 (5)
  "npu-worker-lifecycle": "NPUWorker 启动",
  "kv-cache-memory-profiling": "KV 显存预算",
  "ascend-env-and-serve": "环境与起服",
  "inference-benchmarking": "基准压测",
  "inference-troubleshooting": "推理排障入口",
};

export type ConstellationSectorId =
  | "act-1-model"
  | "act-2-inference"
  | "act-3-scale"
  | "act-4-production"
  | "pavilion-cases"
  | "pavilion-reference";

export type ConstellationStarTier = "super-hub" | "bridge" | "satellite";

export interface ConstellationSectorSpec {
  readonly id: ConstellationSectorId;
  readonly shortLabel: string;
  readonly chipLabel: string;
  readonly title: string;
  readonly partIds: readonly TocPartId[];
  /** Organic celestial gravity well center in 1280×760 galaxy coordinates. */
  readonly wellX: number;
  readonly wellY: number;
  /** Outward radial direction vector for placing quiet nebula watermark headers. */
  readonly labelDirX: number;
  readonly labelDirY: number;
  readonly colorVar: string;
}

/**
 * 6 balanced Constellation Systems framing a luminous astronomical core across 1680×960.
 * Wells sit ~18% closer inward than the perimeter so high-cross-degree hubs weave a spiral core.
 */
export const CONSTELLATION_SECTORS: readonly ConstellationSectorSpec[] = [
  {
    id: "act-1-model",
    shortLabel: "第一幕 · 穿过模型",
    chipLabel: "第一幕 · 模型",
    title: "第一幕 · 穿过模型",
    partIds: ["models"],
    wellX: 385,
    wellY: 295,
    labelDirX: -0.78,
    labelDirY: -0.62,
    colorVar: "var(--cosmos-s-model, var(--color-token))",
  },
  {
    id: "act-2-inference",
    shortLabel: "第二幕 · 推理机制与引擎",
    chipLabel: "第二幕 · 推理引擎",
    title: "第二幕 · 推理机制与引擎",
    partIds: ["inference", "execution"],
    wellX: 840,
    wellY: 255,
    labelDirX: 0.0,
    labelDirY: -1.0,
    colorVar: "var(--cosmos-s-infer, var(--color-kv))",
  },
  {
    id: "act-3-scale",
    shortLabel: "第三幕 · 昇腾硬件与并行",
    chipLabel: "第三幕 · 硬件并行",
    title: "第三幕 · 昇腾硬件与并行",
    partIds: ["hardware", "distributed", "disaggregation"],
    wellX: 1285,
    wellY: 295,
    labelDirX: 0.78,
    labelDirY: -0.62,
    colorVar: "var(--cosmos-s-scale, var(--color-weight))",
  },
  {
    id: "act-4-production",
    shortLabel: "第四幕 · 上线调优与排障",
    chipLabel: "第四幕 · 调优排障",
    title: "第四幕 · 上线调优与排障",
    partIds: ["onboarding", "performance"],
    wellX: 1260,
    wellY: 650,
    labelDirX: 0.45,
    labelDirY: 0.85,
    colorVar: "var(--cosmos-s-prod, var(--color-accent))",
  },
  {
    id: "pavilion-cases",
    shortLabel: "实战馆 · 旗舰全案",
    chipLabel: "实战馆 · 全案",
    title: "实战馆",
    partIds: ["cases", "rfork"],
    wellX: 840,
    wellY: 695,
    labelDirX: 0.0,
    labelDirY: 1.0,
    colorVar: "var(--cosmos-s-cases, var(--color-comm))",
  },
  {
    id: "pavilion-reference",
    shortLabel: "参数与参考馆",
    chipLabel: "参数参考馆",
    title: "参数与参考馆",
    partIds: ["params", "references"],
    wellX: 405,
    wellY: 650,
    labelDirX: -0.78,
    labelDirY: 0.62,
    colorVar: "var(--cosmos-s-ref, var(--color-ink-muted))",
  },
] as const;

export interface ConstellationNebulaCluster {
  readonly spec: ConstellationSectorSpec;
  readonly count: number;
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly labelX: number;
  readonly labelY: number;
  readonly labelAnchor: "start" | "middle" | "end";
}

export interface ConstellationNode {
  readonly id: string;
  readonly title: string;
  readonly shortLabel: string;
  readonly summary: string;
  readonly pageType: RegistryEntry["type"];
  readonly isReferenceArchive: boolean;
  readonly sectorId: ConstellationSectorId;
  readonly sectorLabel: string;
  readonly colorVar: string;
  readonly isCore: boolean;
  readonly isParam: boolean;
  readonly tier: ConstellationStarTier;
  readonly degree: number;
  readonly crossSectorDegree: number;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

export interface ConstellationEdge {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly kind: WikiGraphEdge["kind"];
  readonly note: string;
  readonly sameSector: boolean;
  readonly path: string;
}

export interface FieldDustStar {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly opacity: number;
}

export interface ConstellationLayout {
  readonly nodes: readonly ConstellationNode[];
  readonly nodesById: ReadonlyMap<string, ConstellationNode>;
  readonly edges: readonly ConstellationEdge[];
  /** Sparse primary causal constellation skeleton (~85–110 edges) — zero 1,012-edge hairball. */
  readonly ambientPath: string;
  readonly skeletonEdgeIndices: readonly number[];
  /** Luminous Core-26 Main-Sequence Orbital Trajectory (#01 -> ... -> #26). */
  readonly coreTrajectoryPath: string;
  readonly sectors: readonly ConstellationNebulaCluster[];
  /** True when coordinates came from the build-precomputed table without running the live force solver. */
  readonly usedPrecomputed: boolean;
  /** Deterministic input fingerprint matching `computeConstellationInputHash` (includes TOC order & tiers). */
  readonly inputHash: string;
}

export interface SpotlightNeighborhood {
  readonly activeId: string;
  readonly upstreamIds: ReadonlySet<string>;
  readonly downstreamIds: ReadonlySet<string>;
  readonly conflictIds: ReadonlySet<string>;
  readonly neighborIds: ReadonlySet<string>;
  readonly activeEdges: ReadonlyArray<{
    readonly edge: ConstellationEdge;
    readonly role: "upstream" | "downstream" | "conflict";
  }>;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const PAD_X = 78;
const PAD_Y = 74;
const SIM_STEPS = 120;
const MIN_NODE_GAP_FLOOR = 16.5;

/** Deterministic FNV-1a hash mapped to [0, 1). Zero Math.random() anywhere. */
function hashUnit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * Deterministic 64-bit (dual 32-bit FNV-1a) fingerprint over solver inputs so build-precomputed
 * coordinates are applied if and only if pages, sector ordering, edges, and param hubs match 100%.
 */
export function computeConstellationInputHash(
  pageIds: readonly string[],
  sectorIds: readonly string[],
  dedupEdgeKeys: readonly string[],
  paramHubIds: ReadonlySet<string>,
  nodeSignatures?: readonly string[],
): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const feed = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619);
      h2 = Math.imul(h2 ^ (c + ((i & 7) << 3)), 2246822519);
    }
    h1 = Math.imul(h1 ^ 0x1f, 16777619);
    h2 = Math.imul(h2 ^ 0x1f, 2246822519);
  };
  feed(`v${CONSTELLATION_SOLVER_VERSION}`);
  for (let i = 0; i < pageIds.length; i++) {
    const sig = nodeSignatures?.[i];
    feed(sig ? `${pageIds[i]}:${sectorIds[i]}:${sig}` : `${pageIds[i]}:${sectorIds[i]}`);
  }
  feed("|edges|");
  for (let i = 0; i < dedupEdgeKeys.length; i++) {
    feed(dedupEdgeKeys[i]!);
  }
  feed("|hubs|");
  for (const id of [...paramHubIds].sort()) {
    feed(id);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

/** Deterministic faint magnitude-6 field dust pinpricks across the 1680×960 planetarium dome. */
export const FIELD_DUST_STARS: readonly FieldDustStar[] = Array.from({ length: 96 }, (_, i) => {
  const x = Number((28 + hashUnit(`dust:x:${i}`) * (CONSTELLATION_W - 56)).toFixed(1));
  const y = Number((24 + hashUnit(`dust:y:${i}`) * (CONSTELLATION_H - 48)).toFixed(1));
  const r = Number((0.65 + hashUnit(`dust:r:${i}`) * 0.95).toFixed(2));
  const opacity = Number((0.14 + hashUnit(`dust:o:${i}`) * 0.28).toFixed(2));
  return { x, y, r, opacity };
});

/**
 * Identifies fine-grained parameter dictionary leaves and archive/source/PR reference entries
 * (`pavilion-reference`, 47 entries in the 202-page corpus) that are hidden by default in Tab 1
 * to keep the primary mechanism constellation legible, while remaining one-click toggleable.
 */
export function isReferenceArchiveEntry(entry: Pick<RegistryEntry, "id" | "type">): boolean {
  if (PRIMARY_READING_STOP_SET.has(entry.id)) return false;
  return entry.type === "param" || entry.type === "source" || entry.type === "pr";
}

/**
 * Clean semantic star label with ZERO mid-word ellipsis truncation (`…` / `...`).
 * Uses `pageShortTitle` directly; for dot-qualified parameter names takes the clean leaf identifier.
 */
export function formatStarLabel(entry: RegistryEntry): string {
  const orbitalCallsign = SPINE_40_ORBITAL_LABELS[entry.id];
  if (orbitalCallsign) return orbitalCallsign;
  const short = pageShortTitle(entry).trim();
  if (entry.type === "param") {
    const dotIdx = short.lastIndexOf(".");
    if (dotIdx > 0 && dotIdx < short.length - 2) {
      return short.slice(dotIdx + 1).trim();
    }
    return short;
  }
  const stripped = short.replace(/^(?:问答记录|PR 记录|来源记录|源码导读)[：:]\s*/, "").trim();
  return stripped.length > 0 ? stripped : short;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Shared quadratic Bézier filament curve builder used by both static galaxy edges
 * and live elastic node-dragging filaments.
 * Gently bows perpendicular to the chord with subtle galaxy-center bias, never looping.
 */
export function computeFilamentPath(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  options?: { readonly trimStart?: number; readonly trimEnd?: number; readonly curvature?: number },
): string {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.sqrt(dx * dx + dy * dy) || 1;
  const invDist = 1 / dist;
  const ux = dx * invDist;
  const uy = dy * invDist;

  const trimStart = Math.min(options?.trimStart ?? 0, dist * 0.35);
  const trimEnd = Math.min(options?.trimEnd ?? 0, dist * 0.35);
  const sx = x0 + ux * trimStart;
  const sy = y0 + uy * trimStart;
  const ex = x1 - ux * trimEnd;
  const ey = y1 - uy * trimEnd;

  const mx = (sx + ex) * 0.5;
  const my = (sy + ey) * 0.5;

  // Subtle organic arc perpendicular to chord + gentle pull toward galaxy core for long cross-nebula bridges
  const nx = -uy;
  const ny = ux;
  const toCenterDot = (CONSTELLATION_CX - mx) * nx + (CONSTELLATION_CY - my) * ny;
  const sign = toCenterDot >= 0 ? 1 : -1;
  const bend = Math.min(44, dist * (options?.curvature ?? 0.125)) * sign;
  const cx = mx + nx * bend;
  const cy = my + ny * bend;

  return `M${round1(sx)},${round1(sy)} Q${round1(cx)},${round1(cy)} ${round1(ex)},${round1(ey)}`;
}

function clamp(min: number, max: number, v: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeStarRadiusAndTier(params: {
  isCore: boolean;
  isSectorAlpha: boolean;
  isParamHub: boolean;
  isSatelliteType: boolean;
  degree: number;
}): { readonly tier: ConstellationStarTier; readonly r: number } {
  const { isCore, isSectorAlpha, isParamHub, isSatelliteType, degree } = params;
  // Mag-1 Core-26 & Per-Sector Top-3 Alpha Anchor Stars (r = 6.5..9.0px)
  if (isCore || isSectorAlpha) {
    const base = isCore ? 6.2 : 6.0;
    const r = clamp(6.5, isCore ? 9.0 : 8.4, base + Math.sqrt(Math.max(1, degree)) * 0.5);
    return { tier: "super-hub", r: Number(r.toFixed(1)) };
  }
  // Mag-2 Mechanism Stars (concept / feature / guide / case / param hubs, r = 3.6..5.4px)
  if (!isSatelliteType || isParamHub) {
    const r = clamp(3.6, 5.4, 3.45 + Math.sqrt(Math.max(0, degree)) * 0.42);
    return { tier: "bridge", r: Number(r.toFixed(1)) };
  }
  // Mag-3 Parameter leaves & reference/source/PR satellites (r = 1.9..2.5px)
  const r = clamp(1.9, 2.5, 1.9 + Math.min(0.6, Math.sqrt(Math.max(0, degree)) * 0.16));
  return { tier: "satellite", r: Number(r.toFixed(1)) };
}

interface LayoutCacheEntry {
  readonly pages: readonly RegistryEntry[];
  readonly toc: readonly TocPart<RegistryEntry>[];
  readonly edges: readonly WikiGraphEdge[];
  readonly paramHubIds: ReadonlySet<string>;
  readonly layout: ConstellationLayout;
}

const layoutCache: LayoutCacheEntry[] = [];
const MAX_LAYOUT_CACHE = 4;

const GRID_COLS = 7; // ceil(1680 / 256)
const GRID_ROWS = 4; // ceil(960 / 256)
const GRID_CELLS = GRID_COLS * GRID_ROWS;
const GRID_FWD_NEIGHBORS: readonly Int32Array[] = Array.from({ length: GRID_CELLS }, (_, c) => {
  const cy = (c / GRID_COLS) | 0;
  const cx = c % GRID_COLS;
  const list: number[] = [];
  if (cx + 1 < GRID_COLS) list.push(c + 1);
  if (cy + 1 < GRID_ROWS) {
    if (cx > 0) list.push(c + GRID_COLS - 1);
    list.push(c + GRID_COLS);
    if (cx + 1 < GRID_COLS) list.push(c + GRID_COLS + 1);
  }
  return new Int32Array(list);
});

function solveConstellationForces(
  n: number,
  px: Float64Array,
  py: Float64Array,
  vx: Float64Array,
  vy: Float64Array,
  fx: Float64Array,
  fy: Float64Array,
  radiusArr: Float64Array,
  sectorCodeArr: Uint8Array,
  isCoreArr: Uint8Array,
  wellXArr: Float64Array,
  wellYArr: Float64Array,
  wellGravityArr: Float64Array,
  edgeCount: number,
  edgeU: Int32Array,
  edgeV: Int32Array,
  edgeK: Float64Array,
  edgeRest: Float64Array,
): void {
  const cellHead = new Int32Array(GRID_CELLS);
  const cellNext = new Int32Array(n);

  for (let step = 0; step < SIM_STEPS; step++) {
    const progress = step / SIM_STEPS;
    const temp = 1 - progress;
    const alpha = 0.08 + 0.92 * temp * temp;
    const maxStepDisp = 5 + 24 * alpha;

    fx.fill(0);
    fy.fill(0);

    // 1. Exact 256×256 spatial grid for Coulomb repulsion (cell size 256 > max cutoff 250 -> zero missed pairs)
    cellHead.fill(-1);
    for (let i = n - 1; i >= 0; i--) {
      const cx = (px[i]! | 0) >> 8;
      const cy = (py[i]! | 0) >> 8;
      const c =
        (cy < 0 ? 0 : cy >= GRID_ROWS ? GRID_ROWS - 1 : cy) * GRID_COLS +
        (cx < 0 ? 0 : cx >= GRID_COLS ? GRID_COLS - 1 : cx);
      cellNext[i] = cellHead[c]!;
      cellHead[c] = i;
    }

    for (let c = 0; c < GRID_CELLS; c++) {
      const headA = cellHead[c]!;
      if (headA < 0) continue;
      const nbrs = GRID_FWD_NEIGHBORS[c]!;
      for (let i = headA; i >= 0; i = cellNext[i]!) {
        const xi = px[i]!;
        const yi = py[i]!;
        const ri = radiusArr[i]!;
        const secI = sectorCodeArr[i]!;
        const coreI = isCoreArr[i]!;
        let fxi = fx[i]!;
        let fyi = fy[i]!;

        // Same-cell pairs (strictly ascending index order)
        for (let j = cellNext[i]!; j >= 0; j = cellNext[j]!) {
          let dx = px[j]! - xi;
          if (dx > 250 || dx < -250) continue;
          let dy = py[j]! - yi;
          if (dy > 250 || dy < -250) continue;
          const sameSec = secI === sectorCodeArr[j]!;
          if (!sameSec && (dx > 225 || dx < -225 || dy > 225 || dy < -225)) continue;
          let d2 = dx * dx + dy * dy;
          if (d2 > (sameSec ? 62500 : 50625)) continue;
          if (d2 < 0.01) {
            dx = (i % 2 === 0 ? 1 : -1) * 0.5;
            dy = (j % 2 === 0 ? 1 : -1) * 0.5;
            d2 = dx * dx + dy * dy;
          }
          const d = Math.sqrt(d2);
          let force = (sameSec ? 1680 : 2550) / (d2 > 110 ? d2 : 110);
          if (d2 < 2304) {
            const minSep =
              coreI && isCoreArr[j]!
                ? Math.max(46, ri + radiusArr[j]! + 26)
                : coreI || isCoreArr[j]!
                  ? Math.max(30, ri + radiusArr[j]! + 15)
                  : Math.max(21, ri + radiusArr[j]! + 11.5);
            if (d < minSep) force += (minSep - d) * 0.78;
          }
          const fScale = force / d;
          const fvx = dx * fScale;
          const fvy = dy * fScale;
          fxi -= fvx;
          fyi -= fvy;
          fx[j] = fx[j]! + fvx;
          fy[j] = fy[j]! + fvy;
        }

        // 4 forward neighbor cells (every cross-cell pair visited strictly once)
        for (let k = 0; k < nbrs.length; k++) {
          for (let j = cellHead[nbrs[k]!]!; j >= 0; j = cellNext[j]!) {
            let dx = px[j]! - xi;
            if (dx > 250 || dx < -250) continue;
            let dy = py[j]! - yi;
            if (dy > 250 || dy < -250) continue;
            const sameSec = secI === sectorCodeArr[j]!;
            if (!sameSec && (dx > 225 || dx < -225 || dy > 225 || dy < -225)) continue;
            let d2 = dx * dx + dy * dy;
            if (d2 > (sameSec ? 62500 : 50625)) continue;
            if (d2 < 0.01) {
              const lo = i < j ? i : j;
              const hi = i < j ? j : i;
              const sgn = i < j ? 1 : -1;
              dx = (lo % 2 === 0 ? sgn : -sgn) * 0.5;
              dy = (hi % 2 === 0 ? sgn : -sgn) * 0.5;
              d2 = dx * dx + dy * dy;
            }
            const d = Math.sqrt(d2);
            let force = (sameSec ? 1680 : 2550) / (d2 > 110 ? d2 : 110);
            if (d2 < 2304) {
              const minSep =
                coreI && isCoreArr[j]!
                  ? Math.max(46, ri + radiusArr[j]! + 26)
                  : coreI || isCoreArr[j]!
                    ? Math.max(30, ri + radiusArr[j]! + 15)
                    : Math.max(21, ri + radiusArr[j]! + 11.5);
              if (d < minSep) force += (minSep - d) * 0.78;
            }
            const fScale = force / d;
            const fvx = dx * fScale;
            const fvy = dy * fScale;
            fxi -= fvx;
            fyi -= fvy;
            fx[j] = fx[j]! + fvx;
            fy[j] = fy[j]! + fvy;
          }
        }

        fx[i] = fxi;
        fy[i] = fyi;
      }
    }

    // 2. Hooke spring attraction along real causal WikiGraphEdges
    for (let e = 0; e < edgeCount; e++) {
      const u = edgeU[e]!;
      const v = edgeV[e]!;
      const dx = px[v]! - px[u]!;
      const dy = py[v]! - py[u]!;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const fScale = ((d - edgeRest[e]!) * edgeK[e]!) / d;
      const fvx = dx * fScale;
      const fvy = dy * fScale;
      fx[u] = fx[u]! + fvx;
      fy[u] = fy[u]! + fvy;
      fx[v] = fx[v]! - fvx;
      fy[v] = fy[v]! - fvy;
    }

    // 3. Dedicated Constellation Gravity Wells (zero central clumping — 6 distinct luminous systems)
    const maxStepDisp2 = maxStepDisp * maxStepDisp;
    const minX = PAD_X;
    const maxX = CONSTELLATION_W - PAD_X;
    const minY = PAD_Y;
    const maxY = CONSTELLATION_H - PAD_Y;
    for (let i = 0; i < n; i++) {
      const wellGravity = wellGravityArr[i]!;
      const nfx = fx[i]! + (wellXArr[i]! - px[i]!) * wellGravity;
      const nfy = fy[i]! + (wellYArr[i]! - py[i]!) * wellGravity * 1.16;

      // Integrate velocity with damping + annealing clamp
      const nvx = (vx[i]! + nfx * alpha) * 0.78;
      const nvy = (vy[i]! + nfy * alpha) * 0.78;
      const speed2 = nvx * nvx + nvy * nvy;
      let vxi = nvx;
      let vyi = nvy;
      if (speed2 > maxStepDisp2) {
        const scale = maxStepDisp / Math.sqrt(speed2);
        vxi = nvx * scale;
        vyi = nvy * scale;
      }
      vx[i] = vxi;
      vy[i] = vyi;

      const nx = px[i]! + vxi;
      const ny = py[i]! + vyi;
      px[i] = nx < minX ? minX : nx > maxX ? maxX : nx;
      py[i] = ny < minY ? minY : ny > maxY ? maxY : ny;
    }
  }
}

export interface BuildConstellationLayoutOptions {
  readonly precomputed?: PrecomputedConstellationCoords | null | undefined;
  readonly bypassPrecomputed?: boolean | undefined;
}

/**
 * Deterministically solves a multi-body force-directed Semantic Knowledge Galaxy
 * (Coulomb node-node repulsion + Hooke causal edge springs + 6 organic Nebula gravity wells +
 * simulated annealing damping + exact minimum-separation polish) in < 25ms, 100% deterministic.
 * When a matching build-precomputed coordinate table is supplied, skips the 120-step force solver
 * and 24-pass overlap polish completely while preserving bit-exact node coordinates.
 */
export function buildConstellationLayout(
  pages: readonly RegistryEntry[],
  toc: readonly TocPart<RegistryEntry>[],
  edges: readonly WikiGraphEdge[],
  paramHubIds: ReadonlySet<string>,
  options?: BuildConstellationLayoutOptions,
): ConstellationLayout {
  if (!options?.bypassPrecomputed) {
    for (const cached of layoutCache) {
      if (
        cached.pages === pages &&
        cached.toc === toc &&
        cached.edges === edges &&
        cached.paramHubIds === paramHubIds
      ) {
        return cached.layout;
      }
    }
  }

  const partToSector = new Map<TocPartId, ConstellationSectorSpec>();
  for (const spec of CONSTELLATION_SECTORS) {
    for (const partId of spec.partIds) partToSector.set(partId, spec);
  }

  const pageSector = new Map<string, ConstellationSectorSpec>();
  const pageOrder = new Map<string, number>();
  let orderSeq = 0;
  for (const part of toc) {
    const spec = partToSector.get(part.id) ?? CONSTELLATION_SECTORS[5]!;
    for (const section of part.sections) {
      for (const p of section.pages) {
        if (!pageSector.has(p.id)) {
          pageSector.set(p.id, spec);
          pageOrder.set(p.id, orderSeq++);
        }
      }
    }
  }

  const n = pages.length;
  const resolvedSpecs: ConstellationSectorSpec[] = new Array(n);
  const idToIndex = new Map<string, number>();
  const sectorIndices = new Map<ConstellationSectorId, number[]>();
  for (const spec of CONSTELLATION_SECTORS) sectorIndices.set(spec.id, []);

  for (let i = 0; i < n; i++) {
    const p = pages[i]!;
    idToIndex.set(p.id, i);
    const spec =
      pageSector.get(p.id) ??
      (p.type === "param" || p.type === "source" || p.type === "pr"
        ? CONSTELLATION_SECTORS[5]!
        : CONSTELLATION_SECTORS[1]!);
    resolvedSpecs[i] = spec;
    sectorIndices.get(spec.id)!.push(i);
  }

  // Deduplicate real causal edges and compute total + cross-sector degrees
  const degreeArr = new Int32Array(n);
  const crossDegreeArr = new Int32Array(n);
  const seenEdgeKeys = new Set<string>();
  const dedupEdges: Array<{
    readonly u: number;
    readonly v: number;
    readonly key: string;
    readonly kind: WikiGraphEdge["kind"];
    readonly note: string;
    readonly sameSector: boolean;
  }> = [];

  for (const e of edges) {
    const u = idToIndex.get(e.from);
    const v = idToIndex.get(e.to);
    if (u === undefined || v === undefined || u === v) continue;
    const isSym = e.kind === "conflicts-with" || e.kind === "alternative-to";
    const key = isSym
      ? `${e.kind}:${e.from < e.to ? `${e.from}|${e.to}` : `${e.to}|${e.from}`}`
      : `${e.kind}:${e.from}->${e.to}`;
    if (seenEdgeKeys.has(key)) continue;
    seenEdgeKeys.add(key);

    const sameSector = resolvedSpecs[u]!.id === resolvedSpecs[v]!.id;
    degreeArr[u] = degreeArr[u]! + 1;
    degreeArr[v] = degreeArr[v]! + 1;
    if (!sameSector) {
      crossDegreeArr[u] = crossDegreeArr[u]! + 1;
      crossDegreeArr[v] = crossDegreeArr[v]! + 1;
    }
    dedupEdges.push({ u, v, key, kind: e.kind, note: e.note, sameSector });
  }

  const isCoreArr = new Uint8Array(n);
  const isParamArr = new Uint8Array(n);
  const radiusArr = new Float64Array(n);
  const tierArr: ConstellationStarTier[] = new Array(n);
  const sectorCodeArr = new Uint8Array(n);
  const wellXArr = new Float64Array(n);
  const wellYArr = new Float64Array(n);

  const sectorCodeMap = new Map<ConstellationSectorId, number>(
    CONSTELLATION_SECTORS.map((s, idx) => [s.id, idx]),
  );

  // Promote top-3 highest-degree hubs in EVERY sector (including 实战馆 & 参数与参考馆) to Mag-1 Alpha Anchor Stars
  const sectorAlphaIndices = new Set<number>();
  for (const spec of CONSTELLATION_SECTORS) {
    const idxs = [...(sectorIndices.get(spec.id) ?? [])];
    idxs.sort((a, b) => {
      const pa = pages[a]!;
      const pb = pages[b]!;
      const aPrimary = pa.type === "source" || pa.type === "pr" || pa.origin === "chat" ? 0 : 1;
      const bPrimary = pb.type === "source" || pb.type === "pr" || pb.origin === "chat" ? 0 : 1;
      if (aPrimary !== bPrimary) return bPrimary - aPrimary;
      if (degreeArr[a] !== degreeArr[b]) return degreeArr[b]! - degreeArr[a]!;
      return (pageOrder.get(pa.id) ?? 9999) - (pageOrder.get(pb.id) ?? 9999);
    });
    for (const idx of idxs.slice(0, 3)) {
      sectorAlphaIndices.add(idx);
    }
  }

  for (let i = 0; i < n; i++) {
    const p = pages[i]!;
    const spec = resolvedSpecs[i]!;
    const isCore = PRIMARY_READING_STOP_SET.has(p.id);
    const isSectorAlpha = sectorAlphaIndices.has(i);
    const isParamHub = paramHubIds.has(p.id);
    const isSatelliteType =
      (p.type === "param" && !isParamHub) || p.type === "source" || p.type === "pr" || p.origin === "chat";
    const isParam = p.type === "param" || isParamHub;
    const deg = degreeArr[i]!;
    const crossDeg = crossDegreeArr[i]!;
    const { tier, r } = computeStarRadiusAndTier({
      isCore,
      isSectorAlpha,
      isParamHub,
      isSatelliteType,
      degree: deg,
    });
    isCoreArr[i] = isCore ? 1 : 0;
    isParamArr[i] = isParam ? 1 : 0;
    radiusArr[i] = r;
    tierArr[i] = tier;
    sectorCodeArr[i] = sectorCodeMap.get(spec.id) ?? 0;

    // Gentle astronomical inner-ring hubPull (0.18..0.34) for cross-sector bridge hubs eliminates hollow donut hole
    const toCenterX = CONSTELLATION_CX - spec.wellX;
    const toCenterY = CONSTELLATION_CY - spec.wellY;
    const toCenterLen = Math.hypot(toCenterX, toCenterY) || 1;
    const uxCenter = toCenterX / toCenterLen;
    const uyCenter = toCenterY / toCenterLen;
    const bridgePull =
      tier === "satellite"
        ? 0
        : crossDeg >= 2
          ? clamp(0.18, 0.34, 0.14 + Math.min(8, crossDeg) * 0.025)
          : tier === "super-hub"
            ? 0.14
            : 0.05;
    const rimShift = tier === "satellite" ? -42 : tier === "super-hub" ? 28 : 0;
    const targetWellX = spec.wellX + toCenterX * bridgePull + uxCenter * rimShift;
    const targetWellY = spec.wellY + toCenterY * bridgePull + uyCenter * rimShift;
    wellXArr[i] = clamp(PAD_X + 40, CONSTELLATION_W - PAD_X - 40, targetWellX);
    wellYArr[i] = clamp(PAD_Y + 34, CONSTELLATION_H - PAD_Y - 34, targetWellY);
  }

  const px = new Float64Array(n);
  const py = new Float64Array(n);
  const edgeCount = dedupEdges.length;

  const nodeSignatures = pages.map(
    (p, i) => `${pageOrder.get(p.id) ?? 9999}:${tierArr[i]}:${p.type}:${p.origin ?? ""}`,
  );
  const inputHash = computeConstellationInputHash(
    pages.map((p) => p.id),
    resolvedSpecs.map((s) => s.id),
    dedupEdges.map((e) => e.key),
    paramHubIds,
    nodeSignatures,
  );

  let usedPrecomputed = false;
  const precomputed = options?.bypassPrecomputed ? null : options?.precomputed;
  if (
    precomputed &&
    precomputed.solverVersion === CONSTELLATION_SOLVER_VERSION &&
    precomputed.pageIds.length === n &&
    precomputed.coords.length === n * 2 &&
    precomputed.edgeCount === edgeCount
  ) {
    let idsMatch = true;
    for (let i = 0; i < n; i++) {
      if (precomputed.pageIds[i] !== pages[i]!.id) {
        idsMatch = false;
        break;
      }
    }
    if (idsMatch && inputHash === precomputed.inputHash) {
      for (let i = 0; i < n; i++) {
        px[i] = precomputed.coords[i * 2]!;
        py[i] = precomputed.coords[i * 2 + 1]!;
      }
      usedPrecomputed = true;
    }
  }

  if (!usedPrecomputed) {
    // Deterministic Vogel spiral initialization per nebula (Core/Super-Hubs innermost, satellites fanned out)
    const vx = new Float64Array(n);
    const vy = new Float64Array(n);
    const fx = new Float64Array(n);
    const fy = new Float64Array(n);

    for (const spec of CONSTELLATION_SECTORS) {
      const list = sectorIndices.get(spec.id) ?? [];
      list.sort((a, b) => {
        if (isCoreArr[a] !== isCoreArr[b]) return isCoreArr[b]! - isCoreArr[a]!;
        if (degreeArr[a] !== degreeArr[b]) return degreeArr[b]! - degreeArr[a]!;
        return (pageOrder.get(pages[a]!.id) ?? 9999) - (pageOrder.get(pages[b]!.id) ?? 9999);
      });
      const baseAngle = hashUnit(`nebula:${spec.id}`) * Math.PI * 2;
      for (let k = 0; k < list.length; k++) {
        const idx = list[k]!;
        const p = pages[idx]!;
        const angle = baseAngle + k * GOLDEN_ANGLE + (hashUnit(`${p.id}:ang`) - 0.5) * 0.28;
        const tier = tierArr[idx]!;
        const dist =
          tier === "super-hub"
            ? k === 0
              ? 14
              : 26 + Math.sqrt(k) * 32
            : tier === "bridge"
              ? 42 + Math.sqrt(k) * 31
              : 74 + Math.sqrt(k) * 28;
        const sx = wellXArr[idx]! + Math.cos(angle) * dist * 1.12;
        const sy = wellYArr[idx]! + Math.sin(angle) * dist * 0.76;
        px[idx] = clamp(PAD_X, CONSTELLATION_W - PAD_X, sx);
        py[idx] = clamp(PAD_Y, CONSTELLATION_H - PAD_Y, sy);
      }
    }

    // Flatten edge arrays for zero-GC inner simulation loop (gentle cross-sector springs prevent central clumping)
    const edgeU = new Int32Array(edgeCount);
    const edgeV = new Int32Array(edgeCount);
    const edgeK = new Float64Array(edgeCount);
    const edgeRest = new Float64Array(edgeCount);
    for (let e = 0; e < edgeCount; e++) {
      const item = dedupEdges[e]!;
      edgeU[e] = item.u;
      edgeV[e] = item.v;
      const isConflictOrAlt = item.kind === "conflicts-with" || item.kind === "alternative-to";
      if (item.sameSector) {
        edgeK[e] = isConflictOrAlt ? 0.007 : 0.015;
        edgeRest[e] = isConflictOrAlt ? 96 : 68;
      } else {
        edgeK[e] = isConflictOrAlt ? 0.0009 : 0.0014;
        edgeRest[e] = isConflictOrAlt ? 290 : 250;
      }
    }

    // Multi-body force-directed solver with simulated annealing over 120 steps
    const wellGravityArr = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const tier = tierArr[i]!;
      wellGravityArr[i] = tier === "super-hub" ? 0.044 : tier === "bridge" ? 0.036 : 0.032;
    }
    solveConstellationForces(
      n,
      px,
      py,
      vx,
      vy,
      fx,
      fy,
      radiusArr,
      sectorCodeArr,
      isCoreArr,
      wellXArr,
      wellYArr,
      wellGravityArr,
      edgeCount,
      edgeU,
      edgeV,
      edgeK,
      edgeRest,
    );

    // Exact deterministic minimum-separation polish (guarantees minDist >= 16px across all N=202 stars)
    for (let pass = 0; pass < 24; pass++) {
      let anyOverlap = false;
      for (let i = 0; i < n; i++) {
        let xi = px[i]!;
        let yi = py[i]!;
        const ri = radiusArr[i]!;
        const coreI = isCoreArr[i]!;
        for (let j = i + 1; j < n; j++) {
          let dx = px[j]! - xi;
          if (dx > 40 || dx < -40) continue;
          let dy = py[j]! - yi;
          if (dy > 40 || dy < -40) continue;
          let d2 = dx * dx + dy * dy;
          const minDist = Math.max(MIN_NODE_GAP_FLOOR, ri + radiusArr[j]! + (coreI && isCoreArr[j] ? 18 : 9));
          if (d2 >= minDist * minDist) continue;
          anyOverlap = true;
          if (d2 < 0.0001) {
            dx = 0.5;
            dy = 0.5;
            d2 = 0.5;
          }
          const d = Math.sqrt(d2);
          const push = (minDist - d) * 0.52;
          const ux = dx / d;
          const uy = dy / d;
          xi = clamp(60, CONSTELLATION_W - 60, xi - ux * push);
          yi = clamp(54, CONSTELLATION_H - 54, yi - uy * push);
          px[j] = clamp(60, CONSTELLATION_W - 60, px[j]! + ux * push);
          py[j] = clamp(54, CONSTELLATION_H - 54, py[j]! + uy * push);
        }
        px[i] = xi;
        py[i] = yi;
      }
      if (!anyOverlap) break;
    }
  }

  // Build final immutable nodes
  const nodes: ConstellationNode[] = new Array(n);
  const nodesById = new Map<string, ConstellationNode>();
  for (let i = 0; i < n; i++) {
    const entry = pages[i]!;
    const spec = resolvedSpecs[i]!;
    const node: ConstellationNode = {
      id: entry.id,
      title: entry.title,
      shortLabel: formatStarLabel(entry),
      summary: entry.summary,
      pageType: entry.type,
      isReferenceArchive: isReferenceArchiveEntry(entry),
      sectorId: spec.id,
      sectorLabel: spec.shortLabel,
      colorVar: spec.colorVar,
      isCore: isCoreArr[i] === 1,
      isParam: isParamArr[i] === 1,
      tier: tierArr[i]!,
      degree: degreeArr[i]!,
      crossSectorDegree: crossDegreeArr[i]!,
      x: Number(px[i]!.toFixed(1)),
      y: Number(py[i]!.toFixed(1)),
      r: radiusArr[i]!,
    };
    nodes[i] = node;
    nodesById.set(node.id, node);
  }

  // Build curved quadratic Bézier filaments lazily so only rendered skeleton / inspected edges format SVG `d` strings
  const constellationEdges: ConstellationEdge[] = new Array(edgeCount);
  for (let e = 0; e < edgeCount; e++) {
    const item = dedupEdges[e]!;
    const a = nodes[item.u]!;
    const b = nodes[item.v]!;
    let cachedPath: string | undefined;
    constellationEdges[e] = {
      key: item.key,
      from: a.id,
      to: b.id,
      kind: item.kind,
      note: item.note,
      sameSector: item.sameSector,
      get path() {
        if (cachedPath === undefined) {
          cachedPath = computeFilamentPath(a.x, a.y, b.x, b.y);
        }
        return cachedPath;
      },
    };
  }

  // Sparse Primary Constellation Skeleton (~82 intra-sector + ~24 cross-sector bridges = ~106 edges — zero 1,012-edge cobweb)
  // 1) Pick at most 1 strongest intra-constellation causal link per Mag-1 / Mag-2 star
  const skeletonPicked = new Set<number>();
  const bestIntraByNode = new Int32Array(n).fill(-1);
  const bestIntraScore = new Float64Array(n).fill(-1);
  for (let e = 0; e < edgeCount; e++) {
    const item = dedupEdges[e]!;
    if (!item.sameSector || item.kind === "conflicts-with" || item.kind === "alternative-to") continue;
    const u = item.u;
    const v = item.v;
    const uTier = tierArr[u]!;
    const vTier = tierArr[v]!;
    // Skip satellite-to-satellite clutter; attach satellites only to Core/bridge hubs if needed
    if (uTier === "satellite" && vTier === "satellite") continue;
    const dist = Math.hypot(px[v]! - px[u]!, py[v]! - py[u]!);
    const score =
      (isCoreArr[v] ? 40 : 0) +
      (isCoreArr[u] ? 24 : 0) +
      (vTier === "bridge" ? 14 : 0) +
      Math.min(20, degreeArr[v]!) -
      dist * 0.08;
    if (score > bestIntraScore[u]!) {
      bestIntraScore[u] = score;
      bestIntraByNode[u] = e;
    }
  }

  const intraCandidates: Array<{ readonly edgeIdx: number; readonly priority: number }> = [];
  for (let i = 0; i < n; i++) {
    const eIdx = bestIntraByNode[i]!;
    if (eIdx < 0 || skeletonPicked.has(eIdx)) continue;
    // Prioritize Mag-1 Core-26 and Mag-2 Mechanism stars first; allow high-degree satellites only if budget remains
    const tierBonus = tierArr[i] === "super-hub" ? 300 : tierArr[i] === "bridge" ? 180 : 40;
    skeletonPicked.add(eIdx);
    intraCandidates.push({ edgeIdx: eIdx, priority: tierBonus + degreeArr[i]! });
  }
  intraCandidates.sort((a, b) => b.priority - a.priority);

  // 2) Select controlled cross-sector causal bridges (prioritize Core-26 & high-degree sector bridges, max 3 per sector pair)
  const crossCandidates: Array<{
    readonly edgeIdx: number;
    readonly pairKey: string;
    readonly u: number;
    readonly v: number;
    readonly score: number;
  }> = [];
  for (let e = 0; e < edgeCount; e++) {
    const item = dedupEdges[e]!;
    if (item.sameSector || item.kind === "conflicts-with" || item.kind === "alternative-to") continue;
    const u = item.u;
    const v = item.v;
    const uTier = tierArr[u]!;
    const vTier = tierArr[v]!;
    // Keep resting cross-sector bridges focused on mechanism/core highways, not noisy param leaves
    if (uTier === "satellite" || vTier === "satellite") continue;
    const secA = resolvedSpecs[u]!.id;
    const secB = resolvedSpecs[v]!.id;
    const pairKey = secA < secB ? `${secA}|${secB}` : `${secB}|${secA}`;
    const dist = Math.hypot(px[v]! - px[u]!, py[v]! - py[u]!);
    const score =
      (isCoreArr[u] && isCoreArr[v] ? 90 : isCoreArr[u] || isCoreArr[v] ? 45 : 0) +
      (uTier === "super-hub" ? 32 : 0) +
      (vTier === "super-hub" ? 32 : 0) +
      (item.kind === "builds-on" ? 18 : 0) +
      Math.min(28, degreeArr[u]! + degreeArr[v]!) * 0.7 -
      dist * 0.04;
    crossCandidates.push({ edgeIdx: e, pairKey, u, v, score });
  }
  crossCandidates.sort((a, b) => b.score - a.score);

  const crossSelected: number[] = [];
  const crossByPair = new Map<string, number>();
  const crossByNode = new Map<number, number>();
  const CROSS_BUDGET = 24;
  for (const cand of crossCandidates) {
    if (crossSelected.length >= CROSS_BUDGET) break;
    if ((crossByPair.get(cand.pairKey) ?? 0) >= 3) continue;
    if ((crossByNode.get(cand.u) ?? 0) >= 2 || (crossByNode.get(cand.v) ?? 0) >= 2) continue;
    crossByPair.set(cand.pairKey, (crossByPair.get(cand.pairKey) ?? 0) + 1);
    crossByNode.set(cand.u, (crossByNode.get(cand.u) ?? 0) + 1);
    crossByNode.set(cand.v, (crossByNode.get(cand.v) ?? 0) + 1);
    crossSelected.push(cand.edgeIdx);
  }

  const intraBudget = Math.max(48, 108 - crossSelected.length);
  const skeletonEdgeIndices = [
    ...intraCandidates.slice(0, intraBudget).map((c) => c.edgeIdx),
    ...crossSelected,
  ];
  const ambientPath = skeletonEdgeIndices.map((idx) => constellationEdges[idx]!.path).join(" ");

  // Luminous Spine-40 Local & Adjacent Trajectory (only spans dist <= SPINE_40_TRAJECTORY_MAX_DIST — zero 750px chords)
  const coreNodesOrdered = PRIMARY_READING_STOP_IDS.map((id) => nodesById.get(id)).filter(
    (node): node is ConstellationNode => Boolean(node),
  );
  const coreTrajectorySegs: string[] = [];
  for (let i = 0; i < coreNodesOrdered.length - 1; i++) {
    const a = coreNodesOrdered[i]!;
    const b = coreNodesOrdered[i + 1]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) > SPINE_40_TRAJECTORY_MAX_DIST) continue;
    coreTrajectorySegs.push(
      computeFilamentPath(a.x, a.y, b.x, b.y, { trimStart: a.r + 3, trimEnd: b.r + 3, curvature: 0.14 }),
    );
  }
  const coreTrajectoryPath = coreTrajectorySegs.join(" ");

  // Compute organic radial Nebula Cloud centroids & quiet perimeter watermark positions
  const sectors: ConstellationNebulaCluster[] = CONSTELLATION_SECTORS.map((spec) => {
    const idxs = sectorIndices.get(spec.id) ?? [];
    if (idxs.length === 0) {
      return {
        spec,
        count: 0,
        cx: spec.wellX,
        cy: spec.wellY,
        rx: 210,
        ry: 155,
        labelX: spec.wellX,
        labelY: clamp(46, CONSTELLATION_H - 34, spec.wellY + spec.labelDirY * 155),
        labelAnchor: spec.labelDirX < -0.2 ? "start" : spec.labelDirX > 0.2 ? "end" : "middle",
      };
    }

    let sumX = 0;
    let sumY = 0;
    for (const idx of idxs) {
      sumX += px[idx]!;
      sumY += py[idx]!;
    }
    const cx = sumX / idxs.length;
    const cy = sumY / idxs.length;

    let varX = 0;
    let varY = 0;
    let minY = CONSTELLATION_H;
    let maxY = 0;
    for (const idx of idxs) {
      const dx = px[idx]! - cx;
      const dy = py[idx]! - cy;
      varX += dx * dx;
      varY += dy * dy;
      if (py[idx]! < minY) minY = py[idx]!;
      if (py[idx]! > maxY) maxY = py[idx]!;
    }
    const stdX = Math.sqrt(varX / idxs.length);
    const stdY = Math.sqrt(varY / idxs.length);
    const rx = clamp(175, 315, stdX * 2.0 + 78);
    const ry = clamp(130, 235, stdY * 2.0 + 68);

    const isTopHalf = spec.labelDirY < 0;
    const labelAnchor: "start" | "middle" | "end" =
      spec.labelDirX < -0.2 ? "start" : spec.labelDirX > 0.55 ? "end" : "middle";
    const labelX =
      labelAnchor === "start"
        ? clamp(76, 260, cx - rx * 0.48)
        : labelAnchor === "end"
          ? clamp(CONSTELLATION_W - 280, CONSTELLATION_W - 76, cx + rx * 0.45)
          : clamp(320, CONSTELLATION_W - 360, cx);
    const labelY = isTopHalf
      ? clamp(72, 128, minY - 26)
      : clamp(CONSTELLATION_H - 104, CONSTELLATION_H - 64, maxY + 30);

    return {
      spec,
      count: idxs.length,
      cx: Number(cx.toFixed(1)),
      cy: Number(cy.toFixed(1)),
      rx: Number(rx.toFixed(1)),
      ry: Number(ry.toFixed(1)),
      labelX: Number(labelX.toFixed(1)),
      labelY: Number(labelY.toFixed(1)),
      labelAnchor,
    };
  });

  const layout: ConstellationLayout = {
    nodes,
    nodesById,
    edges: constellationEdges,
    ambientPath,
    skeletonEdgeIndices,
    coreTrajectoryPath,
    sectors,
    usedPrecomputed,
    inputHash,
  };

  if (!options?.bypassPrecomputed) {
    layoutCache.unshift({ pages, toc, edges, paramHubIds, layout });
    if (layoutCache.length > MAX_LAYOUT_CACHE) layoutCache.pop();
  }

  return layout;
}

/** Test-only helper to clear the memoized constellation layout cache. */
export function clearConstellationLayoutCacheForTest(): void {
  layoutCache.length = 0;
}

export function classifyConstellationSpotlight(
  activeId: string | undefined,
  edges: readonly ConstellationEdge[],
): SpotlightNeighborhood | null {
  if (!activeId) return null;
  const upstreamIds = new Set<string>();
  const downstreamIds = new Set<string>();
  const conflictIds = new Set<string>();
  const neighborIds = new Set<string>();
  const activeEdges: Array<{ edge: ConstellationEdge; role: "upstream" | "downstream" | "conflict" }> = [];

  for (const edge of edges) {
    if (edge.from !== activeId && edge.to !== activeId) continue;
    const other = edge.from === activeId ? edge.to : edge.from;
    neighborIds.add(other);
    if (edge.kind === "conflicts-with" || edge.kind === "alternative-to") {
      conflictIds.add(other);
      activeEdges.push({ edge, role: "conflict" });
    } else if (edge.from === activeId) {
      // `activeId` builds-on / variant-of `edge.to` -> `edge.to` is upstream foundation
      upstreamIds.add(other);
      activeEdges.push({ edge, role: "upstream" });
    } else {
      // `edge.from` builds-on / variant-of `activeId` -> `edge.from` is downstream dependent
      downstreamIds.add(other);
      activeEdges.push({ edge, role: "downstream" });
    }
  }

  return { activeId, upstreamIds, downstreamIds, conflictIds, neighborIds, activeEdges };
}

export interface OrientedSpotlightFilament {
  readonly sx: number;
  readonly sy: number;
  readonly sr: number;
  readonly ex: number;
  readonly ey: number;
  readonly er: number;
  readonly trimStart: number;
  readonly trimEnd: number;
  readonly directional: boolean;
  readonly startId: string;
  readonly endId: string;
}

/**
 * Orients a 1-hop spotlight edge along semantic causal flow:
 * - `upstream`: prerequisite (`toNode`) -> active (`fromNode`), solid blue arrow entering active.
 * - `downstream`: active (`toNode`) -> dependent (`fromNode`), solid green arrow leaving active.
 * - `conflict`: symmetric (`conflicts-with` / `alternative-to`), non-directional dashed line (`directional: false`).
 */
export function orientSpotlightFilament(params: {
  readonly role: "upstream" | "downstream" | "conflict";
  readonly fromNode: Pick<ConstellationNode, "id" | "r">;
  readonly toNode: Pick<ConstellationNode, "id" | "r">;
  readonly fromPos: { readonly x: number; readonly y: number };
  readonly toPos: { readonly x: number; readonly y: number };
}): OrientedSpotlightFilament {
  const { role, fromNode, toNode, fromPos, toPos } = params;
  if (role === "conflict") {
    return {
      sx: fromPos.x,
      sy: fromPos.y,
      sr: fromNode.r,
      ex: toPos.x,
      ey: toPos.y,
      er: toNode.r,
      trimStart: fromNode.r + 3.2,
      trimEnd: toNode.r + 3.2,
      directional: false,
      startId: fromNode.id,
      endId: toNode.id,
    };
  }
  return {
    sx: toPos.x,
    sy: toPos.y,
    sr: toNode.r,
    ex: fromPos.x,
    ey: fromPos.y,
    er: fromNode.r,
    trimStart: toNode.r + 2.5,
    trimEnd: fromNode.r + 5.2,
    directional: true,
    startId: toNode.id,
    endId: fromNode.id,
  };
}

export type LabelPlacementSide = "above" | "below";

export interface PlacedConstellationLabel {
  readonly side: LabelPlacementSide;
  readonly labelY: number;
  readonly fontSize: number;
}

/** Accurate screen-space width estimate in SVG px (accounts for wider CJK glyphs vs Latin). */
export function estimateStarLabelWidth(text: string, fontSize: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    units += code > 0x2e80 ? 1.02 : 0.6;
  }
  return units * fontSize + 10;
}

export function solveVisibleConstellationLabels(params: {
  readonly nodes: readonly ConstellationNode[];
  readonly visibleNodeIds: ReadonlySet<string>;
  readonly getPos: (node: ConstellationNode) => { readonly x: number; readonly y: number };
  readonly activeId: string | undefined;
  readonly externalHoverId: string | null | undefined;
  readonly spotlight: SpotlightNeighborhood | null;
  readonly matchedIds: ReadonlySet<string>;
  readonly queryNorm: string;
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}): ReadonlyMap<string, PlacedConstellationLabel> {
  const {
    nodes,
    visibleNodeIds,
    getPos,
    activeId,
    externalHoverId,
    spotlight,
    matchedIds,
    queryNorm,
    zoom,
    panX,
    panY,
  } = params;

  const labelScale = 1 / Math.max(0.75, zoom) ** 0.36;
  const baseFontSize = 11.4 * labelScale;
  const activeFontSize = 12.8 * labelScale;
  const viewCenterX = CONSTELLATION_CX - panX / Math.max(0.5, zoom);
  const viewCenterY = CONSTELLATION_CY - panY / Math.max(0.5, zoom);

  const candidates: Array<{
    readonly node: ConstellationNode;
    readonly pos: { readonly x: number; readonly y: number };
    readonly priority: number;
    readonly isHero: boolean;
  }> = [];

  let activeDisc: { x0: number; y0: number; x1: number; y1: number } | null = null;
  const activeSpineIdx = activeId !== undefined ? (PRIMARY_READING_STOP_INDEX.get(activeId) ?? -1) : -1;

  for (const node of nodes) {
    if (!visibleNodeIds.has(node.id)) continue;
    const pos = getPos(node);
    const isActive = node.id === activeId;
    const isExtHover = node.id === externalHoverId;
    const isConflict = spotlight?.conflictIds.has(node.id) ?? false;
    const isNeighbor = spotlight?.neighborIds.has(node.id) ?? false;
    const isMatched = matchedIds.has(node.id);
    const distFromView = Math.hypot(pos.x - viewCenterX, pos.y - viewCenterY);
    const proximityBoost = Math.max(0, 24 - distFromView * 0.032);

    if (isActive) {
      activeDisc = {
        x0: pos.x - node.r - 2,
        x1: pos.x + node.r + 2,
        y0: pos.y - node.r - 2,
        y1: pos.y + node.r + 2,
      };
      candidates.push({ node, pos, priority: 1400, isHero: true });
    } else if (isExtHover) {
      candidates.push({ node, pos, priority: 1300, isHero: true });
    } else if (isConflict) {
      candidates.push({
        node,
        pos,
        priority: 980 + (node.isCore ? 80 : 0) + node.degree,
        isHero: true,
      });
    } else if (isNeighbor) {
      const nodeSpineIdx = node.isCore ? (PRIMARY_READING_STOP_INDEX.get(node.id) ?? -1) : -1;
      const spineStepDist =
        activeSpineIdx >= 0 && nodeSpineIdx >= 0 ? Math.abs(nodeSpineIdx - activeSpineIdx) : 999;
      const adjacentSpineBoost = spineStepDist < 8 ? 32 - spineStepDist * 4 : 0;
      candidates.push({
        node,
        pos,
        priority:
          860 + (node.isCore ? 90 : !node.isReferenceArchive ? 40 : 0) + adjacentSpineBoost + node.degree,
        isHero: true,
      });
    } else if (queryNorm.length > 0 && isMatched) {
      candidates.push({ node, pos, priority: 620 + node.degree, isHero: true });
    } else if (isMatched) {
      if (spotlight) {
        if (node.tier === "super-hub") {
          candidates.push({
            node,
            pos,
            priority: 140 + (node.isCore ? 24 : 18) + node.degree,
            isHero: false,
          });
        }
      } else if (zoom < 1.15) {
        if (node.tier === "super-hub") {
          candidates.push({
            node,
            pos,
            priority: 225 + (node.isCore ? 34 : 38) + node.degree * 1.4,
            isHero: false,
          });
        }
      } else if (zoom < 1.8) {
        if (node.isCore || node.degree >= 7 || node.tier === "super-hub") {
          candidates.push({
            node,
            pos,
            priority: 200 + (node.isCore ? 55 : 0) + node.degree * 1.4 + proximityBoost * 0.6,
            isHero: false,
          });
        }
      } else {
        candidates.push({
          node,
          pos,
          priority: 120 + (node.isCore ? 55 : 0) + node.degree * 1.2 + proximityBoost * 1.8,
          isHero: false,
        });
      }
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);

  const overlaps = (
    a: { x0: number; y0: number; x1: number; y1: number },
    b: { x0: number; y0: number; x1: number; y1: number },
  ) => !(a.x1 < b.x0 || a.x0 > b.x1 || a.y1 < b.y0 || a.y0 > b.y1);

  const placed: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  const accepted = new Map<string, PlacedConstellationLabel>();
  const ambientCap = spotlight ? 14 : zoom >= 1.8 ? 115 : zoom >= 1.15 ? 58 : 36;
  let ambientCount = 0;

  for (const { node, pos, priority, isHero } of candidates) {
    if (!isHero && ambientCount >= ambientCap) continue;
    const isEmphasized = node.id === activeId || node.id === externalHoverId;
    const fontSize = isEmphasized ? activeFontSize : baseFontSize;
    const halfW = estimateStarLabelWidth(node.shortLabel, fontSize) * 0.5 + (isHero ? 1 : 3);
    const boxH = fontSize + (isHero ? 1.5 : 5);
    const gapAbove = node.r + (isEmphasized ? 8.5 : 5.5) * labelScale;
    const aboveLabelY = pos.y - gapAbove;
    const aboveBox = {
      x0: pos.x - halfW,
      x1: pos.x + halfW,
      y0: aboveLabelY - boxH,
      y1: aboveLabelY,
    };

    if (priority >= 1250) {
      placed.push(aboveBox);
      accepted.set(node.id, { side: "above", labelY: aboveLabelY, fontSize });
      continue;
    }

    const aboveCollides =
      (activeDisc ? overlaps(aboveBox, activeDisc) : false) || placed.some((p) => overlaps(aboveBox, p));
    if (!aboveCollides) {
      placed.push(aboveBox);
      accepted.set(node.id, { side: "above", labelY: aboveLabelY, fontSize });
      if (!isHero) ambientCount += 1;
      continue;
    }

    if (isHero) {
      const topBelow = pos.y + node.r + 4.5 * labelScale;
      const belowLabelY = topBelow + fontSize * 0.88;
      const belowY1 = belowLabelY + 1.5;
      const belowBox = {
        x0: pos.x - halfW,
        x1: pos.x + halfW,
        y0: belowY1 - boxH,
        y1: belowY1,
      };
      const belowCollides =
        (activeDisc ? overlaps(belowBox, activeDisc) : false) || placed.some((p) => overlaps(belowBox, p));
      if (!belowCollides) {
        placed.push(belowBox);
        accepted.set(node.id, { side: "below", labelY: belowLabelY, fontSize });
      }
    }
  }
  return accepted;
}
