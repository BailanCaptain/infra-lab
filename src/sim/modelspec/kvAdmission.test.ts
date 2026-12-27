import { describe, expect, it } from "vitest";
import { evaluateWorkbenchDeployment } from "../pareto/a3/workbenchTrace";
import { evaluateDeployPlan } from "./deployCalculator";
import { type BlockLayout, blocksAtLength, residentCapacity } from "./kvAdmission";
import { projectDeployment } from "./workbenchPlacement";

describe("kvAdmission — blocksAtLength & residentCapacity numerical invariants", () => {
  it("computes exact paged block counts for standard, multi-group, extraBlocks, and DeepSeek V4.1 CED layouts", () => {
    expect(blocksAtLength({ blockSize: 128 }, 1)).toBe(1);
    expect(blocksAtLength({ blockSize: 128 }, 128)).toBe(1);
    expect(blocksAtLength({ blockSize: 128 }, 129)).toBe(2);
    expect(blocksAtLength({ blockSize: 128, groups: 2 }, 256)).toBe(4);
    expect(blocksAtLength({ blockSize: 128, groups: 2, extraBlocks: 3 }, 257)).toBe(9);

    const dsV41 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      tpSize: 8,
      enableEp: true,
      weightPrecision: "w8a8_dynamic",
      maxModelLen: 8192,
    });
    const stage0 = dsV41.fourQuestions.q2Capacity.ppStageSlices?.[0];
    expect(stage0).toBeDefined();
    expect(blocksAtLength(stage0!.layout, 4096)).toBeGreaterThan(blocksAtLength(stage0!.layout, 512));
    // P2-4: Short query L=128 dynamically reserves min(128, swa_cap) instead of full maxModelLen SWA window
    expect(blocksAtLength(stage0!.layout, 128)).toBe(1 + 1 + 10 * 2);
  });

  it("P1-3 & P3-4: models DeepSeek-V4.1 PP4 remote layer-20 mirror, unified min_num_blocks admission, and defensive V4 DCP scaling", () => {
    const pp4 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      version: "v0.34.0",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      ppSize: 4,
      enableEp: true,
      maxModelLen: 32768,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 512,
    });
    expect(pp4.fourQuestions.q1Fit.blockers).toEqual([]);
    const slices = pp4.fourQuestions.q2Capacity.ppStageSlices!;
    expect(slices).toHaveLength(4);
    // Stage 3 (layers 30..39) has no local isKvSource and must allocate the remote layer-20 mirror (147,712 B/block)
    expect(slices[2]!.kvBytesPerBlock).toBe(147_712);
    expect(slices[3]!.kvBytesPerBlock).toBe(147_712);

    // Unified global min_num_blocks across PP stages caps resident admission consistently with Stage 0's pool
    const minUsablePages = Math.min(
      ...slices.map((s) =>
        Math.max(0, Math.floor((s.kvPoolPointBytes - s.fixedLinearStateBytes) / s.kvBytesPerBlock) - 1),
      ),
    );
    const maxBlocksPerReq = Math.max(...slices.map((s) => blocksAtLength(s.layout, 32768)));
    expect(pp4.fourQuestions.q2Capacity.usableBlocksPoint).toBe(minUsablePages);
    expect(pp4.fourQuestions.q2Capacity.blocksPerMaxSeq).toBe(maxBlocksPerReq);

    const res = residentCapacity(pp4, 32768);
    expect(res.point).toBe(Math.floor(minUsablePages / maxBlocksPerReq));
    expect(res.point * maxBlocksPerReq).toBeLessThanOrEqual(minUsablePages);

    // P3-4: Defensive DCP > 1 blockSize scaling guard on V4Layout
    const baseV4Layout: BlockLayout = {
      blockSize: 128,
      v4: {
        c4: 21,
        c128: 20,
        slots: 22,
        block: 128,
        bytesPerBlock: 22 * (131072 + 16640),
        bytesPerIndexPage: 16640,
        inFlight: 4096,
        swaWindow: 128,
        swaGroups: 2,
        c4Groups: 1,
        c128Groups: 1,
        c128StateBlock: 32,
      },
    };
    const scaledV4Layout: BlockLayout = { ...baseV4Layout, blockSize: 256 };
    expect(blocksAtLength(scaledV4Layout, 32768)).toBeLessThan(blocksAtLength(baseV4Layout, 32768));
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

  it("reconciles DeepSeek-V4.1 PP4 unified blocksPerMaxSeq across stage6Notes and workbenchPlacement, and uses batch-level MoE weight traffic in Q3 bottleneck", () => {
    const pp4 = evaluateDeployPlan({
      model: "deepseek-v4-1-flash",
      cardId: "a3-die64g",
      weightPrecision: "w8a8",
      tpSize: 4,
      ppSize: 4,
      dpSize: 1,
      maxModelLen: 32768,
    });
    const q2 = pp4.fourQuestions.q2Capacity;
    const stage6 = pp4.stages.find((s) => s.id === "kv_cache_pool")!;
    const cedNote = stage6.notes.find((n) => n.includes("CED/YOCO"))!;
    expect(cedNote).toContain(`跨 PP 统一公共池按最严段准入共需 ${q2.blocksPerMaxSeq} 块`);

    const wbReport = evaluateWorkbenchDeployment({
      model: { presetId: "deepseek-v4-1-flash" },
      overrides: {
        cardId: "a3-die64g",
        weightPrecision: "w8a8",
        tpSize: 4,
        ppSize: 4,
        dpSize: 1,
        maxModelLen: 32768,
      },
    });
    const wb = projectDeployment(wbReport);
    const wbQ2 = wbReport.primaryPlan.fourQuestions.q2Capacity;
    const wbStage0 = wbQ2.ppStageSlices![0]!;
    expect(wbStage0.blocksPerMaxSeq).toBeDefined();
    expect(wbQ2.blocksPerMaxSeq).toBeGreaterThan(wbStage0.blocksPerMaxSeq!);
    expect(wb.kvAdmission.requiredBlocksForMaxLen).toBe(wbQ2.blocksPerMaxSeq);

    // Batch-level EP Decode bottleneck: Qwen3-30B-A3B BF16 TP8 EP B=16 ctx=4096
    // touches ~64% of local experts (~5.1 GB) vs ~1.6 GB KV traffic -> memory-bound (not kv-bandwidth-bound).
    const moeEp = evaluateDeployPlan({
      model: "Qwen3-30B-A3B",
      cardId: "a3-die64g",
      weightPrecision: "bf16",
      tpSize: 8,
      dpSize: 1,
      ppSize: 1,
      enableEp: true,
      decodeBatchSize: 16,
      decodeContextLen: 4096,
    });
    expect(moeEp.roofline.decodeWeightTrafficBytesPerStep).toBeGreaterThan(
      moeEp.roofline.activeWeightBytesPerRank * 4,
    );
    expect(moeEp.roofline.decodeWeightTrafficBytesPerStep).toBeGreaterThan(
      moeEp.roofline.decodeKvTrafficBytesPerStep,
    );
    expect(moeEp.fourQuestions.q3Roofline.primaryBottleneck).toBe("memory-bound");
  });
});
