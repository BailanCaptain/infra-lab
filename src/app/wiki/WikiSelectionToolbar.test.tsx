import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { ChatPane, isQuoteAttachment, parseQuotedUserMessage } from "./ChatDrawer";
import type { ChatState, PendingChatAttachment } from "./chat-controller";
import { buildSelectionQuoteAttachment, computeToolbarPosition } from "./WikiSelectionToolbar";

describe("WikiSelectionToolbar & Quote-Chip Composer", () => {
  it("builds structured selection quote attachments and round-trips through ChatDrawer quote parsing", () => {
    const attachment = buildSelectionQuoteAttachment({
      quote: "建池完毕后才轮到 ACLGraph 静态图捕获，它只能从预算外 1 - u 余量里支取",
      pageTitle: "KV Cache 显存预算：启动时怎样一项项扣出来",
      sectionTitle: "七级冷启动显存切分",
    });

    expect(attachment.title).toBe("引用自 §七级冷启动显存切分 · KV Cache 显存预算");
    expect(attachment.summary).toContain("ACLGraph");
    expect(isQuoteAttachment(attachment)).toBe(true);

    const diagnosticAttachment: PendingChatAttachment = {
      title: "配置体检上下文",
      summary: "启动参数核验",
      sanitizedBlock: "vllm serve Qwen/Qwen3-8B",
      analysis: { kind: "doctor", command: "vllm serve Qwen/Qwen3-8B" },
    };
    expect(isQuoteAttachment(diagnosticAttachment)).toBe(false);

    const sentWithQuestion = `为什么 u=0.95 时 KV 池看似变大反而触发尾段 OOM？\n\n${attachment.sanitizedBlock}`;
    const parsedWithQ = parseQuotedUserMessage(sentWithQuestion);
    expect(parsedWithQ.quote?.citation).toBe(attachment.title);
    expect(parsedWithQ.quote?.body).toBe(attachment.summary);
    expect(parsedWithQ.question).toBe("为什么 u=0.95 时 KV 池看似变大反而触发尾段 OOM？");

    const sentQuoteOnly = `${attachment.title}\n\n${attachment.sanitizedBlock}`;
    const parsedOnly = parseQuotedUserMessage(sentQuoteOnly);
    expect(parsedOnly.quote?.citation).toBe(attachment.title);
    expect(parsedOnly.question).toContain("解释这段机制");

    const plain = parseQuotedUserMessage("普通追问问题");
    expect(plain.quote).toBeUndefined();
    expect(plain.question).toBe("普通追问问题");
  });

  it("positions micro-toolbar 8px dead-center above selection, clamps horizontally, and flips near top header", () => {
    const centered = computeToolbarPosition(
      { left: 400, top: 372, right: 920, bottom: 394, width: 520, height: 22 },
      252,
      28,
      1440,
    );
    expect(centered.below).toBe(false);
    expect(centered.top).toBe(336);
    expect(centered.left).toBe(534);
    expect(centered.caretX).toBe(126);

    const leftEdge = computeToolbarPosition(
      { left: 8, top: 300, right: 68, bottom: 320, width: 60, height: 20 },
      252,
      28,
      1440,
    );
    expect(leftEdge.left).toBe(12);
    expect(leftEdge.caretX).toBe(26);

    const nearHeader = computeToolbarPosition(
      { left: 500, top: 64, right: 740, bottom: 84, width: 240, height: 20 },
      252,
      28,
      1440,
      44,
    );
    expect(nearHeader.below).toBe(true);
    expect(nearHeader.top).toBe(92);
  });

  it("renders dismissible quote-chip preview in composer and quoted card inside user turn", () => {
    const quoteAttachment = buildSelectionQuoteAttachment({
      quote: "建池完毕后才轮到 ACLGraph 静态图捕获，它只能从预算外 1 - u 余量里支取",
      pageTitle: "KV Cache 显存预算",
      sectionTitle: "01",
    });

    const chat: ChatState = {
      msgs: [
        {
          key: "t1-u",
          role: "user",
          text: `为什么 u=0.95 时会尾段 OOM？\n\n${quoteAttachment.sanitizedBlock}`,
        },
        {
          key: "t1-a",
          role: "agent",
          text: "预算线右移挤干了 1 - u 录图护城河。",
          status: "complete",
        },
      ],
      input: "",
      setInput: () => {},
      pendingAttachment: quoteAttachment,
      setPendingAttachment: () => {},
      busy: false,
      send: async () => {},
      stop: () => {},
      storageError: "",
    };

    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(ChatPane, {
          id: "wiki-panel-chat",
          chat,
          backendAvailable: "online",
          currentId: "kv-cache-memory-profiling",
          hidden: false,
          onReview: () => {},
        }),
      ),
    );

    expect(html).toContain('data-testid="chat-quote-chip"');
    expect(html).toContain('data-testid="chat-dismiss-attachment"');
    expect(html).toContain('data-testid="chat-user-quote"');
    expect(html).toContain("引用自 §01 · KV Cache 显存预算");
    expect(html).toContain("为什么 u=0.95 时会尾段 OOM？");
    expect(html).not.toContain('data-testid="chat-pending-attachment"');
  });
});
