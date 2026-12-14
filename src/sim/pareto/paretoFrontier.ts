import type {
  EliminatedCandidateRecord,
  EliminationCategory,
  ParetoPlanCandidate,
  ParetoRecommendedPicks,
} from "./types";

const EPS = 1e-6;

/**
 * Returns true if candidate `a` strictly Pareto-dominates candidate `b` across the
 * 4-objective minimization/maximization tuple:
 *   (estimatedTtftMs ↓, estimatedTpotMs ↓, estimatedThroughputTokPerSec ↑, totalPhysicalCardsUsed ↓).
 */
export function dominatesPareto(a: ParetoPlanCandidate, b: ParetoPlanCandidate): boolean {
  const ma = a.metrics;
  const mb = b.metrics;
  const ca = a.topology.totalPhysicalCardsUsed;
  const cb = b.topology.totalPhysicalCardsUsed;

  const noWorse =
    ma.estimatedTtftMs <= mb.estimatedTtftMs + EPS &&
    ma.estimatedTpotMs <= mb.estimatedTpotMs + EPS &&
    ma.estimatedThroughputTokPerSec >= mb.estimatedThroughputTokPerSec - EPS &&
    ca <= cb;

  if (!noWorse) return false;

  return (
    ma.estimatedTtftMs < mb.estimatedTtftMs - EPS ||
    ma.estimatedTpotMs < mb.estimatedTpotMs - EPS ||
    ma.estimatedThroughputTokPerSec > mb.estimatedThroughputTokPerSec + EPS ||
    ca < cb
  );
}

export function sortParetoCandidatesDeterministically(
  candidates: readonly ParetoPlanCandidate[],
): ParetoPlanCandidate[] {
  return [...candidates].sort((a, b) => {
    if (Math.abs(a.metrics.estimatedTpotMs - b.metrics.estimatedTpotMs) > EPS) {
      return a.metrics.estimatedTpotMs - b.metrics.estimatedTpotMs;
    }
    if (Math.abs(a.metrics.estimatedTtftMs - b.metrics.estimatedTtftMs) > EPS) {
      return a.metrics.estimatedTtftMs - b.metrics.estimatedTtftMs;
    }
    if (Math.abs(a.metrics.estimatedThroughputTokPerSec - b.metrics.estimatedThroughputTokPerSec) > EPS) {
      return b.metrics.estimatedThroughputTokPerSec - a.metrics.estimatedThroughputTokPerSec;
    }
    if (a.topology.totalPhysicalCardsUsed !== b.topology.totalPhysicalCardsUsed) {
      return a.topology.totalPhysicalCardsUsed - b.topology.totalPhysicalCardsUsed;
    }
    if (a.warningCount !== b.warningCount) {
      return a.warningCount - b.warningCount;
    }
    if (Math.abs(a.metrics.safetyHeadroomGiB - b.metrics.safetyHeadroomGiB) > EPS) {
      return b.metrics.safetyHeadroomGiB - a.metrics.safetyHeadroomGiB;
    }
    return a.id.localeCompare(b.id);
  });
}

/**
 * Extracts the exact Pareto non-dominated frontier from a pool of feasible candidates.
 * Identical metric vectors are deterministically deduplicated by warning count,
 * safety headroom GiB, and canonical ID.
 */
export function extractParetoFrontier(
  pool: readonly ParetoPlanCandidate[],
  maxPlans?: number,
): ParetoPlanCandidate[] {
  const ordered = sortParetoCandidatesDeterministically(pool);
  const nonDominated: ParetoPlanCandidate[] = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const cand = ordered[i]!;
    let dominated = false;
    for (let j = 0; j < ordered.length; j += 1) {
      if (i === j) continue;
      if (dominatesPareto(ordered[j]!, cand)) {
        dominated = true;
        break;
      }
    }
    if (dominated) continue;

    // Deduplicate exact metric ties keeping the higher-priority deterministic winner
    const dup = nonDominated.some(
      (kept) =>
        Math.abs(kept.metrics.estimatedTtftMs - cand.metrics.estimatedTtftMs) <= EPS &&
        Math.abs(kept.metrics.estimatedTpotMs - cand.metrics.estimatedTpotMs) <= EPS &&
        Math.abs(kept.metrics.estimatedThroughputTokPerSec - cand.metrics.estimatedThroughputTokPerSec) <=
          EPS &&
        kept.topology.totalPhysicalCardsUsed === cand.topology.totalPhysicalCardsUsed &&
        kept.topology.mode === cand.topology.mode,
    );
    if (!dup) nonDominated.push(cand);
  }

  if (maxPlans && maxPlans > 0 && nonDominated.length > maxPlans) {
    return nonDominated.slice(0, maxPlans);
  }
  return nonDominated;
}

export function selectNamedPicks(pool: readonly ParetoPlanCandidate[]): ParetoRecommendedPicks {
  if (pool.length === 0) {
    return {
      balanced: null,
      lowestTtft: null,
      lowestTpot: null,
      highestThroughput: null,
      mostCompact: null,
    };
  }

  const lowestTtft = [...pool].sort(
    (a, b) =>
      a.metrics.estimatedTtftMs - b.metrics.estimatedTtftMs ||
      a.metrics.estimatedTpotMs - b.metrics.estimatedTpotMs ||
      a.id.localeCompare(b.id),
  )[0]!;

  const lowestTpot = [...pool].sort(
    (a, b) =>
      a.metrics.estimatedTpotMs - b.metrics.estimatedTpotMs ||
      a.metrics.estimatedTtftMs - b.metrics.estimatedTtftMs ||
      a.id.localeCompare(b.id),
  )[0]!;

  const highestThroughput = [...pool].sort(
    (a, b) =>
      b.metrics.estimatedThroughputTokPerSec - a.metrics.estimatedThroughputTokPerSec ||
      a.metrics.estimatedTpotMs - b.metrics.estimatedTpotMs ||
      a.id.localeCompare(b.id),
  )[0]!;

  const mostCompact = [...pool].sort(
    (a, b) =>
      a.topology.totalPhysicalCardsUsed - b.topology.totalPhysicalCardsUsed ||
      b.metrics.estimatedThroughputTokPerSec - a.metrics.estimatedThroughputTokPerSec ||
      a.id.localeCompare(b.id),
  )[0]!;

  // Normalized Euclidean distance to the 3D utopia point (min TTFT, min TPOT, max Throughput)
  const minTtft = lowestTtft.metrics.estimatedTtftMs;
  const maxTtft = Math.max(...pool.map((p) => p.metrics.estimatedTtftMs));
  const minTpot = lowestTpot.metrics.estimatedTpotMs;
  const maxTpot = Math.max(...pool.map((p) => p.metrics.estimatedTpotMs));
  const maxTput = highestThroughput.metrics.estimatedThroughputTokPerSec;
  const minTput = Math.min(...pool.map((p) => p.metrics.estimatedThroughputTokPerSec));

  const balanced = [...pool].sort((a, b) => {
    const score = (p: ParetoPlanCandidate) => {
      const nTtft = (p.metrics.estimatedTtftMs - minTtft) / Math.max(1e-3, maxTtft - minTtft);
      const nTpot = (p.metrics.estimatedTpotMs - minTpot) / Math.max(1e-3, maxTpot - minTpot);
      const nTput = (maxTput - p.metrics.estimatedThroughputTokPerSec) / Math.max(1e-3, maxTput - minTput);
      return Math.hypot(nTtft, nTpot, nTput);
    };
    return score(a) - score(b) || a.id.localeCompare(b.id);
  })[0]!;

  return {
    balanced,
    lowestTtft,
    lowestTpot,
    highestThroughput,
    mostCompact,
  };
}

export function buildEliminationSummary(
  eliminated: readonly EliminatedCandidateRecord[],
): Readonly<Record<EliminationCategory, number>> {
  const counts: Record<EliminationCategory, number> = {
    oom: 0,
    "headroom-overflow": 0,
    "deploy-blocker": 0,
    "pd-cross-pool-blocker": 0,
    "knob-trap": 0,
    "concurrency-capacity": 0,
  };
  for (const item of eliminated) {
    counts[item.category] += 1;
  }
  return counts;
}
