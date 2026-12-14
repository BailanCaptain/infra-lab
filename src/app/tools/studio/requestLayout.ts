import { pullBoundary } from "../../../sim/modelspec/pdPayload";
import type { Job } from "../../../sim/pareto/a3/events";
import type { Solution } from "./plan";

/** Validate in file order before sharding across clients. A reported job
 * number must refer to the same original row for every candidate. */
export function requestLayout(out: Solution, jobs: readonly Job[]) {
  const plan = out.plans.at(-1)!;
  const context = plan.inputSummary.maxModelLen;
  const block = plan.fourQuestions.q2Capacity.effectiveBlockSize;
  const pd = out.pd;
  const prompts = new Map<number, number>();
  let payloadBytes = 0;
  for (const [i, job] of jobs.entries()) {
    const length = job.input + job.output;
    if (length > context)
      throw Error(`请求 #${i + 1} 需要 ${length} tokens，超过${pd ? " Decode " : ""}上下文上限 ${context}`);
    if (pd) {
      if (job.cachedTokens) throw Error(`请求 #${i + 1} 包含缓存命中，分池仅支持冷拉取`);
      const limit = pd.prefillPlan.inputSummary.maxModelLen;
      if (job.input + 1 > limit)
        throw Error(`请求 #${i + 1} 在 Prefill 需要 ${job.input + 1} tokens（含占位），上限 ${limit}`);
      let bytes = prompts.get(job.input);
      if (bytes === undefined) {
        bytes = pullBoundary(pd, job.input).payload.loadBytes;
        prompts.set(job.input, bytes);
      }
      payloadBytes += bytes;
    } else if (job.cachedTokens && job.cachedTokens % block !== 0) {
      throw Error(`请求 #${i + 1} 缓存命中须按 ${block} tokens 整块对齐`);
    }
  }
  return { meanPayloadBytes: payloadBytes / jobs.length };
}
