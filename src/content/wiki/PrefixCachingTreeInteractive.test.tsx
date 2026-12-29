import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "./interactive-diagrams";
import {
  computeBoundaryCliffState,
  PC_AGENT_TURNS,
  PC_BLOCK_SIZE_OPTIONS,
  PC_CAPACITY_BLOCK_OPTIONS,
  PREFIX_CACHING_FIG_AGENT_TREE_APPROVED_SHA256,
  PrefixCachingTreeInteractive,
  simulateAgentPrefixTree,
} from "./PrefixCachingTreeInteractive";

function makeBaseProps() {
  const raw = readFileSync(
    resolve(process.cwd(), "wiki", "diagrams", "prefix-caching-fig-agent-tree.svg"),
    "utf8",
  );
  return {
    id: "prefix-caching-fig-agent-tree",
    safeSvg: raw,
    caption: "Prefix Caching 边界悬崖与 Agent 多轮前缀树",
    scrollRef: () => {},
    scrollable: false,
    onScroll: () => {},
  };
}

describe("PrefixCachingTreeInteractive — 256→257 块边界悬崖与 Agent 多轮前缀树沙盘", () => {
  it("LF 归一化后的静态 fallback SVG 与审定 SHA-256 指纹严格一致", () => {
    const raw = readFileSync(
      resolve(process.cwd(), "wiki", "diagrams", "prefix-caching-fig-agent-tree.svg"),
      "utf8",
    );
    expect(sha256Hex(raw.replace(/\r\n/g, "\n"))).toBe(PREFIX_CACHING_FIG_AGENT_TREE_APPROVED_SHA256);
  });

  it("Experiment 1：昇腾 block_size=128 下 256→257 精确复现重算量 128→1 骤降与 Qwen3-8B KV 复用核算", () => {
    const at100 = computeBoundaryCliffState(100, 128);
    expect([at100.hitBlocks, at100.hitTokens, at100.recomputeTokens, at100.hitRatePct]).toEqual([
      0, 0, 100, 0,
    ]);

    const at200 = computeBoundaryCliffState(200, 128);
    expect([at200.hitBlocks, at200.hitTokens, at200.recomputeTokens, at200.hitRatePct]).toEqual([
      1, 128, 72, 64,
    ]);

    const at256 = computeBoundaryCliffState(256, 128);
    expect(at256.maxHitLimit).toBe(255);
    expect(at256.cachedFullBlocks).toBe(2);
    expect(at256.hitBlocks).toBe(1);
    expect(at256.hitTokens).toBe(128);
    expect(at256.recomputeTokens).toBe(128);
    expect(at256.hitRatePct).toBe(50);
    expect(at256.reusedKvMiB).toBe(18);
    expect(at256.forcedFullBlockRecompute).toBe(true);
    expect(at256.justCrossedCliff).toBe(false);
    expect(at256.ascendSilentResetWarning).toBe(false);
    expect(at256.blocks.map((b) => b.status)).toEqual(["hit", "forced-recompute"]);

    const at257 = computeBoundaryCliffState(257, 128);
    expect(at257.maxHitLimit).toBe(256);
    expect(at257.hitBlocks).toBe(2);
    expect(at257.hitTokens).toBe(256);
    expect(at257.recomputeTokens).toBe(1);
    expect(at257.hitRatePct).toBe(99.6);
    expect(at257.reusedKvMiB).toBe(36);
    expect(at257.forcedFullBlockRecompute).toBe(false);
    expect(at257.justCrossedCliff).toBe(true);
    expect(at257.cliffDropFromPrev).toBe(127);
    expect(at257.blocks.map((b) => b.status)).toEqual(["hit", "hit", "partial-tail"]);

    const at512 = computeBoundaryCliffState(512, 128);
    expect(at512.forcedFullBlockRecompute).toBe(true);
    expect(at512.takeaway).not.toContain("513");
    expect(at512.takeaway).toContain("256 → 257");
  });

  it("Experiment 1：block_size=16/64 对照口径精确计算且显式标记昇腾静默重置提示", () => {
    const bs64At256 = computeBoundaryCliffState(256, 64);
    expect([bs64At256.hitBlocks, bs64At256.hitTokens, bs64At256.recomputeTokens]).toEqual([3, 192, 64]);
    expect(bs64At256.ascendSilentResetWarning).toBe(true);
    expect(bs64At256.blockKvMiB).toBe(9);

    const bs64At257 = computeBoundaryCliffState(257, 64);
    expect([bs64At257.hitBlocks, bs64At257.hitTokens, bs64At257.recomputeTokens]).toEqual([4, 256, 1]);

    const bs16At256 = computeBoundaryCliffState(256, 16);
    expect([bs16At256.hitBlocks, bs16At256.hitTokens, bs16At256.recomputeTokens]).toEqual([15, 240, 16]);
    expect(bs16At256.ascendSilentResetWarning).toBe(true);
    expect(bs16At256.blockKvMiB).toBe(2.25);

    for (const bs of PC_BLOCK_SIZE_OPTIONS) {
      for (let n = 64; n <= 512; n += 17) {
        const st = computeBoundaryCliffState(n, bs);
        expect(st.hitTokens + st.recomputeTokens).toBe(n);
        expect(st.recomputeTokens).toBeGreaterThanOrEqual(1);
        expect(st.recomputeTokens).toBeLessThanOrEqual(bs);
      }
    }
  });

  it("Experiment 2：8 块容量（1,024 tok）下完整复现 5 轮多分支分叉、倒序 LRU 与 Radix 200 词劈分", () => {
    expect(PC_AGENT_TURNS).toHaveLength(5);

    // Turn 1: Cold start
    const t1 = simulateAgentPrefixTree(1, 8);
    expect(t1.isRadixRootSplit).toBe(false);
    expect([t1.apc.hitTokens, t1.radix.hitTokens]).toEqual([0, 0]);
    // Reverse-order return puts B0 at tail of free_block_queue (last to evict)
    expect(t1.apc.freeQueueLabels.at(-1)).toEqual({ label: "B0", kind: "root" });

    // Turn 2: Main branch continuation, both hit 384 tok; vLLM tail 32 tok unhashed at front of queue
    const t2 = simulateAgentPrefixTree(2, 8);
    expect([t2.apc.hitTokens, t2.radix.hitTokens]).toEqual([384, 384]);
    expect(t2.apc.freeQueueLabels[0]).toEqual({ label: "空块", kind: "empty" });
    expect(t2.apc.freeQueueLabels.at(-1)).toEqual({ label: "B0", kind: "root" });

    // Turn 3: Sub-agent forks at token 200 -> Radix splits edge & shares 200 tok vs APC 128 tok (+72)
    const t3 = simulateAgentPrefixTree(3, 8);
    expect(t3.isRadixRootSplit).toBe(true);
    expect(t3.apc.hitTokens).toBe(128);
    expect(t3.radix.hitTokens).toBe(200);
    expect(t3.hitTokenDeltaRadixMinusApc).toBe(72);
    expect(t3.apc.evictedThisTurn).toEqual([]);
    expect(t3.radix.evictedThisTurn).toEqual([]);

    // Turn 4: 3rd branch fills 8-block pool -> APC evicts B3a (tail of branch A), Radix uses 996/1024 zero eviction
    const t4 = simulateAgentPrefixTree(4, 8);
    expect(t4.apc.evictedThisTurn).toEqual(["B3a"]);
    expect(t4.apc.blockStatus.B3a).toBe("evicted");
    expect(t4.apc.blockStatus.B0).toBe("hit");
    expect(t4.radix.evictedThisTurn).toEqual([]);
    expect(t4.radix.usedTokens).toBe(996);

    // Turn 5: Main branch resumes -> APC hits 384 (lost B3a) & evicts B2b/B1b; Radix hits 544 & evicts leaf B1
    const t5 = simulateAgentPrefixTree(5, 8);
    expect(t5.apc.hitTokens).toBe(384);
    expect(t5.radix.hitTokens).toBe(544);
    expect(t5.apc.evictedThisTurn).toEqual(["B2b", "B1b"]);
    expect(t5.radix.evictedThisTurn).toEqual(["B1"]);
    expect(t5.cumulativeDeltaRadixMinusApc).toBe(304);
  });

  it("Experiment 2：紧容量（6 块）与充裕容量（12 块）单调演进，且根前缀受保护绝不提前断链", () => {
    const tightT4 = simulateAgentPrefixTree(4, 6);
    expect(tightT4.radix.evictedThisTurn).toEqual(["A2", "A1"]);
    expect(tightT4.radix.nodeStatus.S).toBe("hit");
    expect(tightT4.apc.blockStatus.B0).toBe("hit");

    const ampleT5 = simulateAgentPrefixTree(5, 12);
    expect(ampleT5.apc.cumulativeEvictedCount).toBe(0);
    expect(ampleT5.radix.cumulativeEvictedCount).toBe(0);
    expect(ampleT5.apc.hitTokens).toBe(512);
    expect(ampleT5.radix.hitTokens).toBe(544);

    for (const cap of PC_CAPACITY_BLOCK_OPTIONS) {
      for (const turn of [1, 2, 3, 4, 5] as const) {
        const sim = simulateAgentPrefixTree(turn, cap);
        expect(sim.radix.usedTokens).toBeLessThanOrEqual(sim.capacityTokens);
        expect(sim.apc.hitTokens + sim.apc.recomputeTokens).toBe(sim.turnSpec.totalTokens);
        expect(sim.radix.hitTokens + sim.radix.recomputeTokens).toBe(sim.turnSpec.totalTokens);
      }
    }
  });

  it("SSR 渲染边界模式、多轮前缀树模式与静态 SVG 回退态均零裸 #hex 且核心控件完整", () => {
    const props = makeBaseProps();

    const boundary256Html = renderToStaticMarkup(
      createElement(PrefixCachingTreeInteractive, {
        ...props,
        initialTab: "boundary",
        initialPromptTokens: 256,
        initialBlockSize: 128,
      }),
    );
    expect(boundary256Html).toContain('data-testid="pc-tab-boundary"');
    expect(boundary256Html).toContain('data-testid="pc-tab-tree"');
    expect(boundary256Html).toContain('data-testid="pc-preset-256"');
    expect(boundary256Html).toContain('data-testid="pc-preset-257"');
    expect(boundary256Html).toContain('data-testid="pc-prompt-slider"');
    expect(boundary256Html).toContain("重算 128");
    expect(boundary256Html.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();

    const boundary257Html = renderToStaticMarkup(
      createElement(PrefixCachingTreeInteractive, {
        ...props,
        initialTab: "boundary",
        initialPromptTokens: 257,
        initialBlockSize: 128,
      }),
    );
    expect(boundary257Html).toContain("重算 128 → 1 词");
    expect(boundary257Html).toContain("36.00 MiB");

    const treeT4Html = renderToStaticMarkup(
      createElement(PrefixCachingTreeInteractive, {
        ...props,
        initialTab: "tree",
        initialTurn: 4,
        initialCapacityBlocks: 8,
      }),
    );
    expect(treeT4Html).toContain('data-testid="pc-tree-autoplay"');
    expect(treeT4Html).toContain('data-testid="pc-capacity-slider"');
    expect(treeT4Html).toContain("free_block_queue");
    expect(treeT4Html).toContain("可借容量 8 块");
    expect(treeT4Html).toContain("B3a");
    expect(treeT4Html).toContain(">B0</text>");
    expect(treeT4Html).toContain("996/1024 tok");
    expect(treeT4Html.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();

    const staticSvgHtml = renderToStaticMarkup(
      createElement(PrefixCachingTreeInteractive, {
        ...props,
        initialMode: "svg",
      }),
    );
    expect(staticSvgHtml).toContain('data-mode="svg"');
    expect(staticSvgHtml).toContain("原静态图");

    // Incomplete first block (64 tokens < block_size 128) must NOT display H0=hash(NONE, B0)
    const partialFirstHtml = renderToStaticMarkup(
      createElement(PrefixCachingTreeInteractive, {
        ...props,
        initialTab: "boundary",
        initialPromptTokens: 64,
        initialBlockSize: 128,
      }),
    );
    expect(partialFirstHtml).not.toContain("H0=hash(NONE, B0)");
    expect(partialFirstHtml).toContain("未满整块·不登记");
  });
});
