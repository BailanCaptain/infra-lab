/**
 * pnpm wiki:lineage <标识符> [--refs a,b,c] [--paths vllm_ascend/] [--seeds ...] [--page ...]
 *
 * 带 --page 时恢复固定定义，类字段按精确身份检查各版本是否定义。
 * 不带页面时保留文本检索模式；文本出现及提交标题不能证明参数引入或运行时支持。
 * 输出直接就是参数页「版本谱系」一节的 markdown。
 *
 * 字段模式不推测精确引入/移除事件；参数页发布入口使用固定定义。
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import matter from "gray-matter";
import { ID_RE } from "../src/content/wiki/schema";
import { type CliIo, type CliResult, createCliChannel, DEFAULT_CLI_IO } from "./wiki/cli-io";
import { worktreeDir } from "./wiki/clone";
import { parseSeeds } from "./wiki/ingest";
import { gitLineage, lineageRefs, renderVerifiedLineage } from "./wiki/lineage-git";
import { parameterDefinition } from "./wiki/params/provenance";
import { localFile } from "./wiki/review-files";
import { atomicText } from "./wiki/workflow";

export function runWikiLineageCli(
  argv: readonly string[],
  opts: { readonly root?: string; readonly io?: CliIo } = {},
): CliResult {
  const ch = createCliChannel(opts.io);
  const root = resolve(opts.root ?? process.cwd());
  const arg = (name: string, def?: string): string | undefined => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : def;
  };
  try {
    const term = argv[0];
    if (!term || term.startsWith("--")) {
      ch.stderr("用法：pnpm wiki:lineage <标识符> [--refs a,b,c] [--paths vllm_ascend/]");
      return ch.result(2);
    }

    const seeds = parseSeeds(
      readFileSync(resolve(root, arg("--seeds", "wiki/seeds/vllm-ascend.yaml") as string), "utf8"),
    );
    const repoName = Object.keys(seeds.repos)[0] as string;
    const repo = seeds.repos[repoName];
    if (!repo) throw new Error("seeds 里没有 repo");
    const dir = resolve(root, worktreeDir(repo, Object.keys(repo.refs)[0] as string));

    const pagePath = arg("--page");
    const pageText = pagePath ? readFileSync(resolve(root, pagePath), "utf8") : undefined;
    // 发布页面默认跟随教学钉点；不带页面的历史查询仍可查看浮动分支。
    const fixedRefs = pagePath && !arg("--refs") ? Object.entries(repo.refs) : undefined;
    const refs = (
      arg("--refs")?.split(",") ??
      fixedRefs?.map(([, commit]) => commit) ??
      lineageRefs(dir, ["main"], ["main"])
    ).map((r) => r.trim());
    const definition = pageText ? parameterDefinition(dir, pageText) : undefined;
    if (pagePath && (!definition || definition.name !== term))
      throw new Error("页面没有匹配的固定参数定义，未重算谱系");
    const paths = definition?.class
      ? [definition.file]
      : (arg("--paths", "vllm_ascend/") as string).split(",");
    const lineage = gitLineage(dir, term, refs, paths, definition?.class || undefined);
    if (fixedRefs) {
      lineage.presence.forEach((presence, i) => {
        presence.ref = fixedRefs[i]![0];
      });
    }
    const pageId = pageText ? String(matter(pageText).data.id ?? "") : "";
    const defaultOut = pagePath && ID_RE.test(pageId) ? pageId : term;
    const path = localFile(root, arg("--out") ?? `wiki/lineage/${defaultOut}.json`);
    mkdirSync(dirname(path), { recursive: true });
    atomicText(path, JSON.stringify(lineage, null, 2));
    ch.stdout(argv.includes("--json") ? JSON.stringify(lineage, null, 2) : renderVerifiedLineage(lineage));
    return ch.result(0);
  } catch (error) {
    ch.stderr(String(error));
    return ch.result(1);
  }
}

if (import.meta.main) {
  const res = runWikiLineageCli(process.argv.slice(2), { root: process.cwd(), io: DEFAULT_CLI_IO });
  if (res.status !== 0) process.exit(res.status);
}
