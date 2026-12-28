/**
 * pnpm wiki:rebase-pins [--report | --apply] --repo <name> --from-sha <sha> --to-sha <sha> [--exclude <manifest.json>] [--json]
 *
 * Python AST 符号锚定源码 pin 变基工具：
 * - 复用 `scripts/wiki/params/scan.ts` 的 Python 3.12+ / `WIKI_PYTHON` 解析器；
 * - 对 `(repoRoot, sha, filePath)` 及源码内容哈希记忆化缓存 AST 符号提取结果；
 * - 强制要求显式传入 `--repo`、`--from-sha`、`--to-sha`，并支持 `--exclude <manifest.json>` 与 `--apply` 前后受保护文件 SHA-256 不可变性校验；
 * - `--report`（默认 dry-run）：将匹配 `repo@oldSha:path#Lstart-Lend` 的源码引用分类为
 *   `unchanged | moved-unique | changed-body | ambiguous | deleted`；
 * - `--apply`：仅原地更新 `unchanged` 与 `moved-unique` 的 commit 与行号范围，
 *   对 `changed-body`、`ambiguous`、`deleted` 及受保护文件绝不静默改写。
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRepoRef } from "../src/content/wiki/schema";
import { sourceLines } from "./wiki/audit";
import { type CliIo, type CliResult, createCliChannel, DEFAULT_CLI_IO } from "./wiki/cli-io";
import { resolvePythonCommand } from "./wiki/params/scan";
import { configuredRepoRoots, isGitRepoRoot } from "./wiki/repo-roots";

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

type CachedAstResult =
  | { readonly ok: true; readonly symbols: PythonSymbolSpan[] }
  | { readonly ok: false; readonly syntaxError: string };

const pythonSymbolsByContentHash = new Map<string, CachedAstResult>();
const pythonSymbolsByRepoBlob = new Map<string, CachedAstResult>();
const verifiedPython312Labels = new Set<string>();

export function clearPythonSymbolCache(): void {
  pythonSymbolsByContentHash.clear();
  pythonSymbolsByRepoBlob.clear();
  verifiedPython312Labels.clear();
}

function ensurePython312(explicit?: string): ReturnType<typeof resolvePythonCommand> {
  const resolved = resolvePythonCommand(explicit);
  if (verifiedPython312Labels.has(resolved.label)) return resolved;
  try {
    execFileSync(
      resolved.cmd,
      [...resolved.prefixArgs, "-c", "import sys; assert sys.version_info >= (3, 12)"],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
  } catch (err) {
    throw new Error(
      `需要 Python 3.12+（当前解析为 ${resolved.label}，可用 WIKI_PYTHON 指定 3.12+ 解释器）：${err instanceof Error ? err.message : String(err)}`,
    );
  }
  verifiedPython312Labels.add(resolved.label);
  return resolved;
}

export function detectPythonBinary(explicit?: string): string | null {
  try {
    return ensurePython312(explicit).label;
  } catch {
    return null;
  }
}

function runPythonAstExtract(source: string, explicitPython?: string): CachedAstResult {
  const resolved = ensurePython312(explicitPython);
  let stdout: string;
  try {
    stdout = execFileSync(resolved.cmd, [...resolved.prefixArgs, "-c", PY_AST_EXTRACT_SCRIPT], {
      input: source,
      encoding: "utf8",
      maxBuffer: 1 << 24,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch (err) {
    throw new Error(
      `Python 3.12+ AST 符号解析失败（解释器 ${resolved.label}，可用 WIKI_PYTHON 指定）：${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const parsed = JSON.parse(stdout) as
    | { symbols: PythonSymbolSpan[] }
    | { syntaxError: string }
    | PythonSymbolSpan[];
  if (Array.isArray(parsed)) return { ok: true, symbols: parsed };
  if ("syntaxError" in parsed) return { ok: false, syntaxError: parsed.syntaxError };
  return { ok: true, symbols: parsed.symbols };
}

export function extractPythonSymbols(source: string, explicitPython?: string): PythonSymbolSpan[] {
  const key = `${explicitPython ?? process.env.WIKI_PYTHON ?? ""}\0${createHash("sha256").update(source, "utf8").digest("hex")}`;
  let cached = pythonSymbolsByContentHash.get(key);
  if (!cached) {
    cached = runPythonAstExtract(source, explicitPython);
    pythonSymbolsByContentHash.set(key, cached);
  }
  if (!cached.ok) {
    throw new PythonSyntaxError(cached.syntaxError);
  }
  return cached.symbols;
}

export function extractPythonSymbolsForBlob(
  repoRoot: string,
  sha: string,
  filePath: string,
  source?: string,
  explicitPython?: string,
): PythonSymbolSpan[] {
  const blobKey = `${resolve(repoRoot)}\0${sha}\0${filePath}\0${explicitPython ?? process.env.WIKI_PYTHON ?? ""}`;
  let cached = pythonSymbolsByRepoBlob.get(blobKey);
  if (!cached) {
    const content =
      source ??
      execFileSync("git", ["-C", repoRoot, "show", `${sha}:${filePath}`], {
        encoding: "utf8",
        maxBuffer: 1 << 27,
        stdio: ["ignore", "pipe", "ignore"],
      });
    cached = runPythonAstExtract(content, explicitPython);
    pythonSymbolsByRepoBlob.set(blobKey, cached);
  }
  if (!cached.ok) {
    throw new PythonSyntaxError(cached.syntaxError);
  }
  return cached.symbols;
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

const sameCommitPrefix = (a: string, b: string) => {
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  return la.startsWith(lb) || lb.startsWith(la);
};

export interface RebaseTextOptions {
  repo: string;
  fromSha: string;
  toSha: string;
  readBlob: (repo: string, sha: string, path: string) => string | null;
  extractSymbols?: (source: string) => PythonSymbolSpan[];
  extractSymbolsForBlob?: (repo: string, sha: string, path: string, source: string) => PythonSymbolSpan[];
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
    const extractFn = options.extractSymbols
      ? options.extractSymbols
      : options.extractSymbolsForBlob
        ? (source: string) =>
            options.extractSymbolsForBlob!(
              parsed.repo,
              source === oldText ? options.fromSha : options.toSha,
              parsed.path,
              source,
            )
        : extractPythonSymbols;
    const decision = classifyPin(full, oldText, newText, extractFn);
    decisions.push(decision);

    if (!options.apply) return full;
    if (decision.status !== "unchanged" && decision.status !== "moved-unique") return full;

    const nextSha = options.toSha.toLowerCase().slice(0, parsed.commit.length);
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

const SHA_ARG_RE = /^[0-9a-f]{7,40}$/i;
const BUILTIN_PROTECTED_FILES = ["sources/ascend-910b3-measured-baseline.md"] as const;

const GENERATED_PARAM_SECTION_MARKER = "## 参数定义（自动生成）";

function normalizeFsKey(absPath: string): string {
  const real = existsSync(absPath) ? realpathSync(absPath) : resolve(absPath);
  return process.platform === "win32" ? real.toLowerCase() : real;
}

export function normalizeProtectedWikiPath(raw: string): string {
  const pre = raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^wiki\//, "");
  if (!pre || pre.startsWith("/")) {
    throw new Error(`--exclude 清单包含非法路径：${raw}`);
  }
  const normalized = posix.normalize(pre).replace(/^wiki\//, "");
  if (
    !normalized ||
    normalized === "." ||
    normalized.startsWith("/") ||
    normalized.startsWith("../") ||
    normalized.split("/").includes("..")
  ) {
    throw new Error(`--exclude 清单包含非法路径：${raw}`);
  }
  return normalized;
}

export function loadExcludeManifest(manifestPath: string): string[] {
  const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
  const items: string[] = [];
  const pushEntry = (entry: unknown) => {
    if (typeof entry === "string") {
      items.push(normalizeProtectedWikiPath(entry));
    } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const obj = entry as Record<string, unknown>;
      const candidate =
        typeof obj.path === "string"
          ? obj.path
          : typeof obj.file === "string"
            ? obj.file
            : typeof obj.rel === "string"
              ? obj.rel
              : undefined;
      if (!candidate) {
        throw new Error(`--exclude 清单 ${manifestPath} 包含缺少有效 path/file/rel 字符串的条目`);
      }
      items.push(normalizeProtectedWikiPath(candidate));
    } else {
      throw new Error(`--exclude 清单 ${manifestPath} 包含非法条目类型：${typeof entry}`);
    }
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) pushEntry(entry);
  } else if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const lists = [obj.protectedFiles, obj.exclude, obj.files, obj.protected];
    let found = false;
    for (const list of lists) {
      if (Array.isArray(list)) {
        found = true;
        for (const entry of list) pushEntry(entry);
      }
    }
    if (!found) {
      throw new Error(`--exclude 清单 ${manifestPath} 缺少 protectedFiles / exclude / files 数组字段`);
    }
  } else {
    throw new Error(`--exclude 清单 ${manifestPath} 必须是 JSON 数组或对象`);
  }
  const deduped = [...new Set(items)].sort();
  if (deduped.length === 0) {
    throw new Error(`--exclude 清单 ${manifestPath} 不能为空（必须显式声明至少一个受保护文件）`);
  }
  return deduped;
}

function sha256File(absPath: string): string {
  return createHash("sha256").update(readFileSync(absPath)).digest("hex");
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

export interface RunWikiRebasePinsOptions {
  readonly root?: string;
  readonly repoRoots?: Record<string, string>;
  readonly io?: CliIo;
  readonly extractSymbols?: (source: string) => PythonSymbolSpan[];
}

export function runWikiRebasePinsCli(
  argv: readonly string[],
  opts: RunWikiRebasePinsOptions = {},
): CliResult {
  const ch = createCliChannel(opts.io);
  const root = resolve(opts.root ?? process.cwd());
  try {
    if (argv.includes("--help") || argv.includes("-h")) {
      ch.stdout(
        [
          "Usage: pnpm wiki:rebase-pins [--report | --apply] --repo <name> --from-sha <sha> --to-sha <sha> [--exclude <manifest.json>] [--json]",
          "",
          "Symbol-anchored Python AST source-pin rebaser for wiki/**/*.md and wiki/**/*.yaml.",
          "  --report            Dry-run classification (default): unchanged | moved-unique | changed-body | ambiguous | deleted",
          "  --apply             Rewrite only unchanged & moved-unique pins in place; verifies protected-file immutability pre/post write",
          "  --repo <name>       Required target repo name (e.g. vllm-ascend or vllm)",
          "  --from-sha <sha>    Required source commit SHA (7-40 hex chars; no silent baseline default)",
          "  --to-sha <sha>      Required target commit SHA (7-40 hex chars; no silent main default)",
          "  --exclude <path>    JSON manifest of wiki-relative protected files to exclude (repeatable)",
          "  --json              Emit machine-readable JSON summary",
        ].join("\n"),
      );
      return ch.result(0);
    }

    // Strict CLI flag parser supporting both `--flag value` and `--flag=value` while rejecting unknown flags.
    const KNOWN_VALUE_FLAGS = new Set(["--repo", "--from-sha", "--to-sha", "--exclude"]);
    const KNOWN_BOOL_FLAGS = new Set([
      "--report",
      "--apply",
      "--json",
      "--include-generated-params",
      "--help",
      "-h",
    ]);
    const singleValues = new Map<string, string>();
    const excludeArgs: string[] = [];
    const boolFlags = new Set<string>();
    for (let i = 0; i < argv.length; i++) {
      const token = argv[i]!;
      if (
        token === "--from" ||
        token === "--to" ||
        token.startsWith("--from=") ||
        token.startsWith("--to=")
      ) {
        throw new Error("请显式使用 --from-sha <sha> 与 --to-sha <sha>（已禁止隐式 --from/--to ref 变基）");
      }
      const eqIdx = token.indexOf("=");
      if (eqIdx > 0 && token.startsWith("--")) {
        const flag = token.slice(0, eqIdx);
        const val = token.slice(eqIdx + 1);
        if (!KNOWN_VALUE_FLAGS.has(flag)) {
          throw new Error(`未知参数：${token}`);
        }
        if (!val) throw new Error(`参数 ${flag} 缺少取值`);
        if (flag === "--exclude") excludeArgs.push(val);
        else singleValues.set(flag, val);
        continue;
      }
      if (KNOWN_BOOL_FLAGS.has(token)) {
        boolFlags.add(token);
        continue;
      }
      if (KNOWN_VALUE_FLAGS.has(token)) {
        const val = argv[i + 1];
        if (!val || val.startsWith("--")) {
          throw new Error(`参数 ${token} 缺少取值`);
        }
        if (token === "--exclude") excludeArgs.push(val);
        else singleValues.set(token, val);
        i++;
        continue;
      }
      throw new Error(`未知参数：${token}`);
    }

    const report = boolFlags.has("--report");
    const apply = boolFlags.has("--apply");
    const includeGeneratedParams = boolFlags.has("--include-generated-params");
    if (report && apply) {
      throw new Error("不能同时传入 --report 与 --apply");
    }
    const jsonOut = boolFlags.has("--json");
    const repo = singleValues.get("--repo");
    const fromShaRaw = singleValues.get("--from-sha");
    const toShaRaw = singleValues.get("--to-sha");
    if (!repo) throw new Error("必须显式传入 --repo <name>");
    if (!fromShaRaw) throw new Error("必须显式传入 --from-sha <sha>");
    if (!toShaRaw) throw new Error("必须显式传入 --to-sha <sha>");
    if (!SHA_ARG_RE.test(fromShaRaw))
      throw new Error(`--from-sha 必须为 7-40 位十六进制 commit SHA：${fromShaRaw}`);
    if (!SHA_ARG_RE.test(toShaRaw))
      throw new Error(`--to-sha 必须为 7-40 位十六进制 commit SHA：${toShaRaw}`);
    if (apply && excludeArgs.length === 0) {
      throw new Error("执行 --apply 必须显式传入至少一个非空 --exclude <manifest.json> 受保护文件清单");
    }

    const repoRoots = opts.repoRoots ?? configuredRepoRoots(root);
    const repoDir = repoRoots[repo];
    if (!repoDir || !isGitRepoRoot(repoDir)) {
      throw new Error(
        `缺少本地源码仓库 ${repo}（请先运行 pnpm wiki:clone --seeds wiki/seeds/vllm-ascend-code.yaml）`,
      );
    }
    const resolveCanonicalSha = (label: string, sha: string): string => {
      try {
        return execFileSync("git", ["-C", repoDir, "rev-parse", "--verify", `${sha}^{commit}`], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        })
          .trim()
          .toLowerCase();
      } catch {
        throw new Error(`仓库 ${repo} 中不存在提交 ${label}=${sha}`);
      }
    };
    const fromSha = resolveCanonicalSha("--from-sha", fromShaRaw);
    const toSha = resolveCanonicalSha("--to-sha", toShaRaw);

    const wikiRoot = join(root, "wiki");
    const excludedSet = new Set<string>();
    const excludedRealKeys = new Set<string>();
    const registerProtected = (rel: string, requireExists: boolean) => {
      const targetAbs = join(wikiRoot, rel);
      if (!existsSync(targetAbs)) {
        if (requireExists) {
          throw new Error(`--exclude 清单中的受保护文件不存在：wiki/${rel}`);
        }
        return;
      }
      excludedSet.add(rel);
      excludedRealKeys.add(normalizeFsKey(targetAbs));
    };
    for (const manifestArg of excludeArgs) {
      const manifestAbs = resolve(root, manifestArg);
      for (const rel of loadExcludeManifest(manifestAbs)) {
        registerProtected(rel, true);
      }
    }
    for (const builtin of BUILTIN_PROTECTED_FILES) {
      registerProtected(builtin, false);
    }

    const preProtectedHashes = new Map<string, string>();
    for (const rel of excludedSet) {
      const abs = join(wikiRoot, rel);
      if (existsSync(abs)) {
        preProtectedHashes.set(rel, sha256File(abs));
      }
    }

    const readBlob = readGitBlobFactory(repoRoots);
    const files = collectWikiPinFiles(wikiRoot);
    const summaries: PinRebaseSummary[] = [];
    const pendingWrites: Array<{ rel: string; abs: string; nextText: string }> = [];
    const skippedGeneratedParams: string[] = [];

    for (const rel of files) {
      const abs = join(wikiRoot, rel);
      if (excludedSet.has(rel) || excludedRealKeys.has(normalizeFsKey(abs))) continue;
      const raw = readFileSync(abs, "utf8");
      if (
        !includeGeneratedParams &&
        rel.startsWith("params/") &&
        raw.includes(GENERATED_PARAM_SECTION_MARKER)
      ) {
        skippedGeneratedParams.push(rel);
        continue;
      }
      const { nextText, decisions, rewrittenCount } = rebasePinsInText(raw, {
        repo,
        fromSha,
        toSha,
        readBlob,
        extractSymbols: opts.extractSymbols,
        extractSymbolsForBlob: (targetRepo, sha, path, source) => {
          const targetDir = repoRoots[targetRepo];
          if (!targetDir) return extractPythonSymbols(source);
          return extractPythonSymbolsForBlob(targetDir, sha, path, source);
        },
        apply,
      });
      if (decisions.length === 0) continue;
      if (apply && nextText !== raw) {
        pendingWrites.push({ rel, abs, nextText });
      }
      summaries.push({ file: rel, decisions, rewrittenCount });
    }

    if (apply) {
      for (const write of pendingWrites) {
        if (excludedSet.has(write.rel) || excludedRealKeys.has(normalizeFsKey(write.abs))) {
          throw new Error(`受保护文件不可变校验失败：拒绝改写受保护文件 wiki/${write.rel}`);
        }
      }
      for (const write of pendingWrites) {
        writeFileSync(write.abs, write.nextText, "utf8");
      }
      for (const [rel, beforeHash] of preProtectedHashes) {
        const abs = join(wikiRoot, rel);
        if (!existsSync(abs) || sha256File(abs) !== beforeHash) {
          throw new Error(`受保护文件写入后校验失败：wiki/${rel} 的内容哈希发生变化`);
        }
      }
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
      ch.stdout(
        JSON.stringify(
          {
            mode: apply ? "apply" : "report",
            repo,
            fromSha,
            toSha,
            excludedFiles: [...excludedSet].sort(),
            skippedGeneratedParams,
            protectedVerifiedCount: preProtectedHashes.size,
            counts,
            files: summaries,
          },
          null,
          2,
        ),
      );
      return ch.result(0);
    }

    ch.stdout(
      `wiki:rebase-pins (${apply ? "apply" : "report"}) ${repo}: ${fromSha.slice(0, 8)} -> ${toSha.slice(0, 8)} (excluded=${excludedSet.size}, skippedGeneratedParams=${skippedGeneratedParams.length})`,
    );
    ch.stdout(
      `  总计 ${allDecisions.length} 条 pin：unchanged=${counts.unchanged}, moved-unique=${counts["moved-unique"]}, changed-body=${counts["changed-body"]}, ambiguous=${counts.ambiguous}, deleted=${counts.deleted}`,
    );
    if (apply) {
      const totalRewritten = summaries.reduce((n, s) => n + s.rewrittenCount, 0);
      ch.stdout(
        `  已原地变基 ${totalRewritten} 条（仅 unchanged 与 moved-unique；受保护文件 ${preProtectedHashes.size} 个写入前后 SHA-256 校验通过）`,
      );
    }
    const manual = summaries.flatMap((s) =>
      s.decisions
        .filter((d) => d.status === "changed-body" || d.status === "ambiguous" || d.status === "deleted")
        .map((d) => `  [${d.status}] ${s.file}: ${d.pin} — ${d.reason}`),
    );
    if (manual.length) {
      ch.stdout(`\n需人工复核（${manual.length} 条，--apply 已跳过）：`);
      for (const line of manual) ch.stdout(line);
    }
    return ch.result(0);
  } catch (err) {
    ch.stderr(err instanceof Error ? err.message : String(err));
    return ch.result(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = runWikiRebasePinsCli(process.argv.slice(2), { root: process.cwd(), io: DEFAULT_CLI_IO });
  if (res.status !== 0) process.exit(res.status);
}
