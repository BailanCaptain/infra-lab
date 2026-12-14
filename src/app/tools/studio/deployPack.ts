import { getCatalogModel, type Model } from "../../../sim/modelspec/catalog";
import { validDeviceTotal } from "../../../sim/modelspec/deployCards";
import type { PoolDeployInput } from "../../../sim/modelspec/pdDeployCalculator";
import { buildCalculatorQueryParams, type CalculatorQueryOverrides } from "../workbenchHandoff";
import type { Plan } from "./plan";
import { defaultLoad, validWorkload, type Workload } from "./workload";

export interface Configuration {
  m: Model;
  s: Plan;
  w: Workload;
}

export const fileLimit = 40 * 1024 * 1024;
export const ARCHIVE_FORMAT = "infra-lab/ascend-plan@1";

const exceedsByteLimit = (text: string, bytes: number) =>
  text.length > bytes || (text.length * 3 > bytes && new Blob([text]).size > bytes);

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

export function writePlanSettingsParams(s: Plan, w?: Workload): URLSearchParams {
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

export function packDeployConfig({ m, s, w }: Configuration, title: string): string {
  const preset = getCatalogModel(m.id);
  if (!preset && !m.source.compactConfigJson) throw Error("请先提供可复算的模型配置。");
  const params = writePlanSettingsParams(s, w);
  const record = {
    format: ARCHIVE_FORMAT,
    title: title.trim().slice(0, 100) || m.name,
    model: {
      id: preset?.id,
      estimated: m.origin.kind === "estimate" || undefined,
      name: m.name,
      repo: m.origin.repo,
      revision: m.origin.revision,
      config: preset ? undefined : JSON.parse(m.source.compactConfigJson!),
    },
    weights:
      m.quant?.kind === "modelscope"
        ? m.quant
        : m.quant
          ? { modules: JSON.parse(m.quant.modules), repo: m.quant.repo, revision: m.quant.revision }
          : undefined,
    draft: s.draft ? JSON.parse(s.draft.compactConfigJson) : undefined,
    settings: Object.fromEntries(params),
  };
  const output = JSON.stringify(record, null, 2);
  if (exceedsByteLimit(output, fileLimit)) throw Error("方案文件超过 40 MiB。");
  return output;
}
