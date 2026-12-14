import {
  asDiagnosticBench,
  type BenchReport,
  benchJobs,
  DIAGNOSTIC_ONLY_REASON,
  readMeasurement,
  requestGoodput,
} from "../../../sim/pareto/a3/measurements";
import { validateJobs } from "../../../sim/pareto/a3/requestTrace";
import { sha256Hex } from "../../../sim/shared/sha256";
import { type Configuration, packDeployConfig } from "./deployPack";
import type { ExperimentResult, SimulationConfiguration } from "./experiment";
import { defaultLoad, validWorkload } from "./workload";

export { asDiagnosticBench, DIAGNOSTIC_ONLY_REASON, readMeasurement, sha256Hex };

export interface DeploymentPlanSummary {
  readonly cards: number;
  readonly pd: unknown | null;
  readonly verdict: string;
  readonly support: readonly {
    readonly unsupported: boolean;
    readonly env: { readonly commit: string };
  }[];
  readonly plans: readonly {
    readonly inputSummary: { readonly maxModelLen: number };
  }[];
}

export type ReconcileTier = "matched" | "diagnostic" | "rejected";
export type CardMatchStatus = "match" | "absent" | "conflict";

export function deploymentDigest(
  c: { m: Configuration["m"]; s: Configuration["s"]; w: Pick<Configuration["w"], "isolated"> },
  out: DeploymentPlanSummary,
): string {
  const doc = JSON.parse(
    packDeployConfig({ m: c.m, s: c.s, w: { ...defaultLoad, isolated: c.w.isolated } }, "deploy"),
  );
  for (const k of Object.keys(doc.settings))
    if (k.startsWith("load.") && k !== "load.isolated") delete doc.settings[k];
  return sha256Hex(new TextEncoder().encode(JSON.stringify([doc, out.support[0]!.env.commit])));
}

export function safeDeploymentDigest(
  c: { m: Configuration["m"]; s: Configuration["s"]; w: Pick<Configuration["w"], "isolated"> },
  out: DeploymentPlanSummary,
): string | null {
  try {
    return deploymentDigest(c, out);
  } catch {
    return null;
  }
}

/** A reproducibility label for the requested deployment. It is not proof
 * of the running server's actual hardware, environment or checkpoint.
 * Deliberately omit service targets, request lengths and concurrency so
 * different sweeps can refer to one unchanged deployment. */
export async function deploymentTag(c: Configuration, out: DeploymentPlanSummary): Promise<string> {
  const doc = JSON.parse(packDeployConfig(c, "deploy"));
  for (const k of Object.keys(doc.settings))
    if (k.startsWith("load.") && k !== "load.isolated") delete doc.settings[k];
  if (!globalThis.crypto?.subtle) throw Error("生成方案摘要需要 HTTPS 或 localhost。");
  const bytes = new TextEncoder().encode(JSON.stringify([doc, out.support[0]!.env.commit]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export async function benchmarkCommandForPlan(
  c: Configuration,
  out: DeploymentPlanSummary,
  n = c.w.concurrency * 4,
) {
  const { w } = c;
  if (!validWorkload(w) || !Number.isSafeInteger(n) || n < w.concurrency)
    throw Error("请求数须为大于等于并发的整数。");
  if (out.verdict === "blocked" || out.support.some((x) => x.unsupported))
    throw Error("请先处理当前部署中的阻断项。");
  const pre = out.plans[0]!.inputSummary.maxModelLen;
  const last = out.plans.at(-1)!.inputSummary.maxModelLen;
  if (w.input + (out.pd ? 1 : w.output) > pre || w.input + w.output > last)
    throw Error("请求长度超出了部署限制。");
  const tag = await deploymentTag(c, out);
  const command = [
    `vllm bench serve --backend openai --base-url "\${BASE_URL:?}" --endpoint /v1/completions`,
    `--model "\${MODEL_ID:?}" --tokenizer "\${TOKENIZER:?}"`,
    "--dataset-name random --random-range-ratio 0 --seed 42 --ignore-eos",
    "--random-input-len " + w.input + " --random-output-len " + w.output,
    "--num-prompts " + n + " --request-rate inf --max-concurrency " + w.concurrency,
    "--percentile-metrics ttft,tpot --metric-percentiles 50,95 --save-result --save-detailed",
    "--metadata infra_plan=" + tag + " infra_cards=" + out.cards,
  ].join(" \\\n  ");
  return { tag, command, requests: n, cards: out.cards };
}

/** The same job validation the replay itself applies (request count limit,
 * safe relative arrival times, token counts). Null when replayable. */
function traceIssue(r: BenchReport): string | null {
  if (!r.hasStarts && !r.closedLoop) return null;
  try {
    validateJobs(benchJobs(r));
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "请求轨迹无效";
  }
}

export function reconcileWithPlan(c: Configuration, r: BenchReport, out: DeploymentPlanSummary) {
  const { w } = c;
  if (!validWorkload(w)) throw Error("负载配置无效");
  const tag = r.tag === null ? "absent" : r.tag === deploymentDigest(c, out) ? "match" : "different";
  const cardStatus: CardMatchStatus =
    r.cards === null ? "absent" : r.cards === out.cards ? "match" : "conflict";
  const differences: string[] = [];
  if (tag !== "match") differences.push(tag === "absent" ? "未标记部署" : "部署摘要不同");
  if (cardStatus !== "match") differences.push(cardStatus === "absent" ? "未标记物理卡数" : "物理卡数不同");
  if (r.cap !== w.concurrency) differences.push("并发上限不同");
  if (!r.fixed || w.input !== r.inputMean || w.output !== r.outputMean)
    differences.push(r.fixed ? "输入输出长度不同" : "变长负载");
  if (!r.closedLoop) differences.push("非无限速闭环");
  if (r.diagnosticOnly) differences.push(DIAGNOSTIC_ONLY_REASON);
  const trace = traceIssue(r);
  if (trace) differences.push(`轨迹无法回放（${trace}）`);
  const good = requestGoodput(r, w.first, w.next);
  const canReplay =
    tag !== "different" && r.cap !== null && r.cap <= 65536 && (r.hasStarts || r.closedLoop) && !trace;
  const tier: ReconcileTier =
    tag === "different"
      ? "rejected"
      : !r.diagnosticOnly && tag === "match" && cardStatus === "match" && differences.length === 0
        ? "matched"
        : "diagnostic";
  return {
    tier,
    tag,
    cardStatus,
    reportedCards: r.cards,
    planCards: out.cards,
    differences,
    good,
    outputPerCard: tier === "matched" ? r.outputTps / out.cards : null,
    canReplay,
    accuracyEligible: tier === "matched" && canReplay,
    canCalibrate: false as const,
  };
}

export function validateExperimentRunInput<C extends Configuration | SimulationConfiguration>(
  c: C,
  r: BenchReport,
): void {
  const { w } = c;
  if (
    ![w.input, w.output, w.concurrency].every((n) => Number.isSafeInteger(n) && n >= 1) ||
    w.concurrency > 65536 ||
    typeof w.isolated !== "boolean" ||
    w.input + w.output > 1048576
  )
    throw Error("负载配置无效");
  if (r.cap === null || r.cap > 65536) throw Error("实测记录缺少有效的并发上限，不能回放请求轨迹。");
  if (!r.hasStarts && !r.closedLoop) throw Error("缺少逐请求到达时刻，不能重放限流负载。");
}

export function experimentForPlan<C extends Configuration | SimulationConfiguration>(
  c: C,
  r: BenchReport,
  out: DeploymentPlanSummary,
) {
  validateExperimentRunInput(c, r);
  const { w } = c;
  if (r.tag !== null && r.tag !== deploymentDigest(c, out))
    throw Error("部署摘要与当前方案冲突，已拒绝轨迹回放。");
  const configuration: C = r.cap === w.concurrency ? c : { ...c, w: { ...w, concurrency: r.cap! } };
  const jobs = benchJobs(r);
  validateJobs(jobs);
  return {
    configuration,
    ...(r.cap !== w.concurrency ? { targetConcurrency: w.concurrency } : {}),
    jobs,
    ...(!r.hasStarts ? { closedLoopJobs: true as const } : {}),
  };
}

export function scoreReplay(r: BenchReport, x: ExperimentResult) {
  const row = x.mode === "mixed" ? x.result : x.result.current;
  if (
    !x.info.trace ||
    x.info.requests !== r.n ||
    x.info.clientConcurrency !== r.cap ||
    x.info.arrival !== (r.hasStarts ? "trace" : "burst") ||
    row.requests.length !== r.n ||
    row.requests.some((t) => {
      const expected = r.rows[t.id];
      return (
        !expected ||
        t.input !== expected.input ||
        t.output !== expected.output ||
        t.scheduledMs !== expected.arrivalMs ||
        t.cachedTokens !== 0
      );
    })
  )
    throw Error("回放未使用同一批请求或并发。");
  const target = x.info.targetWorkload;
  if (
    r.diagnosticOnly ||
    r.tag === null ||
    x.info.deploymentTag === null ||
    r.tag !== x.info.deploymentTag ||
    r.cards === null ||
    r.cards !== x.info.cards ||
    !r.fixed ||
    !r.closedLoop ||
    r.cap === null ||
    r.cap !== target.concurrency ||
    r.inputMean !== target.input ||
    r.outputMean !== target.output
  )
    return null;
  const delta = (actual: number | undefined, estimate: number | undefined) => {
    if (!actual || estimate === undefined || !Number.isFinite(actual) || !Number.isFinite(estimate))
      return null;
    const pct = 100 * (estimate / actual - 1);
    return Number.isFinite(pct) ? pct : null;
  };
  const errors = (key: "p50" | "p95") => ({
    ttft: delta(r.ttftMs[key], row.ttftMs[key]),
    tpot: delta(r.tpotMs?.[key], row.tpotMs?.[key]),
  });
  return { p50: errors("p50"), p95: errors("p95"), output: delta(r.outputTps, row.outputPerSecond) };
}
