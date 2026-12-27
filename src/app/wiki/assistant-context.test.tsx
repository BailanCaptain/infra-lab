import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { WIKI_REHYPE_PLUGINS, WIKI_REMARK_PLUGINS } from "../../content/wiki/markdown";
import {
  getBootstrapReaderMeta,
  markBootstrapLocalSessionOnline,
  resolveBootstrapFallbackEvidencePageId,
} from "../../content/wiki/reader-bootstrap";
import { AppShell } from "../AppShell";
import { WikiPage } from "../pages/WikiPage";
import { getBackendAvailability, probeBackendHealth, setBackendAvailability } from "./api";
import {
  createWikiAssistantController,
  DEFAULT_EVIDENCE_PAGE_ID,
  resolveDefaultInspectorTab,
  resolveFallbackEvidencePageId,
  useOptionalWikiAssistant,
  useWikiAssistant,
  useWikiChatStore,
  WikiAssistantProvider,
} from "./assistant-context";
import { createChatController, useChatComposer, useChatTranscript } from "./ChatDrawer";
import { WikiPanel } from "./WikiPanel";
import { WikiToolBlock } from "./WikiToolBlock";

function Probe() {
  const ctx = useWikiAssistant();
  return createElement("div", {
    "data-panel": ctx.panel,
    "data-has-open-chat": String(typeof ctx.openChat === "function"),
    "data-has-open-evidence": String(typeof ctx.openEvidence === "function"),
    "data-has-toggle-inspector": String(typeof ctx.toggleInspector === "function"),
    "data-has-evidence-controller": String(typeof ctx.evidenceController?.openForSource === "function"),
    "data-has-register": String(typeof ctx.registerWikiHost === "function"),
  });
}

function OptionalProbe() {
  const ctx = useOptionalWikiAssistant();
  return createElement("div", { "data-present": String(Boolean(ctx)) });
}

describe("WikiAssistantProvider & WikiToolBlock", () => {
  it("exposes assistant actions inside provider and returns null for useOptionalWikiAssistant outside", () => {
    const outside = renderToStaticMarkup(createElement(OptionalProbe));
    expect(outside).toContain('data-present="false"');
    expect(() => renderToStaticMarkup(createElement(Probe))).toThrow("WikiAssistantProvider");

    const inside = renderToStaticMarkup(
      <WikiAssistantProvider active={false}>
        <Probe />
      </WikiAssistantProvider>,
    );
    expect(inside).toContain('data-panel="closed"');
    expect(inside).toContain('data-has-open-chat="true"');
    expect(inside).toContain('data-has-open-evidence="true"');
    expect(inside).toContain('data-has-toggle-inspector="true"');
    expect(inside).toContain('data-has-evidence-controller="true"');
    expect(inside).toContain('data-has-register="true"');
  });

  it("toggleInspector defaults to evidence when offline or evidence is loaded, and resolves fallback AST pages across all routes", () => {
    expect(
      resolveDefaultInspectorTab({
        backendAvailable: "offline",
        hasLoadedEvidence: false,
        readerMode: "local",
      }),
    ).toBe("evidence");
    expect(
      resolveDefaultInspectorTab({
        backendAvailable: "unknown",
        hasLoadedEvidence: false,
        readerMode: "build",
      }),
    ).toBe("evidence");
    expect(
      resolveDefaultInspectorTab({
        backendAvailable: "online",
        hasLoadedEvidence: true,
        readerMode: "local",
      }),
    ).toBe("evidence");
    expect(
      resolveDefaultInspectorTab({
        backendAvailable: "online",
        hasLoadedEvidence: false,
        readerMode: "local",
      }),
    ).toBe("chat");
    expect(
      resolveFallbackEvidencePageId(
        [
          { id: "no-src", sources: [] },
          { id: DEFAULT_EVIDENCE_PAGE_ID, sources: ["vllm-ascend@abcdef1:worker.py#L1-L10"] },
          { id: "paged-attention", sources: ["vllm@abcdef1:kv.py#L1-L10"] },
        ],
        "paged-attention",
      ),
    ).toBe("paged-attention");
    expect(
      resolveFallbackEvidencePageId([
        { id: "no-src", sources: [] },
        { id: DEFAULT_EVIDENCE_PAGE_ID, sources: ["vllm-ascend@abcdef1:worker.py#L1-L10"] },
      ]),
    ).toBe(DEFAULT_EVIDENCE_PAGE_ID);

    let backend: "online" | "offline" = "offline";
    let loaded = false;
    let preloads = 0;
    const chatController = createChatController({
      storage: { getItem: () => null, setItem: () => {} },
    });
    const assistant = createWikiAssistantController({
      active: true,
      getChat: () => chatController.getState(),
      getBackendAvailable: () => backend,
      hasLoadedEvidence: () => loaded,
      onPreloadEvidence: () => {
        preloads += 1;
      },
    });
    assistant.toggleInspector();
    expect(assistant.getState().panel).toBe("evidence");
    expect(preloads).toBe(1);
    assistant.toggleInspector();
    expect(assistant.getState().panel).toBe("closed");

    backend = "online";
    loaded = true;
    assistant.toggleInspector();
    expect(assistant.getState().panel).toBe("evidence");
    expect(preloads).toBe(2);
    assistant.toggleInspector();

    loaded = false;
    assistant.toggleInspector();
    expect(assistant.getState().panel).toBe("chat");
    expect(preloads).toBe(2);
    chatController.dispose();
  });

  it("renders WikiToolBlock placeholder and invalid error state cleanly including ReactMarkdown round-trip", () => {
    const okHtml = renderToStaticMarkup(
      createElement(WikiToolBlock, {
        source:
          "tool: formula-ruler\nmode: kv-token-bytes\nmodel: qwen3-8b\ntitle: KV 标尺\nsummary: 核对单词 KV 占用",
      }),
    );
    expect(okHtml).toContain('data-testid="wiki-tool-formula-ruler"');
    expect(okHtml).toContain('data-mode="kv-token-bytes"');

    const badHtml = renderToStaticMarkup(createElement(WikiToolBlock, { source: "tool: nonexistent" }));
    expect(badHtml).toContain('data-testid="wiki-tool-invalid"');
    expect(badHtml).toContain("wiki-tool 语法错误");

    const retiredHtml = renderToStaticMarkup(
      createElement(WikiToolBlock, { source: "tool: config-doctor\nmode: minimal" }),
    );
    expect(retiredHtml).toContain('data-testid="wiki-tool-invalid"');

    const roundTrip = renderToStaticMarkup(
      createElement(
        ReactMarkdown,
        {
          remarkPlugins: WIKI_REMARK_PLUGINS,
          rehypePlugins: WIKI_REHYPE_PLUGINS,
          components: {
            pre: ({ node, children }) => {
              const code = (
                node as {
                  children?: Array<{
                    tagName?: string;
                    properties?: { className?: string[] };
                    children?: Array<{ value?: string }>;
                  }>;
                }
              )?.children?.[0];
              if (code?.tagName === "code" && code.properties?.className?.includes("language-wiki-tool")) {
                return createElement(WikiToolBlock, { source: code.children?.[0]?.value ?? "" });
              }
              return createElement("pre", null, children);
            },
          },
        },
        "```wiki-tool\ntool: paged-micro-pool\nmode: minimal\n```",
      ),
    );
    expect(roundTrip).toContain('data-testid="wiki-tool-paged-micro-pool"');
  });

  it("does not replay stale open state across WikiPanel unmount/remount and resets panel when inactive", () => {
    const storageData = new Map<string, string>();
    const chatController = createChatController({
      storage: {
        getItem: (k) => storageData.get(k) ?? null,
        setItem: (k, v) => {
          storageData.set(k, v);
        },
      },
    });
    const assistant = createWikiAssistantController({
      active: true,
      getChat: () => chatController.getState(),
    });
    const renderPanel = () =>
      renderToStaticMarkup(
        createElement(WikiPanel, {
          revision: "rev-test",
          mode: "build",
          chat: chatController.getState(),
          layout: assistant.getState().panel,
          lastTriggerRef: assistant.lastTriggerRef,
          onLayout: assistant.setPanel,
          onRefresh: async () => false,
        }),
      );

    expect(assistant.getState().panel).toBe("closed");
    expect(renderPanel()).toBe("");
    expect(renderPanel()).not.toContain('data-testid="chat-drawer"');

    // Open via openEvidence, close panel, unmount (active=false), remount (active=true)
    assistant.openEvidence();
    expect(assistant.getState().panel).toBe("evidence");
    expect(renderPanel()).toContain('data-testid="chat-drawer"');
    assistant.setPanel("closed");
    expect(assistant.getState().panel).toBe("closed");
    assistant.setActive(false);
    expect(assistant.getState().panel).toBe("closed");
    assistant.setActive(true);
    expect(assistant.getState().panel).toBe("closed");
    const remountedAfterEvidence = renderPanel();
    expect(remountedAfterEvidence).toBe("");
    expect(remountedAfterEvidence).not.toContain('data-testid="chat-drawer"');

    // Open via openChat, leave open when active becomes false -> panel resets to closed and does not reopen
    assistant.openChat({ prompt: "草稿", submit: false });
    expect(assistant.getState().panel).toBe("chat");
    assistant.setActive(false);
    expect(assistant.getState().panel).toBe("closed");
    assistant.setActive(true);
    expect(assistant.getState().panel).toBe("closed");
    const remountedAfterChat = renderPanel();
    expect(remountedAfterChat).toBe("");
    expect(remountedAfterChat).not.toContain('data-testid="chat-drawer"');

    chatController.dispose();
  });

  it("preserves prompt in input when openChat({ prompt, submit: true }) is called while chat.busy is true", async () => {
    let releaseStream!: () => void;
    const streamGate = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });
    let fetchCalls = 0;
    const chatController = createChatController({
      fetchImpl: async () => {
        fetchCalls += 1;
        await streamGate;
        const body = new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode('event: done\ndata: {"sessionId":"s1"}\n\n'));
            c.close();
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      },
    });
    const assistant = createWikiAssistantController({
      active: true,
      getChat: () => chatController.getState(),
    });

    const firstTurn = chatController.send("第一问");
    expect(chatController.getState().busy).toBe(true);

    assistant.openChat({ prompt: "排队中的新问题", submit: true });
    expect(assistant.getState().panel).toBe("chat");
    expect(fetchCalls).toBe(1);
    expect(chatController.getState().input).toBe("排队中的新问题");

    releaseStream();
    await firstTurn;
    chatController.dispose();
  });

  it("renders AppShell and WikiPage cleanly during SSR renderToStaticMarkup without Missing getServerSnapshot", async () => {
    const handler = createStaticHandler([
      {
        path: "/",
        Component: AppShell,
        children: [
          { path: "home", element: createElement("div", { "data-testid": "ssr-home" }) },
          { path: "wiki/:id", Component: WikiPage },
          { path: "*", element: createElement("div", { "data-testid": "ssr-404" }) },
        ],
      },
    ]);

    const homeContext = await handler.query(new Request("http://localhost/home"));
    if (homeContext instanceof Response) throw new Error("unexpected redirect on /home");
    const homeRouter = createStaticRouter(handler.dataRoutes, homeContext);
    const homeHtml = renderToStaticMarkup(
      createElement(StaticRouterProvider, { router: homeRouter, context: homeContext }),
    );
    expect(homeHtml).toContain('data-testid="ssr-home"');
    expect(homeHtml).toContain("is-home-merged");
    expect(homeHtml).toContain("reader-quick-search-slot");
    expect(homeHtml).toContain('data-testid="chat-open"');

    const notFoundContext = await handler.query(new Request("http://localhost/no-such-route"));
    if (notFoundContext instanceof Response) throw new Error("unexpected redirect on /no-such-route");
    const notFoundRouter = createStaticRouter(handler.dataRoutes, notFoundContext);
    const notFoundHtml = renderToStaticMarkup(
      createElement(StaticRouterProvider, { router: notFoundRouter, context: notFoundContext }),
    );
    expect(notFoundHtml).toContain('data-testid="ssr-404"');
    expect(notFoundHtml).not.toContain("reader-quick-search-slot");
    expect(notFoundHtml).not.toContain('data-testid="chat-open"');

    const wikiContext = await handler.query(new Request("http://localhost/wiki/block-table"));
    if (wikiContext instanceof Response) throw new Error("unexpected redirect on /wiki/block-table");
    const wikiRouter = createStaticRouter(handler.dataRoutes, wikiContext);
    const wikiHtml = renderToStaticMarkup(
      createElement(StaticRouterProvider, { router: wikiRouter, context: wikiContext }),
    );
    expect(wikiHtml).toContain("reader-quick-search-slot");
    expect(wikiHtml).toContain('data-testid="chat-open"');
  });

  function createMiniDom() {
    class MiniNode {
      nodeType: number;
      nodeName: string;
      tagName: string;
      ownerDocument: MiniNode | null;
      parentNode: MiniNode | null = null;
      childNodes: MiniNode[] = [];
      attributes = new Map<string, string>();
      _text = "";
      documentElement: MiniNode | null = null;
      body: MiniNode | null = null;
      activeElement: MiniNode | null = null;
      defaultView: unknown = null;
      constructor(nodeType: number, name: string, ownerDoc: MiniNode | null) {
        this.nodeType = nodeType;
        this.nodeName = name.toUpperCase();
        this.tagName = name.toUpperCase();
        this.ownerDocument = ownerDoc;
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
        this.attributes.set(name, String(val));
      }
      removeAttribute(name: string) {
        this.attributes.delete(name);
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
      addEventListener() {}
      removeEventListener() {}
      createElement(tag: string) {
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
      HTMLIFrameElement: class {},
      HTMLElement: MiniNode,
      Node: MiniNode,
      addEventListener() {},
      removeEventListener() {},
    };
    fakeDoc.defaultView = fakeWin;
    return { fakeDoc, fakeWin, container };
  }

  it("isolates SSE streaming chunks and typing from WikiAssistantProvider consumers", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { fakeDoc, fakeWin, container } = createMiniDom();

    const prevDoc = (globalThis as { document?: unknown }).document;
    const prevWin = (globalThis as { window?: unknown }).window;
    const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined })
      .IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { document?: unknown }).document = fakeDoc;
    (globalThis as { window?: unknown }).window = fakeWin;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined }).IS_REACT_ACT_ENVIRONMENT = true;

    let streamController!: ReadableStreamDefaultController<Uint8Array>;
    const chatStore = createChatController({
      storage: { getItem: () => null, setItem: () => {} },
      fetchImpl: async () => {
        const body = new ReadableStream<Uint8Array>({
          start(c) {
            streamController = c;
          },
        });
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      },
    });

    let hostRenders = 0;
    let transcriptRenders = 0;
    let composerRenders = 0;

    function HostConsumer() {
      const ctx = useWikiAssistant();
      hostRenders += 1;
      return createElement("div", { "data-panel": ctx.panel });
    }
    function TranscriptConsumer() {
      const store = useWikiChatStore();
      const slice = useChatTranscript(store);
      transcriptRenders += 1;
      return createElement("div", null, slice.msgs.map((m) => m.text).join("|"));
    }
    function ComposerConsumer() {
      const store = useWikiChatStore();
      const slice = useChatComposer(store);
      composerRenders += 1;
      return createElement("div", null, `${slice.input}:${String(slice.busy)}`);
    }

    const root = createRoot(container as unknown as Element);
    try {
      await act(async () => {
        root.render(
          <WikiAssistantProvider active={false} chatStore={chatStore}>
            <HostConsumer />
            <TranscriptConsumer />
            <ComposerConsumer />
          </WikiAssistantProvider>,
        );
      });

      expect(hostRenders).toBe(1);
      const baseHostRenders = hostRenders;
      const baseTranscriptRenders = transcriptRenders;

      // Typing updates composer only — host and transcript do NOT re-render
      await act(async () => {
        for (let i = 1; i <= 10; i += 1) {
          chatStore.setInput(`draft-${i}`);
        }
      });
      expect(hostRenders).toBe(baseHostRenders);
      expect(transcriptRenders).toBe(baseTranscriptRenders);
      expect(composerRenders).toBeGreaterThan(1);

      // Start SSE stream and emit 20 text chunks
      const encoder = new TextEncoder();
      let sendPromise!: Promise<void>;
      await act(async () => {
        sendPromise = chatStore.send("什么是 PagedAttention？");
        await Promise.resolve();
      });

      const composerRendersWhileBusy = composerRenders;
      const composerSnapshotWhileBusy = chatStore.getComposerState();

      await act(async () => {
        for (let i = 0; i < 20; i += 1) {
          streamController.enqueue(
            encoder.encode(`event: text\ndata: ${JSON.stringify({ text: `chunk-${i} ` })}\n\n`),
          );
          await new Promise((r) => setTimeout(r, 2));
        }
      });

      // Zero host re-renders and zero composer re-renders during all 20 SSE chunks!
      expect(hostRenders).toBe(baseHostRenders);
      expect(composerRenders).toBe(composerRendersWhileBusy);
      expect(chatStore.getComposerState()).toBe(composerSnapshotWhileBusy);
      expect(transcriptRenders).toBeGreaterThan(baseTranscriptRenders);

      await act(async () => {
        streamController.enqueue(encoder.encode('event: done\ndata: {"sessionId":"s-iso"}\n\n'));
        streamController.close();
        await sendPromise;
      });

      expect(hostRenders).toBe(baseHostRenders);
      expect(chatStore.getTranscriptState().msgs.at(-1)?.text).toContain("chunk-19");
    } finally {
      await act(async () => {
        root.unmount();
      });
      chatStore.dispose();
      (globalThis as { document?: unknown }).document = prevDoc;
      (globalThis as { window?: unknown }).window = prevWin;
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined }).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  });

  it("decouples non-wiki shell & standalone diagnostic views from static content/wiki/index and preserves Cmd+I mode semantics", async () => {
    const decoupledFiles = [
      "src/app/AppShell.tsx",
      "src/app/SiteNav.tsx",
      "src/app/wiki/assistant-context.tsx",
      "src/app/pages/ToolsPage.tsx",
    ];
    for (const rel of decoupledFiles) {
      const src = readFileSync(resolve(rel), "utf8");
      expect(src, `${rel} must not statically import content/wiki/index`).not.toMatch(
        /^\s*import\s+[\s\S]*?from\s+["'][^"']*content\/wiki\/index["']/m,
      );
    }

    // Bootstrap reader meta resolves fallback evidence synchronously without loading wiki-snapshot
    const meta = getBootstrapReaderMeta();
    expect(meta.revision.length).toBeGreaterThan(0);
    expect(resolveBootstrapFallbackEvidencePageId()).toBeTruthy();

    // Pre-aborted health probe makes 0 fetches, preserves current backend state, and never flips to service-down
    const prevAvailability = getBackendAvailability();
    try {
      setBackendAvailability("unknown");
      const spyFetch = vi.fn<typeof fetch>(() => Promise.reject(new Error("must not be called")));
      const abortCtl = new AbortController();
      abortCtl.abort();
      const abortedVerdict = await probeBackendHealth(spyFetch, 50, abortCtl.signal);
      expect(spyFetch).not.toHaveBeenCalled();
      expect(abortedVerdict).toBe("unknown");
      expect(abortedVerdict).not.toBe("service-down");
      expect(getBackendAvailability()).toBe("unknown");
    } finally {
      setBackendAvailability(prevAvailability);
    }

    // Online local health probe flips bootstrap mode to "local" so Cmd+I opens "chat"
    markBootstrapLocalSessionOnline();
    expect(getBootstrapReaderMeta().mode).toBe("local");
    expect(
      resolveDefaultInspectorTab({
        backendAvailable: "online",
        hasLoadedEvidence: false,
        readerMode: getBootstrapReaderMeta().mode,
      }),
    ).toBe("chat");
  });

  it("retries snapshot refresh when first panel open is aborted mid-flight and stops after completion", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { fakeDoc, fakeWin, container } = createMiniDom();

    const prevDoc = (globalThis as { document?: unknown }).document;
    const prevWin = (globalThis as { window?: unknown }).window;
    const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined })
      .IS_REACT_ACT_ENVIRONMENT;
    const prevFetch = globalThis.fetch;

    (globalThis as { document?: unknown }).document = fakeDoc;
    (globalThis as { window?: unknown }).window = fakeWin;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined }).IS_REACT_ACT_ENVIRONMENT = true;

    let pagesFetchCount = 0;
    let releaseFirstPagesFetch!: () => void;
    const firstPagesGate = new Promise<void>((resolve) => {
      releaseFirstPagesFetch = resolve;
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/wiki/pages")) {
        pagesFetchCount += 1;
        if (pagesFetchCount === 1) {
          await firstPagesGate;
        }
        return new Response(null, { status: 304 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    let setPanelRef: ((panel: "closed" | "chat" | "evidence") => void) | null = null;
    function PanelDriver() {
      const assistant = useWikiAssistant();
      setPanelRef = assistant.setPanel;
      return createElement("div", { "data-panel": assistant.panel });
    }

    const root = createRoot(container as unknown as HTMLElement);
    const chatStore = createChatController();
    try {
      await act(async () => {
        root.render(
          <WikiAssistantProvider active chatStore={chatStore}>
            <PanelDriver />
          </WikiAssistantProvider>,
        );
      });
      // Closed on non-wiki route: no /api/wiki/pages snapshot fetch yet
      expect(pagesFetchCount).toBe(0);

      // 1st open -> starts refresh, close mid-flight before it settles
      await act(async () => {
        setPanelRef?.("chat");
      });
      // Wait for dynamic import of content/wiki/index to reach fetch
      for (let i = 0; i < 20 && pagesFetchCount === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(pagesFetchCount).toBe(1);

      await act(async () => {
        setPanelRef?.("closed");
      });
      releaseFirstPagesFetch();
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });

      // 2nd open -> aborted 1st attempt must NOT block retry
      await act(async () => {
        setPanelRef?.("chat");
      });
      for (let i = 0; i < 20 && pagesFetchCount < 2; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(pagesFetchCount).toBe(2);

      // Close & 3rd open after 2nd attempt completed (304 -> true) -> must NOT refetch again
      await act(async () => {
        setPanelRef?.("closed");
      });
      await act(async () => {
        setPanelRef?.("chat");
        await new Promise((r) => setTimeout(r, 15));
      });
      expect(pagesFetchCount).toBe(2);
    } finally {
      await act(async () => {
        root.unmount();
      });
      chatStore.dispose();
      globalThis.fetch = prevFetch;
      (globalThis as { document?: unknown }).document = prevDoc;
      (globalThis as { window?: unknown }).window = prevWin;
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined }).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  });

  it("recovers cleanly when React StrictMode aborts the first probeBackendHealth subscriber and immediately starts a second probe", async () => {
    const { probeBackendHealth, setBackendAvailability, getBackendAvailability } = await import("./api");
    setBackendAvailability("unknown");

    let healthFetchCount = 0;
    const fetchImpl: typeof fetch = async (_url, init) => {
      healthFetchCount += 1;
      await new Promise<void>((resolve, reject) => {
        if (init?.signal?.aborted) {
          reject(new DOMException("aborted", "AbortError"));
          return;
        }
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
          once: true,
        });
        setTimeout(resolve, 10);
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const p1 = probeBackendHealth(fetchImpl, 2000, ac1.signal);
    // StrictMode synchronous cleanup aborts ac1, then immediate remount calls probeBackendHealth with ac2
    ac1.abort();
    const p2 = probeBackendHealth(fetchImpl, 2000, ac2.signal);

    const [v1, v2] = await Promise.all([p1, p2]);
    expect(v1).toBe("unknown");
    expect(v2).toBe("online");
    expect(getBackendAvailability()).toBe("online");
    expect(healthFetchCount).toBe(2);
  });
});
