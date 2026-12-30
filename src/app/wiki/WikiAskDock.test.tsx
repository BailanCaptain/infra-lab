import { createElement, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type AskDockPage,
  isOfflineAskMode,
  pickAskDockExample,
  shouldIgnoreSlashShortcut,
  WikiAskDock,
  YIELD_TARGET_SELECTOR,
} from "./WikiAskDock";

const KV_PAGE: AskDockPage = {
  id: "kv-cache-memory-profiling",
  type: "concept",
  title: "KV Cache 显存预算：启动时怎样一项项扣出来",
  aliases: ["gpu_memory_utilization"],
  sources: ["vllm-ascend@4fdaeb39:vllm_ascend/worker/worker.py#L248-L271"],
};

describe("WikiAskDock", () => {
  it("derives context-aware example prompts for curated, param, feature, and concept pages", () => {
    const kvExample = pickAskDockExample(KV_PAGE);
    expect(kvExample.chipLabel).toContain("1-u");
    expect(kvExample.prompt).toContain("ACLGraph");

    const paramExample = pickAskDockExample({
      id: "param-gpu-memory-utilization",
      type: "param",
      title: "--gpu-memory-utilization",
      aliases: [],
      sources: [],
    });
    expect(paramExample.chipLabel).toContain("调参边界");
    expect(paramExample.prompt).toContain("--gpu-memory-utilization");

    const featureExample = pickAskDockExample({
      id: "prefix-caching",
      type: "feature",
      title: "Automatic Prefix Caching：前缀复用",
      aliases: [],
      sources: [],
    });
    expect(featureExample.chipLabel).toContain("代价与限制");
    expect(featureExample.prompt).toContain("前置条件");
  });

  it("detects honest static-offline mode and guards slash shortcut on editable or modal targets", () => {
    expect(isOfflineAskMode("offline", "local")).toBe(true);
    expect(isOfflineAskMode("online", "build")).toBe(true);
    expect(isOfflineAskMode("online", "local")).toBe(false);
    expect(isOfflineAskMode("unknown", "local")).toBe(false);

    expect(shouldIgnoreSlashShortcut(null, true)).toBe(true);
    expect(shouldIgnoreSlashShortcut({ tagName: "INPUT" } as unknown as EventTarget, false)).toBe(true);
    expect(shouldIgnoreSlashShortcut({ tagName: "TEXTAREA" } as unknown as EventTarget, false)).toBe(true);
    expect(shouldIgnoreSlashShortcut({ tagName: "SELECT" } as unknown as EventTarget, false)).toBe(true);
    expect(
      shouldIgnoreSlashShortcut({ tagName: "DIV", isContentEditable: true } as unknown as EventTarget, false),
    ).toBe(true);
    expect(
      shouldIgnoreSlashShortcut(
        {
          tagName: "SPAN",
          isContentEditable: false,
          closest: (sel: string) => (sel.includes("spinbutton") ? {} : null),
        } as unknown as EventTarget,
        false,
      ),
    ).toBe(true);
    expect(
      shouldIgnoreSlashShortcut(
        {
          tagName: "ARTICLE",
          isContentEditable: false,
          closest: () => null,
        } as unknown as EventTarget,
        false,
      ),
    ).toBe(false);
  });

  it("renders online frosted dock and honest offline fallback cleanly in SSR", () => {
    const bodyRef = createRef<HTMLElement>();
    const onlineHtml = renderToStaticMarkup(
      createElement(WikiAskDock, {
        page: KV_PAGE,
        backendAvailable: "online",
        readerMode: "local",
        bodyRef,
        onOpenChat: () => {},
        onOpenEvidence: () => {},
      }),
    );
    expect(onlineHtml).toContain('data-testid="wiki-ask-dock"');
    expect(onlineHtml).toContain('data-mode="online"');
    expect(onlineHtml).toContain("对照本篇与源码追问…");
    expect(onlineHtml).toContain("例：为什么 1-u 会挤爆 ACLGraph？");
    expect(onlineHtml).toContain("提问");

    const offlineHtml = renderToStaticMarkup(
      createElement(WikiAskDock, {
        page: KV_PAGE,
        backendAvailable: "offline",
        readerMode: "build",
        bodyRef,
        onOpenChat: () => {},
        onOpenEvidence: () => {},
      }),
    );
    expect(offlineHtml).toContain('data-mode="offline"');
    expect(offlineHtml).toContain("检索全库或直查本页 AST 源码 (Ctrl+K)");
    expect(offlineHtml).toContain("查本页源码证据");
    expect(offlineHtml).not.toContain("对照本篇与源码追问…");

    const hiddenDimmedHtml = renderToStaticMarkup(
      createElement(WikiAskDock, {
        page: KV_PAGE,
        hidden: true,
        dimmed: true,
        backendAvailable: "online",
        readerMode: "local",
        bodyRef,
        onOpenChat: () => {},
        onOpenEvidence: () => {},
      }),
    );
    expect(hiddenDimmedHtml).toContain("is-hidden");
    expect(hiddenDimmedHtml).toContain('aria-hidden="true"');
    expect(YIELD_TARGET_SELECTOR).toContain(".ls-trench");
    expect(YIELD_TARGET_SELECTOR).toContain(".wiki-scene-player");
    expect(YIELD_TARGET_SELECTOR).toContain(".wiki-diagram");
  });
});
