import {
  type DeployPlanInput,
  type DeployPlanReport,
  evaluateDeployPlan,
} from "../modelspec/deployCalculator";
import {
  evaluatePdDeployPlan,
  type PdDeployPlanInput,
  type PdDeployPlanReport,
  pdClusterTotals,
} from "../modelspec/pdDeployCalculator";

const MAX_DEPLOY_CACHE = 512;
const MAX_PD_CACHE = 256;

const deployPlanCache = new Map<string, DeployPlanReport>();
const pdBasePlanCache = new Map<string, PdDeployPlanReport>();

function lruGet<V>(cache: Map<string, V>, key: string): V | undefined {
  const hit = cache.get(key);
  if (hit === undefined) return undefined;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function lruSet<V>(cache: Map<string, V>, key: string, value: V, limit: number): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

export function clearParetoSolverCache(): void {
  deployPlanCache.clear();
  pdBasePlanCache.clear();
}

export function cachedEvaluateDeployPlan(cacheKey: string | null, input: DeployPlanInput): DeployPlanReport {
  if (cacheKey) {
    const hit = lruGet(deployPlanCache, cacheKey);
    if (hit) return hit;
  }
  const report = evaluateDeployPlan(input);
  if (cacheKey) {
    lruSet(deployPlanCache, cacheKey, report, MAX_DEPLOY_CACHE);
  }
  return report;
}

export function cachedEvaluatePdBasePlan(
  cacheKey: string | null,
  input: PdDeployPlanInput,
): PdDeployPlanReport {
  if (cacheKey) {
    const hit = lruGet(pdBasePlanCache, cacheKey);
    if (hit) return hit;
  }
  const report = evaluatePdDeployPlan(input);
  if (cacheKey) {
    lruSet(pdBasePlanCache, cacheKey, report, MAX_PD_CACHE);
  }
  return report;
}

/**
 * Projects a validated `1P1D` `PdDeployPlanReport` cleanly to any `mPnD` instance split
 * sharing the exact same Prefill & Decode per-instance HBM budgets, cross-pool checks,
 * and KV handoff payload accounting.
 */
export function scalePdReportClusterTotals(
  base: PdDeployPlanReport,
  prefillInstances: number,
  decodeInstances: number,
  packedHostRanks?: number,
): PdDeployPlanReport {
  return {
    ...base,
    clusterTotals: pdClusterTotals(
      base.prefillPlan,
      base.decodePlan,
      prefillInstances,
      decodeInstances,
      packedHostRanks,
    ),
  };
}
