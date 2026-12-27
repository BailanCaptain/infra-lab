import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { getReaderState } from "../../content/wiki/index";
import { getReadingStopContext } from "../../content/wiki/reading-paths";
import {
  type ExitObserverLike,
  mountExitSignpostHost,
  ReadingPathExitCard,
  ReadingPathRibbon,
  resolveExitAnchorId,
} from "./ReadingPathSignpost";

const render = (node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/"] }, node));

class MiniElement {
  tagName: string;
  id = "";
  className = "";
  parentNode: MiniElement | null = null;
  children: MiniElement[] = [];
  private notify: (() => void) | null = null;

  constructor(tagName: string, notify: (() => void) | null = null) {
    this.tagName = tagName.toUpperCase();
    this.notify = notify;
  }

  get isConnected(): boolean {
    return this.parentNode !== null;
  }

  get nextSibling(): MiniElement | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 && idx + 1 < this.parentNode.children.length ? this.parentNode.children[idx + 1]! : null;
  }

  setId(nextId: string) {
    this.id = nextId;
    this.notify?.();
  }

  appendChild(child: MiniElement): MiniElement {
    child.remove();
    child.parentNode = this;
    this.children.push(child);
    this.notify?.();
    return child;
  }

  insertBefore(child: MiniElement, ref: MiniElement): MiniElement {
    child.remove();
    const idx = this.children.indexOf(ref);
    child.parentNode = this;
    if (idx < 0) this.children.push(child);
    else this.children.splice(idx, 0, child);
    this.notify?.();
    return child;
  }

  remove() {
    if (!this.parentNode) return;
    const parent = this.parentNode;
    const idx = parent.children.indexOf(this);
    if (idx >= 0) parent.children.splice(idx, 1);
    this.parentNode = null;
  }

  contains(target: MiniElement): boolean {
    let cur: MiniElement | null = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  closest(selector: string): MiniElement | null {
    const want = selector.toUpperCase();
    let cur: MiniElement | null = this;
    while (cur) {
      if (cur.tagName === want) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  querySelectorAll(selector: string): MiniElement[] {
    const out: MiniElement[] = [];
    const walk = (node: MiniElement) => {
      for (const c of node.children) {
        if (selector === "h2[id]" && c.tagName === "H2" && c.id.length > 0) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
}

describe("ReadingPathSignpost · 八幕 40 篇顺读路标", () => {
  it("中段站点上下文条显示幕次、站序与前后站链接", () => {
    const ctx = getReadingStopContext("roofline-and-metrics");
    expect(ctx).toBeDefined();
    const html = render(createElement(ReadingPathRibbon, { context: ctx! }));
    expect(html).toContain("第 6 幕");
    expect(html).toContain("顺读 25 / 40");
    expect(html).toContain('href="/wiki/quantization"');
    expect(html).toContain('href="/wiki/hardware-devices"');
  });

  it("首末站分别标出起点与终点，且末站出口链接指向动态全量全景图鉴 mode=all", () => {
    const expectedPageCount = getReaderState().pages.length;
    const first = render(
      createElement(ReadingPathRibbon, { context: getReadingStopContext("request-overview")! }),
    );
    expect(first).toContain("起点");
    expect(first).not.toContain('data-testid="reading-path-prev"');
    const lastCtx = getReadingStopContext("inference-troubleshooting")!;
    const last = render(createElement(ReadingPathRibbon, { context: lastCtx }));
    expect(last).toContain("顺读 40 / 40");
    expect(last).toContain("终点");
    expect(last).not.toContain('data-testid="reading-path-next"');

    const midCard = render(
      createElement(ReadingPathExitCard, { context: getReadingStopContext("roofline-and-metrics")! }),
    );
    expect(midCard).toContain('href="/wiki/hardware-devices"');
    const finalCard = render(createElement(ReadingPathExitCard, { context: lastCtx }));
    expect(finalCard).toContain('href="/?section=toc&amp;mode=all"');
    expect(finalCard).toContain(`按 ${expectedPageCount} 篇图鉴继续深读`);
  });

  it("出口锚点取 extensionStart，末站缺省时落在「对照源码」", () => {
    expect(resolveExitAnchorId(getReadingStopContext("roofline-and-metrics")!)).toBe(
      "指标采集与压测核验闭环",
    );
    expect(resolveExitAnchorId(getReadingStopContext("inference-troubleshooting")!)).toBe("对照源码");
  });

  it("mountExitSignpostHost 监听子树与 id 属性变化：原地改 H2 id 可即时挂载/移除且外置折叠源码块", () => {
    let observerCb: (() => void) | null = null;
    let observedOptions: MutationObserverInit | undefined;
    let disconnected = false;
    const notify = () => observerCb?.();
    const body = new MiniElement("div", notify);
    const h2 = new MiniElement("h2", notify);
    h2.id = "placeholder";
    body.appendChild(h2);

    const observer: ExitObserverLike = {
      observe(_target, options) {
        observedOptions = options;
      },
      disconnect() {
        disconnected = true;
        observerCb = null;
      },
    };
    const { host, dispose } = mountExitSignpostHost(
      body as unknown as HTMLElement,
      "指标采集与压测核验闭环",
      () => new MiniElement("div") as unknown as HTMLElement,
      (cb) => {
        observerCb = cb;
        return observer;
      },
    );

    expect(observedOptions).toEqual({
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["id"],
    });
    expect(body.children).toHaveLength(1);

    // 原地把 H2 id 改为目标 extensionStart → 立即插在 H2 前
    h2.setId("指标采集与压测核验闭环");
    expect(body.children).toEqual([host, h2]);

    // 原地把 H2 id 改成别的值 → 旧宿主自动移除，不残留
    h2.setId("其他小节");
    expect(body.children).toEqual([h2]);

    // 末站折叠 <details><summary><h2 id="对照源码" /></summary></details> → 插在 <details> 外侧上方
    const details = new MiniElement("details", notify);
    const summary = new MiniElement("summary", notify);
    const srcH2 = new MiniElement("h2", notify);
    srcH2.id = "对照源码";
    summary.appendChild(srcH2);
    details.appendChild(summary);
    body.appendChild(details);

    const finalMount = mountExitSignpostHost(
      body as unknown as HTMLElement,
      "对照源码",
      () => new MiniElement("div") as unknown as HTMLElement,
      () => observer,
    );
    expect(body.children).toEqual([h2, finalMount.host, details]);

    dispose();
    finalMount.dispose();
    expect(disconnected).toBe(true);
    expect(body.children).toEqual([h2, details]);
  });
});
