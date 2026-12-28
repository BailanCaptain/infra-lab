import { groupedTensors } from "./deepseekV41";
import { layerTensors } from "./layerTensors";
import { type AttentionSpec, attnQDim, type LayerSpec, type QuantModuleRole } from "./types";

export function getPerRankKvHeadLayout(
  a: AttentionSpec,
  tpSize: number,
): { localKvHeads: number; localKvDim: number } {
  const safeTp = Math.max(1, tpSize);
  if (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)) {
    return {
      localKvHeads: 1,
      localKvDim: (a.kvLoraRank ?? 512) + (a.qkRopeHeadDim ?? 64),
    };
  }
  if (a.kind === "linear_kda") {
    const localKvHeads = Math.max(1, Math.ceil((a.linearNumKeyHeads ?? a.numHeads) / safeTp));
    return {
      localKvHeads,
      localKvDim: localKvHeads * (a.linearKeyHeadDim ?? a.headDim),
    };
  }
  const localKvHeads = Math.max(1, Math.ceil(a.numKvHeads / safeTp));
  return {
    localKvHeads,
    localKvDim: localKvHeads * a.headDim,
  };
}

export interface Projection {
  params: number;
  out: number;
  roles: readonly QuantModuleRole[];
}

/** Local projection tensors before precision-dependent packing. Keep the
 * ordered role aliases for model-specific quantization maps. Normalization
 * and other fixed tensors use BF16-equivalent parameter counts. */
export function rankProjections(layer: LayerSpec, H: number, tpSize: number, stateShards = tpSize) {
  const a = layer.attention;
  const floatElemBytes = 2;
  let normRouterParams = 0,
    attnNonQuantParams = 0,
    activeNonQuantParams = 0;
  const attnProjs: Projection[] = [],
    routed: Projection[] = [];
  if (a.v41 || a.v4) {
    if (a.v4?.hashVocab && layer.mlp.kind === "moe") {
      const hashParams = (a.v4.hashVocab * layer.mlp.topK * 4) / floatElemBytes;
      normRouterParams += hashParams;
    }
    for (const tensor of groupedTensors(layer, H, tpSize)) {
      if (tensor.role) {
        attnProjs.push({ params: tensor.count, out: tensor.out, roles: [tensor.role] });
      } else {
        const eq = (tensor.count * tensor.fixedBytes!) / floatElemBytes;
        if (tensor.id.startsWith("hc_") || tensor.id === "gate_bias") normRouterParams += eq;
        else attnNonQuantParams += eq;
        activeNonQuantParams += eq;
      }
    }
  } else if (a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined)) {
    const kvLora = a.kvLoraRank ?? 512;
    const qkRope = a.qkRopeHeadDim ?? 64;
    const qkNope = a.qkNopeHeadDim ?? 128;
    const vDim = a.vHeadDim ?? 128;
    const localHeads = a.numHeads / tpSize;
    const qkHead = qkNope + qkRope;

    const ownsKv = a.kvSharedFrom === undefined;
    normRouterParams += (ownsKv ? kvLora : 0) + (a.qLoraRank ? a.qLoraRank : 0);
    activeNonQuantParams += (ownsKv ? kvLora : 0) + (a.qLoraRank ? a.qLoraRank : 0);

    // q_a_proj & kv_a_proj_with_mqa are replicated across TP; q_b_proj, kv_b_proj & o_proj are TP-sharded
    if (a.qLoraRank && a.qLoraRank > 0) {
      attnProjs.push(
        { params: H * a.qLoraRank, out: a.qLoraRank, roles: ["q_a_proj", "qkv_a_proj", "q_proj"] },
        {
          params: a.qLoraRank * localHeads * qkHead,
          out: localHeads * qkHead,
          roles: ["q_b_proj", "q_proj"],
        },
      );
    } else {
      attnProjs.push({
        params: H * localHeads * qkHead,
        out: localHeads * qkHead,
        roles: ["q_proj", "qkv_proj"],
      });
    }
    if (ownsKv) {
      attnProjs.push({
        params: H * (kvLora + qkRope),
        out: kvLora + qkRope,
        roles: ["kv_a_proj_with_mqa", "qkv_a_proj", "k_proj"],
      });
    }
    attnProjs.push(
      {
        params: kvLora * localHeads * (qkNope + vDim),
        out: localHeads * (qkNope + vDim),
        roles: ["kv_b_proj", "k_proj"],
      },
      { params: localHeads * vDim * H, out: H, roles: ["o_proj"] },
    );
  } else if (a.kind === "linear_kda") {
    const shards = stateShards;
    const localKHeads = Math.max(1, (a.linearNumKeyHeads ?? a.numHeads) / shards);
    const localVHeads = Math.max(1, (a.linearNumValueHeads ?? a.numHeads) / shards);
    const dK = a.linearKeyHeadDim ?? a.headDim;
    const dV = a.linearValueHeadDim ?? a.headDim;
    const localKDim = localKHeads * dK;
    const localVDim = localVHeads * dV;
    const convK = Math.max(2, a.linearConvKernelDim ?? 4);
    const gdn = a.linearVariant === "gdn";
    const qkv = (role: "q_proj" | "k_proj" | "v_proj", dim: number): Projection => ({
      params: H * dim,
      out: dim,
      roles: gdn ? [role, "qkv_proj", "linear_qkvz_proj"] : [role, "qkv_proj"],
    });
    const gate = (out: number, ...roles: QuantModuleRole[]): Projection => ({
      params: H * out,
      out,
      roles: [...roles, "linear_gate_proj", "mlp.gate_proj"],
    });
    const convParams = (localVDim + 2 * localKDim) * convK + (gdn ? 2 * localVHeads + dV : 0);
    attnNonQuantParams += convParams;
    activeNonQuantParams += convParams;
    attnProjs.push(
      qkv("q_proj", localKDim),
      qkv("k_proj", localKDim),
      qkv("v_proj", localVDim),
      ...(a.linearVariant === "kda"
        ? []
        : gdn
          ? [
              gate(localVDim, "linear_z_proj", "linear_qkvz_proj"),
              gate(localVHeads, "linear_b_proj", "linear_ba_proj"),
              gate(localVHeads, "linear_a_proj", "linear_ba_proj"),
            ]
          : [gate(localVDim + localVHeads)]),
      { params: localVDim * H, out: H, roles: ["o_proj"] },
    );
  } else {
    const localQDim = attnQDim(a) / tpSize;
    const projectedQ = a.outputGate ? 2 * localQDim : localQDim;
    const { localKvDim } = getPerRankKvHeadLayout(a, tpSize);
    if (a.qkNorm) {
      const qkNormParams = a.qkNormPerLayer ? localQDim + localKvDim : 2 * a.headDim;
      normRouterParams += qkNormParams;
      activeNonQuantParams += qkNormParams;
    }
    if (a.bias) {
      attnNonQuantParams += projectedQ + 2 * localKvDim;
      activeNonQuantParams += projectedQ + 2 * localKvDim;
    }
    attnProjs.push(
      { params: H * projectedQ, out: projectedQ, roles: ["q_proj", "qkv_proj"] },
      { params: H * localKvDim, out: localKvDim, roles: ["k_proj", "qkv_proj"] },
      { params: H * localKvDim, out: localKvDim, roles: ["v_proj", "qkv_proj"] },
      { params: localQDim * H, out: H, roles: ["o_proj"] },
    );
  }

  for (const tensor of layerTensors(layer, H, a.kind === "linear_kda" ? stateShards : tpSize)) {
    if (tensor.role) {
      if (tensor.role === "routed_expert_down_proj" || tensor.role === "routed_expert_up_proj") {
        routed.push({ params: tensor.count, out: tensor.out, roles: [tensor.role] });
        continue;
      }
      const roles: QuantModuleRole[] = [tensor.role];
      if (a.linearVariant === "kda" && (tensor.id.startsWith("kda_") || tensor.id === "g_proj"))
        roles.push("linear_gate_proj");
      attnProjs.push({ params: tensor.count, out: tensor.out, roles });
    } else {
      const eq = (tensor.count * tensor.fixedBytes!) / floatElemBytes;
      if (tensor.bucket === "norm") normRouterParams += eq;
      else attnNonQuantParams += eq;
      activeNonQuantParams += eq;
    }
  }
  return { attnProjs, routed, normRouterParams, attnNonQuantParams, activeNonQuantParams };
}
