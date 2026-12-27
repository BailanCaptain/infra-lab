import { type CliIo, type CliResult, createCliChannel, DEFAULT_CLI_IO } from "./wiki/cli-io";
import { runLint, splitProblems } from "./wiki/lint";

export function runWikiLintCli(
  argv: readonly string[],
  opts: { readonly root?: string; readonly io?: CliIo } = {},
): CliResult {
  const ch = createCliChannel(opts.io);
  const root = opts.root ?? process.cwd();
  try {
    const problems = runLint(root, { terms: argv.includes("--terms") });
    const { errors, warnings } = splitProblems(problems);

    for (const p of errors) ch.stderr(`x ${p.file} [${p.rule}] ${p.message}`);
    if (warnings.length) {
      ch.warn(`! 待留意 ${warnings.length} 处（不阻塞）：`);
      for (const p of warnings) ch.warn(`  ${p.file} [${p.rule}] ${p.message}`);
    }
    if (errors.length) {
      ch.stderr(`\nwiki:lint 失败：${errors.length} 处`);
      return ch.result(1);
    }
    ch.stdout(`ok wiki:lint 通过${warnings.length ? `（另有 ${warnings.length} 处待留意）` : ""}`);
    return ch.result(0);
  } catch (error) {
    ch.stderr(String(error));
    return ch.result(1);
  }
}

if (import.meta.main) {
  const res = runWikiLintCli(process.argv.slice(2), { root: process.cwd(), io: DEFAULT_CLI_IO });
  if (res.status !== 0) process.exit(res.status);
}
