import { mtpWeights } from "./draftWeights";
import type { LayerSpec, ModelSpec, QuantPrecisionMap } from "./types";

interface Profile {
  spec: ModelSpec;
  map: QuantPrecisionMap;
  tp: number;
  dp: number;
  tokens: number;
  sequences: number;
  warmup: number;
  draft: boolean;
}

/** A3 SFA, split TP + EP, no context parallel. The eager dummy forward omits
 * attention metadata. SFA returns its output buffer and profile_run balances
 * experts. This model is NOT for live traffic or capture_model.
 * Sources: vllm-ascend v0.24.0rc1 .../attention/sfa_v1.py, worker/model_runner_v1.py,
 * ops/fused_moe/{fused_moe,prepare_finalize,token_dispatcher,moe_comm_method}.py.
 * Model only buffers with known shapes. Driver memory and MC2 domain buffers
 * belong to non_torch_increase. Keep the generic workspace scenario separately.
 */
export function sfaProfilePeak(p: Profile) {
  const { spec, map, tp, dp, draft } = p;
  if (
    !spec.layers.length ||
    tp < 2 ||
    (draft && spec.numMtpLayers !== 1) ||
    spec.layers.some(
      ({ attention: a, hyperConnection }) => a.kind !== "dsa" || !a.kvLoraRank || a.v4 || hyperConnection,
    )
  )
    return;
  const routed = spec.layers.filter((l) => l.mlp.kind === "moe");
  if (!routed.length || routed.some((l) => map.layers[l.index]?.modules.experts !== "W8A8_DYNAMIC")) return;
  const mtp = draft ? mtpWeights(spec, 0, tp).layer : undefined;
  if (mtp && (mtp.mlp.kind !== "moe" || map.layers[mtp.index]?.modules.experts !== "FLOAT")) return;
  if (
    routed.some(
      ({ mlp: m }) =>
        m.kind === "moe" && (m.numExperts % (tp * dp) !== 0 || m.routedHidden || m.numSharedExperts > 1),
    )
  )
    return;

  // Separate warmup and main forwards. Count one transient MTP block even
  // for a multi-token draft. Steps reuse the block, only the KV pages persist.
  function run(t: number, mc2: boolean) {
    const h = t * spec.hidden * 2;
    let low = 0,
      point = 0;
    function phase(b: number, l = b) {
      low = Math.max(low, l);
      point = Math.max(point, b);
    }
    // Norm, residual and dummy attention output.
    phase(3 * h);
    function mlp({ mlp: m }: LayerSpec, isDraft: boolean) {
      // Target output held by the runner, two normalized inputs and eh_proj
      // output held by the MTP wrapper (deepseek_mtp.py). Cat itself is gone
      // by the time the transformer block executes.
      const retained = isDraft ? 4 * h : 0;
      const base = retained + 2 * h;
      if (m.kind === "dense") {
        phase(base + t * Math.ceil(m.intermediate / tp) * 3 * 2);
        return;
      }
      const rows = Math.ceil(t / tp) * m.topK;
      const gate = t * m.numExperts * 4;
      const meta = rows * (4 + 4 + 4 + 4 + (isDraft ? 0 : 4)); // top-k weights, ids, two maps, token scales
      const routed = rows * spec.hidden;
      const input = routed * (isDraft ? 2 : 1);
      const output = routed * 2;
      const up = rows * m.moeIntermediate * 2 * (isDraft ? 2 : 4);
      const common = base + gate + meta + input;
      phase(common + up);
      // Output, unpermuted send buffer and AllToAll receive coexist before
      // resize_(0). With one expert per EP rank the first two alias. The low
      // scenario allows early release of the original tensor.
      const copies = mc2 ? 1 : m.numExperts === tp * dp ? 2 : 3;
      phase(common + copies * output, common + Math.min(2, copies) * output);
      if (m.numSharedExperts) phase(base + h + t * Math.ceil(m.sharedIntermediate / tp) * 3 * 2);
    }
    for (const layer of spec.layers) mlp(layer, false);
    const target = point;
    if (mtp) {
      phase(6 * h);
      mlp(mtp, true);
    }
    const transformer = point;
    if (!mc2) {
      // _dummy_sampler_run executes after the hidden forward. Full gathered
      // logits in fp32, not V/TP, and only the last token of each sequence.
      const n = Math.min(t, p.sequences);
      phase(h + n * (2 * spec.hidden + 4 * spec.vocab));
    }
    return { low, point, target, transformer };
  }
  const warm = run(p.warmup, true),
    main = run(p.tokens, false);
  return {
    lowBytes: Math.max(warm.low, main.low),
    pointBytes: Math.max(warm.point, main.point),
    warmupBytes: warm.point,
    targetBytes: main.target,
    transformerBytes: main.transformer,
    samplerBytes:
      p.tokens * spec.hidden * 2 + Math.min(p.tokens, p.sequences) * (2 * spec.hidden + 4 * spec.vocab),
  };
}
