import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { catalog, describeModel, getCatalogModel, type Model } from "../../../sim/modelspec/catalog";
import { ARCHIVE_CATALOG_MODEL_IDS, PRIMARY_CATALOG_MODEL_IDS } from "../../../sim/modelspec/catalogTier";
import { resolveModelFromQuickSkeleton } from "../../../sim/modelspec/modelResolution";
import { checkpoints } from "../../../sim/modelspec/modelslim";
import { ascendSupport } from "../../../sim/modelspec/support";
import { modelEvidence } from "../../../sim/pareto/a3/evidence";
import { ModelDirectory } from "./ModelDirectory";
import {
  classifyModelFamily,
  type DirectorySortableRow,
  formatArchitectureSignature,
  groupAndSortDirectoryRows,
  isDirectoryFiltering,
  parseSearchTerms,
  scanAttentionMechanisms,
} from "./modelCatalogGrouping";
import { starter } from "./plan";

function requireModel(id: string): Model {
  const found = getCatalogModel(id);
  expect(found, `missing catalog model ${id}`).toBeDefined();
  return found!;
}

function makeRow(m: Model, overrides: Partial<Omit<DirectorySortableRow, "m">> = {}): DirectorySortableRow {
  return {
    m,
    directA3: 0,
    relatedA3: 0,
    hasWeights: false,
    supportState: "unknown",
    isLocalOrEphemeral: false,
    catalogIndex: 0,
    ...overrides,
  };
}

describe("classifyModelFamily — 7-tier deterministic hierarchy", () => {
  it("classifies all 7 tiers including local override, DeepSeek distill, Tier 6 appearance order, and Tier 7 fallback", () => {
    const qwen = requireModel("qwen3.5-397b-a17b");
    const deepseek = requireModel("deepseek-v3-mla");
    const deepseekDistill: Model = {
      ...requireModel("qwen3-32b"),
      id: "deepseek-r1-distill-qwen-32b",
      name: "DeepSeek-R1-Distill-Qwen-32B",
      origin: { kind: "snapshot", repo: "deepseek-ai/DeepSeek-R1-Distill-Qwen-32B" },
      spec: { ...requireModel("qwen3-32b").spec, modelType: "qwen2" },
    };
    const glm = requireModel("glm-5.2");
    const kimi = requireModel("kimi-k3");
    const minimax = requireModel("minimax-m3");
    const llama: Model = {
      ...requireModel("qwen3-8b"),
      id: "llama3.1-70b",
      name: "Llama-3.1-70B",
      origin: { kind: "example", repo: "meta-llama/Llama-3.1-70B-Instruct" },
      spec: { ...requireModel("qwen3-8b").spec, modelType: "llama" },
    };
    const engramDemo = requireModel("engram-conditional");
    const csaDemo = requireModel("csa2-sparse-mla");
    const hybridDemo = requireModel("hybrid-kda-gqa");

    // Tier 1: imported / ephemeral always overrides even when id/repo says Qwen
    expect(classifyModelFamily(qwen, true)).toEqual({
      id: "local",
      name: "本地导入 / 临时",
      tier: 1,
    });

    // Tiers 2-5
    expect(classifyModelFamily(qwen)).toEqual({ id: "qwen", name: "Qwen", tier: 2 });
    expect(classifyModelFamily(deepseek)).toEqual({ id: "deepseek", name: "DeepSeek", tier: 3 });
    // DeepSeek-R1-Distill-Qwen-32B has modelType="qwen2" but belongs to DeepSeek product family
    expect(deepseekDistill.spec.modelType).toBe("qwen2");
    expect(classifyModelFamily(deepseekDistill)).toEqual({ id: "deepseek", name: "DeepSeek", tier: 3 });
    expect(classifyModelFamily(glm)).toEqual({ id: "glm", name: "GLM", tier: 4 });
    expect(classifyModelFamily(kimi)).toEqual({ id: "kimi", name: "Kimi", tier: 5 });

    // Tier 6 recognized families
    expect(classifyModelFamily(minimax)).toEqual({ id: "minimax", name: "MiniMax", tier: 6 });
    expect(classifyModelFamily(llama)).toEqual({ id: "llama", name: "Llama", tier: 6 });

    // Tier 7: synthetic example demos are not merged into product families via modelType alone
    expect(classifyModelFamily(engramDemo)).toEqual({ id: "other", name: "其他模型", tier: 7 });
    expect(classifyModelFamily(csaDemo)).toEqual({ id: "other", name: "其他模型", tier: 7 });
    expect(classifyModelFamily(hybridDemo)).toEqual({ id: "other", name: "其他模型", tier: 7 });

    // Repo org alias fallback (e.g. moonshotai/* -> Kimi)
    const orgAlias: Model = {
      ...kimi,
      id: "moonlight-16b",
      origin: { kind: "snapshot", repo: "moonshotai/Moonlight-16B-A3B" },
    };
    expect(classifyModelFamily(orgAlias)).toEqual({ id: "kimi", name: "Kimi", tier: 5 });

    // Unrecognized model with qwen2 modelType stays in Tier 7
    const unknownQwenType: Model = {
      ...deepseekDistill,
      id: "acme-7b",
      origin: { kind: "snapshot", repo: "acme/acme-7b" },
    };
    expect(classifyModelFamily(unknownQwenType)).toEqual({ id: "other", name: "其他模型", tier: 7 });
  });

  it("orders catalog families across all 7 tiers and preserves Tier 6 original appearance order", () => {
    const localModel = { ...requireModel("qwen3-8b"), id: "local-custom" };
    const syntheticLlama: Model = {
      ...requireModel("qwen3-8b"),
      id: "llama-custom-70b",
      name: "Llama-3.1-70B",
      origin: { kind: "local", repo: "meta-llama/Llama-3.1-70B-Instruct" },
      spec: { ...requireModel("qwen3-8b").spec, modelType: "llama" },
    };
    const rows: DirectorySortableRow[] = [
      makeRow(localModel, { isLocalOrEphemeral: true, catalogIndex: 0 }),
      ...catalog.map((m, i) => makeRow(m, { catalogIndex: i + 1 })),
      makeRow(syntheticLlama, { catalogIndex: catalog.length + 1 }),
    ];
    const groups = groupAndSortDirectoryRows(rows);
    expect(groups.map((g) => g.name)).toEqual([
      "本地导入 / 临时",
      "Qwen",
      "DeepSeek",
      "GLM",
      "Kimi",
      "MiniMax",
      "Llama",
      "其他模型",
    ]);
    expect(groups.reduce((sum, g) => sum + g.rows.length, 0)).toBe(rows.length);
  });
});

describe("groupAndSortDirectoryRows — in-family priority ordering", () => {
  it("sorts by matrix support > weights > direct A3 > related A3 > original catalog index", () => {
    const a = requireModel("qwen3-0.6b");
    const b = requireModel("qwen3-4b");
    const c = requireModel("qwen3-8b");
    const d = requireModel("qwen3-14b");
    const e = requireModel("qwen3-32b");
    const f = requireModel("qwen3-30b-a3b");
    const g = requireModel("qwen3-235b-a22b");

    const rows: DirectorySortableRow[] = [
      makeRow(g, { catalogIndex: 0, directA3: 10, hasWeights: true, supportState: "retired" }),
      makeRow(f, { catalogIndex: 1, directA3: 8, supportState: "unknown" }),
      makeRow(e, { catalogIndex: 2, hasWeights: true, supportState: "experimental" }),
      makeRow(d, { catalogIndex: 3, supportState: "yes" }),
      makeRow(c, { catalogIndex: 4, relatedA3: 5, supportState: "yes" }),
      makeRow(b, { catalogIndex: 5, directA3: 1, supportState: "yes" }),
      makeRow(a, { catalogIndex: 6, directA3: 2, hasWeights: true, supportState: "yes" }),
    ];

    const [qwenGroup] = groupAndSortDirectoryRows(rows);
    expect(qwenGroup!.rows.map((r) => r.m.id)).toEqual([
      a.id, // yes + weights + direct A3
      b.id, // yes + direct A3
      c.id, // yes + related A3
      d.id, // yes + no A3
      e.id, // experimental + weights
      f.id, // unknown + direct A3
      g.id, // retired + weights + direct A3
    ]);
  });
});

describe("search & filter flat fallback and query.trim().length > 0 fix", () => {
  it("treats empty and whitespace-only queries as browsing mode", () => {
    expect(parseSearchTerms("")).toEqual([]);
    expect(parseSearchTerms("   \t\n  ")).toEqual([]);
    expect(parseSearchTerms("  GLM   W8A8C8 ")).toEqual(["glm", "w8a8c8"]);
    expect(isDirectoryFiltering("", [])).toBe(false);
    expect(isDirectoryFiltering("   ", [])).toBe(false);
    expect(isDirectoryFiltering("glm", [])).toBe(true);
    expect(isDirectoryFiltering("", ["a3"])).toBe(true);
  });

  it("preserves flat catalog order for 'glm w8a8c8' + A3 + weights E2E contract", () => {
    const plan = starter(requireModel("qwen3.5-397b-a17b"));
    const terms = parseSearchTerms("glm w8a8c8");
    const matched = catalog
      .map((m) => {
        const proof = modelEvidence(m);
        const weights = checkpoints(m).filter((e) => !e.duplicateKeys?.length);
        const precisions = [...new Set(weights.map((e) => e.label))];
        const detail = proof.a3.points
          ? `A3 · ${proof.a3.points} 条`
          : proof.a3.related
            ? "A3 相关版本"
            : "—";
        const arch = formatArchitectureSignature(m);
        const index = [
          m.id,
          m.name,
          m.origin.repo,
          m.origin.revision,
          m.spec.modelType,
          ...arch.searchKeywords,
          detail,
          ...precisions,
          ...weights.flatMap((e) => [e.repo, e.revision]),
        ]
          .join(" ")
          .toLowerCase();
        const hasA3 = proof.a3.points > 0 || proof.a3.related > 0;
        const info = ascendSupport(m, plan.version, plan, false);
        return { m, precisions, detail, index, hasA3, hasWeights: weights.length > 0, info };
      })
      .filter((row) => terms.every((t) => row.index.includes(t)) && row.hasA3 && row.hasWeights);

    expect(matched).toHaveLength(2);
    expect(matched[0]!.precisions.join(" / ")).toBe("W8A8 / W8A8C8");
    expect(matched[0]!.detail).toBe("A3 · 40 条");
  });
});

describe("formatArchitectureSignature — truthful layer-scanned metadata", () => {
  it("distinguishes Dense/MoE, GDN/KDA, GQA/MLA/MHA, Engram, and real Sparse without name regex", () => {
    const dense = formatArchitectureSignature(requireModel("qwen3-32b"));
    expect(dense.summary).toBe("Dense · 32.76B 主干 · GQA · 64 层");
    expect(dense.summary).not.toContain("激活");
    expect(dense.searchKeywords).toContain("gqa");

    const gdnMoe = formatArchitectureSignature(requireModel("qwen3.5-397b-a17b"));
    expect(gdnMoe.summary).toBe("MoE · 396.35B 主干 · 17.35B 激活 · GDN + GQA · 60 层");
    expect(gdnMoe.searchKeywords).toEqual(expect.arrayContaining(["moe", "gdn", "gqa"]));
    expect(gdnMoe.searchKeywords).not.toContain("kda");
    expect(gdnMoe.searchKeywords).not.toContain("sparse");

    // Pure MLA must NOT be tagged Sparse
    const pureMla = formatArchitectureSignature(requireModel("deepseek-v3-mla"));
    expect(pureMla.summary).toBe("MoE · 671.03B 主干 · 37.55B 激活 · MLA · 61 层");
    expect(pureMla.summary).not.toContain("Sparse");
    expect(pureMla.searchKeywords).toContain("mla");
    expect(pureMla.searchKeywords).not.toContain("sparse");

    // KDA + MLA (no sparse indexer) vs KDA + MLA + Sparse (real DSA indexer)
    const kimiK3 = formatArchitectureSignature(requireModel("kimi-k3"));
    expect(kimiK3.summary).toContain("KDA + MLA");
    expect(kimiK3.summary).not.toContain("GDN");
    expect(kimiK3.summary).not.toContain("Sparse");
    expect(kimiK3.searchKeywords).toEqual(expect.arrayContaining(["kda", "mla"]));

    const kimiK31 = formatArchitectureSignature(requireModel("kimi-k3.1-pro"));
    expect(kimiK31.summary).toContain("KDA + MLA + Sparse");
    expect(kimiK31.searchKeywords).toEqual(expect.arrayContaining(["kda", "mla", "sparse", "dsa"]));

    // Real DSA with MLA (GLM-5.1) and Engram + Sparse (DeepSeek-V4.1-Flash, Qwen4)
    const glm51 = formatArchitectureSignature(requireModel("glm-5.1"));
    expect(glm51.summary).toContain("MLA + Sparse");

    const v41 = formatArchitectureSignature(requireModel("deepseek-v4-1-flash"));
    expect(v41.summary).toBe("MoE · 551.88B 主干 + 196.61B Engram · 16.79B 激活 · Sparse · 40 层");
    expect(v41.searchKeywords).toEqual(expect.arrayContaining(["engram", "sparse", "dsa"]));

    const qwen4 = formatArchitectureSignature(requireModel("qwen4-35b-a3b"));
    expect(qwen4.summary).toContain("Engram");
    expect(qwen4.summary).toContain("GDN + GQA + Sparse");

    // Synthetic MHA layer scanning
    const mhaLayers = requireModel("qwen3-8b").spec.layers.map((l) => ({
      ...l,
      attention: { ...l.attention, kind: "mha" as const, numKvHeads: l.attention.numHeads },
    }));
    expect(scanAttentionMechanisms(mhaLayers).text).toBe("MHA");

    // Never regex-parse "A17B" from name: skeleton-estimate omits active; renamed real MoE uses computed active
    const skeletonSource = resolveModelFromQuickSkeleton({
      displayName: "Synthetic-200B-A17B",
      totalParamsB: 200,
      numLayers: 40,
      hiddenSize: 4096,
      numAttentionHeads: 32,
      numKvHeads: 8,
      archKind: "moe",
      numExperts: 64,
      numExpertsPerTok: 8,
    });
    const skeletonModel = describeModel("synthetic-200b-a17b", skeletonSource, { kind: "estimate" }, {});
    const skeletonSig = formatArchitectureSignature(skeletonModel);
    expect(skeletonSig.summary).not.toContain("激活");
    expect(skeletonSig.summary).not.toContain("17B");
    expect(skeletonSig.origin).toBe("骨架估算");

    const renamedReal: Model = { ...requireModel("qwen3-30b-a3b"), name: "Mystery-30B-A99B" };
    const renamedSig = formatArchitectureSignature(renamedReal);
    expect(renamedSig.summary).toContain("3.35B 激活");
    expect(renamedSig.summary).not.toContain("99B");
  });
});

describe("ModelDirectory — browsing mode DOM contract", () => {
  it("renders direct-child family headings and buttons inside .st-options with exact 3 filter pills", () => {
    const current = requireModel("qwen3.5-397b-a17b");
    const localImported: Model = {
      ...requireModel("qwen3-8b"),
      id: "local-imported-qwen",
      name: "Local-Qwen-Custom",
      origin: { kind: "local" },
    };
    const html = renderToStaticMarkup(
      createElement(ModelDirectory, {
        current,
        imported: [localImported],
        plan: starter(current),
        pool: 0,
        onSelect: () => {},
      }),
    );

    // Exact 3 filter pills
    expect(html).toContain("A3 实测");
    expect(html).toContain("可选量化权重");
    expect(html).toContain("版本矩阵已收录");
    expect((html.match(/aria-pressed="false"/g) ?? []).length).toBe(3);

    // Direct-child family headings inside .st-options without wrapper sections/divs
    const optionsStart = html.indexOf('<div class="st-options">');
    expect(optionsStart).toBeGreaterThan(-1);
    const archiveBarStart = html.indexOf('<div class="st-archive-bar">');
    expect(archiveBarStart).toBeGreaterThan(optionsStart);
    const optionsHtml = html.slice(optionsStart, archiveBarStart);
    expect(optionsHtml).toContain(
      '<h3 class="st-family-heading"><span>本地导入 / 临时</span><small>1 个模型</small></h3>',
    );
    expect(optionsHtml).toContain('<h3 class="st-family-heading"><span>Qwen</span>');
    expect(optionsHtml).toContain('<h3 class="st-family-heading"><span>DeepSeek</span>');
    expect(optionsHtml).toContain('<h3 class="st-family-heading"><span>GLM</span>');
    expect(optionsHtml).toContain('<h3 class="st-family-heading"><span>Kimi</span>');
    expect(optionsHtml).toContain('<h3 class="st-family-heading"><span>MiniMax</span>');
    expect(optionsHtml).not.toContain('<h3 class="st-family-heading"><span>Llama</span>');
    expect(optionsHtml).not.toContain('<h3 class="st-family-heading"><span>其他模型</span>');
    expect(optionsHtml).not.toContain("<section");

    // Curated primary catalog (23) + 1 local imported model shown by default
    expect((optionsHtml.match(/<button type="button"/g) ?? []).length).toBe(
      PRIMARY_CATALOG_MODEL_IDS.length + 1,
    );
    expect(html).toContain(`显示历史归档与边缘小规格 (${ARCHIVE_CATALOG_MODEL_IDS.length})`);

    // DeepSeek family leads with DeepSeek-V4.1-Flash-1017 as #1 active flagship
    const deepseekStart = optionsHtml.indexOf('<h3 class="st-family-heading"><span>DeepSeek</span>');
    const glmStart = optionsHtml.indexOf('<h3 class="st-family-heading"><span>GLM</span>');
    expect(deepseekStart).toBeGreaterThan(-1);
    expect(glmStart).toBeGreaterThan(deepseekStart);
    const deepseekSection = optionsHtml.slice(deepseekStart, glmStart);
    const dsV41Pos = deepseekSection.indexOf("DeepSeek-V4.1-Flash-1017");
    const dsV4FlashPos = deepseekSection.indexOf("DeepSeek-V4-Flash-0731");
    const dsV4ProPos = deepseekSection.indexOf("DeepSeek-V4-Pro-0813");
    expect(dsV41Pos).toBeGreaterThan(-1);
    expect(dsV4FlashPos).toBeGreaterThan(dsV41Pos);
    expect(dsV4ProPos).toBeGreaterThan(dsV4FlashPos);
    expect(deepseekSection).toContain('data-mark="yes"');
  });

  it("retains an active archive or hidden model in the directory without crashing when opened via deep link", () => {
    const activeArchive = requireModel("qwen3-0.6b");
    const html = renderToStaticMarkup(
      createElement(ModelDirectory, {
        current: activeArchive,
        imported: [],
        plan: starter(activeArchive),
        pool: 0,
        onSelect: () => {},
      }),
    );
    const optionsStart = html.indexOf('<div class="st-options">');
    const archiveBarStart = html.indexOf('<div class="st-archive-bar">');
    const optionsHtml = html.slice(optionsStart, archiveBarStart);
    expect(optionsHtml).toContain("Qwen3-0.6B");
    expect((optionsHtml.match(/<button type="button"/g) ?? []).length).toBe(
      PRIMARY_CATALOG_MODEL_IDS.length + 1,
    );
  });
});
