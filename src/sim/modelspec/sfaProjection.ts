import type { AscendFamily } from "../rules/types";
import type { LayerSpec, QuantPrecisionMap } from "./types";

/** SFA on A2/A3. vllm-ascend v0.34.0 and main sfa_v1.py builds wd_qkv and wu_q
 * for static W8A8, then discards the source on small-budget D consumers.
 * Dynamic prolog_v3, native attention and sparse 8-bit KV are different paths.
 * Only count the two additional data matrices, not in-place views or aliases.
 * Keep this out of active bytes: a step reads one representation.
 */
export function retainedSfaProjections(
  layers: readonly LayerSpec[],
  hidden: number,
  tp: number,
  map: QuantPrecisionMap | undefined,
  path: {
    family: AscendFamily;
    enabled: boolean;
    plainKv: boolean;
    consumer: boolean;
    budget: number;
    pcp: number;
    dcp: number;
  },
) {
  if (
    !map ||
    !path.enabled ||
    !path.plainKv ||
    (path.family !== "A2" && path.family !== "A3") ||
    path.pcp !== 1 ||
    path.dcp !== 1 ||
    (path.consumer && path.budget <= 1024)
  )
    return 0;
  let bytes = 0;
  for (const layer of layers) {
    const a = layer.attention;
    if (
      a.kind !== "dsa" ||
      !a.qLoraRank ||
      !a.kvLoraRank ||
      !a.qkNopeHeadDim ||
      !a.qkRopeHeadDim ||
      a.numHeads % tp
    )
      continue;
    const p = map.layers[layer.index]?.modules;
    if (p?.q_a_proj !== "W8A8" || p.q_b_proj !== "W8A8" || p.kv_a_proj_with_mqa !== "W8A8") continue;
    // Local q_b is column-sharded. Fused q_a + kv_a is fully replicated.
    const down = hidden * (a.qLoraRank + a.kvLoraRank + a.qkRopeHeadDim);
    const up = a.qLoraRank * (a.numHeads / tp) * (a.qkNopeHeadDim + a.qkRopeHeadDim);
    bytes += down + up;
  }
  return bytes;
}
