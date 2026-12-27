import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type CliIo, type CliResult, createCliChannel, DEFAULT_CLI_IO } from "./wiki/cli-io";
import { dropFiles } from "./wiki/drop";
import { acceptBatch, readBatch } from "./wiki/drop-batch";
import { startDrop } from "./wiki/drop-run";

export async function runWikiDropCli(
  argv: readonly string[],
  opts: { readonly root?: string; readonly io?: CliIo } = {},
): Promise<CliResult> {
  const ch = createCliChannel(opts.io);
  const root = opts.root ?? process.cwd();
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        why: { type: "string" },
        series: { type: "string" },
        previous: { type: "string" },
        identity: { type: "string" },
        version: { type: "string" },
        batch: { type: "string" },
        "new-attempt": { type: "boolean" },
        url: { type: "string" },
        "dry-run": { type: "boolean" },
        "collect-only": { type: "boolean" },
        "retry-failed": { type: "boolean" },
        "max-attempts": { type: "string" },
        "job-budget-usd": { type: "string" },
        "attempt-budget-usd": { type: "string" },
      },
    });
    if (
      positionals.length > 1 ||
      [!!values.batch, !!values.url, positionals.length === 1].filter(Boolean).length !== 1
    )
      throw new Error(
        "wiki:drop <文本文件或目录> 或 --url <网页> [--why <可选目的>] [--series <系列>] [--collect-only] [--dry-run]",
      );
    if (values["job-budget-usd"] || values["attempt-budget-usd"])
      throw new Error("正式 Drop 已取消美元业务限额；测试请使用显式测试运行配置");
    const calls = values["max-attempts"] ? Number(values["max-attempts"]) : undefined;
    if (calls !== undefined && (!Number.isSafeInteger(calls) || calls < 1))
      throw new Error("显式测试调用限额必须为正整数");
    const MAX_CLI_DROP_FILES = 100;
    const MAX_SINGLE_FILE_BYTES = 1024 * 1024;
    const inputs = values.batch
      ? []
      : values.url
        ? [{ name: values.url, url: values.url }]
        : dropFiles(resolve(root, positionals[0]!), MAX_CLI_DROP_FILES).map((file) => {
            if (lstatSync(file).size > MAX_SINGLE_FILE_BYTES)
              throw new Error(`${basename(file)} 超过单份 1 MiB`);
            return {
              name: basename(file),
              text: new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file)),
            };
          });
    if (inputs.length > 1 && values.identity)
      throw new Error("来源标识只用于单份资料；目录内文件需分别指定来源");
    const items = inputs.map((item) => ({ ...item, identity: values.identity, version: values.version }));
    if (values["dry-run"]) {
      ch.stdout(
        JSON.stringify({ items: items.map((i) => ({ name: i.name })), why: values.why ?? "", calls: 0 }),
      );
      return ch.result(0);
    }
    const batch = values.batch
      ? readBatch(root, values.batch)
      : await acceptBatch(root, {
          key: randomUUID(),
          why: values.why ?? "",
          series: values.series,
          previous: values.previous,
          items,
        });
    if (values["collect-only"] || batch.issues.length) {
      ch.stdout(JSON.stringify(batch, null, 2));
      return ch.result(batch.issues.length ? 1 : 0);
    }
    const done = await (
      await startDrop(
        root,
        batch.id,
        { retry: values["retry-failed"], newAttempt: values["new-attempt"] },
        { ...(calls !== undefined ? { testLimits: { calls } } : {}) },
      )
    ).done;
    ch.stdout(JSON.stringify(done, null, 2));
    return ch.result(["review", "published", "archived"].includes(done.state) ? 0 : 1);
  } catch (error) {
    ch.stderr(String(error));
    return ch.result(1);
  }
}

if (import.meta.main) {
  const res = await runWikiDropCli(process.argv.slice(2), { root: process.cwd(), io: DEFAULT_CLI_IO });
  if (res.status !== 0) process.exitCode = res.status;
}
