import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stringify } from "yaml";
import { buildChatRequest } from "../../server/chat";
import { readStatus, saveChatModel } from "../../server/status";
import { catalog } from "../../src/sim/modelspec/catalog";
import { buildCapturePlan, parseArgs as parseReadmeMediaArgs } from "../capture-readme-media";
import { resolveClaudeCommand, resolveWindowsCmdShim } from "./claude-cli";
import { stageDropDiagram } from "./drop-assets";
import { acceptBatch } from "./drop-batch";
import { startDrop } from "./drop-run";
import { createBlobReader } from "./git";
import { stripNonAuthoringStandard } from "./handbook";
import { validateIntegrationDetailed } from "./integration-check";
import { runLint, splitProblems } from "./lint";
import { normalizeNativeSvg, validateNativeSvg } from "./native-svg";
import { saveRawSnapshot } from "./raw";
import { restrictedArgs } from "./restricted-claude";
import { approveReview, createReview } from "./review";
import { wikiContents } from "./review-files";
import { integrateSections } from "./section-integration";
import { readSyncConfig } from "./sync-config";
import { handbookFixture, wikiFixture } from "./test-fixture";

const fixtures: ReturnType<typeof wikiFixture>[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  for (const f of fixtures.splice(0)) f.cleanup();
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("Deliverable 1: staging public/wiki-illustrations & upfront disk check", () => {
  it("lint checks both double- and single-quoted href='./wiki-illustrations/...' and resolves publicRoot", () => {
    const f = wikiFixture();
    fixtures.push(f);
    f.write("wiki/HANDBOOK.md", handbookFixture());
    const svgSingle =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><image href=\'./wiki-illustrations/demo-plate.webp\' x="20" y="20" width="200" height="120"/></svg>\n';
    f.write(
      "wiki/diagrams/demo-plate.yaml",
      stringify({ mode: "native-svg", id: "demo-plate", caption: "测试剖面图", size: [600, 240], pins: [] }),
    );
    f.write("wiki/diagrams/demo-plate.svg", svgSingle);

    const missing = splitProblems(runLint(f.root, { terms: false })).errors;
    expect(missing.some((p) => p.rule === "missing-diagram-illustration")).toBe(true);

    // Providing a separate publicRoot containing the webp resolves cleanly
    const externalPublic = mkdtempSync(join(tmpdir(), "wiki-public-"));
    tempDirs.push(externalPublic);
    mkdirSync(join(externalPublic, "wiki-illustrations"), { recursive: true });
    writeFileSync(join(externalPublic, "wiki-illustrations/demo-plate.webp"), Buffer.from("RIFFWEBP"));

    const ok = splitProblems(runLint(f.root, { terms: false, publicRoot: externalPublic })).errors;
    expect(ok.some((p) => p.rule === "missing-diagram-illustration")).toBe(false);
  });

  it("validateNativeSvg and stageDropDiagram reject hallucinated ./wiki-illustrations/* upfront with pure-vector hint", () => {
    const f = wikiFixture();
    fixtures.push(f);
    const pubRoot = join(f.root, "public");
    mkdirSync(join(pubRoot, "wiki-illustrations"), { recursive: true });
    writeFileSync(join(pubRoot, "wiki-illustrations/real.webp"), Buffer.from("RIFFWEBP"));

    const yaml = stringify({
      mode: "native-svg",
      id: "hallucinated-plate",
      caption: "幻觉图",
      size: [600, 240],
      pins: [],
    });
    const ghostSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><image href="./wiki-illustrations/ghost.webp" x="10" y="10" width="200" height="120"/></svg>\n';
    const realSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><image href="./wiki-illustrations/real.webp" x="10" y="10" width="200" height="120"/></svg>\n';

    const issues = validateNativeSvg(ghostSvg, [600, 240], { publicRoot: pubRoot });
    expect(issues.some((m) => m.includes("public/wiki-illustrations/ghost.webp"))).toBe(true);
    expect(issues.some((m) => m.includes("纯矢量 native-svg"))).toBe(true);
    expect(validateNativeSvg(realSvg, [600, 240], { publicRoot: pubRoot })).toEqual([]);

    expect(() =>
      stageDropDiagram(f.root, "hallucinated-plate", yaml, ghostSvg, { publicRoot: pubRoot }),
    ).toThrow(/纯矢量 native-svg/);
    expect(() =>
      stageDropDiagram(f.root, "real-plate", yaml.replace("hallucinated-plate", "real-plate"), realSvg, {
        publicRoot: pubRoot,
      }),
    ).not.toThrow();
  });

  it("approveReview staging mirrors public/wiki-illustrations so existing PLATE diagrams never fail staging", async () => {
    const f = wikiFixture();
    fixtures.push(f);
    f.write("wiki/HANDBOOK.md", handbookFixture());
    f.write("public/wiki-illustrations/existing-plate.webp", "RIFFWEBP");
    f.write(
      "wiki/diagrams/existing-plate.yaml",
      stringify({
        mode: "native-svg",
        id: "existing-plate",
        caption: "已有剖面",
        size: [600, 240],
        pins: [],
      }),
    );
    f.write(
      "wiki/diagrams/existing-plate.svg",
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><image href="./wiki-illustrations/existing-plate.webp" x="10" y="10" width="200" height="120"/></svg>\n',
    );
    const raw = saveRawSnapshot(join(f.root, "wiki"), "新材料说明。\n");
    f.write(
      "wiki/sources/seed-note.md",
      `---\nid: seed-note\ntitle: Seed\ntype: source\nsummary: Seed\nsources: ["raw:${raw.slice(4)}#L1"]\nevidence: I\nrawSources: ["${raw}"]\nupdated: '2026-11-19'\n---\n初始说明。\n`,
    );

    const before = wikiContents(f.root);
    const after = new Map(before);
    after.set(
      "wiki/sources/seed-note.md",
      `---\nid: seed-note\ntitle: Seed\ntype: source\nsummary: Seed\nsources: ["raw:${raw.slice(4)}#L1"]\nevidence: I\nrawSources: ["${raw}"]\nupdated: '2026-11-19'\n---\n初始说明。\n补充说明。\n`,
    );
    const review = await createReview(f.root, before, after, {
      promoted: [],
      merged: [],
      rejected: [],
      contradictions: [],
      revisions: [{ id: "seed-note", kind: "supplement", reason: "补充说明" }],
    });
    const published = await approveReview(f.root, review.id);
    expect(published.state).toBe("published");
  });
});

describe("Deliverable 2: SVG pre-normalizer & pure-SVG guardrails", () => {
  it("normalizeNativeSvg fixes trivial open-source SVG quirks while preserving valid SVGs byte-for-byte", () => {
    const valid =
      '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><!-- keep exact --><rect x="10" y="10" width="120" height="40" rx="6" fill="#ddf4ef" stroke="#087f73" stroke-width="1.5"/><text x="20" y="34" font-size="14" font-family="var(--font-sans)" fill="#17211f">OK</text></svg>\n';
    expect(normalizeNativeSvg(valid)).toBe(valid);

    const quirky =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600px" height="240px"><rect x="10px" y="10px" width="120px" height="40px" rx="6px" fill="white" stroke="black" stroke-width="1.5px"/><rect x="150" y="10" width="60" height="40" fill="transparent" stroke="#087f73"/><text x="20" y="34" font-size="14px" font-family=\'"Noto Sans SC", sans-serif\' fill="black">Hello</text></svg>\n';
    const normalized = normalizeNativeSvg(quirky);
    expect(normalized).toContain('width="600"');
    expect(normalized).toContain('height="240"');
    expect(normalized).toContain('font-size="14"');
    expect(normalized).toContain('fill="#ffffff"');
    expect(normalized).toContain('stroke="#17211f"');
    expect(normalized).toContain('fill="none"');
    expect(normalized).toContain("font-family=\"'Noto Sans SC', sans-serif\"");
    expect(validateNativeSvg(normalized, [600, 240])).toEqual([]);

    // Forbidden SVG constructs remain strictly rejected even after normalization
    for (const bad of [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><style>.a{fill:red}</style></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><defs><linearGradient id="g"/></defs></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><defs><clipPath id="c"/></defs></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><defs><filter id="f"/></defs></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><rect x="0" y="0" width="10" height="10" style="fill:#087f73"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><rect x="0" y="0" width="10" height="10" fill="rgba(8,127,115,0.5)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 240" width="600" height="240"><text x="10" y="20" dx="4">hi</text></svg>',
    ]) {
      expect(validateNativeSvg(normalizeNativeSvg(bad), [600, 240]).length).toBeGreaterThan(0);
    }
  });

  it("keeps warm mineral palette & pure-vector guardrails in stripped standard and Drop prompts (no calc, valid toc.part)", async () => {
    const std = readFileSync(new URL("../../docs/wiki-writing-standard.md", import.meta.url), "utf8");
    const kept = stripNonAuthoringStandard(std, { keepVisualSpec: true });
    for (const token of [
      "#087f73",
      "#c78300",
      "#4c65b6",
      "#9a4b86",
      "#b54237",
      "#66716d",
      "#fbfaf6",
      "#ddf4ef",
      "#fff4cf",
      "#e8edff",
      "#f5e6f0",
      "#fbe5e2",
      ">=13.5px",
      "wiki-illustrations",
    ]) {
      expect(kept).toContain(token);
    }

    const f = wikiFixture();
    fixtures.push(f);
    f.write("wiki/HANDBOOK.md", handbookFixture());
    const batch = await acceptBatch(f.root, {
      key: "prompt-contract-check",
      items: [{ name: "note.md", text: "验证 Drop 协议中的色板、纯矢量与目录分组规则。\n" }],
    });

    let discoverSystem = "";
    let generateSystem = "";
    let diagramContractText = "";
    let sawCalcRuleDoc = false;

    const done = await (
      await startDrop(
        f.root,
        batch.id,
        {},
        {
          validate: () => [],
          runAgent: async (req) => {
            const p = JSON.parse(req.stdin);
            const sys = req.args[req.args.indexOf("--system-prompt") + 1] ?? "";
            if (p.mode === "drop-extract") {
              return {
                id: req.id,
                ok: true,
                exitCode: 0,
                stderrTail: "",
                costUsd: 0,
                output: JSON.stringify({
                  summary: "纯矢量图规则检查",
                  quotes: ["验证 Drop 协议中的色板、纯矢量与目录分组规则。"],
                  conditions: [],
                  topics: [{ name: "svg", query: "svg" }],
                }),
              };
            }
            if (p.mode === "drop-discover") {
              discoverSystem = sys;
              return {
                id: req.id,
                ok: true,
                exitCode: 0,
                stderrTail: "",
                costUsd: 0,
                output: JSON.stringify({
                  read: [],
                  fetch: [],
                  search: [],
                  pages: [
                    {
                      path: "concepts/svg-guard.md",
                      reason: "新概念页",
                      toc: { part: "disaggregation", section: "测试" },
                      evidence: [p.notes[0].ref],
                      comparisons: [],
                    },
                  ],
                  question: "",
                  report: "ok",
                  done: true,
                  outcome: { kind: "integrate", reason: "ok", comparisons: [] },
                }),
              };
            }
            if (p.mode === "drop-generate") {
              generateSystem = sys;
              sawCalcRuleDoc = Boolean(p.ruleDocuments?.calc);
              const dcId: string = p.diagramContract?.material;
              if (!diagramContractText && dcId) {
                const mat = (p.materials as { id: string; text: string }[]).find((m) => m.id === dcId);
                if (!mat) {
                  return {
                    id: req.id,
                    ok: true,
                    exitCode: 0,
                    stderrTail: "",
                    costUsd: 0,
                    output: JSON.stringify({ request: { materials: [{ id: dcId }] } }),
                  };
                }
                diagramContractText = mat.text;
              }
              return {
                id: req.id,
                ok: true,
                exitCode: 0,
                stderrTail: "",
                costUsd: 0,
                output: JSON.stringify({
                  text: `---\nid: svg-guard\ntitle: SVG 护栏\ntype: concept\nsummary: 测试\nchapters: ['11']\ntoc:\n  part: disaggregation\n  section: 测试\norigin: drop\nevidence: I\nsources:\n  - ${p.notes[0].ref}\nupdated: '2026-11-19'\n---\n## 机制\n\n纯矢量图测试说明。\n\n## 对照源码\n\n见归档材料 [I]。\n`,
                  diagrams: [],
                  revision: null,
                }),
              };
            }
            return {
              id: req.id,
              ok: true,
              exitCode: 0,
              stderrTail: "",
              costUsd: 0,
              output: JSON.stringify({ issues: [], contradictions: [], report: "ok" }),
            };
          },
        },
      )
    ).done;

    expect(done.state, done.error).toBe("review");
    expect(discoverSystem).toContain("disaggregation");
    expect(discoverSystem).toContain("cases");
    expect(discoverSystem).not.toContain("/serving/");
    expect(sawCalcRuleDoc).toBe(false);
    expect(generateSystem).toContain("#087f73");
    expect(generateSystem).toContain("wiki-illustrations");
    expect(diagramContractText).toContain("SVG Forbidden Syntax Checklist");
    for (const forbidden of [
      "<style>",
      "<linearGradient>",
      "<clipPath>",
      "<filter>",
      'style="',
      "rgba(",
      "dx",
      "dy",
    ]) {
      expect(diagramContractText).toContain(forbidden);
    }
  });
});

describe("Deliverable 3: Stage-2 HANDBOOK & section-integration universal prose-marks", () => {
  it("real wiki/HANDBOOK.md reflects Stage-2 Edition-A rules and lint entries", () => {
    const handbook = readFileSync(new URL("../../wiki/HANDBOOK.md", import.meta.url), "utf8");
    for (const needle of [
      "vllm-ascend@4fdaeb39",
      "Qwen3-8B",
      "Qwen3-30B-A3B",
      "native-svg",
      "stage2-no-calc",
      "stage2-no-ascii-diagram",
      "missing-diagram-illustration",
      "legacy-anchor",
      "invalid-wiki-tool",
      "0 角标",
    ]) {
      expect(handbook).toContain(needle);
    }
  });

  it("section-integration enforces zero prose marks on concepts/ even without a pre-existing ## 对照源码 and auto-creates it", async () => {
    const f = wikiFixture();
    fixtures.push(f);
    const header =
      "---\nid: no-source-sec\ntitle: 无源码区旧概念\ntype: concept\nsummary: 测试\nsources: [https://docs.vllm.ai/en/latest/]\nevidence: S\nupdated: '2026-11-19'\n---\n";
    const previous = `${header}## 核心原理\n\n旧版概念正文没有对照源码节。\n`;
    const draft = `${header}## 核心原理\n\n新版补充了动态分块条件。\n`;

    let calls = 0;
    const sectionInput = {
      path: "concepts/no-source-sec.md",
      previous,
      draft,
      rules: "零正文角标",
      policy: { accountingOnly: true as const },
    };
    const mockAgent = async (req: { id: string; stdin: string }) => {
      const data = JSON.parse(req.stdin);
      if (data.mode === "supplement-redundancy-check") {
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          output: JSON.stringify({ editId: data.editId, redundant: false, quotes: [], reason: "keep" }),
        };
      }
      calls++;
      if (calls === 1) {
        // First attempt leaks an inline prose mark -> must be rejected by prose-marks!
        return {
          id: req.id,
          ok: true,
          exitCode: 0,
          stderrTail: "",
          output: JSON.stringify({
            edits: [
              {
                before: "旧版概念正文没有对照源码节。",
                after: "旧版概念正文没有对照源码节。\n新版补充了动态分块条件 [S1]。",
                kind: "supplement",
                reason: "补充",
                quote: "新版补充了动态分块条件。",
              },
            ],
          }),
        };
      }
      return {
        id: req.id,
        ok: true,
        exitCode: 0,
        stderrTail: "",
        output: JSON.stringify({
          edits: [
            {
              before: "旧版概念正文没有对照源码节。",
              after: "旧版概念正文没有对照源码节。\n新版补充了动态分块条件。",
              sourceNote: "动态分块条件见上游文档 [S1]。",
              kind: "supplement",
              reason: "补充",
              quote: "新版补充了动态分块条件。",
            },
          ],
        }),
      };
    };

    await expect(integrateSections(f.root, sectionInput, { runAgent: mockAgent })).rejects.toThrow(
      /prose-marks/,
    );
    const result = await integrateSections(f.root, sectionInput, { runAgent: mockAgent, retry: true });

    expect(calls).toBe(2);
    expect(result!.text).toContain("## 对照源码\n\n动态分块条件见上游文档 [S1]。");
    const aboveSource = result!.text.split("## 对照源码")[0]!;
    expect(aboveSource).not.toContain("[S1]");
  });
});

describe("Deliverable 4: open-source missing tools/repos/* guard", () => {
  it("createBlobReader returns invalid-commit instead of throwing GitError on missing repo paths", () => {
    const readBlob = createBlobReader();
    const res = readBlob(join(tmpdir(), "definitely-uncloned-repo-xyz-999"), "4fdaeb39", "vllm_ascend/a.py");
    expect(res).toEqual({ kind: "invalid-commit" });
  });

  it("degrades uncloned configured repos on unchanged pages to warnings while strictly blocking raw & newly-added uncloned refs", () => {
    const f = wikiFixture();
    fixtures.push(f);
    f.write("wiki/HANDBOOK.md", handbookFixture());
    const raw = saveRawSnapshot(join(f.root, "wiki"), "本地归档依据。\n");
    f.write(
      "wiki/concepts/existing-upstream.md",
      [
        "---",
        "id: existing-upstream",
        "title: 既有上游页",
        "type: concept",
        "summary: 引用未克隆仓库的既有页面。",
        "chapters: ['11']",
        "sources:",
        "  - vllm-ascend@4fdaeb39:vllm_ascend/ascend_config.py#L1-L10",
        "relations:",
        "  - to: touched-raw",
        "    kind: builds-on",
        "    note: 关联归档材料",
        "evidence: C",
        "updated: '2026-11-19'",
        "---",
        "## 原理",
        "",
        "已有说明。",
        "",
        "## 对照源码",
        "",
        "见上游实现 [C1]。",
        "",
      ].join("\n"),
    );
    f.write(
      "wiki/sources/touched-raw.md",
      `---\nid: touched-raw\ntitle: 新投喂来源\ntype: source\nsummary: 仅引用 raw\nsources: ["raw:${raw.slice(4)}#L1"]\nevidence: I\nrawSources: ["${raw}"]\nupdated: '2026-11-19'\n---\n新投喂正文。\n`,
    );

    const missingRepos = { "vllm-ascend": join(f.root, "tools/repos/vllm-ascend") };

    // When touchedPages only includes touched-raw.md, existing-upstream's uncloned repo degrades to warning!
    const ok = validateIntegrationDetailed(f.root, missingRepos, {
      touchedPages: ["wiki/sources/touched-raw.md"],
      touchedDiagrams: [],
    });
    expect(ok.errors).toEqual([]);
    expect(ok.warnings.some((w) => w.includes("[uncloned-repo]"))).toBe(true);

    // If a touched page introduces a NEW uncloned repo ref not in preservedRefs, it MUST still error!
    f.write(
      "wiki/sources/touched-raw.md",
      `---\nid: touched-raw\ntitle: 新投喂来源\ntype: source\nsummary: 编造未克隆仓引用\nsources: ["vllm-ascend@4fdaeb39:vllm_ascend/fake.py#L1"]\nevidence: C\nupdated: '2026-11-19'\n---\n新投喂正文。\n`,
    );
    const blocked = validateIntegrationDetailed(f.root, missingRepos, {
      touchedPages: ["wiki/sources/touched-raw.md"],
      touchedDiagrams: [],
      preservedRefs: new Map([["wiki/sources/touched-raw.md", new Set()]]),
    });
    expect(blocked.errors.length).toBeGreaterThan(0);
  });
});

describe("Deliverable 5: Windows .cmd shim, claude/codex harness options, and status secret safety", () => {
  it("unwraps Windows npm claude.cmd / ccr.cmd shims to process.execPath + JS script with shell: false", () => {
    const dir = mkdtempSync(join(tmpdir(), "wiki-cmd-shim-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, "node_modules/@anthropic-ai/claude-code"), { recursive: true });
    const jsEntry = join(dir, "node_modules/@anthropic-ai/claude-code/cli.js");
    writeFileSync(jsEntry, "console.log('ok');\n");
    const cmdPath = join(dir, "claude.cmd");
    writeFileSync(
      cmdPath,
      '@ECHO off\r\n"%dp0%\\node.exe"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n',
    );

    const unwrapped = resolveWindowsCmdShim(cmdPath);
    expect(unwrapped).toEqual({
      command: process.execPath,
      argsPrefix: [resolve(jsEntry)],
      shell: false,
    });

    const viaResolve = resolveClaudeCommand({}, undefined, "win32", { claudeCli: cmdPath });
    expect(viaResolve).toEqual(unwrapped);

    const argsWithSettings = restrictedArgs("rules", 1, "openrouter,qwen/qwen3", "user,local");
    expect(argsWithSettings[argsWithSettings.indexOf("--tools") + 1]).toBe("");
    expect(argsWithSettings[argsWithSettings.indexOf("--setting-sources") + 1]).toBe("user,local");
  });

  it("codexAllowUserConfig omits --ignore-user-config & forced ChatGPT flags while retaining read-only sandbox", () => {
    const req = buildChatRequest(
      { message: "hi" },
      { reading: "", citable: "", query: "" },
      {
        wikiRoot: ".",
        provider: "codex",
        model: "deepseek-chat",
        codexAllowUserConfig: true,
        timeoutMs: 1000,
      },
    );
    expect(req.args).not.toContain("--ignore-user-config");
    expect(req.args).not.toContain('forced_login_method="chatgpt"');
    expect(req.args).not.toContain('model_provider="openai"');
    expect(req.args).toContain("read-only");
    expect(req.args).toContain("features.shell_tool=false");
  });

  it("GET /api/wiki/status never exposes raw API keys or claudeEnv secrets, and saveChatModel validates all 5 providers", async () => {
    const f = wikiFixture();
    fixtures.push(f);
    const fakeSecret = "sk-TOP-SECRET-NEVER-LEAK-777777";
    const fakeClaudeSecret = "sk-CLAUDE-ENV-SECRET-888888";
    vi.stubEnv("DEEPSEEK_API_KEY", fakeSecret);

    f.write(
      "wiki/sync.config.local.json",
      JSON.stringify({
        chatProvider: "openai-compatible",
        chatModel: "deepseek-chat",
        apiBaseUrl: "https://api.deepseek.com/v1",
        apiKeyEnv: "DEEPSEEK_API_KEY",
        claudeSettingSources: "user,local",
        claudeEnv: { ANTHROPIC_AUTH_TOKEN: fakeClaudeSecret },
      }),
    );

    const status = readStatus(f.root);
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain(fakeSecret);
    expect(serialized).not.toContain(fakeClaudeSecret);
    expect(status.models).toMatchObject({
      chatProvider: "openai-compatible",
      chatModel: "deepseek-chat",
      apiBaseUrl: "https://api.deepseek.com/v1",
      apiKeyEnv: "DEEPSEEK_API_KEY",
      hasApiKey: true,
      claudeSettingSources: "user,local",
    });

    // saveChatModel accepts anthropic-compatible & harness and rejects raw apiKey field
    await saveChatModel(f.root, {
      chatProvider: "anthropic-compatible",
      chatModel: "deepseek-chat",
      apiBaseUrl: "https://api.deepseek.com/anthropic",
      apiKeyEnv: "DEEPSEEK_API_KEY",
    });
    expect(readStatus(f.root).models).toMatchObject({
      chatProvider: "anthropic-compatible",
      apiBaseUrl: "https://api.deepseek.com/anthropic",
      apiKeyEnv: "DEEPSEEK_API_KEY",
      hasApiKey: true,
    });
    await expect(
      saveChatModel(f.root, {
        chatProvider: "openai-compatible",
        chatModel: "deepseek-chat",
        apiKey: "sk-must-reject",
      }),
    ).rejects.toThrow();
  });
});

describe("Deliverable 6: on-demand sync.config.json without nightly sync fields", () => {
  it("parses on-demand production sync.config.json cleanly and rejects removed nightly sync fields", () => {
    const dir = mkdtempSync(join(tmpdir(), "wiki-prod-sync-"));
    tempDirs.push(dir);
    writeFileSync(join(dir, "sync.config.json"), JSON.stringify({ mode: "production" }));
    expect(readSyncConfig(join(dir, "sync.config.json"))).toMatchObject({
      mode: "production",
      seeds: "wiki/seeds/vllm-ascend.yaml",
      paid: { accountingOnly: true },
    });

    for (const removedField of [
      { fetch: true },
      { parameters: true },
      { maxNewParamPages: 5 },
      { github: true },
      { githubRepo: "vllm-project/vllm-ascend" },
      { patrolAgeDays: 30 },
      { checkUrls: true },
      { maxTasks: 3 },
      { reconcileBatches: 2 },
      { driftSample: 5 },
    ]) {
      writeFileSync(join(dir, "sync.config.json"), JSON.stringify({ mode: "production", ...removedField }));
      expect(() => readSyncConfig(join(dir, "sync.config.json"))).toThrow();
    }

    // Legacy nightly keys in untracked sync.config.local.json are stripped without breaking status/config reads
    writeFileSync(join(dir, "sync.config.json"), JSON.stringify({ mode: "production" }));
    writeFileSync(
      join(dir, "sync.config.local.json"),
      JSON.stringify({ chatProvider: "codex", chatModel: "gpt-6-astra", maxTasks: 0, fetch: true }),
    );
    expect(readSyncConfig(join(dir, "sync.config.json"))).toMatchObject({
      mode: "production",
      chatProvider: "codex",
      chatModel: "gpt-6-astra",
    });

    const realConfig = readSyncConfig(join(process.cwd(), "wiki/sync.config.json"));
    expect(realConfig).toMatchObject({
      mode: "production",
      seeds: "wiki/seeds/vllm-ascend.yaml",
      paid: { accountingOnly: true },
    });
  });
});

function collectFilesByExt(dir: string, exts: readonly string[], out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) collectFilesByExt(full, exts, out);
    else if (exts.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

describe("Deliverable 7: OSS anti-drift, license consistency & public doc hygiene guards", () => {
  const repoRoot = resolve(process.cwd());

  const skillPairs = [
    ["skills/llm-wiki/SKILL.md", ".claude/skills/llm-wiki/SKILL.md"],
    ["skills/vllm-error-trace/SKILL.md", ".agents/skills/vllm-error-trace/SKILL.md"],
  ] as const;

  it.each(skillPairs)("keeps %s byte-identical to %s", (canonical, mirror) => {
    expect(readFileSync(join(repoRoot, canonical)).equals(readFileSync(join(repoRoot, mirror)))).toBe(true);
  });

  it.each([
    "README.md",
    "README.en.md",
    "CONTRIBUTING.md",
    "AGENTS.md",
    "wiki/HANDBOOK.md",
    "wiki/AGENTS-GUIDE.md",
    "wiki/TERMS.md",
    ".github/ISSUE_TEMPLATE/bug_or_errata.yml",
    ".github/ISSUE_TEMPLATE/config.yml",
    "plugin.json",
    "packages/mcp/README.md",
    ...skillPairs.flat(),
  ])("rejects retired version and four-version claims in %s", (rel) => {
    const content = readFileSync(join(repoRoot, rel), "utf8");
    const retired =
      /\bv0\.(?:23|26|30|32)(?:\.\d+)?(?:rc\d*)?\b|四版(?:本|窗口|矩阵|对照)|\b(?:4|four)[- ]versions?\b/i;
    expect(content.match(retired)?.[0], rel).toBeUndefined();
  });

  it("prevents false claims that `pnpm check` runs vitest in CONTRIBUTING.md and PULL_REQUEST_TEMPLATE.md", () => {
    for (const rel of ["CONTRIBUTING.md", ".github/PULL_REQUEST_TEMPLATE.md"]) {
      const content = readFileSync(join(repoRoot, rel), "utf8");
      for (const line of content.split(/\r?\n/)) {
        if (!/\bpnpm check\b/i.test(line) || !/\bvitest\b/i.test(line)) continue;
        expect(line, `${rel} must not claim pnpm check runs vitest`).toMatch(
          /不(?:包含|含|运行)|does not|without/i,
        );
      }
    }
  });

  it("enforces MIT root LICENSE consistency in docs/wiki-assets-and-attribution.md", () => {
    const attribution = readFileSync(join(repoRoot, "docs/wiki-assets-and-attribution.md"), "utf8");
    expect(attribution).toContain("[LICENSE](../LICENSE)");
    expect(attribution).toMatch(/\[LICENSE\]\(\.\.\/LICENSE\)[^\n]*MIT/);
    expect(attribution).not.toMatch(/\[LICENSE\]\(\.\.\/LICENSE\)[^\n]*Apache-2\.0/i);
  });

  it("blocks personal paths (Windows/macOS/legacy infra-view-new) and personal email addresses in tracked public docs and non-test source files", () => {
    const docFiles = [
      "README.md",
      "README.en.md",
      "CONTRIBUTING.md",
      "SECURITY.md",
      "AGENTS.md",
      "CLAUDE.md",
      "packages/mcp/README.md",
      ".claude/skills/llm-wiki/SKILL.md",
      "assets/city/README.md",
      "wiki/AGENTS-GUIDE.md",
      "wiki/HANDBOOK.md",
      ...collectFilesByExt(join(repoRoot, "skills"), [".md", ".yaml"]).map((f) =>
        f.slice(repoRoot.length + 1).replace(/\\/g, "/"),
      ),
      ...collectFilesByExt(join(repoRoot, "docs"), [".md"]).map((f) =>
        f.slice(repoRoot.length + 1).replace(/\\/g, "/"),
      ),
      ...collectFilesByExt(join(repoRoot, ".github"), [".md", ".yml", ".yaml"]).map((f) =>
        f.slice(repoRoot.length + 1).replace(/\\/g, "/"),
      ),
      ...collectFilesByExt(join(repoRoot, ".agents"), [".md", ".yaml"]).map((f) =>
        f.slice(repoRoot.length + 1).replace(/\\/g, "/"),
      ),
    ];
    const sourceFiles = [
      ...collectFilesByExt(join(repoRoot, "src"), [".ts", ".tsx"]),
      ...collectFilesByExt(join(repoRoot, "scripts"), [".ts", ".mjs"]),
      ...collectFilesByExt(join(repoRoot, "server"), [".ts"]),
      ...collectFilesByExt(join(repoRoot, "packages/mcp/src"), [".ts"]),
      ...collectFilesByExt(join(repoRoot, "experiences"), [".js", ".mjs"]),
    ]
      .map((f) => f.slice(repoRoot.length + 1).replace(/\\/g, "/"))
      .filter((rel) => !/\.test\.[cm]?[jt]sx?$/.test(rel));

    const personalEmailRe = /\b[a-z0-9._%+-]+@(?:gmail|qq|163|126|outlook|hotmail)\.com\b/i;
    const personalPathRe = /C:[\\/]+Users[\\/]|\/Users\/[a-zA-Z0-9._-]+\/|infra-view-new/i;

    for (const rel of [...docFiles, ...sourceFiles]) {
      const full = join(repoRoot, rel);
      if (!existsSync(full)) continue;
      const content = readFileSync(full, "utf8");
      expect(content, `${rel} must not contain personal or legacy workspace paths`).not.toMatch(
        personalPathRe,
      );
      expect(content, `${rel} must not contain personal email addresses`).not.toMatch(personalEmailRe);
    }
  });

  it("verifies all local relative markdown links, README <img> assets, E2E spec refs, and live counts stay valid", () => {
    const publicDocs = [
      "README.md",
      "README.en.md",
      "CONTRIBUTING.md",
      "SECURITY.md",
      "AGENTS.md",
      "CLAUDE.md",
      "packages/mcp/README.md",
      "wiki/AGENTS-GUIDE.md",
      "wiki/HANDBOOK.md",
      ".github/PULL_REQUEST_TEMPLATE.md",
      ".claude/skills/llm-wiki/SKILL.md",
      ...collectFilesByExt(join(repoRoot, "skills"), [".md"]).map((f) =>
        f.slice(repoRoot.length + 1).replace(/\\/g, "/"),
      ),
      ...collectFilesByExt(join(repoRoot, ".agents/skills"), [".md"]).map((f) =>
        f.slice(repoRoot.length + 1).replace(/\\/g, "/"),
      ),
      ...collectFilesByExt(join(repoRoot, "docs"), [".md"])
        .map((f) => f.slice(repoRoot.length + 1).replace(/\\/g, "/"))
        .filter((rel) => rel !== "docs/water-town-plan.md"),
    ];
    const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;
    for (const rel of publicDocs) {
      const absDoc = join(repoRoot, rel);
      const raw = readFileSync(absDoc, "utf8");
      // Strip fenced code blocks and inline code spans (which may hold template examples like `<id>.md`)
      const body = raw.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "");
      for (const m of body.matchAll(linkRe)) {
        const href = (m[1] ?? "").trim().replace(/^<|>$/g, "");
        if (!href || /^(?:https?:|mailto:|#)/i.test(href) || href.includes("<")) continue;
        const targetPath = href.split(/[?#]/)[0] ?? "";
        if (!targetPath) continue;
        const resolved = resolve(dirname(absDoc), targetPath);
        expect(existsSync(resolved), `${rel} has broken local link: ${href}`).toBe(true);
      }
    }

    // Verify all HTML <img src="..."> targets in README.md and README.en.md exist on disk
    for (const readmeRel of ["README.md", "README.en.md"]) {
      const readmeRaw = readFileSync(join(repoRoot, readmeRel), "utf8");
      const imgSrcMatches = [...readmeRaw.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)];
      expect(imgSrcMatches.length, `${readmeRel} should embed visual previews`).toBeGreaterThan(0);
      for (const m of imgSrcMatches) {
        const src = m[1]!;
        if (/^https?:\/\//i.test(src)) continue;
        expect(existsSync(resolve(repoRoot, src)), `${readmeRel} broken <img src>: ${src}`).toBe(true);
      }
    }

    // Verify all Playwright E2E spec paths cited in CONTRIBUTING.md and .github/workflows/*.yml exist
    for (const rel of ["CONTRIBUTING.md", ".github/workflows/ci.yml", ".github/workflows/deploy.yml"]) {
      const text = readFileSync(join(repoRoot, rel), "utf8");
      const specRefs = [...text.matchAll(/\btests\/[a-z0-9_.-]+\.spec\.ts\b/gi)];
      expect(specRefs.length, `${rel} should reference active E2E specs`).toBeGreaterThan(0);
      for (const m of specRefs) {
        expect(existsSync(resolve(repoRoot, m[0])), `${rel} references missing E2E spec: ${m[0]}`).toBe(true);
      }
    }

    // Live page, concept, diagram, cutaway plate, sandbox & model counts stay synchronized across public docs
    const registry = JSON.parse(readFileSync(join(repoRoot, "src/content/wiki/registry.json"), "utf8")) as {
      pages: Array<{ type?: string }>;
    };
    const livePages = registry.pages.length;
    const liveConcepts = registry.pages.filter((p) => p.type === "concept" || p.type === "feature").length;
    const liveDiagrams = readdirSync(join(repoRoot, "wiki/diagrams")).filter((n) =>
      n.endsWith(".yaml"),
    ).length;
    const interactiveRegistrySrc = readFileSync(
      join(repoRoot, "src/content/wiki/interactive-diagrams.ts"),
      "utf8",
    );
    const liveSandboxes = [...interactiveRegistrySrc.matchAll(/\.\.\.createLazyInteractiveDiagram\(/g)]
      .length;
    const liveModels = catalog.length;

    // Verify every .webp in public/wiki-illustrations/ is actively referenced by wiki/diagrams/*.svg (zero orphans)
    const referencedPlateSet = new Set<string>();
    const svgPlateRefRe = /\.\/wiki-illustrations\/([a-z0-9_.-]+\.webp)/gi;
    for (const svgName of readdirSync(join(repoRoot, "wiki/diagrams")).filter((n) => n.endsWith(".svg"))) {
      const svgRaw = readFileSync(join(repoRoot, "wiki/diagrams", svgName), "utf8");
      for (const m of svgRaw.matchAll(svgPlateRefRe)) {
        referencedPlateSet.add(m[1]!);
      }
    }
    const diskPlates = readdirSync(join(repoRoot, "public/wiki-illustrations"))
      .filter((n) => n.endsWith(".webp"))
      .sort();
    expect(diskPlates, "public/wiki-illustrations must have zero orphaned or missing .webp plates").toEqual(
      [...referencedPlateSet].sort(),
    );
    const livePlates = referencedPlateSet.size;

    const pageCountRe =
      /(?:[`*_])?(\d+)(?:[`*_])?\s*(?:篇(?:正式(?!参数)|源码|知识|Markdown)|source-pinned wiki entries|Formal Entries)/g;
    const conceptCountRe = /(?:[`*_])?(\d+)(?:[`*_])?\s*(?:篇?概念(?:与|\/)特性(?:页)?|Concepts\/Features)/g;
    const diagramCountRe =
      /(?:2D\s*矢量图[（(]\s*(?:[`*_])?(\d+)(?:[`*_])?\s*套|(?:[`*_])?(\d+)(?:[`*_])?\s*(?:[套张](?:矢量)?机制图|[套张]图定义|套矢量图|套图(?!表)|verified vector diagrams|Verified Vector Diagrams))/g;
    const plateCountRe =
      /(?:[`*_])?(\d+)(?:[`*_])?\s*(?:张(?:透明去底\s*`PLATE`\s*)?剖面插画|张\s*`PLATE`|张\s*\.webp\s*插画|cutaway plates|Cutaway Plates)/g;
    const sandboxCountRe =
      /(?:[`*_])?(\d+)(?:[`*_])?\s*(?:座(?:\s*SHA-256\s*(?:指纹)?锁定[的]?)?(?:\s*页内)?(?:\s*2D)?\s*(?:交互)?沙盘|(?:interactive\s+)?2D\s+[Ss]andboxes)/g;

    const pageAndConceptDocs = [
      "README.md",
      "README.en.md",
      "CONTRIBUTING.md",
      "wiki/HANDBOOK.md",
      "wiki/AGENTS-GUIDE.md",
      "docs/CONTRIBUTE-WIKI.md",
      "docs/ARCHITECTURE.md",
      "docs/wiki-writing-standard.md",
    ];
    for (const rel of pageAndConceptDocs) {
      const text = readFileSync(join(repoRoot, rel), "utf8");
      const pageMatches = [...text.matchAll(pageCountRe)].map((m) => Number(m[1]));
      const conceptMatches = [...text.matchAll(conceptCountRe)].map((m) => Number(m[1]));
      expect(pageMatches.length, `${rel} must cite contextual page count (${livePages})`).toBeGreaterThan(0);
      expect(
        conceptMatches.length,
        `${rel} must cite contextual concept count (${liveConcepts})`,
      ).toBeGreaterThan(0);
      for (const n of pageMatches) {
        expect(n, `${rel} has stale page count ${n} (expected ${livePages})`).toBe(livePages);
      }
      for (const n of conceptMatches) {
        expect(n, `${rel} has stale concept count ${n} (expected ${liveConcepts})`).toBe(liveConcepts);
      }
    }

    const mediaInventoryDocs = [
      "README.md",
      "README.en.md",
      "wiki/HANDBOOK.md",
      "wiki/AGENTS-GUIDE.md",
      "docs/CONTRIBUTE-WIKI.md",
      "docs/ARCHITECTURE.md",
      "docs/wiki-writing-standard.md",
      "docs/wiki-assets-and-attribution.md",
    ];
    for (const rel of mediaInventoryDocs) {
      const text = readFileSync(join(repoRoot, rel), "utf8");
      const diagramMatches = [...text.matchAll(diagramCountRe)].map((m) => Number(m[1] ?? m[2]));
      const plateMatches = [...text.matchAll(plateCountRe)].map((m) => Number(m[1]));
      const sandboxMatches = [...text.matchAll(sandboxCountRe)].map((m) => Number(m[1]));
      expect(
        diagramMatches.length,
        `${rel} must cite contextual diagram count (${liveDiagrams})`,
      ).toBeGreaterThan(0);
      expect(plateMatches.length, `${rel} must cite cutaway plate count (${livePlates})`).toBeGreaterThan(0);
      expect(
        sandboxMatches.length,
        `${rel} must cite interactive 2D sandbox count (${liveSandboxes})`,
      ).toBeGreaterThan(0);
      for (const n of diagramMatches) {
        expect(n, `${rel} has stale diagram count ${n} (expected ${liveDiagrams})`).toBe(liveDiagrams);
      }
      for (const n of plateMatches) {
        expect(n, `${rel} has stale cutaway plate count ${n} (expected ${livePlates})`).toBe(livePlates);
      }
      for (const n of sandboxMatches) {
        expect(n, `${rel} has stale sandbox count ${n} (expected ${liveSandboxes})`).toBe(liveSandboxes);
      }
    }

    // Historical v0.2 perf roadmap explicitly clarifies live HEAD sandbox count
    const roadmapPerf = readFileSync(join(repoRoot, "docs/ROADMAP-PERF.md"), "utf8");
    expect(roadmapPerf).toContain(`${liveSandboxes} active sandboxes`);

    // Contributor docs must prescribe a runnable wiki:rebase-pins example with mandatory --repo/--from-sha/--to-sha
    for (const rel of ["CONTRIBUTING.md", "docs/CONTRIBUTE-WIKI.md"]) {
      const text = readFileSync(join(repoRoot, rel), "utf8");
      expect(text, `${rel} must not prescribe bare 'wiki:rebase-pins --report'`).not.toContain(
        "pnpm wiki:rebase-pins --report",
      );
      expect(text, `${rel} must include runnable --repo/--from-sha/--to-sha rebase example`).toMatch(
        /pnpm wiki:rebase-pins --repo vllm-ascend --from-sha [0-9a-f]{7,40} --to-sha [0-9a-f]{7,40} --report/,
      );
    }

    // Public hardware lists must include Ascend 950PR (`950pr-128g`)
    for (const rel of ["README.md", "README.en.md"]) {
      const text = readFileSync(join(repoRoot, rel), "utf8");
      expect(text, `${rel} must list 950pr-128g card SKU`).toContain("950pr-128g");
      expect(text, `${rel} must list 950PR hardware`).toContain("950PR");
      expect(text, `${rel} badge must match ${liveModels} catalog models`).toMatch(
        new RegExp(`_${liveModels}_(?:款模型|Models)`),
      );
      expect(text, `${rel} must not advertise retired 43-model count`).not.toMatch(/43_(?:款模型|Models)/);
    }
    const errataTpl = readFileSync(join(repoRoot, ".github/ISSUE_TEMPLATE/bug_or_errata.yml"), "utf8");
    expect(errataTpl).toContain("950PR");

    // Deploy workflow & CONTRIBUTING.md E2E preview gate parity
    const deployYml = readFileSync(join(repoRoot, ".github/workflows/deploy.yml"), "utf8");
    const contributingMd = readFileSync(join(repoRoot, "CONTRIBUTING.md"), "utf8");
    expect(deployYml).toContain("pnpm test:integration");
    for (const spec of [
      "tests/pixel-journey.spec.ts",
      "tests/anomaly-lab.spec.ts",
      "tests/interactive-sandboxes.spec.ts",
      "tests/wiki-plates-and-params.spec.ts",
      "tests/workbench-v2-experiment.spec.ts",
    ]) {
      expect(deployYml, `deploy.yml must run ${spec}`).toContain(spec);
      expect(contributingMd, `CONTRIBUTING.md must list ${spec}`).toContain(spec);
    }

    // Default `pnpm media:readme` refreshes all 8 README-linked showcase WebP assets
    const defaultMediaPlan = buildCapturePlan(parseReadmeMediaArgs([]));
    const plannedFiles = defaultMediaPlan.outputs.map((o) => o.file.replace(/\\/g, "/"));
    for (const asset of [
      "docs/assets/preview-cover.webp",
      "docs/assets/preview-reader.webp",
      "docs/assets/preview-galaxy.webp",
      "docs/assets/preview-journey.webp",
      "docs/assets/preview-model.webp",
      "docs/assets/preview-workbench.webp",
      "docs/assets/demo-workbench.webp",
      "docs/assets/demo-hardware.webp",
    ]) {
      expect(plannedFiles).toContain(asset);
    }
  });

  it("validates @infra-lab/mcp zero-dep package metadata, multi-platform plugin manifests, and portable skills parity", () => {
    const liveModels = catalog.length;
    // 1. Standalone @infra-lab/mcp package.json
    const mcpPkg = JSON.parse(readFileSync(join(repoRoot, "packages/mcp/package.json"), "utf8")) as {
      name: string;
      description?: string;
      license: string;
      bin?: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    expect(mcpPkg.name).toBe("@infra-lab/mcp");
    expect(mcpPkg.license).toBe("MIT");
    expect(mcpPkg.bin?.["infra-lab-mcp"]).toBe("./dist/cli.mjs");
    expect(Object.keys(mcpPkg.dependencies ?? {})).toEqual([]);
    if (mcpPkg.description && !mcpPkg.description.includes("43-model")) {
      expect(mcpPkg.description).toContain(`${liveModels}-model`);
    }

    // 2. Antigravity root plugin.json (strictly documented top-level keys only)
    const agyAllowedKeys = new Set([
      "name",
      "displayName",
      "version",
      "description",
      "logo",
      "suggestedPrompts",
      "author",
      "homepage",
      "repository",
      "disabled",
    ]);
    const agyPlugin = JSON.parse(readFileSync(join(repoRoot, "plugin.json"), "utf8")) as Record<
      string,
      unknown
    >;
    expect(agyPlugin.name).toBe("infra-lab");
    expect(String(agyPlugin.description)).toContain(`${liveModels}-model`);
    expect(String(agyPlugin.description)).not.toContain("43-model");
    expect(typeof agyPlugin.repository).toBe("string");
    expect(String(agyPlugin.repository)).toBe("https://github.com/BailanCaptain/infra-lab");
    expect(Array.isArray(agyPlugin.suggestedPrompts)).toBe(true);
    expect((agyPlugin.suggestedPrompts as unknown[]).length).toBeLessThanOrEqual(3);
    for (const key of Object.keys(agyPlugin)) {
      expect(agyAllowedKeys.has(key), `plugin.json has undocumented top-level key: ${key}`).toBe(true);
    }

    // 3. Claude Code, Codex, and Cursor plugin & marketplace manifests
    for (const rel of [
      ".claude-plugin/plugin.json",
      ".codex-plugin/plugin.json",
      ".cursor-plugin/plugin.json",
    ]) {
      const manifest = JSON.parse(readFileSync(join(repoRoot, rel), "utf8")) as {
        name: string;
        description: string;
        license: string;
        skills: string;
      };
      expect(manifest.name, rel).toBe("infra-lab");
      expect(manifest.description, rel).toContain(`${liveModels}-model`);
      expect(manifest.description, rel).not.toContain("43-model");
      expect(manifest.license, rel).toBe("MIT");
      expect(manifest.skills, rel).toBe("./skills");
      expect(existsSync(resolve(repoRoot, manifest.skills)), `${rel} missing skills dir`).toBe(true);
    }

    const claudeMarket = JSON.parse(
      readFileSync(join(repoRoot, ".claude-plugin/marketplace.json"), "utf8"),
    ) as {
      name: string;
      plugins: Array<{ name: string; description: string; source: string; license: string }>;
    };
    expect(claudeMarket.name).toBe("infra-lab");
    expect(claudeMarket.plugins[0]).toMatchObject({ name: "infra-lab", source: "./", license: "MIT" });
    expect(claudeMarket.plugins[0]!.description).toContain(`${liveModels}-model`);
    expect(claudeMarket.plugins[0]!.description).not.toContain("43-model");
    expect(existsSync(resolve(repoRoot, claudeMarket.plugins[0]!.source))).toBe(true);

    const codexMarket = JSON.parse(
      readFileSync(join(repoRoot, ".agents/plugins/marketplace.json"), "utf8"),
    ) as {
      name: string;
      plugins: Array<{
        name: string;
        description: string;
        source: { source: string; path: string };
        license: string;
      }>;
    };
    expect(codexMarket.name).toBe("infra-lab");
    expect(codexMarket.plugins[0]).toMatchObject({
      name: "infra-lab",
      source: { source: "local", path: "./" },
      license: "MIT",
    });
    expect(codexMarket.plugins[0]!.description).toContain(`${liveModels}-model`);
    expect(codexMarket.plugins[0]!.description).not.toContain("43-model");
    expect(existsSync(resolve(repoRoot, codexMarket.plugins[0]!.source.path))).toBe(true);
  });
});
