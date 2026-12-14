import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import {
  buildSimulationRequest,
  type ReplayOutput,
  runInBrowser,
  simulationRateDeps,
  type WorkerInput,
  type WorkerReply,
} from "./browserExperiment";
import { CandidateReplayPanel } from "./CandidateReplayPanel";
import { CapacityReplay } from "./CapacityReplay";
import { replayCandidates } from "./candidateReplay";
import { ImportedBench } from "./LocalBenchmark";
import { benchmarkCommand, readMeasurement } from "./measurement";
import { PoolReplay } from "./PoolReplay";
import { defaultLoad, requirements, type Workload } from "./performance";
import { solve, starter } from "./plan";
import { LatencyHeader } from "./ReplayPanel";
import { runSearch } from "./search";
import type { StudioWorkerRequest, StudioWorkerResponse } from "./studioWorkerProtocol";
import { TrafficProvider } from "./TrafficProvider";
import { createReplayController, simulationRequestDependencies } from "./useReplay";

const m = getCatalogModel("qwen3-8b")!;
const s = starter(m);
const pdPlan = {
  ...s,
  split: true,
  connector: "MooncakeConnectorV1" as const,
  tpSize: 2,
  decode: { ...s.decode, tpSize: 2 },
};
const baseLoad: Workload = { ...defaultLoad, concurrency: 2, input: 128, output: 4, budget: 2 };

class FakeWorker {
  onmessage: ((e: MessageEvent<StudioWorkerResponse>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: WorkerInput | null = null;
  lastReqId = 0;
  terminated = false;
  postMessage(data: StudioWorkerRequest) {
    if (data.kind === "experiment") {
      this.lastReqId = data.id;
      this.posted = data.payload;
    }
  }
  terminate() {
    this.terminated = true;
  }
  deliver(reply: WorkerReply) {
    const msg: StudioWorkerResponse =
      "result" in reply
        ? { id: this.lastReqId, kind: "experiment", type: "result", ok: true, result: reply.result }
        : { id: this.lastReqId, kind: "experiment", type: "result", ok: false, error: reply.error };
    this.onmessage?.({ data: msg } as MessageEvent<StudioWorkerResponse>);
  }
  deliverProgress(progress: { done: number; total: number }) {
    this.onmessage?.({
      data: { id: this.lastReqId, kind: "experiment", type: "progress", progress },
    } as MessageEvent<StudioWorkerResponse>);
  }
}

/** Exact React useMemo dependency-comparison simulation using simulationRequestDependencies. */
function makeMemoizedRequest() {
  let prevDeps: readonly unknown[] | null = null;
  let cached: ReturnType<typeof buildSimulationRequest> | null = null;
  return (args: Parameters<typeof simulationRequestDependencies>[0]) => {
    const nextDeps = simulationRequestDependencies(args);
    if (
      cached &&
      prevDeps &&
      prevDeps.length === nextDeps.length &&
      nextDeps.every((v, i) => Object.is(v, prevDeps![i]))
    ) {
      return cached;
    }
    prevDeps = nextDeps;
    cached = buildSimulationRequest(args);
    return cached;
  };
}

it("spawns zero additional Workers on ScoreCriteria edits while updating scores/withinBudget/minimumGiBps, and invalidates + blocks late cancelled Workers on physical/rate-driven edits", () => {
  const workers: FakeWorker[] = [];
  const controller = createReplayController(
    () => {},
    () => {
      const w = new FakeWorker();
      workers.push(w);
      return w as unknown as Worker;
    },
  );
  const getRequest = makeMemoizedRequest();
  const buildFor = (
    plan: typeof s,
    load: Workload,
    arrival: "burst" | "target",
    transfer?: { payloadGiBps?: number; overheadMs?: number },
  ) => {
    const { simQps, simReserve } = simulationRateDeps(
      { split: plan.split, payloadGiBps: transfer?.payloadGiBps, arrival },
      load,
    );
    return getRequest({
      m,
      s: plan,
      input: load.input,
      output: load.output,
      concurrency: load.concurrency,
      isolated: load.isolated,
      simQps,
      simReserve,
      requests: 8,
      arrival,
      ...(plan.split ? { sweep: true, ...(transfer ? { transfer } : {}) } : { kvSweep: true }),
    });
  };

  // 1. Closed-loop mixed: start 1 Worker and finish.
  const req1 = buildFor(s, baseLoad, "burst");
  controller.start(req1);
  expect(workers).toHaveLength(1);
  const mixedResult = runInBrowser(req1);
  workers[0]!.deliver({ result: mixedResult });
  const initialOut = controller.view(req1).output as Extract<ReplayOutput, { mode: "mixed" }>;
  expect(initialOut).toBe(mixedResult);
  const origMixedTimings = initialOut.timings;

  // Edit first, next, percentile, budget, qps, reserve -> 0 new Workers, identical Float64Array, updated header & CapacityReplay:
  const strictLoad: Workload = {
    ...baseLoad,
    first: 0.01,
    next: 0.01,
    percentile: "P50",
    budget: 1,
    qps: 500,
    reserve: 50,
  };
  const req1AfterGoals = buildFor(s, strictLoad, "burst");
  expect(req1AfterGoals).toBe(req1);
  controller.sync(req1AfterGoals);
  expect(workers).toHaveLength(1);
  expect(controller.view(req1AfterGoals).output?.timings).toBe(origMixedTimings);

  const headerPass = renderToStaticMarkup(createElement(LatencyHeader, { data: initialOut, w: baseLoad }));
  const headerFail = renderToStaticMarkup(createElement(LatencyHeader, { data: initialOut, w: strictLoad }));
  expect(headerPass).toContain("时延达标");
  expect(headerFail).toContain("时延超限");
  if (initialOut.capacity) {
    const capHtml = renderToStaticMarkup(
      createElement(CapacityReplay, {
        capacity: initialOut.capacity,
        conditional: false,
        w: strictLoad,
        arrival: "burst",
        change: () => {},
      }),
    );
    expect(capHtml).toContain("P50 TTFT");
  }

  // 2. Fixed-link P/D: changing qps, reserve, budget, first, next, percentile keeps the same request & 0 extra Workers:
  // Completed worker stays warm and is reused without spawning a second Worker.
  const pdFixed1 = buildFor(pdPlan, baseLoad, "burst", { payloadGiBps: 6, overheadMs: 1 });
  expect(pdFixed1).not.toBe(req1);
  controller.sync(pdFixed1);
  expect(controller.view(pdFixed1).output).toBeNull();
  controller.start(pdFixed1);
  expect(workers).toHaveLength(1);
  const pdResult = runInBrowser(pdFixed1);
  workers[0]!.deliver({ result: pdResult });

  const pdFixedGoalsEdited = buildFor(
    pdPlan,
    { ...baseLoad, first: 5, next: 1, percentile: "P50", budget: 3, qps: 12, reserve: 40 },
    "burst",
    { payloadGiBps: 6, overheadMs: 1 },
  );
  expect(pdFixedGoalsEdited).toBe(pdFixed1);
  expect(workers).toHaveLength(1);
  const pdOut = controller.view(pdFixedGoalsEdited).output as Extract<ReplayOutput, { mode: "pd" }>;
  expect(pdOut.profile.timings).toBe(pdResult.profile.timings);
  const poolHtml = renderToStaticMarkup(
    createElement(PoolReplay, {
      data: pdOut,
      w: { ...baseLoad, budget: 3, qps: 12, reserve: 40 },
      s: pdPlan,
      change: () => {},
    }),
  );
  expect(poolHtml).toContain("试算 2P + 1D");
  expect(poolHtml).toContain("按当前目标需至少");

  // 3. Assumed-link P/D: first/next/percentile/budget keep reference; qps and reserve each invalidate:
  const pdAssumed1 = buildFor(pdPlan, baseLoad, "burst");
  const pdAssumedBudgetOnly = buildFor(
    pdPlan,
    { ...baseLoad, first: 100, next: 10, percentile: "P50", budget: 5 },
    "burst",
  );
  expect(pdAssumedBudgetOnly).toBe(pdAssumed1);
  const pdAssumedQpsChanged = buildFor(pdPlan, { ...baseLoad, qps: baseLoad.qps + 1 }, "burst");
  expect(pdAssumedQpsChanged).not.toBe(pdAssumed1);
  const pdAssumedReserveChanged = buildFor(
    pdPlan,
    { ...baseLoad, qps: baseLoad.qps + 1, reserve: baseLoad.reserve + 5 },
    "burst",
  );
  expect(pdAssumedReserveChanged).not.toBe(pdAssumedQpsChanged);

  // 4. Paced arrival ("target") on mixed: reserve keeps reference, qps invalidates; cancelled in-flight Worker late reply is ignored:
  const target1 = buildFor(s, baseLoad, "target");
  const targetReserveOnly = buildFor(s, { ...baseLoad, reserve: 45, budget: 6, first: 900 }, "target");
  expect(targetReserveOnly).toBe(target1);

  controller.start(target1);
  expect(workers).toHaveLength(1);
  const inFlightWorker = workers[0]!;
  const targetQpsChanged = buildFor(s, { ...baseLoad, qps: baseLoad.qps + 2 }, "target");
  expect(targetQpsChanged).not.toBe(target1);
  controller.sync(targetQpsChanged);
  expect(inFlightWorker.terminated).toBe(true);
  // Late reply from the cancelled Worker must be ignored:
  inFlightWorker.deliver({ result: mixedResult });
  expect(controller.view(targetQpsChanged).output).toBeNull();
  expect(controller.view(target1).output).toBeNull();

  // 5. [P3-B3] Switching A -> B -> A (same object reference A) after progress arrives clears cancelled running/progress state:
  controller.start(target1);
  expect(workers).toHaveLength(2);
  const workerA = workers[1]!;
  workerA.deliverProgress({ done: 1, total: 8 });
  expect(controller.view(target1).running).toBe(true);
  expect(controller.view(target1).progress).toEqual({ done: 1, total: 8 });
  controller.cancelFor(target1);
  expect(workerA.terminated).toBe(true);
  expect(controller.view(target1).running).toBe(false);
  expect(controller.view(target1).progress).toBeUndefined();

  controller.start(target1);
  expect(workers).toHaveLength(3);
  workers[2]!.deliverProgress({ done: 2, total: 8 });
  controller.sync(targetQpsChanged);
  expect(workers[2]!.terminated).toBe(true);
  expect(controller.view(target1).running).toBe(false);
  expect(controller.view(target1).progress).toBeUndefined();
  controller.dispose();
});

class MiniNode {
  nodeType: number;
  ownerDocument: MiniDoc;
  tagName = "";
  nodeName = "";
  namespaceURI = "http://www.w3.org/1999/xhtml";
  childNodes: MiniNode[] = [];
  parentNode: MiniNode | null = null;
  attributes: Record<string, string> = {};
  style: Record<string, unknown> = {
    setProperty(k: string, v: string) {
      this[k] = v;
    },
    removeProperty(k: string) {
      delete this[k];
    },
  };
  _text = "";
  value = "";
  checked = false;
  selected = false;
  defaultSelected = false;
  get options(): MiniNode[] {
    return this.findAll((c) => c.tagName === "OPTION");
  }
  constructor(nodeType: number, doc: MiniDoc) {
    this.nodeType = nodeType;
    this.ownerDocument = doc;
  }
  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }
  get nodeValue() {
    return this._text;
  }
  set nodeValue(v: string) {
    this._text = String(v);
  }
  appendChild(c: MiniNode) {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.childNodes.push(c);
    return c;
  }
  removeChild(c: MiniNode) {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) {
      this.childNodes.splice(i, 1);
      c.parentNode = null;
    }
    return c;
  }
  insertBefore(c: MiniNode, ref: MiniNode | null) {
    if (!ref) return this.appendChild(c);
    if (c.parentNode) c.parentNode.removeChild(c);
    const i = this.childNodes.indexOf(ref);
    c.parentNode = this;
    this.childNodes.splice(i >= 0 ? i : this.childNodes.length, 0, c);
    return c;
  }
  setAttribute(k: string, v: unknown) {
    this.attributes[k] = String(v);
  }
  setAttributeNS(_ns: string | null, k: string, v: unknown) {
    this.attributes[k] = String(v);
  }
  removeAttribute(k: string) {
    delete this.attributes[k];
  }
  addEventListener() {}
  removeEventListener() {}
  get textContent(): string {
    return this.nodeType === 3 ? this._text : this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v: string) {
    if (this.nodeType === 3) this._text = String(v);
    else {
      this.childNodes = [];
      if (v) this.appendChild(this.ownerDocument.createTextNode(String(v)));
    }
  }
  findAll(pred: (n: MiniNode) => boolean, out: MiniNode[] = []): MiniNode[] {
    if (pred(this)) out.push(this);
    for (const c of this.childNodes) c.findAll(pred, out);
    return out;
  }
}

class MiniDoc extends MiniNode {
  defaultView = globalThis;
  documentElement: MiniNode;
  body: MiniNode;
  activeElement: MiniNode;
  constructor() {
    super(9, null as unknown as MiniDoc);
    this.ownerDocument = this;
    this.documentElement = new MiniNode(1, this);
    this.body = new MiniNode(1, this);
    this.activeElement = this.body;
  }
  createElement(tag: string) {
    const e = new MiniNode(1, this);
    e.tagName = tag.toUpperCase();
    e.nodeName = e.tagName;
    return e;
  }
  createElementNS(ns: string, tag: string) {
    const e = this.createElement(tag);
    e.namespaceURI = ns;
    return e;
  }
  createTextNode(v: string) {
    const t = new MiniNode(3, this);
    t._text = String(v);
    return t;
  }
  createComment() {
    return new MiniNode(8, this);
  }
}

it("keeps ImportedBench -> ReplayPanel mounted with 0 new Workers and identical Float64Array across all 6 ScoreCriteria edits for matched & diagnostic reports, while revoking on deployment/workload mutations", async () => {
  const { tag } = await benchmarkCommand({ m, s, w: baseLoad });
  const matchedBench = readMeasurement(
    JSON.stringify({
      infra_plan: tag,
      infra_cards: "1",
      num_prompts: 2,
      completed: 2,
      failed: 0,
      max_concurrency: 2,
      request_rate: "inf",
      duration: 1,
      input_lens: [128, 128],
      output_lens: [4, 4],
      ttfts: [0.1, 0.2],
      latencies: [0.7, 0.8],
      start_times: [13, 13.1],
      total_input_tokens: 256,
      total_output_tokens: 8,
      output_throughput: 8,
    }),
  );
  const g = globalThis as Record<string, unknown>;
  const prev = {
    document: g.document,
    window: g.window,
    HTMLIFrameElement: g.HTMLIFrameElement,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    Worker: g.Worker,
  };
  const workers: FakeWorker[] = [];
  const doc = new MiniDoc();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.HTMLIFrameElement = class {};
  g.document = doc;
  g.window = globalThis;
  g.Worker = class extends FakeWorker {
    constructor() {
      super();
      workers.push(this);
    }
  };
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const renderBenchTree = (plan: typeof s, load: Workload, report = matchedBench) => {
    const cfg = { m, s: plan, w: load };
    const out = solve(m, plan, load.isolated);
    const result = requirements(m, plan, load, out)!;
    act(() => {
      root.render(
        createElement(
          TrafficProvider,
          null,
          createElement(ImportedBench, {
            props: { ...cfg, out, result, change: () => {} },
            config: cfg,
            report,
            set: () => {},
          }),
        ),
      );
    });
  };
  const clickButton = (text: string) => {
    const btn = container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes(text))[0];
    if (!btn) throw Error(`button not found: ${text}`);
    const key = Object.keys(btn).find((k) => k.startsWith("__reactProps$"))!;
    const props = (btn as unknown as Record<string, { onClick?: () => void }>)[key]!;
    act(() => {
      props.onClick?.();
    });
  };
  try {
    for (const kind of ["matched", "diagnostic"] as const) {
      const startLoad: Workload = kind === "matched" ? baseLoad : { ...baseLoad, output: 8 };
      const expectedWorkers = 1;
      renderBenchTree(s, startLoad);
      clickButton("回放实测请求");
      expect(workers).toHaveLength(expectedWorkers);
      const worker = workers.at(-1)!;
      const delivered = runInBrowser(worker.posted as Parameters<typeof runInBrowser>[0]);
      const origTimings = delivered.timings;
      const origSnapshot = Array.from(origTimings);
      act(() => {
        worker.deliver({ result: delivered });
      });
      const findRegion = (label: string) => container.findAll((n) => n.attributes["aria-label"] === label)[0];
      const replayRegion = findRegion("回放设置");
      const simRegion = findRegion("模拟结果");
      expect(replayRegion).toBeDefined();
      expect(simRegion).toBeDefined();
      if (kind === "matched") expect(container.textContent).toContain("输出偏差按总吞吐对照");
      else expect(container.textContent).not.toContain("输出偏差按总吞吐对照");

      const edits: Partial<Workload>[] = [
        { first: 0.01 },
        { next: 0.01 },
        { percentile: "P50" },
        { budget: 1 },
        { qps: 500 },
        { reserve: 50 },
      ];
      let cur = startLoad;
      for (const patch of edits) {
        cur = { ...cur, ...patch };
        renderBenchTree(s, cur);
        expect(workers).toHaveLength(expectedWorkers);
        expect(findRegion("回放设置")).toBe(replayRegion);
        expect(findRegion("模拟结果")).toBe(simRegion);
      }
      expect(container.textContent).toContain("时延超限");
      expect(container.textContent).toContain("P50 TTFT");
      expect(delivered.timings).toBe(origTimings);
      expect(Array.from(delivered.timings)).toEqual(origSnapshot);
    }

    // Revocation check 1: physical workload edit invalidates cached replay output immediately:
    renderBenchTree(s, { ...baseLoad, output: 16 });
    expect(container.findAll((n) => n.attributes["aria-label"] === "模拟结果")).toHaveLength(0);
    expect(container.textContent).toContain("回放实测请求");

    // Revocation check 2: deployment mutation with conflicting digest revokes replay capability & unmounts ReplayPanel:
    renderBenchTree({ ...s, tpSize: 2 }, baseLoad);
    expect(container.textContent).toContain("部署摘要与当前方案冲突");
    expect(container.findAll((n) => n.attributes["aria-label"] === "模拟结果")).toHaveLength(0);
    expect(container.textContent).not.toContain("回放实测请求");
  } finally {
    act(() => {
      root.unmount();
    });
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  }
});

it("keeps CandidateReplayPanel report mounted with 0 extra Workers and identical Float64Arrays across all 6 ScoreCriteria edits while updating pass/fail/budget verdicts live", () => {
  const isolatedLoad: Workload = {
    ...baseLoad,
    isolated: true,
    budget: 3,
    first: 5000,
    next: 200,
    qps: 0.1,
    reserve: 10,
  };
  const isoRows = runSearch({
    m,
    s,
    w: isolatedLoad,
    concurrent: isolatedLoad.concurrency,
    mode: "single",
    morePrecisions: false,
    schedulerMode: "fixed",
  }).rows;
  const row1 = isoRows.find((r) => r.nodes === 1)!;
  const row2 = isoRows.find((r) => r.nodes === 2) ?? {
    ...row1,
    id: "iso-2node",
    label: `${row1.label} × 2`,
    nodes: 2,
    cards: row1.cards * 2,
    next: { ...row1.next, instanceCount: 2 },
  };
  const candidateRows = [row1, row2];

  const g = globalThis as Record<string, unknown>;
  const prev = {
    document: g.document,
    window: g.window,
    HTMLIFrameElement: g.HTMLIFrameElement,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    Worker: g.Worker,
  };
  const workers: FakeWorker[] = [];
  const doc = new MiniDoc();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.HTMLIFrameElement = class {};
  g.document = doc;
  g.window = globalThis;
  g.Worker = class extends FakeWorker {
    constructor() {
      super();
      workers.push(this);
    }
  };
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const renderPanel = (load: Workload) => {
    act(() => {
      root.render(
        createElement(
          TrafficProvider,
          null,
          createElement(
            CandidateReplayPanel,
            {
              m,
              s,
              w: load,
              rows: candidateRows,
              schedulerMode: "fixed",
              index: 1,
              pick: () => {},
            },
            createElement("div", null, "静态视图"),
          ),
        ),
      );
    });
  };
  try {
    renderPanel(isolatedLoad);
    const replayBtn = container.findAll(
      (n) => n.tagName === "BUTTON" && n.textContent.includes("同负载回放"),
    )[0]!;
    const key = Object.keys(replayBtn).find((k) => k.startsWith("__reactProps$"))!;
    act(() => {
      (replayBtn as unknown as Record<string, { onClick?: () => void }>)[key]!.onClick?.();
    });
    expect(workers).toHaveLength(1);
    const posted = workers[0]!.posted as Extract<WorkerInput, { candidates: unknown }>;
    expect(posted.candidates.configuration.w).toEqual({
      input: isolatedLoad.input,
      output: isolatedLoad.output,
      concurrency: isolatedLoad.concurrency,
      isolated: true,
    });
    const delivered = replayCandidates(posted.candidates);
    const origBuffers = [delivered.current, ...delivered.rows].map((x) => x.values[0]!.profile.timings);
    const origCopies = origBuffers.map((b) => Array.from(b));
    act(() => {
      workers[0]!.deliver({ result: delivered });
    });
    const reportSection = container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")[0];
    expect(reportSection).toBeDefined();
    expect(container.textContent).toContain("通过");
    expect(container.textContent).not.toContain("超预算");

    // Sequentially edit ALL 6 ScoreCriteria fields -> 6/6 keep reportSection mounted & 0 extra Workers:
    const steps: Array<[Partial<Workload>, (text: string) => void]> = [
      [{ first: 0.01 }, (t) => expect(t).toContain("时延超限")],
      [{ first: 5000, next: 0.01 }, (t) => expect(t).toContain("时延超限")],
      [{ next: 200, percentile: "P50" }, (t) => expect(t).toContain("P50")],
      [{ qps: 10000 }, (t) => expect(t).toContain("吞吐不足")],
      [{ qps: 0.1, reserve: 85 }, (t) => expect(t).toContain("达标 QPS")],
      [{ reserve: 10, budget: 1 }, (t) => expect(t).toContain("超预算")],
    ];
    let cur = isolatedLoad;
    for (const [patch, check] of steps) {
      cur = { ...cur, ...patch };
      renderPanel(cur);
      expect(workers).toHaveLength(1);
      expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")[0]).toBe(
        reportSection,
      );
      check(container.textContent);
    }
    const afterBuffers = [delivered.current, ...delivered.rows].map((x) => x.values[0]!.profile.timings);
    afterBuffers.forEach((buf, idx) => {
      expect(buf).toBe(origBuffers[idx]);
      expect(Array.from(buf)).toEqual(origCopies[idx]);
    });

    // Physical edit immediately revokes the cached report:
    renderPanel({ ...cur, input: cur.input * 2 });
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(0);
    expect(container.textContent).toContain("静态视图");

    // initialReport bound to target arrival (0.1 QPS -> 50 QPS) or physical mutation must revoke instead of passing stale timings:
    const lowQpsLoad: Workload = { ...baseLoad, first: 50, next: 50, qps: 0.1 };
    const singleRow = [row1];
    const initialTarget = replayCandidates({
      configuration: { m, s, w: lowQpsLoad },
      rows: singleRow,
      arrival: "target",
      requests: 16,
    });
    const renderInitial = (load: Workload, rep = initialTarget, r = singleRow) => {
      act(() => {
        root.render(
          createElement(
            TrafficProvider,
            null,
            createElement(
              CandidateReplayPanel,
              {
                key: "init-target",
                m,
                s,
                w: load,
                rows: r,
                index: 0,
                pick: () => {},
                initialReport: rep,
              },
              createElement("div", null, "静态视图"),
            ),
          ),
        );
      });
    };
    renderInitial(lowQpsLoad);
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(1);
    renderInitial({ ...lowQpsLoad, reserve: 40, budget: 3 });
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(1);
    renderInitial({ ...lowQpsLoad, qps: 50 });
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(0);
    expect(container.textContent).toContain("静态视图");
    renderInitial(lowQpsLoad);
    renderInitial({ ...lowQpsLoad, input: 256 });
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(0);

    // [P2-C7-R2b] TP4 initialReport passed to TP1 rows (or mixed initialReport passed to P/D) must be rejected immediately:
    const allColoc = runSearch({
      m,
      s,
      w: { ...baseLoad, budget: 3 },
      concurrent: baseLoad.concurrency,
      mode: "all",
      morePrecisions: false,
    }).rows;
    const tp1Candidate = allColoc.find((r) => !r.next.split && r.next.tpSize === 1)!;
    const tp4Candidate = allColoc.find((r) => !r.next.split && r.next.tpSize === 4)!;
    const pdCandidate = allColoc.find((r) => r.next.split)!;
    const tightTtftLoad: Workload = { ...baseLoad, first: 15, next: 50, qps: 1 };
    const tp4Initial = replayCandidates({
      configuration: { m, s, w: tightTtftLoad },
      rows: [tp4Candidate],
    });
    act(() => {
      root.render(
        createElement(
          TrafficProvider,
          null,
          createElement(
            CandidateReplayPanel,
            {
              key: "mismatch-tp4-on-tp1",
              m,
              s,
              w: tightTtftLoad,
              rows: [tp1Candidate],
              index: 0,
              pick: () => {},
              initialReport: tp4Initial,
            },
            createElement("div", null, "静态视图"),
          ),
        ),
      );
    });
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(0);
    expect(container.textContent).toContain("静态视图");

    act(() => {
      root.render(
        createElement(
          TrafficProvider,
          null,
          createElement(
            CandidateReplayPanel,
            {
              key: "mismatch-mixed-on-pd",
              m,
              s: pdPlan,
              w: tightTtftLoad,
              rows: [pdCandidate],
              index: 0,
              pick: () => {},
              initialReport: tp4Initial,
            },
            createElement("div", null, "静态视图"),
          ),
        ),
      );
    });
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(0);
    expect(container.textContent).toContain("静态视图");

    // [P2-C7-R2b] Mismatched target+4GiB/s or trace initialReport must NOT pollute arrival/rate state or subsequent Worker request:
    const wrongPdTargetReport = replayCandidates({
      configuration: { m, s: pdPlan, w: tightTtftLoad },
      rows: [tp4Candidate],
      arrival: "target",
      payloadGiBps: 4,
      requests: 4,
    });
    const wrongTraceReport = replayCandidates({
      configuration: { m, s: pdPlan, w: tightTtftLoad },
      rows: [tp4Candidate],
      jobs: [{ input: 128, output: 4, arrivalMs: 0 }],
      payloadGiBps: 4,
    });
    const clickReplayAndCapture = (keyName: string, initRep?: typeof wrongPdTargetReport) => {
      const before = workers.length;
      act(() => {
        root.render(
          createElement(
            TrafficProvider,
            null,
            createElement(
              CandidateReplayPanel,
              {
                key: keyName,
                m,
                s: pdPlan,
                w: tightTtftLoad,
                rows: [pdCandidate],
                index: 0,
                pick: () => {},
                ...(initRep ? { initialReport: initRep } : {}),
              },
              createElement("div", null, "静态视图"),
            ),
          ),
        );
      });
      const btn = container.findAll(
        (n) => n.tagName === "BUTTON" && n.textContent.includes("同负载回放"),
      )[0]!;
      expect(btn.attributes.disabled).toBeUndefined();
      const propsKey = Object.keys(btn).find((k) => k.startsWith("__reactProps$"))!;
      act(() => {
        (btn as unknown as Record<string, { onClick?: () => void }>)[propsKey]!.onClick?.();
      });
      expect(workers).toHaveLength(before + 1);
      return workers.at(-1)!.posted;
    };
    const cleanWorkerPayload = clickReplayAndCapture("clean-pd-default");
    const withWrongTargetPayload = clickReplayAndCapture("polluted-pd-target", wrongPdTargetReport);
    const withWrongTracePayload = clickReplayAndCapture("polluted-pd-trace", wrongTraceReport);
    expect(withWrongTargetPayload).toEqual(cleanWorkerPayload);
    expect(withWrongTracePayload).toEqual(cleanWorkerPayload);

    // [P3-C10] Re-rendering a mounted CandidateReplayPanel with key-reordered m.source preserves both initialReport and Worker results:
    const reorderedModel = {
      ...m,
      source: Object.fromEntries(Object.entries(m.source).reverse()) as typeof m.source,
    };
    const validTp1Initial = replayCandidates({
      configuration: { m, s, w: tightTtftLoad },
      rows: [tp1Candidate],
    });
    const stableTp1Rows = [tp1Candidate];
    const renderReorderInitial = (modelArg: typeof m) => {
      act(() => {
        root.render(
          createElement(
            TrafficProvider,
            null,
            createElement(
              CandidateReplayPanel,
              {
                key: "mounted-reorder-initial",
                m: modelArg,
                s,
                w: tightTtftLoad,
                rows: stableTp1Rows,
                index: 0,
                pick: () => {},
                initialReport: validTp1Initial,
              },
              createElement("div", null, "静态视图"),
            ),
          ),
        );
      });
    };
    renderReorderInitial(m);
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(1);
    renderReorderInitial(reorderedModel);
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(1);

    const renderReorderWorker = (modelArg: typeof m) => {
      act(() => {
        root.render(
          createElement(
            TrafficProvider,
            null,
            createElement(
              CandidateReplayPanel,
              {
                key: "mounted-reorder-worker",
                m: modelArg,
                s,
                w: tightTtftLoad,
                rows: stableTp1Rows,
                index: 0,
                pick: () => {},
              },
              createElement("div", null, "静态视图"),
            ),
          ),
        );
      });
    };
    const workersBeforeReorder = workers.length;
    renderReorderWorker(m);
    const runBtn = container.findAll(
      (n) => n.tagName === "BUTTON" && n.textContent.includes("同负载回放"),
    )[0]!;
    const runPropsKey = Object.keys(runBtn).find((k) => k.startsWith("__reactProps$"))!;
    act(() => {
      (runBtn as unknown as Record<string, { onClick?: () => void }>)[runPropsKey]!.onClick?.();
    });
    expect(workers).toHaveLength(workersBeforeReorder + 1);
    const activeWorker = workers.at(-1)!;
    const workerReport = replayCandidates(
      (activeWorker.posted as Extract<WorkerInput, { candidates: unknown }>).candidates,
    );
    act(() => {
      activeWorker.deliver({ result: workerReport });
    });
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(1);
    renderReorderWorker(reorderedModel);
    expect(workers).toHaveLength(workersBeforeReorder + 1);
    expect(container.findAll((n) => n.attributes["aria-label"] === "候选同负载回放")).toHaveLength(1);
  } finally {
    act(() => {
      root.unmount();
    });
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  }
});
