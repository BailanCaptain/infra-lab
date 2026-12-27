import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { evaluateDeployPlan } from "@/sim/modelspec/deployCalculator";
import { SensitivityProbeCard } from "./SensitivityProbeCard";
import { TelemetrySplitStrip } from "./TelemetrySplitStrip";

describe("SensitivityProbeCard & TelemetrySplitStrip", () => {
  const plan = evaluateDeployPlan({
    model: "qwen3-30b-a3b",
    cardId: "a3-die64g",
    weightPrecision: "w8a8_dynamic",
    tpSize: 4,
    dpSize: 1,
    ppSize: 1,
    enableEp: true,
    maxModelLen: 8192,
  });

  it("renders collapsed by default with explicit T4 physics envelope tier badge and zero fake T1/T2 clocks", () => {
    const html = renderToStaticMarkup(<SensitivityProbeCard plan={plan} baselinePdRatio={2} />);
    expect(html).toContain('data-testid="wb2-sensitivity-probe"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("T4 物理包络 · 非实测微秒分位");
    expect(html).not.toContain('data-testid="wb2-sensitivity-probe-body"');
  });

  it("consumes DCP-scaled defaultPrefix.blockSize (#74 P2 #3) and renders docked prefix probe cleanly", () => {
    const dcpPlan = evaluateDeployPlan({
      model: "deepseek-v3-mla",
      cardId: "a3-die64g",
      weightPrecision: "w8a8_dynamic",
      tpSize: 8,
      dpSize: 2,
      ppSize: 1,
      dcpSize: 2,
      enableEp: true,
      maxModelLen: 8192,
    });
    const dockedHtml = renderToStaticMarkup(
      <SensitivityProbeCard docked plan={dcpPlan} baselinePdRatio={1} />,
    );
    expect(dockedHtml).toContain('data-testid="wb2-sensitivity-probe-body"');
    expect(dockedHtml).toContain('data-testid="wb2-probe-panel-prefix"');
    expect(dockedHtml).toContain("256-tok 块对齐 Prefix-Cache 复用");
    expect(dockedHtml).toContain("块长 B=256");
  });

  it("TelemetrySplitStrip renders mixed boundary label and suppresses proportional bar on mismatched/single stats", () => {
    const mismatchedHtml = renderToStaticMarkup(
      <TelemetrySplitStrip
        boundary="mixed"
        meta={{
          format: "msserviceprofiler",
          formatLabel: "Ascend msServiceProfiler",
          latencySplit: {
            queueWaitMs: { avg: 50, p50: null, p99: null },
            prefillExecMs: { avg: null, p50: null, p99: 120 },
            decodeExecMs: null,
            clientTtftMs: 180,
            engineTtftMs: 165,
            boundaryNote: "mixed boundary",
          },
        }}
      />,
    );
    expect(mismatchedHtml).toContain("客户端 TTFT + 引擎侧执行 (mixed)");
    expect(mismatchedHtml).not.toContain("wb5-split-track");

    const consistentHtml = renderToStaticMarkup(
      <TelemetrySplitStrip
        boundary="server"
        meta={{
          format: "msserviceprofiler",
          formatLabel: "Ascend msServiceProfiler",
          latencySplit: {
            queueWaitMs: { avg: 40, p50: 35, p99: 60 },
            prefillExecMs: { avg: 120, p50: 115, p99: 150 },
            decodeExecMs: { avg: 240, p50: 230, p99: 280 },
            clientTtftMs: null,
            engineTtftMs: 160,
            boundaryNote: "server boundary",
          },
        }}
      />,
    );
    expect(consistentHtml).toContain("wb5-split-track");
    expect(consistentHtml).toContain("同口径 Avg");
  });
});
