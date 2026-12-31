import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeAll, describe, expect, it } from "vitest";
import { parseAisBenchJson } from "@/sim/pareto/a3/aisBenchImport";
import { buildAisBenchReport, clientSamplesFromPlayableSource } from "@/sim/pareto/a3/aisBenchMetrics";
import { ensureKernelsLoaded } from "@/sim/pareto/a3/kernels";
import { reverseLocate } from "@/sim/pareto/a3/metricEvidence";
import { evaluateWorkbenchDeployment, runWorkbenchSimulationSync } from "@/sim/pareto/a3/workbenchTrace";
import { getOrBuildWorkbenchV2Ledger } from "@/sim/pareto/a3/workbenchV2Ledger";
import { createPlayableSourceFromLedger } from "@/sim/pareto/a3/workbenchV2Query";
import { DEFAULT_V25_SLO } from "@/sim/pareto/a3/workbenchV25Contracts";
import { GLM52_CHALLENGE_ID, InferenceWorkbench } from "../../InferenceWorkbench";
import {
  parseV25UrlParams,
  serializeV25UrlParams,
  workbenchSessionParams,
} from "../../v25/shell/urlCodecV25";
import { resolveWorkbenchUrlSnapshot } from "../../v25/shell/urlSnapshotResolver";
import {
  useWorkbenchController,
  type WorkbenchControllerResult,
} from "../../v25/shell/useWorkbenchController";
import { useWorkbenchV25Live } from "../../v25/shell/useWorkbenchV25Live";
import { useWorkbenchV25Sweep } from "../../v25/shell/useWorkbenchV25Sweep";
import { GLM52_SYNTHETIC_TRACE_CSV, listWorkbenchModelPresets } from "../../workbenchDeployBridge";
import { acquireSharedSweepClient, releaseSharedSweepClient } from "../../worker/workbenchSweepClient";
import { contributorFocus, primarySample } from "./MetricEvidence";
import { restoreTimeline } from "./RequestTimeline";
import { RuntimeEvidence } from "./RuntimeEvidence";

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
    ["qwen3.5-397b-a17b", "GDN + GQA"],
    ["qwen4-35b-a3b", "GDN + QSA"],
    ["minimax-m3.1-flash", "GQA + MSA"],
    ["deepseek-v4-1-flash", "CED"],
    ["glm-5-3-flash", "KDA + DSA"],
  ])("shows the full attention recipe for %s in the deployment tree", (preset, recipe) => {
    const html = render(new URLSearchParams({ preset }));
    expect(html.match(/<strong>([^<]+) 注意力权重矩阵/)?.[1]).toBe(recipe);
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

  it("reports blocked fixed-trace performance links immediately instead of staying pending", () => {
    const html = render(new URLSearchParams("stage=perf&wb.axis=t&maxLen=70000"));
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("正在生成 A 基线 侧 AISBench 报表");
  });
});

function withMiniDom<T>(fn: (container: unknown) => Promise<T>): Promise<T> {
  class MiniNode {
    readonly nodeType: number;
    readonly nodeName: string;
    readonly tagName: string;
    readonly ownerDocument: MiniNode | null;
    parentNode: MiniNode | null = null;
    childNodes: MiniNode[] = [];
    attributes = new Map<string, string>();
    listeners = new Map<string, Array<{ fn: (e: unknown) => void; capture: boolean }>>();
    style = { setProperty() {} };
    dataset: Record<string, string> = {};
    value = "";
    selected = false;
    defaultSelected = false;
    _text = "";
    documentElement: MiniNode | null = null;
    body: MiniNode | null = null;
    activeElement: MiniNode | null = null;
    defaultView: unknown = null;
    isConnected = true;
    constructor(nodeType: number, name: string, ownerDoc: MiniNode | null) {
      this.nodeType = nodeType;
      this.nodeName = name.toUpperCase();
      this.tagName = name.toUpperCase();
      this.ownerDocument = ownerDoc;
    }
    get options(): MiniNode[] {
      return this.childNodes.filter((c) => c.tagName === "OPTION");
    }
    get namespaceURI() {
      return "http://www.w3.org/1999/xhtml";
    }
    get firstChild(): MiniNode | null {
      return this.childNodes[0] ?? null;
    }
    get lastChild(): MiniNode | null {
      return this.childNodes[this.childNodes.length - 1] ?? null;
    }
    get nextSibling(): MiniNode | null {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }
    get textContent(): string {
      if (this.nodeType === 3 || this.nodeType === 8) return this._text;
      return this.childNodes.length > 0 ? this.childNodes.map((c) => c.textContent).join("") : this._text;
    }
    set textContent(v: string) {
      this._text = String(v ?? "");
      this.childNodes = [];
    }
    get nodeValue() {
      return this._text;
    }
    set nodeValue(v: string) {
      this._text = String(v ?? "");
    }
    setAttribute(name: string, val: string) {
      this.attributes.set(name, String(val));
    }
    getAttribute(name: string): string | null {
      return this.attributes.get(name) ?? null;
    }
    removeAttribute(name: string) {
      this.attributes.delete(name);
    }
    get parentElement() {
      return this.parentNode;
    }
    querySelector(selector: string) {
      return this.childNodes.find((c) => c.tagName === selector.toUpperCase()) ?? null;
    }
    replaceChildren(...children: MiniNode[]) {
      for (const child of [...this.childNodes]) this.removeChild(child);
      for (const child of children) this.appendChild(child);
    }
    closest() {
      return null;
    }
    querySelectorAll() {
      return [];
    }
    getBoundingClientRect() {
      return { x: 0, y: 0, top: 0, left: 0, width: 1280, height: 600, right: 1280, bottom: 600 };
    }
    getContext() {
      return null;
    }
    appendChild(child: MiniNode) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child: MiniNode, ref: MiniNode | null) {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    }
    removeChild(child: MiniNode) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    focus() {}
    addEventListener(type: string, fn: (e: unknown) => void, opts?: boolean | { capture?: boolean }) {
      const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
      const list = this.listeners.get(type) ?? [];
      list.push({ fn, capture });
      this.listeners.set(type, list);
    }
    removeEventListener(type: string, fn: (e: unknown) => void, opts?: boolean | { capture?: boolean }) {
      const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
      const list = this.listeners.get(type);
      if (!list) return;
      this.listeners.set(
        type,
        list.filter((item) => item.fn !== fn || item.capture !== capture),
      );
    }
    click() {
      const path: MiniNode[] = [];
      for (let cur: MiniNode | null = this; cur; cur = cur.parentNode) path.push(cur);
      let stopped = false;
      const ev = {
        type: "click",
        target: this,
        srcElement: this,
        currentTarget: this as MiniNode,
        bubbles: true,
        cancelable: true,
        defaultPrevented: false,
        button: 0,
        buttons: 1,
        detail: 1,
        isTrusted: true,
        timeStamp: Date.now(),
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        stopImmediatePropagation() {
          stopped = true;
        },
      };
      for (let i = path.length - 1; i >= 0 && !stopped; i--) {
        const node = path[i]!;
        ev.currentTarget = node;
        for (const item of node.listeners.get("click") ?? []) {
          if (item.capture) item.fn(ev);
        }
      }
      for (let i = 0; i < path.length && !stopped; i++) {
        const node = path[i]!;
        ev.currentTarget = node;
        for (const item of node.listeners.get("click") ?? []) {
          if (!item.capture) item.fn(ev);
        }
      }
    }
    findByTestId(id: string): MiniNode | null {
      if (this.attributes.get("data-testid") === id) return this;
      for (const child of this.childNodes) {
        const hit = child.findByTestId(id);
        if (hit) return hit;
      }
      return null;
    }
    createElement(tag: string) {
      return new MiniNode(1, tag, this);
    }
    createElementNS(_ns: string, tag: string) {
      return new MiniNode(1, tag, this);
    }
    createTextNode(text: string) {
      const n = new MiniNode(3, "#text", this);
      n._text = text;
      return n;
    }
    createComment(text: string) {
      const n = new MiniNode(8, "#comment", this);
      n._text = text;
      return n;
    }
  }

  const fakeDoc = new MiniNode(9, "#document", null);
  fakeDoc.documentElement = fakeDoc.createElement("html");
  fakeDoc.body = fakeDoc.createElement("body");
  const container = fakeDoc.createElement("div");
  fakeDoc.body.appendChild(container);
  const fakeWin = {
    document: fakeDoc,
    innerWidth: 1440,
    innerHeight: 900,
    location: { hash: "", search: "" },
    history: { state: null },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    HTMLIFrameElement: class {},
    HTMLElement: MiniNode,
    Element: MiniNode,
    Node: MiniNode,
    addEventListener() {},
    removeEventListener() {},
  };
  fakeDoc.defaultView = fakeWin;

  const g = globalThis as {
    document?: unknown;
    window?: unknown;
    HTMLElement?: unknown;
    Element?: unknown;
    MutationObserver?: unknown;
    ResizeObserver?: unknown;
    IS_REACT_ACT_ENVIRONMENT?: boolean | undefined;
  };
  const prev = {
    doc: g.document,
    win: g.window,
    htmlEl: g.HTMLElement,
    el: g.Element,
    mo: g.MutationObserver,
    ro: g.ResizeObserver,
    act: g.IS_REACT_ACT_ENVIRONMENT,
  };
  g.document = fakeDoc;
  g.window = fakeWin;
  g.HTMLElement = MiniNode;
  g.Element = MiniNode;
  g.MutationObserver =
    g.MutationObserver ??
    class {
      observe() {}
      disconnect() {}
    };
  g.ResizeObserver = g.ResizeObserver ?? g.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return fn(container).finally(() => {
    g.document = prev.doc;
    g.window = prev.win;
    g.HTMLElement = prev.htmlEl;
    g.Element = prev.el;
    g.MutationObserver = prev.mo;
    g.ResizeObserver = prev.ro;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
  });
}

const NOOP_PREFETCHERS = {
  loadDeploymentStage: async () => null,
  loadRuntimeStage: async () => null,
  loadSettingsDrawer: async () => null,
};

async function flushAsyncTicks(count = 6) {
  for (let i = 0; i < count; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }
}

function withWorkbenchDom(url: string, run: (byId: (id: string) => HTMLElement) => Promise<void>) {
  return withMiniDom(async (container) => {
    const root = createRoot(container as Element);
    const dom = container as { findByTestId(id: string): HTMLElement | null };
    try {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={[url]}>
            <InferenceWorkbench />
          </MemoryRouter>,
        );
      });
      await run((id) => {
        const node = dom.findByTestId(id);
        if (!node) throw new Error(`Missing workbench element: ${id}`);
        return node;
      });
    } finally {
      await act(async () => root.unmount());
    }
  });
}

describe("Act 02 interactive lifecycle & worker safety", () => {
  beforeAll(async () => {
    await ensureKernelsLoaded();
  });

  it("keeps the clamped Decode rank when switching to a larger mixed deployment", async () => {
    const url = "/tools?preset=qwen3-8b&topology=pd&tp=8&d.tp=2&d.dp=1&rank=5&pool=decode";
    await withWorkbenchDom(url, async (byId) => {
      expect(byId("wb2-binding").textContent).toContain("Rank 1 ·");
      await act(async () => byId("wb2-mixed").click());
      expect(byId("wb2-mixed").getAttribute("aria-pressed")).toBe("true");
      expect(byId("wb2-binding").textContent).toContain("Rank 1 ·");
    });
  });

  // Runtime calibrates the cross-host EP32 deployment to two EP16 instances.
  it.each([
    [7, 7],
    [31, 15],
  ])(
    "restores Decode rank %i as %i with the external workload in the catalog link after runtime",
    async (rank, restoredRank) => {
      const load = "load.input=2048&load.output=256&load.concurrency=16&load.qps=3.5";
      await withWorkbenchDom(`/tools?pool=prefill&rank=1&${load}`, async (byId) => {
        await act(async () => byId("wb25-pool-decode").click());
        await act(async () => byId(`wb2-ep${rank}`).click());
        expect(byId("wb2-binding").textContent).toContain(`Rank ${rank} ·`);
        await act(async () => byId("wb25-tab-live").click());
        expect(byId("wb2-runtime")).toBeTruthy();
        await act(async () => byId("wb25-tab-deploy").click());
        expect(byId("wb25-pool-decode").getAttribute("aria-pressed")).toBe("true");
        expect(byId("wb2-binding").textContent).toContain(`Rank ${restoredRank} ·`);
        const href = byId("wb2-open-model-catalog").getAttribute("href")!;
        const params = new URL(href, "https://example.com").searchParams;
        expect(params.get("pool")).toBe("decode");
        expect(params.get("rank")).toBe(String(restoredRank));
        for (const [key, value] of new URLSearchParams(load)) expect(params.get(key)).toBe(value);
      });
    },
  );

  it("keeps interactive timeline blockers recoverable (F4), preserves closed axis on bare perf SLO edit (F9), and renders imported AISBench Side B without Draft B (F6)", async () => {
    await withMiniDom(async (container) => {
      let wb!: WorkbenchControllerResult;
      function Harness({ showEvidence }: { showEvidence: boolean }) {
        wb = useWorkbenchController(NOOP_PREFETCHERS);
        return showEvidence ? <RuntimeEvidence wb={wb} onDeploy={() => {}} /> : null;
      }

      // F4: interactive edit in S2 timeline creating blocked B must NOT trigger unrecoverable state
      const root1 = createRoot(container as Element);
      try {
        await act(async () => {
          root1.render(
            <MemoryRouter initialEntries={["/tools?wb.recipe=s2"]}>
              <Harness showEvidence />
            </MemoryRouter>,
          );
        });
        await flushAsyncTicks();
        expect(wb.restoreState.kind).toBe("ready");
        expect(wb.activeReport.canSimulateLive).toBe(true);

        await act(async () => {
          wb.handlePatchDraftB({ maxModelLen: 70000 });
        });
        await flushAsyncTicks();
        expect(wb.revision).toBeGreaterThan(1);
        expect(wb.activeReport.canSimulateLive).toBe(false);
        expect(wb.restoreState.kind).toBe("ready");
        expect((container as { textContent: string }).textContent).toContain("撤销 B");

        await act(async () => {
          wb.handleRevertB();
        });
        await flushAsyncTicks();
        expect(wb.hasSideB).toBe(false);
        expect(wb.activeReport.canSimulateLive).toBe(true);
      } finally {
        await act(async () => root1.unmount());
      }

      // F9 + F6: bare ?stage=perf SLO edit preserves closed axis; imported AISBench Side B renders without Draft B
      const root2 = createRoot(container as Element);
      try {
        await act(async () => {
          root2.render(
            <MemoryRouter initialEntries={["/tools?stage=perf&wb.side=B"]}>
              <Harness showEvidence />
            </MemoryRouter>,
          );
        });
        await flushAsyncTicks(2);
        expect(wb.anchor.axisKind).toBeNull();
        await act(async () => {
          wb.syncUrl({ stage: wb.stage, slo: { ...wb.slo, ttftMs: 1800 }, recipe: null }, "replace");
        });
        expect(wb.anchor.axisKind).toBe("closed");

        const imported = parseAisBenchJson(
          '{"details":[{"sentMs":0,"firstMs":10,"endMs":20,"outputTokens":2}]}',
          { slo: wb.slo, sourceKey: "import.json" },
        );
        expect(imported.importedReport.sampleRows.TTFT.cells.Avg.value).toBeNull();
        expect(imported.derivedReport?.sampleRows.TTFT.cells.Avg.value).toBe(10);
        await act(async () => {
          wb.handleImportAisBench(imported);
        });
        await flushAsyncTicks(2);
        expect(wb.hasSideB).toBe(false);
        expect((container as { textContent: string }).textContent).toContain("未采集");
        const sideBBtn = (
          container as { findByTestId: (id: string) => { click: () => void } | null }
        ).findByTestId("wb25-ais-side-B");
        expect(sideBBtn).not.toBeNull();
        await act(async () => {
          sideBBtn!.click();
        });
        await flushAsyncTicks(1);
        expect((container as { textContent: string }).textContent).toContain("10.00");
      } finally {
        await act(async () => root2.unmount());
      }
    });
  });

  it("reconnects live worker after temporary disable (F7) and releases hydrated sweep point refs on unmount (F8)", async () => {
    await withMiniDom(async (container) => {
      const modelInput = { presetId: GLM52_CHALLENGE_ID } as const;
      const overridesA = { maxModelLen: 8192 } as const;
      const reportA = evaluateWorkbenchDeployment({
        model: modelInput,
        scriptText: "",
        overrides: overridesA,
      });

      // F7: disable -> re-enable must reopen session so previously uncached steps compile into 78 layers
      let liveState!: ReturnType<typeof useWorkbenchV25Live>;
      function LiveHarness({ disabled }: { disabled: boolean }) {
        liveState = useWorkbenchV25Live({
          side: "A",
          revision: 1,
          modelInput,
          scriptText: "",
          customJobs: undefined,
          overridesA,
          overridesB: null,
          reportA,
          reportB: null,
          disabled,
        });
        return null;
      }
      const liveRoot = createRoot(container as Element);
      try {
        await act(async () => liveRoot.render(<LiveHarness disabled={false} />));
        await flushAsyncTicks();
        expect(liveState.liveSourceA).not.toBeNull();

        await act(async () => liveRoot.render(<LiveHarness disabled />));
        await act(async () => liveRoot.render(<LiveHarness disabled={false} />));
        await flushAsyncTicks();
        expect(liveState.liveSourceA).not.toBeNull();

        const lane = liveState.liveSourceA!.bundle.lanes[0]!.lane;
        expect(liveState.liveSourceA!.resolveCompiledClock(lane, 110)).toBeNull();
        expect(liveState.liveSourceA!.resolveCompiledClock(lane, 140)).toBeNull();
        await flushAsyncTicks();
        expect(liveState.liveSourceA!.resolveCompiledClock(lane, 110)?.layers.length).toBe(78);
        expect(liveState.liveSourceA!.resolveCompiledClock(lane, 140)?.layers.length).toBe(78);
      } finally {
        await act(async () => liveRoot.unmount());
      }

      // F8: repeated mount -> hydrate -> unmount leaves 0 leaked point references on the shared sweep pool
      const observer = acquireSharedSweepClient();
      try {
        let sweepState!: ReturnType<typeof useWorkbenchV25Sweep>;
        function SweepHarness() {
          sweepState = useWorkbenchV25Sweep({
            activeSide: "A",
            experimentId: "exp-f8-refcount",
            revision: 1,
            modelInput,
            scriptText: "",
            rawTrafficCsv: GLM52_SYNTHETIC_TRACE_CSV,
            customJobs: undefined,
            overridesA,
            overridesB: null,
            acceptTightBudgetRisk: false,
            conditionalA: false,
            conditionalB: false,
            slo: DEFAULT_V25_SLO,
            perfAxisKind: "closed",
            perfWorkloadPreset: "trace36",
            initialAxisX: 24,
            liveSourceA: null,
            liveSourceB: null,
            importedAisBench: null,
          });
          return null;
        }

        for (let cycle = 0; cycle < 2; cycle++) {
          const sweepRoot = createRoot(container as Element);
          let hydratedPointId = "";
          try {
            await act(async () => sweepRoot.render(<SweepHarness />));
            for (let attempt = 0; attempt < 40 && !sweepState.activeSourceA; attempt++) {
              await flushAsyncTicks(2);
            }
            expect(sweepState.activeSourceA).not.toBeNull();
            hydratedPointId = sweepState.activeLoadPoint!.id;
            expect(observer.getHydrateRefCount(hydratedPointId)).toBe(1);
          } finally {
            await act(async () => sweepRoot.unmount());
          }
          expect(observer.getHydrateRefCount(hydratedPointId)).toBe(0);
        }
      } finally {
        releaseSharedSweepClient(observer);
      }
    });
  });
});
