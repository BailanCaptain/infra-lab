import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, type CliResult, createCliChannel, DEFAULT_CLI_IO } from "./wiki/cli-io";
import { auditNativeSvgTextCardAdvisories } from "./wiki/diagram-audit";
import { isNativeSvgSpec, loadDiagrams, renderDiagram } from "./wiki/diagrams";
import { figureAdvisories, figureProblems, sketchUsage } from "./wiki/figure";
import { sceneCollisions, sceneOverflows } from "./wiki/scene";

/**
 * spec → SVG。`--check` 只比对不写盘，给 CI 和 pnpm check 用。
 * 跑两次 git diff 必须为空，和 wiki:build 同一套派生纪律。
 */
export function runWikiDiagramsCli(
  argv: readonly string[],
  opts: { readonly root?: string; readonly io?: CliIo } = {},
): CliResult {
  const ch = createCliChannel(opts.io);
  const root = opts.root ?? process.cwd();
  try {
    const wiki = join(root, "wiki");
    const check = argv.includes("--check");
    const showAdvisories = argv.includes("--advisories");
    const { diagrams, problems } = loadDiagrams(wiki);

    for (const p of problems) ch.stderr(`x ${p.file} [${p.rule}] ${p.message}`);
    if (problems.length) {
      ch.stderr(`\nwiki:diagrams 失败：${problems.length} 个 spec 不合法`);
      return ch.result(1);
    }

    // 两种画错都不会让渲染报错，所以各查一遍：
    //   一、字跑出框（第一版「图难看」有一半是这种看不见的溢出）；
    //   二、两块东西压在一起（engine-core-loop 的站点标题正好撞进地盘胶囊，全绿却糊成一团）。
    const bad = [...diagrams.values()].flatMap((d) =>
      isNativeSvgSpec(d.spec)
        ? []
        : d.spec.layout === "figure"
          ? figureProblems(d.spec).map((m) => `${d.specFile} ${m}`)
          : [
              ...sceneOverflows(d.spec).map((m) => `${d.specFile} ${m}`),
              ...sceneCollisions(d.spec).map((m) => `${d.specFile} ${m}`),
            ],
    );
    for (const m of bad) ch.stderr(`x ${m}`);
    if (bad.length) {
      ch.stderr(`\nwiki:diagrams 失败：${bad.length} 处画到了框外或压在一起`);
      return ch.result(1);
    }

    const figures = [...diagrams.values()].flatMap((d) =>
      !isNativeSvgSpec(d.spec) && d.spec.layout === "figure" ? [d.spec] : [],
    );
    const sketches = sketchUsage(figures);
    const advisories = [
      ...[...diagrams.values()].flatMap((d) =>
        !isNativeSvgSpec(d.spec) && d.spec.layout === "figure"
          ? figureAdvisories(d.spec).map((m) => `${d.specFile} ${m}`)
          : [],
      ),
      ...sketches.promote,
    ];
    if (sketches.total) ch.stdout(`  自由画板 ${sketches.total} 处，分布在 ${sketches.figures} 张图`);
    const textCardAdvisories = auditNativeSvgTextCardAdvisories(diagrams, wiki);
    if (textCardAdvisories.length) {
      ch.stdout(
        `  疑似高卡片/低连线文字卡 ${textCardAdvisories.length} 张（不阻塞${showAdvisories ? "" : "，加 --advisories 查看明细"}）`,
      );
      if (showAdvisories) {
        for (const item of textCardAdvisories) ch.stdout(`  ! ${item.svgFile}: ${item.reason}`);
      }
    }
    if (advisories.length) {
      ch.stderr(`! 待留意 ${advisories.length} 处（不阻塞）：`);
      for (const m of advisories) ch.stderr(`  ${m}`);
    }

    const stale: string[] = [];
    let written = 0;
    for (const diagram of [...diagrams.values()]) {
      if (isNativeSvgSpec(diagram.spec)) continue;
      const path = join(wiki, diagram.svgFile);
      const next = renderDiagram(diagram.spec);
      const current = existsSync(path) ? readFileSync(path, "utf8") : null;
      if (current === next) continue;
      if (check) {
        stale.push(diagram.svgFile);
        continue;
      }
      writeFileSync(path, next);
      written++;
      ch.stdout(`  写入 ${diagram.svgFile}`);
    }

    if (stale.length) {
      ch.stderr(`x 以下 SVG 与 spec 不一致，请跑 pnpm wiki:diagrams：\n  ${stale.join("\n  ")}`);
      return ch.result(1);
    }
    ch.stdout(`ok wiki:diagrams ${diagrams.size} 张图${check ? "与 spec 一致" : `，更新 ${written} 张`}`);
    return ch.result(0);
  } catch (error) {
    ch.stderr(String(error));
    return ch.result(1);
  }
}

if (import.meta.main) {
  const res = runWikiDiagramsCli(process.argv.slice(2), { root: process.cwd(), io: DEFAULT_CLI_IO });
  if (res.status !== 0) process.exit(res.status);
}
