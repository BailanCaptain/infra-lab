import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { clearEvaluateDeployPlanFastCache } from "../../sim/modelspec/deployCalculator";
import {
  computeLabSpecimenMetrics,
  KV_SPECIMEN_PRESETS,
  LabSpecimen,
  PagedAttentionLabSpecimen,
  resolveLabSpecimenWeightPrecision,
  SPECIMEN_BASELINE,
} from "./LabSpecimen";

describe("LabSpecimen (VERNIER CALIPER)", () => {
  beforeEach(() => {
    clearEvaluateDeployPlanFastCache();
  });

  it("computes accurate isModified against each variant baseline instead of hardcoding SPECIMEN_BASELINE", () => {
    const kvBase = KV_SPECIMEN_PRESETS["kv-memory"].baseline;
    const devBase = KV_SPECIMEN_PRESETS["device-memory"].baseline;
    const tpBase = KV_SPECIMEN_PRESETS["tensor-parallel"].baseline;

    expect(computeLabSpecimenMetrics(kvBase, kvBase).isModified).toBe(false);
    expect(computeLabSpecimenMetrics(devBase, devBase).isModified).toBe(false);
    expect(computeLabSpecimenMetrics(tpBase, tpBase).isModified).toBe(false);

    // Default baseline arg stays backward-compatible with SPECIMEN_BASELINE
    expect(computeLabSpecimenMetrics(SPECIMEN_BASELINE).isModified).toBe(false);
    expect(computeLabSpecimenMetrics({ ...tpBase, tpSize: 8 }, tpBase).isModified).toBe(true);
    expect(computeLabSpecimenMetrics({ ...devBase, gpuMemoryUtilization: 0.82 }, devBase).isModified).toBe(
      true,
    );
  });

  it("auto-adapts 310p-24g to FP16 without calc-310p-no-bf16 hard blocker and keeps A2/A3 on BF16", () => {
    expect(resolveLabSpecimenWeightPrecision("a2-64g")).toBe("bf16");
    expect(resolveLabSpecimenWeightPrecision("a3-die64g")).toBe("bf16");
    expect(resolveLabSpecimenWeightPrecision("310p-24g")).toBe("fp16");

    const p310Metrics = computeLabSpecimenMetrics(
      { ...SPECIMEN_BASELINE, cardId: "310p-24g", tpSize: 1 },
      SPECIMEN_BASELINE,
    );
    expect(p310Metrics.weightPrecision).toBe("fp16");
    expect(p310Metrics.autoAdaptedFp16).toBe(true);
    expect(p310Metrics.plan.inputSummary.weightPrecision).toBe("fp16");
    expect(p310Metrics.plan.fourQuestions.q1Fit.blockers.some((b) => b.id === "calc-310p-no-bf16")).toBe(
      false,
    );

    const a2Metrics = computeLabSpecimenMetrics(SPECIMEN_BASELINE, SPECIMEN_BASELINE);
    expect(a2Metrics.weightPrecision).toBe("bf16");
    expect(a2Metrics.autoAdaptedFp16).toBe(false);
  });

  it("renders tensor-parallel, kv-memory, device-memory, roofline, and paged-attention variants cleanly via SSR", () => {
    const tpHtml = renderToStaticMarkup(createElement(LabSpecimen, { variant: "tensor-parallel" }));
    expect(tpHtml).toContain("VERNIER CALIPER · TP WEIGHT &amp; HCCL");
    expect(tpHtml).toContain('data-modified="false"');
    expect(tpHtml).not.toContain('data-testid="lab-specimen-310p-fp16-notice"');

    const kvHtml = renderToStaticMarkup(createElement(LabSpecimen, { variant: "kv-memory" }));
    expect(kvHtml).toContain("VERNIER CALIPER · HBM 1:1");
    expect(kvHtml).toContain('data-modified="false"');

    const devHtml = renderToStaticMarkup(createElement(LabSpecimen, { variant: "device-memory" }));
    expect(devHtml).toContain("VERNIER CALIPER · HBM3 64G ANATOMY");
    expect(devHtml).toContain('data-modified="false"');

    const roofHtml = renderToStaticMarkup(createElement(LabSpecimen, { variant: "roofline" }));
    expect(roofHtml).toContain("VERNIER CALIPER · ROOFLINE");
    expect(roofHtml).not.toContain('data-testid="lab-specimen-310p-fp16-notice"');

    const pagedHtml = renderToStaticMarkup(createElement(PagedAttentionLabSpecimen));
    expect(pagedHtml).toContain("VERNIER CALIPER · PAGED BLOCKS");
    expect(pagedHtml).not.toContain('data-testid="lab-specimen-310p-fp16-notice"');
  });

  it("handles rapid TP 1/2/4/8 & 30B-A3B / 310P toggle bursts without main-thread stall", () => {
    const tpBase = KV_SPECIMEN_PRESETS["tensor-parallel"].baseline;
    const burst = [
      { ...tpBase, tpSize: 1 as const },
      { ...tpBase, tpSize: 2 as const },
      { ...tpBase, cardId: "310p-24g" as const, tpSize: 1 as const },
      { ...tpBase, cardId: "310p-24g" as const, tpSize: 4 as const },
      { ...tpBase, cardId: "a3-die64g" as const, tpSize: 8 as const },
      { ...tpBase, modelId: "qwen3-8b" as const, tpSize: 2 as const },
      { ...tpBase, tpSize: 1 as const },
      { ...tpBase, tpSize: 4 as const },
    ];

    const started = performance.now();
    for (const next of burst) {
      const m = computeLabSpecimenMetrics(next, tpBase);
      expect(m.totalHbmGiB).toBeGreaterThan(0);
    }
    const elapsedMs = performance.now() - started;
    expect(elapsedMs).toBeLessThan(80);
  });
});
