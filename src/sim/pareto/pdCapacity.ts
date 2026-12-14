/** Capacity sensitivity at a fixed request mix. An instance occupies a whole
 * set of hosts. A rate is service-level tokens per second for ONE instance
 * under that mix, not aggregate throughput of the two pools. */
export interface PdLoad {
  input: number;
  output: number;
  qps: number;
  reserve: number;
  budget: number;
}
export interface PoolShape {
  p: number;
  d: number;
  pNodes: number;
  dNodes: number;
  transferMiB: number;
}
export interface InstanceRates {
  inputPerSecond: number;
  outputPerSecond: number;
  payloadGiBPerSecond?: number;
}
const ge = (a: number, b: number) => a >= b - 4 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
const ceil = (n: number) => Math.ceil(n - 4 * Number.EPSILON * n);
const maxCopies = 256;

export function sizePools(shape: PoolShape, w: PdLoad, rates?: InstanceRates) {
  const { p, d, pNodes, dNodes, transferMiB } = shape;
  if (
    ![p, d, pNodes, dNodes, w.input, w.output, w.budget].every((n) => Number.isSafeInteger(n) && n > 0) ||
    !Number.isFinite(w.reserve) ||
    w.reserve < 0 ||
    w.reserve > 90 ||
    !Number.isFinite(w.qps) ||
    w.qps <= 0 ||
    !Number.isFinite(transferMiB) ||
    transferMiB < 0
  )
    throw Error("双池规模或负载无效。");
  if (
    rates &&
    ![rates.inputPerSecond, rates.outputPerSecond, rates.payloadGiBPerSecond ?? 1].every(
      (v) => Number.isFinite(v) && v >= 0.001 && v <= 1e10,
    )
  )
    throw Error("请填写有效的单实例吞吐与跨池带宽。");
  const usable = (100 - w.reserve) / 100;
  const demand = w.qps / usable;
  const transferGiB = transferMiB / 1024;
  const transferRateGiB = demand * transferGiB;
  const linkLimit =
    transferGiB > 0 && rates?.payloadGiBPerSecond !== undefined
      ? rates.payloadGiBPerSecond / transferGiB
      : undefined;
  const linkFits = linkLimit === undefined || ge(linkLimit, demand);
  const pRate = rates ? rates.inputPerSecond / w.input : 0;
  const dRate = rates ? rates.outputPerSecond / w.output : 0;

  function row(P: number, D: number) {
    const nodes = P * pNodes + D * dNodes;
    const pLimit = P * pRate;
    const dLimit = D * dRate;
    const available = Math.min(pLimit, dLimit, linkLimit ?? Infinity);
    return {
      id: P + "P" + D + "D",
      p: P,
      d: D,
      nodes,
      fits: nodes <= w.budget && P <= maxCopies && D <= maxCopies,
      inputRate: (demand * w.input) / P,
      outputRate: (demand * w.output) / D,
      qps: rates ? available * usable : null,
      meets: !!rates && ge(available, demand),
      limiting: !rates
        ? []
        : [
            ge(available, pLimit) ? "Prefill" : null,
            ge(available, dLimit) ? "Decode" : null,
            linkLimit !== undefined && ge(available, linkLimit) ? "跨池链路" : null,
          ].filter((k): k is string => !!k),
    };
  }
  const current = row(p, d);
  const candidates = [current];
  if (p < maxCopies) candidates.push(row(p + 1, d));
  if (d < maxCopies) candidates.push(row(p, d + 1));
  const ratio = (w.input * d) / (w.output * p);
  const target = rates ? row(Math.max(p, ceil(demand / pRate)), Math.max(d, ceil(demand / dRate))) : null;
  let best: ReturnType<typeof row> | null = null;
  if (rates && current.fits) {
    // For each P, throughput is monotone in D. First find the tightest
    // ceiling (P, link or target), then choose the fewest D that attain it.
    const maxP = Math.min(maxCopies, Math.floor((w.budget - d * dNodes) / pNodes));
    for (let P = p; P <= maxP; P++) {
      const maxD = Math.min(maxCopies, Math.floor((w.budget - P * pNodes) / dNodes));
      const ceiling = Math.min(demand, pRate * P, linkLimit ?? Infinity);
      const D = Math.min(maxD, Math.max(d, ceil(ceiling / dRate)));
      const option = row(P, D);
      const score = Math.min(w.qps, option.qps!);
      const incumbent = best ? Math.min(w.qps, best.qps!) : 0;
      if (!best || !ge(incumbent, score) || (ge(score, incumbent) && option.nodes < best.nodes))
        best = option;
    }
  }
  if (best && !candidates.some((x) => x.id === best?.id)) candidates.push(best);
  return { current, candidates, target, best, ratio, linkFits, linkLimit, transferRateGiB };
}
