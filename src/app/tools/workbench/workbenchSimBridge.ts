import { catalog } from "../../../sim/modelspec/catalog";
import type { WeightPrecision } from "../../../sim/modelspec/deployCalculator";
import { ASCEND_CALC_CARDS, type AscendCalcCardId } from "../../../sim/modelspec/deployCards";
import { blocksAtLength } from "../../../sim/modelspec/kvAdmission";
import { EXTENDED_MODEL_PRESETS } from "../../../sim/modelspec/modelResolution";
import type { Job } from "../../../sim/pareto/a3/events";
import {
  GLM52_BASELINE_SCRIPT,
  GLM52_CHALLENGE_ID,
  GLM52_SYNTHETIC_TRACE_CSV,
} from "../../../sim/pareto/a3/glm52ChallengePreset";
import type { CompiledLayerSlice, CompiledStepOperation } from "../../../sim/pareto/a3/stepLayerClock";
import {
  checkWorkbenchDeploymentBounds,
  compareWorkbenchRuns,
  evaluateWorkbenchDeployment,
  exportVerificationPlanMarkdown,
  findPdShowcaseFrame,
  findPdTransferShowcaseFrame,
  formatRequestLabel,
  parseWorkbenchScript,
  parseWorkbenchTrafficCsv,
  queryWorkbenchStageAt,
  runWorkbenchSimulation,
  runWorkbenchSimulationSync,
  type WorkbenchComparisonReport,
  type WorkbenchConfigOverrides,
  type WorkbenchDeploymentInput,
  type WorkbenchDeploymentReport,
  type WorkbenchDpLaneAtClock,
  type WorkbenchEventPinKind,
  type WorkbenchMemoryCell,
  type WorkbenchModelInput,
  type WorkbenchRankMemory,
  type WorkbenchRequestAtClock,
  type WorkbenchRequestLifecycle,
  type WorkbenchSimulationRun,
  type WorkbenchStageSnapshot,
} from "../../../sim/pareto/a3/workbenchTrace";
import { isAscendTargetVersion } from "../../../sim/rules/types";
import {
  buildHardwareDeployHrefV2,
  buildOverlayV2FromPdReport,
  buildOverlayV2FromSinglePlan,
  type DeployOverlayModelKey,
  MAX_DEPLOY_OVERLAY_RANKS,
} from "../../model/hardwareDeployOverlay";
import { serializeCustomModelForShare } from "../workbenchHandoff";
import type {
  AdmissionBlockReason,
  AdmissionRulerSegment,
  AdmissionRulerState,
  ClassifiedScriptParam,
  EditableKnobOption,
  EditableKnobSpec,
  EditableKnobValue,
  EventPin,
  FocusedRequestTimelineTrack,
  HardwareStageMode,
  LayerArchKind,
  LayerOperatorSectionProps,
  ModelDisclosureSummary,
  NonParticipantBatchExplanation,
  OperatorCostBasisSource,
  OperatorOrthogonalGeometry,
  OperatorSemanticKind,
  QueueAdmissionPanelProps,
  RankMemoryCell,
  RankMemoryCellKind,
  RequestLifecycleSegment,
  SemanticChannelKind,
  TimelineBacklogSample,
  TimelineEventPinKind,
  TimelineZoomWindow,
  UnifiedTimelineBarProps,
  WorkbenchAbTimelineSummary,
  WorkbenchActiveBatchParticipant,
  WorkbenchBatchKpiMetrics,
  WorkbenchDecodeSlotState,
  WorkbenchDeployPrescription,
  WorkbenchDeployVerdict,
  WorkbenchFocusTarget,
  WorkbenchHardwareInstance,
  WorkbenchKnobId,
  WorkbenchLayerExecutionProfile,
  WorkbenchLayerSpineItem,
  WorkbenchOperatorProfile,
  WorkbenchPdLinkState,
  WorkbenchQueuePolicyState,
  WorkbenchQuickTrialItem,
  WorkbenchRankState,
  WorkbenchRequestCounts,
  WorkbenchRequestStatus,
  WorkbenchRequestSummary,
  WorkbenchRetainedKvItem,
  WorkbenchStepAggregatedOperator,
  WorkbenchTokenWritebackSummary,
  WorkbenchTopologyMode,
} from "./types";

export {
  ASCEND_CALC_CARDS,
  checkWorkbenchDeploymentBounds,
  compareWorkbenchRuns,
  evaluateWorkbenchDeployment,
  exportVerificationPlanMarkdown,
  findPdShowcaseFrame,
  findPdTransferShowcaseFrame,
  GLM52_BASELINE_SCRIPT,
  GLM52_CHALLENGE_ID,
  GLM52_SYNTHETIC_TRACE_CSV,
  parseWorkbenchScript,
  parseWorkbenchTrafficCsv,
  queryWorkbenchStageAt,
  runWorkbenchSimulation,
  runWorkbenchSimulationSync,
};

export interface WorkbenchModelPresetOption {
  readonly id: string;
  readonly displayName: string;
  readonly badge: string;
  readonly numLayers: number;
  readonly isMoe: boolean;
  readonly visionConfigOmitted: boolean;
}

export function listWorkbenchModelPresets(): readonly WorkbenchModelPresetOption[] {
  const challenge: WorkbenchModelPresetOption = {
    id: GLM52_CHALLENGE_ID,
    displayName: "GLM-5.2 (W8A8 实测基线包)",
    badge: "78L · DSA+MoE",
    numLayers: 78,
    isMoe: true,
    visionConfigOmitted: false,
  };
  const fromCatalog: WorkbenchModelPresetOption[] = catalog.map((m) => {
    const firstAtt = m.spec.layers[0]?.attention.kind ?? "gqa";
    const attTag =
      firstAtt === "dsa" ? "DSA" : firstAtt === "mla" ? "MLA" : firstAtt === "linear_kda" ? "KDA" : "GQA";
    const vlm = Boolean(m.spec.visionConfigOmitted);
    return {
      id: m.id,
      displayName: m.name,
      badge: `${m.spec.numLayers}L · ${attTag}${m.moe ? "+MoE" : ""}${vlm ? " · 仅文本主干" : ""}`,
      numLayers: m.spec.numLayers,
      isMoe: m.moe,
      visionConfigOmitted: vlm,
    };
  });
  return [challenge, ...fromCatalog];
}

/** Parse `"#06"` -> `5` (`0`-based request index in `workbenchTrace.ts`). */
export function parseRequestIndexFromId(requestId: string | null | undefined): number | null {
  if (!requestId) return null;
  const trimmed = requestId.trim();
  const hashMatch = /^#?0*(\d+)$/.exec(trimmed);
  if (hashMatch) {
    const oneBased = Number(hashMatch[1]);
    if (Number.isSafeInteger(oneBased) && oneBased >= 1) return oneBased - 1;
  }
  const reqMatch = /^req-(\d+)$/i.exec(trimmed);
  if (reqMatch) {
    const zeroBased = Number(reqMatch[1]);
    if (Number.isSafeInteger(zeroBased) && zeroBased >= 0) return zeroBased;
  }
  return null;
}

export function extractFocusedReqIndex(
  focus: WorkbenchFocusTarget,
  preservedRequestFocus?: Extract<WorkbenchFocusTarget, { readonly kind: "request" }> | null,
): number | null {
  if (focus.kind === "request") return parseRequestIndexFromId(focus.requestId);
  if (focus.kind === "pd-slot" && focus.occupantRequestId) {
    return parseRequestIndexFromId(focus.occupantRequestId);
  }
  if (preservedRequestFocus) {
    return parseRequestIndexFromId(preservedRequestFocus.requestId);
  }
  return null;
}

export interface WorkbenchFocusStackState {
  readonly focus: WorkbenchFocusTarget;
  readonly savedRequestFocus: Extract<WorkbenchFocusTarget, { readonly kind: "request" }> | null;
  readonly inspectedOperatorId: string | null;
}

export const INITIAL_WORKBENCH_FOCUS_STACK: WorkbenchFocusStackState = Object.freeze({
  focus: Object.freeze({ kind: "global" as const }),
  savedRequestFocus: null,
  inspectedOperatorId: null,
});

/**
 * Hierarchical Direct-Manipulation focus transition:
 * - Selecting a request establishes/replaces `savedRequestFocus`.
 * - Drilling into a sub-clue (`operator`, `layer`, `rank`, `pd-slot`, `admission-gate`, `instance`)
 *   preserves any prior `savedRequestFocus` so `Esc` (or toggling off the sub-clue) steps back
 *   to the followed request first before returning to `"global"`.
 */
export function transitionWorkbenchFocus(
  state: WorkbenchFocusStackState,
  nextFocus: WorkbenchFocusTarget,
): WorkbenchFocusStackState {
  if (nextFocus.kind === "global") {
    return stepBackWorkbenchFocus(state);
  }
  if (nextFocus.kind === "request") {
    return {
      focus: nextFocus,
      savedRequestFocus: nextFocus,
      inspectedOperatorId: null,
    };
  }
  const preservedReq = state.focus.kind === "request" ? state.focus : state.savedRequestFocus;
  return {
    focus: nextFocus,
    savedRequestFocus: preservedReq,
    inspectedOperatorId: nextFocus.kind === "operator" ? nextFocus.operatorId : null,
  };
}

/** Step back one level in the hierarchical focus stack (`sub-clue` -> `savedRequestFocus` -> `"global"`). */
export function stepBackWorkbenchFocus(state: WorkbenchFocusStackState): WorkbenchFocusStackState {
  if (state.focus.kind !== "global" && state.focus.kind !== "request" && state.savedRequestFocus) {
    return {
      focus: state.savedRequestFocus,
      savedRequestFocus: state.savedRequestFocus,
      inspectedOperatorId: null,
    };
  }
  return INITIAL_WORKBENCH_FOCUS_STACK;
}

/**
 * Toggle in-place operator inspection WITHOUT mutating the authoritative playback `clockMs`.
 * Re-clicking an already inspected operator steps back to `savedRequestFocus` (if any) or `"global"`.
 */
export function toggleOperatorInspectionFocus(
  state: WorkbenchFocusStackState,
  instanceId: string,
  layerIndex: number,
  operatorId: string,
): WorkbenchFocusStackState {
  const isSameOp =
    state.inspectedOperatorId === operatorId ||
    (state.focus.kind === "operator" &&
      state.focus.instanceId === instanceId &&
      state.focus.layerIndex === layerIndex &&
      state.focus.operatorId === operatorId);
  if (isSameOp) {
    return stepBackWorkbenchFocus(state);
  }
  return transitionWorkbenchFocus(state, {
    kind: "operator",
    instanceId,
    layerIndex,
    operatorId,
  });
}

export function formatPrecisionLabel(precision: WeightPrecision): string {
  switch (precision) {
    case "w8a8_dynamic":
      return "W8A8 Dynamic";
    case "w8a8":
      return "W8A8";
    case "w8a8sc_310p":
      return "W8A8SC";
    case "w4a8":
      return "W4A8";
    case "fp8_block":
      return "FP8 Block";
    case "fp16":
      return "FP16";
    case "bf16":
      return "BF16";
    default:
      return String(precision).toUpperCase();
  }
}

export function buildModelDisclosureSummary(report: WorkbenchDeploymentReport): ModelDisclosureSummary {
  const { model, effectiveConfig } = report;
  const attKinds = new Set(model.spec.layers.map((l) => l.attention.kind));
  const attParts: string[] = [];
  if (attKinds.has("dsa")) attParts.push("DSA 稀疏注意力");
  if (attKinds.has("mla")) attParts.push("MLA 潜变量注意力");
  if (attKinds.has("linear_kda")) attParts.push("线性注意力");
  if (attKinds.has("gqa") || attKinds.has("mha") || attParts.length === 0) {
    if (attParts.length === 0) attParts.push("GQA 注意力");
  }
  const moeLayer = model.spec.layers.find((l) => l.mlp.kind === "moe");
  const mlpSummary =
    moeLayer && moeLayer.mlp.kind === "moe"
      ? `MoE (${moeLayer.mlp.numExperts} 路由选 ${moeLayer.mlp.topK}${
          moeLayer.mlp.numSharedExperts > 0 ? ` + ${moeLayer.mlp.numSharedExperts} 共享` : ""
        })`
      : "Dense FFN";

  const mtpCount = model.spec.numMtpLayers ?? 0;
  const mtpSuffix = mtpCount > 0 ? ` · +${mtpCount} MTP 预测层` : "";
  const qm = model.quantPrecisionMap;
  let precisionSummary = qm?.summary;
  if (qm && qm.mappedLayerCount !== model.spec.numLayers) {
    const extraLayers = qm.mappedLayerCount - model.spec.numLayers;
    const layerBreakdown =
      mtpCount > 0 && extraLayers === mtpCount
        ? `${model.spec.numLayers} 主干层 + ${mtpCount} MTP 预测层`
        : extraLayers > 0
          ? `${model.spec.numLayers} 主干层 + ${extraLayers} 附加预测层条目`
          : `${qm.mappedLayerCount} 层条目`;
    precisionSummary = `量化描述覆盖 ${qm.mappedLayerCount} 层索引（${layerBreakdown}）/ ${qm.mappedModuleCount.toLocaleString("en-US")} 个模块精度（量化 ${qm.quantizedModuleCount.toLocaleString("en-US")}，保留浮点 ${qm.floatModuleCount.toLocaleString("en-US")}）`;
  }

  return {
    modelId: model.id,
    displayName: model.displayName,
    ...(model.originRevision ? { revision: model.originRevision.slice(0, 8) } : {}),
    architectureSummary: `${attParts.join(" / ")} · ${mlpSummary}${mtpSuffix}`,
    numLayers: model.spec.numLayers,
    quantizationLabel: formatPrecisionLabel(effectiveConfig.weightPrecision),
    ...(precisionSummary ? { precisionSummary } : {}),
    unrecognizedFields: model.unrecognizedFields,
  };
}

export function buildClassifiedScriptParams(
  report: WorkbenchDeploymentReport,
): readonly ClassifiedScriptParam[] {
  const entries = report.scriptAudit?.entries ?? [];
  return entries.map((entry, idx) => ({
    key: `${entry.name}-${entry.line}-${idx}`,
    rawFlagOrEnv: entry.name,
    rawValue: entry.rawValue,
    scriptValue: entry.scriptValue,
    ...(entry.effectiveValue !== undefined ? { effectiveValue: entry.effectiveValue } : {}),
    ...(entry.isOverridden ? { isOverridden: true } : {}),
    tier: entry.tier,
    summary: `${entry.impact}：${entry.explanation}`,
  }));
}

/* ==========================================================================
   2. Core Experiment Knobs & Immutable Config Patcher
   ========================================================================== */

export function formatPdRatioValue(p: number, d: number): string {
  return `${p}P${d}D`;
}

export function parsePdRatioValue(val: string): { prefillInstances: number; decodeInstances: number } | null {
  const m = /^(\d+)P(\d+)D$/i.exec(val.trim());
  if (!m) return null;
  const p = Number(m[1]);
  const d = Number(m[2]);
  if (!Number.isSafeInteger(p) || p < 1 || !Number.isSafeInteger(d) || d < 1) return null;
  return { prefillInstances: p, decodeInstances: d };
}

function ensureCurrentInOptions(
  options: readonly EditableKnobOption[],
  current: EditableKnobValue,
  unitSuffix = "",
): readonly EditableKnobOption[] {
  if (options.some((o) => o.value === current)) return options;
  return [
    ...options,
    {
      value: current,
      label: `${typeof current === "number" ? current.toLocaleString("en-US") : String(current)}${unitSuffix}`,
    },
  ];
}

export function buildExperimentKnobs(
  baselineReport: WorkbenchDeploymentReport,
  currentReport: WorkbenchDeploymentReport,
  contextHints?: Readonly<Partial<Record<WorkbenchKnobId, string>>>,
): readonly EditableKnobSpec[] {
  const b = baselineReport.effectiveConfig;
  const c = currentReport.effectiveConfig;

  const batchOpts = ensureCurrentInOptions(
    [
      { value: 1024, label: "1,024" },
      { value: 2048, label: "2,048" },
      { value: 4096, label: "4,096" },
      { value: 8192, label: "8,192" },
      { value: 16384, label: "16,384" },
    ],
    c.maxNumBatchedTokens,
  );

  const basePd = formatPdRatioValue(b.prefillInstances, b.decodeInstances);
  const currPd = formatPdRatioValue(c.prefillInstances, c.decodeInstances);
  const pdOpts = ensureCurrentInOptions(
    [
      { value: "2P1D", label: "2P1D (2 预填 : 1 生成)" },
      { value: "1P2D", label: "1P2D (1 预填 : 2 生成)" },
      { value: "1P1D", label: "1P1D (1 预填 : 1 生成)" },
      { value: "2P2D", label: "2P2D (2 预填 : 2 生成)" },
      { value: "3P1D", label: "3P1D (3 预填 : 1 生成)" },
      { value: "1P3D", label: "1P3D (1 预填 : 3 生成)" },
    ],
    currPd,
  );

  const seqOpts = ensureCurrentInOptions(
    [
      { value: 4, label: "4" },
      { value: 8, label: "8" },
      { value: 16, label: "16" },
      { value: 32, label: "32" },
      { value: 64, label: "64" },
      { value: 128, label: "128" },
      { value: 256, label: "256" },
    ],
    c.maxNumSeqs,
  );

  const utilOpts = ensureCurrentInOptions(
    [
      { value: 0.8, label: "0.80" },
      { value: 0.85, label: "0.85" },
      { value: 0.9, label: "0.90" },
      { value: 0.92, label: "0.92" },
      { value: 0.95, label: "0.95" },
    ],
    c.gpuMemoryUtilization,
  );

  const lenOpts = ensureCurrentInOptions(
    [
      { value: 4096, label: "4,096" },
      { value: 8192, label: "8,192" },
      { value: 16384, label: "16,384" },
      { value: 32768, label: "32,768" },
      { value: 65536, label: "65,536" },
      { value: 70000, label: "70,000" },
    ],
    c.maxModelLen,
  );

  const bwOpts = ensureCurrentInOptions(
    [
      { value: 10, label: "10" },
      { value: 20, label: "20" },
      { value: 40, label: "40" },
      { value: 80, label: "80" },
    ],
    c.payloadGiBps,
  );

  const tpOpts = ensureCurrentInOptions(
    [
      { value: 1, label: "TP 1" },
      { value: 2, label: "TP 2" },
      { value: 4, label: "TP 4" },
      { value: 8, label: "TP 8" },
      { value: 16, label: "TP 16" },
    ],
    c.tpSize,
  );

  const baseSrf = Boolean(b.shortRequestFirst?.enabled);
  const currSrf = Boolean(c.shortRequestFirst?.enabled);
  const baseGateway = b.pdGatewayPolicy ?? "legacy-greedy";
  const currGateway = c.pdGatewayPolicy ?? "legacy-greedy";

  const withHint = (id: WorkbenchKnobId, spec: Omit<EditableKnobSpec, "contextHint">): EditableKnobSpec => {
    const hint = contextHints?.[id];
    return hint ? { ...spec, contextHint: hint } : spec;
  };

  const gatewayKnobs: EditableKnobSpec[] =
    c.topology === "pd"
      ? [
          withHint("pdGatewayPolicy", {
            id: "pdGatewayPolicy",
            label: "P/D 网关策略",
            cliFlag: "Proxy / MindIE Motor",
            controlKind: "select",
            baselineValue: baseGateway,
            currentValue: currGateway,
            isDirty: currGateway !== baseGateway,
            modelingTier: "modeled",
            options: [
              { value: "round-robin-proxy", label: "轮询 Proxy", description: "固定目标 + 实例本地排队" },
              { value: "motor-kv-aware", label: "Motor 均衡", description: "负载与 KV 水位感知评分" },
              ...(currGateway === "legacy-greedy" || baseGateway === "legacy-greedy"
                ? [{ value: "legacy-greedy", label: "兼容基线（历史贪心回放）" }]
                : []),
            ],
          }),
        ]
      : [];

  return [
    withHint("maxNumBatchedTokens", {
      id: "maxNumBatchedTokens",
      label: "每步 Token 上限",
      cliFlag: "--max-num-batched-tokens",
      controlKind: "select",
      unit: "Tok",
      baselineValue: b.maxNumBatchedTokens,
      currentValue: c.maxNumBatchedTokens,
      isDirty: c.maxNumBatchedTokens !== b.maxNumBatchedTokens,
      modelingTier: "modeled",
      options: batchOpts,
    }),
    withHint("pdRatio", {
      id: "pdRatio",
      label: "P/D 实例配比",
      cliFlag: "MooncakeConnectorV1",
      controlKind: "select",
      baselineValue: basePd,
      currentValue: currPd,
      isDirty: currPd !== basePd,
      modelingTier: "modeled",
      options: pdOpts,
    }),
    withHint("maxNumSeqs", {
      id: "maxNumSeqs",
      label: "并发序列上限",
      cliFlag: "--max-num-seqs",
      controlKind: "select",
      unit: "条",
      baselineValue: b.maxNumSeqs,
      currentValue: c.maxNumSeqs,
      isDirty: c.maxNumSeqs !== b.maxNumSeqs,
      modelingTier: "modeled",
      options: seqOpts,
    }),
    withHint("shortRequestFirst", {
      id: "shortRequestFirst",
      label: "短请求优先队列 (≤1024 Tok)",
      cliFlag: "v0.30.0 short_request_first",
      controlKind: "toggle",
      baselineValue: baseSrf,
      currentValue: currSrf,
      isDirty: currSrf !== baseSrf,
      modelingTier: "modeled",
    }),
    withHint("gpuMemoryUtilization", {
      id: "gpuMemoryUtilization",
      label: "显存利用率预算",
      cliFlag: "--gpu-memory-utilization",
      controlKind: "select",
      baselineValue: b.gpuMemoryUtilization,
      currentValue: c.gpuMemoryUtilization,
      isDirty: Math.abs(c.gpuMemoryUtilization - b.gpuMemoryUtilization) > 1e-6,
      modelingTier: "modeled",
      options: utilOpts,
    }),
    withHint("maxModelLen", {
      id: "maxModelLen",
      label: "最大上下文长度",
      cliFlag: "--max-model-len",
      controlKind: "select",
      unit: "Tok",
      baselineValue: b.maxModelLen,
      currentValue: c.maxModelLen,
      isDirty: c.maxModelLen !== b.maxModelLen,
      modelingTier: "modeled",
      options: lenOpts,
    }),
    withHint("interPoolBandwidthGiBps", {
      id: "interPoolBandwidthGiBps",
      label: "跨池 KV 链路带宽",
      cliFlag: "Mooncake GiB/s",
      controlKind: "select",
      unit: "GiB/s",
      baselineValue: b.payloadGiBps,
      currentValue: c.payloadGiBps,
      isDirty: c.payloadGiBps !== b.payloadGiBps,
      modelingTier: "modeled",
      options: bwOpts,
    }),
    withHint("tensorParallelSize", {
      id: "tensorParallelSize",
      label: "张量并行度 TP",
      cliFlag: "--tensor-parallel-size",
      controlKind: "select",
      baselineValue: b.tpSize,
      currentValue: c.tpSize,
      isDirty: c.tpSize !== b.tpSize,
      modelingTier: "modeled",
      options: tpOpts,
    }),
    ...gatewayKnobs,
  ];
}

/**
 * Round 2 §9.1 frozen A/B pair for the pluggable P/D gateway: identical workload / model /
 * hardware / scheduler, A fixed to `round-robin-proxy`, B fixed to `motor-kv-aware`.
 */
export function buildPdGatewayAbOverrides(
  current: WorkbenchConfigOverrides,
  apiReplicas = 1,
): { readonly a: WorkbenchConfigOverrides; readonly b: WorkbenchConfigOverrides } {
  const shared: WorkbenchConfigOverrides = {
    ...current,
    topology: "pd",
    pdGatewayApiReplicas: Math.max(1, Math.floor(apiReplicas)),
  };
  return {
    a: { ...shared, pdGatewayPolicy: "round-robin-proxy" },
    b: { ...shared, pdGatewayPolicy: "motor-kv-aware" },
  };
}

export function buildCleanPdChallengeOverrides(
  variant: "2P1D" | "1P2D",
  currentOverrides?: WorkbenchConfigOverrides,
): WorkbenchConfigOverrides {
  return {
    ...(currentOverrides?.cardId ? { cardId: currentOverrides.cardId } : {}),
    topology: "pd",
    maxModelLen: 8192,
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 4,
    prefillInstances: variant === "2P1D" ? 2 : 1,
    decodeInstances: variant === "2P1D" ? 1 : 2,
    payloadGiBps: 20,
    pdGatewayPolicy: "round-robin-proxy",
    pdGatewayApiReplicas: 1,
  };
}

export function extractCleanPdPoolOverrides(
  overrides?: WorkbenchConfigOverrides,
): Partial<WorkbenchConfigOverrides> {
  if (!overrides) return {};
  return {
    ...(overrides.prefillInstances !== undefined ? { prefillInstances: overrides.prefillInstances } : {}),
    ...(overrides.decodeInstances !== undefined ? { decodeInstances: overrides.decodeInstances } : {}),
    ...(overrides.decodeTpSize !== undefined ? { decodeTpSize: overrides.decodeTpSize } : {}),
    ...(overrides.decodeDpSize !== undefined ? { decodeDpSize: overrides.decodeDpSize } : {}),
    ...(overrides.decodeDpLocalSize !== undefined ? { decodeDpLocalSize: overrides.decodeDpLocalSize } : {}),
    ...(overrides.decodePpSize !== undefined ? { decodePpSize: overrides.decodePpSize } : {}),
    ...(overrides.decodePcpSize !== undefined ? { decodePcpSize: overrides.decodePcpSize } : {}),
    ...(overrides.decodeDcpSize !== undefined ? { decodeDcpSize: overrides.decodeDcpSize } : {}),
    ...(overrides.decodeEnableEp !== undefined ? { decodeEnableEp: overrides.decodeEnableEp } : {}),
    ...(overrides.decodeVisibleDevices !== undefined
      ? { decodeVisibleDevices: overrides.decodeVisibleDevices }
      : {}),
    ...(overrides.decodeMaxNumBatchedTokens !== undefined
      ? { decodeMaxNumBatchedTokens: overrides.decodeMaxNumBatchedTokens }
      : {}),
    ...(overrides.decodeMaxNumSeqs !== undefined ? { decodeMaxNumSeqs: overrides.decodeMaxNumSeqs } : {}),
    ...(overrides.decodeGpuMemoryUtilization !== undefined
      ? { decodeGpuMemoryUtilization: overrides.decodeGpuMemoryUtilization }
      : {}),
    ...(overrides.decodeMaxModelLen !== undefined ? { decodeMaxModelLen: overrides.decodeMaxModelLen } : {}),
    ...(overrides.payloadGiBps !== undefined ? { payloadGiBps: overrides.payloadGiBps } : {}),
    ...(overrides.pdGatewayPolicy !== undefined ? { pdGatewayPolicy: overrides.pdGatewayPolicy } : {}),
    ...(overrides.pdGatewayApiReplicas !== undefined
      ? { pdGatewayApiReplicas: overrides.pdGatewayApiReplicas }
      : {}),
    ...(overrides.maxNumSeqs !== undefined ? { maxNumSeqs: overrides.maxNumSeqs } : {}),
  };
}

export function buildCleanTopologySwitchOverrides(
  nextTopo: WorkbenchTopologyMode,
  safeMaxModelLen: number,
  currentOverrides?: WorkbenchConfigOverrides,
  savedPdPool?: Partial<WorkbenchConfigOverrides>,
): WorkbenchConfigOverrides {
  const {
    instanceCount,
    prefillInstances,
    decodeInstances,
    decodeTpSize: _dTp,
    decodeDpSize: _dDp,
    decodeDpLocalSize: _dDpLocal,
    decodePpSize: _dPp,
    decodePcpSize: _dPcp,
    decodeDcpSize: _dDcp,
    decodeEnableEp: _dEp,
    decodeVisibleDevices: _dVis,
    decodeMaxNumBatchedTokens: _dBatch,
    decodeMaxNumSeqs: _dSeqs,
    decodeGpuMemoryUtilization: _dMem,
    decodeMaxModelLen: _dMaxLen,
    payloadGiBps,
    kvConnector: _kvConn,
    pdGatewayPolicy,
    pdGatewayApiReplicas,
    topology: prevTopo,
    maxNumBatchedTokens,
    maxNumSeqs,
    ...shared
  } = currentOverrides ?? {};

  if (nextTopo === "pd") {
    if (savedPdPool && Object.keys(savedPdPool).length > 0) {
      return {
        ...shared,
        ...savedPdPool,
        topology: "pd",
        maxModelLen: safeMaxModelLen,
        ...(maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens } : {}),
      };
    }
    return {
      ...shared,
      topology: "pd",
      maxModelLen: safeMaxModelLen,
      maxNumBatchedTokens: maxNumBatchedTokens ?? 8192,
      maxNumSeqs: prevTopo === "mixed" && maxNumSeqs === 64 ? 4 : (maxNumSeqs ?? 4),
      prefillInstances: prefillInstances ?? 2,
      decodeInstances: decodeInstances ?? 1,
      payloadGiBps: payloadGiBps ?? 20,
      pdGatewayPolicy: pdGatewayPolicy ?? "round-robin-proxy",
      pdGatewayApiReplicas: pdGatewayApiReplicas ?? 1,
    };
  }
  const nextMixedMaxNumSeqs = prevTopo === "pd" && maxNumSeqs === 4 ? 64 : maxNumSeqs;
  return {
    ...shared,
    topology: "mixed",
    instanceCount: instanceCount ?? 1,
    maxModelLen: safeMaxModelLen,
    ...(maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens } : {}),
    ...(nextMixedMaxNumSeqs !== undefined ? { maxNumSeqs: nextMixedMaxNumSeqs } : {}),
  };
}

export function applyKnobPatchToOverrides(
  prev: WorkbenchConfigOverrides,
  knobId: WorkbenchKnobId,
  nextValue: EditableKnobValue,
): WorkbenchConfigOverrides {
  switch (knobId) {
    case "maxNumBatchedTokens":
      return { ...prev, maxNumBatchedTokens: Number(nextValue) };
    case "maxNumSeqs":
      return { ...prev, maxNumSeqs: Number(nextValue) };
    case "maxModelLen":
      return { ...prev, maxModelLen: Number(nextValue) };
    case "gpuMemoryUtilization":
      return { ...prev, gpuMemoryUtilization: Number(nextValue) };
    case "tensorParallelSize":
      return { ...prev, tpSize: Number(nextValue) };
    case "interPoolBandwidthGiBps":
      return { ...prev, payloadGiBps: Number(nextValue) };
    case "pdRatio": {
      const parsed = parsePdRatioValue(String(nextValue));
      if (!parsed) return prev;
      return {
        ...prev,
        topology: "pd",
        prefillInstances: parsed.prefillInstances,
        decodeInstances: parsed.decodeInstances,
      };
    }
    case "shortRequestFirst": {
      const enabled = Boolean(nextValue);
      return {
        ...prev,
        version: "v0.30.0",
        shortRequestFirst: { enabled, thresholdTokens: 1024, maxLongWaitMs: 0 },
      };
    }
    case "pdGatewayPolicy": {
      if (nextValue === "round-robin-proxy" || nextValue === "motor-kv-aware") {
        return { ...prev, topology: "pd", pdGatewayPolicy: nextValue };
      }
      if (nextValue === "legacy-greedy") {
        const { pdGatewayPolicy: _drop, ...rest } = prev;
        return rest;
      }
      return prev;
    }
    default:
      return prev;
  }
}

/* ==========================================================================
   3. Hardware Instances, 8x8 HBM Matrix & P/D Disaggregated Pool Mapping
   ========================================================================== */

export function mapRankMemoryCells64(
  cells64: readonly WorkbenchMemoryCell[],
  usedKvFraction01: number,
): readonly RankMemoryCell[] {
  const kvIndices: number[] = [];
  for (const c of cells64) {
    if (c.dominantRole === "kv") kvIndices.push(c.index);
  }
  const activeKvCells = Math.round(kvIndices.length * Math.max(0, Math.min(1, usedKvFraction01)));
  const activeKvSet = new Set(kvIndices.slice(0, activeKvCells));

  return cells64.map((c): RankMemoryCell => {
    let kind: RankMemoryCellKind;
    if (c.dominantRole === "overflow") {
      kind = "deficit";
    } else if (c.dominantRole === "weight") {
      kind = "weight";
    } else if (c.dominantRole === "runtime") {
      kind = "runtime";
    } else if (c.dominantRole === "kv") {
      kind = activeKvSet.has(c.index) ? "kv-used" : "kv-free";
    } else {
      // Unbudgeted system reserve `(1 - u)` MUST remain distinct from allocatable `kv-free`!
      kind = "system-reserve";
    }
    return {
      cellIndex: c.index,
      kind,
      label: `Cell ${c.index} (${c.dominantRole} · ${c.capacityGiB.toFixed(2)} GiB)`,
    };
  });
}

function mapRanksForInstance(
  rawRanks: readonly WorkbenchRankMemory[],
  isActiveInStep: boolean,
  usedKvBlocks: number,
  totalKvBlocks: number,
  dpLanes?: readonly WorkbenchDpLaneAtClock[],
): readonly WorkbenchRankState[] {
  const fallbackUsedFraction = totalKvBlocks > 0 ? Math.min(1, usedKvBlocks / totalKvBlocks) : 0;

  return rawRanks.map((rk): WorkbenchRankState => {
    const lane = dpLanes?.find((l) => l.laneIndex === rk.dp) ?? dpLanes?.[rk.dp];
    const rankUsedFraction =
      lane && lane.totalBlocks > 0 ? Math.min(1, lane.usedBlocks / lane.totalBlocks) : fallbackUsedFraction;
    const rankActive = lane ? lane.busy : isActiveInStep;
    const kvUsedGiB = rk.kvGiB * rankUsedFraction;
    const kvFreeGiB = Math.max(0, rk.kvGiB - kvUsedGiB);
    return {
      rankIndex: rk.rank,
      label: `R${String(rk.rank).padStart(2, "0")}`,
      dpGroup: rk.dp,
      tpRank: rk.tp,
      ...(rk.pp > 0 ? { ppStage: rk.pp } : {}),
      ...(rk.ep > 0 ? { epRank: rk.ep } : {}),
      isActiveInStep: rankActive,
      weightGiB: rk.weightGiB,
      runtimeGiB: rk.runtimeGiB,
      kvUsedGiB,
      kvFreeGiB,
      unbudgetedReserveGiB: rk.unbudgetedReserveGiB,
      ...(lane ? { dpLaneUsedKvBlocks: lane.usedBlocks, dpLaneTotalKvBlocks: lane.totalBlocks } : {}),
      memoryGrid64: mapRankMemoryCells64(rk.cells64, rankUsedFraction),
    };
  });
}

export function buildDeployVerdictViewModel(report: WorkbenchDeploymentReport): WorkbenchDeployVerdict {
  const { canBoot, canSimulateLive, blockerHeadline, recommendedAction, effectiveConfig, primaryPlan } =
    report;
  const q2 = primaryPlan.fourQuestions.q2Capacity;
  const isTight = q2.oomStatus === "tight_budget_oom_risk";

  const status: WorkbenchDeployVerdict["status"] =
    !canBoot || !canSimulateLive ? "blocked" : isTight ? "tight" : "launchable";

  const headline = !canSimulateLive
    ? (blockerHeadline ??
      `当前配置无法满足 ${effectiveConfig.maxModelLen.toLocaleString("en-US")} 上下文的显存预算。`)
    : isTight
      ? `配置可启动（显存处于紧预算区间，单通道可用 ${report.kvCapacity.usableBlocksPerDpLane} 个 KV 块）`
      : `配置可直接启动 · 每通道可用 ${report.kvCapacity.usableBlocksPerDpLane} 个 KV 块`;

  const recLen = recommendedAction.patch?.maxModelLen;
  const primaryActionLabel =
    recommendedAction.kind === "enter-live"
      ? "运行请求并进入推理现场"
      : recLen !== undefined
        ? `按 ${recLen.toLocaleString("en-US")} 上下文试算并进入现场`
        : recommendedAction.label;

  return {
    status,
    headline,
    explanation: recommendedAction.rationale,
    maxModelLenTokens: effectiveConfig.maxModelLen,
    ...(recLen !== undefined ? { recommendedFallbackLenTokens: recLen } : {}),
    primaryActionLabel,
    secondaryImportLabel: "导入模型与启动脚本",
  };
}

export function buildDeployInstancesViewModel(
  report: WorkbenchDeploymentReport,
): readonly WorkbenchHardwareInstance[] {
  const cfg = report.effectiveConfig;
  const hw = report.hardware;
  const q2Primary = report.primaryPlan.fourQuestions.q2Capacity;

  const buildInstance = (
    instanceId: string,
    label: string,
    role: WorkbenchHardwareInstance["role"],
    maxSeqs: number,
    maxBatchTok: number,
  ): WorkbenchHardwareInstance => {
    const roleDep = report.roles.find((r) => r.role === role) ?? report.roles[0];
    const roleRanks = roleDep && roleDep.ranks.length > 0 ? roleDep.ranks : hw.ranks;
    const sampleRank = roleRanks[0];
    const usablePerLane = roleDep ? roleDep.usableBlocksPerLane : report.kvCapacity.usableBlocksPerDpLane;
    const dpSize = roleDep ? roleDep.dpSize : cfg.dpSize;
    const tpSize = roleDep ? roleDep.tpSize : cfg.tpSize;
    const ppSize = roleDep ? roleDep.ppSize : cfg.ppSize;
    const enableEp = roleDep ? roleDep.enableEp : cfg.enableEp;
    const nodesPerInst = roleDep
      ? Math.max(1, roleDep.nodesPerInstance)
      : Math.max(1, report.primaryPlan.placement.nodes);
    const perNodeCards = roleDep
      ? Math.max(1, Math.round(roleDep.cardsPerInstance / nodesPerInst))
      : Math.max(1, Math.ceil(hw.ranksPerInstance / Math.max(1, hw.diesPerCard)));
    const utilRatio = roleDep ? roleDep.gpuMemoryUtilization : cfg.gpuMemoryUtilization;
    const reqMaxLenBlocks = roleDep
      ? roleDep.requiredBlocksForMaxLen
      : report.kvCapacity.blocksNeededForMaxModelLen;
    const kvBytesPerBlock = roleDep ? roleDep.kvBytesPerBlock : report.kvCapacity.kvBytesPerBlock;

    return {
      instanceId,
      label,
      role,
      hardwareModelLabel: hw.cardName,
      nodeCount: nodesPerInst,
      cardCount: perNodeCards,
      dieCount: roleRanks.length,
      parallelism: {
        tp: tpSize,
        dp: dpSize,
        ...(ppSize > 1 ? { pp: ppSize } : {}),
        ...(enableEp ? { ep: tpSize * dpSize } : {}),
        ...(cfg.pcpSize > 1 ? { cp: cfg.pcpSize } : {}),
      },
      maxNumSeqs: maxSeqs,
      maxNumBatchedTokens: maxBatchTok,
      memory: {
        perRankCapacityGiB: hw.hbmGiB,
        weightGiB: sampleRank?.weightGiB ?? 0,
        runtimeGiB: sampleRank?.runtimeGiB ?? 0,
        kvBudgetGiB: sampleRank?.kvGiB ?? 0,
        freeGiB: sampleRank?.kvGiB ?? 0,
        unbudgetedReserveGiB: sampleRank?.unbudgetedReserveGiB ?? 0,
        utilizationRatio: utilRatio,
        totalKvBlocks: (usablePerLane || q2Primary.usableBlocksPoint) * dpSize,
        perDpLaneKvBlocks: usablePerLane,
        ...(dpSize > 1
          ? {
              dpLaneUsedKvBlocks: Array.from({ length: dpSize }, () => 0),
              dpLaneTotalKvBlocks: Array.from({ length: dpSize }, () => usablePerLane),
            }
          : {}),
        kvBytesPerBlock,
        usedKvBlocks: 0,
        singleFullContextRequiredBlocks: reqMaxLenBlocks,
      },
      ranks: mapRanksForInstance(roleRanks, false, 0, usablePerLane || q2Primary.usableBlocksPoint),
      activeBatch: null,
    };
  };

  if (cfg.topology === "pd") {
    const out: WorkbenchHardwareInstance[] = [];
    for (let i = 0; i < cfg.prefillInstances; i++) {
      const id = `P${String(i + 1).padStart(2, "0")}`;
      out.push(buildInstance(id, id, "prefill", cfg.maxNumSeqs, cfg.maxNumBatchedTokens));
    }
    for (let i = 0; i < cfg.decodeInstances; i++) {
      const id = `D${String(i + 1).padStart(2, "0")}`;
      out.push(
        buildInstance(
          id,
          id,
          "decode",
          cfg.decodeMaxNumSeqs ?? cfg.maxNumSeqs,
          cfg.decodeMaxNumBatchedTokens ?? cfg.maxNumBatchedTokens,
        ),
      );
    }
    return out;
  }

  return Array.from({ length: cfg.instanceCount }, (_, idx) => {
    const id = `A${String(idx + 1).padStart(2, "0")}`;
    return buildInstance(id, id, "mixed", cfg.maxNumSeqs, cfg.maxNumBatchedTokens);
  });
}

/**
 * Total KV blocks required if every request in the workload were concurrently resident
 * at full prompt + output length (e.g. `795` blocks for GLM-5.2 36 requests, illustrating why batching is needed).
 */
export function computePeakWorkloadKvBlocks(report: WorkbenchDeploymentReport): number {
  const q2 = report.primaryPlan.fourQuestions.q2Capacity;
  const bottleneckRank = report.hardware.ranks.find((r) => r.isBottleneckStage) ?? report.hardware.ranks[0];
  const stageSlice =
    (bottleneckRank ? q2.ppStageSlices?.[bottleneckRank.pp] : undefined) ?? q2.ppStageSlices?.[0];
  const blocksForTokens = (tokens: number): number =>
    stageSlice ? blocksAtLength(stageSlice.layout, tokens) : Math.ceil(tokens / q2.effectiveBlockSize);
  return report.jobs.reduce((sum, job) => sum + blocksForTokens(Math.max(1, job.input + job.output)), 0);
}

/**
 * Build serialized query parameters (`model=...&level=...&deploy=...`) for mounting
 * the repository's native 5-level 3D hardware viewer (`mountHardwareExperience`).
 */
export function buildNativeHardwareOverlayParams(
  report: WorkbenchDeploymentReport,
  options?: {
    readonly defaultLevel?: "1" | "2" | "auto";
    readonly preserveParams?: URLSearchParams | undefined;
  },
): string | null {
  if (report.hardware.totalRanks > MAX_DEPLOY_OVERLAY_RANKS) {
    return null;
  }
  if (
    report.decodePlan &&
    report.decodePlan.fourQuestions.q2Capacity.currentTotalCards > MAX_DEPLOY_OVERLAY_RANKS
  ) {
    return null;
  }
  try {
    const modelKey: DeployOverlayModelKey =
      EXTENDED_MODEL_PRESETS.find((p) => p.id === report.model.id)?.overlayModelKey ??
      (report.model.spec.layers.some((l) => l.attention.kind === "linear_kda")
        ? "custom-kda"
        : report.model.spec.layers.some((l) => l.attention.kvLoraRank)
          ? "custom-mla"
          : report.model.isMoe
            ? "custom-moe"
            : "custom-dense");

    const cfg = report.effectiveConfig;
    const calcRoundTrip = {
      ...(report.model.id && report.model.id !== "custom-hf-config" ? { presetId: report.model.id } : {}),
      cardId: cfg.cardId,
      tpSize: cfg.tpSize,
      ppSize: cfg.ppSize,
      dpSize: cfg.dpSize,
      pcp: cfg.pcpSize,
      dcp: cfg.dcpSize,
      enableEp: cfg.enableEp,
      ...(cfg.dpLocalSize !== undefined ? { dpLocal: cfg.dpLocalSize } : {}),
      ...(cfg.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
      ...(cfg.enableEplb ? { enableEplb: true } : {}),
      ...(cfg.numRedundantExperts ? { numRedundantExperts: cfg.numRedundantExperts } : {}),
      weightPrecision: cfg.weightPrecision,
      ...(cfg.activationDtype ? { activationDtype: cfg.activationDtype } : {}),
      kvCacheDtype: cfg.kvCacheDtype,
      gpuMemoryUtilization: cfg.gpuMemoryUtilization,
      maxModelLen: cfg.maxModelLen,
      maxNumBatchedTokens: cfg.maxNumBatchedTokens,
      maxNumSeqs: cfg.maxNumSeqs,
      ...(cfg.cudagraphMode ? { cudagraphMode: cfg.cudagraphMode } : {}),
      ...(isAscendTargetVersion(cfg.version) ? { version: cfg.version } : {}),
    };

    const payload = report.pdPlan
      ? buildOverlayV2FromPdReport(report.pdPlan, {
          modelKey,
          modelDisplayName: report.model.displayName,
          prefillVisibleDevices: report.primaryPlan.placement.order,
          decodeVisibleDevices: report.decodePlan?.placement.order,
          calc: calcRoundTrip,
        })
      : buildOverlayV2FromSinglePlan(report.primaryPlan, {
          modelKey,
          modelDisplayName: report.model.displayName,
          instanceCount: cfg.instanceCount,
          visibleDevices: report.primaryPlan.placement.order,
          calc: calcRoundTrip,
        });

    const compact = report.model.source.compactConfigJson
      ? serializeCustomModelForShare(report.model.source.compactConfigJson)
      : null;
    const link = buildHardwareDeployHrefV2(
      payload,
      options?.preserveParams,
      compact?.ok ? compact.compact : null,
    );
    const queryPart = link.split("?")[1];
    if (!queryPart) return null;
    const params = new URLSearchParams(queryPart);
    if (report.pdPlan) {
      params.set("pool", "prefill");
    }
    const desiredLevel = options?.defaultLevel ?? "auto";
    if (!report.pdPlan && report.hardware.totalNodes <= 1 && desiredLevel !== "auto") {
      params.set("level", desiredLevel);
    }
    return params.toString();
  } catch {
    return null;
  }
}

export interface WorkbenchDeployPrescriptionSpec extends WorkbenchDeployPrescription {
  readonly overrides: WorkbenchConfigOverrides;
  readonly usableBlocksRange: readonly [number, number];
  readonly riskStatus: "blocked" | "tight-risk" | "ready";
  readonly requiresRiskOptIn: boolean;
}

/**
 * Build Stage 01 real-time deployment trial prescriptions (`R2-01 ~ R2-05`):
 * - All 4 alignment options + raw baseline reference remain permanently inspectable.
 * - `4,096` batch and `94%` memory utilization strictly omit implicit `allowTightBudgetConditional` (`R2-05`).
 * - `2P1D` explicitly discloses all joint parameters and notes that 2P1D alone at 70K remains 448/547 (`R2-04`).
 */
export function buildDeployPrescriptions(options: {
  readonly modelInput: WorkbenchModelInput;
  readonly scriptText: string;
  readonly currentOverrides: WorkbenchConfigOverrides;
  readonly currentDeployment: WorkbenchDeploymentReport;
  readonly customJobs?: readonly Job[] | undefined;
}): readonly WorkbenchDeployPrescriptionSpec[] {
  const { modelInput, scriptText, currentOverrides, currentDeployment, customJobs } = options;
  const preservedCard: WorkbenchConfigOverrides = currentOverrides.cardId
    ? { cardId: currentOverrides.cardId }
    : {};

  const evalCandidate = (ov: WorkbenchConfigOverrides): WorkbenchDeploymentReport =>
    evaluateWorkbenchDeployment({
      model: modelInput,
      scriptText,
      overrides: ov,
      ...(customJobs ? { jobs: customJobs } : {}),
    });

  const baseRep = evalCandidate(preservedCard);
  const baseLen = baseRep.effectiveConfig.maxModelLen;
  const peakConcurrentBlocks = computePeakWorkloadKvBlocks(currentDeployment);
  const curCfg = currentDeployment.effectiveConfig;

  const fallbackLen = baseRep.recommendedAction.patch?.maxModelLen ?? 8192;
  const shortLen = baseLen > 8192 ? fallbackLen : 4096;
  const targetBatch = baseRep.effectiveConfig.maxNumBatchedTokens > 4096 ? 4096 : 2048;

  const specs: {
    readonly id: string;
    readonly makeLabel: (rep: WorkbenchDeploymentReport) => string;
    readonly makeDetail: (avail: number, req: number, rep: WorkbenchDeploymentReport) => string;
    readonly overrides: WorkbenchConfigOverrides;
    readonly matchesCurrent: () => boolean;
  }[] = [
    {
      id: "raw-baseline",
      overrides: preservedCard,
      makeLabel: (rep) =>
        `还原${scriptText.trim() ? "原脚本" : "默认"}阻断态 (${rep.effectiveConfig.maxModelLen.toLocaleString("en-US")})`,
      makeDetail: (avail, req) =>
        avail < req ? `${avail} / ${req} 块 (还差 ${req - avail} 块)` : `${avail} / ${req} 块 (稳态可启动)`,
      matchesCurrent: () =>
        curCfg.topology === baseRep.effectiveConfig.topology &&
        curCfg.maxModelLen === baseRep.effectiveConfig.maxModelLen &&
        curCfg.maxNumBatchedTokens === baseRep.effectiveConfig.maxNumBatchedTokens &&
        Math.abs(curCfg.gpuMemoryUtilization - baseRep.effectiveConfig.gpuMemoryUtilization) < 1e-4,
    },
    {
      id: "context-8192",
      overrides: { ...preservedCard, topology: "mixed", maxModelLen: shortLen },
      makeLabel: () => `① 收敛最大上下文至 ${shortLen.toLocaleString("en-US")}`,
      makeDetail: (avail, req) => `${avail} / ${req} 块 · 富余 +${Math.max(0, avail - req)} 块 · 稳态可启动`,
      matchesCurrent: () =>
        curCfg.topology === "mixed" &&
        curCfg.maxModelLen === shortLen &&
        curCfg.maxNumBatchedTokens === baseRep.effectiveConfig.maxNumBatchedTokens &&
        Math.abs(curCfg.gpuMemoryUtilization - baseRep.effectiveConfig.gpuMemoryUtilization) < 1e-4,
    },
    {
      id: "keep-context-batch-4096",
      overrides: {
        ...preservedCard,
        topology: "mixed",
        maxModelLen: baseLen,
        maxNumBatchedTokens: targetBatch,
      },
      makeLabel: (rep) =>
        `② 收敛每步批量至 ${rep.effectiveConfig.maxNumBatchedTokens.toLocaleString("en-US")}（保 ${Math.round(baseLen / 1000)}K 上下文）`,
      makeDetail: (avail, req, rep) => {
        const [lo, hi] = rep.kvCapacity.usableBlocksRange;
        return avail >= req
          ? `${avail} / ${req} 块 · 点估仅余 +${avail - req} 块 [${lo}, ${hi}] · ⚠ 紧预算风险`
          : `${avail} / ${req} 块 · 还差 ${req - avail} 块 [${lo}, ${hi}]`;
      },
      matchesCurrent: () =>
        curCfg.topology === "mixed" &&
        curCfg.maxModelLen === baseLen &&
        curCfg.maxNumBatchedTokens === targetBatch &&
        Math.abs(curCfg.gpuMemoryUtilization - baseRep.effectiveConfig.gpuMemoryUtilization) < 1e-4,
    },
    {
      id: "keep-context-util-94",
      overrides: {
        ...preservedCard,
        topology: "mixed",
        maxModelLen: baseLen,
        gpuMemoryUtilization: 0.94,
      },
      makeLabel: () => `③ 提升显存利用率至 94%（保 ${Math.round(baseLen / 1000)}K 上下文）`,
      makeDetail: (avail, req, rep) => {
        const [lo, hi] = rep.kvCapacity.usableBlocksRange;
        return avail >= req
          ? `${avail} / ${req} 块 · 余 +${avail - req} 块 [${lo}, ${hi}] · ⚠ 紧预算风险`
          : `${avail} / ${req} 块 · 还差 ${req - avail} 块 [${lo}, ${hi}]`;
      },
      matchesCurrent: () =>
        curCfg.topology === "mixed" &&
        curCfg.maxModelLen === baseLen &&
        curCfg.maxNumBatchedTokens === baseRep.effectiveConfig.maxNumBatchedTokens &&
        Math.abs(curCfg.gpuMemoryUtilization - 0.94) < 1e-4,
    },
    {
      id: "switch-pd-2p1d",
      overrides: buildCleanPdChallengeOverrides("2P1D", currentOverrides),
      makeLabel: (rep) =>
        `④ 切 2P1D · ${rep.hardware.totalNodes} 台分池联合配置（+ 上下文 8,192 · 4 序列 · 20 GiB/s）`,
      makeDetail: (avail, req) =>
        `${avail} / ${req} 块/实例 · 仅切 2P1D 保 ${Math.round(baseLen / 1000)}K 单池仍为 ${baseRep.kvCapacity.usableBlocksPerDpLane} / ${baseRep.kvCapacity.blocksNeededForMaxModelLen}`,
      matchesCurrent: () =>
        curCfg.topology === "pd" &&
        curCfg.prefillInstances === 2 &&
        curCfg.decodeInstances === 1 &&
        curCfg.maxModelLen === 8192,
    },
  ];

  return specs.map((sp): WorkbenchDeployPrescriptionSpec => {
    const rep = evalCandidate(sp.overrides);
    const resultingKvBlocks = rep.kvCapacity.usableBlocksPerDpLane;
    const requiredKvBlocks = rep.kvCapacity.blocksNeededForMaxModelLen;
    const isTightRisk = rep.canBoot && rep.blockerKind === "tight-budget-risk";
    const riskStatus: WorkbenchDeployPrescriptionSpec["riskStatus"] = rep.canSimulateLive
      ? "ready"
      : isTightRisk
        ? "tight-risk"
        : "blocked";
    return {
      id: sp.id,
      label: sp.makeLabel(rep),
      detail: sp.makeDetail(resultingKvBlocks, requiredKvBlocks, rep),
      resultingKvBlocks,
      requiredKvBlocks,
      peakConcurrentBlocks,
      usableBlocksRange: rep.kvCapacity.usableBlocksRange,
      riskStatus,
      requiresRiskOptIn: isTightRisk && !rep.canSimulateLive,
      launchable: rep.canSimulateLive,
      isActive: sp.matchesCurrent(),
      overrides: sp.overrides,
    };
  });
}

export function buildLiveHardwareViewModel(
  run: WorkbenchSimulationRun,
  snapshot: WorkbenchStageSnapshot,
  focusedReqIndex: number | null,
): {
  readonly mode: HardwareStageMode;
  readonly instances: readonly WorkbenchHardwareInstance[];
  readonly pdLinks: readonly WorkbenchPdLinkState[];
} {
  const report = run.deployment;
  const cfg = report.effectiveConfig;
  const hw = report.hardware;
  const reqByIndex = new Map<number, WorkbenchRequestAtClock>(snapshot.requests.map((r) => [r.id, r]));
  const focusedHold =
    focusedReqIndex !== null
      ? snapshot.pdLink?.heldQueue.find((h) => h.reqId === focusedReqIndex)
      : snapshot.pdLink?.heldQueue[0];
  const blockingOccupantSet = new Set<number>(focusedHold?.occupyingReqIds ?? []);

  const instances: WorkbenchHardwareInstance[] = snapshot.instances.map((inst): WorkbenchHardwareInstance => {
    const sampleRank = hw.ranks[0];
    const perNodeCards = Math.max(1, Math.ceil(hw.ranksPerInstance / Math.max(1, hw.diesPerCard)));
    const participants: WorkbenchActiveBatchParticipant[] = inst.activeBatchReqIds.map((rid) => {
      const rs = reqByIndex.get(rid);
      const phase: "prefill" | "decode" =
        inst.role === "prefill"
          ? "prefill"
          : inst.role === "decode"
            ? "decode"
            : rs?.phase === "decode"
              ? "decode"
              : "prefill";
      return {
        requestId: formatRequestLabel(rid),
        displayLabel: formatRequestLabel(rid),
        phase,
        stepTokens: rs?.stepTokensAllocated ?? (phase === "decode" ? 1 : 0),
        kvBlocksHeld: rs?.kvBlocksAllocated ?? 0,
      };
    });

    const prefillCount = participants.filter((p) => p.phase === "prefill").length;
    const decodeCount = participants.filter((p) => p.phase === "decode").length;

    const activeBatch =
      inst.busy && inst.stepIndex !== null && inst.stepStartMs !== null && inst.stepEndMs !== null
        ? {
            stepIndex: inst.stepIndex,
            stepStartMs: inst.stepStartMs,
            stepEndMs: inst.stepEndMs,
            totalStepTokens: inst.scheduledTokens,
            tokenBudgetCapacity: inst.tokenBudget,
            prefillRequestCount: prefillCount,
            decodeRequestCount: decodeCount,
            activeLayerIndex: inst.currentLayerIndex,
            ...(inst.currentLayerIndex !== null
              ? { activeLayerCode: `L${String(inst.currentLayerIndex).padStart(2, "0")}` }
              : {}),
            ...(inst.currentOpTitle ? { activeOperatorLabel: inst.currentOpTitle } : {}),
            participants,
          }
        : null;

    const sequenceSlots: WorkbenchDecodeSlotState[] | undefined =
      inst.role === "decode"
        ? Array.from({ length: Math.max(1, inst.maxSeqs) }, (_, slotIdx): WorkbenchDecodeSlotState => {
            const occ = inst.slotOccupants[slotIdx];
            if (!occ) {
              return { slotIndex: slotIdx, status: "free" };
            }
            const lbl = occ.label;
            const occReq = reqByIndex.get(occ.reqId);
            const isReserved = occ.state === "reserved-transferring" || occ.state === "reserved-waiting";
            const slotBlocks = isReserved
              ? (occReq?.targetReservedKvBlocks ?? occReq?.kvBlocksAllocated)
              : occReq?.kvBlocksAllocated;
            return {
              slotIndex: slotIdx,
              status: isReserved ? "reserved" : "occupied",
              ...(isReserved
                ? {
                    reservationPhase:
                      occ.state === "reserved-transferring" ? "transferring" : "waiting-decode",
                  }
                : {}),
              occupantRequestId: lbl,
              occupantDisplayLabel: lbl,
              ...(slotBlocks !== undefined && slotBlocks > 0 ? { kvBlocksHeld: slotBlocks } : {}),
              expectedReleaseMs: occ.expectedReleaseMs,
              remainingMs: occ.remainingMs,
              isBlockingFocusedRequest:
                blockingOccupantSet.has(occ.reqId) || focusedHold?.earliestReleaseReqId === occ.reqId,
            };
          })
        : undefined;

    const retainedPrefillKv: WorkbenchRetainedKvItem[] | undefined =
      inst.role === "prefill" && snapshot.pdLink
        ? snapshot.pdLink.heldQueue
            .filter((h) => h.heldOnInstanceId === inst.instanceId)
            .map((h): WorkbenchRetainedKvItem => {
              const payloadBytes = run._internal.pdPayloadBytesByReq[h.reqId] ?? 0;
              const payloadMiB = payloadBytes / (1024 * 1024);
              const wireMs =
                cfg.payloadGiBps > 0 ? (payloadBytes / (cfg.payloadGiBps * 1024 * 1024 * 1024)) * 1000 : 0;
              const reasonMap: WorkbenchRetainedKvItem["blockedReason"] =
                h.blockingReason === "seq"
                  ? "d-seq-full"
                  : h.blockingReason === "kv"
                    ? "d-kv-insufficient"
                    : h.blockingReason === "state_slots"
                      ? "d-state-full"
                      : "link-busy";
              const heldReq = reqByIndex.get(h.reqId);
              return {
                requestId: h.label,
                displayLabel: h.label,
                kvBlocksHeld: heldReq?.sourceKvBlocks ?? heldReq?.kvBlocksAllocated ?? h.neededDecodeBlocks,
                kvPayloadMiB: payloadMiB,
                prefillReadyAtMs: h.heldSinceMs,
                waitElapsedMs: h.waitingMs,
                estimatedWireTransferMs:
                  wireMs > 0 ? wireMs : (run.requests[h.reqId]?.durationsMs.transfer ?? 0),
                targetInstanceId: h.blockedByInstanceId,
                blockedReason: reasonMap,
                ...(h.earliestReleaseReqId !== null
                  ? { earliestSlotReleaseReqId: formatRequestLabel(h.earliestReleaseReqId) }
                  : {}),
                ...(h.expectedReleaseMs !== null ? { earliestSlotReleaseMs: h.expectedReleaseMs } : {}),
              };
            })
        : undefined;

    return {
      instanceId: inst.instanceId,
      label: inst.instanceId,
      role: inst.role,
      hardwareModelLabel: hw.cardName,
      nodeCount: Math.max(1, report.primaryPlan.placement.nodes),
      cardCount: perNodeCards,
      dieCount: hw.ranksPerInstance,
      parallelism: {
        tp: cfg.tpSize,
        dp: cfg.dpSize,
        ...(cfg.ppSize > 1 ? { pp: cfg.ppSize } : {}),
        ...(cfg.enableEp ? { ep: cfg.tpSize * cfg.dpSize } : {}),
        ...(cfg.pcpSize > 1 ? { cp: cfg.pcpSize } : {}),
      },
      maxNumSeqs: inst.maxSeqs,
      maxNumBatchedTokens: inst.tokenBudget,
      memory: {
        perRankCapacityGiB: hw.hbmGiB,
        weightGiB: sampleRank?.weightGiB ?? 0,
        runtimeGiB: sampleRank?.runtimeGiB ?? 0,
        kvBudgetGiB: sampleRank?.kvGiB ?? 0,
        freeGiB:
          inst.totalBlocks > 0
            ? Math.max(0, (sampleRank?.kvGiB ?? 0) * (1 - Math.min(1, inst.usedBlocks / inst.totalBlocks)))
            : (sampleRank?.kvGiB ?? 0),
        unbudgetedReserveGiB: sampleRank?.unbudgetedReserveGiB ?? 0,
        utilizationRatio: cfg.gpuMemoryUtilization,
        totalKvBlocks: inst.totalBlocks,
        perDpLaneKvBlocks:
          inst.dpLanes[0]?.totalBlocks ?? Math.max(1, Math.floor(inst.totalBlocks / Math.max(1, cfg.dpSize))),
        ...(inst.dpLanes.length > 0
          ? {
              dpLaneUsedKvBlocks: inst.dpLanes.map((l) => l.usedBlocks),
              dpLaneTotalKvBlocks: inst.dpLanes.map((l) => l.totalBlocks),
            }
          : {}),
        kvBytesPerBlock: report.kvCapacity.kvBytesPerBlock,
        usedKvBlocks: inst.usedBlocks,
      },
      ranks: mapRanksForInstance(hw.ranks, inst.busy, inst.usedBlocks, inst.totalBlocks, inst.dpLanes),
      activeBatch,
      ...(sequenceSlots ? { sequenceSlots } : {}),
      ...(retainedPrefillKv ? { retainedPrefillKv } : {}),
    };
  });

  const pdLinks: WorkbenchPdLinkState[] = [];
  if (run.topology === "pd" && snapshot.pdLink) {
    const link = snapshot.pdLink;
    const act = link.activeTransfer;
    const pFirst = instances.find((i) => i.role === "prefill")?.instanceId ?? "P01";
    const dFirst = instances.find((i) => i.role === "decode")?.instanceId ?? "D01";
    pdLinks.push({
      linkId: act ? `${act.fromInstanceId}->${act.toInstanceId}` : `${pFirst}->${dFirst}`,
      fromInstanceId: act ? act.fromInstanceId : pFirst,
      toInstanceId: act ? act.toInstanceId : dFirst,
      bandwidthGiBps: link.payloadGiBps,
      status: link.state,
      activeTransfers: act
        ? [
            {
              requestId: act.label,
              displayLabel: act.label,
              kvPayloadMiB: act.payloadMiB,
              startMs: act.startMs,
              endMs: act.endMs,
              durationMs: Math.max(0.01, act.endMs - act.startMs),
              progress01: act.progress,
            },
          ]
        : [],
      heldHandoffCount: link.heldQueue.length,
      statusCaption:
        link.state === "idle"
          ? `链路空闲 · 0 GiB/s（标称带宽 ${link.payloadGiBps} GiB/s）`
          : `正在传输 ${act?.label ?? ""} KV (${act ? act.payloadMiB.toFixed(1) : "0"} MiB · ${link.payloadGiBps} GiB/s)`,
    });
  }

  return {
    mode: run.topology === "pd" ? "live-pd" : "live-mixed",
    instances,
    pdLinks,
  };
}

/* ==========================================================================
   4. Queue Roster & Three Proportional Admission Rulers Mapping
   ========================================================================== */

function mapRequestStatus(r: WorkbenchRequestAtClock): WorkbenchRequestStatus {
  switch (r.phase) {
    case "unarrived":
      return "not-arrived";
    case "waiting":
      return r.wasPreempted ? "evicted" : "queued";
    case "prefill":
    case "rebuild":
      return "prefilling";
    case "waiting-transfer":
      return "kv-retained-wait";
    case "transferring":
      return "kv-transferring";
    case "waiting-decode":
      return "decode-queued";
    case "decode":
      return "decoding";
    case "stalled":
      return "evicted";
    case "completed":
      return "completed";
  }
}

function mapBlockReason(
  raw: string | null,
  phase: WorkbenchRequestAtClock["phase"],
  pdReason?: "seq" | "kv" | "state_slots" | "link-busy",
): AdmissionBlockReason | null {
  if (phase === "waiting-transfer") {
    if (pdReason === "kv") return "pd-d-kv";
    if (pdReason === "state_slots") return "pd-d-state";
    if (pdReason === "link-busy") return "pd-link-busy";
    return "pd-d-seq";
  }
  switch (raw) {
    case "tokens":
      return "tokens";
    case "seq":
      return "seq";
    case "kv":
      return "kv";
    case "evicted":
      return "evicted";
    case "boundary":
      return "boundary";
    default:
      return null;
  }
}

export function describePdHoldBlockExplanation(hold: {
  readonly heldOnInstanceId: string;
  readonly blockedByInstanceId: string;
  readonly blockingReason: "seq" | "kv" | "state_slots" | "link-busy";
  readonly neededDecodeBlocks: number;
  readonly reasonDetail?: string;
}): string {
  if (hold.blockingReason === "link-busy") {
    return `留在 ${hold.heldOnInstanceId}，${hold.reasonDetail ?? "等待跨池传输链路空闲"}`;
  }
  if (hold.blockingReason === "kv") {
    return `留在 ${hold.heldOnInstanceId}，${hold.reasonDetail ?? `等 ${hold.blockedByInstanceId} 可用 KV 块（需 ${hold.neededDecodeBlocks} 块）`}`;
  }
  if (hold.blockingReason === "state_slots") {
    return `留在 ${hold.heldOnInstanceId}，${hold.reasonDetail ?? `等 ${hold.blockedByInstanceId} 释放线性状态槽`}`;
  }
  return `留在 ${hold.heldOnInstanceId}，${hold.reasonDetail ?? `等 ${hold.blockedByInstanceId} 释放序列槽位`}`;
}

export function buildQueueAdmissionViewModel(
  run: WorkbenchSimulationRun,
  snapshot: WorkbenchStageSnapshot,
  baselineRun?: WorkbenchSimulationRun | null,
  candidateRunForDelta?: WorkbenchSimulationRun | null,
  baselineSnapshot?: WorkbenchStageSnapshot | null,
): Pick<QueueAdmissionPanelProps, "counts" | "queuePolicy" | "rulers" | "requests"> {
  const pop = snapshot.population;
  const evictedWaiting = snapshot.requests.filter((r) => r.phase === "waiting" && r.wasPreempted).length;
  const plainQueued = Math.max(0, pop.waiting - evictedWaiting);

  const counts: WorkbenchRequestCounts = {
    total: pop.total,
    notArrived: pop.unarrived,
    queued: plainQueued,
    prefilling: pop.prefill + pop.rebuild,
    kvHandoffWaiting: pop.waitingTransfer + pop.waitingDecode,
    kvTransferring: pop.transferring,
    decoding: pop.decode,
    evicted: pop.stalled + evictedWaiting,
    completed: pop.completed,
  };

  const srfCfg = run.deployment.effectiveConfig.shortRequestFirst;
  const srfEnabled = Boolean(srfCfg?.enabled);
  const srfThreshold = srfCfg?.thresholdTokens ?? 1024;

  // Detect short requests that jumped ahead of an earlier-arriving long request
  const promotedSet = new Set<number>();
  if (srfEnabled) {
    let minUnstartedLongStart = Infinity;
    for (const lc of run.requests) {
      if (lc.inputTokens > srfThreshold) {
        minUnstartedLongStart = Math.min(minUnstartedLongStart, lc.startMs);
      } else if (lc.startMs + 1e-3 < minUnstartedLongStart && minUnstartedLongStart < Infinity) {
        promotedSet.add(lc.id);
      }
    }
    // Also detect any short request whose startMs < an earlier-ID request's startMs
    let maxEarlierStart = -1;
    for (const lc of run.requests) {
      if (lc.inputTokens <= srfThreshold && lc.startMs + 1e-3 < maxEarlierStart) {
        promotedSet.add(lc.id);
      }
      maxEarlierStart = Math.max(maxEarlierStart, lc.startMs);
    }
  }

  const queuePolicy: WorkbenchQueuePolicyState = {
    mode: srfEnabled ? "short-request-first" : "fcfs",
    label: srfEnabled ? `昇腾 v0.30.0 短请求优先 (≤${srfThreshold} Tok)` : "先到先服务 (FCFS)",
    ...(srfEnabled ? { shortThresholdTokens: srfThreshold, reorderedCountAtClock: promotedSet.size } : {}),
  };

  const heldMap = new Map(snapshot.pdLink?.heldQueue.map((h) => [h.reqId, h]) ?? []);
  const hasAb = Boolean(baselineRun && candidateRunForDelta && baselineRun !== candidateRunForDelta);

  const requests: WorkbenchRequestSummary[] = snapshot.requests.map((r): WorkbenchRequestSummary => {
    const hold = heldMap.get(r.id);
    const mappedReason = mapBlockReason(r.blockedReason, r.phase, hold?.blockingReason);
    let abDelta: number | null = null;
    if (hasAb && baselineRun && candidateRunForDelta) {
      const bReq = baselineRun.requests[r.id];
      const cReq = candidateRunForDelta.requests[r.id];
      if (bReq && cReq) abDelta = cReq.endToEndMs - bReq.endToEndMs;
    }

    const isEvictedWaiting = r.wasPreempted && (r.phase === "waiting" || r.phase === "stalled");
    const effectiveWaitMs = isEvictedWaiting ? (r.evictedWaitMs ?? r.waitedMs) : r.waitedMs;
    const isRebuildingReq = r.isRebuilding || r.phase === "rebuild";
    const isTransferringKv = r.phase === "transferring";
    const sourceBlocks = isTransferringKv ? (r.sourceKvBlocks ?? r.kvBlocksAllocated) : r.kvBlocksAllocated;
    const nextOrTargetBlocks = isTransferringKv
      ? (r.targetReservedKvBlocks ?? r.kvBlocksAllocated)
      : (hold?.neededDecodeBlocks ?? Math.max(1, r.kvBlocksAllocated));

    const blockExp = hold
      ? describePdHoldBlockExplanation(hold)
      : isEvictedWaiting
        ? `因 KV 显存触顶被抢占逐出，当次逐出后等待 ${(effectiveWaitMs / 1000).toFixed(2)} s（累计驻留 ${(r.totalResidentMs / 1000).toFixed(2)} s）`
        : r.queueRank === 1 && snapshot.admission.bottleneckSummary
          ? snapshot.admission.bottleneckSummary
          : undefined;

    return {
      requestId: r.label,
      displayLabel: r.label,
      arrivalMs: run.requests[r.id]?.arrivalMs ?? 0,
      promptTokens: r.inputTokens,
      targetOutputTokens: r.outputTokens,
      prefilledTokens: isRebuildingReq ? (r.rebuiltTokens ?? r.processedInputTokens) : r.processedInputTokens,
      generatedTokens: r.emittedOutputTokens,
      status: mapRequestStatus(r),
      assignedInstanceId: r.instanceId,
      currentStepTokens: r.stepTokensAllocated,
      kvBlocksHeld: sourceBlocks,
      kvBlocksNeededNext: nextOrTargetBlocks,
      ...(isTransferringKv && r.targetReservedKvBlocks !== undefined
        ? { reservedDecodeKvBlocks: r.targetReservedKvBlocks }
        : {}),
      ...(isRebuildingReq ? { isRebuilding: true } : {}),
      ...(r.rebuildTargetTokens !== undefined ? { rebuildTargetTokens: r.rebuildTargetTokens } : {}),
      totalResidentMs: r.totalResidentMs,
      currentWaitDurationMs: effectiveWaitMs,
      ...(r.queueRank === 1 ? { isHeadOfWaitQueue: true } : {}),
      blockReason: mappedReason,
      ...(blockExp ? { blockExplanation: blockExp } : {}),
      ...(promotedSet.has(r.id) ? { promotedByShortFirst: true } : {}),
      ...(abDelta !== null ? { abCompletionDeltaMs: abDelta } : {}),
    };
  });

  const adm = snapshot.admission;
  const tokSegments: AdmissionRulerSegment[] = adm.tokenRuler.segments.map((seg) => ({
    requestId: seg.label,
    displayLabel: seg.label,
    amount: seg.tokens,
    shareOfCapacity01: Math.max(0, Math.min(1, seg.fractionOfLimit)),
    phase: seg.phase === "decode" ? "decode" : "prefill",
  }));

  const seqCap = Math.max(1, adm.seqRuler.limit);
  const activeInst = snapshot.instances.find((i) => i.instanceId === adm.instanceId) ?? snapshot.instances[0];
  const activeBatchIds = activeInst?.activeBatchReqIds ?? adm.tokenRuler.segments.map((s) => s.reqId);
  const reservedTransferIds = new Set<number>(activeInst?.reservedTransferringReqIds ?? []);
  const reservedWaitingIds = new Set<number>(activeInst?.reservedWaitingDecodeReqIds ?? []);
  const allOccupiedSeqIds: number[] = [...activeBatchIds];
  for (const rid of [...reservedTransferIds, ...reservedWaitingIds]) {
    if (!allOccupiedSeqIds.includes(rid)) allOccupiedSeqIds.push(rid);
  }
  const seqSegments: AdmissionRulerSegment[] = allOccupiedSeqIds.slice(0, adm.seqRuler.used).map((rid) => {
    const rs = snapshot.requests[rid];
    const isReservedSeq = reservedTransferIds.has(rid) || reservedWaitingIds.has(rid);
    return {
      requestId: formatRequestLabel(rid),
      displayLabel: formatRequestLabel(rid),
      amount: 1,
      shareOfCapacity01: 1 / seqCap,
      phase: isReservedSeq ? "reserved" : rs?.phase === "decode" ? "decode" : "prefill",
    };
  });

  const kvCap = Math.max(1, adm.kvRuler.totalBlocks);
  const kvSegments: AdmissionRulerSegment[] = allOccupiedSeqIds
    .map((rid) => {
      const rs = snapshot.requests[rid];
      const blks = reservedTransferIds.has(rid)
        ? (rs?.targetReservedKvBlocks ?? rs?.kvBlocksAllocated ?? 0)
        : (rs?.kvBlocksAllocated ?? 0);
      return {
        requestId: formatRequestLabel(rid),
        displayLabel: formatRequestLabel(rid),
        amount: blks,
        shareOfCapacity01: Math.min(1, blks / kvCap),
        phase: reservedTransferIds.has(rid) ? ("reserved" as const) : ("retained" as const),
      };
    })
    .filter((s) => s.amount > 0);

  const headHold = snapshot.pdLink?.heldQueue[0];
  const tokBlocked =
    adm.primaryBottleneck === "tokens" && adm.tokenRuler.blockedHead
      ? {
          requestId: adm.tokenRuler.blockedHead.label,
          displayLabel: adm.tokenRuler.blockedHead.label,
          requiredAmount: adm.tokenRuler.blockedHead.neededTokens,
          availableAmount: adm.tokenRuler.blockedHead.remainingBudget,
          deficitAmount: Math.max(
            1,
            adm.tokenRuler.blockedHead.neededTokens - adm.tokenRuler.blockedHead.remainingBudget,
          ),
          blockerSummary: `${adm.tokenRuler.blockedHead.label} 需 ${adm.tokenRuler.blockedHead.neededTokens.toLocaleString("en-US")} Tok ▸ 卡在 Token 上限外`,
        }
      : null;

  const seqBlockedHeadLabel =
    headHold?.label ??
    adm.tokenRuler.blockedHead?.label ??
    requests.find((r) => r.status === "queued")?.displayLabel;
  const seqBlocked =
    adm.seqRuler.blocked && seqBlockedHeadLabel
      ? {
          requestId: seqBlockedHeadLabel,
          displayLabel: seqBlockedHeadLabel,
          requiredAmount: 1,
          availableAmount: Math.max(0, adm.seqRuler.limit - adm.seqRuler.used),
          deficitAmount: 1,
          blockerSummary: `${seqBlockedHeadLabel} 需 1 槽位 ▸ ${adm.instanceId} 序列槽已满`,
        }
      : null;

  const kvBlocked =
    adm.kvRuler.blocked && seqBlockedHeadLabel
      ? {
          requestId: seqBlockedHeadLabel,
          displayLabel: seqBlockedHeadLabel,
          requiredAmount: Math.max(1, adm.kvRuler.headNeededBlocks),
          availableAmount: Math.max(0, adm.kvRuler.totalBlocks - adm.kvRuler.usedBlocks),
          deficitAmount: Math.max(
            1,
            adm.kvRuler.headNeededBlocks - Math.max(0, adm.kvRuler.totalBlocks - adm.kvRuler.usedBlocks),
          ),
          blockerSummary: `${seqBlockedHeadLabel} 需 ${adm.kvRuler.headNeededBlocks} 块 ▸ KV 余量不足`,
        }
      : null;

  const baseAdm = hasAb && baselineSnapshot ? baselineSnapshot.admission : null;

  const rulers: readonly AdmissionRulerState[] = [
    {
      resource: "tokens",
      label: "本步 Token 预算",
      used: adm.tokenRuler.used,
      capacity: adm.tokenRuler.limit,
      unit: "Tok",
      isLimiting: adm.primaryBottleneck === "tokens",
      ...(baseAdm
        ? {
            baselineUsed: baseAdm.tokenRuler.used,
            baselineCapacity: baseAdm.tokenRuler.limit,
            baselineIsLimiting: baseAdm.primaryBottleneck === "tokens",
          }
        : {}),
      targetInstanceId: adm.instanceId,
      associatedKnobId: "maxNumBatchedTokens",
      segments: tokSegments,
      blockedHeadDemand: tokBlocked,
    },
    {
      resource: "sequences",
      label: "并发序列槽位",
      used: adm.seqRuler.used,
      capacity: adm.seqRuler.limit,
      unit: "条",
      isLimiting: adm.seqRuler.blocked || adm.primaryBottleneck === "seq",
      ...(baseAdm
        ? {
            baselineUsed: baseAdm.seqRuler.used,
            baselineCapacity: baseAdm.seqRuler.limit,
            baselineIsLimiting: baseAdm.seqRuler.blocked || baseAdm.primaryBottleneck === "seq",
          }
        : {}),
      targetInstanceId: adm.instanceId,
      associatedKnobId: run.topology === "pd" ? "pdRatio" : "maxNumSeqs",
      segments: seqSegments,
      blockedHeadDemand: seqBlocked,
    },
    {
      resource: "kv-blocks",
      label: "KV 显存块容量",
      used: adm.kvRuler.usedBlocks,
      capacity: adm.kvRuler.totalBlocks,
      unit: "块",
      isLimiting:
        adm.kvRuler.blocked || adm.primaryBottleneck === "kv" || adm.primaryBottleneck === "evicted",
      ...(baseAdm
        ? {
            baselineUsed: baseAdm.kvRuler.usedBlocks,
            baselineCapacity: baseAdm.kvRuler.totalBlocks,
            baselineIsLimiting:
              baseAdm.kvRuler.blocked ||
              baseAdm.primaryBottleneck === "kv" ||
              baseAdm.primaryBottleneck === "evicted",
          }
        : {}),
      targetInstanceId: adm.instanceId,
      associatedKnobId: "gpuMemoryUtilization",
      segments: kvSegments,
      blockedHeadDemand: kvBlocked,
    },
  ];

  return { counts, queuePolicy, rulers, requests };
}

/* ==========================================================================
   5. Active Layer Spine & 2D Orthogonal Operator Section Mapping
   ========================================================================== */

function normalizeLayerArchKind(raw: string): LayerArchKind {
  switch (raw) {
    case "Dense":
      return "Dense";
    case "DSA":
      return "DSA";
    case "MLA":
      return "MLA";
    case "MoE":
      return "MoE";
    case "DSA·MoE":
      return "DSA+MoE";
    case "MLA·MoE":
      return "MLA+MoE";
    default:
      return "Hybrid";
  }
}

export function mapOperatorSemanticKind(op: CompiledStepOperation): OperatorSemanticKind {
  if (op.isVocabHead || op.family === "out" || op.semanticOp === "lm_head") return "vocab-head";
  if (
    op.family === "comm" ||
    op.stage === "communication" ||
    op.semanticOp.startsWith("collective_") ||
    op.semanticOp.startsWith("mc2_")
  ) {
    return "comm-reduce";
  }
  if (op.semanticOp === "index_linear" || op.semanticOp === "index_scores" || op.family === "index") {
    return "sparse-index";
  }
  if (
    op.semanticOp === "attention_core" ||
    op.semanticOp === "linear_state" ||
    op.semanticOp === "causal_conv"
  ) {
    return "attention";
  }
  if (
    op.stage === "projection" ||
    op.semanticOp === "attention_linear" ||
    op.semanticOp === "attention_gate" ||
    op.semanticOp === "rms_norm" ||
    op.semanticOp.startsWith("mhc_") ||
    op.semanticOp === "input_quant" ||
    op.semanticOp === "route_quant" ||
    op.semanticOp === "route_local_reorder" ||
    op.semanticOp === "route_local_restore" ||
    op.semanticOp === "route_weighted_combine" ||
    op.semanticOp === "expert_activation" ||
    op.semanticOp === "expert_activation_quant" ||
    op.semanticOp === "ffn_activation"
  ) {
    return "norm-proj";
  }
  switch (op.family) {
    case "proj":
    case "att":
    case "state":
      return "norm-proj";
    case "route":
      return "moe-router";
    case "ffn":
      return op.moe &&
        (op.semanticOp === "expert_gate_up" ||
          op.semanticOp === "expert_down" ||
          op.semanticOp === "expert_fused")
        ? "moe-experts"
        : "dense-ffn";
    case "up":
      return "dense-ffn";
  }
}

function mapOperatorChannel(kind: OperatorSemanticKind): SemanticChannelKind {
  switch (kind) {
    case "attention":
    case "sparse-index":
      return "kv";
    case "moe-router":
    case "moe-experts":
    case "norm-proj":
    case "dense-ffn":
      return "weight";
    case "comm-reduce":
      return "comm";
    case "vocab-head":
      return "token";
  }
}

function mapCostBasisSource(basis: string, family?: string): OperatorCostBasisSource {
  if (family === "comm" || basis === "communication" || basis === "hccl") return "comm-model";
  if (basis === "sample" || basis === "interpolation" || basis === "measured" || basis === "sampled") {
    return "kernel-sampled";
  }
  if (basis === "proxy" || basis === "roofline" || basis === "analytic") return "roofline-derived";
  return "estimated";
}

export function formatCommPayloadBytes(payloadBytes: number): string {
  const safeBytes = Math.max(0, payloadBytes);
  if (safeBytes < 1024) {
    return `${Math.round(safeBytes).toLocaleString("en-US")} B`;
  }
  if (safeBytes < 1024 * 1024) {
    return `${(safeBytes / 1024).toFixed(2)} KiB`;
  }
  return `${(safeBytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export interface AttentionKvContextMetrics {
  /** Sum of valid historical + current-step KV tokens across active sequences in the batch. */
  readonly validBatchKvTokens: number;
  /** Per-sequence valid KV lengths in the active batch (`L_i`), used for exact `∑ min(L_i, sparseTopK)`. */
  readonly activeSeqKvLengths: readonly number[];
  /** Allocated KV block capacity (`usedBlocks * blockSize`) on the instance. */
  readonly allocatedBlockCapacityTokens: number;
  readonly usedBlocks: number;
}

export function buildOperatorOrthogonalGeometry(
  op: CompiledStepOperation,
  layer: CompiledLayerSlice,
  batchTokens: number,
  kvContextOrTotalTokens: number | AttentionKvContextMetrics,
  hiddenSize: number,
): OperatorOrthogonalGeometry {
  const kind = mapOperatorSemanticKind(op);
  const rows = op.rows > 0 ? op.rows : Math.max(1, batchTokens);
  const tp = op.parallelism.tpSize;
  const ep = op.parallelism.epWorldSize;

  const kvCtx: AttentionKvContextMetrics =
    typeof kvContextOrTotalTokens === "number"
      ? {
          validBatchKvTokens: kvContextOrTotalTokens,
          activeSeqKvLengths: [],
          allocatedBlockCapacityTokens: kvContextOrTotalTokens,
          usedBlocks: 0,
        }
      : kvContextOrTotalTokens;

  if (kind === "attention") {
    const validKv = Math.max(rows, kvCtx.validBatchKvTokens);
    const attendedKv =
      op.sparseTopK !== undefined && op.sparseTopK > 0
        ? kvCtx.activeSeqKvLengths.length > 0
          ? Math.min(
              validKv,
              kvCtx.activeSeqKvLengths.reduce((sum, seqLen) => sum + Math.min(seqLen, op.sparseTopK!), 0),
            )
          : Math.min(validKv, op.sparseTopK)
        : validKv;
    const tpPart = tp > 1 ? `TP${tp} 头切分` : null;
    const capPart =
      kvCtx.usedBlocks > 0
        ? `已分配 ${kvCtx.usedBlocks} 块 (${kvCtx.allocatedBlockCapacityTokens.toLocaleString("en-US")} 容量)`
        : null;
    const partLabel = [tpPart, capPart].filter(Boolean).join(" · ");

    return {
      inputShape: [rows, hiddenSize],
      inputAxisLabels: ["T", "H"],
      outputShape: [rows, hiddenSize],
      ...(tp > 1 ? { partitionAxis: "col" as const } : {}),
      ...(partLabel ? { partitionLabel: partLabel } : {}),
      attentionSpan: {
        queryTokens: rows,
        totalCachedKvTokens: validKv,
        effectiveAttendedKvTokens: Math.max(1, attendedKv),
        ...(kvCtx.allocatedBlockCapacityTokens > 0
          ? { allocatedBlockCapacityTokens: kvCtx.allocatedBlockCapacityTokens }
          : {}),
        ...(layer.reusedIndexFrom !== undefined ? { reusedIndexFromLayer: layer.reusedIndexFrom } : {}),
        ...(layer.attentionKind === "dsa" || (op.sparseTopK !== undefined && op.sparseTopK > 0)
          ? { isSparseFootprintEstimate: true }
          : {}),
      },
    };
  }

  if (kind === "sparse-index") {
    const validKv = Math.max(rows, kvCtx.validBatchKvTokens);
    const sparseCap = op.sparseTopK ?? 2048;
    const attendedKv =
      kvCtx.activeSeqKvLengths.length > 0
        ? Math.min(
            validKv,
            kvCtx.activeSeqKvLengths.reduce((sum, seqLen) => sum + Math.min(seqLen, sparseCap), 0),
          )
        : Math.min(validKv, sparseCap);
    return {
      inputShape: [rows, hiddenSize],
      inputAxisLabels: ["T", "H"],
      ...(op.dims.length >= 2 ? { weightShape: op.dims.slice(0, 2) } : {}),
      outputShape: [rows, sparseCap],
      ...(layer.reusedIndexFrom !== undefined
        ? {
            attentionSpan: {
              queryTokens: rows,
              totalCachedKvTokens: validKv,
              effectiveAttendedKvTokens: Math.max(1, attendedKv),
              ...(kvCtx.allocatedBlockCapacityTokens > 0
                ? { allocatedBlockCapacityTokens: kvCtx.allocatedBlockCapacityTokens }
                : {}),
              reusedIndexFromLayer: layer.reusedIndexFrom,
              isSparseFootprintEstimate: true,
            },
          }
        : {}),
    };
  }

  if ((kind === "moe-router" || kind === "moe-experts") && layer.moe) {
    const tokenRows = Math.max(1, batchTokens);
    const dispatchedTokens =
      kind === "moe-experts" && op.rows >= tokenRows * layer.moe.topK * 0.5
        ? op.rows
        : tokenRows * layer.moe.topK;
    const avgTok = dispatchedTokens / Math.max(1, layer.moe.numExperts);
    return {
      inputShape: [tokenRows, hiddenSize],
      inputAxisLabels: ["T", "H"],
      ...(kind === "moe-experts"
        ? { weightShape: [layer.moe.numExperts, layer.moe.moeIntermediate] }
        : { outputShape: [tokenRows, layer.moe.topK] }),
      ...(ep > 1
        ? { partitionAxis: "expert" as const, partitionLabel: `EP${ep} 专家分片` }
        : tp > 1
          ? { partitionAxis: "col" as const, partitionLabel: `TP${tp} 张量切分` }
          : {}),
      moeRouting: {
        totalRoutedExperts: layer.moe.numExperts,
        topK: layer.moe.topK,
        sharedExperts: layer.moe.numSharedExperts,
        epDegree: ep,
        avgTokensPerSelectedExpert: avgTok,
      },
    };
  }

  if (kind === "comm-reduce") {
    const tokenRows = Math.max(1, batchTokens);
    const commMeta = op.communication;
    const rawDomain = (
      commMeta?.domain ??
      op.commDomain ??
      (op.parallelism.domain !== "local" ? op.parallelism.domain : "TP")
    ).toLowerCase();
    const group: "TP" | "EP" | "PP" | "DP" =
      rawDomain === "ep" ? "EP" : rawDomain === "dp" ? "DP" : rawDomain === "pp" ? "PP" : "TP";
    const ranks = Math.max(
      2,
      commMeta?.participantRanks ??
        op.participantRanks ??
        op.parallelism.participantRanks ??
        (group === "EP" ? ep : group === "DP" ? op.parallelism.dpSize : tp),
    );
    const rawPrim = commMeta?.primitive ?? op.commPrimitive;
    const primitive: "AllReduce" | "AllGather" | "ReduceScatter" | "AllToAll" =
      rawPrim === "alltoallv" ||
      rawPrim === "mc2_dispatch" ||
      rawPrim === "mc2_combine" ||
      op.semanticOp === "collective_all_to_all" ||
      op.semanticOp.startsWith("mc2_")
        ? "AllToAll"
        : rawPrim === "allGather" || op.semanticOp === "collective_all_gather"
          ? "AllGather"
          : rawPrim === "reduceScatter" || op.semanticOp === "collective_reduce_scatter"
            ? "ReduceScatter"
            : "AllReduce";

    // Strictly read authoritative communication byte count — zero magnitude threshold guessing!
    const payloadBytes = Math.max(0, commMeta?.payloadBytes ?? op.payloadBytes ?? op.rows);
    const payloadMiB = payloadBytes / (1024 * 1024);
    const payloadLabel = formatCommPayloadBytes(payloadBytes);
    const isSubMegabyteControlMsg = payloadBytes > 0 && payloadBytes < tokenRows * hiddenSize;
    const isSmallDisplayPayload = payloadBytes < 1024 * 1024 * 0.01;

    return {
      inputShape: isSubMegabyteControlMsg ? [Math.max(1, Math.round(payloadBytes))] : [tokenRows, hiddenSize],
      inputAxisLabels: isSubMegabyteControlMsg ? ["B"] : ["T", "H"],
      outputShape: isSubMegabyteControlMsg
        ? [Math.max(1, Math.round(payloadBytes))]
        : [tokenRows, hiddenSize],
      partitionAxis: group === "EP" ? "expert" : group === "DP" ? "row" : "col",
      partitionLabel: isSmallDisplayPayload
        ? `${group}${ranks} 通信 (${payloadLabel})`
        : `${group}${ranks} 归约`,
      collectiveComm: {
        primitive,
        parallelGroup: group,
        participantRanks: ranks,
        payloadMiB,
        payloadBytes,
        payloadLabel,
      },
    };
  }

  const d0 = op.dims[0] ?? hiddenSize;
  const d1 = op.dims[1] ?? hiddenSize;
  const isRowPartitioned = op.opPhase === "attn_out_proj" || op.semanticOp === "ffn_down";
  return {
    inputShape: [rows, d0],
    inputAxisLabels: ["T", "D"],
    weightShape: [d0, d1],
    outputShape: [rows, d1],
    ...(tp > 1
      ? {
          partitionAxis: isRowPartitioned ? ("row" as const) : ("col" as const),
          partitionLabel: isRowPartitioned ? `TP${tp} 行切分` : `TP${tp} 分片`,
        }
      : {}),
  };
}

export function formatRequestLivePhaseChinese(
  reqSnap: WorkbenchRequestAtClock | undefined,
  targetInstanceId?: string,
): string {
  if (!reqSnap) return "等待调度中";
  const instPrefix = reqSnap.instanceId
    ? `${reqSnap.instanceId} `
    : targetInstanceId
      ? `${targetInstanceId} `
      : "";
  switch (reqSnap.phase) {
    case "unarrived":
      return "尚未到达服务入口";
    case "waiting":
      return reqSnap.wasPreempted
        ? `KV 抢占逐出等待重排（当次已等 ${((reqSnap.evictedWaitMs ?? reqSnap.waitedMs) / 1000).toFixed(2)} s · 累计驻留 ${(reqSnap.totalResidentMs / 1000).toFixed(2)} s）`
        : `在等待队列排队（已等 ${(reqSnap.waitedMs / 1000).toFixed(2)} s）`;
    case "prefill":
      return `在 ${reqSnap.instanceId ?? "预填实例"} 执行预填`;
    case "rebuild":
      return `在 ${reqSnap.instanceId ?? "实例"} 恢复重算前缀 KV`;
    case "waiting-transfer":
      return `在 ${reqSnap.instanceId ?? "P 端"} 留存 KV 等待跨池拉取`;
    case "transferring":
      return "正在跨池链路传输 KV 缓存";
    case "waiting-decode":
      return `已抵达 ${instPrefix}等待下一生成步入批${reqSnap.waitedMs > 0.05 ? `（已等 ${reqSnap.waitedMs.toFixed(2)} ms）` : ""}`;
    case "decode":
      return `在 ${reqSnap.instanceId ?? "生成实例"} 执行解码`;
    case "stalled":
      return "因 KV 显存抢占暂停，等待释放后恢复";
    case "completed":
      return "已完成全部输出并返回";
  }
}

const LOCALIZED_BOTTLENECK_REASONS: Readonly<Record<string, string>> = {
  tokens: "本步 Token 预算已满",
  seq: "并发序列槽位已满",
  kv: "可用 KV 显存块不足",
  evicted: "KV 显存触顶抢占逐出待重排",
  stalled: "KV 显存抢占暂停待恢复",
  rebuild: "被抢占前缀重算恢复中",
  boundary: "等待下步调度边界",
  state_slots: "线性注意力状态槽已满",
  "link-busy": "跨池传输链路繁忙",
  "p-admission": "预填池准入受限",
  "d-admission": "生成池准入受限",
  none: "等待下步调度边界",
};

export function localizeNonParticipationNotice(rawNotice: string): string {
  const phaseReplacements: ReadonlyArray<readonly [RegExp, string]> = [
    [/处于\s+waiting-decode\s+状态/g, "已传完 KV 抵达生成端、等待下一解码步组批"],
    [/处于\s+(?:transferring|transferring-kv)\s+状态/g, "正在跨池链路传输 KV 缓存"],
    [/处于\s+(?:waiting-transfer|holding-kv)\s+状态/g, "已在预填端完成预填并留存 KV 等待拉取"],
    [/处于\s+unarrived\s+状态/g, "尚未到达服务入口"],
    [/处于\s+(?:stalled|evicted)\s+状态/g, "处于 KV 抢占逐出待重排恢复状态"],
    [/处于\s+rebuild\s+状态/g, "处于被抢占前缀重算恢复状态"],
    [/处于\s+completed\s+状态/g, "已完成全部生成并返回"],
    [/处于\s+prefill\s+状态/g, "正在另一实例执行预填"],
    [/处于\s+decode\s+状态/g, "正在另一实例执行解码"],
    [/处于\s+waiting\s+状态/g, "正在入口队列排队等待准入"],
  ];
  let out = rawNotice;
  for (const [pattern, replacement] of phaseReplacements) {
    out = out.replace(pattern, replacement);
  }
  return out.replace(/受阻原因：([a-z][a-z0-9_-]*)(?=[\s，。；、）),.]|$)/gi, (_, code: string) => {
    const mapped = LOCALIZED_BOTTLENECK_REASONS[code.toLowerCase()];
    return `受阻原因：${mapped ?? "调度资源受限"}`;
  });
}

const FIXED_STEP_PIPELINE_STAGES: ReadonlyArray<{
  readonly stageId: "norm-proj" | "sparse-index" | "attention" | "moe-experts" | "comm-reduce";
  readonly kind: OperatorSemanticKind;
  readonly label: string;
  readonly semanticChannel: SemanticChannelKind;
}> = [
  { stageId: "norm-proj", kind: "norm-proj", label: "归一化与投影", semanticChannel: "weight" },
  { stageId: "sparse-index", kind: "sparse-index", label: "稀疏索引", semanticChannel: "kv" },
  { stageId: "attention", kind: "attention", label: "注意力核心", semanticChannel: "kv" },
  { stageId: "moe-experts", kind: "moe-experts", label: "前馈 / MoE 专家", semanticChannel: "weight" },
  { stageId: "comm-reduce", kind: "comm-reduce", label: "集合通信归约", semanticChannel: "comm" },
];

function mapSemanticKindToPipelineStageId(
  kind: OperatorSemanticKind,
): "norm-proj" | "sparse-index" | "attention" | "moe-experts" | "comm-reduce" {
  switch (kind) {
    case "norm-proj":
    case "vocab-head":
      return "norm-proj";
    case "sparse-index":
      return "sparse-index";
    case "attention":
      return "attention";
    case "moe-router":
    case "moe-experts":
    case "dense-ffn":
      return "moe-experts";
    case "comm-reduce":
      return "comm-reduce";
  }
}

export function buildStepAggregatedOperators(options: {
  readonly run: WorkbenchSimulationRun;
  readonly snapshot: WorkbenchStageSnapshot;
  readonly validBatchKvTokens: number;
  readonly baselineSnapshot?: WorkbenchStageSnapshot | null | undefined;
}): {
  readonly stepProgress01: number;
  readonly stepDurationMs: number;
  readonly stepAggregatedOperators: readonly WorkbenchStepAggregatedOperator[];
} {
  const { run, snapshot, validBatchKvTokens, baselineSnapshot } = options;
  const ac = snapshot.activeComputation;
  const compiled = ac.compiledClock;
  const stepStart = ac.stepStartMs ?? snapshot.clockMs;
  const stepEnd = ac.stepEndMs ?? snapshot.clockMs;
  const rawSpanMs = Math.max(0, stepEnd - stepStart);
  const stepDurationMs = compiled ? Math.max(rawSpanMs, compiled.stepDurationMs) : rawSpanMs;
  const elapsedInStepMs =
    stepDurationMs > 1e-6 ? Math.max(0, Math.min(stepDurationMs, snapshot.clockMs - stepStart)) : 0;
  const stepProgress01 =
    stepDurationMs > 1e-6 ? Math.max(0, Math.min(1, elapsedInStepMs / stepDurationMs)) : 0;

  const totalsMs: Record<string, number> = {
    "norm-proj": 0,
    "sparse-index": 0,
    attention: 0,
    "moe-experts": 0,
    "comm-reduce": 0,
  };
  const completedMs: Record<string, number> = {
    "norm-proj": 0,
    "sparse-index": 0,
    attention: 0,
    "moe-experts": 0,
    "comm-reduce": 0,
  };

  if (compiled) {
    for (const op of compiled.operations) {
      const stageId = mapSemanticKindToPipelineStageId(mapOperatorSemanticKind(op));
      totalsMs[stageId] = (totalsMs[stageId] ?? 0) + op.durationMs;
      const done = Math.max(0, Math.min(op.durationMs, elapsedInStepMs - op.startOffsetMs));
      completedMs[stageId] = (completedMs[stageId] ?? 0) + done;
    }
  }

  let baseTotalsMs: Record<string, number> | null = null;
  const baseCompiled = baselineSnapshot?.activeComputation.compiledClock ?? null;
  if (baseCompiled) {
    baseTotalsMs = {
      "norm-proj": 0,
      "sparse-index": 0,
      attention: 0,
      "moe-experts": 0,
      "comm-reduce": 0,
    };
    for (const op of baseCompiled.operations) {
      const stageId = mapSemanticKindToPipelineStageId(mapOperatorSemanticKind(op));
      baseTotalsMs[stageId] = (baseTotalsMs[stageId] ?? 0) + op.durationMs;
    }
  }

  const sumAllStagesMs = Object.values(totalsMs).reduce((s, v) => s + v, 0);
  const denomMs = sumAllStagesMs > 1e-6 ? sumAllStagesMs : Math.max(1e-6, stepDurationMs);
  const cfg = run.deployment.effectiveConfig;
  const hw = run.deployment.hardware;
  const physicalCardsPerInstance = Math.max(1, Math.ceil(hw.ranksPerInstance / Math.max(1, hw.diesPerCard)));
  const model = run.deployment.model;
  const moeSample = model.spec.layers.find((l) => l.mlp.kind === "moe");
  const sparseTopK = compiled?.layers.find((l) => l.sparseTopK !== undefined && l.sparseTopK > 0)?.sparseTopK;
  const batchTok = ac.scheduledTokens;

  const describeStage = (
    stageId: "norm-proj" | "sparse-index" | "attention" | "moe-experts" | "comm-reduce",
    durMs: number,
  ): string => {
    switch (stageId) {
      case "norm-proj":
        return `QKV / O 投影与归一化${compiled?.hasVocabHead ? " + 词表输出头" : ""} · ${batchTok.toLocaleString("en-US")} Tok`;
      case "sparse-index":
        return durMs > 1e-5
          ? `DSA 稀疏索引筛选与跨层复用${sparseTopK ? ` · Top-${sparseTopK}` : ""}`
          : "稠密全上下文（无稀疏索引开销）";
      case "attention":
        return `Q(${batchTok.toLocaleString("en-US")}) × KV(${validBatchKvTokens.toLocaleString("en-US")}) · TP${cfg.tpSize} 头切分`;
      case "moe-experts":
        return moeSample && moeSample.mlp.kind === "moe"
          ? `Top-${moeSample.mlp.topK}/${moeSample.mlp.numExperts} 路由专家${moeSample.mlp.numSharedExperts > 0 ? ` + ${moeSample.mlp.numSharedExperts} 共享` : ""}`
          : "稠密 FFN 门控升维与降维投影";
      case "comm-reduce":
        if (physicalCardsPerInstance <= 1) {
          return cfg.tpSize > 1 ? `TP${cfg.tpSize} 同卡双 Die 集合归约` : "单 Die 本地执行（无跨卡归约）";
        }
        return `TP${cfg.tpSize}${cfg.enableEp ? ` / EP${cfg.tpSize * cfg.dpSize}` : ""} 跨卡集合归约`;
    }
  };

  const stepAggregatedOperators: WorkbenchStepAggregatedOperator[] = FIXED_STEP_PIPELINE_STAGES.map(
    (st): WorkbenchStepAggregatedOperator => {
      const dur = totalsMs[st.stageId] ?? 0;
      const done = completedMs[st.stageId] ?? 0;
      const baseDur = baseTotalsMs ? (baseTotalsMs[st.stageId] ?? 0) : null;
      const abDeltaPct =
        baseDur !== null && baseDur > 1e-5 && Math.abs(dur - baseDur) > 1e-4
          ? ((dur - baseDur) / baseDur) * 100
          : null;
      return {
        stageId: st.stageId,
        kind: st.kind,
        label: st.label,
        semanticChannel: st.semanticChannel,
        totalDurationMs: dur,
        shareOfStep01: sumAllStagesMs > 1e-6 ? Math.max(0, Math.min(1, dur / denomMs)) : 0,
        completedProgress01: dur > 1e-6 ? Math.max(0, Math.min(1, done / dur)) : 0,
        summary: describeStage(st.stageId, dur),
        abDeltaPct,
      };
    },
  );

  return {
    stepProgress01,
    stepDurationMs,
    stepAggregatedOperators,
  };
}

export function buildLayerOperatorViewModel(
  run: WorkbenchSimulationRun,
  snapshot: WorkbenchStageSnapshot,
  focus: WorkbenchFocusTarget,
  baselineSnapshot?: WorkbenchStageSnapshot | null,
  preservedRequestFocus?: Extract<WorkbenchFocusTarget, { readonly kind: "request" }> | null,
): Omit<
  LayerOperatorSectionProps,
  | "focus"
  | "inspectedOperatorId"
  | "onSelectLayer"
  | "onSelectOperator"
  | "onZoomTimelineWindow"
  | "onOpenFullArchitecture"
> {
  const ac = snapshot.activeComputation;
  const compiled = ac.compiledClock;
  const stepStart = ac.stepStartMs ?? snapshot.clockMs;
  const stepEnd = ac.stepEndMs ?? snapshot.clockMs;
  const hiddenSize = run.deployment.model.spec.hidden;
  const blockSize = Math.max(1, run.deployment.kvCapacity.blockSizeTokens);
  const activeInst = snapshot.instances.find((i) => i.instanceId === ac.instanceId);
  const usedBlocksOnInst = activeInst?.usedBlocks ?? 0;
  const allocatedBlockCapacityTokens = usedBlocksOnInst * blockSize;

  const activeSeqKvLengths: number[] = [];
  for (const rid of ac.activeBatchReqIds) {
    const r = snapshot.requests[rid];
    if (!r) continue;
    const seqKv =
      r.phase === "decode"
        ? r.inputTokens + r.emittedOutputTokens + Math.max(1, r.stepTokensAllocated)
        : Math.max(
            r.stepTokensAllocated,
            Math.min(r.inputTokens, r.processedInputTokens + r.stepTokensAllocated),
          );
    if (seqKv > 0) activeSeqKvLengths.push(seqKv);
  }
  const validBatchKvTokens =
    activeSeqKvLengths.length > 0
      ? activeSeqKvLengths.reduce((s, v) => s + v, 0)
      : Math.max(ac.scheduledTokens, allocatedBlockCapacityTokens);

  const kvContext: AttentionKvContextMetrics = {
    validBatchKvTokens,
    activeSeqKvLengths,
    allocatedBlockCapacityTokens,
    usedBlocks: usedBlocksOnInst,
  };

  const focusedReqIdx = extractFocusedReqIndex(focus, preservedRequestFocus);
  const focusedReqLabel = focusedReqIdx !== null ? formatRequestLabel(focusedReqIdx) : null;
  const focusedInBatch = focusedReqIdx !== null && ac.activeBatchReqIds.includes(focusedReqIdx);
  const activeOccupantLabels = ac.activeBatchReqIds.map(formatRequestLabel);

  let nonParticipantExplanation: NonParticipantBatchExplanation | null = null;
  if (focusedReqIdx !== null && focusedReqLabel && !focusedInBatch) {
    const reqSnap = snapshot.requests[focusedReqIdx];
    const hold = snapshot.pdLink?.heldQueue.find((h) => h.reqId === focusedReqIdx);
    const stateSummary = hold
      ? hold.blockingReason === "link-busy"
        ? `已在 ${hold.heldOnInstanceId} 完成预填并留存 KV，等待跨池传输链路空闲`
        : hold.blockingReason === "kv"
          ? `已在 ${hold.heldOnInstanceId} 完成预填并留存 KV，等待 ${hold.blockedByInstanceId} 可用 KV 块（需 ${hold.neededDecodeBlocks} 块）`
          : hold.blockingReason === "state_slots"
            ? `已在 ${hold.heldOnInstanceId} 完成预填并留存 KV，等待 ${hold.blockedByInstanceId} 线性状态槽`
            : `已在 ${hold.heldOnInstanceId} 完成预填并留存 KV，等待 ${hold.blockedByInstanceId} 序列槽位`
      : formatRequestLivePhaseChinese(reqSnap, ac.instanceId);

    const earliestRel =
      hold?.expectedReleaseMs ?? activeInst?.slotOccupants[0]?.expectedReleaseMs ?? undefined;
    const rawDetail =
      ac.nonParticipationNotice ??
      `当前展示 ${ac.instanceId} 正在执行的占用批次（${activeOccupantLabels.join(", ") || "空闲"}），用以说明谁占用了 ${focusedReqLabel} 等待的资源。`;

    nonParticipantExplanation = {
      focusedRequestId: focusedReqLabel,
      focusedRequestDisplayLabel: focusedReqLabel,
      focusedRequestStateSummary: stateSummary,
      activeOccupantLabels,
      ...(earliestRel !== undefined ? { earliestReleaseMs: earliestRel } : {}),
      headline: `${focusedReqLabel} 未参与本批计算`,
      detail: localizeNonParticipationNotice(rawDetail),
    };
  }

  const currentClockLayerIdx = ac.currentLayer?.layerIndex ?? null;
  const inspectedLayerIdx =
    focus.kind === "layer" || focus.kind === "operator"
      ? Math.max(0, Math.min(run.deployment.model.spec.numLayers - 1, focus.layerIndex))
      : currentClockLayerIdx;

  const numLayers = run.deployment.model.spec.numLayers;
  const layers: WorkbenchLayerSpineItem[] = compiled
    ? compiled.layers.map((ls): WorkbenchLayerSpineItem => {
        const state: WorkbenchLayerSpineItem["state"] =
          currentClockLayerIdx === null
            ? "pending"
            : ls.layerIndex < currentClockLayerIdx
              ? "completed"
              : ls.layerIndex === currentClockLayerIdx
                ? "active"
                : "pending";
        return {
          layerIndex: ls.layerIndex,
          code: `L${String(ls.layerIndex).padStart(2, "0")}`,
          archKind: normalizeLayerArchKind(ls.archKind),
          durationMs: ls.durationMs,
          shareOfStep01: Math.max(0, Math.min(1, ls.shareOfStepPct / 100)),
          state,
          ...(ls.reusedIndexFrom !== undefined ? { reusedIndexFromLayer: ls.reusedIndexFrom } : {}),
        };
      })
    : Array.from({ length: numLayers }, (_, idx): WorkbenchLayerSpineItem => {
        const specLayer = run.deployment.model.spec.layers[idx];
        const att = specLayer?.attention.kind;
        const isMoe = specLayer?.mlp.kind === "moe";
        const arch: LayerArchKind =
          att === "dsa"
            ? isMoe
              ? "DSA+MoE"
              : "DSA"
            : att === "mla"
              ? isMoe
                ? "MLA+MoE"
                : "MLA"
              : isMoe
                ? "MoE"
                : "Dense";
        return {
          layerIndex: idx,
          code: `L${String(idx).padStart(2, "0")}`,
          archKind: arch,
          durationMs: 0,
          shareOfStep01: 1 / Math.max(1, numLayers),
          state: "pending",
          ...(specLayer?.attention.reusedIndexFrom !== undefined
            ? { reusedIndexFromLayer: specLayer.attention.reusedIndexFrom }
            : {}),
        };
      });

  const targetSlice =
    compiled && inspectedLayerIdx !== null ? (compiled.layers[inspectedLayerIdx] ?? null) : null;
  const baseCompiled = baselineSnapshot?.activeComputation.compiledClock ?? null;
  const baseSlice =
    baseCompiled && targetSlice ? (baseCompiled.layers[targetSlice.layerIndex] ?? null) : null;
  const baseBatchTokens = baselineSnapshot?.activeComputation.scheduledTokens ?? 0;

  const activeLayerProfile: WorkbenchLayerExecutionProfile | null = targetSlice
    ? {
        layerIndex: targetSlice.layerIndex,
        code: `L${String(targetSlice.layerIndex).padStart(2, "0")}`,
        archKind: normalizeLayerArchKind(targetSlice.archKind),
        totalDurationMs: targetSlice.durationMs,
        stepOffsetWindowMs: [targetSlice.startOffsetMs, targetSlice.endOffsetMs],
        globalClockWindowMs: [stepStart + targetSlice.startOffsetMs, stepStart + targetSlice.endOffsetMs],
        operators: targetSlice.operations.map((op): WorkbenchOperatorProfile => {
          const semKind = mapOperatorSemanticKind(op);
          const opId = `L${targetSlice.layerIndex}-op${op.opIndex}-${op.semanticOp}`;
          const baseOp = baseSlice?.operations.find(
            (bo) => bo.semanticOp === op.semanticOp && bo.nthInFamily === op.nthInFamily,
          );
          const abComparison =
            baseOp && baseOp.durationMs > 0 && Math.abs(op.durationMs - baseOp.durationMs) > 1e-5
              ? {
                  baselineDurationMs: baseOp.durationMs,
                  baselineBatchTokens: baseBatchTokens,
                  durationDeltaPct: ((op.durationMs - baseOp.durationMs) / baseOp.durationMs) * 100,
                }
              : null;

          const geom = buildOperatorOrthogonalGeometry(
            op,
            targetSlice,
            ac.scheduledTokens,
            kvContext,
            hiddenSize,
          );
          const commPayloadNote =
            geom.collectiveComm?.payloadLabel && (geom.collectiveComm.payloadBytes ?? 0) < 1024 * 1024 * 0.01
              ? ` · 载荷 ${geom.collectiveComm.payloadLabel}`
              : "";
          const sparseBoundaryNote =
            semKind === "attention" && op.sparseTopK !== undefined && op.sparseTopK > 0
              ? `按在算序列逐条截断 ∑min(L_i, TopK=${op.sparseTopK}) 推演稀疏访存（在算有效历史 KV ${validBatchKvTokens.toLocaleString("en-US")} tok，实例已分配 ${usedBlocksOnInst} 块容量 ${allocatedBlockCapacityTokens.toLocaleString("en-US")} tok；非逐位置采样坐标）`
              : undefined;
          const mergedBoundaryNote = [op.proxyReason, sparseBoundaryNote].filter(Boolean).join("；");

          return {
            operatorId: opId,
            kind: semKind,
            label: op.title,
            semanticChannel: mapOperatorChannel(semKind),
            durationMs: op.durationMs,
            shareOfLayer01: Math.max(0, Math.min(1, op.shareOfLayerPct / 100)),
            globalClockWindowMs: [stepStart + op.startOffsetMs, stepStart + op.endOffsetMs],
            isActiveAtClock: ac.currentOperation?.opIndex === op.opIndex,
            isCriticalPath: true,
            costBasis: {
              source: mapCostBasisSource(op.basis, op.family),
              summary: `${op.operator} (${op.basis})${op.callCount !== 1 ? ` · ×${op.callCount.toFixed(0)}` : ""}${commPayloadNote}`,
              ...(mergedBoundaryNote ? { boundaryNote: mergedBoundaryNote } : {}),
            },
            geometry: geom,
            ...(abComparison ? { abComparison } : {}),
          };
        }),
      }
    : null;

  const aggregatedStep = buildStepAggregatedOperators({
    run,
    snapshot,
    validBatchKvTokens,
    baselineSnapshot,
  });

  return {
    instanceId: ac.instanceId,
    instanceLabel: ac.instanceId,
    instanceRole: ac.role,
    stepIndex: ac.stepIndex,
    stepWindowMs: ac.stepIndex !== null ? [stepStart, stepEnd] : null,
    batchTokenCount: ac.scheduledTokens,
    participatingRequestLabels: activeOccupantLabels,
    focusedRequestId: focusedReqLabel,
    focusedRequestInActiveBatch: focusedInBatch,
    nonParticipantExplanation,
    numLayers,
    activeLayerIndex: inspectedLayerIdx,
    layers,
    activeLayerProfile,
    stepProgress01: aggregatedStep.stepProgress01,
    stepDurationMs: aggregatedStep.stepDurationMs,
    stepAggregatedOperators: aggregatedStep.stepAggregatedOperators,
  };
}

/* ==========================================================================
   6. Unified Single-Clock Timeline, Backlog Series & A/B Comparison Mapping
   ========================================================================== */

const backlogSeriesCache = new WeakMap<WorkbenchSimulationRun, readonly TimelineBacklogSample[]>();

export function buildBacklogSeries(run: WorkbenchSimulationRun): readonly TimelineBacklogSample[] {
  const cached = backlogSeriesCache.get(run);
  if (cached) return cached;

  const elapsed = Math.max(1, run.metrics.elapsedMs);
  const samplePoints = new Set<number>([0, elapsed, run.recommendedInitialClockMs]);
  for (const r of run.requests) {
    samplePoints.add(r.arrivalMs);
    samplePoints.add(r.startMs);
    samplePoints.add(r.prefillEndMs);
    if (r.networkStartMs !== undefined) samplePoints.add(r.networkStartMs);
    if (r.networkEndMs !== undefined) samplePoints.add(r.networkEndMs);
    samplePoints.add(r.endMs);
  }
  const uniformSteps = 72;
  for (let i = 1; i < uniformSteps; i++) {
    samplePoints.add((elapsed * i) / uniformSteps);
  }

  const sorted = [...samplePoints]
    .filter((t) => Number.isFinite(t) && t >= 0 && t <= elapsed)
    .sort((a, b) => a - b);

  // Deduplicate ultra-close timestamps (< 2 ms) except exact event anchors
  const deduped: number[] = [];
  for (const t of sorted) {
    const prev = deduped.at(-1);
    if (prev === undefined || t - prev >= 2 || t === elapsed || t === run.recommendedInitialClockMs) {
      deduped.push(t);
    }
  }

  const samples: TimelineBacklogSample[] = deduped.map((t): TimelineBacklogSample => {
    let waitingCount = 0;
    let activeCount = 0;
    let pdHandoffHeldCount = 0;
    for (const r of run.requests) {
      if (t < r.arrivalMs - 1e-9 || t >= r.endMs - 1e-9) continue;
      if (t < r.startMs - 1e-9) {
        waitingCount++;
      } else if (
        run.topology === "pd" &&
        r.prefillEndMs <= t + 1e-9 &&
        r.networkStartMs !== undefined &&
        t < r.networkStartMs - 1e-9
      ) {
        pdHandoffHeldCount++;
        waitingCount++;
      } else if (
        run.topology === "pd" &&
        r.networkEndMs !== undefined &&
        r.decodeStartMs !== undefined &&
        r.networkEndMs <= t + 1e-9 &&
        t < r.decodeStartMs - 1e-9
      ) {
        waitingCount++;
      } else {
        activeCount++;
      }
    }
    return {
      clockMs: t,
      waitingCount,
      activeCount,
      ...(run.topology === "pd" ? { pdHandoffHeldCount } : {}),
    };
  });

  const frozen = Object.freeze(samples);
  backlogSeriesCache.set(run, frozen);
  return frozen;
}

export function buildRequestLifecycleSegments(
  run: WorkbenchSimulationRun,
  req: WorkbenchRequestLifecycle,
): readonly RequestLifecycleSegment[] {
  const segs: RequestLifecycleSegment[] = [];
  const pushSeg = (
    phase: RequestLifecycleSegment["phase"],
    startMs: number,
    endMs: number,
    instanceId?: string,
    detailLabel?: string,
  ) => {
    if (endMs - startMs <= 1e-3) return;
    segs.push({
      phase,
      startMs,
      endMs,
      ...(instanceId ? { instanceId } : {}),
      ...(detailLabel ? { detailLabel } : {}),
    });
  };

  pushSeg("queued", req.arrivalMs, req.startMs, req.assignedInstanceId, "入口排队");

  if (run.topology === "pd") {
    pushSeg(
      "prefill",
      req.startMs,
      req.prefillEndMs,
      req.assignedInstanceId,
      `${req.assignedInstanceId} 预填`,
    );
    const netStart = req.networkStartMs ?? req.prefillEndMs;
    const netEnd = req.networkEndMs ?? netStart;
    const decStart = req.decodeStartMs ?? netEnd;
    const matchingHold = run._internal.pdHolds.find(
      (h) =>
        h.pool === "D" &&
        h.endMs > req.prefillEndMs + 1e-6 &&
        h.startMs < netStart - 1e-6 &&
        (h.headReqId === req.id || h.waitingReqIds.includes(req.id)),
    );
    const holdPrimaryReason = matchingHold?.lanes[0]?.primaryReason;
    const waitResourceLabel =
      holdPrimaryReason === "kv"
        ? `${req.decodeInstanceId ?? "D 池"} KV 块`
        : holdPrimaryReason === "state_slots"
          ? `${req.decodeInstanceId ?? "D 池"} 状态槽`
          : matchingHold
            ? `${req.decodeInstanceId ?? "D 池"} 序列槽`
            : "跨池拉取";
    pushSeg(
      "kv-retained-wait",
      req.prefillEndMs,
      netStart,
      req.assignedInstanceId,
      `留存 ${req.assignedInstanceId} 等 ${waitResourceLabel}`,
    );
    pushSeg(
      "kv-transfer",
      netStart,
      netEnd,
      req.decodeInstanceId,
      `跨池传 KV (${(netEnd - netStart).toFixed(2)} ms)`,
    );
    pushSeg("decode-queued", netEnd, decStart, req.decodeInstanceId, "等待生成组批");
    pushSeg("decode", decStart, req.endMs, req.decodeInstanceId, `${req.decodeInstanceId ?? "D 池"} 生成`);
  } else {
    pushSeg(
      "prefill",
      req.startMs,
      req.prefillEndMs,
      req.assignedInstanceId,
      `${req.assignedInstanceId} 预填`,
    );
    if (req.durationsMs.stalledAfterAdmit > 1 && req.preemptions > 0) {
      const stallEnd = Math.min(req.endMs, req.prefillEndMs + req.durationsMs.stalledAfterAdmit);
      pushSeg("evicted", req.prefillEndMs, stallEnd, req.assignedInstanceId, "KV 抢占等待恢复");
      pushSeg("decode", stallEnd, req.endMs, req.assignedInstanceId, `${req.assignedInstanceId} 生成`);
    } else {
      pushSeg(
        "decode",
        req.prefillEndMs,
        req.endMs,
        req.assignedInstanceId,
        `${req.assignedInstanceId} 生成`,
      );
    }
  }

  return segs;
}

function mapTraceEventPinKind(kind: WorkbenchEventPinKind): {
  readonly kind: TimelineEventPinKind;
  readonly channel: SemanticChannelKind;
} {
  switch (kind) {
    case "queue-peak":
      return { kind: "queue-peak", channel: "weight" };
    case "first-kv-wait":
      return { kind: "first-kv-wait", channel: "kv" };
    case "first-preempt":
    case "first-rebuild":
      return { kind: "first-preemption", channel: "danger" };
    case "pd-hold-peak":
      return { kind: "pd-admission-hold-peak", channel: "kv" };
    case "first-token-out":
    case "batch-complete":
      return { kind: "token-budget-full", channel: "token" };
  }
}

function formatCompactSensitivityWarning(comparison: WorkbenchComparisonReport | null): string | null {
  if (!comparison) {
    return null;
  }
  const s = comparison.sensitivity;
  const dPct = comparison.metricsDelta.throughputDeltaPct;
  const pctStr = `${dPct >= 0 ? "+" : "\u2212"}${Math.abs(dPct).toFixed(2)}%`;
  const fmtMs = (ms: number) => `${ms >= 0 ? "+" : "\u2212"}${Math.abs(ms).toFixed(1)} ms`;

  if (s.status === "degraded") {
    return `候选方案整体退化（输出吞吐 ${pctStr}，慢 ${comparison.requestOutcomes.slowerCount}/${comparison.requestOutcomes.total} 条），不建议采用。`;
  }
  if (!s.isSensitive || !s.warning) {
    return null;
  }
  if (s.kvBlockBoundaryFlip && s.probedPlusOneBlocks !== null && s.plusOneElapsedDeltaMs !== null) {
    return `KV 边界敏感（${pctStr} 噪声带）：${s.candidateBlocks} → ${s.probedPlusOneBlocks} 块（+1 块）耗时由 ${fmtMs(s.candidateElapsedDeltaMs)} 反转至 ${fmtMs(s.plusOneElapsedDeltaMs)}，须核实真机 num_gpu_blocks。`;
  }
  return `吞吐变化仅 ${pctStr}（处于调度噪声带），对显存块边界敏感，建议核实真机 num_gpu_blocks。`;
}

export function buildTimelineViewModel(options: {
  readonly displayedRun: WorkbenchSimulationRun;
  readonly snapshot: WorkbenchStageSnapshot;
  readonly focus: WorkbenchFocusTarget;
  readonly preservedRequestFocus?: Extract<WorkbenchFocusTarget, { readonly kind: "request" }> | null;
  readonly baselineRun?: WorkbenchSimulationRun | null;
  readonly candidateRun?: WorkbenchSimulationRun | null;
  readonly comparison?: WorkbenchComparisonReport | null;
  readonly activeAbTrack: "candidate" | "baseline";
}): Pick<
  UnifiedTimelineBarProps,
  | "elapsedMs"
  | "eventPins"
  | "backlogSeries"
  | "focusedRequestTrack"
  | "abComparison"
  | "metrics"
  | "sensitivityWarning"
> {
  const {
    displayedRun,
    snapshot,
    focus,
    preservedRequestFocus = null,
    baselineRun = null,
    candidateRun = null,
    comparison = null,
    activeAbTrack,
  } = options;

  const hasAb = Boolean(baselineRun && candidateRun && comparison);
  const trackShort = activeAbTrack === "baseline" ? "A" : "B";
  const trackFullLabel = activeAbTrack === "baseline" ? "基准 A" : "候选 B";
  const pins: EventPin[] = displayedRun.eventPins
    .filter((p) => p.kind !== "batch-complete")
    .map((p): EventPin => {
      const mapped = mapTraceEventPinKind(p.kind);
      const targetFocus: WorkbenchFocusTarget | undefined =
        p.relatedReqId !== undefined
          ? { kind: "request", requestId: formatRequestLabel(p.relatedReqId) }
          : p.relatedInstanceId
            ? { kind: "instance", instanceId: p.relatedInstanceId }
            : undefined;
      return {
        id: hasAb ? `${activeAbTrack}-${p.id}` : p.id,
        clockMs: p.clockMs,
        kind: mapped.kind,
        label: hasAb && p.kind === "queue-peak" ? `${p.label} (${trackShort})` : p.label,
        detail: hasAb ? `[${trackFullLabel}] ${p.detail}` : p.detail,
        channel: mapped.channel,
        ...(targetFocus ? { targetFocus } : {}),
      };
    });

  if (hasAb && comparison?.globalFirstDivergence) {
    pins.push({
      id: "ab-global-first-divergence",
      clockMs: comparison.globalFirstDivergence.clockMs,
      kind: "global-first-divergence",
      label: "首次分歧",
      detail: comparison.globalFirstDivergence.summary,
      channel: "comm",
    });
  }
  if (
    hasAb &&
    comparison?.focusedRequestDivergence &&
    comparison.focusedRequestDivergence.firstDivergenceMs !== null
  ) {
    pins.push({
      id: `ab-req-divergence-${comparison.focusedRequestDivergence.reqId}`,
      clockMs: comparison.focusedRequestDivergence.firstDivergenceMs,
      kind: "request-first-divergence",
      label: `${comparison.focusedRequestDivergence.label} 分歧`,
      detail: comparison.focusedRequestDivergence.summary,
      channel: "comm",
      targetFocus: { kind: "request", requestId: comparison.focusedRequestDivergence.label },
    });
  }

  pins.sort((a, b) => a.clockMs - b.clockMs);

  const focusedIdx = extractFocusedReqIndex(focus, preservedRequestFocus);
  let focusedRequestTrack: FocusedRequestTimelineTrack | null = null;
  if (focusedIdx !== null && displayedRun.requests[focusedIdx]) {
    const dispReq = displayedRun.requests[focusedIdx]!;
    const baseReq = hasAb && baselineRun ? baselineRun.requests[focusedIdx] : undefined;
    const candReq = hasAb && candidateRun ? candidateRun.requests[focusedIdx] : undefined;
    const primaryReqForSegs = hasAb && candReq ? candReq : dispReq;

    focusedRequestTrack = {
      requestId: dispReq.label,
      displayLabel: dispReq.label,
      arrivalMs: primaryReqForSegs.arrivalMs,
      completionMs: primaryReqForSegs.endMs,
      segments: buildRequestLifecycleSegments(
        hasAb && candidateRun ? candidateRun : displayedRun,
        primaryReqForSegs,
      ),
      ...(hasAb && baselineRun && baseReq
        ? {
            baselineSegments: buildRequestLifecycleSegments(baselineRun, baseReq),
            firstDivergenceMs: comparison?.focusedRequestDivergence?.firstDivergenceMs ?? null,
          }
        : {}),
    };
  }

  const referenceRunForAbContour =
    hasAb && baselineRun && candidateRun ? (activeAbTrack === "baseline" ? candidateRun : baselineRun) : null;

  const abComparison: WorkbenchAbTimelineSummary | null =
    hasAb && baselineRun && candidateRun && comparison
      ? {
          activeTrack: activeAbTrack,
          baselineLabel: "基准 A",
          candidateLabel: "候选 B",
          baselineElapsedMs: baselineRun.metrics.elapsedMs,
          candidateElapsedMs: candidateRun.metrics.elapsedMs,
          globalFirstDivergenceMs: comparison.globalFirstDivergence?.clockMs ?? null,
          focusedRequestFirstDivergenceMs: comparison.focusedRequestDivergence?.firstDivergenceMs ?? null,
          fasterRequestCount: comparison.requestOutcomes.fasterCount,
          slowerRequestCount: comparison.requestOutcomes.slowerCount,
          ...(referenceRunForAbContour
            ? { baselineBacklogSeries: buildBacklogSeries(referenceRunForAbContour) }
            : {}),
        }
      : null;

  const ttftBasePct =
    hasAb && baselineRun && comparison && baselineRun.metrics.ttftP95Ms > 0
      ? (comparison.metricsDelta.ttftP95DeltaMs / baselineRun.metrics.ttftP95Ms) * 100
      : null;
  const tpotBasePct =
    hasAb &&
    baselineRun &&
    comparison &&
    comparison.metricsDelta.tpotP95DeltaMs !== null &&
    baselineRun.metrics.tpotP95Ms &&
    baselineRun.metrics.tpotP95Ms > 0
      ? (comparison.metricsDelta.tpotP95DeltaMs / baselineRun.metrics.tpotP95Ms) * 100
      : null;

  const metrics: WorkbenchBatchKpiMetrics = {
    ttftP95Ms: displayedRun.metrics.ttftP95Ms,
    tpotP95Ms: displayedRun.metrics.tpotP95Ms,
    throughputTokPerSec: displayedRun.metrics.throughputTokPerSec,
    completedCount: snapshot.population.completed,
    totalCount: displayedRun.metrics.totalRequests,
    baselineDelta:
      hasAb && comparison
        ? {
            ttftP95DeltaPct: ttftBasePct,
            tpotP95DeltaPct: tpotBasePct,
            throughputDeltaPct: comparison.metricsDelta.throughputDeltaPct,
            elapsedDeltaMs: comparison.metricsDelta.elapsedDeltaMs,
          }
        : null,
  };

  return {
    elapsedMs: displayedRun.metrics.elapsedMs,
    eventPins: pins,
    backlogSeries: buildBacklogSeries(displayedRun),
    focusedRequestTrack,
    abComparison,
    metrics,
    sensitivityWarning: hasAb ? formatCompactSensitivityWarning(comparison) : null,
  };
}

export function buildTokenWritebackSummary(
  run: WorkbenchSimulationRun,
  snapshot: WorkbenchStageSnapshot,
): WorkbenchTokenWritebackSummary {
  const ac = snapshot.activeComputation;
  const stepStart = ac.stepStartMs ?? snapshot.clockMs;
  const stepEnd = ac.stepEndMs ?? snapshot.clockMs;
  const span = Math.max(0, stepEnd - stepStart);
  const stepProgress01 =
    span > 1e-6
      ? Math.max(0, Math.min(1, (snapshot.clockMs - stepStart) / span))
      : snapshot.clockMs >= run.metrics.elapsedMs - 1
        ? 1
        : 0;

  let prefillTokensDelta = 0;
  let decodeTokensEmitted = 0;
  for (const rid of ac.activeBatchReqIds) {
    const req = snapshot.requests[rid];
    if (!req) continue;
    if (req.phase === "decode" || ac.role === "decode") {
      decodeTokensEmitted += Math.max(1, req.stepTokensAllocated);
    } else {
      prefillTokensDelta += req.stepTokensAllocated;
      if (req.processedInputTokens + req.stepTokensAllocated >= req.inputTokens) {
        decodeTokensEmitted += 1;
      }
    }
  }

  return {
    stepIndex: ac.stepIndex ?? 0,
    stepProgress01,
    prefillTokensDelta,
    decodeTokensEmitted,
    completedRequestsCount: snapshot.population.completed,
    totalRequestsCount: snapshot.population.total,
    activeRecipientLabels: ac.activeBatchReqIds.map(formatRequestLabel),
  };
}

export function buildLiveQuickTrials(options: {
  readonly baselineRun: WorkbenchSimulationRun;
  readonly currentDeployment: WorkbenchDeploymentReport;
  readonly hasCandidateComparison: boolean;
  readonly hasCandidateBlocker: boolean;
}): readonly WorkbenchQuickTrialItem[] {
  const { baselineRun, currentDeployment, hasCandidateComparison, hasCandidateBlocker } = options;
  const baseCfg = baselineRun.deployment.effectiveConfig;
  const curCfg = currentDeployment.effectiveConfig;
  const isCleanBaseline = !hasCandidateComparison && !hasCandidateBlocker;

  if (baselineRun.topology === "pd") {
    return [
      {
        id: "pd-baseline-2p1d",
        label: `基准 ${baseCfg.prefillInstances}P${baseCfg.decodeInstances}D (D01满槽阻塞)`,
        isActive: isCleanBaseline,
      },
      {
        id: "pd-trial-1p2d",
        label: "试算: 1P2D (扩容D池消滞留)",
        badge: "消滞留",
        isActive:
          hasCandidateComparison &&
          curCfg.topology === "pd" &&
          curCfg.prefillInstances === 1 &&
          curCfg.decodeInstances === 2 &&
          curCfg.maxNumSeqs === baseCfg.maxNumSeqs,
      },
      {
        id: "pd-trial-dseq-8",
        label: `试算: D序列上限 ${baseCfg.maxNumSeqs}→${Math.max(8, baseCfg.maxNumSeqs * 2)}`,
        badge: "扩槽位",
        isActive:
          hasCandidateComparison &&
          curCfg.topology === "pd" &&
          curCfg.prefillInstances === baseCfg.prefillInstances &&
          curCfg.decodeInstances === baseCfg.decodeInstances &&
          curCfg.maxNumSeqs === Math.max(8, baseCfg.maxNumSeqs * 2),
      },
      {
        id: "pd-switch-mixed",
        label: "切单机混部现场",
        isActive: false,
      },
    ];
  }

  const trialBatch = baseCfg.maxNumBatchedTokens === 2048 ? 4096 : 2048;
  return [
    {
      id: "mixed-baseline",
      label: `基准 ${baseCfg.maxNumBatchedTokens.toLocaleString("en-US")} Tok`,
      isActive: isCleanBaseline,
    },
    {
      id: "mixed-batch-2048",
      label: `试算: 每步 ${trialBatch.toLocaleString("en-US")} Tok`,
      badge: "释放KV",
      isActive:
        hasCandidateComparison &&
        curCfg.maxNumBatchedTokens === trialBatch &&
        !curCfg.shortRequestFirst?.enabled,
    },
    {
      id: "mixed-short-first",
      label: "试算: 昇腾短请求优先",
      badge: "队列重排",
      isActive:
        hasCandidateComparison &&
        Boolean(curCfg.shortRequestFirst?.enabled) &&
        curCfg.maxNumBatchedTokens === baseCfg.maxNumBatchedTokens,
    },
    {
      id: "mixed-switch-pd",
      label: "切 2P1D 分池现场",
      badge: "跨池",
      isActive: false,
    },
  ];
}

export function buildLiveLinkageDeltaSummary(
  baselineRun: WorkbenchSimulationRun | null,
  candidateRun: WorkbenchSimulationRun | null,
  comparison: WorkbenchComparisonReport | null,
): string | null {
  if (!baselineRun || !candidateRun || !comparison) return null;
  const bCfg = baselineRun.deployment.effectiveConfig;
  const cCfg = candidateRun.deployment.effectiveConfig;
  const bKv = baselineRun.deployment.kvCapacity.usableBlocksPerDpLane;
  const cKv = candidateRun.deployment.kvCapacity.usableBlocksPerDpLane;

  const condParts: string[] = [];
  if (bCfg.maxNumBatchedTokens !== cCfg.maxNumBatchedTokens) {
    condParts.push(
      `每步预算 ${bCfg.maxNumBatchedTokens.toLocaleString("en-US")}→${cCfg.maxNumBatchedTokens.toLocaleString("en-US")} Tok`,
    );
  }
  if (Boolean(bCfg.shortRequestFirst?.enabled) !== Boolean(cCfg.shortRequestFirst?.enabled)) {
    condParts.push(
      cCfg.shortRequestFirst?.enabled
        ? "队列策略 FCFS→昇腾短请求优先 (≤1,024 Tok)"
        : "队列策略 短请求优先→FCFS",
    );
  }
  if (
    cCfg.topology === "pd" &&
    (bCfg.prefillInstances !== cCfg.prefillInstances || bCfg.decodeInstances !== cCfg.decodeInstances)
  ) {
    condParts.push(
      `分池配比 ${bCfg.prefillInstances}P${bCfg.decodeInstances}D→${cCfg.prefillInstances}P${cCfg.decodeInstances}D`,
    );
  }
  if (bCfg.maxNumSeqs !== cCfg.maxNumSeqs) {
    condParts.push(
      `${cCfg.topology === "pd" ? "D 池序列上限" : "并发序列上限"} ${bCfg.maxNumSeqs}→${cCfg.maxNumSeqs} 条`,
    );
  }
  if (Math.abs(bCfg.gpuMemoryUtilization - cCfg.gpuMemoryUtilization) > 1e-4) {
    condParts.push(
      `显存预算 ${(bCfg.gpuMemoryUtilization * 100).toFixed(0)}%→${(cCfg.gpuMemoryUtilization * 100).toFixed(0)}%`,
    );
  }
  if (bCfg.payloadGiBps !== cCfg.payloadGiBps) {
    condParts.push(`跨池带宽 ${bCfg.payloadGiBps}→${cCfg.payloadGiBps} GiB/s`);
  }
  if (bCfg.tpSize !== cCfg.tpSize) {
    condParts.push(`并行度 TP${bCfg.tpSize}→TP${cCfg.tpSize}`);
  }
  if (bCfg.maxModelLen !== cCfg.maxModelLen) {
    condParts.push(
      `上下文上限 ${bCfg.maxModelLen.toLocaleString("en-US")}→${cCfg.maxModelLen.toLocaleString("en-US")} Tok`,
    );
  }
  const link1 = condParts.length > 0 ? condParts.join(" + ") : "候选实验参数已变更";

  let link2: string;
  if (cKv !== bKv) {
    const diff = cKv - bKv;
    link2 = `硬件 KV 池 ${bKv}→${cKv} 块 (${diff > 0 ? `+${diff}` : `\u2212${Math.abs(diff)}`})`;
  } else if (
    cCfg.topology === "pd" &&
    cCfg.decodeInstances * cCfg.maxNumSeqs !== bCfg.decodeInstances * bCfg.maxNumSeqs
  ) {
    link2 = `硬件 D 池总解码槽 ${bCfg.decodeInstances * bCfg.maxNumSeqs}→${cCfg.decodeInstances * cCfg.maxNumSeqs} 槽`;
  } else if (Boolean(bCfg.shortRequestFirst?.enabled) !== Boolean(cCfg.shortRequestFirst?.enabled)) {
    link2 = `硬件 KV 池维持 ${cKv} 块 · 短请求优先注入`;
  } else {
    link2 = `硬件 KV 池 ${cKv} 块/通道`;
  }

  let link3: string;
  if (cCfg.maxNumBatchedTokens !== bCfg.maxNumBatchedTokens) {
    const ratio = cCfg.maxNumBatchedTokens / Math.max(1, bCfg.maxNumBatchedTokens);
    if (ratio < 1) {
      const inv = Math.max(2, Math.round(1 / ratio));
      const ratioTxt = Math.abs(1 / inv - ratio) < 0.03 ? `1/${inv}` : `${(ratio * 100).toFixed(0)}%`;
      link3 = `右侧注意力 Q 矩阵缩至 ${ratioTxt}`;
    } else {
      link3 = `右侧注意力 Q 矩阵扩至 ${ratio.toFixed(1)}×`;
    }
  } else if (cCfg.tpSize !== bCfg.tpSize) {
    link3 = `右侧权重切分 1/${cCfg.tpSize} · AllReduce 组同步更新`;
  } else if (cCfg.topology === "pd") {
    link3 = "右侧 D 池解码步并发批量扩展";
  } else {
    link3 = "右侧每步组批序列组合重排";
  }

  const dPct = comparison.metricsDelta.throughputDeltaPct;
  const pctStr = `${dPct >= 0 ? "+" : "\u2212"}${Math.abs(dPct).toFixed(2)}%`;
  const { fasterCount, slowerCount, total } = comparison.requestOutcomes;
  let link4: string;
  if (slowerCount > fasterCount && dPct >= 0) {
    link4 = `整批吞吐 ${pctStr}，但 ${slowerCount}/${total} 条排队变慢（仅 ${fasterCount} 条变快）`;
  } else if (fasterCount > slowerCount && dPct >= 0) {
    link4 = `整批吞吐 ${pctStr} · ${fasterCount}/${total} 条请求提速`;
  } else {
    link4 = `整批吞吐 ${pctStr}（快 ${fasterCount} 条 / 慢 ${slowerCount} 条）`;
  }

  return `联动试算生效：${link1} ▸ ${link2} ▸ ${link3} ▸ ${link4}`;
}

export function formatFocusBreadcrumb(
  focus: WorkbenchFocusTarget,
  savedRequestFocus?: Extract<WorkbenchFocusTarget, { readonly kind: "request" }> | null,
): string | null {
  let inner: string | null = null;
  switch (focus.kind) {
    case "global":
      return null;
    case "request":
      return `跟随请求 ${focus.requestId}`;
    case "instance":
      inner = `机位 ${focus.instanceId}`;
      break;
    case "rank":
      inner = `${focus.instanceId} · R${String(focus.rankIndex).padStart(2, "0")}`;
      break;
    case "layer":
      inner = `${focus.instanceId} · L${String(focus.layerIndex).padStart(2, "0")}`;
      break;
    case "operator":
      inner = `${focus.instanceId} · L${String(focus.layerIndex).padStart(2, "0")} 算子`;
      break;
    case "admission-gate":
      inner = `准入尺 · ${
        focus.resource === "tokens" ? "Token 预算" : focus.resource === "sequences" ? "并发序列" : "KV 显存块"
      }`;
      break;
    case "pd-slot":
      inner = `${focus.instanceId} 槽位 #${focus.slotIndex + 1}${
        focus.occupantRequestId ? ` (${focus.occupantRequestId})` : ""
      }`;
      break;
  }
  if (savedRequestFocus && inner) {
    return `跟随 ${savedRequestFocus.requestId} ▸ ${inner}`;
  }
  return inner;
}

export interface CandidateBlockNotice {
  readonly severity: "blocked" | "tight-risk";
  readonly title: string;
  readonly headline: string;
  readonly rationale: string;
  readonly recommendedPatch?: WorkbenchConfigOverrides;
  readonly recommendedLabel?: string;
  readonly confirmConditionalPatch?: WorkbenchConfigOverrides;
  readonly confirmConditionalLabel?: string;
}

export type CandidateEditEvaluationOutcome =
  | {
      readonly kind: "reset-to-baseline";
      readonly candidateRun: null;
      readonly activeAbTrack: "candidate";
      readonly candidateBlockNotice: null;
    }
  | {
      readonly kind: "blocked";
      readonly candidateRun: null;
      readonly activeAbTrack: "baseline";
      readonly candidateBlockNotice: CandidateBlockNotice;
      readonly previewDeployment: WorkbenchDeploymentReport;
    }
  | {
      readonly kind: "runnable";
      readonly candidateBlockNotice: null;
      readonly previewDeployment: WorkbenchDeploymentReport;
    };

/**
 * Evaluate a live-stage condition edit with strict P1-09 guardrail:
 * - Returning to `baselineOverrides` clears candidate run and resets A/B state.
 * - An unbootable/unsimulatable candidate config IMMEDIATELY nulls `candidateRun` and switches
 *   `activeAbTrack` back to `"baseline"` so stale Candidate B curves/KPIs never coexist with new knobs.
 * - Distinguishes hard blockers (`"blocked"`) from tight memory risk (`"tight-risk"`, `blockerKind === "tight-budget-risk"`).
 */
export function resolveCandidateEditOutcome(options: {
  readonly baselineOverrides: WorkbenchConfigOverrides;
  readonly nextOverrides: WorkbenchConfigOverrides;
  readonly modelInput: WorkbenchModelInput;
  readonly scriptText: string;
  readonly customJobs?: readonly Job[] | undefined;
}): CandidateEditEvaluationOutcome {
  const { baselineOverrides, nextOverrides, modelInput, scriptText, customJobs } = options;
  if (JSON.stringify(nextOverrides) === JSON.stringify(baselineOverrides)) {
    return {
      kind: "reset-to-baseline",
      candidateRun: null,
      activeAbTrack: "candidate",
      candidateBlockNotice: null,
    };
  }
  const previewDep = evaluateWorkbenchDeployment({
    model: modelInput,
    scriptText,
    overrides: nextOverrides,
    ...(customJobs ? { jobs: customJobs } : {}),
  });
  if (!previewDep.canSimulateLive) {
    const isTightRisk = previewDep.blockerKind === "tight-budget-risk" && previewDep.canBoot;
    const recPatch = previewDep.recommendedAction.patch;
    const recLen = recPatch?.maxModelLen;
    const recLabel =
      recLen !== undefined
        ? `改按 ${recLen.toLocaleString("en-US")} 上下文生成候选 B`
        : recPatch && previewDep.recommendedAction.kind !== "enter-live"
          ? previewDep.recommendedAction.label
          : undefined;
    return {
      kind: "blocked",
      candidateRun: null,
      activeAbTrack: "baseline",
      candidateBlockNotice: {
        severity: isTightRisk ? "tight-risk" : "blocked",
        title: isTightRisk
          ? "候选方案 B 显存预算紧缺风险，需确认后试算（当前画面保持基准 A）"
          : "候选方案 B 无法启动（已清空旧候选结果，当前画面保持基准 A）",
        headline:
          previewDep.blockerHeadline ??
          (isTightRisk
            ? "候选配置处于紧预算风险区间，暂未自动执行。"
            : "候选配置超出硬件显存或规则限制，无法启动候选运行 B。"),
        rationale: previewDep.recommendedAction.rationale,
        ...(recPatch ? { recommendedPatch: recPatch } : {}),
        ...(recLabel ? { recommendedLabel: recLabel } : {}),
        ...(isTightRisk
          ? {
              confirmConditionalPatch: { ...nextOverrides, allowTightBudgetConditional: true },
              confirmConditionalLabel: "确认按点估条件试算候选 B",
            }
          : {}),
      },
      previewDeployment: previewDep,
    };
  }
  return {
    kind: "runnable",
    candidateBlockNotice: null,
    previewDeployment: previewDep,
  };
}

/** P2-05: Clicking an operator inside the active layer expands in place while keeping `clockMs` invariant. */
export function resolveOperatorSelectTransition(
  state: WorkbenchFocusStackState,
  clockMs: number,
  instanceId: string,
  layerIndex: number,
  operatorId: string,
): {
  readonly nextFocusStack: WorkbenchFocusStackState;
  readonly nextClockMs: number;
} {
  return {
    nextFocusStack: toggleOperatorInspectionFocus(state, instanceId, layerIndex, operatorId),
    nextClockMs: clockMs,
  };
}

/**
 * P2-05: Clicking the currently active layer keeps `clockMs` invariant;
 * clicking a non-current layer on the spine explicitly seeks `clockMs` to that layer's execution window.
 */
export function resolveLayerSelectTransition(
  state: WorkbenchFocusStackState,
  clockMs: number,
  snapshot: WorkbenchStageSnapshot | null,
  instanceId: string,
  layerIndex: number,
): {
  readonly nextFocusStack: WorkbenchFocusStackState;
  readonly nextClockMs: number;
} {
  const currentClockLayerIdx = snapshot?.activeComputation.currentLayer?.layerIndex ?? null;
  if (currentClockLayerIdx !== null && layerIndex !== currentClockLayerIdx) {
    const compiled = snapshot?.activeComputation.compiledClock;
    const stepStart = snapshot?.activeComputation.stepStartMs;
    const targetSlice = compiled?.layers[layerIndex];
    const nextClockMs =
      targetSlice && stepStart !== null && stepStart !== undefined
        ? stepStart + (targetSlice.startOffsetMs + targetSlice.endOffsetMs) / 2
        : clockMs;
    return {
      nextFocusStack: transitionWorkbenchFocus(state, {
        kind: "layer",
        instanceId,
        layerIndex,
      }),
      nextClockMs,
    };
  }

  const isSameLayerFocused =
    state.focus.kind === "layer" &&
    state.focus.instanceId === instanceId &&
    state.focus.layerIndex === layerIndex;
  return {
    nextFocusStack: isSameLayerFocused
      ? stepBackWorkbenchFocus(state)
      : transitionWorkbenchFocus(state, {
          kind: "layer",
          instanceId,
          layerIndex,
        }),
    nextClockMs: clockMs,
  };
}

export type {
  AscendCalcCardId,
  Job,
  TimelineZoomWindow,
  WorkbenchComparisonReport,
  WorkbenchConfigOverrides,
  WorkbenchDeploymentInput,
  WorkbenchDeploymentReport,
  WorkbenchModelInput,
  WorkbenchSimulationRun,
  WorkbenchStageSnapshot,
  WorkbenchTopologyMode,
};

/* ==========================================================================
   V25 Workload Sweep & Independent Worker Pool Exports (§4.1–§4.4)
   ========================================================================== */

export {
  buildExactStepTimeKey,
  computePlanClockScopeKey,
  createStepTimeCache,
  type StepTimeCache,
  type StepTimeCacheOptions,
  type StepTimeCacheStats,
} from "../../../sim/pareto/a3/stepTimeCache";
export {
  type BuiltSweepSchedule,
  buildSchedule,
  type CapabilityResolution,
  createSweepPointStore,
  createXorshift32,
  generateUnitRateGammaIntervals,
  type HydratedPointResult,
  hydratePoint,
  orderSweepAxes,
  resolveCapability,
  runPoint,
  runPointAsync,
  SweepEngineError,
  type SweepPointResult,
  type SweepPointStore,
  selectRepresentativeMedianPair,
} from "../../../sim/pareto/a3/workloadSweepEngine";
export {
  createInMemorySweepWorkerFactory,
  createWorkbenchSweepClient,
  defaultSweepWorkerFactory,
  type HydratedSweepBundle,
  resolveSweepWorkerPoolSize,
  type SweepClientOptions,
  type SweepPoolStats,
  type SweepStartOptions,
  type SweepWorkerLike,
  type WorkbenchSweepClient,
} from "./worker/workbenchSweepClient";
