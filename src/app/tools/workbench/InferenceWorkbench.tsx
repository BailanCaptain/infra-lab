import "../../../design/workbench-v25.css";
import "../../../design/workbench-v2.css";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { projectDeployment } from "../../../sim/modelspec/workbenchPlacement";
import type { AisBenchImportResult } from "../../../sim/pareto/a3/aisBenchImport";
import type { GoodputMigrationAuditMember } from "../../../sim/pareto/a3/aisBenchMetrics";
import type { MetricQuery, SampleRef, StatMetric, WindowMetric } from "../../../sim/pareto/a3/aisBenchTypes";
import { locateContributor } from "../../../sim/pareto/a3/metricEvidence";
import type { PdGatewayPolicy } from "../../../sim/pareto/a3/pdEvents";
import type { InstanceId, LaneKey, PoolRole, RequestId } from "../../../sim/pareto/a3/workbenchContracts";
import {
  DEPLOYMENT_DEFAULTS,
  DUAL_DECODE,
  defaultRuntimeLoad,
  type RuntimeLoad,
} from "../../../sim/pareto/a3/workbenchSnapshots";
import "../../../design/workbench-v2-runtime.css";
import "../../../design/workbench-v2-trace.css";
import "../../../design/workbench-v2-operators.css";
import "../../../design/workbench-v2-analysis.css";
import type { Measurement } from "@/sim/pareto/a3/aisBenchReconcile";
import {
  type DoctorPreset,
  FULL_SINGLE_DOCTOR_PRESETS,
  MINIMAL_DOCTOR_PRESETS,
  PD_DOCTOR_PRESETS,
} from "../../../sim/doctor/presets";
import type { AscendCalcCardId } from "../../../sim/modelspec/deployCards";
import { matchExtendedPresetId, resolveModelFromHfConfigJson } from "../../../sim/modelspec/modelResolution";
import type { ParsedWorkbenchScript } from "../../../sim/pareto/a3/workbenchTrace";
import type { WorkbenchPlayableSource } from "../../../sim/pareto/a3/workbenchV2Query";
import {
  DEFAULT_V25_SLO,
  type DeploymentPrescriptionV25,
  type Focus,
  type LoadPoint,
  type ScoreLayerLensTargetV25,
  type Side,
  type Slo,
  type Stage,
  type TimeRange,
} from "../../../sim/pareto/a3/workbenchV25Contracts";
import { queryScoreAt } from "../../../sim/pareto/a3/workbenchV25Selectors";
import { matchDeployPresetModelKey } from "../../model/presetModelMatcher";
import { decodeSafeDoctorCmdParam } from "../workbenchHandoff";
import {
  type DoctorHandoffPayload,
  preserveWikiBackParams,
  resolveToolsBackTarget,
  workbenchHandoffStore,
} from "../workbenchHandoffStore";
import { isInteractiveOrEditableTarget } from "./keyboard";
import { workbenchSessionKey } from "./sessionKey";
import { DeploymentStage } from "./v2/deploy/DeploymentStage";
import type { ExperimentActions } from "./v2/ExperimentMenu";
import { RuntimeStage } from "./v2/runtime/RuntimeStage";
import { type EnterStepLensPayloadV25, ScoreStageV25 } from "./v25/live";
import { PerformanceStageV25, type PerformanceViewMode, type ReportSubView } from "./v25/perf";
import {
  areOverridesEqual,
  collectEventClockAnchors,
  collectStepClockAnchors,
  type ExternalWorkloadV25,
  formatDefaultScriptForPreset,
  formatShortModelBadge,
  GOLDEN_RECIPE_CONFIGS_V25,
  type GoldenRecipeIdV25,
  type OriginCellContextV25,
  type ParsedV25UrlError,
  type ParsedV25UrlState,
  type PerfAxisKindV25,
  type PerfWorkloadPresetV25,
  parseV25UrlParams,
  type RestoreStateV25,
  resolveDefaultLiveAnchorV25,
  SettingsDrawer,
  type SettingsDrawerTabId,
  serializeV25UrlParams,
  stepClockToNeighbor,
  TransportBar,
  useWorkbenchV25Live,
  useWorkbenchV25Sweep,
  validateDeploymentBounds,
  WorkbenchBar,
} from "./v25/shell";
import { useWorkbenchV25Viewport } from "./v25/shell/useWorkbenchV25Viewport";
import {
  buildClassifiedScriptParams,
  buildCleanTopologySwitchOverrides,
  buildPdGatewayAbOverrides,
  checkWorkbenchDeploymentBounds,
  evaluateWorkbenchDeployment,
  formatPrecisionLabel,
  GLM52_CHALLENGE_ID,
  GLM52_SYNTHETIC_TRACE_CSV,
  type Job,
  listWorkbenchModelPresets,
  parseWorkbenchScript,
  parseWorkbenchTrafficCsv,
  type WorkbenchConfigOverrides,
  type WorkbenchModelInput,
  type WorkbenchModelPresetOption,
} from "./workbenchSimBridge";

const ALL_DOCTOR_PRESETS: readonly DoctorPreset[] = [
  ...MINIMAL_DOCTOR_PRESETS,
  ...FULL_SINGLE_DOCTOR_PRESETS,
  ...PD_DOCTOR_PRESETS,
];

const MAX_IMPORT_JSON_BYTES = 1024 * 1024;
const MAX_IMPORT_SCRIPT_BYTES = 65_536;
const MAX_IMPORT_CSV_BYTES = 2 * 1024 * 1024;

function utf8ByteLength(text: string): number {
  return typeof TextEncoder !== "undefined" ? new TextEncoder().encode(text).byteLength : text.length;
}

function hardwareFamilyToCardId(hw?: string | null): AscendCalcCardId | undefined {
  switch (hw?.trim().toLowerCase()) {
    case "a2":
    case "910b":
      return "a2-64g";
    case "a3":
      return "a3-die64g";
    case "310p":
      return "310p-24g";
    case "a5":
    case "950":
    case "950dt":
      return "950dt-128g";
    default:
      return undefined;
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PLACEHOLDER_MODEL_ARG_RE =
  /^(?:model|model_path|models?|checkpoint|your[-_]?model|path\/to\/model|\/path\/to\/.+)$/i;

function isConcreteCliModelArg(rawModelArg: string | null | undefined): boolean {
  if (!rawModelArg) return false;
  const trimmed = rawModelArg.trim();
  if (!trimmed || trimmed.includes("<") || trimmed.includes(">") || trimmed.includes("$")) return false;
  return !PLACEHOLDER_MODEL_ARG_RE.test(trimmed);
}

function matchPresetFromScriptArg(
  rawModelArg: string | null,
  modelPresets: readonly WorkbenchModelPresetOption[],
): string | null {
  if (!rawModelArg) return null;
  const trimmed = rawModelArg.trim();
  if (!trimmed || trimmed.includes("<") || trimmed.includes(">") || trimmed.includes("$")) return null;

  const lower = trimmed.toLowerCase();
  if (
    /(?:^|[^a-z0-9])(?:distill|distilled|vl|audio|omni|embedding|reranker|lite)(?:$|[^a-z0-9])/.test(lower)
  ) {
    return null;
  }

  const leaf = lower.replace(/[\\/]+$/, "").replace(/^.*[/\\]/, "");
  const normalizedLeaf = leaf
    .replace(
      /(?:[-_.](?:w[48]a(?:8|16)(?:sc|[-_]dynamic)?|fp8|bf16|fp16|int8|awq|gptq))+(?:[-_.]v\d+)?$/i,
      "",
    )
    .replace(/[._\s]+/g, "-");

  // 1. Exact workbench preset ID / displayName match ALWAYS wins (fixes e.g. `deepseek-v4-1-flash-1017`).
  for (const preset of modelPresets) {
    const pid = preset.id.toLowerCase();
    const pidNorm = pid.replace(/[._\s]+/g, "-");
    if (
      lower === pid ||
      leaf === pid ||
      normalizedLeaf === pid ||
      normalizedLeaf === pidNorm ||
      lower === preset.displayName.toLowerCase()
    ) {
      return preset.id;
    }
  }

  const presetIds = new Set(modelPresets.map((m) => m.id));

  const deployMatch = matchDeployPresetModelKey(trimmed);
  if (deployMatch && presetIds.has(deployMatch)) return deployMatch;

  const extendedMatch = matchExtendedPresetId(trimmed);
  if (extendedMatch && presetIds.has(extendedMatch)) return extendedMatch;

  // Sort by descending ID length with strict token-boundary matching so `glm-5-3-flash` beats `glm-5-3`.
  const sorted = [...modelPresets].sort((a, b) => b.id.length - a.id.length);
  const normalizedFull = lower.replace(/[._\s]+/g, "-");
  for (const preset of sorted) {
    const pidNorm = preset.id.toLowerCase().replace(/[._\s]+/g, "-");
    const boundaryRe = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(pidNorm)}(?:$|[^a-z0-9])`);
    if (boundaryRe.test(normalizedLeaf) || boundaryRe.test(normalizedFull)) {
      return preset.id;
    }
  }
  return null;
}

function safeParseWorkbenchScript(
  raw: string,
):
  | { readonly ok: true; readonly audit: ParsedWorkbenchScript }
  | { readonly ok: false; readonly reason: string } {
  try {
    const audit = parseWorkbenchScript(raw);
    return { ok: true, audit };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error && err.message ? err.message : "启动命令格式无效，无法解析。",
    };
  }
}

function extractDecodeOverridesFromAudit(dAudit: ParsedWorkbenchScript): Partial<WorkbenchConfigOverrides> {
  const ex = dAudit.extractedOverrides;
  const out: Record<string, unknown> = {};
  if (ex.tpSize !== undefined) out.decodeTpSize = ex.tpSize;
  if (ex.dpSize !== undefined) out.decodeDpSize = ex.dpSize;
  if (ex.dpLocalSize !== undefined) out.decodeDpLocalSize = ex.dpLocalSize;
  if (ex.ppSize !== undefined) out.decodePpSize = ex.ppSize;
  if (ex.pcpSize !== undefined) out.decodePcpSize = ex.pcpSize;
  if (ex.dcpSize !== undefined) out.decodeDcpSize = ex.dcpSize;
  if (ex.enableEp !== undefined) out.decodeEnableEp = ex.enableEp;
  if (ex.maxNumSeqs !== undefined) out.decodeMaxNumSeqs = ex.maxNumSeqs;
  if (ex.maxNumBatchedTokens !== undefined) out.decodeMaxNumBatchedTokens = ex.maxNumBatchedTokens;
  if (ex.gpuMemoryUtilization !== undefined) out.decodeGpuMemoryUtilization = ex.gpuMemoryUtilization;
  if (ex.maxModelLen !== undefined) out.decodeMaxModelLen = ex.maxModelLen;
  return out as Partial<WorkbenchConfigOverrides>;
}

function buildExternalWorkloadState(
  wl: ExternalWorkloadV25 | null,
  topology: "mixed" | "pd",
): { readonly load: RuntimeLoad; readonly jobs?: readonly Job[] } | null {
  if (!wl) return null;
  const base = defaultRuntimeLoad(topology);
  const kind: RuntimeLoad["kind"] = wl.qps !== undefined ? "open" : "closed";
  const concurrency = wl.concurrency ?? base.concurrency;
  const qps = wl.qps ?? base.qps;
  const load: RuntimeLoad = {
    kind,
    concurrency,
    qps,
    slo: base.slo,
  };
  if (wl.inputTokens === undefined && wl.outputTokens === undefined) {
    return { load };
  }
  const input = wl.inputTokens ?? 1024;
  const output = wl.outputTokens ?? 128;
  const count = Math.max(12, Math.min(36, concurrency * 6));
  const stepMs = wl.qps && wl.qps > 0 ? 1000 / wl.qps : 0;
  const jobs: Job[] = Array.from({ length: count }, (_, idx) => ({
    arrivalMs: stepMs > 0 ? Math.round(idx * stepMs * 1000) / 1000 : 0,
    input,
    output,
  }));
  return { load, jobs };
}

interface ResolvedUrlWorkbenchSnapshot {
  readonly parsed: ParsedV25UrlState;
  readonly parseError: ParsedV25UrlError | null;
  readonly modelInput: WorkbenchModelInput;
  readonly scriptText: string;
  readonly overridesA: WorkbenchConfigOverrides;
  readonly overridesB: WorkbenchConfigOverrides | null;
  readonly loadDraft: RuntimeLoad | null;
  readonly customJobs: readonly Job[] | undefined;
  readonly slo: Slo;
  readonly modern: boolean;
  readonly sessionOnlyImport: boolean;
}

function resolveWorkbenchUrlSnapshot(
  params: URLSearchParams,
  modelPresets: readonly WorkbenchModelPresetOption[],
): ResolvedUrlWorkbenchSnapshot {
  const parsed = parseV25UrlParams(params);
  const modern = params.get("wb.surface") === "2" || (parsed.stage === "deploy" && !parsed.recipe);
  let parseError: ParsedV25UrlError | null = parsed.parseError;

  const rawCmdParam = params.get("cmd");
  const rawPcmdParam = params.get("pcmd");
  const rawDcmdParam = params.get("dcmd");
  const hasExplicitCmd = Boolean(rawCmdParam && rawCmdParam.trim());
  const hasExplicitPdCmd = Boolean(
    (rawPcmdParam && rawPcmdParam.trim()) || (rawDcmdParam && rawDcmdParam.trim()),
  );

  let primaryCmdText: string | null = null;
  let primaryAudit: ParsedWorkbenchScript | null = null;
  let decodeAudit: ParsedWorkbenchScript | null = null;
  let doctorPreset: DoctorPreset | null = null;
  let extraOverrides: WorkbenchConfigOverrides = {};

  if (!parseError) {
    if (hasExplicitPdCmd) {
      const pDecoded = rawPcmdParam ? decodeSafeDoctorCmdParam(rawPcmdParam) : null;
      const dDecoded = rawDcmdParam ? decodeSafeDoctorCmdParam(rawDcmdParam) : null;
      if ((rawPcmdParam && !pDecoded) || (rawDcmdParam && !dDecoded)) {
        parseError = {
          code: "INVALID_COMMAND_PARAM",
          reason: "URL 中的 P/D 启动命令参数（pcmd/dcmd）解码失败或包含非法字符。",
        };
      } else {
        const hwCard = hardwareFamilyToCardId(params.get("hw"));
        const dhwCard = hardwareFamilyToCardId(params.get("dhw"));
        if (dhwCard && hwCard && dhwCard !== hwCard) {
          parseError = {
            code: "UNSUPPORTED_DUAL_HARDWARE",
            reason: "当前统一工作台暂不支持 P/D 异构机型混部（hw 与 dhw 不同），请统一机型后重试。",
          };
        } else {
          if (pDecoded) {
            const pRes = safeParseWorkbenchScript(pDecoded);
            if (!pRes.ok) {
              parseError = {
                code: "INVALID_COMMAND_PARAM",
                reason: `Prefill 启动命令解析失败：${pRes.reason}`,
              };
            } else {
              primaryCmdText = pDecoded;
              primaryAudit = pRes.audit;
            }
          }
          if (!parseError && dDecoded) {
            const dRes = safeParseWorkbenchScript(dDecoded);
            if (!dRes.ok) {
              parseError = {
                code: "INVALID_COMMAND_PARAM",
                reason: `Decode 启动命令解析失败：${dRes.reason}`,
              };
            } else {
              decodeAudit = dRes.audit;
              if (!primaryCmdText) {
                primaryCmdText = dDecoded;
                primaryAudit = dRes.audit;
              }
            }
          }
          if (!parseError) {
            extraOverrides = {
              topology: "pd",
              ...(decodeAudit ? extractDecodeOverridesFromAudit(decodeAudit) : {}),
            };
          }
        }
      }
    } else if (hasExplicitCmd) {
      const decoded = decodeSafeDoctorCmdParam(rawCmdParam);
      if (!decoded) {
        parseError = {
          code: "INVALID_COMMAND_PARAM",
          reason: "URL 中的启动命令参数 cmd 解码失败或为空，无法复原部署现场。",
        };
      } else {
        const res = safeParseWorkbenchScript(decoded);
        if (!res.ok) {
          parseError = {
            code: "INVALID_COMMAND_PARAM",
            reason: `URL 中的启动命令参数无效：${res.reason}`,
          };
        } else {
          primaryCmdText = decoded;
          primaryAudit = res.audit;
        }
      }
    } else if (parsed.presetId) {
      const foundDoctor = ALL_DOCTOR_PRESETS.find((p) => p.id === parsed.presetId) ?? null;
      if (foundDoctor) {
        doctorPreset = foundDoctor;
        const cardId = hardwareFamilyToCardId(foundDoctor.hardwareFamily);
        if (foundDoctor.kind === "single") {
          const res = safeParseWorkbenchScript(foundDoctor.command);
          if (res.ok) {
            primaryCmdText = foundDoctor.command;
            primaryAudit = res.audit;
            extraOverrides = {
              topology: "mixed",
              ...(cardId ? { cardId } : {}),
              version: foundDoctor.version,
            };
          }
        } else {
          const dCardId = hardwareFamilyToCardId(foundDoctor.decodeHardwareFamily);
          if (dCardId && cardId && dCardId !== cardId) {
            parseError = {
              code: "UNSUPPORTED_DUAL_HARDWARE",
              reason: `Doctor 预设 ${foundDoctor.id} 包含 P/D 异构机型，当前统一工作台暂不支持异构混部。`,
            };
          } else {
            const pRes = safeParseWorkbenchScript(foundDoctor.prefillCommand);
            const dRes = safeParseWorkbenchScript(foundDoctor.decodeCommand);
            if (pRes.ok && dRes.ok) {
              primaryCmdText = foundDoctor.prefillCommand;
              primaryAudit = pRes.audit;
              decodeAudit = dRes.audit;
              extraOverrides = {
                topology: "pd",
                ...(cardId ? { cardId } : {}),
                version: foundDoctor.version,
                ...extractDecodeOverridesFromAudit(dRes.audit),
              };
            }
          }
        }
      }
    }
  }

  let modelInput: WorkbenchModelInput;
  if (parsed.customModelJson) {
    modelInput = {
      configJson: parsed.customModelJson,
      displayName: parsed.customModelDisplayName ?? "自定义 HF 模型",
    };
  } else if (parsed.presetId && modelPresets.some((m) => m.id === parsed.presetId)) {
    modelInput = { presetId: parsed.presetId };
  } else {
    const matchedFromCmd =
      matchPresetFromScriptArg(primaryAudit?.rawModelArg ?? null, modelPresets) ??
      matchPresetFromScriptArg(decodeAudit?.rawModelArg ?? null, modelPresets);
    if (!parseError && !matchedFromCmd && (hasExplicitCmd || hasExplicitPdCmd)) {
      const unresolvedArg = primaryAudit?.rawModelArg ?? decodeAudit?.rawModelArg ?? null;
      if (isConcreteCliModelArg(unresolvedArg)) {
        parseError = {
          code: "UNKNOWN_CLI_MODEL",
          reason: `启动命令中的模型标识「${unresolvedArg}」未匹配到已知预设，请手动选择模型或导入对应 config.json，避免静默回退到默认模型。`,
        };
      }
    }
    modelInput = { presetId: matchedFromCmd ?? GLM52_CHALLENGE_ID };
  }

  const scriptText =
    primaryCmdText ??
    (modelInput.configJson ? "" : formatDefaultScriptForPreset(modelInput.presetId ?? GLM52_CHALLENGE_ID));

  const hasInboundOverrides =
    Object.keys(extraOverrides).length > 0 ||
    Object.keys(parsed.initialOverridesA).length > 0 ||
    Object.keys(primaryAudit?.extractedOverrides ?? {}).length > 0;
  const isBareLanding =
    parsed.stage === "deploy" &&
    !parsed.isV25DeepLink &&
    !parsed.recipe &&
    !parsed.presetId &&
    !parsed.customModelJson &&
    !primaryCmdText &&
    !doctorPreset &&
    !hasInboundOverrides;

  const overridesA: WorkbenchConfigOverrides = isBareLanding
    ? DEPLOYMENT_DEFAULTS
    : {
        ...(primaryAudit?.extractedOverrides ?? {}),
        ...extraOverrides,
        ...parsed.initialOverridesA,
      };
  const overridesB: WorkbenchConfigOverrides | null = parsed.initialOverridesB;

  if (!parseError) {
    const scriptExtracted = primaryAudit?.extractedOverrides;
    const explicitBounds =
      validateDeploymentBounds(overridesA, scriptExtracted) ??
      (overridesB ? validateDeploymentBounds(overridesB, scriptExtracted) : null);
    if (explicitBounds) {
      parseError = explicitBounds;
    } else {
      const resolvedBoundsA = checkWorkbenchDeploymentBounds({
        model: modelInput,
        scriptText,
        overrides: overridesA,
      });
      const resolvedBoundsB = overridesB
        ? checkWorkbenchDeploymentBounds({
            model: modelInput,
            scriptText,
            overrides: overridesB,
          })
        : null;
      const resolvedReason = resolvedBoundsA ?? resolvedBoundsB;
      if (resolvedReason) {
        parseError = {
          code: "DEPLOYMENT_BOUNDS_EXCEEDED",
          reason: resolvedReason,
        };
      }
    }
  }

  const effectiveTopo: "mixed" | "pd" =
    overridesA.topology ?? primaryAudit?.extractedOverrides.topology ?? "mixed";
  const defaultSlo = modern ? defaultRuntimeLoad(effectiveTopo).slo : { ...DEFAULT_V25_SLO };
  const slo: Slo = parsed.slo ?? defaultSlo;

  let loadDraft: RuntimeLoad | null = null;
  let customJobs: readonly Job[] | undefined;
  if (parsed.runtimeLoad) {
    loadDraft = {
      kind: parsed.runtimeLoad.kind,
      concurrency: parsed.runtimeLoad.concurrency,
      qps: parsed.runtimeLoad.qps,
      slo,
    };
  } else if (parsed.externalWorkload) {
    const extWl = buildExternalWorkloadState(parsed.externalWorkload, effectiveTopo);
    if (extWl) {
      loadDraft = { ...extWl.load, slo };
      customJobs = extWl.jobs;
    }
  }

  return {
    parsed,
    parseError,
    modelInput,
    scriptText,
    overridesA,
    overridesB,
    loadDraft,
    customJobs,
    slo,
    modern,
    sessionOnlyImport: Boolean(modelInput.configJson),
  };
}

function findStepInPlayableSource(
  source: WorkbenchPlayableSource,
  stepIndex: number,
  preferredLane: LaneKey | null,
  preferredReqId: RequestId | null,
): {
  readonly lane: LaneKey;
  readonly stepIndex: number;
  readonly startMs: number;
  readonly frameEndMs: number;
} | null {
  const { bundle } = source;
  let fallback: {
    readonly lane: LaneKey;
    readonly stepIndex: number;
    readonly startMs: number;
    readonly frameEndMs: number;
  } | null = null;

  for (const laneDesc of bundle.lanes) {
    const isPrefLane =
      preferredLane !== null &&
      laneDesc.lane.instanceId === preferredLane.instanceId &&
      laneDesc.lane.laneIndex === preferredLane.laneIndex;
    for (let s = 0; s < laneDesc.stepCount; s++) {
      const flat = laneDesc.stepOffset + s;
      const metaBase = flat * 5;
      const stIdx = bundle.stepMeta[metaBase]!;
      if (stIdx !== stepIndex) continue;
      const timeBase = flat * 4;
      const startMs = bundle.stepTimes[timeBase]!;
      const frameEndMs = bundle.stepTimes[timeBase + 2]!;
      const candidate = { lane: laneDesc.lane, stepIndex: stIdx, startMs, frameEndMs };
      if (isPrefLane) return candidate;
      if (preferredReqId !== null) {
        const offBase = flat * 4;
        const mStart = bundle.stepOffsets[offBase]!;
        const mCount = bundle.stepOffsets[offBase + 1]!;
        for (let m = 0; m < mCount; m++) {
          if (bundle.stepMemberInts[(mStart + m) * 10] === preferredReqId) {
            return candidate;
          }
        }
      }
      if (!fallback) fallback = candidate;
    }
  }
  return fallback;
}

function resolvePrimaryViolatingMetric(
  req: WorkbenchPlayableSource["requests"][number],
  slo: Slo,
): StatMetric {
  const ttft = Number.isFinite(req.firstTokenMs) ? req.firstTokenMs - req.arrivalMs : null;
  const e2el = Number.isFinite(req.endMs) ? req.endMs - req.arrivalMs : null;
  const tpot =
    req.outputTokens > 1 && Number.isFinite(req.firstTokenMs) && Number.isFinite(req.endMs)
      ? (req.endMs - req.firstTokenMs) / (req.outputTokens - 1)
      : null;
  if (slo.tpotMs !== null && tpot !== null && tpot > slo.tpotMs) return "TPOT";
  if (slo.ttftMs !== null && ttft !== null && ttft > slo.ttftMs) return "TTFT";
  if (slo.e2elMs !== null && e2el !== null && e2el > slo.e2elMs) return "E2EL";
  return "TPOT";
}

export function InferenceWorkbench(): React.ReactElement {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const stableSessionKeyRef = useRef<string | null>(null);
  if (stableSessionKeyRef.current === null) {
    stableSessionKeyRef.current = workbenchSessionKey(location);
  }
  const modelPresets = useMemo(() => listWorkbenchModelPresets(), []);
  const backTarget = useMemo(() => resolveToolsBackTarget(searchParams), [searchParams]);
  const initialSnapshot = useMemo(
    () => resolveWorkbenchUrlSnapshot(searchParams, modelPresets),
    [searchParams, modelPresets],
  );
  const initialParsed = initialSnapshot.parsed;

  const viewport = useWorkbenchV25Viewport();

  // Experiment identity & dual-side A / B configuration
  const [experimentId, setExperimentId] = useState<string>(() => initialParsed.expId ?? "exp-v25-1");
  const [revision, setRevision] = useState<number>(1);
  const [activeRecipe, setActiveRecipe] = useState<string | null>(() => initialParsed.recipe);
  const [modelInput, setModelInput] = useState<WorkbenchModelInput>(() => initialSnapshot.modelInput);
  const [scriptText, setScriptText] = useState<string>(() => initialSnapshot.scriptText);
  const [rawTrafficCsv, setRawTrafficCsv] = useState<string>(GLM52_SYNTHETIC_TRACE_CSV);
  const [customJobs, setCustomJobs] = useState<readonly Job[] | undefined>(() => initialSnapshot.customJobs);
  const [externalWorkload, setExternalWorkload] = useState<ExternalWorkloadV25 | null>(
    () => initialParsed.externalWorkload,
  );
  const [sessionOnlyImport, setSessionOnlyImport] = useState<boolean>(
    () => initialSnapshot.sessionOnlyImport,
  );
  const [connectorNote, setConnectorNote] = useState<string | null>(() => initialParsed.connector);

  const [overridesA, setOverridesA] = useState<WorkbenchConfigOverrides>(() => initialSnapshot.overridesA);
  const [overridesB, setOverridesB] = useState<WorkbenchConfigOverrides | null>(
    () => initialSnapshot.overridesB,
  );
  const [acceptTightBudgetRisk, setAcceptTightBudgetRisk] = useState<boolean>(
    () => initialParsed.acceptTightBudgetRisk,
  );
  const [stage, setStage] = useState<Stage>(() => initialParsed.stage);
  // Keep archived recipe, trace and perf URLs on their original replay contract.
  const [modern, setModern] = useState<boolean>(() => initialSnapshot.modern);
  const [loadDraft, setLoadDraft] = useState<RuntimeLoad | null>(() => initialSnapshot.loadDraft);
  const replayMemory = useRef(new Map<string, { clock: number; speed: number }>());
  const [side, setSide] = useState<Side>(() => (initialSnapshot.overridesB ? initialParsed.side : "A"));
  const [activePrescriptionId, setActivePrescriptionId] = useState<string | null>(null);

  // Explicit URL RestoreState machine (P1-14)
  const needsInitialSweepRestore = Boolean(
    initialSnapshot.parseError === null &&
      initialParsed.stage === "live" &&
      (initialParsed.axisKind === "closed" || initialParsed.axisKind === "open") &&
      initialParsed.axisX !== null,
  );
  const [coldRestoreActive, setColdRestoreActive] = useState<boolean>(() => needsInitialSweepRestore);
  const [restoreState, setRestoreState] = useState<RestoreStateV25>(() => {
    if (initialSnapshot.parseError) {
      return {
        kind: "unrecoverable",
        code: initialSnapshot.parseError.code,
        reason: initialSnapshot.parseError.reason,
      };
    }
    if (needsInitialSweepRestore) {
      return {
        kind: "rebuilding",
        pointId:
          initialParsed.pointId ?? `${initialParsed.side}:${initialParsed.axisKind}:${initialParsed.axisX}`,
      };
    }
    return { kind: "ready", focus: null };
  });

  // Stage 01 local selection
  const selectedLayerIndex = initialParsed.layer ?? 33;
  const [selectedPool, setSelectedPool] = useState<PoolRole>("mixed");

  // Stage 02 live focus, clock & playback
  const [clockMs, setClockMs] = useState<number>(() => initialParsed.clockMs ?? 0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<0.25 | 0.5 | 1 | 2>(1);
  const [liveMode, setLiveMode] = useState<"fleet" | "follow" | "isolatedCompare">("fleet");
  const [focusedReqId, setFocusedReqId] = useState<RequestId | null>(() => initialParsed.reqId);
  const [focusedInstanceId, setFocusedInstanceId] = useState<InstanceId | null>(null);
  const [viewRangeMs, setViewRangeMs] = useState<TimeRange | undefined>(
    () => initialParsed.rangeMs ?? undefined,
  );
  const [layerLensTarget, setLayerLensTarget] = useState<ScoreLayerLensTargetV25 | null>(null);
  const [activeFocusEventId, setActiveFocusEventId] = useState<string | null>(() => initialParsed.eventId);
  const [drilledLiveSource, setDrilledLiveSource] = useState<WorkbenchPlayableSource | null>(null);
  const [drilledFocus, setDrilledFocus] = useState<Focus | null>(null);
  const [originContext, setOriginContext] = useState<OriginCellContextV25 | null>(null);
  const pendingRestoreScrollTopRef = useRef<number | null>(null);
  const preIsolatedRestoreRef = useRef<{
    readonly clockMs: number;
    readonly viewRangeMs: TimeRange | undefined;
  } | null>(null);
  const isolatedTriggeredKeyRef = useRef<string | null>(null);
  const coldTraceVerifiedRef = useRef<boolean>(false);
  const coldRestoreSawSweepRef = useRef<boolean>(false);

  // Stage 03 performance & AISBench state
  const [perfAxisKind, setPerfAxisKind] = useState<PerfAxisKindV25>(
    () => initialParsed.axisKind ?? (initialParsed.stage === "perf" ? "closed" : "trace"),
  );
  const [perfWorkloadPreset, setPerfWorkloadPreset] = useState<PerfWorkloadPresetV25>(
    () => initialParsed.workloadPreset ?? "sweep144",
  );
  const [perfViewMode, setPerfViewMode] = useState<PerformanceViewMode>("curves");
  const [reportSubView, setReportSubView] = useState<ReportSubView>("samples");
  const [slo, setSlo] = useState<Slo>(() => initialSnapshot.slo);
  const [importedAisBench, setImportedAisBench] = useState<AisBenchImportResult | null>(null);

  // Overlay Settings Drawer state
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsDrawerTabId>("model");
  const paramsButtonRef = useRef<HTMLButtonElement | null>(null);

  // Absorb in-app Doctor/CLI handoff payloads ONLY after navigation commits to this destination workbench (P2-4, P2-5).
  const handoffSeqParam = searchParams.get("handoffSeq");
  useEffect(() => {
    const applyDoctorPayload = (payload: DoctorHandoffPayload) => {
      const cmd = payload.commandText?.trim();
      const dCmd = payload.decodeCommandText?.trim();
      if (!cmd && !dCmd) return;

      const resolvedCard = payload.cardId ?? hardwareFamilyToCardId(payload.hardwareFamily);
      const decodeCard = hardwareFamilyToCardId(payload.decodeHardwareFamily);
      if (decodeCard && resolvedCard && decodeCard !== resolvedCard) {
        setPlaying(false);
        setRestoreState({
          kind: "unrecoverable",
          code: "UNSUPPORTED_DUAL_HARDWARE",
          reason: "当前统一工作台暂不支持 P/D 异构机型混部（Prefill 与 Decode 机型不同），请统一机型后重试。",
        });
        return;
      }

      const primaryScript = cmd || dCmd || "";
      const pRes = safeParseWorkbenchScript(primaryScript);
      if (!pRes.ok) {
        setPlaying(false);
        setRestoreState({
          kind: "unrecoverable",
          code: "INVALID_COMMAND_PARAM",
          reason: `交接的启动命令解析失败：${pRes.reason}`,
        });
        return;
      }

      let decodeOv: Partial<WorkbenchConfigOverrides> = {};
      let decodeModelArg: string | null = null;
      if (dCmd && cmd) {
        const dRes = safeParseWorkbenchScript(dCmd);
        if (!dRes.ok) {
          setPlaying(false);
          setRestoreState({
            kind: "unrecoverable",
            code: "INVALID_COMMAND_PARAM",
            reason: `交接的 Decode 启动命令解析失败：${dRes.reason}`,
          });
          return;
        }
        decodeOv = extractDecodeOverridesFromAudit(dRes.audit);
        decodeModelArg = dRes.audit.rawModelArg;
      }

      const matchedPreset =
        (payload.modelId && modelPresets.some((m) => m.id === payload.modelId) ? payload.modelId : null) ??
        matchPresetFromScriptArg(pRes.audit.rawModelArg, modelPresets) ??
        matchPresetFromScriptArg(decodeModelArg, modelPresets);

      if (!matchedPreset) {
        const unresolvedArg = pRes.audit.rawModelArg ?? decodeModelArg ?? null;
        if (isConcreteCliModelArg(unresolvedArg)) {
          setPlaying(false);
          setRestoreState({
            kind: "unrecoverable",
            code: "UNKNOWN_CLI_MODEL",
            reason: `交接的启动命令包含未知模型标识「${unresolvedArg}」，请手动选择模型或导入对应 config.json。`,
          });
          return;
        }
      }

      const isPd = payload.topology === "pd" || Boolean(cmd && dCmd);
      const nextOverrides: WorkbenchConfigOverrides = {
        ...pRes.audit.extractedOverrides,
        topology: isPd ? "pd" : "mixed",
        ...(resolvedCard ? { cardId: resolvedCard } : {}),
        ...(payload.weightPrecision ? { weightPrecision: payload.weightPrecision } : {}),
        ...(payload.version ? { version: payload.version } : {}),
        ...decodeOv,
      };
      const nextModel: WorkbenchModelInput = matchedPreset ? { presetId: matchedPreset } : modelInput;
      const explicitBoundsErr = validateDeploymentBounds(nextOverrides, pRes.audit.extractedOverrides);
      const resolvedBoundsReason =
        explicitBoundsErr?.reason ??
        checkWorkbenchDeploymentBounds({
          model: nextModel,
          scriptText: primaryScript,
          overrides: nextOverrides,
        });
      if (resolvedBoundsReason) {
        setPlaying(false);
        setRestoreState({
          kind: "unrecoverable",
          code: "DEPLOYMENT_BOUNDS_EXCEEDED",
          reason: resolvedBoundsReason,
        });
        return;
      }

      setPlaying(false);
      setRestoreState({ kind: "ready", focus: null });
      setModelInput(nextModel);
      setScriptText(primaryScript);
      setOverridesA(nextOverrides);
      setOverridesB(null);
      setAcceptTightBudgetRisk(false);
      setSide("A");
      setActiveRecipe(null);
      setDrilledLiveSource(null);
      setDrilledFocus(null);
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setSessionOnlyImport(false);
      setStage("deploy");
      setRevision((r) => r + 1);
      const serialized = serializeV25UrlParams({
        stage: "deploy",
        side: "A",
        experimentId,
        axis: null,
        pointId: null,
        runId: null,
        focus: null,
        align: "absolute",
        recipe: null,
        presetId: nextModel.presetId !== GLM52_CHALLENGE_ID ? (nextModel.presetId ?? null) : null,
        workloadPreset: perfWorkloadPreset,
        overridesA: nextOverrides,
        overridesB: null,
        externalWorkload: null,
        runtimeLoad: null,
        slo,
        sessionOnlyImport: false,
        acceptTightBudgetRisk: false,
        existingParams: searchParams,
      });
      if (modern) serialized.set("wb.surface", "2");
      preserveWikiBackParams(serialized, searchParams);
      setSearchParams(serialized, {
        replace: true,
        state: { studioSession: stableSessionKeyRef.current },
      });
    };

    const navKey = location.key;
    const expectedSeq =
      handoffSeqParam && /^\d+$/.test(handoffSeqParam) ? Number(handoffSeqParam) : undefined;
    // P2-5: an unaddressed route (no `handoffSeq`) must NEVER steal a pending sequenced handoff payload.
    if (expectedSeq === undefined) return;
    const next = workbenchHandoffStore.consumeDoctor(expectedSeq);
    if (next && navKey !== undefined) {
      applyDoctorPayload(next);
    } else if (
      !next &&
      !searchParams.get("cmd")?.trim() &&
      !searchParams.get("pcmd")?.trim() &&
      !searchParams.get("dcmd")?.trim() &&
      !searchParams.get("preset")?.trim() &&
      !searchParams.get("customModel")?.trim() &&
      !searchParams.get("wb.cfg")?.trim()
    ) {
      setPlaying(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "HANDOFF_EXPIRED",
        reason: "该站内交接链接对应的启动命令已被消费或原会话已结束，请返回知识页重新点击「带入工作台」。",
      });
    }
  }, [
    location.key,
    handoffSeqParam,
    modelPresets,
    modelInput,
    experimentId,
    perfWorkloadPreset,
    slo,
    modern,
    searchParams,
    setSearchParams,
  ]);

  const effectiveOverridesA: WorkbenchConfigOverrides = useMemo(
    () => (acceptTightBudgetRisk ? { ...overridesA, allowTightBudgetConditional: true } : overridesA),
    [overridesA, acceptTightBudgetRisk],
  );

  const effectiveOverridesB: WorkbenchConfigOverrides | null = useMemo(
    () =>
      overridesB
        ? acceptTightBudgetRisk
          ? { ...overridesB, allowTightBudgetConditional: true }
          : overridesB
        : null,
    [overridesB, acceptTightBudgetRisk],
  );

  // Synchronous Stage 01 Deployment evaluations (A & B), strictly guarded against unbounded inputs (P1-1)
  const reportA = useMemo(() => {
    if (
      restoreState.kind === "unrecoverable" ||
      validateDeploymentBounds(effectiveOverridesA) !== null ||
      checkWorkbenchDeploymentBounds({
        model: modelInput,
        scriptText,
        overrides: effectiveOverridesA,
      }) !== null
    ) {
      return evaluateWorkbenchDeployment({
        model: { presetId: GLM52_CHALLENGE_ID },
        scriptText: "",
        overrides: {},
      });
    }
    return evaluateWorkbenchDeployment({
      model: modelInput,
      scriptText,
      overrides: effectiveOverridesA,
      ...(customJobs ? { jobs: customJobs } : {}),
    });
  }, [restoreState.kind, modelInput, scriptText, effectiveOverridesA, customJobs]);

  const reportB = useMemo(() => {
    if (
      !effectiveOverridesB ||
      restoreState.kind === "unrecoverable" ||
      validateDeploymentBounds(effectiveOverridesB) !== null ||
      checkWorkbenchDeploymentBounds({
        model: modelInput,
        scriptText,
        overrides: effectiveOverridesB,
      }) !== null
    ) {
      return null;
    }
    return evaluateWorkbenchDeployment({
      model: modelInput,
      scriptText,
      overrides: effectiveOverridesB,
      ...(customJobs ? { jobs: customJobs } : {}),
    });
  }, [restoreState.kind, modelInput, scriptText, effectiveOverridesB, customJobs]);

  const hasSideB = overridesB !== null && reportB !== null;
  const effectiveSide: Side = hasSideB ? side : "A";
  const activeReport = effectiveSide === "B" && reportB ? reportB : reportA;
  const runtimeLoad = useMemo(
    () => ({ ...(loadDraft ?? defaultRuntimeLoad(activeReport.effectiveConfig.topology)), slo }),
    [activeReport.effectiveConfig.topology, loadDraft, slo],
  );
  const changeLoad = (next: RuntimeLoad) => {
    setLoadDraft(next);
    setSlo(next.slo);
  };
  const runtime = modern && stage === "live" && restoreState.kind !== "unrecoverable";

  // Keep selectedPool coherent with topology
  useEffect(() => {
    const topo = activeReport.effectiveConfig.topology;
    setSelectedPool((prev) => {
      if (topo === "pd" && prev === "mixed") return "prefill";
      if (topo === "mixed" && prev !== "mixed") return "mixed";
      return prev;
    });
  }, [activeReport.effectiveConfig.topology]);

  const projectionA = useMemo(
    () =>
      projectDeployment(reportA, {
        revision,
        selectedLayerIndex,
        selectedPool,
      }),
    [reportA, revision, selectedLayerIndex, selectedPool],
  );

  const projectionB = useMemo(
    () =>
      reportB
        ? projectDeployment(reportB, {
            revision,
            selectedLayerIndex,
            selectedPool,
            baselineReport: reportA,
          })
        : null,
    [reportA, reportB, revision, selectedLayerIndex, selectedPool],
  );

  const activeProjection = effectiveSide === "B" && projectionB ? projectionB : projectionA;
  const canEnterLiveFromDeploy = activeProjection.capability
    ? activeProjection.capability.kind === "sim"
    : activeProjection.capabilityTier === "sim";
  const isConditionalSim = Boolean(
    activeProjection.capability?.kind === "sim" && activeProjection.capability.conditional,
  );
  const calibratedOverrides = useMemo(() => {
    if (
      activeReport.blockerKind !== "unsupported-clock" ||
      !activeReport.canBoot ||
      !activeReport.roles.some(
        (r) => r.role === "decode" && r.nodesPerInstance === 2 && r.plan.inputSummary.epWorldSize === 32,
      )
    )
      return null;
    const candidate = { ...(effectiveSide === "B" && overridesB ? overridesB : overridesA), ...DUAL_DECODE };
    const checked = evaluateWorkbenchDeployment({
      model: modelInput,
      scriptText,
      overrides: candidate,
      ...(customJobs ? { jobs: customJobs } : {}),
    });
    return checked.canSimulateLive ? candidate : null;
  }, [activeReport, modelInput, scriptText, overridesA, overridesB, effectiveSide, customJobs]);

  const coldRestoreTarget = useMemo(() => {
    if (!coldRestoreActive || restoreState.kind === "unrecoverable") return null;
    if (initialParsed.axisKind !== "closed" && initialParsed.axisKind !== "open") return null;
    if (initialParsed.axisX === null) return null;
    return {
      side: initialParsed.side,
      axisKind: initialParsed.axisKind,
      xValue: initialParsed.axisX,
    } as const;
  }, [coldRestoreActive, restoreState.kind, initialParsed.side, initialParsed.axisKind, initialParsed.axisX]);

  // Stage 02 Live Worker Session
  const live = useWorkbenchV25Live({
    stage,
    side: effectiveSide,
    revision,
    modelInput,
    scriptText,
    customJobs,
    overridesA: effectiveOverridesA,
    overridesB: effectiveOverridesB,
    reportA,
    reportB,
    acceptTightBudgetRisk,
    disabled: runtime || restoreState.kind === "unrecoverable" || coldRestoreTarget !== null,
  });

  // Stage 03 Sweep Worker Pool + Hydration + AISBench Reports (controlled activeSide — P1-03)
  const sweep = useWorkbenchV25Sweep({
    stage,
    activeSide: effectiveSide,
    onChangeSide: (nextSide) => {
      setPlaying(false);
      setSide(nextSide);
    },
    experimentId,
    revision,
    modelInput,
    scriptText,
    rawTrafficCsv,
    customJobs,
    overridesA: effectiveOverridesA,
    overridesB: effectiveOverridesB,
    acceptTightBudgetRisk,
    conditionalA: Boolean(projectionA.capability?.kind === "sim" && projectionA.capability.conditional),
    conditionalB: Boolean(projectionB?.capability?.kind === "sim" && projectionB.capability.conditional),
    slo,
    perfAxisKind,
    perfWorkloadPreset,
    initialAxisX: initialParsed.axisX,
    liveSourceA: live.liveSourceA,
    liveSourceB: live.liveSourceB,
    importedAisBench,
    coldRestoreTarget,
    keepPinnedPointId: drilledFocus?.pointId ?? null,
    disabled: restoreState.kind === "unrecoverable",
  });

  // Authoritative active Live Playable Source (STRICT side identity: NEVER borrow opposite side! P1-11)
  const activeLiveSource: WorkbenchPlayableSource | null = useMemo(() => {
    if (drilledLiveSource) return drilledLiveSource;
    return effectiveSide === "B" ? live.liveSourceB : live.liveSourceA;
  }, [drilledLiveSource, effectiveSide, live.liveSourceA, live.liveSourceB]);

  const comparisonLiveSource: WorkbenchPlayableSource | null = useMemo(() => {
    if (drilledLiveSource) return null;
    if (!live.liveSourceA || !live.liveSourceB) return null;
    return effectiveSide === "A" ? live.liveSourceB : live.liveSourceA;
  }, [drilledLiveSource, effectiveSide, live.liveSourceA, live.liveSourceB]);

  // Verify & atomically restore cold-start URL deep links on closed/open sweep points (P1-14)
  useEffect(() => {
    if (!coldRestoreTarget || restoreState.kind === "unrecoverable") return;
    if (sweep.isSweeping) {
      coldRestoreSawSweepRef.current = true;
    }
    const targetEntry = coldRestoreTarget.side === "B" ? sweep.activeEntryB : sweep.activeEntryA;
    const targetSource = coldRestoreTarget.side === "B" ? sweep.activeSourceB : sweep.activeSourceA;
    if (!targetEntry) {
      if (coldRestoreSawSweepRef.current && !sweep.isSweeping) {
        // Sweep actually ran and finished without producing the target point
        setColdRestoreActive(false);
        setRestoreState({
          kind: "unrecoverable",
          code: "POINT_REBUILD_FAILED",
          reason: `无法按配方重建目标负载档位（${coldRestoreTarget.side} · ${coldRestoreTarget.axisKind}=${coldRestoreTarget.xValue}）。`,
        });
      }
      return;
    }
    if (targetEntry.point.evidence.kind !== "sim") {
      setColdRestoreActive(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "POINT_NOT_SIMULATABLE",
        reason: "该负载点无逐事件离散仿真现场，无法恢复运行现场。",
      });
      return;
    }
    if (!targetSource) return;

    // Verify runId / reqId / stepIndex / eventId
    if (initialParsed.runId && initialParsed.runId !== targetSource.identity.runId) {
      setColdRestoreActive(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "RUN_ID_MISMATCH",
        reason: `重建运行身份不匹配（期望 ${initialParsed.runId}，实际 ${targetSource.identity.runId}）。`,
      });
      return;
    }
    if (initialParsed.reqId !== null && !targetSource.requests.some((r) => r.id === initialParsed.reqId)) {
      setColdRestoreActive(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "INVALID_REQ_ID",
        reason: `目标运行中不存在请求编号 #${initialParsed.reqId + 1}。`,
      });
      return;
    }

    const matchedStep =
      initialParsed.stepIndex !== null
        ? findStepInPlayableSource(
            targetSource,
            initialParsed.stepIndex,
            initialParsed.lane,
            initialParsed.reqId,
          )
        : null;
    if (initialParsed.stepIndex !== null && !matchedStep) {
      setColdRestoreActive(false);
      setRestoreState({
        kind: "unrecoverable",
        code: "INVALID_STEP_INDEX",
        reason: `目标运行中不存在计算步 Step ${initialParsed.stepIndex}。`,
      });
      return;
    }

    const fallbackAnchor = resolveDefaultLiveAnchorV25(targetSource, {
      reqId: initialParsed.reqId,
      clockMs: initialParsed.clockMs,
    });
    const exactClockMs =
      initialParsed.clockMs !== null
        ? Math.max(0, Math.min(targetSource.playbackEndMs, initialParsed.clockMs))
        : matchedStep
          ? matchedStep.startMs + (matchedStep.frameEndMs - matchedStep.startMs) / 2
          : fallbackAnchor.clockMs;
    const restoredRange: TimeRange = initialParsed.rangeMs ?? [0, Math.max(1, targetSource.playbackEndMs)];
    const restoredFocus: Focus = {
      pointId: targetEntry.point.id,
      runId: targetSource.identity.runId,
      reqId: initialParsed.reqId ?? fallbackAnchor.reqId,
      eventId: initialParsed.eventId,
      intervalIndex: initialParsed.intervalIndex,
      lane: matchedStep?.lane ?? initialParsed.lane,
      stepIndex: matchedStep?.stepIndex ?? null,
      rank: null,
      layer: matchedStep ? (initialParsed.layer ?? 33) : initialParsed.layer,
      opIndex: initialParsed.opIndex,
      clockMs: exactClockMs,
      rangeMs: restoredRange,
    };

    anchoredRunIdRef.current = targetSource.identity.runId;
    setDrilledLiveSource(targetSource);
    setDrilledFocus(restoredFocus);
    setSide(coldRestoreTarget.side);
    setClockMs(exactClockMs);
    setFocusedReqId(restoredFocus.reqId);
    setViewRangeMs(initialParsed.rangeMs ?? undefined);
    setActiveFocusEventId(initialParsed.eventId);

    if (matchedStep) {
      const dur = Math.max(1e-6, matchedStep.frameEndMs - matchedStep.startMs);
      const parentSpan = Math.max(1e-6, restoredRange[1] - restoredRange[0]);
      setLayerLensTarget(
        Object.freeze({
          runId: targetSource.identity.runId,
          lane: matchedStep.lane,
          stepIndex: matchedStep.stepIndex,
          stepRangeMs: [matchedStep.startMs, matchedStep.frameEndMs] as const,
          parentRangeMs: restoredRange,
          zoomScale: dur < 1 ? "us" : dur < 1000 ? "ms" : "s",
          zoomFactor: Math.max(1, parentSpan / dur),
          layerIndex: initialParsed.layer ?? 33,
          opIndex: initialParsed.opIndex,
          reqId: restoredFocus.reqId,
          intervalIndex: initialParsed.intervalIndex,
        }),
      );
    }

    setColdRestoreActive(false);
    setRestoreState({ kind: "ready", focus: restoredFocus });
  }, [
    coldRestoreTarget,
    restoreState.kind,
    sweep.activeEntryA,
    sweep.activeEntryB,
    sweep.activeSourceA,
    sweep.activeSourceB,
    sweep.isSweeping,
    initialParsed,
  ]);

  // Verify cold-start trace deep links (e.g. invalid reqId / stepIndex / runId fail closed) (P1-14)
  useEffect(() => {
    if (
      coldTraceVerifiedRef.current ||
      coldRestoreTarget !== null ||
      restoreState.kind === "unrecoverable" ||
      !initialParsed.isV25DeepLink ||
      initialParsed.stage !== "live" ||
      !activeLiveSource
    ) {
      return;
    }
    coldTraceVerifiedRef.current = true;
    if (initialParsed.runId && initialParsed.runId !== activeLiveSource.identity.runId) {
      setRestoreState({
        kind: "unrecoverable",
        code: "RUN_ID_MISMATCH",
        reason: `链接指向的运行身份 ${initialParsed.runId} 与当前重建结果不一致。`,
      });
      return;
    }
    if (
      initialParsed.reqId !== null &&
      !activeLiveSource.requests.some((r) => r.id === initialParsed.reqId)
    ) {
      setRestoreState({
        kind: "unrecoverable",
        code: "INVALID_REQ_ID",
        reason: `当前运行中不存在请求 #${initialParsed.reqId + 1}。`,
      });
      return;
    }
    if (initialParsed.stepIndex !== null) {
      const matched = findStepInPlayableSource(
        activeLiveSource,
        initialParsed.stepIndex,
        initialParsed.lane,
        initialParsed.reqId,
      );
      if (!matched) {
        setRestoreState({
          kind: "unrecoverable",
          code: "INVALID_STEP_INDEX",
          reason: `当前运行中不存在计算步 Step ${initialParsed.stepIndex}。`,
        });
        return;
      }
      const range: TimeRange = initialParsed.rangeMs ?? [0, Math.max(1, activeLiveSource.playbackEndMs)];
      const dur = Math.max(1e-6, matched.frameEndMs - matched.startMs);
      setLayerLensTarget(
        Object.freeze({
          runId: activeLiveSource.identity.runId,
          lane: matched.lane,
          stepIndex: matched.stepIndex,
          stepRangeMs: [matched.startMs, matched.frameEndMs] as const,
          parentRangeMs: range,
          zoomScale: dur < 1 ? "us" : dur < 1000 ? "ms" : "s",
          zoomFactor: Math.max(1, (range[1] - range[0]) / dur),
          layerIndex: initialParsed.layer ?? 33,
          opIndex: initialParsed.opIndex,
          reqId: initialParsed.reqId,
          intervalIndex: initialParsed.intervalIndex,
        }),
      );
    }
  }, [coldRestoreTarget, restoreState.kind, initialParsed, activeLiveSource]);

  // Anchor default clock when a new live source arrives (unless explicitly drilled/URL-specified)
  const anchoredRunIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeLiveSource) return;
    if (anchoredRunIdRef.current === activeLiveSource.identity.runId) return;
    anchoredRunIdRef.current = activeLiveSource.identity.runId;
    if (drilledFocus && drilledFocus.runId === activeLiveSource.identity.runId) {
      setClockMs(drilledFocus.clockMs);
      setFocusedReqId(drilledFocus.reqId);
      setViewRangeMs(drilledFocus.rangeMs);
      return;
    }
    const anchor = resolveDefaultLiveAnchorV25(activeLiveSource, {
      reqId: initialParsed.reqId,
      clockMs: initialParsed.clockMs,
    });
    setClockMs(anchor.clockMs);
    setFocusedReqId(anchor.reqId);
    setViewRangeMs(initialParsed.rangeMs ?? undefined);
  }, [activeLiveSource, drilledFocus, initialParsed.reqId, initialParsed.clockMs, initialParsed.rangeMs]);

  // Compute SSR-safe initial render clock/focus so SSR & first hydration frame match 100% (§6.3)
  const effectiveRenderAnchor = useMemo(() => {
    if (!activeLiveSource) return { clockMs, reqId: focusedReqId };
    if (anchoredRunIdRef.current === activeLiveSource.identity.runId) {
      return { clockMs, reqId: focusedReqId };
    }
    if (drilledFocus && drilledFocus.runId === activeLiveSource.identity.runId) {
      return { clockMs: drilledFocus.clockMs, reqId: drilledFocus.reqId };
    }
    return resolveDefaultLiveAnchorV25(activeLiveSource, {
      reqId: initialParsed.reqId,
      clockMs: initialParsed.clockMs,
    });
  }, [activeLiveSource, clockMs, focusedReqId, drilledFocus, initialParsed.reqId, initialParsed.clockMs]);

  const displayClockMs = effectiveRenderAnchor.clockMs;
  const displayFocusedReqId = effectiveRenderAnchor.reqId;

  // Isolated single-request baseline lookup & auto-trigger (P1-05)
  const isolatedBaselineSource = useMemo(() => {
    if (!activeLiveSource || displayFocusedReqId === null) return null;
    return sweep.isolatedCache[`${activeLiveSource.identity.runId}:${displayFocusedReqId}`] ?? null;
  }, [activeLiveSource, displayFocusedReqId, sweep.isolatedCache]);

  const handleRequestIsolatedRerun = useCallback(
    (reqId: RequestId) => {
      if (!activeLiveSource) return;
      const sideOv = effectiveSide === "B" && effectiveOverridesB ? effectiveOverridesB : effectiveOverridesA;
      isolatedTriggeredKeyRef.current = `${activeLiveSource.identity.runId}:${reqId}`;
      void sweep.runIsolatedSingleRequest(activeLiveSource, reqId, effectiveSide, sideOv);
    },
    [activeLiveSource, effectiveSide, effectiveOverridesA, effectiveOverridesB, sweep],
  );

  // Auto-trigger isolated baseline whenever in `isolatedCompare` mode with a resolved `displayFocusedReqId` (P1-05)
  useEffect(() => {
    if (
      stage !== "live" ||
      liveMode !== "isolatedCompare" ||
      !activeLiveSource ||
      displayFocusedReqId === null ||
      isolatedBaselineSource !== null
    ) {
      return;
    }
    const key = `${activeLiveSource.identity.runId}:${displayFocusedReqId}`;
    if (isolatedTriggeredKeyRef.current === key) return;
    isolatedTriggeredKeyRef.current = key;
    const sideOv = effectiveSide === "B" && effectiveOverridesB ? effectiveOverridesB : effectiveOverridesA;
    void sweep.runIsolatedSingleRequest(activeLiveSource, displayFocusedReqId, effectiveSide, sideOv);
  }, [
    stage,
    liveMode,
    activeLiveSource,
    displayFocusedReqId,
    isolatedBaselineSource,
    effectiveSide,
    effectiveOverridesA,
    effectiveOverridesB,
    sweep,
  ]);

  const handleChangeLiveMode = useCallback(
    (nextMode: "fleet" | "follow" | "isolatedCompare") => {
      setLiveMode((prevMode) => {
        if (nextMode === "isolatedCompare" && prevMode !== "isolatedCompare") {
          preIsolatedRestoreRef.current = {
            clockMs: displayClockMs,
            viewRangeMs,
          };
        } else if (prevMode === "isolatedCompare" && nextMode !== "isolatedCompare") {
          const saved = preIsolatedRestoreRef.current;
          preIsolatedRestoreRef.current = null;
          if (saved) {
            setClockMs(saved.clockMs);
            setViewRangeMs(saved.viewRangeMs);
          }
        }
        return nextMode;
      });
      if (nextMode === "isolatedCompare" && displayFocusedReqId !== null && !isolatedBaselineSource) {
        handleRequestIsolatedRerun(displayFocusedReqId);
      }
    },
    [displayClockMs, viewRangeMs, displayFocusedReqId, isolatedBaselineSource, handleRequestIsolatedRerun],
  );

  const [modelDrawer, showModelDrawer] = useState(false);
  const [measurement, setMeasurement] = useState<Measurement | null>(null);

  // Sync URL cleanly: push on stage switch / drill-in, replace on scrub release, never during playback (§6.3, P1-14)
  const isRestoringPopRef = useRef<boolean>(false);
  const syncUrl = useCallback(
    (
      next: {
        readonly stage: Stage;
        readonly side?: Side;
        readonly clockMs?: number;
        readonly reqId?: RequestId | null;
        readonly rangeMs?: TimeRange | undefined;
        readonly focus?: Focus | null;
        readonly point?: LoadPoint | null;
        readonly recipe?: string | null;
        readonly acceptTightBudgetRisk?: boolean;
        readonly baseline?: WorkbenchConfigOverrides;
        readonly overridesA?: WorkbenchConfigOverrides;
        readonly overridesB?: WorkbenchConfigOverrides | null;
        readonly modelInput?: WorkbenchModelInput;
        readonly workloadPreset?: PerfWorkloadPresetV25;
        readonly axisKind?: PerfAxisKindV25;
        readonly axisX?: number | null;
        readonly modern?: boolean;
        readonly externalWorkload?: ExternalWorkloadV25 | null;
        readonly loadDraft?: RuntimeLoad | null;
        readonly slo?: Slo;
        readonly sessionOnlyImport?: boolean;
        readonly ignoreUnrecoverable?: boolean;
      },
      mode: "push" | "replace",
    ) => {
      if (
        typeof window === "undefined" ||
        isRestoringPopRef.current ||
        (!next.ignoreUnrecoverable && restoreState.kind === "unrecoverable")
      ) {
        return;
      }
      const targetStage = next.stage;
      const targetSide = next.side ?? effectiveSide;
      const targetModern = next.modern !== undefined ? next.modern : modern;
      const targetModel = next.modelInput ?? modelInput;
      const targetOverridesA = next.baseline ?? next.overridesA ?? overridesA;
      const targetOverridesB =
        next.baseline !== undefined ? null : next.overridesB !== undefined ? next.overridesB : overridesB;
      const targetWorkloadPreset = next.workloadPreset ?? perfWorkloadPreset;
      const targetAxisKind = next.axisKind ?? perfAxisKind;
      const targetAxisX = next.axisX !== undefined ? next.axisX : sweep.selectedXValue;
      const targetExternalWorkload =
        next.externalWorkload !== undefined ? next.externalWorkload : externalWorkload;
      const targetLoadDraft = next.loadDraft !== undefined ? next.loadDraft : loadDraft;
      const targetSlo = next.slo ?? slo;
      const targetSessionOnlyImport =
        next.sessionOnlyImport !== undefined
          ? next.sessionOnlyImport
          : Boolean(sessionOnlyImport || targetModel.configJson || importedAisBench || measurement);
      const targetPoint = next.baseline
        ? null
        : next.point !== undefined
          ? next.point
          : sweep.activeLoadPoint;
      const targetClock = next.clockMs ?? displayClockMs;
      const targetReq = next.reqId !== undefined ? next.reqId : displayFocusedReqId;
      const targetRange = next.rangeMs !== undefined ? next.rangeMs : viewRangeMs;
      const runId = next.baseline ? null : (targetPoint?.runId ?? activeLiveSource?.identity.runId ?? null);
      const focusObj: Focus | null =
        next.focus !== undefined
          ? next.focus
          : targetStage === "live" && runId
            ? {
                pointId: targetPoint?.id ?? drilledFocus?.pointId ?? `live-${targetSide}`,
                runId,
                reqId: targetReq,
                eventId: activeFocusEventId,
                intervalIndex: layerLensTarget?.intervalIndex ?? drilledFocus?.intervalIndex ?? null,
                lane: layerLensTarget?.lane ?? drilledFocus?.lane ?? null,
                stepIndex: layerLensTarget?.stepIndex ?? drilledFocus?.stepIndex ?? null,
                rank: drilledFocus?.rank ?? null,
                layer: layerLensTarget?.layerIndex ?? drilledFocus?.layer ?? null,
                opIndex: layerLensTarget?.opIndex ?? drilledFocus?.opIndex ?? null,
                clockMs: targetClock,
                rangeMs: targetRange ?? [0, Math.max(1, activeLiveSource?.playbackEndMs ?? 1)],
              }
            : null;

      const serialized = serializeV25UrlParams({
        stage: targetStage,
        side: targetSide,
        experimentId,
        axis:
          targetPoint?.axis ??
          (targetAxisKind === "closed"
            ? { kind: "closed", concurrency: targetAxisX ?? 24 }
            : targetAxisKind === "open"
              ? { kind: "open", rate: targetAxisX ?? 4, burstiness: 1, clientCap: null }
              : { kind: "trace", traceKey: "current-trace" }),
        pointId: targetPoint?.id ?? null,
        runId,
        focus: focusObj,
        align: "absolute",
        recipe: next.recipe !== undefined ? next.recipe : activeRecipe,
        presetId: targetModel.presetId !== GLM52_CHALLENGE_ID ? (targetModel.presetId ?? null) : null,
        workloadPreset: targetWorkloadPreset,
        overridesA: targetOverridesA,
        overridesB: targetOverridesB,
        externalWorkload: targetExternalWorkload,
        runtimeLoad: targetLoadDraft,
        slo: targetSlo,
        sessionOnlyImport: targetSessionOnlyImport,
        acceptTightBudgetRisk: next.acceptTightBudgetRisk ?? acceptTightBudgetRisk,
        existingParams: searchParams,
      });
      if (targetModern) serialized.set("wb.surface", "2");
      preserveWikiBackParams(serialized, searchParams);
      setSearchParams(serialized, {
        replace: mode === "replace",
        state: { studioSession: stableSessionKeyRef.current },
      });
    },
    [
      restoreState.kind,
      modern,
      effectiveSide,
      sweep.activeLoadPoint,
      sweep.selectedXValue,
      displayClockMs,
      displayFocusedReqId,
      viewRangeMs,
      activeLiveSource,
      drilledFocus,
      activeFocusEventId,
      layerLensTarget,
      experimentId,
      perfAxisKind,
      perfWorkloadPreset,
      overridesA,
      overridesB,
      externalWorkload,
      loadDraft,
      slo,
      sessionOnlyImport,
      importedAisBench,
      measurement,
      acceptTightBudgetRisk,
      activeRecipe,
      modelInput,
      searchParams,
      setSearchParams,
    ],
  );

  // P2-2: Canonicalize inbound command/hint URLs immediately on mount via `replace` so secrets/stale params never linger in history.
  const didCanonicalizeInboundRef = useRef<boolean>(false);
  useEffect(() => {
    if (didCanonicalizeInboundRef.current || restoreState.kind === "unrecoverable") return;
    const hasSensitiveOrConsumedInbound =
      searchParams.has("cmd") ||
      searchParams.has("pcmd") ||
      searchParams.has("dcmd") ||
      searchParams.has("hint");
    if (!hasSensitiveOrConsumedInbound) return;
    didCanonicalizeInboundRef.current = true;
    syncUrl({ stage: initialParsed.stage }, "replace");
  }, [restoreState.kind, searchParams, syncUrl, initialParsed.stage]);

  // Restore complete snapshot on browser Back/Forward (`popstate`) without pushing new history (§6.3, P1-14, P2-11)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const hash = window.location.hash;
      const qIdx = hash.indexOf("?");
      const qs = qIdx >= 0 ? hash.slice(qIdx + 1) : window.location.search.replace(/^\?/, "");
      const params = new URLSearchParams(qs);
      const sameSession = window.history.state?.usr?.studioSession === stableSessionKeyRef.current;
      if (sameSession && (sessionOnlyImport || modelInput.configJson || importedAisBench || measurement)) {
        params.delete("wb.source");
      }
      const snap = resolveWorkbenchUrlSnapshot(params, modelPresets);
      const parsed = snap.parsed;
      isRestoringPopRef.current = true;
      setPlaying(false);
      if (snap.parseError) {
        setRestoreState({
          kind: "unrecoverable",
          code: snap.parseError.code,
          reason: snap.parseError.reason,
        });
      } else {
        setRestoreState({ kind: "ready", focus: null });
        setColdRestoreActive(false);
        setStage(parsed.stage);
        setModern(snap.modern);
        setSide(snap.overridesB ? parsed.side : "A");
        setActiveRecipe(parsed.recipe);
        setActivePrescriptionId(null);
        if (!(sameSession && modelInput.configJson && !parsed.customModelJson && !parsed.presetId)) {
          setModelInput(snap.modelInput);
          setScriptText(snap.scriptText);
        }
        setOverridesA(snap.overridesA);
        setOverridesB(snap.overridesB);
        setPerfWorkloadPreset(parsed.workloadPreset ?? "sweep144");
        setPerfAxisKind(parsed.axisKind ?? (parsed.stage === "perf" ? "closed" : "trace"));
        if (parsed.axisX !== null) sweep.setSelectedXValue(parsed.axisX);
        setLoadDraft(snap.loadDraft);
        setSlo(snap.slo);
        setExternalWorkload(parsed.externalWorkload);
        const keepSameSessionCsv =
          sameSession && rawTrafficCsv !== GLM52_SYNTHETIC_TRACE_CSV && !parsed.externalWorkload;
        if (!keepSameSessionCsv) {
          setCustomJobs(snap.customJobs);
        }
        setConnectorNote(parsed.connector);
        setAcceptTightBudgetRisk(parsed.acceptTightBudgetRisk);
        setClockMs(parsed.clockMs ?? 0);
        setFocusedReqId(parsed.reqId);
        setViewRangeMs(parsed.rangeMs ?? undefined);
        setActiveFocusEventId(parsed.eventId);
        setDrilledLiveSource(null);
        setDrilledFocus(null);
        if (parsed.stepIndex === null) setLayerLensTarget(null);
        anchoredRunIdRef.current = null;
        setRevision((r) => r + 1);
      }
      window.setTimeout(() => {
        isRestoringPopRef.current = false;
      }, 0);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [
    sweep,
    modelPresets,
    sessionOnlyImport,
    modelInput.configJson,
    importedAisBench,
    measurement,
    rawTrafficCsv,
  ]);

  // Playback rAF loop with strict 0-drift pause (§7.2)
  const durationMs = Math.max(1, activeLiveSource?.playbackEndMs ?? 1);
  useEffect(() => {
    if (
      !playing ||
      stage !== "live" ||
      !activeLiveSource ||
      restoreState.kind !== "ready" ||
      typeof window === "undefined"
    ) {
      return;
    }
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      setClockMs((prev) => {
        const next = prev + dt * playbackSpeed;
        if (next >= durationMs) {
          setPlaying(false);
          return durationMs;
        }
        return next;
      });
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [playing, stage, activeLiveSource, restoreState.kind, playbackSpeed, durationMs]);

  // Live event / step anchors & keyboard shortcuts (§2.1, P2-06)
  const eventAnchors = useMemo(() => collectEventClockAnchors(activeLiveSource), [activeLiveSource]);
  const stepAnchors = useMemo(() => collectStepClockAnchors(activeLiveSource), [activeLiveSource]);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      runtime ||
      stage !== "live" ||
      settingsOpen ||
      restoreState.kind !== "ready" ||
      !activeLiveSource
    ) {
      return;
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (isInteractiveOrEditableTarget(ev.target)) return;
      if (ev.code === "Space") {
        ev.preventDefault();
        setPlaying((p) => !p);
      } else if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") {
        ev.preventDefault();
        setPlaying(false);
        const dir: -1 | 1 = ev.key === "ArrowRight" ? 1 : -1;
        const anchors = ev.shiftKey ? stepAnchors : eventAnchors;
        setClockMs((prev) => stepClockToNeighbor(anchors, prev, dir));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [runtime, stage, settingsOpen, restoreState.kind, activeLiveSource, eventAnchors, stepAnchors]);

  // Single authoritative ScoreSnapshot per frame shared by TransportBar & ScoreStageV25 (P2-08)
  const liveSnapshot = useMemo(() => {
    if (stage !== "live" || !activeLiveSource || restoreState.kind === "unrecoverable") return null;
    const effectiveRange: TimeRange = viewRangeMs ?? [0, durationMs];
    const spanMs = Math.max(1e-6, effectiveRange[1] - effectiveRange[0]);
    const subPixelThresholdMs = (spanMs * 1.5) / Math.max(1, viewport.layoutSpec.timeWidth);
    return queryScoreAt(activeLiveSource, displayClockMs, {
      ...(sweep.activeLoadPoint?.id ? { pointId: sweep.activeLoadPoint.id } : {}),
      mode: liveMode,
      focusedReqId: displayFocusedReqId,
      focusedInstanceId,
      viewRangeMs: effectiveRange,
      layerLensTarget,
      isolatedBaselineSource,
      subPixelThresholdMs,
    });
  }, [
    stage,
    activeLiveSource,
    restoreState.kind,
    displayClockMs,
    sweep.activeLoadPoint?.id,
    liveMode,
    displayFocusedReqId,
    focusedInstanceId,
    viewRangeMs,
    durationMs,
    viewport.layoutSpec.timeWidth,
    layerLensTarget,
    isolatedBaselineSource,
  ]);

  const liveMetricsSoFar = liveSnapshot?.metricsSoFar ?? null;

  // Restore Stage 03 scrollTop after returning from Stage 02 (P1-04)
  useEffect(() => {
    if (stage !== "perf" || pendingRestoreScrollTopRef.current === null || typeof window === "undefined") {
      return;
    }
    const targetTop = pendingRestoreScrollTopRef.current;
    pendingRestoreScrollTopRef.current = null;
    window.requestAnimationFrame(() => {
      const scrollEl =
        document.querySelector<HTMLElement>(".wb25-ais-scroll") ??
        document.querySelector<HTMLElement>(".wb25-perf-stage");
      if (scrollEl) scrollEl.scrollTop = targetTop;
    });
  }, [stage]);

  // Handlers
  const handleSelectStage = useCallback(
    (nextStage: Stage) => {
      setPlaying(false);
      if (restoreState.kind === "unrecoverable") return;
      if (nextStage === "live") {
        // Unified capability gate: blocked / requiresConsent / physics cannot enter 02 (P1-11)
        if (!canEnterLiveFromDeploy && !drilledLiveSource) return;
      }
      setStage(nextStage);
      syncUrl({ stage: nextStage }, "push");
    },
    [restoreState.kind, canEnterLiveFromDeploy, drilledLiveSource, syncUrl],
  );

  const handleAcceptTightBudgetRisk = useCallback(() => {
    setPlaying(false);
    setAcceptTightBudgetRisk(true);
    setRevision((r) => r + 1);
    syncUrl({ stage, acceptTightBudgetRisk: true }, "replace");
  }, [stage, syncUrl]);

  const handlePatchDraftB = useCallback(
    (patch: Partial<WorkbenchConfigOverrides>) => {
      setPlaying(false);
      setDrilledLiveSource(null);
      setDrilledFocus(null);
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setActivePrescriptionId(null);
      setActiveRecipe(null);
      setOverridesB((prev) => {
        const base = prev ?? overridesA;
        const merged = { ...base, ...patch };
        return areOverridesEqual(overridesA, merged) ? null : merged;
      });
      setSide("B");
      setRevision((r) => r + 1);
    },
    [overridesA],
  );

  const handleSelectPrescription = useCallback(
    (rx: DeploymentPrescriptionV25) => {
      if (!rx.enabled) return;
      const target: WorkbenchConfigOverrides = rx.targetOverrides
        ? { ...rx.targetOverrides }
        : { ...overridesA, ...rx.patch };
      setPlaying(false);
      setDrilledLiveSource(null);
      setDrilledFocus(null);
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setActivePrescriptionId(rx.id);
      setActiveRecipe(null);
      // Idempotent guard (P1-10): re-clicking already-active target never reverts or drops EP!
      if (overridesB && areOverridesEqual(overridesB, target)) {
        setSide("B");
        return;
      }
      setOverridesB(target);
      setSide("B");
      setRevision((r) => r + 1);
    },
    [overridesA, overridesB],
  );

  const handleRevertB = useCallback(() => {
    setPlaying(false);
    setDrilledLiveSource(null);
    setDrilledFocus(null);
    setLayerLensTarget(null);
    setAcceptTightBudgetRisk(false);
    setOverridesB(null);
    setSide("A");
    setActiveRecipe(null);
    setActivePrescriptionId(null);
    setRevision((r) => r + 1);
    if (activeRecipe !== null) {
      syncUrl({ stage, side: "A", overridesB: null, recipe: null }, "replace");
    }
  }, [activeRecipe, stage, syncUrl]);

  const handlePromoteBToBaseline = useCallback(() => {
    if (!overridesB) return;
    setPlaying(false);
    setOverridesA(overridesB);
    setOverridesB(null);
    setSide("A");
    setActiveRecipe(null);
    setActivePrescriptionId(null);
    setExperimentId(`exp-v25-${revision + 1}`);
    setRevision((r) => r + 1);
  }, [overridesB, revision]);

  const handleSwitchTopology = useCallback(
    (topology: "mixed" | "pd") => {
      const current = overridesB ?? overridesA;
      const safeMaxLen = Math.min(8192, activeReport.effectiveConfig.maxModelLen);
      const nextOv = buildCleanTopologySwitchOverrides(topology, safeMaxLen, current);
      setPlaying(false);
      setDrilledLiveSource(null);
      setOverridesB(nextOv);
      setSide("B");
      setActiveRecipe(null);
      setActivePrescriptionId(null);
      setRevision((r) => r + 1);
    },
    [overridesA, overridesB, activeReport.effectiveConfig.maxModelLen],
  );

  const handleLoadGoldenRecipe = useCallback(
    (recipeId: GoldenRecipeIdV25) => {
      const cfg = GOLDEN_RECIPE_CONFIGS_V25[recipeId];
      const nextModel: WorkbenchModelInput = { presetId: GLM52_CHALLENGE_ID };
      const nextOverridesA = { ...cfg.overridesA };
      const nextOverridesB = cfg.overridesB ? { ...cfg.overridesB } : null;
      const nextSlo: Slo = { ...DEFAULT_V25_SLO };
      setPlaying(false);
      setDrilledLiveSource(null);
      setDrilledFocus(null);
      setLayerLensTarget(null);
      setActiveFocusEventId(null);
      setOriginContext(null);
      setImportedAisBench(null);
      setMeasurement(null);
      setSessionOnlyImport(false);
      setConnectorNote(null);
      setExternalWorkload(null);
      setLoadDraft(null);
      setSlo(nextSlo);
      setModern(false);
      setAcceptTightBudgetRisk(false);
      setRestoreState({ kind: "ready", focus: null });
      setColdRestoreActive(false);
      setModelInput(nextModel);
      setScriptText(formatDefaultScriptForPreset(GLM52_CHALLENGE_ID));
      setCustomJobs(undefined);
      setOverridesA(nextOverridesA);
      setOverridesB(nextOverridesB);
      setSide(cfg.side);
      setActivePrescriptionId(null);
      setPerfAxisKind(cfg.axisKind);
      setPerfWorkloadPreset(cfg.workloadPreset);
      if (cfg.axisX !== null) sweep.setSelectedXValue(cfg.axisX);
      setFocusedReqId(cfg.defaultFocusReqId);
      setClockMs(cfg.defaultClockMs ?? 0);
      setViewRangeMs(undefined);
      setActiveRecipe(recipeId);
      setStage(cfg.stage);
      anchoredRunIdRef.current = null;
      setRevision((r) => r + 1);
      syncUrl(
        {
          stage: cfg.stage,
          side: cfg.side,
          recipe: recipeId,
          modelInput: nextModel,
          overridesA: nextOverridesA,
          overridesB: nextOverridesB,
          workloadPreset: cfg.workloadPreset,
          axisKind: cfg.axisKind,
          axisX: cfg.axisX,
          modern: false,
          loadDraft: null,
          slo: nextSlo,
          sessionOnlyImport: false,
          point: null,
          focus: null,
          reqId: cfg.defaultFocusReqId,
          clockMs: cfg.defaultClockMs ?? 0,
          acceptTightBudgetRisk: false,
          ignoreUnrecoverable: true,
        },
        "push",
      );
    },
    [sweep, syncUrl],
  );

  const capturePerfScrollTop = useCallback((): number => {
    if (typeof document === "undefined") return 0;
    const scrollEl =
      document.querySelector<HTMLElement>(".wb25-ais-scroll") ??
      document.querySelector<HTMLElement>(".wb25-perf-stage");
    return scrollEl ? scrollEl.scrollTop : 0;
  }, []);

  const handleLocateFromPerf = useCallback(
    (ref: SampleRef, metric: StatMetric | WindowMetric, query: MetricQuery | null) => {
      let targetSide: Side = effectiveSide;
      if (sweep.reportB && (ref.runId === sweep.reportB.runId || query?.runId === sweep.reportB.runId)) {
        targetSide = "B";
      } else if (
        sweep.reportA &&
        (ref.runId === sweep.reportA.runId || query?.runId === sweep.reportA.runId)
      ) {
        targetSide = "A";
      }
      const targetSource = targetSide === "B" ? sweep.activeSourceB : sweep.activeSourceA;
      const targetReport = targetSide === "B" ? sweep.reportB : sweep.reportA;
      if (!targetSource || !targetReport) return;

      const located = locateContributor(ref, metric, {
        pointId: targetReport.pointId,
        runId: targetReport.runId,
        evidence: targetReport.evidence,
        runBoundsMs: [0, targetSource.playbackEndMs],
        playableSource: targetSource,
      });
      if (!located) return;

      setPlaying(false);
      setLayerLensTarget(null);
      setOriginContext({
        pointId: targetReport.pointId,
        metric,
        column: query?.cell.stat ?? "value",
        scrollTop: capturePerfScrollTop(),
        perfViewMode,
        reportSubView,
        axisKind: perfAxisKind,
        side: targetSide,
        selectedXValue: sweep.selectedXValue,
      });
      setDrilledLiveSource(targetSource);
      setDrilledFocus(located.focus);
      setActiveFocusEventId(located.focus.eventId);
      setSide(targetSide);
      setFocusedReqId(located.focus.reqId);
      setClockMs(located.focus.clockMs);
      setViewRangeMs(located.focus.rangeMs);
      anchoredRunIdRef.current = targetSource.identity.runId;
      setStage("live");
      syncUrl(
        {
          stage: "live",
          side: targetSide,
          focus: located.focus,
          clockMs: located.focus.clockMs,
          reqId: located.focus.reqId,
          rangeMs: located.focus.rangeMs,
        },
        "push",
      );
    },
    [sweep, effectiveSide, capturePerfScrollTop, perfViewMode, reportSubView, perfAxisKind, syncUrl],
  );

  const handleSelectMigrationReq = useCallback(
    (reqId: RequestId, kind: "lost" | "gained", member?: GoodputMigrationAuditMember) => {
      if (member?.targetRef && member.targetPointId && member.targetRunId) {
        handleLocateFromPerf(member.targetRef, member.primaryMetric, {
          pointId: member.targetPointId,
          runId: member.targetRunId,
          cell: { scope: "samples", metric: member.primaryMetric, stat: "Avg" },
        });
        return;
      }
      const targetSide: Side = kind === "lost" ? "B" : "A";
      const targetSource = targetSide === "B" ? sweep.activeSourceB : sweep.activeSourceA;
      const targetReport = targetSide === "B" ? sweep.reportB : sweep.reportA;
      if (!targetSource || !targetReport) return;
      const lc = targetSource.requests.find((r) => r.id === reqId);
      if (!lc) return;
      const primaryMetric = resolvePrimaryViolatingMetric(lc, slo);
      handleLocateFromPerf(
        {
          runId: targetReport.runId,
          reqId: lc.id,
          sourceKey: member?.sourceKey ?? `req:${lc.id}`,
          intervalIndex: null,
          eventId: null,
          lane: null,
          stepIndex: null,
          rangeMs: null,
          value: 0,
          weight: 1,
        },
        primaryMetric,
        {
          pointId: targetReport.pointId,
          runId: targetReport.runId,
          cell: { scope: "samples", metric: primaryMetric, stat: "Avg" },
        },
      );
    },
    [sweep, slo, handleLocateFromPerf],
  );

  const handleJumpToLivePoint = useCallback(
    async (point: LoadPoint) => {
      if (point.evidence.kind !== "sim") return;
      let targetSource: WorkbenchPlayableSource | null =
        point.side === "B" ? sweep.activeSourceB : sweep.activeSourceA;
      if (!targetSource) {
        const entry = point.side === "B" ? sweep.activeEntryB : sweep.activeEntryA;
        if (entry) targetSource = await sweep.hydrateEntry(entry);
      }
      if (!targetSource) return;
      const anchor = resolveDefaultLiveAnchorV25(targetSource);
      setPlaying(false);
      setLayerLensTarget(null);
      setActiveFocusEventId(null);
      setOriginContext({
        pointId: point.id,
        metric: "Goodput",
        column: "value",
        scrollTop: capturePerfScrollTop(),
        perfViewMode,
        reportSubView,
        axisKind: perfAxisKind,
        side: point.side,
        selectedXValue: sweep.selectedXValue,
      });
      setDrilledLiveSource(targetSource);
      setDrilledFocus(null);
      setSide(point.side);
      setClockMs(anchor.clockMs);
      setFocusedReqId(anchor.reqId);
      setViewRangeMs(undefined);
      anchoredRunIdRef.current = targetSource.identity.runId;
      setStage("live");
      syncUrl(
        {
          stage: "live",
          side: point.side,
          point,
          clockMs: anchor.clockMs,
          reqId: anchor.reqId,
        },
        "push",
      );
    },
    [sweep, capturePerfScrollTop, perfViewMode, reportSubView, perfAxisKind, syncUrl],
  );

  const handleReturnToOriginCell = useCallback(() => {
    setPlaying(false);
    setLayerLensTarget(null);
    if (originContext) {
      setPerfViewMode(originContext.perfViewMode);
      setReportSubView(originContext.reportSubView);
      setPerfAxisKind(originContext.axisKind);
      setSide(originContext.side);
      if (originContext.selectedXValue !== null) {
        sweep.setSelectedXValue(originContext.selectedXValue);
      }
      pendingRestoreScrollTopRef.current = originContext.scrollTop;
    }
    setStage("perf");
    syncUrl(
      {
        stage: "perf",
        ...(originContext ? { side: originContext.side } : {}),
      },
      "push",
    );
  }, [originContext, sweep, syncUrl]);

  const handleToggleGatewayPolicy = useCallback(
    (nextPolicy: PdGatewayPolicy) => {
      const basePolicy = overridesA.pdGatewayPolicy ?? reportA.effectiveConfig.pdGatewayPolicy;
      if (nextPolicy === basePolicy) {
        setPlaying(false);
        setSide("A");
        return;
      }
      const ab = buildPdGatewayAbOverrides(
        overridesA,
        overridesA.pdGatewayApiReplicas ?? reportA.effectiveConfig.pdGatewayApiReplicas,
      );
      const nextB: WorkbenchConfigOverrides =
        nextPolicy === "motor-kv-aware" ? ab.b : { ...ab.a, pdGatewayPolicy: nextPolicy };
      setPlaying(false);
      setDrilledLiveSource(null);
      setDrilledFocus(null);
      setLayerLensTarget(null);
      setImportedAisBench(null);
      setActiveRecipe(null);
      setActivePrescriptionId(null);
      setOverridesB(areOverridesEqual(overridesA, nextB) ? null : nextB);
      setSide("B");
      setRevision((r) => r + 1);
    },
    [overridesA, reportA.effectiveConfig.pdGatewayPolicy, reportA.effectiveConfig.pdGatewayApiReplicas],
  );

  const handleEnterStepLens = useCallback(
    (payload: EnterStepLensPayloadV25) => {
      setPlaying(false);
      setClockMs(payload.clockMs);
      setFocusedReqId(payload.reqId);
      const runId = activeLiveSource?.identity.runId ?? sweep.activeLoadPoint?.runId ?? null;
      if (runId) {
        const nextFocus: Focus = {
          pointId: sweep.activeLoadPoint?.id ?? drilledFocus?.pointId ?? `live-${effectiveSide}`,
          runId,
          reqId: payload.reqId,
          eventId: activeFocusEventId,
          intervalIndex: payload.intervalIndex,
          lane: payload.lane,
          stepIndex: payload.stepIndex,
          rank: null,
          layer: payload.layerIndex,
          opIndex: null,
          clockMs: payload.clockMs,
          rangeMs: payload.parentRangeMs,
        };
        syncUrl(
          {
            stage: "live",
            clockMs: payload.clockMs,
            reqId: payload.reqId,
            focus: nextFocus,
          },
          "replace",
        );
      }
    },
    [activeLiveSource, sweep.activeLoadPoint, drilledFocus, effectiveSide, activeFocusEventId, syncUrl],
  );

  const handleResetFromUnrecoverable = useCallback(() => {
    setPlaying(false);
    setColdRestoreActive(false);
    setRestoreState({ kind: "ready", focus: null });
    setDrilledLiveSource(null);
    setDrilledFocus(null);
    setLayerLensTarget(null);
    setActiveFocusEventId(null);
    setAcceptTightBudgetRisk(false);
    setModelInput({ presetId: GLM52_CHALLENGE_ID });
    setScriptText(formatDefaultScriptForPreset(GLM52_CHALLENGE_ID));
    setCustomJobs(undefined);
    setExternalWorkload(null);
    setLoadDraft(null);
    setSlo(defaultRuntimeLoad("pd").slo);
    setModern(true);
    setImportedAisBench(null);
    setMeasurement(null);
    setSessionOnlyImport(false);
    setConnectorNote(null);
    setOverridesA(DEPLOYMENT_DEFAULTS);
    setOverridesB(null);
    setSide("A");
    setActiveRecipe(null);
    setStage("deploy");
    const cleanParams = serializeV25UrlParams({
      stage: "deploy",
      side: "A",
      experimentId: "exp-v25-1",
      axis: { kind: "trace", traceKey: "current-trace" },
      pointId: null,
      runId: null,
      focus: null,
      align: "absolute",
      recipe: null,
      overridesA: DEPLOYMENT_DEFAULTS,
      existingParams: searchParams,
    });
    cleanParams.set("wb.surface", "2");
    setSearchParams(cleanParams, { replace: true });
  }, [searchParams, setSearchParams]);

  function enterV2() {
    showModelDrawer(false);
    if (!calibratedOverrides) {
      handleSelectStage("live");
      return;
    }
    handleRevertB();
    setActiveRecipe(null);
    setOverridesA(calibratedOverrides);
    setStage("live");
    setClockMs(0);
    setImportedAisBench(null);
    syncUrl(
      {
        stage: "live",
        side: "A",
        baseline: calibratedOverrides,
        recipe: null,
        acceptTightBudgetRisk: false,
      },
      "push",
    );
  }
  const experiment: ExperimentActions = {
    model: modelInput,
    report: activeReport,
    jobs: customJobs,
    load: runtimeLoad,
    measurement,
    openModel: () => {
      setMeasurement(null);
      showModelDrawer(true);
      if (runtime) handleSelectStage("deploy");
    },
    reconcile: (m) => {
      if (m && !runtime) {
        if (!calibratedOverrides && !(canEnterLiveFromDeploy && activeReport.canSimulateLive))
          throw Error("请先修复部署并确认时钟，再与推演结果对账。");
        enterV2();
      }
      setMeasurement(m);
    },
  };

  // Derived display strings
  const modelShortLabel = useMemo(
    () =>
      formatShortModelBadge(
        activeReport.model.displayName,
        formatPrecisionLabel(activeReport.effectiveConfig.weightPrecision),
      ),
    [activeReport.model.displayName, activeReport.effectiveConfig.weightPrecision],
  );

  const topologySummary = useMemo(() => {
    const c = activeReport.effectiveConfig;
    const par = [
      `TP${c.tpSize}`,
      c.dpSize > 1 ? `DP${c.dpSize}` : null,
      c.ppSize > 1 ? `PP${c.ppSize}` : null,
      c.enableEp ? "EP" : null,
    ]
      .filter(Boolean)
      .join("·");
    return `${par} · ${activeProjection.totalPhysicalCards}卡 ${activeProjection.totalLogicalDevices} Die`;
  }, [
    activeReport.effectiveConfig,
    activeProjection.totalPhysicalCards,
    activeProjection.totalLogicalDevices,
  ]);

  const classifiedParams = useMemo(() => buildClassifiedScriptParams(activeReport), [activeReport]);

  const canJumpLiveFromPerf = Boolean(sweep.activeLoadPoint && sweep.activeLoadPoint.evidence.kind === "sim");
  const perfJumpDisabledReason = useMemo(() => {
    const ev = sweep.activeLoadPoint?.evidence;
    if (!ev) return "请先选择有效负载点";
    if (ev.kind === "physics") return "模型估算 · 无逐事件运行现场";
    if (ev.kind === "measured" && ev.detail === "summary") return "仅汇总导入 · 无逐请求事件明细";
    if (ev.kind === "blocked" || ev.kind === "unsupported") return "当前配置不可仿真";
    if (ev.kind === "interpolation") return "插值点 · 无逐事件现场";
    return null;
  }, [sweep.activeLoadPoint]);

  const perfDeltaSummary = useMemo(() => {
    if (importedAisBench) {
      return `已导入 AISBench：${importedAisBench.importedReport.tool.sourceKey}`;
    }
    if (sweep.isSweeping && sweep.seriesA.length === 0) {
      return "正在后台 Worker 扫描负载档位…";
    }
    const ptA = sweep.seriesA.find((p) => p.xValue === sweep.selectedXValue) ?? null;
    const ptB = sweep.seriesB.find((p) => p.xValue === sweep.selectedXValue) ?? null;
    if (ptA && ptB && ptA.summary.outputTokPerSec !== null && ptB.summary.outputTokPerSec !== null) {
      const gpA = ptA.summary.goodputReqPerSec;
      const gpB = ptB.summary.goodputReqPerSec;
      const gpPart =
        gpA !== null && gpB !== null ? ` · Goodput ${gpA.toFixed(3)}→${gpB.toFixed(3)} req/s` : "";
      return `A→B 输出 ${ptA.summary.outputTokPerSec.toFixed(1)}→${ptB.summary.outputTokPerSec.toFixed(1)} tok/s${gpPart}`;
    }
    const singlePt = effectiveSide === "B" ? ptB : ptA;
    if (singlePt && singlePt.summary.outputTokPerSec !== null) {
      return `输出 ${singlePt.summary.outputTokPerSec.toFixed(1)} tok/s${
        singlePt.summary.goodputReqPerSec !== null
          ? ` · Goodput ${singlePt.summary.goodputReqPerSec.toFixed(3)} req/s`
          : ""
      }`;
    }
    return "03 性能与 AISBench 统计对账";
  }, [importedAisBench, sweep.isSweeping, sweep.seriesA, sweep.seriesB, sweep.selectedXValue, effectiveSide]);

  const deployDeficitLabel = useMemo(() => {
    const kv = activeProjection.kvAdmission;
    if (kv.deficitBlocks > 0) return `差 ${kv.deficitBlocks} 块`;
    return activeProjection.capabilityReason;
  }, [activeProjection.kvAdmission, activeProjection.capabilityReason]);

  const shellStyle = useMemo(
    () =>
      ({
        "--wb25-site-nav-raw": `${viewport.siteNavRawHeight}px`,
        "--wb25-site-nav-gap": `${viewport.layoutSpec.siteNavTopGapHeight}px`,
        "--wb25-margin-x": `${viewport.layoutSpec.marginX}px`,
      }) as React.CSSProperties,
    [viewport.siteNavRawHeight, viewport.layoutSpec.siteNavTopGapHeight, viewport.layoutSpec.marginX],
  );

  return (
    <div
      id="main-content"
      tabIndex={-1}
      className="wb25-shell"
      data-workbench="v25"
      data-testid="tools-workbench"
      data-stage={stage}
      data-side={effectiveSide}
      data-topology={activeReport.effectiveConfig.topology}
      data-compact-scroll={viewport.layoutSpec.isCompactScroll ? "true" : "false"}
      style={shellStyle}
    >
      {/* Level-1 Zone 2: Single-Row WorkbenchBar (48px) */}
      {!runtime && (stage !== "deploy" || restoreState.kind === "unrecoverable") && (
        <WorkbenchBar
          {...(backTarget.fromPage ? { backTarget } : {})}
          stage={stage}
          side={effectiveSide}
          hasSideB={hasSideB}
          modelShortLabel={modelShortLabel}
          topologySummary={topologySummary}
          isPdTopology={activeReport.effectiveConfig.topology === "pd"}
          selectedPool={selectedPool}
          liveMode={liveMode}
          focusedReqId={displayFocusedReqId}
          totalRequests={activeLiveSource?.requests.length ?? 0}
          liveTabDisabled={!canEnterLiveFromDeploy && !drilledLiveSource}
          liveTabDisabledReason={activeProjection.capabilityReason}
          isConditionalSim={isConditionalSim}
          perfAxisKind={perfAxisKind}
          perfWorkloadPreset={perfWorkloadPreset}
          perfViewMode={perfViewMode}
          settingsOpen={settingsOpen}
          paramsButtonRef={paramsButtonRef}
          onSelectStage={handleSelectStage}
          onSelectSide={(nextSide) => {
            setPlaying(false);
            setDrilledLiveSource(null);
            setLayerLensTarget(null);
            setSide(nextSide);
          }}
          onRevertB={handleRevertB}
          onPromoteBToBaseline={handlePromoteBToBaseline}
          onSelectPool={setSelectedPool}
          onChangeLiveMode={handleChangeLiveMode}
          onSearchRequest={(id) => {
            setFocusedReqId(id);
            if (id !== null && activeLiveSource) {
              const lc = activeLiveSource.requests.find((r) => r.id === id);
              if (lc) setClockMs(Number.isFinite(lc.prefillEndMs) ? lc.prefillEndMs : lc.arrivalMs);
            }
          }}
          onChangePerfAxisKind={(axis) => {
            setImportedAisBench(null);
            setPerfAxisKind(axis);
          }}
          onChangePerfWorkloadPreset={(preset) => {
            setImportedAisBench(null);
            setPerfWorkloadPreset(preset);
          }}
          onChangePerfViewMode={setPerfViewMode}
          onOpenSettings={() => {
            setPlaying(false);
            setSettingsInitialTab("model");
            setSettingsOpen(true);
          }}
        />
      )}

      {/* Level-1 Zone 3: Active Stage Content (Hc = H - N - 96) */}
      <div className="wb25-stage-body" data-testid="wb25-stage-body" data-restore-state={restoreState.kind}>
        {restoreState.kind === "unrecoverable" ? (
          <section className="wb25-unrecoverable-stage" data-testid="wb25-unrecoverable-state" role="alert">
            <h2 className="wb25-unrecoverable-title">现场不可复原</h2>
            <p className="wb25-unrecoverable-reason" data-testid="wb25-unrecoverable-reason">
              {restoreState.reason}
            </p>
            <button
              type="button"
              className="wb25-primary-btn"
              data-testid="wb25-unrecoverable-reset"
              onClick={handleResetFromUnrecoverable}
            >
              返回 01 默认工作台
            </button>
          </section>
        ) : (
          <>
            {stage === "deploy" && (
              <DeploymentStage
                {...(backTarget.fromPage ? { backTarget } : {})}
                preserveParams={searchParams}
                connectorNote={connectorNote}
                experiment={experiment}
                drawer={modelDrawer}
                open={showModelDrawer}
                load={runtimeLoad}
                onLoad={changeLoad}
                custom={!!customJobs}
                report={activeReport}
                night={viewport.theme === "basalt"}
                trigger={paramsButtonRef}
                conditional={isConditionalSim}
                canRun={canEnterLiveFromDeploy && activeReport.canSimulateLive}
                calibrated={!!calibratedOverrides}
                needsConsent={activeProjection.capability?.kind === "requiresConsent"}
                baselineChallenge={
                  reportA.model.isChallengePreset &&
                  reportA.effectiveConfig.maxModelLen === 70000 &&
                  !reportA.canBoot
                }
                hasDraft={hasSideB}
                prescriptions={projectionA.prescriptions}
                onSelectPrescription={handleSelectPrescription}
                onSettings={() => {
                  setPlaying(false);
                  setSettingsInitialTab("model");
                  setSettingsOpen(true);
                }}
                onPatch={handlePatchDraftB}
                onAccept={handleAcceptTightBudgetRisk}
                onRevert={handleRevertB}
                onPromote={handlePromoteBToBaseline}
                onImport={({ model, scriptText: script, overrides, load, jobs }) => {
                  if (load) {
                    changeLoad(load);
                    setCustomJobs(jobs);
                    showModelDrawer(false);
                  }
                  handleRevertB();
                  setModelInput(model);
                  setScriptText(script);
                  setOverridesA(overrides);
                  setActiveRecipe(null);
                  setImportedAisBench(null);
                  setSessionOnlyImport(Boolean(model.configJson || jobs));
                  setFocusedReqId(null);
                  setClockMs(0);
                }}
                onEnter={enterV2}
              />
            )}

            {runtime && (
              <RuntimeStage
                {...(backTarget.fromPage ? { backTarget } : {})}
                experiment={experiment}
                load={runtimeLoad}
                onLoad={changeLoad}
                memory={replayMemory}
                custom={!!customJobs}
                deployment={{
                  model: modelInput,
                  scriptText,
                  overrides:
                    effectiveSide === "B" && effectiveOverridesB ? effectiveOverridesB : effectiveOverridesA,
                }}
                config={{ ...activeReport.effectiveConfig, load: runtimeLoad }}
                jobs={customJobs}
                revision={revision}
                experimentId={experimentId}
                side={effectiveSide}
                consent={acceptTightBudgetRisk}
                night={viewport.theme === "basalt"}
                trigger={paramsButtonRef}
                modelName={activeReport.model.displayName}
                conditional={isConditionalSim}
                onDeploy={() => {
                  setMeasurement(null);
                  handleSelectStage("deploy");
                }}
                onSettings={() => {
                  setSettingsInitialTab("model");
                  setSettingsOpen(true);
                }}
                onPatch={handlePatchDraftB}
              />
            )}
            {stage === "live" && !runtime && (
              <ScoreStageV25
                source={activeLiveSource}
                clockMs={displayClockMs}
                width={viewport.width}
                height={viewport.height}
                siteNavHeight={viewport.siteNavRawHeight}
                layoutSpec={viewport.layoutSpec}
                theme={viewport.theme}
                activeSide={effectiveSide}
                sourceA={drilledLiveSource ? null : live.liveSourceA}
                sourceB={drilledLiveSource ? null : live.liveSourceB}
                mode={liveMode}
                focusedReqId={displayFocusedReqId}
                focusedInstanceId={focusedInstanceId}
                {...(viewRangeMs ? { viewRangeMs } : {})}
                isolatedBaselineSource={isolatedBaselineSource}
                isolatedStatus={sweep.isolatedStatus}
                comparisonSourceB={comparisonLiveSource}
                precomputedSnapshot={liveSnapshot}
                layerLensTarget={layerLensTarget}
                reducedMotion={viewport.reducedMotion}
                onChangeMode={handleChangeLiveMode}
                onChangeFocusedReqId={setFocusedReqId}
                onChangeFocusedInstanceId={setFocusedInstanceId}
                onChangeViewRangeMs={setViewRangeMs}
                onChangeLayerLensTarget={setLayerLensTarget}
                onEnterStepLens={handleEnterStepLens}
                onSeekClock={(nextMs) => {
                  setPlaying(false);
                  setClockMs(nextMs);
                }}
                onToggleGatewayPolicy={handleToggleGatewayPolicy}
                onRequestIsolatedRerun={handleRequestIsolatedRerun}
              />
            )}

            {stage === "perf" && (
              <div className="wb25-perf-wrapper" data-testid="wb25-perf-wrapper">
                <PerformanceStageV25
                  seriesA={sweep.seriesA}
                  seriesB={sweep.seriesB}
                  allAxisSlots={sweep.allAxisSlots}
                  slo={slo}
                  activeLoadPoint={sweep.activeLoadPoint}
                  activeSide={effectiveSide}
                  hasSideB={hasSideB}
                  isReportPending={sweep.isReportPending}
                  reportA={sweep.reportA}
                  reportB={sweep.reportB}
                  migration={sweep.migration}
                  viewMode={perfViewMode}
                  reportSubView={reportSubView}
                  viewportWidth={viewport.width}
                  viewportContentHeight={viewport.layoutSpec.contentHeight}
                  onChangeSide={(nextSide) => {
                    setPlaying(false);
                    setSide(nextSide);
                  }}
                  onChangeViewMode={setPerfViewMode}
                  onChangeReportSubView={setReportSubView}
                  onSelectLoadPoint={sweep.selectLoadPoint}
                  onLocateContributor={handleLocateFromPerf}
                  onSelectMigrationReq={handleSelectMigrationReq}
                  onJumpToLivePoint={(pt) => {
                    void handleJumpToLivePoint(pt);
                  }}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* Level-1 Zone 4: Single-Row TransportBar (48px) */}
      {stage !== "deploy" && !runtime && (
        <TransportBar
          stage={stage}
          prescriptions={activeProjection.prescriptions}
          activePrescriptionId={activePrescriptionId}
          deployCapabilityTier={activeProjection.capabilityTier}
          deployCapability={activeProjection.capability}
          deployDeficitLabel={deployDeficitLabel}
          hasSideB={hasSideB}
          isOpeningLive={live.isOpeningLive}
          onSelectPrescription={handleSelectPrescription}
          onAcceptTightBudgetRisk={handleAcceptTightBudgetRisk}
          onEnterLiveFromDeploy={() => handleSelectStage("live")}
          onEnterPerfFromDeploy={() => handleSelectStage("perf")}
          clockMs={displayClockMs}
          durationMs={durationMs}
          playing={playing}
          playbackDisabled={restoreState.kind !== "ready" || !activeLiveSource}
          playbackSpeed={playbackSpeed}
          metricsSoFar={liveMetricsSoFar}
          originContext={originContext}
          onTogglePlay={() => setPlaying((p) => !p)}
          onScrubStart={() => setPlaying(false)}
          onScrubChange={(nextMs) => {
            setPlaying(false);
            setClockMs(nextMs);
          }}
          onScrubEnd={(finalMs) => {
            setPlaying(false);
            setClockMs(finalMs);
            syncUrl({ stage: "live", clockMs: finalMs }, "replace");
          }}
          onChangeSpeed={setPlaybackSpeed}
          onJumpToPerfMetric={() => {
            setPlaying(false);
            setPerfViewMode("report");
            setStage("perf");
            syncUrl({ stage: "perf" }, "push");
          }}
          onReturnToOriginCell={handleReturnToOriginCell}
          activeLoadPoint={sweep.activeLoadPoint}
          perfDeltaSummary={perfDeltaSummary}
          slo={slo}
          canJumpLiveFromPerf={canJumpLiveFromPerf}
          perfJumpDisabledReason={perfJumpDisabledReason}
          onJumpToLiveFromPerf={() => {
            if (sweep.activeLoadPoint) void handleJumpToLivePoint(sweep.activeLoadPoint);
          }}
        />
      )}

      {/* Fixed Overlay Settings Drawer (never resizes underlying stage!) */}
      <SettingsDrawer
        isOpen={settingsOpen}
        initialTab={settingsInitialTab}
        returnFocusRef={paramsButtonRef}
        modelPresets={modelPresets}
        selectedModelId={modelInput.presetId ?? "custom-hf-config"}
        activeReport={activeReport}
        scriptText={scriptText}
        rawTrafficCsv={rawTrafficCsv}
        classifiedParams={classifiedParams}
        slo={slo}
        onClose={() => setSettingsOpen(false)}
        onSelectModelPreset={(presetId) => {
          setModelInput({ presetId });
          setScriptText(formatDefaultScriptForPreset(presetId));
          setOverridesA({});
          setOverridesB(null);
          setAcceptTightBudgetRisk(false);
          setSide("A");
          setActiveRecipe(null);
          setActivePrescriptionId(null);
          setDrilledLiveSource(null);
          setLayerLensTarget(null);
          setImportedAisBench(null);
          setSessionOnlyImport(false);
          setRevision((r) => r + 1);
        }}
        onPatchDraftB={handlePatchDraftB}
        onSwitchTopology={handleSwitchTopology}
        onLoadGoldenRecipe={handleLoadGoldenRecipe}
        onChangeSlo={setSlo}
        onApplyScript={(nextScript) => {
          if (utf8ByteLength(nextScript) > MAX_IMPORT_SCRIPT_BYTES) {
            return "启动脚本超出 64 KiB 限制，请精简后重试。";
          }
          const parsed = safeParseWorkbenchScript(nextScript);
          if (!parsed.ok) {
            return `启动脚本解析失败：${parsed.reason}`;
          }
          const boundsErr = validateDeploymentBounds(parsed.audit.extractedOverrides);
          if (boundsErr) {
            return boundsErr.reason;
          }
          const matchedPreset = matchPresetFromScriptArg(parsed.audit.rawModelArg, modelPresets);
          if (!matchedPreset && isConcreteCliModelArg(parsed.audit.rawModelArg)) {
            return `启动脚本中的模型标识「${parsed.audit.rawModelArg}」未匹配到已知预设，请先在模型页签选择预设或导入对应 config.json。`;
          }
          const nextModel: WorkbenchModelInput = matchedPreset ? { presetId: matchedPreset } : modelInput;
          const nextOverrides: WorkbenchConfigOverrides = { ...parsed.audit.extractedOverrides };
          const resolvedBounds = checkWorkbenchDeploymentBounds({
            model: nextModel,
            scriptText: nextScript,
            overrides: nextOverrides,
          });
          if (resolvedBounds) {
            return resolvedBounds;
          }
          try {
            evaluateWorkbenchDeployment({
              model: nextModel,
              scriptText: nextScript,
              overrides: nextOverrides,
              ...(customJobs ? { jobs: customJobs } : {}),
            });
          } catch (err) {
            return err instanceof Error ? err.message : "启动脚本预检失败，已保留原配置。";
          }
          setModelInput(nextModel);
          setScriptText(nextScript);
          setOverridesA(nextOverrides);
          setOverridesB(null);
          setAcceptTightBudgetRisk(false);
          setSide("A");
          setActiveRecipe(null);
          setActivePrescriptionId(null);
          setLayerLensTarget(null);
          setSessionOnlyImport(true);
          setRevision((r) => r + 1);
          return null;
        }}
        onImportConfigJson={(jsonText) => {
          if (utf8ByteLength(jsonText) > MAX_IMPORT_JSON_BYTES) {
            return "config.json 不能超过 1 MiB。";
          }
          const resolved = resolveModelFromHfConfigJson(jsonText);
          if (!resolved.ok) {
            return `config.json 校验失败：${resolved.error}`;
          }
          const nextModel: WorkbenchModelInput = {
            configJson: jsonText,
            displayName: resolved.resolved.displayName || "自定义 HF 模型",
          };
          try {
            evaluateWorkbenchDeployment({
              model: nextModel,
              scriptText: "",
              overrides: {},
              ...(customJobs ? { jobs: customJobs } : {}),
            });
          } catch (err) {
            return err instanceof Error ? err.message : "自定义模型预检失败，已保留原配置。";
          }
          setModelInput(nextModel);
          setScriptText("");
          setOverridesA({});
          setOverridesB(null);
          setAcceptTightBudgetRisk(false);
          setSide("A");
          setActiveRecipe(null);
          setActivePrescriptionId(null);
          setLayerLensTarget(null);
          setSessionOnlyImport(true);
          setRevision((r) => r + 1);
          return null;
        }}
        onImportTrafficCsv={(csvText) => {
          if (utf8ByteLength(csvText) > MAX_IMPORT_CSV_BYTES) {
            return "请求轨迹 CSV 不能超过 2 MiB。";
          }
          let parsedJobs: readonly Job[];
          try {
            parsedJobs = parseWorkbenchTrafficCsv(csvText);
          } catch (err) {
            return err instanceof Error ? `请求轨迹 CSV 解析失败：${err.message}` : "请求轨迹 CSV 解析失败。";
          }
          if (parsedJobs.length === 0) {
            return "请求轨迹 CSV 未包含有效请求行。";
          }
          if (parsedJobs.length > 4096) {
            return `请求轨迹包含 ${parsedJobs.length} 条记录，超出工作台上限（4096 条）。`;
          }
          setRawTrafficCsv(csvText);
          setExternalWorkload(null);
          setCustomJobs(parsedJobs);
          setSessionOnlyImport(true);
          setRevision((r) => r + 1);
          return null;
        }}
        onImportAisBench={(result) => {
          setImportedAisBench(result);
          setSessionOnlyImport(true);
          setPerfViewMode("report");
          setStage("perf");
          setSettingsOpen(false);
          syncUrl({ stage: "perf", sessionOnlyImport: true }, "push");
        }}
      />
    </div>
  );
}
