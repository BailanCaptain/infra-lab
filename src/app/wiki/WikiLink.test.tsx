import { afterEach, describe, expect, it, vi } from "vitest";
import { scrollToWikiFragment } from "./WikiLink";

interface FakeElement {
  id: string;
  tagName: string;
  parentElement: FakeElement | null;
  classList: {
    contains: (cls: string) => boolean;
    add: (cls: string) => void;
    remove: (cls: string) => void;
  };
  closest: (selector: string) => FakeElement | null;
  scrollIntoView: ReturnType<typeof vi.fn>;
}

function makeFakeElement(tagName: string, id: string, initialClasses: string[] = []): FakeElement {
  const classes = new Set(initialClasses);
  const el: FakeElement = {
    id,
    tagName: tagName.toUpperCase(),
    parentElement: null,
    classList: {
      contains: (cls) => classes.has(cls),
      add: (cls) => {
        classes.add(cls);
      },
      remove: (cls) => {
        classes.delete(cls);
      },
    },
    closest: (selector: string) => {
      const tags = new Set(
        selector
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
      );
      for (let cur: FakeElement | null = el; cur; cur = cur.parentElement) {
        if (tags.has(cur.tagName)) return cur;
      }
      return null;
    },
    scrollIntoView: vi.fn(),
  };
  return el;
}

describe("scrollToWikiFragment", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("点击页边批注定位正文时，将承载角标的整段正文居中滚入视口并同时高亮段落与角标（避免末行角标贴顶被吸顶导航遮挡）", () => {
    const hostParagraph = makeFakeElement("p", "host-p");
    const sup = makeFakeElement("sup", "", ["wiki-sidenote-sup"]);
    const refButton = makeFakeElement("button", "user-content-fnref-pa-branch", ["wiki-sidenote-ref"]);
    sup.parentElement = hostParagraph;
    refButton.parentElement = sup;

    const byId = new Map<string, FakeElement>([
      [hostParagraph.id, hostParagraph],
      [refButton.id, refButton],
    ]);
    vi.stubGlobal("HTMLDetailsElement", class {});
    vi.stubGlobal("HTMLElement", class {});
    vi.stubGlobal("document", {
      getElementById: (id: string) => byId.get(id) ?? null,
    });

    const ok = scrollToWikiFragment("#user-content-fnref-pa-branch");
    expect(ok).toBe(true);
    expect(hostParagraph.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
    expect(refButton.scrollIntoView).not.toHaveBeenCalled();
    expect(hostParagraph.classList.contains("is-anchor-target")).toBe(true);
    expect(refButton.classList.contains("is-anchor-target")).toBe(true);
  });

  it("普通章节标题锚点保持滚至顶部对齐（block: start）", () => {
    const h2 = makeFakeElement("h2", "上机部署与排错核对");
    vi.stubGlobal("HTMLDetailsElement", class {});
    vi.stubGlobal("HTMLElement", class {});
    vi.stubGlobal("document", {
      getElementById: (id: string) => (id === h2.id ? h2 : null),
    });

    const ok = scrollToWikiFragment("#上机部署与排错核对");
    expect(ok).toBe(true);
    expect(h2.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    expect(h2.classList.contains("is-anchor-target")).toBe(true);
  });
});
