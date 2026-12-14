import { isDeepStrictEqual } from "node:util";
import type { SlimEvidence } from "../../src/sim/modelspec/slimRecipe";
import type { ModelSpec } from "../../src/sim/modelspec/types";
import type { inspectSlimHeaders, TensorMeta } from "./safetensors";

type Headers = Awaited<ReturnType<typeof inspectSlimHeaders>>;
const keyForExpert =
  /(?:^|\.)layers\.(\d+)\.(?:mlp|ffn|block_sparse_moe)\.experts\.(\d+)\.(gate_proj|up_proj|down_proj|w1|w2|w3)\.weight$/;
const bytes = (t: TensorMeta) => t.data_offsets[1] - t.data_offsets[0];

/** Verify every primary expert, including packing along N (not K). Also
 * require an inventory of all non-expert weight keys. No weight contents
 * or equivalence between duplicate entries can be inferred from headers. */
export function verifySlimHeaders(
  spec: ModelSpec,
  desc: Record<string, unknown>,
  scan: Headers,
): SlimEvidence {
  const { tensors, conflicts, indexBytes, files, indexSha256 } = scan;
  if (!indexSha256 || !Number.isSafeInteger(indexBytes) || !indexBytes || indexBytes < 1)
    throw Error("权重索引缺少声明长度或摘要");
  const seen = spec.layers.map((l) => (l.mlp.kind === "moe" ? new Uint8Array(l.mlp.numExperts) : undefined));
  let tensorBytes = 0,
    weights = 0,
    rotation = 0,
    tables = 0;
  for (const key of Object.keys(desc)) {
    const draftHead = /(?:^|\.)layers\.(\d+)\.shared_head\.head\.weight$/.exec(key);
    if (!draftHead) continue;
    const index = Number(draftHead[1]);
    const t = tensors.get(key);
    if (
      index < spec.numLayers ||
      index >= spec.numLayers + spec.numMtpLayers ||
      !t ||
      !isDeepStrictEqual(t.shape, [spec.vocab, spec.hidden])
    )
      throw Error("草稿词表头与模型层号或形状不符 " + key);
  }
  for (const [key, t] of tensors) {
    tensorBytes += bytes(t);
    const table = /(?:^|\.)engram\.embed\.(?:weight|scale)$/.test(key);
    if (table) tables += bytes(t);
    if (!key.endsWith(".weight")) continue;
    weights++;
    if (key === "rot.weight") {
      if (
        desc.is_rot_used !== true ||
        t.dtype !== "BF16" ||
        !isDeepStrictEqual(t.shape, [spec.hidden, spec.hidden])
      )
        throw Error("旋转矩阵与模块描述不符");
      rotation += bytes(t);
      continue;
    }
    const tag = desc[key] ?? desc[key.slice(0, -6) + "quant_type"];
    if (typeof tag !== "string") throw Error("未声明的权重 " + key);
    if (/^(?:W4A8|W8A8|INT8_SYM)/.test(tag) && t.dtype !== "I8")
      throw Error("整型打包与描述不符 " + key + " " + t.dtype);
    if (tag === "FLOAT" && !["F32", "BF16", "F16"].includes(t.dtype))
      throw Error("浮点格式不一致 " + key + " " + t.dtype);
    if (key.startsWith("mtp.")) continue;
    const match = keyForExpert.exec(key);
    if (!match || Number(match[1]) >= spec.numLayers) continue;
    const layer = Number(match[1]),
      id = Number(match[2]);
    const mlp = spec.layers[layer]?.mlp,
      rows = seen[layer];
    if (!mlp || mlp.kind !== "moe" || !rows || id >= rows.length) throw Error("无效的专家编号 " + key);
    const projection = match[3]!;
    const down = projection === "down_proj" || projection === "w2";
    const bit = down ? 4 : projection === "gate_proj" || projection === "w1" ? 1 : 2;
    const h = mlp.routedHidden ?? spec.hidden,
      i = mlp.moeIntermediate;
    const out = (down ? h : i) / (tag.startsWith("W4A8") ? 2 : 1);
    if (
      (rows[id]! & bit) !== 0 ||
      t.shape.length !== 2 ||
      t.shape[0] !== out ||
      t.shape[1] !== (down ? i : h)
    )
      throw Error("路由专家的投影重复或维度不符 " + key + " " + t.shape.join("×"));
    rows[id] = rows[id]! | bit;
  }
  for (let i = 0; i < seen.length; i++)
    if (seen[i]?.some((bits) => bits !== 7)) throw Error("缺少路由专家投影 L" + i);
  for (const key in desc)
    if (key.endsWith(".weight") && !tensors.has(key)) throw Error("权重未收录于索引 " + key);
  const duplicateKeys = conflicts
    .map(({ key, shadow }) => {
      const owner = tensors.get(key);
      if (!owner || owner.dtype !== shadow.dtype || !isDeepStrictEqual(owner.shape, shadow.shape))
        throw Error("同名张量布局不一致 " + key);
      return key;
    })
    .sort();
  const delta = tensorBytes - indexBytes;
  const extra =
    delta === 0
      ? undefined
      : delta === rotation
        ? { kind: "rot" as const, bytes: rotation }
        : delta === tables
          ? { kind: "engram" as const, bytes: tables }
          : null;
  if (!Number.isSafeInteger(tensorBytes) || extra === null)
    throw Error("文件头和索引字节差额未解释 " + delta);
  return {
    headerSha256: scan.sha256,
    indexSha256,
    files,
    tensors: tensors.size,
    weights,
    tensorBytes,
    indexBytes,
    ...(extra ? { extra } : {}),
    ...(duplicateKeys.length ? { duplicateKeys } : {}),
  };
}
