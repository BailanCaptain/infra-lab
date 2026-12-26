import { describe, expect, it } from "vitest";
import {
  applyArcadeAction,
  applyWorkbenchAction,
  createArcadeState,
  createWorkbenchGame,
  type G5Rank,
  g2ComputeStepTelemetry,
  stepArcade,
  stepWorkbenchGame,
  type WorkbenchGameState,
} from "./arcade";

function runFrames(
  initial: WorkbenchGameState,
  seconds: number,
  onStep?: (s: WorkbenchGameState, elapsed: number) => WorkbenchGameState,
): WorkbenchGameState {
  let s = initial;
  const dt = 1 / 60;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    if (s.phase !== "running") break;
    s = stepWorkbenchGame(s, dt);
    if (onStep && s.phase === "running") {
      s = onStep(s, (i + 1) * dt);
    }
  }
  return s;
}

describe("Town Stage D v2 Inference-Architect Tactical Arcade", () => {
  it("preserves legacy ArcadeState exports for 3D compatibility", () => {
    let legacy = createArcadeState(1, true);
    legacy = stepArcade(legacy, 0.05);
    legacy = applyArcadeAction(legacy, { type: "toggle-pause" });
    expect(legacy.phase).toBe("running");
    expect(legacy.paused).toBe(true);
    expect(legacy.levelId).toBe(1);
  });

  it("G1 (#18 PagedAttention): dynamic growth causes deadlock OOM if blind-admitting, while Swap-Out/Swap-In wins 3★", () => {
    // 1. Naive blind-admit until pool fills with growing sequences -> hits deadlock OOM
    let naive = createWorkbenchGame(1, true);
    naive = runFrames(naive, 45, (s) => {
      if (s.g1.queue.length > 0) {
        return applyWorkbenchAction(s, { type: "g1-admit", queueIndex: 0 });
      }
      return s;
    });
    expect(naive.hearts).toBeLessThan(3);

    // 2. Strategic scheduler: admit selectively, Swap-Out shortest when free <= 2, Swap-In once space opens -> 3★
    let pro = createWorkbenchGame(1, true);
    pro = runFrames(pro, 60, (s) => {
      const free = s.g1.cells.filter((c) => c.seqId === null).length;
      const swapUsed = s.g1.swapSlots.reduce((acc, sw) => acc + sw.pages, 0);
      // Preempt shortest active sequence if pool is tight
      if (free <= 1 && s.g1.active.length >= 2) {
        const shortest = [...s.g1.active].sort((a, b) => a.pages - b.pages)[0]!;
        if (swapUsed + shortest.pages <= s.g1.swapCapacity) {
          return applyWorkbenchAction(s, { type: "g1-swap-out", seqId: shortest.id });
        }
        return applyWorkbenchAction(s, { type: "g1-recompute", seqId: shortest.id });
      }
      // Swap-In first ready swapped sequence when ample free pages exist
      const firstSwap = s.g1.swapSlots[0];
      if (firstSwap && firstSwap.swapCooldown <= 0 && free >= firstSwap.pages + 3) {
        return applyWorkbenchAction(s, { type: "g1-swap-in" });
      }
      // Admit queued requests safely leaving headroom for dynamic +1 page growth
      const front = s.g1.queue[0];
      if (front && free >= front.prefillPages + 5) {
        return applyWorkbenchAction(s, { type: "g1-admit", queueIndex: 0 });
      }
      return s;
    });
    expect(pro.phase).toBe("victory");
    expect(pro.stars).toBe(3);
    expect(pro.g1.baselineOomCount).toBeGreaterThanOrEqual(1);
  });

  it("G2 (#20 Chunked Prefill): static 2048 breaches 50ms TPOT redline, static 256 breaches Wave 2 TTFT, dynamic gears win 3★", () => {
    // Verify physics formula: high budget with heavy decode breaches 50ms; low decode allows 2048 safely
    expect(g2ComputeStepTelemetry(2048, 6, 2048).stepLatencyMs).toBeGreaterThan(100);
    expect(g2ComputeStepTelemetry(2048, 1, 2048).stepLatencyMs).toBeLessThanOrEqual(50);
    expect(g2ComputeStepTelemetry(256, 6, 256).stepLatencyMs).toBeLessThan(50);

    // 1. Static 2048 budget -> blows TPOT redline and dies
    let reckless = applyWorkbenchAction(createWorkbenchGame(2, true), {
      type: "g2-set-budget",
      budget: 2048,
    });
    reckless = runFrames(reckless, 25);
    expect(reckless.hearts).toBeLessThan(3);

    // 1b. Static 256 budget during Wave 2 4K RAG burst -> breaches TTFT redline
    let sluggish = applyWorkbenchAction(createWorkbenchGame(2, true), {
      type: "g2-set-budget",
      budget: 256,
    });
    sluggish.goalDone = 4;
    sluggish = runFrames(sluggish, 20);
    expect(sluggish.hearts).toBeLessThan(3);

    // 2. Dynamic gear shifting across W1/W2/W3 -> 3★ victory
    let pro = createWorkbenchGame(2, true);
    pro = runFrames(pro, 75, (s) => {
      const desired = s.g2.activeDecodes <= 1 ? 2048 : s.g2.activeDecodes <= 4 ? 512 : 256;
      if (s.g2.budget !== desired) {
        return applyWorkbenchAction(s, { type: "g2-set-budget", budget: desired });
      }
      if (s.g2.waveIndex === 3 && s.g2.gateCooldown <= 0 && s.g2.tpotStress > 20) {
        return applyWorkbenchAction(s, { type: "g2-toggle-gate" });
      }
      return s;
    });
    expect(pro.phase).toBe("victory");
    expect(pro.stars).toBe(3);
  });

  it("G3 (#21 RadixAttention): blindly admitting Noise pollutes LRU & overheats furnace; Pin + Bypass + Fast-Hit wins 3★", () => {
    // 1. Blindly admit everything (including Noise) -> LRU pollution & furnace overheat!
    let naive = createWorkbenchGame(3, true);
    for (let i = 0; i < 16 && naive.phase === "running"; i++) {
      naive = applyWorkbenchAction(naive, { type: "g3-admit-cache" });
      naive = runFrames(naive, 0.25);
    }
    expect(naive.g3.noisePolluted).toBeGreaterThanOrEqual(3);
    expect(naive.hearts).toBeLessThan(3);

    // 2. Architect play: Bypass Noise, Fast-Hit cached, Admit hot & Pin hot prefixes -> 3★ with >=70% hit rate
    let pro = createWorkbenchGame(3, true);
    for (let i = 0; i < 20 && pro.phase === "running"; i++) {
      const cur = pro.g3.current;
      if (!cur) break;
      if (cur.prefix === "noise") {
        pro = applyWorkbenchAction(pro, { type: "g3-bypass" });
      } else {
        const hitSlot = pro.g3.slots.find((sl) => sl.prefix === cur.prefix);
        if (hitSlot) {
          pro = applyWorkbenchAction(pro, { type: "g3-fast-hit" });
        } else {
          pro = applyWorkbenchAction(pro, { type: "g3-admit-cache" });
          const justAdded = pro.g3.slots.find((sl) => sl.prefix === cur.prefix);
          const pinCount = pro.g3.slots.filter((sl) => sl.pinned).length;
          if (justAdded && !justAdded.pinned && pinCount < pro.g3.maxPins) {
            pro = applyWorkbenchAction(pro, { type: "g3-toggle-pin", slotIndex: justAdded.slotIndex });
          }
        }
      }
      pro = runFrames(pro, 0.8);
    }
    expect(pro.phase).toBe("victory");
    expect(pro.stars).toBe(3);
    expect(pro.g3.noiseBypassed).toBeGreaterThanOrEqual(4);
    expect(pro.g3.noisePolluted).toBe(0);
  });

  it("G4 (#35 P/D Disaggregation): static 3P:1D triggers RDMA 4/4 backpressure in Wave 2 CoT; dynamic xPyD wins 3★", () => {
    // 1. Static 3P:1D untouched into Wave 2 CoT -> hits RDMA backpressure lockout & loses hearts
    const naive = runFrames(createWorkbenchGame(4, true), 55);
    expect(naive.hearts).toBeLessThan(3);

    // 2. Dynamic xPyD reconfiguration (3P:1D in RAG -> 1P:3D in CoT -> 2P:2D in Mixed) + RDMA flush -> 3★
    let pro = createWorkbenchGame(4, true);
    pro = runFrames(pro, 90, (s) => {
      const desiredD = s.g4.regime === "rag" ? 1 : s.g4.regime === "cot" ? 3 : 2;
      const effectiveD = s.g4.nodes.filter((n) =>
        n.drainingSec > 0 ? n.pendingRole === "D" : n.role === "D",
      ).length;
      if (effectiveD < desiredD) {
        const pNode = s.g4.nodes.find((n) => n.role === "P" && n.drainingSec <= 0);
        if (pNode) return applyWorkbenchAction(s, { type: "g4-toggle-node", nodeId: pNode.id });
      } else if (effectiveD > desiredD) {
        const dNode = s.g4.nodes.find((n) => n.role === "D" && n.drainingSec <= 0);
        if (dNode) return applyWorkbenchAction(s, { type: "g4-toggle-node", nodeId: dNode.id });
      }
      if (s.g4.rdmaBus.length >= 2 && s.g4.flushCooldown <= 0) {
        return applyWorkbenchAction(s, { type: "g4-rdma-flush" });
      }
      return s;
    });
    expect(pro.phase).toBe("victory");
    expect(pro.stars).toBe(3);
  });

  it("G5 (#40 8-Card HCCL Forensics): wrong victim or decoy timeout loses hearts; probing + exact prescriptions win 3★", () => {
    let bad = createWorkbenchGame(5, true);
    // Probe victim R0 (Case 1 culprit is R3) and apply decoy timeout B -> hurts
    bad = applyWorkbenchAction(bad, { type: "g5-probe-rank", rank: 0 });
    expect(bad.g5.probesLeft).toBe(3);
    bad = applyWorkbenchAction(bad, { type: "g5-apply-prescription", optionId: "A" });
    expect(bad.hearts).toBe(2);
    // Now probe real culprit R3, but pick decoy "调大 HCCL_EXEC_TIMEOUT" (B) -> hurts with counter-explanation
    bad = applyWorkbenchAction(bad, { type: "g5-probe-rank", rank: 3 });
    bad = applyWorkbenchAction(bad, { type: "g5-apply-prescription", optionId: "B" });
    expect(bad.hearts).toBe(1);
    expect(bad.g5.lastFeedback).toContain("误诊");

    // Perfect SRE solve across all 3 real production incidents (R3/A, R6/B, R5/A)
    let pro = createWorkbenchGame(5, true);
    const answers: readonly { culprit: G5Rank; opt: "A" | "B" | "C" | "D" }[] = [
      { culprit: 3, opt: "A" },
      { culprit: 6, opt: "B" },
      { culprit: 5, opt: "A" },
    ];
    for (const ans of answers) {
      pro = applyWorkbenchAction(pro, { type: "g5-probe-rank", rank: ans.culprit });
      pro = applyWorkbenchAction(pro, { type: "g5-apply-prescription", optionId: ans.opt });
    }
    expect(pro.phase).toBe("victory");
    expect(pro.stars).toBe(3);
    expect(pro.g5.casesSolved).toBe(3);

    // Instant R restart resets cleanly
    const restarted = applyWorkbenchAction(pro, { type: "restart" });
    expect(restarted.phase).toBe("running");
    expect(restarted.hearts).toBe(3);
    expect(restarted.g5.caseIndex).toBe(0);
  });
});
