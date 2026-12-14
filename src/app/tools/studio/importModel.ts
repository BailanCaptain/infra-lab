import { type ConfigOrigin, catalog, describeModel, type Model } from "../../../sim/modelspec/catalog";
import {
  compactQuantDescription,
  parseQuantModelDescription,
  resolveModelFromHfConfigJson,
} from "../../../sim/modelspec/modelResolution";
import { parseHfConfig } from "../../../sim/modelspec/parseHfConfig";
import { compactModelConfig } from "../workbenchHandoff";

const CONFIG_BYTES = 1024 * 1024;
const QUANT_BYTES = 32 * CONFIG_BYTES;
const revisionPattern = /^[a-f0-9]{40}$/i;
const repoPattern = /^[\w-][\w.-]{0,95}\/[\w-][\w.-]{0,95}$/;

// File.size and the streaming reader count bytes, unlike String.length.
export const tooLarge = (text: string, bytes: number) =>
  text.length > bytes || (text.length * 3 > bytes && new Blob([text]).size > bytes);

export function hubRepo(input: string) {
  const repo = input
    .trim()
    .replace(/^https:\/\/huggingface\.co\//, "")
    .replace(/\/$/, "");
  if (!repoPattern.test(repo) || repo.includes(".."))
    throw new Error("请输入公开仓库的组织名/模型名，或完整的 Hugging Face 仓库地址。");
  return repo;
}

export async function readJsonFile(file: File, quant = false) {
  if (file.size > (quant ? QUANT_BYTES : CONFIG_BYTES))
    throw new Error(quant ? "量化描述不能超过 32 MiB。" : "config.json 不能超过 1 MiB。");
  return file.text();
}

// Only fetch a named public config. No model code, HTTP credentials or weights.
export async function fetchHubConfig(input: string, revision: string, signal: AbortSignal) {
  const repo = hubRepo(input);
  const ref = revision.trim() || "main";
  if (ref.length > 128 || ref.includes("..") || ref.split("/").some((part) => !/^[\w-][\w.-]*$/.test(part)))
    throw new Error("请填写分支、标签或完整提交号。");
  const response = await fetch(
    `https://huggingface.co/${repo}/resolve/${encodeURIComponent(ref)}/config.json`,
    {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
    },
  );
  if (!response.ok || !response.body)
    throw new Error(`读取 config.json 失败（HTTP ${response.status}）。可改为本地导入。`);
  const sha = (response.headers.get("X-Repo-Commit") ?? ref).toLowerCase();
  if (!revisionPattern.test(sha) || (revisionPattern.test(ref) && ref.toLowerCase() !== sha.toLowerCase()))
    throw new Error("未能核对配置提交号，请用完整的 40 位提交号重试。");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let json = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > CONFIG_BYTES) {
        await reader.cancel();
        throw new Error("config.json 不能超过 1 MiB。");
      }
      json += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return { json: json + decoder.decode(), origin: { kind: "hub", repo, revision: sha } as const };
}

export function withoutQuant(model: Model): Model {
  const { quant: _quant, source, ...rest } = model;
  const { quantHint: _hint, quantPrecisionMap: _map, ...base } = source;
  return { ...rest, source: base };
}

export function withQuant(model: Model, text: string, repo = "", revision = ""): Model {
  if (!text.trim()) return model;
  if (tooLarge(text, QUANT_BYTES)) throw new Error("量化描述不能超过 32 MiB。");
  const modules = compactQuantDescription(text);
  const hint = parseQuantModelDescription(modules, model.spec.numLayers);
  const map = hint?.precisionMap;
  if (!hint || !map?.mappedModuleCount)
    throw new Error("未检测到 ModelSlim 模块精度，请检查 quant_model_description.json。");
  if (Object.keys(map.layers).some((k) => Number(k) >= model.spec.numLayers + model.spec.numMtpLayers))
    throw new Error("量化描述的层号超出当前模型，请核对权重版本。");
  for (const layer of model.spec.layers) {
    const layout = map.layers[layer.index]?.expertLayout;
    if (!layout) continue;
    if (layout.conflict) throw Error("第 " + layer.index + " 层存在重复或冲突的专家投影。");
    if (layer.mlp.kind !== "moe" || layout.span > layer.mlp.numExperts)
      throw Error("第 " + layer.index + " 层的专家编号超出模型范围。");
  }
  if ((repo || revision) && (!repo || !revisionPattern.test(revision)))
    throw Error("请同时填写量化权重仓库和 40 位提交号，或同时留空。");
  const quant = repo ? { modules, repo: hubRepo(repo), revision } : { modules };
  return { ...model, quant, source: { ...model.source, quantHint: hint, quantPrecisionMap: map } };
}

function structure(spec: Model["spec"]) {
  // Both objects come from parseHfConfig. Exclude only presentation metadata.
  const { id: _id, name: _name, source: _source, unrecognized: _unknown, ...rest } = spec;
  return JSON.stringify(rest);
}

export function importConfig(
  json: string,
  origin: ConfigOrigin = { kind: "local" },
  name = "",
  quant = "",
): Model {
  if (tooLarge(json, CONFIG_BYTES)) throw new Error("config.json 不能超过 1 MiB。");
  const clean = compactModelConfig(json, CONFIG_BYTES);
  if (!clean.ok) throw new Error(clean.reason);
  const raw = JSON.parse(clean.compact);
  const displayName =
    name.trim().slice(0, 96) ||
    origin.repo?.split("/")[1] ||
    String(raw.text_config?.model_type ?? raw.model_type ?? "config.json").slice(0, 96);
  // Keep the names of unsupported input fields for local review. Only the
  // structural allowlist is written into the portable representation.
  const original = parseHfConfig(JSON.parse(json));
  // Only a public Hub fetch with a pinned commit can restore a catalog
  // identity. Archives and share links carry unverified user declarations.
  if (origin.kind === "hub" && origin.repo && origin.revision) {
    const match = catalog.find(
      (item) => item.origin.repo === origin.repo && item.origin.revision === origin.revision,
    );
    if (match && structure(match.spec) === structure(original)) return withQuant({ ...match, origin }, quant);
  }
  const parsed = resolveModelFromHfConfigJson(clean.compact, {
    displayName,
    cliModelHint: origin.repo ?? "MODEL_PATH",
  });
  if (!parsed.ok) throw new Error(parsed.error);
  const unknown = original.unrecognized.filter((k) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,99}$/.test(k));
  parsed.resolved.spec = { ...parsed.resolved.spec, unrecognized: unknown };
  const model = describeModel(
    origin.repo ? `hub:${origin.repo}@${origin.revision}` : "local",
    parsed.resolved,
    origin,
    raw,
  );
  return withQuant(model, quant);
}
