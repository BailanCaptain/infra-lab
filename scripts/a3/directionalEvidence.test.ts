import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { corpus } from "../../src/sim/pareto/a3/corpus";
import {
  a3DiagnosticIssue25514,
  a3EpDirection25516,
  ISSUE_25516_LIMITATION,
  ISSUE_25516_SOURCE_CAVEATS,
  verifyDirectionalClosure,
} from "../../src/sim/pareto/a3/directionalProfiles";
import {
  addBillToWindow,
  emptyWindow,
  evaluateEpDirection25516,
  parseIssue25514,
  parseIssue25516,
  parseNonNegativeIntUsCell,
  sha256Normalized,
  verifyCachedDirectionalSource,
} from "./directionalEvidence";
import { releaseGate } from "./holdout";

const CACHE_DIR = join(process.cwd(), ".tmp", "a3-backtest", "sources");

const FIXTURE_25516 = `
| Check | baseline | +EP | diff |
|---|---|---|---|
| Attention calls / duration | 187 / 1,009,856 us | 187 / 1,010,039 us | 0.02% |
| MatMulV3 calls / duration | 292 / 285,107 us | 292 / 284,407 us | 0.2% |

| Metric | baseline | +EP | Δ |
|---|---|---|---|
| **Total device time** | 3,714,100 us | 4,991,468 us | **+1,277,368 us** |
| \`hcom_alltoallv_\` | 0 | **1,225,045 us** | new |
| \`hcom_allReduce_\` | 260,772 us | 252,479 us | −3.2% |
| \`allreduceAicpuKernel\` | 72,049 us | 73,859 us | +2.5% |
| \`hcom_allGather_\` | 0 | **71,711 us** | new |
| **Collective total** | **332,821 us** | **1,623,094 us** | **+1,290,273 us** |
| **MoE (4 kernels common to both)** | 735,218 us | 543,154 us | **−192,064 us** |
| — \`GroupedMatmulSwigluQuant\` | 268,725 | 181,883 | −32.3% |
| — \`GroupedMatmul\` | 229,654 | 131,270 | −42.8% |
| — \`MoeInitRoutingV3\` | 125,017 | 91,314 | −27.0% |
| — \`MoeTokenUnpermute\` | 111,822 | 138,687 | **+24.0%** |
| — \`MoeGatingTopK\` | 76,010 | **absent in EP run** | — |
| TTFT | 4.22 s | 5.36 s | +1.14 s |

### Caveats

- Single workload, single model, one repetition per arm; device time from one profiler trace each (same-ruler check passed). **TTFT numbers (4.22 / 5.36 s) come from probe runs whose logs were not retained** — the device-time deltas in the table are the primary evidence.
- We did **not** test EP on 4+ dies, where the trade-off may flip.
- We can share both \`op_summary\` CSVs and the launch logs.
`;

describe("#25516 directional device profile contract", () => {
  it("Layer 1: locks integer-us accounting closure, absent MoeGatingTopK, limitations, and cached source SHA-256", () => {
    expect(verifyDirectionalClosure(a3EpDirection25516)).toBe(true);
    expect(
      a3EpDirection25516.deltasUs.collectivesUs +
        a3EpDirection25516.deltasUs.commonMoeUs +
        a3EpDirection25516.deltasUs.otherDeviceUs,
    ).toBe(1277368);
    expect(a3EpDirection25516.variant.moeGatingTopKUs).toBe("absent");
    expect(a3EpDirection25516.unloggedProbeTtft.logRetained).toBe(false);
    expect(a3EpDirection25516.workload.speculativeConfig).toBe("unknown");
    expect(a3EpDirection25516.workload.maxNumBatchedTokens).toBe("unknown");
    expect(a3EpDirection25516.sourceCaveats).toEqual(ISSUE_25516_SOURCE_CAVEATS);
    expect(a3EpDirection25516.derivedLimitations).toContain(ISSUE_25516_LIMITATION);

    // P3-03: deepFreeze locks nested objects, kernel records, and arrays against mutation.
    expect(() => {
      (a3EpDirection25516.scope as { dies: number }).dies = 8;
    }).toThrow(TypeError);
    expect(() => {
      (a3EpDirection25516.baseline as { totalDeviceUs: number }).totalDeviceUs = 1;
    }).toThrow(TypeError);
    expect(() => {
      (a3EpDirection25516.sourceCaveats as string[]).push("tamper");
    }).toThrow(TypeError);
    expect(() => {
      (a3DiagnosticIssue25514.source as { id: string }).id = "tamper";
    }).toThrow(TypeError);
    expect(() => {
      (a3DiagnosticIssue25514.notes as string[]).push("tamper");
    }).toThrow(TypeError);

    // P3-02: strict integer-us cell parser rejects negatives, decimals, malformed commas, and unsafe ints.
    expect(parseNonNegativeIntUsCell("268,725")).toBe(268725);
    expect(parseNonNegativeIntUsCell("**1,225,045 us**")).toBe(1225045);
    expect(parseNonNegativeIntUsCell("0")).toBe(0);
    for (const bad of ["-268,725.8", "-1", "268,725.5", "268,725.0", "26,87", "100 ms", "9007199254740993"]) {
      expect(() => parseNonNegativeIntUsCell(bad)).toThrow();
    }
    // P3-02: verifyDirectionalClosure rejects fractional/negative offsets even if totals cancel.
    const fractionalTamper = {
      ...a3EpDirection25516,
      baseline: {
        ...a3EpDirection25516.baseline,
        groupedMatmulSwigluQuantUs: a3EpDirection25516.baseline.groupedMatmulSwigluQuantUs + 0.5,
        groupedMatmulUs: a3EpDirection25516.baseline.groupedMatmulUs - 0.5,
      },
    };
    expect(verifyDirectionalClosure(fractionalTamper)).toBe(false);
    const negativeTamper = {
      ...a3EpDirection25516,
      baseline: {
        ...a3EpDirection25516.baseline,
        hcomAllToAllVUs: -1,
        hcomAllGatherUs: 1,
      },
    };
    expect(verifyDirectionalClosure(negativeTamper)).toBe(false);

    // #25514 stays strictly isolated and never backfills #25516.
    expect(a3DiagnosticIssue25514.canBackfillIssue25516).toBe(false);
    expect(a3DiagnosticIssue25514.outputTokens).toBe(422);
    expect(a3DiagnosticIssue25514.mtpTokens).toBe(7);
    expect(a3DiagnosticIssue25514.notes).toContain(
      "#25514 输出长度为 422，使用 MTP=7。#25516 输出长度为 32，投机配置未知，两份报告不得互相补齐参数。",
    );

    // Deterministic parser check without network or .tmp dependency.
    const parsedFixture = parseIssue25516(FIXTURE_25516);
    expect(parsedFixture.variant.moeGatingTopKUs).toBe("absent");
    expect(parsedFixture.baseline.totalDeviceUs).toBe(a3EpDirection25516.baseline.totalDeviceUs);
    expect(parsedFixture.variant.collectivesUs).toBe(a3EpDirection25516.variant.collectivesUs);
    expect(sha256Normalized("a\r\nb\n")).toBe(sha256Normalized("a\nb\n"));

    // Verify exact SHA-256 and row-by-row parsed parity against local cached sources when present.
    if (existsSync(join(CACHE_DIR, a3EpDirection25516.source.cacheFile))) {
      const s25516 = verifyCachedDirectionalSource(a3EpDirection25516.source, CACHE_DIR);
      const parsed25516 = parseIssue25516(s25516.text);
      expect(parsed25516.sameRuler).toEqual({
        attention: {
          calls: a3EpDirection25516.sameRuler.attention.calls,
          baselineUs: a3EpDirection25516.sameRuler.attention.baselineUs,
          variantUs: a3EpDirection25516.sameRuler.attention.variantUs,
        },
        matMulV3: {
          calls: a3EpDirection25516.sameRuler.matMulV3.calls,
          baselineUs: a3EpDirection25516.sameRuler.matMulV3.baselineUs,
          variantUs: a3EpDirection25516.sameRuler.matMulV3.variantUs,
        },
      });
      const { label: _bl, enableEp: _be, ...expectedBaseline } = a3EpDirection25516.baseline;
      const { label: _vl, enableEp: _ve, ...expectedVariant } = a3EpDirection25516.variant;
      expect(parsed25516.baseline).toEqual(expectedBaseline);
      expect(parsed25516.variant).toEqual(expectedVariant);
      expect(parsed25516.unloggedProbeTtftS).toEqual({
        baseline: a3EpDirection25516.unloggedProbeTtft.baselineS,
        variant: a3EpDirection25516.unloggedProbeTtft.variantS,
      });
      expect(parsed25516.sourceCaveats).toEqual(a3EpDirection25516.sourceCaveats);
    }
    if (existsSync(join(CACHE_DIR, a3DiagnosticIssue25514.source.cacheFile))) {
      const s25514 = verifyCachedDirectionalSource(a3DiagnosticIssue25514.source, CACHE_DIR);
      const parsed25514 = parseIssue25514(s25514.text);
      expect(parsed25514).toEqual({
        inputTokens: a3DiagnosticIssue25514.inputTokens,
        outputTokens: a3DiagnosticIssue25514.outputTokens,
        mtpTokens: a3DiagnosticIssue25514.mtpTokens,
        maxNumBatchedTokens: a3DiagnosticIssue25514.maxNumBatchedTokens,
        totalDeviceUs: a3DiagnosticIssue25514.totalDeviceUs,
        gdnFamilyUs: a3DiagnosticIssue25514.gdnFamilyUs,
        chunkGdnUs: a3DiagnosticIssue25514.chunkGdnUs,
        chunkGdnAicMac: a3DiagnosticIssue25514.chunkGdnAicMac,
        chunkGdnAivScalar: a3DiagnosticIssue25514.chunkGdnAivScalar,
        fusedInferAttentionScoreCalls: a3DiagnosticIssue25514.fusedInferAttentionScoreCalls,
        cumsumCalls: a3DiagnosticIssue25514.cumsumCalls,
        cumsumUs: a3DiagnosticIssue25514.cumsumUs,
      });
    }
  });

  it("Layer 2: evaluates predeclared 4-budget directional sensitivity by Charge.semanticOp and separates windows", () => {
    // P2-03: route_quant must stay in routingFullUs (never dropped into otherUs) while router_linear stays separate.
    const epOffWin = emptyWindow();
    const epOnWin = emptyWindow();
    addBillToWindow(epOffWin, {
      charges: [
        {
          stage: "experts",
          semanticOp: "route_init",
          operator: "MoeInitRouting",
          count: 1,
          rows: 1,
          dims: [1],
          us: 5,
          basis: "estimate",
        },
        {
          stage: "experts",
          semanticOp: "router_linear",
          operator: "MatMul",
          count: 1,
          rows: 1,
          dims: [1],
          us: 3,
          basis: "estimate",
        },
      ],
    });
    addBillToWindow(epOnWin, {
      charges: [
        {
          stage: "experts",
          semanticOp: "route_quant",
          operator: "DynamicQuant",
          count: 1,
          rows: 1,
          dims: [1],
          us: 17,
          basis: "estimate",
        },
        {
          stage: "experts",
          semanticOp: "router_linear",
          operator: "MatMul",
          count: 1,
          rows: 1,
          dims: [1],
          us: 3,
          basis: "estimate",
        },
      ],
    });
    expect(epOnWin.routingFullUs - epOffWin.routingFullUs).toBe(12);
    expect(epOffWin.otherUs).toBe(3);
    expect(epOnWin.otherUs).toBe(3);

    // P2-04: reject non-array, empty, duplicate, non-positive, and non-safe-integer budgets.
    expect(() => evaluateEpDirection25516(null as unknown as number[])).toThrow();
    expect(() => evaluateEpDirection25516({ length: 1, 0: 4096 } as unknown as number[])).toThrow();
    expect(() => evaluateEpDirection25516([])).toThrow();
    expect(() => evaluateEpDirection25516([4096, 4096, 4096, 4096])).toThrow();
    expect(() => evaluateEpDirection25516([0])).toThrow();
    expect(() => evaluateEpDirection25516([-4096])).toThrow();
    expect(() => evaluateEpDirection25516([4096.5])).toThrow();

    // P2-04 residual: 单次快照一致性校验（校验、模拟、返回必须读取同一份不可变快照）
    let dynamicReads = 0;
    const statefulBudgets: number[] = [4096, 8192, 16384];
    Object.defineProperty(statefulBudgets, 3, {
      enumerable: true,
      configurable: false,
      get() {
        dynamicReads++;
        return dynamicReads === 1 ? 32768 : 4096;
      },
    });
    Object.freeze(statefulBudgets);
    const snapReport = evaluateEpDirection25516(statefulBudgets);
    expect(dynamicReads).toBe(1);
    expect(Object.isFrozen(snapReport.budgets)).toBe(true);
    expect(snapReport.budgets).toEqual([4096, 8192, 16384, 32768]);
    expect(snapReport.runs.map((r) => r.maxNumBatchedTokens)).toEqual([4096, 8192, 16384, 32768]);

    // P2-04: exploratory custom subset never trips official 4-budget acceptance flags.
    const exploratory = evaluateEpDirection25516([16384]);
    expect(exploratory.evaluationScope).toBe("exploratory-custom-budgets");
    expect(exploratory.summary.isOfficialPredeclaredSet).toBe(false);
    expect(exploratory.summary.allBudgetsCollectivesAgree).toBe(false);
    expect(exploratory.summary.allBudgetsExpertGmmAgree).toBe(false);
    expect(exploratory.summary.allBudgetsDeviceTimeAgree).toBe(false);
    expect(exploratory.summary.allBudgetsConditionalTtftAgree).toBe(false);
    expect(exploratory.summary.exploratoryRunAgreement).toEqual({
      collectivesAgree: true,
      expertGmmAgree: true,
      deviceTimeAgree: true,
      conditionalTtftAgree: true,
    });

    // P2-04 & P2-05: hardcode all 4 official predeclared budgets and separate device time vs unverified elapsed.
    const report = evaluateEpDirection25516();
    expect(report.evaluationScope).toBe("official-predeclared-4-budget");
    expect(report.budgets).toEqual([4096, 8192, 16384, 32768]);
    expect(report.runs).toHaveLength(4);
    expect(report.summary).toEqual({
      isOfficialPredeclaredSet: true,
      allBudgetsCollectivesAgree: true,
      allBudgetsExpertGmmAgree: true,
      allBudgetsDeviceTimeAgree: true,
      allBudgetsConditionalTtftAgree: true,
      fullRequestElapsedVerified: false,
      exploratoryRunAgreement: {
        collectivesAgree: true,
        expertGmmAgree: true,
        deviceTimeAgree: true,
        conditionalTtftAgree: true,
      },
      absoluteEndToEnd: "unverified",
      speculativeConfig: "unknown",
      generatesSpeedupRecommendation: false,
    });

    for (const run of report.runs) {
      expect(run.epOff.cards).toBe(1);
      expect(run.epOn.cards).toBe(1);
      expect(run.percentageErrorAgainstFullProfile).toBeNull();
      expect(run.verdicts.collectives).toBe("agree");
      expect(run.verdicts.expertGmm).toBe("agree");
      expect(run.verdicts.deviceTimeDirection).toBe("agree");
      expect(run.verdicts.conditionalTtft).toBe("agree");
      expect(run.verdicts.fullRequestElapsedDirection).toBe("slower_ep_on");
      expect(run.verdicts.fullRequestElapsedVerified).toBe(false);
      expect("conditionalFullElapsed" in run.verdicts).toBe(false);
      expect(run.verdicts.absoluteEndToEnd).toBe("unverified");
      expect(run.verdicts.speculativeConfig).toBe("unknown");
      // Full semantic routing subtotal is reported transparently rather than faking full -192 ms common-MoE gain.
      expect(Number.isFinite(run.verdicts.routingFullDeltaUs)).toBe(true);
      expect(run.verdicts.routingFullDeltaUs).toBeGreaterThan(a3EpDirection25516.deltasUs.commonMoeUs);

      for (const arm of [run.epOff, run.epOn]) {
        const { prefill, decode, fullRequest } = arm.windows;
        expect(prefill.steps).toBeGreaterThanOrEqual(2);
        expect(decode.steps).toBe(a3EpDirection25516.workload.outputTokens - 1);
        expect(prefill.steps + decode.steps).toBe(fullRequest.steps);
        expect(prefill.totalUs + decode.totalUs).toBeCloseTo(fullRequest.totalUs, 4);
      }
    }
  });

  it("Layer 3: enforces zero pollution of accuracy corpus, holdout gates, and EP-scale generalization", () => {
    const eligibleOff: false = a3EpDirection25516.accuracyEligible;
    const diagOff: false = a3DiagnosticIssue25514.accuracyEligible;
    expect(eligibleOff).toBe(false);
    expect(diagOff).toBe(false);
    expect(a3EpDirection25516.scope).toEqual({
      hardware: "A3",
      dies: 2,
      physicalCards: 1,
      appliesToAllEpScales: false,
      generatesSpeedupRecommendation: false,
    });

    // Neither #25516 nor #25514 may enter public.json / corpus / holdout / perf:validate --gate.
    expect(corpus.sources["25516"]).toBeUndefined();
    expect(corpus.sources["25514"]).toBeUndefined();
    expect(corpus.series.some((s) => s.source === "25516" || s.source === "25514")).toBe(false);
    const gate = releaseGate(corpus);
    expect(gate.passed).toBe(false);
    expect(gate.budgets.map((b) => [b.budget, b.summary?.pass, b.summary?.rows])).toEqual([
      [3, 3, 86],
      [4, 22, 123],
      [5, 23, 80],
    ]);
  });
});
