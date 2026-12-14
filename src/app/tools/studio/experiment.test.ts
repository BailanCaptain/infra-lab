import { describe, expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { checkedStartupPool } from "../../../sim/modelspec/startupCapacity";
import { parseAscendStartupLog } from "../../../sim/modelspec/startupLogParser";
import { assessCapacity } from "../../../sim/pareto/a3/capacitySweep";
import { pack, unpack } from "./archive";
import { type Experiment, runExperiment } from "./experiment";
import { defaultLoad } from "./performance";
import { solve, starter } from "./plan";

const m = getCatalogModel("qwen3-8b")!;
const base = starter(m);
const w = { ...defaultLoad, concurrency: 2, input: 128, output: 4 };
const configuration = { m, s: base, w };
const readPool = (text: string) => checkedStartupPool(parseAscendStartupLog(text), solve(m, base).plans[0]!);
function mixed(overrides: Partial<Experiment> = {}) {
  const r = runExperiment({ configuration, ...overrides });
  if (r.mode !== "mixed") throw Error("wrong mode");
  return r;
}

describe("replaying a portable plan", () => {
  it("counts idle boards in per-card throughput without multiplying a single client", () => {
    const one = mixed({ requests: 1 }).result;
    const two = unpack(pack({ ...configuration, s: { ...base, instanceCount: 3 } }, "测试"));
    const r = mixed({ configuration: two, requests: 2 });
    expect(r.result.replicas).toHaveLength(2);
    expect(r.result.cards).toBe(3 * one.cards);
    expect(r.result.elapsedMs).toBeCloseTo(one.elapsedMs);
    expect(r.result.busyFraction).toBeCloseTo(2 / 3);
    expect(r.result.outputPerCard).toBeCloseTo((one.outputPerCard * 2) / 3);
    expect(r.info.cards).toBe(r.result.cards);
    expect(r.info.revision).toEqual(m.origin.revision);
  });
  it("keeps request IDs across replicas, original arrival gaps and the last finishing worker", () => {
    const jobs = [
      { arrivalMs: 400, input: 512, output: 4 },
      { arrivalMs: 90, input: 128, output: 1 },
      { arrivalMs: 100, input: 16, output: 1 },
    ];
    const r = mixed({ configuration: { m, s: { ...base, instanceCount: 2 }, w }, jobs }).result;
    expect(r.replicas.map((t) => t.requests)).toEqual([2, 1]);
    expect(r.requests.map((t) => [t.id, t.arrivalMs])).toEqual([
      [0, 400],
      [1, 90],
      [2, 100],
    ]);
    expect(r.criticalIndex).toBe(0);
    expect(r.requests[1]!.tpotMs).toBeNull();
    expect(r.tpotMs!.mean).toBeCloseTo(r.requests[0]!.tpotMs!);
    expect(r.elapsedMs).toBeCloseTo(r.requests[0]!.endMs - 90);
    expect(r.outputPerSecond).toBeCloseTo(6000 / r.elapsedMs);
  });
  it("records scenario assumptions across replicas without mutating the launch plan", () => {
    const cfg = { m, s: { ...base, instanceCount: 2 }, w: { ...w, concurrency: 4 } };
    const plan = pack(cfg, "before");
    const r = mixed({ configuration: cfg, requests: 9, execution: { prequeue: true } });
    expect(r.info.execution).toEqual({ prequeue: true });
    expect(r.result.critical.execution).toEqual(r.info.execution);
    expect(r.result.replicas).toHaveLength(2);
    expect(pack(cfg, "before")).toEqual(plan);
    expect(() => mixed({ execution: { flashComm1: true } })).toThrow("Qwen3.5");
    expect(() => mixed({ execution: { fusedMc2: "serial" } })).toThrow("Qwen3.5");
  });
  it("reports client backpressure independently of service TTFT", () => {
    const jobs = Array.from({ length: 3 }, () => ({ arrivalMs: 0, input: 32, output: 1 }));
    const r = mixed({ jobs, configuration: { ...configuration, w: { ...w, concurrency: 1 } } }).result;
    expect(r.requests[2]!.clientWaitMs).toBeCloseTo(r.requests[1]!.endMs);
    expect(r.requests[2]!.ttftMs).toBeCloseTo(r.requests[0]!.ttftMs);
    expect(r.tpotMs).toBeNull();
  });
  it("compares extra P and D on the same cold jobs, network and budget", () => {
    const s = {
      ...base,
      split: true,
      connector: "MooncakeConnectorV1" as const,
      tpSize: 2,
      decode: { ...base.decode, tpSize: 2 },
    };
    const cfg = unpack(pack({ m, s, w: { ...w, budget: 2 } }, "分池"));
    expect(() => runExperiment({ configuration: cfg, execution: { prequeue: true } })).toThrow("混部");
    const r = runExperiment({ configuration: cfg, requests: 6, payloadGiBps: 5, overheadMs: 1 });
    if (r.mode !== "pd") throw Error("wrong mode");
    const { current, variants, payloadBytes } = r.result;
    expect(r.assumedLink).toBe(false);
    expect(current.layout.totalPhysicalCards).toBe(r.info.cards);
    expect(current.withinBudget).toBe(true);
    expect(variants.map((x) => [x.P, x.D, x.withinBudget])).toEqual([
      [2, 1, false],
      [1, 2, false],
    ]);
    for (const v of [current, ...variants]) {
      expect(v.linkBusyMs).toBeCloseTo(6 + ((payloadBytes / 2 ** 30) * 1000) / 5);
      expect(v.outputPerCard).toBeCloseTo(v.outputPerSecond / v.layout.totalPhysicalCards);
      expect(v.requests[0]!.firstMs).toBeGreaterThan(v.requests[0]!.networkEndMs);
      expect(v.requests.at(-1)!.clientWaitMs).toBeGreaterThan(0);
    }
    const auto = runExperiment({ configuration: cfg });
    if (auto.mode !== "pd") throw Error("wrong mode");
    expect(auto.assumedLink).toBe(true);
    expect(auto.minimumGiBps).toBeCloseTo(((payloadBytes / 6 / 2 ** 30) * w.qps) / (1 - w.reserve / 100), 8);
  });
  it("includes fixed handoff latency in the link floor and reuses identical jobs in all nine comparisons", () => {
    const s = {
      ...base,
      split: true,
      connector: "MooncakeConnectorV1" as const,
      tpSize: 2,
      decode: { ...base.decode, tpSize: 2 },
    };
    const cfg = { m, s, w: { ...w, qps: 10, reserve: 20, budget: 3 } };
    const opts = { configuration: cfg, requests: 4, sweep: true, overheadMs: 40 };
    const r = runExperiment(opts);
    if (r.mode !== "pd") throw Error("wrong mode");
    const { payloadBytes, sensitivity } = r.result;
    expect(r.minimumGiBps).toBeCloseTo(payloadBytes / 4 / 2 ** 30 / 0.04, 8);
    expect(sensitivity.map((x) => x.ratio)).toEqual([0.5, 1, 2]);
    for (const x of sensitivity) {
      expect(x.scenarios.map((y) => [y.P, y.D])).toEqual([
        [1, 1],
        [2, 1],
        [1, 2],
      ]);
      expect(x.scenarios.every((v) => v.withinBudget)).toBe(true);
      for (const y of x.scenarios) {
        expect(y.linkBusyMs).toBeCloseTo(160 + 160 / x.ratio, 6);
        expect(y.linkBusyFraction).toBeLessThanOrEqual(1);
      }
    }
    expect(sensitivity[1]!.scenarios[0]!.ttftMs).toEqual(r.result.current.ttftMs);
    expect(() => runExperiment({ ...opts, overheadMs: 80 })).toThrow(/固定开销/);
    const limited = runExperiment({ ...opts, payloadGiBps: 40, overheadMs: 85 });
    expect(limited).toMatchObject({ mode: "pd", minimumGiBps: null });
  });
  it("submits a paced trace at the requested arrival rate and accounts for client backpressure", () => {
    const cfg = { ...configuration, w: { ...w, concurrency: 1, qps: 1 } };
    const spaced = mixed({ configuration: cfg, requests: 3, arrival: "target" }).result;
    expect(spaced.requests.map((r) => r.arrivalMs)).toEqual([0, 1000, 2000]);
    expect(spaced.requests[1]!.clientWaitMs).toBe(0);
    expect(() => mixed({ arrival: "target", jobs: [{ input: 8, output: 4, arrivalMs: 0 }] })).toThrow(/轨迹/);
    expect(() => mixed({ sweep: true })).toThrow(/分池/);
  });
  it("rejects malformed traces and ambiguous runs before starting the clock", () => {
    for (const jobs of [
      null,
      [],
      {},
      [{ input: 1, output: 1, arrivalMs: 0, cachedTokens: null }],
      [{ input: 16, output: 1, arrivalMs: 1, typo: 9 }],
      [{ input: 1, output: 1, arrivalMs: -1 }],
    ])
      expect(() => mixed({ jobs: jobs as NonNullable<Experiment["jobs"]> })).toThrow(/轨迹/);
    expect(() => mixed({ requests: 3, jobs: [{ input: 1, output: 1, arrivalMs: 0 }] })).toThrow(/轨迹/);
    for (const requests of [0, 1.1, -1, 1e12]) expect(() => mixed({ requests })).toThrow(/请求数/);
    expect(() => mixed({ payloadGiBps: 4 })).toThrow(/分池/);
    expect(() => mixed({ jobs: [{ input: base.maxModelLen, output: 1, arrivalMs: 0 }] })).toThrow();
  });
});

it("keeps the original estimator when a startup log narrows only the mixed comparison", () => {
  const summary = mixed().result;
  const limits = summary.critical.limits;
  const n = 2 * Math.ceil(limits.maxLength / limits.blockSize) - 1;
  const msg = "Maximum concurrency for " + limits.maxLength + " tokens per request: 2.00x";
  const startup = readPool(msg);
  const run = mixed({ startup });
  expect(run.result).toEqual(summary);
  expect(run.capacity).toMatchObject({ basis: "rounded", point: n, minimum: (n + 1) / 2 });
  expect(run.capacity!.groups[0]!.blocks).toBe(n);
  expect(JSON.stringify(run)).not.toContain("Maximum concurrency");
  expect(() => mixed({ startup: readPool("INFO missing") })).toThrow(/日志/);
  expect(() => mixed({ startup: readPool(msg.replace("2.00x", "0.50x")) })).toThrow(/满长/);
  expect(() => mixed({ kvSamples: 0 })).toThrow(/采样/);
  expect(() => mixed({ kvSamples: 999999 })).toThrow(/采样/);
});

it("reports original row numbers before sharding and never rounds supplied prefix hits", () => {
  const a = { input: 512, output: 4, arrivalMs: 1 };
  const b = { input: 512, output: 2, arrivalMs: 0 };
  expect(() => mixed({ jobs: [a, { ...b, cachedTokens: 1 }] })).toThrow(/#2.*对齐/);
  expect(() => mixed({ jobs: [a, { ...b, input: base.maxModelLen }] })).toThrow(/#2.*上限/);
  const r = mixed({ jobs: [a, { ...b, cachedTokens: 256 }] });
  expect(r.info.traffic).toMatchObject({ cachedTokens: 256, requests: 2, maxContext: 516 });
  expect(r.result.requests.find((x) => x.id === 1)).toMatchObject({
    cachedTokens: 256,
    input: 512,
    output: 2,
    scheduledMs: 0,
  });
  const pd = {
    ...base,
    split: true,
    connector: "MooncakeConnectorV1" as const,
    tpSize: 2,
    decode: { ...base.decode, tpSize: 2 },
  };
  expect(() =>
    runExperiment({ configuration: { m, s: pd, w }, jobs: [a, { ...b, cachedTokens: 256 }] }),
  ).toThrow(/#2.*缓存/);
});

it("holds per-request times to the same curve through all P/D layouts and speed changes", () => {
  const cfg = {
    ...configuration,
    s: {
      ...base,
      split: true,
      connector: "MooncakeConnectorV1" as const,
      tpSize: 2,
      decode: { ...base.decode, tpSize: 2 },
    },
  };
  const jobs = [512, 1024, 1536].map((input) => ({ input, output: 4, arrivalMs: 0 }));
  const transferProfile = [
    { bytes: 72 * 2 ** 20, ms: 15 },
    { bytes: 144 * 2 ** 20, ms: 19 },
    { bytes: 216 * 2 ** 20, ms: 30 },
  ];
  const r = runExperiment({ configuration: cfg, jobs, sweep: true, transferProfile });
  if (r.mode !== "pd") throw Error("wrong mode");
  expect(r.assumedLink).toBe(false);
  expect(r.result.assumptions.curve).toMatchObject({ id: "local", exact: 3, interpolated: 0 });
  for (const v of [r.result.current, ...r.result.variants]) {
    expect(v.linkBusyMs).toBeCloseTo(64);
    for (const t of v.requests) expect(t.transferMs).toBeCloseTo(transferProfile[t.id]!.ms);
  }
  expect(r.result.sensitivity).toHaveLength(3);
  for (const group of r.result.sensitivity)
    for (const v of group.scenarios) expect(v.linkBusyMs).toBeCloseTo(64 / group.ratio);
  const pub = runExperiment({ configuration: cfg, jobs, transferProfile: "memfabric-get" });
  if (pub.mode !== "pd") throw Error("wrong mode");
  expect(pub.result.assumptions.curve?.interpolated).toBe(3);
  expect(() => runExperiment({ configuration: cfg, transferProfile: "memfabric-get" })).toThrow(/范围/);
  expect(() => runExperiment({ configuration: cfg, jobs, transferProfile, payloadGiBps: 1 })).toThrow(
    /固定开销/,
  );
  expect(() => mixed({ transferProfile })).toThrow(/分池/);
});

it("refuses a log from another known layout even when printed concurrency could match", () => {
  const max = mixed().result.critical.limits.maxLength;
  const line = "Maximum concurrency for " + max + " tokens per request: 2.00x";
  const run = (cfg: string) => mixed({ startup: readPool(cfg + "\n" + line) });
  for (const input of [
    "Desired GPU memory utilization is (0.57, 34.6 GiB)",
    "non-default args: {'tensor_parallel_size': 79, 'model': 'local'}",
    'non-default args: {"data_parallel_size": 42}',
    "non-default args: {'max_model_len': 1234}",
    "non-default args: {'speculative_config': {'num_speculative_tokens': 4, 'method':'mtp'}}",
    "(Worker_DP0_TP0 pid=7) Desired GPU memory utilization is (0.90, 50 GiB)\n(Worker_DP0_TP1 pid=9) Desired GPU memory utilization is (0.82, 45 GiB)",
  ])
    expect(() => run(input), input).toThrow(/启动日志/);
  expect(run("non-default args: {'max_model_len': " + max + ", 'api_key':'private'}").capacity?.basis).toBe(
    "rounded",
  );
});

it("does not treat a draft worker or a quoted field as a target-engine override", () => {
  const args =
    "non-default args: {'tensor_parallel_size': 8, 'speculative_config': {'num_speculative_tokens': 3, 'method':'deepseek_mtp','enforce_eager':True}, 'private':\"'max_model_len': 8192,\", 'api_key':'private', 'compilation_config':{'tensor_parallel_size':1}}";
  const log = parseAscendStartupLog(args);
  expect(log.launchSettings).toEqual([{ tensor_parallel_size: 8, num_speculative_tokens: 3 }]);
  expect(JSON.stringify(log)).not.toContain("private");
});

const glm = getCatalogModel("glm-5.2")!;
const slim = {
  ...starter(glm),
  version: "v0.30.0" as const,
  weightPrecision: "w8a8_dynamic" as const,
  tpSize: 8,
  dpSize: 2,
  enableEp: true,
  enableEplb: false,
  maxNumBatchedTokens: 4096,
  maxModelLen: 67000,
  maxNumSeqs: 48,
  cudagraphMode: "FULL_DECODE_ONLY" as const,
  maxCudagraphCaptureSize: 96,
  gpuMemoryUtilization: 0.95,
  totalDeviceGiB: 61.27,
};

it("requires consent to replay a tight budget and never overrides a startup blocker", () => {
  const cfg = { m: glm, s: slim, w };
  expect(() => mixed({ configuration: cfg })).toThrow(/容量|显存/);
  const r = mixed({ configuration: cfg, conditional: true, kvSweep: true });
  expect(r.info.conditional).toBe(true);
  expect(r.info.warning).toMatch(/假设.*启动/);
  expect(r.capacity?.startupRisk).toBe(true);
  expect(r.capacity?.groups.every((g) => g.low >= 524)).toBe(true);
  expect(() =>
    mixed({ configuration: { ...cfg, s: { ...slim, gpuMemoryUtilization: 0.88 } }, conditional: true }),
  ).toThrow("阻断");
  const pd = { ...configuration, s: { ...base, split: true } };
  expect(() => runExperiment({ configuration: pd, conditional: true })).toThrow(/混部/);
});

it("extracts graph settings only in the target compilation scope", () => {
  const args =
    "non-default args: {'compilation_config': {'cudagraph_mode': <CUDAGraphMode.FULL_DECODE_ONLY: (2, 0)>, 'max_cudagraph_capture_size': 96, 'cudagraph_capture_sizes': None}, 'speculative_config': {'compilation_config':{'cudagraph_mode':'FULL','max_cudagraph_capture_size':42}}, 'api_key':'private'}";
  const log = parseAscendStartupLog(args);
  expect(log.launchSettings).toEqual([
    { cudagraph_mode: "FULL_DECODE_ONLY", max_cudagraph_capture_size: 96 },
  ]);
  expect(JSON.stringify(log)).not.toContain("private");
});

it("binds numeric capacity and rejects graph conflicts without retaining raw lines", () => {
  const plan = solve(glm, slim).plans[0]!;
  const read = (graph: string) =>
    checkedStartupPool(
      parseAscendStartupLog(
        [
          "non-default args: {'compilation_config':{" + graph + "},'api_key':'private'}",
          "(EngineCore_DP1 pid=19260) private Maximum concurrency for 67,000 tokens per request: 1.37x",
        ].join("\n"),
      ),
      plan,
    );
  const bounded = read("'max_cudagraph_capture_size':96");
  expect(bounded).toEqual({
    low: 715,
    high: 719,
    point: 717,
    basis: "rounded",
    kind: "bounded",
    observedDp: 1,
  });
  expect(() => read("'max_cudagraph_capture_size':192")).toThrow("max_cudagraph_capture_size");
  expect(() => read("'cudagraph_mode':'FULL'")).toThrow("cudagraph_mode");
  const run = mixed({ configuration: { m: glm, s: slim, w }, conditional: true, startup: bounded });
  expect(run.result.critical.limits.blocks).not.toBe(717);
  expect(run.capacity?.point).toBe(717);
  expect(assessCapacity(run.capacity!, w, "burst").decision).toBeNull();
  expect(JSON.stringify(run)).not.toContain("private");
});
