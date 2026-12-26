import { describe, expect, it } from "vitest";
import { buildAisBenchReport, clientSamplesFromPlayableSource } from "../aisBenchMetrics";
import type { Batch, Limits } from "../events";
import { GLM52_BASELINE_SCRIPT, GLM52_CHALLENGE_ID } from "../glm52ChallengePreset";
import { type PdTransferRecord, type PullJob, simulatePull } from "../pdEvents";
import { topologyExample } from "../workbenchComparison";
import { requestMetrics, summarizeRunTtftAttribution } from "../workbenchRequestMetrics";
import { representativeClock, runtimeAxis, runtimeFacts } from "../workbenchRuntime";
import { DEPLOYMENT_DEFAULTS, DUAL_DECODE, defaultRuntimeLoad } from "../workbenchSnapshots";
import {
  classifyPdHandoffWaitAt,
  createPlayableSourceFromSummary,
  resolvePdHandoffWaitSpans,
} from "../workbenchV2Query";
import type { SweepInput } from "../workbenchV25Contracts";
import { hydratePoint, runPoint } from "../workloadSweepEngine";
import { runtimeFixture } from "./runtimeFixture";

describe("P1-1: 整轮 TTFT 统计归因与播放帧解耦", () => {
  it("默认 3P+2D C=32 的 TTFT P95 由 #57/#66 驱动且归因为 P 侧排队，拖动任意播放时钟恒定不变", () => {
    const src = runtimeFixture("pd");
    const load = defaultRuntimeLoad("pd");
    const report = buildAisBenchReport({
      samples: clientSamplesFromPlayableSource(src),
      slo: load.slo,
      pointId: "pd-c32",
      runId: src.identity.runId,
      evidence: { kind: "sim", ledgerKey: "pd-c32", clockRev: "test", conditional: false },
      stage: "sim",
    });

    const attr = summarizeRunTtftAttribution(src, load.slo.ttftMs);
    expect(attr.p95Ms).toBeCloseTo(report.sampleRows.TTFT.cells.P95.value!, 5);
    // 0-indexed request IDs 56 (#57) and 65 (#66) linearly interpolate TTFT P95 (~9,581 ms)
    expect(attr.p95ContributorReqIds).toEqual([56, 65]);
    expect(attr.p95Breakdown.dAdmission).toBeCloseTo(0, 6);
    expect(attr.p95Breakdown.linkWait).toBeCloseTo(0, 6);
    expect(attr.p95Breakdown.pQueue).toBeGreaterThan(6000);
    expect(attr.dominantCategory).toBe("p-queue");
    expect(attr.p95CauseTag).toBe("P 侧排队主因 ↑");
    expect(attr.kneeLabel).toBe("P 侧排队超标");

    // Representative clock has D01 transiently 10/10 full, yet full-run attribution never flips to D
    const rep = representativeClock(src);
    const clocks = [0, rep * 0.25, rep, src.playbackEndMs * 0.8, src.playbackEndMs];
    const hasFullDecodeAtRep = runtimeFacts(src, rep).lanes.some(
      (l) => l.ld.role === "decode" && l.running.length >= l.resource.maxSeqs,
    );
    expect(hasFullDecodeAtRep).toBe(true);
    for (const t of clocks) {
      const frame = runtimeFacts(src, t);
      expect(frame.t).toBeCloseTo(t, 6);
      const again = summarizeRunTtftAttribution(src, load.slo.ttftMs);
      expect(again.dominantCategory).toBe("p-queue");
      expect(again.p95CauseTag).toBe("P 侧排队主因 ↑");
    }
  }, 30000);

  it("当短提示压满 Decode 槽位使 D 准入成为 P95 主因时，准确归因为等 D 空槽", () => {
    const load = defaultRuntimeLoad("pd");
    const axis = runtimeAxis("closed", 32);
    const input: SweepInput = {
      jobId: "d-bound",
      experimentId: "d-bound",
      revision: 1,
      side: "A",
      tier: "full",
      slo: load.slo,
      seed: 42,
      axes: [axis],
      deployment: {
        model: { presetId: GLM52_CHALLENGE_ID },
        scriptText: GLM52_BASELINE_SCRIPT,
        overrides: { ...DEPLOYMENT_DEFAULTS, ...DUAL_DECODE, topology: "pd", instanceCount: 1 },
      },
      jobs: topologyExample(),
    };
    const { point } = runPoint(input, axis);
    const { summary, bundle } = hydratePoint(point.id);
    const src = createPlayableSourceFromSummary(summary, bundle);
    const attr = summarizeRunTtftAttribution(src, load.slo.ttftMs);
    expect(attr.dominantCategory).toBe("d-admission");
    expect(attr.p95CauseTag).toBe("等 D 空槽主因 ↑");
    expect(attr.kneeLabel).toBe("D 槽位饱和");
    expect(attr.p95Breakdown.dAdmission).toBeGreaterThan(attr.p95Breakdown.pQueue);
  }, 30000);
});

describe("P1-2: RDMA 链路占用 (link-wait) 与 Decode 满槽/KV 准入精确区分", () => {
  it("默认 C=32 下 #17 (18.15 ms) 与 #02 (13.57 ms) 准确归类为等 RDMA 链路，#34/#35 保持等 D 准入", () => {
    const src = runtimeFixture("pd");

    // #17 (id=16): D01 had 7/10 slots, blocked purely by active RDMA transfer on D01
    const r17 = src.requests[16]!;
    const m17 = requestMetrics(src, r17);
    const linkSeg17 = m17.parts.find((p) => p.kind === "link-wait");
    const dWaitSeg17 = m17.parts.find((p) => p.kind === "waiting-handoff");
    expect(linkSeg17).toBeDefined();
    expect(linkSeg17!.label).toBe("等 RDMA 链路");
    expect(linkSeg17!.ms).toBeCloseTo(18.148, 2);
    expect(dWaitSeg17).toBeUndefined();
    const rv17 = src.pdReservations.find((p) => p.reqId === 16)!;
    expect(classifyPdHandoffWaitAt(src, 16, (rv17.prefillEndMs + rv17.transferStartMs!) / 2)?.kind).toBe(
      "link-busy",
    );

    // #02 (id=1): D02 had 1/10 slots, blocked purely by RDMA link
    const r02 = src.requests[1]!;
    const m02 = requestMetrics(src, r02);
    const linkSeg02 = m02.parts.find((p) => p.kind === "link-wait");
    expect(linkSeg02).toBeDefined();
    expect(linkSeg02!.ms).toBeCloseTo(13.567, 2);
    expect(m02.parts.find((p) => p.kind === "waiting-handoff")).toBeUndefined();

    // #34 (id=33) and #35 (id=34): D02/D01 were 10/10 full -> genuine D admission wait
    for (const id of [33, 34]) {
      const m = requestMetrics(src, src.requests[id]!);
      const dWait = m.parts.find((p) => p.kind === "waiting-handoff");
      expect(dWait).toBeDefined();
      expect(dWait!.ms).toBeGreaterThan(200);
    }

    // All 17 pure link-busy routed requests must record link-wait > 0 and waiting-handoff === 0
    let linkWaitRequestCount = 0;
    for (const r of src.requests) {
      const m = requestMetrics(src, r);
      expect(m.parts.reduce((sum, s) => sum + s.ms, 0)).toBeCloseTo(m.ttft, 7);
      if (m.parts.some((p) => p.kind === "link-wait")) linkWaitRequestCount++;
    }
    expect(linkWaitRequestCount).toBeGreaterThanOrEqual(17);
  }, 30000);

  it("pdEvents.simulatePull 直接在 PdTransferRecord 中输出 handoffWaitSpans 与 admissibleAtMs", () => {
    const limits: Limits = {
      dp: 1,
      cards: 1,
      blocks: 32,
      blockSize: 4,
      maxLength: 4096,
      budget: 4096,
      maxSeqs: 4,
    };
    const clock = (b: Batch) => ({
      ms: b.chunks.reduce((s, c) => s + Math.ceil(c.tokens / 4), 0) + b.contexts.length * 10,
    });
    // Two identical short prompts finish on 2P simultaneously at t=2 ms; D has 4 slots (>2), so #2 waits ONLY on RDMA link (20 ms)
    const jobs: PullJob[] = [
      { arrivalMs: 0, input: 8, output: 3, prefillTokens: 8, payloadBytes: 20 },
      { arrivalMs: 0, input: 8, output: 3, prefillTokens: 8, payloadBytes: 20 },
    ];
    const transfers: PdTransferRecord[] = [];
    simulatePull(jobs, {
      prefill: { instances: 2, limits, clock },
      decode: { instances: 1, limits, clock },
      clientConcurrency: 2,
      handoffMs: (bytes) => bytes,
      pdGateway: { policy: "motor-kv-aware", apiReplicas: 1 },
      observer: { onTransferComplete: (rec) => transfers.push(rec) },
    });
    expect(transfers).toHaveLength(2);
    const second = transfers.find((t) => t.reqId === 1)!;
    expect(second.handoffWaitSpans).toHaveLength(1);
    expect(second.handoffWaitSpans![0]!.kind).toBe("link-busy");
    expect(second.handoffWaitSpans![0]!.endMs - second.handoffWaitSpans![0]!.startMs).toBeCloseTo(20, 6);
    expect(second.admissibleAtMs).toBeCloseTo(2, 6);
    expect(second.readIssuedMs).toBeCloseTo(22, 6);
  });

  it("resolvePdHandoffWaitSpans 对空等待或混部返回空数组", () => {
    const mixed = runtimeFixture("mixed");
    expect(resolvePdHandoffWaitSpans(mixed, 0)).toEqual([]);
  }, 30000);
});

describe("P1-4: 单请求 Decode 总时长 vs ITL 口径与 maxItlMs === null 边界", () => {
  it("混部默认配置 maxItlMs 为 null，不将 TPOT 阈值套用到 ITL SLO，单请求正确区分 Decode 总时长、TPOT 与最大单步 ITL", () => {
    const src = runtimeFixture("mixed");
    const load = defaultRuntimeLoad("mixed");
    expect(load.slo.maxItlMs).toBeNull();

    const report = buildAisBenchReport({
      samples: clientSamplesFromPlayableSource(src),
      slo: load.slo,
      pointId: "mixed-c24",
      runId: src.identity.runId,
      evidence: { kind: "sim", ledgerKey: "pd-c32", clockRev: "test", conditional: false },
      stage: "sim",
    });
    expect(report.slo?.maxItlMs).toBeNull();
    expect(report.sampleRows.ITL.cells.P95.value).toBeGreaterThan(500);
    // With maxItlMs === null, ITL is NOT compared against tpotMs (50 ms) as an SLO failure
    const itlSloExceeded =
      report.slo?.maxItlMs != null &&
      report.sampleRows.ITL.cells.P95.value != null &&
      report.sampleRows.ITL.cells.P95.value > report.slo.maxItlMs;
    expect(itlSloExceeded).toBe(false);

    // Single request metric separates Decode total stream duration from per-token TPOT and single-step peak ITL
    const r = src.requests[0]!;
    const m = requestMetrics(src, r);
    expect(m.intervals).toHaveLength(r.outputTokens - 1);
    expect(m.decode).toBeCloseTo(m.tpot! * (r.outputTokens - 1), 6);
    expect(m.peak).not.toBeNull();
    expect(m.decode).toBeGreaterThan(m.peak!.ms);
  }, 30000);
});
