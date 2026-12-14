import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import type { DropReceipt, FactDispositionEntry } from "../../content/wiki/drop";
import { DropReceiptView } from "./DropReceiptView";

const sha = "a".repeat(64);

function makeEntry(idx: number, overrides: Partial<FactDispositionEntry> = {}): FactDispositionEntry {
  return {
    pageId: "continuous-batching",
    baseHash: sha,
    candidateHash: sha,
    fact: `事实条目 #${idx}`,
    outlet: "retained",
    verification: "verbatim",
    ...overrides,
  };
}

describe("DropReceiptView · 事实去向独立分页与异常回执兜底", () => {
  it("当 checks 为 0 且 factDispositions > 20 时仍渲染独立「继续查看」按钮与脚手架过滤按钮", () => {
    const entries: FactDispositionEntry[] = Array.from({ length: 20 }, (_, i) => makeEntry(i + 1));
    entries.push(
      makeEntry(21, {
        outlet: "scaffolding-pruned",
        verification: "semantic-check",
        reason: "纯过渡套话，不含独立工程命题",
      }),
    );
    const receipt: DropReceipt = {
      protocol: 4,
      baseline: sha,
      budget: { contextWindowTokens: 128000, outputReserveTokens: 16000, algorithm: 1 },
      resources: [],
      requiredReads: [],
      inputs: [],
      queries: [],
      plans: [],
      decisions: [],
      requiredChecks: [],
      checks: [],
      factDispositions: entries,
    };

    const html = renderToStaticMarkup(
      createElement(MemoryRouter, { initialEntries: ["/"] }, createElement(DropReceiptView, { receipt })),
    );
    expect(html).toContain("展开旧页事实去向（21 条）");
    expect(html).toContain("只看脚手架删减（1 条）");
    expect(html).toContain("继续查看（剩余 1 条）");
  });

  it("对历史异常缺失 targetPage 的 migrated 条目渲染文本兜底，绝不拼出 undefined.md", () => {
    const malformed = {
      pageId: "demo",
      baseHash: sha,
      candidateHash: sha,
      fact: "跨页条目",
      outlet: "migrated",
      verification: "semantic-check",
    } as unknown as FactDispositionEntry;
    const receipt: DropReceipt = {
      protocol: 4,
      baseline: sha,
      budget: { contextWindowTokens: 128000, outputReserveTokens: 16000, algorithm: 1 },
      resources: [],
      requiredReads: [],
      inputs: [],
      queries: [],
      plans: [],
      decisions: [],
      requiredChecks: [],
      checks: [],
      factDispositions: [malformed],
    };

    const html = renderToStaticMarkup(
      createElement(MemoryRouter, { initialEntries: ["/"] }, createElement(DropReceiptView, { receipt })),
    );
    expect(html).toContain("迁入（目标页信息缺失）");
    expect(html).not.toContain("undefined.md");
  });
});
