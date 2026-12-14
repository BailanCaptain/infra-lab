import { expect, it } from "vitest";
import { auditDiagram, detectSuspectedTextCardSvg } from "./diagram-audit";
import { diagramSpecSchema } from "./diagrams";
import { parsePage } from "./pages";

it("requires diagram class and function identifiers to exist in pinned source blobs", () => {
  const page = parsePage(
    "sources/a.md",
    "---\nid: a\ntitle: A\ntype: source\nsummary: A\nsources: [r@abcdef0:a.py#L1]\nevidence: C\nupdated: '2026-09-15'\n---\n```mermaid\nsequenceDiagram\n participant R as ModelRunner\n R->>R: invented_function()\n```\n",
  ).page!;
  const deps = {
    repoRoots: { r: "repo" },
    readBlob: (_root: string, commit: string) => {
      expect(commit).toBe("abcdef0");
      return { kind: "ok" as const, text: "class ModelRunner:\n    def real_function(): pass\n" };
    },
  };
  expect(auditDiagram(page, deps)).toEqual([
    { file: page.file, rule: "diagram-symbol", message: expect.stringContaining("invented_function") },
  ]);
  page.body = page.body.replace("invented_function", "real_function");
  expect(auditDiagram(page, deps)).toEqual([]);
});

/** spec 图逐条 pin 查，错的那条能指名道姓——这是比 mermaid 那条更严的地方 */
it("requires each wiki-diagram pin's symbols to exist in its own pinned blob", () => {
  const page = parsePage(
    "concepts/a.md",
    "---\nid: a\ntitle: A\ntype: concept\nsummary: A\nsources: [r@abcdef0:a.py#L1-L9]\nevidence: C\nupdated: '2026-09-19'\n---\n## 一句话\n\n看图。[C1]\n\n```wiki-diagram\nfile: demo\n```\n",
  ).page!;
  const spec = (symbol: string) =>
    diagramSpecSchema.parse({
      layout: "scene",
      id: "demo",
      caption: "演示",
      size: [200, 100],
      boxes: [{ at: [0, 0], size: [160, 40], title: "Runner", tone: "ascend" }],
      pins: [{ source: "r@abcdef0:a.py#L1-L9", symbols: [symbol] }],
    });
  const deps = (symbol: string) => ({
    repoRoots: { r: "repo" },
    readBlob: () => ({ kind: "ok" as const, text: "class ModelRunner:\n    pass\n" }),
    diagrams: new Map([
      [
        "demo",
        { id: "demo", spec: spec(symbol), specFile: "diagrams/demo.yaml", svgFile: "diagrams/demo.svg" },
      ],
    ]),
  });
  expect(auditDiagram(page, deps("ImaginaryRunner"))).toEqual([
    {
      file: "diagrams/demo.yaml",
      rule: "diagram-symbol",
      message: expect.stringContaining("ImaginaryRunner"),
    },
  ]);
  expect(auditDiagram(page, deps("ModelRunner"))).toEqual([]);
});

it("allows diagram pins independent of page.sources while still enforcing missing spec, unreadable/out-of-range source, and AC11 symbol checks", () => {
  const page = parsePage(
    "concepts/a.md",
    "---\nid: a\ntitle: A\ntype: concept\nsummary: A\nsources: [r@abcdef0:a.py#L1-L9]\nevidence: C\nupdated: '2026-09-19'\n---\n## 一句话\n\n看图。[C1]\n\n```wiki-diagram\nfile: demo\n```\n",
  ).page!;
  const base = {
    repoRoots: { r: "repo" },
    readBlob: (_root: string, _commit: string, path: string) =>
      path === "other.py"
        ? { kind: "ok" as const, text: "def real_helper():\n    return 1\n" }
        : path === "a.py"
          ? { kind: "ok" as const, text: "x = 1\n" }
          : { kind: "missing-file" as const },
  };
  expect(auditDiagram(page, { ...base, diagrams: new Map() })).toEqual([
    { file: page.file, rule: "diagram-missing", message: expect.stringContaining("demo.yaml") },
  ]);

  // 独立于 page.sources 的有效图 pin 直接通过（不再报 diagram-identifier）
  const validIndependent = diagramSpecSchema.parse({
    layout: "scene",
    id: "demo",
    caption: "演示",
    size: [200, 100],
    pins: [{ source: "r@abcdef0:other.py#L1-L2", symbols: ["real_helper"] }],
  });
  expect(
    auditDiagram(page, {
      ...base,
      diagrams: new Map([
        [
          "demo",
          {
            id: "demo",
            spec: validIndependent,
            specFile: "diagrams/demo.yaml",
            svgFile: "diagrams/demo.svg",
          },
        ],
      ]),
    }),
  ).toEqual([]);

  // 伪造符号、缺失文件或越界行号仍被 diagram-symbol 精确拦截
  const fakeSymbol = diagramSpecSchema.parse({
    layout: "scene",
    id: "demo",
    caption: "演示",
    size: [200, 100],
    pins: [{ source: "r@abcdef0:other.py#L1-L2", symbols: ["invented_helper"] }],
  });
  expect(
    auditDiagram(page, {
      ...base,
      diagrams: new Map([
        [
          "demo",
          { id: "demo", spec: fakeSymbol, specFile: "diagrams/demo.yaml", svgFile: "diagrams/demo.svg" },
        ],
      ]),
    }),
  ).toEqual([
    {
      file: "diagrams/demo.yaml",
      rule: "diagram-symbol",
      message: expect.stringContaining("invented_helper"),
    },
  ]);

  const unreadableBlob = diagramSpecSchema.parse({
    layout: "scene",
    id: "demo",
    caption: "演示",
    size: [200, 100],
    pins: [
      { source: "r@abcdef0:missing.py#L1", symbols: ["real_helper"] },
      { source: "unknown@abcdef0:other.py#L1", symbols: ["real_helper"] },
    ],
  });
  expect(
    auditDiagram(page, {
      ...base,
      diagrams: new Map([
        [
          "demo",
          { id: "demo", spec: unreadableBlob, specFile: "diagrams/demo.yaml", svgFile: "diagrams/demo.svg" },
        ],
      ]),
    }),
  ).toEqual([
    {
      file: "diagrams/demo.yaml",
      rule: "diagram-symbol",
      message: expect.stringContaining("读不出源码 blob"),
    },
    {
      file: "diagrams/demo.yaml",
      rule: "diagram-symbol",
      message: expect.stringContaining("读不出源码 blob"),
    },
  ]);
});

it("flags suspected text-card native-svg diagrams without false positives on plates, grids, or rich blueprints", () => {
  const makeTags = (tag: string, n: number) => Array.from({ length: n }, () => `<${tag}/>`).join("");
  const defsWithManyPaths = `<defs>${makeTags("path", 10)}${makeTags("line", 10)}</defs>`;

  // 高卡片 + 密集多行文字 + 低连线（<defs> 内的 marker path 不应稀释告警）
  const textCardSvg = `<svg>${defsWithManyPaths}${makeTags("rect", 14)}${makeTags("text", 28)}${makeTags("path", 2)}</svg>`;
  const hit = detectSuspectedTextCardSvg("demo-myths", "diagrams/demo-myths.svg", textCardSvg);
  expect(hit).not.toBeNull();
  expect(hit?.rects).toBe(14);
  expect(hit?.edges).toBe(2);
  expect(hit?.edgeRectRatio).toBe(0.14);

  // PLATE 剖面图（含 <image>）不误报
  const plateSvg = `<svg><image href="./a.webp"/>${makeTags("rect", 16)}${makeTags("text", 30)}</svg>`;
  expect(detectSuspectedTextCardSvg("demo-plate", "diagrams/demo-plate.svg", plateSvg)).toBeNull();

  // 矩阵分格图（文字/格子比 < 1.5）不误报
  const matrixSvg = `<svg>${makeTags("rect", 32)}${makeTags("text", 18)}${makeTags("line", 2)}</svg>`;
  expect(detectSuspectedTextCardSvg("demo-grid", "diagrams/demo-grid.svg", matrixSvg)).toBeNull();

  // 具备足够语义连线的系统蓝图不误报
  const blueprintSvg = `<svg>${makeTags("rect", 16)}${makeTags("text", 32)}${makeTags("path", 8)}</svg>`;
  expect(detectSuspectedTextCardSvg("demo-arch", "diagrams/demo-arch.svg", blueprintSvg)).toBeNull();
});
