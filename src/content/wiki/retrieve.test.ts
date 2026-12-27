import { describe, expect, it } from "vitest";
import { citationCheck } from "./citation-check";
import {
  buildIndex,
  deserializeSearchIndex,
  type PageIndex,
  retrieve,
  serializeSearchIndex,
  terms,
  validateSearchIndexEnvelope,
} from "./retrieve";
import {
  createTieredIndexSession,
  decodeTier0Index,
  encodeTieredSearchIndex,
  mergeTier1Shard,
  SEARCH_SHARD_COUNT,
  shouldPruneBodyOnlyTerm,
  validateTier0Envelope,
  validateTier1ShardEnvelope,
} from "./tiered-index";

const pages: PageIndex[] = [
  {
    id: "kv-cache",
    title: "KV Cache",
    aliases: ["KV 缓存"],
    summary: "缓存每层每个 token 的 K 与 V，decode 时不再重算。",
    chapters: ["05", "11"],
    evidence: "C",
    related: ["paged-attention", "chunked-prefill"],
    text: "## 是什么\nKV Cache 把 attention 的 key 与 value 存下来。\n## 形状与数值\n每 token 每层 4 KiB。",
  },
  {
    id: "paged-attention",
    title: "PagedAttention",
    aliases: ["分页注意力"],
    summary: "把 KV Cache 切成固定大小的块，attention 靠 block table 寻址读取。",
    chapters: ["11"],
    evidence: "C",
    text: "## 是什么\nPagedAttention 按 block 读 KV。\n## 常见误解\n昇腾后端默认走 FIA 不是 PA。",
  },
  {
    id: "block-table",
    title: "Block Table",
    aliases: ["块表"],
    summary: "每个请求一行，记录它占用了哪些物理 KV block。",
    chapters: ["11"],
    evidence: "C",
    related: ["paged-attention"],
    text: "## 是什么\nblock table 是页表。",
  },
  {
    id: "layer-sharding",
    title: "Layer Sharding",
    aliases: ["层切分"],
    summary: "把注意力层的权重按层切开分到多卡，v0.24 起主线已移除。",
    chapters: ["13"],
    evidence: "C",
    related: [],
    text: "## 一句话\nMLA/SFA 的层级切分，核心实现在 ops/layer_shard_linear.py。",
  },
  {
    // 与 kv-cache 相关，但标题和正文都不含 kv / cache，
    // 所以查 "kv-cache" 时它只能靠图扩展出现——这正是 AC12 要验的路径
    id: "chunked-prefill",
    title: "Chunked Prefill",
    aliases: ["分块预填充"],
    summary: "把长请求的预填充切成若干小段，避免一次占满计算。",
    chapters: ["12"],
    evidence: "C",
    related: ["kv-cache"],
    text: "## 是什么\n长请求的首次前向被切成多段轮流执行。",
  },
];

const index = buildIndex(pages);

describe("retrieve", () => {
  it("id 精确命中排在最前，并标明命中方式", () => {
    const hits = retrieve("kv-cache", index);
    expect(hits[0]?.id).toBe("kv-cache");
    expect(hits[0]?.how).toBe("exact");
  });

  it("title 与 alias 都算精确命中，忽略大小写", () => {
    expect(retrieve("KV Cache", index)[0]?.id).toBe("kv-cache");
    expect(retrieve("kv 缓存", index)[0]?.id).toBe("kv-cache");
    expect(retrieve("分页注意力", index)[0]?.id).toBe("paged-attention");
  });

  it("自然语言提问能靠正文词命中", () => {
    const hits = retrieve("block table 是干嘛的", index);
    expect(hits.map((h) => h.id)).toContain("block-table");
  });

  it("完全无关的问题返回空，不硬凑", () => {
    expect(retrieve("今天天气怎么样", index)).toEqual([]);
  });

  it("结果按分数降序且不超过 limit", () => {
    const hits = retrieve("KV cache block", index, { limit: 2 });
    expect(hits.length).toBe(2);
    expect(hits.map((h) => h.id)).toEqual(expect.arrayContaining(["kv-cache", "paged-attention"]));
    expect(hits[0]!.score).toBeGreaterThanOrEqual(hits[1]!.score);
  });

  it("同一个查询重复调用结果一致", () => {
    expect(retrieve("KV Cache", index)).toEqual(retrieve("KV Cache", index));
  });
});

describe("citationCheck", () => {
  it("带页面链接的断言视为已引用", () => {
    const r = citationCheck("KV Cache 缓存了 K 和 V，见 [KV Cache](concepts/kv-cache.md)。");
    expect(r.cited).toBe(true);
  });

  it("hash 路由形式的链接也算引用", () => {
    expect(citationCheck("见 [KV Cache](#/wiki/kv-cache)").cited).toBe(true);
  });

  it("断言式回答但没有任何页面链接，判未引用", () => {
    const r = citationCheck("KV Cache 就是把 key 和 value 缓存起来，默认是开启的。");
    expect(r.cited).toBe(false);
    expect(r.reason).toMatch(/没有引用/);
  });

  it("agent 自己声明未收录时不算违规", () => {
    const r = citationCheck("知识库里还没有这一条。（未收录）以下是我自己的理解：……");
    expect(r.cited).toBe(true);
    expect(r.selfDeclaredUncovered).toBe(true);
  });

  it("反问或澄清不算断言，不要求引用", () => {
    expect(citationCheck("你是想问昇腾后端的实现，还是上游 vLLM 的？").cited).toBe(true);
  });

  it("空回答不算通过", () => {
    expect(citationCheck("   ").cited).toBe(false);
  });
});

describe("retrieve · 图扩展（AC12）", () => {
  it("扩展额度有限时，相关正文优先于按文件名排在前面的无关邻居", () => {
    const nodes = [
      { id: "anchor", title: "Anchor", text: "入口", related: ["a-unrelated", "z-diagnosis"] },
      { id: "a-unrelated", title: "无关邻居", text: "别的机制", related: [] },
      { id: "z-diagnosis", title: "故障诊断", text: "故障的区分方法", related: ["second-hop"] },
      { id: "second-hop", title: "故障深入", text: "故障故障", related: [] },
    ].map((p) => ({ ...p, aliases: [], summary: "", chapters: [], evidence: "I" }));
    const graph = buildIndex(nodes);
    const result = retrieve("anchor 故障", graph, { limit: 1, expand: true, expansionLimit: 1 });
    expect(result.map((h) => h.id)).toEqual(["anchor", "z-diagnosis"]);
    expect(result[1]).toMatchObject({ how: "related", via: "anchor" });
    expect(retrieve("anchor", graph, { limit: 1, expand: true, expansionLimit: 1 })[1]?.id).toBe(
      "a-unrelated",
    );
  });

  it("只声明单向 relations 的页也能从两端扩展，且不走第二跳", () => {
    const graph = buildIndex([
      {
        ...pages[0]!,
        id: "alpha",
        title: "Alpha",
        aliases: [],
        related: [],
        text: "alpha",
        relations: [{ to: "beta", kind: "builds-on" as const, note: "依赖" }],
      },
      {
        ...pages[0]!,
        id: "beta",
        title: "Beta",
        aliases: [],
        related: [],
        text: "beta",
        relations: [{ to: "gamma", kind: "variant-of" as const, note: "变体" }],
      },
      { ...pages[0]!, id: "gamma", title: "Gamma", aliases: [], related: [], text: "gamma", relations: [] },
    ]);
    expect(retrieve("alpha", graph, { limit: 1, expand: true }).map((h) => h.id)).toEqual(["alpha", "beta"]);
    expect(retrieve("beta", graph, { limit: 1, expand: true, expansionLimit: 2 })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "alpha", how: "related", via: "beta" }),
        expect.objectContaining({ id: "gamma", how: "related", via: "beta" }),
      ]),
    );
    expect(retrieve("beta", graph, { limit: 1, expand: true, expansionLimit: 1 })).toHaveLength(2);
  });
  it("命中一页后，把它的 related 作为二级候选带出来", () => {
    const plain = retrieve("kv-cache", index).map((h) => h.id);
    expect(plain).not.toContain("chunked-prefill");
    const ids = retrieve("kv-cache", index, { expand: true }).map((h) => h.id);
    expect(ids[0]).toBe("kv-cache");
    expect(ids).toContain("chunked-prefill");
  });

  it("扩展来的候选标明是从哪一页牵出来的", () => {
    const hits = retrieve("kv-cache", index, { expand: true });
    const cp = hits.find((h) => h.id === "chunked-prefill");
    expect(cp?.how).toBe("related");
    expect(cp?.via).toBe("kv-cache");
  });

  it("直接命中的页不会被标成 related", () => {
    const hits = retrieve("kv-cache", index, { expand: true });
    expect(hits.find((h) => h.id === "kv-cache")?.via).toBeUndefined();
  });

  it("扩展候选排在直接命中之后", () => {
    const hits = retrieve("kv-cache", index, { expand: true });
    const firstRelated = hits.findIndex((h) => h.how === "related");
    const lastDirect = hits.map((h) => h.how !== "related").lastIndexOf(true);
    expect(firstRelated).toBeGreaterThan(lastDirect);
  });

  it("不开 expand 时行为不变", () => {
    expect(retrieve("kv-cache", index)).toEqual(retrieve("kv-cache", index, { expand: false }));
  });

  it("扩展只走一跳，不会把整个图拖进来", () => {
    // 查 block-table：一跳到 paged-attention；paged-attention 再连 kv-cache，
    // kv-cache 再连 chunked-prefill —— 三跳的 chunked-prefill 不该出现。
    const hits = retrieve("block-table", index, { expand: true, limit: 10 });
    expect(hits.find((h) => h.id === "chunked-prefill")).toBeUndefined();
  });

  it("一页什么都没命中时，扩展不产生结果", () => {
    expect(retrieve("今天天气怎么样", index, { expand: true })).toEqual([]);
  });
});

describe("retrieve · BM25 计分（2026-09-23 重做：宽松命中不给固定高分）", () => {
  // 复刻 09-23 的真实病例：HCCL 问题里「vllm-ascend」宽松命中两个总览页，
  // 固定 800 分把关键词命中的正确页压到第 3。BM25 下常见片段自然低分。
  const caseIndex = buildIndex([
    {
      id: "vllm-ascend-overview",
      title: "vLLM-Ascend 是什么",
      aliases: ["vllm-ascend", "昇腾插件"],
      summary: "让 vLLM 跑在昇腾上的插件。",
      chapters: ["00"],
      evidence: "C",
      text: "## 一句话\n它注册平台插件。",
    },
    {
      id: "vllm-ascend-repo-map",
      title: "vllm_ascend 目录地图",
      aliases: ["目录结构"],
      summary: "仓库各目录都放什么。",
      chapters: ["00"],
      evidence: "C",
      text: "## 一句话\n从入口读起。",
    },
    {
      id: "hccl-buffer",
      title: "HCCL 通信缓冲区怎么定",
      aliases: ["HCCL_BUFFSIZE", "hccl_buffer_size"],
      summary: "默认 200，dp 组自己算，MC2 组不能单独配。",
      chapters: ["13"],
      evidence: "C",
      text: "## 一句话\n每个通信组建组时决定缓冲区大小。",
    },
  ]);

  it("常见标识符片段压不过具体页的关键词命中（09-23 HCCL 病例）", () => {
    const hits = retrieve(
      "vllm-ascend 里 HCCL 通信缓冲区的大小（HCCL_BUFFSIZE / hccl_buffer_size）是怎么定的？哪些通信组用默认值？",
      caseIndex,
    );
    expect(hits[0]?.id).toBe("hccl-buffer");
  });

  it("只被一页认领的标识符宽松命中仍然排最前", () => {
    expect(retrieve("hccl_buffsize 是多少", caseIndex)[0]?.id).toBe("hccl-buffer");
  });

  it("标题命中 > 摘要命中 > 正文命中", () => {
    const fieldIndex = buildIndex(
      (
        [
          ["in-title", "prefetch 开关", ["别名甲"], "别的话。", "别的正文。"],
          ["in-summary", "另一页", ["别名乙"], "prefetch 的比例。", "别的正文。"],
          ["in-body", "第三页", ["别名丙"], "别的话。", "正文里提到 prefetch 一次。"],
        ] as const
      ).map(([id, title, aliases, summary, text]) => ({
        id,
        title,
        aliases: [...aliases],
        summary,
        chapters: ["00"],
        evidence: "C",
        text,
      })),
    );
    expect(retrieve("prefetch", fieldIndex).map((h) => h.id)).toEqual(["in-title", "in-summary", "in-body"]);
  });

  it("罕见词比满库都是的词权重高", () => {
    const idfIndex = buildIndex(
      [
        ["only-kvpp", "kvpp 组大小"],
        ["config-a", "config 之一"],
        ["config-b", "config 之二"],
        ["config-c", "config 之三"],
      ].map(([id, title]) => ({
        id: id!,
        title: title!,
        aliases: [],
        summary: "各不相干。",
        chapters: ["00"],
        evidence: "C",
        text: "正文。",
      })),
    );
    // 每页都各命中一个词；kvpp 只有一页有，config 四分之三的页都有
    expect(retrieve("kvpp config", idfIndex)[0]?.id).toBe("only-kvpp");
  });

  it("kv cache 这类命中三个相关页的写法不再被降权", () => {
    expect(retrieve("kv cache 显存怎么算", index)[0]?.id).toBe("kv-cache");
  });

  it("问的是本词时，同族长 id 的页不插到它前面（名字最接近的靠前）", () => {
    const family = buildIndex(
      (
        [
          ["kv-cache", "KV Cache"],
          ["kv-cache-spec", "KV Cache Spec"],
          ["kv-cache-memory-profiling", "KV Cache Memory Profiling"],
        ] as const
      ).map(([id, title]) => ({
        id,
        title,
        aliases: [],
        summary: "一句话。",
        chapters: ["00"],
        evidence: "C",
        text: "正文。",
      })),
    );
    expect(retrieve("什么是 KV Cache？", family)[0]?.id).toBe("kv-cache");
  });

  it("片段只占长别名开头一小截时按占比打折：问 prefill 不该输给 Prefill Context Parallel", () => {
    // 复刻真实病例：context-parallel 的别名里有 Prefill Context Parallel 和
    // Decode Context Parallel，「prefill 和 decode 有什么区别」两个片段都被它认领
    const idx = buildIndex([
      {
        id: "prefill",
        title: "Prefill",
        aliases: ["预填充", "prefill 阶段", "TTFT"],
        summary: "首 token 阶段，之后进入 decode。",
        chapters: ["00"],
        evidence: "C",
        text: "prefill 算完首 token，decode 逐 token 生成。",
      },
      {
        id: "context-parallel",
        title: "Context Parallel：把序列维切到多张卡上",
        aliases: ["Prefill Context Parallel", "Decode Context Parallel", "PCP", "DCP"],
        summary: "上下文并行。",
        chapters: ["00"],
        evidence: "C",
        text: "正文。",
      },
      {
        // 真实库里 prefill / decode 满地都是、idf 很低，夹具里也要不止一页提到，
        // 否则「decode 只有 context-parallel 有」会让它理所当然地排第一
        id: "pd-disaggregation",
        title: "PD 分离",
        aliases: ["Prefill/Decode 分离"],
        summary: "P 算 prefill，D 算 decode。",
        chapters: ["00"],
        evidence: "C",
        text: "正文。",
      },
      // 无关填充页：把库撑到接近真实的页数比例，否则三页库里词词都稀有，idf 全失真
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `filler-${i}`,
        title: `无关主题${i}`,
        aliases: [],
        summary: "别的话题。",
        chapters: ["00"],
        evidence: "C",
        text: "与并行无关的正文。",
      })),
    ]);
    expect(retrieve("prefill 和 decode 有什么区别？", idx)[0]?.id).toBe("prefill");
  });
});

describe("retrieve · 标识符的宽松写法（用户 2026-09-11 提出）", () => {
  it("空格写法能命中下划线/连字符的 id：layer sharding → layer-sharding", () => {
    expect(retrieve("layer sharding", index)[0]?.id).toBe("layer-sharding");
  });

  it("写不全也能命中：layer share → layer-sharding", () => {
    expect(retrieve("layer share", index)[0]?.id).toBe("layer-sharding");
  });

  it("连写能命中：kvcache → kv-cache", () => {
    expect(retrieve("kvcache", index)[0]?.id).toBe("kv-cache");
  });

  it("大小写与分隔符都不敏感：Paged_Attention → paged-attention", () => {
    expect(retrieve("Paged_Attention", index)[0]?.id).toBe("paged-attention");
  });

  it("中文别名照常命中", () => {
    expect(retrieve("层切分", index)[0]?.id).toBe("layer-sharding");
  });

  it("带疑问句也能剥出标识符：layer share 是什么意思", () => {
    expect(retrieve("layer share 是什么意思", index)[0]?.id).toBe("layer-sharding");
  });

  it("宽松命中要标明，不要冒充精确命中", () => {
    expect(retrieve("layer share", index)[0]?.how).toBe("fuzzy");
    expect(retrieve("layer-sharding", index)[0]?.how).toBe("exact");
  });

  it("过短的片段不触发宽松匹配，避免误命中", () => {
    expect(retrieve("la", index)).toEqual([]);
  });
});

describe("terms 与技术词检索（Task 751：缩写、数字精度名、驼峰、CLI 与中英混排）", () => {
  it("RoPE / LoRA / MoE 等大小写交错缩写保留完整词，不被拆成双字母碎片，且超长连续串保持线性耗时", () => {
    expect(terms("RoPE")).toEqual(["rope"]);
    expect(terms("LoRA MoE")).toEqual(["lora", "moe"]);
    expect(terms("NPUPlatform")).toEqual(["npuplatform", "npu", "platform"]);
    const start = performance.now();
    expect(terms("x".repeat(100_000))).toHaveLength(1);
    expect(terms("X".repeat(100_000))).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("W8A8 / FP8 / BF16 等字母数字混合词不被数字边界拆碎，大小写查询对称", () => {
    expect(terms("W8A8")).toEqual(["w8a8"]);
    expect(terms("w8a8")).toEqual(["w8a8"]);
    const quantIdx = buildIndex([
      {
        id: "quant-guide",
        title: "权重量化实践",
        aliases: [],
        summary: "昇腾量化概览。",
        chapters: ["08"],
        evidence: "C",
        text: "在线服务常开启 W8A8 动态量化降低显存。",
      },
      {
        id: "w8a8-param",
        title: "w8a8_dynamic",
        aliases: [],
        summary: "动态量化配置项。",
        chapters: ["08"],
        evidence: "C",
        text: "激活按 token 动态缩放。",
      },
    ]);
    expect(retrieve("w8a8", quantIdx).map((h) => h.id)).toEqual(["w8a8-param", "quant-guide"]);
    expect(retrieve("W8A8", quantIdx).map((h) => h.id)).toEqual(["w8a8-param", "quant-guide"]);
  });

  it("AllReduce / allreduce / all_reduce / all-reduce 四种写法双向互通", () => {
    const commIdx = buildIndex([
      {
        id: "camel-doc",
        title: "集合通信概述",
        aliases: [],
        summary: "多卡归约。",
        chapters: ["13"],
        evidence: "C",
        text: "张量并行每层执行一次 AllReduce 同步激活。",
      },
      {
        id: "fuse-op",
        title: "融合算子",
        aliases: [],
        summary: "通信计算融合。",
        chapters: ["16"],
        evidence: "C",
        text: "通过 fuse_allreduce_rms 把通信与归一化合并。",
      },
      {
        id: "snake-api",
        title: "分布式接口",
        aliases: [],
        summary: "底层调用。",
        chapters: ["13"],
        evidence: "C",
        text: "调用 dist.all_reduce 完成求和。",
      },
    ]);
    for (const q of ["AllReduce", "allreduce", "all_reduce", "all-reduce"]) {
      expect(
        retrieve(q, commIdx)
          .map((h) => h.id)
          .sort(),
        q,
      ).toEqual(["camel-doc", "fuse-op", "snake-api"]);
    }
  });

  it("FP8量化、开启RoPE 等中英紧邻混排在脚本边界切开，不产生跨界伪二元串", () => {
    expect(terms("FP8量化")).toEqual(["fp8", "量化"]);
    expect(terms("开启RoPE位置编码")).toEqual(["开启", "rope", "位置", "置编", "编码"]);
    const mixedIdx = buildIndex([
      {
        id: "fp8-mixed",
        title: "精度格式说明",
        aliases: [],
        summary: "低比特推理。",
        chapters: ["08"],
        evidence: "C",
        text: "Hopper 与部分新硬件支持 FP8量化 推理。",
      },
      {
        id: "rope-doc",
        title: "位置编码",
        aliases: [],
        summary: "旋转编码。",
        chapters: ["03"],
        evidence: "C",
        text: "融合算子 fuse_qknorm_rope 在单次访存内完成旋转。",
      },
    ]);
    expect(retrieve("FP8", mixedIdx)[0]?.id).toBe("fp8-mixed");
    expect(retrieve("FP8量化", mixedIdx)[0]?.id).toBe("fp8-mixed");
    expect(retrieve("RoPE 怎么融合", mixedIdx)[0]?.id).toBe("rope-doc");
  });

  it("CLI 开关（含双横线别名、命令串内参数及 -O2 等带数字短选项）可稳定命中标题与正文", () => {
    const cliIdx = buildIndex([
      {
        id: "eager-flag",
        title: "图模式回退",
        aliases: ["--enforce-eager"],
        summary: "关闭图捕获。",
        chapters: ["16"],
        evidence: "C",
        text: "排障时可先回退单算子执行。",
      },
      {
        id: "opt-level",
        title: "编译优化级别",
        aliases: [],
        summary: "图编译配置。",
        chapters: ["16"],
        evidence: "C",
        text: "命令行传入 `vllm serve -O2 --enable-chunked-prefill` 控制档位。",
      },
    ]);
    expect(retrieve("vllm serve --enforce-eager 排障", cliIdx)[0]?.id).toBe("eager-flag");
    expect(retrieve("-O2", cliIdx)[0]?.id).toBe("opt-level");
    expect(retrieve("--enable-chunked-prefill", cliIdx)[0]?.id).toBe("opt-level");
  });

  it("紧凑序列化索引不含正文原文，且还原后保持精确/宽松/BM25/图扩展/社区语料隔离一致", () => {
    const rev = "a".repeat(64);
    const serialized = serializeSearchIndex(index, rev);
    const rawJson = JSON.stringify(serialized);
    expect(rawJson).not.toContain("每 token 每层 4 KiB");
    expect(rawJson).not.toContain("昇腾后端默认走 FIA 不是 PA");
    expect(rawJson).not.toContain("compiled");
    expect(rawJson).not.toContain("diagrams");

    const restored = deserializeSearchIndex(JSON.parse(rawJson));
    const corpus = [
      {
        id: "issue-1",
        title: "HCCL timeout",
        url: "https://github.com/vllm-project/vllm-ascend/issues/1",
        text: "RuntimeError: HCCL collective timeout after 120 seconds",
      },
    ];
    for (const q of [
      "kv-cache",
      "layer share",
      "block table 是干嘛的",
      "RuntimeError: HCCL collective timeout after 60 seconds",
    ]) {
      expect(retrieve(q, restored, { expand: true, corpus }), q).toEqual(
        retrieve(q, index, { expand: true, corpus }),
      );
    }
  });
});

describe("retrieve · 口语化症状查询召回与参数/报错无回退", () => {
  const symptomIndex = buildIndex([
    {
      id: "inference-performance-walkthrough",
      title: "推理性能分析：为什么回答到一半会停顿",
      aliases: ["TTFT", "TPOT"],
      summary: "从请求时间线定位首字延迟与生成阶段停顿。",
      chapters: ["15"],
      evidence: "C",
      text: "## 一句话\n拆解 prefill 与 decode 阶段耗时。",
    },
    {
      id: "inference-performance-troubleshooting",
      title: "性能排障：找到等待以后，怎样选优化办法",
      aliases: ["性能排障"],
      summary: "定位计算、显存带宽或通信瓶颈。",
      chapters: ["15"],
      evidence: "C",
      text: "## 一句话\n按瓶颈选择优化。",
    },
    {
      id: "kv-cache-memory-profiling",
      title: "KV cache 显存预算：启动时怎样一项项扣出来",
      aliases: ["KV Cache Memory Profiling", "gpu_memory_utilization"],
      summary: "启动阶段 profile_run 计算可用 cache blocks。",
      chapters: ["11"],
      evidence: "C",
      text: "## 一句话\n当可用显存不足时抛 No available memory for the cache blocks。",
    },
    {
      id: "device-memory",
      title: "主机内存与显存：数据现在放在哪",
      aliases: ["HBM", "设备内存"],
      summary: "权重、激活值、KV 块与运行时工作区的显存分布。",
      chapters: ["11"],
      evidence: "C",
      text: "## 一句话\n区分 NPU HBM 与主机内存占用。",
    },
    {
      id: "continuous-batching",
      title: "Continuous Batching（连续批处理）",
      aliases: ["连续批处理"],
      summary: "iteration 级动态合并请求，受显存块与 max_num_seqs 约束。",
      chapters: ["12"],
      evidence: "C",
      text: "## 一句话\n每步迭代动态进出。",
    },
    {
      id: "vllm-scheduler",
      title: "Scheduler：每一步给哪些请求算几个 token",
      aliases: ["调度器"],
      summary: "按 token 预算与 KV 块余量决定本步运行队列。",
      chapters: ["12"],
      evidence: "C",
      text: "## 一句话\n统一按 token 预算调度。",
    },
    {
      id: "chunked-prefill",
      title: "Chunked prefill：长提示词分几步算完，正在生成的请求不被卡住",
      aliases: ["分块预填充"],
      summary: "切分长请求预填充，降低在途请求尾延迟抖动。",
      chapters: ["12"],
      evidence: "C",
      text: "## 一句话\n避免单条大请求独占引擎步。",
    },
    {
      id: "hccl-buffer",
      title: "HCCL 通信缓冲区怎么定",
      aliases: ["HCCL_BUFFSIZE", "hccl_buffer_size"],
      summary: "每个通信组建组时决定通信缓冲区显存大小。",
      chapters: ["13"],
      evidence: "C",
      text: "## 一句话\nHCCL_BUFFSIZE 控制单通信组缓冲区。",
    },
    {
      id: "inference-troubleshooting",
      title: "推理排障入口：先找到问题发生在哪一步",
      aliases: ["OOM", "EI0006"],
      summary: "报错分类与首错定位入口。",
      chapters: ["15"],
      evidence: "C",
      text: "## 一句话\nEI0006 Notify wait execute timeout 常见于某张卡提前退出。",
    },
    {
      id: "api-server-entry",
      title: "API server 入口",
      aliases: ["prompt", "messages"],
      summary: "HTTP 请求与聊天模板入口。",
      chapters: ["01"],
      evidence: "C",
      text: "## 一句话\n回答客户端请求，输出流式响应。",
    },
    ...Array.from({ length: 8 }, (_, i) => ({
      id: `noise-page-${i}`,
      title: `通用模块说明 ${i}`,
      aliases: [],
      summary: "回答一般架构模型问题，说明输入输出与显存基础。",
      chapters: ["00"],
      evidence: "C",
      text: "## 一句话\n模型回答、流式输出、请求并发与显存占用的背景介绍。",
    })),
  ]);

  const corpus = [
    {
      id: "github-issue-42",
      title: "issue #42: ValueError on startup",
      url: "https://github.com/vllm-project/vllm-ascend/issues/42",
      text: "ValueError: No available memory for the cache blocks.",
    },
  ];

  it("10 条真实口语症状、参数与报错查询均保持 top-2 命中且零误伤", () => {
    const symptomCases: [string, string[]][] = [
      [
        "为什么模型回答一卡一卡的？",
        ["inference-performance-walkthrough", "inference-performance-troubleshooting"],
      ],
      ["流式卡顿怎么排查", ["inference-performance-walkthrough", "inference-performance-troubleshooting"]],
      [
        "输出一顿一顿是什么原因",
        ["inference-performance-walkthrough", "inference-performance-troubleshooting"],
      ],
      ["服务吐字慢还老卡", ["inference-performance-walkthrough", "inference-performance-troubleshooting"]],
      ["显存莫名满了怎么回事", ["kv-cache-memory-profiling", "device-memory"]],
      ["启动就显存爆了 OOM 怎么看", ["kv-cache-memory-profiling", "device-memory"]],
      ["为什么一直报显存不够", ["kv-cache-memory-profiling", "device-memory"]],
      ["为啥实际跑起来 batch 变小了，并发上不去", ["continuous-batching", "vllm-scheduler"]],
      ["线上批大小变小怎么回事", ["continuous-batching", "vllm-scheduler"]],
      ["来一条长 prompt 就把别的请求卡住抖动", ["chunked-prefill", "inference-performance-walkthrough"]],
      ["长输入卡住别人是什么原因", ["chunked-prefill", "inference-performance-walkthrough"]],
    ];

    for (const [q, expectedIds] of symptomCases) {
      const top2 = retrieve(q, symptomIndex, { corpus })
        .slice(0, 2)
        .map((h) => h.id);
      expect(
        expectedIds.some((id) => top2.includes(id)),
        `${q} -> top2=${JSON.stringify(top2)}`,
      ).toBe(true);
    }

    // Parameter & error non-regression queries:
    expect(retrieve("HCCL_BUFFSIZE 到底占多少显存", symptomIndex, { corpus })[0]?.id).toBe("hccl-buffer");
    expect(retrieve("EI0006 Notify wait execute timeout", symptomIndex, { corpus })[0]?.id).toBe(
      "inference-troubleshooting",
    );
    const cacheErrHits = retrieve("ValueError: No available memory for the cache blocks.", symptomIndex, {
      corpus,
    });
    expect(cacheErrHits[0]?.id).toBe("github-issue-42");
    expect(cacheErrHits.slice(0, 2).map((h) => h.id)).toContain("kv-cache-memory-profiling");
  });

  it("Unicode 不换行连字符（U+2011）、C++ 源文件后缀缩写防误触与零黑话初学者提问保持序列化索引一致", () => {
    const alignIdx = buildIndex([
      {
        id: "kv-cache-quantization",
        title: "KV cache 量化",
        aliases: ["--kv-cache-dtype", "C8"],
        summary: "GQA 静态 C8 量化需离线量化权重。",
        chapters: ["08"],
        evidence: "C",
        text: "## 一句话\n配置 --kv-cache-dtype int8。",
      },
      {
        id: "profiling-chunk-config",
        title: "profiling_chunk_config",
        aliases: ["CPP"],
        summary: "长序列激活探测分块。",
        chapters: ["11"],
        evidence: "C",
        text: "## 一句话\n自动探测分块预算。",
      },
      {
        id: "mooncake-connector",
        title: "Mooncake Connector：跨节点 KV 搬运",
        aliases: ["MooncakeConnectorV1", "ADXL"],
        summary: "P/D 分离下经 ADXL 搬运 KV cache。",
        chapters: ["17"],
        evidence: "C",
        text: "## 一句话\nMooncakeTransferEngine 负责端点注册。",
      },
      {
        id: "prefill",
        title: "Prefill 与 Decode",
        aliases: ["预填充", "解码", "首 token 延迟"],
        summary: "Prefill 并行算提示词，Decode 逐词续写。",
        chapters: ["03"],
        evidence: "C",
        text: "## 一句话\n首字由 prefill 产出，后续 decode 逐词生成。",
      },
      {
        id: "continuous-batching",
        title: "Continuous Batching",
        aliases: ["连续批处理"],
        summary: "按单步迭代动态挑选请求合并执行。",
        chapters: ["12"],
        evidence: "C",
        text: "## 一句话\n迭代级动态批处理。",
      },
      {
        id: "batch-invariance",
        title: "批不变性",
        aliases: ["Batch Invariance", "批不变性"],
        summary: "相同输入随同批请求改变浮点归约分组。",
        chapters: ["14"],
        evidence: "C",
        text: "## 一句话\n温度为 0 时仍可能出现末位差异。",
      },
    ]);
    const restored = deserializeSearchIndex(serializeSearchIndex(alignIdx, "f".repeat(64)));

    // 1. vllm-ascend attention_v1.py 报错原文中的 U+2011（`‑`）能与标准 `--kv-cache-dtype` 对齐
    const unicodeQuery =
      "ValueError: The current GQA\u2011related models adopt static quantization via `--kv\u2011cache\u2011dtype`";
    expect(terms("--kv\u2011cache\u2011dtype")).toEqual(terms("--kv-cache-dtype"));
    expect(retrieve(unicodeQuery, alignIdx)[0]?.id).toBe("kv-cache-quantization");
    expect(retrieve(unicodeQuery, restored)).toEqual(retrieve(unicodeQuery, alignIdx));

    // 2. C++ 日志文件名 `transfer_executor_base.cpp:64` 不会误触发短缩写别名 `CPP` 抢占榜首，但独立查 `CPP` 仍正常命中
    const adxlLog =
      "W1123 07:23:51.968192 7379 transfer_executor_base.cpp:64] Dest buffer device_id=1 >= endpoint count 1";
    const adxlHits = retrieve(adxlLog, alignIdx);
    expect(adxlHits[0]?.id).toBe("mooncake-connector");
    expect(retrieve("CPP 分块配置是什么", alignIdx)[0]?.id).toBe("profiling-chunk-config");
    expect(retrieve(adxlLog, restored)).toEqual(adxlHits);

    // 3. 初学者大白话查询（第一个字慢后面吐字快、凑批 vs 温度 0 凑批差异）精准分流且前后端一致
    for (const [q, expectedTop1] of [
      ["为什么第一个字出来慢后面吐字快", "prefill"],
      ["为什么凑批跑好多条请求吞吐更高", "continuous-batching"],
      ["为什么温度设成 0 凑批不同结果还是有微小差别", "batch-invariance"],
    ] as const) {
      expect(retrieve(q, alignIdx)[0]?.id, q).toBe(expectedTop1);
      expect(retrieve(q, restored), q).toEqual(retrieve(q, alignIdx));
    }

    // 4. U+2011 复合未知参数不误走模糊匹配；纯耗时数字 60.960 秒不误触 60.96 GiB 实测显存加权
    expect(retrieve("\u2011\u2011unseenhallucinated\u2011weight\u2011config", alignIdx)).toEqual([]);
    const memIdx = buildIndex([
      {
        id: "ascend-910b3-measured-baseline",
        title: "Ascend 910B3 真机实测基线",
        aliases: ["60.96 GiB"],
        summary: "OS 可见显存 60.96 GiB。",
        chapters: ["06"],
        evidence: "M",
        text: "## 显存\nFree memory on device (60.57/60.96 GiB) on startup。",
      },
      {
        id: "request-timeout-guide",
        title: "请求耗时与超时排查",
        aliases: ["请求耗时"],
        summary: "排查长尾请求耗时问题。",
        chapters: ["12"],
        evidence: "C",
        text: "## 现象\n客户端观测到单条长请求耗时较长。",
      },
    ]);
    expect(retrieve("60.960 秒的请求耗时怎么排查", memIdx)[0]?.id).toBe("request-timeout-guide");
    expect(retrieve("主频 60.96 GHz 时请求耗时", memIdx)[0]?.id).toBe("request-timeout-guide");
    expect(retrieve("传输速率 60.96 GB/s 时请求耗时", memIdx)[0]?.id).toBe("request-timeout-guide");
    expect(retrieve("HBM 60.96 GB/s 请求耗时", memIdx)[0]?.id).toBe("request-timeout-guide");
    expect(retrieve("910B3 60.96 GHz 请求耗时", memIdx)[0]?.id).toBe("request-timeout-guide");
    expect(retrieve("Free memory on device 60.96 GiB 为什么不是 64G", memIdx)[0]?.id).toBe(
      "ascend-910b3-measured-baseline",
    );
  });
});

describe("retrieve · 名称词首、单复合标识符、超长复合词与定向术语扩展（2026-11 检索加固）", () => {
  const mk = (p: Partial<PageIndex> & { id: string; title: string }): PageIndex => ({
    aliases: [],
    summary: "",
    chapters: ["01"],
    evidence: "C",
    related: [],
    text: "",
    ...p,
  });
  const fixture: PageIndex[] = [
    mk({
      id: "dspark",
      title: "DSpark：块扩散草稿与置信度校验",
      aliases: ["DFlash"],
      summary: "块扩散草稿模型一次产出整块候选 token。",
      text: "## 参数\n`initial_verify_budget_per_req` 控制每个请求首轮校验预算。\nDFlash 与 DSpark 的置信度来源不同。",
    }),
    mk({
      id: "chunked-prefill",
      title: "Chunked Prefill",
      aliases: ["分块预填充"],
      summary: "把长请求的预填充切成小段。",
      text: "initial chunk 先跑，verify 阶段消耗 token budget，每个 req 轮流执行；req 越多 budget 越紧。",
    }),
    mk({ id: "mooncake-connector", title: "Mooncake Connector", summary: "KV 跨机传输连接器。" }),
    mk({ id: "kv-pool", title: "KV Pool", aliases: ["Mooncake Store 池化"], text: "基于 mooncake 的池化。" }),
    mk({
      id: "ascend-model-onboarding",
      title: "新模型接入",
      summary: "接入 Kimi Moonlight 等新模型。",
      text: "moon moon moon 接入流程。",
    }),
    mk({
      id: "speculative-decoding",
      title: "Speculative Decoding",
      aliases: ["投机解码"],
      text: "draft 与 verify。",
    }),
    mk({ id: "kv-cache-spec", title: "KV Cache Spec", text: "每层 spec 描述 KV 形状。" }),
    mk({ id: "lmcache", title: "LMCache", aliases: ["chunk"], text: "按 chunk 存 KV。" }),
    mk({
      id: "ascend-env-and-serve",
      title: "昇腾环境变量与拉起服务",
      text: "Dockerfile 中设置 `TASK_QUEUE_ENABLE=1` 打开算子异步下发队列。",
    }),
    mk({ id: "task-scheduler", title: "任务调度", text: "task queue 与 enable 开关。" }),
    mk({
      id: "cpu-binding",
      title: "CPU 绑核",
      aliases: ["cpu_binding"],
      text: "Worker 线程亲和到 NUMA 节点。",
    }),
    mk({
      id: "engram-conditional-memory",
      title: "Engram 条件记忆",
      text: "共享内存段尝试 `madvise(MADV_HUGEPAGE)` 申请透明大页。",
    }),
    mk({ id: "kv-cache-spec-pages", title: "KV 物理页", text: "KV 块是大页还是小页取决于 block_size。" }),
    mk({ id: "npu", title: "NPU", text: "昇腾 NPU 硬件。" }),
    mk({
      id: "device-memory",
      title: "设备显存",
      text: "报错 out of memory during capture_model 时先看图捕获显存。",
    }),
    mk({ id: "api", title: "API", text: "接口总览。" }),
    mk({ id: "maxwell", title: "Max Throughput", aliases: ["num-blocks", "get-config", "llm-engine"] }),
    mk({
      id: "alpha-page",
      title: "Alpha",
      text: "开关 alpha_beta_gamma_v1 只在 A 页出现。",
    }),
    mk({ id: "beta-page", title: "Beta", text: "alpha beta gamma v2 是另一个版本。" }),
  ];
  const fullIdx = buildIndex(fixture);
  const browserIdx = deserializeSearchIndex(
    JSON.parse(JSON.stringify(serializeSearchIndex(fullIdx, "d".repeat(64)))),
  );
  const ids = (q: string, limit = 50) => retrieve(q, fullIdx, { limit }).map((h) => h.id);

  it("≥3 字母的完整短查询按名称词首高分命中：DSP / dspa / dfl → dspark，moon / spec / chunk 首位正确", () => {
    for (const q of ["DSP", "dsp", "dspa", "Dspa", "dfl"]) {
      const hits = retrieve(q, fullIdx);
      expect(hits[0], q).toMatchObject({ id: "dspark", how: "fuzzy" });
    }
    expect(ids("moon")[0]).toBe("mooncake-connector");
    expect(ids("spec")[0]).toBe("speculative-decoding");
    const chunk = retrieve("chunk", fullIdx);
    expect(chunk[0]).toMatchObject({ id: "lmcache", how: "exact" });
    expect(chunk[1]?.id).toBe("chunked-prefill");
  });

  it("泛化短词（npu/api/max/num/get/llm）永不获得名称或词首奖励，长句与异常堆栈不被短名称劫持", () => {
    for (const q of ["npu", "api", "max", "num", "get", "llm"]) {
      expect(
        retrieve(q, fullIdx).filter((h) => h.how === "fuzzy"),
        q,
      ).toEqual([]);
    }
    for (const q of [
      "NPU out of memory during capture_model",
      "api server 报错 out of memory during capture_model",
      "Traceback: File npu/api/max.py, line 3, in get_num: out of memory during capture_model",
    ]) {
      expect(retrieve(q, fullIdx)[0]?.id, q).toBe("device-memory");
    }
    // 小库里 canonical ID 恰为泛化词，长句中的同名词也不额外加名称分
    expect(retrieve("npu 上 out of memory during capture_model", fullIdx)[0]?.id).toBe("device-memory");
  });

  it("单复合标识符只返回完整词所在页：干扰页正文命中 4/5 子词也不返回；自然语言仍走 BM25", () => {
    expect(ids("initial_verify_budget_per_req", 100)).toEqual(["dspark"]);
    expect(ids("initial-verify-budget-per-req", 100)).toEqual(["dspark"]);
    expect(ids("--initial-verify-budget-per-req", 100)).toEqual(["dspark"]);
    expect(ids("initial verify budget per req 怎么调", 100)).toEqual(
      expect.arrayContaining(["dspark", "chunked-prefill"]),
    );
  });

  it("完整词缺席时按同字段高覆盖回退：最高 IDF 词与全部带数字的组成词必须命中", () => {
    expect(ids("verify_budget_per_req", 100)).toEqual(["dspark"]);
    expect(ids("alpha_beta_gamma_v1", 100)).toEqual(["alpha-page"]);
    expect(ids("gamma_alpha_beta_v1", 100)).toEqual(["alpha-page"]);
  });

  it("多段压平词上限 96：32/33/96 字符保留完整词，97 字符不产出，单段超长串仍是一个词", () => {
    const joinedOf = (a: number, b: number) => `${"a".repeat(a)}_${"b".repeat(b)}`;
    for (const [a, b] of [
      [16, 16],
      [16, 17],
      [48, 48],
    ] as const) {
      expect(terms(joinedOf(a, b))).toContain(`${"a".repeat(a)}${"b".repeat(b)}`);
    }
    expect(terms(joinedOf(48, 49))).toEqual(["a".repeat(48), "b".repeat(49)]);
    expect(terms("x".repeat(200))).toEqual(["x".repeat(200)]);
    const longEnv = "VLLM_ASCEND_ENABLE_PREFETCH_MLP_GATE_UP_WEIGHT_LAYERWISE_ASYNC";
    const longIdx = buildIndex([
      mk({ id: "env-page", title: "环境变量", text: `设置 \`${longEnv}=1\` 打开逐层预取。` }),
      mk({ id: "other-page", title: "其他", text: "enable prefetch mlp gate up weight 的泛泛介绍。" }),
    ]);
    expect(retrieve(longEnv, longIdx, { limit: 10 }).map((h) => h.id)).toEqual(["env-page"]);
  });

  it("定向术语扩展只查完整键：二级流水 / 块扩散 / 绑核 / 透明大页 可导航，且不注入 task/queue/enable 子词噪声", () => {
    expect(ids("二级流水是什么")[0]).toBe("ascend-env-and-serve");
    expect(ids("二级流水是什么")).not.toContain("task-scheduler");
    expect(ids("块扩散")[0]).toBe("dspark");
    expect(ids("绑核怎么配")[0]).toBe("cpu-binding");
    expect(ids("透明大页")[0]).toBe("engram-conditional-memory");
    // 静态大页没有对应内容时，不把透明大页页面映射为答案：其分数只来自与裸「大页」相同的普通二元词
    const engramScore = (q: string) =>
      retrieve(q, fullIdx, { limit: 50 }).find((h) => h.id === "engram-conditional-memory")?.score;
    expect(engramScore("静态大页怎么配")).toBe(engramScore("大页怎么配"));
    expect(engramScore("透明大页")).toBeGreaterThan(engramScore("大页怎么配") ?? 0);
    // 原始异常堆栈不触发新增扩展
    const trace = "Traceback (most recent call last): RuntimeError: 二级流水 failed at pipeline stage 42";
    expect(retrieve(trace, fullIdx).map((h) => h.id)).not.toContain("ascend-env-and-serve");
  });

  it("独立复核回归：等价别名、全角横线、--驼峰 / __dunder__、版本号、扩展正则边界与多行 traceback", () => {
    const reg = buildIndex([
      mk({ id: "triton-ascend", title: "Triton Ascend 开发", text: "triton ascend 自定义算子。" }),
      mk({ id: "cann-hccl", title: "CANN 与 HCCL", aliases: ["Triton Ascend"], text: "算子编译栈。" }),
      mk({ id: "dispatch-whole", title: "调度 A", text: "注册 torchdispatch 钩子。" }),
      mk({ id: "dispatch-split", title: "调度 B", text: "torch 的 dispatch 机制。" }),
      mk({ id: "dunder", title: "Dunder", text: "实现 `__torch_dispatch__` 拦截。" }),
      mk({ id: "basics-only", title: "基础", text: "torch 基础。" }),
      mk({ id: "cache-v1", title: "缓存一", text: "enable cache v1 的说明。" }),
      mk({ id: "cache-v2", title: "缓存二", text: "enable cache v2 的说明。" }),
      mk({ id: "engine-tiers", title: "引擎档位", text: "engine_level_1 与 engine_level_2 两档。" }),
      mk({ id: "chunked-cli", title: "分块开关", text: "启动参数 `--enable-chunked-prefill`。" }),
      mk({ id: "chunked-prose", title: "分块介绍", text: "enable chunked prefill 的原理。" }),
      mk({ id: "dflash-owner", title: "草稿方法", aliases: ["DFlash"], text: "DFlash 用块扩散生成草稿。" }),
      mk({ id: "block-basics", title: "块", text: "block 是 KV 的分配单位。" }),
      mk({ id: "queue-env", title: "环境变量", text: "`TASK_QUEUE_ENABLE=1` 打开下发队列。" }),
      mk({ id: "multitask", title: "多任务", text: "multitask queueing latency 观测。" }),
      mk({ id: "static-hp", title: "静态页", text: "设置 nr_hugepages 预留。" }),
      mk({ id: "thp", title: "透明页", text: "调用 madv_hugepage 申请。" }),
    ]);
    const regIds = (q: string) => retrieve(q, reg, { limit: 50 }).map((h) => h.id);
    // 精确命中一页时，名称压平后等价（Triton Ascend）的另一页仍保留
    expect(regIds("triton-ascend")).toEqual(expect.arrayContaining(["triton-ascend", "cann-hccl"]));
    // U+FF0D 全角横线与 ASCII 横线返回同一完整词页
    expect(regIds("torch－dispatch")).toEqual(regIds("torch-dispatch"));
    expect(regIds("torch-dispatch")).toContain("dispatch-whole");
    expect(regIds("torch-dispatch")).not.toContain("dispatch-split");
    expect(regIds("torch\u2212dispatch")).toEqual(regIds("torch-dispatch"));
    // `--驼峰` 与 `__dunder__` 同样只返回完整词所在页
    expect(regIds("--enableChunkedPrefill")).toEqual(regIds("--enable-chunked-prefill"));
    expect(regIds("--enable-chunked-prefill")).toEqual(["chunked-cli"]);
    expect([...regIds("__torch_dispatch__")].sort()).toEqual(["dispatch-whole", "dunder"]);
    expect(regIds("__torch_dispatch__")).not.toContain("basics-only");
    // 不存在的版本号不拿别的版本凑数；带数字段驼峰与下划线一致召回已存在版本
    expect(regIds("enable_cache_v1")).toEqual(["cache-v1"]);
    expect(regIds("EnableCacheV1")).toEqual(["cache-v1"]);
    expect(regIds("enable_cache_v3")).toEqual([]);
    expect(regIds("EnableCacheV3")).toEqual([]);
    expect(regIds("engine_level_3")).toEqual([]);
    // 规则列出的英文写法在复合形式下也能走到扩展；子串（multitask queueing）不触发
    for (const q of ["block diffusion", "block-diffusion", "block_diffusion"])
      expect(regIds(q), q).toContain("dflash-owner");
    expect(regIds("multitask queueing latency")).not.toContain("queue-env");
    // 透明大页（含「大页内存」字样）不触发静态大页规则
    const thp = retrieve("透明大页内存", reg, { limit: 50 });
    expect(thp[0]?.id).toBe("thp");
    expect(thp.map((h) => h.id)).not.toContain("static-hp");
    // 多行 Python traceback 不触发新增扩展
    const trace =
      'Traceback (most recent call last):\n  File "/srv/worker.py", line 17, in run\nValueError: 二级流水';
    expect(regIds(trace)).not.toContain("queue-env");
    // 两端一致
    const regBrowser = deserializeSearchIndex(
      JSON.parse(JSON.stringify(serializeSearchIndex(reg, "f".repeat(64)))),
    );
    for (const q of [
      "triton-ascend",
      "torch－dispatch",
      "--enableChunkedPrefill",
      "__torch_dispatch__",
      "enable_cache_v3",
      "block_diffusion",
      "透明大页内存",
      trace,
    ]) {
      expect(retrieve(q, regBrowser, { limit: 50 }), q).toEqual(retrieve(q, reg, { limit: 50 }));
    }
  });

  it("构建索引与 JSON 往返还原索引对全部新增查询返回逐字段相同的 Hit[]", () => {
    for (const q of [
      "DSP",
      "dspa",
      "dfl",
      "moon",
      "spec",
      "chunk",
      "npu",
      "ds",
      "qw",
      "gl",
      "rf",
      "mo",
      "hc",
      "ac",
      "kv",
      "fa",
      "initial_verify_budget_per_req",
      "verify_budget_per_req",
      "gamma_alpha_beta_v1",
      "initial verify budget per req 怎么调",
      "二级流水是什么",
      "块扩散",
      "绑核怎么配",
      "透明大页",
      "NPU out of memory during capture_model",
    ]) {
      expect(retrieve(q, browserIdx, { limit: 50, expand: true }), q).toEqual(
        retrieve(q, fullIdx, { limit: 50, expand: true }),
      );
    }
  });
});

describe("S1：独立 2 字母领域缩写召回、短词主概念页 #1 排序与长句/堆栈零污染", () => {
  const s1Pages: PageIndex[] = [
    {
      id: "deepseek-v4-1-flash",
      title: "DeepSeek-V4.1-Flash：长历史怎样少存、少重算",
      aliases: ["DeepSeek V4.1 Flash", "CED", "YOCO"],
      summary: "跨层 KV 共享与边界压缩。",
      chapters: ["19"],
      evidence: "I",
      text: "正文。",
    },
    {
      id: "deepseek-serving-case",
      title: "DeepSeek 在线服务部署案例",
      aliases: ["DeepSeek 部署"],
      summary: "生产环境状态编排。",
      chapters: ["19"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "dspark",
      title: "DSpark 投机采样",
      aliases: ["DSpark"],
      summary: "轻量投机解码框架。",
      chapters: ["14"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "hf-model-anatomy",
      title: "模型结构拆解",
      aliases: [],
      summary: "以 Qwen3-8B 为例拆解词表、GQA 与 MLP。",
      chapters: ["00"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "one-request",
      title: "一条请求的七站",
      aliases: ["qwen-request-legacy"],
      summary: "顺着 Qwen3 请求看完整前向。",
      chapters: ["00"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "glm-5-3-flash",
      title: "认识 GLM-5.3-Flash",
      aliases: ["GLM-5.3-Flash 模型结构"],
      summary: "45 层混合 KDA 与稀疏 MLA。",
      chapters: ["00"],
      evidence: "I",
      text: "正文。",
    },
    {
      id: "rfork",
      title: "Rfork 权重零拷贝",
      aliases: ["rfork"],
      summary: "跨进程共享权重页。",
      chapters: ["15"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "mooncake-connector",
      title: "MooncakeConnector 跨机 KV 传输",
      aliases: ["Mooncake"],
      summary: "P/D 分离跨节点传输连接器。",
      chapters: ["11"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "moe",
      title: "混合专家模型 MoE",
      aliases: ["Mixture of Experts"],
      summary: "稀疏激活路由。",
      chapters: ["05"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "cann-hccl",
      title: "CANN 与 HCCL 通信栈",
      aliases: ["HCCL"],
      summary: "昇腾集合通信库。",
      chapters: ["13"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "collective-communication",
      title: "集合通信原语",
      aliases: ["Collective Communication"],
      summary: "AllReduce、AllGather 与 ReduceScatter。",
      chapters: ["13"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "acl-graph",
      title: "ACL Graph 静态图捕获",
      aliases: ["ACLGraph"],
      summary: "降低算子下发开销。",
      chapters: ["09"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "ascend-config-system",
      title: "AscendConfig 配置体系",
      aliases: ["additional_config"],
      summary: "昇腾插件附加配置总入口。",
      chapters: ["07"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "kv-cache-quantization",
      title: "KV cache 量化：省显存",
      aliases: ["C8", "FA 量化"],
      summary: "把 KV 压成 INT8。",
      chapters: ["08"],
      evidence: "C",
      relations: [{ to: "kv-cache", kind: "builds-on", note: "依赖 KV cache 基础机制" }],
      text: "正文。",
    },
    {
      id: "kv-cache",
      title: "KV cache：把算过的历史存下来",
      aliases: ["键值缓存", "Key-Value Cache", "历史缓存", "注意力缓存", "kv_cache", "KV 显存", "缓存块机制"],
      summary: "避免逐字生成时重算历史 K/V。",
      chapters: ["02"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "ascend-flash-attention",
      title: "昇腾注意力算子族：FA / FIA / PA / FA3",
      aliases: [
        "FlashAttention",
        "FusedInferAttentionScore",
        "PagedAttention 算子",
        "Ascend Attention Backend",
        "npu_PromptFlashAttention",
        "npu_IncreFlashAttention",
      ],
      summary: "昇腾融合注意力算子总览。",
      chapters: ["06"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "tensor-parallel",
      title: "张量并行 Tensor Parallel",
      aliases: ["TP", "列切与行切"],
      summary: "单层矩阵跨卡切分。",
      chapters: ["04"],
      evidence: "C",
      text: "正文。",
    },
    {
      id: "fine-grained-tp",
      title: "细粒度 TP",
      aliases: ["Fine-grained TP"],
      summary: "局部模块独立 TP 度。",
      chapters: ["04"],
      evidence: "C",
      text: "正文。",
    },
  ];
  const s1Idx = buildIndex(s1Pages);
  const s1BrowserIdx = deserializeSearchIndex(
    JSON.parse(JSON.stringify(serializeSearchIndex(s1Idx, "a".repeat(64)))),
  );

  it("ds / qw / gl / rf / mo / hc / ac 独立两字母输入精准召回对应领域核心页且序列化一致", () => {
    expect(
      retrieve("ds", s1Idx)
        .slice(0, 3)
        .map((h) => h.id),
    ).toEqual(["deepseek-v4-1-flash", "deepseek-serving-case", "dspark"]);
    expect(retrieve("qw", s1Idx).map((h) => h.id)).toContain("hf-model-anatomy");
    expect(retrieve("qw", s1Idx).map((h) => h.id)).toContain("one-request");
    expect(retrieve("gl", s1Idx)[0]?.id).toBe("glm-5-3-flash");
    expect(retrieve("rf", s1Idx)[0]?.id).toBe("rfork");
    expect(
      retrieve("mo", s1Idx)
        .slice(0, 2)
        .map((h) => h.id),
    ).toEqual(["mooncake-connector", "moe"]);
    expect(
      retrieve("hc", s1Idx)
        .slice(0, 2)
        .map((h) => h.id),
    ).toEqual(["cann-hccl", "collective-communication"]);
    expect(
      retrieve("ac", s1Idx)
        .slice(0, 2)
        .map((h) => h.id),
    ).toEqual(["acl-graph", "ascend-config-system"]);
    for (const q of ["ds", "qw", "gl", "rf", "mo", "hc", "ac", "kv", "fa", "tp"]) {
      expect(retrieve(q, s1BrowserIdx), q).toEqual(retrieve(q, s1Idx));
    }
  });

  it("kv 与 fa 在长别名稀释下仍把主概念总纲页排在 #1，且停用词与普通英文前两字母零误召回", () => {
    expect(retrieve("kv", s1Idx)[0]?.id).toBe("kv-cache");
    expect(retrieve("fa", s1Idx)[0]?.id).toBe("ascend-flash-attention");
    expect(retrieve("tp", s1Idx)[0]?.id).toBe("tensor-parallel");
    for (const stop of ["in", "on", "to", "of", "or", "if", "is", "by", "at"]) {
      expect(retrieve(stop, s1Idx), stop).toEqual([]);
    }
  });

  it("多词英文句子、C++ 日志与 Python traceback 内嵌 2 字母词绝不触发领域缩写扩展", () => {
    const trace = [
      "Traceback (most recent call last):",
      '  File "/workspace/ds/qw/gl/mo_worker.py", line 42, in hc_ac_step',
      "    rf = run_step(ds, qw, gl, mo, hc, ac)",
      "RuntimeError: worker_ac.cpp:88 unexpected null pointer",
    ].join("\n");
    const traceIds = retrieve(trace, s1Idx, { limit: 20 }).map((h) => h.id);
    expect(traceIds).toEqual([]);
    expect(retrieve("ds qw gl rf mo hc ac in multi word sentence", s1Idx)).toEqual([]);
  });

  it("Track-A Red-Team 回归：P1-2 无标点断言/版本号澄清、P2-6 >8 页词首截断、P2-7 w8/fp/bf/mx 精度短词、P2-8 全角与零宽字符", () => {
    // P1-2: 无句尾标点的陈述断言必须判未引用，含版本号点号的纯澄清问句放行
    expect(citationCheck("TP 将一个张量分片")).toMatchObject({ cited: false, selfDeclaredUncovered: false });
    expect(citationCheck("What does v0.30 mean?")).toMatchObject({
      cited: true,
      selfDeclaredUncovered: false,
    });
    expect(citationCheck("你是想看 v0.30.0 的实现，还是 main 分支？")).toMatchObject({
      cited: true,
      selfDeclaredUncovered: false,
    });
    expect(citationCheck("TP 将一个张量分片\n你是想看哪一版？")).toMatchObject({ cited: false });

    // P2-6: 10 篇 rfork* 候选页超过 8 页扇出时，输入第 3 个字母 rfo 仍保留前 8 强而非归零
    const tenRforkPages: PageIndex[] = [
      {
        id: "rfork",
        title: "Rfork 权重零拷贝总览",
        aliases: ["rfork"],
        summary: "总纲。",
        chapters: ["15"],
        evidence: "C",
        text: "正文。",
      },
      ...Array.from({ length: 9 }, (_, i) => ({
        id: `rfork-sub-${i + 1}`,
        title: `Rfork 子页 ${i + 1}`,
        aliases: [`rfork_sub_${i + 1}`],
        summary: "子机制。",
        chapters: ["15"],
        evidence: "C",
        text: "正文。",
      })),
    ];
    const tenIdx = buildIndex(tenRforkPages);
    const rfoHits = retrieve("rfo", tenIdx, { limit: 8 });
    expect(rfoHits.length).toBeGreaterThan(0);
    expect(rfoHits[0]?.id).toBe("rfork");

    // P2-7 & P2-8: w8 / fp / bf / mx 独立短查询与全角 ＴＰ、零宽字符 k\u200Bv
    const quantIdx = buildIndex([
      ...s1Pages,
      {
        id: "quantization",
        title: "W8A8 与 Ascend 量化",
        aliases: ["W8A8", "W4A8", "MXFP8"],
        summary: "把 FP16 / BF16 权重压到 W8A8。",
        chapters: ["08"],
        evidence: "C",
        text: "正文。",
      },
      {
        id: "low-precision-formats",
        title: "BF16、INT8、FP8 与 FP4 数值格式",
        aliases: ["FP8", "BF16", "MXFP4"],
        summary: "低精度浮点格式对比。",
        chapters: ["08"],
        evidence: "C",
        text: "正文。",
      },
    ]);
    expect(retrieve("w8", quantIdx).map((h) => h.id)).toContain("quantization");
    expect(retrieve("w4", quantIdx).map((h) => h.id)).toContain("quantization");
    expect(retrieve("fp", quantIdx)[0]?.id).toBe("low-precision-formats");
    expect(retrieve("bf", quantIdx)[0]?.id).toBe("low-precision-formats");
    expect(retrieve("mx", quantIdx)[0]?.id).toBe("low-precision-formats");
    expect(retrieve("ＴＰ", quantIdx)[0]?.id).toBe("tensor-parallel");
    expect(retrieve("k\u200Bv", quantIdx)[0]?.id).toBe("kv-cache");
    expect(retrieve("r\u200Df\uFEFFo", tenIdx)[0]?.id).toBe("rfork");
  });
});

describe("search index fast envelope validation & named-topic substring pre-check", () => {
  it("validates structural header/postings invariants without Zod per-int overhead and rejects corrupted indexes", () => {
    const rev = "b".repeat(64);
    const valid = serializeSearchIndex(index, rev);
    expect(validateSearchIndexEnvelope(valid).revision).toBe(rev);
    expect(deserializeSearchIndex(valid).pages.length).toBe(index.pages.length);

    // Reject invalid envelope / header / page metadata element types / fieldLen / postings stride / TF / page index
    expect(() => validateSearchIndexEnvelope(null)).toThrow(/根节点/);
    expect(() => validateSearchIndexEnvelope({ ...valid, version: 2 })).toThrow(/版本/);
    expect(() => validateSearchIndexEnvelope({ ...valid, revision: "not-hex" })).toThrow(/revision/);
    expect(() => validateSearchIndexEnvelope({ ...valid, fieldLen: [] })).toThrow(/字段长度/);
    expect(() => validateSearchIndexEnvelope({ ...valid, avgLen: [1, 2] })).toThrow(/avgLen/);
    expect(() => validateSearchIndexEnvelope({ ...valid, postings: [] })).toThrow(/postings/);
    expect(() =>
      validateSearchIndexEnvelope({
        ...valid,
        pages: [{ ...valid.pages[0]!, file: 123 as unknown as string }, ...valid.pages.slice(1)],
      }),
    ).toThrow(/页面元数据/);
    expect(() =>
      validateSearchIndexEnvelope({
        ...valid,
        pages: [{ ...valid.pages[0]!, legacyIds: [123 as unknown as string] }, ...valid.pages.slice(1)],
      }),
    ).toThrow(/页面元数据/);
    expect(() =>
      validateSearchIndexEnvelope({
        ...valid,
        pages: [{ ...valid.pages[0]!, aliases: [""] }, ...valid.pages.slice(1)],
      }),
    ).toThrow(/页面元数据/);
    expect(() =>
      deserializeSearchIndex({ ...valid, postings: { ...valid.postings, broken: [0, 1, 2] } }),
    ).toThrow(/倒排长度/);
    expect(() =>
      deserializeSearchIndex({ ...valid, postings: { ...valid.postings, oob: [999, 1, 0, 0] } }),
    ).toThrow(/越界页面下标/);
    expect(() =>
      deserializeSearchIndex({ ...valid, postings: { ...valid.postings, nanIdx: [Number.NaN, 1, 0, 0] } }),
    ).toThrow(/越界页面下标/);
    expect(() =>
      deserializeSearchIndex({ ...valid, postings: { ...valid.postings, floatIdx: [0.5, 1, 0, 0] } }),
    ).toThrow(/越界页面下标/);
    expect(() =>
      deserializeSearchIndex({ ...valid, postings: { ...valid.postings, negTf: [0, -1, 0, 0] } }),
    ).toThrow(/词频/);
    expect(() =>
      deserializeSearchIndex({ ...valid, postings: { ...valid.postings, floatTf: [0, 0, 1.5, 0] } }),
    ).toThrow(/词频/);
    expect(() =>
      deserializeSearchIndex({
        ...valid,
        postings: { ...valid.postings, strTf: [0, 0, 0, "2" as unknown as number] },
      }),
    ).toThrow(/词频/);
  });

  it("substring pre-check preserves exact embedded name matching and word-boundary exclusions", () => {
    const idx = buildIndex([
      {
        id: "fia-op",
        title: "FIA Operator",
        aliases: ["fia", "键值缓存架构", "--enforce-eager"],
        summary: "昇腾融合注意力算子。",
        chapters: ["06"],
        evidence: "C",
        text: "正文。",
      },
      {
        id: "other-page",
        title: "Other Page",
        aliases: [],
        summary: "无关页。",
        chapters: ["00"],
        evidence: "C",
        text: "这里提到 fiax 拼写变体。",
      },
    ]);
    // Embedded exact ASCII name, CLI flag, and 4+ char Chinese alias still trigger named match
    expect(retrieve("如何排查 fia 算子异常", idx)[0]?.id).toBe("fia-op");
    expect(retrieve("启动时加 --enforce-eager 会怎样", idx)[0]?.id).toBe("fia-op");
    expect(retrieve("为什么键值缓存架构能加速 decode", idx)[0]?.id).toBe("fia-op");
    // Word boundary guard still blocks partial suffix match ("fiax" contains "fia" but must NOT named-match)
    expect(retrieve("fiax 报错", idx)[0]?.id).toBe("other-page");
  });

  it("v2 tiered search index round-trips with exact score parity, preserves CJK df=1 & symbols, and rejects corrupted envelopes", async () => {
    const rev = "d".repeat(64);
    const encoded = encodeTieredSearchIndex(index, rev);
    expect(encoded.tier0.version).toBe(2);
    expect(encoded.tier0.shardCount).toBe(SEARCH_SHARD_COUNT);
    expect(Object.keys(encoded.shards)).toHaveLength(SEARCH_SHARD_COUNT);

    // Lossless pruning boundaries: never prune CJK bigrams, commit hashes (<64), hex error codes, or CLI/env flags
    expect(shouldPruneBodyOnlyTerm("ab")).toBe(true);
    expect(shouldPruneBodyOnlyTerm(`sha256${"a".repeat(64)}`)).toBe(true);
    expect(shouldPruneBodyOnlyTerm("l12l345")).toBe(true);
    expect(shouldPruneBodyOnlyTerm("脊点")).toBe(false);
    expect(shouldPruneBodyOnlyTerm("0x26")).toBe(false);
    expect(shouldPruneBodyOnlyTerm("507015")).toBe(false);
    expect(shouldPruneBodyOnlyTerm("c09d3e20")).toBe(false);
    expect(shouldPruneBodyOnlyTerm("w8")).toBe(false);
    expect(shouldPruneBodyOnlyTerm("l1")).toBe(false);

    const session = createTieredIndexSession({
      expectedRevision: rev,
      loadTier0: async () => JSON.parse(JSON.stringify(encoded.tier0)),
      loadShard: async (hex) => JSON.parse(JSON.stringify(encoded.shards[hex])),
    });
    for (const q of ["kv-cache", "分页缓存", "layer share", "RoPE", "AllReduce"]) {
      const tieredHits = await session.retrieve(q, { limit: 5, expand: true });
      expect(tieredHits, q).toEqual(retrieve(q, index, { limit: 5, expand: true }));
    }

    // Corrupted Tier-0 and Tier-1 envelopes are strictly rejected
    expect(() => validateTier0Envelope(null)).toThrow(/根节点/);
    expect(() => validateTier0Envelope({ ...encoded.tier0, version: 1 })).toThrow(/版本/);
    expect(() => validateTier0Envelope({ ...encoded.tier0, shardCount: 32 })).toThrow(/分片数/);
    expect(() => validateTier1ShardEnvelope({ ...encoded.shards["00"]!, bucket: 99 })).toThrow(/桶号/);
    expect(() => validateTier1ShardEnvelope(encoded.shards["00"]!, 1)).toThrow(/桶号不匹配/);
    const decodedTier0 = decodeTier0Index(encoded.tier0);
    expect(() => mergeTier1Shard(decodedTier0, { ...encoded.shards["00"]!, bodyPackedB64: "!!!" })).toThrow();
  });

  it("degrades gracefully to Tier-0 + succeeded shards on partial Tier-1 shard failure, and throws only when all shards fail with zero Tier-0 hits", async () => {
    const rev = "f".repeat(64);
    const localIdx = buildIndex([
      {
        id: "kv-cache",
        title: "KV Cache 显存预算",
        aliases: ["kv-budget"],
        summary: "管理键值缓存。",
        chapters: ["02"],
        evidence: "C",
        text: "正文独有标记 alpha_shard_token 与 beta_shard_token。",
      },
    ]);
    const encoded = encodeTieredSearchIndex(localIdx, rev);

    // 1. Tier-0 already hits "kv-cache"; even if every Tier-1 shard fails, Tier-0 hits are preserved
    const tier0Resilient = createTieredIndexSession({
      expectedRevision: rev,
      loadTier0: async () => JSON.parse(JSON.stringify(encoded.tier0)),
      loadShard: async () => {
        throw new Error("503 shard unavailable");
      },
    });
    const degradedTier0Hits = await tier0Resilient.retrieveProgressive("kv-cache alpha_shard_token", {
      onTier0: () => {},
    });
    expect(degradedTier0Hits[0]?.id).toBe("kv-cache");

    // 2. Body-only query with 2 buckets where 1 succeeds and 1 fails still returns hits from the succeeded shard
    let failFirst = true;
    const partialResilient = createTieredIndexSession({
      expectedRevision: rev,
      loadTier0: async () => JSON.parse(JSON.stringify(encoded.tier0)),
      loadShard: async (hex) => {
        if (failFirst) {
          failFirst = false;
          throw new Error("transient shard error");
        }
        return JSON.parse(JSON.stringify(encoded.shards[hex]));
      },
    });
    const partialHits = await partialResilient.retrieve("alpha_shard_token beta_shard_token");
    expect(partialHits.map((h) => h.id)).toEqual(["kv-cache"]);

    // 3. Body-only query where ALL shards fail and Tier-0 has zero hits surfaces the error so UI can retry
    const allFailSession = createTieredIndexSession({
      expectedRevision: rev,
      loadTier0: async () => JSON.parse(JSON.stringify(encoded.tier0)),
      loadShard: async () => {
        throw new Error("offline shard 503");
      },
    });
    await expect(allFailSession.retrieve("alpha_shard_token")).rejects.toThrow("offline shard 503");
  });

  it("A2.1: fullwidth title exact match, Q/K/V & K/V & P/D slash compounds, and exact-hit colloquial-shard skip", async () => {
    const rev = "a".repeat(64);
    const idx = buildIndex([
      {
        id: "kv-cache-memory-profiling",
        title: "KV Cache 显存预算：冷启动第 7 步逐项扣算（Ascend）",
        aliases: ["kv-budget"],
        summary: "冷启动显存预算。",
        chapters: ["02"],
        evidence: "C",
        text: "正文讨论 K/V 缓存分配与显存预算。",
      },
      {
        id: "attention-qkv",
        title: "Attention QKV 投影与多头切分",
        aliases: [],
        summary: "Q/K/V 线性投影与多头并行。",
        chapters: ["02"],
        evidence: "C",
        text: "Q/K/V 矩阵乘法与 P/D 分离前向。",
      },
      {
        id: "pd-disaggregation",
        title: "PD 分离架构",
        aliases: ["Prefill/Decode 分离"],
        summary: "P/D 物理拆池。",
        chapters: ["05"],
        evidence: "C",
        text: "跨池 KV 传输。",
      },
    ]);

    // 1. Fullwidth Chinese punctuation exact title match ranks #1 with how === "exact"
    const exactFull = retrieve("KV Cache 显存预算：冷启动第 7 步逐项扣算（Ascend）", idx);
    expect(exactFull[0]).toMatchObject({ id: "kv-cache-memory-profiling", how: "exact" });
    const exactHalf = retrieve("KV Cache 显存预算:冷启动第 7 步逐项扣算(Ascend)", idx);
    expect(exactHalf[0]).toMatchObject({ id: "kv-cache-memory-profiling", how: "exact" });

    // 2. Compound slash terms map Q/K/V -> qkv, K/V -> kv, P/D -> pd without polluting file paths
    expect(terms("Q/K/V 投影")).toContain("qkv");
    expect(terms("K/V 头")).toContain("kv");
    expect(terms("P/D 分离")).toContain("pd");
    expect(terms("src/p/d/worker.py")).not.toContain("pd");
    expect(retrieve("Q/K/V", idx)[0]?.id).toBe("attention-qkv");
    expect(retrieve("P/D", idx)[0]?.id).toBe("pd-disaggregation");

    // 3. Exact Tier-0 hit skips fetching colloquial-expansion shards
    const encoded = encodeTieredSearchIndex(idx, rev);
    const requestedBuckets: string[] = [];
    const session = createTieredIndexSession({
      expectedRevision: rev,
      loadTier0: async () => JSON.parse(JSON.stringify(encoded.tier0)),
      loadShard: async (hex) => {
        requestedBuckets.push(hex);
        return JSON.parse(JSON.stringify(encoded.shards[hex]));
      },
    });
    const hits = await session.retrieve("kv-budget");
    expect(hits[0]).toMatchObject({ id: "kv-cache-memory-profiling", how: "exact" });
    expect(requestedBuckets.length).toBeLessThanOrEqual(2);
  });

  it("Wave 2 P2-6 / P3-1 / P3-2: strips shared namespace prefix in sameish(), boosts -tp 4 / --tp=8 / TP 算, supports 1-char CJK title fallback without unigram postings, and resolves EZ9999 / EH9999 / 507018 fault codes", async () => {
    const wave2Idx = buildIndex([
      {
        id: "enable-force-eplb",
        title: "enable_force_eplb",
        type: "param",
        aliases: ["--additional-config.enable_force_eplb", "additional_config.enable_force_eplb"],
        summary: "强制开启专家负载均衡重排。",
        chapters: ["05"],
        evidence: "C",
        text: "配置 additional_config 中的 enable_force_eplb。",
      },
      {
        id: "tensor-layout",
        title: "ND 与 NZ 内存排布",
        type: "concept",
        aliases: ["enable_nz", "VLLM_ASCEND_ENABLE_NZ"],
        summary: "FRACTAL_NZ 分块重排。",
        chapters: ["06"],
        evidence: "C",
        text: "开启 enable_nz 重排权重布局。",
      },
      {
        id: "additional-config",
        title: "--additional-config",
        type: "param",
        aliases: ["additional_config"],
        summary: "昇腾附加配置 JSON 入口。",
        chapters: ["07"],
        evidence: "C",
        text: "通过 --additional-config 传入图模式与调度附加选项。",
      },
      {
        id: "acl-graph",
        title: "ACLGraph 静态图捕获",
        type: "feature",
        aliases: ["图模式", "ACLGraph"],
        summary: "开启静态图捕获降低下发开销。",
        chapters: ["09"],
        evidence: "C",
        text: "enable graph 录图机制与 PIECEWISE 降级。",
      },
      {
        id: "tensor-parallel",
        title: "张量并行 Tensor Parallel",
        type: "concept",
        aliases: ["TP", "--tensor-parallel-size"],
        summary: "单层权重按列切与按行切。",
        chapters: ["04"],
        evidence: "C",
        text: "启动时指定 -tp 4 或 --tensor-parallel-size 8。",
      },
      {
        id: "finegrained-tp-config",
        title: "finegrained_tp_config",
        type: "param",
        aliases: ["finegrained-tp"],
        summary: "局部子模块独立 TP 度。",
        chapters: ["04"],
        evidence: "C",
        text: "覆盖局部模块 tp 配置。",
      },
      {
        id: "ai-core",
        title: "AI Core：Cube 与 Vector 计算核",
        type: "concept",
        aliases: ["AICore"],
        summary: "昇腾芯片计算核心。",
        chapters: ["06"],
        evidence: "C",
        text: "每个 AI Core 包含矩阵与向量单元。",
      },
      {
        id: "block-table",
        title: "块表 Block Table",
        type: "concept",
        aliases: ["逻辑块到物理块映射"],
        summary: "PagedAttention 块寻址表。",
        chapters: ["03"],
        evidence: "C",
        text: "把逻辑块号翻译为物理块号。",
      },
      {
        id: "inference-troubleshooting",
        title: "多卡推理排障总纲",
        type: "concept",
        aliases: ["首错定位"],
        summary: "剥离次生等待定位首错 Rank。",
        chapters: ["18"],
        evidence: "C",
        text: "按时间戳排查首错日志。",
      },
      {
        id: "cann-hccl",
        title: "CANN 与 HCCL 通信栈",
        type: "concept",
        aliases: ["HCCL"],
        summary: "跨卡与跨机 RoCE 建链及集合通信。",
        chapters: ["13"],
        evidence: "C",
        text: "排查 HCCL_IF_IP 与网卡路由。",
      },
      {
        id: "ascend-runtime-and-tuning",
        title: "Ascend Runtime 与底层调优",
        type: "concept",
        aliases: ["ACL Runtime"],
        summary: "ACL 运行时流、事件与驱动排障。",
        chapters: ["16"],
        evidence: "C",
        text: "ACL runtime 错误码核查。",
      },
    ]);

    // P2-6: `--additional-config.enable_graph` must NEVER fuzzy-match `enable-force-eplb` or short `enable_nz` via shared prefix
    const addCfgGraphHits = retrieve("--additional-config.enable_graph", wave2Idx);
    expect(addCfgGraphHits[0]?.id).toBe("acl-graph");
    expect(addCfgGraphHits.find((h) => h.id === "enable-force-eplb")?.how).not.toBe("fuzzy");
    expect(addCfgGraphHits.find((h) => h.id === "tensor-layout")?.how).not.toBe("fuzzy");
    // Real prefix typo on `enable_force_eplb` still fuzzy-matches cleanly
    expect(retrieve("--additional-config.enable_force_epl", wave2Idx)[0]?.id).toBe("enable-force-eplb");
    // Dotted hallucinated leaf still returns empty
    expect(retrieve("--additional-config.quorvex", wave2Idx)).toEqual([]);

    // P3-1a: `-tp 4`, `--tp=8`, and `TP 算` boost primary concept `tensor-parallel` to #1
    for (const q of ["-tp 4", "--tp=8", "TP 算"]) {
      expect(retrieve(q, wave2Idx)[0]?.id, q).toBe("tensor-parallel");
    }

    // P3-1b: Standalone 1-char CJK queries hit title/alias pages while `terms()` emits zero 1-char unigrams
    expect(terms("核")).toEqual([]);
    expect(retrieve("核", wave2Idx)[0]?.id).toBe("ai-core");
    expect(retrieve("块", wave2Idx)[0]?.id).toBe("block-table");
    expect(retrieve("图", wave2Idx)[0]?.id).toBe("acl-graph");

    // P3-2: Shared fault signatures (`EZ9999` / `EH9999` / `507018` / `KV-PREEMPT`) resolve deterministically
    // across both full index and cold TieredIndexSession without compound-filter pruning or history dependence
    const faultWaveIdx = buildIndex([
      ...wave2Idx.pages,
      {
        id: "inference-performance-troubleshooting",
        title: "推理性能排障",
        type: "concept",
        aliases: [],
        summary: "定位吞吐与延迟瓶颈。",
        chapters: ["18"],
        evidence: "C",
        text: "观察 num_preemptions_total 持续上升与 KV 抢占重算风暴。",
      },
      {
        id: "kv-cache-memory-profiling",
        title: "KV Cache 显存预算",
        type: "concept",
        aliases: [],
        summary: "冷启动第 7 步预算扣减。",
        chapters: ["02"],
        evidence: "C",
        text: "KV cache 池容量与余量。",
      },
      {
        id: "recompute-cpu-offload",
        title: "重算与 CPU Offload",
        type: "concept",
        aliases: ["kv_preempt_hint"],
        summary: "抢占后重算或卸载至主机内存。",
        chapters: ["11"],
        evidence: "C",
        text: "当 kv 空间不足时触发 preempt。",
      },
    ]);
    const ez9999Hits = retrieve("EZ9999", faultWaveIdx);
    expect(ez9999Hits[0]?.id).toBe("inference-troubleshooting");
    expect(ez9999Hits[0]?.how).toBe("keyword");
    expect(retrieve("EH9999", faultWaveIdx)[0]?.id).toBe("cann-hccl");
    const aicpu507018Hits = retrieve("507018", faultWaveIdx);
    expect(aicpu507018Hits[0]?.id).toBe("cann-hccl");
    expect(aicpu507018Hits[0]?.how).toBe("keyword");
    expect(
      retrieve("KV-PREEMPT", faultWaveIdx)
        .slice(0, 2)
        .map((h) => h.id),
    ).toEqual(["inference-performance-troubleshooting", "kv-cache-memory-profiling"]);

    const faultRev = "e".repeat(64);
    const faultEncoded = encodeTieredSearchIndex(faultWaveIdx, faultRev);
    const coldSession = createTieredIndexSession({
      expectedRevision: faultRev,
      loadTier0: async () => JSON.parse(JSON.stringify(faultEncoded.tier0)),
      loadShard: async (hex) => JSON.parse(JSON.stringify(faultEncoded.shards[hex])),
    });
    const coldPreemptHits = await coldSession.retrieve("error: KV-PREEMPT", { limit: 5 });
    expect(coldPreemptHits.slice(0, 2).map((h) => h.id)).toEqual([
      "inference-performance-troubleshooting",
      "kv-cache-memory-profiling",
    ]);
  });
});
