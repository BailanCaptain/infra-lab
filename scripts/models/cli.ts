import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { verifyLedger } from "./evidence";
import { fetchSnapshot, missingModels } from "./hub";
import { install, loadRegistry, type Snapshot, validateManifest } from "./registry";
import { readLedger, verifyTensors } from "./tensors";
import { inspectConfig } from "./verify";

const dir = resolve("src/sim/modelspec/presets");
function describe(s: Snapshot) {
  const result = inspectConfig(s.raw);
  const detail = [
    s.repo + "@" + s.revision.slice(0, 9),
    result.modelType,
    result.layers + " 层",
    (result.total / 1e9).toFixed(3) + "B",
    result.textOnly ? "仅文本主干" : "文本模型",
  ];
  if (result.unrecognized.length) detail.push("不影响形状 · " + result.unrecognized.join("/"));
  return detail.join("  ");
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      write: { type: "boolean" },
      remote: { type: "boolean" },
      id: { type: "string" },
      revision: { type: "string" },
      version: { type: "string" },
      help: { type: "boolean" },
      offline: { type: "boolean" },
      cache: { type: "string" },
    },
  });
  const [command, ...repos] = positionals;
  if (values.help || !command) {
    console.log(
      [
        "pnpm models:check [--remote]    · 离线校验所有快照，--remote 复核固定版本的上游内容",
        "pnpm models:tensors [id ...] [--offline] [--cache dir] [--write]    · 仅取文件头，逐层核对权重。默认不更新记录。",
        "pnpm models:sync discover [--version v0.34.0]    · 枚举昇腾支持清单缺项",
        "pnpm models:sync add org/model ... [--id local-id] [--revision commit] [--write]    · 默认仅预检",
      ].join("\n"),
    );
    return;
  }
  const pins = loadRegistry(dir);
  if (command === "tensors") {
    if (values.id || values.revision || values.version || values.remote)
      throw Error("tensors 仅支持 --offline、--cache 和 --write");
    await verifyTensors(pins, repos, values);
    return;
  }
  if (values.offline || values.cache !== undefined) throw Error("--offline 和 --cache 仅适用于 tensors");
  if (command === "discover") {
    if (repos.length || values.write || values.id || values.revision || values.remote)
      throw new Error("discover 仅支持 --version");
    const missing = missingModels(
      readFileSync(resolve(dir, "../support/models.csv"), "utf8"),
      pins,
      values.version,
    );
    for (const m of missing) console.log(m.repo + "  " + m.coverage.join(" · "));
    console.log("支持矩阵中尚缺 " + missing.length + " 个模型。");
    return;
  }
  if (command === "check") {
    if (repos.length || values.write || values.id || values.revision || values.version)
      throw new Error("check 仅支持 --remote");
    for (const s of pins) {
      try {
        console.log(describe(s));
        if (values.remote) {
          const remote = await fetchSnapshot(s.repo, { revision: s.revision });
          if (remote.sha256 !== s.sha256) throw new Error("固定版本上游内容与本地不一致");
        }
      } catch (e) {
        throw new Error(s.id + " · " + String(e));
      }
    }
    const pending = verifyLedger(pins, readLedger());
    if (pending.length) console.warn("待取得权重头证据 · " + pending.join("、"));
    console.log(
      `${pins.length} 份快照通过${values.remote ? "上游比对和" : ""}离线校验，${pins.length - pending.length} 份已逐层核对权重。仅验证结构和核算一致性，不代表昇腾可启动或性能已验证。`,
    );
    return;
  }
  if (
    command !== "add" ||
    !repos.length ||
    values.remote ||
    values.version ||
    (repos.length !== 1 && (values.id || values.revision))
  )
    throw new Error("请运行 pnpm models:sync --help 查看参数");
  const candidates: Snapshot[] = [];
  const problems: string[] = [];
  for (const repo of repos) {
    try {
      const old = pins.find((m) => m.repo.toLowerCase() === repo.toLowerCase());
      if (old && values.id && old.id !== values.id) throw new Error("不可为已登记仓库改用其他 ID");
      const next = await fetchSnapshot(repo, {
        name: old?.name,
        id: values.id ?? old?.id,
        revision: values.revision,
      });
      if (pins.some((m) => m.id === next.id && m.repo !== repo) || candidates.some((m) => m.id === next.id))
        throw new Error("不允许复用 ID");
      console.log(
        describe(next),
        old
          ? old.revision === next.revision
            ? "已是该版本"
            : "更新 " + old.revision.slice(0, 9)
          : "新增 " + next.id,
      );
      candidates.push(next);
    } catch (e) {
      problems.push(repo + " · " + String(e));
    }
  }
  if (problems.length) throw new Error(problems.join("\n") + "\n预检未通过，整批未写入。");
  const all = new Map(pins.map((s) => [s.id, s]));
  for (const s of candidates) all.set(s.id, s);
  validateManifest([...all.values()].map(({ raw: _, ...pin }) => pin));
  if (!values.write) {
    console.log("预检通过，加 --write 可写入。");
    return;
  }
  install(dir, pins, candidates);
  console.log(`已登记 ${candidates.length} 份配置。运行 pnpm models:check 复核。`);
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
