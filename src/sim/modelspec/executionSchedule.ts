import type { LayerSpec, ModelSpec } from "./types";

/** Fraction of routed experts touched at least once by independent uniform top-k selections. */
export function expectedExpertCoverage(topK: number, experts: number, tokens: number): number {
  if (tokens <= 0 || topK <= 0 || experts <= 0) return 0;
  if (topK >= experts) return 1;
  if (tokens === 1) return topK / experts;
  return -Math.expm1(tokens * Math.log1p(-topK / experts));
}

/** Runtime execution order of the physical layers. Looped checkpoints such as
 * GLM-5.4 run `prelude + cycles × loopLayers + coda` decoder steps over a
 * smaller set of physical layers (26 + 28 × 2 + 24 = 106 over 78). Each
 * visit re-reads the shared weights, re-runs its attention and MoE and pays its
 * own TP collectives, so every runtime cost must be weighted by these visits.
 * Weight residency and KV storage stay physical. */
export function executedLayerSequence(spec: ModelSpec): readonly LayerSpec[] {
  const s = spec.executionSchedule;
  if (!s || s.cycles <= 1) return spec.layers;
  const loopEnd = s.prelude + s.loopLayers;
  const loop = spec.layers.slice(s.prelude, loopEnd);
  return [
    ...spec.layers.slice(0, s.prelude),
    ...Array.from({ length: s.cycles }, () => loop).flat(),
    ...spec.layers.slice(loopEnd),
  ];
}

/** Number of runtime visits of each physical layer index (1 for ordinary
 * checkpoints, `cycles` for the looped region). */
export function layerVisitCount(spec: ModelSpec, layerIndex: number): number {
  const s = spec.executionSchedule;
  if (!s || s.cycles <= 1) return 1;
  return layerIndex >= s.prelude && layerIndex < s.prelude + s.loopLayers ? s.cycles : 1;
}

/** Summary counts used by latency models and the formula ruler. */
export function executionCounts(spec: ModelSpec, layers: readonly LayerSpec[] = spec.layers) {
  let steps = 0;
  let moeSteps = 0;
  let attentionSteps = 0;
  for (const layer of layers) {
    const visits = layerVisitCount(spec, layer.index);
    steps += visits;
    if (layer.mlp.kind === "moe") moeSteps += visits;
    attentionSteps += visits;
  }
  return { steps, moeSteps, attentionSteps, physicalLayers: layers.length };
}
