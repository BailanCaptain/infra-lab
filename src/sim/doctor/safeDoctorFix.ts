import { isV034OrMain } from "../rules/types";
import {
  cloneRecordWithUnsafeInts,
  normalizeShellContinuations,
  type ShellAstStatement,
  stringifyJsonWithUnsafeInts,
} from "./cliParser";
import type { PdConfigDoctorReport, SingleConfigDoctorReport } from "./configDoctor";
import {
  type PreambleStatement,
  quoteShellArg,
  type RawShellToken,
  tokenizeFirstServeCommand,
} from "./upgradeRadar";

export type SafeFixRuleId =
  | "fix-310p-add-dtype-float16"
  | "fix-rename-cuda-visible-devices"
  | "fix-strip-retired-envs"
  | "fix-debug-logging-to-info"
  | "fix-clear-p-node-recompute-scheduler"
  | "fix-310p-disable-npugraph-ex";

export type SafeFixScope = "single" | "prefill" | "decode";

export interface SafeDoctorFixChange {
  readonly id: SafeFixRuleId;
  readonly scope: SafeFixScope;
  readonly evidenceLevel: "C";
  readonly title: string;
  readonly detail: string;
  readonly sourceFindingId: string;
}

export interface CommandDiffLine {
  readonly kind: "del" | "add" | "ctx";
  readonly text: string;
}

export interface SafeSingleFixPlan {
  readonly hasChanges: boolean;
  readonly originalCommand: string;
  readonly fixedCommand: string;
  readonly changes: readonly SafeDoctorFixChange[];
  readonly diffLines: readonly CommandDiffLine[];
}

export interface SafePdFixPlan {
  readonly hasChanges: boolean;
  readonly prefill: SafeSingleFixPlan;
  readonly decode: SafeSingleFixPlan;
  readonly changes: readonly SafeDoctorFixChange[];
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function parseStrictBoolEnv(raw: string): boolean | null {
  const v = raw.trim().toLowerCase();
  if (v === "1" || v === "true" || v === "yes" || v === "on") return true;
  if (v === "0" || v === "false" || v === "no" || v === "off") return false;
  return null;
}

/**
 * Compute a concise Before/After line diff suitable for rendering inside `.wt-diff-box`.
 * Shows changed `-` / `+` lines with up to 1 unchanged context line around each hunk.
 */
export function computeCommandDiff(before: string, after: string): readonly CommandDiffLine[] {
  const normBefore = before.replace(/\r\n/g, "\n");
  const normAfter = after.replace(/\r\n/g, "\n");
  if (normBefore === normAfter) return [];

  const aLines = normBefore.split("\n");
  const bLines = normAfter.split("\n");

  // Guard pathological huge inputs with simple full del/add fallback
  if (aLines.length * bLines.length > 40_000) {
    return [
      ...aLines.map((text): CommandDiffLine => ({ kind: "del", text })),
      ...bLines.map((text): CommandDiffLine => ({ kind: "add", text })),
    ];
  }

  const m = aLines.length;
  const n = bLines.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    const aVal = aLines[i]!;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (aVal === bLines[j]!) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        const down = nextRow[j] ?? 0;
        const right = row[j + 1] ?? 0;
        row[j] = down >= right ? down : right;
      }
    }
  }

  const rawOps: CommandDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (aLines[i] === bLines[j]) {
      rawOps.push({ kind: "ctx", text: aLines[i]! });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      rawOps.push({ kind: "del", text: aLines[i]! });
      i += 1;
    } else {
      rawOps.push({ kind: "add", text: bLines[j]! });
      j += 1;
    }
  }
  while (i < m) {
    rawOps.push({ kind: "del", text: aLines[i]! });
    i += 1;
  }
  while (j < n) {
    rawOps.push({ kind: "add", text: bLines[j]! });
    j += 1;
  }

  // Keep changed lines plus up to 1 context line adjacent to any change
  const keep = new Uint8Array(rawOps.length);
  for (let idx = 0; idx < rawOps.length; idx += 1) {
    if (rawOps[idx]!.kind !== "ctx") {
      keep[idx] = 1;
      if (idx > 0) keep[idx - 1] = 1;
      if (idx + 1 < rawOps.length) keep[idx + 1] = 1;
    }
  }

  const out: CommandDiffLine[] = [];
  let skipping = false;
  for (let idx = 0; idx < rawOps.length; idx += 1) {
    if (keep[idx]) {
      skipping = false;
      out.push(rawOps[idx]!);
    } else if (!skipping) {
      skipping = true;
      out.push({ kind: "ctx", text: "…" });
    }
  }
  return out;
}

interface ExtractedCommentMap {
  readonly beforeStmt: ReadonlyMap<number, readonly string[]>;
  readonly trailing: readonly string[];
}

/**
 * Extract standalone `# ...` comment lines keyed by the AST statement index they precede,
 * so deterministic command rewrites never silently discard user comments.
 */
function extractStandaloneComments(rawText: string): ExtractedCommentMap {
  const normalized = normalizeShellContinuations(rawText);
  const beforeStmt = new Map<number, string[]>();
  const pending: string[] = [];
  let stmtCount = 0;
  let curHasContent = false;
  let quote: "'" | '"' | null = null;
  let atLineStart = true;
  let lineIndent = "";
  let i = 0;

  const flushStmt = () => {
    if (!curHasContent) return;
    if (pending.length > 0) {
      beforeStmt.set(stmtCount, [...pending]);
      pending.length = 0;
    }
    stmtCount += 1;
    curHasContent = false;
  };

  while (i < normalized.length) {
    const ch = normalized[i] ?? "";
    const next = normalized[i + 1] ?? "";

    if (quote === "'") {
      curHasContent = true;
      atLineStart = false;
      if (ch === "'") quote = null;
      i += 1;
      continue;
    }

    if (quote === '"') {
      curHasContent = true;
      atLineStart = false;
      if (ch === "\\" && i + 1 < normalized.length) {
        i += 2;
        continue;
      }
      if (ch === '"') quote = null;
      i += 1;
      continue;
    }

    if (atLineStart && (ch === " " || ch === "\t")) {
      lineIndent += ch;
      i += 1;
      continue;
    }

    if (atLineStart && ch === "#") {
      let end = i;
      while (end < normalized.length && normalized[end] !== "\n") end += 1;
      pending.push(`${lineIndent}${normalized.slice(i, end)}`);
      lineIndent = "";
      i = end < normalized.length ? end + 1 : end;
      atLineStart = true;
      continue;
    }

    if (ch === "\n") {
      flushStmt();
      atLineStart = true;
      lineIndent = "";
      i += 1;
      continue;
    }

    atLineStart = false;
    lineIndent = "";

    if (ch === "\\" && i + 1 < normalized.length) {
      curHasContent = true;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      curHasContent = true;
      i += 1;
      continue;
    }
    if (ch === "#" && (i === 0 || /\s/.test(normalized[i - 1] ?? ""))) {
      while (i < normalized.length && normalized[i] !== "\n") i += 1;
      continue;
    }
    if (ch === ";") {
      flushStmt();
      i += 1;
      continue;
    }
    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      flushStmt();
      i += 2;
      continue;
    }
    const prev = i > 0 ? (normalized[i - 1] ?? "") : "";
    if (ch === "&" && next !== "&" && next !== ">" && prev !== ">" && prev !== "<") {
      flushStmt();
      i += 1;
      continue;
    }
    if (!/\s/.test(ch)) {
      curHasContent = true;
    }
    i += 1;
  }

  flushStmt();
  return { beforeStmt, trailing: [...pending] };
}

const DOCKER_VAL_FLAGS = new Set([
  "--name",
  "--shm-size",
  "--memory",
  "-m",
  "--ipc",
  "-v",
  "--volume",
  "-p",
  "--publish",
  "--network",
  "--net",
  "--device",
  "--gpus",
  "-w",
  "--workdir",
  "-u",
  "--user",
  "--entrypoint",
  "--cpus",
  "--cpuset-cpus",
  "--ulimit",
  "--security-opt",
  "--cap-add",
  "--pid",
  "--uts",
  "-l",
  "--label",
  "--env-file",
  "--restart",
]);

interface EnvRewritePolicy {
  readonly renameCudaToAscend: boolean;
  readonly downgradeDebugLog: boolean;
  readonly dropRetiredNames: ReadonlySet<string>;
}

function rewriteEnvAssignRaw(raw: string, value: string, policy: EnvRewritePolicy): string | null {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(value);
  if (m?.[1]) {
    const name = m[1];
    if (policy.dropRetiredNames.has(name)) return null;
    if (policy.renameCudaToAscend && name === "CUDA_VISIBLE_DEVICES") {
      return raw.replace(/^CUDA_VISIBLE_DEVICES=/, "ASCEND_RT_VISIBLE_DEVICES=");
    }
    if (policy.downgradeDebugLog && name === "VLLM_LOGGING_LEVEL" && m[2]?.trim().toUpperCase() === "DEBUG") {
      return "VLLM_LOGGING_LEVEL=INFO";
    }
    return raw;
  }
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
    if (policy.dropRetiredNames.has(value)) return null;
    if (policy.renameCudaToAscend && value === "CUDA_VISIBLE_DEVICES") {
      return raw.replace(/^CUDA_VISIBLE_DEVICES$/, "ASCEND_RT_VISIBLE_DEVICES");
    }
  }
  return raw;
}

function rewriteDockerWrapperTokens(tokens: readonly RawShellToken[], policy: EnvRewritePolicy): string[] {
  const dockerIdx = tokens.findIndex(
    (t, idx) =>
      t.value === "docker" && (tokens[idx + 1]?.value === "run" || tokens[idx + 1]?.value === "exec"),
  );
  if (dockerIdx < 0) return tokens.map((t) => t.raw);

  const out: string[] = tokens.slice(0, dockerIdx + 2).map((t) => t.raw);
  let i = dockerIdx + 2;
  let inDockerFlags = true;
  let imageSeen = false;
  let imageOutIdx = -1;
  let strippedInnerEnvAssign = false;

  while (i < tokens.length) {
    const cur = tokens[i]!;
    const v = cur.value;
    if (!imageSeen) {
      if (inDockerFlags) {
        if (v === "--") {
          out.push(cur.raw);
          inDockerFlags = false;
          i += 1;
          continue;
        }
        if ((v === "-e" || v === "--env") && i + 1 < tokens.length) {
          const valTok = tokens[i + 1]!;
          const nextSpec = rewriteEnvAssignRaw(valTok.raw, valTok.value, policy);
          if (nextSpec === null) {
            i += 2;
            continue;
          }
          out.push(cur.raw, nextSpec);
          i += 2;
          continue;
        }
        if (v.startsWith("--env=") || (v.startsWith("-e") && v.length > 2 && !v.startsWith("--"))) {
          const prefix = v.startsWith("--env=") ? "--env=" : v[2] === "=" ? "-e=" : "-e";
          const specVal = v.slice(prefix.length);
          const rawSpec = cur.raw.startsWith(prefix) ? cur.raw.slice(prefix.length) : specVal;
          const nextSpec = rewriteEnvAssignRaw(rawSpec, specVal, policy);
          if (nextSpec === null) {
            i += 1;
            continue;
          }
          out.push(nextSpec === rawSpec ? cur.raw : `${prefix}${nextSpec}`);
          i += 1;
          continue;
        }
        if (DOCKER_VAL_FLAGS.has(v) && i + 1 < tokens.length) {
          out.push(cur.raw, tokens[i + 1]!.raw);
          i += 2;
          continue;
        }
        if (v.startsWith("-")) {
          out.push(cur.raw);
          i += 1;
          continue;
        }
      }
      out.push(cur.raw);
      imageOutIdx = out.length - 1;
      imageSeen = true;
      inDockerFlags = false;
      i += 1;
      continue;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(v)) {
      const nextSpec = rewriteEnvAssignRaw(cur.raw, v, policy);
      if (nextSpec === null) {
        strippedInnerEnvAssign = true;
        i += 1;
        continue;
      }
      out.push(nextSpec);
      i += 1;
      continue;
    }
    out.push(cur.raw);
    i += 1;
  }

  if (strippedInnerEnvAssign && imageSeen && out.length - 1 > imageOutIdx && out[out.length - 1] === "env") {
    out.pop();
  }
  return out;
}

function normalizeLongFlag(rawFlag: string): string {
  if (!rawFlag.startsWith("--")) return rawFlag;
  const body = rawFlag.slice(2);
  const dotIdx = body.indexOf(".");
  return dotIdx >= 0
    ? `--${body.slice(0, dotIdx).replace(/_/g, "-")}${body.slice(dotIdx)}`
    : `--${body.replace(/_/g, "-")}`;
}

interface EmittedAstPiece extends ShellAstStatement {
  readonly origStmtIdx: number;
}

function rewritePreambleStatements(
  preambleStmts: readonly PreambleStatement[],
  serveLeadingConj: "" | "&&" | "||",
  policy: EnvRewritePolicy,
): { readonly pieces: readonly EmittedAstPiece[]; readonly droppedStmtIndices: ReadonlySet<number> } {
  const pieces: EmittedAstPiece[] = [];
  const droppedStmtIndices = new Set<number>();

  for (let pIdx = 0; pIdx < preambleStmts.length; pIdx += 1) {
    const stmt = preambleStmts[pIdx]!;
    const nextConj =
      pIdx + 1 < preambleStmts.length ? preambleStmts[pIdx + 1]!.leadingConj : serveLeadingConj;
    const effConj: "" | "&&" | "||" = pieces.length === 0 ? "" : stmt.leadingConj;
    const needsNoopForOrList = stmt.leadingConj === "||" || nextConj === "||";

    if (stmt.kind === "export") {
      const nextArgs: string[] = [];
      let changed = false;
      for (let k = 1; k < stmt.tokens.length; k += 1) {
        const tok = stmt.tokens[k]!;
        const rewritten = rewriteEnvAssignRaw(tok.raw, tok.value, policy);
        if (rewritten === null) {
          changed = true;
          continue;
        }
        if (rewritten !== tok.raw) changed = true;
        nextArgs.push(rewritten);
      }
      if (!changed) {
        pieces.push({
          leadingConj: effConj,
          terminator: stmt.terminator,
          raw: stmt.rawStmt,
          origStmtIdx: pIdx,
        });
      } else if (nextArgs.length > 0) {
        pieces.push({
          leadingConj: effConj,
          terminator: stmt.terminator,
          raw: `export ${nextArgs.join(" ")}`,
          origStmtIdx: pIdx,
        });
      } else if (needsNoopForOrList) {
        pieces.push({
          leadingConj: effConj,
          terminator: stmt.terminator,
          raw: ":",
          origStmtIdx: pIdx,
        });
      } else {
        droppedStmtIndices.add(pIdx);
      }
      continue;
    }

    if (stmt.kind === "assign") {
      const nextAssigns: string[] = [];
      let changed = false;
      for (const tok of stmt.tokens) {
        const rewritten = rewriteEnvAssignRaw(tok.raw, tok.value, policy);
        if (rewritten === null) {
          changed = true;
          continue;
        }
        if (rewritten !== tok.raw) changed = true;
        nextAssigns.push(rewritten);
      }
      if (!changed) {
        pieces.push({
          leadingConj: effConj,
          terminator: stmt.terminator,
          raw: stmt.rawStmt,
          origStmtIdx: pIdx,
        });
      } else if (nextAssigns.length > 0) {
        pieces.push({
          leadingConj: effConj,
          terminator: stmt.terminator,
          raw: nextAssigns.join(" "),
          origStmtIdx: pIdx,
        });
      } else if (needsNoopForOrList) {
        pieces.push({
          leadingConj: effConj,
          terminator: stmt.terminator,
          raw: ":",
          origStmtIdx: pIdx,
        });
      } else {
        droppedStmtIndices.add(pIdx);
      }
      continue;
    }

    pieces.push({
      leadingConj: effConj,
      terminator: stmt.terminator,
      raw: stmt.rawStmt,
      origStmtIdx: pIdx,
    });
  }

  return { pieces, droppedStmtIndices };
}

/**
 * Plan strictly deterministic `[C]` safe autofixes for a single ConfigDoctor report.
 * Only touches verified deterministic rules, preserving all healthy flags, Docker wrappers,
 * `&&` / `||` chains, comments, and unknown flags intact.
 */
export function planSafeSingleDoctorFix(
  report: SingleConfigDoctorReport,
  scope: SafeFixScope = "single",
): SafeSingleFixPlan {
  const originalCommand = report.parsed.rawText;
  const noOp: SafeSingleFixPlan = {
    hasChanges: false,
    originalCommand,
    fixedCommand: originalCommand,
    changes: [],
    diffLines: [],
  };

  if (!originalCommand.trim()) return noOp;

  const { parsed } = report;
  if (parsed.parseDiagnostics.some((d) => d.code === "parse-unterminated-quote")) {
    return noOp;
  }
  const hasBrokenAdditionalConfig = parsed.parseDiagnostics.some(
    (d) =>
      (d.code === "parse-invalid-json" ||
        d.code === "parse-invalid-json-type" ||
        d.code === "parse-missing-flag-value") &&
      d.flag?.startsWith("--additional-config"),
  );
  const findingIds = new Set(report.findings.map((f) => f.id));
  const tokenized = tokenizeFirstServeCommand(originalCommand, parsed.matchedStatementIndex);
  if (!tokenized.hasServeStmt) return noOp;

  const changes: SafeDoctorFixChange[] = [];

  // 1. 310P add/rewrite --dtype float16 (never conflict with GLM-5.3 KDA BF16 requirement)
  const fix310pDtype =
    report.hardwareFamily === "310P" &&
    findingIds.has("d3-310p-requires-float16") &&
    !findingIds.has("doc-glm-kda-requires-bf16");
  if (fix310pDtype) {
    changes.push({
      id: "fix-310p-add-dtype-float16",
      scope,
      evidenceLevel: "C",
      title: "310P 硬件补齐 --dtype float16",
      detail: "Atlas 300I DUO (310P) 不支持 BF16 计算，将 --dtype 显式设为 float16。",
      sourceFindingId: "d3-310p-requires-float16",
    });
  }

  // 2. Rename CUDA_VISIBLE_DEVICES -> ASCEND_RT_VISIBLE_DEVICES (only when not referenced via $CUDA_VISIBLE_DEVICES)
  const renameCudaToAscend =
    findingIds.has("env-wrong-visibility-var") &&
    Object.hasOwn(parsed.envVars, "CUDA_VISIBLE_DEVICES") &&
    !Object.hasOwn(parsed.envVars, "ASCEND_RT_VISIBLE_DEVICES") &&
    !/\$\{?CUDA_VISIBLE_DEVICES\b/.test(originalCommand);
  if (renameCudaToAscend) {
    changes.push({
      id: "fix-rename-cuda-visible-devices",
      scope,
      evidenceLevel: "C",
      title: "CUDA_VISIBLE_DEVICES → ASCEND_RT_VISIBLE_DEVICES",
      detail: "昇腾 NPUPlatform 仅读取 ASCEND_RT_VISIBLE_DEVICES，自动替换错误切卡变量名。",
      sourceFindingId: "env-wrong-visibility-var",
    });
  }

  // 3. Migrate/strip retired env vars without ever silently inverting user intent
  const dropRetiredNames = new Set<string>();
  const retiredMigrations: Array<{
    readonly targetLabel: string;
    readonly apply: (target: Record<string, unknown>) => void;
  }> = [];
  const existingAdditional = parsed.additionalConfig ?? {};
  for (const env of report.envClassifications) {
    if (env.judgment !== "retired") continue;
    const isReferenced = new RegExp(`\\$(?:\\{[#!]?|\\b)${env.name}\\b`).test(originalCommand);
    if (isReferenced) continue;
    const rawVal = parsed.envVars[env.name] ?? "";

    if (env.name === "VLLM_ASCEND_ROPE_UB_SIZE_KB") {
      dropRetiredNames.add(env.name);
      continue;
    }

    if (env.name === "VLLM_ASCEND_ENABLE_NZ") {
      if (Object.hasOwn(existingAdditional, "weight_nz_mode")) {
        dropRetiredNames.add(env.name);
      } else if (!hasBrokenAdditionalConfig && /^[012]$/.test(rawVal.trim())) {
        const modeVal = Number.parseInt(rawVal.trim(), 10);
        dropRetiredNames.add(env.name);
        retiredMigrations.push({
          targetLabel: `weight_nz_mode=${modeVal}`,
          apply: (target) => {
            if (!Object.hasOwn(target, "weight_nz_mode")) target.weight_nz_mode = modeVal;
          },
        });
      }
      continue;
    }

    if (env.name === "VLLM_ASCEND_ENABLE_MLAPO") {
      if (Object.hasOwn(existingAdditional, "enable_mlapo")) {
        dropRetiredNames.add(env.name);
      } else if (!hasBrokenAdditionalConfig) {
        const boolVal = parseStrictBoolEnv(rawVal);
        if (boolVal !== null) {
          dropRetiredNames.add(env.name);
          retiredMigrations.push({
            targetLabel: `enable_mlapo=${boolVal}`,
            apply: (target) => {
              if (!Object.hasOwn(target, "enable_mlapo")) target.enable_mlapo = boolVal;
            },
          });
        }
      }
      continue;
    }

    if (env.name === "VLLM_ASCEND_ENABLE_FUSED_MC2") {
      if (Object.hasOwn(existingAdditional, "enable_fused_mc2")) {
        dropRetiredNames.add(env.name);
      } else if (!hasBrokenAdditionalConfig && /^\d+$/.test(rawVal.trim())) {
        const n = Number.parseInt(rawVal.trim(), 10);
        const maxAllowed = isV034OrMain(report.version) ? 3 : 2;
        if (n >= 0 && n <= maxAllowed) {
          dropRetiredNames.add(env.name);
          retiredMigrations.push({
            targetLabel: `enable_fused_mc2=${n}`,
            apply: (target) => {
              if (!Object.hasOwn(target, "enable_fused_mc2")) target.enable_fused_mc2 = n;
            },
          });
        }
      }
      continue;
    }

    if (env.name === "MSMONITOR_USE_DAEMON") {
      if (Object.hasOwn(existingAdditional, "msmonitor_use_daemon")) {
        dropRetiredNames.add(env.name);
      } else if (!hasBrokenAdditionalConfig) {
        const boolVal = parseStrictBoolEnv(rawVal);
        if (boolVal !== null) {
          dropRetiredNames.add(env.name);
          retiredMigrations.push({
            targetLabel: `msmonitor_use_daemon=${boolVal}`,
            apply: (target) => {
              if (!Object.hasOwn(target, "msmonitor_use_daemon")) target.msmonitor_use_daemon = boolVal;
            },
          });
        }
      }
      continue;
    }

    if (env.name === "VLLM_ASCEND_FUSION_OP_TRANSPOSE_KV_CACHE_BY_BLOCK") {
      if (Object.hasOwn(existingAdditional, "enable_transpose_kv_cache_by_block")) {
        dropRetiredNames.add(env.name);
      } else if (!hasBrokenAdditionalConfig) {
        const boolVal = parseStrictBoolEnv(rawVal);
        if (boolVal !== null) {
          dropRetiredNames.add(env.name);
          retiredMigrations.push({
            targetLabel: `enable_transpose_kv_cache_by_block=${boolVal}`,
            apply: (target) => {
              if (!Object.hasOwn(target, "enable_transpose_kv_cache_by_block")) {
                target.enable_transpose_kv_cache_by_block = boolVal;
              }
            },
          });
        }
      }
      continue;
    }

    if (env.name === "VLLM_ASCEND_KVPOOL_RANGE_DEBUG") {
      if (Object.hasOwn(existingAdditional, "kv_pool_range_debug")) {
        dropRetiredNames.add(env.name);
      } else if (!hasBrokenAdditionalConfig) {
        const boolVal = parseStrictBoolEnv(rawVal);
        if (boolVal !== null) {
          dropRetiredNames.add(env.name);
          retiredMigrations.push({
            targetLabel: `kv_pool_range_debug=${boolVal}`,
            apply: (target) => {
              if (!Object.hasOwn(target, "kv_pool_range_debug")) target.kv_pool_range_debug = boolVal;
            },
          });
        }
      }
      continue;
    }

    if (env.name === "VLLM_ASCEND_BALANCE_SCHEDULING") {
      const existingSched = isPlainObject(existingAdditional.scheduler_config)
        ? existingAdditional.scheduler_config
        : null;
      if (existingSched && Object.hasOwn(existingSched, "enable_balance_scheduling")) {
        dropRetiredNames.add(env.name);
      } else if (!hasBrokenAdditionalConfig) {
        const boolVal = parseStrictBoolEnv(rawVal);
        if (boolVal !== null) {
          dropRetiredNames.add(env.name);
          retiredMigrations.push({
            targetLabel: `scheduler_config.enable_balance_scheduling=${boolVal}`,
            apply: (target) => {
              const sched = isPlainObject(target.scheduler_config) ? target.scheduler_config : {};
              if (!Object.hasOwn(sched, "enable_balance_scheduling")) {
                sched.enable_balance_scheduling = boolVal;
                target.scheduler_config = sched;
              }
            },
          });
        }
      }
      continue;
    }

    if (env.name === "DYNAMIC_EPLB") {
      const existingEplb = isPlainObject(existingAdditional.eplb_config)
        ? existingAdditional.eplb_config
        : null;
      const hasEnableEplbFlag = tokenized.serveArgs.some(
        (t) => normalizeLongFlag(t.value.split("=")[0] ?? "") === "--enable-eplb",
      );
      const alreadyConfigured =
        hasEnableEplbFlag ||
        parsed.couplingInput.dynamicEplb === true ||
        (existingEplb !== null && Object.hasOwn(existingEplb, "mode"));
      if (parseStrictBoolEnv(rawVal) === false || alreadyConfigured) {
        dropRetiredNames.add(env.name);
      }
    }
  }
  if (dropRetiredNames.size > 0) {
    const retiredList = [...dropRetiredNames].join(", ");
    const migratedNote =
      retiredMigrations.length > 0
        ? `，并已将原取值迁移至 --additional-config（${retiredMigrations.map((m) => m.targetLabel).join(", ")}）`
        : "";
    changes.push({
      id: "fix-strip-retired-envs",
      scope,
      evidenceLevel: "C",
      title:
        retiredMigrations.length > 0
          ? `迁移并清理已退役环境变量（${dropRetiredNames.size} 项）`
          : `清理已退役环境变量（${dropRetiredNames.size} 项）`,
      detail: `移除当前版本 0 读取的退役变量：${retiredList}${migratedNote}。`,
      sourceFindingId: "d5-retired-ascend-env-var",
    });
  }

  // 4. VLLM_LOGGING_LEVEL=DEBUG -> INFO
  const downgradeDebugLog =
    findingIds.has("env-debug-logging-latency") &&
    parsed.envVars.VLLM_LOGGING_LEVEL?.trim().toUpperCase() === "DEBUG";
  if (downgradeDebugLog) {
    changes.push({
      id: "fix-debug-logging-to-info",
      scope,
      evidenceLevel: "C",
      title: "VLLM_LOGGING_LEVEL=DEBUG → INFO",
      detail: "消除 DEBUG 模式下每步显存查询与 ACLGraph data_ptr 校验带来的热路径时延恶化。",
      sourceFindingId: "env-debug-logging-latency",
    });
  }

  // 5. Clear recompute_scheduler_enable on Prefill (kv_producer) node (only when --additional-config JSON is valid)
  const clearRecomputeOnP =
    !hasBrokenAdditionalConfig &&
    (findingIds.has("d4-recompute-scheduler-p-node-disable") ||
      findingIds.has("d4-recompute-scheduler-non-d-node-error")) &&
    (scope === "prefill" || report.effectiveInput.kvRole === "kv_producer");
  if (clearRecomputeOnP) {
    changes.push({
      id: "fix-clear-p-node-recompute-scheduler",
      scope,
      evidenceLevel: "C",
      title: "Prefill 节点清理 recompute_scheduler_enable",
      detail: "重计算调度器仅适用于 Decode 节点，从 Prefill 端 --additional-config 中安全移除。",
      sourceFindingId: findingIds.has("d4-recompute-scheduler-non-d-node-error")
        ? "d4-recompute-scheduler-non-d-node-error"
        : "d4-recompute-scheduler-p-node-disable",
    });
  }

  // 6. Align enable_npugraph_ex: false on 310P (only when --additional-config JSON is valid)
  const disableNpugraphExOn310p =
    !hasBrokenAdditionalConfig &&
    report.hardwareFamily === "310P" &&
    (findingIds.has("d5-310p-npugraph-ex-downgrade") || findingIds.has("doc-310p-npugraph-ex-minimal"));
  if (disableNpugraphExOn310p) {
    changes.push({
      id: "fix-310p-disable-npugraph-ex",
      scope,
      evidenceLevel: "C",
      title: "310P 对齐 enable_npugraph_ex: false",
      detail:
        "Atlas 300I DUO 不支持 NPUGRAPH_EX，将 ascend_compilation_config.enable_npugraph_ex 显式置为 false。",
      sourceFindingId: findingIds.has("d5-310p-npugraph-ex-downgrade")
        ? "d5-310p-npugraph-ex-downgrade"
        : "doc-310p-npugraph-ex-minimal",
    });
  }

  if (changes.length === 0) return noOp;

  const envPolicy: EnvRewritePolicy = {
    renameCudaToAscend,
    downgradeDebugLog,
    dropRetiredNames,
  };

  // Rewrite preamble statements
  const { pieces: preamblePieces, droppedStmtIndices } = rewritePreambleStatements(
    tokenized.preambleStmts,
    tokenized.serveLeadingConj,
    envPolicy,
  );

  // Rewrite serve inline prefix assigns, env wrapper, and docker wrapper
  const nextPrefixAssigns: string[] = [];
  for (const tok of tokenized.servePrefixAssigns) {
    const rewritten = rewriteEnvAssignRaw(tok.raw, tok.value, envPolicy);
    if (rewritten !== null) nextPrefixAssigns.push(rewritten);
  }

  const nextEnvWrapper: string[] = [];
  for (const tok of tokenized.serveEnvWrapperTokens) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok.value)) {
      const rewritten = rewriteEnvAssignRaw(tok.raw, tok.value, envPolicy);
      if (rewritten !== null) nextEnvWrapper.push(rewritten);
    } else {
      nextEnvWrapper.push(tok.raw);
    }
  }
  if (nextEnvWrapper.length === 1 && nextEnvWrapper[0] === "env") {
    nextEnvWrapper.length = 0;
  }

  const nextLaunchWrappers = rewriteDockerWrapperTokens(tokenized.serveLaunchWrapperTokens, envPolicy);

  // Prepare --additional-config JSON mutation ONLY when needed and existing JSON is intact
  const mutateAdditional =
    !hasBrokenAdditionalConfig &&
    (clearRecomputeOnP || disableNpugraphExOn310p || retiredMigrations.length > 0);
  let nextAdditional: Record<string, unknown> | null = null;
  if (mutateAdditional) {
    nextAdditional = parsed.additionalConfig ? cloneRecordWithUnsafeInts(parsed.additionalConfig) : {};
    for (const mig of retiredMigrations) {
      mig.apply(nextAdditional);
    }
    if (clearRecomputeOnP) {
      delete nextAdditional.recompute_scheduler_enable;
      if (isPlainObject(nextAdditional.scheduler_config)) {
        delete nextAdditional.scheduler_config.recompute_scheduler_enable;
        if (Object.keys(nextAdditional.scheduler_config).length === 0) {
          delete nextAdditional.scheduler_config;
        }
      }
    }
    if (disableNpugraphExOn310p) {
      const comp = isPlainObject(nextAdditional.ascend_compilation_config)
        ? nextAdditional.ascend_compilation_config
        : {};
      comp.enable_npugraph_ex = false;
      if (comp.enable_static_kernel === true) delete comp.enable_static_kernel;
      if (comp.enable_super_kernel === true) delete comp.enable_super_kernel;
      nextAdditional.ascend_compilation_config = comp;
    }
  }

  const mkSynthToken = (v: string): RawShellToken => ({ value: v, raw: quoteShellArg(v) });
  const rewrittenArgs: RawShellToken[] = [];
  let sawDtypeFlag = false;
  let emittedAdditional = false;

  const isDroppedDottedAdditional = (normFlag: string): boolean => {
    if (!mutateAdditional || !normFlag.startsWith("--additional-config.")) return false;
    const path = normFlag.slice("--additional-config.".length).replace(/\+$/, "");
    if (
      clearRecomputeOnP &&
      (path === "recompute_scheduler_enable" || path === "scheduler_config.recompute_scheduler_enable")
    ) {
      return true;
    }
    if (
      disableNpugraphExOn310p &&
      (path === "ascend_compilation_config.enable_npugraph_ex" ||
        path === "ascend_compilation_config.enable_static_kernel" ||
        path === "ascend_compilation_config.enable_super_kernel")
    ) {
      return true;
    }
    return false;
  };

  for (let i = 0; i < tokenized.serveArgs.length; i += 1) {
    const entry = tokenized.serveArgs[i]!;
    const tok = entry.value;
    const eqIdx = tok.indexOf("=");
    const rawFlag = tok.startsWith("-") && eqIdx > 0 ? tok.slice(0, eqIdx) : tok;
    const normFlag = normalizeLongFlag(rawFlag);

    if (fix310pDtype && normFlag === "--dtype") {
      sawDtypeFlag = true;
      if (eqIdx > 0) {
        rewrittenArgs.push(mkSynthToken("--dtype=float16"));
      } else {
        rewrittenArgs.push(entry, mkSynthToken("float16"));
        if (i + 1 < tokenized.serveArgs.length && !tokenized.serveArgs[i + 1]!.value.startsWith("-")) {
          i += 1;
        }
      }
      continue;
    }

    if (mutateAdditional && normFlag === "--additional-config") {
      if (eqIdx < 0 && i + 1 < tokenized.serveArgs.length) i += 1;
      if (!emittedAdditional && nextAdditional && Object.keys(nextAdditional).length > 0) {
        rewrittenArgs.push(
          mkSynthToken("--additional-config"),
          mkSynthToken(stringifyJsonWithUnsafeInts(nextAdditional)),
        );
        emittedAdditional = true;
      }
      continue;
    }

    if (isDroppedDottedAdditional(normFlag)) {
      if (eqIdx < 0 && i + 1 < tokenized.serveArgs.length) i += 1;
      continue;
    }

    rewrittenArgs.push(entry);
  }

  if (fix310pDtype && !sawDtypeFlag) {
    rewrittenArgs.push(mkSynthToken("--dtype"), mkSynthToken("float16"));
  }
  if (mutateAdditional && !emittedAdditional && nextAdditional && Object.keys(nextAdditional).length > 0) {
    rewrittenArgs.push(
      mkSynthToken("--additional-config"),
      mkSynthToken(stringifyJsonWithUnsafeInts(nextAdditional)),
    );
  }

  // Format serve command cleanly preserving multiline readability when appropriate
  const hadMultilineServe = /\\\s*\n/.test(originalCommand);
  const segments: string[] = [];
  const headParts = [...nextPrefixAssigns, ...nextLaunchWrappers, ...nextEnvWrapper, ...tokenized.prefix];
  let idx = 0;
  if (rewrittenArgs[0] && !rewrittenArgs[0].value.startsWith("-")) {
    headParts.push(rewrittenArgs[0].raw);
    idx = 1;
  }
  segments.push(headParts.join(" "));
  while (idx < rewrittenArgs.length) {
    const curTok = rewrittenArgs[idx]!;
    const nextTok = rewrittenArgs[idx + 1];
    if (
      curTok.value.startsWith("-") &&
      !curTok.value.includes("=") &&
      nextTok !== undefined &&
      !nextTok.value.startsWith("-")
    ) {
      segments.push(`  ${curTok.raw} ${nextTok.raw}`);
      idx += 2;
    } else {
      segments.push(`  ${curTok.raw}`);
      idx += 1;
    }
  }

  const serveCmd =
    hadMultilineServe || segments.length > 2
      ? segments.join(" \\\n")
      : segments.map((s) => s.trim()).join(" ");

  const serveOrigIdx = tokenized.preambleStmts.length;
  const allOutStmts: EmittedAstPiece[] = [
    ...preamblePieces,
    {
      leadingConj: preamblePieces.length === 0 ? "" : tokenized.serveLeadingConj,
      terminator: tokenized.serveTerminator,
      raw: serveCmd,
      origStmtIdx: serveOrigIdx,
    },
    ...tokenized.trailingStmts.map((st, tIdx) => ({
      ...st,
      origStmtIdx: serveOrigIdx + 1 + tIdx,
    })),
  ];

  // Re-attach preserved standalone comments to their original statement positions
  const comments = extractStandaloneComments(originalCommand);
  let out = "";
  let carriedComments: string[] = [];
  let lastCollectedOrigIdx = -1;

  for (let sIdx = 0; sIdx < allOutStmts.length; sIdx += 1) {
    const curStmt = allOutStmts[sIdx]!;
    // Collect any comments belonging to dropped statements before curStmt
    for (let orig = lastCollectedOrigIdx + 1; orig <= curStmt.origStmtIdx; orig += 1) {
      const cLines = comments.beforeStmt.get(orig);
      if (cLines && cLines.length > 0) {
        if (orig === curStmt.origStmtIdx || droppedStmtIndices.has(orig)) {
          carriedComments.push(...cLines);
        }
      }
    }
    lastCollectedOrigIdx = curStmt.origStmtIdx;

    if (sIdx > 0) {
      const prevStmt = allOutStmts[sIdx - 1]!;
      if (curStmt.leadingConj === "&&") out += " && ";
      else if (curStmt.leadingConj === "||") out += " || ";
      else if (prevStmt.terminator === "&") out += " & ";
      else if (prevStmt.terminator === ";") out += "; ";
      else out += "\n";
    }

    if (carriedComments.length > 0) {
      if (out.length > 0 && !out.endsWith("\n")) {
        out += "\n";
      }
      out += `${carriedComments.join("\n")}\n`;
      carriedComments = [];
    }

    out += curStmt.raw;
  }

  const finalStmt = allOutStmts[allOutStmts.length - 1];
  if (finalStmt?.terminator === "&") {
    out += " &";
  }
  if (comments.trailing.length > 0) {
    out += `${out.length > 0 ? "\n" : ""}${comments.trailing.join("\n")}`;
  }

  if (out === originalCommand) return noOp;

  return {
    hasChanges: true,
    originalCommand,
    fixedCommand: out,
    changes,
    diffLines: computeCommandDiff(originalCommand, out),
  };
}

/**
 * Plan deterministic `[C]` safe autofixes for a P/D dual-instance ConfigDoctor report.
 */
export function planSafePdDoctorFix(report: PdConfigDoctorReport): SafePdFixPlan {
  const prefill = planSafeSingleDoctorFix(report.prefill, "prefill");
  const decode = planSafeSingleDoctorFix(report.decode, "decode");
  const changes = [...prefill.changes, ...decode.changes];
  return {
    hasChanges: prefill.hasChanges || decode.hasChanges,
    prefill,
    decode,
    changes,
  };
}
