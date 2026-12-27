import { evaluateWave3ModelGate } from "./deployCalculator";
import { extractStructuralHfConfig } from "./extractStructuralHfConfig";
import {
  type ParsedDraftModelConfig,
  parseQuantModelDescription,
  type ResolvedModelSource,
} from "./modelResolution";
import { parseHfConfig } from "./parseHfConfig";
import type { ModelSpec } from "./types";

/**
 * L2 解析：从用户粘贴/拖入的 HuggingFace `config.json`（及可选 `quant_model_description.json`）构造精确 `ResolvedModelSource`。
 * 始终经过完整版 `extractStructuralHfConfig`（含 `sanitizeDiagnosticText`）白名单提取。
 */
export function resolveModelFromHfConfigJson(
  rawConfigJson: string,
  options?: {
    displayName?: string | undefined;
    cliModelHint?: string | undefined;
    quantDescriptionJson?: string | undefined;
  },
): { ok: true; resolved: ResolvedModelSource } | { ok: false; error: string } {
  const trimmed = rawConfigJson.trim();
  if (!trimmed) return { ok: false, error: "config.json 内容为空" };
  let parsedObj: unknown;
  try {
    parsedObj = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      error: `config.json 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!parsedObj || typeof parsedObj !== "object" || Array.isArray(parsedObj)) {
    return {
      ok: false,
      error: "config.json 顶层必须为 JSON 对象（非字符串、数组或原始标量）",
    };
  }
  const gate = evaluateWave3ModelGate(parsedObj as Record<string, unknown>);
  if (!gate.ok) return { ok: false, error: gate.error };
  if (!gate.supportedInWave3) return { ok: false, error: gate.reason };

  const compact = JSON.stringify(extractStructuralHfConfig(parsedObj));
  const quantHint = options?.quantDescriptionJson
    ? (parseQuantModelDescription(options.quantDescriptionJson, gate.spec.numLayers) ?? undefined)
    : undefined;
  const displayName =
    options?.displayName?.trim() || options?.cliModelHint?.trim() || gate.spec.name || gate.spec.modelType;

  return {
    ok: true,
    resolved: {
      tier: "hf-config-json",
      spec: { ...gate.spec, name: displayName },
      displayName,
      confidence: "exact-config",
      rawConfigJson: trimmed,
      compactConfigJson: compact,
      ...(options?.cliModelHint ? { cliModelHint: options.cliModelHint } : {}),
      ...(quantHint ? { quantHint } : {}),
      ...(quantHint?.precisionMap ? { quantPrecisionMap: quantHint.precisionMap } : {}),
      needsWeightConfirmation: false,
    },
  };
}

function inferDraftArchHint(spec: ModelSpec): ParsedDraftModelConfig["draftArchHint"] {
  const tokens = [spec.modelType, ...spec.architectures].join(" ").toLowerCase();
  if (tokens.includes("dspark")) return "dspark";
  if (tokens.includes("dflash")) return "dflash";
  if (tokens.includes("eagle")) return "eagle";
  if (tokens.includes("mtp")) return "mtp";
  return "generic";
}

/**
 * 解析可选粘贴的独立草稿模型 `config.json`（如 DSpark / DFlash / Eagle3 / Draft Model）为标准 `ModelSpec`，
 * 失败时返回清晰的中文报错，供 UI 表单直接展示。
 */
export function parseDraftModelConfigJson(
  rawConfigJson: string,
  options?: { displayName?: string | undefined },
): { ok: true; draft: ParsedDraftModelConfig } | { ok: false; error: string } {
  const trimmed = rawConfigJson.trim();
  if (!trimmed) {
    return { ok: false, error: "草稿模型 config.json 内容为空，请粘贴合法的 HuggingFace config.json。" };
  }
  let parsedObj: unknown;
  try {
    parsedObj = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      error: `草稿模型 config.json 不是合法 JSON：${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!parsedObj || typeof parsedObj !== "object" || Array.isArray(parsedObj)) {
    return { ok: false, error: "草稿模型 config.json 顶层必须是 JSON 对象（键值对结构）。" };
  }
  try {
    const parsedSpec = parseHfConfig(parsedObj);
    const compactConfigJson = JSON.stringify(extractStructuralHfConfig(parsedObj));
    const displayName =
      options?.displayName?.trim() || parsedSpec.architectures[0] || parsedSpec.name || parsedSpec.modelType;
    const spec: ModelSpec = { ...parsedSpec, name: displayName };
    return {
      ok: true,
      draft: {
        spec,
        displayName,
        compactConfigJson,
        rawConfigJson: trimmed,
        draftArchHint: inferDraftArchHint(spec),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `草稿模型 config.json 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
