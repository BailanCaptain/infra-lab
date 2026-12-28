/**
 * Lightweight zero-dependency single source of truth for `DoctorModelTraitOverride` keys
 * and deploy/doctor numeric bounds.
 *
 * Lives in `src/sim/shared/` so `chat-history-runtime.ts` (preloaded via `assistant-context.tsx`
 * / `QuickSearch.tsx`) never pulls heavy `src/sim/modelspec` catalogs into the initial bundle,
 * while `findings.ts`, `server/tool-evidence.ts`, and `packages/mcp/` re-export and consume
 * the exact same contract.
 */

export interface DoctorModelTraitOverride {
  isMoe?: boolean;
  useMla?: boolean;
  sfaDcpReplicatedIndexer?: boolean;
  numExperts?: number;
  numExpertsPerTok?: number;
  numAttentionHeads?: number;
  numKvHeads?: number;
  headDim?: number;
  modelType?: string;
  hasKda?: boolean;
  linearNumHeads?: number;
}

export const DOCTOR_MODEL_TRAIT_KEYS = [
  "isMoe",
  "useMla",
  "sfaDcpReplicatedIndexer",
  "numExperts",
  "numExpertsPerTok",
  "numAttentionHeads",
  "numKvHeads",
  "headDim",
  "modelType",
  "hasKda",
  "linearNumHeads",
] as const satisfies readonly (keyof DoctorModelTraitOverride)[];

export type DoctorModelTraitKey = (typeof DOCTOR_MODEL_TRAIT_KEYS)[number];

type _AssertAllDoctorModelTraitKeysCovered =
  Exclude<keyof DoctorModelTraitOverride, DoctorModelTraitKey> extends never ? true : never;
const _doctorTraitKeyCoverageCheck: _AssertAllDoctorModelTraitKeysCovered = true;
void _doctorTraitKeyCoverageCheck;

export const DOCTOR_MODEL_TRAIT_BOUNDS = {
  numExperts: { min: 1, max: 16_384 },
  numExpertsPerTok: { min: 1, max: 1_024 },
  numAttentionHeads: { min: 1, max: 4_096 },
  numKvHeads: { min: 1, max: 4_096 },
  headDim: { min: 1, max: 4_096 },
  modelTypeMaxChars: 120,
  linearNumHeads: { min: 1, max: 65_536 },
} as const;

export const DEPLOY_TOOL_NUMERIC_BOUNDS = {
  blockSize: { min: 1, max: 4_096 },
  parallelSize: { min: 1, max: 256 },
  numSpecTokens: { min: 0, max: 64 },
  gpuMemoryUtilization: { min: 0.1, max: 0.99 },
  maxModelLen: { min: 1, max: 1_048_576 },
  hcclBuffsizeMiB: { min: 1, max: 65_536 },
  maxNumBatchedTokens: { min: 1, max: 1_048_576 },
  maxNumSeqs: { min: 1, max: 65_536 },
  cudagraphCaptureCount: { min: 0, max: 512 },
  decodeBatchSize: { min: 1, max: 65_536 },
  prefillTokens: { min: 1, max: 1_048_576 },
  decodeContextLen: { min: 1, max: 1_048_576 },
  modelIdMaxChars: 120,
  recordKeyMaxChars: 80,
  maxDoctorCommandBytes: 8 * 1024,
} as const;

export const DOCTOR_MODEL_TRAIT_JSON_SCHEMA_PROPERTIES = {
  isMoe: { type: "boolean" },
  useMla: { type: "boolean" },
  sfaDcpReplicatedIndexer: { type: "boolean" },
  numExperts: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.numExperts.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.numExperts.max,
  },
  numExpertsPerTok: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.numExpertsPerTok.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.numExpertsPerTok.max,
  },
  numAttentionHeads: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.numAttentionHeads.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.numAttentionHeads.max,
  },
  numKvHeads: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.numKvHeads.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.numKvHeads.max,
  },
  headDim: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.headDim.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.headDim.max,
  },
  modelType: {
    type: "string",
    minLength: 1,
    maxLength: DOCTOR_MODEL_TRAIT_BOUNDS.modelTypeMaxChars,
  },
  hasKda: { type: "boolean" },
  linearNumHeads: {
    type: "integer",
    minimum: DOCTOR_MODEL_TRAIT_BOUNDS.linearNumHeads.min,
    maximum: DOCTOR_MODEL_TRAIT_BOUNDS.linearNumHeads.max,
  },
} as const satisfies Record<DoctorModelTraitKey, Record<string, unknown>>;

/**
 * Single source of truth for active rule/Ascend target versions & historical telemetry versions.
 * Re-exported verbatim by `src/sim/rules/types.ts` and `src/sim/rules/index.ts` so there is
 * zero duplication across entry chunks (`sim-trait-contract`) and the rule engine (`sim-rules`).
 */
export const RULE_VERSIONS = ["v0.30.0", "v0.32.0rc", "v0.34.0", "main", "rfork"] as const;

export type RuleVersion = (typeof RULE_VERSIONS)[number];

export type AscendTargetVersion = Extract<RuleVersion, "v0.30.0" | "v0.32.0rc" | "v0.34.0" | "main">;

export const ASCEND_TARGET_VERSIONS: readonly AscendTargetVersion[] = [
  "v0.30.0",
  "v0.32.0rc",
  "v0.34.0",
  "main",
] as const;

export function isAscendTargetVersion(value: unknown): value is AscendTargetVersion {
  return typeof value === "string" && (ASCEND_TARGET_VERSIONS as readonly string[]).includes(value);
}

/**
 * Historical measured telemetry version metadata (kept distinct from active `AscendTargetVersion`
 * so archived A3 benchmarks and `scripts/a3/*` preserve provenance when active versions narrow).
 */
export const MEASURED_HISTORICAL_VERSIONS = [
  "v0.23.0",
  "v0.24.0",
  "v0.26.0rc",
  "v0.30.0",
  "v0.32.0rc",
] as const;

export type MeasuredHistoricalVersion = (typeof MEASURED_HISTORICAL_VERSIONS)[number];

export function isMeasuredHistoricalVersion(value: unknown): value is MeasuredHistoricalVersion {
  return (
    value === "v0.23.0" ||
    value === "v0.24.0" ||
    value === "v0.26.0rc" ||
    value === "v0.30.0" ||
    value === "v0.32.0rc"
  );
}

/** Broad wire-input rule versions accepted across URLs, saved recipes, chat history, server & MCP. */
export const WIRE_RULE_VERSIONS = ["v0.30.0", "v0.32.0rc", "v0.34.0", "main", "rfork"] as const;
export type WireRuleVersion = (typeof WIRE_RULE_VERSIONS)[number];

/** Broad wire-input Ascend target versions (explicitly excludes `"rfork"`). */
export const WIRE_ASCEND_TARGET_VERSIONS = ["v0.30.0", "v0.32.0rc", "v0.34.0", "main"] as const;
export type WireAscendTargetVersion = (typeof WIRE_ASCEND_TARGET_VERSIONS)[number];

/** Retired legacy wire versions redirected to active baseline `"v0.34.0"` once removed from activeWindow. */
export const LEGACY_RETIRED_WIRE_VERSIONS = ["v0.30.0", "v0.32.0rc"] as const;
export type LegacyRetiredWireVersion = (typeof LEGACY_RETIRED_WIRE_VERSIONS)[number];

export type VersionProvenanceSource =
  | "legacy-redirect"
  | "url"
  | "command-inferred"
  | "experiment-import"
  | "hardware-overlay"
  | "chat-history"
  | "mcp-wire"
  | "server-wire"
  | "default";

export interface VersionProvenance<V extends RuleVersion = RuleVersion> {
  readonly requestedVersion: string;
  readonly effectiveVersion: V;
  readonly versionSource: VersionProvenanceSource;
  readonly wasLegacyRedirect: boolean;
}

export type NormalizeVersionOutcome<V extends RuleVersion = RuleVersion> =
  | ({ readonly ok: true } & VersionProvenance<V>)
  | {
      readonly ok: false;
      readonly requestedVersion: string;
      readonly reason: string;
    };

export interface NormalizeVersionOptions {
  readonly activeWindow?: readonly string[];
  readonly allowRfork?: boolean;
  readonly source?: Exclude<VersionProvenanceSource, "legacy-redirect">;
  readonly redirectTarget?: AscendTargetVersion;
}

const LEGACY_RETIRED_SET: ReadonlySet<string> = new Set(LEGACY_RETIRED_WIRE_VERSIONS);
const WIRE_RULE_SET: ReadonlySet<string> = new Set(WIRE_RULE_VERSIONS);

export function isWireRuleVersion(value: unknown): value is WireRuleVersion {
  return typeof value === "string" && WIRE_RULE_SET.has(value);
}

export function isWireAscendTargetVersion(value: unknown): value is WireAscendTargetVersion {
  return value === "v0.30.0" || value === "v0.32.0rc" || value === "v0.34.0" || value === "main";
}

/** Active baseline version for the given window (`"v0.34.0"` in 2-version mode, `"v0.30.0"` in 4-version mode). */
export function resolveActiveBaselineVersion(
  activeWindow: readonly string[] = ASCEND_TARGET_VERSIONS,
): AscendTargetVersion {
  if (activeWindow.includes("v0.30.0")) return "v0.30.0" as AscendTargetVersion;
  if (activeWindow.includes("v0.34.0")) return "v0.34.0";
  const first = activeWindow[0];
  if (first === "main" || first === "v0.34.0" || first === "v0.32.0rc" || first === "v0.30.0") {
    return first as AscendTargetVersion;
  }
  return "v0.34.0";
}

function resolveLegacyRedirectTarget(
  activeWindow: readonly string[],
  explicitTarget?: AscendTargetVersion,
): AscendTargetVersion {
  if (explicitTarget && activeWindow.includes(explicitTarget)) return explicitTarget;
  if (activeWindow.includes("v0.34.0")) return "v0.34.0";
  return resolveActiveBaselineVersion(activeWindow);
}

/**
 * Normalize an external version wire value BEFORE strict validation.
 *
 * - Keeps `"rfork"` strictly distinct (`allowRfork: false` rejects it; `allowRfork: true` never coerces it).
 * - Redirects `"v0.30.0"` / `"v0.32.0rc"` -> `"v0.34.0"` whenever those versions are no longer in `activeWindow`.
 * - Rejects genuinely unknown version strings (`"v0.99.0"`, `"v0.23.0"`, empty strings, non-strings).
 */
export function normalizeVersionInput(
  raw: unknown,
  opts: NormalizeVersionOptions = {},
): NormalizeVersionOutcome<RuleVersion> {
  if (typeof raw !== "string") {
    return {
      ok: false,
      requestedVersion: String(raw),
      reason: `版本号必须为字符串，收到 ${typeof raw}`,
    };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      requestedVersion: raw,
      reason: "版本号不能为空",
    };
  }
  const activeWindow = opts.activeWindow ?? ASCEND_TARGET_VERSIONS;
  const source: VersionProvenanceSource = opts.source ?? "url";
  const allowRfork = opts.allowRfork ?? true;

  if (trimmed === "rfork") {
    if (!allowRfork) {
      return {
        ok: false,
        requestedVersion: trimmed,
        reason: "rfork 仅用于独立工作版规则口径，不能作为社区 AscendTargetVersion",
      };
    }
    return {
      ok: true,
      requestedVersion: "rfork",
      effectiveVersion: "rfork",
      versionSource: source,
      wasLegacyRedirect: false,
    };
  }

  if (activeWindow.includes(trimmed) && isWireAscendTargetVersion(trimmed)) {
    return {
      ok: true,
      requestedVersion: trimmed,
      effectiveVersion: trimmed as AscendTargetVersion,
      versionSource: source,
      wasLegacyRedirect: false,
    };
  }

  if (LEGACY_RETIRED_SET.has(trimmed)) {
    const effective = resolveLegacyRedirectTarget(activeWindow, opts.redirectTarget);
    return {
      ok: true,
      requestedVersion: trimmed,
      effectiveVersion: effective,
      versionSource: "legacy-redirect",
      wasLegacyRedirect: true,
    };
  }

  return {
    ok: false,
    requestedVersion: trimmed,
    reason: `不支持的版本号：${trimmed}`,
  };
}

/** AscendTargetVersion-only normalizer (explicitly rejects `"rfork"`). */
export function normalizeAscendTargetVersionInput(
  raw: unknown,
  opts: Omit<NormalizeVersionOptions, "allowRfork"> = {},
): NormalizeVersionOutcome<AscendTargetVersion> {
  const res = normalizeVersionInput(raw, { ...opts, allowRfork: false });
  if (!res.ok) return res;
  return res as NormalizeVersionOutcome<AscendTargetVersion>;
}

/**
 * Resolve a historical telemetry version (`scripts/a3/*`) to an executable `AscendTargetVersion`.
 */
export function resolveHistoricalReplayVersion(
  measured: MeasuredHistoricalVersion,
  activeWindow: readonly string[] = ASCEND_TARGET_VERSIONS,
): AscendTargetVersion {
  if (activeWindow.includes(measured) && isWireAscendTargetVersion(measured)) {
    return measured as AscendTargetVersion;
  }
  return resolveLegacyRedirectTarget(activeWindow);
}

const SOURCE_LABELS_ZH: Readonly<Record<VersionProvenanceSource, string>> = Object.freeze({
  "legacy-redirect": "旧版兼容切换",
  url: "URL 指定",
  "command-inferred": "命令推断",
  "experiment-import": "实验配置导入",
  "hardware-overlay": "3D 硬件装机带入",
  "chat-history": "历史会话还原",
  "mcp-wire": "MCP 参数",
  "server-wire": "服务端参数",
  default: "默认基线",
});

export function formatVersionProvenanceSource(source: VersionProvenanceSource): string {
  return SOURCE_LABELS_ZH[source] ?? source;
}

export function formatVersionProvenanceNotice(
  provenance: VersionProvenance,
  sideLabel?: string,
): string | null {
  if (!provenance.wasLegacyRedirect) return null;
  const prefix = sideLabel ? `${sideLabel} ` : "";
  return `${prefix}已从已退市版本 ${provenance.requestedVersion} 自动切换至现役基线 ${provenance.effectiveVersion}`;
}

export function formatVersionProvenancePill(provenance: VersionProvenance, sideLabel?: string): string {
  const prefix = sideLabel ? `${sideLabel} · ` : "";
  if (provenance.wasLegacyRedirect) {
    return `${prefix}${provenance.requestedVersion} → ${provenance.effectiveVersion}（${formatVersionProvenanceSource(provenance.versionSource)}）`;
  }
  return `${prefix}${provenance.effectiveVersion}（${formatVersionProvenanceSource(provenance.versionSource)}）`;
}
