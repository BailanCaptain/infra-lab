import { describe, expect, it } from "vitest";
import { addresses, arrivals, pageRefs, type Study } from "./demonstration";
import {
  evaluateStage,
  MAX_VISIBLE_BADGES,
  STAGE_TEXELS_PER_METRE,
  type StepStageScript,
} from "./stagecraft";

function makeStudy(act: number, phase: number, progress: number, chapter = 18): Study {
  return { act, phase, progress, chapter };
}

const pagedFixture: StepStageScript = {
  act: 5,
  phase: 0,
  durationSec: 7.2,
  spotlight: { chapters: [18, 19], radiusMetres: 6.4 },
  beats: [
    {
      kind: "conflict",
      range: [0, 0.35],
      chip: "连续撞墙",
      story: "空 14 格隔成 5、5、4，连体 7 格长筏撞墙卡死",
      kpi: { label: "连续分配", value: "5 < 7 卡死", tone: "danger" },
      cameraTargets: [
        { kind: "court", chapter: 18 },
        { kind: "actor", actorId: "raft-C" },
      ],
    },
    {
      kind: "trigger",
      range: [0.35, 0.68],
      chip: "拆块分页",
      story: "解扣拆成 7 艘单格页舟散装入池",
      kpi: { label: "分页", value: "7 页散装", tone: "action" },
      cameraTargets: [
        { kind: "court", chapter: 18 },
        { kind: "court", chapter: 19 },
      ],
      hitStopAt: 0.35,
    },
    {
      kind: "resolve",
      range: [0.68, 1],
      chip: "散装满载",
      story: "块表记住顺序，零散空槽全利用",
      kpi: { label: "浪费", value: "14 → 0", tone: "success" },
      cameraTargets: [{ kind: "court", chapter: 18 }],
    },
  ],
  badges: [
    {
      id: "b1",
      anchor: { kind: "court", chapter: 18 },
      text: "标签1",
      tone: "danger",
      visibleRange: [0, 1],
      priority: 4,
    },
    {
      id: "b2",
      anchor: { kind: "court", chapter: 19 },
      text: "标签2",
      tone: "kv",
      visibleRange: [0, 1],
      priority: 3,
    },
    {
      id: "b3",
      anchor: { kind: "actor", actorId: "raft-C" },
      text: "标签3",
      tone: "action",
      visibleRange: [0, 1],
      priority: 2,
    },
    {
      id: "b4",
      anchor: { kind: "artisan", role: "researcher" },
      text: "溢出标签",
      tone: "neutral",
      visibleRange: [0, 1],
      priority: 1,
    },
  ],
  artisans: [
    { role: "researcher", pose: "alarm", range: [0, 0.35], bubbleText: "! 空14格却卡死" },
    { role: "researcher", pose: "action", range: [0.35, 0.68], bubbleText: "⚡ 切成单格页!" },
    { role: "researcher", pose: "celebrate", range: [0.68, 1], bubbleText: "✓ 散装拼齐7格!" },
  ],
  archetype: {
    kind: "paged-allocation",
    contiguousRuns: [5, 5, 4],
    requestBlocks: 7,
    physicalTargets: arrivals,
  },
};

describe("stagecraft deterministic 3-beat solver (sim layer)", () => {
  it("is strictly pure and idempotent across arbitrary forward/backward seeks", () => {
    const forward = evaluateStage(makeStudy(5, 0, 0.48, 18), pagedFixture);
    evaluateStage(makeStudy(5, 0, 0.99, 18), pagedFixture);
    evaluateStage(makeStudy(5, 0, 0.02, 18), pagedFixture);
    const backward = evaluateStage(makeStudy(5, 0, 0.48, 18), pagedFixture);
    expect(backward).toEqual(forward);
  });

  it("solves paged-allocation from rigid collision sparks to unlatched physical crystals", () => {
    const conflict = evaluateStage(makeStudy(5, 0, 0.15, 18), pagedFixture);
    expect(conflict.beatIndex).toBe(0);
    expect(conflict.vessels).toHaveLength(7);
    expect(conflict.vessels.every((v) => v.coupled && v.scale >= 1.2 && v.z > 0.35)).toBe(true);
    expect(conflict.vessels.some((v) => v.stalled)).toBe(true);
    expect(conflict.particles.some((pt) => pt.kind === "spark" && pt.scale >= 1.3)).toBe(true);
    expect(conflict.particles.some((pt) => pt.kind === "steam" && pt.scale >= 1.0)).toBe(true);
    expect(conflict.artisans[0]?.pose).toBe("alarm");

    const trigger = evaluateStage(makeStudy(5, 0, 0.355, 18), pagedFixture);
    expect(trigger.beatIndex).toBe(1);
    expect(trigger.hitStop).toBeGreaterThan(0);

    // Beat 3 (phase 3, actProgress 0.92): canonical shared prefix seals (ref=2) sit strictly on P#1 & P#4,
    // matching demonstration.ts pageRefs(study, id) 1:1 (never mislabeling P#3 & P#5 as ref=2!).
    const beat3Study: Study & { actProgress: number } = {
      act: 5,
      phase: 3,
      progress: 0.68,
      chapter: 18,
      actProgress: 0.92,
    };
    const resolved = evaluateStage(beat3Study, pagedFixture);
    expect(resolved.beatIndex).toBe(2);
    expect(resolved.vessels.every((v) => !v.coupled)).toBe(true);
    expect(resolved.particles.some((pt) => pt.kind === "ripple")).toBe(true);
    const sharedRef2 = resolved.sharedCrystals
      .filter((c) => c.refCount === 2)
      .map((c) => c.blockId)
      .sort((a, b) => a - b);
    expect(sharedRef2).toEqual([1, 4]);
    for (const c of resolved.sharedCrystals) {
      expect(c.refCount, `P#${c.blockId} refCount`).toBe(pageRefs(beat3Study, c.blockId));
      if (c.blockId === 1 || c.blockId === 4) {
        expect(c.dualRingGlow).toBeGreaterThan(0.9);
      } else {
        expect(c.dualRingGlow).toBe(0);
      }
    }
    expect(resolved.artisans[0]?.pose).toBe("celebrate");
  });

  it("solves prefix-sharing, continuous-batch, chunked-prefill, and token-forge archetypes", () => {
    const prefixScript: StepStageScript = {
      ...pagedFixture,
      phase: 1,
      archetype: {
        kind: "prefix-sharing",
        sharedBlocks: [addresses[0], addresses[1]],
        suffixBlocks: [addresses[2], addresses[3]],
        prefixLabel: "「公共提示词」",
        suffixLabels: ["A后缀", "B后缀"],
      },
    };
    expect(evaluateStage(makeStudy(5, 1, 0.2, 21), prefixScript).sharedCrystals[0]?.refCount).toBe(1);
    const shared = evaluateStage(makeStudy(5, 1, 0.8, 21), prefixScript);
    expect(shared.sharedCrystals[0]?.refCount).toBe(2);
    expect(shared.sharedCrystals[0]?.dualRingGlow).toBeGreaterThan(0.9);

    const batchScript: StepStageScript = {
      ...pagedFixture,
      phase: 2,
      archetype: { kind: "continuous-batch", exitingId: "B", enteringId: "D", steadyId: "C", freedBlock: 10 },
    };
    expect(
      evaluateStage(makeStudy(5, 2, 0.22, 17), batchScript).vessels.find((v) => v.label === "D")?.stalled,
    ).toBe(true);
    const admitted = evaluateStage(makeStudy(5, 2, 0.85, 17), batchScript);
    expect(admitted.vessels.find((v) => v.label === "B")).toBeUndefined();
    expect(admitted.lanterns.map((l) => l.label)).toEqual(["y₁", "y₂"]);

    const chunkScript: StepStageScript = {
      ...pagedFixture,
      phase: 3,
      archetype: {
        kind: "chunked-prefill",
        longTokens: 8192,
        chunkSize: 256,
        baselineItlMs: 19,
        spikeItlMs: 80,
      },
    };
    expect(
      evaluateStage(makeStudy(5, 3, 0.25, 20), chunkScript).vessels.find((v) => v.id === "skiff-C")?.stalled,
    ).toBe(true);
    expect(
      evaluateStage(makeStudy(5, 3, 0.82, 20), chunkScript).vessels.find((v) => v.id === "skiff-C")?.stalled,
    ).toBe(false);

    const forgeScript: StepStageScript = {
      ...pagedFixture,
      act: 1,
      phase: 0,
      archetype: {
        kind: "token-forge",
        chapter: 2,
        rawText: "我喜欢猫",
        pieces: [
          { text: "我", id: 1516 },
          { text: "喜欢", id: 9942 },
          { text: "猫", id: 4081 },
        ],
      },
    };
    expect(evaluateStage(makeStudy(1, 0, 0.8, 2), forgeScript).plaques.map((p) => p.text)).toEqual([
      "「我」",
      "「喜欢」",
      "「猫」",
    ]);
  });

  it("caps simultaneous badges to <= 3, locks Duel side=0 baseline, and honors reducedMotion", () => {
    const frame = evaluateStage(makeStudy(5, 0, 0.2, 18), pagedFixture);
    expect(frame.badges).toHaveLength(MAX_VISIBLE_BADGES);
    expect(frame.badges.map((b) => b.id)).toEqual(["b1", "b2", "b3"]);
    for (const pt of frame.particles) {
      const rem = Math.abs(pt.x * STAGE_TEXELS_PER_METRE - Math.round(pt.x * STAGE_TEXELS_PER_METRE));
      expect(rem).toBeLessThan(1e-6);
    }

    const sideA = evaluateStage(
      { ...makeStudy(5, 0, 0.9, 18), branch: { test: "paging", side: 0, ms: 12, token: 6, fraction: 0.9 } },
      pagedFixture,
    );
    expect(sideA.baselineLocked).toBe(true);
    expect(sideA.beatIndex).toBe(0);

    const quiet = evaluateStage(makeStudy(5, 0, 0.35, 18), pagedFixture, { reducedMotion: true });
    expect(quiet.hitStop).toBe(0);
    expect(quiet.framing.shake).toEqual({ dx: 0, dy: 0 });
    expect(quiet.artisans.every((a) => a.bobY === 0 && a.leanAngle === 0)).toBe(true);
  });
});
