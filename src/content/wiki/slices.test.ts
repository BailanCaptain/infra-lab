import { describe, expect, it } from "vitest";
import {
  collectNumberedMarks,
  composePageWithVersionSlice,
  parseVersionSlice,
  renderVersionSliceMarkdown,
  shiftSliceEvidenceMarks,
  sliceRelPath,
  V2_VERSION_WINDOW,
} from "./slices";

const SAMPLE_SLICE_YAML = `
pageId: kv-cache
baseline: releases/v0.30.0
versions:
  - releases/v0.30.0
  - releases/v0.32.0rc
  - releases/v0.34.0
  - main
updated: "2026-12-02"
summary: "主基线为 v0.30.0（MRv1 默认）；v0.32.0rc 切 MRv2 默认 [C1]，v0.34.0 与 main 移除 MRv1 [C2]。"
matrix:
  - aspect: "默认执行引擎"
    cells:
      "releases/v0.30.0": "MRv1 默认，\`model_runner_v1.py\` [C1]"
      "releases/v0.32.0rc": "MRv2 默认，MRv1 退居黑名单兜底 [C1]"
      "releases/v0.34.0": "MRv1 物理移除，仅留 \`worker/v2/\` [C2]"
      main: "同 v0.34.0 [C2]"
notes: |
  ### 迁移注意点
  - 从 v0.30.0 升到 v0.34.0 时，\`[C1]\` 代码字面量不应被偏移，正文标记 [S3] 应偏移。
  \`\`\`python
  x = arr[C1]
  \`\`\`
sources:
  - "vllm-ascend@8b228fa503bc96f08cad151c90ab0c4b5b2f1dcf:vllm_ascend/mrv2_utils.py#L130-L145"
  - "vllm-ascend@7f89bbb5a2f434c7f2b04587386fde0062ae2bd2:vllm_ascend/worker/v2/model_runner.py#L1-L20"
  - "https://docs.vllm.ai/projects/ascend/en/latest/index.html"
verified:
  - releases/v0.30.0
  - releases/v0.32.0rc
  - releases/v0.34.0
  - main
`;

describe("version slices", () => {
  it("parses valid slice YAML and rejects unknown version keys or out-of-range marks", () => {
    const slice = parseVersionSlice(SAMPLE_SLICE_YAML, "kv-cache");
    expect(slice.pageId).toBe("kv-cache");
    expect(slice.versions).toEqual([...V2_VERSION_WINDOW]);
    expect(slice.sources).toHaveLength(3);
    expect(sliceRelPath("kv-cache")).toBe("slices/kv-cache.yaml");

    expect(() =>
      parseVersionSlice(
        `
pageId: kv-cache
versions: ["releases/v0.30.0"]
matrix:
  - aspect: "a"
    cells:
      "v0.30.0": "typo key"
`,
        "kv-cache",
      ),
    ).toThrow(/不在 versions 列表/);

    expect(() =>
      parseVersionSlice(
        `
pageId: kv-cache
summary: "越界引用 [C2]"
sources:
  - "https://docs.vllm.ai/projects/ascend/en/latest/index.html"
`,
        "kv-cache",
      ),
    ).toThrow(/超出 slice.sources 范围/);
  });

  it("shifts numbered evidence marks deterministically while ignoring inline/fenced code", () => {
    const raw = "结论 [C1] 与 [S2] 和 [D]，代码 `[C1]`：\n```ts\nconst a = [C2];\n```\n尾部 [M3]";
    expect(collectNumberedMarks(raw)).toEqual([
      { level: "C", index: 1 },
      { level: "S", index: 2 },
      { level: "M", index: 3 },
    ]);
    expect(shiftSliceEvidenceMarks(raw, 4)).toBe(
      "结论 [C5] 与 [S6] 和 [D]，代码 `[C1]`：\n```ts\nconst a = [C2];\n```\n尾部 [M7]",
    );
  });

  it("passes page through unchanged when slice is absent", () => {
    const out = composePageWithVersionSlice(
      {
        id: "kv-cache",
        body: "## 正文\n\n内容。\n\n## 对照源码\n\n- 入口 [C1]\n",
        sources: ["vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/worker/worker.py#L1-L5"],
        verified: ["releases/v0.30.0"],
      },
      null,
    );
    expect(out.hasSlice).toBe(false);
    expect(out.sources).toHaveLength(1);
    expect(out.body).toContain("- 入口 [C1]");
  });

  it("merges slice sources with deterministic offset and injects matrix at top of ## 对照源码", () => {
    const slice = parseVersionSlice(SAMPLE_SLICE_YAML, "kv-cache");
    const baseSources = [
      "vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/worker/worker.py#L1-L5",
      "vllm@ced6857afa0ea7b2e3f0846a62e1394e90f15607:vllm/v1/core/kv_cache_manager.py#L1-L10",
    ];
    const out = composePageWithVersionSlice(
      {
        id: "kv-cache",
        body: "## 机制\n\n正文。\n\n## 生产边界与防坑速查表\n\n- 边界。\n\n## 对照源码\n\n- 主基线入口 [C1]\n",
        sources: baseSources,
        verified: ["releases/v0.30.0"],
      },
      slice,
    );

    expect(out.hasSlice).toBe(true);
    expect(out.sliceSourceOffset).toBe(2);
    expect(out.sources).toEqual([...baseSources, ...slice.sources]);
    expect(out.verified).toEqual(["releases/v0.30.0", "releases/v0.32.0rc", "releases/v0.34.0", "main"]);
    // Offset +2: [C1]->[C3], [C2]->[C4], [S3]->[S5]; inline/fenced `[C1]` stays untouched
    expect(out.body).toContain("[C3]");
    expect(out.body).toContain("[C4]");
    expect(out.body).toContain("[S5]");
    expect(out.body).toContain("`[C1]` 代码字面量不应被偏移");
    expect(out.body).toContain("x = arr[C1]");
    // Injected at start of ## 对照源码 before baseline bullet
    const srcIdx = out.body.indexOf("## 对照源码");
    const sliceIdx = out.body.indexOf("### 版本差异");
    const baseIdx = out.body.indexOf("- 主基线入口 [C1]");
    expect(srcIdx).toBeGreaterThan(-1);
    expect(sliceIdx).toBeGreaterThan(srcIdx);
    expect(baseIdx).toBeGreaterThan(sliceIdx);
  });

  it("appends ## 对照源码 before param auto-generated sections when absent in .md", () => {
    const slice = parseVersionSlice(SAMPLE_SLICE_YAML, "kv-cache");
    const out = composePageWithVersionSlice(
      {
        id: "kv-cache",
        body: "## 事实表\n\n正文。\n\n## 参数定义（自动生成）\n\n- def [C1]\n",
        sources: ["vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/ascend_config.py#L1-L5"],
      },
      slice,
    );
    const srcIdx = out.body.indexOf("## 对照源码");
    const autoIdx = out.body.indexOf("## 参数定义（自动生成）");
    expect(srcIdx).toBeGreaterThan(-1);
    expect(autoIdx).toBeGreaterThan(srcIdx);
    expect(renderVersionSliceMarkdown(slice, 1)).toContain(
      "| 维度 | v0.30.0（主基线） | v0.32.0rc | v0.34.0（预览） | main |",
    );
  });

  it("A2.2: RFork 切片仅把 slice.baseline 列标为主基线，不误标 v0.30.0", () => {
    const rforkSlice = parseVersionSlice(
      [
        "pageId: glm-rfork-sample",
        "baseline: rfork:main",
        "versions:",
        "  - rfork:main",
        "  - releases/v0.30.0",
        "  - main",
        "sources:",
        "  - https://docs.vllm.ai/en/latest/",
        "matrix:",
        "  - aspect: 入口",
        "    cells:",
        "      rfork:main: RFork 主线入口 [S1]",
        "      releases/v0.30.0: v0.30.0 兼容入口 [S1]",
        "      main: main 入口 [S1]",
      ].join("\n"),
      "glm-rfork-sample",
    );
    const rendered = renderVersionSliceMarkdown(rforkSlice, 0);
    expect(rendered).toContain("| 维度 | RFork 工作版（主基线） | v0.30.0 | main |");
    expect(rendered).not.toContain("v0.30.0（主基线）");
  });

  it("supports sparse delta rows with chronological carry-forward, zero repeated marks, and absent '—' preservation", () => {
    const sparseYaml = `
pageId: sparse-demo
baseline: releases/v0.30.0
versions:
  - releases/v0.30.0
  - releases/v0.32.0rc
  - releases/v0.34.0
  - main
summary: "稀疏切片测试 [C1]。"
matrix:
  - aspect: "默认执行引擎"
    baseline: "MRv1 默认 [C1]"
    deltas:
      releases/v0.34.0: "仅留 MRv2 [C2]"
  - aspect: "新特性门禁"
    baseline: "—"
    deltas:
      main: "main 新增门禁 [C2]"
  - aspect: "已退场旧特性"
    baseline: "支持旧开关 [C1]"
    deltas:
      releases/v0.34.0: "—"
sources:
  - "vllm-ascend@c09d3e20b9c45c80b34ae3781440d90904a44023:vllm_ascend/platform.py#L1-L5"
  - "vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/platform.py#L1-L5"
verified:
  - releases/v0.30.0
  - releases/v0.32.0rc
  - releases/v0.34.0
  - main
`;
    const slice = parseVersionSlice(sparseYaml, "sparse-demo");
    expect(slice.matrix[0]?.sparse).toBe(true);
    expect(slice.matrix[0]?.cells).toEqual({
      "releases/v0.30.0": "MRv1 默认 [C1]",
      "releases/v0.32.0rc": "同 v0.30.0",
      "releases/v0.34.0": "仅留 MRv2 [C2]",
      main: "同 v0.34.0",
    });
    // Absent "—" carries forward as "—" (never "同 v0.30.0")
    expect(slice.matrix[1]?.cells).toEqual({
      "releases/v0.30.0": "—",
      "releases/v0.32.0rc": "—",
      "releases/v0.34.0": "—",
      main: "main 新增门禁 [C2]",
    });
    // Explicit "—" resets carry-forward state
    expect(slice.matrix[2]?.cells).toEqual({
      "releases/v0.30.0": "支持旧开关 [C1]",
      "releases/v0.32.0rc": "同 v0.30.0",
      "releases/v0.34.0": "—",
      main: "—",
    });

    const composed = composePageWithVersionSlice(
      {
        id: "sparse-demo",
        body: "## 原理\n\n正文。\n\n## 对照源码\n\n- 基线 [C1]\n",
        sources: ["vllm@ced6857afa0ea7b2e3f0846a62e1394e90f15607:vllm/version.py#L1-L2"],
        verified: ["releases/v0.30.0"],
      },
      slice,
    );
    expect(composed.body).toContain(
      "| 默认执行引擎 | MRv1 默认 [C2] | 同 v0.30.0 | 仅留 MRv2 [C3] | 同 v0.34.0 |",
    );
    expect(composed.body).toContain("| 新特性门禁 | — | — | — | main 新增门禁 [C3] |");
    expect(composed.body).toContain("| 已退场旧特性 | 支持旧开关 [C2] | 同 v0.30.0 | — | — |");
    // Inherited "同 ..." cells must not duplicate [C#] evidence marks
    expect(composed.body.match(/\[C2\]/g)?.length).toBe(3);
  });

  it("supports main-baseline sparse slices and rejects invalid sparse inputs", () => {
    const mainBaseline = parseVersionSlice(
      `
pageId: rfork-demo
baseline: main
versions:
  - releases/v0.30.0
  - releases/v0.32.0rc
  - releases/v0.34.0
  - main
matrix:
  - aspect: "仅 main 能力"
    baseline: "main 落地 [C1]"
sources:
  - "vllm-ascend@d99459164dddfb6115d7ec6b07fe476a77706a92:vllm_ascend/platform.py#L1-L5"
`,
      "rfork-demo",
    );
    expect(mainBaseline.matrix[0]?.cells).toEqual({
      "releases/v0.30.0": "—",
      "releases/v0.32.0rc": "—",
      "releases/v0.34.0": "—",
      main: "main 落地 [C1]",
    });

    // Reject duplicate versions, baseline outside versions, empty delta, and mixed cells+deltas
    expect(() => parseVersionSlice("pageId: bad\nversions: [main, main]\nbaseline: main\n")).toThrow(
      /重复版本/,
    );
    expect(() => parseVersionSlice("pageId: bad\nversions: [main]\nbaseline: releases/v0.30.0\n")).toThrow(
      /不在 versions 列表/,
    );
    expect(() =>
      parseVersionSlice(
        'pageId: bad\nmatrix:\n  - aspect: a\n    baseline: "x"\n    deltas:\n      main: "   "\n',
      ),
    ).toThrow(/不能为空白/);
    expect(() =>
      parseVersionSlice(
        'pageId: bad\nmatrix:\n  - aspect: a\n    baseline: "x"\n    cells:\n      main: "y"\n',
      ),
    ).toThrow();
  });
});
