/**
 * 宽容型部署脚本导入器：支持单条脚本与 P+D 双脚本导入（含单框自动按 kv_role 拆分）。
 * 复用 `parseVllmServeCommand` 解析 Shell 续行、变量展开与 JSON 子配置，
 * 遇到未知 flag 或未展开 `$VAR` 时不再整条拒算，而是透明上报 `unmappedFlags` 与 `unresolvedEnvVars`。
 */

import {
  normalizeShellContinuations,
  type ParsedVllmServeCommand,
  parseVllmServeCommand,
  splitShellAstStatements,
} from "../doctor/cliParser";
import { DEFAULT_RULE_VERSION, type RuleVersion } from "../rules/types";
import {
  type DeployPlanInput,
  type KvCacheDtype,
  sanitizeCliModelName,
  sanitizeSpeculativeConfigRecord,
  type WeightPrecision,
} from "./deployCalculator";
import type { AscendCalcCardId } from "./deployCards";
import { matchExtendedPresetId } from "./modelResolution";

export type ImportedScriptRole = "standalone" | "prefill" | "decode";

export type SupportedPdConnector = "MooncakeConnectorV1" | "MooncakeLayerwiseConnector" | "NixlConnector";

export type ExtractedDeployParams = Partial<Omit<DeployPlanInput, "model" | "cardId">> & {
  suggestedCardId?: AscendCalcCardId | undefined;
  visibleDevices?: readonly number[] | undefined;
  kvConnector?: SupportedPdConnector | undefined;
};

export interface ImportedSingleScript {
  rawText: string;
  parsed: ParsedVllmServeCommand;
  detectedRole: ImportedScriptRole;
  /** 提取出可直接回填算账台的字段 */
  extractedParams: ExtractedDeployParams;
  /** 模型自动匹配结果；为 null 时触发 UI 的 L2/L3 权重补齐槽 */
  matchedPresetId: string | null;
  /** 原始 `--model` 字符串（用于展示路径与 `cat <path>/config.json` 快捷命令） */
  rawModelArg: string | null;
  /** 诚实展示未映射到显存算账模型的命令行参数，不阻断算账 */
  unmappedFlags: readonly string[];
  /** 诚实展示脚本中未在顶部定义的 `$VAR` / `${VAR}` */
  unresolvedEnvVars: readonly string[];
  /** 提示性解析告警（如 JSON 语法告警、非标准精度降级等） */
  parseWarnings: readonly string[];
}

export interface ImportedScriptBundle {
  topology: "colocated" | "pd";
  single?: ImportedSingleScript | undefined;
  prefill?: ImportedSingleScript | undefined;
  decode?: ImportedSingleScript | undefined;
  /** 单框里一次粘贴了 2 条 vllm serve 时，自动按 kv_role 拆分并提示 */
  autoSplitFromSinglePaste: boolean;
  /** 推断出的 PD 连接器（若检测到） */
  detectedConnector?: SupportedPdConnector | undefined;
}

const SERVE_STATEMENT_RE =
  /(?:^|\s)(?:vllm\s+serve|python3?\s+-m\s+vllm\.entrypoints\.(?:openai\.api_server|cli\.main))(?:\s|$)/;

const UNRESOLVED_VAR_RE = /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)(?:[^}]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g;

function normalizeConnector(raw: string | undefined): SupportedPdConnector | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed === "MooncakeLayerwiseConnector") return "MooncakeLayerwiseConnector";
  if (trimmed === "NixlConnector") return "NixlConnector";
  if (
    trimmed === "MooncakeConnectorV1" ||
    trimmed === "MooncakeConnector" ||
    trimmed === "MooncakeConnectorV2"
  ) {
    return "MooncakeConnectorV1";
  }
  return undefined;
}

function collectUnresolvedEnvVars(parsed: ParsedVllmServeCommand): string[] {
  const found = new Set<string>();
  const scanTarget = `${parsed.normalizedCommandLine} ${parsed.model ?? ""}`;
  for (const match of scanTarget.matchAll(UNRESOLVED_VAR_RE)) {
    const name = match[1] ?? match[2];
    if (name && !Object.hasOwn(parsed.envVars, name)) {
      found.add(`$${name}`);
    }
  }
  return [...found];
}

function extractNumRedundantExpertsFromRawCli(normalizedCmd: string): number | undefined {
  const m = /--eplb-config(?:\s+|=)(?:'([^']+)'|"([^"]+)"|(\S+))/.exec(normalizedCmd);
  const rawJson = m?.[1] ?? m?.[2] ?? m?.[3];
  if (!rawJson) return undefined;
  try {
    const obj = JSON.parse(rawJson) as Record<string, unknown>;
    const val = obj.num_redundant_experts;
    if (typeof val === "number" && Number.isInteger(val) && val >= 0) return val;
  } catch {
    // Ignore invalid JSON; diagnostics already warn
  }
  return undefined;
}

function inferWeightPrecision(
  parsed: ParsedVllmServeCommand,
  suggestedCardId: AscendCalcCardId | undefined,
  warnings: string[],
): WeightPrecision | undefined {
  const rawQuant = parsed.rawQuantization?.trim().toLowerCase();
  const modelLower = (parsed.model ?? "").toLowerCase();
  const isLikelyMoe =
    Boolean(parsed.inferredHints.isMoe) ||
    Boolean(parsed.couplingInput.enableExpertParallel) ||
    /(?:moe|a3b|a22b|deepseek[-_.]?(?:v3|v4|r1)|glm[-_.]?5)/.test(modelLower);

  if (rawQuant) {
    if (rawQuant === "fp8" || rawQuant === "fp8_block") return "fp8_block";
    if (rawQuant === "w4a8") return "w4a8";
    if (rawQuant === "w8a8sc" || (rawQuant === "ascend" && suggestedCardId === "310p-24g")) {
      return "w8a8sc_310p";
    }
    if (rawQuant === "w8a8_dynamic" || rawQuant === "w8a8-dynamic") return "w8a8_dynamic";
    if (rawQuant === "w8a8") return "w8a8";
    if (rawQuant === "ascend") {
      if (/(?:^|[-_./])w4a8(?:$|[-_./])/.test(modelLower)) return "w4a8";
      if (/(?:^|[-_./])w8a8sc(?:$|[-_./])/.test(modelLower)) return "w8a8sc_310p";
      if (isLikelyMoe || /(?:^|[-_./])w8a8[_-]?dynamic(?:$|[-_./])/.test(modelLower)) {
        return "w8a8_dynamic";
      }
      return "w8a8";
    }
    warnings.push(
      `未内置量化方式 --quantization ${parsed.rawQuantization}，显存估算暂按 BF16/FP16 或由你手动切换精度。`,
    );
    return undefined;
  }

  if (/(?:^|[-_./])w4a8(?:$|[-_./])/.test(modelLower)) return "w4a8";
  if (/(?:^|[-_./])w8a8sc(?:$|[-_./])/.test(modelLower)) return "w8a8sc_310p";
  if (/(?:^|[-_./])w8a8[_-]?dynamic(?:$|[-_./])/.test(modelLower)) return "w8a8_dynamic";
  if (/(?:^|[-_./])w8a8(?:$|[-_./])/.test(modelLower)) return isLikelyMoe ? "w8a8_dynamic" : "w8a8";
  if (/(?:^|[-_./])(?:fp8|mxfp8)(?:$|[-_./])/.test(modelLower)) return "fp8_block";

  if (parsed.couplingInput.modelDtype === "float16") return "fp16";
  if (parsed.couplingInput.modelDtype === "bfloat16") return "bf16";
  return undefined;
}

function inferKvCacheDtype(rawKv: string | undefined, warnings: string[]): KvCacheDtype | undefined {
  if (!rawKv) return undefined;
  const kd = rawKv.trim().toLowerCase();
  if (kd === "auto") return "auto";
  if (kd === "int8" || kd === "c8") return "int8";
  if (kd === "mxfp8" || kd === "fp8" || kd === "fp8_e4m3" || kd === "fp8_e4m3fn") return "mxfp8";
  warnings.push(`--kv-cache-dtype ${rawKv} 未直接映射，暂按 auto 处理。`);
  return undefined;
}

function inferSuggestedCardId(parsed: ParsedVllmServeCommand): AscendCalcCardId | undefined {
  const rawQuant = parsed.rawQuantization?.trim().toLowerCase();
  if (rawQuant === "w8a8sc") return "310p-24g";
  if (parsed.visibleDevices && parsed.visibleDevices.some((d) => d >= 8)) {
    return "a3-die64g";
  }
  const ci = parsed.couplingInput;
  if (ci.enableFusedMc2 === 3 || ci.cacheDtype === "mxfp8") return "950dt-128g";
  if (ci.enableFusedMc2 === 2 || ci.mc2CommAlg === "fullmesh_v2") return "a3-die64g";
  return undefined;
}

/**
 * 宽容解析单条部署脚本（含前置 export/env 赋值与多行反斜杠续行）。
 */
export function importSingleDeployScript(
  rawText: string,
  options?: { readonly version?: RuleVersion | undefined },
): ImportedSingleScript {
  const version = options?.version ?? DEFAULT_RULE_VERSION;
  const parsed = parseVllmServeCommand(rawText, { version });
  const ci = parsed.couplingInput;
  const warnings: string[] = [];

  for (const diag of parsed.parseDiagnostics) {
    warnings.push(diag.message);
  }

  let detectedRole: ImportedScriptRole = "standalone";
  if (ci.kvRole === "kv_producer") detectedRole = "prefill";
  else if (ci.kvRole === "kv_consumer") detectedRole = "decode";

  const suggestedCardId = inferSuggestedCardId(parsed);
  const weightPrecision = inferWeightPrecision(parsed, suggestedCardId, warnings);
  const kvCacheDtype = inferKvCacheDtype(parsed.rawKvCacheDtype, warnings);

  const rawDtypeLower = parsed.rawDtype?.trim().toLowerCase();
  const activationDtype: "float16" | "bfloat16" | undefined =
    ci.modelDtype === "float16"
      ? "float16"
      : rawDtypeLower === "bfloat16" || rawDtypeLower === "bf16"
        ? "bfloat16"
        : undefined;

  const enableEplb =
    (/(?:^|\s)--enable-eplb(?:\s|=|$)/.test(parsed.normalizedCommandLine) &&
      !/(?:^|\s)--no-enable-eplb(?:\s|=|$)/.test(parsed.normalizedCommandLine)) ||
    Boolean(ci.dynamicEplb);
  const numRedundantExperts =
    ci.numRedundantExperts ?? extractNumRedundantExpertsFromRawCli(parsed.normalizedCommandLine);

  const rawHcclBuff = parsed.envVars.HCCL_BUFFSIZE?.trim();
  const hcclBuffsizeMiB =
    rawHcclBuff && /^\d+$/.test(rawHcclBuff)
      ? Math.max(1, Math.min(65_536, Number.parseInt(rawHcclBuff, 10)))
      : undefined;

  const cleanSpecConfig =
    parsed.speculativeConfig !== null ? sanitizeSpeculativeConfigRecord(parsed.speculativeConfig) : undefined;
  const safeCliModelName = sanitizeCliModelName(parsed.model);
  const kvConnector = normalizeConnector(ci.kvConnector);

  const extractedParams: ExtractedDeployParams = {
    ...(safeCliModelName ? { cliModelName: safeCliModelName } : {}),
    ...(suggestedCardId ? { suggestedCardId } : {}),
    ...(weightPrecision ? { weightPrecision } : {}),
    ...(activationDtype ? { activationDtype } : {}),
    ...(kvCacheDtype ? { kvCacheDtype } : {}),
    ...(parsed.rawIndexerKvDtype === "int8" ? { indexerKvDtype: "int8" as const } : {}),
    ...(ci.enableMlapo !== undefined ? { enableMlapo: ci.enableMlapo } : {}),
    ...(ci.weightNzMode === 0 || ci.weightNzMode === 1 || ci.weightNzMode === 2
      ? { weightNzMode: ci.weightNzMode }
      : {}),
    ...(ci.tpSize !== undefined ? { tpSize: ci.tpSize } : {}),
    ...(ci.ppSize !== undefined ? { ppSize: ci.ppSize } : {}),
    ...(ci.dpSize !== undefined ? { dpSize: ci.dpSize } : {}),
    ...(parsed.dataParallelSizeLocal !== undefined ? { dpLocalSize: parsed.dataParallelSizeLocal } : {}),
    ...(ci.pcpSize !== undefined ? { pcpSize: ci.pcpSize } : {}),
    ...(ci.dcpSize !== undefined ? { dcpSize: ci.dcpSize } : {}),
    ...(ci.enableExpertParallel !== undefined ? { enableEp: ci.enableExpertParallel } : {}),
    ...(ci.enableSharedExpertDp !== undefined ? { enableSharedExpertDp: ci.enableSharedExpertDp } : {}),
    ...(enableEplb ? { enableEplb: true } : {}),
    ...(ci.dynamicEplb ? { dynamicEplb: true } : {}),
    ...(numRedundantExperts !== undefined && numRedundantExperts > 0 ? { numRedundantExperts } : {}),
    ...(hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB } : {}),
    ...(parsed.gpuMemoryUtilization !== undefined
      ? { gpuMemoryUtilization: parsed.gpuMemoryUtilization }
      : {}),
    ...(ci.blockSize !== undefined ? { blockSize: ci.blockSize } : {}),
    ...(ci.userSpecifiedBlockSize ? { userSpecifiedBlockSize: true } : {}),
    ...(parsed.autoMaxModelLen
      ? { autoMaxModelLen: parsed.autoMaxModelLen }
      : ci.maxModelLen !== undefined
        ? { maxModelLen: ci.maxModelLen }
        : {}),
    ...(ci.allowLongMaxModelLen ? { allowLongMaxModelLen: true } : {}),
    ...(ci.maxNumBatchedTokens !== undefined ? { maxNumBatchedTokens: ci.maxNumBatchedTokens } : {}),
    ...(ci.maxNumSeqs !== undefined ? { maxNumSeqs: ci.maxNumSeqs } : {}),
    ...(ci.cudagraphMode !== undefined ? { cudagraphMode: ci.cudagraphMode } : {}),
    ...(ci.maxCudagraphCaptureSize !== undefined
      ? { maxCudagraphCaptureSize: ci.maxCudagraphCaptureSize }
      : {}),
    ...(ci.cudagraphCaptureSizes !== undefined
      ? {
          cudagraphCaptureSizes: ci.cudagraphCaptureSizes,
          cudagraphCaptureCount: ci.cudagraphCaptureSizes.length,
        }
      : {}),
    ...(parsed.enforceEager ? { enforceEager: true } : {}),
    ...(ci.useV2ModelRunner !== undefined ? { useV2ModelRunner: ci.useV2ModelRunner } : {}),
    ...(ci.numSpecTokens !== undefined && ci.numSpecTokens > 0 ? { numSpecTokens: ci.numSpecTokens } : {}),
    ...(cleanSpecConfig ? { speculativeConfig: cleanSpecConfig } : {}),
    ...(parsed.visibleDevices && parsed.visibleDevices.length > 0
      ? { visibleDevices: parsed.visibleDevices }
      : {}),
    ...(kvConnector ? { kvConnector } : {}),
  };

  const unmappedFlags: string[] = [...parsed.unknownFlags];
  if (parsed.rawIndexerKvDtype !== undefined && !["int8", "auto"].includes(parsed.rawIndexerKvDtype)) {
    unmappedFlags.push("--attention-config.indexer_kv_dtype");
    warnings.push("索引缓存精度未纳入本次试算，沿用模型默认值。");
  }
  if (parsed.couplingInput.isLoraEnabled) {
    unmappedFlags.push("--enable-lora (LoRA 适配权重未计入基础显存)");
  }
  if (Object.hasOwn(parsed.envVars, "VLLM_PP_LAYER_PARTITION")) {
    unmappedFlags.push(
      `VLLM_PP_LAYER_PARTITION=${parsed.envVars.VLLM_PP_LAYER_PARTITION} (按默认连续均分推算)`,
    );
  }

  const unresolvedEnvVars = collectUnresolvedEnvVars(parsed);
  const matchedPresetId = matchExtendedPresetId(parsed.model);

  if (parsed.model === null && rawText.trim().length > 0) {
    warnings.push("未在脚本中检测到 vllm serve <model> 参数，请手动选择模型或粘贴 config.json。");
  }

  return {
    rawText,
    parsed,
    detectedRole,
    extractedParams,
    matchedPresetId,
    rawModelArg: parsed.model,
    unmappedFlags,
    unresolvedEnvVars,
    parseWarnings: warnings,
  };
}

/**
 * 将单段粘贴文本拆分为多条 `vllm serve` 命令片段（保留各自前置环境变量赋值与共享 preamble）。
 */
function splitMultiServeScripts(rawText: string): string[] {
  const normalized = normalizeShellContinuations(rawText);
  const stmts = splitShellAstStatements(normalized);
  const serveIndices: number[] = [];
  for (let i = 0; i < stmts.length; i += 1) {
    if (SERVE_STATEMENT_RE.test(stmts[i]!.raw)) {
      serveIndices.push(i);
    }
  }
  if (serveIndices.length <= 1) return [rawText];

  // Everything before the first serve command is shared preamble (e.g., export MODEL=..., export HCCL_BUFFSIZE=...)
  // Except ASCEND_RT_VISIBLE_DEVICES immediately preceding serve #1 belongs to serve #1.
  const firstServeIdx = serveIndices[0]!;
  const sharedPreamble: string[] = [];
  const firstLocalPreamble: string[] = [];
  for (let i = 0; i < firstServeIdx; i += 1) {
    const raw = stmts[i]!.raw;
    if (/ASCEND_RT_VISIBLE_DEVICES|CUDA_VISIBLE_DEVICES|VLLM_PORT|KV_ROLE/.test(raw)) {
      firstLocalPreamble.push(raw);
    } else {
      sharedPreamble.push(raw);
    }
  }

  const chunks: string[] = [];
  for (let k = 0; k < serveIndices.length; k += 1) {
    const idx = serveIndices[k]!;
    const prevIdx = k === 0 ? -1 : serveIndices[k - 1]!;
    const between = k === 0 ? firstLocalPreamble : stmts.slice(prevIdx + 1, idx).map((s) => s.raw);
    const lines = [...sharedPreamble, ...between, stmts[idx]!.raw];
    chunks.push(lines.join("\n"));
  }
  return chunks;
}

/**
 * 统一脚本导入入口：
 * - 若传入双脚本（`prefillText` 与 `decodeText`），直接按 PD 双池导入；
 * - 若只传入单个文本且内部包含 2 条 `vllm serve` 命令，自动按 `kv_role`（`kv_producer` / `kv_consumer`）拆分为 PD 双池；
 * - 否则按单池混部脚本导入。
 */
export function importDeployScripts(
  input:
    | { readonly mode: "single"; readonly scriptText: string; readonly version?: RuleVersion | undefined }
    | {
        readonly mode: "pd";
        readonly prefillText: string;
        readonly decodeText: string;
        readonly version?: RuleVersion | undefined;
      },
): ImportedScriptBundle {
  const version = input.version ?? DEFAULT_RULE_VERSION;

  if (input.mode === "pd") {
    const prefill = importSingleDeployScript(input.prefillText, { version });
    const decode = importSingleDeployScript(input.decodeText, { version });
    return {
      topology: "pd",
      prefill,
      decode,
      autoSplitFromSinglePaste: false,
      detectedConnector: prefill.extractedParams.kvConnector ?? decode.extractedParams.kvConnector,
    };
  }

  const chunks = splitMultiServeScripts(input.scriptText);
  if (chunks.length >= 2) {
    const first = importSingleDeployScript(chunks[0]!, { version });
    const second = importSingleDeployScript(chunks[1]!, { version });
    let prefill = first;
    let decode = second;
    if (first.detectedRole === "decode" && second.detectedRole === "prefill") {
      prefill = second;
      decode = first;
    } else if (second.detectedRole === "prefill" && first.detectedRole !== "prefill") {
      prefill = second;
      decode = first;
    } else if (first.detectedRole === "decode" && second.detectedRole !== "decode") {
      prefill = second;
      decode = first;
    }
    return {
      topology: "pd",
      prefill,
      decode,
      autoSplitFromSinglePaste: true,
      detectedConnector: prefill.extractedParams.kvConnector ?? decode.extractedParams.kvConnector,
    };
  }

  const single = importSingleDeployScript(input.scriptText, { version });
  return {
    topology: "colocated",
    single,
    autoSplitFromSinglePaste: false,
    ...(single.extractedParams.kvConnector ? { detectedConnector: single.extractedParams.kvConnector } : {}),
  };
}
