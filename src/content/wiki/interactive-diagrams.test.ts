import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodeXmlEntities } from "./diagram-sanitize";
import {
  ACL_GRAPH_MODE_BUDGET_APPROVED_SHA256,
  CHUNKED_PREFILL_BUDGET_GAME_APPROVED_SHA256,
  CONTEXT_PARALLEL_FIG_INTERLEAVE_SLOTS_APPROVED_SHA256,
  MEM_PROF_FIG_QWEN3_WATERFALL_APPROVED_SHA256,
  MOE_ROUTER_CALC_QWEN3_APPROVED_SHA256,
  ROOFLINE_MATMUL_INTENSITY_APPROVED_SHA256,
  registeredInteractiveDiagramIds,
  resolveInteractiveDiagram,
  SPECULATIVE_DECODING_APPROVED_SHA256,
  sha256Hex,
  TOKEN_BPE_APPROVED_SHA256,
} from "./interactive-diagrams";
import { WikiDiagram } from "./WikiDiagram";
import { shouldPassKeyToRangeInput } from "./WikiEduSandboxShell";

interface MiniAttr {
  name: string;
  value: string;
}

abstract class MiniNode {
  static readonly ELEMENT_NODE = 1;
  static readonly TEXT_NODE = 3;
  static readonly CDATA_SECTION_NODE = 4;
  abstract readonly nodeType: number;
}

class MiniText extends MiniNode {
  readonly nodeType = 3;
  constructor(public readonly nodeValue: string) {
    super();
  }
}

class MiniCdata extends MiniNode {
  readonly nodeType = 4;
  constructor(public readonly nodeValue: string) {
    super();
  }
}

class MiniElement extends MiniNode {
  readonly nodeType = 1;
  readonly nodeValue = null;
  readonly attributes: MiniAttr[] = [];
  readonly childNodes: Array<MiniElement | MiniText | MiniCdata> = [];
  constructor(public readonly tagName: string) {
    super();
  }
  setAttribute(name: string, value: string): void {
    const existing = this.attributes.find((a) => a.name === name);
    if (existing) existing.value = value;
    else this.attributes.push({ name, value });
  }
  appendChild(child: MiniElement | MiniText | MiniCdata): MiniElement | MiniText | MiniCdata {
    this.childNodes.push(child);
    return child;
  }
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function serializeMini(el: MiniElement): string {
  const attrs = el.attributes.map((a) => ` ${a.name}="${escapeXml(a.value)}"`).join("");
  if (el.childNodes.length === 0) return `<${el.tagName}${attrs}/>`;
  const inner = el.childNodes
    .map((child) =>
      child instanceof MiniText || child instanceof MiniCdata
        ? escapeXml(child.nodeValue)
        : serializeMini(child),
    )
    .join("");
  return `<${el.tagName}${attrs}>${inner}</${el.tagName}>`;
}

function parseSimpleXml(xml: string): MiniElement {
  const rootHolder = new MiniElement("holder");
  const stack: MiniElement[] = [rootHolder];
  const tokenRe =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z0-9:_-]+)([^>]*?)(\/?)>|([^<]+)/g;
  let match: RegExpExecArray | null = tokenRe.exec(xml);
  while (match) {
    const [full, cdataText, closing, tag, attrText, selfClosing, rawText] = match;
    const current = stack[stack.length - 1]!;
    if (!full.startsWith("<!--") && !full.startsWith("<?")) {
      if (cdataText !== undefined) {
        current.appendChild(new MiniCdata(cdataText));
      } else if (rawText !== undefined) {
        if (stack.length > 1 || rawText.trim()) current.appendChild(new MiniText(decodeXmlEntities(rawText)));
      } else if (closing) {
        if (stack.length > 1) stack.pop();
      } else if (tag) {
        const el = new MiniElement(tag);
        const attrRe = /([A-Za-z0-9:_-]+)="([^"]*)"/g;
        let am: RegExpExecArray | null = attrRe.exec(attrText ?? "");
        while (am) {
          if (am[1] !== undefined && am[2] !== undefined) {
            el.setAttribute(am[1], decodeXmlEntities(am[2].replace(/[\r\n\t]/g, " ")));
          }
          am = attrRe.exec(attrText ?? "");
        }
        current.appendChild(el);
        if (!selfClosing) stack.push(el);
      }
    }
    match = tokenRe.exec(xml);
  }
  const first = rootHolder.childNodes.find((c): c is MiniElement => c instanceof MiniElement);
  return first ?? new MiniElement("invalid");
}

const savedGlobals: Record<string, unknown> = {};

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  for (const key of ["Node", "DOMParser", "document", "XMLSerializer"]) savedGlobals[key] = g[key];
  g.Node = MiniNode;
  g.DOMParser = class {
    parseFromString(source: string) {
      const root = parseSimpleXml(source.startsWith("\uFEFF") ? source.slice(1) : source);
      return { documentElement: root, getElementsByTagName: () => ({ length: 0 }) };
    }
  };
  g.document = {
    implementation: {
      createDocument(_ns: string, qn: string) {
        const root = new MiniElement(qn);
        return {
          documentElement: root,
          createElementNS: (_childNs: string, tag: string) => new MiniElement(tag),
          createTextNode: (text: string) => new MiniText(text),
          getElementsByTagName: () => ({ length: 0 }),
        };
      },
    },
  };
  g.XMLSerializer = class {
    serializeToString(el: MiniElement) {
      return serializeMini(el);
    }
  };
});

afterAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(savedGlobals)) {
    if (value === undefined) delete g[key];
    else g[key] = value;
  }
});

const CURATED_EIGHT = [
  { id: "chunked-prefill-fig-budget-game", sha: CHUNKED_PREFILL_BUDGET_GAME_APPROVED_SHA256 },
  { id: "acl-graph-fig-mode-budget", sha: ACL_GRAPH_MODE_BUDGET_APPROVED_SHA256 },
  { id: "token-bpe", sha: TOKEN_BPE_APPROVED_SHA256 },
  { id: "moe-router-calc-qwen3", sha: MOE_ROUTER_CALC_QWEN3_APPROVED_SHA256 },
  { id: "speculative-decoding", sha: SPECULATIVE_DECODING_APPROVED_SHA256 },
  { id: "roofline-matmul-intensity", sha: ROOFLINE_MATMUL_INTENSITY_APPROVED_SHA256 },
  { id: "mem-prof-fig-qwen3-waterfall", sha: MEM_PROF_FIG_QWEN3_WATERFALL_APPROVED_SHA256 },
  { id: "context-parallel-fig-interleave-slots", sha: CONTEXT_PARALLEL_FIG_INTERLEAVE_SLOTS_APPROVED_SHA256 },
] as const;

const STATIC_DIAGRAMS = [
  "quantization-intuition",
  "prefix-caching",
  "rfork-fig-route-and-fallback",
  "request-fig-causal-kv-mlp",
  "gqa-fig-shared-kv-cost-split",
  "continuous-batching-two-queues-trace",
  "paged-attention-specimen-16slots-jam",
  "mla-intuition",
  "ascend-fa-hbm-vs-tiling",
  "eplb-cycle",
  "mooncake-connector",
  "worker-lifecycle",
  "v030-mig-fig-checklist",
  "rfork-troubleshooting",
  "prefill-fig-compute-vs-bw",
  "low-prec-specimen-bits",
  "onboarding-four-gates",
  "tensor-layout-fig-nd-nz-cube",
  "engram-fig-lookup-flow",
  "pd-disaggregation-intuition",
  "moe-dispatch-specimen-state",
  "coll-comm-fig-hccs-vs-roce",
  "hccl-buffer-fig-domain-ledger",
  "tensor-parallel-two-splits",
  "dp-fig-dummy-and-exclusion",
] as const;

describe("精选 8 套交互式 React 2D 注册表、SHA-256 锁定与 25 张回退静态图门禁", () => {
  it("sha256Hex 与 Web Crypto 完全一致，且注册表严格收敛为 8 个精选 ID", async () => {
    for (const sample of ["", "a", "a".repeat(64), "普通动态 W8A8 Linear 🔍"]) {
      const digestBuf = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(sample));
      const expected = Array.from(new Uint8Array(digestBuf), (b) => b.toString(16).padStart(2, "0")).join("");
      expect(sha256Hex(sample)).toBe(expected);
    }
    expect(registeredInteractiveDiagramIds()).toEqual(CURATED_EIGHT.map((item) => item.id));
  });

  it("拒绝未知图 ID、非 kebab-case 与 Object.prototype 同名属性，且滑块键盘透传规则正确", () => {
    for (const badId of [
      "unknown-diagram",
      "../token-bpe",
      "Token-Bpe",
      "constructor",
      "toString",
      "__proto__",
      "hasOwnProperty",
    ]) {
      expect(resolveInteractiveDiagram({ id: badId, svg: "<svg/>", allowInteractive: true })).toBeNull();
    }
    const fakeInput = { tagName: "INPUT" };
    expect(shouldPassKeyToRangeInput(fakeInput, "ArrowLeft")).toBe(true);
    expect(shouldPassKeyToRangeInput(fakeInput, "ArrowRight")).toBe(true);
    expect(shouldPassKeyToRangeInput(fakeInput, "Escape")).toBe(false);
    expect(shouldPassKeyToRangeInput(fakeInput, "0")).toBe(false);
  });

  it("全部 8 张精选图命中磁盘 LF 指纹：正式态挂载、审阅态返回 null、1 字节改动自动回退静态 SVG", () => {
    for (const item of CURATED_EIGHT) {
      const rawDisk = readFileSync(resolve(process.cwd(), "wiki", "diagrams", `${item.id}.svg`), "utf8");
      const lfSvg = rawDisk.replace(/\r\n/g, "\n");
      const crlfSvg = lfSvg.replace(/\n/g, "\r\n");

      expect(sha256Hex(lfSvg), `${item.id} LF sha256`).toBe(item.sha);
      expect(resolveInteractiveDiagram({ id: item.id, svg: lfSvg, allowInteractive: true })).not.toBeNull();
      expect(resolveInteractiveDiagram({ id: item.id, svg: crlfSvg, allowInteractive: true })).not.toBeNull();

      const formalHtml = renderToStaticMarkup(
        createElement(WikiDiagram, {
          id: item.id,
          svg: crlfSvg,
          allowInteractive: true,
          onOpenEvidence: () => {},
        }),
      );
      expect(formalHtml, `${item.id} interactive`).toContain('data-interactive="true"');
      expect(formalHtml, `${item.id} toolbar`).toContain("wiki-diagram-toolbar");
      expect(formalHtml, `${item.id} evidence`).toContain(`data-testid="diagram-evidence-${item.id}"`);

      expect(resolveInteractiveDiagram({ id: item.id, svg: lfSvg, allowInteractive: false })).toBeNull();
      const reviewHtml = renderToStaticMarkup(
        createElement(WikiDiagram, { id: item.id, svg: lfSvg, allowInteractive: false }),
      );
      expect(reviewHtml).not.toContain('data-interactive="true"');

      const titleIdx = lfSvg.indexOf("</title>");
      expect(titleIdx).toBeGreaterThan(0);
      const mutatedChar = lfSvg[titleIdx - 1] === "!" ? "?" : "!";
      const oneByteMutated = `${lfSvg.slice(0, titleIdx - 1)}${mutatedChar}${lfSvg.slice(titleIdx)}`;
      expect(
        resolveInteractiveDiagram({ id: item.id, svg: oneByteMutated, allowInteractive: true }),
      ).toBeNull();
    }
  });

  it("被替换的旧图 ID 不再挂载交互", () => {
    for (const id of [
      "paged-attention-fig-waste-vs-paging",
      "low-prec-fig-bit-anatomy",
      "moe-dispatch-fig-state-machine",
    ]) {
      expect(resolveInteractiveDiagram({ id, svg: "<svg/>", allowInteractive: true })).toBeNull();
    }
  });

  it("25 张现用图严格返回 null 并直接渲染静态 SVG", () => {
    expect(STATIC_DIAGRAMS).toHaveLength(25);
    for (const retiredId of STATIC_DIAGRAMS) {
      const rawSvg = readFileSync(resolve(process.cwd(), "wiki", "diagrams", `${retiredId}.svg`), "utf8");
      expect(
        resolveInteractiveDiagram({ id: retiredId, svg: rawSvg, allowInteractive: true }),
        `${retiredId} must be static`,
      ).toBeNull();
      const html = renderToStaticMarkup(
        createElement(WikiDiagram, { id: retiredId, svg: rawSvg, allowInteractive: true }),
      );
      expect(html, `${retiredId} renders pure static`).not.toContain('data-interactive="true"');
      expect(html, `${retiredId} contains <svg>`).toContain("<svg");
    }
  });
});
