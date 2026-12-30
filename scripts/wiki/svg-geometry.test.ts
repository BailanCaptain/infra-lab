import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  auditSvgBatch,
  buildObsidianRuntimeScript,
  buildStageHtml,
  buildThemeTokensCss,
} from "../wiki-svg-geometry";

describe("wiki-svg-geometry dual-theme (Porcelain + Basalt) pixel-contrast gate", () => {
  const repoRoot = process.cwd();

  it("extracts real theme tokens, aligns stage font stacks 1:1 with font-families.css, and transpiles syncObsidianSvgDom cleanly", () => {
    const { css, colorVarNames } = buildThemeTokensCss(repoRoot);
    expect(css).toContain(":root {");
    expect(css).toContain(':root[data-theme="basalt"]');
    expect(colorVarNames).toContain("--color-ink");
    expect(colorVarNames).toContain("--color-token-soft");

    const { html } = buildStageHtml(repoRoot);
    expect(html).toContain("font-synthesis-weight: none");
    expect(html).toContain("@fontsource/noto-sans-sc/600.css");
    expect(html).toContain("@fontsource/jetbrains-mono/500.css");
    expect(html).toContain('"Source Han Sans SC", "Noto Sans CJK SC", "PingFang SC", "HarmonyOS Sans SC"');
    // CJK sans families must precede Consolas/Menlo in --journey-font-mono so Windows monospace never hijacks symbols/arrows
    const monoMatch = html.match(/--journey-font-mono:\s*([^;]+);/);
    expect(monoMatch).not.toBeNull();
    expect(monoMatch![1]!.indexOf('"Noto Sans SC"')).toBeGreaterThanOrEqual(0);
    expect(monoMatch![1]!.indexOf('"Noto Sans SC"')).toBeLessThan(monoMatch![1]!.indexOf('"Consolas"'));

    const js = buildObsidianRuntimeScript(repoRoot);
    expect(js).toContain("window.syncObsidianSvgDom = syncObsidianSvgDom");
    expect(js).not.toMatch(/^\s*export\s+/m);
  });

  it("catches synthetic Basalt white-on-white #17211f badge, dark-on-dark root fill, and Porcelain gray-on-white while passing valid dual-theme diagrams", async () => {
    // 1. Classic Basalt dark-mode trap: dark #17211f badge with white #ffffff text.
    //    Passes Porcelain (#ffffff on #17211f = 16.5:1), but syncObsidianSvgDom remaps
    //    #17211f shape -> #ECEFF3 while #ffffff text -> #FCFBF9 (~1.12:1 white-on-white!).
    const whiteOnWhiteBasaltTrap = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 120" width="420" height="120" font-family="var(--font-sans)">
      <rect x="20" y="24" width="180" height="44" rx="8" fill="#17211f"/>
      <text x="110" y="51" text-anchor="middle" font-size="15" font-weight="700" fill="#ffffff">暗底白字徽章</text>
    </svg>`;

    // 2. Basalt dark-on-dark trap: dark saturated badge (#1c2a2a, preserved dark in Basalt)
    //    with var(--color-ink-inverse) text (#fcfbf9 in Porcelain = 14.8:1, #0f1117 in Basalt = 1.20:1!).
    const darkOnDarkBasaltTrap = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 100" width="420" height="100" font-family="var(--font-sans)">
      <rect x="20" y="20" width="220" height="44" rx="8" fill="#1c2a2a"/>
      <text x="130" y="48" text-anchor="middle" font-size="16" font-weight="700" fill="var(--color-ink-inverse, #ffffff)">夜间暗底黑字标题</text>
    </svg>`;

    // 3. Porcelain unreadable pale gray-on-paper label
    const grayOnPaperPorcelainTrap = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 100" width="420" height="100" font-family="var(--font-sans)">
      <text x="20" y="50" font-size="13" fill="#c8ccc9">浅灰难读标签</text>
    </svg>`;

    // 4. Root <svg fill="#17211f"> passes both Porcelain & Basalt via syncObsidianSvgDom root remap
    const rootFillValid = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 100" width="420" height="100" font-family="var(--font-sans)" fill="#17211f">
      <text x="20" y="50" font-size="16" font-weight="700">根元素墨色夜间自动提亮</text>
    </svg>`;

    // 5. Valid Silicon Monograph vector diagram (high contrast in both Porcelain & Basalt)
    const validDualThemeVector = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 140" width="460" height="140" font-family="var(--font-sans)">
      <text x="16" y="28" font-size="15.5" font-weight="700" fill="#17211f">双主题合规矢量示例</text>
      <rect x="16" y="46" width="200" height="72" rx="8" fill="#ddf4ef" stroke="#087f73" stroke-width="1.4"/>
      <text x="116" y="76" text-anchor="middle" font-size="14" font-weight="700" fill="#065f56">域内高速 UB 平面</text>
      <text x="116" y="100" text-anchor="middle" font-size="12.5" fill="#4d5652">单向 392 GB/s · 0 B 跨域</text>
      <rect x="240" y="46" width="204" height="72" rx="8" fill="#f7e7f2" stroke="#9a4b86" stroke-width="1.4"/>
      <text x="342" y="76" text-anchor="middle" font-size="14" font-weight="700" fill="#7a3a6a">跨 Pod RoCEv2 切面</text>
      <text x="342" y="100" text-anchor="middle" font-size="12.5" fill="#4d5652">400 Gbps · 7.84× 悬崖</text>
    </svg>`;

    // 6. Real production PLATE: CloudMatrix 384 / UB-Mesh hardware cutaway
    const ubMeshPlate = readFileSync(
      join(repoRoot, "wiki", "diagrams", "large-scale-ep-plate-ub-mesh-cutaway.svg"),
      "utf8",
    );

    const results = await auditSvgBatch(
      [
        { id: "synthetic-white-on-white-basalt", svg: whiteOnWhiteBasaltTrap, checkAlign: false },
        { id: "synthetic-dark-on-dark-basalt", svg: darkOnDarkBasaltTrap, checkAlign: false },
        { id: "synthetic-gray-on-paper-porcelain", svg: grayOnPaperPorcelainTrap, checkAlign: false },
        { id: "synthetic-root-fill-valid", svg: rootFillValid, checkAlign: false },
        { id: "synthetic-valid-dual-theme", svg: validDualThemeVector, checkAlign: false },
        { id: "large-scale-ep-plate-ub-mesh-cutaway", svg: ubMeshPlate, checkAlign: true },
      ],
      { repoRoot, concurrency: 2 },
    );

    const byId = new Map(results.map((r) => [r.id, r]));

    const whiteTrap = byId.get("synthetic-white-on-white-basalt")!;
    expect(whiteTrap.porcelainContrast).toEqual([]);
    expect(whiteTrap.basaltContrast.length).toBeGreaterThan(0);
    expect(whiteTrap.basaltContrast[0]).toContain("[basalt] low contrast");
    expect(whiteTrap.basaltContrast[0]).toContain("暗底白字徽章");

    const darkTrap = byId.get("synthetic-dark-on-dark-basalt")!;
    expect(darkTrap.porcelainContrast).toEqual([]);
    expect(darkTrap.basaltContrast.length).toBeGreaterThan(0);
    expect(darkTrap.basaltContrast[0]).toContain("[basalt] low contrast");

    const grayTrap = byId.get("synthetic-gray-on-paper-porcelain")!;
    expect(grayTrap.porcelainContrast.length).toBeGreaterThan(0);
    expect(grayTrap.porcelainContrast[0]).toContain("[porcelain] low contrast");

    const rootOk = byId.get("synthetic-root-fill-valid")!;
    expect(rootOk.issues).toEqual([]);

    const validVec = byId.get("synthetic-valid-dual-theme")!;
    expect(validVec.issues).toEqual([]);

    const plate = byId.get("large-scale-ep-plate-ub-mesh-cutaway")!;
    expect(plate.issues).toEqual([]);
  }, 45_000);

  it("handles currentColor backdrops, fails closed on fill='none' text, and accurately composites ancestor <g opacity>", async () => {
    // 1. currentColor backdrop in Basalt: inherits body color (#e6e8ec in Basalt, #111315 in Porcelain).
    //    White text over <rect fill="currentColor"/> passes Porcelain (~18:1) but fails Basalt (white-on-white ~1.2:1!).
    const currentColorBasaltTrap = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 100" width="360" height="100" font-family="var(--font-sans)">
      <rect x="20" y="20" width="200" height="44" rx="8" fill="currentColor"/>
      <text x="120" y="48" text-anchor="middle" font-size="15" font-weight="700" fill="#ffffff">继承色底白字</text>
    </svg>`;

    // 2. Visible non-empty text with fill="none" must fail closed instead of silently skipping
    const fillNoneTextTrap = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 100" width="360" height="100" font-family="var(--font-sans)">
      <text x="20" y="50" font-size="15" font-weight="700" fill="none" stroke="#17211f">无填充描边字</text>
    </svg>`;

    // 3. Ancestor <g opacity="0.6"> wrapping both #666666 backing rect and #ffffff text:
    //    In Porcelain (#fcfbf9), Skia renders #ffffff inside g(0.6) -> #fdfdfd over #a2a2a1 = ~2.52:1 (< 3.0:1)!
    const groupOpacityTrap = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 100" width="360" height="100" font-family="var(--font-sans)">
      <g opacity="0.6">
        <rect x="20" y="20" width="200" height="44" rx="8" fill="#666666"/>
        <text x="120" y="48" text-anchor="middle" font-size="15" font-weight="700" fill="#ffffff">半透组内白字</text>
      </g>
    </svg>`;

    const results = await auditSvgBatch(
      [
        { id: "current-color-basalt-trap", svg: currentColorBasaltTrap, checkAlign: false },
        { id: "fill-none-trap", svg: fillNoneTextTrap, checkAlign: false },
        { id: "group-opacity-trap", svg: groupOpacityTrap, checkAlign: false },
      ],
      { repoRoot, concurrency: 2 },
    );

    const byId = new Map(results.map((r) => [r.id, r]));

    const cc = byId.get("current-color-basalt-trap")!;
    expect(cc.porcelainContrast).toEqual([]);
    expect(cc.basaltContrast.length).toBeGreaterThan(0);
    expect(cc.basaltContrast[0]).toContain("[basalt] low contrast");

    const fn = byId.get("fill-none-trap")!;
    expect(fn.porcelainContrast.length).toBeGreaterThan(0);
    expect(fn.porcelainContrast[0]).toContain("unmeasurable or invisible text fill");

    const go = byId.get("group-opacity-trap")!;
    expect(go.porcelainContrast.length).toBeGreaterThan(0);
    expect(go.porcelainContrast[0]).toContain("[porcelain] low contrast");
  }, 45_000);
});
