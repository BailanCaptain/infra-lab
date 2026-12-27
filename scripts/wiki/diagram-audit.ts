import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseRepoRef } from "../../src/content/wiki/schema";
import type { AuditDeps } from "./audit";
import { sourceLines } from "./audit";
import { diagramRefs, type LoadedDiagram, specPins } from "./diagrams";
import type { PageProblem, WikiPage } from "./pages";
import { isGitRepoRoot } from "./repo-roots";

/**
 * AC11 的图符号来源检查：图上写的标识符必须在所引 commit 源码的锚定行范围内真实存在。
 *
 * - `wiki-diagram` spec：逐条声明 `source` + `symbols`。带 `#Lstart-Lend` 锚点时，在 `[start-5..end+5]`
 *   缓冲窗口内校验符号存在，对 `.py`/`.pyi` 同时接受覆盖 `[start..end]` 的外层 `class`/`def`/`async def` 定义名，
 *   既杜绝“全文件误匹配”，又避免指向大类/大函数方法体内子行范围时误报。
 * - ```mermaid``` 围栏（存量旧图）：从图文本提取标识符并在整页 sources 中核验。
 */

export const SYMBOL_RANGE_BUFFER_LINES = 5;

export function diagramSymbols(body: string) {
  const symbols = new Set<string>();
  for (const block of body.matchAll(/```mermaid\r?\n([\s\S]*?)```/g)) {
    const text = block[1]!;
    for (const call of text.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g))
      if (!["subgraph", "style", "classDef"].includes(call[1]!)) symbols.add(call[1]!);
    for (const cls of text.matchAll(/\b([A-Z][a-zA-Z0-9]*[a-z][A-Z][A-Za-z0-9_]*)\b/g)) symbols.add(cls[1]!);
  }
  return [...symbols].sort();
}

export interface DiagramAuditDeps extends Pick<AuditDeps, "repoRoots" | "readBlob"> {
  /** 由 loadDiagrams 提供；缺省表示这次运行不检查 spec 图 */
  diagrams?: Map<string, LoadedDiagram>;
  /** 开源无本地克隆模式：允许对未克隆仓库的既有图 pin 降级为跳过/警告而非阻塞 */
  allowUnclonedRepos?: boolean;
  /** 本次变更的图 id 集合；若提供，集合内的新增/修改图仍严格要求非空 pin 可验证 */
  touchedDiagrams?: ReadonlySet<string>;
  /** 可选回调：记录被降级跳过的未克隆仓库图 pin 警告 */
  onUnclonedWarning?: (warning: string) => void;
}

function isUnclonedConfiguredRepo(source: string, repoRoots: Record<string, string>): boolean {
  const ref = parseRepoRef(source);
  const root = ref && repoRoots[ref.repo];
  return Boolean(root && !isGitRepoRoot(root));
}

function readRef(source: string, deps: DiagramAuditDeps): string | null {
  const ref = parseRepoRef(source);
  if (!ref || !deps.repoRoots[ref.repo]) return null;
  const blob = deps.readBlob(deps.repoRoots[ref.repo]!, ref.commit, ref.path);
  return blob.kind === "ok" ? blob.text : null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function indentOf(line: string): number {
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === " ") count += 1;
    else if (ch === "\t") count += 4;
    else break;
  }
  return count;
}

/**
 * 轻量确定性 Python 作用域扫描器：计算覆盖第 `targetLine`（1-based）行的全部外层
 * `class` / `def` / `async def` 名称，正确忽略多行括号续行、三引号字符串与注释。
 */
export function enclosingPythonDefinitions(lines: readonly string[], targetLine: number): Set<string> {
  const stack: Array<{ indent: number; name: string }> = [];
  let inTriple: '"""' | "'''" | null = null;
  let parenDepth = 0;
  const limit = Math.min(targetLine, lines.length);

  for (let idx = 0; idx < limit; idx++) {
    const line = lines[idx]!;
    const trimmed = line.trim();

    if (!inTriple && parenDepth === 0 && trimmed.length > 0 && !trimmed.startsWith("#")) {
      const indent = indentOf(line);
      while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) {
        stack.pop();
      }
      const defMatch = /^(?:async\s+def|def|class)\s+([A-Za-z_][A-Za-z0-9_]*)\b/.exec(trimmed);
      if (defMatch) {
        stack.push({ indent, name: defMatch[1]! });
      }
    }

    // Scan quotes, triple-quotes, parens, and comments on this line
    let i = 0;
    let inSingleQuote: "'" | '"' | null = null;
    while (i < line.length) {
      if (inTriple) {
        if (line.startsWith(inTriple, i)) {
          inTriple = null;
          i += 3;
          continue;
        }
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }
      if (inSingleQuote) {
        if (line[i] === "\\") {
          i += 2;
          continue;
        }
        if (line[i] === inSingleQuote) {
          inSingleQuote = null;
        }
        i += 1;
        continue;
      }
      const ch = line[i]!;
      if (ch === "#") break;
      if (line.startsWith('"""', i)) {
        inTriple = '"""';
        i += 3;
        continue;
      }
      if (line.startsWith("'''", i)) {
        inTriple = "'''";
        i += 3;
        continue;
      }
      if (ch === '"' || ch === "'") {
        inSingleQuote = ch;
        i += 1;
        continue;
      }
      if (ch === "(" || ch === "[" || ch === "{") parenDepth += 1;
      else if (ch === ")" || ch === "]" || ch === "}") parenDepth = Math.max(0, parenDepth - 1);
      i += 1;
    }
  }

  return new Set(stack.map((entry) => entry.name));
}

function symbolMatchesPinSource(
  source: string,
  text: string,
  symbol: string,
): { ok: true } | { ok: false; inFileElsewhere: boolean; outOfRange?: string } {
  const re = new RegExp(`\\b${escapeRegExp(symbol)}\\b`);
  const ref = parseRepoRef(source);
  if (!ref || ref.lineStart === undefined) {
    return re.test(text) ? { ok: true } : { ok: false, inFileElsewhere: false };
  }

  const lines = sourceLines(text);
  const start = ref.lineStart;
  const end = ref.lineEnd ?? ref.lineStart;
  if (start < 1 || end < start || end > lines.length) {
    return {
      ok: false,
      inFileElsewhere: false,
      outOfRange: `行号范围 #L${start}${ref.lineEnd !== undefined ? `-L${end}` : ""} 越界（文件共 ${lines.length} 行）`,
    };
  }
  const winStart = Math.max(1, start - SYMBOL_RANGE_BUFFER_LINES);
  const winEnd = Math.min(lines.length, end + SYMBOL_RANGE_BUFFER_LINES);
  if (winStart <= winEnd) {
    const sliceText = lines.slice(winStart - 1, winEnd).join("\n");
    if (re.test(sliceText)) return { ok: true };
  }

  if (/\.pyi?$/i.test(ref.path) && start <= lines.length) {
    const enclosing = enclosingPythonDefinitions(lines, start);
    if (enclosing.has(symbol)) return { ok: true };
  }

  return { ok: false, inFileElsewhere: re.test(text) };
}

function auditMermaid(page: WikiPage, deps: DiagramAuditDeps) {
  const symbols = diagramSymbols(page.body);
  if (!symbols.length) return [];
  const repoSources = page.fm.sources.filter((s) => parseRepoRef(s) !== null);
  if (
    deps.allowUnclonedRepos &&
    repoSources.length > 0 &&
    repoSources.every((s) => isUnclonedConfiguredRepo(s, deps.repoRoots))
  ) {
    deps.onUnclonedWarning?.(`${page.file} [uncloned-repo] 跳过未克隆仓库的旧 Mermaid 符号核验`);
    return [];
  }
  const texts = page.fm.sources.flatMap((source) => {
    const text = readRef(source, deps);
    return text === null ? [] : [text];
  });
  return symbols
    .filter((symbol) => !texts.some((text) => new RegExp(`\\b${escapeRegExp(symbol)}\\b`).test(text)))
    .map((symbol) => ({
      file: page.file,
      rule: "diagram-symbol",
      message: `图中标识符 ${symbol} 未在引用版本的源码文件中找到；不能用当前工作树或模型记忆补证`,
    }));
}

function auditSpecs(page: WikiPage, deps: DiagramAuditDeps) {
  if (!deps.diagrams) return [];
  const problems: { file: string; rule: string; message: string }[] = [];
  for (const id of new Set(diagramRefs(page.body))) {
    const diagram = deps.diagrams.get(id);
    if (!diagram) {
      problems.push({
        file: page.file,
        rule: "diagram-missing",
        message: `正文引用了 wiki/diagrams/${id}.yaml，但这个 spec 不存在`,
      });
      continue;
    }
    const diagramUntouched = deps.touchedDiagrams !== undefined && !deps.touchedDiagrams.has(id);
    // 证据面板已能按图独立读取精确 pins，不再要求在页面 sources 重复登记；固定 Git blob 与符号 AC11 继续严格核验
    for (const pin of specPins(diagram.spec)) {
      if (!pin.source) {
        problems.push({
          file: diagram.specFile,
          rule: "diagram-symbol",
          message: `${pin.where} 声明了 symbols 却没有 source，无处可查`,
        });
        continue;
      }
      if (
        (deps.allowUnclonedRepos || diagramUntouched) &&
        !deps.touchedDiagrams?.has(id) &&
        isUnclonedConfiguredRepo(pin.source, deps.repoRoots)
      ) {
        deps.onUnclonedWarning?.(
          `${diagram.specFile} [uncloned-repo] 跳过未克隆仓库的既有图 pin：${pin.source}`,
        );
        continue;
      }
      const text = readRef(pin.source, deps);
      if (text === null) {
        problems.push({
          file: diagram.specFile,
          rule: "diagram-symbol",
          message: `${pin.where} 的 source ${pin.source} 读不出源码 blob`,
        });
        continue;
      }
      for (const symbol of pin.symbols) {
        const match = symbolMatchesPinSource(pin.source, text, symbol);
        if (!match.ok) {
          problems.push({
            file: diagram.specFile,
            rule: "diagram-symbol",
            message: match.outOfRange
              ? `${pin.where} 的 ${pin.source} ${match.outOfRange}`
              : match.inFileElsewhere
                ? `${pin.where} 的标识符 ${symbol} 不在 ${pin.source} 锚定行范围（±${SYMBOL_RANGE_BUFFER_LINES} 行及外层定义）内，请校正行号`
                : `${pin.where} 的标识符 ${symbol} 不在 ${pin.source} 里；不能用当前工作树或模型记忆补证`,
          });
        }
      }
    }
  }
  return problems;
}

export function auditDiagram(page: WikiPage, deps: DiagramAuditDeps): PageProblem[] {
  return [...auditMermaid(page, deps), ...auditSpecs(page, deps)];
}

/** 纯静态缺图检查：不依赖外部源码仓，供 wiki:lint 在干净克隆/CI 下直接执行 */
export function missingDiagramProblems(
  pages: WikiPage[],
  diagrams: Map<string, LoadedDiagram>,
  wikiRoot?: string,
): PageProblem[] {
  const problems: PageProblem[] = [];
  for (const page of pages) {
    for (const id of new Set(diagramRefs(page.body))) {
      if (!diagrams.has(id)) {
        problems.push({
          file: page.file,
          rule: "diagram-missing",
          message: `正文引用了 wiki/diagrams/${id}.yaml，但这个 spec 不存在`,
        });
      }
    }
  }
  if (wikiRoot) {
    // spec 在但 SVG 没生成，页面上就是一个空框——渲染层读的是 SVG，不是 spec
    for (const diagram of diagrams.values()) {
      if (!existsSync(join(wikiRoot, diagram.svgFile))) {
        problems.push({
          file: diagram.specFile,
          rule: "diagram-missing",
          message: `缺 ${diagram.svgFile}，跑 pnpm wiki:diagrams 生成`,
        });
      }
    }
  }
  return problems;
}

export interface TextCardAdvisory {
  id: string;
  svgFile: string;
  rects: number;
  edges: number;
  texts: number;
  edgeRectRatio: number;
  reason: string;
}

/**
 * 原 `edges/rects < 0.35` 启发式在真实教学图上误报率高达 74%，已正式退役；
 * 保留兼容空实现以确保上游调用方 `scripts/wiki-diagrams.ts` 零改动通过编译。
 */
export function auditNativeSvgTextCardAdvisories(
  _diagrams: Map<string, LoadedDiagram>,
  _wikiRoot: string,
): TextCardAdvisory[] {
  return [];
}

/** 批量审计页面与共用 spec 图符号，并对同一 spec 文件的重复符号报错去重 */
export function auditDiagrams(pages: WikiPage[], deps: DiagramAuditDeps): PageProblem[] {
  const seen = new Set<string>();
  const out: PageProblem[] = [];
  for (const page of pages) {
    for (const p of auditDiagram(page, deps)) {
      const key = `${p.file}\0${p.rule}\0${p.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
    }
  }
  return out;
}
