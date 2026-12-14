import {
  asDiagnosticBench,
  type BenchReport,
  DIAGNOSTIC_ONLY_REASON,
  readMeasurement,
} from "../../../sim/pareto/a3/measurements";
import { sha256Hex } from "../../../sim/shared/sha256";
import type { Configuration } from "./deployPack";
import type { SimulationConfiguration } from "./experiment";
import {
  benchmarkCommandForPlan,
  type CardMatchStatus,
  type DeploymentPlanSummary,
  deploymentDigest,
  deploymentTag,
  experimentForPlan,
  type ReconcileTier,
  reconcileWithPlan,
  safeDeploymentDigest,
  scoreReplay,
  validateExperimentRunInput,
} from "./measurementCore";
import { solve } from "./plan";
import { validWorkload } from "./workload";

export {
  asDiagnosticBench,
  benchmarkCommandForPlan,
  type CardMatchStatus,
  type DeploymentPlanSummary,
  DIAGNOSTIC_ONLY_REASON,
  deploymentDigest,
  deploymentTag,
  experimentForPlan,
  type ReconcileTier,
  readMeasurement,
  reconcileWithPlan,
  safeDeploymentDigest,
  scoreReplay,
  sha256Hex,
};

export async function benchmarkCommand(
  c: Configuration,
  n = c.w.concurrency * 4,
  solved?: DeploymentPlanSummary,
) {
  const { m, s, w } = c;
  if (!validWorkload(w) || !Number.isSafeInteger(n) || n < w.concurrency)
    throw Error("请求数须为大于等于并发的整数。");
  const out = solved ?? solve(m, s, w.isolated);
  return benchmarkCommandForPlan(c, out, n);
}

export function reconcileSync(c: Configuration, r: BenchReport, solved?: DeploymentPlanSummary) {
  if (!validWorkload(c.w)) throw Error("负载配置无效");
  const out = solved ?? solve(c.m, c.s, c.w.isolated);
  return reconcileWithPlan(c, r, out);
}

/** Same verdict as reconcileSync. The pure-TS digest needs no WebCrypto, so
 * report checks work outside HTTPS; only command generation requires it. */
export async function reconcile(c: Configuration, r: BenchReport, solved?: DeploymentPlanSummary) {
  return reconcileSync(c, r, solved);
}

export function experimentForRun<C extends Configuration | SimulationConfiguration>(
  c: C,
  r: BenchReport,
  solved?: DeploymentPlanSummary,
) {
  validateExperimentRunInput(c, r);
  const out = solved ?? solve(c.m, c.s, c.w.isolated);
  return experimentForPlan(c, r, out);
}
