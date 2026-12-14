import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { getCatalogModel } from "../../src/sim/modelspec/catalog";
import { compactQuantDescription, parseQuantModelDescription } from "../../src/sim/modelspec/modelResolution";
import { parseHfConfig } from "../../src/sim/modelspec/parseHfConfig";
import { compressTags, expandTags, type SlimPin, type SlimRecipe } from "../../src/sim/modelspec/slimRecipe";
import type { ModelSpec } from "../../src/sim/modelspec/types";
import { boundedText } from "./hub";
import { COMMIT, format, repoName } from "./registry";
import { inspectSlimHeaders, loadIndex, sampleHead } from "./safetensors";
import { verifySlimHeaders } from "./slimEvidence";

const pinPath = "scripts/models/modelslim-pins.json";
const ledger = "src/sim/modelspec/presets/modelslim.json";
function structure(spec: ModelSpec) {
  const { id: _, name: _n, source: _s, unrecognized: _u, ...out } = spec;
  return out;
}
const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const key = ({ repo, revision }: SlimPin) => repo + "@" + revision;

async function inspect(pin: SlimPin, cache: string, offline: boolean): Promise<SlimRecipe> {
  const m = getCatalogModel(pin.model);
  if (!m?.origin.revision || !COMMIT.test(pin.revision)) throw Error("权重需要固定模型和权重提交");
  const folder = join(cache, "description");
  const name = repoName(pin.repo);
  mkdirSync(folder, { recursive: true });
  async function read(file: string, checksum: string, limit: number) {
    const path = join(folder, name + "-" + pin.revision + "-" + file);
    const exists = existsSync(path);
    if (!exists && offline) throw Error("缺少本地元数据 " + file);
    const t = exists
      ? readFileSync(path, "utf8")
      : await boundedText(
          await fetch(`https://modelscope.cn/models/${pin.repo}/resolve/${pin.revision}/${file}`, {
            credentials: "omit",
            signal: AbortSignal.timeout(120000),
          }),
          limit,
        );
    if (hash(t) !== checksum) throw Error("文件摘要变化 " + file);
    if (!exists) writeFileSync(path, t);
    return t;
  }
  const cfg = parseHfConfig(JSON.parse(await read("config.json", pin.configSha256, 2 * 1024 * 1024)));
  if (!isDeepStrictEqual(structure(cfg), structure(m.spec))) throw Error("权重配置与模型层结构不一致");
  const raw = await read("quant_model_description.json", pin.descriptionSha256, 100 * 1024 * 1024);
  const hint = parseQuantModelDescription(compactQuantDescription(raw), cfg.numLayers);
  const map = hint?.precisionMap;
  if (
    !hint ||
    !map ||
    map.mappedLayerCount < cfg.numLayers ||
    map.mappedLayerCount > cfg.numLayers + cfg.numMtpLayers ||
    !hint.suggestedPrecision?.toLowerCase().startsWith(pin.label.slice(0, 4).toLowerCase())
  )
    throw Error("模块覆盖或精度不符");
  for (const l of cfg.layers)
    if (
      l.mlp.kind === "moe" &&
      (map.layers[l.index]?.expertTotalCount !== 3 * l.mlp.numExperts ||
        !map.layers[l.index]?.expertLayout?.complete ||
        map.layers[l.index]?.expertLayout?.span !== l.mlp.numExperts)
    )
      throw Error("部分专家未进入精度映射 L" + l.index);
  const scan = await inspectSlimHeaders(
    { ...pin, layout: pin.legacyIndex ? "modelscope-dynamic" : "modelscope-modelslim" },
    cache,
    offline,
  );
  const evidence = verifySlimHeaders(cfg, JSON.parse(raw), scan);
  const entry = { ...pin, baseRevision: m.origin.revision, ...evidence, ...compressTags(hint) };
  if (!isDeepStrictEqual(hint, expandTags(entry))) throw Error("精度映射压缩后不一致");
  return entry;
}
async function main() {
  const { values: v } = parseArgs({
    options: {
      cache: { type: "string", default: ".tmp/modelslim" },
      offline: { type: "boolean" },
      "probe-heads": { type: "boolean" },
      write: { type: "boolean" },
      only: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (v.help) {
    console.log("pnpm models:weights [--cache PATH] [--only MODEL_ID] [--offline] [--write] [--probe-heads]");
    return;
  }
  const pins = readFileSync(pinPath, "utf8");
  const all = JSON.parse(pins) as SlimPin[];
  const selected = all.filter((p) => !v.only || p.model === v.only);
  if (!selected.length || new Set(all.map(key)).size !== all.length) throw Error("权重集为空或有重复标识");
  const before = () => (existsSync(ledger) ? readFileSync(ledger, "utf8") : "");
  const original = before();
  const rows = new Map<string, SlimRecipe>(
    (JSON.parse(original || "[]") as SlimRecipe[]).map((row) => [key(row), row]),
  );
  if (v["probe-heads"]) {
    if (v.write || v.offline) throw Error("--probe-heads 需要在线分段读取，不与 --write 或 --offline 同用");
    let count = 0,
      requested = 0;
    for (const p of selected) {
      const r = rows.get(key(p));
      if (!r || Object.entries(p).some(([k, x]) => r[k as keyof SlimPin] !== x))
        throw Error("缺少已审核快照 " + key(p));
      if (!r.patterns.some((l) => l.modules["shared_head.head"] === "FLOAT")) continue;
      const source = {
        ...p,
        layout: p.legacyIndex ? ("modelscope-dynamic" as const) : ("modelscope-modelslim" as const),
      };
      const index = await loadIndex(source, v.cache!);
      if (hash(JSON.stringify(index)) !== r.indexSha256) throw Error("分片索引不符合快照 " + key(p));
      const keys = Object.keys(index.weight_map).filter((n) => n.endsWith(".shared_head.head.weight"));
      if (keys.length !== 1 || !index.weight_map["lm_head.weight"])
        throw Error("无法定位两个独立词表头 " + key(p));
      const get = (k: string) => sampleHead(source, index.weight_map[k]!, k);
      const a = await get("lm_head.weight"),
        b = await get(keys[0]!);
      if (!isDeepStrictEqual(a.shape, b.shape)) throw Error("两个词表头形状不同 " + key(p));
      requested += a.requested + b.requested;
      count++;
      console.log(key(p).slice(0, p.repo.length + 9), a.sha256.slice(0, 16), b.sha256.slice(0, 16));
      if (a.sha256 === b.sha256) throw Error("抽样相同，不能确认全量是否共享。" + key(p));
    }
    console.log(
      `${count} 组词表头在 BF16 下抽样不同。除元数据外请求了 ${requested} 字节，未缓存张量样本。不推断单个 TP 分片是否共享。`,
    );
    return;
  }
  let files = 0,
    tensors = 0,
    failures = 0;
  for (const p of selected) {
    try {
      const x = await inspect(p, v.cache!, !!v.offline);
      if (!v.write && !isDeepStrictEqual(rows.get(key(p)), x)) throw Error("快照变化，先审核来源与数值");
      rows.set(key(p), x);
      tensors += x.tensors;
      files += x.files;
      console.log(
        key(p).slice(0, p.repo.length + 9),
        x.files,
        x.tensors,
        x.duplicateKeys?.length ? "存在同名权重，隔离" : (x.extra?.kind ?? "一致"),
      );
    } catch (e) {
      console.error(key(p), String(e));
      failures++;
    }
  }
  if (failures) throw Error(failures + " 份权重检查失败，保留原有记录");
  if (!v.only && !v.write && rows.size !== all.length) throw Error("权重目录与固定清单不一致");
  if (v.write) {
    const next = all.map((p) => {
      const r = rows.get(key(p));
      if (!r || Object.entries(p).some(([k, val]) => r[k as keyof SlimPin] !== val))
        throw Error("未检查的来源有变化 " + key(p));
      return r;
    });
    const text = format("modelslim.json", JSON.stringify(next, null, 2) + "\n");
    const tmp = ledger + "." + process.pid + ".tmp";
    writeFileSync(tmp, text, { flag: "wx" });
    try {
      if (before() !== original || readFileSync(pinPath, "utf8") !== pins)
        throw Error("清单已变化，请重新运行");
      renameSync(tmp, ledger);
    } finally {
      if (existsSync(tmp)) unlinkSync(tmp);
    }
  }
  console.log(
    selected.length + " 份量化配置，" + files + " 个分片，" + tensors + " 个索引张量。仅核对元数据。",
  );
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
