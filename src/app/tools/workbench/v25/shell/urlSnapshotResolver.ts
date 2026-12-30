import {
  type DoctorPreset,
  FULL_SINGLE_DOCTOR_PRESETS,
  MINIMAL_DOCTOR_PRESETS,
  PD_DOCTOR_PRESETS,
} from "../../../../../sim/doctor/presets";
import { getCatalogModel } from "../../../../../sim/modelspec/catalog";
import {
  type AscendCalcCardId,
  inferExplicitA5CardFromText,
  normalizeAscendCalcCardAlias,
} from "../../../../../sim/modelspec/deployCards";
import { matchExtendedPresetId } from "../../../../../sim/modelspec/modelResolution";
import type { StatMetric } from "../../../../../sim/pareto/a3/aisBenchTypes";
import type { Job } from "../../../../../sim/pareto/a3/events";
import {
  formatUnsupportedPdConnectorBlocker,
  type ParsedWorkbenchScript,
  type WorkbenchConfigOverrides,
  type WorkbenchModelInput,
} from "../../../../../sim/pareto/a3/trace/types";
import type { LaneKey, RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import {
  DEPLOYMENT_DEFAULTS,
  defaultRuntimeLoad,
  type RuntimeLoad,
} from "../../../../../sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchPlayableSource } from "../../../../../sim/pareto/a3/workbenchV2Query";
import { DEFAULT_V25_SLO, type Slo } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { matchDeployPresetModelKey } from "../../../../model/presetModelMatcher";
import {
  checkWorkbenchDeploymentBounds,
  GLM52_CHALLENGE_ID,
  parseWorkbenchScript,
  type WorkbenchModelPresetOption,
} from "../../workbenchDeployBridge";
import { decodeSafeDoctorCmdParamFast } from "../../workbenchHandoffLite";
import {
  type ExternalWorkloadV25,
  type ParsedV25UrlError,
  type ParsedV25UrlState,
  parseV25UrlParams,
  validateDeploymentBounds,
} from "./urlCodecV25";
import { formatDefaultScriptForPreset } from "./workbenchV25State";

export const ALL_DOCTOR_PRESETS: readonly DoctorPreset[] = [
  ...MINIMAL_DOCTOR_PRESETS,
  ...FULL_SINGLE_DOCTOR_PRESETS,
  ...PD_DOCTOR_PRESETS,
];

export const MAX_IMPORT_JSON_BYTES = 1024 * 1024;
export const MAX_IMPORT_SCRIPT_BYTES = 65_536;
export const MAX_IMPORT_CSV_BYTES = 2 * 1024 * 1024;

export function utf8ByteLength(text: string): number {
  return typeof TextEncoder !== "undefined" ? new TextEncoder().encode(text).byteLength : text.length;
}

export function hardwareFamilyToCardId(
  hw?: string | null,
  commandText?: string | null,
): AscendCalcCardId | undefined {
  const base = normalizeAscendCalcCardAlias(hw);
  if ((!hw || hw.trim().toLowerCase() === "a5") && (!base || base === "950dt-128g")) {
    const explicitA5 = inferExplicitA5CardFromText(commandText);
    if (explicitA5) return explicitA5;
  }
  return base;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const PLACEHOLDER_MODEL_ARG_RE =
  /^(?:model|model_path|models?|checkpoint|your[-_]?model|path\/to\/model|\/path\/to\/.+)$/i;

export function isConcreteCliModelArg(rawModelArg: string | null | undefined): boolean {
  if (!rawModelArg) return false;
  const trimmed = rawModelArg.trim();
  if (!trimmed || trimmed.includes("<") || trimmed.includes(">") || trimmed.includes("$")) return false;
  return !PLACEHOLDER_MODEL_ARG_RE.test(trimmed);
}

export function matchPresetFromScriptArg(
  rawModelArg: string | null,
  modelPresets: readonly WorkbenchModelPresetOption[],
): string | null {
  if (!rawModelArg) return null;
  const trimmed = rawModelArg.trim();
  if (!trimmed || trimmed.includes("<") || trimmed.includes(">") || trimmed.includes("$")) return null;

  const lower = trimmed.toLowerCase();
  const leaf = lower.replace(/[\\/]+$/, "").replace(/^.*[/\\]/, "");
  const normalizedLeaf = leaf
    .replace(
      /(?:[-_.](?:w8a8(?:c8)?[-_]?mxfp8|w4a4[-_]?mxfp4|w[48]a(?:8|16)(?:sc|[-_]dynamic)?|mxfp[48]|mx-fp8|hif8|fp8|bf16|fp16|int8|awq|gptq))+(?:[-_.]v\d+)?$/i,
      "",
    )
    .replace(/[._\s]+/g, "-");

  // Check exact registered preset / catalog / extended matches BEFORE fuzzy variant exclusions
  // so officially registered VLMs (e.g. `Qwen/Qwen3-VL-8B-Instruct`) resolve cleanly.
  for (const preset of modelPresets) {
    const pid = preset.id.toLowerCase();
    const pidNorm = pid.replace(/[._\s]+/g, "-");
    const displayLower = preset.displayName.toLowerCase();
    const baseDisplayLower = displayLower.replace(/\s*[（(].*$/, "").trim();
    const baseDisplayNorm = baseDisplayLower.replace(/[._\s]+/g, "-");
    if (
      lower === pid ||
      leaf === pid ||
      normalizedLeaf === pid ||
      normalizedLeaf === pidNorm ||
      lower === displayLower ||
      leaf === displayLower ||
      (baseDisplayLower.length > 0 &&
        (lower === baseDisplayLower ||
          leaf === baseDisplayLower ||
          normalizedLeaf === baseDisplayLower ||
          normalizedLeaf === baseDisplayNorm))
    ) {
      return preset.id;
    }
  }

  const presetIds = new Set(modelPresets.map((m) => m.id));

  const deployMatch = matchDeployPresetModelKey(trimmed);
  if (deployMatch && presetIds.has(deployMatch)) return deployMatch;

  const extendedMatch = matchExtendedPresetId(trimmed);
  if (extendedMatch && presetIds.has(extendedMatch)) return extendedMatch;

  // Reject unregistered variant tokens (distill/vl/audio/omni/embedding/reranker/lite/preview/experimental) before fuzzy substring matching
  if (
    /(?:^|[^a-z0-9])(?:distill|distilled|vl|audio|omni|embedding|reranker|lite|preview|exp|experimental|alpha|beta|nightly)(?:$|[^a-z0-9])/.test(
      lower,
    )
  ) {
    return null;
  }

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

export function safeParseWorkbenchScript(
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

export function extractDecodeOverridesFromAudit(
  dAudit: ParsedWorkbenchScript,
  pAudit?: ParsedWorkbenchScript | null,
): Partial<WorkbenchConfigOverrides> {
  const ex = dAudit.extractedOverrides;
  const out: Record<string, unknown> = {};
  const isStandaloneDecodeCmd = Boolean(pAudit && pAudit !== dAudit);

  // Materialize explicit CLI defaults for standalone `dcmd` so Decode NEVER silently inherits
  // Prefill's card IDs, parallelism, EP, or eager/cudagraph flags.
  if (ex.tpSize !== undefined) out.decodeTpSize = ex.tpSize;
  else if (isStandaloneDecodeCmd) out.decodeTpSize = 1;

  if (ex.dpSize !== undefined) out.decodeDpSize = ex.dpSize;
  else if (isStandaloneDecodeCmd) out.decodeDpSize = 1;

  if (ex.dpLocalSize !== undefined) out.decodeDpLocalSize = ex.dpLocalSize;

  if (ex.ppSize !== undefined) out.decodePpSize = ex.ppSize;
  else if (isStandaloneDecodeCmd) out.decodePpSize = 1;

  if (ex.pcpSize !== undefined) out.decodePcpSize = ex.pcpSize;
  else if (isStandaloneDecodeCmd) out.decodePcpSize = 1;

  if (ex.dcpSize !== undefined) out.decodeDcpSize = ex.dcpSize;
  else if (isStandaloneDecodeCmd) out.decodeDcpSize = 1;

  if (ex.enableEp !== undefined) out.decodeEnableEp = ex.enableEp;
  else if (isStandaloneDecodeCmd) out.decodeEnableEp = false;

  if (ex.visibleDevices !== undefined) out.decodeVisibleDevices = ex.visibleDevices;
  else if (isStandaloneDecodeCmd && pAudit?.extractedOverrides.visibleDevices !== undefined) {
    out.decodeVisibleDevices = [];
  }

  if (ex.maxNumSeqs !== undefined) out.decodeMaxNumSeqs = ex.maxNumSeqs;
  else if (isStandaloneDecodeCmd && pAudit?.extractedOverrides.maxNumSeqs !== undefined) {
    out.decodeMaxNumSeqs = 256;
  }

  if (ex.maxNumBatchedTokens !== undefined) out.decodeMaxNumBatchedTokens = ex.maxNumBatchedTokens;
  else if (isStandaloneDecodeCmd && pAudit?.extractedOverrides.maxNumBatchedTokens !== undefined) {
    out.decodeMaxNumBatchedTokens = 8192;
  }

  if (ex.gpuMemoryUtilization !== undefined) out.decodeGpuMemoryUtilization = ex.gpuMemoryUtilization;
  else if (isStandaloneDecodeCmd && pAudit?.extractedOverrides.gpuMemoryUtilization !== undefined) {
    out.decodeGpuMemoryUtilization = 0.9;
  }

  if (ex.maxModelLen !== undefined) out.decodeMaxModelLen = ex.maxModelLen;

  const dQuantEntry = dAudit.entries.find((e) => e.name === "--quantization");
  if (ex.weightPrecision !== undefined) {
    out.decodeWeightPrecision = ex.weightPrecision;
  } else if (
    isStandaloneDecodeCmd &&
    !dQuantEntry &&
    pAudit?.extractedOverrides.weightPrecision !== undefined &&
    pAudit.extractedOverrides.weightPrecision !== "bf16" &&
    pAudit.extractedOverrides.weightPrecision !== "fp16"
  ) {
    out.decodeWeightPrecision = ex.activationDtype === "float16" ? "fp16" : "bf16";
  }

  if (ex.enforceEager !== undefined) {
    out.decodeEnforceEager = ex.enforceEager;
  } else if (isStandaloneDecodeCmd) {
    out.decodeEnforceEager = ex.cudagraphMode === "NONE";
  }

  if (ex.cudagraphMode !== undefined) {
    out.decodeCudagraphMode = ex.cudagraphMode;
  } else if (isStandaloneDecodeCmd) {
    out.decodeCudagraphMode = ex.enforceEager ? "NONE" : "PIECEWISE";
  }

  if (ex.numSpecTokens !== undefined) out.decodeNumSpecTokens = ex.numSpecTokens;
  if (ex.speculativeConfig !== undefined) out.decodeSpeculativeConfig = ex.speculativeConfig;
  if (ex.kvConnector !== undefined) {
    const pConnector = pAudit?.extractedOverrides.kvConnector;
    if (pConnector === undefined) {
      out.kvConnector = ex.kvConnector;
    } else if (pConnector !== ex.kvConnector) {
      out.kvConnector = ex.kvConnector !== "MooncakeConnectorV1" ? ex.kvConnector : pConnector;
    }
  }
  return out as Partial<WorkbenchConfigOverrides>;
}

export function buildExternalWorkloadState(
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

export type RuntimePanel = "timeline" | "perf" | "compare";

export type WorkbenchView =
  | { readonly surface: "modern"; readonly stage: "deploy" }
  | { readonly surface: "modern"; readonly stage: "live"; readonly panel?: RuntimePanel };

function resolveView(parsed: ParsedV25UrlState, params: URLSearchParams): WorkbenchView {
  if (parsed.stage === "deploy") return { surface: "modern", stage: "deploy" };
  const live = { surface: "modern", stage: "live" } as const;
  if (parsed.compare) return { ...live, panel: "compare" };
  if (parsed.stage === "perf") return { ...live, panel: "perf" };
  const surface = params.get("wb.surface")?.trim().toLowerCase();
  if (
    params.get("wb.panel") === "timeline" ||
    surface === "v25" ||
    surface === "1" ||
    parsed.recipe ||
    parsed.runId ||
    parsed.reqId !== null ||
    parsed.stepIndex !== null ||
    parsed.clockMs !== null ||
    (parsed.axisX !== null && parsed.axisKind !== "trace")
  ) {
    return { ...live, panel: "timeline" };
  }
  return live;
}

export function detectPdCmdMismatch(
  pAudit: ParsedWorkbenchScript | null,
  dAudit: ParsedWorkbenchScript | null,
  modelPresets: readonly WorkbenchModelPresetOption[],
): string | null {
  if (!pAudit || !dAudit) return null;
  const conflicts: string[] = [];
  const pPreset = matchPresetFromScriptArg(pAudit.rawModelArg, modelPresets);
  const dPreset = matchPresetFromScriptArg(dAudit.rawModelArg, modelPresets);
  const pConcrete = isConcreteCliModelArg(pAudit.rawModelArg);
  const dConcrete = isConcreteCliModelArg(dAudit.rawModelArg);
  if (pPreset && dPreset && pPreset !== dPreset) {
    conflicts.push(`模型不同（P: ${pPreset} vs D: ${dPreset}）`);
  } else if (Boolean(pPreset) !== Boolean(dPreset) && (pConcrete || dConcrete)) {
    const pLabel = pPreset ?? pAudit.rawModelArg?.trim() ?? "未指定";
    const dLabel = dPreset ?? dAudit.rawModelArg?.trim() ?? "未指定";
    if (pConcrete && dConcrete) {
      conflicts.push(`模型不同（P: ${pLabel} vs D: ${dLabel}）`);
    }
  } else if (
    !pPreset &&
    !dPreset &&
    pAudit.modelPathHint &&
    dAudit.modelPathHint &&
    pAudit.modelPathHint.toLowerCase() !== dAudit.modelPathHint.toLowerCase()
  ) {
    conflicts.push(`模型路径不同（P: ${pAudit.modelPathHint} vs D: ${dAudit.modelPathHint}）`);
  }
  const refPresetId = pPreset ?? dPreset;
  const refCat = refPresetId && refPresetId !== GLM52_CHALLENGE_ID ? getCatalogModel(refPresetId) : undefined;
  const defaultActivationDtype = refCat?.spec.dtype === "float16" ? "float16" : "bfloat16";

  const pOv = pAudit.extractedOverrides;
  const dOv = dAudit.extractedOverrides;
  const pAct = pOv.activationDtype ?? defaultActivationDtype;
  const dAct = dOv.activationDtype ?? defaultActivationDtype;
  if (pAct !== dAct) {
    conflicts.push(`激活精度不同（P: ${pAct} vs D: ${dAct}）`);
  }
  const pKv = pOv.kvCacheDtype ?? "auto";
  const dKv = dOv.kvCacheDtype ?? "auto";
  if (pKv !== dKv) {
    conflicts.push(`KV 缓存精度不同（P: ${pKv} vs D: ${dKv}）`);
  }
  if (pOv.kvConnector && dOv.kvConnector && pOv.kvConnector !== dOv.kvConnector) {
    conflicts.push(`KV 连接器不同（P: ${pOv.kvConnector} vs D: ${dOv.kvConnector}）`);
  }
  const pQuantEntry = pAudit.entries.find((e) => e.name === "--quantization");
  const dQuantEntry = dAudit.entries.find((e) => e.name === "--quantization");
  if (
    dQuantEntry &&
    dOv.weightPrecision === undefined &&
    (pOv.weightPrecision !== undefined || pQuantEntry?.rawValue !== dQuantEntry.rawValue)
  ) {
    conflicts.push(
      `D 池显式指定 --quantization ${dQuantEntry.rawValue} 但无法从路径/参数唯一确定权重精度（需显式指定 d.precision 后再导出）`,
    );
  }
  if (pQuantEntry && pOv.weightPrecision === undefined && dOv.weightPrecision !== undefined) {
    conflicts.push(
      `P 池显式指定 --quantization ${pQuantEntry.rawValue} 但无法唯一确定权重精度（需显式指定 precision 后再导出）`,
    );
  }
  if (dAudit.unmodeledParams.length > 0) {
    conflicts.push(`D 池含未建模参数（${dAudit.unmodeledParams.map((p) => p.name).join("、")}）`);
  }
  if (conflicts.length === 0) return null;
  return `检测到 Prefill 与 Decode 启动命令存在跨池口径差异（${conflicts.join("；")}）：当前统一工作台按单模型口径核算 P/D 双池，已阻止生成可执行部署包，请统一双池模型与精度后再导出。`;
}

export function collectScriptExportBlockers(
  pAudit: ParsedWorkbenchScript | null,
  dAudit: ParsedWorkbenchScript | null,
  mismatchWarning: string | null,
  carried?: readonly string[],
): readonly string[] {
  const out: string[] = [];
  const push = (reason: string) => {
    const trimmed = reason.trim();
    if (trimmed && !out.includes(trimmed) && out.length < 8) {
      out.push(trimmed.slice(0, 240));
    }
  };
  for (const reason of pAudit?.extractedOverrides.exportBlockReasons ?? []) push(reason);
  for (const reason of dAudit?.extractedOverrides.exportBlockReasons ?? []) push(reason);
  const pConn = pAudit?.extractedOverrides.kvConnector;
  const dConn = dAudit?.extractedOverrides.kvConnector;
  if (pConn && dConn && pConn !== dConn) {
    push(formatUnsupportedPdConnectorBlocker(`${pConn} / ${dConn}`));
  }
  if (mismatchWarning) push(mismatchWarning);
  if (pAudit && pAudit.unmodeledParams.length > 0) {
    push(`启动脚本包含未建模执行参数（${pAudit.unmodeledParams.map((p) => p.name).join("、")}）`);
  }
  if (dAudit && dAudit.unmodeledParams.length > 0) {
    push(`Decode 启动脚本包含未建模执行参数（${dAudit.unmodeledParams.map((p) => p.name).join("、")}）`);
  }
  if (carried) {
    for (const reason of carried) push(reason);
  }
  return out;
}

export interface ResolvedUrlWorkbenchSnapshot {
  readonly parsed: ParsedV25UrlState;
  readonly parseError: ParsedV25UrlError | null;
  readonly modelInput: WorkbenchModelInput;
  readonly scriptText: string;
  readonly overridesA: WorkbenchConfigOverrides;
  readonly overridesB: WorkbenchConfigOverrides | null;
  readonly loadDraft: RuntimeLoad | null;
  readonly customJobs: readonly Job[] | undefined;
  readonly slo: Slo;
  readonly view: WorkbenchView;
  readonly modern: boolean;
  readonly sessionOnlyImport: boolean;
  readonly pdCmdMismatchWarning: string | null;
  readonly urlNotice: string | null;
}

export function resolveWorkbenchUrlSnapshot(
  params: URLSearchParams,
  modelPresets: readonly WorkbenchModelPresetOption[],
): ResolvedUrlWorkbenchSnapshot {
  const parsed = parseV25UrlParams(params);
  let parseError: ParsedV25UrlError | null = parsed.parseError;

  const rawCmdParam = params.get("cmd");
  const rawPcmdParam = params.get("pcmd");
  const rawDcmdParam = params.get("dcmd");
  const hasExplicitCmd = Boolean(rawCmdParam && rawCmdParam.trim());
  const hasExplicitPdCmd = Boolean(
    (rawPcmdParam && rawPcmdParam.trim()) || (rawDcmdParam && rawDcmdParam.trim()),
  );

  let primaryCmdText: string | null = null;
  let decodeCmdText: string | null = null;
  let primaryAudit: ParsedWorkbenchScript | null = null;
  let decodeAudit: ParsedWorkbenchScript | null = null;
  let doctorPreset: DoctorPreset | null = null;
  let extraOverrides: WorkbenchConfigOverrides = {};

  if (!parseError) {
    if (hasExplicitPdCmd) {
      const pDecoded = rawPcmdParam ? decodeSafeDoctorCmdParamFast(rawPcmdParam) : null;
      const dDecoded = rawDcmdParam ? decodeSafeDoctorCmdParamFast(rawDcmdParam) : null;
      if ((rawPcmdParam && !pDecoded) || (rawDcmdParam && !dDecoded)) {
        parseError = {
          code: "INVALID_COMMAND_PARAM",
          reason: "URL 中的 P/D 启动命令参数（pcmd/dcmd）解码失败或包含非法字符。",
        };
      } else {
        const hwCard = hardwareFamilyToCardId(params.get("hw"), pDecoded);
        const dhwCard = hardwareFamilyToCardId(params.get("dhw"), dDecoded);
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
            decodeCmdText = dDecoded;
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
            ...(hwCard ? { cardId: hwCard } : {}),
            ...(dhwCard ? { decodeCardId: dhwCard } : {}),
            ...(decodeAudit ? extractDecodeOverridesFromAudit(decodeAudit, primaryAudit) : {}),
          };
        }
      }
    } else if (hasExplicitCmd) {
      const decoded = decodeSafeDoctorCmdParamFast(rawCmdParam);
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
          const dCardId = hardwareFamilyToCardId(foundDoctor.decodeHardwareFamily, foundDoctor.decodeCommand);
          const pRes = safeParseWorkbenchScript(foundDoctor.prefillCommand);
          const dRes = safeParseWorkbenchScript(foundDoctor.decodeCommand);
          if (pRes.ok && dRes.ok) {
            primaryCmdText = foundDoctor.prefillCommand;
            primaryAudit = pRes.audit;
            decodeAudit = dRes.audit;
            extraOverrides = {
              topology: "pd",
              ...(cardId ? { cardId } : {}),
              ...(dCardId ? { decodeCardId: dCardId } : {}),
              version: foundDoctor.version,
              ...extractDecodeOverridesFromAudit(dRes.audit, pRes.audit),
            };
          }
        }
      }
    }
  }

  let urlNotice: string | null = parsed.notice;
  const extraExportBlockers: string[] = [];
  const pMatchedFromCmd = matchPresetFromScriptArg(primaryAudit?.rawModelArg ?? null, modelPresets);
  const dMatchedFromCmd = matchPresetFromScriptArg(decodeAudit?.rawModelArg ?? null, modelPresets);
  const pUnresolvedArg =
    !pMatchedFromCmd && isConcreteCliModelArg(primaryAudit?.rawModelArg)
      ? primaryAudit!.rawModelArg!.trim()
      : null;
  const dUnresolvedArg =
    !dMatchedFromCmd && isConcreteCliModelArg(decodeAudit?.rawModelArg)
      ? decodeAudit!.rawModelArg!.trim()
      : null;

  let modelInput: WorkbenchModelInput;
  if (parsed.customModelJson) {
    modelInput = {
      configJson: parsed.customModelJson,
      displayName: parsed.customModelDisplayName ?? "自定义 HF 模型",
    };
  } else if (parsed.presetId && modelPresets.some((m) => m.id === parsed.presetId)) {
    const explicitPresetId = parsed.presetId;
    if (hasExplicitCmd || hasExplicitPdCmd) {
      const conflicts: string[] = [];
      if (pMatchedFromCmd && pMatchedFromCmd !== explicitPresetId) {
        conflicts.push(pMatchedFromCmd);
      } else if (pUnresolvedArg) {
        conflicts.push(pUnresolvedArg);
      }
      if (dMatchedFromCmd && dMatchedFromCmd !== explicitPresetId) {
        if (!conflicts.includes(dMatchedFromCmd)) conflicts.push(dMatchedFromCmd);
      } else if (dUnresolvedArg && !conflicts.includes(dUnresolvedArg)) {
        conflicts.push(dUnresolvedArg);
      }
      if (conflicts.length > 0) {
        const conflictMsg = `URL 指定的模型预设「${explicitPresetId}」与启动命令中的模型（${conflicts.join(" / ")}）不一致，已阻断导出可执行部署包，请统一模型后再导出。`;
        urlNotice = urlNotice ?? conflictMsg;
        extraExportBlockers.push(conflictMsg);
      }
    }
    modelInput = {
      presetId: explicitPresetId,
      ...(parsed.weightRevision ? { weightRevision: parsed.weightRevision } : {}),
    };
  } else {
    if (parsed.presetId && !doctorPreset) {
      urlNotice =
        urlNotice ?? `URL 中的模型预设 "${parsed.presetId}" 未在内置目录中找到，已回退默认模型继续展示。`;
    }
    const matchedFromCmd = pMatchedFromCmd ?? dMatchedFromCmd;
    const unresolvedArg = pUnresolvedArg ?? dUnresolvedArg;
    if (!parseError && (hasExplicitCmd || hasExplicitPdCmd) && unresolvedArg) {
      parseError = {
        code: "UNKNOWN_CLI_MODEL",
        reason: matchedFromCmd
          ? `P/D 启动命令存在未匹配模型标识「${unresolvedArg}」（另一池匹配「${matchedFromCmd}」），无法按单模型口径核算，请统一模型或导入对应 config.json。`
          : `启动命令中的模型标识「${unresolvedArg}」未匹配到已知预设，请手动选择模型或导入对应 config.json，避免静默回退到默认模型。`,
      };
      extraExportBlockers.push(parseError.reason);
    }
    modelInput = {
      presetId: matchedFromCmd ?? GLM52_CHALLENGE_ID,
      ...(parsed.weightRevision ? { weightRevision: parsed.weightRevision } : {}),
    };
  }

  const pdCmdMismatchWarning = detectPdCmdMismatch(primaryAudit, decodeAudit, modelPresets);
  const inboundExportBlockers = collectScriptExportBlockers(primaryAudit, decodeAudit, pdCmdMismatchWarning, [
    ...(parsed.initialOverridesA.exportBlockReasons ?? []),
    ...extraExportBlockers,
  ]);

  const scriptText =
    primaryCmdText ??
    (modelInput.configJson ? "" : formatDefaultScriptForPreset(modelInput.presetId ?? GLM52_CHALLENGE_ID));

  const hasInboundOverrides =
    Object.keys(extraOverrides).length > 0 ||
    Object.keys(parsed.initialOverridesA).length > 0 ||
    Object.keys(primaryAudit?.extractedOverrides ?? {}).length > 0 ||
    inboundExportBlockers.length > 0;
  const isBareLanding =
    (parsed.stage !== "deploy" || !parsed.isV25DeepLink) &&
    !params.has("wb.cfg") &&
    !parsed.initialOverridesB &&
    !parsed.recipe &&
    !parsed.presetId &&
    !parsed.customModelJson &&
    !primaryCmdText &&
    !doctorPreset &&
    !hasInboundOverrides;

  const canonicalScriptExtras: Partial<WorkbenchConfigOverrides> = primaryAudit
    ? {
        ...(primaryAudit.extractedOverrides.enableEp === undefined ? { enableEp: false } : {}),
        ...(extraOverrides.version === undefined && parsed.initialOverridesA.version === undefined
          ? { version: "v0.34.0" as const }
          : {}),
      }
    : {};

  const shouldDropRecipe = Boolean(
    parsed.recipe &&
      (inboundExportBlockers.length > 0 ||
        hasExplicitCmd ||
        hasExplicitPdCmd ||
        Boolean(parsed.customModelJson) ||
        (parsed.presetId !== null && parsed.presetId !== GLM52_CHALLENGE_ID)),
  );
  const resolvedParsed: ParsedV25UrlState = shouldDropRecipe ? { ...parsed, recipe: null } : parsed;

  const explicitCardParam = normalizeAscendCalcCardAlias(params.get("card"));
  const refinedCmdCard =
    !explicitCardParam && primaryCmdText
      ? hardwareFamilyToCardId(params.get("hw"), primaryCmdText)
      : undefined;
  const explicitDecodeCardParam = normalizeAscendCalcCardAlias(params.get("d.card"));
  const refinedDecodeCmdCard =
    !explicitDecodeCardParam && decodeCmdText
      ? hardwareFamilyToCardId(params.get("dhw"), decodeCmdText)
      : undefined;

  const overridesA: WorkbenchConfigOverrides = isBareLanding
    ? parsed.stage === "deploy"
      ? DEPLOYMENT_DEFAULTS
      : { maxModelLen: 8192 }
    : {
        ...canonicalScriptExtras,
        ...(primaryAudit?.extractedOverrides ?? {}),
        ...extraOverrides,
        ...parsed.initialOverridesA,
        ...(refinedCmdCard ? { cardId: refinedCmdCard } : {}),
        ...(refinedDecodeCmdCard ? { decodeCardId: refinedDecodeCmdCard } : {}),
        ...(inboundExportBlockers.length > 0 ? { exportBlockReasons: inboundExportBlockers } : {}),
      };
  const mergePlanBBlockers = (existing?: readonly string[]): readonly string[] =>
    Array.from(new Set([...(existing ?? []), ...inboundExportBlockers])).slice(0, 8);
  const overridesB: WorkbenchConfigOverrides | null = parsed.initialOverridesB
    ? inboundExportBlockers.length > 0
      ? {
          ...parsed.initialOverridesB,
          exportBlockReasons: mergePlanBBlockers(parsed.initialOverridesB.exportBlockReasons),
        }
      : parsed.initialOverridesB
    : null;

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
  const view = resolveView(resolvedParsed, params);
  const defaultSlo =
    view.stage === "live" && (view.panel === "timeline" || view.panel === "perf")
      ? DEFAULT_V25_SLO
      : defaultRuntimeLoad(effectiveTopo).slo;
  const slo: Slo = parsed.slo ?? defaultSlo;

  let loadDraft: RuntimeLoad | null = null;
  let customJobs: readonly Job[] | undefined;
  const extWl = parsed.externalWorkload
    ? buildExternalWorkloadState(parsed.externalWorkload, effectiveTopo)
    : null;
  if (parsed.runtimeLoad) {
    loadDraft = {
      kind: parsed.runtimeLoad.kind,
      concurrency: parsed.runtimeLoad.concurrency,
      qps: parsed.runtimeLoad.qps,
      slo,
    };
    if (extWl?.jobs) customJobs = extWl.jobs;
  } else if (extWl) {
    loadDraft = { ...extWl.load, slo };
    customJobs = extWl.jobs;
  }

  return {
    parsed: resolvedParsed,
    parseError,
    modelInput,
    scriptText,
    overridesA,
    overridesB,
    loadDraft,
    customJobs,
    slo,
    view,
    modern: true,
    sessionOnlyImport: Boolean(modelInput.configJson),
    pdCmdMismatchWarning: pdCmdMismatchWarning ?? inboundExportBlockers[0] ?? null,
    urlNotice,
  };
}

export function findStepInPlayableSource(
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

export function resolvePrimaryViolatingMetric(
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
