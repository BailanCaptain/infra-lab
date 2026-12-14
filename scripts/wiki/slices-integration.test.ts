import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { reviewEvidencePages } from "../../server/answer-quality";
import { handleChat } from "../../server/chat-route";
import { answerCitationGuide, checkAnswerCitations } from "../../server/citations";
import { readKnowledgeSnapshot, readLockedEvidenceSnapshot } from "../../server/snapshot";
import { retrieve } from "../../src/content/wiki/retrieve";
import { createCachedAgentWikiLoader } from "./agent-access";
import { buildRegistry, runBuild } from "./build";
import { compileMarkdown } from "./compile-markdown";
import { buildPageEvidenceFromLocked, clearEvidenceCaches } from "./evidence";
import { planPageFactDispositions, verifyFactDispositions } from "./fact-disposition";
import { loadPages, parsePage } from "./pages";

const tmpRoots: string[] = [];

function makeTempRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "infra-lab-slices-"));
  tmpRoots.push(root);
  mkdirSync(join(root, "wiki/concepts"), { recursive: true });
  mkdirSync(join(root, "wiki/params"), { recursive: true });
  mkdirSync(join(root, "wiki/slices"), { recursive: true });
  mkdirSync(join(root, "wiki/seeds"), { recursive: true });
  mkdirSync(join(root, "src/content/wiki"), { recursive: true });
  writeFileSync(
    join(root, "wiki/HANDBOOK.md"),
    "## 页面格式\n### 读页约定\n约定。\n### 可引来源\n来源。\n## 提取\n提取。\n## 整合\n整合。\n## Lint\nlint。\n## 查询\n查询。\n## 覆盖判定\n判定。\n",
  );
  writeFileSync(
    join(root, "wiki/seeds/vllm-ascend-code.yaml"),
    `repos:
  vllm:
    url: https://github.com/vllm-project/vllm
    path: tools/repos/vllm
    refs:
      main: "c410543d9ffff03f5f6c4a8c0ae1d3ad082c4a15"
      "releases/v0.30.0": "ced6857afa0ea7b2e3f0846a62e1394e90f15607"
    pins:
      glm-5-3-flash-vllm: "0fc695fc6d1d82e9a5ac6835ac8e4e1c83703665"
features: []
`,
  );
  return root;
}

const RAW_CONCEPT_MD = `---
id: demo-slice
title: Demo Slice
type: concept
origin: direct
summary: 测试外部版本切片合成。
aliases: []
chapters: ["03"]
order: 10
sources:
  - "https://docs.vllm.ai/projects/ascend/en/latest/index.html"
verified:
  - releases/v0.30.0
evidence: "S"
relations: []
updated: "2026-12-02"
---

## 核心机制

主基线说明。

## 生产边界与防坑速查表

- 边界项一。

## 对照源码

- 主基线文档 [S1]
`;

const DEMO_SLICE_YAML = `pageId: demo-slice
baseline: releases/v0.30.0
versions:
  - releases/v0.30.0
  - releases/v0.32.0rc
  - releases/v0.34.0
  - main
summary: "主基线为 v0.30.0，v0.34.0 启用全新 SliceOnlyTokenX 路径 [S1]。"
matrix:
  - aspect: "执行路径"
    cells:
      "releases/v0.30.0": "旧路径"
      "releases/v0.32.0rc": "双路径兜底"
      "releases/v0.34.0": "SliceOnlyTokenX 独占 [S1]"
      main: "同 v0.34.0 [S1]"
sources:
  - "https://docs.vllm.ai/projects/ascend/en/latest/user_guide/index.html"
verified:
  - releases/v0.32.0rc
  - releases/v0.34.0
  - main
`;

afterEach(() => {
  clearEvidenceCaches();
  while (tmpRoots.length) {
    rmSync(tmpRoots.pop()!, { recursive: true, force: true });
  }
});

describe("version slices end-to-end integration", () => {
  it("composes pages, snapshot (keeping raw pageTexts intact), citations, answer-quality, and MCP cache", async () => {
    const root = makeTempRepo();
    writeFileSync(join(root, "wiki/concepts/demo-slice.md"), RAW_CONCEPT_MD);
    writeFileSync(join(root, "wiki/slices/demo-slice.yaml"), DEMO_SLICE_YAML);

    const loaded = loadPages(join(root, "wiki"));
    expect(loaded.problems).toEqual([]);
    expect(loaded.pages[0]!.fm.sources).toHaveLength(2);
    expect(loaded.pages[0]!.body).toContain("SliceOnlyTokenX 独占 [S2]");
    expect(buildRegistry(loaded.pages).pages[0]!.verified).toContain("releases/v0.34.0");

    const snap = await readKnowledgeSnapshot(root);
    // Raw pageTexts stays byte-identical to disk .md (protects answers.ts CAS!)
    expect(snap.pageTexts[0]!.text).toBe(RAW_CONCEPT_MD);
    expect(snap.pageTexts[0]!.text).not.toContain("SliceOnlyTokenX");
    // Effective text & BM25 index include composed slice content + shifted slice sources index
    // (while compiled page body does NOT duplicate #### 版本切片来源索引 in browser HTML)
    expect(loaded.pages[0]!.body).not.toContain("#### 版本切片来源索引");
    expect(snap.effectivePageTexts[0]!.text).toContain("SliceOnlyTokenX 独占 [S2]");
    expect(snap.effectivePageTexts[0]!.text).toContain("#### 版本切片来源索引");
    expect(snap.effectivePageTexts[0]!.text).toContain(
      "- [S2] https://docs.vllm.ai/projects/ascend/en/latest/user_guide/index.html",
    );
    expect(retrieve("SliceOnlyTokenX", snap.index).some((h) => h.id === "demo-slice")).toBe(true);

    // Citations accept shifted slice mark [S2] without mutating pageTexts
    const guide = answerCitationGuide(snap.pageTexts, { files: snap.files });
    expect(guide[0]!.sourceLinks).toContain("[S2](concepts/demo-slice.md)");
    expect(
      checkAnswerCitations("v0.34.0 启用 SliceOnlyTokenX [S2](concepts/demo-slice.md)。", snap.pageTexts, {
        files: snap.files,
      }).cited,
    ).toBe(true);

    // Answer quality sees slice text via effectivePageTexts
    const reviewPages = reviewEvidencePages(
      snap,
      "SliceOnlyTokenX [S2](concepts/demo-slice.md)",
      [{ id: "demo-slice" }],
      new Set(["concepts/demo-slice.md"]),
    );
    expect(reviewPages[0]!.passages[0]!.text).toContain("SliceOnlyTokenX");

    // Non-Claude chat receives sliced effectivePageTexts in prompt while captureAnswer keeps raw disk pageTexts
    writeFileSync(
      join(root, "wiki/sync.config.local.json"),
      JSON.stringify({ chatProvider: "codex", chatModel: "gpt-5.4" }),
    );
    let promptSeen = "";
    let capturedRawPages: { file: string; text: string }[] = [];
    const server = createServer((req, res) => {
      void handleChat(req, res, root, {
        runChat: async (chatReq, on) => {
          promptSeen = chatReq.stdin;
          on.text("v0.34.0 启用 SliceOnlyTokenX [S2](concepts/demo-slice.md)。");
          return { ok: true, durationMs: 1, models: { answered: ["gpt-5.4"], switches: [] } };
        },
        judgeAnswer: async () => {
          throw new Error("fixture judge unavailable");
        },
        captureAnswer: async (_r, _q, _a, pages) => {
          capturedRawPages = pages;
          return "receipt-ok";
        },
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Missing test server port");
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/wiki/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-wiki-review": "1" },
        body: JSON.stringify({ message: "SliceOnlyTokenX 在 v0.34.0 怎么用？" }),
      });
      await resp.text();
      expect(resp.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    expect(promptSeen).toContain("SliceOnlyTokenX 独占 [S2]");
    expect(promptSeen).toContain("#### 版本切片来源索引");
    expect(capturedRawPages).toEqual([{ file: "concepts/demo-slice.md", text: RAW_CONCEPT_MD }]);

    // MCP cached loader sees composed slice + source index and busts cache when slice changes
    expect(runBuild(root).problems).toBe(0);
    const loader = createCachedAgentWikiLoader(root);
    const pageText = loader().getPage("demo-slice")?.text ?? "";
    expect(pageText).toContain("SliceOnlyTokenX");
    expect(pageText).toContain("#### 版本切片来源索引");
    writeFileSync(
      join(root, "wiki/slices/demo-slice.yaml"),
      DEMO_SLICE_YAML.replace("SliceOnlyTokenX", "SliceUpdatedTokenY"),
    );
    expect(loader().getPage("demo-slice")?.text).toContain("SliceUpdatedTokenY");
  });

  it("hoists sliced param matrix while preserving #版本差异, #版本谱系, and data-testid", () => {
    const paramBody = `## 事实表\n\n值。\n\n## 对照源码\n\n### 版本差异\n\n摘要。\n\n| 维度 | v0.30.0（主基线） | main |\n| --- | --- | --- |\n| 默认值 | 1 | 2 |\n\n- 源码 [C1]\n\n## 参数定义（自动生成）\n\n- def [C1]\n`;
    const ast = compileMarkdown(paramBody);
    const json = JSON.stringify(ast);
    expect(json).toContain("wiki-param-version-matrix");
    expect(json).toContain('"id":"版本谱系"');
    expect(json).toContain('"id":"版本差异"');
    expect(json).toContain("wiki-source-check");
  });

  it("resolves named pins in evidence.ts:resolveVersionRefs when commit is absent from active refs", async () => {
    const root = makeTempRepo();
    writeFileSync(
      join(root, "wiki/concepts/glm-pin.md"),
      RAW_CONCEPT_MD.replace("id: demo-slice", "id: glm-pin").replace(
        '"https://docs.vllm.ai/projects/ascend/en/latest/index.html"',
        '"vllm@0fc695fc6d1d82e9a5ac6835ac8e4e1c83703665:vllm/version.py#L1-L2"',
      ),
    );
    const locked = await readLockedEvidenceSnapshot(root);
    const pack = buildPageEvidenceFromLocked(root, locked, "glm-pin");
    const entry = pack?.entries["vllm@0fc695fc6d1d82e9a5ac6835ac8e4e1c83703665:vllm/version.py#L1-L2"];
    expect(entry?.kind).toBe("repo");
    if (entry?.kind === "repo") {
      expect(entry.versionRefs).toContain("GLM-5.3-Flash 历史基线");
    }
  });

  it("enforces moved-to-slice and retired-window outlets in fact-disposition.ts", () => {
    const oldMd = RAW_CONCEPT_MD.replace(
      "## 生产边界与防坑速查表",
      "## 历史版本差异\n\nv0.23.0 旧分支仅支持旧调度器。\n\nv0.34.0 切换至 SliceOnlyTokenX 路径。\n\n## 生产边界与防坑速查表",
    );
    const oldPage = parsePage("concepts/demo-slice.md", oldMd).page!;
    const newPage = parsePage("concepts/demo-slice.md", RAW_CONCEPT_MD).page!;
    const rev = { id: "demo-slice", kind: "editorial" as const, reason: "迁出切片并退役旧窗" };
    const siblingWrites = [{ path: "wiki/slices/demo-slice.yaml", before: null, after: DEMO_SLICE_YAML }];
    const plan = planPageFactDispositions("concepts/demo-slice.md", oldPage, newPage, rev, siblingWrites);
    const entries = verifyFactDispositions("concepts/demo-slice.md", oldPage, newPage, rev, siblingWrites, [
      {
        pageId: "demo-slice",
        baseHash: plan.baseHash,
        candidateHash: plan.candidateHash,
        fact: "v0.23.0 旧分支仅支持旧调度器。",
        context: "历史版本差异",
        outlet: "retired-window",
        verification: "semantic-check",
        reason: "v0.23.0 已退出四版窗口",
      },
      {
        pageId: "demo-slice",
        baseHash: plan.baseHash,
        candidateHash: plan.candidateHash,
        fact: "v0.34.0 切换至 SliceOnlyTokenX 路径。",
        context: "历史版本差异",
        outlet: "moved-to-slice",
        verification: "semantic-check",
        targetQuote: "SliceOnlyTokenX 独占 [S1]",
        reason: "四版差异迁入外部切片",
      },
    ]);
    expect(entries.some((e) => e.outlet === "retired-window")).toBe(true);
    expect(entries.some((e) => e.outlet === "moved-to-slice")).toBe(true);

    // Must reject using retired-window on an active v0.34.0 fact!
    expect(() =>
      verifyFactDispositions("concepts/demo-slice.md", oldPage, newPage, rev, siblingWrites, [
        {
          pageId: "demo-slice",
          baseHash: plan.baseHash,
          candidateHash: plan.candidateHash,
          fact: "v0.23.0 旧分支仅支持旧调度器。",
          context: "历史版本差异",
          outlet: "retired-window",
          verification: "semantic-check",
          reason: "v0.23.0 已退出四版窗口",
        },
        {
          pageId: "demo-slice",
          baseHash: plan.baseHash,
          candidateHash: plan.candidateHash,
          fact: "v0.34.0 切换至 SliceOnlyTokenX 路径。",
          context: "历史版本差异",
          outlet: "retired-window",
          verification: "semantic-check",
          reason: "试图滥用退市出口",
        },
      ]),
    ).toThrow(/非退市版本窗口/);
  });
});
