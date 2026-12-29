import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeAll, describe, expect, it } from "vitest";
import { buildAisBenchReport, clientSamplesFromPlayableSource } from "@/sim/pareto/a3/aisBenchMetrics";
import { ensureKernelsLoaded } from "@/sim/pareto/a3/kernels";
import { reverseLocate } from "@/sim/pareto/a3/metricEvidence";
import { runWorkbenchSimulationSync } from "@/sim/pareto/a3/workbenchTrace";
import { getOrBuildWorkbenchV2Ledger } from "@/sim/pareto/a3/workbenchV2Ledger";
import { createPlayableSourceFromLedger } from "@/sim/pareto/a3/workbenchV2Query";
import { DEFAULT_V25_SLO } from "@/sim/pareto/a3/workbenchV25Contracts";
import { InferenceWorkbench } from "../../InferenceWorkbench";
import {
  parseV25UrlParams,
  serializeV25UrlParams,
  workbenchSessionParams,
} from "../../v25/shell/urlCodecV25";
import { resolveWorkbenchUrlSnapshot } from "../../v25/shell/urlSnapshotResolver";
import { listWorkbenchModelPresets } from "../../workbenchDeployBridge";
import { contributorFocus, primarySample } from "./MetricEvidence";
import { restoreTimeline } from "./RequestTimeline";

function render(params: URLSearchParams) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[`/tools?${params}`]}>
      <InferenceWorkbench />
    </MemoryRouter>,
  );
}
describe("Act 02 runtime entry points", () => {
  beforeAll(async () => {
    await ensureKernelsLoaded();
  });
  it.each([
    ["s2", 0, (1139.357693 + 3578.570202) / 2],
    ["s3", 16, 13669],
    ["s4", 4, 68],
  ] as const)("launches %s as a fixed trace at the exact request and clock", (recipe, req, time) => {
    const params = workbenchSessionParams(
      recipe,
      new URLSearchParams("wb.source=imported&wb.t=1&wb.req=99&fromPage=gqa"),
    );
    const html = render(params);
    expect(html).toContain('data-testid="wb2-runtime"');
    expect(html).toContain('data-panel="timeline"');
    expect(html).toContain(`data-focus="${req}"`);
    expect(html).toContain(`data-clock="${time}"`);
    expect(html).toContain("返回章节");
    expect(html).toContain('value="s4"');
    if (recipe === "s4") expect(html).toContain("B 实验");
  });
  it.each([
    ["stage=live", "flow"],
    ["stage=runtime", "flow"],
    ["stage=perf", "perf"],
    ["tab=pareto", "perf"],
    ["stage=compare", "ab"],
    ["view=compare", "ab"],
    ["stage=live&wb.surface=1", "timeline"],
  ])("routes %s to modern playback or analysis", (query, panel) => {
    const html = render(new URLSearchParams(query));
    expect(html).toContain('data-stage="live"');
    expect(html).toContain(`data-panel="${panel}"`);
    expect(html).not.toContain("现场不可复原");
  });
  it("gives bare performance links a runnable context and respects an explicit context", () => {
    const presets = listWorkbenchModelPresets();
    for (const [query, expected] of [
      ["stage=perf", 8192],
      ["stage=perf&maxLen=70000", 70000],
    ] as const) {
      const snapshot = resolveWorkbenchUrlSnapshot(new URLSearchParams(query), presets);
      expect(snapshot.overridesA.maxModelLen).toBe(expected);
    }
  });
  it("explains a failed private restore, then rebuilds the default deployment from clean parameters", () => {
    const broken = new URLSearchParams(
      "stage=live&wb.source=imported&wb.side=B&wb.req=17&knob=tp&fromPage=gqa",
    );
    const html = render(broken);
    expect(html).toContain('role="alert"');
    expect(html).toContain("PRIVATE_IMPORT_UNRECOVERABLE");
    expect(html).toContain('data-testid="wb25-unrecoverable-reset"');
    expect(html).not.toContain('data-testid="wb2-runtime"');
    const clean = workbenchSessionParams(null, broken);
    for (const key of ["wb.source", "wb.req", "knob"]) expect(clean.has(key)).toBe(false);
    expect(clean.get("fromPage")).toBe("gqa");
    const reset = render(clean);
    expect(reset).toContain('data-testid="wb2-deployment"');
    expect(reset).toContain('data-side="A"');
    expect(reset).not.toContain("现场不可复原");
  });
  it("maps a quantile to its run, request and step, and back to the same distribution", () => {
    const snap = resolveWorkbenchUrlSnapshot(
      new URLSearchParams("wb.recipe=s2"),
      listWorkbenchModelPresets(),
    );
    const src = createPlayableSourceFromLedger(
      getOrBuildWorkbenchV2Ledger(runWorkbenchSimulationSync({ overrides: snap.overridesA })),
    );
    const report = buildAisBenchReport({
      pointId: "s2",
      runId: src.identity.runId,
      evidence: { kind: "sim", ledgerKey: "s2", clockRev: "v25.1", conditional: false },
      samples: clientSamplesFromPlayableSource(src),
      slo: DEFAULT_V25_SLO,
      stage: "trace",
    });
    const ref = primarySample(report, "ITL", "P95")!;
    const focus = contributorFocus(report, src, "ITL", ref)!;
    expect(focus.reqId).toBe(ref.reqId);
    expect(focus.stepIndex).not.toBeNull();
    expect(focus.clockMs).toBeGreaterThan(0);
    expect(reverseLocate(focus, "ITL", report).contributingStats).toContain("P95");
    expect(contributorFocus(report, src, "ITL", { ...ref, runId: "wrong" })).toBeNull();
    const params = serializeV25UrlParams({
      stage: "live",
      side: "A",
      experimentId: "test",
      axis: null,
      recipe: "s2",
      pointId: report.pointId,
      runId: report.runId,
      focus,
      align: "absolute",
    });
    const anchor = parseV25UrlParams(params);
    expect(restoreTimeline(src, anchor)).toMatchObject({
      reqId: ref.reqId,
      clockMs: focus.clockMs,
      range: focus.rangeMs,
    });
    expect(restoreTimeline(src, { ...anchor, reqId: 9999 }).code).toBe("INVALID_REQ_ID");
    expect(restoreTimeline(src, { ...anchor, stepIndex: 99999 }).code).toBe("INVALID_STEP_INDEX");
    expect(restoreTimeline(src, { ...anchor, runId: "wrong" }).code).toBe("RUN_ID_MISMATCH");
  });
  it("keeps the retired host and bridge out of the workbench", () => {
    const root = resolve("src/app/tools/workbench");
    const host = ["Legacy", "V25", "StageHost"].join("");
    for (const name of readdirSync(root, { recursive: true, encoding: "utf8" }).filter((n) =>
      /\.tsx?$/.test(n),
    )) {
      expect(name).not.toContain(host);
      const content = readFileSync(resolve(root, name), "utf8");
      for (const symbol of [host, ["Legacy", "V25", "Host"].join(""), ["v25", "BridgeRef"].join("")]) {
        expect(content, name).not.toContain(symbol);
      }
    }
  });
});
