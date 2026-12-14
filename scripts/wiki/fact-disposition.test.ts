import { describe, expect, it } from "vitest";
import type { FactDispositionEntry } from "../../src/content/wiki/drop";
import { factDispositionEntrySchema } from "../../src/content/wiki/drop";
import {
  FACT_DISPOSITION_CHECK_RULES,
  factDispositionVerdictItemSchema,
  factOutletNeedsQuote,
  findHardFactMarker,
  planPageFactDispositions,
  verifyFactDispositions,
} from "./fact-disposition";
import { parsePage } from "./pages";
import { revisionSchema } from "./revisions";

const pinnedCommit = "db701c1fd31de40ab028628ee2580ae68c7fd3c0";
const srcA = `https://github.com/vllm-project/vllm-ascend/blob/${pinnedCommit}/vllm_ascend/config.py#L10-L20`;
const srcB = `https://github.com/vllm-project/vllm-ascend/blob/${pinnedCommit}/vllm_ascend/config.py#L45-L58`;
const srcC = `https://github.com/vllm-project/vllm-ascend/blob/${pinnedCommit}/vllm_ascend/worker.py#L80-L92`;
const FILE = "concepts/recipe-demo.md";

const conceptPage = (body: string, sources = [srcA, srcB, srcC]) =>
  [
    "---",
    "id: recipe-demo",
    "title: recipe-demo",
    "type: concept",
    "summary: 概念说明",
    `sources: ${JSON.stringify(sources)}`,
    'evidence: "C"',
    "updated: '2026-12-13'",
    "---",
    body,
    "",
  ].join("\n");

const ENGINEERING = "## 核心机制\n`block_size` 在 Atlas A2 上固定为 128。";
const TRANSITION = "知道了这张表是干什么的，下面把「照配方混合」落成具体的数。";
const TOY_TABLE = "| 步骤 | 原料 | 份数 |\n| --- | --- | --- |\n| 1 | 面粉 | 3 份 |\n| 2 | 清水 | 2 份 |";
const NEW_BODY = `${ENGINEERING}\n\n## 照配方混合\n按固定比例逐块拼接即可。`;
const editorial = revisionSchema.parse({ id: "recipe-demo", kind: "editorial", reason: "删并教学脚手架" });

function pages(oldBody: string, newBody = NEW_BODY) {
  return {
    oldPage: parsePage(FILE, conceptPage(oldBody)).page!,
    newPage: parsePage(FILE, conceptPage(newBody)).page!,
  };
}

function prune(oldBody: string, facts: string[], reason = "过渡套话，不含独立工程命题", newBody = NEW_BODY) {
  const { oldPage, newPage } = pages(oldBody, newBody);
  const plan = planPageFactDispositions(FILE, oldPage, newPage, editorial);
  const sealed: FactDispositionEntry[] = facts.map((fact) => ({
    pageId: "recipe-demo",
    baseHash: plan.baseHash,
    candidateHash: plan.candidateHash,
    fact,
    outlet: "scaffolding-pruned",
    verification: "semantic-check",
    reason,
  }));
  return () => verifyFactDispositions(FILE, oldPage, newPage, editorial, undefined, sealed);
}

describe("scaffolding-pruned non-fact classification", () => {
  it("allows pruning a pure transition line and an unbound toy table with a reason", () => {
    const oldBody = `${ENGINEERING}\n\n## 照配方混合\n${TRANSITION}\n\n${TOY_TABLE}`;
    const entries = prune(oldBody, [TRANSITION, TOY_TABLE])();
    expect(entries.map((e) => e.outlet)).toEqual(["retained", "scaffolding-pruned", "scaffolding-pruned"]);
    const pruned = entries.filter((e) => e.outlet === "scaffolding-pruned");
    for (const entry of pruned) {
      expect(entry.verification).toBe("semantic-check");
      expect(entry.reason).toBe("过渡套话，不含独立工程命题");
      expect(entry.targetQuote).toBeUndefined();
      expect(factDispositionEntrySchema.safeParse(entry).success).toBe(true);
    }
    expect(findHardFactMarker(TRANSITION)).toBeUndefined();
    expect(findHardFactMarker(TOY_TABLE)).toBeUndefined();
  });

  it("still requires a receipt: pruning is never silent", () => {
    const oldBody = `${ENGINEERING}\n\n## 照配方混合\n${TRANSITION}`;
    expect(prune(oldBody, [])).toThrow(/事实去向未闭合/);
  });

  it.each([
    ["40-hex commit SHA", `这一节对应 ${pinnedCommit} 的写法，先建立直觉。`, "commit SHA"],
    ["short SHA in commit context", "固定 commit a1b2c3d 之后，下面换个例子。", "commit SHA"],
    ["source file path", "入口在 model_runner.py，下面换个比方。", "源码路径"],
    ["repo path", "这段对应 vllm_ascend/worker 目录，先看个比方。", "源码路径"],
    ["CLI flag", "就像菜谱里加一勺盐，启动时带上 --enforce-eager 即可。", "CLI 参数"],
    ["VLLM env var", "先把 VLLM_USE_V1 想成一个总开关。", "环境变量"],
    ["HCCL env var", "把 HCCL_BUFFSIZE 想成一个水桶的容量。", "环境变量"],
    ["numbered source marker", "这个比方对应融合路径 [C3]。", "来源角标"],
    ["level-only source marker", "这个比方来自官方文档 [D]。", "来源角标"],
    ["measured latency", "打个比方，单步大约 12.5 ms。", "带单位实测数值"],
    ["measured memory", "这张卡像一个 64 GiB 的仓库。", "带单位实测数值"],
    ["measured throughput", "吞吐好比 1800 tok/s 的流水线。", "带单位实测数值"],
    ["measured bandwidth", "链路就像 56 GB/s 的高速路。", "带单位实测数值"],
  ])("rejects pruning a unit containing a %s", (_name, fact, label) => {
    const oldBody = `${ENGINEERING}\n\n## 照配方混合\n${fact}`;
    expect(prune(oldBody, [fact])).toThrow(new RegExp(`scaffolding-pruned.*含${label}`));
  });

  it("rejects a mixed paragraph where a teaching sentence wraps an engineering proposition", () => {
    const mixed = "先打个比方：调度器像收银台。\n开启 `--enable-chunked-prefill` 后长请求会被切块。";
    const oldBody = `${ENGINEERING}\n\n## 照配方混合\n${mixed}`;
    expect(prune(oldBody, [mixed])).toThrow(/CLI 参数/);
  });

  it.each(["", "   "])("rejects an empty reason (%j)", (reason) => {
    const oldBody = `${ENGINEERING}\n\n## 照配方混合\n${TRANSITION}`;
    expect(prune(oldBody, [TRANSITION], reason)).toThrow(/reason/);
  });

  it("rejects code blocks, 对照源码 units and units still present verbatim", () => {
    const code = "```python\nx = 1\n```";
    expect(prune(`${ENGINEERING}\n\n## 照配方混合\n${code}`, [code])).toThrow(/代码块/);
    const sourceLine = "这里先看一眼整体结构。";
    expect(prune(`${ENGINEERING}\n\n## 对照源码\n${sourceLine}`, [sourceLine])).toThrow(/对照源码/);
    const kept = `${NEW_BODY}\n\n${TRANSITION}`;
    expect(prune(`${ENGINEERING}\n\n## 照配方混合\n${TRANSITION}`, [TRANSITION], undefined, kept)).toThrow(
      /应记为 retained/,
    );
  });
});

describe("superseded stays the evidence-backed correction path", () => {
  it("still auto-derives superseded from supersede.claims and never from scaffolding receipts", () => {
    const oldPage = parsePage(
      FILE,
      conceptPage("## 核心机制\n`max_num_batched_tokens` 默认值为 512。", [srcA]),
    ).page!;
    const newPage = parsePage(
      FILE,
      conceptPage("## 核心机制\n`max_num_batched_tokens` 默认值为 2048。", [srcB]),
    ).page!;
    const supersede = revisionSchema.parse({
      id: "recipe-demo",
      kind: "supersede",
      reason: "按固定 commit 纠正默认值",
      claims: [
        {
          old: "`max_num_batched_tokens` 默认值为 512。",
          replacement: "`max_num_batched_tokens` 默认值为 2048。",
          sources: [srcB],
        },
      ],
    });
    const entries = verifyFactDispositions(FILE, oldPage, newPage, supersede);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      outlet: "superseded",
      verification: "supersede-claim",
      claimOld: "`max_num_batched_tokens` 默认值为 512。",
    });
  });

  it("keeps superseded out of the semantic reviewer's verdict enum", () => {
    const base = { index: 0, preserved: true, reason: "r" };
    expect(factDispositionVerdictItemSchema.safeParse({ ...base, outlet: "superseded" }).success).toBe(false);
    expect(
      factDispositionVerdictItemSchema.safeParse({ ...base, outlet: "scaffolding-pruned" }).success,
    ).toBe(true);
    expect(factOutletNeedsQuote("scaffolding-pruned")).toBe(false);
    expect(factOutletNeedsQuote("retired-window")).toBe(false);
    expect(factOutletNeedsQuote("retained")).toBe(true);
    expect(FACT_DISPOSITION_CHECK_RULES).toContain('outlet="scaffolding-pruned"');
    expect(FACT_DISPOSITION_CHECK_RULES).toContain("严禁用于处理教学载体");
  });
});

describe("Wave-4 Round-2 hard-fact guard, heading-chain protection, schema & bijective verdicts", () => {
  it.each([
    ["v0.30.0 semver", "先打个比方，在 v0.30.0 里像排队买票。", "版本号"],
    ["v0.15.0 semver", "早期 v0.15.0 写法好比旧账本。", "版本号"],
    ["CANN 8.5 software version", "把 CANN 8.5 想成底层的厨具。", "软件版本"],
    ["910B3 hardware model", "在 910B3 上就像两条车道。", "硬件型号"],
    ["Atlas A2 hardware model", "把 Atlas A2 想成一座双层车站。", "硬件型号"],
    ["Scheduler.schedule method", "由 Scheduler.schedule 负责叫号。", "源码符号"],
    ["KVCacheManager class", "把 KVCacheManager 想成宿管阿姨。", "源码类名"],
    ["max_num_seqs config param", "先看 max_num_seqs 这道门槛。", "配置参数或源码标识符"],
    [
      "gpu_memory_utilization config param",
      "好比 gpu_memory_utilization 留出安全垫。",
      "配置参数或源码标识符",
    ],
    ["block_size=128 assignment", "假设 block_size=128 就像一箱装满。", "配置赋值"],
    ["ACL error code", "遇到 ACL_ERROR_RT_MEMORY_ALLOCATION 时先别慌。", "错误码"],
    ["single-line display math", "用公式记一下：$$T = N / B$$", "块级公式"],
    ["multi-line display math", "展开看：\n$$\nI(M) = \\frac{M d}{d + 2M}\n$$", "块级公式"],
    [
      "GPT combined repro paragraph",
      "先打个比方。v0.30.0 在 Atlas A2 上由 Scheduler.schedule 读取 max_num_seqs，block_size=128。",
      "版本号",
    ],
  ])("rejects pruning %s via verifyFactDispositions", (_name, fact, expectedLabel) => {
    const oldBody = `${ENGINEERING}\n\n## 照配方混合\n${fact}`;
    expect(prune(oldBody, [fact])).toThrow(new RegExp(`scaffolding-pruned.*含${expectedLabel}`));
  });

  it("rejects pruning when hard fact lives only in heading chain or nested 对照源码 under H1", () => {
    const headingFlagBody = `${ENGINEERING}\n\n## --enforce-eager\n\n默认开启。`;
    expect(prune(headingFlagBody, ["默认开启。"])).toThrow(/CLI 参数/);

    const nestedSourceBody = `# 主标题\n\n${ENGINEERING}\n\n## 对照源码\n\n默认开启。`;
    expect(prune(nestedSourceBody, ["默认开启。"])).toThrow(/对照源码/);
  });

  it("does not misclassify inline code `[A]` or markdown link `[A](demo.md)` as evidence markers", () => {
    expect(findHardFactMarker("教学数组记作 `[A]`，下面换成新名字。")).toBeUndefined();
    expect(findHardFactMarker("可对照教学小节 [A](demo.md) 的示意角色。")).toBeUndefined();
    expect(findHardFactMarker("这条结论属于教学假设 [A]。")?.label).toBe("来源角标");
  });

  it("enforces schema field invariants on scaffolding-pruned and migrated entries", () => {
    const validBase = {
      pageId: "recipe-demo",
      baseHash: "a".repeat(64),
      candidateHash: "b".repeat(64),
      fact: TRANSITION,
    };
    expect(
      factDispositionEntrySchema.safeParse({
        ...validBase,
        outlet: "scaffolding-pruned",
        verification: "semantic-check",
        reason: "纯过渡套话",
      }).success,
    ).toBe(true);
    expect(
      factDispositionEntrySchema.safeParse({
        ...validBase,
        outlet: "scaffolding-pruned",
        verification: "semantic-check",
      }).success,
    ).toBe(false);
    expect(
      factDispositionEntrySchema.safeParse({
        ...validBase,
        outlet: "scaffolding-pruned",
        verification: "semantic-check",
        reason: "   ",
      }).success,
    ).toBe(false);
    expect(
      factDispositionEntrySchema.safeParse({
        ...validBase,
        outlet: "scaffolding-pruned",
        verification: "verbatim",
        reason: "纯过渡套话",
      }).success,
    ).toBe(false);
    expect(
      factDispositionEntrySchema.safeParse({
        ...validBase,
        outlet: "scaffolding-pruned",
        verification: "semantic-check",
        reason: "纯过渡套话",
        targetPage: "other",
      }).success,
    ).toBe(false);
    expect(
      factDispositionEntrySchema.safeParse({
        ...validBase,
        outlet: "migrated",
        verification: "semantic-check",
        reason: "迁移",
      }).success,
    ).toBe(false);
  });

  it("rejects duplicate verdict index regardless of true->false or false->true order", async () => {
    const { sealSemanticFactVerdicts } = await import("./fact-disposition");
    const oldBody = `${ENGINEERING}\n\n## 照配方混合\n${TRANSITION}`;
    const { oldPage, newPage } = pages(oldBody, NEW_BODY);
    const plan = planPageFactDispositions(FILE, oldPage, newPage, editorial);
    const pendingIdx = plan.pendingUnits[0]!.index;

    const trueThenFalse = sealSemanticFactVerdicts(FILE, plan, [
      { index: pendingIdx, preserved: true, outlet: "scaffolding-pruned", reason: "旧教学例子" },
      { index: pendingIdx, preserved: false, reason: "工程事实被删除" },
    ]);
    expect(trueThenFalse.sealed).toHaveLength(0);
    expect(trueThenFalse.failures[0]).toMatch(/重复 index/);

    const falseThenTrue = sealSemanticFactVerdicts(FILE, plan, [
      { index: pendingIdx, preserved: false, reason: "工程事实被删除" },
      { index: pendingIdx, preserved: true, outlet: "scaffolding-pruned", reason: "旧教学例子" },
    ]);
    expect(falseThenTrue.sealed).toHaveLength(0);
    expect(falseThenTrue.failures[0]).toMatch(/重复 index/);
  });
});

describe("Wave-4 Final: inline math, uppercase catalog env vars & adjacent evidence markers", () => {
  it.each([
    ["inline math equation $I = F/B$", "算术强度定义为 $I = F/B$。", "行内公式"],
    [
      "inline math FlashAttention $O = \\tilde{O} / l$",
      "写回前做唯一一次除法 $O = \\tilde{O} / l$。",
      "行内公式",
    ],
    ["uppercase catalog env DYNAMIC_EPLB", "开启 DYNAMIC_EPLB 后动态调整专家映射。", "配置参数或源码标识符"],
    [
      "uppercase catalog env MOONCAKE_CONFIG_PATH",
      "通过 MOONCAKE_CONFIG_PATH 指定配置文件。",
      "配置参数或源码标识符",
    ],
    [
      "uppercase catalog env TRITON_ALL_BLOCKS_PARALLEL",
      "设置 TRITON_ALL_BLOCKS_PARALLEL 改变并行度。",
      "配置参数或源码标识符",
    ],
    [
      "uppercase catalog env EXPERT_MAP_RECORD",
      "打开 EXPERT_MAP_RECORD 记录专家热点。",
      "配置参数或源码标识符",
    ],
    ["adjacent evidence marks [C1][C2]", "默认开启。[C1][C2]", "来源角标"],
    ["adjacent mixed evidence marks [S1][C3]", "与官方文档一致 [S1][C3]。", "来源角标"],
  ])("rejects pruning %s", (_name, fact, expectedLabel) => {
    const oldBody = `${ENGINEERING}\n\n## 照配方混合\n${fact}`;
    expect(prune(oldBody, [fact])).toThrow(new RegExp(`scaffolding-pruned.*含${expectedLabel}`));
  });

  it("rejects pruning when adjacent evidence marks [C1][C2] appear in heading chain", () => {
    const headingMarksBody = `${ENGINEERING}\n\n## 某节 [C1][C2]\n\n默认开启。`;
    expect(prune(headingMarksBody, ["默认开启。"])).toThrow(/来源角标/);
  });

  it("still allows inline code `[A]`, markdown link `[A](demo.md)`, and pure prose transitions", () => {
    expect(findHardFactMarker("教学数组记作 `[A]`，下面换成新名字。")).toBeUndefined();
    expect(findHardFactMarker("可对照教学小节 [A](demo.md) 的示意角色。")).toBeUndefined();
    expect(findHardFactMarker(TRANSITION)).toBeUndefined();
  });
});
