import { w8a8OpsUs } from "../operatorSample";

// Small, deterministic inputs for the illustrated calculations. The drawing,
// captions and worked examples share these numbers in both themes.
export function softmax(logits, temperature = 1) {
  const max = Math.max(...logits);
  const weights = logits.map((value) => Math.exp((value - max) / temperature));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / total);
}

// One query head. The 1/sqrt(d_head) scaling is already in the four logits.
export const attentionScores = [1.8, 3.5, 1.6, 2.0];
export const attentionWeights = softmax(attentionScores);

// A toy vocabulary in descending logit order. Sampling returns to T=1 after
// the temperature sweep. Compare the unrounded CDF with p before formatting.
export const logits = [4.6, 4.0, 3.7, 2.1, 1.6, 1.2, 0.9, 0.5];
const tokens = ["。", "呀", "粮", "咪", "草", "的", "跑", "书"];
export const topP = 0.9;
let cumulative = 0;
export const candidates = softmax(logits).map((probability, index) => {
  const keep = cumulative < topP;
  if (keep) cumulative += probability;
  return {
    word: tokens[index],
    logit: logits[index],
    probability,
    pctBase: (probability * 100).toFixed(1),
    keep,
  };
});
export const keptMass = cumulative;
export const nucleus = candidates
  .filter((item) => item.keep)
  .map((item) => {
    const frac = item.probability / keptMass;
    return { frac, short: `${item.word + Math.round(100 * frac)}%` };
  });

// Keep the third act's chosen token, the fourth act's cache and its comparison
// in sync. The final token hasn't gone through another forward pass yet.
export const promptTokens = ["我", "喜欢", "小", "猫"];
export const generatedTokens = [candidates[0].word, "你", "呢", "？"];
// Toy vocabulary IDs, shared by the sample wheel and the SSE replay.
export const generatedIds = [1773, 21, 39, 72];
export const processedTokens = [...promptTokens, ...generatedTokens.slice(0, -1)];

// Same decoding request, with only the arrival in the sixth interval changed.
export const shortIntervals = [16, 17, 14, 16, 17, 19, 16, 14, 18, 15, 16];
export const mixedIntervals = shortIntervals.map((ms, i) => (i === 5 ? 80 : ms));

// Ascend 910B3 operator sample, in μs (wiki/concepts/quantization.md).
// These are two measured sequences, not end-to-end request latencies.
const baseOps = [63.58, 256.61];
// The classroom samples in sim/town/examples.ts keep two decimals per operation.
const quantOps = w8a8OpsUs.map((us) => Number(us.toFixed(2)));
const sumUs = (values) => values.reduce((sum, us) => sum + us, 0);
export const operatorTiming = {
  baseOps,
  quantOps,
  baseUs: sumUs(baseOps),
  quantUs: sumUs(quantOps),
  matmulSpeedup: baseOps[1] / quantOps[2],
  segmentSpeedup: sumUs(baseOps) / sumUs(quantOps),
};

// Illustrative cold-start budget, in GiB. Only the visible capacity is drawn
// from a 910B3 trace. The workload and per-rank graph demands are examples.
// The chart reserves the profiled peak, even after the trial buffers go away.
function coldStart(utilization) {
  const visible = 60.96;
  const runtime = 5.2;
  const weights = 28;
  const activations = 13.4;
  const nonKV = runtime + weights + activations;
  const budget = visible * utilization;
  const margin = visible - budget;
  const graph = [4, 4, 4, 6];
  return {
    visible,
    utilization,
    runtime,
    weights,
    activations,
    nonKV,
    budget,
    margin,
    graph,
    kv: budget - nonKV,
    fits: graph.map((need) => need <= margin),
  };
}

export const startup = coldStart(0.92);
export const retry = coldStart(0.85);
