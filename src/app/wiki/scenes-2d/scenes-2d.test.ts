import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { SCENE_VISUAL_FACTS } from "../../../content/wiki/visual-facts";
import { CPReadout } from "../CPReadout";
import { InferenceReadout } from "../InferenceReadout";
import { OffloadReadout } from "../OptimizationReadout";
import {
  COLLECTIVE_INPUT,
  COLLECTIVE_SUM,
  COLLECTIVES,
  collectiveFrame,
  collectiveSeconds,
} from "../scene-collective";
import {
  cancelCanvasSlotReservation,
  getActiveCanvasSlotCount,
  getReservedCanvasSlotCount,
  MAX_ACTIVE_CANVAS_SLOTS,
  reserveCanvasSlot,
} from "../scene-engine/canvasSlotPool";
import { parseScene } from "../scene-ids";
import { ATTENTION_OUTPUT } from "../scene-inference";
import {
  DCP_EXAMPLE,
  DCP_OUTPUT,
  DCP_WEIGHTS,
  SP_NORMALIZED,
  SP_PROJECTED,
  SP_SUM,
} from "../scene-parallel-mechanisms";
import { dockedStubLabel, shouldProbeWebGLFuse, sync2DHostDatasetDom, WikiScene } from "../WikiScene";
import { CollectiveCommScene2D } from "./CollectiveCommScene2D";
import { DcpLseMergerScene2D } from "./DcpLseMergerScene2D";
import { KvCpuOffloadScene2D } from "./KvCpuOffloadScene2D";
import { PdDisaggregationScene2D } from "./PdDisaggregationScene2D";
import { compute2DSemanticKey, Scene2DRouter } from "./Scene2DRouter";
import { SpRowSplitScene2D } from "./SpRowSplitScene2D";
import {
  compute2DCanvasDataset,
  computeAttentionDcpModel,
  computePcpCausalModel,
  isMigrated2DScene,
} from "./scene2dMath";
import {
  compute2DMechanismCue,
  compute2DMechanismReference,
  compute2DMechanismTeaching,
  computeDynamicCpReadFrame,
  effectiveOffloadState,
} from "./scene2dNarrative";
import { DEFAULT_SCENE_2D_STATE, type Scene2DLabState } from "./scene2dState";

const renderRouter = (props: Parameters<typeof Scene2DRouter>[0]) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Scene2DRouter, props)));

describe("scenes-2d · A4 7 处精密 2D 光学操纵器 9 组回归契约", () => {
  it("1. media-contract：1:1 路由 7 处 2D 与 9 处 WebGL，零 <canvas>、零 ASCII 负号且跳过 2D GPU 探针", () => {
    for (const fact of SCENE_VISUAL_FACTS) {
      const parsed = parseScene(fact.scene);
      expect(parsed, `failed to parse ${fact.scene}`).toBeDefined();
      expect(isMigrated2DScene(parsed!.id, parsed!.section)).toBe(fact.mediaDecision === "2d-migration");
    }
    const attnHtml = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(WikiScene, { id: "inference-mechanism", section: 0 })),
    );
    expect(attnHtml).toContain('id="scene-inference-mechanism-0"');
    expect(attnHtml).toContain('data-ready="true"');
    expect(attnHtml).toContain('data-media="2d"');
    expect(attnHtml).not.toContain("<canvas");
    expect(attnHtml).toContain("−0.69");
    const stripTags = (s: string) => s.replace(/<[^>]+>/g, " ");
    expect(stripTags(attnHtml)).not.toMatch(/-\d/);

    // 2D scenes skip the WebGL GPU probe and display the 2D docked stub copy; 3D scenes enable the probe
    expect(shouldProbeWebGLFuse(true)).toBe(false);
    expect(shouldProbeWebGLFuse(false)).toBe(true);
    expect(dockedStubLabel(true)).toBe("交互机制实验台已在右侧分屏运行");
    expect(dockedStubLabel(false)).toBe("交互 3D 实验台已在右侧分屏运行");
  });

  it("2. lifted-lab-state：上提至 WikiScene 的 Scene2DLabState 驱动 PCP / PD / Offload 呈现可区分的实验态差异（实时停靠连贯性由 E2E 实测）", () => {
    const customLab: Scene2DLabState = {
      ...DEFAULT_SCENE_2D_STATE,
      attnQ0: -2,
      pcpMode: "contiguous",
      pdArchMode: "hybrid",
      spInspectRow: 3,
      offloadHoldBarrier: true,
    };
    const defaultPcp = renderRouter({
      id: "parallel-mechanism",
      step: 2,
      progress: 0.6,
      labState: DEFAULT_SCENE_2D_STATE,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    const customPcp = renderRouter({
      id: "parallel-mechanism",
      step: 2,
      progress: 0.6,
      labState: customLab,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    expect(customPcp).not.toBe(defaultPcp);
    expect(customPcp).toContain("10 : 26 对数失衡");
    expect(defaultPcp).not.toContain("10 : 26 对数失衡");

    const defaultPd = renderRouter({
      id: "inference-mechanism",
      step: 2,
      progress: 1,
      labState: DEFAULT_SCENE_2D_STATE,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    const hybridPd = renderRouter({
      id: "inference-mechanism",
      step: 2,
      progress: 1,
      labState: customLab,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    expect(hybridPd).not.toBe(defaultPd);
    expect(hybridPd).toContain("S₄");
    expect(defaultPd).not.toContain("单次更新 p3→S₄");
  });

  it("3. counterfactual-consistency：q ∈ {2,0,−2} 与 PCP paired/contiguous 主图、旁侧读数、data-result 及时间门控一致", () => {
    const cases = [
      { q: 2 as const, out: [25, 15, 12.5, 7.5], z: [2, 6], share: "1/4" },
      { q: 0 as const, out: [20, 20, 10, 10], z: [4, 4], share: "1/2" },
      { q: -2 as const, out: [15, 25, 7.5, 12.5], z: [8, 8 / 3], share: "3/4" },
    ];
    for (const c of cases) {
      const m = computeAttentionDcpModel(c.q);
      expect(m.cards[0]!.localOutput).toEqual(DCP_EXAMPLE.local[0] ? [10, 30, 5, 15] : []);
      expect(m.cards[1]!.localOutput).toEqual([30, 10, 15, 5]);
      expect(m.mergedOutput).toEqual(c.out);
      if (c.q === 2) {
        expect(m.cards.map((x) => x.mergeWeight)).toEqual(DCP_WEIGHTS);
        expect(m.mergedOutput[0]).toBe(DCP_OUTPUT);
        expect(m.mergedOutput).toEqual(ATTENTION_OUTPUT);
      }
      expect(compute2DCanvasDataset("inference-mechanism", 0, 1, c.q).result).toBe(c.out.join(","));
      expect(compute2DCanvasDataset("parallel-mechanism", 3, 1, c.q).result).toBe(c.out.join(","));

      const cpHtml = renderToStaticMarkup(
        createElement(MemoryRouter, null, createElement(CPReadout, { kind: 3, progress: 1, q0: c.q })),
      );
      expect(cpHtml).toContain(`合并后：[${c.out.join(", ")}]`);
      const infHtml = renderToStaticMarkup(
        createElement(
          MemoryRouter,
          null,
          createElement(InferenceReadout, { kind: 0, progress: 1, q0: c.q, onSeek: () => {} }),
        ),
      );
      expect(infHtml).toContain(`完整八行结果：[${c.out.join(", ")}]`);
      const cue = compute2DMechanismCue(3, 1, { ...DEFAULT_SCENE_2D_STATE, attnQ0: c.q });
      expect(cue.title).toContain(`[${c.out.join(", ")}]`);
    }

    // P2-01 + R2-P2-2 gate: at 8/36s (consumed === 0), neither DCP stage nor <details> leaks final local O or LSE
    const earlyDcp = renderToStaticMarkup(
      createElement(DcpLseMergerScene2D, { progress: 8 / 36, q0: 2, onChangeQ0: () => {}, onSeek: () => {} }),
    );
    expect(earlyDcp).toContain("待读取");
    expect(earlyDcp).not.toContain("LSE₀ = ln(");
    for (const q of [2, 0, -2] as const) {
      const earlyTeach = compute2DMechanismTeaching(3, 8 / 36, { ...DEFAULT_SCENE_2D_STATE, attnQ0: q });
      const earlyRef = compute2DMechanismReference(3, 8 / 36, { ...DEFAULT_SCENE_2D_STATE, attnQ0: q });
      expect(earlyTeach.equation).not.toContain("[10,30,5,15]");
      expect(earlyTeach.detail).not.toContain("ln(8)");
      expect(earlyRef.readingKey.sample).not.toContain("[10,30,5,15]");
    }
    const endNeg2Teach = compute2DMechanismTeaching(3, 1, { ...DEFAULT_SCENE_2D_STATE, attnQ0: -2 });
    const endNeg2Ref = compute2DMechanismReference(3, 1, { ...DEFAULT_SCENE_2D_STATE, attnQ0: -2 });
    expect(endNeg2Teach.detail).toContain("[15,25,7.5,12.5]");
    expect(endNeg2Teach.detail).not.toContain("[25,15,12.5,7.5]");
    expect(endNeg2Ref.readingKey.sample).toContain("ln(8)");

    // PCP paired vs contiguous parity + R2-P2-1 monotonic step & <details> + P2-03 wording guard
    expect(computePcpCausalModel("paired", 7).cardVisibleCounts).toEqual([18, 18]);
    expect(computePcpCausalModel("contiguous", 7).cardVisibleCounts).toEqual([10, 26]);
    expect(compute2DCanvasDataset("parallel-mechanism", 2, 1, 2, { pcpMode: "paired" }).result).toBe(
      "o0,o1,o6,o7|o2,o3,o4,o5",
    );
    expect(compute2DCanvasDataset("parallel-mechanism", 2, 1, 2, { pcpMode: "contiguous" }).result).toBe(
      "o0,o1,o2,o3|o4,o5,o6,o7",
    );
    const contigReadout = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(CPReadout, { kind: 2, progress: 0.58, pcpMode: "contiguous" }),
      ),
    );
    expect(contigReadout).toContain("连续切分追踪：卡0 的 Q3，卡1 的 Q7");
    const contigLab: Scene2DLabState = { ...DEFAULT_SCENE_2D_STATE, pcpMode: "contiguous" };
    expect(compute2DMechanismTeaching(2, 1, contigLab).equation).toContain("卡0：o0,o1,o2,o3");
    expect(compute2DMechanismTeaching(2, 0.55, contigLab).detail).not.toContain("固定追踪 Q7 与 Q5");
    expect(compute2DMechanismReference(2, 0.55, contigLab).guide.outcome).not.toContain("两卡各算 18 对");
    for (const card of [0, 1] as const) {
      let prevIdx = -1;
      let prevOpStage = -1;
      for (let k = 0; k <= 320; k++) {
        const t = 22 + k * 0.05;
        const rf = computeDynamicCpReadFrame(2, t / 48, card, { pcpMode: "contiguous" });
        if (!rf.running || rf.complete) continue;
        const opStage = !rf.scored ? 0 : !rf.weighted ? 1 : 2;
        if (rf.index === prevIdx) {
          expect(opStage, `card ${card} regressed at t=${t.toFixed(2)}s`).toBeGreaterThanOrEqual(prevOpStage);
        }
        prevIdx = rf.index;
        prevOpStage = opStage;
      }
    }
    const pcpStage = renderRouter({
      id: "parallel-mechanism",
      step: 2,
      progress: 0.5,
      labState: DEFAULT_SCENE_2D_STATE,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    expect(pcpStage).toContain("最大单卡合法 Q–K 对数由 26 降至 18（−30.8%）");
    expect(pcpStage).not.toContain("耗时由 26 对");
    expect(pcpStage).not.toContain("必须空等");
  });

  it("4. sp-monotonic：沿 p ∈ [0,1] 240 步单调推进，t0..t3 归一化行绝不发生回退闪烁（P1-04 回归）", () => {
    const highestState = [0, 0, 0, 0]; // 0: pending, 1: RS sum, 2: RMSNorm normalized
    for (let stepIdx = 0; stepIdx <= 240; stepIdx++) {
      const p = stepIdx / 240;
      const html = renderToStaticMarkup(createElement(SpRowSplitScene2D, { progress: p, onSeek: () => {} }));
      for (const r of [0, 1, 2, 3]) {
        const chipMatch = new RegExp(
          `wiki-s2d-sp-norm-row[^>]*>[\\s\\S]*?>t${r}<[\\s\\S]*?wiki-s2d-rms-chip[^>]*>([^<]+)<`,
        ).exec(html);
        expect(chipMatch, `missing norm row t${r} at p=${p}`).not.toBeNull();
        const chip = chipMatch![1]!;
        const state = chip.startsWith("已 ÷") ? 2 : chip.startsWith("RMS=") ? 1 : 0;
        expect(state, `row t${r} regressed at p=${p} (${chip})`).toBeGreaterThanOrEqual(highestState[r]!);
        highestState[r] = state;
      }
    }
    expect(highestState).toEqual([2, 2, 2, 2]);
    expect(SP_SUM[3]).toEqual([17, 31, 31, 17]);
    expect(SP_NORMALIZED[3]!.map((x) => +x.toFixed(2))).toEqual([0.68, 1.24, 1.24, 0.68]);
    expect(compute2DCanvasDataset("parallel-mechanism", 1, 1).result).toBe(
      SP_PROJECTED.map((r) => r.join(",")).join(";"),
    );
  });

  it("5. pd-hybrid：混合递推状态分支贯穿源端 S₃、RDMA 走廊、32/52s 读完态、0.85 入队态与 D 端 S₄ 单次更新", () => {
    const html32 = renderToStaticMarkup(
      createElement(PdDisaggregationScene2D, {
        progress: 32 / 52,
        archMode: "hybrid",
        onSeek: () => {},
      }),
    );
    expect(html32).toContain("P#12 → D#5（p2 KV + 状态 S₃）");
    expect(html32).not.toContain("P#12 → D#5（p2, p3）");
    expect(html32).toContain("D 已读完 · 等完成通知释放");

    const htmlQueued = renderToStaticMarkup(
      createElement(PdDisaggregationScene2D, {
        progress: 0.85,
        archMode: "hybrid",
        onSeek: () => {},
      }),
    );
    expect(htmlQueued).toContain("已重新入队待调度");
    expect(htmlQueued).not.toContain("WAITING_FOR_REMOTE_KVS");

    const htmlEnd = renderToStaticMarkup(
      createElement(PdDisaggregationScene2D, { progress: 1, archMode: "hybrid", onSeek: () => {} }),
    );
    expect(htmlEnd).toContain("S₄");
    expect(htmlEnd).toContain("D 端承接 S₃ 单次更新 p3→S₄ 与首词恢复");
    expect(htmlEnd).not.toContain("D 端末位重算");
    const pdSceneHtml = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(WikiScene, { id: "inference-mechanism", section: 2 })),
    );
    expect(pdSceneHtml).toContain('data-testid="pd-mode-hybrid"');
    expect(pdSceneHtml).toContain("混合递推状态（P 停在 p2 交 S₃ · D 单次算 p3→S₄）");
    const readoutEnd = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(InferenceReadout, { kind: 2, progress: 1, pdArchMode: "hybrid", onSeek: () => {} }),
      ),
    );
    expect(readoutEnd).toContain("p3 单次更新得 S₄");
    expect(compute2DCanvasDataset("inference-mechanism", 2, 1).result).toBe("P=released;D=ready");
    expect(compute2DCanvasDataset("inference-mechanism", 2, 1, 2, { pdArchMode: "hybrid" }).result).toBe(
      "P=released;D=ready-s4",
    );
  });

  it("6. offload-barrier：持续暂扣整段完成通知跨 0.375→0.500→0.610→1.0 全程阻止主机登记、前缀命中与 H2D 回装（R2-P1-1）", () => {
    for (const p of [0.375, 0.499, 0.5, 0.61, 1]) {
      const held = effectiveOffloadState(p, true);
      expect(held.saved, `saved at p=${p}`).toEqual([true, true]);
      expect(held.hostReady, `hostReady at p=${p}`).toBe(false);
      expect(held.allocated, `allocated at p=${p}`).toBe(false);
      expect(held.loaded, `loaded at p=${p}`).toEqual([false, false]);
      expect(held.ready, `ready at p=${p}`).toBe(false);
      expect(held.resumed, `resumed at p=${p}`).toBe(false);
      expect(
        compute2DCanvasDataset("inference-mechanism", 6, p, 2, { offloadHoldBarrier: true }).result,
      ).toBe("barrier-held");
    }
    const readout0375 = renderToStaticMarkup(
      createElement(OffloadReadout, { progress: 0.375, holdBarrier: true, onSeek: () => {} }),
    );
    expect(readout0375).toContain("请求 A 正在归还显存页 2、7 的引用");
    const readout05 = renderToStaticMarkup(
      createElement(OffloadReadout, { progress: 0.5, holdBarrier: true, onSeek: () => {} }),
    );
    expect(readout05).toContain("整段完成通知已暂扣 · 主机段未登记，B 暂不能命中");
    expect(readout05).not.toContain("<h4>B 命中并分新页");
    expect(readout05).toContain("主机未登记 · 未触发申请");
    expect(readout05).not.toContain("正在申请 9、10");
    const readout10 = renderToStaticMarkup(
      createElement(OffloadReadout, { progress: 1, holdBarrier: true, onSeek: () => {} }),
    );
    expect(readout10).toContain("整段完成通知已暂扣 · 主机段未登记，B 暂不能命中");
    expect(readout10).not.toContain("<h4>完成后恢复计算");
    expect(compute2DCanvasDataset("inference-mechanism", 6, 1).result).toBe("host=ready;gpu=9,10;next=4");

    const heldHtml = renderToStaticMarkup(
      createElement(KvCpuOffloadScene2D, { progress: 1, holdBarrier: true, onSeek: () => {} }),
    );
    expect(heldHtml).toContain("通知已暂扣");
    expect(heldHtml).toContain("禁止命中、禁止分新页 9,10 与上核生成 p4");
  });

  it("7. collective-9x16：全部 9 个集合通信原语在终态的 4×4 矩阵（144 格）严格满足各原语数学定义", () => {
    const expected: (number | null)[][][] = [
      Array.from({ length: 4 }, () => [1, 2, 3, 4]),
      [
        [1, null, null, null],
        [null, 2, null, null],
        [null, null, 3, null],
        [null, null, null, 4],
      ],
      [
        [1, 2, 3, 4],
        [null, null, null, null],
        [null, null, null, null],
        [null, null, null, null],
      ],
      Array.from({ length: 4 }, () => [1, 2, 3, 4]),
      [
        [1111, 2222, 3333, 4444],
        [null, null, null, null],
        [null, null, null, null],
        [null, null, null, null],
      ],
      [
        [1111, null, null, null],
        [null, 2222, null, null],
        [null, null, 3333, null],
        [null, null, null, 4444],
      ],
      Array.from({ length: 4 }, () => [...COLLECTIVE_SUM]),
      [0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((b) => COLLECTIVE_INPUT[b]![r]!)),
      Array.from({ length: 4 }, () => [...COLLECTIVE_SUM]),
    ];
    for (let kind = 0; kind < COLLECTIVES.length; kind++) {
      expect(collectiveFrame(kind, 1).output, COLLECTIVES[kind]!.name).toEqual(expected[kind]);
    }
  });

  it("8. ring-6x4：逻辑环 3 轮 RS + 3 轮 AG 共 24 次邻居收发，到达暂存显示 +incoming 且终态四卡同拿全集", () => {
    const totalSec = collectiveSeconds(8);
    for (let round = 0; round < 6; round++) {
      const action = round + 4;
      const pArrive = (4 + (action + 0.78) * 3.6) / totalSec;
      const fArrive = collectiveFrame(8, pArrive);
      expect(fArrive.arrived).toBe(true);
      expect(fArrive.applied).toBe(false);
      expect(fArrive.current!.transfers).toHaveLength(4);
      for (const t of fArrive.current!.transfers) {
        expect(t.to).toBe((t.from + 1) % 4);
      }
      const htmlArrive = renderToStaticMarkup(
        createElement(CollectiveCommScene2D, { kind: 8, progress: pArrive, onSeek: () => {} }),
      );
      expect(htmlArrive).toMatch(
        round < 3 ? /wiki-s2d-staged-addon"[^>]*>\+/ : /wiki-s2d-staged-addon"[^>]*>→/,
      );
    }
    expect(collectiveFrame(8, 1).output).toEqual(Array.from({ length: 4 }, () => [...COLLECTIVE_SUM]));
  });

  it("9. alltoall-reverse：All-to-All 16 个输出槽逐一反向溯源，精确唯一高亮转置源槽 (rank=b, slot=r)（P1-06 回归）", () => {
    for (const targetRank of [0, 1, 2, 3]) {
      for (const targetSlot of [0, 1, 2, 3]) {
        const val = COLLECTIVE_INPUT[targetSlot]![targetRank]!;
        const html = renderToStaticMarkup(
          createElement(CollectiveCommScene2D, {
            kind: 7,
            progress: 1,
            selection: {
              mode: "cell",
              sourceRank: targetSlot,
              sourceSlot: targetRank,
              targetRank,
              targetSlot,
              value: val,
            },
            onSeek: () => {},
          }),
        );
        expect(html).toContain(
          `发前 r${targetSlot}[槽${targetRank}]=${val} ↔ 发后 r${targetRank}[槽${targetSlot}]`,
        );
        const focusedMatches = html.match(/wiki-s2d-cell[^"]*is-focused/g) ?? [];
        expect(focusedMatches, `(${targetRank},${targetSlot}) must focus 1 input + 1 output`).toHaveLength(2);
      }
    }
    // R2-P1-2: Switching from All-to-All (kind 7) to Broadcast (0) or Ring (8) clears/ignores cell trace
    const staleCellSel = {
      mode: "cell" as const,
      sourceRank: 1,
      sourceSlot: 2,
      targetRank: 2,
      targetSlot: 1,
      value: 30,
    };
    for (const otherKind of [0, 8]) {
      const otherHtml = renderToStaticMarkup(
        createElement(CollectiveCommScene2D, {
          kind: otherKind,
          progress: 1,
          selection: staleCellSel,
          onSeek: () => {},
        }),
      );
      expect(otherHtml).not.toContain("发前 r1[槽2]=30");
      expect(otherHtml.match(/wiki-s2d-cell[^"]*is-focused/g) ?? []).toHaveLength(0);
    }
  });

  it("10. imperative-2d-playback：7 处 2D 场景 60fps 播放期间仅在离散语义跳变时触发 React commit，并用 sync2DHostDatasetDom 原地写 DOM", () => {
    const mockHost = { dataset: {} as DOMStringMap } as HTMLDivElement;
    const ds1 = compute2DCanvasDataset("inference-mechanism", 2, 1, 2, { pdArchMode: "hybrid" });
    sync2DHostDatasetDom(mockHost, ds1);
    expect(mockHost.dataset.result).toBe("P=released;D=ready-s4");
    expect(mockHost.dataset.progress).toBe("1.0000");
    sync2DHostDatasetDom(mockHost, compute2DCanvasDataset("inference-mechanism", 0, 0.255, 2));
    expect(mockHost.dataset.mechanism).toBeUndefined();
    expect(mockHost.dataset.progress).toBe("0.2550");

    const targets: ReadonlyArray<{
      id: "collective-communication" | "inference-mechanism" | "parallel-mechanism";
      step: number;
      maxCommits: number;
    }> = [
      { id: "collective-communication", step: 0, maxCommits: 35 },
      { id: "collective-communication", step: 7, maxCommits: 60 },
      { id: "collective-communication", step: 8, maxCommits: 45 },
      // 8 rows × (receiving→scored) + 8 rows × (start→contributing→settled) = 43 discrete commits (~97.6% reduction)
      { id: "inference-mechanism", step: 0, maxCommits: 45 },
      { id: "inference-mechanism", step: 2, maxCommits: 35 },
      { id: "inference-mechanism", step: 6, maxCommits: 35 },
      // Phase 0..4 including SPReadout row-level ReduceScatter / RMSNorm / AllGather / Projection ticks = 37 commits (~97.9% reduction)
      { id: "parallel-mechanism", step: 1, maxCommits: 40 },
      // 48s clip (2,880 frames at 60fps) -> 59 discrete CPReadout causal-position ticks (~98% reduction)
      { id: "parallel-mechanism", step: 2, maxCommits: 65 },
      { id: "parallel-mechanism", step: 3, maxCommits: 35 },
    ];
    for (const target of targets) {
      let commits = 0;
      let prevKey = "";
      // Simulate 60fps playback across 1,800 frames (30s clip)
      for (let i = 0; i <= 1800; i += 1) {
        const p = i / 1800;
        const nextKey = compute2DSemanticKey(target.id, target.step, p, DEFAULT_SCENE_2D_STATE);
        if (nextKey !== prevKey) {
          commits += 1;
          prevKey = nextKey;
        }
      }
      expect(commits, `${target.id}:${target.step} semantic commits`).toBeGreaterThanOrEqual(4);
      expect(commits, `${target.id}:${target.step} semantic commits`).toBeLessThanOrEqual(target.maxCommits);
    }

    // Offload semantic key must distinguish resumed=false (94%) vs resumed=true (97%) before 100%
    const offloadBeforeResume = compute2DSemanticKey("inference-mechanism", 6, 0.94, DEFAULT_SCENE_2D_STATE);
    const offloadAfterResume = compute2DSemanticKey("inference-mechanism", 6, 0.97, DEFAULT_SCENE_2D_STATE);
    expect(offloadAfterResume).not.toBe(offloadBeforeResume);

    // PCP contiguous mode uses mode-specific computeDynamicCpReadFrame transitions (different from paired)
    const contiguousLab: Scene2DLabState = { ...DEFAULT_SCENE_2D_STATE, pcpMode: "contiguous" };
    let contiguousCommits = 0;
    let prevContig = "";
    let observedModeDiff = false;
    for (let i = 0; i <= 1800; i += 1) {
      const p = i / 1800;
      const ck = compute2DSemanticKey("parallel-mechanism", 2, p, contiguousLab);
      const pk = compute2DSemanticKey("parallel-mechanism", 2, p, DEFAULT_SCENE_2D_STATE);
      if (ck !== pk) observedModeDiff = true;
      if (ck !== prevContig) {
        contiguousCommits += 1;
        prevContig = ck;
      }
    }
    expect(observedModeDiff).toBe(true);
    expect(contiguousCommits).toBeGreaterThanOrEqual(8);
    expect(contiguousCommits).toBeLessThanOrEqual(65);
    // Verify contiguous card-0 read transition changes the key even when paired card-0 stays in the same step
    const readA = computeDynamicCpReadFrame(2, 0.6, 0, { pcpMode: "contiguous" });
    const readB = computeDynamicCpReadFrame(2, 0.64, 0, { pcpMode: "contiguous" });
    expect(`${readA.position}:${readA.consumed}:${readA.scored}:${readA.weighted}`).not.toBe(
      `${readB.position}:${readB.consumed}:${readB.scored}:${readB.weighted}`,
    );
    expect(compute2DSemanticKey("parallel-mechanism", 2, 0.6, contiguousLab)).not.toBe(
      compute2DSemanticKey("parallel-mechanism", 2, 0.64, contiguousLab),
    );
  });

  it("11. causality-guards：2D 场景严格遵守因果门控（Attention m_i receiving→scored、SP/PCP/DCP 不提前泄漏终态）", () => {
    // Attention phase 1 row 0 (starts at p=0.25): p=0.255 (rowLocal=0.16 < 0.45) is receiving, p=0.27 (rowLocal=0.64 >= 0.45) is scored
    const attnReceivingKey = compute2DSemanticKey("inference-mechanism", 0, 0.255, DEFAULT_SCENE_2D_STATE);
    const attnScoredKey = compute2DSemanticKey("inference-mechanism", 0, 0.27, DEFAULT_SCENE_2D_STATE);
    expect(attnReceivingKey).not.toBe(attnScoredKey);
    const attnReceivingHtml = renderRouter({
      id: "inference-mechanism",
      step: 0,
      progress: 0.255,
      labState: DEFAULT_SCENE_2D_STATE,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    expect(attnReceivingHtml).toContain("is-receiving");

    // PCP at progress=0 must not leak final attention output vector [25, 15, 12.5, 7.5]
    const pcpStartHtml = renderRouter({
      id: "parallel-mechanism",
      step: 2,
      progress: 0,
      labState: DEFAULT_SCENE_2D_STATE,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    expect(pcpStartHtml).not.toContain("25, 15, 12.5, 7.5");

    // SP at progress=0 shows full logical [4×4] input cue and does not leak RMSNorm final normalized output in equation bar
    const spStartHtml = renderToStaticMarkup(
      createElement(SpRowSplitScene2D, { progress: 0, onSeek: () => {} }),
    );
    expect(spStartHtml).toContain("[4×4]");
    expect(spStartHtml).not.toContain("已 ÷");

    // DCP before merge lands (progress=0.72, phase 3 local < 0.12 => merge.landed === 0) must not show "已落稳" or premature naive average
    const dcpBeforeLandHtml = renderToStaticMarkup(
      createElement(DcpLseMergerScene2D, { progress: 0.72, q0: 2, onChangeQ0: () => {}, onSeek: () => {} }),
    );
    expect(dcpBeforeLandHtml).not.toContain("已落稳");
    expect(dcpBeforeLandHtml).not.toContain("朴素平均");
    expect(dcpBeforeLandHtml).toContain("传输中");

    // #30 P2-4: PCP at progress=0.76 (Q7 read 7/8, complete=false) must not leak final 64 ÷ 8 or [8,9,10,11]
    const pcpMidHtml = renderRouter({
      id: "parallel-mechanism",
      step: 2,
      progress: 0.76,
      labState: DEFAULT_SCENE_2D_STATE,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    expect(pcpMidHtml).not.toContain("64 ÷ 8");
    expect(pcpMidHtml).toContain("正在累计首通道");

    // #30 P2-4: SP at progress=0.854 (proj.written[0]=0.024 < 1) must not leak final projected output [1.8, 3.2]
    const spMidHtml = renderToStaticMarkup(
      createElement(SpRowSplitScene2D, { progress: 0.854, onSeek: () => {} }),
    );
    expect(spMidHtml).not.toContain("1.8, 3.2");
    expect(spMidHtml).not.toContain(">1.8<");

    // #30 P2-5: 5 concurrent reserveCanvasSlot calls strictly cap active + reserved <= MAX_ACTIVE_CANVAS_SLOTS (4)
    const cancelled: string[] = [];
    const ids = ["c1", "c2", "c3", "c4", "c5"];
    for (const cid of ids) {
      reserveCanvasSlot(cid, () => cancelled.push(cid));
    }
    expect(getActiveCanvasSlotCount() + getReservedCanvasSlotCount()).toBeLessThanOrEqual(
      MAX_ACTIVE_CANVAS_SLOTS,
    );
    expect(cancelled).toEqual(["c1"]);
    for (const cid of ids) cancelCanvasSlotReservation(cid);
  });

  it("12. wave2-scene-fixes：PCP 统一槽游标与聚拢门控、Offload 主机虚线待提交与覆写归属、Collective 中间累加虚框", () => {
    // P2-16: PCP phase 1 early (gather < 1) must not claim p0..p7 ready; phase 2 slot 0 must not scan Q7 prematurely
    const pcpEarlyPhase1 = renderRouter({
      id: "parallel-mechanism",
      step: 2,
      progress: 0.24,
      labState: DEFAULT_SCENE_2D_STATE,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    expect(pcpEarlyPhase1).not.toContain("全键列就绪");

    const pcpAt80 = renderRouter({
      id: "parallel-mechanism",
      step: 2,
      progress: 0.8,
      labState: DEFAULT_SCENE_2D_STATE,
      onPatchLabState: () => {},
      onSeek: () => {},
    });
    const cpReadAt80 = computeDynamicCpReadFrame(2, 0.8, 0, { pcpMode: "paired" });
    expect(pcpAt80).toContain(`卡0 追踪 q7（${cpReadAt80.consumed}/8对）`);
    expect(pcpAt80).toContain(
      `正在累计首通道（已读 ${cpReadAt80.consumed}/8 项）：${cpReadAt80.total.u} ÷ ${cpReadAt80.consumed}`,
    );

    // semanticKey changes whenever Q7 consumed count advances inside phase 2 (no skipped continuous playback steps)
    const pBeforeStep = 0.7;
    const pAfterStep = 0.76;
    expect(computeDynamicCpReadFrame(2, pAfterStep, 0, { pcpMode: "paired" }).consumed).toBeGreaterThan(
      computeDynamicCpReadFrame(2, pBeforeStep, 0, { pcpMode: "paired" }).consumed,
    );
    expect(compute2DSemanticKey("parallel-mechanism", 2, pAfterStep, DEFAULT_SCENE_2D_STATE)).not.toBe(
      compute2DSemanticKey("parallel-mechanism", 2, pBeforeStep, DEFAULT_SCENE_2D_STATE),
    );

    // P2-17 & P2-18: Offload Host DRAM shows dashed pending-commit frame when bytes arrived but hostReady=false;
    // mid-overwrite does not label A's old bytes as C's "有效 KV"; D2H progress bar stays monotonic under barrier hold
    const offloadPendingHost = renderToStaticMarkup(
      createElement(KvCpuOffloadScene2D, { progress: 0.34, holdBarrier: true, onSeek: () => {} }),
    );
    expect(offloadPendingHost).toContain("is-partial-dashed");
    expect(offloadPendingHost).toContain("border-style:dashed");

    const offloadMidOverwrite = renderToStaticMarkup(
      createElement(KvCpuOffloadScene2D, { progress: 3.5 / 8, onSeek: () => {} }),
    );
    expect(offloadMidOverwrite).toContain("旧 A → 覆写为 C");
    expect(offloadMidOverwrite).toContain("C 正在覆写 A 旧页");
    expect(offloadMidOverwrite).not.toContain("请求 C</span> 页 2（覆写中）</strong><span>有效 KV</span>");

    // Monotonic D2H bar width under barrier hold across phases 0..7
    let prevPct = 0;
    for (let i = 0; i <= 80; i += 1) {
      const html = renderToStaticMarkup(
        createElement(KvCpuOffloadScene2D, { progress: i / 80, holdBarrier: true, onSeek: () => {} }),
      );
      const m = /D2H 保存流[\s\S]*?width:(\d+)%/.exec(html);
      expect(m, `missing D2H bar at step ${i}`).not.toBeNull();
      const pct = Number(m![1]!);
      expect(pct, `D2H bar regressed at step ${i}`).toBeGreaterThanOrEqual(prevPct);
      expect(pct).toBeLessThanOrEqual(90);
      prevPct = pct;
    }

    // P2-19: Reduce (kind=4) intermediate applied sum (after 2 of 4 ranks, value=11 != 1111) keeps partial styling
    const pReduceMid = (4 + 1.9 * 3.6) / collectiveSeconds(4);
    const fReduceMid = collectiveFrame(4, pReduceMid);
    expect(fReduceMid.output[0]![0]).toBe(11);
    const reduceMidHtml = renderToStaticMarkup(
      createElement(CollectiveCommScene2D, { kind: 4, progress: pReduceMid, onSeek: () => {} }),
    );
    expect(reduceMidHtml).toContain("累加中");
    expect(reduceMidHtml).toContain("is-partial-dashed");
  });
});
