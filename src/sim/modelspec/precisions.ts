/**
 * Single-source declarative registry for Ascend weight precisions.
 * All `src/sim/` types, CLI/path parsers, support matrix labels, URL/experiment allowlists,
 * and UI selectors derive from `WEIGHT_PRECISION_REGISTRY`.
 */

import type { AscendFamily } from "../rules/types";

export const MICROBLOCK_GROUP_SIZE = 32;
export const HIF8_BYTES_PER_ELEM = 1;
// A complete MX group has one shared E8M0 byte in addition to its packed payload.
export const MXFP8_BYTES_PER_ELEM = 33 / MICROBLOCK_GROUP_SIZE;
export const MXFP4_BYTES_PER_ELEM = 17 / MICROBLOCK_GROUP_SIZE;
export const KV_CACHE_DTYPES = ["auto", "int8", "hif8", "mxfp8", "mxfp4"] as const;
export type KvCacheDtype = (typeof KV_CACHE_DTYPES)[number];
export type NativeFloat = "hif8" | "mxfp8" | "mxfp4";
export function isNativeFloat(value: unknown): value is NativeFloat {
  return value === "hif8" || value === "mxfp8" || value === "mxfp4";
}

/**
 * Match standalone or compound ModelSlim micro-block / HiF8 precision tokens
 * (e.g. `MXFP4`, `W4A4_MXFP4`, `W4A8_MXFP`, `MXFP8`, `MX-FP8`, `W8A8_MXFP8`, `HIF8`, `W8A8_HIF8`)
 * before generic `W4*` / `W8*` classification.
 */
export function matchNativeFloatToken(raw: string): NativeFloat | undefined {
  const lower = raw.trim().toLowerCase();
  if (!lower) return undefined;
  if (isNativeFloat(lower)) return lower;
  if (lower.includes("hif8")) return "hif8";
  if (lower.includes("mxfp4") || (lower.startsWith("w4") && /(?:^|[-_])mxfp(?:$|[-_])/.test(lower))) {
    return "mxfp4";
  }
  if (
    lower.includes("mxfp8") ||
    lower.includes("mx-fp8") ||
    (lower.startsWith("w8") && /(?:^|[-_])mxfp(?:$|[-_])/.test(lower))
  ) {
    return "mxfp8";
  }
  return undefined;
}

export function kvDtypeBytes(dtype: string, hasMla = false): number {
  const k = dtype.toLowerCase();
  if (k === "int8" || k === "fp8") return 1;
  if (k === "mxfp8" && hasMla) return 2;
  if (k === "mxfp4_mla") return MXFP4_BYTES_PER_ELEM;
  if (isNativeFloat(k)) return getWeightPrecisionSpec(k).bytesPerParam;
  return 2;
}

const nativeFloatDefaults = {
  activationBits: 8,
  isQuantized: true,
  quantizesMoeExperts: true,
  supportsC8KvScale: false,
  cliQuantizationFlag: "ascend",
  cliDtypeHint: null,
  allowedFamilies: ["A5"],
  inRulerAllowlist: true,
} as const;

export interface WeightPrecisionSpec {
  readonly id: "bf16" | "fp16" | "w8a8" | "w8a8_dynamic" | "w4a8" | "fp8_block" | "w8a8sc_310p" | NativeFloat;
  /** Nominal weight bit-width per element. */
  readonly weightBits: 4 | 8 | 16;
  /** Nominal activation bit-width per element. */
  readonly activationBits: 8 | 16;
  /** Nominal bytes per parameter (for quick estimators; full HBM ledger handles MXFP8 33/32 & A2/A3 fallback). */
  readonly bytesPerParam: number;
  readonly isQuantized: boolean;
  /** `w8a8` static only registers linear ops (`w8a8_static.py#L33`); MoE routed experts stay FP16/BF16. */
  readonly quantizesMoeExperts: boolean;
  /** Supports C8 (`--kv-cache-dtype int8`) KV cache scales on standard GQA/MHA. */
  readonly supportsC8KvScale: boolean;
  readonly displayLabel: string;
  readonly shortLabel: string;
  readonly enLabel: string;
  /** Exact key used by `src/sim/modelspec/support/` compatibility tables. */
  readonly supportMatrixKey:
    | "BF16"
    | "FP16"
    | "W8A8"
    | "W4A8"
    | "FP8 Block"
    | "W8A8SC"
    | "HiF8"
    | "MXFP8"
    | "MXFP4";
  /** Primary `--quantization` CLI argument when quantized; null for unquantized float weights. */
  readonly cliQuantizationFlag: "ascend" | "fp8" | null;
  /** Explicit `--dtype` hint when required/typical for this precision. */
  readonly cliDtypeHint: "bfloat16" | "float16" | null;
  /** Case-insensitive CLI / URL / ModelSlim aliases normalized to this canonical ID. */
  readonly cliAliases: readonly string[];
  /** Path-segment tokens used to infer precision from HuggingFace / local checkpoint paths. */
  readonly hfPathTokens: readonly string[];
  readonly allowedFamilies: readonly AscendFamily[];
  /** Included in the compact Target Machine Ruler precision bar. */
  readonly inRulerAllowlist: boolean;
}

export const WEIGHT_PRECISION_REGISTRY = [
  {
    id: "bf16",
    weightBits: 16,
    activationBits: 16,
    bytesPerParam: 2,
    isQuantized: false,
    quantizesMoeExperts: false,
    supportsC8KvScale: false,
    displayLabel: "BF16",
    shortLabel: "BF16",
    enLabel: "BF16 (16-bit)",
    supportMatrixKey: "BF16",
    cliQuantizationFlag: null,
    cliDtypeHint: "bfloat16",
    cliAliases: ["bf16", "bfloat16", "float"],
    hfPathTokens: ["bf16", "bfloat16"],
    allowedFamilies: ["A2", "A3", "A5"],
    inRulerAllowlist: true,
  },
  {
    id: "fp16",
    weightBits: 16,
    activationBits: 16,
    bytesPerParam: 2,
    isQuantized: false,
    quantizesMoeExperts: false,
    supportsC8KvScale: false,
    displayLabel: "FP16",
    shortLabel: "FP16",
    enLabel: "FP16 (16-bit)",
    supportMatrixKey: "FP16",
    cliQuantizationFlag: null,
    cliDtypeHint: "float16",
    cliAliases: ["fp16", "float16", "half"],
    hfPathTokens: ["fp16", "float16"],
    allowedFamilies: ["A2", "A3", "A5", "310P"],
    inRulerAllowlist: true,
  },
  {
    id: "w8a8",
    weightBits: 8,
    activationBits: 8,
    bytesPerParam: 1,
    isQuantized: true,
    quantizesMoeExperts: false,
    supportsC8KvScale: true,
    displayLabel: "W8A8（静态 INT8）",
    shortLabel: "W8A8",
    enLabel: "W8A8 Static INT8",
    supportMatrixKey: "W8A8",
    cliQuantizationFlag: "ascend",
    cliDtypeHint: null,
    cliAliases: ["w8a8", "w8a8_static", "w8a8-static", "int8"],
    hfPathTokens: ["w8a8", "w8a8_static", "w8a8-static"],
    allowedFamilies: ["A2", "A3", "A5"],
    inRulerAllowlist: true,
  },
  {
    id: "w8a8_dynamic",
    weightBits: 8,
    activationBits: 8,
    bytesPerParam: 1,
    isQuantized: true,
    quantizesMoeExperts: true,
    supportsC8KvScale: true,
    displayLabel: "W8A8 Dynamic（动态 INT8）",
    shortLabel: "W8A8 Dyn",
    enLabel: "W8A8 Dynamic INT8",
    supportMatrixKey: "W8A8",
    cliQuantizationFlag: "ascend",
    cliDtypeHint: null,
    cliAliases: ["w8a8_dynamic", "w8a8-dynamic", "w8a8dyn"],
    hfPathTokens: ["w8a8_dynamic", "w8a8-dynamic", "w8a8dynamic"],
    allowedFamilies: ["A2", "A3", "A5"],
    inRulerAllowlist: true,
  },
  {
    id: "w4a8",
    weightBits: 4,
    activationBits: 8,
    bytesPerParam: 0.5,
    isQuantized: true,
    quantizesMoeExperts: true,
    supportsC8KvScale: true,
    displayLabel: "W4A8（INT4 权重）",
    shortLabel: "W4A8",
    enLabel: "W4A8 Dynamic",
    supportMatrixKey: "W4A8",
    cliQuantizationFlag: "ascend",
    cliDtypeHint: null,
    cliAliases: ["w4a8", "w4a8_dynamic", "w4a8-dynamic"],
    hfPathTokens: ["w4a8", "w4a8_dynamic", "w4a8-dynamic"],
    allowedFamilies: ["A2", "A3", "A5"],
    inRulerAllowlist: false,
  },
  {
    id: "fp8_block",
    weightBits: 8,
    activationBits: 8,
    bytesPerParam: 1,
    isQuantized: true,
    quantizesMoeExperts: true,
    supportsC8KvScale: false,
    displayLabel: "FP8 Block",
    shortLabel: "FP8",
    enLabel: "FP8 Block",
    supportMatrixKey: "FP8 Block",
    cliQuantizationFlag: "fp8",
    cliDtypeHint: null,
    cliAliases: ["fp8_block", "fp8-block", "fp8", "fp8_dynamic"],
    hfPathTokens: ["fp8_block", "fp8-block", "fp8"],
    allowedFamilies: ["A2", "A3", "A5"],
    inRulerAllowlist: false,
  },
  {
    id: "w8a8sc_310p",
    weightBits: 8,
    activationBits: 8,
    bytesPerParam: 1,
    isQuantized: true,
    quantizesMoeExperts: true,
    supportsC8KvScale: true,
    displayLabel: "W8A8SC（310P 稀疏）",
    shortLabel: "W8A8SC",
    enLabel: "W8A8SC (310P Sparse)",
    supportMatrixKey: "W8A8SC",
    cliQuantizationFlag: "ascend",
    cliDtypeHint: "float16",
    cliAliases: ["w8a8sc_310p", "w8a8sc", "w8a8s"],
    hfPathTokens: ["w8a8sc", "w8a8sc_310p"],
    allowedFamilies: ["310P"],
    inRulerAllowlist: true,
  },

  {
    ...nativeFloatDefaults,
    id: "hif8",
    weightBits: 8,
    bytesPerParam: HIF8_BYTES_PER_ELEM,
    shortLabel: "HiF8",
    displayLabel: "HiF8 · 1 B/elem",
    enLabel: "HiF8 hybrid float",
    supportMatrixKey: "HiF8",
    cliAliases: ["hif8"],
    hfPathTokens: ["hif8"],
  },
  {
    ...nativeFloatDefaults,
    id: "mxfp8",
    weightBits: 8,
    bytesPerParam: MXFP8_BYTES_PER_ELEM,
    shortLabel: "MXFP8",
    displayLabel: "MXFP8 · 33/32 B/elem",
    enLabel: "MXFP8 + E8M0/32",
    supportMatrixKey: "MXFP8",
    cliAliases: ["mxfp8", "mx-fp8", "mx_fp8"],
    hfPathTokens: ["mxfp8", "mx-fp8", "mx_fp8"],
  },
  {
    ...nativeFloatDefaults,
    id: "mxfp4",
    weightBits: 4,
    bytesPerParam: MXFP4_BYTES_PER_ELEM,
    shortLabel: "MXFP4",
    displayLabel: "MXFP4 · 17/32 B/elem",
    enLabel: "MXFP4 + E8M0/32",
    supportMatrixKey: "MXFP4",
    cliAliases: ["mxfp4"],
    hfPathTokens: ["mxfp4"],
  },
] as const satisfies readonly WeightPrecisionSpec[];

export type WeightPrecision = (typeof WEIGHT_PRECISION_REGISTRY)[number]["id"];

export const WEIGHT_PRECISION_IDS = WEIGHT_PRECISION_REGISTRY.map(
  (entry) => entry.id,
) as unknown as readonly [WeightPrecision, ...WeightPrecision[]];

export const WEIGHT_PRECISION_ID_SET: ReadonlySet<WeightPrecision> = new Set(WEIGHT_PRECISION_IDS);

export const RULER_WEIGHT_PRECISION_IDS: readonly WeightPrecision[] = Object.freeze(
  WEIGHT_PRECISION_REGISTRY.filter((entry) => entry.inRulerAllowlist).map((entry) => entry.id),
);

const BY_ID: ReadonlyMap<WeightPrecision, WeightPrecisionSpec> = new Map(
  WEIGHT_PRECISION_REGISTRY.map((entry) => [entry.id, entry]),
);

const ALIAS_MAP: ReadonlyMap<string, WeightPrecision> = (() => {
  const map = new Map<string, WeightPrecision>();
  for (const entry of WEIGHT_PRECISION_REGISTRY) {
    for (const alias of entry.cliAliases) {
      const key = alias.toLowerCase();
      if (!WEIGHT_PRECISION_ID_SET.has(key as WeightPrecision)) {
        map.set(key, entry.id);
      }
    }
    map.set(entry.id, entry.id);
  }
  return map;
})();

export const SUPPORT_MATRIX_PRECISION_LABEL: Readonly<
  Record<WeightPrecision, WeightPrecisionSpec["supportMatrixKey"]>
> = Object.freeze(
  Object.fromEntries(WEIGHT_PRECISION_REGISTRY.map((entry) => [entry.id, entry.supportMatrixKey])) as Record<
    WeightPrecision,
    WeightPrecisionSpec["supportMatrixKey"]
  >,
);

export function isWeightPrecision(raw: unknown): raw is WeightPrecision {
  return typeof raw === "string" && WEIGHT_PRECISION_ID_SET.has(raw as WeightPrecision);
}

export function getWeightPrecisionSpec(id: WeightPrecision): WeightPrecisionSpec {
  const spec = BY_ID.get(id);
  if (!spec) throw new Error(`未知权重精度：${String(id)}`);
  return spec;
}

/** Normalize canonical IDs or common CLI/ModelSlim aliases (e.g. `w8a8-dynamic` -> `w8a8_dynamic`). */
export function normalizeWeightPrecisionAlias(raw: unknown): WeightPrecision | undefined {
  if (typeof raw !== "string") return undefined;
  const norm = raw.trim().toLowerCase();
  if (!norm) return undefined;
  return ALIAS_MAP.get(norm);
}

/**
 * Infer a canonical `WeightPrecision` from a model repo/checkpoint path using registry tokens.
 * Order checks more specific tokens (`w4a8`, `w8a8sc`, `w8a8_dynamic`) before generic `w8a8` / `fp8`.
 */
export function inferWeightPrecisionFromPath(
  pathText: string,
  opts?: { readonly isMoe?: boolean },
): WeightPrecision | undefined {
  const lower = pathText.toLowerCase();
  const boundaryMatch = (token: string): boolean => {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[-_./\\s])${escaped}(?:$|[-_./\\s])`).test(lower);
  };
  // Explicit static W8A8 tokens MUST never be promoted to w8a8_dynamic even on MoE models.
  if (boundaryMatch("w8a8_static") || boundaryMatch("w8a8-static")) {
    return "w8a8";
  }
  const checkOrder: readonly WeightPrecision[] = [
    "hif8",
    "mxfp4",
    "mxfp8",
    "w4a8",
    "w8a8sc_310p",
    "w8a8_dynamic",
    "w8a8",
    "fp8_block",
    "fp16",
    "bf16",
  ];
  for (const id of checkOrder) {
    const spec = getWeightPrecisionSpec(id);
    if (spec.hfPathTokens.some(boundaryMatch)) {
      if (id === "w8a8" && opts?.isMoe) return "w8a8_dynamic";
      return id;
    }
  }
  return undefined;
}
