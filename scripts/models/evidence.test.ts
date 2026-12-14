import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { snapshots } from "../../src/sim/modelspec/presets/snapshots";
import { checkEvidence, summarizeHeaders, verifyLedger } from "./evidence";
import { fetchHeader, sampleHead, scanHeaders, type TensorMeta, validateHeader } from "./safetensors";
import { readLedger } from "./tensors";

const pin = snapshots.find((s) => s.id === "qwen3-8b")!;
const meta = { shape: [2, 3], dtype: "BF16", data_offsets: [0, 12] };
const source = { weight: meta };
function responseHeader(header: unknown = source) {
  const json = Buffer.from(JSON.stringify(header));
  const data = Buffer.alloc(8 + json.byteLength);
  data.writeBigUInt64LE(BigInt(json.byteLength));
  json.copy(data, 8);
  return data;
}
function partial(data: Buffer, n: number, payload = 12) {
  return new Response(new Uint8Array(data.subarray(0, n)), {
    status: 206,
    headers: {
      "Content-Length": String(n),
      "Content-Range": "bytes 0-" + (n - 1) + "/" + (data.byteLength + payload),
    },
  });
}
it("sends only range reads to a pinned ModelScope shard", async () => {
  const data = responseHeader();
  const file = "quant_model_weights-00001-of-00055.safetensors";
  const calls: string[] = [];
  const pin = {
    layout: "modelscope-modelslim",
    repo: "Eco-Tech/QwenExample",
    revision: "a".repeat(40),
  } as const;
  const http: typeof fetch = async (url, opts) => {
    expect(String(url)).toBe(`https://modelscope.cn/models/${pin.repo}/resolve/${pin.revision}/${file}`);
    expect(opts?.credentials).toBe("omit");
    calls.push(new Headers(opts?.headers).get("Range")!);
    return partial(data, calls.length === 1 ? 8 : data.length);
  };
  expect((await fetchHeader(pin, file, http)).header.weight).toEqual(meta);
  await expect(fetchHeader({ ...pin, revision: "master" }, file, http)).rejects.toThrow("版本");
  expect(calls).toEqual(["bytes=0-7", "bytes=0-" + (data.length - 1)]);
});
it("reads only the prefix and the declared JSON at an immutable revision", async () => {
  const data = responseHeader();
  const calls: string[] = [];
  const http: typeof fetch = async (url, opts) => {
    calls.push(new Headers(opts?.headers).get("Range")!);
    expect(String(url)).toBe(
      "https://huggingface.co/" + pin.repo + "/resolve/" + pin.revision + "/model.safetensors",
    );
    expect(opts?.credentials).toBe("omit");
    return partial(data, calls.length === 1 ? 8 : data.length);
  };
  const result = await fetchHeader(pin, "model.safetensors", http);
  expect(result.header.weight).toEqual(meta);
  expect(calls).toEqual(["bytes=0-7", "bytes=0-" + (data.length - 1)]);
  await expect(fetchHeader({ ...pin, revision: "main" }, "model.safetensors", http)).rejects.toThrow();
  await expect(fetchHeader(pin, "../model.safetensors", http)).rejects.toThrow();
  expect(calls).toHaveLength(2);
});
it("does not accept an unbounded body, a changed file size or truncated payload", async () => {
  const data = responseHeader();
  await expect(
    fetchHeader(pin, "model.safetensors", async () => new Response("ignored range")),
  ).rejects.toThrow("指定范围");
  let tick = 0;
  await expect(
    fetchHeader(pin, "model.safetensors", async () =>
      ++tick === 1 ? partial(data, 8) : partial(data, data.length, 16),
    ),
  ).rejects.toThrow("不一致");
  let counter = 0;
  await expect(
    fetchHeader(pin, "model.safetensors", async () => partial(data, ++counter === 1 ? 8 : data.length, 10)),
  ).rejects.toThrow("分片大小");
  const huge = Buffer.alloc(8);
  huge.writeBigUInt64LE(1000000000n);
  await expect(fetchHeader(pin, "model.safetensors", async () => partial(huge, 8))).rejects.toThrow(
    "长度超出",
  );
});
it("checks dtype, contiguous byte intervals, shape and index membership offline", async () => {
  expect(() => validateHeader({ ...source, other: meta })).toThrow("重叠");
  expect(() => validateHeader({ weight: { ...meta, data_offsets: [2, 14] } })).toThrow("不连续");
  expect(() => validateHeader({ weight: { ...meta, shape: [3, 3] } })).toThrow("字节");
  expect(() => validateHeader({ weight: { ...meta, dtype: "FUTURE" } })).toThrow();
  const dir = mkdtempSync(join(tmpdir(), "ascend-headers-"));
  try {
    const base = "Qwen3-8B-" + pin.revision;
    const path = join(dir, "hf-headers", base);
    mkdirSync(path, { recursive: true });
    mkdirSync(join(dir, "hf-index"));
    const file = "model.safetensors-00001-of-00001.safetensors";
    writeFileSync(join(dir, "hf-index", base + ".json"), JSON.stringify({ weight_map: { different: file } }));
    writeFileSync(join(path, file + ".json"), JSON.stringify(source));
    await expect(scanHeaders(pin, dir, true)).rejects.toThrow("索引不匹配");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("reconciles every recorded layer and draft without network, and rejects stale or incomplete evidence", () => {
  const rows = readLedger();
  expect(rows.length).toBeGreaterThanOrEqual(35);
  expect(verifyLedger(snapshots, rows)).toEqual([]);
  const row = rows.find((r) => r.id === pin.id)!;
  expect(() => verifyLedger(snapshots, [row, row])).toThrow("重复");
  expect(() => checkEvidence(pin, { ...row, revision: "a".repeat(40) })).toThrow("版本");
  const wrong = structuredClone(row);
  wrong.layerCounts[1] = wrong.layerCounts[1]! - 1;
  expect(() => checkEvidence(pin, wrong)).toThrow("L1");
  expect(() => checkEvidence(pin, { ...row, counts: { ...row.counts, draft: 10 } })).toThrow("草稿");
  expect(() =>
    summarizeHeaders(pin, { files: 1, totalFiles: 2, tensors: new Map(), sha256: "", indexBytes: 0 }),
  ).toThrow("完整分片");
});
it("distinguishes quantized payload, tied aliases, integer buffers and learned tables", () => {
  const rows = readLedger();
  const get = (id: string) => rows.find((r) => r.id === id)!;
  expect(get("deepseek-v3.2")).toMatchObject({ indexBytes: 1370793842752, payloadBytes: 689471107200 });
  expect(get("qwen3-1.7b").counts.alias).toBe(151936 * 2048);
  expect(get("qwen3-next-80b-a3b-instruct").counts.draft).toBe(1650471424);
  expect(get("deepseek-v4-flash").fp4Elements).toBeGreaterThan(0);
  expect(get("deepseek-v4-1-flash")).toMatchObject({ table: 196613849600, counts: { draft: 14225362530 } });
  expect(get("qwen3.8-flash-next")).toMatchObject({
    table: 51200245760,
    tableBytes: 102400491520,
    counts: { buffer: 35, draft: 2607150848 },
  });
});
it("keeps packing overhead, rotary frequencies and head padding separate from learned elements", () => {
  const rows = readLedger();
  for (const id of ["kimi-k3", "kimi-k3.1-pro"]) {
    const row = rows.find((r) => r.id === id)!;
    expect(row.counts.buffer).toBe(69 * 32);
    expect(row.bytes.buffer).toBe(69 * 32 * 4);
    expect(row.fp4Elements).toBe(92 * 896 * 3 * 3584 * 3072);
  }
  const k2 = rows.find((r) => r.id === "kimi-k2-thinking")!;
  expect(k2.int4Elements).toBeGreaterThan(0);
  expect(k2.counts.buffer % (60 * 384 * 3 * 2)).toBe(61 * 128);
  expect(rows.find((r) => r.id === "minimax-m3.1-flash")?.fp4Elements).toBe(57 * 128 * 3 * 6144 * 3072);
});

it("rejects malformed packed data, missing scale tensors and an unknown KDA padding scheme", () => {
  const header = (id: string, entries: Record<string, TensorMeta>) =>
    summarizeHeaders(snapshots.find((s) => s.id === id)!, {
      files: 1,
      totalFiles: 1,
      tensors: new Map(Object.entries(entries)),
      sha256: "",
      indexBytes: 0,
    });
  const prefix = "language_model.model.layers.0.block_sparse_moe.experts.0.w1.";
  const packed = { dtype: "U8", shape: [4, 16], data_offsets: [0, 64] } satisfies TensorMeta;
  const scale = { dtype: "U8", shape: [4, 1], data_offsets: [64, 68] } satisfies TensorMeta;
  expect(() =>
    header("kimi-k3", {
      [prefix + "weight_packed"]: packed,
      [prefix + "weight_scale"]: { ...scale, shape: [4, 2] },
    }),
  ).toThrow("scale");
  expect(() =>
    header("kimi-k2.5", {
      [prefix + "weight_packed"]: { ...packed, dtype: "I32" },
      [prefix + "weight_scale"]: { ...scale, shape: [4, 4], dtype: "BF16" },
    }),
  ).toThrow("scale");
  expect(() =>
    header("minimax-m3.1-flash", {
      [prefix + "weight_packed"]: packed,
      [prefix + "weight_scale"]: { ...scale, shape: [4, 2], dtype: "F8_E4M3" },
    }),
  ).toThrow("scale");
  expect(() =>
    header("kimi-k3", {
      "language_model.model.layers.0.self_attn.A_log": { dtype: "F32", shape: [127], data_offsets: [0, 508] },
    }),
  ).toThrow("头数");
});

it("compares one bounded sample in BF16, rejects stale ranges and avoids unrelated payloads", async () => {
  const s = { ...pin, layout: "modelscope-modelslim" as const };
  const file = "model.safetensors",
    key = "lm_head.weight";
  const sample = async (unit: number, bits: number, bad = false) => {
    const header = responseHeader({
      prefix: { shape: [1], data_offsets: [0, 4], dtype: "F32" },
      [key]: { shape: [11, 64], data_offsets: [4, 4 + 11 * 64 * unit], dtype: unit === 4 ? "F32" : "BF16" },
    });
    const start = header.length + 4 + 10 * 64 * unit;
    const payload = 4 + 11 * 64 * unit;
    const calls: string[] = [];
    const read: typeof fetch = async (_url, opts) => {
      const req = new Headers(opts?.headers).get("Range")!;
      calls.push(req);
      if (calls.length <= 2) return partial(header, calls.length === 1 ? 8 : header.length, payload);
      expect(req).toBe(`bytes=${start}-${start + 64 * unit - 1}`);
      const result = Buffer.alloc(64 * unit);
      if (unit === 2) result.writeUInt16LE(bits);
      else result.writeUInt32LE(bits);
      return new Response(new Uint8Array(result), {
        status: 206,
        headers: {
          "content-range": `bytes ${bad ? 0 : start}-${start + 64 * unit - 1}/${header.length + payload}`,
          "content-length": String(result.length),
        },
      });
    };
    return sampleHead(s, file, key, read);
  };
  const a = await sample(2, 0x3f80);
  expect(a.requested).toBe(128);
  expect((await sample(4, 0x3f808000)).sha256).toBe(a.sha256);
  expect((await sample(4, 0x3f808001)).sha256).not.toBe(a.sha256);
  expect((await sample(4, 0x80000000)).sha256).toBe((await sample(2, 0)).sha256);
  await expect(sample(4, 0x7fc00000)).rejects.toThrow("非有限");
  await expect(sample(2, 0x3f80, true)).rejects.toThrow("范围");
  await expect(
    sampleHead(s, file, "model.layers.0.mlp.gate.weight", async () => {
      throw Error("unexpected");
    }),
  ).rejects.toThrow("词表头");
});
