import { catalog, DEFAULT_MODEL_ID, getCatalogModel, type Model } from "../../../sim/modelspec/catalog";
import {
  DEFAULT_GPU_MEMORY_UTILIZATION,
  DEFAULT_MAX_NUM_BATCHED_TOKENS,
  DEFAULT_MAX_NUM_SEQS,
  WAVE4_DEMO_PRESETS,
} from "../../../sim/modelspec/deployCalculator";
import { validDeviceTotal } from "../../../sim/modelspec/deployCards";
import { bindCheckpoint } from "../../../sim/modelspec/modelslim";
import type { PoolDeployInput } from "../../../sim/modelspec/pdDeployCalculator";
import {
  buildCalculatorQueryParams,
  type CalculatorQueryOverrides,
  MAX_WORKBENCH_SHARE_URL_CHARS,
  parseCalculatorQueryParams,
  parseCustomModelParam,
  serializeCustomModelForShare,
} from "../workbenchHandoff";
import { hubRepo, importConfig } from "./importModel";
import { defaultLoad, validWorkload, type Workload } from "./performance";
import { asPool, type Plan, solve, starter } from "./plan";

function integer(v: string | null, min: number, max: number, fallback: number) {
  const n = Number(v);
  return v !== null && Number.isSafeInteger(n) && n >= min && n <= max ? n : fallback;
}

function decodeParams(params: URLSearchParams) {
  const d = new URLSearchParams();
  for (const [key, v] of params) if (key.startsWith("d.")) d.set(key.slice(2), v);
  return d;
}

export function parseDevices(devices: string) {
  if (!/^\d{1,3}(,\d{1,3}){0,63}$/.test(devices)) return;
  const ids = devices.split(",").map(Number);
  if (new Set(ids).size === ids.length) return ids;
}
function readDeviceTotal(params: URLSearchParams, plan: Plan) {
  const hbm = params.get("hbm");
  if (hbm === null) return;
  if (
    params.getAll("hbm").length !== 1 ||
    !validDeviceTotal(plan.cardId, Number(hbm)) ||
    !/^\d+(?:\.\d+)?(?:e-\d+)?$/.test(hbm)
  )
    throw Error("链接中的单设备可见总显存无效。");
  plan.totalDeviceGiB = Number(hbm);
}
function parseSide(params: URLSearchParams) {
  const { topology, subMode, presetId, enforceEager, ...settings } = parseCalculatorQueryParams(params);
  if (params.has("indexKv") && (params.getAll("indexKv").length !== 1 || settings.indexerKvDtype !== "int8"))
    throw Error("索引缓存精度设置无效。");
  if (
    (params.has("graphMax") &&
      (params.getAll("graphMax").length !== 1 || settings.maxCudagraphCaptureSize === undefined)) ||
    (params.has("graphSizes") &&
      (params.getAll("graphSizes").length !== 1 || !settings.cudagraphCaptureSizes))
  )
    throw Error("录图上限或尺寸列表无效。");
  const useV2 = params.get("v2")?.trim().toLowerCase();
  const devices = parseDevices(params.get("devices") ?? "");
  return {
    ...settings,
    ...(enforceEager ? { cudagraphMode: "NONE" as const } : {}),
    ...(params.get("dynamic") === "1" ? { dynamicEplb: true } : {}),
    ...(devices ? { visibleDevices: devices } : {}),
    ...(useV2 && ["1", "0", "true", "false"].includes(useV2)
      ? { useV2ModelRunner: useV2 === "1" || useV2 === "true" }
      : {}),
  };
}
// Links published by the former calculator omit several defaults. Never replace
// those implicit choices with the new model-specific starting point.
function legacyBase(model: Model, params: URLSearchParams): Plan {
  const demo = WAVE4_DEMO_PRESETS.find((d) => d.id === model.id);
  return {
    ...starter(model),
    version: "v0.30.0",
    cardId: "a2-64g",
    weightPrecision: demo?.recommendedPrecision ?? "bf16",
    tpSize: demo?.recommendedTp ?? 1,
    ppSize: demo?.recommendedPp ?? 1,
    dpSize: demo?.recommendedDp ?? 1,
    enableEp: demo?.recommendedEnableEp ?? false,
    gpuMemoryUtilization: DEFAULT_GPU_MEMORY_UTILIZATION,
    maxModelLen: 32768,
    maxNumBatchedTokens: DEFAULT_MAX_NUM_BATCHED_TOKENS,
    maxNumSeqs: DEFAULT_MAX_NUM_SEQS,
    cudagraphMode: params.get("card") === "310p-24g" ? "NONE" : "PIECEWISE",
  };
}
export function readPlan(model: Model, params: URLSearchParams): Plan {
  const base = params.get("tab") === "calculator" ? legacyBase(model, params) : starter(model);
  const data = parseSide(params);
  const split = params.get("topology") === "pd";
  const s = Object.assign({}, base, data, {
    split,
    instanceCount: integer(params.get(split ? "pCount" : "replicas"), 1, split ? 256 : 100000, 1),
    inflight: integer(params.get("inflight"), 0, 1e9, 0),
  });
  readDeviceTotal(params, s);
  const connector = params.get("connector");
  if (connector === "NixlConnector" || connector === "MooncakeLayerwiseConnector") s.connector = connector;
  if (!s.split && s.autoMaxModelLen) s.maxModelLen = solve(model, s).plans[0]!.inputSummary.maxModelLen;
  const d = decodeParams(params);
  const ds = d.size ? Object.assign({}, base, parseSide(d)) : s;
  if (d.size) readDeviceTotal(d, ds);
  s.decode = { ...asPool(ds), instanceCount: integer(params.get("dCount"), 1, 256, 1) };
  return s;
}

export function readLoad(params: URLSearchParams): Workload {
  const w = { ...defaultLoad };
  for (const k of Object.keys(w) as (keyof Workload)[]) {
    const v = params.get("load." + k);
    if (v === null) continue;
    if (k === "percentile") {
      if (v !== "P50" && v !== "P95") throw Error("时延分位数无效。");
      w[k] = v;
    } else if (k === "isolated") {
      if (v !== "true" && v !== "false") throw Error("副本放置设置无效。");
      w[k] = v === "true";
    } else w[k] = Number(v);
  }
  if (!validWorkload(w)) throw Error("负载参数超出允许范围。");
  return w;
}

export function readModel(params: URLSearchParams): Model {
  if (params.has("customModel")) {
    if (params.has("weightRev")) throw Error("自定义配置不能继承目录权重。");
    const custom = parseCustomModelParam(params);
    if (!custom) throw Error("链接中的自定义模型无效或过长。请重新导入配置。");
    const repo = params.get("repo"),
      revision = params.get("rev");
    // A link can provide the original reference, but does not prove its contents.
    const origin =
      repo && revision && /^[a-f0-9]{40}$/i.test(revision) ? { repo: hubRepo(repo), revision } : {};
    return importConfig(
      custom,
      { kind: params.get("estimate") === "1" ? "estimate" : "local", ...origin },
      params.get("name") ?? parseCalculatorQueryParams(params).cliModelName,
    );
  }
  const id =
    params.get("id") ??
    params.get("preset") ??
    (params.get("tab") === "calculator" ? "qwen3-8b" : DEFAULT_MODEL_ID);
  const model = getCatalogModel(
    id === "qwen"
      ? DEFAULT_MODEL_ID
      : id === "deepseek"
        ? "deepseek-v3.2"
        : id === "glm"
          ? "glm-5-3-flash"
          : id,
  );
  if (!model) throw Error("模型未收录或该配置只在原浏览器可用，请重新选择模型。");
  if (params.has("rev") && params.get("rev") !== model.origin.revision)
    throw Error("目录中的模型提交号已变化。请从原提交重新导入。");
  const weight = params.get("weightRev");
  return weight === null ? model : bindCheckpoint(model, weight);
}

// Keep only the speculative settings used for sizing. Private model paths,
// environment blocks and arbitrary command fields never belong in a link.
function portableSpec(value: CalculatorQueryOverrides["speculativeConfig"]) {
  if (!value) return;
  const entries = Object.entries(value).filter(
    ([k, v]) =>
      (typeof v === "number" &&
        [
          "num_speculative_tokens",
          "draft_tensor_parallel_size",
          "max_model_len",
          "prompt_lookup_max",
          "prompt_lookup_min",
          "speculative_tensor_parallel_size",
        ].includes(k)) ||
      (k === "method" && typeof v === "string" && /^[a-z0-9_-]{1,48}$/i.test(v)) ||
      (k === "disable_padded_drafter_batch" && typeof v === "boolean"),
  );
  if (value.model)
    entries.push([
      "model",
      value.model === "[ngram]" || value.model === "ngram" ? value.model : "DRAFT_MODEL_PATH",
    ]);
  return Object.fromEntries(entries);
}

type Side = CalculatorQueryOverrides &
  Pick<PoolDeployInput, "useV2ModelRunner" | "visibleDevices" | "dynamicEplb" | "totalDeviceGiB">;
function writeSide(data: Side) {
  const params = buildCalculatorQueryParams({
    ...data,
    cliModelName: undefined,
    speculativeConfig: portableSpec(data.speculativeConfig),
  });
  params.delete("tab");
  if (data.totalDeviceGiB !== undefined) {
    if (!data.cardId || !validDeviceTotal(data.cardId, data.totalDeviceGiB))
      throw Error("请核对单逻辑设备可见显存总量。");
    params.set("hbm", String(data.totalDeviceGiB));
  }
  if (data.useV2ModelRunner !== undefined) params.set("v2", data.useV2ModelRunner ? "1" : "0");
  if (data.visibleDevices?.length) params.set("devices", data.visibleDevices.join(","));
  if (data.dynamicEplb) params.set("dynamic", "1");
  if (data.dpLocalSize !== undefined && !params.has("dpLocal")) throw Error("请先修正节点内 DP 数。");
  return params;
}
export function settingsParams(s: Plan, w?: Workload) {
  const params = writeSide(s);
  if (!s.split && s.instanceCount > 1) params.set("replicas", String(s.instanceCount));
  if (s.split) {
    params.set("topology", "pd");
    params.set("pCount", String(s.instanceCount));
    params.set("dCount", String(s.decode.instanceCount));
    params.set("connector", s.connector);
    if (s.inflight) params.set("inflight", String(s.inflight));
    for (const [k, v] of writeSide({ ...s.decode, enforceEager: s.decode.cudagraphMode === "NONE" }))
      params.set("d." + k, v);
  }
  if (w) {
    if (!validWorkload(w)) throw Error("请先修正负载输入。");
    for (const k of Object.keys(defaultLoad) as (keyof Workload)[]) params.set("load." + k, String(w[k]));
  }
  return params;
}

export function planParams(model: Model, s: Plan, w?: Workload) {
  const params = settingsParams(s, w);
  if (catalog.some((m) => m.id === model.id)) params.set("preset", model.id);
  else {
    const clean = serializeCustomModelForShare(model.source.compactConfigJson ?? "");
    if (!clean.ok) throw Error(clean.reason);
    params.set("customModel", clean.compact);
    params.set("name", model.name);
    if (model.origin.kind === "estimate") params.set("estimate", "1");
    if (model.origin.repo) params.set("repo", model.origin.repo);
  }
  if (model.origin.revision) params.set("rev", model.origin.revision);
  if (model.quant?.kind === "modelscope") params.set("weightRev", model.quant.revision);
  return params;
}

export function shareLink(m: Model, s: Plan, w: Workload, view = "topology") {
  if ((m.source.quantPrecisionMap && m.quant?.kind !== "modelscope") || s.draft)
    throw Error("链接无法携带独立量化描述或草稿模型。请导出方案文件。");
  const url = new URL(window.location.href);
  const params = planParams(m, s, w);
  params.set("view", view);
  url.search = "";
  url.hash = "/tools?" + params;
  if (url.href.length > MAX_WORKBENCH_SHARE_URL_CHARS) throw Error("该方案过长，请导出方案文件。");
  return url.href;
}
