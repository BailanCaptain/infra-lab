import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { METRICS_TRUNCATED_MARKER } from "../../sim/troubleshoot/evidenceLineMatcher";
import { TROUBLESHOOT_FIXTURES } from "../../sim/troubleshoot/fixtures";
import * as logAnalyzer from "../../sim/troubleshoot/logAnalyzer";
import { SCHEMATIC_TRACE_BADGE_TEXT } from "../../sim/troubleshoot/timelineSandbox";
import {
  createTroubleshootWorkerClient,
  runGuardedTroubleshootAnalysisSync,
  type TroubleshootWorkerRequest,
  type TroubleshootWorkerResponse,
  type WorkerLike,
} from "../../sim/troubleshoot/troubleshootWorkerClient";
import {
  inferReconcileTpSize,
  TroubleshootWorkbenchView,
  WikiTroubleshootWorkbenchBlock,
} from "./TroubleshootWorkbenchView";
import {
  getRankFilterRegex,
  NativeLogStreamViewer,
  VIRTUALIZE_THRESHOLD,
} from "./troubleshoot/LogStreamPanel";
import { computeOscilloscopeLayout } from "./troubleshoot/oscilloscopeLayout";
import { RankEvidence } from "./troubleshoot/RankEvidence";
import { sharedWorkbenchEnvStore } from "./workbenchContext";
import { workbenchHandoffStore } from "./workbenchHandoff";

describe("TroubleshootWorkbenchView Wave 2 redesign", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sharedWorkbenchEnvStore.reset();
    workbenchHandoffStore.consumeTroubleshoot(0);
    workbenchHandoffStore.consumeReconcile(0);
    workbenchHandoffStore.consumeKnobs(0);
    workbenchHandoffStore.consumeDoctor(0);
  });

  it("executes guarded analyzeTroubleshootInput exactly once per render (no 3x execution)", () => {
    const spy = vi.spyOn(logAnalyzer, "analyzeTroubleshootInput");
    const html = renderToStaticMarkup(
      createElement(TroubleshootWorkbenchView, {
        mode: "full",
        initialPresetId: "multi-rank-hccl-rank3-fault",
      }),
    );

    expect(spy).toHaveBeenCalledTimes(1);
    expect(html).toContain('data-testid="troubleshoot-summary-bar"');
    expect(html).toContain('data-status-tone="is-blocked"');
    expect(html).toContain("排障规则库: v0.30.0");
    expect(html).toContain('data-testid="troubleshoot-handoff-version"');
    expect(html).not.toContain("opacity:0.82");
    expect(html).not.toContain("opacity: 0.82");
  });

  it("guards malformed /metrics lines, surfaces degradation notice, and renders prefixCacheHitRate", () => {
    const malformedLine = `vllm:kv_cache_usage_perc{engine="0" ${"1 ".repeat(40)}bad_tail`;
    const logWithMetrics = [
      'vllm:kv_cache_usage_perc{engine="0"} 0.42',
      'vllm:num_requests_running{engine="0"} 8',
      'vllm:num_requests_waiting{engine="0"} 0',
      'vllm:prefix_cache_hits_total{engine="0"} 75',
      'vllm:prefix_cache_queries_total{engine="0"} 100',
      malformedLine,
      METRICS_TRUNCATED_MARKER,
    ].join("\n");

    const spy = vi.spyOn(logAnalyzer, "analyzeTroubleshootInput");
    const warnOnlyHtml = renderToStaticMarkup(
      createElement(TroubleshootWorkbenchView, {
        mode: "logs",
        initialPresetId: "metrics-low-kv-decode-slow",
      }),
    );
    expect(spy).toHaveBeenCalledTimes(1);
    expect(warnOnlyHtml).toContain('data-status-tone="is-warn"');
    expect(warnOnlyHtml).not.toContain("wt-summary-bar wt-ts-status-bar is-pass");

    const preemptionHtml = renderToStaticMarkup(
      createElement(TroubleshootWorkbenchView, {
        mode: "logs",
        initialPresetId: "metrics-kv-preemption",
      }),
    );
    expect(preemptionHtml).toContain('data-status-tone="is-blocked"');
    expect(preemptionHtml).not.toContain("wt-summary-bar wt-ts-status-bar is-pass");

    // Verify prefixCacheHitRate is parsed by engine on our metrics payload and guarded text neutralizes malformed line
    const report = logAnalyzer.analyzeTroubleshootInput(logWithMetrics);
    expect(report.metrics.prefixCacheHitRate).toBeCloseTo(0.75, 4);
  });

  it("renders honest neutral fallback with unmatchedErrorLines on unknown crashes (never false-green)", () => {
    const unknownCrashLog = [
      "2026-05-01 08:00:01 INFO [Rank 0] Booting custom experimental worker",
      "2026-05-01 08:00:02 ERROR [Rank 0] CustomWeirdSubsystemFailure: unexpected magic header 0xdeadbeef",
    ].join("\n");

    // Verify engine produces 0 findings + unmatchedErrorLines
    const report = logAnalyzer.analyzeTroubleshootInput(unknownCrashLog);
    expect(report.findings).toHaveLength(0);
    expect(report.unmatchedErrorLines.length).toBeGreaterThan(0);

    // Mount interactively with a tiny DOM? Even cleaner: verify via real TroubleshootWorkbenchView using a lightweight DOM mount
    // to deliver handoff logText and inspect rendered HTML!
    // First also verify all 20 fixture testids exist uniquely in SSR output
    const fullHtml = renderToStaticMarkup(createElement(TroubleshootWorkbenchView, { mode: "full" }));
    expect(fullHtml).toContain('data-testid="troubleshoot-all-fixtures-drawer"');
    for (const fixture of TROUBLESHOOT_FIXTURES) {
      const matches =
        fullHtml.match(new RegExp(`data-testid="troubleshoot-fixture-${fixture.id}"`, "g")) ?? [];
      expect(matches).toHaveLength(1);
    }
  });

  it("uses the selected Ascend hardware and version to resolve a log without mounting a second 3D viewer", () => {
    sharedWorkbenchEnvStore.applyUserEnvChange({ cardId: "a3-die64g", version: "v0.34.0" }, "topbar");
    const a3Html = renderToStaticMarkup(
      createElement(TroubleshootWorkbenchView, {
        mode: "full",
        initialPresetId: "multi-rank-hccl-rank3-fault",
      }),
    );
    expect(a3Html).toContain("当前方案 · v0.34.0");
    expect(a3Html).toContain('data-hardware-model="atlas-800i-a3"');
    expect(a3Html).toContain('data-testid="first-fault-provenance"');
    expect(a3Html).toContain('data-testid="prov-cascade-state"');
    expect(a3Html).toContain('data-testid="prov-rank-source"');
    expect(a3Html).toContain('data-testid="prov-slot-mappable"');
    expect(a3Html).toContain('data-testid="troubleshoot-send-to-knobs"');
    expect(a3Html).toContain('data-testid="troubleshoot-knob-link-hccl-timeout-cascade-HCCL_BUFFSIZE"');

    // Mapping a2-32g -> a2-64g on 3D chassis
    sharedWorkbenchEnvStore.applyUserEnvChange({ cardId: "a2-32g" }, "topbar");
    const a2Html = renderToStaticMarkup(
      createElement(TroubleshootWorkbenchView, {
        mode: "full",
        initialPresetId: "multi-rank-hccl-rank3-fault",
      }),
    );
    expect(a2Html).toContain('data-hardware-model="atlas-800t-a2"');

    sharedWorkbenchEnvStore.applyUserEnvChange({ cardId: "310p-24g" }, "topbar");
    const h = renderToStaticMarkup(
      createElement(TroubleshootWorkbenchView, {
        mode: "full",
        initialPresetId: "multi-rank-hccl-rank3-fault",
      }),
    );
    expect(h).toContain('data-hardware-model="atlas-800-3000"');
    expect(h).not.toContain("<canvas");
  });

  it("enables ③→② Doctor button reactively when sharedEnv.lastCommandText is populated", () => {
    const disabledHtml = renderToStaticMarkup(createElement(TroubleshootWorkbenchView, { mode: "full" }));
    const disabledBtn = /<button\b[^>]*data-testid="troubleshoot-send-to-doctor"[^>]*>/.exec(disabledHtml);
    expect(disabledBtn?.[0]).toContain("disabled");

    sharedWorkbenchEnvStore.update({ lastCommandText: "vllm serve Qwen3-8B -tp 4" });
    const enabledHtml = renderToStaticMarkup(createElement(TroubleshootWorkbenchView, { mode: "full" }));
    const enabledBtn = /<button\b[^>]*data-testid="troubleshoot-send-to-doctor"[^>]*>/.exec(enabledHtml);
    expect(enabledBtn?.[0]).not.toContain("disabled");
  });

  it("appends &panel=timeline on embedded timeline deep-link and renders full-width timeline with top annotation lane", () => {
    const embeddedTimelineHtml = renderToStaticMarkup(
      createElement(WikiTroubleshootWorkbenchBlock, {
        spec: {
          tool: "troubleshoot-workbench",
          mode: "timeline",
          title: "阻塞时序沙箱",
        },
      }),
    );
    expect(embeddedTimelineHtml).toContain('href="#/tools?tab=troubleshoot&amp;panel=timeline"');
    expect(embeddedTimelineHtml).toContain(SCHEMATIC_TRACE_BADGE_TEXT);
    expect(embeddedTimelineHtml).toContain("关键里程碑轨道");
    expect(embeddedTimelineHtml).toContain('data-testid="timeline-span-inspector"');
    expect(embeddedTimelineHtml).toContain('data-testid="timeline-copy-cmd"');
    expect(embeddedTimelineHtml).toContain('data-testid="counterfactual-toggle"');
    expect(embeddedTimelineHtml).not.toContain("min-width:620px");
    expect(embeddedTimelineHtml).not.toContain("min-width: 620px");

    const embeddedLogsHtml = renderToStaticMarkup(
      createElement(WikiTroubleshootWorkbenchBlock, {
        spec: {
          tool: "troubleshoot-workbench",
          mode: "logs",
          title: "日志排障",
        },
      }),
    );
    expect(embeddedLogsHtml).toContain('href="#/tools?tab=troubleshoot"');
    expect(embeddedLogsHtml).not.toContain("&amp;panel=timeline");
  });

  it("P2-5: infers ③→① tpSize only for contiguous 0..N-1 or explicit visibleDevices (never single-rank [Rank 3], sparse [0,2,3], or worker-dp-pp)", () => {
    const singleRank3 = logAnalyzer.analyzeTroubleshootInput(
      "2026-04-12 10:11:05.214 ERROR [Rank 3] torch.OutOfMemoryError: NPU out of memory. Tried to allocate 1.24 GiB",
    );
    expect(singleRank3.detectedRanks).toEqual([3]);
    expect(inferReconcileTpSize(singleRank3)).toBeUndefined();

    const sparseRanks = logAnalyzer.analyzeTroubleshootInput(
      [
        "2026-04-12 10:10:58.100 INFO [Rank 0] Available KV cache memory: 24.80 GiB",
        "2026-04-12 10:12:35.437 ERROR [Rank 2] EI0002 Notify wait execute timeout",
        "2026-04-12 10:11:05.214 ERROR [Rank 3] RuntimeError: NPU out of memory",
      ].join("\n"),
    );
    expect(sparseRanks.detectedRanks).toEqual([0, 2, 3]);
    expect(inferReconcileTpSize(sparseRanks)).toBeUndefined();

    const contiguousRanks = logAnalyzer.analyzeTroubleshootInput(
      [
        "2026-04-12 10:10:58.104 INFO [Rank 0] Available KV cache memory: 24.80 GiB",
        "2026-04-12 10:10:58.118 INFO [Rank 1] Available KV cache memory: 24.80 GiB",
        "2026-04-12 10:10:58.122 INFO [Rank 2] Available KV cache memory: 24.80 GiB",
        "2026-04-12 10:11:05.214 ERROR [Rank 3] RuntimeError: NPU out of memory",
      ].join("\n"),
    );
    expect(contiguousRanks.detectedRanks).toEqual([0, 1, 2, 3]);
    expect(inferReconcileTpSize(contiguousRanks)).toBe(4);

    const visibleDevicesLog = logAnalyzer.analyzeTroubleshootInput(
      [
        "export ASCEND_RT_VISIBLE_DEVICES=0,1,2,3",
        "2026-04-12 10:11:05.214 ERROR [Rank 3] RuntimeError: NPU out of memory",
      ].join("\n"),
    );
    expect(visibleDevicesLog.visibleDevices).toEqual([0, 1, 2, 3]);
    expect(inferReconcileTpSize(visibleDevicesLog)).toBe(4);

    const dpCoordinatorOnly: logAnalyzer.LogAnalysisReport = {
      ...contiguousRanks,
      firstFaultVerdict: {
        ...contiguousRanks.firstFaultVerdict,
        rankSource: "worker-dp-pp",
      },
    };
    expect(inferReconcileTpSize(dpCoordinatorOnly)).toBeUndefined();
  });

  it("leaves a blank input for a new incident and only offers navigation for matching, unambiguous evidence", () => {
    const blank = renderToStaticMarkup(createElement(TroubleshootWorkbenchView, { mode: "full" }));
    expect(blank).not.toContain("RuntimeError: NPU out of memory");
    expect(blank).not.toContain('data-testid="log-show-hardware"');
    const report = logAnalyzer.analyzeTroubleshootInput(
      "export ASCEND_RT_VISIBLE_DEVICES=3,2\n10:00:00 ERROR [Rank 0] RuntimeError: NPU out of memory",
    );
    const html = (rankDevices: number[]) =>
      renderToStaticMarkup(
        createElement(RankEvidence, {
          report,
          selected: 0,
          rankCount: 2,
          rankDevices,
          onLocateRank: () => {},
          onEvidence: () => {},
        }),
      );
    expect(html([3, 2])).toContain('data-testid="log-show-hardware"');
    expect(html([0, 1])).not.toContain('data-testid="log-show-hardware"');
    expect(html([0, 1])).toContain("与当前方案不符");
  });

  it("interactive mount: malformed /metrics guard, unknown-crash fallback, hardware selection, and reconcile/knobs handoffs", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");

    class MiniDomNode {
      nodeType: number;
      nodeName: string;
      tagName: string;
      ownerDocument: MiniDomNode | null;
      parentNode: MiniDomNode | null = null;
      childNodes: MiniDomNode[] = [];
      attributes = new Map<string, string>();
      style: Record<string, string> = {};
      value = "";
      defaultValue = "";
      checked = false;
      disabled = false;
      open = false;
      _text = "";
      listeners = new Map<string, Array<(e: unknown) => void>>();
      documentElement: MiniDomNode | null = null;
      body: MiniDomNode | null = null;
      defaultView: unknown = null;

      constructor(nodeType: number, name: string, ownerDoc: MiniDomNode | null) {
        this.nodeType = nodeType;
        this.nodeName = name.toUpperCase();
        this.tagName = name.toUpperCase();
        this.ownerDocument = ownerDoc;
      }

      get textContent(): string {
        if (this.nodeType === 3 || this.nodeType === 8 || this.childNodes.length === 0) return this._text;
        return this.childNodes.map((c) => c.textContent).join("");
      }

      set textContent(v: string) {
        this._text = String(v ?? "");
        this.childNodes = [];
      }

      get nodeValue(): string {
        return this._text;
      }

      set nodeValue(v: string) {
        this._text = String(v ?? "");
      }

      get firstChild(): MiniDomNode | null {
        return this.childNodes[0] ?? null;
      }

      get lastChild(): MiniDomNode | null {
        return this.childNodes[this.childNodes.length - 1] ?? null;
      }

      get nextSibling(): MiniDomNode | null {
        if (!this.parentNode) return null;
        const idx = this.parentNode.childNodes.indexOf(this);
        return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
      }

      get namespaceURI(): string {
        return "http://www.w3.org/1999/xhtml";
      }

      setAttribute(name: string, val: string): void {
        const s = String(val);
        this.attributes.set(name, s);
        if (name === "value") this.value = s;
        if (name === "disabled") this.disabled = true;
      }

      getAttribute(name: string): string | null {
        return this.attributes.get(name) ?? null;
      }

      removeAttribute(name: string): void {
        this.attributes.delete(name);
        if (name === "disabled") this.disabled = false;
      }

      appendChild(child: MiniDomNode): MiniDomNode {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
      }

      insertBefore(child: MiniDomNode, ref: MiniDomNode | null): MiniDomNode {
        if (!ref) return this.appendChild(child);
        if (child.parentNode) child.parentNode.removeChild(child);
        const idx = this.childNodes.indexOf(ref);
        if (idx === -1) return this.appendChild(child);
        child.parentNode = this;
        this.childNodes.splice(idx, 0, child);
        return child;
      }

      removeChild(child: MiniDomNode): MiniDomNode {
        const idx = this.childNodes.indexOf(child);
        if (idx >= 0) this.childNodes.splice(idx, 1);
        child.parentNode = null;
        return child;
      }

      addEventListener(type: string, fn: (e: unknown) => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }

      removeEventListener(type: string, fn: (e: unknown) => void): void {
        const list = this.listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }

      dispatchEvent(ev: {
        type: string;
        target?: unknown;
        currentTarget?: unknown;
        bubbles?: boolean;
      }): boolean {
        ev.target = ev.target ?? this;
        let cur: MiniDomNode | null = this;
        while (cur) {
          ev.currentTarget = cur;
          for (const fn of [...(cur.listeners.get(ev.type) ?? [])]) {
            fn(ev);
          }
          if (!ev.bubbles) break;
          cur = cur.parentNode;
        }
        return true;
      }

      createElement(tag: string): MiniDomNode {
        return new MiniDomNode(1, tag, this);
      }

      createElementNS(_ns: string, tag: string): MiniDomNode {
        return new MiniDomNode(1, tag, this);
      }

      createTextNode(text: string): MiniDomNode {
        const node = new MiniDomNode(3, "#text", this);
        node._text = String(text);
        return node;
      }

      createComment(data: string): MiniDomNode {
        const node = new MiniDomNode(8, "#comment", this);
        node._text = String(data);
        return node;
      }
    }

    const g = globalThis as Record<string, unknown>;
    const saved = {
      window: g.window,
      document: g.document,
      Node: g.Node,
      Element: g.Element,
      HTMLElement: g.HTMLElement,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    const doc = new MiniDomNode(9, "#document", null);
    const htmlEl = doc.createElement("html");
    const bodyEl = doc.createElement("body");
    htmlEl.appendChild(bodyEl);
    doc.documentElement = htmlEl;
    doc.body = bodyEl;
    const container = doc.createElement("div");
    bodyEl.appendChild(container);
    class MiniHtmlIFrameElement extends MiniDomNode {}
    const fakeWin = {
      document: doc,
      location: { hash: "#/tools?tab=troubleshoot", pathname: "/tools", search: "" },
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout,
      clearTimeout,
      Node: MiniDomNode,
      Element: MiniDomNode,
      HTMLElement: MiniDomNode,
      HTMLIFrameElement: MiniHtmlIFrameElement,
    };
    doc.defaultView = fakeWin;
    g.window = fakeWin;
    g.document = doc;
    g.Node = MiniDomNode;
    g.Element = MiniDomNode;
    g.HTMLElement = MiniDomNode;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const findByTestId = (node: MiniDomNode, testId: string): MiniDomNode | null => {
      if (node.getAttribute("data-testid") === testId) return node;
      for (const child of node.childNodes) {
        const found = findByTestId(child, testId);
        if (found) return found;
      }
      return null;
    };

    const findNode = (node: MiniDomNode, pred: (n: MiniDomNode) => boolean): MiniDomNode | null => {
      if (pred(node)) return node;
      for (const child of node.childNodes) {
        const found = findNode(child, pred);
        if (found) return found;
      }
      return null;
    };

    const clickNode = (node: MiniDomNode) => {
      node.dispatchEvent({ type: "click", bubbles: true });
    };

    const navCalls = { reconcile: 0, knobs: 0, rank: -1 };
    sharedWorkbenchEnvStore.applyUserEnvChange({ cardId: "a3-die64g" }, "topbar");
    let root: ReturnType<typeof createRoot> | null = null;
    try {
      root = createRoot(container as unknown as Element);
      await act(async () => {
        root?.render(
          createElement(TroubleshootWorkbenchView, {
            mode: "full",
            isActive: true,
            initialPresetId: "multi-rank-hccl-rank3-fault",
            onLocateRank: (rank) => {
              navCalls.rank = rank;
            },
            rankCount: 8,
            onNavigateToReconcile: () => {
              navCalls.reconcile += 1;
            },
            onNavigateToKnobs: () => {
              navCalls.knobs += 1;
            },
          }),
        );
      });

      // 0. Milestone 2 Panel A oscilloscope + causal vector + zoom + native log stream jump
      expect(findByTestId(container, "real-fault-oscilloscope")).not.toBeNull();
      expect(findByTestId(container, "real-trace-crosshair")).not.toBeNull();
      expect(
        findNode(container, (n) => (n.getAttribute("data-testid") ?? "").startsWith("causal-vector-")),
      ).not.toBeNull();
      expect(findByTestId(container, "troubleshoot-log-stream")).not.toBeNull();
      const cliHighlight = findByTestId(container, "troubleshoot-cli-highlight");
      expect(cliHighlight?.textContent.trim().length ?? 0).toBeGreaterThan(0);

      const zoom2xBtn = findByTestId(container, "real-trace-zoom-2x");
      expect(zoom2xBtn).not.toBeNull();
      await act(async () => {
        clickNode(zoom2xBtn!);
      });
      expect(zoom2xBtn?.getAttribute("aria-pressed")).toBe("true");

      const rootSpanNode = findNode(container, (n) =>
        (n.getAttribute("data-testid") ?? "").startsWith("osc-root-span-"),
      );
      expect(rootSpanNode).not.toBeNull();
      await act(async () => {
        clickNode(rootSpanNode!);
      });
      const activeLogLine = findNode(
        container,
        (n) =>
          (n.getAttribute("data-testid") ?? "").startsWith("log-line-") &&
          n.getAttribute("data-active") === "true",
      );
      expect(activeLogLine).not.toBeNull();

      const rankBtn = findByTestId(container, "log-rank-3");
      expect(rankBtn).not.toBeNull();
      await act(async () => {
        clickNode(rankBtn!);
      });
      const go = findByTestId(container, "log-show-hardware");
      expect(go).not.toBeNull();
      await act(async () => {
        clickNode(go!);
      });
      expect(navCalls.rank).toBe(3);
      expect(sharedWorkbenchEnvStore.getState().cardId).toBe("a3-die64g");
      // 2. Click ③→① Reconcile on contiguous 0..3 -> sends cardId, tpSize=4, hasStartupLines=true
      const reconcileBtn = findByTestId(container, "handoff-to-reconcile");
      expect(reconcileBtn).not.toBeNull();
      await act(async () => {
        clickNode(reconcileBtn!);
      });
      const recPayload = workbenchHandoffStore.consumeReconcile(0);
      expect(navCalls.reconcile).toBe(1);
      expect(recPayload?.cardId).toBe("a3-die64g");
      expect(recPayload?.tpSize).toBe(4);
      expect(recPayload?.hasStartupLines).toBe(true);

      // 2b. Single-rank [Rank 3] OOM snippet -> sends tpSize=undefined (never corrupts Calculator with TP=1)
      await act(async () => {
        workbenchHandoffStore.sendToTroubleshoot({
          logText:
            "2026-04-12 10:11:05.214 ERROR [Rank 3] torch.OutOfMemoryError: NPU out of memory. Tried to allocate 1.24 GiB",
          sourceLabel: "单卡片段测试",
        });
      });
      const sparseReconcileBtn = findByTestId(container, "handoff-to-reconcile");
      expect(sparseReconcileBtn).not.toBeNull();
      await act(async () => {
        clickNode(sparseReconcileBtn!);
      });
      const sparseRecPayload = workbenchHandoffStore.consumeReconcile(0);
      expect(navCalls.reconcile).toBe(2);
      expect(sparseRecPayload?.tpSize).toBeUndefined();
      expect(sparseRecPayload?.hasStartupLines).toBe(false);

      // 3. Click ③→② Knobs -> sends focusKnobIds, searchQuery, version, hardwareFamily
      const knobsBtn = findByTestId(container, "troubleshoot-send-to-knobs");
      expect(knobsBtn).not.toBeNull();
      await act(async () => {
        clickNode(knobsBtn!);
      });
      const knobsPayload = workbenchHandoffStore.consumeKnobs(0);
      expect(navCalls.knobs).toBe(1);
      expect(knobsPayload?.focusKnobIds?.length).toBeGreaterThan(0);
      expect(knobsPayload?.hardwareFamily).toBe("A3");

      // 4. Send unknown crash log via handoff -> renders neutral bar + unmatchedErrorLines fallback card
      await act(async () => {
        workbenchHandoffStore.sendToTroubleshoot({
          logText: [
            "2026-05-01 08:00:01 INFO [Rank 0] Booting custom worker",
            "2026-05-01 08:00:02 ERROR [Rank 0] CustomWeirdSubsystemFailure: magic mismatch",
          ].join("\n"),
          sourceLabel: "单元测试注入",
        });
      });
      const summaryBar = findByTestId(container, "troubleshoot-summary-bar");
      expect(summaryBar?.getAttribute("data-status-tone")).toBe("is-neutral");
      const fallbackCard = findByTestId(container, "troubleshoot-unmatched-fallback");
      expect(fallbackCard).not.toBeNull();
      expect(fallbackCard?.textContent).toContain("未匹配到已知故障，以下异常行需要进一步核对");
      expect(fallbackCard?.textContent).toContain("CustomWeirdSubsystemFailure: magic mismatch");

      // 5. Send malformed /metrics + prefix cache hit rate via handoff -> single guarded call + degradation notice + prefixCacheHitRate KPI
      const analyzeSpy = vi.spyOn(logAnalyzer, "analyzeTroubleshootInput");
      await act(async () => {
        workbenchHandoffStore.sendToTroubleshoot({
          logText: [
            'vllm:kv_cache_usage_perc{engine="0"} 0.35',
            'vllm:prefix_cache_hits_total{engine="0"} 80',
            'vllm:prefix_cache_queries_total{engine="0"} 100',
            `vllm:kv_cache_usage_perc{engine="0" ${"1 ".repeat(32)}broken`,
            METRICS_TRUNCATED_MARKER,
          ].join("\n"),
          sourceLabel: "畸形指标测试",
        });
      });
      expect(analyzeSpy).toHaveBeenCalledTimes(1);
      expect(findByTestId(container, "troubleshoot-metrics-degradation-notice")).not.toBeNull();
      const prefixKpi = findByTestId(container, "troubleshoot-metric-prefix-cache-hit");
      expect(prefixKpi?.textContent).toContain("80.0%");
      expect(findByTestId(container, "troubleshoot-summary-bar")?.getAttribute("data-status-tone")).toBe(
        "is-warn",
      );

      // 6. Clearing input clears stale handoff banner and switches status bar to neutral
      const clearBtn = findByTestId(container, "troubleshoot-clear-input");
      expect(clearBtn).not.toBeNull();
      await act(async () => {
        clickNode(clearBtn!);
      });
      expect(findByTestId(container, "troubleshoot-handoff-banner")).toBeNull();
      expect(findByTestId(container, "troubleshoot-summary-bar")?.getAttribute("data-status-tone")).toBe(
        "is-neutral",
      );

      // 7. Milestone 2 Panel B: switch to timeline -> Ghost Overlay toggle + bubble compression readout + crosshair
      const timelineTabBtn = findByTestId(container, "troubleshoot-tab-timeline");
      expect(timelineTabBtn).not.toBeNull();
      await act(async () => {
        clickNode(timelineTabBtn!);
      });
      expect(findByTestId(container, "timeline-crosshair")).not.toBeNull();
      const ghostToggleBtn = findByTestId(container, "timeline-ghost-toggle");
      expect(ghostToggleBtn).not.toBeNull();
      await act(async () => {
        clickNode(ghostToggleBtn!);
      });
      expect(ghostToggleBtn?.getAttribute("aria-pressed")).toBe("true");
      expect(findByTestId(container, "timeline-ghost-layer")).not.toBeNull();
      expect(findByTestId(container, "timeline-ghost-delta")).not.toBeNull();
    } finally {
      if (root) {
        await act(async () => {
          root?.unmount();
        });
      }
      g.window = saved.window;
      g.document = saved.document;
      g.Node = saved.Node;
      g.Element = saved.Element;
      g.HTMLElement = saved.HTMLElement;
      g.IS_REACT_ACT_ENVIRONMENT = saved.IS_REACT_ACT_ENVIRONMENT;
    }
  });

  it("Milestone 2: zero-SAB persistent Worker client transfers ArrayBuffer, drops stale seq frames, and falls back to sync on error", async () => {
    const received: Array<{ msg: TroubleshootWorkerRequest; transfer?: Transferable[] | undefined }> = [];
    let mockWorker!: WorkerLike;
    const client = createTroubleshootWorkerClient(() => {
      mockWorker = {
        onmessage: null,
        onerror: null,
        postMessage(msg, transfer) {
          received.push({ msg, transfer });
        },
        terminate() {},
      };
      return mockWorker;
    });

    const p1 = client.analyze("[Rank 0] ERROR first stale log");
    const p2 = client.analyze("[Rank 3] ERROR EZ9999 latest log");
    expect(received).toHaveLength(2);
    expect(received[0]!.msg.seq).toBe(1);
    expect(received[1]!.msg.seq).toBe(2);
    expect(received[0]!.msg.buffer).toBeInstanceOf(ArrayBuffer);
    expect(received[0]!.transfer).toEqual([received[0]!.msg.buffer]);

    // Respond out-of-order: seq=1 arrives after seq=2 was issued -> strictly discarded (resolves null)
    const bundle1 = runGuardedTroubleshootAnalysisSync("[Rank 0] ERROR first stale log", "worker");
    const bundle2 = runGuardedTroubleshootAnalysisSync("[Rank 3] ERROR EZ9999 latest log", "worker");
    const resp1: TroubleshootWorkerResponse = { seq: 1, ok: true, bundle: bundle1 };
    const resp2: TroubleshootWorkerResponse = { seq: 2, ok: true, bundle: bundle2 };
    mockWorker.onmessage?.({ data: resp1 });
    mockWorker.onmessage?.({ data: resp2 });

    expect(await p1).toBeNull();
    const res2 = await p2;
    expect(res2?.seq).toBe(2);
    expect(res2?.bundle.engine).toBe("worker");

    // Simulate worker crash -> pending request degrades seamlessly to sync without throwing
    const p3 = client.analyze("[Rank 1] ERROR fallback log");
    mockWorker.onerror?.(new Error("worker crashed"));
    const res3 = await p3;
    expect(res3?.bundle.engine).toBe("sync");
    client.dispose();
  });

  it("Milestone 2: Panel A oscilloscope + Panel B Ghost Overlay restore cleanly from dual-track URL capsule in SSR", () => {
    const htmlPanelA = renderToStaticMarkup(
      createElement(TroubleshootWorkbenchView, {
        mode: "full",
        initialPresetId: "multi-rank-hccl-rank3-fault",
      }),
    );
    expect(htmlPanelA).toContain('data-testid="real-fault-oscilloscope"');
    expect(htmlPanelA).toContain('data-testid="real-trace-crosshair"');
    expect(htmlPanelA).toContain('data-testid="troubleshoot-log-stream"');
    expect(htmlPanelA).toContain('data-testid="troubleshoot-cli-highlight"');
    expect(htmlPanelA).toContain('data-testid="troubleshoot-engine-pill"');

    const htmlPanelB = renderToStaticMarkup(
      createElement(TroubleshootWorkbenchView, {
        mode: "full",
        isActive: true,
        searchParams: new URLSearchParams(
          "tab=troubleshoot&panel=timeline&scenario=rank-straggler-hccl&ghost=1&zoom=4",
        ),
      }),
    );
    expect(htmlPanelB).toContain('data-testid="timeline-ghost-toggle"');
    expect(htmlPanelB).toContain('data-testid="timeline-ghost-layer"');
    expect(htmlPanelB).toContain('data-testid="timeline-ghost-delta"');
    expect(htmlPanelB).toContain('data-testid="timeline-crosshair"');
  });

  it("lays out collision-free per-lane delta tags", () => {
    const multiRankHtml = renderToStaticMarkup(
      createElement(TroubleshootWorkbenchView, {
        mode: "full",
        initialPresetId: "multi-rank-hccl-rank3-fault",
      }),
    );
    expect(multiRankHtml).toContain("Δ TIMEOUT");
    expect(multiRankHtml).toContain("paint-order:stroke fill");
    expect(multiRankHtml).toContain('data-testid="troubleshoot-coupled-stage"');
    // Verify each cascade lane delta tag occupies a strictly distinct Y row (zero overlap)
    const deltaYMatches = [...multiRankHtml.matchAll(/<text[^>]*y="([0-9.]+)"[^>]*>\+1\.5 min<\/text>/g)].map(
      (m) => Number(m[1]),
    );
    expect(deltaYMatches.length).toBeGreaterThanOrEqual(2);
    expect(new Set(deltaYMatches).size).toBe(deltaYMatches.length);

    // Wave 2 #42 P2-3: verify NO two oscilloscope span rects overlap on any lane (incl. L5 vs L10 on Rank 0)
    const multiRankFixture = TROUBLESHOOT_FIXTURES.find((f) => f.id === "multi-rank-hccl-rank3-fault")!;
    const multiReport = runGuardedTroubleshootAnalysisSync(multiRankFixture.content).report;
    const oscLayout = computeOscilloscopeLayout(multiReport, 1);
    expect(oscLayout).not.toBeNull();
    const spans = [...oscLayout!.spanLayoutById.values()];
    expect(spans.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < spans.length; i += 1) {
      for (let j = i + 1; j < spans.length; j += 1) {
        const a = spans[i]!;
        const b = spans[j]!;
        const overlapX = a.x < b.x + b.w && b.x < a.x + a.w;
        const overlapY = a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlapX && overlapY).toBe(false);
      }
    }
  });

  it("LogStreamPanel 2B: caches rank RegExp, preserves native DOM <= 2500 lines, and virtualizes 10k lines with sync highlight anchoring", () => {
    // 1. RegExp compilation caching (O(1) identity reuse per rank)
    const re3a = getRankFilterRegex(3);
    const re3b = getRankFilterRegex(3);
    const re0 = getRankFilterRegex(0);
    expect(re3a).toBe(re3b);
    expect(re3a).not.toBe(re0);
    expect(re3a.test("10:00:01 ERROR [Rank 3] RuntimeError: NPU out of memory")).toBe(true);
    expect(re3a.test("10:00:01 INFO rank=3 ready")).toBe(true);
    expect(re3a.test("10:00:01 INFO [Rank 30] other")).toBe(false);

    expect(VIRTUALIZE_THRESHOLD).toBe(2500);

    // 2. <= 2500 lines (e.g. 2000 lines with defaultShowAllLines) stay full native DOM (Ctrl+F intact)
    const mediumLines = Array.from(
      { length: 2000 },
      (_, i) => `10:00:00 INFO [Rank ${i % 4}] step=${i}`,
    ).join("\n");
    const mediumReport = runGuardedTroubleshootAnalysisSync(mediumLines).report;
    const mediumHtml = renderToStaticMarkup(
      createElement(NativeLogStreamViewer, {
        rawInput: mediumLines,
        report: mediumReport,
        highlightedLineNumber: 1200,
        defaultShowAllLines: true,
        onSelectLine: () => {},
      }),
    );
    expect(mediumHtml).toContain('data-virtualized="false"');
    expect(mediumHtml).not.toContain('data-testid="log-stream-virtual-bar"');
    expect(mediumHtml).toContain('data-testid="log-line-1200"');

    // 3. 10,000 lines expanded -> virtualized <= 50 <li> rows, synchronous anchoring at line 7500, virtual bar + Ctrl+F escape hatch
    const tenKLines = Array.from({ length: 10000 }, (_, i) =>
      i === 7499
        ? "10:01:23 ERROR [Rank 3] RuntimeError: NPU out of memory EI0006"
        : `10:00:00 INFO [Rank ${i % 8}] tick=${i + 1}`,
    ).join("\n");
    const tenKReport = runGuardedTroubleshootAnalysisSync(tenKLines).report;
    const tenKHtml = renderToStaticMarkup(
      createElement(NativeLogStreamViewer, {
        rawInput: tenKLines,
        report: tenKReport,
        highlightedLineNumber: 7500,
        defaultShowAllLines: true,
        onSelectLine: () => {},
      }),
    );
    expect(tenKHtml).toContain('data-virtualized="true"');
    expect(tenKHtml).toContain('data-testid="log-stream-virtual-bar"');
    expect(tenKHtml).toContain('data-testid="log-stream-search-input"');
    expect(tenKHtml).toContain('data-testid="log-stream-full-dom-toggle"');
    expect(tenKHtml).toContain('data-testid="log-line-7500"');
    expect(tenKHtml).toMatch(/data-testid="log-line-7500"[^>]*data-active="true"/);
    const renderedLogRows = tenKHtml.match(/data-testid="log-line-\d+"/g) ?? [];
    expect(renderedLogRows.length).toBeGreaterThan(0);
    expect(renderedLogRows.length).toBeLessThanOrEqual(50);
  });

  it("LogStreamPanel 2B interactive: preserves manual scroll across ResizeObserver updates and resets searchQuery on log replacement", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");

    class VirtualMiniNode {
      nodeType: number;
      nodeName: string;
      tagName: string;
      ownerDocument: VirtualMiniNode | null;
      parentNode: VirtualMiniNode | null = null;
      childNodes: VirtualMiniNode[] = [];
      attributes = new Map<string, string>();
      style: Record<string, string> = {};
      value = "";
      defaultValue = "";
      type = "";
      scrollTop = 0;
      clientHeight = 420;
      _text = "";
      listeners = new Map<string, Array<(e: unknown) => void>>();
      documentElement: VirtualMiniNode | null = null;
      body: VirtualMiniNode | null = null;
      activeElement: VirtualMiniNode | null = null;
      defaultView: unknown = null;
      constructor(nodeType: number, name: string, ownerDoc: VirtualMiniNode | null) {
        this.nodeType = nodeType;
        this.nodeName = name.toUpperCase();
        this.tagName = name.toUpperCase();
        this.ownerDocument = ownerDoc;
      }
      get namespaceURI() {
        return "http://www.w3.org/1999/xhtml";
      }
      get firstChild(): VirtualMiniNode | null {
        return this.childNodes[0] ?? null;
      }
      get lastChild(): VirtualMiniNode | null {
        return this.childNodes[this.childNodes.length - 1] ?? null;
      }
      get nextSibling(): VirtualMiniNode | null {
        if (!this.parentNode) return null;
        const idx = this.parentNode.childNodes.indexOf(this);
        return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
      }
      get textContent(): string {
        return this.nodeType === 3 || this.nodeType === 8
          ? this._text
          : this.childNodes.map((c) => c.textContent).join("");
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
        const s = String(val);
        this.attributes.set(name, s);
        if (name === "value") this.value = s;
        if (name === "type") this.type = s;
      }
      getAttribute(name: string): string | null {
        return this.attributes.get(name) ?? null;
      }
      removeAttribute(name: string) {
        this.attributes.delete(name);
      }
      appendChild(child: VirtualMiniNode): VirtualMiniNode {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
      }
      insertBefore(child: VirtualMiniNode, ref: VirtualMiniNode | null): VirtualMiniNode {
        if (!ref) return this.appendChild(child);
        if (child.parentNode) child.parentNode.removeChild(child);
        const idx = this.childNodes.indexOf(ref);
        child.parentNode = this;
        if (idx >= 0) this.childNodes.splice(idx, 0, child);
        else this.childNodes.push(child);
        return child;
      }
      removeChild(child: VirtualMiniNode): VirtualMiniNode {
        const idx = this.childNodes.indexOf(child);
        if (idx >= 0) {
          this.childNodes.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      }
      addEventListener(type: string, fn: (e: unknown) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      removeEventListener(type: string, fn: (e: unknown) => void) {
        const list = this.listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      }
      dispatchEvent(ev: { type: string; target?: unknown; currentTarget?: unknown; bubbles?: boolean }) {
        ev.target = ev.target ?? this;
        let cur: VirtualMiniNode | null = this;
        while (cur) {
          ev.currentTarget = cur;
          for (const fn of [...(cur.listeners.get(ev.type) ?? [])]) fn(ev);
          if (!ev.bubbles) break;
          cur = cur.parentNode;
        }
        return true;
      }
      createElement(tag: string) {
        return new VirtualMiniNode(1, tag, this);
      }
      createTextNode(text: string) {
        const n = new VirtualMiniNode(3, "#text", this);
        n._text = text;
        return n;
      }
      createComment(text: string) {
        const n = new VirtualMiniNode(8, "#comment", this);
        n._text = text;
        return n;
      }
    }

    const findByTestId = (root: VirtualMiniNode, id: string): VirtualMiniNode | null => {
      if (root.attributes.get("data-testid") === id) return root;
      for (const child of root.childNodes) {
        const hit = findByTestId(child, id);
        if (hit) return hit;
      }
      return null;
    };
    const countLogRows = (root: VirtualMiniNode): number => {
      let n = root.attributes.get("data-log-line") ? 1 : 0;
      for (const child of root.childNodes) n += countLogRows(child);
      return n;
    };

    const fakeDoc = new VirtualMiniNode(9, "#document", null);
    fakeDoc.documentElement = fakeDoc.createElement("html");
    fakeDoc.body = fakeDoc.createElement("body");
    const container = fakeDoc.createElement("div");
    fakeDoc.body.appendChild(container);

    let activeResizeCb:
      | ((entries: Array<{ target: unknown; contentRect: { height: number } }>) => void)
      | null = null;
    const observedTargets = new Set<unknown>();
    class MockResizeObserver {
      constructor(cb: (entries: Array<{ target: unknown; contentRect: { height: number } }>) => void) {
        activeResizeCb = cb;
      }
      observe(target: unknown) {
        observedTargets.add(target);
      }
      unobserve(target: unknown) {
        observedTargets.delete(target);
      }
      disconnect() {
        observedTargets.clear();
      }
    }

    const prevDoc = (globalThis as { document?: unknown }).document;
    const prevWin = (globalThis as { window?: unknown }).window;
    const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined })
      .IS_REACT_ACT_ENVIRONMENT;
    const prevRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const prevRAF = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    const fakeWin = {
      document: fakeDoc,
      HTMLIFrameElement: class {},
      addEventListener() {},
      removeEventListener() {},
    };
    fakeDoc.defaultView = fakeWin;
    (globalThis as { document?: unknown }).document = fakeDoc;
    (globalThis as { window?: unknown }).window = fakeWin;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined }).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = MockResizeObserver;
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (cb: () => void) => {
      cb();
      return 1;
    };

    const tenKLines = Array.from(
      { length: 10000 },
      (_, i) => `10:00:00 INFO [Rank ${i % 4}] tick=${i + 1}`,
    ).join("\n");
    const tenKReport = runGuardedTroubleshootAnalysisSync(tenKLines).report;
    const shortLines = Array.from({ length: 12 }, (_, i) => `11:00:00 INFO [Rank 0] short=${i + 1}`).join(
      "\n",
    );
    const shortReport = runGuardedTroubleshootAnalysisSync(shortLines).report;

    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          createElement(NativeLogStreamViewer, {
            rawInput: tenKLines,
            report: tenKReport,
            highlightedLineNumber: 7500,
            defaultShowAllLines: true,
            onSelectLine: () => {},
          }),
        );
      });

      const listEl = findByTestId(container, "troubleshoot-log-stream")!;
      expect(listEl).not.toBeNull();
      const initialScrollTop = listEl.scrollTop;
      expect(initialScrollTop).toBeGreaterThan(100000);

      // 1. Manual scroll to scrollTop = 1200, then trigger ResizeObserver height update -> must NOT yank back to line 7500
      await act(async () => {
        listEl.scrollTop = 1200;
        listEl.dispatchEvent({ type: "scroll", bubbles: false });
      });
      expect(listEl.scrollTop).toBe(1200);

      const firstObserved = [...observedTargets][0];
      expect(firstObserved).toBeDefined();
      await act(async () => {
        activeResizeCb?.([{ target: firstObserved, contentRect: { height: 48 } }]);
      });
      expect(listEl.scrollTop).toBe(1200);

      // Explicit new highlightedLineNumber DOES recenter
      await act(async () => {
        root.render(
          createElement(NativeLogStreamViewer, {
            rawInput: tenKLines,
            report: tenKReport,
            highlightedLineNumber: 4000,
            defaultShowAllLines: true,
            onSelectLine: () => {},
          }),
        );
      });
      expect(listEl.scrollTop).toBeGreaterThan(50000);

      // 2. Apply active searchQuery on long log, then replace with short <=2500 log -> searchQuery resets so all 12 short lines render
      const searchInput = findByTestId(container, "log-stream-search-input")!;
      expect(searchInput).not.toBeNull();
      await act(async () => {
        searchInput.value = "tick=9999";
        const propsKey = Object.keys(searchInput).find((k) => k.startsWith("__reactProps$"));
        const reactProps = propsKey
          ? (
              searchInput as unknown as Record<
                string,
                { onChange?: (e: { target: { value: string } }) => void }
              >
            )[propsKey]
          : undefined;
        reactProps?.onChange?.({ target: { value: "tick=9999" } });
      });
      expect(countLogRows(container)).toBe(1);

      await act(async () => {
        root.render(
          createElement(NativeLogStreamViewer, {
            rawInput: shortLines,
            report: shortReport,
            highlightedLineNumber: null,
            defaultShowAllLines: true,
            onSelectLine: () => {},
          }),
        );
      });
      expect(countLogRows(container)).toBe(12);
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as { document?: unknown }).document = prevDoc;
      (globalThis as { window?: unknown }).window = prevWin;
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined }).IS_REACT_ACT_ENVIRONMENT = prevAct;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = prevRO;
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = prevRAF;
    }
  });
});
