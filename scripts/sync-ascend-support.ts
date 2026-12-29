/**
 * Rebuild the workbench's offline evidence from the active pins in ASCEND_TARGET_VERSIONS
 * (releases/v0.34.0 and main). No wiki pages, network or worktrees.
 * Fail on changed layouts so a missing column can never shift a checkmark.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { matrixRepos } from "../src/sim/modelspec/support/identity";
import { ASCEND_TARGET_VERSIONS } from "../src/sim/rules/types";

const seed = parse(readFileSync("wiki/seeds/vllm-ascend.yaml", "utf8")).repos["vllm-ascend"];
const dir = "src/sim/modelspec/support";
const verify = process.argv.includes("--check");
function snapshot(file: string, rows: (string | number)[][]) {
  const [header] = rows;
  if (
    !header ||
    rows.length === 1 ||
    rows.some((r) => r.length !== header.length || r.some((field) => /[,\r\n"]/.test(String(field))))
  )
    throw Error("Invalid CSV in " + file);
  const path = join(dir, file);
  const data = rows.map((r) => r.join(",")).join("\n") + "\n";
  if (verify) {
    if (readFileSync(path, "utf8").replaceAll("\r", "") !== data) throw Error("Stale evidence: " + path);
  } else {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, data);
  }
  console.log(file, rows.length - 1);
}
const features: Record<string, string[]> = {
  TP: ["TP", "Tensor Parallel"],
  DP: ["DP", "Data Parallel"],
  EP: ["EP", "Expert Parallelism"],
  PP: ["PP", "Pipeline Parallel"],
  PCP: ["PCP"],
  DCP: ["DCP"],
  PD: ["Prefill-decode Disaggregation"],
  EPLB: ["EPLB"],
  MTP: ["MTP"],
  DSpark: ["DSpark"],
  eagle3: ["eagle3"],
  DFlash: ["DFlash"],
  SPEC: ["Speculative Decoding"],
  PREFIX: ["Prefix Cache", "Automatic Prefix Cache"],
  ASYNC: ["Async Scheduling"],
  NZ: ["Weight nz"],
  BF16: ["BF16"],
  W8A8: ["W8A8"],
  PIECEWISE: ["PIECEWISE", "Piecewise AclGraph", "Piecewise ACLGraph"],
  FULL_DECODE_ONLY: ["FULL_DECODE_ONLY"],
  FULL: ["FULL", "Fullgraph AclGraph", "Fullgraph ACLGraph"],
  FULL_AND_PIECEWISE: ["FULL_AND_PIECEWISE"],
};
const states: Record<string, string> = {
  "✅": "yes",
  "🔴": "retired",
  "🟡": "unverified",
  "🔵": "experimental",
  "❌": "no",
};
const matrix: (string | number)[][] = [
  ["version", "model", "hardware", "state", "line", "guide", "onlyA3", ...Object.keys(features)],
];
const weights: (string | number)[][] = [
  ["version", "model", "hardware", "precision", "repo", "line", "guide", "variant"],
];
const versions: (string | number)[][] = [
  ["version", "commit", "vllm", "cann", "torch", "npu", "transformers"],
];
const cells = (line: string) =>
  line
    .slice(1, -1)
    .split("|")
    .map((s) => s.trim());
const modelName = (s: string) => s.replace(/^\[([^\]]+)\]\(.*\)$/, "$1").replace(/^DeepSeek /, "DeepSeek-");
// Retain generative and multimodal rows, including those without an importer.
// Pooling / reward model rows use a different schema with different semantics.
function boardId(board: string) {
  if (board === "A2/A3" || board === "A3" || board === "A2") return board;
  if (/^Atlas 300I DUO$/i.test(board)) return "310P";
  if (board === "950DT Products") return "950DT";
  if (board === "A2/A3/950PR&950DT Products") return "A2/A3/950DT";
  if (board === "A2/A3/Ascend950 (Ascend950 experimental)") return "A2/A3";
  return null;
}
function required(s: string, re: RegExp) {
  const found = s.match(re)?.[1];
  if (!found) throw Error("Missing field " + re);
  return found;
}
for (const version of ASCEND_TARGET_VERSIONS) {
  const target = version === "main" ? version : `releases/${version}`;
  const ref: string = seed.refs[target];
  if (!/^[\da-f]{40}$/.test(ref)) throw Error("Missing pin for " + target);
  const read = (path: string) =>
    execFileSync("git", ["-C", seed.path, "show", ref + ":" + path, "--"], {
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
    }).replaceAll("\r", "");
  const images = ["", ".a3", ".a5", ".310p"].map((suffix) => {
    const image = read("Dockerfile" + suffix);
    return [required(image, /^ARG VLLM_TAG=(\S+)$/m), required(image, /^FROM \S+\/cann:([\d._]+)-/m)];
  });
  if (new Set(images.map((x) => x.join())).size !== 1)
    throw Error(version + " has distinct per-device image baselines");
  const req = read("requirements.txt");
  versions.push([
    version,
    ref,
    ...images[0]!,
    required(req, /^torch==([\w.]+)/m),
    required(req, /^torch-npu==([\w.]+)/m),
    required(req, /^transformers==([\w.]+)/m),
  ]);
  const guides = new Map<string, Set<string>>();
  const seen = new Set<string>();
  let header: string[] = [];
  let a3Only = false;
  let pooling = false;
  read("docs/source/user_guide/support_matrix/supported_models.md")
    .split("\n")
    .forEach((raw, index) => {
      const text = raw.trim();
      if (text.startsWith("## ")) pooling = false;
      if (text === "### Pooling Models") pooling = true;
      if (pooling) return;
      if (text.startsWith('=== "')) a3Only = false;
      if (text.includes("applies only to the A3 hardware")) a3Only = true;
      if (!text.startsWith("|") || !text.endsWith("|")) return;
      const row = cells(text);
      if (row[0] === "Model") {
        header = row;
        return;
      }
      if (row[0] === "^^") {
        header = header.map((h, i) => (row[i] && row[i] !== "^^" ? row[i] : h));
        return;
      }
      if (!header.length || !row[0] || /^:?-+/.test(row[0])) return;
      const name = modelName(row[0]);
      if (name === "Qwen2.5-Math-RM-72B") return;
      const board = row[header.findIndex((h) => h === "Hardware" || h === "Supported Hardware")];
      const hardware = board && boardId(board);
      const state = row[1] && states[row[1]];
      const guide = text.match(/tutorials\/models\/([\w.-]+\.md)/)?.[1] ?? "";
      const key = name + hardware;
      if (!hardware || !state || header.length !== row.length || seen.has(key))
        throw Error(version + " matrix schema changed at L" + (index + 1) + " " + key);
      seen.add(key);
      const repos = matrixRepos(name);
      if (guide && repos.length) {
        const group = guides.get(guide) ?? new Set<string>();
        for (const repo of repos) group.add(repo.split("/")[1]!);
        guides.set(guide, group);
      }
      const marks = Object.values(features).map((keys) => {
        const col = header.findIndex((h) => keys.includes(h));
        const mark = row[col];
        if (!mark || mark === "/") return "";
        // Keep the exact number documented for the proposer, not a universal maximum.
        if (["MTP", "DSpark", "eagle3", "DFlash"].includes(keys[0]!) && /^[1-9]\d?$/.test(mark)) return mark;
        if (!states[mark]) throw Error("Unknown support mark " + mark + " for " + name + " " + keys[0]);
        return states[mark] ?? "";
      });
      matrix.push([version, name, hardware, state, index + 1, guide, Number(a3Only), ...marks]);
    });
  if (!seen.has("Qwen3.5-397B-A17BA2/A3") || !seen.has("GLM-5.3-FlashA2/A3"))
    throw Error("Missing primary examples");
  for (const [file, names] of [...guides].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    read("docs/source/tutorials/models/" + file)
      .split("\n")
      .forEach((raw, index) => {
        const line = raw.trim();
        if (!line.startsWith("|") && !line.startsWith("- ")) return;
        const repo = line.match(/https:\/\/(?:www\.)?modelscope.cn\/models\/([\w.-]+\/[\w.-]+)\)/)?.[1];
        if (!repo) return;
        const base = repo.split("/")[1]!;
        const model = [...names]
          .sort((a, b) => b.length - a.length)
          .find(
            (m) =>
              base.toLowerCase() === m.toLowerCase() || base.toLowerCase().startsWith(m.toLowerCase() + "-"),
          );
        if (!model) return;
        const suffix = base.slice(model.length).toLowerCase().replace(/^-/, "");
        const variant = suffix.match(/^(\d{4})(?:-|$)/)?.[1] ?? "";
        const recipe = suffix.replace(/^\d{4}(?:-|$)/, "");
        let precision: string;
        if (!recipe) {
          if (/BF16/i.test(line) || file === "Qwen3-Dense.md" || file === "Qwen3.5-Dense.md")
            precision = "BF16";
          else if (variant && model.startsWith("DeepSeek-V4")) precision = "FP4+FP8";
          else return;
        } else {
          // Do not conflate MXFP, INT8, C8, QuaRot, W8A8SC or a draft-only repo.
          if (
            !/^w[48]a(?:4|8)(?:c8|sc)?(?:-mxfp[48]?)?(?:-quarot)?(?:-mtp)?(?:-310p?(?:-vllm)?)?$/.test(recipe)
          )
            return;
          precision = recipe.replace(/-(?:mtp|310p?(?:-vllm)?)$/, "").toUpperCase();
        }
        const hardware = ["A2", "A3", "950DT", "310P"].filter((key) =>
          key === "310P" ? /300I Duo/i.test(line) : new RegExp("\\b" + key + "\\b", "i").test(line),
        );
        if (!hardware.length) return;
        weights.push([version, model, hardware.join("/"), precision, repo, index + 1, file, variant]);
      });
  }
}
snapshot("versions.csv", versions);
snapshot("models.csv", matrix);
snapshot("weights.csv", weights);
