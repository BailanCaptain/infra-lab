/**
 * A0 视觉事实守恒登记表（VisualFact）。
 *
 * 弥补 `scripts/wiki/fact-disposition.ts` 跳过 `wiki-diagram` 与 `wiki-scene` 围栏的制度缺口：
 * 1. 全量登记现役 14 篇共 16 处 `wiki-scene` 的页面 ID、围栏、全部公共锚点、媒介裁决与默认算例；
 * 2. 逐格冻结全部 16 处场景的真实状态与数学输入输出（含 TP/DP/EP/PP/SP/PCP/DCP/Attention/BlockTable/PD/Offload/mHC/SwiGLU/TokenFlow/Collective）；
 * 3. 登记首批核心 2D SVG 的结构化出现次数、数值频次与正文咬合不变量；
 * 4. 以受控 `local-scene:<path>#<symbol>` 引用本地真实计算源码（测试同时校验文件存在与符号存在）。
 */

export type VisualFactMediaDecision = "webgl" | "2d-migration" | "static-svg";

export interface VisualFactCheckpoint {
  readonly phase: string;
  readonly expected: unknown;
}

export interface VisualFact {
  readonly pageId: string;
  readonly scene: string;
  readonly anchors: readonly string[];
  readonly mediaDecision: VisualFactMediaDecision;
  readonly preset: string;
  readonly inputs: unknown;
  readonly checkpoints: readonly VisualFactCheckpoint[];
  readonly output: unknown;
  readonly evidence: readonly string[];
}

export interface DiagramTextCountAssertion {
  readonly text: string;
  readonly count: number;
}

export interface DiagramVisualFact {
  readonly pageId: string;
  readonly diagramId: string;
  readonly file: string;
  readonly mustContain?: readonly string[];
  readonly mustNotContain?: readonly string[];
  /** 针对 SVG 节点内精确文本出现次数的断言（避免裸 toContain 漏掉单个被改坏的格子/标签） */
  readonly exactTextCounts?: readonly DiagramTextCountAssertion[];
  readonly mustContainProse?: readonly string[];
  readonly mustNotContainProse?: readonly string[];
  readonly evidence: readonly string[];
}

export const SCENE_VISUAL_FACTS: readonly VisualFact[] = [
  {
    pageId: "one-request",
    scene: "token-flow",
    anchors: [
      "scene-token-flow",
      "scene-token-flow-0",
      "scene-token-flow-1",
      "scene-token-flow-2",
      "scene-token-flow-3",
    ],
    mediaDecision: "webgl",
    preset: "r1-4-chapters-8-stations",
    inputs: {
      tokens: ["p₀", "p₁", "p₂", "p₃"],
      sentence: "请用一句话解释 KV cache。",
      structureIds: ["api", "engine", "embed", "layers", "client", "cache", "sample", "head"],
    },
    checkpoints: [
      { phase: "edges-count", expected: 11 },
      { phase: "journey-seconds", expected: 105 },
    ],
    output: {
      batches: [
        { ids: ["y₀"], text: "先" },
        { ids: ["y₁", "y₂"], text: "解释缓存作用。" },
        { ids: ["y₃", "y₄", "y₅", "y₆"], text: "</think>KV cache 复用历史信息，减少重复计算。" },
      ],
    },
    evidence: ["local-scene:src/app/wiki/scene-request-data.ts#REQUEST_STRUCTURE"],
  },
  {
    pageId: "glm-5-3-flash",
    scene: "model-compute:0",
    anchors: ["scene-model-compute-0"],
    mediaDecision: "webgl",
    preset: "mhc-pre-4-streams",
    inputs: {
      streams: [
        [1, 2, 3, 4],
        [1, 2, 5, 8],
        [3, 6, 3, 8],
        [3, 6, 5, 12],
      ],
      pre: [0.25, 0.25, 0.25, 0.25],
    },
    checkpoints: [
      { phase: "merged", expected: [2, 4, 4, 8] },
      { phase: "rms", expected: 5 },
    ],
    output: { normalized: [0.4, 0.8, 0.8, 1.6] },
    evidence: ["local-scene:src/app/wiki/scene-residual-data.ts#RESIDUAL_EXAMPLE"],
  },
  {
    pageId: "glm-5-3-flash",
    scene: "model-compute:3",
    anchors: ["scene-model-compute-3"],
    mediaDecision: "webgl",
    preset: "mhc-post-writeback",
    inputs: {
      comb: [
        [0.5, 0.5, 0, 0],
        [0, 0.5, 0.5, 0],
        [0, 0, 0.5, 0.5],
        [0.5, 0, 0, 0.5],
      ],
      post: [0.25, 0.5, 0.75, 1],
      delta: [2, -2, 4, -4],
    },
    checkpoints: [
      {
        phase: "mixed",
        expected: [
          [1, 2, 4, 6],
          [2, 4, 4, 8],
          [3, 6, 4, 10],
          [2, 4, 4, 8],
        ],
      },
    ],
    output: {
      streams: [
        [1.5, 1.5, 5, 5],
        [3, 3, 6, 6],
        [4.5, 4.5, 7, 7],
        [4, 2, 8, 4],
      ],
    },
    evidence: ["local-scene:src/app/wiki/scene-residual-data.ts#RESIDUAL_EXAMPLE"],
  },
  {
    pageId: "mlp-residual-norm",
    scene: "model-compute:2",
    anchors: ["scene-model-compute-2"],
    mediaDecision: "webgl",
    preset: "swiglu-4-6-4",
    inputs: { x: [0.85, 1.13, 0.5, -0.75] },
    checkpoints: [
      { phase: "gate", expected: [2.48, -4.99, 0.03, -0.12, 2.1, 0.88] },
      { phase: "up", expected: [1.63, 2.48, -2.95, -0.16, -0.53, -0.47] },
      { phase: "silu", expected: [2.29, -0.03, 0.02, -0.06, 1.87, 0.62] },
      { phase: "product", expected: [3.73, -0.07, -0.06, 0.01, -0.99, -0.29] },
    ],
    output: [3.44, -1.13, 4.38, -4.49],
    evidence: ["local-scene:src/app/wiki/scene-compute-data.ts#FFN"],
  },
  {
    pageId: "attention-qkv",
    scene: "inference-mechanism:0",
    anchors: ["scene-inference-mechanism-0"],
    mediaDecision: "2d-migration",
    preset: "8pos-4ch-q2",
    inputs: { query: [2, 0, 0, 0], positions: 8, channels: 4 },
    checkpoints: [
      { phase: "unnormalized-total", expected: 8 },
      { phase: "even-odd-local-ch0", expected: [10, 30] },
    ],
    output: [25, 15, 12.5, 7.5],
    evidence: [
      "local-scene:src/app/wiki/scene-inference.ts#ATTENTION",
      "local-scene:src/app/wiki/scene-parallel-mechanisms.ts#DCP_QUERY",
    ],
  },
  {
    pageId: "block-table",
    scene: "inference-mechanism:1",
    anchors: ["scene-inference-mechanism-1"],
    mediaDecision: "webgl",
    preset: "blocks-7-2-9-p6",
    inputs: { blockSize: 4, blockTable: [7, 2, 9], position: 6 },
    checkpoints: [
      { phase: "row-values", expected: [6, 7, 8, 9] },
      {
        phase: "ownership-refs",
        expected: { initial: [1, 1, 1], shared: [2, 1, 1], afterA: [1, 0, 0], afterB: [0, 0, 0] },
      },
    ],
    output: { slot: 10 },
    evidence: ["local-scene:src/app/wiki/scene-inference.ts#KV_BLOCKS"],
  },
  {
    pageId: "pd-disaggregation",
    scene: "inference-mechanism:2",
    anchors: ["scene-inference-mechanism-2"],
    mediaDecision: "2d-migration",
    preset: "mooncake-v1-blocks-7-12-to-3-5",
    inputs: { prefillBlocks: [7, 12], decodeBlocks: [3, 5], blockSize: 2 },
    checkpoints: [
      {
        phase: "stages",
        expected: ["源块先保留", "D 分目的块", "拉取第一块", "拉取第二块", "确认后释放", "D 接着计算"],
      },
    ],
    output: { finalHandoff: { allocated: true, received: [true, true], released: true, resumed: true } },
    evidence: ["local-scene:src/app/wiki/scene-inference.ts#pdHandoff"],
  },
  {
    pageId: "kv-cache-cpu-offload",
    scene: "inference-mechanism:6",
    anchors: ["scene-inference-mechanism-6"],
    mediaDecision: "2d-migration",
    preset: "offload-2-7-to-0-1-to-9-10",
    inputs: {
      npuData: [
        [0, 1, 2, 3],
        [1, 2, 3, 4],
        [2, 3, 4, 5],
        [3, 4, 5, 6],
      ],
      overwriteC: [
        [9, 8, 9, 8],
        [8, 7, 8, 7],
        [7, 6, 7, 6],
        [6, 5, 6, 5],
      ],
    },
    checkpoints: [
      {
        phase: "stages",
        expected: [
          "源数据已写好",
          "保存第一页",
          "保存第二页",
          "归还并被 C 覆盖",
          "B 命中并分新页",
          "搬回第一页",
          "搬回第二页",
          "完成后恢复计算",
        ],
      },
    ],
    output: {
      finalState: {
        hostReady: true,
        reclaimed: true,
        allocated: true,
        loaded: [true, true],
        ready: true,
        resumed: true,
      },
    },
    evidence: ["local-scene:src/app/wiki/scene-optimization.ts#offloadState"],
  },
  {
    pageId: "collective-communication",
    scene: "collective-communication",
    anchors: ["scene-collective-communication"],
    mediaDecision: "2d-migration",
    preset: "9-primitives",
    inputs: {
      inputGrid: [
        [1, 2, 3, 4],
        [10, 20, 30, 40],
        [100, 200, 300, 400],
        [1000, 2000, 3000, 4000],
      ],
    },
    checkpoints: [
      {
        phase: "primitive-names",
        expected: [
          "Broadcast",
          "Scatter",
          "Gather",
          "All-Gather",
          "Reduce",
          "Reduce-Scatter",
          "All-Reduce",
          "All-to-All",
          "Ring All-Reduce",
        ],
      },
    ],
    output: { sum: [1111, 2222, 3333, 4444] },
    evidence: ["local-scene:src/app/wiki/scene-collective.ts#COLLECTIVES"],
  },
  {
    pageId: "pipeline-parallel",
    scene: "parallel-mechanism:0",
    anchors: ["scene-parallel-mechanism-0"],
    mediaDecision: "webgl",
    preset: "8layers-4cards-4x8",
    inputs: {
      groups: [
        [0, 1],
        [2, 3],
        [4, 5],
        [6, 7],
      ],
      layer0: [
        [2, 1, 0, 3, -1, 2, 1, 0],
        [0, 3, 1, -2, 2, 1, 0, 2],
        [-1, 2, 3, 1, 0, -1, 2, 1],
        [1, 0, 2, -1, 3, 1, -2, 4],
      ],
    },
    checkpoints: [
      {
        phase: "layer2",
        expected: [
          [4, 3, 2, 5, 1, 4, 3, 2],
          [2, 5, 3, 0, 4, 3, 2, 4],
          [1, 4, 5, 3, 2, 1, 4, 3],
          [3, 2, 4, 1, 5, 3, 0, 6],
        ],
      },
    ],
    output: {
      layer8: [
        [10, 9, 8, 11, 7, 10, 9, 8],
        [8, 11, 9, 6, 10, 9, 8, 10],
        [7, 10, 11, 9, 8, 7, 10, 9],
        [9, 8, 10, 7, 11, 9, 6, 12],
      ],
    },
    evidence: ["local-scene:src/app/wiki/scene-parallel-mechanisms.ts#ppActivations"],
  },
  {
    pageId: "sequence-parallel",
    scene: "parallel-mechanism:1",
    anchors: ["scene-parallel-mechanism-1"],
    mediaDecision: "2d-migration",
    preset: "2cards-4rows-rmsnorm",
    inputs: {
      partials: [
        [
          [1, 3, 3, 1],
          [3, 1, 1, 3],
          [2, 2, 2, 2],
          [8, 15, 15, 8],
        ],
        [
          [0, 4, 4, 0],
          [4, 0, 0, 4],
          [3, 3, 3, 3],
          [9, 16, 16, 9],
        ],
      ],
    },
    checkpoints: [
      {
        phase: "sum",
        expected: [
          [1, 7, 7, 1],
          [7, 1, 1, 7],
          [5, 5, 5, 5],
          [17, 31, 31, 17],
        ],
      },
    ],
    output: { rmsRow0: 5, rmsRow2: 5 },
    evidence: ["local-scene:src/app/wiki/scene-parallel-mechanisms.ts#SP_PARTIALS"],
  },
  {
    pageId: "context-parallel",
    scene: "parallel-mechanism:2",
    anchors: ["scene-parallel-mechanism-2"],
    mediaDecision: "2d-migration",
    preset: "pcp-causal-balance-18-18",
    inputs: {
      pairedQueries: [
        [0, 1, 6, 7],
        [2, 3, 4, 5],
      ],
    },
    checkpoints: [{ phase: "contiguous-vs-paired", expected: { contiguous: [10, 26], paired: [18, 18] } }],
    output: {
      outputs: [
        [1, 2, 3, 4],
        [2, 3, 4, 5],
        [3, 4, 5, 6],
        [4, 5, 6, 7],
        [5, 6, 7, 8],
        [6, 7, 8, 9],
        [7, 8, 9, 10],
        [8, 9, 10, 11],
      ],
    },
    evidence: ["local-scene:src/app/wiki/scene-parallel-mechanisms.ts#PCP_EXAMPLE"],
  },
  {
    pageId: "context-parallel",
    scene: "parallel-mechanism:3",
    anchors: ["scene-parallel-mechanism-3"],
    mediaDecision: "2d-migration",
    preset: "dcp-lse-merge-q2",
    inputs: {
      query: [2, 0, 0, 0],
      groups: [
        [0, 2, 4, 6],
        [1, 3, 5, 7],
      ],
    },
    checkpoints: [
      { phase: "local-o-and-z", expected: { local: [10, 30], normalizers: [2, 6] } },
      { phase: "merge-weights", expected: [0.25, 0.75] },
    ],
    output: { ch0: 25, full: [25, 15, 12.5, 7.5] },
    evidence: ["local-scene:src/app/wiki/scene-parallel-mechanisms.ts#DCP_EXAMPLE"],
  },
  {
    pageId: "tensor-parallel",
    scene: "parallel-mechanism:5",
    anchors: ["scene-parallel-mechanism-5"],
    mediaDecision: "webgl",
    preset: "tp4-x4x8-w8x4",
    inputs: {
      x: [
        [2, 1, 0, 3, -1, 2, 1, 0],
        [0, 3, 1, -2, 2, 1, 0, 2],
        [-1, 2, 3, 1, 0, -1, 2, 1],
        [1, 0, 2, -1, 3, 1, -2, 4],
      ],
      w: [
        [1, 0, 0, 1],
        [0, 1, 1, 0],
        [1, 1, 0, 0],
        [0, 0, 1, 1],
        [1, 0, 1, 0],
        [0, 1, 0, 1],
        [1, 0, 0, -1],
        [0, 1, -1, 0],
      ],
    },
    checkpoints: [
      {
        phase: "partials-4cards",
        expected: [
          [
            [2, 1, 1, 2],
            [0, 3, 3, 0],
            [-1, 2, 2, -1],
            [1, 0, 0, 1],
          ],
          [
            [0, 0, 3, 3],
            [1, 1, -2, -2],
            [3, 3, 1, 1],
            [2, 2, -1, -1],
          ],
          [
            [-1, 2, -1, 2],
            [2, 1, 2, 1],
            [0, -1, 0, -1],
            [3, 1, 3, 1],
          ],
          [
            [1, 0, 0, -1],
            [0, 2, -2, 0],
            [2, 1, -1, -2],
            [-2, 4, -4, 2],
          ],
        ],
      },
      { phase: "focus-cell-hao-ch2", expected: { parts: [0, -1, 3, -4], sum: -2 } },
    ],
    output: [
      [2, 3, 3, 6],
      [3, 7, 1, -1],
      [4, 5, 2, -3],
      [4, 7, -2, 3],
    ],
    evidence: ["local-scene:src/app/wiki/scene-parallel-strategy.ts#TP_PARTIALS"],
  },
  {
    pageId: "data-parallel",
    scene: "parallel-mechanism:6",
    anchors: ["scene-parallel-mechanism-6"],
    mediaDecision: "webgl",
    preset: "dp2-tp8-historical-4w-plus-r",
    inputs: {
      requests: [
        { user: "甲", name: "A", tokens: ["帮我", "写", "一封", "邮件"], reply: "好的" },
        { user: "乙", name: "B", tokens: ["解释", "一下", "缓存", "原理"], reply: "缓存" },
      ],
      dpInput: [
        [
          [1, 0, 2, 1, 0, 1, 2, 0],
          [0, 2, 1, 0, 1, 2, 0, 1],
          [2, 1, 0, 1, 2, 0, 1, 1],
          [1, 1, 2, 0, 0, 1, 1, 2],
        ],
        [
          [0, 1, 1, 2, 1, 0, 0, 2],
          [2, 0, 1, 1, 0, 2, 1, 0],
          [1, 2, 0, 0, 2, 1, 1, 0],
          [0, 1, 2, 1, 1, 0, 2, 1],
        ],
      ],
    },
    checkpoints: [
      {
        phase: "presets-4w-plus-r",
        expected: {
          A: [
            { g: 0, sb: [0, 0], sa: [4, 0] },
            { g: 1, sb: [4, 0], sa: [4, 4] },
          ],
          B: [
            { g: 0, sb: [28, 30], sa: [32, 30] },
            { g: 1, sb: [32, 30], sa: [32, 34] },
          ],
          C: [
            { g: 0, sb: [1, 20], sa: [5, 20] },
            { g: 0, sb: [5, 20], sa: [9, 20] },
          ],
          C_MIRROR: [
            { g: 1, sb: [20, 1], sa: [20, 5] },
            { g: 1, sb: [20, 5], sa: [20, 9] },
          ],
        },
      },
    ],
    output: {
      dpOutput: [
        [
          [2, 2, 5, 2, 2, 4, 3, 2],
          [1, 4, 4, 1, 3, 5, 1, 3],
          [3, 3, 3, 2, 4, 3, 2, 3],
          [2, 3, 5, 1, 2, 4, 2, 4],
        ],
        [
          [2, 4, 2, 4, 4, 1, 2, 5],
          [4, 3, 2, 3, 3, 3, 3, 3],
          [3, 5, 1, 2, 5, 2, 3, 3],
          [2, 4, 3, 3, 4, 1, 4, 4],
        ],
      ],
    },
    evidence: ["local-scene:src/app/wiki/scene-parallel-strategy.ts#DP_PRESETS"],
  },
  {
    pageId: "expert-parallel",
    scene: "parallel-mechanism:7",
    anchors: ["scene-parallel-mechanism-7"],
    mediaDecision: "webgl",
    preset: "ep16-288experts-top8",
    inputs: {
      experts: [
        { rank: 0, slot: 0, expert: 0 },
        { rank: 0, slot: 1, expert: 1 },
        { rank: 2, slot: 0, expert: 36 },
        { rank: 5, slot: 0, expert: 90 },
        { rank: 8, slot: 0, expert: 144 },
        { rank: 8, slot: 1, expert: 145 },
        { rank: 11, slot: 0, expert: 198 },
        { rank: 14, slot: 0, expert: 252 },
      ],
      weights: [0.45, 0.4, 0.35, 0.35, 0.3, 0.25, 0.2, 0.2],
    },
    checkpoints: [{ phase: "routed-row0", expected: [2.4, 1.7, 1.75, 1.75] }],
    output: {
      rows: [
        [3.4, 1.7, 2.75, 1.75],
        [0.6, 3.1, 1.2, 0.6],
        [2.5, 1.3, 2.2, 0.9],
        [-0.5, 1.4, 1.8, 3.6],
      ],
    },
    evidence: [
      "local-scene:src/app/wiki/scene-parallel-strategy.ts#EP_OUTPUT",
      "local-scene:src/app/wiki/scene-playback.ts#expertAssignments",
    ],
  },
];

export const DIAGRAM_VISUAL_FACTS: readonly DiagramVisualFact[] = [
  {
    pageId: "data-parallel",
    diagramId: "parallel-mechanism:6-prose-sync",
    file: "wiki/concepts/data-parallel.md",
    mustContain: ["`8` 个通道", "「好的」回到甲", "「缓存」回到乙", "历史双机算例·单前端"],
    mustNotContain: ["6 通道", "回复 `a`、`b`"],
    evidence: ["local-scene:src/app/wiki/scene-parallel-strategy.ts#DP_INPUT"],
  },
  {
    pageId: "embedding",
    diagramId: "embedding",
    file: "wiki/diagrams/embedding.svg",
    mustContain: ["第 1 轮送入 [2, 4]", "第 2 轮送入 [1, 4]"],
    exactTextCounts: [
      { text: "0.7", count: 2 },
      { text: "0.8", count: 2 },
      { text: "0.9", count: 2 },
      { text: "−0.3", count: 2 },
      { text: "−0.4", count: 2 },
    ],
    mustContainProse: ["第 1 轮（Prefill）", "第 2 轮（Decode）", "独立的查表实验"],
    evidence: ["local-scene:wiki/diagrams/embedding.yaml#embedding"],
  },
  {
    pageId: "embedding",
    diagramId: "embedding-intuition",
    file: "wiki/diagrams/embedding-intuition.svg",
    mustContain: ["本轮输入 token", "第 1 轮 [2, 4]", "第 2 轮 [1, 4]"],
    mustNotContain: ["切出的 token"],
    exactTextCounts: [
      { text: "0.2", count: 2 },
      { text: "0.7", count: 1 },
      { text: "0.8", count: 1 },
      { text: "0.9", count: 1 },
    ],
    evidence: ["local-scene:wiki/diagrams/embedding-intuition.yaml#embedding-intuition"],
  },
  {
    pageId: "embedding",
    diagramId: "embedding-split",
    file: "wiki/diagrams/embedding-split.svg",
    mustContain: ["独立查表实验：编号 [0, 2, 3] 同时发给两张卡"],
    mustNotContain: ["本轮编号 [0, 2, 3] 同时发给两张卡"],
    exactTextCounts: [
      { text: "0.7", count: 3 },
      { text: "0.8", count: 3 },
      { text: "0.9", count: 3 },
      { text: "−0.3", count: 3 },
      { text: "−0.4", count: 3 },
    ],
    evidence: ["local-scene:wiki/diagrams/embedding-split.yaml#embedding-split"],
  },
  {
    pageId: "kv-cache",
    diagramId: "kv-cache-specimen-progress",
    file: "wiki/diagrams/kv-cache-specimen-progress.svg",
    mustContain: [
      "请求内部编号、调度进度与实际缓存写入的对照",
      "三种可能改变进度差的运行情形",
      "内部编号序列（7 格）",
      "步末已写 KV（6 格）",
      "204",
      "203",
    ],
    mustNotContain: ["三种差值不等于 1", "完整文本（7 格）", "有效 KV（6 格）"],
    mustContainProse: ["四个观察口径"],
    evidence: ["local-scene:wiki/diagrams/kv-cache-specimen-progress.yaml#kv-cache-specimen-progress"],
  },
  {
    pageId: "continuous-batching",
    diagramId: "continuous-batching-static-vs-iter",
    file: "wiki/diagrams/continuous-batching-static-vs-iter.svg",
    mustContain: ["loc=[0, 2, 7]", "loc=[0, 1, 4]"],
    exactTextCounts: [
      { text: "Decode +1 → EOS", count: 2 },
      { text: "生成第4词，达上限", count: 2 },
      { text: "生成第2词，达上限", count: 2 },
    ],
    evidence: [
      "local-scene:wiki/diagrams/continuous-batching-static-vs-iter.yaml#continuous-batching-static-vs-iter",
    ],
  },
  {
    pageId: "continuous-batching",
    diagramId: "continuous-batching-two-queues-trace",
    file: "wiki/diagrams/continuous-batching-two-queues-trace.svg",
    mustContain: ["max_num_seqs = 2", "R3 待算 3，本步 +0", "R3 准入 +3", "R2 续算 [1]", "R3 续算 [1]"],
    mustNotContain: ["R3(0→3) 暂留", "R2 末词 [1]", "R3 末词 [1]"],
    evidence: [
      "local-scene:wiki/diagrams/continuous-batching-two-queues-trace.yaml#continuous-batching-two-queues-trace",
    ],
  },
  {
    pageId: "continuous-batching",
    diagramId: "continuous-batching-specimen-preempt",
    file: "wiki/diagrams/continuous-batching-specimen-preempt.svg",
    mustContain: ["1. B 跨块，A 用原块", "A(+1), B(+1)", "队尾 C", "释放 C 的 6 块"],
    mustNotContain: ["R1", "R2", "R3"],
    evidence: [
      "local-scene:wiki/diagrams/continuous-batching-specimen-preempt.yaml#continuous-batching-specimen-preempt",
    ],
  },
];
