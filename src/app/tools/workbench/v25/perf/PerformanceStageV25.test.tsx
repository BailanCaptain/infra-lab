import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { S5_C24_BATCH4096_GOODPUT_FIXTURE } from "../../../../../../tests/fixtures/workbench-v25/goldenFixturesV25";
import { parseAisBenchCsv } from "../../../../../sim/pareto/a3/aisBenchImport";
import { buildAisBenchReport, type ClientSample } from "../../../../../sim/pareto/a3/aisBenchMetrics";
import type { GoodputMigrationSummary } from "../../../../../sim/pareto/a3/aisBenchTypes";
import {
  createEmptySweepPointSummary,
  DEFAULT_V25_SLO,
  type Evidence,
  type LoadPoint,
  type Side,
  type SweepPointSummary,
  type Tier,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  buildPolylineSegments,
  computePerfStageGeometry,
  computeSharedXTicks,
  detectGoodputFeaturePoints,
  PERF_STAGE_1280_GEOMETRY,
  type SweepCurvePoint,
} from "../../../../../viz2d/workbench/perf/sweepPlotMath";
import { GoodputMigrationPanel } from "./GoodputMigrationPanel";
import { PerformanceStageV25 } from "./PerformanceStageV25";

function makeCurvePoint(params: {
  side: Side;
  c: number;
  outputTokPerSec: number | null;
  goodputReqPerSec: number | null;
  ttftP95Ms?: number | null;
  tpotP95Ms?: number | null;
  tier?: Tier;
  workloadKey?: string;
  cohortKey?: string;
  n?: number | null;
  evidence?: Evidence;
  previewProgress?: { completed: number; total: number } | null;
}): SweepCurvePoint {
  const tier = params.tier ?? "full";
  const evidence: Evidence = params.evidence ?? {
    kind: "sim",
    ledgerKey: `ledger-${params.side}-${params.c}`,
    clockRev: "v25.1",
    conditional: false,
  };
  const point: LoadPoint = {
    id: `pt-${params.side}-c${params.c}`,
    experimentId: "exp-s5",
    runId: `run-${params.side}-c${params.c}`,
    side: params.side,
    axis: { kind: "closed", concurrency: params.c },
    tier,
    n: params.n !== undefined ? params.n : tier === "preview" ? 72 : 144,
    configKey: params.side === "A" ? "cfg-8192" : "cfg-4096",
    workloadKey: params.workloadKey ?? "glm52-144",
    ...(params.cohortKey !== undefined ? { cohortKey: params.cohortKey } : {}),
    evidence,
    reportKey: `rep-${params.side}-c${params.c}`,
  };
  const summary: SweepPointSummary = {
    ...createEmptySweepPointSummary(),
    outputTokPerSec: params.outputTokPerSec,
    goodputReqPerSec: params.goodputReqPerSec,
    ttftP95Ms: params.ttftP95Ms ?? 4200,
    tpotP95Ms: params.tpotP95Ms ?? 120,
  };
  return {
    point,
    summary,
    xValue: params.c,
    xLabel: `C=${params.c}`,
    previewProgress: params.previewProgress ?? null,
  };
}

function makeMiniSamples(): readonly ClientSample[] {
  return Array.from({ length: 10 }, (_, idx) => ({
    reqId: idx,
    sourceKey: `req:${idx}`,
    status: "success",
    scheduledMs: 0,
    sentMs: idx * 100,
    firstMs: idx * 100 + 800,
    endMs: idx * 100 + 2000,
    events: [
      { id: `r${idx}:0`, tMs: idx * 100 + 800, tokens: 1 },
      { id: `r${idx}:1`, tMs: idx * 100 + 1400, tokens: 1 },
      { id: `r${idx}:2`, tMs: idx * 100 + 2000, tokens: 1 },
    ],
    inputTokens: 512,
    outputTokens: 3,
    finishReason: "stop",
    preemptions: 0,
    failureCode: null,
  }));
}

describe("SweepPlotMath (§5.3 Geometry, Break Rules & Inflection/Divergence Detection)", () => {
  it("matches exact 1280x652 §5.3 layout geometry", () => {
    const g = computePerfStageGeometry(1280, 652);
    expect(g).toEqual(PERF_STAGE_1280_GEOMETRY);
    expect(g.headlineHeight).toBe(72);
    expect(g.mainHeight).toBe(464);
    expect(g.evidenceHeight).toBe(116);
    expect(g.cardWidth).toBe(604);
    expect(g.cardHeight).toBe(224);
    expect(g.plotWidth).toBe(520);
    expect(g.plotHeight).toBe(160);
    expect(g.table.nameWidth + g.table.unitWidth + g.table.nWidth + g.table.statColWidth * 8).toBe(1232);
  });

  it("breaks polylines across missing axis slots and provenance changes without smoothing", () => {
    const pts = [
      makeCurvePoint({ side: "A", c: 1, outputTokPerSec: 20, goodputReqPerSec: 0.1 }),
      makeCurvePoint({ side: "A", c: 4, outputTokPerSec: 60, goodputReqPerSec: 0.3 }),
      // c=8 missing in allAxisSlots -> MUST break here
      makeCurvePoint({ side: "A", c: 16, outputTokPerSec: 120, goodputReqPerSec: 0.5 }),
      makeCurvePoint({
        side: "A",
        c: 24,
        outputTokPerSec: 135,
        goodputReqPerSec: 0.52,
        tier: "preview",
        previewProgress: { completed: 72, total: 144 },
      }),
    ];

    const segs = buildPolylineSegments(
      pts,
      "A",
      "outputTokPerSec",
      [1, 24],
      [0, 150],
      520,
      160,
      [1, 4, 8, 16, 24],
    );

    // 3 segments: [1,4] (full), [16] (full, broken by missing 8), [24] (preview, broken by tier change)
    expect(segs).toHaveLength(3);
    expect(segs[0]!.nodes.map((n) => n.xValue)).toEqual([1, 4]);
    expect(segs[0]!.pathD).toMatch(/^M[\d.]+,[\d.]+ L[\d.]+,[\d.]+$/); // Strictly straight line, no C/Q/S Bezier
    expect(segs[1]!.nodes.map((n) => n.xValue)).toEqual([16]);
    expect(segs[2]!.isPreview).toBe(true);
    expect(segs[2]!.previewLabel).toBe("预览 72/144");
  });

  it("detects Goodput inflection (taking plateau left-end, never crossing gaps) and S5 C=24 divergence", () => {
    const seriesA = [
      makeCurvePoint({ side: "A", c: 1, outputTokPerSec: 25, goodputReqPerSec: 0.1 }),
      makeCurvePoint({ side: "A", c: 8, outputTokPerSec: 90, goodputReqPerSec: 0.45 }),
      makeCurvePoint({ side: "A", c: 16, outputTokPerSec: 125, goodputReqPerSec: 0.55 }),
      makeCurvePoint({ side: "A", c: 24, outputTokPerSec: 134.831, goodputReqPerSec: 0.52147 }),
      makeCurvePoint({ side: "A", c: 32, outputTokPerSec: 140, goodputReqPerSec: 0.4 }),
    ];
    const seriesB = [
      makeCurvePoint({ side: "B", c: 1, outputTokPerSec: 25, goodputReqPerSec: 0.1 }),
      makeCurvePoint({ side: "B", c: 8, outputTokPerSec: 95, goodputReqPerSec: 0.48 }),
      makeCurvePoint({ side: "B", c: 16, outputTokPerSec: 130, goodputReqPerSec: 0.48 }), // plateau: left end is c=8!
      makeCurvePoint({ side: "B", c: 24, outputTokPerSec: 141.542, goodputReqPerSec: 0.321157 }),
      makeCurvePoint({ side: "B", c: 32, outputTokPerSec: 145, goodputReqPerSec: 0.2 }),
    ];

    const feats = detectGoodputFeaturePoints(seriesA, seriesB, [1, 8, 16, 24, 32]);
    const infA = feats.find((f) => f.kind === "inflection" && f.side === "A");
    const infB = feats.find((f) => f.kind === "inflection" && f.side === "B");
    const div24 = feats.find((f) => f.kind === "divergence" && f.xValue === 24);

    expect(infA?.xValue).toBe(16);
    expect(infB?.xValue).toBe(8); // Plateau left end!
    expect(div24).toBeDefined();
    expect(div24?.label).toBe("吞吐与达标反向");
  });

  it("connects all 10 closed-concurrency slots into continuous A/B polylines even when legacy workloadKey carries :c=N or wl:<hash>, breaks across missing C=12, and suppresses preview/N<C conclusions (P1-02)", () => {
    const slots = [1, 2, 4, 8, 12, 16, 24, 32, 48, 64];
    const ptsA = slots.map((c, i) =>
      makeCurvePoint({
        side: "A",
        c,
        outputTokPerSec: 20 + i * 15,
        goodputReqPerSec: c <= 16 ? 0.1 + i * 0.15 : 0.9 - (i - 5) * 0.1,
        workloadKey: `wl:${(0x10000000 + c * 97).toString(16).padStart(16, "0")}`,
      }),
    );
    const ptsB = slots.map((c, i) =>
      makeCurvePoint({
        side: "B",
        c,
        outputTokPerSec: 22 + i * 16,
        goodputReqPerSec: c <= 16 ? 0.1 + i * 0.15 : 0.8 - (i - 5) * 0.12,
        workloadKey: `glm52-144:c=${c}`,
      }),
    );

    const segsA = buildPolylineSegments(ptsA, "A", "outputTokPerSec", [1, 64], [0, 200], 520, 160, slots);
    const segsB = buildPolylineSegments(ptsB, "B", "outputTokPerSec", [1, 64], [0, 200], 520, 160, slots);
    expect(segsA).toHaveLength(1);
    expect(segsA[0]!.nodes).toHaveLength(10);
    expect(segsA[0]!.pathD.split(" L")).toHaveLength(10);
    expect(segsB).toHaveLength(1);
    expect(segsB[0]!.nodes).toHaveLength(10);

    // Deleting C=12 MUST break polyline into [1,2,4,8] and [16,24,32,48,64]
    const ptsNoC12 = ptsA.filter((p) => p.xValue !== 12);
    const segsGap = buildPolylineSegments(
      ptsNoC12,
      "A",
      "outputTokPerSec",
      [1, 64],
      [0, 200],
      520,
      160,
      slots,
    );
    expect(segsGap).toHaveLength(2);
    expect(segsGap[0]!.nodes.map((n) => n.xValue)).toEqual([1, 2, 4, 8]);
    expect(segsGap[1]!.nodes.map((n) => n.xValue)).toEqual([16, 24, 32, 48, 64]);

    // Preview or N < C points MUST NOT publish divergence capacity conclusions
    const previewA = [
      makeCurvePoint({
        side: "A",
        c: 24,
        outputTokPerSec: 134,
        goodputReqPerSec: 0.52,
        tier: "full",
        n: 144,
      }),
    ];
    const previewB = [
      makeCurvePoint({
        side: "B",
        c: 24,
        outputTokPerSec: 142,
        goodputReqPerSec: 0.32,
        tier: "preview",
        n: 72,
      }),
    ];
    expect(detectGoodputFeaturePoints(previewA, previewB, [24])).toHaveLength(0);

    const underA = [
      makeCurvePoint({ side: "A", c: 64, outputTokPerSec: 134, goodputReqPerSec: 0.52, n: 32 }),
    ];
    const underB = [
      makeCurvePoint({ side: "B", c: 64, outputTokPerSec: 142, goodputReqPerSec: 0.32, n: 32 }),
    ];
    expect(detectGoodputFeaturePoints(underA, underB, [64])).toHaveLength(0);
  });

  it("prunes crowded X-axis labels closer than 8px while keeping all tick coordinates", () => {
    const ticks = computeSharedXTicks([1, 2, 4, 8, 12, 16, 24, 32, 48, 64], 520, "closed", 8);
    expect(ticks).toHaveLength(10);
    expect(ticks[0]!.showLabel).toBe(true);
    expect(ticks[ticks.length - 1]!.showLabel).toBe(true);
    // 1 and 2 are ~8.2px apart in a 520px span over [1..64], so label 2 must be hidden to avoid <8px collision
    expect(ticks[1]!.showLabel).toBe(false);
  });
});

describe("PerformanceStageV25 Component Rendering, Honesty Guards & <12px Accessibility Audit", () => {
  const s5Summary = S5_C24_BATCH4096_GOODPUT_FIXTURE.summary;
  const s5SeriesA = [
    makeCurvePoint({ side: "A", c: 1, outputTokPerSec: 28, goodputReqPerSec: 0.14 }),
    makeCurvePoint({
      side: "A",
      c: 24,
      outputTokPerSec: s5Summary.outputTokPerSecA,
      goodputReqPerSec: s5Summary.goodputReqPerSecA,
      ttftP95Ms: 6500,
      tpotP95Ms: 138,
    }),
  ];
  const s5SeriesB = [
    makeCurvePoint({ side: "B", c: 1, outputTokPerSec: 28, goodputReqPerSec: 0.14 }),
    makeCurvePoint({
      side: "B",
      c: 24,
      outputTokPerSec: s5Summary.outputTokPerSecB,
      goodputReqPerSec: s5Summary.goodputReqPerSecB,
      ttftP95Ms: 4200,
      tpotP95Ms: 162,
      tier: "full",
    }),
  ];

  const s5Migration: GoodputMigrationSummary = {
    baselinePassedCount: 75,
    candidatePassedCount: 44,
    retainedReqIds: Array.from({ length: 38 }, (_, i) => i),
    lostReqIds: [24, ...Array.from({ length: 36 }, (_, i) => i + 40)],
    gainedReqIds: [100, 101, 102, 103, 104, 105],
    netDelta: -31,
    lostSourceKeys: [],
    gainedSourceKeys: [],
    cohortMatched: true,
  };

  it("renders S5 C=24 headline, A/B accessible dash+circle vs solid+square encodings, SLO lines, and migration chips", () => {
    const html = renderToStaticMarkup(
      <PerformanceStageV25
        seriesA={s5SeriesA}
        seriesB={s5SeriesB}
        allAxisSlots={[1, 24]}
        slo={DEFAULT_V25_SLO}
        activeLoadPoint={s5SeriesB[1]!.point}
        migration={s5Migration}
        onSelectLoadPoint={() => {}}
        onJumpToLivePoint={() => {}}
      />,
    );

    expect(html).toContain('data-workbench="v25"');
    expect(html).toContain("并发 24：输出吞吐 +5.0%，但联合达标 Goodput −38.4%（37 条流失 / 6 条新增）");
    expect(html).toContain("Output tok/s");
    expect(html).toContain("Goodput req/s");
    expect(html).toContain("TTFT P95 (s)");
    expect(html).toContain("TPOT P95 (ms)");
    // Accessible A/B identity: A = dashed 5 3 + circle, B = solid + rect (no red/green A/B!)
    expect(html).toContain('stroke-dasharray="5 3"');
    expect(html).toContain('data-series="A"');
    expect(html).toContain('data-series="B"');
    expect(html).toContain("<circle");
    expect(html).toContain("<rect");
    expect(html).toContain('data-testid="wb25-slo-line-ttftP95Sec"');
    expect(html).toContain('data-testid="wb25-slo-line-tpotP95Ms"');
    expect(html).toContain("吞吐与达标反向");
    expect(html).toContain("#25 流失");
    expect(html).toContain("联合达标：75 → 44（净 −31，保留 38）");
    // P2-05: Human-readable point title + copy ID button, NO raw hash in text & NO duplicate black CTA button
    expect(html).toContain("当前选点：B 实验 · 闭环并发 C = 24 · 144 条全量样本（确定性仿真）");
    expect(html).toContain('data-testid="wb25-copy-point-id"');
    expect(html).not.toContain('data-testid="wb25-jump-live-btn"');
    expect(html).not.toContain("直达 02 运行现场");

    // Zero <12px font-size attributes in rendered HTML/SVG
    const fontSizeMatches = [...html.matchAll(/font-size="(\d+(?:\.\d+)?)"/g)];
    expect(fontSizeMatches.length).toBeGreaterThan(0);
    for (const m of fontSizeMatches) {
      expect(Number(m[1])).toBeGreaterThanOrEqual(12);
    }
  });

  it("enforces controlled activeSide in AISBench report (never silently shows A numbers when B is pending, P1-03) and expands all 37 lost / 6 gained migration members (P1-04)", () => {
    const reportA = buildAisBenchReport({
      pointId: "pt-A-c24",
      runId: "run-A-c24",
      evidence: { kind: "sim", ledgerKey: "lA", clockRev: "v25.1", conditional: false },
      samples: makeMiniSamples(),
      slo: DEFAULT_V25_SLO,
    });

    // When activeSide="B" and reportB=null, MUST show pending B message and NEVER fall back to reportA's table!
    const pendingBHtml = renderToStaticMarkup(
      <PerformanceStageV25
        seriesA={s5SeriesA}
        seriesB={s5SeriesB}
        slo={DEFAULT_V25_SLO}
        activeLoadPoint={s5SeriesB[1]!.point}
        activeSide="B"
        reportA={reportA}
        reportB={null}
        viewMode="report"
        onSelectLoadPoint={() => {}}
      />,
    );
    expect(pendingBHtml).toContain("正在生成 B 实验 侧 AISBench 报表");
    expect(pendingBHtml).not.toContain('data-testid="wb25-ais-samples-grid"');

    // P1-04: GoodputMigrationPanel with initialExpanded renders ALL 37 lost entries
    const expandedLostHtml = renderToStaticMarkup(
      <GoodputMigrationPanel migration={s5Migration} initialExpanded={true} />,
    );
    expect(expandedLostHtml).toContain('data-testid="wb25-migration-audit-list"');
    const lostAuditMatches = [...expandedLostHtml.matchAll(/data-testid="wb25-migration-audit-lost-\d+"/g)];
    expect(lostAuditMatches).toHaveLength(37);
    expect(expandedLostHtml).toContain('data-testid="wb25-migration-audit-lost-24"');
  });

  it("renders AISBench 8x8 distribution table and 19-row window summary without replicating Goodput across 8 columns", () => {
    const simReport = buildAisBenchReport({
      pointId: "pt-B-c24",
      runId: "run-B-c24",
      evidence: { kind: "sim", ledgerKey: "l1", clockRev: "v25.1", conditional: false },
      samples: makeMiniSamples(),
      slo: DEFAULT_V25_SLO,
    });

    const samplesHtml = renderToStaticMarkup(
      <PerformanceStageV25
        seriesA={s5SeriesA}
        seriesB={s5SeriesB}
        slo={DEFAULT_V25_SLO}
        activeLoadPoint={s5SeriesB[1]!.point}
        reportB={simReport}
        viewMode="report"
        reportSubView="samples"
        onSelectLoadPoint={() => {}}
      />,
    );
    expect(samplesHtml).toContain('data-testid="wb25-ais-samples-grid"');
    expect(samplesHtml).toContain('data-testid="wb25-ais-row-TTFT"');
    expect(samplesHtml).toContain('data-testid="wb25-ais-row-ITL"');
    expect(samplesHtml).toContain("单请求输出速率 · 派生");

    const windowHtml = renderToStaticMarkup(
      <PerformanceStageV25
        seriesA={s5SeriesA}
        seriesB={s5SeriesB}
        slo={DEFAULT_V25_SLO}
        activeLoadPoint={s5SeriesB[1]!.point}
        reportB={simReport}
        viewMode="report"
        reportSubView="window"
        onSelectLoadPoint={() => {}}
      />,
    );
    expect(windowHtml).toContain('data-testid="wb25-ais-window-grid"');
    expect(windowHtml).toContain('data-testid="wb25-ais-win-row-Goodput"');
    expect(windowHtml).toContain("单次运行（无重复分位）");
  });

  it("honestly labels physics-estimate points and disables live jump on summary-only CSV imports", () => {
    const physicsEvidence: Evidence = {
      kind: "physics",
      reason: "PP>1 暂用物理估算",
      inputLen: 1024,
      outputLen: 128,
    };
    const physicsReport = buildAisBenchReport({
      pointId: "pt-phys",
      runId: "run-phys",
      evidence: physicsEvidence,
      samples: [],
      slo: DEFAULT_V25_SLO,
    });
    const physPoint: LoadPoint = {
      id: "pt-phys",
      experimentId: "exp-phys",
      runId: "run-phys",
      side: "A",
      axis: { kind: "closed", concurrency: 16 },
      tier: "full",
      n: null,
      configKey: "cfg-pp2",
      workloadKey: "w1",
      evidence: physicsEvidence,
      reportKey: "rep-phys",
    };

    const physHtml = renderToStaticMarkup(
      <PerformanceStageV25
        seriesA={[]}
        slo={DEFAULT_V25_SLO}
        activeLoadPoint={physPoint}
        reportA={physicsReport}
        viewMode="report"
        onSelectLoadPoint={() => {}}
      />,
    );
    expect(physHtml).toContain("[模型估算 · 无分位与逐事件现场]");
    expect(physHtml).toContain('data-testid="wb25-evidence-disabled-reason"');
    expect(physHtml).toContain("不可跳转：模型估算 · 无分位与逐事件现场");

    // Summary-only imported CSV
    const csvRes = parseAisBenchCsv(
      "Performance Parameters,Stage,Average,Min,Max,Median,P75,P90,P99,N\nTTFT,total,500 ms,200 ms,900 ms,480 ms,600 ms,750 ms,880 ms,32",
      { sourceKey: "ext_summary.csv" },
    );
    const importHtml = renderToStaticMarkup(
      <PerformanceStageV25
        seriesA={[]}
        slo={DEFAULT_V25_SLO}
        activeLoadPoint={null}
        reportA={csvRes.importedReport}
        viewMode="report"
        onSelectLoadPoint={() => {}}
      />,
    );
    expect(importHtml).toContain("[仅汇总导入 · 无逐请求明细]");
    expect(importHtml).toContain("未采集"); // P95 missing!
    expect(importHtml).toContain('data-testid="wb25-evidence-disabled-reason"');
    expect(importHtml).toContain("仅汇总导入");
  });

  it("enforces zero <12px font-size, open transparent canvas surfaces (P1-13), and strict [data-workbench='v25'] scoping in workbench-v25-perf.css", () => {
    const cssPath = resolve(process.cwd(), "src/design/workbench-v25-perf.css");
    const css = readFileSync(cssPath, "utf8");

    // Open-canvas transparent surfaces on plot cards, table scroll container & evidence strip
    expect(css).toMatch(/\.wb25-perf-plot-card\s*\{[^}]*background:\s*transparent/);
    expect(css).toMatch(/\.wb25-ais-scroll\s*\{[^}]*background:\s*transparent/);
    expect(css).toMatch(/\.wb25-perf-evidence\s*\{[^}]*background:\s*transparent/);

    // Every font-size declaration in px must be >= 12px
    const fontDecls = [...css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)];
    expect(fontDecls.length).toBeGreaterThan(0);
    for (const m of fontDecls) {
      expect(Number(m[1])).toBeGreaterThanOrEqual(12);
    }

    // Strip comments and @media wrappers, check every selector block starts with [data-workbench="v25"]
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const selectorLines = stripped
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.endsWith("{") && !l.startsWith("@media"));
    expect(selectorLines.length).toBeGreaterThan(0);
    for (const sel of selectorLines) {
      expect(sel.startsWith('[data-workbench="v25"]')).toBe(true);
    }
  });
});
