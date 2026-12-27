import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "./deployCalculator";
import { type BlockLayout, blocksAtLength, residentCapacity } from "./kvAdmission";

describe("kvAdmission — blocksAtLength & residentCapacity numerical invariants", () => {
  it("computes exact paged block counts for standard, multi-group, extraBlocks, and DeepSeek V4 layouts", () => {
    expect(blocksAtLength({ blockSize: 128 }, 1)).toBe(1);
    expect(blocksAtLength({ blockSize: 128 }, 128)).toBe(1);
    expect(blocksAtLength({ blockSize: 128 }, 129)).toBe(2);
    expect(blocksAtLength({ blockSize: 128, groups: 2 }, 256)).toBe(4);
    expect(blocksAtLength({ blockSize: 128, groups: 2, extraBlocks: 3 }, 257)).toBe(9);

    const dsV4 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      maxModelLen: 8192,
    });
    const stage0 = dsV4.fourQuestions.q2Capacity.ppStageSlices?.[0];
    expect(stage0).toBeDefined();
    expect(blocksAtLength(stage0!.layout, 4096)).toBeGreaterThan(blocksAtLength(stage0!.layout, 512));
  });

  it("matches exact per-stage bottleneck formula, scales by DP, and caps at maxNumSeqs", () => {
    const plan = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a3-die64g",
      tpSize: 2,
      ppSize: 2,
      dpSize: 2,
      weightPrecision: "bf16",
      maxModelLen: 8192,
      maxNumSeqs: 32,
      blockSize: 128,
    });
    const res = residentCapacity(plan, 2048);
    expect(res.length).toBe(2048);
    expect(res.perLane).toHaveLength(2);
    for (const slice of plan.fourQuestions.q2Capacity.ppStageSlices!) {
      const row = res.perLane.find((r) => r.stage === slice.stageIndex)!;
      const expectedBlocks = blocksAtLength(slice.layout, 2048);
      expect(row.blocks).toBe(expectedBlocks);
      const expectedPages = Math.max(
        0,
        Math.floor((slice.kvPoolPointBytes - slice.fixedLinearStateBytes) / slice.kvBytesPerBlock) - 1,
      );
      const expectedPoint = Math.max(0, Math.min(32, Math.floor(expectedPages / expectedBlocks)));
      expect(row.point).toBe(expectedPoint);
    }
    expect(res.point).toBe(Math.min(...res.perLane.map((r) => r.point)) * 2);
    expect(res.low).toBeLessThanOrEqual(res.point);
    expect(res.point).toBeLessThanOrEqual(res.high);
    expect(res.high).toBeLessThanOrEqual(32 * 2);

    // Shorter sequences never have lower resident capacity than longer sequences
    const shorter = residentCapacity(plan, 512);
    expect(shorter.point).toBeGreaterThanOrEqual(res.point);
  });

  it("enforces linear-attention per-sequence state budget alongside paged KV blocks", () => {
    const hybrid = evaluateDeployPlan({
      model: "hybrid-kda-gqa",
      cardId: "a2-32g",
      weightPrecision: "bf16",
      tpSize: 4,
      maxModelLen: 4096,
      maxNumSeqs: 128,
    });
    const cap = residentCapacity(hybrid, 1024);
    const stage0 = hybrid.fourQuestions.q2Capacity.ppStageSlices![0]!;
    expect(stage0.perSeqFixedLinearStateBytes).toBeGreaterThan(0);
    const linearLimit = Math.floor(stage0.kvPoolPointBytes / stage0.perSeqFixedLinearStateBytes);
    expect(cap.perLane[0]!.point).toBeLessThanOrEqual(linearLimit);
    expect(cap.point).toBe(cap.perLane[0]!.point);
  });

  it("rejects out-of-range lengths, non-integers, and plans missing ppStageSlices", () => {
    const plan = evaluateDeployPlan({
      model: "Qwen3-8B",
      cardId: "a3-die64g",
      tpSize: 2,
      maxModelLen: 4096,
    });
    expect(() => residentCapacity(plan, 0)).toThrow(/上下文范围/);
    expect(() => residentCapacity(plan, -4)).toThrow(/上下文范围/);
    expect(() => residentCapacity(plan, 128.5)).toThrow(/上下文范围/);
    expect(() => residentCapacity(plan, 4097)).toThrow(/上下文范围/);

    const missingStages = {
      ...plan,
      fourQuestions: {
        ...plan.fourQuestions,
        q2Capacity: {
          ...plan.fourQuestions.q2Capacity,
          ppStageSlices: [],
        },
      },
    };
    expect(() => residentCapacity(missingStages, 512)).toThrow(/KV 块布局/);

    // Zero-kvBytesPerBlock fallback layout exercises linear-only branch safely
    const zeroKvStage = {
      ...plan.fourQuestions.q2Capacity.ppStageSlices![0]!,
      kvBytesPerBlock: 0,
      fixedLinearStateBytes: 1024,
      perSeqFixedLinearStateBytes: 512,
      kvPoolLowBytes: 512,
      kvPoolPointBytes: 4096,
      kvPoolHighBytes: 4096,
      layout: { blockSize: 128 } satisfies BlockLayout,
    };
    const linearOnlyPlan = {
      ...plan,
      fourQuestions: {
        ...plan.fourQuestions,
        q2Capacity: { ...plan.fourQuestions.q2Capacity, ppStageSlices: [zeroKvStage] },
      },
    };
    const linRes = residentCapacity(linearOnlyPlan, 256);
    expect(linRes.low).toBe(0); // kvPoolLowBytes (512) < fixedLinearStateBytes (1024)
    expect(linRes.point).toBe(Math.min(plan.inputSummary.maxNumSeqs, Math.floor(4096 / 512)));
  });
});
