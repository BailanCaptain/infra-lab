import { parseArgs } from "node:util";
import { initBudget, planBudgetResume, readBudget, resumeBudget } from "./wiki/budget";
import { type CliIo, type CliResult, createCliChannel, DEFAULT_CLI_IO } from "./wiki/cli-io";

export async function runWikiBudgetCli(
  argv: readonly string[],
  opts: { readonly root?: string; readonly io?: CliIo } = {},
): Promise<CliResult> {
  const ch = createCliChannel(opts.io);
  const root = opts.root ?? process.cwd();
  try {
    const command = argv[0] ?? "status";
    if (command === "status") ch.stdout(JSON.stringify(readBudget(root), null, 2));
    else if (command === "resume") {
      const { values } = parseArgs({
        args: [...argv.slice(1)],
        options: {
          preview: { type: "boolean" },
          plan: { type: "string" },
          reason: { type: "string" },
        },
      });
      if (values.preview && !values.plan && !values.reason)
        ch.stdout(JSON.stringify(planBudgetResume(root), null, 2));
      else if (!values.preview && values.plan && values.reason)
        ch.stdout(JSON.stringify(await resumeBudget(root, values.plan, values.reason), null, 2));
      else
        throw new Error("resume --preview 只预览；用户明确接受后用 resume --plan <指纹> --reason <批准依据>");
    } else if (command === "init") {
      const { values } = parseArgs({
        args: [...argv.slice(1)],
        options: {
          "limit-usd": { type: "string" },
          "prior-charged-usd": { type: "string" },
          "reserve-usd": { type: "string" },
          "max-calls": { type: "string" },
        },
      });
      ch.stdout(
        JSON.stringify(
          await initBudget(root, {
            limitUsd: Number(values["limit-usd"]),
            priorChargedUsd: Number(values["prior-charged-usd"]),
            reserveUsd: Number(values["reserve-usd"]),
            maxCalls: Number(values["max-calls"]),
          }),
          null,
          2,
        ),
      );
    } else
      throw new Error(
        "用法：wiki:budget status | init --limit-usd N --prior-charged-usd N --reserve-usd N --max-calls N | resume --preview | resume --plan <指纹> --reason <批准依据>；既有账本不能重置，恢复保留全部预留且需明确批准",
      );
    return ch.result(0);
  } catch (error) {
    ch.stderr(String(error));
    return ch.result(1);
  }
}

if (import.meta.main) {
  const res = await runWikiBudgetCli(process.argv.slice(2), { root: process.cwd(), io: DEFAULT_CLI_IO });
  if (res.status !== 0) process.exitCode = res.status;
}
