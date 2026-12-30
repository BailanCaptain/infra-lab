import { kvBytesPerTokenLayer, layerParams, linearStateBytesPerSeqLayer, type ParamItem } from "./analyze";
import {
  draftAdapterParams,
  getCatalogDraftLabel,
  getCatalogDraftLayerCount,
  type ResolvedCatalogLayer,
  resolveCatalogLayerSpec,
} from "./draftWeights";
import type { AttentionSpec, ModelSpec } from "./types";

export function attentionName(a: AttentionSpec) {
  if (a.msa) return "MSA";
  if (a.qsa) return "QSA";
  if (a.kind === "linear_kda") return a.linearVariant === "gdn" ? "GDN" : "KDA";
  if (a.v4) return a.v4.ratio === 0 ? "SWA" : a.v4.ratio === 4 ? "CSA · 4:1" : "HCA · 128:1";
  if (a.isKvSource === false && a.kvSourceLayer === undefined) return "SWA";
  if (a.v41) return a.isKvSource ? "CSA2 · 写入" : "CSA2 · 共享";
  if (a.kind === "dsa" && a.isKvSource !== undefined) return a.isKvSource ? "CSA · 写入" : "CSA · 共享";
  if (a.kvSharedFrom !== undefined) return "DSA · 共享 KV";
  if (a.kind === "mla" && a.slidingWindow !== undefined) return "MLA · SWA";
  return a.kind.toUpperCase();
}

type Dimension = number | "T";
interface LogicalShape {
  dims: readonly Dimension[];
  /** Widths along the packed channel axis, in logical order before sharding. */
  segments?: readonly { name: string; width: number }[];
  limit?: "blocks" | "indices";
}
function shape(...dims: Dimension[]): LogicalShape {
  return { dims };
}
function packedChannels(...segments: [string, number][]): LogicalShape {
  return {
    dims: ["T", segments.reduce((n, [, width]) => n + width, 0)],
    segments: segments.map(([name, width]) => ({ name, width })),
  };
}
function indexLimit(k: number, limit: LogicalShape["limit"] = "indices"): LogicalShape {
  return { dims: ["T", k], limit };
}
function expression(s: LogicalShape) {
  return (
    s.dims.map((d, i) => (s.limit && i === s.dims.length - 1 ? "≤" + d : d)).join(" × ") +
    (s.limit === "blocks" ? " 块" : "")
  );
}

/** Number of entries in one logical output before sharding and fusion.
 * KV histories and unbounded sparse lists deliberately carry no count. */
export function logicalOutput(op: Operator, tokens: number) {
  const s = op.shape;
  if (!s || !Number.isSafeInteger(tokens) || tokens <= 0) return null;
  const dims = s.dims.map((d) => (d === "T" ? tokens : d));
  if (!dims.every((n) => Number.isSafeInteger(n) && n > 0)) return null;
  const entries = dims.reduce((total, d) => total * d, 1);
  if (!Number.isSafeInteger(entries)) return null;
  const unit =
    op.kind === "router" ? "次路由" : s.limit === "blocks" ? "个块索引" : s.limit ? "个索引" : "个元素";
  return { dims, entries, upperBound: !!s.limit, unit };
}

export type OpKind =
  | "input"
  | "norm"
  | "projection"
  | "index"
  | "memory"
  | "attention"
  | "gate"
  | "add"
  | "router"
  | "expert"
  | "mlp"
  | "combine";
export interface Operator {
  id: string;
  kind: OpKind;
  name: string;
  /** The edges are activation dependencies, not kernel launch order. */
  inputs: readonly string[];
  output: string;
  shape: LogicalShape | null;
  detail: string;
  weights: readonly ParamItem[];
}
export interface LayerGraph {
  index: number;
  attention: string;
  ops: readonly Operator[];
  /** Structural row at 2 B/element, before window caps and hardware-specific packing. */
  kvBytesPerToken: number;
  stateBytesPerSeq: number;
  residualStreams: number;
  isDraft?: boolean;
  draftKind?: ResolvedCatalogLayer["draftKind"];
}

/** Operator graph of the logical text backbone or bundled draft layer, before TP or fusion. T is the number of new tokens. */
export function buildLayerGraph(spec: ModelSpec, index: number): LayerGraph {
  const resolved = resolveCatalogLayerSpec(spec, index);
  if (!resolved) throw new RangeError("层号超出模型主干与草稿层范围");
  const { layer, hidden: H, isDraft, draftKind, draftOffset } = resolved;
  const draftLabel = getCatalogDraftLabel(spec);
  const { attention: a, mlp: m } = layer;
  const hidden = shape("T", H);
  const adapterParams = draftAdapterParams(spec, resolved);
  const params = [...layerParams(layer, H), ...adapterParams];
  const grouped = a.v4 ?? a.v41;
  const streams =
    layer.residualStreams ?? layer.ihcStreams ?? grouped?.streams ?? layer.hyperConnection?.streams;
  const residualShape = streams && streams > 1 ? shape("T", streams, H) : hidden;
  const merge =
    streams && streams > 1 ? `将 ${streams} 路残差合为 ${H} 维的子层输入，保留原始各路用于写回。` : null;
  const mix = layer.attentionResidual
    ? "分块注意力残差"
    : layer.hyperConnection
      ? "门控残差混合"
      : "mHC 残差混合";
  const ops: Operator[] = [];
  function add(
    key: string,
    kind: OpKind,
    name: string,
    inputs: string[],
    output: string | LogicalShape,
    detail: string,
    ...weights: string[]
  ) {
    const id = `layers.${index}.${key}`;
    ops.push({
      id,
      kind,
      name,
      inputs,
      output: typeof output === "string" ? output : expression(output),
      shape: typeof output === "string" ? null : output,
      detail,
      weights: params.filter((w) => weights.includes(w.id)),
    });
    return id;
  }
  const input = add(
    "input",
    "input",
    isDraft
      ? draftOffset === 0
        ? `主干输出 + ${draftLabel} 拼接`
        : `L${index - 1} 草稿输出`
      : index === 0
        ? "Embedding"
        : `L${index - 1} 输出`,
    [],
    residualShape,
    isDraft
      ? draftOffset === 0
        ? draftKind === "dspark"
          ? `将主干${spec.bundledDspark?.targetLayerIds?.length ? ` L${spec.bundledDspark.targetLayerIds.join("、L")}` : ""} 隐状态经投影适配后送入独立 DSpark 投机草稿层。`
          : `将主干最后一层 L${spec.numLayers - 1} 隐状态与目标 token 嵌入经 eh_proj 投影适配后送入独立 ${draftLabel} 投机草稿层。`
        : `承接前一层草稿层 L${index - 1} 输出，继续预测下一步投机草稿 token。`
      : index === 0
        ? `词表 ${spec.vocab} 行，每个 token 查表得到 ${H} 个通道。` +
          (merge ? `进入主干时展开为 ${streams} 条残差流。` : "")
        : "承接前一层的残差流，保留这份输入供本层的注意力分支写回。",
    ...adapterParams.map((w) => w.id),
  );
  const memory =
    spec.engram?.enabled && spec.engram.layerIds.includes(index)
      ? add(
          "engram",
          "memory",
          spec.engram.kind === "ple" ? "PLE 查表与短卷积" : "Engram",
          [input],
          residualShape,
          `该层声明条件记忆表，表宽 ${spec.engram.hiddenSize}。仅标记挂接位置，不推断命中率或传输耗时。`,
          "engram_wkv",
          "engram_qk",
          "ple_key",
          "ple_value",
          "ple_conv",
        )
      : input;
  const norm = add(
    "input_layernorm",
    "norm",
    layer.hyperConnection ? "注意力入口混合" : "输入归一化",
    [memory],
    hidden,
    merge ?? "每个 token 沿隐藏通道归一化，保持张量宽度。",
    "ln1",
  );
  const attention = attentionName(a);
  let value: string;
  if (a.kind === "linear_kda") {
    const nk = a.linearNumKeyHeads ?? a.numHeads,
      nv = a.linearNumValueHeads ?? a.numHeads;
    const dk = a.linearKeyHeadDim ?? a.headDim,
      dv = a.linearValueHeadDim ?? a.headDim;
    const channels = packedChannels(["Q", nk * dk], ["K", nk * dk], ["V", nv * dv]);
    const qkv = add(
      "linear_attn.qkv",
      "projection",
      "Q · K · V",
      [norm],
      channels,
      `Q 与 K 各 ${nk} 头 × ${dk} 维，V 为 ${nv} 头 × ${dv} 维。`,
      "kda_q",
      "kda_k",
      "kda_v",
    );
    const gate = add(
      "linear_attn.gate",
      "gate",
      "递推门控",
      [norm],
      shape("T", nv * (a.linearVariant === "kda" ? 2 * dv + 1 : dv + (a.linearVariant === "gdn" ? 2 : 1))),
      a.linearVariant === "gdn"
        ? `每个 token 生成 ${nv * dv} 维输出门，以及 ${nv} 个头各自的衰减和更新系数。这里合计三路输出宽度。`
        : a.separateGate
          ? `遗忘门经 ${dv} 维中间投影，输出门从隐藏层直接投影。另有每头一个更新系数。`
          : a.linearVariant === "kda"
            ? `两路低秩门各经 ${dv} 维中间投影，分别控制遗忘和输出。另有每头一个更新系数。`
            : "生成递推门控信号，按配置估算线性投影。",
      "kda_gate",
      "kda_beta",
      "kda_f_a",
      "kda_f_b",
      "kda_g_a",
      "kda_g_b",
      "g_proj",
    );
    const conv = add(
      "linear_attn.conv",
      "memory",
      "短卷积",
      [qkv],
      channels,
      `卷积核宽 ${a.linearConvKernelDim ?? 4}，保留历史窗口供下一个 token 使用。`,
      "kda_conv",
    );
    value = add(
      "linear_attn.state",
      "attention",
      attention + " 递推",
      [conv, gate],
      shape("T", nv, dv),
      `更新每条序列的 ${nv} × ${dv} × ${dk} 递推状态并读出结果。状态容量不随上下文线性增长。`,
      "gdn_norm",
      "kda_decay",
      "kda_norm",
    );
  } else {
    const mla = a.kind === "mla" || (a.kind === "dsa" && a.kvLoraRank !== undefined);
    const dh = mla ? (a.qkNopeHeadDim ?? 128) + (a.qkRopeHeadDim ?? 64) : a.headDim;
    const dv = mla ? (a.vHeadDim ?? 128) : a.headDim;
    const qLow =
      (mla || grouped) && a.qLoraRank
        ? add(
            "self_attn.q_a",
            "projection",
            "Q 低秩投影",
            [norm],
            shape("T", a.qLoraRank),
            "压缩查询通道，再经归一化和上投影生成多头查询。",
            "q_a_proj",
            "q_a_norm",
          )
        : norm;
    const q = add(
      "self_attn.q",
      "projection",
      "Query",
      [qLow],
      shape("T", a.numHeads, dh),
      `${a.numHeads} 个查询头，每个头 ${dh} 维。` + (a.qkNorm ? "Q、K 使用逐头归一化。" : ""),
      "q",
      "q_b_proj",
      "qn",
    );
    const kv = add(
      "self_attn.kv",
      "projection",
      grouped ? "共享 K / V" : mla ? "KV 压缩" : "Key · Value",
      [norm],
      grouped
        ? shape("T", a.headDim)
        : mla
          ? packedChannels(["潜向量", a.kvLoraRank ?? 512], ["位置", a.qkRopeHeadDim ?? 64])
          : shape(2, "T", a.numKvHeads, a.headDim),
      grouped
        ? `K 与 V 共用 ${a.headDim} 维投影。位置通道包含在共享向量内。`
        : mla
          ? `共享潜向量 ${a.kvLoraRank ?? 512} 维，位置通道 ${a.qkRopeHeadDim ?? 64} 维。`
          : `${a.numKvHeads} 组 K/V，由 ${a.numHeads} 个查询头使用。`,
      "k",
      "v",
      "kv_a_proj",
      "kv_a_norm",
      "kn",
    );
    const localOnly =
      a.v4?.ratio === 0 ||
      (a.isKvSource === false && a.kvSourceLayer === undefined) ||
      (a.kind === "mla" && !!a.slidingWindow);
    const sourceIndex = a.reusedIndexFrom ?? a.v41?.indexLayer;
    const reuseIndex = sourceIndex !== undefined && sourceIndex !== index;
    const sharedKvSource = a.kvSharedFrom ?? (a.isKvSource === false ? a.kvSourceLayer : undefined);
    const cache = add(
      "self_attn.cache",
      "memory",
      localOnly ? "滑窗 KV" : sharedKvSource !== undefined ? "跨层 KV" : "KV Cache",
      [kv],
      localOnly
        ? `最近 ${a.slidingWindow} 个位置`
        : sharedKvSource !== undefined
          ? `来源 L${sharedKvSource}`
          : "历史 + 当前",
      localOnly
        ? `本层只维护最近 ${a.slidingWindow} 个位置的滑动窗口，达到上限后不再增长。`
        : a.kvSharedFrom !== undefined
          ? `直接复用 L${a.kvSharedFrom} 的潜向量 KV 缓存，本层省略 kv_a 压缩投影。`
          : a.isKvSource === false
            ? `复用 L${a.kvSourceLayer} 的全局缓存，每层仍维护 ${a.slidingWindow} 个位置的局部滑窗。`
            : a.v4
              ? `按 ${a.v4.ratio}:1 压缩本层长历史，保留最近 ${a.slidingWindow} 个位置的完整滑窗。`
              : a.v41
                ? `本层按 ${a.kvCompressRatio}:1 写入全局 KV，同时保留局部滑窗。`
                : "缓存保留给后续 token 读取。实际每个 Rank 的分片和精度由部署方案决定。",
      "compressor",
      "compressor_gate",
      "compressor_norm",
      "compressor_ape",
    );
    const indices = a.msa
      ? [
          add(
            "self_attn.index",
            "index",
            "MSA 块索引",
            [norm, cache],
            indexLimit(a.msa.topK, "blocks"),
            `每块 ${a.msa.block} 个位置，${a.msa.heads} 个索引头用独立的索引 K 筛选历史块，完整主 KV 仍然驻留。`,
            "msa_q",
            "msa_k",
            "msa_norm",
          ),
        ]
      : a.qsa
        ? [
            add(
              "self_attn.index",
              "index",
              "QSA 稀疏索引",
              [norm, cache],
              indexLimit(a.qsa.budget),
              `${a.qsa.heads} 个索引头按 ${a.qsa.ratio}:1 压缩索引 K，主 K/V 保持完整。`,
              "qsa",
              "qsa_norm",
            ),
          ]
        : a.kind === "dsa" && !localOnly && (!a.v4 || a.v4.ratio === 4)
          ? [
              add(
                "self_attn.index",
                "index",
                reuseIndex ? "复用索引" : a.v41 && !a.isKvSource ? "重新索引" : "稀疏索引",
                reuseIndex ? [cache] : [qLow, cache],
                a.sparseTopK
                  ? (a.indexKpool ?? 1) > 1
                    ? indexLimit(Math.ceil(a.sparseTopK / (a.indexKpool ?? 1)), "blocks")
                    : indexLimit(a.sparseTopK)
                  : "T × ≤K",
                reuseIndex
                  ? `沿用 L${sourceIndex} 筛选的历史位置，不重复执行索引投影。`
                  : (a.indexKpool ?? 1) > 1
                    ? `${a.indexNumHeads ?? 64} 个索引头，每头 ${a.indexHeadDim ?? 128} 维；按 ${a.indexKpool}:1 池化压缩索引键，筛出 ≤${Math.ceil((a.sparseTopK ?? 2048) / (a.indexKpool ?? 1))} 个完整池（展开至 ≤${a.sparseTopK ?? 2048} 个历史位置，未满 ${a.indexKpool} 词的尾块免打分直选）。`
                    : `${a.indexNumHeads ?? 64} 个索引头，每头 ${a.indexHeadDim ?? 128} 维，筛选候选位置。`,
                "dsa_indexer",
                "index_weight",
                "index_compressor",
                "index_compressor_gate",
                "index_compressor_norm",
                "index_compressor_ape",
                "index_k",
                "index_norm",
                "index_q_norm",
                "index_ssmax",
                "index_pool_gate",
                "index_pool_ape",
              ),
            ]
          : [];
    value = add(
      "self_attn.attend",
      "attention",
      attention + " 注意力",
      [q, cache, ...indices],
      shape("T", a.numHeads, dv),
      "查询可见的历史位置，按注意力权重汇聚 Value。表示数学依赖，不展开融合实现。",
      "kv_b_proj",
      "sink",
      "ssmax_scaling",
    );
    if (a.outputGate || a.separateGate)
      value = add(
        "self_attn.gate",
        "gate",
        "输出门控",
        [norm, value],
        shape("T", a.numHeads * dv),
        a.separateGate
          ? "单独投影门值，逐通道调制注意力输出。"
          : "从 Q 投影的另一半通道获取门值，经 sigmoid 逐通道调制注意力结果。",
        "output_gate",
        "g_proj",
      );
  }
  const out = add(
    "attn.o_proj",
    "projection",
    grouped ? "分组输出投影" : "输出投影",
    [value],
    hidden,
    grouped
      ? `将注意力头分成 ${grouped.groups} 组，每组先投影到 ${grouped.outputRank} 维，再合并回隐藏通道。`
      : "将每个头的结果拼回隐藏通道。",
    "o",
    "o_a",
    "o_b",
    "kda_o",
    "post_proj_norm",
  );
  const residual = add(
    "residual.attn",
    "add",
    streams || layer.attentionResidual ? mix : "残差相加",
    [memory, out],
    residualShape,
    layer.attentionResidual
      ? `每 ${layer.attentionResidual.blockSize} 层形成一个残差块，按注意力权重融合前面各块。`
      : streams
        ? `将注意力输出写回 ${streams} 条残差流，与保留的各路输入混合。`
        : "注意力输出逐通道加回层输入。",
    "hc_attn",
  );
  const post = add(
    "post_attention_layernorm",
    "norm",
    layer.hyperConnection ? "前馈入口混合" : "前馈归一化",
    [residual],
    hidden,
    merge ?? "保留残差流，归一化后的副本进入前馈网络。",
    "ln2",
  );
  let ffn: string;
  if (m.kind === "dense") {
    const up = add(
      "mlp.up",
      "projection",
      "Gate · Up",
      [post],
      shape(2, "T", m.intermediate),
      "两路线性投影扩展中间通道。",
      "gate",
      "up",
    );
    const gate = add(
      "mlp.act",
      "gate",
      m.act + " × Up",
      [up],
      shape("T", m.intermediate),
      "激活门分支并与上投影分支逐元素相乘。",
    );
    ffn = add("mlp.down", "mlp", "Down 投影", [gate], hidden, "压回模型隐藏宽度。", "down", "post_mlp_norm");
  } else {
    const router = add(
      "mlp.router",
      "router",
      a.v4?.hashVocab ? "词表哈希路由" : `Top ${m.topK} 路由`,
      [post],
      shape("T", m.topK),
      a.v4?.hashVocab
        ? `用 token ID 查表选出 ${m.topK} 个专家，映射表有 ${a.v4.hashVocab} 行。`
        : `每个 token 从 ${m.numExperts} 个路由专家中选出 ${m.topK} 个。仅展示结构，实际命中取决于输入和权重。`,
      "router",
      "gate_bias",
    );
    const expertInput = m.routedHidden
      ? add(
          "mlp.routed_down",
          "projection",
          "专家输入投影",
          [post],
          shape("T", m.routedHidden),
          "仅路由专家使用压缩后的隐藏通道。",
          "routed_down",
        )
      : post;
    const experts = add(
      "mlp.experts",
      "expert",
      `${m.numExperts} 个专家`,
      [expertInput, router],
      shape("T", m.topK, m.routedHidden ?? H),
      `每位专家有独立的 Gate、Up、Down 投影，中间宽度 ${m.moeIntermediate}。`,
      "experts_active",
      "experts_idle",
    );
    const routed = m.routedHidden
      ? add(
          "mlp.routed_up",
          "projection",
          "专家输出投影",
          [experts, router],
          hidden,
          "按路由权重汇合后归一化，再投影回完整的隐藏宽度。",
          "routed_norm",
          "routed_up",
        )
      : experts;
    const shared = m.numSharedExperts
      ? [
          add(
            "mlp.shared",
            "mlp",
            `共享专家 × ${m.numSharedExperts}`,
            [post],
            hidden,
            `共享分支中间宽度 ${m.sharedIntermediate}，所有 token 经过此分支。`,
            "shared",
            "shared_gate",
          ),
        ]
      : [];
    ffn = add(
      "mlp.combine",
      "combine",
      "专家汇合",
      m.routedHidden ? [routed, ...shared] : [experts, router, ...shared],
      hidden,
      (m.routedHidden ? "恢复路由分支宽度" : "按路由权重合并专家输出") +
        (shared.length ? "，加上共享分支。" : "。"),
      "post_mlp_norm",
    );
  }
  const totalInspectableLayers = spec.numLayers + getCatalogDraftLayerCount(spec);
  add(
    "output",
    "add",
    isDraft ? "草稿层输出" : "层输出",
    [residual, ffn],
    residualShape,
    (streams || layer.attentionResidual ? mix : "残差相加") +
      (isDraft
        ? index + 1 < totalInspectableLayers
          ? `后，送入下一草稿层 L${index + 1}。`
          : "后，经草稿归一化接入共享 LM Head 输出投机候选 token。"
        : index === spec.numLayers - 1
          ? merge
            ? "后，多路残差归并，最终输出接到词表投影。"
            : "后，主干经最终归一化接到词表投影。"
          : `，交给 L${index + 1}。`),
    "hc_ffn",
  );
  return {
    index,
    attention,
    ops,
    kvBytesPerToken: kvBytesPerTokenLayer(a, 2),
    residualStreams: streams ?? 1,
    stateBytesPerSeq: linearStateBytesPerSeqLayer(a).totalBytes,
    ...(isDraft ? { isDraft: true, draftKind } : {}),
  };
}
