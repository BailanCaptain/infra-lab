export type KnobEntryKind = "env" | "additional_config" | "cli_core";

export type KnobTuningGoal = "ttft" | "tpot" | "memory" | "comm" | "graph" | "pitfall";

export type KnobLifecycleStatus = "active" | "main-only" | "v030-only" | "retired-trap";

export type KnobVersionSupport = "supported" | "retired" | "absent";

export type KnobVersionTarget = "v0.30.0" | "v0.32.0rc" | "v0.34.0" | "main";

export const KNOB_VERSION_TARGETS: readonly KnobVersionTarget[] = [
  "v0.30.0",
  "v0.32.0rc",
  "v0.34.0",
  "main",
] as const;

export interface KnobRecommendedValue {
  readonly label: string;
  readonly value: string | number | boolean;
}

export interface AscendKnobSpec {
  readonly id: string;
  readonly name: string;
  readonly entryKind: KnobEntryKind;
  readonly jsonPath?: string;
  readonly cliFlag?: string;
  readonly goals: readonly KnobTuningGoal[];
  readonly statusByVersion: Readonly<Record<KnobVersionTarget, KnobVersionSupport>>;
  readonly valueType: "bool" | "int" | "float" | "enum" | "string" | "json";
  readonly defaultSummary: string;
  readonly recommendedValues: readonly KnobRecommendedValue[];
  readonly recommendedValuesByVersion?: Partial<Record<KnobVersionTarget, readonly KnobRecommendedValue[]>>;
  readonly summaryZh: string;
  readonly mechanismZh: string;
  readonly tradeoffZh: string;
  readonly replacementHintZh?: string;
  readonly wikiPageId: string;
  readonly wikiAnchor?: string;
  readonly sources: readonly string[];
  readonly evidenceLevel: "C" | "M" | "S";
}

export interface KnobSandboxContext {
  readonly version: KnobVersionTarget;
  readonly soc: "A2" | "A3" | "310P" | "A5";
  readonly modelKind: "dense" | "moe" | "mla_moe" | "engram_moe";
  readonly graphMode: "FULL_AND_PIECEWISE" | "FULL_DECODE_ONLY" | "PIECEWISE" | "NONE";
  readonly tpSize: number;
  readonly dpSize: number;
  readonly ppSize?: number;
  readonly epEnabled: boolean;
  readonly sleepMode: boolean;
  readonly rforkEnabled: boolean;
  readonly loraEnabled: boolean;
  readonly pdRole: "none" | "prefill" | "decode";
}

export type KnobSelectionMap = Readonly<Record<string, string | number | boolean>>;

export type KnobFindingSeverity = "blocker" | "silent-reset" | "perf-trap" | "synergy";

export interface KnobFixAction {
  readonly label: string;
  readonly nextSelections?: Readonly<Record<string, string | number | boolean | null>>;
  readonly nextContextPatch?: Partial<KnobSandboxContext>;
}

export interface KnobConflictFinding {
  readonly id: string;
  readonly severity: KnobFindingSeverity;
  readonly title: string;
  readonly detail: string;
  readonly affectedKnobIds: readonly string[];
  readonly sources: readonly string[];
  readonly evidenceLevel: "C" | "M";
  readonly fixAction?: KnobFixAction;
}

export interface ActiveKnobEntry {
  readonly spec: AscendKnobSpec;
  readonly value: string | number | boolean;
  readonly lifecycle: KnobLifecycleStatus;
  readonly effectiveValue?: string | number | boolean;
  readonly overriddenByRuleId?: string;
}

export interface KnobEvaluationResult {
  readonly activeKnobs: readonly ActiveKnobEntry[];
  readonly findings: readonly KnobConflictFinding[];
  readonly blockers: readonly KnobConflictFinding[];
  readonly silentResets: readonly KnobConflictFinding[];
  readonly perfTraps: readonly KnobConflictFinding[];
  readonly synergies: readonly KnobConflictFinding[];
  readonly shellCommand: string;
  readonly envExports: readonly string[];
  readonly additionalConfigObj: Record<string, unknown>;
  readonly cliArgs: readonly string[];
}

export interface KnobRecipePreset {
  readonly id: string;
  readonly titleZh: string;
  readonly subtitleZh: string;
  readonly tagZh: string;
  readonly context: KnobSandboxContext;
  readonly selections: KnobSelectionMap;
}

export const KNOB_GOAL_LABELS: Readonly<Record<KnobTuningGoal, string>> = {
  ttft: "压首字 TTFT",
  tpot: "降解码 TPOT",
  memory: "抠显存容量",
  comm: "稳 HCCL 通信",
  graph: "图编译与算子融合",
  pitfall: "避坑与废弃排雷",
};

export const DEFAULT_SANDBOX_CONTEXT: KnobSandboxContext = {
  version: "v0.30.0",
  soc: "A3",
  modelKind: "mla_moe",
  graphMode: "FULL_DECODE_ONLY",
  tpSize: 4,
  dpSize: 2,
  ppSize: 1,
  epEnabled: true,
  sleepMode: false,
  rforkEnabled: false,
  loraEnabled: false,
  pdRole: "none",
};

/**
 * Resolves the lifecycle badge of a knob for the selected target version across
 * the 4-version window (`v0.30.0 | v0.32.0rc | v0.34.0 | main`).
 */
export function resolveKnobLifecycle(
  spec: Pick<AscendKnobSpec, "statusByVersion">,
  version: KnobVersionTarget = "v0.30.0",
): KnobLifecycleStatus {
  const current = spec.statusByVersion[version];
  if (current === "retired") return "retired-trap";

  const supportedVersions = KNOB_VERSION_TARGETS.filter((v) => spec.statusByVersion[v] === "supported");
  if (supportedVersions.length === 0) {
    return "retired-trap";
  }

  const targetIdx = KNOB_VERSION_TARGETS.indexOf(version);
  const firstSupportedIdx = KNOB_VERSION_TARGETS.indexOf(supportedVersions[0]!);
  const lastSupportedIdx = KNOB_VERSION_TARGETS.indexOf(supportedVersions[supportedVersions.length - 1]!);

  if (current === "absent") {
    // Already removed before or at the selected target version
    if (targetIdx > lastSupportedIdx) return "retired-trap";
    // Not yet introduced in the selected version (exists in newer versions)
    return "main-only";
  }

  // current === "supported"
  if (firstSupportedIdx > 0) {
    return "main-only";
  }
  if (lastSupportedIdx < KNOB_VERSION_TARGETS.length - 1) {
    return "v030-only";
  }
  return "active";
}

export function formatKnobVersionRangeLabel(
  spec: Pick<AscendKnobSpec, "statusByVersion">,
  version: KnobVersionTarget = "v0.30.0",
): string {
  const current = spec.statusByVersion[version];
  const supported = KNOB_VERSION_TARGETS.filter((v) => spec.statusByVersion[v] === "supported");
  if (current === "retired" || supported.length === 0) return `${version} 已移除/静默失效`;
  if (supported.length === KNOB_VERSION_TARGETS.length) return "四版通用";
  if (current === "absent") {
    const first = supported[0]!;
    return KNOB_VERSION_TARGETS.indexOf(version) >
      KNOB_VERSION_TARGETS.indexOf(supported[supported.length - 1]!)
      ? `${version} 已移除`
      : `仅 ${first}+ 支持`;
  }
  const first = supported[0]!;
  const last = supported[supported.length - 1]!;
  if (first === last) return `仅 ${first}`;
  if (last === "main") return `${first}+ / main`;
  return `${first}–${last}（后续已移除）`;
}
