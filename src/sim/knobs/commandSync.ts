import {
  type ParsedVllmServeCommand,
  parseVllmServeCommand,
  stringifyJsonWithUnsafeInts,
} from "../doctor/cliParser";
import { ASCEND_KNOB_CATALOG, getKnobById } from "./ascendKnobCatalog";
import {
  createRawJsonLiteral,
  evaluateKnobRecipe,
  isRawJsonLiteral,
  parseLosslessJson,
  stringifyLosslessJson,
} from "./knobConflictEngine";
import type { AscendKnobSpec, KnobSandboxContext, KnobSelectionMap, KnobVersionTarget } from "./types";

export interface ExtractedCommandKnobs {
  readonly selections: Record<string, string | number | boolean>;
  readonly matchedKnobIds: readonly string[];
  readonly parsedCommand: ParsedVllmServeCommand;
}

export interface MergeKnobsOptions {
  readonly removedKnobIds?: ReadonlySet<string> | readonly string[] | undefined;
  readonly initialContext?: KnobSandboxContext | undefined;
}

export interface MergedCommandResult {
  readonly commandText: string;
  readonly additionalConfigObj: Record<string, unknown>;
  readonly patchedItems: readonly string[];
  readonly removedItems: readonly string[];
  readonly usedFallbackTemplate: boolean;
}

interface ShellTokenSpan {
  readonly raw: string;
  readonly unquoted: string;
  readonly start: number;
  readonly end: number;
}

interface ShellStatementSpan {
  readonly start: number;
  readonly end: number;
  readonly tokens: readonly ShellTokenSpan[];
}

interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
}

const SAFE_UNQUOTED_SHELL_RE = /^[A-Za-z0-9_./:@,+-]+$/;
const ENV_ASSIGN_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
const PURE_INT_RE = /^[+-]?\d+$/;
const PURE_FLOAT_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function shellQuote(val: string): string {
  if (val.length === 0) return "''";
  if (SAFE_UNQUOTED_SHELL_RE.test(val)) return val;
  return `'${val.replace(/'/g, `'"'"'`)}'`;
}

function unquoteShellWord(raw: string): string {
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i] ?? "";
    if (ch === "'") {
      i += 1;
      while (i < raw.length && raw[i] !== "'") {
        out += raw[i] ?? "";
        i += 1;
      }
      if (i < raw.length) i += 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < raw.length && raw[i] !== '"') {
        const dc = raw[i] ?? "";
        const dn = raw[i + 1] ?? "";
        if (dc === "\\" && (dn === '"' || dn === "\\" || dn === "$" || dn === "`")) {
          out += dn;
          i += 2;
          continue;
        }
        out += dc;
        i += 1;
      }
      if (i < raw.length) i += 1;
      continue;
    }
    if (ch === "\\" && i + 1 < raw.length) {
      out += raw[i + 1] ?? "";
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val) && !isRawJsonLiteral(val);
}

function deepCloneJson(value: unknown): unknown {
  if (isRawJsonLiteral(value)) return value;
  if (Array.isArray(value)) return value.map((item) => deepCloneJson(item));
  if (isPlainRecord(value)) {
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      copy[k] = deepCloneJson(v);
    }
    return copy;
  }
  return value;
}

const LOG_TIMESTAMP_PREFIX_RE =
  /^\s*\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\s+(?:\[[^\]]+\]\s*)*(?:INFO|WARNING|WARN|DEBUG)?\s*(?=(?:(?:(?:\/[^\s]+\/)?(?:nohup|setsid|env|numactl|sudo|timeout|stdbuf|docker)\s+)*(?:(?:\/[^\s]+\/)?vllm\s+serve|(?:\/[^\s]+\/)?python3?(?:\.\d+)?\s+-m\s+vllm\.|export\s+[A-Z0-9_]+=|[A-Za-z_][A-Za-z0-9_]*=)))/i;

function stripLeadingLogTimestamps(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(LOG_TIMESTAMP_PREFIX_RE, ""))
    .join("\n")
    .trim();
}

function getNestedValue(root: Readonly<Record<string, unknown>>, dotPath: string): unknown {
  const parts = dotPath.split(".");
  let cur: unknown = root;
  for (const part of parts) {
    if (!isPlainRecord(cur) || !Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

function setNestedValue(root: Record<string, unknown>, dotPath: string, value: unknown): void {
  const parts = dotPath.split(".");
  let cur = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    const existing = cur[key];
    if (!isPlainRecord(existing)) {
      cur[key] = {};
    }
    cur = cur[key] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]!] = value;
}

function deleteNestedValue(root: Record<string, unknown>, dotPath: string): boolean {
  const parts = dotPath.split(".");
  const trail: Array<{ obj: Record<string, unknown>; key: string }> = [];
  let cur: unknown = root;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!;
    if (!isPlainRecord(cur) || !Object.hasOwn(cur, key)) return false;
    trail.push({ obj: cur, key });
    cur = cur[key];
  }
  const leafKey = parts[parts.length - 1]!;
  if (!isPlainRecord(cur) || !Object.hasOwn(cur, leafKey)) return false;
  delete cur[leafKey];
  for (let i = trail.length - 1; i >= 0; i -= 1) {
    const { obj, key } = trail[i]!;
    const child = obj[key];
    if (isPlainRecord(child) && Object.keys(child).length === 0) {
      delete obj[key];
    } else {
      break;
    }
  }
  return true;
}

function scanShellStatements(source: string): ShellStatementSpan[] {
  const statements: ShellStatementSpan[] = [];
  let tokens: ShellTokenSpan[] = [];
  let stmtStart = -1;
  let stmtEnd = 0;

  let curStart = -1;
  let quote: "'" | '"' | null = null;
  let i = 0;

  const flushToken = (endIdx: number) => {
    if (curStart < 0) return;
    const raw = source.slice(curStart, endIdx);
    if (raw.length > 0) {
      if (stmtStart < 0) stmtStart = curStart;
      stmtEnd = endIdx;
      tokens.push({ raw, unquoted: unquoteShellWord(raw), start: curStart, end: endIdx });
    }
    curStart = -1;
  };

  const flushStatement = () => {
    if (tokens.length > 0 && stmtStart >= 0) {
      statements.push({ start: stmtStart, end: stmtEnd, tokens });
    }
    tokens = [];
    stmtStart = -1;
    stmtEnd = 0;
  };

  while (i < source.length) {
    const ch = source[i] ?? "";
    const next = source[i + 1] ?? "";

    if (quote === "'") {
      if (ch === "'") quote = null;
      i += 1;
      continue;
    }

    if (quote === '"') {
      if (ch === "\\" && i + 1 < source.length) {
        i += 2;
        continue;
      }
      if (ch === '"') quote = null;
      i += 1;
      continue;
    }

    // Backslash line continuation outside quotes: acts as whitespace within the same statement
    if (ch === "\\" && (next === "\n" || (next === "\r" && source[i + 2] === "\n"))) {
      flushToken(i);
      i += next === "\r" ? 3 : 2;
      continue;
    }

    if (ch === "\\" && i + 1 < source.length) {
      if (curStart < 0) curStart = i;
      i += 2;
      continue;
    }

    if (ch === "'" || ch === '"') {
      if (curStart < 0) curStart = i;
      quote = ch;
      i += 1;
      continue;
    }

    if (ch === "#" && curStart < 0) {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }

    if (ch === "\n" || ch === ";") {
      flushToken(i);
      flushStatement();
      i += 1;
      continue;
    }

    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      flushToken(i);
      flushStatement();
      i += 2;
      continue;
    }

    if (/\s/.test(ch)) {
      flushToken(i);
      i += 1;
      continue;
    }

    if (curStart < 0) curStart = i;
    i += 1;
  }

  flushToken(source.length);
  flushStatement();
  return statements;
}

const VLLM_BIN_RE = /(?:^|\/)vllm$/;
const PYTHON_BIN_RE = /(?:^|\/)python3?(?:\.\d+)?$/;
const SHELL_REDIR_TOKEN_RE = /^(?:\d*(?:>>?|<<?|<>|>&|<&)|&>>?|&)$/;

const NUMACTL_VALUE_FLAGS = new Set([
  "-C",
  "--physcpubind",
  "-N",
  "--cpunodebind",
  "-m",
  "--membind",
  "-i",
  "--interleave",
  "-p",
  "--preferred",
  "-c",
  "--cpubind",
]);

const DOCKER_VALUE_FLAGS = new Set([
  "-e",
  "--env",
  "--env-file",
  "-v",
  "--volume",
  "--mount",
  "-p",
  "--publish",
  "-u",
  "--user",
  "-w",
  "--workdir",
  "--name",
  "--network",
  "--net",
  "--device",
  "--shm-size",
  "--entrypoint",
  "--ipc",
  "--pid",
  "--ulimit",
  "--gpus",
  "--runtime",
  "--label",
  "-l",
  "-h",
  "--hostname",
]);

function isServeHeadAt(tokens: readonly ShellTokenSpan[], idx: number): boolean {
  const head = tokens[idx]?.unquoted ?? "";
  const second = tokens[idx + 1]?.unquoted ?? "";
  const third = tokens[idx + 2]?.unquoted ?? "";
  if (VLLM_BIN_RE.test(head) && second === "serve") return true;
  if (PYTHON_BIN_RE.test(head) && second === "-m" && third.startsWith("vllm.")) return true;
  return false;
}

function findServeCommandOffset(tokens: readonly ShellTokenSpan[]): number {
  let t = 0;
  let guard = 0;
  while (t < tokens.length && guard < 32) {
    guard += 1;
    while (t < tokens.length && ENV_ASSIGN_RE.test(tokens[t]!.unquoted)) t += 1;
    if (t >= tokens.length) return -1;
    if (isServeHeadAt(tokens, t)) return t;

    const word = tokens[t]!.unquoted;
    const base = word.includes("/") ? word.slice(word.lastIndexOf("/") + 1) : word;

    if (base === "nohup" || base === "setsid") {
      t += 1;
      if (tokens[t]?.unquoted === "--") t += 1;
      continue;
    }
    if (base === "env") {
      t += 1;
      while (t < tokens.length) {
        const arg = tokens[t]!.unquoted;
        if (arg === "--") {
          t += 1;
          break;
        }
        if (arg === "-u" || arg === "-C" || arg === "--unset" || arg === "--chdir") {
          t += 2;
          continue;
        }
        if (arg.startsWith("-")) {
          t += 1;
          continue;
        }
        if (ENV_ASSIGN_RE.test(arg)) {
          t += 1;
          continue;
        }
        break;
      }
      continue;
    }
    if (base === "numactl") {
      t += 1;
      while (t < tokens.length) {
        const arg = tokens[t]!.unquoted;
        if (arg === "--") {
          t += 1;
          break;
        }
        if (NUMACTL_VALUE_FLAGS.has(arg)) {
          t += 2;
          continue;
        }
        if (arg.startsWith("-")) {
          t += 1;
          continue;
        }
        break;
      }
      continue;
    }
    if (base === "sudo") {
      t += 1;
      while (t < tokens.length && tokens[t]!.unquoted.startsWith("-")) {
        const arg = tokens[t]!.unquoted;
        t += arg === "-u" || arg === "-g" ? 2 : 1;
      }
      continue;
    }
    if (base === "stdbuf" || base === "timeout") {
      t += 1;
      while (t < tokens.length && tokens[t]!.unquoted.startsWith("-")) {
        const arg = tokens[t]!.unquoted;
        t += arg === "-i" || arg === "-o" || arg === "-e" || arg === "-s" || arg === "-k" ? 2 : 1;
      }
      if (base === "timeout" && t < tokens.length && /^\d+(?:\.\d+)?[smhd]?$/.test(tokens[t]!.unquoted)) {
        t += 1;
      }
      continue;
    }
    if (base === "docker" || base === "podman") {
      const sub = tokens[t + 1]?.unquoted;
      if (sub === "run" || sub === "exec") {
        t += 2;
        while (t < tokens.length) {
          const arg = tokens[t]!.unquoted;
          if (arg === "--") {
            t += 1;
            break;
          }
          if (DOCKER_VALUE_FLAGS.has(arg)) {
            t += 2;
            continue;
          }
          if (arg.startsWith("-")) {
            t += 1;
            continue;
          }
          // Skip container name / image name positional argument
          t += 1;
          break;
        }
        continue;
      }
    }
    return -1;
  }
  return -1;
}

function findServeStatementIndex(statements: readonly ShellStatementSpan[]): number {
  for (let idx = 0; idx < statements.length; idx += 1) {
    if (findServeCommandOffset(statements[idx]!.tokens) >= 0) return idx;
  }
  return -1;
}

function findTrailingRedirInsertPosition(
  source: string,
  serveStmt: ShellStatementSpan,
  serveCmdOffset: number,
): number {
  const toks = serveStmt.tokens;
  let cutIdx = toks.length;
  for (let i = serveCmdOffset; i < toks.length; i += 1) {
    const u = toks[i]!.unquoted;
    if (SHELL_REDIR_TOKEN_RE.test(u) || /^\d*(?:>>?|<<?|&>>?)/.test(u)) {
      cutIdx = i;
      break;
    }
  }
  if (cutIdx < toks.length) {
    let pos = toks[cutIdx]!.start;
    while (pos > serveStmt.start && (source[pos - 1] === " " || source[pos - 1] === "\t")) {
      pos -= 1;
    }
    return pos;
  }
  return serveStmt.end;
}

function coerceExtractedKnobValue(
  spec: AscendKnobSpec,
  rawVal: unknown,
): string | number | boolean | undefined {
  if (rawVal === undefined || rawVal === null) return undefined;

  if (isRawJsonLiteral(rawVal)) {
    return stringifyLosslessJson(rawVal);
  }

  if (spec.valueType === "json") {
    if (typeof rawVal === "string") return rawVal;
    if (typeof rawVal === "object") return stringifyLosslessJson(rawVal);
    if (typeof rawVal === "number" || typeof rawVal === "boolean") return rawVal;
    return undefined;
  }

  if (spec.valueType === "bool") {
    if (typeof rawVal === "boolean") return rawVal;
    if (typeof rawVal === "number") {
      if (rawVal === 1) return true;
      if (rawVal === 0) return false;
      return rawVal;
    }
    if (typeof rawVal === "string") {
      const lower = rawVal.trim().toLowerCase();
      if (lower === "true" || lower === "1") return true;
      if (lower === "false" || lower === "0") return false;
      return rawVal;
    }
    return undefined;
  }

  if (spec.valueType === "int") {
    if (typeof rawVal === "number") return rawVal;
    if (typeof rawVal === "string") {
      const trimmed = rawVal.trim();
      if (PURE_INT_RE.test(trimmed)) {
        const num = Number(trimmed);
        return Number.isSafeInteger(num) ? num : trimmed;
      }
      return rawVal;
    }
    if (typeof rawVal === "boolean") return rawVal;
    return undefined;
  }

  if (spec.valueType === "float") {
    if (typeof rawVal === "number") return rawVal;
    if (typeof rawVal === "string") {
      const trimmed = rawVal.trim();
      if (PURE_FLOAT_RE.test(trimmed)) {
        const num = Number(trimmed);
        return Number.isFinite(num) ? num : trimmed;
      }
      return rawVal;
    }
    if (typeof rawVal === "boolean") return rawVal;
    return undefined;
  }

  if (spec.valueType === "enum") {
    const expectsNum = spec.recommendedValues.some((rv) => typeof rv.value === "number");
    if (expectsNum && typeof rawVal === "string" && PURE_INT_RE.test(rawVal.trim())) {
      const num = Number(rawVal.trim());
      if (Number.isSafeInteger(num)) return num;
    }
    if (typeof rawVal === "string" || typeof rawVal === "number" || typeof rawVal === "boolean") {
      return rawVal;
    }
    return undefined;
  }

  if (typeof rawVal === "string" || typeof rawVal === "number" || typeof rawVal === "boolean") {
    return String(rawVal);
  }
  return undefined;
}

function normalizeCliFlagName(rawFlag: string): string {
  if (!rawFlag.startsWith("--")) return rawFlag;
  const dotIdx = rawFlag.indexOf(".");
  if (dotIdx > 2) {
    return `--${rawFlag.slice(2, dotIdx).replace(/_/g, "-")}${rawFlag.slice(dotIdx)}`;
  }
  return `--${rawFlag.slice(2).replace(/_/g, "-")}`;
}

function findFlagValueInTokens(
  tokens: readonly ShellTokenSpan[],
  aliases: readonly string[],
): string | undefined {
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!.unquoted;
    const eqIdx = tok.startsWith("--") ? tok.indexOf("=") : -1;
    const tokFlag = eqIdx > 2 ? tok.slice(0, eqIdx) : tok;
    const normTokFlag = normalizeCliFlagName(tokFlag);
    for (const alias of aliases) {
      const normAlias = normalizeCliFlagName(alias);
      if (eqIdx < 0 && normTokFlag === normAlias) {
        return tokens[i + 1]?.unquoted;
      }
      if (eqIdx > 2 && normTokFlag === normAlias) {
        return tok.slice(eqIdx + 1);
      }
      if (tok.startsWith(`${alias}=`)) {
        return tok.slice(alias.length + 1);
      }
    }
  }
  return undefined;
}

function hasBoolFlagInTokens(
  tokens: readonly ShellTokenSpan[],
  flag: string,
  negFlag?: string,
): boolean | undefined {
  let state: boolean | undefined;
  const normFlag = normalizeCliFlagName(flag);
  const normNeg = negFlag ? normalizeCliFlagName(negFlag) : undefined;
  for (const tok of tokens) {
    const eqIdx = tok.unquoted.startsWith("--") ? tok.unquoted.indexOf("=") : -1;
    const tokFlag = eqIdx > 2 ? tok.unquoted.slice(0, eqIdx) : tok.unquoted;
    const normTok = normalizeCliFlagName(tokFlag);
    if (eqIdx < 0 && normTok === normFlag) state = true;
    else if (eqIdx < 0 && normNeg && normTok === normNeg) state = false;
    else if (eqIdx > 2 && normTok === normFlag) {
      const lower = tok.unquoted.slice(eqIdx + 1).toLowerCase();
      if (lower === "true" || lower === "1") state = true;
      else if (lower === "false" || lower === "0") state = false;
    }
  }
  return state;
}

function parseJsonObjectSafe(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = parseLosslessJson(raw, (source, floatVal, isIntToken) => {
      if (isIntToken && (!Number.isSafeInteger(floatVal) || !Number.isFinite(floatVal))) {
        return createRawJsonLiteral(source, { isIntToken: true, floatVal });
      }
      return floatVal;
    });
    return isPlainRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function cloneParsedCliJsonObject(
  parsedObj: Readonly<Record<string, unknown>> | null,
): Record<string, unknown> {
  if (!parsedObj) return {};
  return (
    parseJsonObjectSafe(stringifyJsonWithUnsafeInts(parsedObj)) ??
    (deepCloneJson(parsedObj) as Record<string, unknown>)
  );
}

/**
 * Extracts matching Ascend knob selections from a raw `vllm serve` shell command/script,
 * reusing `parseVllmServeCommand` + `ASCEND_KNOB_CATALOG`.
 */
export function extractKnobSelectionsFromCommand(
  commandText: string,
  version?: KnobVersionTarget,
): ExtractedCommandKnobs {
  const normalizedCommand = stripLeadingLogTimestamps(commandText);
  const parsedCommand = parseVllmServeCommand(normalizedCommand, version ? { version } : undefined);
  const losslessAdditionalConfig = parsedCommand.additionalConfig
    ? cloneParsedCliJsonObject(parsedCommand.additionalConfig)
    : null;
  const selections: Record<string, string | number | boolean> = {};
  const matchedKnobIds: string[] = [];

  const record = (knobId: string, val: string | number | boolean | undefined) => {
    if (val === undefined) return;
    if (!Object.hasOwn(selections, knobId)) {
      matchedKnobIds.push(knobId);
    }
    selections[knobId] = val;
  };

  const statements = scanShellStatements(normalizedCommand);
  const serveIdx = findServeStatementIndex(statements);
  const serveTokens = serveIdx >= 0 ? statements[serveIdx]!.tokens : [];

  for (const spec of ASCEND_KNOB_CATALOG) {
    if (spec.entryKind === "env") {
      if (Object.hasOwn(parsedCommand.envVars, spec.name)) {
        const coerced = coerceExtractedKnobValue(spec, parsedCommand.envVars[spec.name]);
        record(spec.id, coerced);
      }
      continue;
    }

    if (spec.entryKind === "additional_config") {
      if (!losslessAdditionalConfig) continue;
      const dotPath = spec.jsonPath ?? spec.name;
      const raw = getNestedValue(losslessAdditionalConfig, dotPath);
      if (raw !== undefined) {
        const coerced = coerceExtractedKnobValue(spec, raw);
        record(spec.id, coerced);
      }
      continue;
    }

    if (spec.entryKind === "cli_core") {
      switch (spec.id) {
        case "cli_kv_cache_dtype": {
          if (parsedCommand.rawKvCacheDtype !== undefined) {
            record(spec.id, parsedCommand.rawKvCacheDtype);
          }
          break;
        }
        case "cli_max_num_batched_tokens": {
          if (parsedCommand.couplingInput.maxNumBatchedTokens !== undefined) {
            record(spec.id, parsedCommand.couplingInput.maxNumBatchedTokens);
          }
          break;
        }
        case "cli_max_num_seqs": {
          if (parsedCommand.couplingInput.maxNumSeqs !== undefined) {
            record(spec.id, parsedCommand.couplingInput.maxNumSeqs);
          }
          break;
        }
        case "cli_gpu_memory_utilization": {
          if (parsedCommand.gpuMemoryUtilization !== undefined) {
            record(spec.id, parsedCommand.gpuMemoryUtilization);
          }
          break;
        }
        case "cli_quantization": {
          if (parsedCommand.rawQuantization !== undefined) {
            record(spec.id, parsedCommand.rawQuantization);
          }
          break;
        }
        case "cli_shutdown_timeout": {
          const rawVal = findFlagValueInTokens(serveTokens, ["--shutdown-timeout"]);
          if (rawVal !== undefined) {
            record(spec.id, coerceExtractedKnobValue(spec, rawVal));
          }
          break;
        }
        case "cli_enable_eplb": {
          const flagState = hasBoolFlagInTokens(serveTokens, "--enable-eplb", "--no-enable-eplb");
          if (flagState !== undefined) {
            record(spec.id, flagState);
          }
          break;
        }
        case "cli_kv_transfer_connector": {
          const kv = parsedCommand.kvTransferConfig;
          if (kv && typeof kv.kv_connector === "string" && kv.kv_connector.trim().length > 0) {
            if (
              kv.kv_connector === "MultiConnector" &&
              isPlainRecord(kv.kv_connector_extra_config) &&
              Array.isArray(kv.kv_connector_extra_config.connectors)
            ) {
              const names = kv.kv_connector_extra_config.connectors
                .map((c) => (isPlainRecord(c) && typeof c.kv_connector === "string" ? c.kv_connector : ""))
                .filter(Boolean);
              if (names.includes("MooncakeConnectorV2") && names.includes("PreemptOffloadConnector")) {
                record(spec.id, "MultiConnector(Mooncake+PreemptOffload)");
              } else {
                record(spec.id, kv.kv_connector);
              }
            } else {
              record(spec.id, kv.kv_connector);
            }
          }
          break;
        }
        case "cli_kv_transfer_use_layerwise": {
          const kv = parsedCommand.kvTransferConfig;
          if (kv && isPlainRecord(kv.kv_connector_extra_config)) {
            const direct = kv.kv_connector_extra_config.use_layerwise;
            if (direct !== undefined) {
              record(spec.id, coerceExtractedKnobValue(spec, direct));
            } else if (Array.isArray(kv.kv_connector_extra_config.connectors)) {
              for (const sub of kv.kv_connector_extra_config.connectors) {
                if (
                  isPlainRecord(sub) &&
                  isPlainRecord(sub.kv_connector_extra_config) &&
                  sub.kv_connector_extra_config.use_layerwise !== undefined
                ) {
                  record(
                    spec.id,
                    coerceExtractedKnobValue(spec, sub.kv_connector_extra_config.use_layerwise),
                  );
                  break;
                }
              }
            }
          }
          break;
        }
        case "cli_ec_recv_buffer_tokens": {
          const ecRaw = findFlagValueInTokens(serveTokens, ["--ec-transfer-config"]);
          const ecObj = parseJsonObjectSafe(ecRaw);
          if (ecObj && isPlainRecord(ecObj.ec_connector_extra_config)) {
            const recv = ecObj.ec_connector_extra_config.recv_buffer_tokens;
            if (recv !== undefined) {
              record(spec.id, coerceExtractedKnobValue(spec, recv));
            }
          }
          break;
        }
      }
    }
  }

  return { selections, matchedKnobIds, parsedCommand };
}

function buildRemovalEdit(source: string, spanStart: number, spanEnd: number, stmtStart: number): TextEdit {
  // Check if this span sits on its own indented continuation line
  let lineStart = spanStart;
  while (lineStart > 0 && source[lineStart - 1] !== "\n") {
    lineStart -= 1;
  }
  const beforeOnLine = source.slice(lineStart, spanStart);
  let afterIdx = spanEnd;
  while (afterIdx < source.length && (source[afterIdx] === " " || source[afterIdx] === "\t")) {
    afterIdx += 1;
  }

  // Case A: middle continuation line `  --flag val \\\n`
  if (/^[ \t]+$/.test(beforeOnLine) && source[afterIdx] === "\\" && source[afterIdx + 1] === "\n") {
    return { start: lineStart, end: afterIdx + 2, replacement: "" };
  }

  // Case B: final continuation line preceded by ` \\\n  `
  if (/^[ \t]+$/.test(beforeOnLine) && lineStart > stmtStart) {
    let prev = lineStart - 1; // points at '\n'
    if (prev > 0 && source[prev - 1] === "\r") prev -= 1;
    if (prev > 0 && source[prev - 1] === "\\") {
      prev -= 1;
      while (prev > stmtStart && (source[prev - 1] === " " || source[prev - 1] === "\t")) {
        prev -= 1;
      }
      if (source[afterIdx] === "\n" || afterIdx >= source.length) {
        return { start: prev, end: spanEnd, replacement: "" };
      }
    }
  }

  // Case C: inline removal (consume one adjacent space if available)
  if (spanStart > stmtStart && source[spanStart - 1] === " ") {
    return { start: spanStart - 1, end: spanEnd, replacement: "" };
  }
  if (spanEnd < source.length && source[spanEnd] === " ") {
    return { start: spanStart, end: spanEnd + 1, replacement: "" };
  }
  return { start: spanStart, end: spanEnd, replacement: "" };
}

function buildLineRemovalEdit(source: string, stmtStart: number, stmtEnd: number): TextEdit {
  let lineStart = stmtStart;
  while (lineStart > 0 && source[lineStart - 1] !== "\n") {
    lineStart -= 1;
  }
  let lineEnd = stmtEnd;
  while (lineEnd < source.length && source[lineEnd] !== "\n") {
    lineEnd += 1;
  }
  if (lineEnd < source.length && source[lineEnd] === "\n") {
    lineEnd += 1;
  }
  return { start: lineStart, end: lineEnd, replacement: "" };
}

function applyTextEdits(source: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = source;
  let lastStart = Number.POSITIVE_INFINITY;
  for (const edit of sorted) {
    if (edit.end > lastStart) continue;
    out = `${out.slice(0, edit.start)}${edit.replacement}${out.slice(edit.end)}`;
    lastStart = edit.start;
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

interface FlagMatch {
  readonly flagToken: ShellTokenSpan;
  readonly valueToken?: ShellTokenSpan | undefined;
  readonly inline: boolean;
  readonly matchedAlias: string;
}

function findFlagMatches(
  tokens: readonly ShellTokenSpan[],
  aliases: readonly string[],
  expectsValue: boolean,
): FlagMatch[] {
  const matches: FlagMatch[] = [];
  const normAliases = aliases.map((a) => ({ raw: a, norm: normalizeCliFlagName(a) }));
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    const eqIdx = tok.unquoted.startsWith("--") ? tok.unquoted.indexOf("=") : -1;
    const tokPrefix = eqIdx > 2 ? tok.unquoted.slice(0, eqIdx) : tok.unquoted;
    const normTok = normalizeCliFlagName(tokPrefix);
    for (const alias of normAliases) {
      if (eqIdx < 0 && (tok.unquoted === alias.raw || normTok === alias.norm)) {
        matches.push({
          flagToken: tok,
          valueToken: expectsValue ? tokens[i + 1] : undefined,
          inline: false,
          matchedAlias: tok.unquoted,
        });
        if (expectsValue && tokens[i + 1]) i += 1;
        break;
      }
      if (eqIdx > 2 && normTok === alias.norm) {
        matches.push({
          flagToken: tok,
          valueToken: undefined,
          inline: true,
          matchedAlias: tokPrefix,
        });
        break;
      }
      if (tok.unquoted.startsWith(`${alias.raw}=`)) {
        matches.push({
          flagToken: tok,
          valueToken: undefined,
          inline: true,
          matchedAlias: alias.raw,
        });
        break;
      }
    }
  }
  return matches;
}

function patchOrAppendValueFlag(
  source: string,
  serveStmt: ShellStatementSpan,
  aliases: readonly string[],
  canonicalFlag: string,
  newValue: string | null,
  edits: TextEdit[],
  appends: string[],
): void {
  const matches = findFlagMatches(serveStmt.tokens, aliases, true);
  if (newValue === null) {
    for (const m of matches) {
      const end = m.valueToken ? m.valueToken.end : m.flagToken.end;
      edits.push(buildRemovalEdit(source, m.flagToken.start, end, serveStmt.start));
    }
    return;
  }
  const quoted = shellQuote(newValue);
  if (matches.length === 0) {
    appends.push(`${canonicalFlag} ${quoted}`);
    return;
  }
  const target = matches[matches.length - 1]!;
  // Remove any earlier duplicate flags
  for (let i = 0; i < matches.length - 1; i += 1) {
    const dup = matches[i]!;
    const end = dup.valueToken ? dup.valueToken.end : dup.flagToken.end;
    edits.push(buildRemovalEdit(source, dup.flagToken.start, end, serveStmt.start));
  }
  if (target.inline) {
    const currentVal = target.flagToken.unquoted.slice(target.matchedAlias.length + 1);
    if (currentVal !== newValue) {
      edits.push({
        start: target.flagToken.start,
        end: target.flagToken.end,
        replacement: `${target.matchedAlias}=${quoted}`,
      });
    }
  } else if (target.valueToken) {
    if (target.valueToken.unquoted !== newValue) {
      edits.push({
        start: target.valueToken.start,
        end: target.valueToken.end,
        replacement: quoted,
      });
    }
  } else {
    edits.push({
      start: target.flagToken.start,
      end: target.flagToken.end,
      replacement: `${target.matchedAlias} ${quoted}`,
    });
  }
}

function patchOrAppendBoolFlag(
  source: string,
  serveStmt: ShellStatementSpan,
  flag: string,
  negFlag: string | undefined,
  desired: boolean | null,
  edits: TextEdit[],
  appends: string[],
): void {
  const aliases = negFlag ? [flag, negFlag] : [flag];
  const matches = findFlagMatches(serveStmt.tokens, aliases, false);
  if (desired === null || desired === false) {
    for (const m of matches) {
      edits.push(buildRemovalEdit(source, m.flagToken.start, m.flagToken.end, serveStmt.start));
    }
    return;
  }
  const alreadyEnabled =
    matches.length > 0 &&
    normalizeCliFlagName(matches[matches.length - 1]!.flagToken.unquoted) === normalizeCliFlagName(flag);
  if (alreadyEnabled) return;
  for (const m of matches) {
    edits.push(buildRemovalEdit(source, m.flagToken.start, m.flagToken.end, serveStmt.start));
  }
  appends.push(flag);
}

const CLI_CORE_FLAG_ALIASES: Readonly<Record<string, { flag: string; aliases: readonly string[] }>> = {
  cli_kv_cache_dtype: { flag: "--kv-cache-dtype", aliases: ["--kv-cache-dtype"] },
  cli_max_num_batched_tokens: { flag: "--max-num-batched-tokens", aliases: ["--max-num-batched-tokens"] },
  cli_max_num_seqs: { flag: "--max-num-seqs", aliases: ["--max-num-seqs"] },
  cli_gpu_memory_utilization: { flag: "--gpu-memory-utilization", aliases: ["--gpu-memory-utilization"] },
  cli_quantization: { flag: "--quantization", aliases: ["--quantization", "-q"] },
  cli_shutdown_timeout: { flag: "--shutdown-timeout", aliases: ["--shutdown-timeout"] },
};

/**
 * Performs lossless incremental AST/token/JSON patching of only selected/modified
 * env vars, CLI flags, and `--additional-config` keys onto `baseCommandText`,
 * preserving all healthy user flags (`--model`, `--served-model-name`, `--port`,
 * `--max-model-len`, `ASCEND_RT_VISIBLE_DEVICES`, custom exports, comments, etc.).
 */
export function mergeKnobsIntoBaseCommand(
  baseCommandText: string,
  selections: KnobSelectionMap,
  context: KnobSandboxContext,
  options?: MergeKnobsOptions,
): MergedCommandResult {
  const evalRes = evaluateKnobRecipe(context, selections);
  const normalizedBase = stripLeadingLogTimestamps(baseCommandText);
  if (!normalizedBase) {
    return {
      commandText: evalRes.shellCommand,
      additionalConfigObj: evalRes.additionalConfigObj,
      patchedItems: [],
      removedItems: [],
      usedFallbackTemplate: true,
    };
  }

  const statements = scanShellStatements(normalizedBase);
  const serveIdx = findServeStatementIndex(statements);
  if (serveIdx < 0) {
    return {
      commandText: evalRes.shellCommand,
      additionalConfigObj: evalRes.additionalConfigObj,
      patchedItems: [],
      removedItems: [],
      usedFallbackTemplate: true,
    };
  }

  const parsedBase = parseVllmServeCommand(normalizedBase, { version: context.version });
  const serveStmt = statements[serveIdx]!;
  const serveCmdOffset = Math.max(0, findServeCommandOffset(serveStmt.tokens));
  const removedSet = new Set<string>(options?.removedKnobIds ?? []);
  const edits: TextEdit[] = [];
  const appends: string[] = [];
  const newExports: string[] = [];
  const patchedItems: string[] = [];
  const removedItems: string[] = [];

  // Map valid env exports emitted by evaluateKnobRecipe so version-stripped/invalid knobs are respected
  const validEnvMap = new Map<string, string>();
  for (const expLine of evalRes.envExports) {
    const m = /^export\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(expLine);
    if (m?.[1] !== undefined && m[2] !== undefined) {
      validEnvMap.set(m[1], unquoteShellWord(m[2]));
    }
  }

  // Locate existing env assignments (both standalone `export K=V` and inline `K=V vllm serve`)
  interface EnvSite {
    readonly kind: "export-sole" | "export-multi" | "inline";
    readonly stmt: ShellStatementSpan;
    readonly token: ShellTokenSpan;
    readonly currentVal: string;
  }
  const envSites = new Map<string, EnvSite[]>();
  const addEnvSite = (name: string, site: EnvSite) => {
    const arr = envSites.get(name) ?? [];
    arr.push(site);
    envSites.set(name, arr);
  };

  for (let sIdx = 0; sIdx < statements.length; sIdx += 1) {
    const stmt = statements[sIdx]!;
    const toks = stmt.tokens;
    if (toks[0]?.unquoted === "export" && toks.length >= 2) {
      const assignTokens = toks.slice(1).filter((t) => ENV_ASSIGN_RE.test(t.unquoted));
      for (const tok of assignTokens) {
        const m = ENV_ASSIGN_RE.exec(tok.unquoted);
        if (!m?.[1]) continue;
        addEnvSite(m[1], {
          kind: assignTokens.length === 1 && toks.length === 2 ? "export-sole" : "export-multi",
          stmt,
          token: tok,
          currentVal: m[2] ?? "",
        });
      }
    } else if (sIdx === serveIdx) {
      for (let ti = 0; ti < serveCmdOffset; ti += 1) {
        const tok = toks[ti]!;
        const m = ENV_ASSIGN_RE.exec(tok.unquoted);
        if (!m?.[1]) continue;
        addEnvSite(m[1], { kind: "inline", stmt, token: tok, currentVal: m[2] ?? "" });
      }
    }
  }

  // 1. Patch / remove ENV knobs
  const envKnobsToRemove = new Set<string>();
  for (const spec of ASCEND_KNOB_CATALOG) {
    if (spec.entryKind !== "env") continue;
    const isSelected = Object.hasOwn(selections, spec.id);
    const isValidSelected = validEnvMap.has(spec.name);
    if (removedSet.has(spec.id) || (isSelected && !isValidSelected)) {
      if (envSites.has(spec.name)) {
        envKnobsToRemove.add(spec.name);
      }
      continue;
    }
    if (!isValidSelected) continue;
    const desiredVal = validEnvMap.get(spec.name)!;
    const sites = envSites.get(spec.name);
    if (sites && sites.length > 0) {
      const last = sites[sites.length - 1]!;
      if (last.currentVal !== desiredVal) {
        edits.push({
          start: last.token.start,
          end: last.token.end,
          replacement: `${spec.name}=${shellQuote(desiredVal)}`,
        });
        patchedItems.push(`${spec.name}=${desiredVal}`);
      }
    } else {
      newExports.push(`export ${spec.name}=${shellQuote(desiredVal)}`);
      patchedItems.push(`${spec.name}=${desiredVal}`);
    }
  }

  for (const envName of envKnobsToRemove) {
    const sites = envSites.get(envName) ?? [];
    for (const site of sites) {
      if (site.kind === "export-sole") {
        edits.push(buildLineRemovalEdit(normalizedBase, site.stmt.start, site.stmt.end));
      } else {
        edits.push(buildRemovalEdit(normalizedBase, site.token.start, site.token.end, site.stmt.start));
      }
    }
    removedItems.push(envName);
  }

  // 2. Patch / merge `--additional-config` JSON losslessly
  const mergedAdditionalObj: Record<string, unknown> = cloneParsedCliJsonObject(parsedBase.additionalConfig);
  let additionalChanged = false;

  for (const spec of ASCEND_KNOB_CATALOG) {
    if (spec.entryKind !== "additional_config") continue;
    const dotPath = spec.jsonPath ?? spec.name;
    const isSelected = Object.hasOwn(selections, spec.id);
    const evalVal = getNestedValue(evalRes.additionalConfigObj, dotPath);

    if (removedSet.has(spec.id) || (isSelected && evalVal === undefined)) {
      if (deleteNestedValue(mergedAdditionalObj, dotPath)) {
        additionalChanged = true;
        removedItems.push(dotPath);
      }
      continue;
    }

    if (isSelected && evalVal !== undefined) {
      const prevVal = getNestedValue(mergedAdditionalObj, dotPath);
      const prevStr = prevVal === undefined ? undefined : stringifyLosslessJson(prevVal);
      const nextStr = stringifyLosslessJson(evalVal);
      if (prevStr !== nextStr) {
        setNestedValue(mergedAdditionalObj, dotPath, deepCloneJson(evalVal));
        additionalChanged = true;
        patchedItems.push(`${dotPath}=${nextStr}`);
      }
    }
  }

  if (additionalChanged) {
    // Remove any dotted `--additional-config.<path>` / `--additional_config.<path>` tokens so
    // upstream vLLM's FlexibleArgumentParser does not override our consolidated JSON object.
    for (let i = 0; i < serveStmt.tokens.length; i += 1) {
      const tok = serveStmt.tokens[i]!;
      const eqIdx = tok.unquoted.indexOf("=");
      const prefix = eqIdx > 2 ? tok.unquoted.slice(0, eqIdx) : tok.unquoted;
      if (normalizeCliFlagName(prefix).startsWith("--additional-config.")) {
        if (eqIdx > 2) {
          edits.push(buildRemovalEdit(normalizedBase, tok.start, tok.end, serveStmt.start));
        } else {
          const valTok = serveStmt.tokens[i + 1];
          const end = valTok ? valTok.end : tok.end;
          edits.push(buildRemovalEdit(normalizedBase, tok.start, end, serveStmt.start));
          if (valTok) i += 1;
        }
      }
    }
    if (Object.keys(mergedAdditionalObj).length > 0) {
      patchOrAppendValueFlag(
        normalizedBase,
        serveStmt,
        ["--additional-config"],
        "--additional-config",
        stringifyLosslessJson(mergedAdditionalObj),
        edits,
        appends,
      );
    } else {
      patchOrAppendValueFlag(
        normalizedBase,
        serveStmt,
        ["--additional-config"],
        "--additional-config",
        null,
        edits,
        appends,
      );
    }
  }

  // 3. Patch / remove standard `cli_core` flags
  const validCliFlagValues = new Map<string, string>();
  for (const arg of evalRes.cliArgs) {
    const spIdx = arg.indexOf(" ");
    if (spIdx > 0) {
      const f = arg.slice(0, spIdx);
      const v = unquoteShellWord(arg.slice(spIdx + 1));
      validCliFlagValues.set(f, v);
    } else {
      validCliFlagValues.set(arg, "true");
    }
  }

  for (const [knobId, meta] of Object.entries(CLI_CORE_FLAG_ALIASES)) {
    const isSelected = Object.hasOwn(selections, knobId);
    const desiredVal = validCliFlagValues.get(meta.flag);
    if (removedSet.has(knobId) || (isSelected && desiredVal === undefined)) {
      if (findFlagMatches(serveStmt.tokens, meta.aliases, true).length > 0) {
        patchOrAppendValueFlag(normalizedBase, serveStmt, meta.aliases, meta.flag, null, edits, appends);
        removedItems.push(meta.flag);
      }
      continue;
    }
    if (isSelected && desiredVal !== undefined) {
      const beforeEditsLen = edits.length + appends.length;
      patchOrAppendValueFlag(normalizedBase, serveStmt, meta.aliases, meta.flag, desiredVal, edits, appends);
      if (edits.length + appends.length > beforeEditsLen) {
        patchedItems.push(`${meta.flag} ${desiredVal}`);
      }
    }
  }

  // `--enable-eplb` boolean flag
  if (removedSet.has("cli_enable_eplb")) {
    if (findFlagMatches(serveStmt.tokens, ["--enable-eplb", "--no-enable-eplb"], false).length > 0) {
      patchOrAppendBoolFlag(
        normalizedBase,
        serveStmt,
        "--enable-eplb",
        "--no-enable-eplb",
        null,
        edits,
        appends,
      );
      removedItems.push("--enable-eplb");
    }
  } else if (Object.hasOwn(selections, "cli_enable_eplb")) {
    const wantEplb = validCliFlagValues.has("--enable-eplb");
    patchOrAppendBoolFlag(
      normalizedBase,
      serveStmt,
      "--enable-eplb",
      "--no-enable-eplb",
      wantEplb,
      edits,
      appends,
    );
    if (wantEplb) patchedItems.push("--enable-eplb");
  }

  // `--kv-transfer-config` incremental JSON patch (preserves kv_ip/kv_port/kv_role/etc.)
  const hasKvSelection =
    Object.hasOwn(selections, "cli_kv_transfer_connector") ||
    Object.hasOwn(selections, "cli_kv_transfer_use_layerwise") ||
    removedSet.has("cli_kv_transfer_connector") ||
    removedSet.has("cli_kv_transfer_use_layerwise");
  if (hasKvSelection) {
    const baseKv = cloneParsedCliJsonObject(parsedBase.kvTransferConfig);
    const evalKvRaw = validCliFlagValues.get("--kv-transfer-config");
    const evalKv = parseJsonObjectSafe(evalKvRaw);
    let kvChanged = false;

    if (evalKv) {
      if (
        Object.hasOwn(selections, "cli_kv_transfer_connector") &&
        typeof evalKv.kv_connector === "string" &&
        baseKv.kv_connector !== evalKv.kv_connector
      ) {
        baseKv.kv_connector = evalKv.kv_connector;
        if (evalKv.kv_connector === "MultiConnector" && isPlainRecord(evalKv.kv_connector_extra_config)) {
          baseKv.kv_connector_extra_config = {
            ...(isPlainRecord(baseKv.kv_connector_extra_config) ? baseKv.kv_connector_extra_config : {}),
            ...evalKv.kv_connector_extra_config,
          };
        }
        kvChanged = true;
      }
      if (Object.hasOwn(selections, "cli_kv_transfer_use_layerwise")) {
        const desiredLw =
          selections.cli_kv_transfer_use_layerwise === true ||
          selections.cli_kv_transfer_use_layerwise === "true" ||
          selections.cli_kv_transfer_use_layerwise === "1";
        const extra = isPlainRecord(baseKv.kv_connector_extra_config) ? baseKv.kv_connector_extra_config : {};
        if (extra.use_layerwise !== desiredLw) {
          extra.use_layerwise = desiredLw;
          baseKv.kv_connector_extra_config = extra;
          kvChanged = true;
        }
      }
      if (!baseKv.kv_role && typeof evalKv.kv_role === "string") {
        baseKv.kv_role = evalKv.kv_role;
        kvChanged = true;
      }
      if (!baseKv.kv_connector && typeof evalKv.kv_connector === "string") {
        baseKv.kv_connector = evalKv.kv_connector;
        kvChanged = true;
      }
    }

    const connectorCleared =
      removedSet.has("cli_kv_transfer_connector") ||
      (Object.hasOwn(selections, "cli_kv_transfer_connector") && !evalKv);
    if (connectorCleared) {
      if (findFlagMatches(serveStmt.tokens, ["--kv-transfer-config"], true).length > 0) {
        patchOrAppendValueFlag(
          normalizedBase,
          serveStmt,
          ["--kv-transfer-config"],
          "--kv-transfer-config",
          null,
          edits,
          appends,
        );
        removedItems.push("--kv-transfer-config");
      }
    } else {
      if (
        removedSet.has("cli_kv_transfer_use_layerwise") &&
        isPlainRecord(baseKv.kv_connector_extra_config)
      ) {
        if (Object.hasOwn(baseKv.kv_connector_extra_config, "use_layerwise")) {
          delete baseKv.kv_connector_extra_config.use_layerwise;
          kvChanged = true;
        }
      }

      if (kvChanged && Object.keys(baseKv).length > 0) {
        const serialized = stringifyLosslessJson(baseKv);
        patchOrAppendValueFlag(
          normalizedBase,
          serveStmt,
          ["--kv-transfer-config"],
          "--kv-transfer-config",
          serialized,
          edits,
          appends,
        );
        patchedItems.push("--kv-transfer-config");
      }
    }
  }

  // `--ec-transfer-config` incremental JSON patch
  if (Object.hasOwn(selections, "cli_ec_recv_buffer_tokens") || removedSet.has("cli_ec_recv_buffer_tokens")) {
    const evalEcRaw = validCliFlagValues.get("--ec-transfer-config");
    if (removedSet.has("cli_ec_recv_buffer_tokens") || !evalEcRaw) {
      if (findFlagMatches(serveStmt.tokens, ["--ec-transfer-config"], true).length > 0) {
        patchOrAppendValueFlag(
          normalizedBase,
          serveStmt,
          ["--ec-transfer-config"],
          "--ec-transfer-config",
          null,
          edits,
          appends,
        );
        removedItems.push("--ec-transfer-config");
      }
    } else {
      const curEcRaw = findFlagValueInTokens(serveStmt.tokens, ["--ec-transfer-config"]);
      const baseEc = parseJsonObjectSafe(curEcRaw) ?? parseJsonObjectSafe(evalEcRaw) ?? {};
      const evalEc = parseJsonObjectSafe(evalEcRaw);
      if (evalEc && isPlainRecord(evalEc.ec_connector_extra_config)) {
        const extra = isPlainRecord(baseEc.ec_connector_extra_config) ? baseEc.ec_connector_extra_config : {};
        const prevEcStr =
          extra.recv_buffer_tokens === undefined
            ? undefined
            : stringifyLosslessJson(extra.recv_buffer_tokens);
        const nextEcStr = stringifyLosslessJson(evalEc.ec_connector_extra_config.recv_buffer_tokens);
        if (!curEcRaw || prevEcStr !== nextEcStr) {
          extra.recv_buffer_tokens = deepCloneJson(evalEc.ec_connector_extra_config.recv_buffer_tokens);
          baseEc.ec_connector_extra_config = extra;
          patchOrAppendValueFlag(
            normalizedBase,
            serveStmt,
            ["--ec-transfer-config"],
            "--ec-transfer-config",
            stringifyLosslessJson(baseEc),
            edits,
            appends,
          );
          patchedItems.push("--ec-transfer-config");
        }
      }
    }
  }

  // 4. Patch context-level flags ONLY if changed relative to what baseCommandText already declared
  if (context.graphMode === "NONE") {
    if (!parsedBase.enforceEager) {
      patchOrAppendBoolFlag(
        normalizedBase,
        serveStmt,
        "--enforce-eager",
        "--no-enforce-eager",
        true,
        edits,
        appends,
      );
      patchedItems.push("--enforce-eager");
    }
    if (parsedBase.compilationConfig && parsedBase.compilationConfig.cudagraph_mode !== "NONE") {
      const nextComp = cloneParsedCliJsonObject(parsedBase.compilationConfig);
      delete nextComp.cudagraph_mode;
      patchOrAppendValueFlag(
        normalizedBase,
        serveStmt,
        ["--compilation-config"],
        "--compilation-config",
        Object.keys(nextComp).length > 0 ? stringifyLosslessJson(nextComp) : null,
        edits,
        appends,
      );
    }
  } else {
    if (parsedBase.enforceEager) {
      patchOrAppendBoolFlag(
        normalizedBase,
        serveStmt,
        "--enforce-eager",
        "--no-enforce-eager",
        false,
        edits,
        appends,
      );
      const nextComp = cloneParsedCliJsonObject(parsedBase.compilationConfig);
      nextComp.cudagraph_mode = context.graphMode;
      patchOrAppendValueFlag(
        normalizedBase,
        serveStmt,
        ["--compilation-config"],
        "--compilation-config",
        stringifyLosslessJson(nextComp),
        edits,
        appends,
      );
      patchedItems.push(`cudagraph_mode=${context.graphMode}`);
    } else if (
      parsedBase.compilationConfig &&
      typeof parsedBase.compilationConfig.cudagraph_mode === "string" &&
      parsedBase.compilationConfig.cudagraph_mode !== context.graphMode
    ) {
      const nextComp = cloneParsedCliJsonObject(parsedBase.compilationConfig);
      nextComp.cudagraph_mode = context.graphMode;
      patchOrAppendValueFlag(
        normalizedBase,
        serveStmt,
        ["--compilation-config"],
        "--compilation-config",
        stringifyLosslessJson(nextComp),
        edits,
        appends,
      );
      patchedItems.push(`cudagraph_mode=${context.graphMode}`);
    }
  }

  if (parsedBase.enableSleepMode && !context.sleepMode) {
    patchOrAppendBoolFlag(
      normalizedBase,
      serveStmt,
      "--enable-sleep-mode",
      "--no-enable-sleep-mode",
      false,
      edits,
      appends,
    );
    removedItems.push("--enable-sleep-mode");
  } else if (!parsedBase.enableSleepMode && context.sleepMode) {
    patchOrAppendBoolFlag(
      normalizedBase,
      serveStmt,
      "--enable-sleep-mode",
      "--no-enable-sleep-mode",
      true,
      edits,
      appends,
    );
    patchedItems.push("--enable-sleep-mode");
  }

  const baseHasRfork = parsedBase.loadFormat?.toLowerCase() === "rfork";
  if (baseHasRfork && !context.rforkEnabled) {
    patchOrAppendValueFlag(
      normalizedBase,
      serveStmt,
      ["--load-format"],
      "--load-format",
      null,
      edits,
      appends,
    );
    removedItems.push("--load-format");
  } else if (!baseHasRfork && context.rforkEnabled) {
    patchOrAppendValueFlag(
      normalizedBase,
      serveStmt,
      ["--load-format"],
      "--load-format",
      "rfork",
      edits,
      appends,
    );
    patchedItems.push("--load-format rfork");
  }

  if (parsedBase.couplingInput.isLoraEnabled === true && !context.loraEnabled) {
    patchOrAppendBoolFlag(
      normalizedBase,
      serveStmt,
      "--enable-lora",
      "--no-enable-lora",
      false,
      edits,
      appends,
    );
    removedItems.push("--enable-lora");
  } else if (parsedBase.couplingInput.isLoraEnabled !== true && context.loraEnabled) {
    patchOrAppendBoolFlag(
      normalizedBase,
      serveStmt,
      "--enable-lora",
      "--no-enable-lora",
      true,
      edits,
      appends,
    );
    patchedItems.push("--enable-lora");
  }

  const baseHasEp =
    hasBoolFlagInTokens(serveStmt.tokens, "--enable-expert-parallel", "--no-enable-expert-parallel") === true;
  const epExplicitlyChanged =
    options?.initialContext !== undefined && options.initialContext.epEnabled !== context.epEnabled;
  const epRequiredByEplb = validCliFlagValues.has("--enable-eplb") && context.epEnabled;
  if (baseHasEp && !context.epEnabled) {
    patchOrAppendBoolFlag(
      normalizedBase,
      serveStmt,
      "--enable-expert-parallel",
      "--no-enable-expert-parallel",
      false,
      edits,
      appends,
    );
    removedItems.push("--enable-expert-parallel");
  } else if (!baseHasEp && context.epEnabled && (epExplicitlyChanged || epRequiredByEplb)) {
    patchOrAppendBoolFlag(
      normalizedBase,
      serveStmt,
      "--enable-expert-parallel",
      "--no-enable-expert-parallel",
      true,
      edits,
      appends,
    );
    patchedItems.push("--enable-expert-parallel");
  }

  // Parallelism flags: only patch if baseCommand explicitly declared that flag with a different value
  if (
    findFlagMatches(serveStmt.tokens, ["--tensor-parallel-size", "-tp"], true).length > 0 &&
    parsedBase.couplingInput.tpSize !== undefined &&
    parsedBase.couplingInput.tpSize !== context.tpSize
  ) {
    patchOrAppendValueFlag(
      normalizedBase,
      serveStmt,
      ["--tensor-parallel-size", "-tp"],
      "--tensor-parallel-size",
      String(context.tpSize),
      edits,
      appends,
    );
    patchedItems.push(`--tensor-parallel-size ${context.tpSize}`);
  }
  if (
    findFlagMatches(serveStmt.tokens, ["--data-parallel-size", "-dp"], true).length > 0 &&
    parsedBase.couplingInput.dpSize !== undefined &&
    parsedBase.couplingInput.dpSize !== context.dpSize
  ) {
    patchOrAppendValueFlag(
      normalizedBase,
      serveStmt,
      ["--data-parallel-size", "-dp"],
      "--data-parallel-size",
      String(context.dpSize),
      edits,
      appends,
    );
    patchedItems.push(`--data-parallel-size ${context.dpSize}`);
  }
  const desiredPp = context.ppSize ?? 1;
  if (
    findFlagMatches(serveStmt.tokens, ["--pipeline-parallel-size", "-pp"], true).length > 0 &&
    parsedBase.couplingInput.ppSize !== undefined &&
    parsedBase.couplingInput.ppSize !== desiredPp
  ) {
    patchOrAppendValueFlag(
      normalizedBase,
      serveStmt,
      ["--pipeline-parallel-size", "-pp"],
      "--pipeline-parallel-size",
      desiredPp > 1 ? String(desiredPp) : null,
      edits,
      appends,
    );
    patchedItems.push(`--pipeline-parallel-size ${desiredPp}`);
  }

  // 5. Append any new flags to the `vllm serve` statement, preserving continuation style and trailing redirects
  if (appends.length > 0) {
    const usesMultiline = normalizedBase.slice(serveStmt.start, serveStmt.end).includes("\\\n");
    const insertPos = findTrailingRedirInsertPosition(normalizedBase, serveStmt, serveCmdOffset);
    const suffix = usesMultiline
      ? appends.map((a) => ` \\\n  ${a}`).join("")
      : appends.map((a) => ` ${a}`).join("");
    edits.push({
      start: insertPos,
      end: insertPos,
      replacement: suffix,
    });
  }

  // 6. Insert any new `export VAR=...` lines cleanly before the `vllm serve` statement
  if (newExports.length > 0) {
    let serveLineStart = serveStmt.start;
    while (serveLineStart > 0 && normalizedBase[serveLineStart - 1] !== "\n") {
      serveLineStart -= 1;
    }
    if (serveLineStart >= 2 && normalizedBase.slice(serveLineStart - 2, serveLineStart) === "\n\n") {
      edits.push({
        start: serveLineStart - 1,
        end: serveLineStart - 1,
        replacement: `${newExports.join("\n")}\n`,
      });
    } else {
      edits.push({
        start: serveLineStart,
        end: serveLineStart,
        replacement: `${newExports.join("\n")}\n\n`,
      });
    }
  }

  const commandText = applyTextEdits(normalizedBase, edits);
  return {
    commandText,
    additionalConfigObj: mergedAdditionalObj,
    patchedItems,
    removedItems,
    usedFallbackTemplate: false,
  };
}

export function getKnobDisplayName(knobId: string): string {
  return getKnobById(knobId)?.name ?? knobId;
}
