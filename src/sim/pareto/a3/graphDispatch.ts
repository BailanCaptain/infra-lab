import type { GraphCapture } from "../../modelspec/graphCapture";

export type DispatchKind = "decode" | "mixed" | "eager" | "unknown";
export type GraphDispatch = { kind: DispatchKind; scheduled: number; executed: number };
function cover(sizes: readonly number[], rows: number) {
  let lo = 0,
    hi = sizes.length;
  while (lo < hi) {
    const i = Math.floor((lo + hi) / 2);
    if (sizes[i]! < rows) lo = i + 1;
    else hi = i;
  }
  return sizes[lo];
}

/** vLLM v0.34.0 v1/worker/gpu/cudagraph_utils.py:558–601 and
 * dp_utils.py:177–229. One token per decode, no LoRA or microbatches.
 * All live ranks agree on decode eligibility. Idle ranks run framework
 * dummy batches that the workload does not identify. Keep their original
 * estimate and count those steps separately. Do not extend the last bucket.
 */
export function dispatchGraph(
  graph: GraphCapture,
  scheduled: number,
  peak: number,
  uniformDecode: boolean | undefined,
): GraphDispatch {
  if (uniformDecode === undefined) return { kind: "unknown", scheduled, executed: scheduled };
  const decode = uniformDecode ? cover(graph.decodeTokens, peak) : undefined;
  if (decode !== undefined) return { kind: "decode", scheduled, executed: decode };
  const mixed = cover(graph.mixedTokens, peak);
  if (mixed !== undefined) return { kind: "mixed", scheduled, executed: mixed };
  return { kind: "eager", scheduled, executed: scheduled };
}
