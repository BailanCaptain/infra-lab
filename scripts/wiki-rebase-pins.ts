/**
 * pnpm wiki:rebase-pins [--report | --apply] [--repo <name>] [--from <ref|sha>] [--to <ref|sha>] [--json]
 *
 * Python AST 符号锚定源码 pin 变基工具：
 * - `--report`（默认 dry-run）：将匹配 `repo@oldSha:path#Lstart-Lend` 的源码引用分类为
 *   `unchanged | moved-unique | changed-body | ambiguous | deleted`；
 * - `--apply`：仅原地更新 `unchanged` 与 `moved-unique` 的 commit 与行号范围，
 *   对 `changed-body`、`ambiguous`、`deleted` 绝不静默改写，留待人工复核。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRepoRef } from "../src/content/wiki/schema";
import { sourceLines } from "./wiki/audit";
import { configuredRepoRoots, isGitRepoRoot, PRIMARY_REPO } from "./wiki/repo-roots";
import { resolveVersionSha, VERSION_REGISTRY } from "./wiki/versions";

export class PythonSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PythonSyntaxError";
  }
}

export type RebaseStatus = "unchanged" | "moved-unique" | "changed-body" | "ambiguous" | "deleted";

export interface PythonSymbolSpan {
  qualname: string;
  kind: "class" | "function" | "async_function" | "assign";
  startLine: number;
  endLine: number;
}

export interface RebaseDecision {
  pin: string;
  repo: string;
  path: string;
  status: RebaseStatus;
  oldStart: number;
  oldEnd: number;
  newStart?: number;
  newEnd?: number;
  symbol?: string;
  symbolNewStart?: number;
  symbolNewEnd?: number;
  reason: string;
}

export interface PinRebaseSummary {
  file: string;
  decisions: RebaseDecision[];
  rewrittenCount: number;
}

const PY_AST_EXTRACT_SCRIPT = `
import ast, json, sys

src = sys.stdin.read()
try:
    tree = ast.parse(src)
except SyntaxError as exc:
    print(json.dumps({"syntaxError": f"{exc.msg} (line {exc.lineno})"}))
    sys.exit(0)

out = []

def decl_start(node):
    decs = getattr(node, "decorator_list", None) or []
    return min([node.lineno] + [d.lineno for d in decs])

def walk_body(stmts, prefix):
    for node in stmts:
        end_line = getattr(node, "end_lineno", None) or node.lineno
        if isinstance(node, ast.ClassDef):
            q = f"{prefix}.{node.name}" if prefix else node.name
            out.append({"qualname": q, "kind": "class", "startLine": decl_start(node), "endLine": end_line})
            walk_body(node.body, q)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            q = f"{prefix}.{node.name}" if prefix else node.name
            kind = "async_function" if isinstance(node, ast.AsyncFunctionDef) else "function"
            out.append({"qualname": q, "kind": kind, "startLine": decl_start(node), "endLine": end_line})
            walk_body(node.body, q)
        elif isinstance(node, ast.Assign):
            for t in node.targets:
                if isinstance(t, ast.Name):
                    q = f"{prefix}.{t.id}" if prefix else t.id
                    out.append({"qualname": q, "kind": "assign", "startLine": node.lineno, "endLine": end_line})
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            q = f"{prefix}.{node.target.id}" if prefix else node.target.id
            out.append({"qualname": q, "kind": "assign", "startLine": node.lineno, "endLine": end_line})
        else:
            for attr in ("body", "orelse", "finalbody"):
                sub = getattr(node, attr, None)
                if isinstance(sub, list):
                    walk_body(sub, prefix)
            handlers = getattr(node, "handlers", None)
            if isinstance(handlers, list):
                for h in handlers:
                    if isinstance(getattr(h, "body", None), list):
                        walk_body(h.body, prefix)

walk_body(tree.body, "")
print(json.dumps({"symbols": out}))
`;

let cachedPythonBin: string | null | undefined;

export function detectPythonBinary(): string | null {
  if (cachedPythonBin !== undefined) return cachedPythonBin;
  const candidates = process.platform === "win32" ? ["python", "python3"] : ["python3", "python"];
  for (const bin of candidates) {
    try {
      const out = execFileSync(bin, ["--version"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (/Python 3\./i.test(out)) {
        cachedPythonBin = bin;
        return bin;
      }
    } catch {
      /* try next candidate */
    }
  }
  cachedPythonBin = null;
  return null;
}

export function extractPythonSymbols(source: string): PythonSymbolSpan[] {
  const py = detectPythonBinary();
  if (!py) {
    throw new Error("未找到 Python 3 解释器，无法运行 Python AST 符号锚定解析");
  }
  const stdout = execFileSync(py, ["-c", PY_AST_EXTRACT_SCRIPT], {
    input: source,
    encoding: "utf8",
    maxBuffer: 1 << 24,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const parsed = JSON.parse(stdout) as
    | { symbols: PythonSymbolSpan[] }
    | { syntaxError: string }
    | PythonSymbolSpan[];
  if (Array.isArray(parsed)) return parsed;
  if ("syntaxError" in parsed) {
    throw new PythonSyntaxError(parsed.syntaxError);
  }
  return parsed.symbols;
}

const normLine = (line: string) => line.replace(/\s+$/, "");

function splitNormalizedLines(text: string): string[] {
  return sourceLines(text).map(normLine);
}

function findBlockMatches(
  targetLines: readonly string[],
  block: readonly string[],
  windowStart = 1,
  windowEnd = targetLines.length,
): number[] {
  if (block.length === 0 || block.every((l) => l === "")) return [];
  const startIdx = Math.max(0, windowStart - 1);
  const endIdx = Math.min(targetLines.length, windowEnd);
  const hits: number[] = [];
  for (let i = startIdx; i + block.length <= endIdx; i++) {
    let ok = true;
    for (let k = 0; k < block.length; k++) {
      if (targetLines[i + k] !== block[k]) {
        ok = false;
        break;
      }
    }
    if (ok) hits.push(i + 1);
  }
  return hits;
}

function tightestEnclosingSymbol(
  symbols: readonly PythonSymbolSpan[],
  start: number,
  end: number,
): PythonSymbolSpan | undefined {
  let best: PythonSymbolSpan | undefined;
  for (const sym of symbols) {
    if (sym.startLine <= start && sym.endLine >= end) {
      if (
        !best ||
        sym.endLine - sym.startLine < best.endLine - best.startLine ||
        (sym.endLine - sym.startLine === best.endLine - best.startLine &&
          sym.qualname.length > best.qualname.length)
      ) {
        best = sym;
      }
    }
  }
  return best;
}

export function classifyPin(
  pinText: string,
  oldText: string | null,
  newText: string | null,
  extractSymbols: (source: string) => PythonSymbolSpan[] = extractPythonSymbols,
): RebaseDecision {
  const parsed = parseRepoRef(pinText);
  if (!parsed) {
    throw new Error(`无法解析源码引用：${pinText}`);
  }
  const oldStart = parsed.lineStart ?? 1;
  const oldEnd = parsed.lineEnd ?? parsed.lineStart ?? 1;
  const base = { pin: pinText, repo: parsed.repo, path: parsed.path, oldStart, oldEnd };

  if (newText === null) {
    return { ...base, status: "deleted", reason: "目标版本文件已删除或重命名" };
  }
  if (oldText === null) {
    return { ...base, status: "deleted", reason: "源版本文件不存在" };
  }

  const oldLines = splitNormalizedLines(oldText);
  const newLines = splitNormalizedLines(newText);
  const effectiveEnd = parsed.lineStart === undefined ? oldLines.length : oldEnd;
  if (
    oldStart < 1 ||
    oldStart > effectiveEnd ||
    oldStart > oldLines.length ||
    effectiveEnd > oldLines.length
  ) {
    return {
      ...base,
      oldEnd: effectiveEnd,
      status: "deleted",
      reason: oldStart > effectiveEnd ? "源行号范围无效（起始行大于结束行）" : "源行号超出文件行数",
    };
  }
  const block = oldLines.slice(oldStart - 1, effectiveEnd);
  const isPython = /\.pyi?$/i.test(parsed.path);

  if (isPython) {
    let oldSyms: PythonSymbolSpan[];
    let newSyms: PythonSymbolSpan[];
    try {
      oldSyms = extractSymbols(oldText);
      newSyms = extractSymbols(newText);
    } catch (err) {
      if (err instanceof PythonSyntaxError) {
        return {
          ...base,
          oldEnd: effectiveEnd,
          status: "ambiguous",
          reason: `Python AST 解析失败（${err.message}），拒绝盲目改写`,
        };
      }
      throw err;
    }
    const enclosing = tightestEnclosingSymbol(oldSyms, oldStart, effectiveEnd);

    if (enclosing) {
      const candidates = newSyms.filter((s) => s.qualname === enclosing.qualname);
      if (candidates.length === 0) {
        return {
          ...base,
          oldEnd: effectiveEnd,
          status: "deleted",
          symbol: enclosing.qualname,
          reason: `外层符号 ${enclosing.qualname} 在目标版本中已删除或重命名，需人工复核`,
        };
      }

      if (candidates.length > 1) {
        const scopedHits = candidates.flatMap((c) =>
          findBlockMatches(newLines, block, c.startLine, c.endLine).map((at) => ({ at, sym: c })),
        );
        if (scopedHits.length === 1) {
          const hit = scopedHits[0]!;
          return {
            ...base,
            oldEnd: effectiveEnd,
            status: hit.at === oldStart ? "unchanged" : "moved-unique",
            newStart: hit.at,
            newEnd: hit.at + block.length - 1,
            symbol: enclosing.qualname,
            symbolNewStart: hit.sym.startLine,
            symbolNewEnd: hit.sym.endLine,
            reason: "多个同名符号中仅一处精确匹配所引片段",
          };
        }
        return {
          ...base,
          oldEnd: effectiveEnd,
          status: "ambiguous",
          symbol: enclosing.qualname,
          reason: `目标文件存在 ${candidates.length} 个同名符号 ${enclosing.qualname}，无法唯一变基`,
        };
      }

      const targetSym = candidates[0]!;
      const symHits = findBlockMatches(newLines, block, targetSym.startLine, targetSym.endLine);
      if (
        oldStart >= targetSym.startLine &&
        effectiveEnd <= targetSym.endLine &&
        symHits.includes(oldStart) &&
        symHits.length === 1
      ) {
        return {
          ...base,
          oldEnd: effectiveEnd,
          status: "unchanged",
          newStart: oldStart,
          newEnd: effectiveEnd,
          symbol: enclosing.qualname,
          symbolNewStart: targetSym.startLine,
          symbolNewEnd: targetSym.endLine,
          reason: `符号 ${enclosing.qualname} 内锚定代码段原位未变`,
        };
      }
      if (symHits.length === 1) {
        const at = symHits[0]!;
        return {
          ...base,
          oldEnd: effectiveEnd,
          status: at === oldStart ? "unchanged" : "moved-unique",
          newStart: at,
          newEnd: at + block.length - 1,
          symbol: enclosing.qualname,
          symbolNewStart: targetSym.startLine,
          symbolNewEnd: targetSym.endLine,
          reason: `符号 ${enclosing.qualname}（#L${targetSym.startLine}-L${targetSym.endLine}）内唯一重定位至 #L${at}-L${at + block.length - 1}`,
        };
      }
      if (symHits.length > 1) {
        return {
          ...base,
          oldEnd: effectiveEnd,
          status: "ambiguous",
          symbol: enclosing.qualname,
          symbolNewStart: targetSym.startLine,
          symbolNewEnd: targetSym.endLine,
          reason: `符号 ${enclosing.qualname} 内存在 ${symHits.length} 处相同片段`,
        };
      }
      return {
        ...base,
        oldEnd: effectiveEnd,
        status: "changed-body",
        symbol: enclosing.qualname,
        symbolNewStart: targetSym.startLine,
        symbolNewEnd: targetSym.endLine,
        reason: `符号 ${enclosing.qualname}（现位于 #L${targetSym.startLine}-L${targetSym.endLine}）实现体已变化，需人工复核`,
      };
    }
  }

  // Non-Python or top-level multi-symbol block fallback
  if (
    oldStart - 1 + block.length <= newLines.length &&
    block.every((line, k) => newLines[oldStart - 1 + k] === line)
  ) {
    return {
      ...base,
      oldEnd: effectiveEnd,
      status: "unchanged",
      newStart: oldStart,
      newEnd: effectiveEnd,
      reason: "所引代码段原位未变",
    };
  }
  const hits = findBlockMatches(newLines, block);
  if (hits.length === 1) {
    const at = hits[0]!;
    return {
      ...base,
      oldEnd: effectiveEnd,
      status: "moved-unique",
      newStart: at,
      newEnd: at + block.length - 1,
      reason: `所引代码段在目标文件中唯一移动至 #L${at}-L${at + block.length - 1}`,
    };
  }
  if (hits.length > 1) {
    return {
      ...base,
      oldEnd: effectiveEnd,
      status: "ambiguous",
      reason: `目标文件存在 ${hits.length} 处相同代码段，需人工确认`,
    };
  }
  return {
    ...base,
    oldEnd: effectiveEnd,
    status: "changed-body",
    reason: "所引代码段内容已变化，需人工复核",
  };
}

const PIN_TOKEN_RE = /\b([a-z0-9][a-z0-9-]*@[0-9a-f]{7,40}:[^\s"'`)\]>#]+(?:#L\d+(?:-L\d+)?)?)/g;

const sameCommitPrefix = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

export interface RebaseTextOptions {
  repo: string;
  fromSha: string;
  toSha: string;
  readBlob: (repo: string, sha: string, path: string) => string | null;
  extractSymbols?: (source: string) => PythonSymbolSpan[];
  apply?: boolean;
}

export function rebasePinsInText(
  text: string,
  options: RebaseTextOptions,
): { nextText: string; decisions: RebaseDecision[]; rewrittenCount: number } {
  const decisions: RebaseDecision[] = [];
  let rewrittenCount = 0;

  const nextText = text.replace(PIN_TOKEN_RE, (full) => {
    const parsed = parseRepoRef(full);
    if (!parsed || parsed.repo !== options.repo || !sameCommitPrefix(parsed.commit, options.fromSha)) {
      return full;
    }
    const oldText = options.readBlob(parsed.repo, options.fromSha, parsed.path);
    const newText = options.readBlob(parsed.repo, options.toSha, parsed.path);
    const decision = classifyPin(full, oldText, newText, options.extractSymbols);
    decisions.push(decision);

    if (!options.apply) return full;
    if (decision.status !== "unchanged" && decision.status !== "moved-unique") return full;

    const nextSha = options.toSha.slice(0, parsed.commit.length);
    const lineSuffix =
      parsed.lineStart === undefined
        ? ""
        : parsed.lineEnd === undefined && decision.newStart === decision.newEnd
          ? `#L${decision.newStart}`
          : `#L${decision.newStart}-L${decision.newEnd}`;
    const replacement = `${parsed.repo}@${nextSha}:${parsed.path}${lineSuffix}`;
    if (replacement !== full) rewrittenCount += 1;
    return replacement;
  });

  return { nextText, decisions, rewrittenCount };
}

function collectWikiPinFiles(wikiRoot: string): string[] {
  const rels: string[] = [];
  for (const [dir, ext] of [
    ["concepts", ".md"],
    ["params", ".md"],
    ["sources", ".md"],
    ["slices", ".yaml"],
    ["diagrams", ".yaml"],
  ] as const) {
    const abs = join(wikiRoot, dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs).sort()) {
      if (name.endsWith(ext)) rels.push(`${dir}/${name}`);
    }
  }
  return rels;
}

function resolveCommitArg(repo: string, raw: string): string {
  if (/^[0-9a-f]{7,40}$/i.test(raw)) return raw;
  if (repo === "vllm-ascend" || repo === "vllm") {
    const sha = resolveVersionSha(repo, raw);
    if (sha) return sha;
  }
  throw new Error(`无法从 wiki/versions.json 解析 ${repo} 的版本「${raw}」（请传入有效 ref 或 commit SHA）`);
}

function readGitBlobFactory(repoRoots: Record<string, string>) {
  const cache = new Map<string, string | null>();
  return (repo: string, sha: string, path: string): string | null => {
    const key = `${repo}@${sha}:${path}`;
    if (cache.has(key)) return cache.get(key) ?? null;
    const root = repoRoots[repo];
    if (!root || !isGitRepoRoot(root)) {
      cache.set(key, null);
      return null;
    }
    try {
      const text = execFileSync("git", ["-C", root, "show", `${sha}:${path}`], {
        encoding: "utf8",
        maxBuffer: 1 << 27,
        stdio: ["ignore", "pipe", "ignore"],
      });
      cache.set(key, text);
      return text;
    } catch {
      cache.set(key, null);
      return null;
    }
  };
}

function runCli(): void {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      [
        "Usage: pnpm wiki:rebase-pins [--report | --apply] [--repo <name>] [--from <ref|sha>] [--to <ref|sha>] [--json]",
        "",
        "Symbol-anchored Python AST source-pin rebaser for wiki/**/*.md and wiki/**/*.yaml.",
        "  --report        Dry-run classification (default): unchanged | moved-unique | changed-body | ambiguous | deleted",
        "  --apply         Rewrite only unchanged & moved-unique pins in place; flag changed-body/ambiguous/deleted for human review",
        "  --repo <name>   Target repo in wiki/versions.json (default: vllm-ascend)",
        "  --from <ref>    Source ref or SHA (default: wiki/versions.json baseline)",
        "  --to <ref>      Target ref or SHA (default: main)",
        "  --json          Emit machine-readable JSON summary",
      ].join("\n"),
    );
    return;
  }
  const one = (flag: string) => {
    const i = argv.indexOf(flag);
    if (i < 0) return undefined;
    const val = argv[i + 1];
    if (!val || val.startsWith("--")) {
      throw new Error(`参数 ${flag} 缺少取值`);
    }
    return val;
  };
  const report = argv.includes("--report");
  const apply = argv.includes("--apply");
  if (report && apply) {
    throw new Error("不能同时传入 --report 与 --apply");
  }
  const jsonOut = argv.includes("--json");
  const repo = one("--repo") ?? PRIMARY_REPO;
  const fromRef = one("--from") ?? VERSION_REGISTRY.baseline;
  const toRef = one("--to") ?? "main";
  const fromSha = resolveCommitArg(repo, fromRef);
  const toSha = resolveCommitArg(repo, toRef);

  const root = process.cwd();
  const repoRoots = configuredRepoRoots(root);
  const repoDir = repoRoots[repo];
  if (!repoDir || !isGitRepoRoot(repoDir)) {
    throw new Error(
      `缺少本地源码仓库 ${repo}（请先运行 pnpm wiki:clone --seeds wiki/seeds/vllm-ascend-code.yaml）`,
    );
  }
  for (const [label, sha] of [
    [fromRef, fromSha],
    [toRef, toSha],
  ] as const) {
    try {
      execFileSync("git", ["-C", repoDir, "rev-parse", "--verify", `${sha}^{commit}`], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      throw new Error(`仓库 ${repo} 中不存在提交 ${label}（${sha}）`);
    }
  }

  const readBlob = readGitBlobFactory(repoRoots);
  const wikiRoot = join(root, "wiki");
  const files = collectWikiPinFiles(wikiRoot);
  const summaries: PinRebaseSummary[] = [];

  for (const rel of files) {
    const abs = join(wikiRoot, rel);
    const raw = readFileSync(abs, "utf8");
    const { nextText, decisions, rewrittenCount } = rebasePinsInText(raw, {
      repo,
      fromSha,
      toSha,
      readBlob,
      apply,
    });
    if (decisions.length === 0) continue;
    if (apply && nextText !== raw) writeFileSync(abs, nextText, "utf8");
    summaries.push({ file: rel, decisions, rewrittenCount });
  }

  const allDecisions = summaries.flatMap((s) => s.decisions);
  const counts: Record<RebaseStatus, number> = {
    unchanged: 0,
    "moved-unique": 0,
    "changed-body": 0,
    ambiguous: 0,
    deleted: 0,
  };
  for (const d of allDecisions) counts[d.status] += 1;

  if (jsonOut) {
    console.log(
      JSON.stringify(
        { mode: apply ? "apply" : "report", repo, fromRef, fromSha, toRef, toSha, counts, files: summaries },
        null,
        2,
      ),
    );
    return;
  }

  console.log(
    `wiki:rebase-pins (${apply ? "apply" : "report"}) ${repo}: ${fromRef} (${fromSha.slice(0, 8)}) -> ${toRef} (${toSha.slice(0, 8)})`,
  );
  console.log(
    `  总计 ${allDecisions.length} 条 pin：unchanged=${counts.unchanged}, moved-unique=${counts["moved-unique"]}, changed-body=${counts["changed-body"]}, ambiguous=${counts.ambiguous}, deleted=${counts.deleted}`,
  );
  if (apply) {
    const totalRewritten = summaries.reduce((n, s) => n + s.rewrittenCount, 0);
    console.log(`  已原地变基 ${totalRewritten} 条（仅 unchanged 与 moved-unique）`);
  }
  const manual = summaries.flatMap((s) =>
    s.decisions
      .filter((d) => d.status === "changed-body" || d.status === "ambiguous" || d.status === "deleted")
      .map((d) => `  [${d.status}] ${s.file}: ${d.pin} — ${d.reason}`),
  );
  if (manual.length) {
    console.log(`\n需人工复核（${manual.length} 条，--apply 已跳过）：`);
    for (const line of manual) console.log(line);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli();
}
