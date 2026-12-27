import { parseArgs } from "node:util";
import { type CliIo, type CliResult, createCliChannel, DEFAULT_CLI_IO } from "./wiki/cli-io";
import { approveReview, listReviews, readReview, rejectReview, reviewDiff } from "./wiki/review";
import { WorkflowStore } from "./wiki/workflow";

export async function runWikiReviewCli(
  argv: readonly string[],
  opts: { readonly root?: string; readonly io?: CliIo } = {},
): Promise<CliResult> {
  const ch = createCliChannel(opts.io);
  const root = opts.root ?? process.cwd();
  try {
    const { values, positionals } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: { reason: { type: "string" }, help: { type: "boolean" } },
    });
    const [command = "list", id] = positionals;
    if (values.help)
      ch.stdout(
        "wiki:review list | show <revision> | approve <revision> | reject <revision> --reason <原因> | recover <revision>\n整合仅生成待审包；show 查看完整 diff，approve 明确批准该 revision。recover 只续写已经批准的发布，不启动 agent。",
      );
    else if (command === "list" && positionals.length <= 1)
      ch.stdout(
        JSON.stringify(
          listReviews(root).map(({ id, state, reason, payload }) => ({
            id,
            state,
            reason,
            decision: payload.decision,
            files: payload.writes.map((w) => w.path),
          })),
          null,
          2,
        ),
      );
    else if (!id || positionals.length !== 2) throw new Error("需要一个完整 revision；查看 --help");
    else if (command === "show") {
      const review = readReview(root, id);
      ch.stdout(
        JSON.stringify(
          { id, state: review.state, reason: review.reason, decision: review.payload.decision },
          null,
          2,
        ),
      );
      ch.stdout(reviewDiff(root, id));
    } else if (command === "reject")
      ch.stdout(JSON.stringify(await rejectReview(root, id, values.reason ?? "")));
    else if (command === "approve" || command === "recover") {
      if (command === "recover") {
        const review = readReview(root, id);
        if (!["publishing", "published"].includes(review.state))
          throw new Error("recover 不能批准尚未批准的 revision");
        new WorkflowStore(root).recoverLock();
      }
      const review = await approveReview(root, id);
      ch.stdout(JSON.stringify({ id, state: review.state }));
    } else throw new Error("未知命令；查看 --help");
    return ch.result(0);
  } catch (error) {
    ch.stderr(String(error));
    return ch.result(1);
  }
}

if (import.meta.main) {
  const res = await runWikiReviewCli(process.argv.slice(2), { root: process.cwd(), io: DEFAULT_CLI_IO });
  if (res.status !== 0) process.exitCode = res.status;
}
