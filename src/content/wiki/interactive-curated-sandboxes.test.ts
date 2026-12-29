import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ACL_CAPTURE_MODES,
  ACL_HARDWARE_PROFILES,
  AclGraphModeInteractive,
  computeAclGraphRemediation,
  computeAclGraphSandboxState,
} from "./AclGraphModeInteractive";
import {
  CHUNKED_BUDGET_OPTIONS,
  ChunkedPrefillInteractive,
  computeChunkedPrefillPlan,
  DECODE_CONCURRENCY_OPTIONS,
  NEW_PROMPT_TOKENS,
  SPEC_DRAFT_OPTIONS,
} from "./ChunkedPrefillInteractive";
import {
  _compute_dcp_slot_mapping,
  CP_INTERLEAVE_SIZES,
  CP_PRESET_IDS,
  CpInterleaveSlotsInteractive,
  computeCpInterleaveState,
  computeDcpSlotMapping,
  computePrefillHeadTailPairs,
} from "./CpInterleaveSlotsInteractive";
import {
  computeMemProfWaterfallState,
  MEM_PROF_TP_OPTIONS,
  MemProfWaterfallInteractive,
} from "./MemProfWaterfallInteractive";
import {
  computeMoeRouterCalcState,
  MOE_CALC_STEPS,
  MOE_TOPK_OPTIONS,
  MoeRouterCalcInteractive,
} from "./MoeRouterCalcInteractive";
import {
  computeBoundaryCliffState,
  PC_BLOCK_SIZE_OPTIONS,
  PC_CAPACITY_BLOCK_OPTIONS,
  PrefixCachingTreeInteractive,
  simulateAgentPrefixTree,
} from "./PrefixCachingTreeInteractive";
import {
  computeRooflineMatmulState,
  ROOFLINE_M_STOPS,
  ROOFLINE_PRECISIONS,
  RooflineMatmulInteractive,
} from "./RooflineMatmulInteractive";
import {
  computeSpecDecodeState,
  SPEC_DECODE_STEPS,
  SPEC_VERDICT_BRANCHES,
  SpeculativeDecodingInteractive,
} from "./SpeculativeDecodingInteractive";
import { getTokenBpeMaxStep, runBpeSimulation, TokenBpeInteractive } from "./TokenBpeInteractive";

const ALLOWED_WARM_MINERAL_HEX = new Set([
  "#fbfaf6",
  "#ece9df",
  "#d8d8cf",
  "#17211f",
  "#66716d",
  "#e85b32",
  "#087f73",
  "#ddf4ef",
  "#c78300",
  "#fff4cf",
  "#4c65b6",
  "#e8edff",
  "#9a4b86",
  "#f7e7f2",
  "#b54237",
  "#fff0e9",
  "#ffffff",
]);

function baseProps(id: string) {
  const raw = readFileSync(resolve(process.cwd(), "wiki", "diagrams", `${id}.svg`), "utf8");
  return {
    id,
    safeSvg: raw,
    caption: id,
    scrollRef: () => {},
    scrollable: false,
    onScroll: () => {},
  };
}

function assertWarmMineralSandbox(label: string, html: string) {
  expect(html, `${label} unified edu shell`).toContain("wiki-edu-card");
  expect(html, `${label} collapsible details`).toContain("wiki-edu-details");
  const svgMatches = [...html.matchAll(/<svg\b[^>]*>/g)];
  expect(svgMatches.length, `${label} <= 1 inline SVG`).toBeLessThanOrEqual(1);
  if (svgMatches[0]) {
    const widthMatch = /\bwidth="(\d+)"/.exec(svgMatches[0][0]);
    expect(Number(widthMatch?.[1]), `${label} width <= 900`).toBeLessThanOrEqual(900);
  }
  for (const fm of html.matchAll(/\bfont-size="([0-9.]+)"/g)) {
    expect(Number(fm[1]), `${label} font-size >= 12`).toBeGreaterThanOrEqual(12);
  }
  for (const hm of html.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
    expect(ALLOWED_WARM_MINERAL_HEX.has(hm[0].toLowerCase()), `${label} hex ${hm[0]}`).toBe(true);
  }
}

describe("精选 9 套交互式 2D 沙盘：深度事实核验、重做回归与视觉契约", () => {
  it("1. ChunkedPrefillInteractive：6000 token 正文算例 [2046,2046,1908]、1+K 投机槽位与共用时间轴 TTFT 右移", () => {
    expect(NEW_PROMPT_TOKENS).toBe(6000);
    const defaultPlan = computeChunkedPrefillPlan(2048, 2, 0);
    expect(defaultPlan.slices.map((s) => s.prefillTokens)).toEqual([2046, 2046, 1908]);
    expect(defaultPlan.specDraftK).toBe(0);
    expect(defaultPlan.decodeSlotsPerStep).toBe(2);

    const specPlan = computeChunkedPrefillPlan(2048, 8, 3);
    expect(specPlan.specDraftK).toBe(3);
    expect(specPlan.decodeSlotsPerStep).toBe(32);
    expect(specPlan.slices[0]?.prefillTokens).toBe(2016);

    const p512 = computeChunkedPrefillPlan(512, 2, 0);
    const p4096 = computeChunkedPrefillPlan(4096, 2, 0);
    expect(p512.chunkCount).toBeGreaterThan(p4096.chunkCount);
    expect(p4096.peakStepUnits).toBeGreaterThan(p512.peakStepUnits);
    expect(p512.totalTtftUnits).toBeGreaterThan(p4096.totalTtftUnits);

    const html512 = renderToStaticMarkup(
      createElement(ChunkedPrefillInteractive, {
        ...baseProps("chunked-prefill-fig-budget-game"),
        initialBudget: 512,
        initialDecodeConcurrency: 2,
      }),
    );
    const html4096 = renderToStaticMarkup(
      createElement(ChunkedPrefillInteractive, {
        ...baseProps("chunked-prefill-fig-budget-game"),
        initialBudget: 4096,
        initialDecodeConcurrency: 2,
      }),
    );
    assertWarmMineralSandbox("chunked-512", html512);
    assertWarmMineralSandbox("chunked-4096", html4096);
    const ttftX512 = Number(/<text x="([0-9.]+)" y="220"[^>]*>首字/.exec(html512)?.[1]);
    const ttftX4096 = Number(/<text x="([0-9.]+)" y="220"[^>]*>首字/.exec(html4096)?.[1]);
    expect(ttftX512).toBeGreaterThan(ttftX4096);

    for (const b of CHUNKED_BUDGET_OPTIONS) {
      for (const d of DECODE_CONCURRENCY_OPTIONS) {
        for (const k of SPEC_DRAFT_OPTIONS) {
          const html = renderToStaticMarkup(
            createElement(ChunkedPrefillInteractive, {
              ...baseProps("chunked-prefill-fig-budget-game"),
              initialBudget: b,
              initialDecodeConcurrency: d,
              initialSpecDraftK: k,
            }),
          );
          assertWarmMineralSandbox(`chunked-${b}-${d}-k${k}`, html);
        }
      }
    }
  });

  it("2. AclGraphModeInteractive：对齐 910B3 60.96G 真机实测（8B 2.59G 与 0.6B u=0.90 −0.27G OOM / u=0.82 3.90G 通过）", () => {
    const qwen8bDefault = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.85, "qwen3-8b");
    expect(qwen8bDefault.kvPoolGiB).toBe(36.29);
    expect(qwen8bDefault.steadyGraphGiB).toBe(2.59);
    expect(qwen8bDefault.isCaptureOom).toBe(false);
    expect(qwen8bDefault.basisTag).toBe("实测");

    const qwen8bTightOom = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.96, "qwen3-8b");
    expect(qwen8bTightOom.isCaptureOom).toBe(true);

    const oom06b = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.9, "qwen3-0.6b-oom");
    expect(oom06b.kvPoolGiB).toBe(53.47);
    expect(oom06b.steadyGraphGiB).toBe(3.9);
    expect(oom06b.marginGiB).toBe(-0.27);
    expect(oom06b.isCaptureOom).toBe(true);
    expect(oom06b.remediation.maxSafeUtilization).toBe(0.82);

    const safe06b = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.82, "qwen3-0.6b-oom");
    expect(safe06b.isCaptureOom).toBe(false);
    expect(safe06b.kvPoolGiB).toBeCloseTo(48.6, 1);

    for (const pid of ACL_HARDWARE_PROFILES) {
      for (const m of ACL_CAPTURE_MODES) {
        for (const u of [0.82, 0.85, 0.9, 0.96]) {
          const st = computeAclGraphSandboxState(m, u, pid);
          if (st.isCaptureOom) {
            const rem = computeAclGraphRemediation(m, u, pid);
            if (rem.maxSafeUtilization !== null) {
              expect(computeAclGraphSandboxState(m, rem.maxSafeUtilization, pid).isCaptureOom).toBe(false);
            }
          }
          const html = renderToStaticMarkup(
            createElement(AclGraphModeInteractive, {
              ...baseProps("acl-graph-fig-mode-budget"),
              initialProfile: pid,
              initialCaptureMode: m,
              initialUtilization: u,
            }),
          );
          assertWarmMineralSandbox(`acl-${pid}-${m}-${u}`, html);
          expect(html).not.toContain("6.15 GiB");
          expect(html).not.toContain("10.7G");
          expect(html).not.toContain("10.7 GiB");
        }
      }
    }
  });

  it("3. TokenBpeInteractive：严格 1 次合并/步（6→5→4→3→2→1）与生僻字「犇」动态步数（无死步/无孤立规则6/无硬编码9123）", () => {
    expect(getTokenBpeMaxStep("tuili", true)).toBe(6);
    expect(getTokenBpeMaxStep("tuili", false)).toBe(5);
    expect(getTokenBpeMaxStep("ben", true)).toBe(2);

    const tuiliCounts = [0, 1, 2, 3, 4, 5, 6].map(
      (s) => runBpeSimulation("tuili", true, s).activeRootNodes.length,
    );
    expect(tuiliCounts).toEqual([6, 5, 4, 3, 2, 1, 1]);
    expect(runBpeSimulation("tuili", true, 6).tokenIds).toEqual([9123]);
    expect(runBpeSimulation("tuili", false, 5).tokenIds).toEqual([5412, 5809]);

    const benCounts = [0, 1, 2].map((s) => runBpeSimulation("ben", true, s).activeRootNodes.length);
    expect(benCounts).toEqual([3, 2, 2]);
    expect(runBpeSimulation("ben", true, 2).tokenIds).toEqual([148201, 135]);

    const benHtml = renderToStaticMarkup(
      createElement(TokenBpeInteractive, {
        ...baseProps("token-bpe"),
        initialPreset: "ben",
        initialStep: 2,
      }),
    );
    assertWarmMineralSandbox("bpe-ben-2", benHtml);
    expect(benHtml).not.toContain("规则 6");
    expect(benHtml).not.toContain("9123");
    expect(benHtml).not.toContain("token-bpe-toggle-compound");
    expect(benHtml).toContain("IncrementalDetokenizer");

    for (let s = 0; s <= 6; s++) {
      const html = renderToStaticMarkup(
        createElement(TokenBpeInteractive, {
          ...baseProps("token-bpe"),
          initialPreset: "tuili",
          initialStep: s,
        }),
      );
      assertWarmMineralSandbox(`bpe-tuili-${s}`, html);
    }
  });

  it("4. MoeRouterCalcInteractive：Step 1 不剧透 Softmax 概率、显式 ÷ Σp 重归一条、动态详情与零重复卡片", () => {
    const defCalc = computeMoeRouterCalcState(2, 1);
    expect(defCalc.selectedOrdered.map((e) => e.id)).toEqual([2, 3]);
    expect(defCalc.pickedProbSum).toBeCloseTo(0.75, 2);
    expect(defCalc.outVecDisplay).toBe("[1.46, 0.27, 1.27, −0.46]");

    const step1Html = renderToStaticMarkup(
      createElement(MoeRouterCalcInteractive, { ...baseProps("moe-router-calc-qwen3"), initialStep: 1 }),
    );
    assertWarmMineralSandbox("moe-step-1", step1Html);
    expect(step1Html).not.toContain("p=0.55");
    expect(step1Html).toContain("待算 p");
    expect(step1Html).not.toContain("wiki-edu-dual-grid");

    for (const step of MOE_CALC_STEPS.map((s) => s.step)) {
      for (const topK of MOE_TOPK_OPTIONS) {
        const html = renderToStaticMarkup(
          createElement(MoeRouterCalcInteractive, {
            ...baseProps("moe-router-calc-qwen3"),
            initialStep: step,
            initialTopK: topK,
            initialE3Logit: 3,
          }),
        );
        assertWarmMineralSandbox(`moe-s${step}-k${topK}`, html);
        if (step >= 2) expect(html).toContain("重归一 (norm_topk_prob)");
        if (step === 4 && topK === 1) expect(html).toContain("单选 专家 3");
      }
    }
  });

  it("5. SpeculativeDecodingInteractive：严格聚焦 Greedy K=3 三分支（1 / 3 / 4 词）与错位核对单 SVG", () => {
    const sFirst = computeSpecDecodeState("first-wrong");
    const sMid = computeSpecDecodeState("mismatch-3");
    const sAll = computeSpecDecodeState("all-hit");
    expect([sFirst.committedCount, sMid.committedCount, sAll.committedCount]).toEqual([1, 3, 4]);
    expect(sFirst.committedWords).toEqual(["坐"]);
    expect(sMid.committedWords).toEqual(["坐", "在", "垫子"]);
    expect(sAll.committedWords).toEqual(["坐", "在", "垫子", "上"]);
    expect([sFirst.nextOverwritePos, sMid.nextOverwritePos, sAll.nextOverwritePos]).toEqual([6, 8, 9]);

    for (const br of SPEC_VERDICT_BRANCHES) {
      for (const st of SPEC_DECODE_STEPS.map((s) => s.step)) {
        const html = renderToStaticMarkup(
          createElement(SpeculativeDecodingInteractive, {
            ...baseProps("speculative-decoding"),
            initialBranch: br,
            initialStep: st,
          }),
        );
        assertWarmMineralSandbox(`spec-${br}-s${st}`, html);
        expect(html).not.toContain("spec-decode-k-5");
        expect(html).not.toContain("spec-decode-alpha-slider");
        expect(html).not.toContain("wiki-edu-dual-grid");
      }
    }
  });

  it("6. RooflineMatmulInteractive：精确脊点 M=222(BF16)/M=235(W8A8)、单调算术强度与极小激活可见条", () => {
    expect(ROOFLINE_M_STOPS).toContain(228);
    expect(computeRooflineMatmulState(222, "BF16").isComputeBound).toBe(true);
    expect(computeRooflineMatmulState(222, "W8A8").isComputeBound).toBe(false);
    expect(computeRooflineMatmulState(235, "W8A8").isComputeBound).toBe(true);
    const bf16Html = renderToStaticMarkup(
      createElement(RooflineMatmulInteractive, {
        ...baseProps("roofline-matmul-intensity"),
        initialPrecision: "BF16",
      }),
    );
    const w8a8Html = renderToStaticMarkup(
      createElement(RooflineMatmulInteractive, {
        ...baseProps("roofline-matmul-intensity"),
        initialPrecision: "W8A8",
      }),
    );
    expect(bf16Html).toContain("试试 M=222 脊点");
    expect(w8a8Html).toContain("试试 M=235 脊点");
    for (const prec of ROOFLINE_PRECISIONS) {
      let prevI = 0;
      for (const m of [1, 16, 64, 222, 235, 512]) {
        const st = computeRooflineMatmulState(m, prec);
        expect(st.intensity).toBeGreaterThan(prevI);
        prevI = st.intensity;
        const html = renderToStaticMarkup(
          createElement(RooflineMatmulInteractive, {
            ...baseProps("roofline-matmul-intensity"),
            initialMRows: m,
            initialPrecision: prec,
          }),
        );
        assertWarmMineralSandbox(`roofline-${prec}-M${m}`, html);
      }
    }
  });

  it("7. MemProfWaterfallInteractive：TP 扩图递增、150 MiB 口径与 v0.34.0 group_name 1,250 MiB vs 450 MiB 下界", () => {
    const tp1 = computeMemProfWaterfallState(0.92, 1);
    expect([tp1.budgetGiB, tp1.kvPoolGiB, tp1.usableBlocks, tp1.headroomStatus]).toEqual([
      58.88,
      40.88,
      2324,
      "safe",
    ]);
    expect(computeMemProfWaterfallState(0.95, 4).headroomStatus).toBe("margin-warn");
    expect(computeMemProfWaterfallState(0.96, 4).headroomStatus).toBe("oom-risk");

    let prevGraph = 0;
    for (const tp of MEM_PROF_TP_OPTIONS) {
      const st = computeMemProfWaterfallState(0.92, tp);
      expect(st.graphGiB).toBeGreaterThan(prevGraph);
      prevGraph = st.graphGiB;
      const html = renderToStaticMarkup(
        createElement(MemProfWaterfallInteractive, {
          ...baseProps("mem-prof-fig-qwen3-waterfall"),
          initialTpSize: tp,
          initialUtilization: 0.92,
        }),
      );
      assertWarmMineralSandbox(`memprof-tp${tp}`, html);
      expect(html).toContain("150 MiB");
      expect(html).toContain("1,250 MiB");
      expect(html).toContain("450 MiB");
    }
  });

  it("8. CpInterleaveSlotsInteractive：对齐 validate_dcp_kv_interleave（标准 SFA 告警改写回整块、PD 不等抛 ValueError、仅 Kimi FP8+Mooncake 放宽）与零裸 #hex", () => {
    const pos8 = [0, 1, 2, 3, 4, 5, 6, 7];
    expect(_compute_dcp_slot_mapping).toBe(computeDcpSlotMapping);
    expect(computeDcpSlotMapping(pos8, 2, 1, 0)).toEqual([0, -1, 1, -1, 2, -1, 3, -1]);
    expect(computeDcpSlotMapping(pos8, 2, 1, 1)).toEqual([-1, 0, -1, 1, -1, 2, -1, 3]);
    expect(computeDcpSlotMapping([0, 15, 16, 31], 2, 16, 0, [5], 16)).toEqual([80, 95, -1, -1]);
    expect(() => computeDcpSlotMapping([0, 1], 2, 3, 0, undefined, 16)).toThrow(/整除/);
    expect(computePrefillHeadTailPairs(2).map((g) => g.causalPairs)).toEqual([18, 18]);

    // 对齐 4fdaeb39:platform.py#L1858-L1948 validate_dcp_kv_interleave()：
    // 1) 标准 SFA (DCP > 1) 传入 != block_size 会打印告警并强制改写回 block_size=16
    const sfaDefaultGran1 = computeCpInterleaveState(4, 2, 2, 1, "sfa-sparse", 0, false);
    expect(sfaDefaultGran1.effectiveInterleaveSize).toBe(16);
    expect(sfaDefaultGran1.sfaOverrodeInterleave).toBe(true);
    expect(sfaDefaultGran1.interleaveValidationError).toBe(false);
    expect(sfaDefaultGran1.replicatedIndexerBytesPerCard).toBe(64);

    // 2) 配置 kv_transfer_config (PD/KV 池) 且非 Kimi FP8+Mooncake 时，显式传入 != block_size 抛 ValueError 且不建立生效槽位映射
    const sfaPdMismatch = computeCpInterleaveState(4, 2, 2, 1, "sfa-sparse", 0, true);
    expect(sfaPdMismatch.interleaveValidationError).toBe(true);
    expect(sfaPdMismatch.wholeBlockOverrodeInterleave).toBe(true);
    expect(sfaPdMismatch.effectiveInterleaveSize).toBeNull();
    expect(sfaPdMismatch.rankRows).toEqual([]);
    expect(sfaPdMismatch.positionOwners).toEqual([]);
    expect(sfaPdMismatch.takeawayTone).toBe("danger");
    expect(sfaPdMismatch.takeaway).toContain("ValueError");

    // 3) 仅 _uses_kimi_fp8_mooncake 混合内核路径允许子块粒度（整除 16 且为 kernel_block_size=4 倍数），
    //    且 kimi_k31 启用分片索引器（64 / DCP = 16 B，合计 256 + 16 = 272 B）
    const kimiGran4 = computeCpInterleaveState(4, 2, 2, 4, "kimi-fp8-mooncake", 0, true);
    expect(kimiGran4.hybridKernelInterleaveActive).toBe(true);
    expect(kimiGran4.effectiveInterleaveSize).toBe(4);
    expect(kimiGran4.interleaveValidationError).toBe(false);
    expect(kimiGran4.isShardedIndexer).toBe(true);
    expect(kimiGran4.replicatedIndexerBytesPerCard).toBe(0);
    expect(kimiGran4.shardedIndexerBytesPerCard).toBe(16);
    expect(kimiGran4.indexerBytesPerCard).toBe(16);
    expect(kimiGran4.totalPerTokLayerBytes).toBe(272);

    const kimiGran1Err = computeCpInterleaveState(4, 2, 2, 1, "kimi-fp8-mooncake", 0, true);
    expect(kimiGran1Err.interleaveValidationError).toBe(true);
    expect(kimiGran1Err.effectiveInterleaveSize).toBeNull();
    expect(kimiGran1Err.rankRows).toEqual([]);
    expect(kimiGran1Err.positionOwners).toEqual([]);
    expect(kimiGran1Err.takeawayTone).toBe("danger");

    // 4) PCP > 1 时 parallel.py#L635-L649 统一要求 dcp ∈ {1, pcp, tp × pcp}
    const illegalTp4Pcp2Dcp4 = computeCpInterleaveState(4, 2, 4, 1, "mla-gqa");
    expect(illegalTp4Pcp2Dcp4.isTopologyValid).toBe(false);
    expect(illegalTp4Pcp2Dcp4.upstreamValidDcpSizes).toEqual([1, 2, 8]);
    expect(illegalTp4Pcp2Dcp4.takeaway).toContain("{1, 2, 8}");
    const partialGroup = computeCpInterleaveState(2, 2, 4, 1, "mla-gqa");
    expect(partialGroup.isTopologyValid).toBe(true);
    expect(partialGroup.dcpGroupsCount).toBe(4);
    expect(partialGroup.takeaway).toContain("4 个缓存组");
    expect(partialGroup.takeaway).not.toContain("已复用全部");
    expect(computeCpInterleaveState(4, 2, 2, 1, "mla-gqa").isTopologyValid).toBe(true);
    expect(computeCpInterleaveState(4, 2, 2, 1, "mla-gqa").phantomSlots).toBe(64);
    expect(computeCpInterleaveState(2, 1, 8, 1, "gqa-strict").isTopologyValid).toBe(true);
    expect(computeCpInterleaveState(2, 1, 4, 1, "gqa-strict").isTopologyValid).toBe(false);

    // 零裸 #hex 门禁 + 无冗余抽屉 + 正确源码行号
    const cpSrc = readFileSync(
      resolve(process.cwd(), "src", "content", "wiki", "CpInterleaveSlotsInteractive.tsx"),
      "utf8",
    );
    expect([...cpSrc.matchAll(/#[0-9a-fA-F]{3,8}\b/g)]).toEqual([]);
    expect(cpSrc).toContain("platform.py#L2448-L2487");
    expect(cpSrc).toContain("platform.py#L1858-L1948");
    expect(cpSrc).not.toContain("<marker");

    for (const pid of CP_PRESET_IDS) {
      for (const gran of CP_INTERLEAVE_SIZES) {
        const html = renderToStaticMarkup(
          createElement(CpInterleaveSlotsInteractive, {
            ...baseProps("context-parallel-fig-interleave-slots"),
            initialPreset: pid,
            initialInterleaveSize: gran,
          }),
        );
        expect(html).toContain("wiki-edu-card");
        expect(html).toContain('data-topology-valid="true"');
        expect(html).not.toContain("cp-param-drawer");
        expect(html.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
        if (pid === "kimi-fp8-mooncake-dcp4") {
          expect(html).toContain('data-whole-block="true"');
          expect(html).toContain('data-sharded-indexer="true"');
          expect(html).toContain("16 B / 词·层");
          if (gran === 1) {
            expect(html).toContain('data-interleave="rejected"');
            expect(html).toContain('data-interleave-error="true"');
            expect(html).toContain("cp-rejected-banner");
            expect(html).not.toContain("生效粒度=1");
          } else {
            expect(html).toContain(`data-interleave="${gran}"`);
            expect(html).toContain('data-interleave-error="false"');
          }
        }
      }
    }
  });

  it("9. PrefixCachingTreeInteractive：block_size=128 256→257 重算骤降 128→1、Agent 前缀树 APC vs Radix 驱逐与零裸 #hex", () => {
    const s256 = computeBoundaryCliffState(256, 128);
    const s257 = computeBoundaryCliffState(257, 128);
    expect([s256.maxHitLimit, s256.hitBlocks, s256.hitTokens, s256.recomputeTokens]).toEqual([
      255, 1, 128, 128,
    ]);
    expect([s257.maxHitLimit, s257.hitBlocks, s257.hitTokens, s257.recomputeTokens]).toEqual([
      256, 2, 256, 1,
    ]);
    expect(s256.forcedFullBlockRecompute).toBe(true);
    expect(s257.justCrossedCliff).toBe(true);
    expect(s257.cliffDropFromPrev).toBe(127);

    const simT4 = simulateAgentPrefixTree(4, 8);
    expect(simT4.apc.evictedThisTurn).toEqual(["B3a"]);
    expect(simT4.radix.evictedThisTurn).toEqual([]);
    expect(simT4.radix.hitTokens - simT4.apc.hitTokens).toBe(72);

    const simT5 = simulateAgentPrefixTree(5, 8);
    expect(simT5.apc.hitTokens).toBe(384);
    expect(simT5.radix.hitTokens).toBe(544);
    expect(simT5.radix.evictedThisTurn).toEqual(["B1"]);

    const pcSrc = readFileSync(
      resolve(process.cwd(), "src", "content", "wiki", "PrefixCachingTreeInteractive.tsx"),
      "utf8",
    );
    expect([...pcSrc.matchAll(/#[0-9a-fA-F]{3,8}\b/g)]).toEqual([]);

    for (const bs of PC_BLOCK_SIZE_OPTIONS) {
      for (const tok of [100, 256, 257]) {
        const html = renderToStaticMarkup(
          createElement(PrefixCachingTreeInteractive, {
            ...baseProps("prefix-caching-fig-agent-tree"),
            initialTab: "boundary",
            initialBlockSize: bs,
            initialPromptTokens: tok,
          }),
        );
        assertWarmMineralSandbox(`pc-boundary-bs${bs}-${tok}`, html);
        expect(html.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
      }
    }

    for (const cap of PC_CAPACITY_BLOCK_OPTIONS) {
      for (const turn of [1, 3, 4, 5] as const) {
        const html = renderToStaticMarkup(
          createElement(PrefixCachingTreeInteractive, {
            ...baseProps("prefix-caching-fig-agent-tree"),
            initialTab: "tree",
            initialTurn: turn,
            initialCapacityBlocks: cap,
          }),
        );
        assertWarmMineralSandbox(`pc-tree-t${turn}-c${cap}`, html);
        expect(html.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
      }
    }
  });

  it("10. WikiEduSandboxShell 静态原图模式隐藏交互控件栏、动态步态文案与滑块联动详情抽屉", () => {
    const svgModeHtml = renderToStaticMarkup(
      createElement(TokenBpeInteractive, {
        ...baseProps("token-bpe"),
        initialMode: "svg",
      }),
    );
    expect(svgModeHtml).toContain('data-mode="svg"');
    expect(svgModeHtml).not.toContain("wiki-diagram-toolbar");
    expect(svgModeHtml).toContain("原静态图");
    expect(svgModeHtml).not.toContain("wiki-edu-details");
  });
});
