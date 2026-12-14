import { fmtCount } from "../../../sim/modelspec/analyze";
import type { Model } from "../../../sim/modelspec/catalog";
import type { SupportMark } from "../../../sim/modelspec/support";
import type { LayerSpec } from "../../../sim/modelspec/types";
import { originLabel } from "./plan";

export interface ModelFamilyInfo {
  readonly id: string;
  readonly name: string;
  readonly tier: 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

export interface AttentionSummary {
  readonly labels: readonly string[];
  readonly text: string;
  readonly searchKeywords: readonly string[];
}

export interface ArchitectureSignature {
  readonly summary: string;
  readonly origin: string;
  readonly attention: AttentionSummary;
  readonly searchKeywords: readonly string[];
}

export interface DirectorySortableRow {
  readonly m: Model;
  readonly directA3: number;
  readonly relatedA3: number;
  readonly hasWeights: boolean;
  readonly supportState: SupportMark;
  readonly isLocalOrEphemeral: boolean;
  readonly catalogIndex: number;
  readonly curatedRank?: number | undefined;
}

export interface DirectoryGroup<T> {
  readonly id: string;
  readonly name: string;
  readonly tier: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly rows: readonly T[];
}

const LOCAL_FAMILY: ModelFamilyInfo = { id: "local", name: "本地导入 / 临时", tier: 1 };
const OTHER_FAMILY: ModelFamilyInfo = { id: "other", name: "其他模型", tier: 7 };

const FAMILY_PREFIX_RULES: readonly { readonly pattern: RegExp; readonly info: ModelFamilyInfo }[] = [
  { pattern: /^qwen(?:[\d._-]|$)/, info: { id: "qwen", name: "Qwen", tier: 2 } },
  { pattern: /^deepseek(?:[\d._-]|$)/, info: { id: "deepseek", name: "DeepSeek", tier: 3 } },
  { pattern: /^(?:chat)?glm(?:[\d._-]|$)/, info: { id: "glm", name: "GLM", tier: 4 } },
  { pattern: /^kimi(?:[\d._-]|$)/, info: { id: "kimi", name: "Kimi", tier: 5 } },
  { pattern: /^minimax(?:[\d._-]|$)/, info: { id: "minimax", name: "MiniMax", tier: 6 } },
  { pattern: /^llama(?:[\d._-]|$)/, info: { id: "llama", name: "Llama", tier: 6 } },
  { pattern: /^(?:mistral|mixtral)(?:[\d._-]|$)/, info: { id: "mistral", name: "Mistral", tier: 6 } },
  { pattern: /^gemma(?:[\d._-]|$)/, info: { id: "gemma", name: "Gemma", tier: 6 } },
  { pattern: /^internlm(?:[\d._-]|$)/, info: { id: "internlm", name: "InternLM", tier: 6 } },
  { pattern: /^phi(?:[\d._-]|$)/, info: { id: "phi", name: "Phi", tier: 6 } },
  { pattern: /^hunyuan(?:[\d._-]|$)/, info: { id: "hunyuan", name: "Hunyuan", tier: 6 } },
  { pattern: /^yi(?:[\d._-]|$)/, info: { id: "yi", name: "Yi", tier: 6 } },
  { pattern: /^(?:open)?pangu(?:[\d._-]|$)/, info: { id: "pangu", name: "Pangu", tier: 6 } },
  { pattern: /^baichuan(?:[\d._-]|$)/, info: { id: "baichuan", name: "Baichuan", tier: 6 } },
  { pattern: /^ernie(?:[\d._-]|$)/, info: { id: "ernie", name: "ERNIE", tier: 6 } },
  { pattern: /^step(?:[\d._-]|$)/, info: { id: "step", name: "Step", tier: 6 } },
  { pattern: /^longcat(?:[\d._-]|$)/, info: { id: "longcat", name: "LongCat", tier: 6 } },
];

const REPO_ORG_ALIASES: Readonly<Record<string, ModelFamilyInfo>> = {
  qwen: { id: "qwen", name: "Qwen", tier: 2 },
  "deepseek-ai": { id: "deepseek", name: "DeepSeek", tier: 3 },
  "zai-org": { id: "glm", name: "GLM", tier: 4 },
  thudm: { id: "glm", name: "GLM", tier: 4 },
  moonshotai: { id: "kimi", name: "Kimi", tier: 5 },
  minimaxai: { id: "minimax", name: "MiniMax", tier: 6 },
  "meta-llama": { id: "llama", name: "Llama", tier: 6 },
  mistralai: { id: "mistral", name: "Mistral", tier: 6 },
  internlm: { id: "internlm", name: "InternLM", tier: 6 },
};

const SUPPORT_RANK: Readonly<Record<SupportMark, number>> = {
  yes: 0,
  experimental: 1,
  unverified: 2,
  unknown: 3,
  no: 4,
  retired: 5,
};

function matchPrefix(token: string): ModelFamilyInfo | undefined {
  if (!token) return undefined;
  for (const rule of FAMILY_PREFIX_RULES) {
    if (rule.pattern.test(token)) return rule.info;
  }
  return undefined;
}

function splitSlug(value: string | undefined): { org: string; leaf: string } {
  const normalized = (value ?? "").trim().toLowerCase();
  const slash = normalized.indexOf("/");
  if (slash === -1) return { org: "", leaf: normalized };
  return { org: normalized.slice(0, slash), leaf: normalized.slice(slash + 1) };
}

export function classifyModelFamily(model: Model, isLocalOrEphemeral = false): ModelFamilyInfo {
  if (isLocalOrEphemeral) return LOCAL_FAMILY;

  const idParts = splitSlug(model.id);
  const repoParts = splitSlug(model.origin.repo);

  return (
    matchPrefix(idParts.leaf) ??
    matchPrefix(repoParts.leaf) ??
    (repoParts.org ? REPO_ORG_ALIASES[repoParts.org] : undefined) ??
    (idParts.org ? REPO_ORG_ALIASES[idParts.org] : undefined) ??
    OTHER_FAMILY
  );
}

export function scanAttentionMechanisms(layers: readonly LayerSpec[]): AttentionSummary {
  let hasGdn = false;
  let hasKda = false;
  let hasMla = false;
  let hasGqa = false;
  let hasMqa = false;
  let hasMha = false;
  let hasSparse = false;
  let hasDsa = false;
  let hasMsa = false;
  let hasQsa = false;

  for (const layer of layers) {
    const a = layer.attention;
    if (a.kind === "linear_kda") {
      if (a.linearVariant === "gdn") hasGdn = true;
      else hasKda = true;
    } else if (a.kind === "mla") {
      hasMla = true;
    } else if (a.kind === "dsa") {
      hasDsa = true;
      hasSparse = true;
      if (a.kvLoraRank !== undefined) {
        hasMla = true;
      } else if (!a.v4 && !a.v41) {
        if (a.numKvHeads === 1 && a.numHeads > 1) hasMqa = true;
        else if (a.numKvHeads < a.numHeads) hasGqa = true;
        else hasMha = true;
      }
    } else if (a.kind === "gqa") {
      hasGqa = true;
    } else if (a.kind === "mqa") {
      hasMqa = true;
    } else if (a.kind === "mha") {
      hasMha = true;
    }

    if (a.msa) {
      hasMsa = true;
      hasSparse = true;
    }
    if (a.qsa) {
      hasQsa = true;
      hasSparse = true;
    }
    if (
      (a.sparseTopK !== undefined && a.sparseTopK > 0) ||
      (a.indexHeadDim !== undefined && a.indexHeadDim > 0) ||
      a.reusedIndexFrom !== undefined
    ) {
      hasSparse = true;
    }
  }

  const labels: string[] = [];
  if (hasGdn) labels.push("GDN");
  if (hasKda) labels.push("KDA");
  if (hasMla) labels.push("MLA");
  if (hasGqa) labels.push("GQA");
  if (hasMqa) labels.push("MQA");
  if (hasMha) labels.push("MHA");
  if (hasSparse) labels.push("Sparse");

  const keywordSet = new Set(labels.map((label) => label.toLowerCase()));
  if (hasDsa) keywordSet.add("dsa");
  if (hasMsa) keywordSet.add("msa");
  if (hasQsa) keywordSet.add("qsa");
  if (hasGdn || hasKda) keywordSet.add("linear");

  return {
    labels,
    text: labels.join(" + "),
    searchKeywords: [...keywordSet],
  };
}

export function hasTrustworthyActiveParams(model: Model): boolean {
  if (!model.moe) return false;
  if (model.origin.kind === "estimate" || model.source.confidence === "skeleton-estimate") return false;
  const active = model.params.active;
  return Number.isFinite(active) && active > 0 && active < model.backbone;
}

export function formatArchitectureSignature(model: Model): ArchitectureSignature {
  const attention = scanAttentionMechanisms(model.spec.layers);
  const parts: string[] = [model.moe ? "MoE" : "Dense"];
  parts.push(
    model.tables > 0
      ? `${fmtCount(model.backbone)} 主干 + ${fmtCount(model.tables)} Engram`
      : `${fmtCount(model.backbone)} 主干`,
  );
  if (hasTrustworthyActiveParams(model)) {
    parts.push(`${fmtCount(model.params.active)} 激活`);
  }
  if (attention.text) {
    parts.push(attention.text);
  }
  parts.push(`${model.spec.numLayers} 层`);

  const origin = `${originLabel[model.origin.kind]}${model.origin.revision ? ` · ${model.origin.revision.slice(0, 8)}` : ""}`;
  const searchKeywords = [
    model.moe ? "moe" : "dense",
    ...attention.searchKeywords,
    ...(model.tables > 0 ? ["engram"] : []),
  ];

  return {
    summary: parts.join(" · "),
    origin,
    attention,
    searchKeywords,
  };
}

export function parseSearchTerms(query: string): string[] {
  const trimmed = query.trim();
  return trimmed.length > 0 ? trimmed.toLowerCase().split(/\s+/) : [];
}

export function isDirectoryFiltering(query: string, filters: readonly string[]): boolean {
  return query.trim().length > 0 || filters.length > 0;
}

function compareRowsInFamily(a: DirectorySortableRow, b: DirectorySortableRow): number {
  const a3TierA = a.directA3 > 0 ? 0 : a.relatedA3 > 0 ? 1 : 2;
  const a3TierB = b.directA3 > 0 ? 0 : b.relatedA3 > 0 ? 1 : 2;
  const rankA = a.curatedRank ?? Number.POSITIVE_INFINITY;
  const rankB = b.curatedRank ?? Number.POSITIVE_INFINITY;
  return (
    SUPPORT_RANK[a.supportState] - SUPPORT_RANK[b.supportState] ||
    rankA - rankB ||
    Number(b.hasWeights) - Number(a.hasWeights) ||
    a3TierA - a3TierB ||
    a.catalogIndex - b.catalogIndex
  );
}

export function groupAndSortDirectoryRows<T extends DirectorySortableRow>(
  rows: readonly T[],
): DirectoryGroup<T>[] {
  const buckets = new Map<string, { info: ModelFamilyInfo; firstAppearance: number; rows: T[] }>();

  for (const row of rows) {
    const info = classifyModelFamily(row.m, row.isLocalOrEphemeral);
    const existing = buckets.get(info.id);
    if (existing) {
      existing.rows.push(row);
      if (row.catalogIndex < existing.firstAppearance) {
        existing.firstAppearance = row.catalogIndex;
      }
    } else {
      buckets.set(info.id, { info, firstAppearance: row.catalogIndex, rows: [row] });
    }
  }

  return [...buckets.values()]
    .sort((a, b) => a.info.tier - b.info.tier || a.firstAppearance - b.firstAppearance)
    .map(({ info, rows: familyRows }) => ({
      id: info.id,
      name: info.name,
      tier: info.tier,
      rows: [...familyRows].sort(compareRowsInFamily),
    }));
}
