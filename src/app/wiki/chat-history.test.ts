import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { CHAT_PROVIDERS } from "../../content/wiki/chat-models";
import { DOCTOR_MODEL_TRAIT_KEYS } from "../../sim/modelspec/deploy/findings";
import { ChatPane } from "./ChatDrawer";
import { createChatController } from "./chat-controller";
import {
  CHAT_HISTORY_KEY,
  type ChatHistory,
  chatAnalysisRuntimeSchema,
  chatHttpError,
  readChatHistory,
  writeChatHistory,
} from "./chat-history-runtime";

describe("聊天记录持久化（chat-history-runtime 生产真源）", () => {
  it("保留正文、GitHub 结果、草稿与会话", () => {
    const saved: ChatHistory = {
      version: 1,
      input: "接着问",
      sessionId: "session",
      msgs: [
        {
          key: "answer",
          role: "agent",
          text: "回答",
          status: "complete",
          answerId: "receipt",
          trace: {
            status: "done",
            complete: true,
            scope: { repos: ["vllm-project/vllm-ascend"], since: "2025-10-11" },
            candidates: [
              {
                repo: "vllm-project/vllm-ascend",
                number: 15712,
                kind: "issue",
                title: "相关报错",
                url: "https://github.com/vllm-project/vllm-ascend/issues/15712",
                state: "closed",
              },
            ],
          },
        },
      ],
    };
    let raw = "";
    writeChatHistory(
      {
        setItem: (key, value) => {
          expect(key).toBe(CHAT_HISTORY_KEY);
          raw = value;
        },
      },
      saved,
    );
    expect(readChatHistory({ getItem: () => raw })).toEqual(saved);
  });

  it("刷新中断保留部分回答，撤下搜索和核对的等待态，不复用占用中的会话", () => {
    const saved = {
      version: 1,
      input: "草稿",
      sessionId: "busy-session",
      msgs: [
        {
          key: "partial",
          role: "agent",
          text: "已收到的部分",
          status: "pending",
          trace: { status: "searching" },
          quality: { status: "checking" },
        },
      ],
    };
    const restored = readChatHistory({ getItem: () => JSON.stringify(saved) });
    expect(restored.sessionId).toBeUndefined();
    expect(restored.msgs[0]).toMatchObject({
      text: "已收到的部分",
      status: "interrupted",
      trace: { status: "failed" },
      quality: { status: "unavailable" },
    });
  });

  it("答案已持久化后在独立核对期间刷新：保留 complete 状态与 sessionId，收起悬挂的核对等待态且不伪造 answerId", () => {
    const saved: ChatHistory = {
      version: 1,
      input: "",
      sessionId: "persisted-session",
      msgs: [
        {
          key: "done-answer",
          role: "agent",
          text: "完整回答正文",
          status: "complete",
          quality: { status: "checking" },
        },
      ],
    };
    const restored = readChatHistory({ getItem: () => JSON.stringify(saved) });
    expect(restored.sessionId).toBe("persisted-session");
    expect(restored.msgs[0]).toMatchObject({
      text: "完整回答正文",
      status: "complete",
      quality: { status: "unavailable" },
    });
    expect(restored.msgs[0]?.answerId).toBeUndefined();
  });

  it("坏记录与禁用存储交给界面报告，不让无效数据进入渲染", () => {
    expect(() => readChatHistory({ getItem: () => '{"msgs":null}' })).toThrow();
    expect(() =>
      writeChatHistory(
        {
          setItem: () => {
            throw new Error("quota");
          },
        },
        { version: 1, msgs: [], input: "" },
      ),
    ).toThrow("quota");
  });

  it("P2-11 & P3-7: 彻底清洗损坏的 revision / trace.candidates / model / quality / related 嵌套字段，真实挂载 ChatDrawer 零崩溃", () => {
    const corrupted = {
      version: 1,
      input: "",
      msgs: [
        {
          key: "stale-agent",
          role: "agent",
          text: "旧记录正文",
          status: "complete",
          revision: 5,
          online: "yes",
          related: "not-an-array",
          reading: [123, "kv-cache"],
          model: { switched: "not-bool", switches: null },
          trace: { status: "done", candidates: "broken" },
          quality: { status: "checked" },
        },
        {
          key: "partial-trace-and-null-candidates",
          role: "agent",
          text: "含 null 候选与损坏子字段的 trace",
          status: "complete",
          revision: "abcdef1234567890",
          model: {
            switched: true,
            requested: "claude-opus",
            answeredBy: "gpt-5",
            switches: [null, { event: "fallback", from: "claude", to: "gpt" }, { broken: 1 }],
          },
          trace: {
            status: "done",
            complete: true,
            scope: { repos: ["vllm-project/vllm-ascend", null, 42], since: "2025-10-11" },
            candidates: [
              null,
              { broken: true },
              {
                repo: "vllm-project/vllm-ascend",
                number: 901,
                kind: "pr",
                title: "保留有效 PR 候选",
                url: "https://github.com/vllm-project/vllm-ascend/pull/901",
                state: "closed",
                versions: { status: "found", commit: 123 },
                docs: [
                  null,
                  {
                    url: "https://docs.example/a",
                    version: "v0.34.0",
                    mappings: [null, { matchesPinned: true, localPath: "worker.py", pinnedRef: "v0.34.0" }],
                  },
                ],
                linkedPrs: [null, { number: 12, url: "https://github.com/x", basis: "ref", versions: null }],
              },
            ],
          },
        },
        {
          key: "partial-related",
          role: "agent",
          text: "部分有效",
          status: "complete",
          related: [
            { id: "kv-cache", title: "KV Cache", href: "#/wiki/kv-cache", note: "相关" },
            { broken: true },
          ],
          quality: {
            status: "checked",
            jobId: "j1",
            revision: "rev1",
            decision: {
              satisfied: true,
              classification: "covered",
              reason: "已核对",
              answerQuote: 999,
              evidence: [null, { pageId: "kv-cache", quote: "引用" }],
            },
          },
        },
      ],
    };

    const storage = {
      getItem: () => JSON.stringify(corrupted),
      setItem: () => {},
    };
    const restored = readChatHistory(storage);
    expect(restored.msgs[0]?.revision).toBeUndefined();
    expect(restored.msgs[0]?.online).toBeUndefined();
    expect(restored.msgs[0]?.model).toBeUndefined();
    expect(restored.msgs[0]?.related).toBeUndefined();
    expect(restored.msgs[0]?.reading).toEqual(["kv-cache"]);
    expect(restored.msgs[0]?.trace).toBeUndefined();
    expect(restored.msgs[0]?.quality).toBeUndefined();

    expect(restored.msgs[1]?.revision).toBe("abcdef1234567890");
    expect(restored.msgs[1]?.model?.switches).toHaveLength(1);
    expect(restored.msgs[1]?.trace).toMatchObject({
      status: "done",
      scope: { repos: ["vllm-project/vllm-ascend"], since: "2025-10-11" },
    });
    if (restored.msgs[1]?.trace?.status === "done") {
      expect(restored.msgs[1].trace.candidates).toHaveLength(1);
      expect(restored.msgs[1].trace.candidates[0]?.number).toBe(901);
      expect(restored.msgs[1].trace.candidates[0]?.versions).toBeUndefined();
      expect(restored.msgs[1].trace.candidates[0]?.docs?.[0]?.mappings).toHaveLength(1);
      expect(restored.msgs[1].trace.candidates[0]?.linkedPrs).toEqual([]);
    }

    expect(restored.msgs[2]?.related).toEqual([
      { id: "kv-cache", title: "KV Cache", href: "#/wiki/kv-cache", note: "相关" },
    ]);
    expect(restored.msgs[2]?.quality?.status).toBe("checked");

    // Actually render ChatPane over the restored controller to prove zero runtime render crashes!
    const ctl = createChatController({ storage, getBackendAvailability: () => "online" });
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(ChatPane, {
          id: "chat-pane-crash-regression",
          hidden: false,
          onReview: () => {},
          backendAvailable: "online",
          chatStore: ctl,
        }),
      ),
    );
    expect(html).toContain("保留有效 PR 候选");
    expect(html).toContain("abcdef123456");
  });

  it("P2-10B: chatAnalysisRuntimeSchema 与 canonical 11 字段 DoctorModelTraitOverride 对齐并拒绝废弃旧键", () => {
    const validTraits = {
      isMoe: true,
      useMla: true,
      sfaDcpReplicatedIndexer: false,
      numExperts: 256,
      numExpertsPerTok: 8,
      numAttentionHeads: 64,
      numKvHeads: 8,
      headDim: 128,
      modelType: "glm5_next",
      hasKda: true,
      linearNumHeads: 32,
    };
    expect(Object.keys(validTraits).sort()).toEqual([...DOCTOR_MODEL_TRAIT_KEYS].sort());
    expect(
      chatAnalysisRuntimeSchema.parse({
        kind: "doctor",
        command: "vllm serve ZhipuAI/GLM-5.3-Flash -tp 8",
        modelTraitOverride: validTraits,
      }),
    ).toMatchObject({ kind: "doctor", modelTraitOverride: validTraits });

    for (const obsoleteKey of ["isKdaHybrid", "isAllKda", "hasEngram", "derivedMaxPosition"]) {
      expect(
        chatAnalysisRuntimeSchema.safeParse({
          kind: "doctor",
          command: "vllm serve Qwen/Qwen3-8B",
          modelTraitOverride: { [obsoleteKey]: obsoleteKey === "derivedMaxPosition" ? 4096 : true },
        }).success,
        obsoleteKey,
      ).toBe(false);
    }

    // All canonical server CHAT_PROVIDERS (`claude`, `codex`, `openai-compatible`, `anthropic-compatible`, `harness`)
    // round-trip through readChatHistory without dropping `model.provider`
    for (const provider of CHAT_PROVIDERS) {
      let stored = "";
      writeChatHistory(
        {
          setItem: (_k, val) => {
            stored = val;
          },
        },
        {
          version: 1,
          input: "",
          msgs: [
            {
              key: `prov-${provider}`,
              role: "agent",
              text: "回答",
              status: "complete",
              model: {
                provider,
                requested: "gpt-6.3-astra",
                answeredBy: "gpt-6.3-astra",
                switched: false,
                switches: [],
              },
            },
          ],
        },
      );
      expect(readChatHistory({ getItem: () => stored }).msgs[0]?.model?.provider).toBe(provider);
    }
  });
});

describe("问答接口的错误说明", () => {
  it("409 时带上后端返回的中文说明", () => {
    expect(chatHttpError(409, JSON.stringify({ error: "Error: 这段会话正在回答，请等待结束后再提问" }))).toBe(
      "服务返回 409：这段会话正在回答，请等待结束后再提问",
    );
  });
  it("响应体不是 JSON 或没有说明时只报状态码", () => {
    expect(chatHttpError(502, "<html>bad gateway</html>")).toBe("服务返回 502");
    expect(chatHttpError(500, "")).toBe("服务返回 500");
  });
});
