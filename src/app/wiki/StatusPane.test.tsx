import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { StatusContent } from "./StatusPane";

describe("StatusPane 按需调用状态展示", () => {
  it.each(["production", "test"] as const)(
    "mode=%s 时渲染按需运行说明与生效范围，且不含夜间维护或排队任务区块",
    (mode) => {
      const html = renderToStaticMarkup(
        <MemoryRouter>
          <StatusContent
            status={{
              mode,
              budget: {
                limitUsd: mode === "production" ? null : 100,
                chargedUsd: 12.5,
                calls: 6,
                maxCalls: mode === "production" ? null : 200,
                paused: false,
              },
              models: {
                chatProvider: "claude",
                chatModel: "claude-opus-5-5",
                workModel: "claude-opus-5-5",
                recorded: 6,
                switched: 0,
              },
              pages: { concepts: 180, params: 20, sources: 2 },
              todo: {
                pendingReviews: 1,
                missingTerms: [],
                totalTerms: 30,
                termEntries: [{ term: "KV Cache", id: "kv-cache", title: "KV Cache" }],
                gaps: 0,
                closedGaps: 0,
                mergedGaps: 0,
              },
            }}
            onSaved={() => {}}
            onOpenReview={() => {}}
          />
        </MemoryRouter>,
      );

      expect(html).toContain('data-testid="status-spend"');
      expect(html).toContain("不会后台自动调用模型");
      expect(html).toContain("按需调用");
      expect(html).toContain("问答、编译、资料投喂整合");
      expect(html).toContain("1 份，去审阅");
      expect(html).not.toContain("夜间维护");
      expect(html).not.toContain("排队中的任务");
      expect(html).not.toContain("每晚自动处理待办");
      expect(html).not.toContain("后台模型任务");
    },
  );
});
