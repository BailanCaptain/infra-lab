import { describe, expect, it } from "vitest";
import {
  classifyPageVersionAvailability,
  parseVersionSlice,
  validateSliceActiveWindow,
} from "../../src/content/wiki/slices";
import type { LoadedDiagram } from "./diagrams";
import { assertRetiredWindowDroppable } from "./fact-disposition";
import { parsePage } from "./pages";
import {
  validateRetiredSurfaceDiagrams,
  validateRetiredSurfacePages,
  validateRetiredSurfaceSlices,
} from "./retired-version-validator";
import { SIMULATED_WAVE3_REGISTRY } from "./version-registry.fixture";

function mkPage(file: string, id: string, body: string, sources: string[], verified: string[]) {
  const raw = [
    "---",
    `id: ${id}`,
    `title: ${id}`,
    "type: concept",
    "summary: demo",
    `sources: ${JSON.stringify(sources)}`,
    `verified: ${JSON.stringify(verified)}`,
    'evidence: "C"',
    'updated: "2026-12-28"',
    "---",
    body,
    "",
  ].join("\n");
  return parsePage(file, raw).page!;
}

describe("Wave 1A schema, active-surface retired validator, slices & fact-disposition guards", () => {
  it("validates Exception C in versionRegistrySchema and flags leaked v0.30/v0.32 pins/prose in Wave 3 mode", () => {
    const leaked = mkPage(
      "concepts/demo-leak.md",
      "demo-leak",
      "默认使用 v0.30.0 行为，且吞吐阈值 0.30 与 0.32 不应误报。",
      ["vllm-ascend@c09d3e20:vllm_ascend/platform.py#L1-L5"],
      ["releases/v0.30.0", "releases/v0.34.0"],
    );
    const decimalOnly = mkPage(
      "concepts/decimal-ok.md",
      "decimal-ok",
      "默认系数为 0.30 与 0.32，外链 https://docs.vllm.ai/en/v0.30.0/ 不受影响。",
      ["vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1-L5"],
      ["releases/v0.34.0", "main"],
    );
    const excC = mkPage(
      "sources/ascend-910b3-measured-baseline.md",
      "ascend-910b3-measured-baseline",
      "Ascend 910B3 在 v0.30.0 上实测 [M1]。",
      ["vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1-L5"],
      [],
    );
    const migrationNote = mkPage(
      "concepts/v034-release-baseline.md",
      "v034-release-baseline",
      "从 v0.30.0 / v0.32.0rc 升级迁移至 v0.34.0 的关键变更。",
      ["vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1-L5"],
      ["releases/v0.34.0", "main"],
    );
    const removalNote = mkPage(
      "concepts/dynamic-chunked-pp.md",
      "dynamic-chunked-pp",
      "旧参数 profiling_chunk_config 已于 v0.34.0 移除（v0.30.0 曾使用）。",
      ["vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1-L5"],
      ["releases/v0.34.0", "main"],
    );

    const problems = validateRetiredSurfacePages([leaked, decimalOnly, excC, migrationNote, removalNote], {
      registry: SIMULATED_WAVE3_REGISTRY,
    });
    expect(problems.every((p) => p.file === "concepts/demo-leak.md")).toBe(true);
    expect(problems.some((p) => p.message.includes("releases/v0.30.0"))).toBe(true);
    expect(problems.some((p) => p.message.includes("c09d3e20"))).toBe(true);
    expect(problems.some((p) => p.message.includes("v0.30.0"))).toBe(true);
  });

  it("validates diagrams & slices against Wave 3 retired registry while allowing Exception C measured diagrams", () => {
    const diagrams = new Map<string, LoadedDiagram>([
      [
        "normal-diag",
        {
          id: "normal-diag",
          specFile: "diagrams/normal-diag.yaml",
          svgFile: "diagrams/normal-diag.svg",
          spec: {
            mode: "native-svg",
            id: "normal-diag",
            caption: "旧版 v0.32.0rc 机制",
            size: [800, 400],
            pins: [
              { source: "vllm-ascend@8b228fa5:vllm_ascend/platform.py#L1-L5", symbols: ["NPUPlatform"] },
            ],
          } as unknown as LoadedDiagram["spec"],
        },
      ],
      [
        "acl-graph-fig-910b3-u090-oom-and-tp-growth",
        {
          id: "acl-graph-fig-910b3-u090-oom-and-tp-growth",
          specFile: "diagrams/acl-graph-fig-910b3-u090-oom-and-tp-growth.yaml",
          svgFile: "diagrams/acl-graph-fig-910b3-u090-oom-and-tp-growth.svg",
          spec: {
            mode: "native-svg",
            id: "acl-graph-fig-910b3-u090-oom-and-tp-growth",
            caption: "Ascend 910B3 v0.30.0 实测",
            size: [860, 580],
            pins: [
              {
                source: "vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1-L5",
                symbols: ["capture_model"],
              },
            ],
          } as unknown as LoadedDiagram["spec"],
        },
      ],
    ]);
    const diagProblems = validateRetiredSurfaceDiagrams(diagrams, { registry: SIMULATED_WAVE3_REGISTRY });
    expect(diagProblems.map((p) => p.file)).toEqual([
      "diagrams/normal-diag.yaml",
      "diagrams/normal-diag.yaml",
    ]);

    const staleSlice = parseVersionSlice(
      [
        "pageId: demo",
        "baseline: releases/v0.30.0",
        "versions: [releases/v0.30.0, releases/v0.34.0, main]",
        "verified: [releases/v0.30.0, main]",
        "sources: []",
      ].join("\n"),
    );
    const sliceProblems = validateRetiredSurfaceSlices([{ file: "slices/demo.yaml", slice: staleSlice }], {
      registry: SIMULATED_WAVE3_REGISTRY,
    });
    expect(sliceProblems.some((p) => p.rule === "slice-active-window")).toBe(true);
    expect(sliceProblems.some((p) => p.rule === "retired-version-surface")).toBe(true);
  });

  it("classifies main-only vs baseline-available pages cleanly without leaking retired refs or re-injecting baseline", () => {
    const staleSlice = parseVersionSlice(
      [
        "pageId: npu-op-timeout-seconds-b0b26172f243",
        "baseline: releases/v0.34.0",
        "versions: [releases/v0.34.0, main]",
        "verified: [releases/v0.30.0, releases/v0.34.0, main]",
        "sources: []",
      ].join("\n"),
    );
    expect(validateSliceActiveWindow(staleSlice, ["releases/v0.34.0", "main"])).toContain(
      "切片 verified 包含非现役版本「releases/v0.30.0」",
    );

    const avail = classifyPageVersionAvailability(
      { verified: ["main"] },
      staleSlice,
      ["releases/v0.34.0", "main"],
      "releases/v0.34.0",
    );
    expect(avail.mainOnly).toBe(true);
    expect(avail.baselineAvailable).toBe(false);
    expect(avail.effectiveVerified).toEqual(["main"]);
    expect(avail.retiredVerified).toEqual(["releases/v0.30.0"]);
  });

  it("guards fact-disposition retired-window against dropping measured evidence, mixed headings, or mixed-version facts", () => {
    expect(() =>
      assertRetiredWindowDroppable(
        "concepts/demo.md",
        { fact: "v0.30.0 在 910B3 实测 TPOT 为 18.5 ms [M1]。" },
        SIMULATED_WAVE3_REGISTRY,
      ),
    ).toThrow(/硬件实测证据/);

    expect(() =>
      assertRetiredWindowDroppable(
        "concepts/demo.md",
        { fact: "通用调度约束：块大小为 128。", context: "## v0.30.0 与 v0.34.0 调度对比" },
        SIMULATED_WAVE3_REGISTRY,
      ),
    ).toThrow(/仅标题含旧版/);

    expect(() =>
      assertRetiredWindowDroppable(
        "concepts/demo.md",
        { fact: "v0.30.0 默认开启 MRv1，而 v0.34.0 改为仅保留 MRv2。" },
        SIMULATED_WAVE3_REGISTRY,
      ),
    ).toThrow(/混合事实/);

    // P2-03: measured context, abbreviated active version (v0.34 / v0.34+), and bare decimal 0.23
    expect(() =>
      assertRetiredWindowDroppable(
        "concepts/demo.md",
        { fact: "v0.30.0 TPOT 实测 18.5 ms", context: "## Ascend 910B3 实测 [M1]" },
        SIMULATED_WAVE3_REGISTRY,
      ),
    ).toThrow(/硬件实测证据/);
    expect(() =>
      assertRetiredWindowDroppable(
        "concepts/demo.md",
        { fact: "v0.30.0 和 v0.34 的共同约束" },
        SIMULATED_WAVE3_REGISTRY,
      ),
    ).toThrow(/混合事实/);
    expect(() =>
      assertRetiredWindowDroppable(
        "concepts/demo.md",
        { fact: "v0.30.0 与 v0.34+ 新增特性" },
        SIMULATED_WAVE3_REGISTRY,
      ),
    ).toThrow(/混合事实/);
    expect(() =>
      assertRetiredWindowDroppable(
        "concepts/demo.md",
        { fact: "利用率 0.23 正常" },
        SIMULATED_WAVE3_REGISTRY,
      ),
    ).toThrow(/非退市版本窗口/);

    // Pure retired-only non-measured fact is allowed
    expect(() =>
      assertRetiredWindowDroppable(
        "concepts/demo.md",
        { fact: "v0.30.0 在旧分支保留了 profiling_chunk_config 开关。" },
        SIMULATED_WAVE3_REGISTRY,
      ),
    ).not.toThrow();
  });

  it("enforces Codex P2-01/P2-02: Exception C allowedShas, sentence-end period, summary, non-migration lines, and main-only slice re-injection", () => {
    const badExcC = mkPage(
      "sources/ascend-910b3-measured-baseline.md",
      "ascend-910b3-measured-baseline",
      "实测基线",
      ["vllm-ascend@8b228fa5:vllm_ascend/worker/worker.py#L1-L5"],
      [],
    );
    const periodPage = mkPage(
      "concepts/period.md",
      "period",
      "默认使用 v0.30.0.",
      ["vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1-L5"],
      ["releases/v0.34.0", "main"],
    );
    const summaryPage = mkPage(
      "concepts/summary-leak.md",
      "summary-leak",
      "干净正文",
      ["vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1-L5"],
      ["releases/v0.34.0", "main"],
    );
    summaryPage.fm.summary = "基于 v0.30.0 的总结";
    const baselinePage = mkPage(
      "concepts/v034-release-baseline.md",
      "v034-release-baseline",
      "## 核心变化\n启动默认使用 v0.30.0\n\n## 升级迁移说明\n从 v0.30.0 升级迁移注意事项。",
      ["vllm-ascend@4fdaeb39:vllm_ascend/platform.py#L1-L5"],
      ["releases/v0.34.0", "main"],
    );
    const pageProblems = validateRetiredSurfacePages([badExcC, periodPage, summaryPage, baselinePage], {
      registry: SIMULATED_WAVE3_REGISTRY,
    });
    expect(pageProblems.some((p) => p.file === "sources/ascend-910b3-measured-baseline.md")).toBe(true);
    expect(pageProblems.some((p) => p.file === "concepts/period.md")).toBe(true);
    expect(pageProblems.some((p) => p.file === "concepts/summary-leak.md")).toBe(true);
    expect(pageProblems.some((p) => p.file === "concepts/v034-release-baseline.md")).toBe(true);

    const mainOnlySlice = parseVersionSlice(
      [
        "pageId: npu-op-timeout-seconds-b0b26172f243",
        "baseline: releases/v0.34.0",
        "versions: [releases/v0.34.0, main]",
        "verified: [releases/v0.34.0, main]",
        "sources: []",
      ].join("\n"),
    );
    const sliceIssues = validateSliceActiveWindow(
      mainOnlySlice,
      ["releases/v0.34.0", "main"],
      ["rfork:main"],
      {
        pageVerified: ["main"],
        baselineRef: "releases/v0.34.0",
      },
    );
    expect(sliceIssues.some((m) => m.includes("main-only"))).toBe(true);
  });

  it("enforces zero Exception C bypass on live VERSION_REGISTRY across baseline page and all 6 formerly-protected diagrams", () => {
    const staleBaselinePage = mkPage(
      "sources/ascend-910b3-measured-baseline.md",
      "ascend-910b3-measured-baseline",
      "Ascend 910B3 在 v0.30.0 上实测。",
      ["vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1-L5", "vllm@ced6857a:vllm/config/cache.py#L1-L5"],
      ["releases/v0.34.0"],
    );
    const pageProblems = validateRetiredSurfacePages([staleBaselinePage]);
    expect(pageProblems.some((p) => p.message.includes("c09d3e20"))).toBe(true);
    expect(pageProblems.some((p) => p.message.includes("ced6857a"))).toBe(true);
    expect(pageProblems.some((p) => p.message.includes("v0.30.0"))).toBe(true);

    const retiredExceptionCDiagramIds = [
      "acl-graph-fig-910b3-u090-oom-and-tp-growth",
      "afa-fig-kv-interleaved-contiguous-tax",
      "ep-fig-910b3-moe-vs-dense-and-ep8",
      "pd-fig-910b3-short-prompt-and-eager-trap",
      "tp-fig-910b3-negative-scaling",
      "roofline-ceiling-and-shift",
    ];
    for (const id of retiredExceptionCDiagramIds) {
      const diagrams = new Map<string, LoadedDiagram>([
        [
          id,
          {
            id,
            specFile: `diagrams/${id}.yaml`,
            svgFile: `diagrams/${id}.svg`,
            spec: {
              mode: "native-svg",
              id,
              caption: "Ascend 910B3 v0.30.0 实测",
              size: [860, 580],
              pins: [
                {
                  source: "vllm-ascend@c09d3e20:vllm_ascend/worker/worker.py#L1-L5",
                  symbols: ["capture_model"],
                },
                {
                  source: "vllm@ced6857a:vllm/config/cache.py#L1-L5",
                  symbols: ["CacheConfig"],
                },
              ],
            } as unknown as LoadedDiagram["spec"],
          },
        ],
      ]);
      const diagProblems = validateRetiredSurfaceDiagrams(diagrams);
      expect(diagProblems.some((p) => p.message.includes("c09d3e20"))).toBe(true);
      expect(diagProblems.some((p) => p.message.includes("ced6857a"))).toBe(true);
      expect(diagProblems.some((p) => p.message.includes("v0.30.0"))).toBe(true);
    }
  });
});
