import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error pure ESM demo store module
import { createDemoStore } from "../../../experiences/glm-flow/demo-data.js";
// @ts-expect-error pure ESM flow-look module
import { getSharedStackTemplateCountForTest, makeFlowLook } from "../../../experiences/glm-flow/flow-look.js";
// @ts-expect-error pure ESM truth-view module
import { makeView } from "../../../experiences/glm-flow/truth-view.js";
import { prewarmModelRoute, resetRoutePreloadForTest } from "../routePreload";
import { preserveWikiBackParams, resolveToolsBackTarget } from "../tools/workbenchHandoffStore";
import {
  createQuickSearchController,
  preloadYamlAstRedactor,
  resetYamlAstRedactorForTest,
} from "./QuickSearch";

afterEach(() => {
  resetRoutePreloadForTest();
  resetYamlAstRedactorForTest();
  vi.restoreAllMocks();
});

describe("Wave 3 Track B performance & safety regressions", () => {
  it("QuickSearch holds YAML Ask-preview behind lazy yamlAstRedactor so unredacted YAML credentials never render for even 1 frame", async () => {
    resetYamlAstRedactorForTest();
    const yamlSecret = "ULTRA_SECRET_YAML_VALUE_98765";
    const yamlInput = `---\nauth:\n  api_key:\n    ${yamlSecret}`;
    const asked: string[] = [];

    const ctl = createQuickSearchController({
      search: async () => [],
      getPages: () => [],
      onNavigate: () => {},
      onAskAssistant: (prompt) => asked.push(prompt),
      getBackendAvailable: () => "online",
    });

    // Set open + query synchronously via openSearch -> check frame-0 state BEFORE dynamic import settles
    ctl.openSearch(yamlInput);
    const frame0Serialized = JSON.stringify(ctl.getState().items);
    expect(frame0Serialized).not.toContain(yamlSecret);

    // Wait for lazy yamlAstRedactor hydration
    await preloadYamlAstRedactor();
    await new Promise((r) => setTimeout(r, 20));

    const hydratedItems = ctl.getState().items;
    const askItem = hydratedItems.find((it) => it.id === "action:ask-assistant");
    expect(askItem).toBeDefined();
    expect(askItem?.title).toContain("[REDACTED_KEY]");
    expect(JSON.stringify(hydratedItems)).not.toContain(yamlSecret);

    // Submitting Ask item delivers strictly redacted prompt
    ctl.pickItem(hydratedItems.indexOf(askItem!));
    expect(asked.length).toBe(1);
    expect(asked[0]).toContain("[REDACTED_KEY]");
    expect(asked[0]).not.toContain(yamlSecret);
    ctl.dispose();
  });

  it("flow-look refcounts shared STACKS templates with userData.sharedStackTemplate and disposes on last unmount", () => {
    const scene1 = new THREE.Scene();
    const scene2 = new THREE.Scene();
    const headBlock = {
      id: "b_head",
      comp: "attn",
      kind: "data",
      orient: "col",
      alt: "z",
      div: [6, 4, 4],
      x0: 0,
      x1: 10,
      y0: 0,
      y1: 10,
      z0: 0,
      z1: 10,
      t: { deck: { kind: "head", n: 4 } },
    };

    const look1 = makeFlowLook({ slabs: "gap" });
    const mesh1 = look1.addBlock(scene1, headBlock);
    expect(mesh1.geometry.userData.sharedStackTemplate).toBe(true);
    expect(getSharedStackTemplateCountForTest()).toBeGreaterThanOrEqual(1);

    const look2 = makeFlowLook({ slabs: "gap" });
    const batch2 = look2.addBlockBatch(scene2, [headBlock]);
    expect(batch2.length).toBe(1);
    // Cloned InstancedMesh geometry must NOT carry sharedStackTemplate AND must NOT mutate the shared template's userData!
    expect(batch2[0].geometry.userData.sharedStackTemplate).toBeUndefined();
    expect(mesh1.geometry.userData.sharedStackTemplate).toBe(true);

    // Disposing look1 while look2 is alive preserves shared STACKS templates
    look1.dispose();
    look1.dispose(); // idempotent double-dispose must not underflow refcount
    expect(getSharedStackTemplateCountForTest()).toBeGreaterThanOrEqual(1);

    // Disposing last live mount disposes and clears STACKS cleanly
    look2.dispose();
    expect(getSharedStackTemplateCountForTest()).toBe(0);
  });

  it("truth-view frameLabels invalidates by content string key (catching equal-length mutations) and avoids steady-state reflows", () => {
    let widthReads = 0;
    let fakeWidth = 48;
    let currentHtml = "";
    const makeFakeClassList = (initial: string) => {
      const set = new Set(initial.split(/\s+/).filter(Boolean));
      return {
        contains: (c: string) => set.has(c),
        add: (c: string) => set.add(c),
        remove: (c: string) => set.delete(c),
      };
    };
    const fakeDoc = {
      createElement: () => {
        const el: Record<string, unknown> = {
          className: "",
          dataset: {},
          style: { left: "", top: "", display: "", visibility: "", translate: "" },
          childElementCount: 1,
          get classList() {
            return makeFakeClassList(String(el.className));
          },
          get innerHTML() {
            return currentHtml;
          },
          set innerHTML(v: string) {
            currentHtml = v;
          },
          get textContent() {
            return currentHtml.replace(/<[^>]+>/g, "");
          },
          get offsetWidth() {
            widthReads += 1;
            return fakeWidth;
          },
          get offsetHeight() {
            return 20;
          },
        };
        return el;
      },
      getElementById: () => null,
    };
    vi.stubGlobal("document", fakeDoc);

    const host = {
      classList: makeFakeClassList(""),
      append: () => {},
      getRootNode: () => fakeDoc,
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        right: 800,
        bottom: 600,
        width: 800,
        height: 600,
      }),
    };

    const camera = new THREE.PerspectiveCamera(45, 800 / 600, 0.1, 1000);
    camera.position.set(0, 0, 50);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const controls = { target: new THREE.Vector3(), update() {} };

    const view = makeView({ host, W: 800, H: 600, camera, controls });
    const el = view.label("<b>L03</b>", view.V(0, 0, 0), "c", false) as { innerHTML: string };

    // Frame 1: cold read measures label once
    view.frameLabels({ hideIds: [] });
    expect(widthReads).toBe(1);
    expect(view.labels[0].w).toBe(48);

    // Frame 2: steady-state frame with unchanged content performs ZERO offsetWidth reads
    view.frameLabels({ hideIds: [] });
    expect(widthReads).toBe(1);

    // Frame 3: equal-length content mutation ("L03" -> "L04") MUST invalidate cache & re-measure
    fakeWidth = 54;
    el.innerHTML = "<b>L04</b>";
    view.frameLabels({ hideIds: [] });
    expect(widthReads).toBe(2);
    expect(view.labels[0].w).toBe(54);

    vi.unstubAllGlobals();
  });

  it("glm-flow demoStore reuses preloadedChain without duplicate fetch and reports slab requirements accurately", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const preloadedChain = Promise.resolve({ layers: [0, 3, 4], preloaded: true });
    const store = createDemoStore("experiences/glm-flow/master/demo/continuous/", { preloadedChain });

    const chain = await store.ensureChain();
    expect(chain).toEqual({ layers: [0, 3, 4], preloaded: true });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Layer 0 segment does NOT require `ends` slab
    expect(store.requiredSlabsForSegment({ n: 11, layer: 0, beats: [{ op: { dot: "pick" } }] })).toEqual([
      "l00",
    ]);
    // Global segment DOES require `ends` slab
    expect(
      store.requiredSlabsForSegment({ n: 4, global: true, beats: [{ op: { show: ["W_embed"] } }] }),
    ).toEqual(["ends"]);
  });

  it("routePreload prewarmModelRoute recognizes ?model=glm-5-3-flash and overlaps config + chain fetches", () => {
    vi.stubGlobal("window", { location: { href: "http://localhost/" } });
    const fetchedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      fetchedUrls.push(String(input));
      return new Response("{}", { status: 200 });
    });

    prewarmModelRoute("?model=glm-5-3-flash&view=play");
    expect(fetchedUrls.some((u) => u.endsWith("experiences/glm-flow/reference/official-config.json"))).toBe(
      true,
    );
    expect(
      fetchedUrls.some((u) => u.endsWith("experiences/glm-flow/master/demo/continuous/chain.json")),
    ).toBe(true);
    vi.unstubAllGlobals();
  });

  it("P1/P2 GPT-6.3-Max regressions: boolean CLI flags, structured JSON credentials, dirty fromAnchor, and AST load failure fail closed", async () => {
    // 1. P1 #1: Cold QuickSearch with `--trust-remote-code --api-key DEMO_VALUE` never leaks DEMO_VALUE
    resetYamlAstRedactorForTest(() => new Promise(() => {})); // keep AST loader pending
    const ctlCli = createQuickSearchController({
      search: async () => [],
      getPages: () => [],
      onNavigate: () => {},
      onAskAssistant: () => {},
      getBackendAvailable: () => "online",
    });
    ctlCli.openSearch("vllm serve Qwen/Qwen3-8B --trust-remote-code --api-key DEMO_VALUE");
    await new Promise((r) => setTimeout(r, 10));
    expect(JSON.stringify(ctlCli.getState().items)).not.toContain("DEMO_VALUE");
    ctlCli.dispose();

    // 2. P1 #2: Cold QuickSearch with `{"api_key":["DEMO_VALUE"]}` & `{"value":"DEMO_VALUE","name":"HF_TOKEN"}` holds behind AST
    for (const payload of ['{"api_key":["DEMO_VALUE"]}', '{"value":"DEMO_VALUE","name":"HF_TOKEN"}']) {
      resetYamlAstRedactorForTest();
      const asked: string[] = [];
      const ctl = createQuickSearchController({
        search: async () => [],
        getPages: () => [],
        onNavigate: () => {},
        onAskAssistant: (p) => asked.push(p),
        getBackendAvailable: () => "online",
      });
      ctl.openSearch(payload);
      expect(JSON.stringify(ctl.getState().items)).not.toContain("DEMO_VALUE");
      await preloadYamlAstRedactor();
      await new Promise((r) => setTimeout(r, 20));
      const askIdx = ctl.getState().items.findIndex((it) => it.id === "action:ask-assistant");
      expect(askIdx).toBeGreaterThanOrEqual(0);
      ctl.pickItem(askIdx);
      expect(asked.length).toBe(1);
      expect(asked[0]).not.toContain("DEMO_VALUE");
      ctl.dispose();
    }

    // 3. P2 #3: Dirty fromAnchor (`password: [DEMO_VALUE]`) is rejected by preserveWikiBackParams & resolveToolsBackTarget
    const dirtyParams = new URLSearchParams("fromPage=kv-cache&fromAnchor=password%3A%20%5BDEMO_VALUE%5D");
    const target = new URLSearchParams();
    preserveWikiBackParams(target, dirtyParams);
    expect(target.get("fromPage")).toBe("kv-cache");
    expect(target.get("fromAnchor")).toBeNull();
    expect(resolveToolsBackTarget(dirtyParams).hash).toBe("");

    // 4. P2 #5: Failed AST redactor import keeps modal open with retryable error and NEVER submits raw YAML
    resetYamlAstRedactorForTest(() => Promise.reject(new Error("network offline")));
    const leakedAsk: string[] = [];
    const ctlFail = createQuickSearchController({
      search: async () => [],
      getPages: () => [],
      onNavigate: () => {},
      onAskAssistant: (p) => leakedAsk.push(p),
      getBackendAvailable: () => "online",
    });
    ctlFail.openSearch("---\npassword:\n  SECRET_FAIL_CLOSED");
    const pendingAskIdx = ctlFail.getState().items.findIndex((it) => it.id === "action:ask-assistant");
    if (pendingAskIdx >= 0) {
      ctlFail.pickItem(pendingAskIdx);
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(leakedAsk).toEqual([]);
    expect(ctlFail.getState().open).toBe(true);
    expect(ctlFail.getState().status).toBe("error");
    expect(ctlFail.getState().error).toContain("脱敏");
    ctlFail.dispose();
  });
});
