import { getCatalogModel, type Model } from "../../../sim/modelspec/catalog";
import { parseDraftModelConfigJson } from "../../../sim/modelspec/modelResolution";
import { bindCheckpoint } from "../../../sim/modelspec/modelslim";
import { compactModelConfig } from "../workbenchHandoff";
import { hubRepo, importConfig, tooLarge, withQuant } from "./importModel";
import type { Workload } from "./performance";
import { asPool, type Plan, solve } from "./plan";
import { readLoad, readPlan, settingsParams } from "./route";

export interface Configuration {
  m: Model;
  s: Plan;
  w: Workload;
}
export const fileLimit = 40 * 1024 * 1024;
const format = "infra-lab/ascend-plan@1";
export function readDraft(raw: string) {
  const clean = compactModelConfig(raw, 1024 * 1024);
  if (!clean.ok) throw Error(clean.reason);
  const parsed = parseDraftModelConfigJson(clean.compact);
  if (!parsed.ok) throw Error(parsed.error);
  return parsed.draft;
}
export function pack({ m, s, w }: Configuration, title: string) {
  const preset = getCatalogModel(m.id);
  if (!preset && !m.source.compactConfigJson) throw Error("请先提供可复算的模型配置。");
  const params = settingsParams(s, w);
  const record = {
    format,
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
  if (tooLarge(output, fileLimit)) throw Error("方案文件超过 40 MiB。");
  return output;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function str(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}
function restoreModel(raw: unknown): Model {
  if (!object(raw)) throw Error("缺少模型配置。");
  const preset = getCatalogModel(str(raw.id));
  const repo = str(raw.repo),
    revision = str(raw.revision);
  if (preset) {
    if ((preset.origin.repo ?? "") !== repo || raw.config !== undefined)
      throw Error("模型标识和来源不一致，无法确认方案所用的配置。");
    if ((preset.origin.revision ?? "") !== revision)
      throw Error("模型配置已更新，保存的提交号与当前目录不一致。");
    return preset;
  }
  if (!object(raw.config)) throw Error("本机目录缺少对应模型，文件也未包含 config.json。");
  if ((repo || revision) && (!repo || !/^[a-f0-9]{40}$/i.test(revision))) throw Error("模型来源不完整。");
  return importConfig(
    JSON.stringify(raw.config),
    {
      kind: raw.estimated === true ? "estimate" : "local",
      ...(repo ? { repo: hubRepo(repo), revision } : {}),
    },
    str(raw.name),
  );
}
export function unpack(json: string): Configuration & { title: string } {
  if (tooLarge(json, fileLimit)) throw Error("方案文件超过 40 MiB。");
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    throw Error("方案 JSON 无法解析。");
  }
  if (!object(doc) || doc.format !== format || !object(doc.settings))
    throw Error("不是支持的推理工作台方案文件。");
  let m = restoreModel(doc.model);
  if (doc.weights !== undefined) {
    if (!object(doc.weights)) throw Error("缺少 ModelSlim 模块描述。");
    if (doc.weights.kind === "modelscope") {
      m = bindCheckpoint(m, str(doc.weights.revision));
      if (
        m.quant?.kind !== "modelscope" ||
        m.quant.repo !== doc.weights.repo ||
        m.quant.descriptionSha256 !== doc.weights.descriptionSha256 ||
        doc.weights.modules !== undefined
      )
        throw Error("公开权重的仓库或摘要与本机核验记录不一致。");
    } else {
      if (!object(doc.weights.modules) || doc.weights.kind !== undefined)
        throw Error("缺少 ModelSlim 模块描述。");
      m = withQuant(m, JSON.stringify(doc.weights.modules), str(doc.weights.repo), str(doc.weights.revision));
    }
  }
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(doc.settings)) {
    if (typeof v !== "string") throw Error("方案设置值无效。");
    params.set(k, v);
  }
  const w = readLoad(params);
  const s = readPlan(m, params);
  const saved = settingsParams(s, w);
  if (saved.size !== params.size || [...saved].some(([k, v]) => params.get(k) !== v))
    throw Error("方案设置缺失、超界或无法完整恢复，请重新导出。");
  if (doc.draft !== undefined) {
    s.draft = readDraft(JSON.stringify(doc.draft));
    if (!s.split && s.autoMaxModelLen) {
      s.maxModelLen = solve(m, s).plans[0]!.inputSummary.maxModelLen;
      s.decode = { ...asPool(s), instanceCount: s.decode.instanceCount };
    }
  }
  return { m, s, w, title: str(doc.title).slice(0, 100) || m.name };
}
