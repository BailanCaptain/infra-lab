import { getCatalogModel, type Model } from "../../../sim/modelspec/catalog";
import type { AscendCalcCardId } from "../../../sim/modelspec/deployCards";
import {
  type ImportedScriptBundle,
  type ImportedSingleScript,
  importDeployScripts,
} from "../../../sim/modelspec/scriptImporter";
import type { AscendTargetVersion } from "../../../sim/rules/types";
import { asPool, type Plan, starter } from "./plan";

export function scriptPrecision(
  model: Model | undefined,
  cmd: ImportedSingleScript,
  previous?: Plan["weightPrecision"],
) {
  const raw = cmd.parsed.rawQuantization?.trim().toLowerCase();
  const path = cmd.rawModelArg ?? "";
  const ambiguous = raw === "ascend" && !/(?:^|[-_./])w(?:4a8|8a8(?:sc)?)(?:$|[-_./])/i.test(path);
  const guess = cmd.extractedParams.weightPrecision;
  // "ascend" selects the backend. It does not establish the checkpoint's bit width.
  if (ambiguous) {
    if (model?.source.quantHint?.suggestedPrecision) return model.source.quantHint.suggestedPrecision;
    if (previous && ["w4a8", "w8a8", "w8a8_dynamic", "w8a8sc_310p"].includes(previous)) return previous;
  }
  return guess ?? model?.source.quantHint?.suggestedPrecision ?? "bf16";
}
function fromCommand(
  m: Model,
  cmd: ImportedSingleScript,
  version: AscendTargetVersion,
  card: AscendCalcCardId,
  prior?: Plan["weightPrecision"],
) {
  const base = starter(m);
  const {
    suggestedCardId,
    kvConnector,
    version: ignored,
    enforceEager,
    cudagraphCaptureCount,
    ...settings
  } = cmd.extractedParams;
  // The catalog starter is a deployment suggestion. Unspecified CLI parallel
  // sizes are 1 and EP is opt-in, even for a large MoE model.
  const s: Plan = {
    ...base,
    tpSize: 1,
    dpSize: 1,
    enableEp: false,
    ...settings,
    weightPrecision: scriptPrecision(m, cmd, prior),
    cardId: card,
    version,
    cudagraphMode: enforceEager ? "NONE" : (settings.cudagraphMode ?? base.cudagraphMode),
  };
  for (const n of [s.tpSize, s.dpSize, s.ppSize, s.pcpSize, s.dcpSize]) {
    if (!Number.isInteger(n) || n < 1 || n > 64) throw Error("并行度超出工作台支持的 1–64 范围。");
  }
  if (s.maxModelLen < 1 || s.maxModelLen > 1048576 || s.maxNumBatchedTokens > 1048576 || s.maxNumSeqs > 65536)
    throw Error("输入序列或调度预算超出可估算范围。");
  return s;
}

export function scripts(text: string, decode: string | undefined, version: AscendTargetVersion) {
  if (!text.trim() || (decode !== undefined && !decode.trim())) throw Error("请填写启动命令。");
  if (text.length + (decode?.length ?? 0) > 131072)
    throw Error("请只粘贴启动命令和相关环境变量，最多 128 KiB。");
  const bundle = importDeployScripts(
    decode !== undefined
      ? { mode: "pd", prefillText: text, decodeText: decode, version }
      : { mode: "single", scriptText: text, version },
  );
  const main = (bundle.single ?? bundle.prefill)!;
  const side = bundle.decode;
  const list = side ? [main, side] : [main];
  for (const cmd of list)
    if (!cmd.rawModelArg && !/(?:vllm\s+serve|python\S*\s+-m\s+vllm\.|--model\b)/.test(cmd.rawText))
      throw Error("未识别出推理服务启动命令。");
  if (side && (main.detectedRole === "decode" || side.detectedRole === "prefill"))
    throw Error("两侧的 kv_role 与输入框不一致，请核对 Prefill 和 Decode。");
  if (side && main.matchedPresetId && side.matchedPresetId && main.matchedPresetId !== side.matchedPresetId)
    throw Error("两条命令指向不同的模型结构，无法作为同一服务估算。");
  if (
    side &&
    main.extractedParams.kvConnector &&
    side.extractedParams.kvConnector &&
    main.extractedParams.kvConnector !== side.extractedParams.kvConnector
  )
    throw Error("两条命令的 KV 连接器不同。");
  const model = getCatalogModel(main.matchedPresetId ?? side?.matchedPresetId ?? "");
  return { bundle, main, side, model, list };
}

export function importPlan(
  m: Model,
  bundle: ImportedScriptBundle,
  version: AscendTargetVersion,
  card: AscendCalcCardId,
  dCard: AscendCalcCardId = card,
  prior?: Plan,
) {
  const s = fromCommand(m, (bundle.single ?? bundle.prefill)!, version, card, prior?.weightPrecision);
  const side = bundle.decode
    ? fromCommand(m, bundle.decode, version, dCard, prior?.decode.weightPrecision)
    : s;
  s.split = !!bundle.decode;
  s.decode = asPool(side);
  s.connector = bundle.detectedConnector ?? s.connector;
  return s;
}
