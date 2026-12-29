import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { checkEvidence, type HeaderEvidence, summarizeHeaders, verifyLedger } from "./evidence";
import { format, loadRegistry, type Snapshot } from "./registry";
import { scanHeaders } from "./safetensors";

const ledger = resolve("src/sim/modelspec/support/headers.json");
export function readLedger(): HeaderEvidence[] {
  const rows = JSON.parse(readFileSync(ledger, "utf8"));
  if (!Array.isArray(rows)) throw Error("无效的权重头校验记录");
  return rows;
}

export async function verifyTensors(
  pins: Snapshot[],
  ids: string[],
  opts: { offline?: boolean | undefined; write?: boolean | undefined; cache?: string | undefined },
) {
  const selected = ids.length ? pins.filter((p) => ids.includes(p.id) || ids.includes(p.repo)) : pins;
  if (ids.length && selected.length !== ids.length) throw Error("请使用唯一的模型 ID 或已登记的仓库全名");
  const previous = existsSync(ledger) ? readLedger() : [];
  const rows = new Map(previous.map((r) => [r.id, r]));
  let shards = 0,
    tensors = 0;
  for (const p of selected) {
    try {
      const indexFile =
        typeof p.raw.transformers_weights === "string" ? p.raw.transformers_weights : undefined;
      const scan = await scanHeaders(
        { ...p, ...(indexFile ? { indexFile } : {}) },
        opts.cache ?? ".tmp",
        opts.offline,
      );
      const result = summarizeHeaders(p, scan);
      checkEvidence(p, result);
      const old = rows.get(p.id);
      if (old?.revision === p.revision && old.headerSha256 !== result.headerSha256)
        throw Error("同一固定版本的文件头摘要发生变化，请复核上游与本地缓存");
      if (!opts.write && old && !isDeepStrictEqual(old, result)) throw Error("校验结果与已登记证据不一致");
      console.log(
        `${p.id} · ${result.files} 分片 · ${result.tensors} 张量 · 文本 ${result.counts.text} · 草稿 ${result.counts.draft} · ${result.payloadBytes} B${result.indexBytes !== null && result.indexBytes !== result.payloadBytes ? "（索引标称值不同）" : ""}`,
      );
      rows.set(p.id, result);
      shards += result.files;
      tensors += result.tensors;
    } catch (e) {
      throw Error(p.id + " · " + String(e));
    }
  }
  if (opts.write) {
    const next = pins.flatMap((p) => rows.get(p.id) ?? []);
    verifyLedger(pins, next);
    const text = format("headers.json", JSON.stringify(next, null, 2) + "\n");
    const dir = resolve("src/sim/modelspec/presets");
    const lock = resolve(dir, ".models-sync.lock");
    const tmp = ledger + "." + process.pid + ".tmp";
    writeFileSync(lock, String(process.pid), { flag: "wx" });
    try {
      if (
        !isDeepStrictEqual(loadRegistry(dir), pins) ||
        !isDeepStrictEqual(existsSync(ledger) ? readLedger() : [], previous)
      )
        throw Error("模型库或证据已更新，请重新执行");
      writeFileSync(tmp, text, { flag: "wx" });
      renameSync(tmp, ledger);
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp);
      unlinkSync(lock);
    }
  }
  console.log(
    `${selected.length} 份配置，${shards} 个分片，${tensors} 个张量通过形状核对。${opts.write ? "已更新权重头校验记录。" : "未修改校验记录。"}`,
  );
}
