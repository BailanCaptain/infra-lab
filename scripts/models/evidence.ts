import { isDeepStrictEqual } from "node:util";
import { analyzeParams } from "../../src/sim/modelspec/analyze";
import { draftParameters } from "../../src/sim/modelspec/draftWeights";
import { parseHfConfig } from "../../src/sim/modelspec/parseHfConfig";
import { engramParameters } from "../../src/sim/modelspec/types";
import type { Raw, Snapshot } from "./registry";
import type { scanHeaders } from "./safetensors";

type Scan = Awaited<ReturnType<typeof scanHeaders>>;
type Bucket = "text" | "draft" | "scale" | "vision" | "buffer" | "alias";
const scope = (k: string) => k.replace(/^(?:model\.)?(?:language_model\.(?:model\.)?)?/, "");
function classify(key: string, l: number | null, depth: number, tied: boolean): Bucket {
  if (
    /^(?:visual|vision|vision_tower|vision_encoder|vision_language_adapter|vit|merger|mm_projector|multi_modal_projector|patch_merge_mlp|patch_merger|pre_mm_projector_norm|aligner)(?:\.|$)|^image_(?:start|end|newline)$/.test(
      key,
    )
  )
    return "vision";
  if (/\.(?:scale|weight_scale_inv|weight_scale|qscale_weight)$/.test(key)) return "scale";
  if (/\.weight_shape$|\.self_attn\.rotary_emb\.inv_freq$/.test(key)) return "buffer";
  if (
    /\.tid2eid$|\.engram_layer\.lookup_table$|\.ple_embedding\.(?:layer_multipliers|ngram_heads_offsets|ngram_heads_vocab_sizes)$/.test(
      key,
    )
  )
    return "buffer";
  if (tied && key === "lm_head.weight") return "alias";
  if (l !== null && l >= depth) {
    if (/\.(?:embed_tokens|shared_head\.head)\.weight$/.test(key)) return "alias";
    return "draft";
  }
  return /^(?:mtp|mtp_dspark|dspark|dfly_layers)\./.test(key) ? "draft" : "text";
}

/** Derive independent reference counts from actual tensor shapes. Do not
 * consult parseHfConfig, analyzeParams or the calculator until comparison.
 * The alias bucket holds separately stored copies of runtime-shared tensors.
 * Never compare metadata.total_size to runtime memory. Some indexes use the
 * unquantized element width even for mixed FP8 and BF16 checkpoints.
 */
export function summarizeHeaders(pin: Snapshot, scan: Scan) {
  const { tensors, files, totalFiles, indexBytes, sha256 } = scan;
  if (files !== totalFiles || !files || !tensors.size) throw Error("需要完整分片才能校验");
  const cfg = (pin.raw.text_config ?? pin.raw) as Raw;
  const depth = Number(cfg.num_hidden_layers);
  if (!Number.isInteger(depth) || depth < 1 || depth > 512) throw Error("无效主干层数");
  const quant = (pin.raw.quantization_config ?? cfg.quantization_config) as Raw | undefined;
  const groups = Object.values((quant?.config_groups ?? {}) as Record<string, { weights?: Raw }>);
  const scheme = groups.length === 1 ? groups[0]?.weights : undefined;
  const compressed =
    quant?.quant_method === "compressed-tensors" &&
    scheme?.num_bits === 4 &&
    scheme.group_size === 32 &&
    scheme.strategy === "group";
  const int4 = compressed && quant?.format === "pack-quantized" && scheme?.type === "int";
  const mx4 = compressed && quant?.format === "mxfp4-pack-quantized" && scheme?.type === "float";
  const nv4 =
    pin.raw.model_type === "minimax_m3_vl" &&
    quant?.quant_method === "mxfp8" &&
    quant.moe_quant_algo === "NVFP4" &&
    quant.group_size === 16 &&
    quant.moe_quant_format === "nvfp4-pack-quantized";
  const fp4 = (cfg.expert_dtype ?? quant?.expert_dtype) === "fp4";
  const tied = (cfg.tie_word_embeddings ?? pin.raw.tie_word_embeddings) === true;
  const counts = { text: 0, draft: 0, scale: 0, vision: 0, buffer: 0, alias: 0 };
  const bytes = { text: 0, draft: 0, scale: 0, vision: 0, buffer: 0, alias: 0 };
  const byDtype = new Map<string, number>();
  const layerCounts = Array<number>(depth).fill(0);
  let payload = 0,
    table = 0,
    tableBytes = 0,
    fp4Elements = 0;
  let int4Elements = 0;
  let embed: number[] | undefined, head: number[] | undefined;
  for (const [name, t] of tensors) {
    const key = scope(name);
    if (key === "embed_tokens.weight") embed = t.shape;
    if (key === "lm_head.weight") head = t.shape;
    const match = /^layers\.(\d+)\./.exec(key);
    const l = match ? Number(match[1]) : null;
    const globalScale = /\.(?:input|weight)_global_scale$/.test(key);
    if (
      globalScale &&
      (!nv4 ||
        t.shape.length ||
        t.dtype !== "F32" ||
        !tensors.has(name.replace(/(?:input|weight)_global_scale$/, "weight_packed")))
    )
      throw Error("无对应权重的 NVFP4 全局 scale " + key);
    const bucket = globalScale ? "scale" : classify(key, l, depth, tied);
    let size = t.data_offsets[1] - t.data_offsets[0];
    let n = t.shape.reduce((a, b) => a * b, 1);
    // vllm-ascend@4fdaeb39 ops/kimi_kda.py loads local_num_heads
    // from the flattened A_log. The published 96-head files store 128 floats.
    if (
      (pin.raw.model_type === "kimi_k3" || pin.raw.model_type === "kimi_k31") &&
      key.endsWith(".self_attn.A_log")
    ) {
      const linear = cfg.linear_attn_config as Raw;
      const heads = Number(linear.num_heads);
      if (
        t.dtype !== "F32" ||
        t.shape.length !== 1 ||
        l === null ||
        !Array.isArray(linear.kda_layers) ||
        !linear.kda_layers.includes(l + 1) ||
        !Number.isSafeInteger(heads) ||
        heads < 1 ||
        (n !== heads && !(heads === 96 && n === 128)) ||
        size !== 4 * n
      )
        throw Error("KDA 衰减参数与注意力头数不一致 " + key);
      counts.buffer += n - heads;
      bytes.buffer += 4 * (n - heads);
      n = heads;
      size = 4 * heads;
    }
    if (key.endsWith(".weight_shape")) {
      if (
        !int4 ||
        t.dtype !== "I32" ||
        t.shape.length !== 1 ||
        t.shape[0] !== 2 ||
        !tensors.has(name.slice(0, -5) + "packed")
      )
        throw Error("未知的打包形状标记 " + key);
    }
    const packed = key.endsWith(".weight_packed");
    if (packed) {
      const base = name.slice(0, -6);
      const scale = tensors.get(base + "scale");
      const packing = int4 && t.dtype === "I32" ? 8 : (mx4 || nv4) && t.dtype === "U8" ? 2 : 0;
      if (
        !packing ||
        !/^layers\.\d+\.(?:block_sparse_moe|mlp)\.experts\.\d+\.(?:w[123]|(?:up|gate|down)_proj)\.weight_packed$/.test(
          key,
        ) ||
        t.shape.length !== 2 ||
        scale?.shape.length !== 2 ||
        scale.shape[0] !== t.shape[0] ||
        scale.shape[1]! * (nv4 ? 16 : 32) !== t.shape[1]! * packing ||
        (int4
          ? !tensors.has(base + "shape") || scale.dtype !== "BF16"
          : nv4
            ? scale.dtype !== "F8_E4M3" ||
              !tensors.has(base + "global_scale") ||
              !tensors.has(name.replace(/weight_packed$/, "input_global_scale"))
            : scale.dtype !== "U8")
      )
        throw Error("打包专家与分组精度或 scale 形状不一致 " + key);
      n *= packing;
      if (int4) int4Elements += n;
      else fp4Elements += n;
    }
    if (fp4 && t.dtype === "I8" && /\.experts\.\d+\.w[123]\.weight$/.test(key)) {
      // Two logical FP4 values per signed byte in the routed expert projections.
      n *= 2;
      fp4Elements += n;
    }
    if (
      bucket === "text" &&
      /^[IU]\d+$/.test(t.dtype) &&
      !packed &&
      !(t.dtype === "I8" && fp4 && /\.experts\.\d+\.w[123]\.weight$/.test(key))
    )
      throw Error("未知整数张量 " + key);
    counts[bucket] += n;
    bytes[bucket] += size;
    const stored = t.data_offsets[1] - t.data_offsets[0];
    payload += stored;
    byDtype.set(t.dtype, (byDtype.get(t.dtype) ?? 0) + stored);
    if (bucket === "text" && l !== null) {
      layerCounts[l] = layerCounts[l]! + n;
      if (
        /\.(?:engram\.embed|engram_layer\.multi_head_embedding\.embedding|ple_embedding\.ngram_embedding\.shard_\d+)\.weight$/.test(
          key,
        )
      ) {
        table += n;
        tableBytes += size;
      }
    }
  }
  if (tied && head && (!embed || !isDeepStrictEqual(head, embed))) throw Error("共享输出头与嵌入形状不一致");
  if (
    layerCounts.some((n) => n <= 0) ||
    !Number.isSafeInteger(payload) ||
    !Object.values(counts).every(Number.isSafeInteger)
  )
    throw Error("主干层缺失或总数溢出");
  return {
    id: pin.id,
    repo: pin.repo,
    revision: pin.revision,
    configSha256: pin.sha256,
    headerSha256: sha256,
    files,
    tensors: tensors.size,
    indexBytes: indexBytes ?? null,
    payloadBytes: payload,
    dtypeBytes: Object.fromEntries([...byDtype].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    counts,
    bytes,
    table,
    tableBytes,
    fp4Elements,
    ...(int4Elements ? { int4Elements } : {}),
    layerCounts,
  };
}
export type HeaderEvidence = ReturnType<typeof summarizeHeaders>;

export function checkEvidence(pin: Snapshot, row: HeaderEvidence) {
  if (
    row.id !== pin.id ||
    row.repo !== pin.repo ||
    row.revision !== pin.revision ||
    row.configSha256 !== pin.sha256
  )
    throw Error("分片证据版本与配置不一致");
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  if (
    !/^[0-9a-f]{64}$/.test(row.headerSha256) ||
    row.files < 1 ||
    row.tensors < 1 ||
    row.payloadBytes < 1 ||
    ![
      row.files,
      row.tensors,
      row.payloadBytes,
      row.table,
      row.tableBytes,
      row.fp4Elements,
      row.int4Elements ?? 0,
      ...row.layerCounts,
      ...Object.values(row.counts),
      ...Object.values(row.bytes),
      ...Object.values(row.dtypeBytes),
    ].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    sum(Object.values(row.bytes)) !== row.payloadBytes ||
    sum(Object.values(row.dtypeBytes)) !== row.payloadBytes ||
    row.table > row.counts.text ||
    row.tableBytes > row.bytes.text ||
    sum(row.layerCounts) > row.counts.text
  )
    throw Error("分片证据字段或字节校验失败");
  const spec = parseHfConfig(pin.raw);
  const current = analyzeParams(spec);
  if (row.layerCounts.length !== spec.numLayers) throw Error("文本层数不匹配");
  const tables = spec.engram?.enabled ? spec.engram : undefined;
  if (row.table !== (tables ? engramParameters(tables) : 0)) throw Error("条件嵌入表参数不匹配");
  for (const layer of current.perLayer) {
    const n = layer.total + (tables ? engramParameters(tables, new Set([layer.index])) : 0);
    if (n !== row.layerCounts[layer.index])
      throw Error(`L${layer.index} 参数不匹配 · 结构 ${n}，权重 ${row.layerCounts[layer.index]}`);
  }
  if (current.total !== row.counts.text)
    throw Error(`文本总参数不匹配 · 结构 ${current.total}，权重 ${row.counts.text}`);
  const draft = draftParameters(spec);
  if (draft !== row.counts.draft) throw Error(`草稿参数不匹配 · 结构 ${draft}，权重 ${row.counts.draft}`);
}

export function verifyLedger(pins: Snapshot[], rows: HeaderEvidence[]) {
  const seen = new Set<string>();
  for (const row of rows) {
    const pin = pins.find((s) => s.id === row.id);
    if (!pin || seen.has(row.id)) throw Error("缺失或重复的证据 ID " + row.id);
    try {
      checkEvidence(pin, row);
    } catch (e) {
      throw Error(row.id + " · " + String(e));
    }
    seen.add(row.id);
  }
  return pins.filter((s) => !seen.has(s.id)).map((s) => s.id);
}
