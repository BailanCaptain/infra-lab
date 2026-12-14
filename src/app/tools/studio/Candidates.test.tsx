import { act, createElement, isValidElement, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../../sim/modelspec/catalog";
import { pack, unpack } from "./archive";
import Board from "./Board";
import Candidates, { CandidateReport, createCandidatesController, searchBasisKey } from "./Candidates";
import type { DetailProps } from "./Details";
import { hardwareDeployment } from "./hardware";
import { importConfig } from "./importModel";
import { deploymentDigest, readMeasurement, reconcileSync } from "./measurement";
import { defaultLoad } from "./performance";
import { changePlan, solve, starter } from "./plan";
import { planParams, readModel } from "./route";
import { runSearch, type SearchInput, type SearchResult } from "./search";
import type { StudioWorkerRequest, StudioWorkerResponse } from "./studioWorkerProtocol";
import { Topology } from "./Topology";
import { TrafficProvider } from "./TrafficProvider";

function report(model: string, mode: SearchInput["mode"], budget: number) {
  const m = getCatalogModel(model)!;
  const s = starter(m);
  const w = { ...defaultLoad, budget, input: 4096, output: 128 };
  const current = { m, s, w, out: solve(m, s) };
  const result = runSearch({ m, s, w, mode, morePrecisions: false, concurrent: 4 });
  const html = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={current}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={0}
        result={result}
      />
    </TrafficProvider>,
  );
  return { html, result };
}
for (const mode of ["single", "pd"] as const) {
  it("shows verified integer capacity, KV blocks and seven stages for " + mode, () => {
    const { html, result } = report("qwen3-8b", mode, 3);
    expect(result.count).toBeGreaterThan(0);
    const row = result.rows[0]!;
    expect(Number.isInteger(row.capacity)).toBe(true);
    expect(html.match(/冷启动显存 · 每 Rank 七阶段明细/g)).toHaveLength(mode === "single" ? 1 : 2);
    expect(html.match(/可用 KV 块 /g)).toHaveLength(mode === "single" ? 1 : 2);
    expect(html).toContain("查看未校准的时延估算");
    expect(html).toContain("双池看 Decode 的常驻容量");
    expect(html).toContain("最小驻留副本数");
    expect(html).not.toContain("推荐副本数");
    expect(html).toContain("用作对比基准");
  });
}
it("reports infeasibility and reasons when a double pool cannot occupy one dedicated host", () => {
  const { html, result } = report("qwen3-8b", "pd", 1);
  expect(result.rows).toHaveLength(0);
  expect(html).toContain("没有满足资源和并发约束");
  expect(html).toContain("主要淘汰原因");
  expect(html).toContain("至少需要两台机器");
  expect(html).not.toContain("应用到工作台");
});

it("surfaces accompanying scheduler changes in joint mode and preserves fixed-scheduler mode in UI", () => {
  const m = getCatalogModel("qwen3-8b")!;
  const s = changePlan(starter(m), {
    maxNumSeqs: 64,
    maxNumBatchedTokens: 4096,
  });
  const w = { ...defaultLoad, budget: 3, input: 8192, output: 256 };
  const current = { m, s, w, out: solve(m, s) };

  const formHtml = renderToStaticMarkup(
    <TrafficProvider>
      <Candidates current={current} apply={() => {}} compare={() => {}} />
    </TrafficProvider>,
  );
  expect(formHtml).toContain("调度参数策略");
  expect(formHtml).toContain("允许联合优化");
  expect(formHtml).toContain("固定调度参数");

  const joint = runSearch({ m, s, w, mode: "all", morePrecisions: false, concurrent: 4 });
  const pdIndex = joint.rows.findIndex((r) => r.next.split);
  const jointHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={current}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={pdIndex >= 0 ? pdIndex : 0}
        result={joint}
      />
    </TrafficProvider>,
  );
  expect(jointHtml).toContain("伴随调度改动");
  expect(jointHtml).toContain("最大序列数 64 → 256");
  expect(jointHtml).toContain("Prefill 长度上限");

  const fixed = runSearch({
    m,
    s: { ...s, maxModelLen: 16384 },
    w,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const fixedHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{ m, s: { ...s, maxModelLen: 16384 }, w, out: solve(m, { ...s, maxModelLen: 16384 }) }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={0}
        result={fixed}
      />
    </TrafficProvider>,
  );
  expect(fixedHtml).toContain("已固定当前调度参数");
  expect(fixedHtml).toContain("独立池");
  expect(fixedHtml).toContain("初筛淘汰");
  expect(fixedHtml).toContain("进入复核");
  expect(fixedHtml).toContain("复核时淘汰");
  expect(fixedHtml).toContain("去重");
  expect(fixedHtml).not.toContain("伴随调度改动");

  // Asymmetric fixed P/D search with deduplicated > 0 must visibly close all counts in the status banner.
  const asym = changePlan(starter(m), {
    split: true,
    inflight: 1536,
    maxModelLen: 12288,
    maxNumBatchedTokens: 4096,
    maxNumSeqs: 40,
    decode: {
      ...starter(m).decode,
      maxModelLen: 20480,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 80,
      cudagraphMode: "FULL_DECODE_ONLY",
    },
  });
  const asymLoad = { ...defaultLoad, budget: 3, input: 1024, output: 256 };
  const asymFixed = runSearch({
    m,
    s: asym,
    w: asymLoad,
    mode: "all",
    morePrecisions: false,
    concurrent: 8,
    schedulerMode: "fixed",
  });
  expect(asymFixed.deduplicated).toBeGreaterThan(0);
  const enteredReview = asymFixed.tested - asymFixed.solverEliminated;
  expect(enteredReview).toBe(asymFixed.rejected + asymFixed.deduplicated + asymFixed.count);
  const asymHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{ m, s: asym, w: asymLoad, out: solve(m, asym) }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={8}
        index={0}
        result={asymFixed}
      />
    </TrafficProvider>,
  );
  expect(asymHtml).toContain(`${asymFixed.count} 种候选拓扑`);
  expect(asymHtml).toContain(`共检查 ${asymFixed.tested} 个配置`);
  expect(asymHtml).toContain(`初筛淘汰 ${asymFixed.solverEliminated} 个`);
  expect(asymHtml).toContain(`进入复核 ${enteredReview} 个`);
  expect(asymHtml).toContain(`复核时淘汰 ${asymFixed.rejected} 个`);
  expect(asymHtml).toContain(`去重合并 ${asymFixed.deduplicated} 个`);
  expect(asymHtml).toContain(`保留 ${asymFixed.count} 个`);
  expect(asymHtml).toContain(`独立池评估 ${asymFixed.poolEvaluated} 次`);
});

function collectButtons(node: ReactNode, out: Array<{ props: Record<string, unknown> }> = []) {
  if (Array.isArray(node)) {
    for (const child of node) collectButtons(child, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  const props = node.props as Record<string, unknown>;
  if (node.type === "button") out.push({ props });
  collectButtons(props.children as ReactNode, out);
  return out;
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children);
  return "";
}

it("executes interactive mode-switch, worker search, candidate selection, compare, and apply with exact fixed scheduler parameters", () => {
  const m = getCatalogModel("qwen3-8b")!;
  const s = changePlan(starter(m), {
    split: true,
    inflight: 1536,
    maxModelLen: 12288,
    maxNumBatchedTokens: 4096,
    maxNumSeqs: 40,
    cudagraphMode: "PIECEWISE",
    maxCudagraphCaptureSize: 32,
    cudagraphCaptureSizes: [8, 16, 32],
    blockSize: 32,
    decode: {
      ...starter(m).decode,
      maxModelLen: 20480,
      maxNumBatchedTokens: 2048,
      maxNumSeqs: 80,
      cudagraphMode: "FULL_DECODE_ONLY",
      maxCudagraphCaptureSize: 64,
      cudagraphCaptureSizes: [8, 16, 32, 64],
      blockSize: 32,
    },
  });
  const w = { ...defaultLoad, budget: 3, input: 1024, output: 256, concurrency: 4 };
  const current = { m, s, w, out: solve(m, s) };

  const postedInputs: SearchInput[] = [];
  const controller = createCandidatesController(
    () => current,
    () => {},
    () => {
      const fake = {
        onmessage: null as ((ev: { data: StudioWorkerResponse }) => void) | null,
        onerror: null as (() => void) | null,
        onmessageerror: null as (() => void) | null,
        terminated: false,
        terminate() {
          this.terminated = true;
        },
        postMessage(req: StudioWorkerRequest) {
          if (req.kind !== "search") return;
          postedInputs.push(req.payload);
          this.onmessage?.({
            data: { id: req.id, kind: "search", type: "result", ok: true, result: runSearch(req.payload) },
          });
        },
      };
      return fake as unknown as Worker;
    },
  );

  // 1. Run default joint search first.
  controller.search();
  expect(postedInputs).toHaveLength(1);
  expect(postedInputs[0]!.schedulerMode).toBe("joint");
  expect(controller.getState().result?.schedulerMode).toBe("joint");

  // 2. Switch schedulerMode to "fixed" and update target concurrency -> clears stale joint result immediately.
  controller.setSchedulerMode("fixed");
  expect(controller.getState().result).toBeUndefined();
  controller.setCount(12);
  controller.search();
  expect(postedInputs).toHaveLength(2);
  expect(postedInputs[1]).toMatchObject({ schedulerMode: "fixed", concurrent: 12, mode: "all" });

  const fixedResult = controller.getState().result!;
  expect(fixedResult.schedulerMode).toBe("fixed");
  expect(fixedResult.rows.length).toBeGreaterThan(1);

  // 3. Render CandidateReport, click second candidate row button via real JSX onClick, then click compare & apply buttons.
  const appliedPayloads: Array<Parameters<DetailProps["apply"]>> = [];
  const comparedSnapshots: Array<Parameters<DetailProps["compare"]>[0]> = [];
  const renderCaptured = (idx: number) => {
    let captured: ReactNode = null;
    function Probe() {
      const tree = CandidateReport({
        current,
        result: fixedResult,
        count: controller.getState().count,
        index: idx,
        pick: (n) => controller.pick(n),
        apply: (am, as, aw) => {
          appliedPayloads.push([am, as, aw]);
        },
        compare: (snap) => {
          comparedSnapshots.push(snap);
        },
      });
      captured = tree;
      return tree;
    }
    const html = renderToStaticMarkup(
      <TrafficProvider>
        <Probe />
      </TrafficProvider>,
    );
    return { html, buttons: collectButtons(captured) };
  };

  const firstRender = renderCaptured(controller.getState().index);
  const rowButtons = firstRender.buttons.filter((b) => typeof b.props["aria-pressed"] === "boolean");
  expect(rowButtons.length).toBe(fixedResult.rows.length);
  (rowButtons[1]!.props.onClick as () => void)();
  expect(controller.getState().index).toBe(1);

  const secondRender = renderCaptured(controller.getState().index);
  const compareBtn = secondRender.buttons.find((b) =>
    textOf(b.props.children as ReactNode).includes("用作对比基准"),
  )!;
  const applyBtn = secondRender.buttons.find((b) =>
    textOf(b.props.children as ReactNode).includes("应用到工作台"),
  )!;
  (compareBtn.props.onClick as () => void)();
  (applyBtn.props.onClick as () => void)();

  const targetRow = fixedResult.rows[1]!;
  const applied = appliedPayloads[0]!;
  const compared = comparedSnapshots[0]!;
  expect(applied).toBeDefined();
  expect(applied[0].id).toBe(m.id);
  expect(applied[1]).toEqual(targetRow.next);
  expect(applied[1].inflight).toBe(1536);
  expect(applied[1].maxNumSeqs).toBe(40);
  expect(applied[1].decode.maxNumSeqs).toBe(80);
  expect(applied[1].cudagraphCaptureSizes).toEqual([8, 16, 32]);
  expect(applied[1].decode.cudagraphCaptureSizes).toEqual([8, 16, 32, 64]);
  expect(applied[2]?.concurrency).toBe(12);
  expect(compared.s).toEqual(targetRow.next);
  expect(compared.w.concurrency).toBe(12);
});

it("discloses weight precision changes accurately in fixed-scheduler mode instead of claiming topology-only changes", () => {
  const m = getCatalogModel("qwen3-8b")!;
  const s = changePlan(starter(m), { weightPrecision: "bf16", maxModelLen: 16384 });
  const w = { ...defaultLoad, budget: 3, input: 4096, output: 128 };
  const current = { m, s, w, out: solve(m, s) };
  const fixedMore = runSearch({
    m,
    s,
    w,
    mode: "single",
    morePrecisions: true,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const samePrecIdx = fixedMore.rows.findIndex((r) => r.next.weightPrecision === "bf16");
  const w4Idx = fixedMore.rows.findIndex((r) => r.next.weightPrecision === "w4a8");
  expect(samePrecIdx).toBeGreaterThanOrEqual(0);
  expect(w4Idx).toBeGreaterThanOrEqual(0);
  expect(fixedMore.rows[w4Idx]!.schedulerChanges).toEqual([]);

  const sameHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={current}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={samePrecIdx}
        result={fixedMore}
      />
    </TrafficProvider>,
  );
  expect(sameHtml).toContain("已固定当前调度参数，仅比较拓扑、并行度与副本数变化。");

  const w4Html = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={current}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={w4Idx}
        result={fixedMore}
      />
    </TrafficProvider>,
  );
  expect(w4Html).toContain("已固定当前调度参数，比较权重精度（BF16 → W4A8）及拓扑、并行度与副本数变化。");
  expect(w4Html).not.toContain("仅比较拓扑、并行度与副本数变化。");
});

class DomNode {
  tagName = "";
  nodeName = "";
  namespaceURI = "http://www.w3.org/1999/xhtml";
  childNodes: DomNode[] = [];
  parentNode: DomNode | null = null;
  attributes: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty() {}, removeProperty() {} };
  _text = "";
  value = "";
  checked = false;
  selected = false;
  defaultSelected = false;
  get options(): DomNode[] {
    return this.findAll((c) => c.tagName === "OPTION");
  }
  constructor(
    public nodeType: number,
    public ownerDocument: DomDoc,
  ) {}
  get firstChild(): DomNode | null {
    return this.childNodes[0] ?? null;
  }
  get nodeValue() {
    return this._text;
  }
  set nodeValue(v: string) {
    this._text = String(v);
  }
  appendChild(c: DomNode) {
    if (c.parentNode) c.parentNode.removeChild(c);
    c.parentNode = this;
    this.childNodes.push(c);
    return c;
  }
  removeChild(c: DomNode) {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) {
      this.childNodes.splice(i, 1);
      c.parentNode = null;
    }
    return c;
  }
  insertBefore(c: DomNode, ref: DomNode | null) {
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
  findAll(pred: (n: DomNode) => boolean, out: DomNode[] = []): DomNode[] {
    if (pred(this)) out.push(this);
    for (const c of this.childNodes) c.findAll(pred, out);
    return out;
  }
}

class DomDoc extends DomNode {
  defaultView = globalThis;
  documentElement: DomNode;
  body: DomNode;
  activeElement: DomNode;
  constructor() {
    super(9, null as unknown as DomDoc);
    this.ownerDocument = this;
    this.documentElement = new DomNode(1, this);
    this.body = new DomNode(1, this);
    this.activeElement = this.body;
  }
  createElement(tag: string) {
    const e = new DomNode(1, this);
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
    const t = new DomNode(3, this);
    t._text = String(v);
    return t;
  }
  createComment() {
    return new DomNode(8, this);
  }
}

it("binds mounted Candidates search tasks and results to search basis snapshot, terminating stale Workers and blocking cross-config apply/compare while preserving pure ScoreCriteria edits", () => {
  const m = getCatalogModel("qwen3-8b")!;
  const s1 = changePlan(starter(m), {
    split: true,
    inflight: 1536,
    maxModelLen: 12288,
    maxNumBatchedTokens: 4096,
    maxNumSeqs: 40,
    decode: { ...starter(m).decode, maxModelLen: 12288, maxNumBatchedTokens: 2048, maxNumSeqs: 80 },
  });
  const w1 = { ...defaultLoad, budget: 3, input: 1024, output: 256, concurrency: 4 };
  const current1 = { m, s: s1, w: w1, out: solve(m, s1) };

  const s2 = changePlan(s1, {
    maxModelLen: 24576,
    decode: { ...s1.decode, maxModelLen: 24576 },
  });
  const w2 = { ...w1, input: 16384, budget: 1 };
  const current2 = { m, s: s2, w: w2, out: solve(m, s2) };

  class FakeSearchWorker {
    onmessage: ((ev: { data: StudioWorkerResponse }) => void) | null = null;
    onerror: (() => void) | null = null;
    onmessageerror: (() => void) | null = null;
    posted: SearchInput | null = null;
    lastReqId = 0;
    terminated = false;
    postMessage(req: StudioWorkerRequest) {
      if (req.kind !== "search") return;
      this.lastReqId = req.id;
      this.posted = req.payload;
    }
    terminate() {
      this.terminated = true;
    }
    deliverResult() {
      if (this.posted) {
        this.onmessage?.({
          data: {
            id: this.lastReqId,
            kind: "search",
            type: "result",
            ok: true,
            result: runSearch(this.posted),
          },
        });
      }
    }
  }

  const g = globalThis as Record<string, unknown>;
  const prev = {
    document: g.document,
    window: g.window,
    HTMLIFrameElement: g.HTMLIFrameElement,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    Worker: g.Worker,
  };
  const workers: FakeSearchWorker[] = [];
  const doc = new DomDoc();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.HTMLIFrameElement = class {};
  g.document = doc;
  g.window = globalThis;
  g.Worker = class extends FakeSearchWorker {
    constructor() {
      super();
      workers.push(this);
    }
  };
  const applied: Array<Parameters<DetailProps["apply"]>> = [];
  const compared: Array<Parameters<DetailProps["compare"]>[0]> = [];
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const reactProps = (n: DomNode) =>
    (n as unknown as Record<string, Record<string, unknown>>)[
      Object.keys(n).find((k) => k.startsWith("__reactProps$"))!
    ]!;
  const render = (cur: DetailProps["current"]) => {
    act(() => {
      root.render(
        createElement(
          TrafficProvider,
          null,
          createElement(Candidates, {
            current: cur,
            apply: (am, as, aw) => applied.push([am, as, aw]),
            compare: (snap) => compared.push(snap),
          }),
        ),
      );
    });
  };
  const submitSearch = () => {
    const form = container.findAll((n) => n.tagName === "FORM")[0]!;
    act(() => {
      (reactProps(form).onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
    });
  };
  try {
    // 1. Start fixed-scheduler P/D search under current1, then update to current2 before Worker finishes.
    render(current1);
    const selects = container.findAll((n) => n.tagName === "SELECT");
    act(() => {
      (reactProps(selects[0]!).onChange as (e: { target: { value: string } }) => void)({
        target: { value: "pd" },
      });
      (reactProps(selects[1]!).onChange as (e: { target: { value: string } }) => void)({
        target: { value: "fixed" },
      });
    });
    submitSearch();
    expect(workers).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(false);
    expect(container.textContent).toContain("正在评估显存");

    render(current2);
    expect(workers[0]!.terminated).toBe(true);
    expect(container.textContent).not.toContain("正在评估显存");
    act(() => {
      workers[0]!.deliverResult();
    });
    expect(container.textContent).not.toContain("应用到工作台");
    expect(container.textContent).not.toContain("种候选拓扑");

    // 2. Finish search under current1, verify pure ScoreCriteria/concurrency edits keep report, then revoke on current2.
    render(current1);
    submitSearch();
    expect(workers).toHaveLength(2);
    act(() => {
      workers[1]!.deliverResult();
    });
    expect(container.textContent).toContain("应用到工作台");

    render({
      ...current1,
      w: { ...w1, first: 500, next: 15, percentile: "P50", qps: 20, reserve: 35, concurrency: 32 },
    });
    expect(container.textContent).toContain("应用到工作台");

    const applyBtn = container.findAll(
      (n) => n.tagName === "BUTTON" && n.textContent.includes("应用到工作台"),
    )[0]!;
    const compareBtn = container.findAll(
      (n) => n.tagName === "BUTTON" && n.textContent.includes("用作对比基准"),
    )[0]!;
    const staleApplyClick = reactProps(applyBtn).onClick as () => void;
    const staleCompareClick = reactProps(compareBtn).onClick as () => void;

    render(current2);
    expect(container.textContent).not.toContain("应用到工作台");
    act(() => {
      staleApplyClick();
      staleCompareClick();
    });
    expect(applied).toHaveLength(0);
    expect(compared).toHaveLength(0);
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

it("discloses indexerKvDtype changes in fixed-scheduler mode on sparse-indexer GLM models", () => {
  const glm = catalog.find((x) => x.id === "glm-5.3" || x.id === "glm-5-3-flash")!;
  const s = changePlan(starter(glm), { indexerKvDtype: "int8" });
  const w = { ...defaultLoad, budget: 8, input: 1024, output: 128 };
  const current = { m: glm, s, w, out: solve(glm, s) };
  const fixedRes = runSearch({
    m: glm,
    s,
    w,
    mode: "single",
    morePrecisions: true,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const idx = fixedRes.rows.findIndex(
    (r) =>
      r.schedulerChanges.length === 0 &&
      r.next.weightPrecision === s.weightPrecision &&
      r.next.kvCacheDtype === s.kvCacheDtype &&
      r.next.indexerKvDtype !== s.indexerKvDtype,
  );
  expect(idx).toBeGreaterThanOrEqual(0);
  const html = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={current}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={idx}
        result={fixedRes}
      />
    </TrafficProvider>,
  );
  expect(html).toContain("索引 KV 精度（INT8 → 默认）");
  expect(html).not.toContain("仅比较拓扑、并行度与副本数变化。");

  // [P3-C11] Asymmetric P/D gpuMemoryUtilization (Prefill 0.9 / Decode 0.6 -> 0.9) in fixed mode must disclose utilization change:
  const qwen = getCatalogModel("qwen3-8b")!;
  const asymUtilPlan = changePlan(starter(qwen), {
    split: true,
    gpuMemoryUtilization: 0.9,
    decode: { ...starter(qwen).decode, gpuMemoryUtilization: 0.6 },
  });
  const asymLoad = { ...defaultLoad, budget: 3, input: 1024, output: 128 };
  const asymCurrent = { m: qwen, s: asymUtilPlan, w: asymLoad, out: solve(qwen, asymUtilPlan) };
  const asymFixedRes = runSearch({
    m: qwen,
    s: asymUtilPlan,
    w: asymLoad,
    mode: "pd",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const utilIdx = asymFixedRes.rows.findIndex(
    (r) =>
      r.schedulerChanges.length === 0 &&
      r.next.split &&
      r.next.decode.gpuMemoryUtilization !== asymUtilPlan.decode.gpuMemoryUtilization,
  );
  expect(utilIdx).toBeGreaterThanOrEqual(0);
  const utilHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={asymCurrent}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={utilIdx}
        result={asymFixedRes}
      />
    </TrafficProvider>,
  );
  expect(utilHtml).toContain("显存利用率（Prefill 0.9 / Decode 0.6 → 0.9）");
  expect(utilHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  // [P3-C11a] P/D NixlConnector -> colocated fixed-scheduler candidate resets connector and must disclose it:
  const nixlPdPlan = changePlan(starter(qwen), {
    split: true,
    connector: "NixlConnector",
    maxModelLen: 16384,
    decode: { ...starter(qwen).decode, maxModelLen: 16384 },
  });
  const nixlSingleFixed = runSearch({
    m: qwen,
    s: nixlPdPlan,
    w: asymLoad,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  expect(nixlSingleFixed.rows.length).toBeGreaterThan(0);
  expect(nixlSingleFixed.rows[0]!.schedulerChanges).toEqual([]);
  const nixlHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{ m: qwen, s: nixlPdPlan, w: asymLoad, out: solve(qwen, nixlPdPlan) }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={0}
        result={nixlSingleFixed}
      />
    </TrafficProvider>,
  );
  expect(nixlHtml).toContain(
    "已固定当前调度参数，比较连接器（NixlConnector → MooncakeConnectorV1）及拓扑、并行度与副本数变化。",
  );
  expect(nixlHtml).not.toContain("投机解码");
  expect(nixlHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  // [P3-C11] Negative assertions: P/D <-> colocated topology toggles with speculation disabled on both must NOT report speculation changes:
  const cleanPdBase = changePlan(starter(qwen), {
    split: true,
    connector: "MooncakeConnectorV1",
    maxModelLen: 16384,
    prefillTokens: 1024,
    decodeContextLen: 1088,
    decode: { ...starter(qwen).decode, maxModelLen: 16384 },
  });
  const pdToSingleRes = runSearch({
    m: qwen,
    s: cleanPdBase,
    w: asymLoad,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const pdToSingleHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{ m: qwen, s: cleanPdBase, w: asymLoad, out: solve(qwen, cleanPdBase) }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={0}
        result={pdToSingleRes}
      />
    </TrafficProvider>,
  );
  expect(pdToSingleHtml).toContain("已固定当前调度参数，仅比较拓扑、并行度与副本数变化。");
  expect(pdToSingleHtml).not.toContain("投机解码");

  const cleanSingleBase = changePlan(starter(qwen), {
    split: false,
    connector: "MooncakeConnectorV1",
    inflight: 1024,
    maxModelLen: 16384,
    prefillTokens: 1024,
    decodeContextLen: 1088,
  });
  const singleToPdRes = runSearch({
    m: qwen,
    s: cleanSingleBase,
    w: asymLoad,
    mode: "pd",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  expect(singleToPdRes.rows[0]!.schedulerChanges).toEqual([]);
  const singleToPdHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{ m: qwen, s: cleanSingleBase, w: asymLoad, out: solve(qwen, cleanSingleBase) }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={0}
        result={singleToPdRes}
      />
    </TrafficProvider>,
  );
  expect(singleToPdHtml).toContain("已固定当前调度参数，仅比较拓扑、并行度与副本数变化。");
  expect(singleToPdHtml).not.toContain("投机解码");

  // [P3-C11b] Speculative decoding parameter change (numSpecTokens: 2 -> 4) must be disclosed even when both are enabled:
  const specBase = changePlan(starter(qwen), { maxModelLen: 16384, numSpecTokens: 2 });
  const specCandidateRow = {
    ...nixlSingleFixed.rows[0]!,
    next: { ...nixlSingleFixed.rows[0]!.next, connector: specBase.connector, numSpecTokens: 4 },
  };
  const specHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{ m: qwen, s: specBase, w: asymLoad, out: solve(qwen, specBase) }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={0}
        result={{ ...nixlSingleFixed, count: 1, rows: [specCandidateRow] }}
      />
    </TrafficProvider>,
  );
  expect(specHtml).toContain("投机解码（2 tokens → 4 tokens）");
  expect(specHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  // [P3-C12] MoE EPLB & redundant experts reset (qwen3-30b-a3b enableEplb: true, numRedundantExperts: 8 -> undefined) must be disclosed:
  const moe30b = getCatalogModel("qwen3-30b-a3b")!;
  const moeEplbPlan = changePlan(starter(moe30b), {
    enableEplb: true,
    numRedundantExperts: 8,
    prefillTokens: 1024,
    decodeContextLen: 1088,
  });
  const moeFixedRes = runSearch({
    m: moe30b,
    s: moeEplbPlan,
    w: asymLoad,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const tp2EpIdx = moeFixedRes.rows.findIndex(
    (r) =>
      r.schedulerChanges.length === 0 &&
      r.next.tpSize === 2 &&
      r.next.enableEp &&
      !r.next.enableEplb &&
      r.next.numRedundantExperts === undefined,
  );
  expect(tp2EpIdx).toBeGreaterThanOrEqual(0);
  const moeEplbHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{ m: moe30b, s: moeEplbPlan, w: asymLoad, out: solve(moe30b, moeEplbPlan) }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={tp2EpIdx}
        result={moeFixedRes}
      />
    </TrafficProvider>,
  );
  expect(moeEplbHtml).toContain("EPLB（开启（冗余 8） → 关闭）");
  expect(moeEplbHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  // Exhaustive fallback proof guard: unknown non-topology deployment property on Plan must never silently claim topology-only comparison:
  const unknownPropBase = Object.assign({}, cleanSingleBase, { experimentalRuntimeKnob: "custom-v1" });
  const unknownPropHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{ m: qwen, s: unknownPropBase, w: asymLoad, out: solve(qwen, cleanSingleBase) }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={0}
        result={pdToSingleRes}
      />
    </TrafficProvider>,
  );
  expect(unknownPropHtml).toContain("experimentalRuntimeKnob");
  expect(unknownPropHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  // [P3-C12a] 3-state enableMlapo: false (mlapo=0 -> missing across mixed, P/D Decode, P/D -> mixed) & allowLongMaxModelLen: true:
  const mlapoMixed = unpack(
    pack({ m: qwen, s: changePlan(cleanSingleBase, { enableMlapo: false }), w: asymLoad }, "mlapo-off"),
  ).s;
  expect(mlapoMixed.enableMlapo).toBe(false);
  const mlapoMixedRes = runSearch({
    m: qwen,
    s: mlapoMixed,
    w: asymLoad,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const renderReport = (basePlan: typeof cleanSingleBase, res: SearchResult) =>
    renderToStaticMarkup(
      <TrafficProvider>
        <CandidateReport
          current={{ m: qwen, s: basePlan, w: asymLoad, out: solve(qwen, cleanSingleBase) }}
          apply={() => {}}
          compare={() => {}}
          pick={() => {}}
          count={4}
          index={0}
          result={res}
        />
      </TrafficProvider>,
    );
  const mlapoMixedHtml = renderReport(mlapoMixed, mlapoMixedRes);
  expect(mlapoMixedHtml).toContain("MLAPO（关闭 → 默认）");
  expect(mlapoMixedHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  const mlapoPdDecode = changePlan(cleanPdBase, {
    decode: { ...cleanPdBase.decode, enableMlapo: false },
  });
  const mlapoPdRes = runSearch({
    m: qwen,
    s: mlapoPdDecode,
    w: asymLoad,
    mode: "pd",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const mlapoPdHtml = renderReport(mlapoPdDecode, mlapoPdRes);
  expect(mlapoPdHtml).toContain("MLAPO（Prefill 默认 / Decode 关闭 → 默认）");
  expect(mlapoPdHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  const mlapoPdToSingleRes = runSearch({
    m: qwen,
    s: mlapoPdDecode,
    w: asymLoad,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const mlapoPdToSingleHtml = renderReport(mlapoPdDecode, mlapoPdToSingleRes);
  expect(mlapoPdToSingleHtml).toContain("MLAPO（Prefill 默认 / Decode 关闭 → 默认）");
  expect(mlapoPdToSingleHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  const allowLongPlan = unpack(
    pack({ m: qwen, s: changePlan(cleanSingleBase, { allowLongMaxModelLen: true }), w: asymLoad }, "long"),
  ).s;
  expect(allowLongPlan.allowLongMaxModelLen).toBe(true);
  const allowLongRes = runSearch({
    m: qwen,
    s: allowLongPlan,
    w: asymLoad,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const allowLongHtml = renderReport(allowLongPlan, allowLongRes);
  expect(allowLongHtml).toContain("超长上下文许可（开启 → 默认）");
  expect(allowLongHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  const autoMaxPlan = unpack(
    pack(
      { m: qwen, s: changePlan(cleanSingleBase, { autoMaxModelLen: "auto" }), w: asymLoad },
      "auto-maxlen",
    ),
  ).s;
  expect(autoMaxPlan.autoMaxModelLen).toBe("auto");
  const autoMaxToPdRes = runSearch({
    m: qwen,
    s: autoMaxPlan,
    w: asymLoad,
    mode: "pd",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  expect(autoMaxToPdRes.rows[0]!.schedulerChanges).toEqual([]);
  const autoMaxToPdHtml = renderReport(autoMaxPlan, autoMaxToPdRes);
  expect(autoMaxToPdHtml).toContain("长度上限模式（auto → 显式数值）");
  expect(autoMaxToPdHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  const cliNameBase = changePlan(cleanSingleBase, { cliModelName: "Qwen/Qwen3-8B-Custom" });
  const cliNameHtml = renderReport(cliNameBase, pdToSingleRes);
  expect(cliNameHtml).toContain("模型命令标识（Qwen/Qwen3-8B-Custom → 默认）");
  expect(cliNameHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  // [P3-C12b] Unknown-field fallback preserves own-key existence, type, and value (including false, null, 0, "", undefined vs absent):
  for (const extraVal of ["custom-v1", true, false, null, 0, "", undefined] as const) {
    const withPrimaryExtra = Object.assign({}, cleanSingleBase, { experimentalRuntimeKnob: extraVal });
    const h1 = renderReport(withPrimaryExtra, pdToSingleRes);
    expect(h1).toContain("experimentalRuntimeKnob（配置变更）");
    expect(h1).not.toContain("仅比较拓扑、并行度与副本数变化。");

    const withDecodeExtra = {
      ...cleanPdBase,
      decode: Object.assign({}, cleanPdBase.decode, { experimentalRuntimeKnob: extraVal }),
    };
    const h2 = renderReport(withDecodeExtra, singleToPdRes);
    expect(h2).toContain("experimentalRuntimeKnob（配置变更）");
    expect(h2).not.toContain("仅比较拓扑、并行度与副本数变化。");

    const h3 = renderReport(withDecodeExtra, pdToSingleRes);
    expect(h3).toContain("experimentalRuntimeKnob（配置变更）");
    expect(h3).not.toContain("仅比较拓扑、并行度与副本数变化。");
  }

  // Nested object key-order-only difference on an unknown field must NOT produce a false-positive disclosure:
  const sameExtraBase = Object.assign({}, cleanSingleBase, {
    experimentalRuntimeKnob: { b: 2, a: [1, { y: true, x: false }] },
  });
  const sameExtraCand = {
    ...pdToSingleRes.rows[0]!,
    next: Object.assign({}, pdToSingleRes.rows[0]!.next, {
      experimentalRuntimeKnob: { a: [1, { x: false, y: true }], b: 2 },
    }),
  };
  const sameExtraHtml = renderReport(sameExtraBase, { ...pdToSingleRes, count: 1, rows: [sameExtraCand] });
  expect(sameExtraHtml).toContain("已固定当前调度参数，仅比较拓扑、并行度与副本数变化。");
  expect(sameExtraHtml).not.toContain("experimentalRuntimeKnob");

  // [P3-C12a-R1] Default starter(qwen3-8b) fixed-scheduler search preserves persisted step-sizing & reconcileSync match, and discloses step-sizing mutations when injected:
  const defaultStarter = starter(qwen);
  const benchLoad = { ...defaultLoad, input: 1024, output: 128, budget: 3, concurrency: 4 };
  const defaultStarterOut = solve(qwen, defaultStarter, benchLoad.isolated);
  const defaultTag = deploymentDigest({ m: qwen, s: defaultStarter, w: benchLoad }, defaultStarterOut);
  const defaultBench = readMeasurement(
    JSON.stringify({
      num_prompts: 4,
      completed: 4,
      failed: 0,
      max_concurrency: 4,
      request_rate: "inf",
      duration: 1,
      input_lens: [1024, 1024, 1024, 1024],
      output_lens: [128, 128, 128, 128],
      ttfts: [0.1, 0.12, 0.14, 0.15],
      latencies: [0.8, 0.85, 0.9, 0.95],
      start_times: [10, 10.01, 10.02, 10.03],
      total_input_tokens: 4096,
      total_output_tokens: 512,
      output_throughput: 512,
      infra_plan: defaultTag,
      infra_cards: "1",
    }),
  );
  const starterFixedRes = runSearch({
    m: qwen,
    s: defaultStarter,
    w: benchLoad,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const starterTp1Idx = starterFixedRes.rows.findIndex(
    (r) => !r.next.split && r.next.tpSize === 1 && r.next.dpSize === 1 && r.next.instanceCount === 1,
  );
  expect(starterTp1Idx).toBeGreaterThanOrEqual(0);
  const starterTp1Row = starterFixedRes.rows[starterTp1Idx]!;
  expect(starterTp1Row.next.prefillTokens).toBe(512);
  expect(starterTp1Row.next.decodeBatchSize).toBe(16);
  expect(starterTp1Row.next.decodeContextLen).toBe(4096);
  expect(reconcileSync({ m: qwen, s: starterTp1Row.next, w: benchLoad }, defaultBench)).toMatchObject({
    tier: "matched",
    differences: [],
    canReplay: true,
    accuracyEligible: true,
  });
  expect(
    reconcileSync(unpack(pack({ m: qwen, s: starterTp1Row.next, w: benchLoad }, "tp1-reopen")), defaultBench),
  ).toMatchObject({
    tier: "matched",
    differences: [],
    canReplay: true,
    accuracyEligible: true,
  });
  const starterFixedHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{ m: qwen, s: defaultStarter, w: benchLoad, out: defaultStarterOut }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={starterTp1Idx}
        result={starterFixedRes}
      />
    </TrafficProvider>,
  );
  expect(starterFixedHtml).toContain("已固定当前调度参数，仅比较拓扑、并行度与副本数变化。");

  for (const [patch, expectedText] of [
    [{ prefillTokens: 1024 }, "预填充步长（512 → 1024）"],
    [{ decodeBatchSize: 7 }, "解码批大小（16 → 7）"],
    [{ decodeContextLen: 1088 }, "解码上下文（4096 → 1088）"],
  ] as const) {
    const mutatedRow = { ...starterTp1Row, next: { ...starterTp1Row.next, ...patch } };
    const mutatedHtml = renderToStaticMarkup(
      <TrafficProvider>
        <CandidateReport
          current={{ m: qwen, s: defaultStarter, w: benchLoad, out: defaultStarterOut }}
          apply={() => {}}
          compare={() => {}}
          pick={() => {}}
          count={4}
          index={0}
          result={{ ...starterFixedRes, count: 1, rows: [mutatedRow] }}
        />
      </TrafficProvider>,
    );
    expect(mutatedHtml).toContain(expectedText);
    expect(mutatedHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");
  }

  const decodeExplicitSameVal = {
    ...cleanPdBase,
    decode: Object.assign({}, cleanPdBase.decode, { prefillTokens: cleanPdBase.prefillTokens }),
  };
  const decodeExplicitSameHtml = renderReport(decodeExplicitSameVal, pdToSingleRes);
  expect(decodeExplicitSameHtml).toContain("预填充步长（1024 配置变更）");
  expect(decodeExplicitSameHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  // [P3-1] Out-of-schema primary-only keys (e.g. decode.version = "v0.30.0" or "v0.34.0") injected onto decode must be disclosed:
  for (const injectedVersion of ["v0.30.0", cleanPdBase.version] as const) {
    const pdWithDecodeVer = changePlan(cleanPdBase, {
      decode: Object.assign({}, cleanPdBase.decode, { version: injectedVersion }),
    });
    const pdDecodeVerRes = runSearch({
      m: qwen,
      s: pdWithDecodeVer,
      w: asymLoad,
      mode: "pd",
      morePrecisions: false,
      concurrent: 4,
      schedulerMode: "fixed",
    });
    const pdDecodeVerHtml = renderReport(pdWithDecodeVer, pdDecodeVerRes);
    expect(pdDecodeVerHtml).toContain("version（配置变更）");
    expect(pdDecodeVerHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");
  }

  // [P3-2] Explicit primary enforceEager (PIECEWISE + false -> eager=0 vs absent, NONE + true -> eager=1 vs absent) must be disclosed:
  const eagerFalsePlan = Object.assign({}, defaultStarter, { enforceEager: false });
  const eagerFalseRes = runSearch({
    m: qwen,
    s: eagerFalsePlan,
    w: benchLoad,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const eagerFalseHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{
          m: qwen,
          s: eagerFalsePlan,
          w: benchLoad,
          out: solve(qwen, eagerFalsePlan, benchLoad.isolated),
        }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={0}
        result={eagerFalseRes}
      />
    </TrafficProvider>,
  );
  expect(eagerFalseHtml).toContain("强制 Eager（关闭 配置变更）");
  expect(eagerFalseHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  const eagerTrueNonePlan = Object.assign({}, changePlan(defaultStarter, { cudagraphMode: "NONE" }), {
    enforceEager: true,
  });
  const eagerTrueNoneRes = runSearch({
    m: qwen,
    s: eagerTrueNonePlan,
    w: benchLoad,
    mode: "single",
    morePrecisions: false,
    concurrent: 4,
    schedulerMode: "fixed",
  });
  const eagerTrueNoneHtml = renderToStaticMarkup(
    <TrafficProvider>
      <CandidateReport
        current={{
          m: qwen,
          s: eagerTrueNonePlan,
          w: benchLoad,
          out: solve(qwen, eagerTrueNonePlan, benchLoad.isolated),
        }}
        apply={() => {}}
        compare={() => {}}
        pick={() => {}}
        count={4}
        index={0}
        result={eagerTrueNoneRes}
      />
    </TrafficProvider>,
  );
  expect(eagerTrueNoneHtml).toContain("强制 Eager（开启 配置变更）");
  expect(eagerTrueNoneHtml).not.toContain("仅比较拓扑、并行度与副本数变化。");

  // [P3-01] When primary preserves explicit enforceEager across a pure Mixed <-> P/D split toggle, no false-positive eager disclosure may occur:
  for (const [cudagraphMode, explicitVal] of [
    ["PIECEWISE", false],
    ["NONE", true],
  ] as const) {
    const singleExplicit = Object.assign({}, changePlan(cleanSingleBase, { cudagraphMode }), {
      enforceEager: explicitVal,
    });
    const pdExplicit = Object.assign(
      {},
      changePlan(cleanPdBase, {
        cudagraphMode,
        decode: { ...cleanPdBase.decode, cudagraphMode, enforceEager: cudagraphMode === "NONE" },
      }),
      { enforceEager: explicitVal },
    );
    const singleToPdRow = { ...singleToPdRes.rows[0]!, next: pdExplicit, schedulerChanges: [] };
    const singleToPdExplicitHtml = renderToStaticMarkup(
      <TrafficProvider>
        <CandidateReport
          current={{ m: qwen, s: singleExplicit, w: asymLoad, out: solve(qwen, singleExplicit) }}
          apply={() => {}}
          compare={() => {}}
          pick={() => {}}
          count={4}
          index={0}
          result={{ ...singleToPdRes, count: 1, rows: [singleToPdRow] }}
        />
      </TrafficProvider>,
    );
    expect(singleToPdExplicitHtml).toContain("已固定当前调度参数，仅比较拓扑、并行度与副本数变化。");
    expect(singleToPdExplicitHtml).not.toContain("强制 Eager");

    const pdToSingleRow = { ...pdToSingleRes.rows[0]!, next: singleExplicit, schedulerChanges: [] };
    const pdToSingleExplicitHtml = renderToStaticMarkup(
      <TrafficProvider>
        <CandidateReport
          current={{ m: qwen, s: pdExplicit, w: asymLoad, out: solve(qwen, pdExplicit) }}
          apply={() => {}}
          compare={() => {}}
          pick={() => {}}
          count={4}
          index={0}
          result={{ ...pdToSingleRes, count: 1, rows: [pdToSingleRow] }}
        />
      </TrafficProvider>,
    );
    expect(pdToSingleExplicitHtml).toContain("已固定当前调度参数，仅比较拓扑、并行度与副本数变化。");
    expect(pdToSingleExplicitHtml).not.toContain("强制 Eager");
  }
});

it("invalidates search tasks, results, saved callbacks, and failed search errors across local -> estimate provenance switches and config fixes", () => {
  const qwen = getCatalogModel("qwen3-8b")!;
  const rev = "a".repeat(40);
  const localModel = importConfig(
    JSON.stringify(qwen.raw),
    { kind: "local", repo: "org/custom-qwen", revision: rev },
    "Custom Qwen",
  );
  const s = starter(localModel);
  const w = { ...defaultLoad, budget: 2, input: 512, output: 64, concurrency: 4 };
  const estParams = planParams(localModel, s, w);
  estParams.set("estimate", "1");
  const estimateModel = readModel(estParams);
  expect(localModel.origin.kind).toBe("local");
  expect(estimateModel.origin.kind).toBe("estimate");
  expect(localModel.id).toBe(estimateModel.id);

  const curLocal = { m: localModel, s, w, out: solve(localModel, s) };
  const curEstimate = { m: estimateModel, s, w, out: solve(estimateModel, s) };
  expect(searchBasisKey(curLocal)).not.toBe(searchBasisKey(curEstimate));

  // [P3-C10] Reordering m.source property keys must keep searchBasisKey identical:
  const reorderedLocalModel = {
    ...localModel,
    source: Object.fromEntries(Object.entries(localModel.source).reverse()) as typeof localModel.source,
  };
  const curReorderedLocal = { m: reorderedLocalModel, s, w, out: solve(reorderedLocalModel, s) };
  expect(searchBasisKey(curReorderedLocal)).toBe(searchBasisKey(curLocal));

  class FakeSearchWorker {
    onmessage: ((ev: { data: StudioWorkerResponse }) => void) | null = null;
    onerror: (() => void) | null = null;
    onmessageerror: (() => void) | null = null;
    posted: SearchInput | null = null;
    lastReqId = 0;
    terminated = false;
    postMessage(req: StudioWorkerRequest) {
      if (req.kind !== "search") return;
      this.lastReqId = req.id;
      this.posted = req.payload;
    }
    terminate() {
      this.terminated = true;
    }
    deliver() {
      if (!this.posted) return;
      try {
        this.onmessage?.({
          data: {
            id: this.lastReqId,
            kind: "search",
            type: "result",
            ok: true,
            result: runSearch(this.posted),
          },
        });
      } catch (e) {
        this.onmessage?.({
          data: {
            id: this.lastReqId,
            kind: "search",
            type: "result",
            ok: false,
            error: e instanceof Error ? e.message : String(e),
          },
        });
      }
    }
  }
  const g = globalThis as Record<string, unknown>;
  const prev = {
    document: g.document,
    window: g.window,
    HTMLIFrameElement: g.HTMLIFrameElement,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    Worker: g.Worker,
  };
  const workers: FakeSearchWorker[] = [];
  const doc = new DomDoc();
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.HTMLIFrameElement = class {};
  g.document = doc;
  g.window = globalThis;
  g.Worker = class extends FakeSearchWorker {
    constructor() {
      super();
      workers.push(this);
    }
  };
  const applied: Array<Parameters<DetailProps["apply"]>> = [];
  const compared: Array<Parameters<DetailProps["compare"]>[0]> = [];
  const container = doc.createElement("div");
  doc.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const reactProps = (n: DomNode) =>
    (n as unknown as Record<string, Record<string, unknown>>)[
      Object.keys(n).find((k) => k.startsWith("__reactProps$"))!
    ]!;
  const render = (cur: DetailProps["current"]) => {
    act(() => {
      root.render(
        createElement(
          TrafficProvider,
          null,
          createElement(Candidates, {
            current: cur,
            apply: (am, as, aw) => applied.push([am, as, aw]),
            compare: (snap) => compared.push(snap),
          }),
        ),
      );
    });
  };
  const submit = () => {
    const form = container.findAll((n) => n.tagName === "FORM")[0]!;
    act(() => {
      (reactProps(form).onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
    });
  };
  try {
    // 1. In-flight local search -> switch to estimate -> terminates Worker & drops late result:
    render(curLocal);
    submit();
    expect(workers[0]!.terminated).toBe(false);
    render(curEstimate);
    expect(workers[0]!.terminated).toBe(true);
    expect(container.textContent).not.toContain("正在评估显存");
    act(() => {
      workers[0]!.deliver();
    });
    expect(container.textContent).not.toContain("应用到工作台");

    // 2. Completed local search -> capture callbacks -> switch to estimate -> revokes UI & blocks callbacks:
    render(curLocal);
    submit();
    act(() => {
      workers[1]!.deliver();
    });
    const staleApply = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("应用到工作台"))[0]!,
    ).onClick as () => void;
    const staleCompare = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("用作对比基准"))[0]!,
    ).onClick as () => void;
    render(curEstimate);
    expect(container.textContent).not.toContain("应用到工作台");
    act(() => {
      staleApply();
      staleCompare();
    });
    expect(applied).toHaveLength(0);
    expect(compared).toHaveLength(0);

    // [P2-C6-R2] Switching back to curLocal (with QPS=23) without re-searching must NOT re-enable revoked callbacks:
    render({ ...curLocal, w: { ...w, qps: 23 } });
    expect(container.textContent).not.toContain("应用到工作台");
    act(() => {
      staleApply();
      staleCompare();
    });
    expect(applied).toHaveLength(0);
    expect(compared).toHaveLength(0);

    // 3. Failed search (input=40960, output=4) -> fixing config to input=128 immediately clears error:
    const baseQwen = { m: qwen, s: starter(qwen), w, out: solve(qwen, starter(qwen)) };
    const curOverLimit = { ...baseQwen, w: { ...w, input: 40960, output: 4 } };
    render(curOverLimit);
    submit();
    act(() => {
      workers.at(-1)!.deliver();
    });
    expect(container.textContent).toContain("请求长度超出模型配置");
    const curFixed = { ...baseQwen, w: { ...w, input: 128, output: 4 } };
    render(curFixed);
    expect(container.textContent).not.toContain("请求长度超出模型配置");

    // 4. [P3-C9-R1] Non-basis scoring field errors (qps, first, reserve, percentile) also clear immediately when fixed:
    const badGoalPatches: Array<Partial<DetailProps["current"]["w"]>> = [
      { qps: 0 },
      { first: 0 },
      { reserve: 91 },
      { percentile: "P99" as DetailProps["current"]["w"]["percentile"] },
    ];
    for (const badPatch of badGoalPatches) {
      render({ ...curFixed, w: { ...curFixed.w, ...badPatch } });
      submit();
      act(() => {
        workers.at(-1)!.deliver();
      });
      expect(container.textContent).toContain("检查服务负载和并发");
      render(curFixed);
      expect(container.textContent).not.toContain("检查服务负载和并发");
    }

    // 5. [P3-C10] Mounted search result stays intact when m.source key order is reversed:
    render({ ...curLocal, w: { ...w, qps: 4 } });
    submit();
    act(() => {
      workers.at(-1)!.deliver();
    });
    expect(container.textContent).toContain("应用到工作台");
    render(curReorderedLocal);
    expect(container.textContent).toContain("应用到工作台");

    // 6. [P2-C6-R2] Full component unmount permanently revokes saved apply/compare callbacks even after remount + new search:
    const unmountedApply = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("应用到工作台"))[0]!,
    ).onClick as () => void;
    const unmountedCompare = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("用作对比基准"))[0]!,
    ).onClick as () => void;
    act(() => {
      root.render(createElement("div", null, "已卸载"));
    });
    render(curEstimate);
    render({ ...curLocal, w: { ...w, qps: 23 } });
    submit();
    act(() => {
      workers.at(-1)!.deliver();
    });
    expect(container.textContent).toContain("应用到工作台");
    act(() => {
      unmountedApply();
      unmountedCompare();
    });
    expect(applied).toHaveLength(0);
    expect(compared).toHaveLength(0);

    const freshApply = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("应用到工作台"))[0]!,
    ).onClick as () => void;
    const freshCompare = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("用作对比基准"))[0]!,
    ).onClick as () => void;
    act(() => {
      freshApply();
      freshCompare();
    });
    expect(applied.map((a) => a[2]?.qps)).toEqual([23]);
    expect(compared.map((c) => c.w.qps)).toEqual([23]);

    // 7. [P2-C6-R2] StrictMode root mount: immediate apply/compare on fresh search without extra render + unmount revocation:
    applied.length = 0;
    compared.length = 0;
    const renderStrict = (cur: DetailProps["current"]) => {
      act(() => {
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(
              TrafficProvider,
              null,
              createElement(Candidates, {
                current: cur,
                apply: (am, as, aw) => applied.push([am, as, aw]),
                compare: (snap) => compared.push(snap),
              }),
            ),
          ),
        );
      });
    };
    act(() => {
      root.render(createElement("div", null, "重置"));
    });
    renderStrict({ ...curLocal, w: { ...w, qps: 4 } });
    submit();
    act(() => {
      workers.at(-1)!.deliver();
    });
    const strictSavedApply = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("应用到工作台"))[0]!,
    ).onClick as () => void;
    const strictSavedCompare = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("用作对比基准"))[0]!,
    ).onClick as () => void;
    act(() => {
      strictSavedApply();
      strictSavedCompare();
    });
    expect(applied.map((a) => a[2]?.qps)).toEqual([4]);
    expect(compared.map((c) => c.w.qps)).toEqual([4]);

    act(() => {
      root.render(createElement(StrictMode, null, createElement("div", null, "已卸载")));
    });
    renderStrict(curEstimate);
    renderStrict({ ...curLocal, w: { ...w, qps: 23 } });
    submit();
    act(() => {
      workers.at(-1)!.deliver();
    });
    act(() => {
      strictSavedApply();
      strictSavedCompare();
    });
    expect(applied.map((a) => a[2]?.qps)).toEqual([4]);
    expect(compared.map((c) => c.w.qps)).toEqual([4]);

    const strictNewApply = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("应用到工作台"))[0]!,
    ).onClick as () => void;
    const strictNewCompare = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("用作对比基准"))[0]!,
    ).onClick as () => void;
    act(() => {
      strictNewApply();
      strictNewCompare();
    });
    expect(applied.map((a) => a[2]?.qps)).toEqual([4, 23]);
    expect(compared.map((c) => c.w.qps)).toEqual([4, 23]);

    renderStrict({ ...curLocal, w: { ...w, qps: 24 } });
    const strictRerenderApply = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("应用到工作台"))[0]!,
    ).onClick as () => void;
    const strictRerenderCompare = reactProps(
      container.findAll((n) => n.tagName === "BUTTON" && n.textContent.includes("用作对比基准"))[0]!,
    ).onClick as () => void;
    act(() => {
      strictRerenderApply();
      strictRerenderCompare();
    });
    expect(applied.map((a) => a[2]?.qps)).toEqual([4, 23, 24]);
    expect(compared.map((c) => c.w.qps)).toEqual([4, 23, 24]);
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

it("extracts macro hardware levels before forcing embedded level=2, renders disabled macro toggle while loading, and renders exact node DP legends", () => {
  const moe = getCatalogModel("qwen3-30b-a3b")!;
  const singlePlan = changePlan(starter(moe), { tpSize: 2, dpSize: 1, enableEp: false });
  const singleOut = solve(moe, singlePlan);
  const singleDeploy = hardwareDeployment(moe, singlePlan, singleOut, 0, defaultLoad)!;
  expect(singleDeploy.macro).toBeNull();
  expect(singleDeploy.params.get("level")).toBe("2");

  const clusterPlan = changePlan(starter(moe), { tpSize: 4, dpSize: 8, enableEp: true });
  const clusterOut = solve(moe, clusterPlan);
  const clusterDeploy = hardwareDeployment(moe, clusterPlan, clusterOut, 0, defaultLoad)!;
  expect(clusterDeploy.macro).toBe("cluster");
  expect(clusterDeploy.href).toContain("level=cluster");
  expect(clusterDeploy.params.get("level")).toBe("2");

  const pdPlan = changePlan(starter(moe), { split: true });
  const pdOut = solve(moe, pdPlan);
  const pdDeploy = hardwareDeployment(moe, pdPlan, pdOut, 0, defaultLoad)!;
  expect(pdDeploy.macro).toBe("pd-overview");
  expect(pdDeploy.href).toContain("level=pd-overview");
  expect(pdDeploy.params.get("level")).toBe("2");

  const renderBoard = (
    dep: NonNullable<ReturnType<typeof hardwareDeployment>>,
    planIdxPlan = pdOut.plans[0]!,
  ) =>
    renderToStaticMarkup(
      <MemoryRouter>
        <Board plan={planIdxPlan} deployment={dep} rank={0} select={() => {}} switchPool={() => {}} />
      </MemoryRouter>,
    );
  const singleBoardHtml = renderBoard(singleDeploy, singleOut.plans[0]!);
  expect(singleBoardHtml).not.toContain("st-macro-btn");
  expect(singleBoardHtml).not.toContain("st-board-crumb");

  const pdBoardHtml = renderBoard(pdDeploy, pdOut.plans[0]!);
  expect(pdBoardHtml).toContain('class="st-macro-btn"');
  expect(pdBoardHtml).toContain("双池总览");
  expect(pdBoardHtml).toMatch(/class="st-macro-btn"[^>]*disabled/);
  expect(pdBoardHtml).toContain('aria-label="硬件层级"');
  expect(pdBoardHtml).toContain('data-testid="calc-open-3d-hardware"');
  expect(pdBoardHtml).not.toContain("st-board-crumb");

  const clusterBoardHtml = renderBoard(clusterDeploy, clusterOut.plans[0]!);
  expect(clusterBoardHtml).toContain("集群总览");

  const singleTopoHtml = renderToStaticMarkup(
    <MemoryRouter>
      <Topology
        m={moe}
        s={singlePlan}
        out={singleOut}
        pool={0}
        w={defaultLoad}
        rank={0}
        select={() => {}}
        switchPool={() => {}}
      />
    </MemoryRouter>,
  );
  expect(singleTopoHtml).not.toContain("st-dp-legend");

  const clusterNode1TopoHtml = renderToStaticMarkup(
    <MemoryRouter>
      <Topology
        m={moe}
        s={clusterPlan}
        out={clusterOut}
        pool={0}
        w={defaultLoad}
        rank={16}
        select={() => {}}
        switchPool={() => {}}
      />
    </MemoryRouter>,
  );
  expect(clusterNode1TopoHtml).toContain('class="st-dp-legend"');
  expect(clusterNode1TopoHtml).toContain("DP 4");
  expect(clusterNode1TopoHtml).toContain("DP 5");
  expect(clusterNode1TopoHtml).toContain("DP 6");
  expect(clusterNode1TopoHtml).toContain("DP 7");
  expect(clusterNode1TopoHtml).not.toContain(">DP 0<");
});
