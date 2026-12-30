import { describe, expect, it } from "vitest";
import { remapHexForObsidian, syncObsidianSvgDom } from "./svg-obsidian";

class MiniStyle {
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

class MiniEl {
  tagName: string;
  attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  style = new MiniStyle();
  children: MiniEl[] = [];
  parentElement: MiniEl | null = null;
  get parentNode(): MiniEl | null {
    return this.parentElement;
  }
  ownerDocument: { createElementNS: (_ns: string, tag: string) => MiniEl };

  constructor(tagName: string, attrs: Record<string, string> = {}, children: MiniEl[] = []) {
    this.tagName = tagName;
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
    this.ownerDocument = {
      createElementNS: (_ns: string, tag: string) => new MiniEl(tag),
    };
    for (const c of children) this.appendChild(c);
  }

  appendChild(child: MiniEl) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  insertBefore(newNode: MiniEl, refNode: MiniEl | null) {
    newNode.parentElement = this;
    const idx = refNode ? this.children.indexOf(refNode) : -1;
    if (idx >= 0) this.children.splice(idx, 0, newNode);
    else this.children.push(newNode);
    return newNode;
  }

  remove() {
    if (!this.parentElement) return;
    const idx = this.parentElement.children.indexOf(this);
    if (idx >= 0) this.parentElement.children.splice(idx, 1);
    this.parentElement = null;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, val: string) {
    this.attrs.set(name, val);
    if (name.startsWith("data-")) {
      const camel = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = val;
    }
  }

  removeAttribute(name: string) {
    this.attrs.delete(name);
    if (name.startsWith("data-")) {
      const camel = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      delete this.dataset[camel];
    }
  }

  matchesOne(sel: string): boolean {
    const s = sel.trim();
    const attrMatch = /^\[([a-z0-9_-]+)="([^"]+)"\]$/i.exec(s);
    if (attrMatch) return this.attrs.get(attrMatch[1]!) === attrMatch[2];
    const idMatch = /^#(.+)$/.exec(s);
    if (idMatch) return this.attrs.get("id") === idMatch[1];
    return this.tagName.toLowerCase() === s.toLowerCase();
  }

  matches(selector: string): boolean {
    return selector.split(",").some((part) => this.matchesOne(part));
  }

  closest(selector: string): MiniEl | null {
    let cur: MiniEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): MiniEl[] {
    const out: MiniEl[] = [];
    const visit = (node: MiniEl) => {
      for (const c of node.children) {
        if (c.matches(selector)) out.push(c);
        visit(c);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): MiniEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

describe("svg-obsidian DOM remapper", () => {
  it("preserves semantic <tspan> inheritance, remaps <g> paints, and restores cleanly in Day mode", () => {
    const ts1 = new MiniEl("tspan", { id: "ts1" });
    const t1 = new MiniEl("text", { id: "t1", x: "10", y: "20" }, [ts1]);
    const grp = new MiniEl("g", { id: "grp", fill: "#087f73", stroke: "#4c65b6" }, [t1]);
    const ts2 = new MiniEl("tspan", { id: "ts2" });
    const t2 = new MiniEl("text", { id: "t2", x: "10", y: "60", fill: "#c78300" }, [ts2]);
    const t3 = new MiniEl("text", { id: "t3", x: "10", y: "90" });
    const bg = new MiniEl("rect", { id: "bg", x: "0", y: "0", width: "400", height: "200", fill: "#fbfaf6" });
    const svg = new MiniEl("svg", { viewBox: "0 0 400 200" }, [bg, grp, t2, t3]);
    const host = new MiniEl("div", {}, [svg]);

    syncObsidianSvgDom(host as unknown as HTMLElement, true);

    expect((bg.style.fill ?? "").toLowerCase()).toBe("#111418");
    // Text-only <g> uses fill-text mapping so semantic teal lifts cleanly
    expect((grp.style.fill ?? "").toLowerCase()).toBe("#48dac8");
    expect((grp.style.stroke ?? "").toLowerCase()).toBe("#7293ff");
    // Child <text> & <tspan> inherit from parent <g>/<text> instead of being clobbered with #ECEFF3
    expect(t1.style.fill ?? "").toBe("");
    expect(ts1.style.fill ?? "").toBe("");
    expect((t2.style.fill ?? "").toLowerCase()).toBe("#f0b24a");
    expect(ts2.style.fill ?? "").toBe("");
    // Bare top-level <text> with no ancestor fill lifts to #ECEFF3
    expect((t3.style.fill ?? "").toLowerCase()).toBe("#eceff3");

    // Switching back to Day restores inline overrides cleanly
    syncObsidianSvgDom(host as unknown as HTMLElement, false);
    expect(bg.style.fill ?? "").toBe("");
    expect(grp.style.fill ?? "").toBe("");
    expect(t3.style.fill ?? "").toBe("");
  });

  it("floats both cutaway.webp and scene.webp plates directly on Obsidian Night without a legacy cream mat", () => {
    const imgCut = new MiniEl("image", {
      href: "./wiki-illustrations/worker-memory-seven-stages-cutaway.webp",
      x: "90",
      y: "130",
      width: "720",
      height: "432",
    });
    const ordinaryCard = new MiniEl("rect", {
      id: "ordinary-card",
      x: "10",
      y: "10",
      width: "120",
      height: "40",
      fill: "#E8E4DC",
    });
    const cutawayHost = new MiniEl("div", {}, [
      new MiniEl("svg", { viewBox: "0 0 900 690" }, [ordinaryCard, imgCut]),
    ]);

    syncObsidianSvgDom(cutawayHost as unknown as HTMLElement, true);
    expect(cutawayHost.querySelector('[data-obsidian-plate-mat="1"]')).toBeNull();
    // Ordinary light rects with #E8E4DC still remap cleanly to Obsidian charcoal.
    expect((ordinaryCard.style.fill ?? "").toLowerCase()).not.toBe("");
    expect((ordinaryCard.style.fill ?? "").toLowerCase()).not.toBe("#e8e4dc");
    // Reverts cleanly in Day mode
    syncObsidianSvgDom(cutawayHost as unknown as HTMLElement, false);
    expect(cutawayHost.querySelector('[data-obsidian-plate-mat="1"]')).toBeNull();
    expect(ordinaryCard.style.fill ?? "").toBe("");

    const imgScene = new MiniEl("image", {
      href: "./wiki-illustrations/acl-graph-tape-replay-scene.webp",
      x: "40",
      y: "128",
      width: "820",
      height: "349",
    });
    const sceneHost = new MiniEl("div", {}, [new MiniEl("svg", { viewBox: "0 0 900 540" }, [imgScene])]);
    syncObsidianSvgDom(sceneHost as unknown as HTMLElement, true);
    expect(sceneHost.querySelector('[data-obsidian-plate-mat="1"]')).toBeNull();
    expect(remapHexForObsidian("#eadcc9", "fill-shape")).toBe("#222731");
  });

  it("remaps root <svg fill>, pastel amber #f6dca0 shapes, and mixed <g fill> whose shapes declare explicit fills", () => {
    const explicitRect = new MiniEl("rect", { id: "r1", fill: "#e8edff", stroke: "#4c65b6" });
    const inheritedLabel = new MiniEl("text", { id: "lbl1" });
    const mixedGroup = new MiniEl("g", { id: "mixed", fill: "#3a4f93" }, [explicitRect, inheritedLabel]);
    const pastelAmber = new MiniEl("rect", { id: "amb", fill: "#f6dca0" });
    const rootText = new MiniEl("text", { id: "rt" });
    const svg = new MiniEl("svg", { viewBox: "0 0 400 200", fill: "#17211f" }, [
      mixedGroup,
      pastelAmber,
      rootText,
    ]);
    const host = new MiniEl("div", {}, [svg]);

    syncObsidianSvgDom(host as unknown as HTMLElement, true);
    expect((svg.style.fill ?? "").toLowerCase()).toBe("#eceff3");
    expect((pastelAmber.style.fill ?? "").toLowerCase()).toBe("#362a15");
    expect((mixedGroup.style.fill ?? "").toLowerCase()).toBe("#96b3ff");
    expect((explicitRect.style.fill ?? "").toLowerCase()).toBe("#161e38");

    syncObsidianSvgDom(host as unknown as HTMLElement, false);
    expect(svg.style.fill ?? "").toBe("");
    expect(pastelAmber.style.fill ?? "").toBe("");
    expect(mixedGroup.style.fill ?? "").toBe("");
  });

  it("maps DESIGN.md §1 & §1.1 Silicon Monograph & matrix tokens to exact Basalt pairs", () => {
    // Paper surface
    expect(remapHexForObsidian("#fcfbf9", "fill-shape")).toBe("#111418");
    expect(remapHexForObsidian("#fcfbf9", "fill-text")).toBe("#FCFBF9");
    expect(remapHexForObsidian("#fcfbf9", "stroke")).toBe("#111418");
    // Lines, rails & control neutral tones
    expect(remapHexForObsidian("#e2e0da", "stroke")).toBe("#262C36");
    expect(remapHexForObsidian("#e2e0da", "fill-shape")).toBe("#232830");
    expect(remapHexForObsidian("#b9bec5", "stroke")).toBe("#3A4352");
    expect(remapHexForObsidian("#777f89", "stroke")).toBe("#8895A8");
    expect(remapHexForObsidian("#777f89", "fill-text")).toBe("#9AA3AE");
    expect(remapHexForObsidian("#4e555e", "stroke")).toBe("#9AA3AE");
    expect(remapHexForObsidian("#4e555e", "fill-shape")).toBe("#9AA3AE");
    expect(remapHexForObsidian("#4e555e", "fill-text")).toBe("#B4BDC8");
    // Activation X (§1.1)
    expect(remapHexForObsidian("#f8e8ee", "fill-shape")).toBe("#37212D");
    expect(remapHexForObsidian("#a63860", "stroke")).toBe("#FF98BD");
    expect(remapHexForObsidian("#a63860", "fill-text")).toBe("#FF98BD");
    // Weight W (§1.1)
    expect(remapHexForObsidian("#fbf0d9", "fill-shape")).toBe("#342916");
    expect(remapHexForObsidian("#965600", "stroke")).toBe("#F4BA55");
    expect(remapHexForObsidian("#965600", "fill-shape")).toBe("#C88A24");
    expect(remapHexForObsidian("#965600", "fill-text")).toBe("#F4BA55");
    // KV Cache (§1.1)
    expect(remapHexForObsidian("#ebeef9", "fill-shape")).toBe("#161E38");
    expect(remapHexForObsidian("#3658d8", "stroke")).toBe("#8EA9FF");
    expect(remapHexForObsidian("#3658d8", "fill-shape")).toBe("#4A6BE0");
    expect(remapHexForObsidian("#3658d8", "fill-text")).toBe("#8EA9FF");
    // Comm (§1.1)
    expect(remapHexForObsidian("#8036a7", "stroke")).toBe("#CD9AF4");
    expect(remapHexForObsidian("#8036a7", "fill-shape")).toBe("#9B4DCA");
    expect(remapHexForObsidian("#8036a7", "fill-text")).toBe("#CD9AF4");
    // Local contribution P_r, reduced output Y & focus (§1.1)
    expect(remapHexForObsidian("#f0f1f3", "fill-shape")).toBe("#232A35");
    expect(remapHexForObsidian("#596577", "stroke")).toBe("#B7C2D2");
    expect(remapHexForObsidian("#ddf3ed", "fill-shape")).toBe("#103731");
    expect(remapHexForObsidian("#08786f", "stroke")).toBe("#38D6C4");
    expect(remapHexForObsidian("#c04420", "stroke")).toBe("#FF936E");
  });
});
