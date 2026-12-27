/**
 * Pure TypeScript syntax gate for single-command `vllm serve` code fences.
 * Shared by build-time HAST stamping (`scripts/wiki/reader-plugin.ts`) and runtime fallback
 * (`src/app/wiki/CompiledHastView.tsx`) so both enforce identical shell eligibility rules
 * with zero React or DOM dependencies.
 */

export const SHELL_FENCE_LANGUAGES: ReadonlySet<string> = new Set([
  "bash",
  "sh",
  "shell",
  "zsh",
  "console",
  "text",
]);

const ENV_TOKEN_RE = /^[A-Za-z_][A-Za-z0-9_]*=.*$/;
const PLACEHOLDER_ANGLE_TOKEN_RE = /<(?:[A-Za-z_][A-Za-z0-9_.:/-]*|)>/;
const SHELL_VAR_EXPANSION_RE = /\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[^}]*\}|\(|\d|[?#@*!-])/;

interface LogicalShellStatement {
  rawChunk: string;
  logicalLine: string;
}

/**
 * 严格单命令 Shell 分句器：
 * - 遇到未加引号的 `|`、`||`、`&`、`&&`、`;`、`<`、`>`、反引号 `` ` ``、未闭合引号，
 *   或 `\` 续行符后残留空白字符（`\\[ \t]+\n`）时，直接返回 `null` 拒绝提取。
 */
export function splitStrictShellLogicalStatements(raw: string): LogicalShellStatement[] | null {
  const text = raw.replace(/\r\n/g, "\n");
  const out: LogicalShellStatement[] = [];
  let curRaw = "";
  let curLogical = "";
  let quote: "'" | '"' | null = null;
  let i = 0;

  const flush = () => {
    const logical = curLogical.trim();
    if (logical.length > 0) {
      out.push({ rawChunk: curRaw.trim(), logicalLine: logical });
    }
    curRaw = "";
    curLogical = "";
  };

  while (i < text.length) {
    const ch = text[i] ?? "";
    const next = text[i + 1] ?? "";

    if (quote === "'") {
      curRaw += ch;
      curLogical += ch;
      if (ch === "'") quote = null;
      i += 1;
      continue;
    }
    if (quote === '"') {
      if (ch === "`") return null;
      if (ch === "\\" && i + 1 < text.length) {
        curRaw += ch + next;
        curLogical += ch + next;
        i += 2;
        continue;
      }
      curRaw += ch;
      curLogical += ch;
      if (ch === '"') quote = null;
      i += 1;
      continue;
    }

    if (ch === "\\") {
      const tail = text.slice(i);
      if (/^\\[ \t]+\n/.test(tail) || /^\\[ \t]*$/.test(tail)) {
        return null;
      }
      if (next === "\n") {
        curRaw += "\\\n";
        curLogical += " ";
        i += 2;
        continue;
      }
      if (i + 1 < text.length) {
        curRaw += ch + next;
        curLogical += ch + next;
        i += 2;
        continue;
      }
      return null;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      curRaw += ch;
      curLogical += ch;
      i += 1;
      continue;
    }

    if (ch === "#" && (curLogical.length === 0 || /\s/.test(curLogical[curLogical.length - 1] ?? ""))) {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }

    if (ch === "|" || ch === "&" || ch === ";" || ch === "`" || ch === "<" || ch === ">") {
      return null;
    }

    if (ch === "\n") {
      flush();
      i += 1;
      continue;
    }

    curRaw += ch;
    curLogical += ch;
    i += 1;
  }

  if (quote !== null) return null;
  flush();
  return out;
}

function simpleShellWords(line: string): string[] {
  const words: string[] = [];
  let cur = "";
  let has = false;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? "";
    const next = line[i + 1] ?? "";
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "\\" && i + 1 < line.length) {
        cur += next;
        i += 1;
      } else cur += ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (has) {
        words.push(cur);
        cur = "";
        has = false;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      has = true;
      continue;
    }
    if (ch === "\\" && i + 1 < line.length) {
      cur += next;
      has = true;
      i += 1;
      continue;
    }
    cur += ch;
    has = true;
  }
  if (has) words.push(cur);
  return words;
}

/**
 * Pure syntax check returning the normalized candidate single `vllm serve` command
 * (preserving env prefix lines and `\` line continuations), or `null` if ineligible.
 * Callers then verify the candidate through `parseVllmServeCommand`.
 */
export function extractSingleVllmServeCandidate(
  rawFenceText: string,
  fenceLanguage?: string | null,
): string | null {
  if (!rawFenceText || !rawFenceText.includes("vllm")) return null;
  if (fenceLanguage && !SHELL_FENCE_LANGUAGES.has(fenceLanguage.toLowerCase())) {
    return null;
  }

  const statements = splitStrictShellLogicalStatements(rawFenceText);
  if (!statements || statements.length === 0) return null;

  const classified = statements.map((stmt) => {
    const cleanedRaw = stmt.rawChunk.replace(/^\$\s+/, "");
    const cleanedLogical = stmt.logicalLine.replace(/^\$\s+/, "");
    if (
      SHELL_VAR_EXPANSION_RE.test(cleanedLogical) ||
      SHELL_VAR_EXPANSION_RE.test(cleanedRaw) ||
      PLACEHOLDER_ANGLE_TOKEN_RE.test(cleanedLogical)
    ) {
      return { kind: "other" as const, cleanedRaw, cleanedLogical };
    }
    const words = simpleShellWords(cleanedLogical);
    if (words.length === 0 || words.some((w) => SHELL_VAR_EXPANSION_RE.test(w))) {
      return { kind: "other" as const, cleanedRaw, cleanedLogical };
    }

    if (words[0] === "export" && words.length >= 2 && words.slice(1).every((w) => ENV_TOKEN_RE.test(w))) {
      return { kind: "env" as const, cleanedRaw, cleanedLogical };
    }
    let idx = 0;
    while (idx < words.length) {
      const w = words[idx] ?? "";
      if (ENV_TOKEN_RE.test(w) || w === "env") {
        idx += 1;
        continue;
      }
      break;
    }
    if (idx === words.length && words.every((w) => ENV_TOKEN_RE.test(w))) {
      return { kind: "env" as const, cleanedRaw, cleanedLogical };
    }
    const head = words[idx] ?? "";
    const second = words[idx + 1] ?? "";
    if (head === "vllm" && second === "serve") {
      return { kind: "vllm-serve" as const, cleanedRaw, cleanedLogical };
    }
    return { kind: "other" as const, cleanedRaw, cleanedLogical };
  });

  if (classified.some((item) => item.kind === "other")) return null;

  const vllmServeIndices: number[] = [];
  for (let i = 0; i < classified.length; i += 1) {
    if (classified[i]!.kind === "vllm-serve") vllmServeIndices.push(i);
  }

  if (vllmServeIndices.length !== 1) return null;
  const targetIdx = vllmServeIndices[0]!;
  if (targetIdx !== classified.length - 1) return null;
  const targetStmt = classified[targetIdx]!;

  const envPrefixLines = classified.slice(0, targetIdx).map((s) => s.cleanedRaw);
  return [...envPrefixLines, targetStmt.cleanedRaw].join("\n").trim();
}

export function isValidSingleServeModelName(model: string | null | undefined): boolean {
  const trimmed = model?.trim() ?? "";
  return Boolean(
    trimmed &&
      !trimmed.includes("$") &&
      !trimmed.includes("<") &&
      !trimmed.includes(">") &&
      !trimmed.includes("...") &&
      !trimmed.includes("…"),
  );
}
