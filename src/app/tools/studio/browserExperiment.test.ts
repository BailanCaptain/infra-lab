import { expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import {
  buildSimulationRequest,
  replayTransfers,
  runInBrowser,
  simulationRateDeps,
} from "./browserExperiment";
import { runExperiment } from "./experiment";
import { defaultLoad, latencyPassCount } from "./performance";
import { starter } from "./plan";

const m = getCatalogModel("qwen3-8b")!;
const s = starter(m);
const w = { ...defaultLoad, concurrency: 4, input: 128, output: 3 };
const configuration = { m, s, w };

it("the worker keeps every latency pair and limits the chart to twelve chronological requests", () => {
  const experiment = {
    configuration,
    jobs: Array.from({ length: 53 }, (_, i) => ({
      arrivalMs: 10 * (52 - i),
      input: 128 + i,
      output: (i % 4) + 1,
    })),
  };
  const all = runExperiment(experiment);
  if (all.mode !== "mixed") throw Error();
  const trimmed = runInBrowser({ experiment });
  if (trimmed.mode !== "mixed") throw Error();
  const { requests } = all.result;
  expect(trimmed.timings).toHaveLength(requests.length * 2);
  expect(trimmed.sample).toHaveLength(12);
  expect(trimmed.sample[0]!.id).toBe(52);
  expect(trimmed.sample.at(-1)!.id).toBe(0);
  expect(trimmed.sample.map((r) => r.arrivalMs)).toEqual(
    trimmed.sample.map((r) => r.arrivalMs).sort((a, b) => a - b),
  );
  expect(trimmed.ttftMs).toEqual(all.result.ttftMs);
  expect(trimmed.critical.stageMs).toEqual(all.result.critical.stageMs);
  expect(trimmed.critical).not.toHaveProperty("requests");
  expect(trimmed.waiting).toEqual(all.result.queueMs);
  const first = trimmed.ttftMs.p50,
    next = trimmed.tpotMs!.p50;
  expect(latencyPassCount(trimmed.timings, first, next)).toBe(
    requests.filter((r) => r.ttftMs <= first && (r.tpotMs ?? 0) <= next).length,
  );
  const cloned = structuredClone(trimmed, { transfer: [trimmed.timings.buffer] });
  expect(trimmed.timings.byteLength).toBe(0);
  expect(latencyPassCount(cloned.timings, Infinity, Infinity)).toBe(53);
  expect(latencyPassCount(cloned.timings, Infinity, 0)).toBe(14);
});

it("the P/D view retains network sensitivities and separates waits before admission from service TTFT", () => {
  const experiment = {
    configuration: {
      m,
      s: { ...s, split: true, connector: "MooncakeConnectorV1" as const },
      w: { ...w, concurrency: 1 },
    },
    sweep: true,
    requests: 16,
  };
  const display = runInBrowser({ experiment });
  if (display.mode !== "pd") throw Error();
  expect(display.wait.p95).toBeGreaterThan(0);
  expect(display.clientFirst.p95).toBeGreaterThan(display.ttftMs.p95);
  expect(display.timings).toHaveLength(32);
  expect(display.sensitivity.map((x) => [x.ratio, x.scenarios.length])).toEqual([
    [0.5, 3],
    [1, 3],
    [2, 3],
  ]);
  for (const bin of display.sensitivity) {
    for (const r of bin.scenarios) expect(r).not.toHaveProperty("requests");
  }
});

it("transfers exactly one paired sample per scenario, keeping planned arrivals apart from server time", () => {
  for (const arrival of ["burst", "target"] as const) {
    const r = runInBrowser({
      experiment: {
        configuration: {
          m,
          s: { ...s, split: true, connector: "MooncakeConnectorV1" },
          w: { ...w, concurrency: 1, qps: 1e5 },
        },
        sweep: true,
        requests: 20,
        arrival,
      },
    });
    if (r.mode !== "pd") throw Error();
    const transfer = replayTransfers(r);
    expect(transfer).toHaveLength(arrival === "burst" ? 9 : 10);
    const copy = structuredClone(r, { transfer });
    expect(transfer.every((x) => x.byteLength === 0)).toBe(true);
    expect(copy.profile).toBe(copy.sensitivity[1]!.scenarios[0]!.profile);
    expect(copy.profile.timings).toHaveLength(40);
    expect(copy.profile.ttftMs).toEqual(arrival === "burst" ? copy.ttftMs : copy.clientFirst);
    if (arrival === "target") expect(copy.profile.timings[38]!).toBeGreaterThan(copy.timings[38]!);
  }
});

it("keeps the base profile, compares one extra replica and transfers unique timing buffers only", () => {
  const experiment = { configuration, requests: 12, kvSweep: true };
  const run = runInBrowser({ experiment });
  if (run.mode !== "mixed" || !run.capacity) throw Error("expected mixed KV sweep");
  const c = run.capacity;
  expect(c.missing).toEqual([]);
  expect(c.groups).toHaveLength(1);
  const g = c.groups[0]!;
  expect(g.current).toBe(c.primary);
  expect(g.current.profile).toBe(run.profile);
  expect(g.expanded?.instances).toBe(2);
  expect(g.current.nodes).toBe(1);
  expect(g.expanded?.nodes).toBe(1);
  expect(g.expanded?.cards).toBe(2 * g.current.cards);
  const transfer = replayTransfers(run);
  expect(transfer).toHaveLength(2);
  const copy = structuredClone(run, { transfer });
  expect(copy.capacity!.groups[0]!.expanded!.profile.timings.byteLength).toBe(12 * 16);
  const other = runInBrowser({
    experiment: {
      ...experiment,
      arrival: "target",
      configuration: { ...configuration, w: { ...w, isolated: true } },
    },
  });
  if (other.mode !== "mixed" || !other.capacity) throw Error("expected mixed KV sweep");
  expect(other.capacity.groups[0]!.expanded?.nodes).toBe(2);
  expect(replayTransfers(other)).toHaveLength(3);
});

it("propagates unbound static w8a8 MoE assumption across mixed, P/D, browser summary and concurrency scan without colliding with P/D link assumptions", async () => {
  const { UNBOUND_STATIC_W8A8_MOE_ASSUMPTION } = await import("../../../sim/pareto/a3/operatorClock");
  const { runScan } = await import("./concurrencyScan");
  const qwenMoe = getCatalogModel("qwen3.5-35b-a3b")!;
  const baseMoe = {
    ...starter(qwenMoe),
    weightPrecision: "w8a8" as const,
    tpSize: 2,
    dpSize: 1,
    enableEp: false,
  };
  const mixedCfg = { m: qwenMoe, s: baseMoe, w: { ...w, concurrency: 2, input: 64, output: 2 } };

  const browserMixed = runInBrowser({ experiment: { configuration: mixedCfg, requests: 2 } });
  if (browserMixed.mode !== "mixed") throw Error("expected mixed");
  expect(browserMixed.assumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(browserMixed.critical.assumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(browserMixed.sources.assumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(browserMixed.info.warning).toContain(UNBOUND_STATIC_W8A8_MOE_ASSUMPTION);

  const scan = runScan(mixedCfg);
  expect(scan.levels.every((l) => l.sources.assumptions.includes(UNBOUND_STATIC_W8A8_MOE_ASSUMPTION))).toBe(
    true,
  );

  const pdCfg = {
    m: qwenMoe,
    s: {
      ...baseMoe,
      split: true,
      connector: "MooncakeConnectorV1" as const,
      decode: { ...baseMoe.decode, weightPrecision: "w8a8" as const, tpSize: 2, dpSize: 1, enableEp: false },
    },
    w: { ...w, concurrency: 1, input: 64, output: 2 },
  };
  const browserPd = runInBrowser({ experiment: { configuration: pdCfg, requests: 2, payloadGiBps: 4 } });
  if (browserPd.mode !== "pd") throw Error("expected pd");
  expect(browserPd.assumptions.payloadGiBps).toBe(4);
  expect(browserPd.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(browserPd.sources.assumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(browserPd.info.warning).toContain(UNBOUND_STATIC_W8A8_MOE_ASSUMPTION);

  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { OperatorEvidence } = await import("./OperatorEvidence");
  const htmlMixed = renderToStaticMarkup(createElement(OperatorEvidence, { sources: browserMixed.sources }));
  const htmlPd = renderToStaticMarkup(createElement(OperatorEvidence, { sources: browserPd.sources }));
  expect(htmlMixed).toContain(UNBOUND_STATIC_W8A8_MOE_ASSUMPTION);
  expect(htmlPd).toContain(UNBOUND_STATIC_W8A8_MOE_ASSUMPTION);
});

it("decouples SimulationRequest from ScoreCriteria, strips baked-in withinBudget from ReplayOutput, and re-scores PoolReplay & liveMinimumGiBps dynamically", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { buildSimulationRequest, liveMinimumGiBps, simulationRateDeps } = await import(
    "./browserExperiment"
  );
  const { PoolReplay } = await import("./PoolReplay");

  // 1. §3c matrix for simulationRateDeps & buildSimulationRequest:
  const pdSplit = {
    ...s,
    split: true,
    connector: "MooncakeConnectorV1" as const,
    tpSize: 2,
    decode: { ...s.decode, tpSize: 2 },
  };
  expect(simulationRateDeps({ split: false, arrival: "burst" }, w)).toEqual({
    simQps: undefined,
    simReserve: undefined,
  });
  expect(simulationRateDeps({ split: true, payloadGiBps: 8, arrival: "burst" }, w)).toEqual({
    simQps: undefined,
    simReserve: undefined,
  });
  expect(simulationRateDeps({ split: true, arrival: "burst" }, { qps: 5, reserve: 25 })).toEqual({
    simQps: 5,
    simReserve: 25,
  });
  expect(simulationRateDeps({ split: false, arrival: "target" }, { qps: 6, reserve: 25 })).toEqual({
    simQps: 6,
    simReserve: undefined,
  });
  expect(
    simulationRateDeps({ split: true, payloadGiBps: 8, arrival: "target" }, { qps: 6, reserve: 25 }),
  ).toEqual({
    simQps: 6,
    simReserve: undefined,
  });
  expect(simulationRateDeps({ split: true, arrival: "target" }, { qps: 6, reserve: 25 })).toEqual({
    simQps: 6,
    simReserve: 25,
  });

  const fixedPdReq = buildSimulationRequest({
    m,
    s: pdSplit,
    input: w.input,
    output: w.output,
    concurrency: 2,
    isolated: false,
    requests: 8,
    arrival: "burst",
    sweep: true,
    transfer: { payloadGiBps: 5, overheadMs: 1 },
  });
  expect(fixedPdReq.experiment.configuration.w).toEqual({
    input: w.input,
    output: w.output,
    concurrency: 2,
    isolated: false,
  });

  // 2. No baked-in withinBudget or nodeBudget on cached ReplayOutput; same Float64Array re-scored across budgets & QPS:
  const pdOutput = runInBrowser(fixedPdReq);
  if (pdOutput.mode !== "pd") throw Error("expected fixed-link pd output");
  expect(pdOutput.assumptions).not.toHaveProperty("nodeBudget");
  for (const band of pdOutput.sensitivity) {
    for (const sc of band.scenarios) {
      expect(sc).not.toHaveProperty("withinBudget");
    }
  }
  const origTimings = pdOutput.profile.timings;
  const origSnapshot = Array.from(origTimings);

  const lowMin = liveMinimumGiBps(pdOutput, { qps: 2, reserve: 20 })!;
  const highMin = liveMinimumGiBps(pdOutput, { qps: 8, reserve: 20 })!;
  expect(highMin).toBeGreaterThan(lowMin * 3.5);
  expect(liveMinimumGiBps(pdOutput, { qps: 1000, reserve: 20 })).toBeNull();

  // Budget = 2 -> 1P+1D (2 nodes) within budget, 2P+1D and 1P+2D (3 nodes) over budget:
  const htmlBudget2 = renderToStaticMarkup(
    createElement(PoolReplay, {
      data: pdOutput,
      w: { ...w, concurrency: 2, budget: 2, qps: 2, reserve: 20 },
      s: pdSplit,
      change: () => {},
    }),
  );
  expect(htmlBudget2).toContain("超预算试算 2P + 1D");
  expect(htmlBudget2).toContain("按当前目标需至少");

  // Budget = 3 & higher QPS on the EXACT SAME ReplayOutput -> 2P+1D becomes within budget, timing buffer untouched:
  const htmlBudget3 = renderToStaticMarkup(
    createElement(PoolReplay, {
      data: pdOutput,
      w: { ...w, concurrency: 2, budget: 3, qps: 8, reserve: 20 },
      s: pdSplit,
      change: () => {},
    }),
  );
  expect(htmlBudget3).not.toContain("超预算试算 2P + 1D");
  expect(htmlBudget3).toContain("试算 2P + 1D");
  expect(htmlBudget3).not.toEqual(htmlBudget2);
  expect(pdOutput.profile.timings).toBe(origTimings);
  expect(Array.from(pdOutput.profile.timings)).toEqual(origSnapshot);
});

it("runs P/D transferProfile curves with stripped SimulationRequest across burst and target without requiring minimumGiBps", () => {
  const pdSplit = {
    ...s,
    split: true,
    connector: "MooncakeConnectorV1" as const,
    tpSize: 2,
    decode: { ...s.decode, tpSize: 2 },
  };
  for (const inputLen of [512, 1024, 2048]) {
    for (const arrival of ["burst", "target"] as const) {
      const load = { ...w, input: inputLen, concurrency: 2, qps: 4, reserve: 20 };
      const { simQps, simReserve } = simulationRateDeps(
        { split: true, transferProfile: "memfabric-get", arrival },
        load,
      );
      expect(simReserve).toBeUndefined();
      expect(simQps).toBe(arrival === "target" ? load.qps : undefined);
      const strippedReq = structuredClone(
        buildSimulationRequest({
          m,
          s: pdSplit,
          input: inputLen,
          output: load.output,
          concurrency: 2,
          isolated: false,
          simQps,
          simReserve,
          requests: 8,
          arrival,
          sweep: true,
          transfer: { transferProfile: "memfabric-get" },
        }),
      );
      const strippedOut = runInBrowser(strippedReq);
      const fullOut = runInBrowser({
        experiment: {
          configuration: { m, s: pdSplit, w: load },
          requests: 8,
          arrival,
          sweep: true,
          transferProfile: "memfabric-get",
        },
      });
      if (strippedOut.mode !== "pd" || fullOut.mode !== "pd") throw Error("expected pd");
      expect(strippedOut.assumedLink).toBe(false);
      expect(strippedOut.assumptions.curve?.id).toBe("memfabric-get");
      expect(Array.from(strippedOut.profile.timings)).toEqual(Array.from(fullOut.profile.timings));
    }
  }
});
