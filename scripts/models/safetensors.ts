import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { boundedJson } from "./hub";
import { COMMIT, type Pin, repoName } from "./registry";

export type Source = Pick<Pin, "repo" | "revision"> & {
  /** ModelScope ModelSlim exports use a different manifest and separate cache. */
  layout?: "modelscope-modelslim" | "modelscope-dynamic";
  /** Optional override for checkpoints using consolidated.safetensors.index.json. */
  indexFile?: string | undefined;
};
export type TensorMeta = { dtype: string; shape: number[]; data_offsets: [number, number] };
export type Header = Record<string, TensorMeta>;
export type WeightIndex = { weight_map: Record<string, string>; metadata?: { total_size?: number } };
export const maxHeader = 8 * 1024 * 1024;
// Kimi-K3's published index is ~57 MiB. Only JSON manifests get this budget.
const maxIndex = 64 * 1024 * 1024;
const SHARD = /^[a-zA-Z0-9][a-zA-Z0-9_-]*(?:\.safetensors-\d+-of-\d+)?\.safetensors$/;
const widths: Record<string, number> = {
  BOOL: 1,
  U8: 1,
  I8: 1,
  I16: 2,
  U16: 2,
  I32: 4,
  U32: 4,
  I64: 8,
  U64: 8,
  BF16: 2,
  F16: 2,
  F32: 4,
  F64: 8,
  F8_E4M3: 1,
  F8_E5M2: 1,
  F8_E8M0: 1,
};
function indexName(s: Source) {
  if (s.layout === "modelscope-dynamic") return "quant_model_weight_w8a8_dynamic.safetensors.index.json";
  if (s.layout === "modelscope-modelslim") return "quant_model_weights.safetensors.index.json";
  if (s.indexFile && /^[a-zA-Z0-9._-]+\.safetensors\.index\.json$/.test(s.indexFile)) return s.indexFile;
  return "model.safetensors.index.json";
}
function cachePrefix(s: Source) {
  return s.layout ? "modelscope-slim" : "hf";
}
function urlFor(s: Source, file: string) {
  repoName(s.repo);
  if (!COMMIT.test(s.revision) || !(SHARD.test(file) || file === indexName(s)))
    throw new Error("无效分片或版本");
  const host = s.layout ? "modelscope.cn/models" : "huggingface.co";
  return `https://${host}/${s.repo}/resolve/${s.revision}/${file}`;
}
export function validateHeader(data: unknown): Header {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("无效文件头");
  const tensors = Object.create(null) as Header;
  for (const [key, t] of Object.entries(data) as [string, TensorMeta][]) {
    if (key === "__metadata__") continue;
    if (
      !t ||
      typeof t.dtype !== "string" ||
      !Object.hasOwn(widths, t.dtype) ||
      !Array.isArray(t.shape) ||
      t.shape.length > 12 ||
      !t.shape.every((n) => Number.isSafeInteger(n) && n >= 0) ||
      !Array.isArray(t.data_offsets) ||
      t.data_offsets.length !== 2 ||
      !t.data_offsets.every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      throw new Error("无法解释张量 " + key);
    const expected = t.shape.reduce((n, v) => n * v, widths[t.dtype]!);
    if (!Number.isSafeInteger(expected) || t.data_offsets[1] - t.data_offsets[0] !== expected)
      throw new Error("张量字节与形状不符 " + key);
    tensors[key] = t;
  }
  const offsets = Object.values(tensors)
    .map((t) => t.data_offsets)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (!offsets.length || offsets.some(([start], i) => start !== (i ? offsets[i - 1]![1] : 0)))
    throw new Error("分片内的张量不连续或重叠");
  return tensors;
}
async function range(url: string, n: number, request: typeof fetch, start = 0) {
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    !Number.isSafeInteger(n) ||
    n < 1 ||
    !Number.isSafeInteger(start + n)
  )
    throw Error("无效分片范围");
  const span = `${start}-${start + n - 1}`;
  const r = await request(url, {
    headers: { Range: "bytes=" + span, "Accept-Encoding": "identity" },
    credentials: "omit",
    signal: AbortSignal.timeout(30000),
  });
  const contentRange = r.headers.get("content-range");
  if (
    !r.body ||
    r.status !== 206 ||
    !contentRange ||
    !/^bytes \d+-\d+\/\d+$/.test(contentRange) ||
    !contentRange.startsWith("bytes " + span + "/") ||
    !Number.isSafeInteger(Number(contentRange.split("/")[1])) ||
    Number(contentRange.split("/")[1]) < start + n ||
    Number(r.headers.get("content-length")) !== n
  ) {
    await r.body?.cancel();
    throw new Error("服务器未按指定范围返回元数据，取消读取 · " + r.status);
  }
  const result = Buffer.alloc(n);
  const reader = r.body.getReader();
  let offset = 0;
  try {
    while (offset < n) {
      const { done, value } = await reader.read();
      if (done || value.byteLength > n - offset) throw new Error("文件头响应长度不符");
      result.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    await reader.cancel();
  }
  return { bytes: result, fileSize: Number(contentRange.split("/")[1]) };
}
export async function fetchHeader(s: Source, file: string, request: typeof fetch = fetch) {
  const url = urlFor(s, file);
  const first = await range(url, 8, request);
  const n = Number(first.bytes.readBigUInt64LE());
  if (!Number.isSafeInteger(n) || n < 2 || n > maxHeader) throw new Error("文件头长度超出限制");
  const second = await range(url, n + 8, request);
  if (!first.bytes.equals(second.bytes.subarray(0, 8)) || first.fileSize !== second.fileSize)
    throw new Error("两次读取的文件不一致");
  const json = second.bytes.subarray(8).toString("utf8");
  const header = validateHeader(JSON.parse(json));
  const end = Object.values(header).reduce((size, t) => Math.max(size, t.data_offsets[1]), 0);
  if (second.fileSize !== n + 8 + end) throw new Error("文件头声明的张量范围与分片大小不符");
  return { json, header, fileSize: second.fileSize };
}
async function retry<T>(request: () => Promise<T>) {
  for (let i = 0; ; i++) {
    try {
      return await request();
    } catch (e) {
      if (i >= 2 || !/fetch failed|timeout|timed out|429|50[0-4]|aborted/i.test(String(e))) throw e;
      await wait(String(e).includes("429") ? 65000 : 1500 * (i + 1));
    }
  }
}
export async function loadIndex(s: Source, cache: string, offline = false) {
  const url = urlFor(s, indexName(s));
  const dir = join(cache, cachePrefix(s) + "-index");
  const path = join(dir, repoName(s.repo) + "-" + s.revision + ".json");
  let index: WeightIndex;
  if (existsSync(path)) index = JSON.parse(readFileSync(path, "utf8"));
  else {
    if (offline) throw new Error("缺少离线索引 " + path);
    index = await retry(async () => {
      const r = await fetch(url, { signal: AbortSignal.timeout(60000), credentials: "omit" });
      if (r.status === 404 && !s.layout) {
        await r.body?.cancel();
        return { weight_map: {} };
      }
      // Kimi-K3 ModelSlim manifests contain over one million entries (~124 MiB).
      return (await boundedJson(r, s.layout ? 2 * maxIndex : maxIndex)) as WeightIndex;
    });
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, JSON.stringify(index));
  }
  if (
    !index.weight_map ||
    Array.isArray(index.weight_map) ||
    typeof index.weight_map !== "object" ||
    Object.values(index.weight_map).some((f) => typeof f !== "string" || !SHARD.test(f))
  )
    throw new Error("无效分片清单");
  return index;
}
export async function scanHeaders(
  s: Source,
  cache: string,
  offline = false,
  filter?: (key: string) => boolean,
) {
  return scan(s, cache, offline, filter);
}

export interface HeaderConflict {
  key: string;
  file: string;
  owner: string;
  shadow: TensorMeta;
}
/** A few exports retain duplicate Engram projections in the numbered
 * shards. Inventory them even when the index selects a later replacement.
 * This path never certifies duplicates or changes the normal strict scan. */
export async function inspectSlimHeaders(s: Source, cache: string, offline = false) {
  if (!s.layout) throw Error("缺少 ModelScope 权重布局");
  const conflicts: HeaderConflict[] = [];
  const report = await scan(s, cache, offline, undefined, conflicts);
  return { ...report, conflicts };
}
async function scan(
  s: Source,
  cache: string,
  offline: boolean,
  filter?: (key: string) => boolean,
  conflicts?: HeaderConflict[],
) {
  const index = await loadIndex(s, cache, offline);
  const dir = join(cache, cachePrefix(s) + "-headers", repoName(s.repo) + "-" + s.revision);
  const allFiles = [...new Set(Object.values(index.weight_map))].sort();
  const single = allFiles.length === 0;
  if (single && s.layout) throw Error("ModelSlim 分片清单为空");
  if (single) allFiles.push("model.safetensors");
  const needed =
    filter && !single
      ? new Set(
          Object.entries(index.weight_map)
            .filter(([key]) => filter(key))
            .map(([, f]) => f),
        )
      : null;
  const files = needed ? allFiles.filter((f) => needed.has(f)) : allFiles;
  if (files.length === 0) throw new Error("未匹配到目标分片");
  const tensors = new Map<string, TensorMeta>();
  const digest = createHash("sha256");
  mkdirSync(dir, { recursive: true });
  const read = async (f: string) => {
    const path = join(dir, f + ".json");
    if (existsSync(path)) {
      const json = readFileSync(path, "utf8");
      return { json, header: validateHeader(JSON.parse(json)) };
    }
    if (offline) throw new Error("缺少文件头 " + path);
    const value = await retry(() => fetchHeader(s, f));
    writeFileSync(path, value.json);
    return value;
  };
  for (let i = 0; i < files.length; i += 2) {
    const batch = files.slice(i, i + 2);
    const headers = await Promise.all(batch.map(read));
    for (const [j, { header, json }] of headers.entries()) {
      const file = batch[j]!;
      digest.update(file).update("\0").update(json).update("\0");
      for (const [key, t] of Object.entries(header)) {
        const owner = index.weight_map[key];
        if (conflicts && owner && owner !== file) {
          conflicts.push({ key, file, owner, shadow: t });
          continue;
        }
        if (tensors.has(key) || (!single && owner !== file)) throw new Error("分片与索引不匹配 " + key);
        tensors.set(key, t);
      }
    }
  }
  if (
    !single &&
    tensors.size !== Object.values(index.weight_map).filter((f) => !needed || needed.has(f)).length
  )
    throw new Error("分片缺少已登记的张量");
  return {
    tensors,
    ...(s.layout ? { indexSha256: createHash("sha256").update(JSON.stringify(index)).digest("hex") } : {}),
    indexBytes: index.metadata?.total_size,
    files: files.length,
    totalFiles: allFiles.length,
    sha256: digest.digest("hex"),
  };
}

/** Explicit opt-in only. A difference witnesses that two *whole* heads
 * are not identical after BF16 rounding. Equality on this sample is not
 * proof of sharing and cannot establish equality of a local TP shard. */
export async function sampleHead(s: Source, file: string, key: string, request: typeof fetch = fetch) {
  if (
    !s.layout ||
    !SHARD.test(file) ||
    !/^(?:lm_head|model\.(?:language_model\.)?layers\.\d+\.shared_head\.head)\.weight$/.test(key)
  )
    throw Error("只允许核对固定来源的两个词表头");
  const { json, header, fileSize } = await fetchHeader(s, file, request);
  const t = header[key];
  if (
    !t ||
    !["BF16", "F32"].includes(t.dtype) ||
    t.shape.length !== 2 ||
    t.shape[0]! < 11 ||
    t.shape[1]! < 64
  )
    throw Error("词表头类型或形状不受支持");
  const unit = t.dtype === "F32" ? 4 : 2;
  const start = 8 + Buffer.byteLength(json) + t.data_offsets[0] + 10 * t.shape[1]! * unit;
  const sample = await range(urlFor(s, file), unit * 64, request, start);
  if (sample.fileSize !== fileSize) throw Error("核对过程中分片大小变化");
  const out = Buffer.alloc(128);
  for (let i = 0; i < 64; i++) {
    const raw = unit === 4 ? sample.bytes.readUInt32LE(4 * i) : sample.bytes.readUInt16LE(2 * i) << 16;
    if ((raw & 0x7f800000) === 0x7f800000) throw Error("词表头包含非有限数");
    // Round-to-nearest-even for the F32 -> BF16 conversion.
    const b = unit === 4 ? (raw + 0x7fff + ((raw >>> 16) & 1)) >>> 16 : raw >>> 16;
    if ((b & 0x7f80) === 0x7f80) throw Error("词表头超出 BF16 范围");
    out.writeUInt16LE((b & 0x7fff) === 0 ? 0 : b, 2 * i);
  }
  return { shape: t.shape, sha256: createHash("sha256").update(out).digest("hex"), requested: unit * 64 };
}
