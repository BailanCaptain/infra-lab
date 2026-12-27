import { describe, expect, it } from "vitest";
import { PRIMARY_READING_STOP_IDS } from "./reading-paths";
import registryJson from "./registry.json";
import { registrySchema, TOC_PART_IDS } from "./schema";
import {
  ACTS,
  buildToc,
  CURATED_PAGE_IDS,
  groupTocByAct,
  hasCuratedTocPlacement,
  isRforkTopicPage,
  pageTrack,
  partNumeral,
  type TocPage,
} from "./toc";

const registry = registrySchema.parse(registryJson);

const page = (id: string, type = "concept", chapters: string[] = [], order = 500): TocPage => ({
  id,
  title: id,
  type,
  chapters,
  order,
});
const locations = (pages: TocPage[]) =>
  buildToc(pages).flatMap((part) =>
    part.sections.flatMap((section) =>
      section.pages.map((p) => ({
        id: p.id,
        part: part.id,
        section: section.title,
        track: section.track,
      })),
    ),
  );

describe("buildToc · 四幕 13 章零倒挂知识主题目录", () => {
  it("将 mla / sparse-attention / linear-attention 后移至 inference 的 kv-cache 之后，消除前置倒挂", () => {
    const rows = locations([
      page("tensor-parallel"),
      page("collective-communication"),
      page("mla"),
      page("sparse-attention"),
      page("linear-attention"),
      page("kv-cache"),
      page("attention-qkv"),
    ]);
    expect(rows.filter((p) => p.part === "models").map((p) => p.id)).toEqual(["attention-qkv"]);
    expect(rows.filter((p) => p.part === "inference").map((p) => p.id)).toEqual([
      "kv-cache",
      "mla",
      "sparse-attention",
      "linear-attention",
    ]);
    expect(rows.filter((p) => p.part === "distributed").map((p) => p.id)).toEqual([
      "collective-communication",
      "tensor-parallel",
    ]);
  });

  it("10 旗舰异构模型全案 cases 承载 GLM 分册与百万上下文全案，独立于基础分布式并行与引擎章节", () => {
    const rows = locations([
      page("glm-5-3-flash-two-node"),
      page("collective-communication"),
      page("expert-parallel"),
      page("glm-5-3-flash"),
      page("one-request"),
      page("concurrent-requests"),
      page("glm-5-3-flash-kv-and-mtp"),
    ]);
    expect(rows.filter((p) => p.part === "distributed").map((p) => p.id)).toEqual([
      "collective-communication",
      "expert-parallel",
    ]);
    expect(rows.filter((p) => p.part === "cases").map((p) => p.id)).toEqual([
      "glm-5-3-flash",
      "glm-5-3-flash-two-node",
      "one-request",
      "concurrent-requests",
      "glm-5-3-flash-kv-and-mtp",
    ]);
    expect(rows.find((p) => p.id === "glm-5-3-flash-two-node")).toMatchObject({
      part: "cases",
      section: "GLM-5.3-Flash 双机 16 卡全案",
    });
  });

  it("01 穿过模型以 request-overview 开门，上线三步曲归位至 07 onboarding，vllm-v1-shape 归位至 03 execution", () => {
    const input = [page("vllm-v1-shape"), page("request-overview"), page("sampling")];
    const rows = locations(input);
    expect(rows.filter((p) => p.id === "vllm-v1-shape")).toEqual([
      {
        id: "vllm-v1-shape",
        part: "execution",
        section: "前端进门、三进程通信与 EngineCore 排班借块",
        track: "mainline",
      },
    ]);
    expect(rows.filter((p) => p.id === "sampling")).toEqual([
      {
        id: "sampling",
        part: "models",
        section: "主线走廊 · 跟着 Token 穿过整座模型",
        track: "mainline",
      },
    ]);

    const withOnboarding = locations([
      ...input,
      page("token"),
      page("ascend-model-onboarding"),
      page("hf-model-anatomy"),
      page("ascend-env-and-serve"),
    ]);
    expect(withOnboarding.filter((p) => p.part === "models").map((p) => p.id)).toEqual([
      "request-overview",
      "token",
      "sampling",
    ]);
    expect(withOnboarding.filter((p) => p.part === "onboarding")).toEqual([
      { id: "hf-model-anatomy", part: "onboarding", section: "上线准备与最小起服三步曲", track: "mainline" },
      {
        id: "ascend-model-onboarding",
        part: "onboarding",
        section: "上线准备与最小起服三步曲",
        track: "mainline",
      },
      {
        id: "ascend-env-and-serve",
        part: "onboarding",
        section: "上线准备与最小起服三步曲",
        track: "mainline",
      },
    ]);
  });

  it("按 12 大顶层分区及 4 幕 + 2 馆 ACTS 组织，覆盖全部 TOC_PART_IDS 且顺序一致", () => {
    const actPartIds = ACTS.flatMap((act) => act.partIds);
    expect(actPartIds).toEqual([...TOC_PART_IDS]);
    expect(new Set(actPartIds).size).toBe(12);

    const toc = buildToc([
      page("quantization", "feature", ["17"]),
      page("pd-disaggregation"),
      page("acl-graph"),
      page("tensor-parallel", "feature", ["13"]),
      page("ai-core"),
      page("vllm-v1-shape"),
      page("hf-model-anatomy"),
      page("core-cli-params"),
      page("prefix-caching", "feature", ["11"]),
      page("kv-cache"),
      page("token"),
      page("glm-5-3-flash"),
      page("rfork", "feature"),
      page("enable-npugraph-ex-ffc890dd7afe", "param"),
      page("ascend-910b3-measured-baseline", "source"),
    ]);
    expect(toc.map((p) => p.id)).toEqual([...TOC_PART_IDS]);
    expect(groupTocByAct(toc).map((g) => g.act.id)).toEqual(ACTS.map((a) => a.id));
    expect(toc.find((p) => p.id === "inference")?.title).toBe(
      "穿过推理服务（机制篇）：敲下回车、分页借块、同车排班与流式吐字",
    );
    expect(toc.find((p) => p.id === "hardware")?.sections.flatMap((s) => s.pages.map((p) => p.id))).toEqual([
      "ai-core",
      "quantization",
    ]);
  });

  it("RFork 新子页保持独立与排序，且 rfork 前缀不抢占 source/pr/param 或问答/PR 记录；未归组参数按名称排序", () => {
    const toc = buildToc([
      page("rfork-troubleshooting", "feature", [], 90),
      page("rfork", "feature", [], 10),
      page("rfork-new-topic", "concept", [], 80),
      page("rfork-startup", "concept", [], 20),
      page("rfork-source-note", "source", [], 5),
      page("rfork-pr-record", "pr", [], 6),
      page("rfork-param-knob", "param", [], 7),
      { ...page("rfork-chat-note", "concept", [], 8), origin: "chat" },
      { ...page("rfork-pr-origin", "concept", [], 9), origin: "pr" },
      page("b-param", "param"),
      page("a-param", "param"),
      page("kv-pool", "feature"),
    ]);
    expect(toc.map((p) => p.id)).toEqual(["disaggregation", "rfork", "params", "references"]);
    expect(toc.find((p) => p.id === "rfork")).toMatchObject({
      title: "RFork 跨实例零拷贝权重快载专题",
      blurb: "跨实例零拷贝权重快载专题：机制、租约容灾与排障定位",
    });
    expect(toc.find((p) => p.id === "rfork")?.sections.map((s) => s.title)).toEqual([
      "核心机制、配置与排障维护",
    ]);
    expect(toc.find((p) => p.id === "rfork")?.sections.flatMap((s) => s.pages.map((p) => p.id))).toEqual([
      "rfork",
      "rfork-startup",
      "rfork-new-topic",
      "rfork-troubleshooting",
    ]);
    expect(toc.find((p) => p.id === "params")?.sections[0]?.pages.map((p) => p.id)).toEqual([
      "a-param",
      "b-param",
      "rfork-param-knob",
    ]);
    const refRows = locations([
      page("rfork-source-note", "source", [], 5),
      page("rfork-pr-record", "pr", [], 6),
      { ...page("rfork-chat-note", "concept", [], 8), origin: "chat" },
      { ...page("rfork-pr-origin", "concept", [], 9), origin: "pr" },
    ]);
    expect(refRows).toEqual([
      { id: "rfork-chat-note", part: "references", section: "问答记录", track: "advanced" },
      { id: "rfork-pr-record", part: "references", section: "PR 记录", track: "advanced" },
      { id: "rfork-pr-origin", part: "references", section: "PR 记录", track: "advanced" },
      {
        id: "rfork-source-note",
        part: "references",
        section: "来源与版本依据",
        track: "advanced",
      },
    ]);
  });

  it("同节内已编排页保持教学先后，显式改指其他章节时仍服从 deprecated toc 声明", () => {
    const lowPrec: TocPage = {
      ...page("low-precision-formats", "concept", [], 10),
    };
    const quantMethods: TocPage = {
      ...page("quantization-methods", "concept", [], 20),
    };
    const relocated: TocPage = {
      ...page("quantization", "feature", [], 500),
      toc: { part: "performance", section: "自定义性能节" },
    };
    expect(locations([page("quantization"), quantMethods, lowPrec]).map((p) => p.id)).toEqual([
      "low-precision-formats",
      "quantization",
      "quantization-methods",
    ]);
    expect(locations([relocated, lowPrec])).toEqual([
      { id: "low-precision-formats", part: "hardware", section: "低比特数值与量化全链路", track: "mainline" },
      { id: "quantization", part: "performance", section: "自定义性能节", track: "advanced" },
    ]);
  });

  it("hccl-buffer 位于 06 高阶并行耦合与百万长序列切分，未编排内容和资料都有可见入口", () => {
    const hcclBuf = { ...page("hccl-buffer"), origin: "gap" };
    const input = [
      hcclBuf,
      { ...page("answer-new", "source"), origin: "chat" },
      { ...page("pr-new", "pr"), origin: "pr" },
      { ...page("gap-new"), origin: "gap" },
      page("new-model", "concept", ["04"]),
      page("new-feature", "feature", ["17"]),
      page("official-new", "source"),
      page("glm-5-3-flash-baseline", "source"),
    ];
    const rows = locations(input);
    expect(rows.find((p) => p.id === hcclBuf.id)).toMatchObject({
      part: "distributed",
      section: "高阶并行耦合与百万长序列切分",
    });
    expect(
      buildToc(input)
        .flatMap((p) => p.sections.flatMap((s) => s.pages))
        .find((p) => p.id === hcclBuf.id),
    ).toBe(hcclBuf);
    for (const id of ["new-model", "new-feature", "gap-new"]) {
      expect(rows.find((p) => p.id === id)).toMatchObject({
        part: "references",
        section: "新增教学页（待编排）",
      });
    }
    expect(rows.find((p) => p.id === "answer-new")?.section).toBe("问答记录");
    expect(rows.find((p) => p.id === "pr-new")?.section).toBe("PR 记录");
    expect(rows.find((p) => p.id === "official-new")?.section).toBe("来源与版本依据");
  });

  it("专题按 13 章归位：sampling/structured-output 归位 models，CPU 卸载归位 disaggregation，引擎与冷启动拆为 execution / onboarding", () => {
    const expected: Record<string, string> = {
      sampling: "models",
      "structured-output": "models",
      "request-journey": "inference",
      "async-scheduling": "inference",
      "acl-graph": "execution",
      quantization: "hardware",
      "kv-cache-quantization": "hardware",
      eplb: "distributed",
      "kv-cache-cpu-offload": "disaggregation",
      "kv-cache-layerwise-offload": "disaggregation",
      "kv-cache-memory-profiling": "onboarding",
      lora: "performance",
      "vllm-ascend-for-rl": "performance",
      "glm-5-3-flash-kv-and-mtp": "cases",
    };
    for (const row of locations(Object.keys(expected).map((id) => page(id)))) {
      expect(row.part, row.id).toBe(expected[row.id]);
    }
  });

  it("八幕 40 篇顺读主干均已编排且归入 spine-40，非 RFork 页均已编排，且允许未来 origin='drop' 新页落入待编排区", () => {
    expect(PRIMARY_READING_STOP_IDS).toHaveLength(40);
    expect(new Set(PRIMARY_READING_STOP_IDS).size).toBe(40);
    for (const id of PRIMARY_READING_STOP_IDS) {
      expect(hasCuratedTocPlacement(id), id).toBe(true);
      expect(pageTrack(id), id).toBe("spine-40");
    }
    expect(pageTrack("cluster-infrastructure-and-storage")).toBe("mainline");
    expect(pageTrack("mla")).toBe("advanced");

    // Structural invariants (no hardcoded page-count magic numbers):
    // every non-RFork non-drop page is curated or declares explicit frontmatter toc placement;
    // every curated ID exists in registry, zero duplicates, valid parts.
    for (const p of registry.pages) {
      if (!isRforkTopicPage(p) && p.origin !== "drop") {
        expect(
          CURATED_PAGE_IDS.has(p.id) || Boolean(p.toc),
          `non-drop page missing from CURATED or frontmatter toc: ${p.id}`,
        ).toBe(true);
      }
    }
    expect(CURATED_PAGE_IDS.size).toBeGreaterThan(0);

    const toc = buildToc(registry.pages);
    expect(toc).toHaveLength(12);
    expect(toc.every((part) => TOC_PART_IDS.includes(part.id))).toBe(true);
    const rows = locations(registry.pages);
    const registryById = new Map(registry.pages.map((p) => [p.id, p]));
    expect(rows.map((p) => p.id).sort()).toEqual(registry.pages.map((p) => p.id).sort());
    expect(new Set(rows.map((p) => p.id)).size).toBe(rows.length);
    for (const id of CURATED_PAGE_IDS) {
      expect(registryById.has(id), `curated id missing from registry: ${id}`).toBe(true);
    }
    // Current non-drop pages must all be curated; future origin === "drop" uncurated pages are allowed in 新增教学页（待编排）
    expect(
      rows.filter((p) => p.section === "新增教学页（待编排）" && registryById.get(p.id)?.origin !== "drop"),
    ).toEqual([]);
    expect(toc.every((p) => p.sections.every((s) => s.title.length > 0 && s.pages.length > 0))).toBe(true);
    expect(buildToc([])).toEqual([]);

    // Verify a synthetic future origin === "drop" page lands cleanly in 新增教学页（待编排）
    const withDrop = locations([
      ...registry.pages,
      { ...page("dropped-external-note", "concept"), origin: "drop" },
    ]);
    expect(withDrop.find((p) => p.id === "dropped-external-note")).toEqual({
      id: "dropped-external-note",
      part: "references",
      section: "新增教学页（待编排）",
      track: "advanced",
    });
  });

  it("章内阅读顺序消除前置依赖倒挂（models / execution / onboarding / performance / distributed / disaggregation / cases / params）", () => {
    const rows = locations(registry.pages);
    const indexOf = (id: string) => rows.findIndex((r) => r.id === id);
    const expectOrdered = (orderedIds: string[]) => {
      const indices = orderedIds.map(indexOf);
      for (const [i, id] of orderedIds.entries()) {
        expect(indices[i], `missing ${id}`).toBeGreaterThanOrEqual(0);
        if (i > 0) {
          expect(
            indices[i]!,
            `expected ${orderedIds[i - 1]} (#${indices[i - 1]}) before ${id} (#${indices[i]})`,
          ).toBeGreaterThan(indices[i - 1]!);
        }
      }
    };

    expectOrdered([
      "attention-qkv",
      "rope",
      "gqa",
      "mlp-residual-norm",
      "layers-and-hidden",
      "lm-head",
      "sampling",
    ]);
    expectOrdered([
      "platform-plugin-registration",
      "vllm-platform-interface",
      "npu-platform",
      "ascend-patch-system",
      "ascend-config-system",
      "npu-worker-lifecycle",
      "kv-cache-memory-profiling",
    ]);
    expectOrdered(["attention-backend-family", "ops-and-kernels", "op-to-ai-core"]);
    expectOrdered([
      "inference-performance-walkthrough",
      "inference-benchmarking",
      "inference-capacity-and-reliability",
      "aisbench-and-evalscope",
      "inference-performance-analysis",
      "inference-performance-troubleshooting",
    ]);
    expectOrdered(["batch-invariance", "inference-correctness-troubleshooting", "msprobe-accuracy-debug"]);
    expectOrdered(["hccl-buffer", "large-scale-ep", "moe-comm-dispatch"]);
    expectOrdered([
      "kv-cache-cpu-offload",
      "kv-cache-layerwise-offload",
      "kv-cache-sparse-offload",
      "pd-disaggregation",
      "kv-pool",
    ]);
    expectOrdered(["deepseek-serving-case", "deepseek-v4-1-flash", "engram-conditional-memory"]);
    expectOrdered(["replica-search-num-stages-e4b10925ff97", "replica-search-beam-size-6556d1650a62"]);
    expectOrdered(["kvpp-config-0445bd352140", "size-40a1c2ca47b8"]);
    expect(rows.find((r) => r.id === "size-40a1c2ca47b8")?.section).toBe(
      rows.find((r) => r.id === "kvpp-config-0445bd352140")?.section,
    );
  });
});

describe("partNumeral · 目录分组的中文序号", () => {
  it("第十组以后接着数，不会断成 undefined", () => {
    expect([1, 5, 10, 11, 12, 13, 19, 20, 21, 99].map(partNumeral)).toEqual([
      "一",
      "五",
      "十",
      "十一",
      "十二",
      "十三",
      "十九",
      "二十",
      "二十一",
      "九十九",
    ]);
    const parts = buildToc(registry.pages);
    expect(parts.length).toBe(12);
    expect(partNumeral(12)).toBe("十二");
    expect(parts.every((_, i) => /^[一二三四五六七八九十]+$/.test(partNumeral(i + 1)))).toBe(true);
  });
});
