import { performance } from "node:perf_hooks";
import precomputedConstellationCoords from "virtual:wiki-constellation-layout";
import { pages as homeDirectoryPages } from "virtual:wiki-home-directory-meta";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensurePage, ensureWikiGraph, getPage, getReaderState, listPages } from "../../content/wiki/index";
import type { CompiledNode, WikiGraphEdge } from "../../content/wiki/schema";
import { syncObsidianSvgDom } from "../../content/wiki/svg-obsidian";
import { buildToc } from "../../content/wiki/toc";
import {
  clearBuildTrustedSvgRegistryForTest,
  registerBuildTrustedSvg,
  TRUSTED_SVG_SCOPE_PLACEHOLDER,
} from "../../content/wiki/trusted-svg";
import { resolveSafeDiagramSvg } from "../../content/wiki/WikiDiagram";
import { buildHardwareDeployHrefFromCommand } from "../model/hardwareDeployOverlay";
import {
  preloadGltfBuffer,
  prewarmWikiArticle,
  resetRoutePreloadForTest,
  takePreloadedGltfBuffer,
} from "../routePreload";
import {
  createConfiguredGLTFLoader,
  preloadDracoDecoder,
  resetSharedDracoLoaderForTest,
} from "../three/gltfLoader";
import { CompiledHastView, DiagramPageContext, extractSingleVllmServeFenceCommand } from "./CompiledHastView";
import {
  buildConstellationLayout,
  clearConstellationLayoutCacheForTest,
  DEFAULT_PARAM_HUB_IDS,
} from "./causalConstellationLayout";
import { inferFenceHardwareFamily } from "./inferHardwareFamily";
import { type HeadingThresholdSnapshot, resolveActiveHeadingFromSnapshot } from "./PageToc";
import {
  acquireCanvasSlot,
  getActiveCanvasSlotCount,
  getReleasingCanvasSlotCount,
  getReservedCanvasSlotCount,
  MAX_ACTIVE_CANVAS_SLOTS,
  releaseCanvasSlot,
  reserveCanvasSlot,
} from "./scene-engine/canvasSlotPool";

function makeMiniHost() {
  const canvas = { width: 100, height: 100 };
  return {
    isConnected: true,
    querySelector(sel: string) {
      return sel === "canvas" ? canvas : null;
    },
    prepend() {},
  } as unknown as HTMLElement;
}

describe("Wave 2 perf invariants: WebGL canvasSlotPool, PageToc, GLTF/Draco preload", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetRoutePreloadForTest();
    resetSharedDracoLoaderForTest();
    clearBuildTrustedSvgRegistryForTest();
  });

  it("finalizes oldest releasing slot synchronously before reserving a 5th WebGL slot", async () => {
    const deferreds: Array<(bmp: ImageBitmap) => void> = [];
    const closedBitmaps: number[] = [];

    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(
        () =>
          new Promise<ImageBitmap>((resolve) => {
            deferreds.push(resolve);
          }),
      ),
    );

    const releasedCounts = new Map<string, number>();
    const ids = ["w2-slot-1", "w2-slot-2", "w2-slot-3", "w2-slot-4"];
    try {
      for (const id of ids) {
        const host = makeMiniHost();
        acquireCanvasSlot({ id, host, evict: () => {} });
      }
      expect(getActiveCanvasSlotCount()).toBe(MAX_ACTIVE_CANVAS_SLOTS);

      for (const id of ids) {
        releaseCanvasSlot(id, true, () => {
          releasedCounts.set(id, (releasedCounts.get(id) ?? 0) + 1);
        });
      }
      expect(getActiveCanvasSlotCount()).toBe(0);
      expect(getReleasingCanvasSlotCount()).toBe(4);

      // Reserving a 5th slot must never let active + reserved + releasing exceed MAX_ACTIVE_CANVAS_SLOTS (4).
      reserveCanvasSlot("w2-slot-5");
      expect(
        getActiveCanvasSlotCount() + getReservedCanvasSlotCount() + getReleasingCanvasSlotCount(),
      ).toBeLessThanOrEqual(MAX_ACTIVE_CANVAS_SLOTS);
      expect(getReleasingCanvasSlotCount()).toBe(3);
      expect(releasedCounts.get("w2-slot-1")).toBe(1);

      // Late bitmap completion for finalized slot-1 must close bitmap and never double-invoke onReleased.
      const fakeBitmap = {
        close: () => closedBitmaps.push(1),
      } as unknown as ImageBitmap;
      deferreds[0]!(fakeBitmap);
      await Promise.resolve();
      await Promise.resolve();
      expect(closedBitmaps).toEqual([1]);
      expect(releasedCounts.get("w2-slot-1")).toBe(1);
    } finally {
      for (const id of [...ids, "w2-slot-5"]) {
        releaseCanvasSlot(id, false);
      }
      for (let i = 1; i < deferreds.length; i++) {
        deferreds[i]!({ close: () => {} } as unknown as ImageBitmap);
      }
      await Promise.resolve();
    }
  });

  it("PageToc resolveActiveHeadingFromSnapshot handles binary search, atBottom + jumped, and non-monotonic fallback", () => {
    const entries = [
      { id: "h1", docTop: 200, threshold: 100 },
      { id: "h2", docTop: 700, threshold: 600 },
      { id: "h3", docTop: 1200, threshold: 1100 },
      { id: "h4", docTop: 1450, threshold: 1350 },
    ];
    const snapshot: HeadingThresholdSnapshot = {
      entries,
      byId: new Map(entries.map((e) => [e.id, e])),
      isMonotonic: true,
      docScrollHeight: 2000,
      viewportHeight: 800,
    };

    expect(resolveActiveHeadingFromSnapshot(snapshot, 0, "")).toBeNull();
    expect(resolveActiveHeadingFromSnapshot(snapshot, 100, "")).toBe("h1");
    expect(resolveActiveHeadingFromSnapshot(snapshot, 599, "")).toBe("h1");
    expect(resolveActiveHeadingFromSnapshot(snapshot, 600, "")).toBe("h2");
    expect(resolveActiveHeadingFromSnapshot(snapshot, 1150, "")).toBe("h3");
    // At bottom (scrollY=1200, viewport=800 -> 2000 >= 1998): visible jumped heading wins.
    expect(resolveActiveHeadingFromSnapshot(snapshot, 1200, "h3")).toBe("h3");
    // At bottom without visible jumped heading: last heading wins.
    expect(resolveActiveHeadingFromSnapshot(snapshot, 1200, "h1")).toBe("h4");
    expect(resolveActiveHeadingFromSnapshot(snapshot, 1200, "")).toBe("h4");

    // Non-monotonic fallback (e.g. mixed scroll-margin-top)
    const nonMonoEntries = [
      { id: "a", docTop: 300, threshold: 250 },
      { id: "b", docTop: 350, threshold: 200 },
    ];
    const nonMono: HeadingThresholdSnapshot = {
      entries: nonMonoEntries,
      byId: new Map(nonMonoEntries.map((e) => [e.id, e])),
      isMonotonic: false,
      docScrollHeight: 2000,
      viewportHeight: 800,
    };
    expect(resolveActiveHeadingFromSnapshot(nonMono, 220, "")).toBe("b");
  });

  it("preloadGltfBuffer deduplicates single fetch -> parseAsync and isolates caller AbortSignals", async () => {
    const payload = new Uint8Array([1, 2, 3, 4]).buffer;
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => payload,
    }));
    vi.stubGlobal("fetch", fetchMock);

    const ac = new AbortController();
    const p1 = preloadGltfBuffer("./models/compute-city.glb", { signal: ac.signal });
    const p2 = preloadGltfBuffer("./models/compute-city.glb");
    ac.abort();
    await expect(p1).rejects.toMatchObject({ name: "AbortError" });
    await expect(p2).resolves.toBe(payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const handle = createConfiguredGLTFLoader();
    const parseSpy = vi.spyOn(handle.loader, "parseAsync").mockResolvedValue({ scene: {} } as never);
    const loadSpy = vi.spyOn(handle.loader, "loadAsync");

    await handle.loadAsync("./models/compute-city.glb");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(parseSpy).toHaveBeenCalledWith(payload, "./models/");
    expect(loadSpy).not.toHaveBeenCalled();
    handle.release();
  });

  it("preloadDracoDecoder holds lease against 30s idle trim and clears cache on failure", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", {});
    vi.stubGlobal("Worker", class FakeWorker {});

    const { DRACOLoader } = await import("three/addons/loaders/DRACOLoader.js");
    let resolveInit!: () => void;
    let initCalls = 0;
    const disposeSpy = vi.spyOn(DRACOLoader.prototype, "dispose").mockImplementation(function (
      this: InstanceType<typeof DRACOLoader>,
    ) {
      return this;
    });
    const initSpy = vi
      .spyOn(DRACOLoader.prototype as unknown as { _initDecoder: () => Promise<void> }, "_initDecoder")
      .mockImplementation(() => {
        initCalls += 1;
        if (initCalls === 1) {
          return new Promise<void>((resolve) => {
            resolveInit = resolve;
          });
        }
        return Promise.reject(new Error("wasm network failed"));
      });

    try {
      const p1 = preloadDracoDecoder("./");
      // Advancing past 30s while decoder init is in flight must NOT dispose sharedDraco.
      await vi.advanceTimersByTimeAsync(35_000);
      expect(disposeSpy).not.toHaveBeenCalled();
      resolveInit();
      await p1;

      // After lease releases with 0 active consumers, idle trim reclaims after 30s.
      await vi.advanceTimersByTimeAsync(31_000);
      expect(disposeSpy).toHaveBeenCalledTimes(1);

      // Failed preload clears cached promise so retry runs fresh.
      await expect(preloadDracoDecoder("./")).rejects.toThrow("wasm network failed");
      await expect(preloadDracoDecoder("./")).rejects.toThrow("wasm network failed");
      expect(initCalls).toBe(3);
    } finally {
      disposeSpy.mockRestore();
      initSpy.mockRestore();
    }
  });

  it("takePreloadedGltfBuffer cleans up failed fetches with zero unhandled rejections and prewarmWikiArticle respects Save-Data", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      let rejectFetch!: (err: Error) => void;
      vi.stubGlobal(
        "fetch",
        vi.fn(
          () =>
            new Promise<never>((_resolve, reject) => {
              rejectFetch = reject;
            }),
        ),
      );
      const p1 = preloadGltfBuffer("./models/aborted-city.glb");
      p1.catch(() => {});
      const taken = takePreloadedGltfBuffer("./models/aborted-city.glb");
      expect(taken).not.toBeNull();
      const caught = taken!.catch((err: unknown) => err);
      rejectFetch(new Error("aborted glb"));
      await expect(caught).resolves.toBeInstanceOf(Error);
      await new Promise((r) => setTimeout(r, 15));
      expect(unhandled).toHaveLength(0);

      // Save-Data must prevent speculative article prewarm from fetching or importing chunks.
      vi.stubGlobal("window", {});
      vi.stubGlobal("navigator", { connection: { saveData: true } });
      const beforePage = getPage("prefix-caching");
      prewarmWikiArticle("prefix-caching");
      await new Promise((r) => setTimeout(r, 15));
      expect(getPage("prefix-caching")).toBe(beforePage);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});

class TestStyle {
  private map = new Map<string, string>();
  get fill() {
    return this.map.get("fill") ?? "";
  }
  set fill(v: string) {
    this.map.set("fill", v);
  }
  get stroke() {
    return this.map.get("stroke") ?? "";
  }
  set stroke(v: string) {
    this.map.set("stroke", v);
  }
  getPropertyValue(prop: string) {
    return this.map.get(prop) ?? "";
  }
  setProperty(prop: string, val: string) {
    this.map.set(prop, val);
  }
  removeProperty(prop: string) {
    this.map.delete(prop);
  }
}

class TestSvgNode {
  tagName: string;
  attrs: Record<string, string>;
  dataset: Record<string, string> = {};
  style = new TestStyle();
  children: TestSvgNode[] = [];
  parentElement: TestSvgNode | null = null;
  childrenAccessed = 0;

  constructor(tag: string, attrs: Record<string, string> = {}, children: TestSvgNode[] = []) {
    this.tagName = tag;
    this.attrs = { ...attrs };
    for (const c of children) {
      c.parentElement = this;
      this.children.push(c);
    }
  }
  getAttribute(name: string) {
    return this.attrs[name] ?? null;
  }
  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
  }
  querySelector(sel: string): TestSvgNode | null {
    if (sel === "svg") return this.tagName === "svg" ? this : (this.children[0] ?? null);
    return null;
  }
}

function collectPreNodes(node: CompiledNode | undefined, out: CompiledNode[]): void {
  if (!node || typeof node !== "object") return;
  if (node.type === "element" && node.tagName === "pre") {
    out.push(node);
    return;
  }
  if ("children" in node && Array.isArray(node.children)) {
    for (const child of node.children) {
      collectPreNodes(child, out);
    }
  }
}

function extractNodeText(node: CompiledNode | undefined): string {
  if (!node || typeof node !== "object") return "";
  if (node.type === "text") return node.value ?? "";
  if ("children" in node && Array.isArray(node.children)) {
    return node.children.map(extractNodeText).join("");
  }
  return "";
}

function extractFenceLang(pre: CompiledNode): string | null {
  if (pre.type !== "element" || !Array.isArray(pre.children)) return null;
  const code = pre.children.find((c) => c.type === "element" && c.tagName === "code");
  if (!code || code.type !== "element") return null;
  const cn = code.properties?.className;
  const list = Array.isArray(cn) ? cn : typeof cn === "string" ? [cn] : [];
  for (const item of list) {
    const m = /^language-([A-Za-z0-9_+-]+)$/.exec(String(item));
    if (m) return m[1]!;
  }
  return null;
}

describe("Wave 2 corpus parity: SVGs, svg-obsidian, reader-store, constellation, serve-fence stamps", () => {
  afterEach(() => {
    clearBuildTrustedSvgRegistryForTest();
  });

  it("trusted-svg registry scopes registered build SVGs verbatim and rejects forged placeholders", () => {
    const trustedTemplate = `<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><defs><marker id="${TRUSTED_SVG_SCOPE_PLACEHOLDER}m1" viewBox="0 0 10 10" refX="5" refY="5"><path d="M0 0 L10 5 L0 10"/></marker></defs><path d="M0 10 L80 10" marker-end="url(#${TRUSTED_SVG_SCOPE_PLACEHOLDER}m1)"/><text x="4" y="16">  A   <tspan>  B  </tspan>  C </text></svg>`;
    const registered = registerBuildTrustedSvg(trustedTemplate, true, "test-hash-0001");
    const fast = resolveSafeDiagramSvg(registered, "scope-a")!;
    expect(fast).toContain('id="wd-scope-a-m1"');
    expect(fast).toContain('marker-end="url(#wd-scope-a-m1)"');
    expect(fast).toContain(">  A   <tspan>  B  </tspan>  C </text>");

    // Untrusted string trying to forge TRUSTED_SVG_SCOPE_PLACEHOLDER must never hit trusted fast path
    const forged = `<svg viewBox="0 0 10 10"><script>alert(1)</script><rect id="${TRUSTED_SVG_SCOPE_PLACEHOLDER}x" onclick="evil()"/></svg>`;
    expect(resolveSafeDiagramSvg(forged, "scope-b")).toBeNull();
  });

  it("svg-obsidian skips untouched Porcelain mounts and is idempotent across repeated Basalt passes", () => {
    const textTeal = new TestSvgNode("text", { fill: "#065f56" });
    const bareText = new TestSvgNode("text", {});
    const textGroup = new TestSvgNode("g", { fill: "#065f56" }, [new TestSvgNode("text", {})]);
    const mixedGroup = new TestSvgNode("g", { fill: "#17211f" }, [
      new TestSvgNode("rect", {}),
      new TestSvgNode("text", {}),
    ]);
    const svg = new TestSvgNode("svg", {}, [textTeal, bareText, textGroup, mixedGroup]);
    const container = {
      querySelector: (sel: string) => (sel === "svg" ? svg : null),
    } as unknown as HTMLElement;

    // Spy on svg.children access on untouched Porcelain mount
    let childReads = 0;
    const origChildren = svg.children;
    Object.defineProperty(svg, "children", {
      get() {
        childReads += 1;
        return origChildren;
      },
      configurable: true,
    });
    syncObsidianSvgDom(container, false);
    expect(childReads).toBe(0);
    expect(svg.dataset.obsPrepared).toBeUndefined();

    // First dark pass
    syncObsidianSvgDom(container, true);
    expect(svg.dataset.obsPrepared).toBe("1");
    expect(textTeal.style.fill).toBe("#5EE2D2");
    expect(bareText.style.fill).toBe("#ECEFF3");
    expect(textGroup.style.fill).toBe("#5EE2D2");
    expect(mixedGroup.style.fill).toBe("#ECEFF3");

    // Repeated dark pass must remain 100% idempotent (must NOT overwrite #5EE2D2 -> #ECEFF3)
    syncObsidianSvgDom(container, true);
    expect(textTeal.style.fill).toBe("#5EE2D2");
    expect(bareText.style.fill).toBe("#ECEFF3");
    expect(textGroup.style.fill).toBe("#5EE2D2");
    expect(mixedGroup.style.fill).toBe("#ECEFF3");

    // Light restore clears all Obsidian overrides and obsPrepared flag
    syncObsidianSvgDom(container, false);
    expect(svg.dataset.obsPrepared).toBeUndefined();
    expect(textTeal.style.fill).toBe("");
    expect(bareText.style.fill).toBe("");
    expect(textGroup.style.fill).toBe("");
    expect(mixedGroup.style.fill).toBe("");
  });

  it("reader-store keeps directoryPages reference stable across ensurePage hydration & matches home-directory-meta", async () => {
    const beforeDir = getReaderState().directoryPages;
    const allPages = listPages();
    expect(homeDirectoryPages.length).toBe(allPages.length);
    expect(homeDirectoryPages.map((p) => p.id)).toEqual(allPages.map((p) => p.id));

    await ensurePage("attention-qkv");
    expect(getPage("attention-qkv")?.compiled).toBeDefined();
    expect(getReaderState().directoryPages).toBe(beforeDir);
  });

  it("virtual:wiki-constellation-layout matches full solver bit-for-bit with large speedup", async () => {
    const pages = listPages();
    const toc = buildToc(pages);
    const graph = await ensureWikiGraph();
    const canonicalByRouteId = new Map<string, string>();
    for (const p of pages) canonicalByRouteId.set(p.id, p.id);
    for (const p of pages) {
      for (const leg of p.legacyIds ?? []) {
        if (!canonicalByRouteId.has(leg)) canonicalByRouteId.set(leg, p.id);
      }
    }
    const seen = new Set<string>();
    const normalizedEdges: WikiGraphEdge[] = [];
    for (const edge of graph.edges) {
      const from = canonicalByRouteId.get(edge.from);
      const to = canonicalByRouteId.get(edge.to);
      if (!from || !to || from === to) continue;
      const key = `${from}\0${to}\0${edge.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      normalizedEdges.push({ from, to, kind: edge.kind, note: edge.note });
    }

    clearConstellationLayoutCacheForTest();
    const tLive0 = performance.now();
    const live = buildConstellationLayout(
      [...pages],
      [...toc],
      [...normalizedEdges],
      new Set(DEFAULT_PARAM_HUB_IDS),
      { bypassPrecomputed: true },
    );
    const liveMs = performance.now() - tLive0;
    expect(live.usedPrecomputed).toBe(false);

    clearConstellationLayoutCacheForTest();
    const tFast0 = performance.now();
    const fast = buildConstellationLayout(
      [...pages],
      [...toc],
      [...normalizedEdges],
      new Set(DEFAULT_PARAM_HUB_IDS),
      { precomputed: precomputedConstellationCoords },
    );
    const fastMs = performance.now() - tFast0;
    expect(fast.usedPrecomputed).toBe(true);

    expect(fast.nodes.length).toBe(live.nodes.length);
    for (let i = 0; i < live.nodes.length; i++) {
      expect(fast.nodes[i]!.id).toBe(live.nodes[i]!.id);
      expect(fast.nodes[i]!.x).toBe(live.nodes[i]!.x);
      expect(fast.nodes[i]!.y).toBe(live.nodes[i]!.y);
    }
    expect(fastMs).toBeLessThan(liveMs);
  });

  it("build-stamped serve fences across the corpus match runtime parser + deploy href 100%", async () => {
    const sampleIds = [
      "ascend-env-and-serve",
      "acl-graph",
      "ascend-config-system",
      "kv-cache-memory-profiling",
      "tensor-parallel",
      "expert-parallel",
      "context-parallel",
      "quantization-methods",
      "glm-5-3-flash-two-node",
      "speculative-decoding",
    ];
    let checkedCompiledFences = 0;
    let checkedApprovedFences = 0;
    let checkedDeployHrefFences = 0;

    for (const id of sampleIds) {
      await ensurePage(id);
      const page = getPage(id);
      if (!page?.compiled) continue;
      const pres: CompiledNode[] = [];
      collectPreNodes(page.compiled, pres);

      for (const pre of pres) {
        if (pre.type !== "element") continue;
        const props = pre.properties ?? {};
        const rawText = extractNodeText(pre);
        const lang = extractFenceLang(pre);
        const runtimeCmd = extractSingleVllmServeFenceCommand(rawText, lang);
        const stamped = props["data-serve-fence-compiled"] === "1";

        if (runtimeCmd) {
          expect(stamped, `${id}: runtime-approved serve fence must be build-stamped`).toBe(true);
          expect(props["data-approved-serve-cmd"]).toBe(runtimeCmd);
          const expectedHw = inferFenceHardwareFamily(runtimeCmd);
          expect(props["data-approved-serve-hw"]).toBe(expectedHw);
          const stampedVer =
            (props["data-approved-serve-ver"] as "v0.34.0" | "main" | undefined) ?? "v0.34.0";
          const expectedHref = buildHardwareDeployHrefFromCommand(runtimeCmd, {
            hardwareFamily: expectedHw,
            version: stampedVer,
            preserveParams: new URLSearchParams({ fromPage: page.fm.id }),
          });
          expect(props["data-approved-deploy-href"] ?? undefined).toBe(expectedHref ?? undefined);
          checkedApprovedFences += 1;
          if (expectedHref) checkedDeployHrefFences += 1;
        } else if (stamped) {
          expect(props["data-approved-serve-cmd"]).toBeUndefined();
          expect(props["data-approved-deploy-href"]).toBeUndefined();
        }
        if (stamped) checkedCompiledFences += 1;
      }

      // Render synchronously via SSR and verify stamped 3D deploy link renders immediately with 0 async tool load
      const html = renderToStaticMarkup(
        createElement(
          MemoryRouter,
          null,
          createElement(
            DiagramPageContext.Provider,
            { value: page.fm.id },
            createElement(CompiledHastView, { root: page.compiled, page: page.fm }),
          ),
        ),
      );
      if (id === "acl-graph") {
        expect(html).toContain("看 3D 切分 →");
      }
    }

    expect(checkedCompiledFences).toBeGreaterThan(0);
    expect(checkedApprovedFences).toBeGreaterThan(0);
    expect(checkedDeployHrefFences).toBeGreaterThan(0);
  });
});
