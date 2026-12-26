import { computeEpExpertRange } from "../../modelspec/placement";
import { createXorshift32 } from "./workloadSweepEngine";

/** Teaching traffic, not observed routing. Each token chooses k distinct experts.
 * Logical source stripes partition tokens once, independent of TP replication. */
export function expertDispatch(tokens: number, experts: number, k: number, ranks: number, seed: number) {
  if (
    ![tokens, experts, k, ranks].every(Number.isSafeInteger) ||
    tokens < 0 ||
    experts < 1 ||
    k < 1 ||
    k > experts ||
    ranks < 1
  )
    throw new RangeError("无效的专家分派维度");
  const rng = createXorshift32(seed >>> 0 || 1);
  const hot = rng.nextUint32() % experts;
  const destinations = new Uint32Array(experts);
  const counts = new Uint32Array(experts);
  const bins = Array.from({ length: ranks }, (_, r) => {
    const range = computeEpExpertRange(experts, ranks, r);
    destinations.fill(r, range.startExpert, range.endExpert + 1);
    return { ...range, rank: r, total: 0, from: Array<number>(ranks).fill(0) };
  });
  const used = new Uint32Array(experts);
  for (let i = 0; i < tokens; i++) {
    for (let j = 0; j < k; j++) {
      let e = j === 0 && rng.nextUniform() < 0.36 ? hot : rng.nextUint32() % experts;
      while (used[e] === i + 1) e = (e + 1) % experts;
      used[e] = i + 1;
      counts[e] = counts[e]! + 1;
      const bin = bins[destinations[e]!]!;
      bin.total++;
      bin.from[i % ranks] = bin.from[i % ranks]! + 1;
    }
  }
  const hottest = counts.reduce((a, v, i) => (v > counts[a]! ? i : a), 0);
  return { tokens, k, experts, seed, hottest, counts, bins, total: bins.reduce((s, b) => s + b.total, 0) };
}
