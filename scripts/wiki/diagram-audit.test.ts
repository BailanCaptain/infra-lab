import { expect, it } from "vitest";
import { auditDiagram, auditNativeSvgTextCardAdvisories, enclosingPythonDefinitions } from "./diagram-audit";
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
      pins: [{ source: "r@abcdef0:a.py#L1-L2", symbols: [symbol] }],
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

  // Out-of-range #L1-L9 on a 2-line file MUST be rejected even when symbol exists on line 1
  const outOfRange = diagramSpecSchema.parse({
    layout: "scene",
    id: "demo",
    caption: "演示",
    size: [200, 100],
    boxes: [{ at: [0, 0], size: [160, 40], title: "Runner", tone: "ascend" }],
    pins: [{ source: "r@abcdef0:a.py#L1-L9", symbols: ["ModelRunner"] }],
  });
  expect(
    auditDiagram(page, {
      ...deps("ModelRunner"),
      diagrams: new Map([
        [
          "demo",
          { id: "demo", spec: outOfRange, specFile: "diagrams/demo.yaml", svgFile: "diagrams/demo.svg" },
        ],
      ]),
    }),
  ).toEqual([
    {
      file: "diagrams/demo.yaml",
      rule: "diagram-symbol",
      message: expect.stringContaining("越界"),
    },
  ]);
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

it("enforces anchored #Lstart-Lend range (±5 buffer) while allowing enclosing Python class/def definitions", () => {
  const pyLines = [
    "class OuterRunner:", // L1
    "    def big_method(", // L2
    "        self,", // L3
    "        x: int,", // L4
    "    ):", // L5
    '        """def fake_in_docstring(): pass"""', // L6
    ...Array.from({ length: 18 }, (_, i) => `        v${i} = ${i}`), // L7..L24
    "        target_expr = compute_now(x)", // L25
    "        return target_expr", // L26
    ...Array.from({ length: 12 }, (_, i) => `        pad_${i} = ${i}`), // L27..L38
    "", // L39
    "def unrelated_far_away():", // L40
    "    return 42", // L41
  ];
  const pyBlob = `${pyLines.join("\n")}\n`;

  expect([...enclosingPythonDefinitions(pyLines, 25)].sort()).toEqual(["OuterRunner", "big_method"]);
  expect(enclosingPythonDefinitions(pyLines, 25).has("fake_in_docstring")).toBe(false);
  expect([...enclosingPythonDefinitions(pyLines, 41)]).toEqual(["unrelated_far_away"]);

  const page = parsePage(
    "concepts/a.md",
    "---\nid: a\ntitle: A\ntype: concept\nsummary: A\nsources: [r@abcdef0:a.py#L25-L26]\nevidence: C\nupdated: '2026-12-27'\n---\n## 机制\n\n看图。\n\n```wiki-diagram\nfile: demo\n```\n",
  ).page!;

  const makeDeps = (symbols: string[]) => ({
    repoRoots: { r: "repo" },
    readBlob: () => ({ kind: "ok" as const, text: pyBlob }),
    diagrams: new Map([
      [
        "demo",
        {
          id: "demo",
          spec: diagramSpecSchema.parse({
            layout: "scene",
            id: "demo",
            caption: "演示",
            size: [200, 100],
            pins: [{ source: "r@abcdef0:a.py#L25-L26", symbols }],
          }),
          specFile: "diagrams/demo.yaml",
          svgFile: "diagrams/demo.svg",
        },
      ],
    ]),
  });

  // In-range symbol + enclosing class + enclosing method all pass
  expect(auditDiagram(page, makeDeps(["target_expr", "OuterRunner", "big_method"]))).toEqual([]);
  // Symbol outside ±5 buffer and not enclosing fails with range hint
  expect(auditDiagram(page, makeDeps(["unrelated_far_away"]))).toEqual([
    {
      file: "diagrams/demo.yaml",
      rule: "diagram-symbol",
      message: expect.stringContaining("锚定行范围"),
    },
  ]);
  // Retired edges/rects < 0.35 advisory returns empty list
  expect(auditNativeSvgTextCardAdvisories(new Map(), ".")).toEqual([]);
});
