export interface RedactCountResult {
  readonly text: string;
  readonly count: number;
}

export interface RedactIpOptions {
  readonly mask: string;
  readonly bracketedMask?: string | undefined;
}

export interface DiagnosticRedactionMasks {
  readonly keyMask: string;
  readonly tokenMask: string;
  readonly flagMask: string;
  readonly privateKeyMask: string;
  readonly authMask: string;
  readonly ipMask: string;
  readonly bracketedIpMask: string;
}

export const WORKBENCH_REDACTION_MASKS: DiagnosticRedactionMasks = {
  keyMask: "[REDACTED_KEY]",
  tokenMask: "[REDACTED_TOKEN]",
  flagMask: "[REDACTED]",
  privateKeyMask: "[REDACTED_PRIVATE_KEY]",
  authMask: "[REDACTED_AUTH]",
  ipMask: "<REDACTED_IP>",
  bracketedIpMask: "[<REDACTED_IP>]",
};

export const DIAGNOSTIC_INVISIBLE_FORMAT_RE =
  /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
// biome-ignore lint/suspicious/noControlCharactersInRegex: strip C0/C1 controls except \t and \n
export const DIAGNOSTIC_C0_C1_CONTROL_RE = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** Strip raw C0/C1 control bytes (except `\t`/`\n`), normalize CR/CRLF, and strip invisible format characters. */
export function stripDiagnosticControlAndInvisibleChars(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(DIAGNOSTIC_C0_C1_CONTROL_RE, "")
    .replace(DIAGNOSTIC_INVISIBLE_FORMAT_RE, "");
}

const TERMINAL_CONTROL_RE = new RegExp(
  [
    "\\x1b\\][^\\x07\\x1b\\r\\n]*(?:\\x07|\\x1b\\\\)",
    "\\x1b[PX^_][^\\x07\\x1b\\r\\n]*(?:\\x07|\\x1b\\\\)",
    "\\x1b\\[[0-?]*[ -/]*[@-~]",
    "\\x1b[()*+\\-./][@-~]",
    "\\x1b[@-_]",
  ].join("|"),
  "g",
);

/** Canonical terminal-control sequence decoder shared by client sanitizer and server evidence checks. */
export function stripTerminalControlSequences(raw: string): string {
  return raw.replace(TERMINAL_CONTROL_RE, "");
}

export const ALREADY_REDACTED_RE = /^["']?\[REDACTED(?:_[A-Z]+)?\]["']?$/;

export const BEARER_PROSE_STOP_RE =
  /^(?:of|the|is|was|were|are|be|been|being|to|for|from|in|on|at|by|with|without|and|or|as|that|this|these|those|which|who|whom|whose|can|may|might|will|would|should|could|has|have|had|does|do|did|not|only|also|must|shall)$/i;

const STRONG_CREDENTIAL_KEY_RE =
  /(?:api|access|private|secret|auth|client)[-_ ]?key|apikey|(?:api|jwt|oauth|session|github|gitlab|git|ci[-_ ]?job|job|service|admin|bot|webhook|client|private|bearer|pat|identity|registry|auth|access|refresh|hf|huggingface)[-_ ]?tokens?|session[-_ ]?id|(?:basic|proxy|registry|docker)[-_ ]?auth(?:[-_ ]?config)?|secret|password|passwd|credentials?|cookie|(?:proxy[-_ ]?)?authorization|bearer|(?:^|[-_.])creds$|(?:^|[-_.])(?:ak|sk)$|(?:^|[-_.])pwd$/i;
const TOKEN_KEY_RE = /token/i;
const NON_SECRET_TOKEN_KEY_RE =
  /(?:^(?:bos|eos|pad|unk|cls|sep|mask|stop|think|fim_prefix|fim_middle|fim_suffix)[-_]token(?:[_-]id)?$|(?:^|[_-])(?:tokens(?:[_-][a-z0-9]+)*|token[_-](?:ids?|len|length|count|limit|budget|size|rate|type|index|pos|offset|latency)(?:[_-][a-z0-9]+)*)$|^(?:hf_hub_)?disable_implicit_token$|^(?:disable|no|skip|ignore|strip|suppress)_[a-z0-9_]*token$|^(?:[a-z0-9_-]*[_-])?tokeniz(?:er|ers|ation)(?:[_-](?!.*(?:key|secret|pass|passwd|auth|cred|token(?:$|[_-])))[a-z0-9_-]+)?$)/i;
const CREDENTIAL_REFERENCE_KEY_RE =
  /^(?:secret(?:Key)?Refs?|secret[-_]?names?|existing[-_]?secret|secret[-_]?provider[-_]?class|image[-_]?pull[-_]?secrets?|password[-_]?stdin)$/i;
const STRONG_VALUE_CREDENTIAL_KEY_RE =
  /password|passwd|(?:^|[-_.])pwd$|api[-_ ]?key|apikey|access[-_ ]?key|private[-_ ]?key|secret[-_ ]?key|^(?:secret|secrets)$|(?:client|app|api|auth|oauth|webhook|jwt|hmac|signing|shared|private|session|service|admin|master|consumer|bot|vendor|partner|tenant|project|account)[-_ ]?(?:secret|token)|auth|cookie|credential|(?:^|[-_.])creds$|session|bearer|jwt|oauth|(?:^|[-_.])(?:ak|sk)$/i;
const NON_SECRET_LITERAL_VALUE_RE = /^(?:true|false|yes|no|on|off|-?\d+\.\d+(?:[eE][+-]?\d+)?)$/i;

export function isNonSecretTokenKey(rawKey: string): boolean {
  const norm = rawKey.replace(/^--/, "").toLowerCase();
  if (STRONG_CREDENTIAL_KEY_RE.test(norm)) return false;
  return NON_SECRET_TOKEN_KEY_RE.test(norm);
}

export function isCredentialKey(rawKey: string): boolean {
  const clean = rawKey.replace(/^--/, "");
  if (/^(?:OLD)?PWD$/.test(clean)) return false;
  if (CREDENTIAL_REFERENCE_KEY_RE.test(clean)) return false;
  if (STRONG_CREDENTIAL_KEY_RE.test(clean)) return true;
  if (!TOKEN_KEY_RE.test(clean)) return false;
  return !isNonSecretTokenKey(clean);
}

export function isWeakCredentialKey(rawKey: string): boolean {
  const clean = rawKey.replace(/^--/, "");
  return isCredentialKey(clean) && !STRONG_VALUE_CREDENTIAL_KEY_RE.test(clean);
}

export function isNonSecretLiteralText(rawKey: string, valueText: string): boolean {
  if (!isWeakCredentialKey(rawKey)) return false;
  const v = valueText.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
  if (NON_SECRET_LITERAL_VALUE_RE.test(v)) return true;
  const listM = /^\[([\s\S]*)\]$/.exec(v);
  if (!listM) return false;
  const items = listM[1]!.split(",").map((s) => s.trim());
  return items.every((s) => s === "" || /^-?\d+(?:\.\d+)?$/.test(s) || NON_SECRET_LITERAL_VALUE_RE.test(s));
}

export function isNonSecretTypedValue(rawKey: string, value: unknown): boolean {
  if (!isWeakCredentialKey(rawKey)) return false;
  if (typeof value === "boolean" || typeof value === "number") return true;
  if (Array.isArray(value)) {
    return value.length > 0 && value.every((item) => typeof item === "boolean" || typeof item === "number");
  }
  return false;
}

const IPV4_CORE_RE = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const KNOWN_IPV6_SINGLE_PREFIX_RE =
  /^(?:fe[89ab][0-9a-f]|f[cd][0-9a-f]{2}|ff[0-9a-f]{2}|[23][0-9a-f]{3}|64|100)$/i;

function parseIpv6Side(
  side: string,
  allowTrailingIpv4: boolean,
): { hextets: number; hasIpv4: boolean; groups: string[] } | null {
  if (side === "") return { hextets: 0, hasIpv4: false, groups: [] };
  if (side.startsWith(":") || side.endsWith(":")) return null;
  const groups = side.split(":");
  let hextets = 0;
  let hasIpv4 = false;
  for (let i = 0; i < groups.length; i += 1) {
    const part = groups[i]!;
    if (part.includes(".")) {
      if (!allowTrailingIpv4 || i !== groups.length - 1 || !IPV4_CORE_RE.test(part)) return null;
      hasIpv4 = true;
      hextets += 2;
    } else {
      if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
      hextets += 1;
    }
  }
  return { hextets, hasIpv4, groups };
}

function isValidIpv6Core(core: string): boolean {
  if (!core.includes(":") || core.includes(":::")) return false;
  const parts = core.split("::");
  if (parts.length > 2) return false;
  if (parts.length === 1) {
    const parsed = parseIpv6Side(parts[0]!, true);
    return parsed !== null && parsed.hextets === 8;
  }
  const left = parseIpv6Side(parts[0]!, false);
  const right = parseIpv6Side(parts[1]!, true);
  if (!left || !right) return false;
  return left.hextets + right.hextets <= 7;
}

function isSafeUnbracketedIpv6(core: string, hasZone: boolean): boolean {
  if (!isValidIpv6Core(core)) return false;
  if (!core.includes("::") || hasZone) return true;
  const [leftRaw = "", rightRaw = ""] = core.split("::");
  const leftGroups = leftRaw ? leftRaw.split(":") : [];
  const rightGroups = rightRaw ? rightRaw.split(":") : [];
  if (rightGroups.some((g) => g.includes("."))) return true;
  if (leftGroups.length + rightGroups.length >= 3) return true;
  if (leftGroups.length === 0 && rightGroups.length === 0) return true;
  if (leftGroups.length === 0 && rightGroups.length >= 1) return true;
  if (leftGroups.length === 1 && rightGroups.length === 0) return true;
  if (leftGroups.length === 2 && rightGroups.length === 0) return true;
  if (leftGroups.length === 1 && rightGroups.length === 1) {
    const l = leftGroups[0]!;
    return KNOWN_IPV6_SINGLE_PREFIX_RE.test(l) || /^\d/.test(l);
  }
  return false;
}

const UNBRACKETED_IPV6_HEX_CORE_SRC =
  "(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,5}|::(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4}){0,6})?)";

const UNBRACKETED_IPV6_RE = new RegExp(
  `(?<![A-Za-z0-9_]|::|(?<![A-Za-z0-9_])[0-9a-fA-F]{1,4}:)(?:((?:[0-9a-fA-F]{0,4}:){2,8}(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)){3})(%[A-Za-z0-9_.-]+)?(?![A-Za-z0-9_]|:[0-9a-fA-F:]|\\.\\d)|(${UNBRACKETED_IPV6_HEX_CORE_SRC})(%[A-Za-z0-9_.-]+)?(?![A-Za-z0-9_]|:[0-9a-fA-F:]|\\.\\d))`,
  "g",
);

const EXPLICIT_ADDR_CONTEXT_RE =
  /(?:^|[\s"'({[,;])(?:--?(?:host(?:name)?|ip|addr|address|bind(?:-address)?|listen(?:-address)?|advertise(?:-address)?|peer|endpoint|target|pod|master-addr|node(?:-ip|-name)?)(?:[ \t]*=[ \t]*["']?|[ \t]+["']?)|(?:(["'])(?:host(?:name)?|node(?:_name|_ip)?|ip|host_ip|if_ip|peer_ip|bind_ip|master_addr|node_ip|listen_addr|advertise_addr|client_ip|remote_addr|local_addr|endpoint|target|http_target|pod|pod_name|exported_instance|instance(?:_id)?|group(?:_name|_id)?|comm_group|pg_name|peer|[A-Za-z0-9_]*_(?:ip|addr|host))\1|(?:host(?:name)?|node(?:_name|_ip)?|ip|host_ip|if_ip|peer_ip|bind_ip|master_addr|node_ip|listen_addr|advertise_addr|client_ip|remote_addr|local_addr|endpoint|target|http_target|pod|pod_name|exported_instance|instance(?:_id)?|group(?:_name|_id)?|comm_group|pg_name|peer|[A-Za-z0-9_]*_(?:ip|addr|host)))[ \t]*[:=][ \t]*["']?(?:https?:\/\/)?)$/i;

const HOST_TAG_CONTEXT_RE =
  /(?:(?:^|[^A-Za-z0-9_])(?:host(?:name)?|node(?:_name)?)["']?[^\S\r\n]*[:=][^\S\r\n]*["']?|\[[^\S\r\n]*(?:host|node)(?:[^\S\r\n]*[:=][^\S\r\n]*|[^\S\r\n]+|[-_])|(?:^|[^A-Za-z0-9_-])(?:host|node)[-_]|(?:^|[^A-Za-z0-9_])(?:instance(?:_id)?|group(?:_name|_id)?|comm_group|pg_name)["']?[^\S\r\n]*[:=][^\S\r\n]*["']?|\[[^\S\r\n]*(?:instance|group)[^\S\r\n]+|(?:^|[^A-Za-z0-9_])group[^\S\r\n]+|(?:^|[\s"'({[,;])(?:endpoint|target|pod(?:_name)?|exported_instance|http_target)["']?[^\S\r\n]*[:=][^\S\r\n]*["']?(?:https?:\/\/)?)$/i;

const EXPLICIT_VERSION_CONTEXT_RE =
  /(?:^|[\s"'([,;])(?:[A-Za-z0-9_.-]+[^\S\r\n]+)?(?<!ip_)(?:version|ver|release|fw_ver|sw_ver|cann_version|driver_version|toolkit_version)["']?[^\S\r\n]*(?:[:=]\s*|[^\S\r\n]+)v?["']?$/i;

function isHorizontalWsCode(code: number): boolean {
  return (
    code === 32 ||
    code === 9 ||
    code === 160 ||
    code === 11 ||
    code === 12 ||
    (code > 127 && /\s/.test(String.fromCharCode(code)))
  );
}

function getNormalizedPrefixBeforeIp(src: string, offset: number, allowNewlineAfterColon: boolean): string {
  const out: string[] = [];
  let p = offset - 1;
  let inWsRun = false;
  let skippedWsTotal = 0;
  while (p >= 0 && out.length < 72 && skippedWsTotal < 8192) {
    const code = src.charCodeAt(p);
    if (code === 10 || code === 13) {
      if (!allowNewlineAfterColon) break;
      let q = p;
      let sawColonOrEq = false;
      while (q >= 0 && skippedWsTotal < 8192) {
        const c = src.charCodeAt(q);
        if (c === 10 || c === 13 || isHorizontalWsCode(c)) {
          q -= 1;
          skippedWsTotal += 1;
          continue;
        }
        if (c === 58 || c === 61) sawColonOrEq = true;
        break;
      }
      if (!sawColonOrEq) break;
      if (!inWsRun) {
        out.push(" ");
        inWsRun = true;
      }
      p = q;
      continue;
    }
    if (isHorizontalWsCode(code)) {
      if (!inWsRun) {
        out.push(" ");
        inWsRun = true;
      }
      p -= 1;
      skippedWsTotal += 1;
      continue;
    }
    inWsRun = false;
    out.push(src[p]!);
    p -= 1;
  }
  out.reverse();
  return out.join("");
}

function pickPrivateUseSentinel(raw: string): readonly [string, string] {
  for (let code = 0xe000; code < 0xf8f0; code += 2) {
    const open = String.fromCharCode(code);
    const close = String.fromCharCode(code + 1);
    if (!raw.includes(open) && !raw.includes(close)) return [open, close];
  }
  return ["\u0000IPA", "\u0000"];
}

export function redactIpAddresses(raw: string, opts: RedactIpOptions): RedactCountResult {
  const { mask } = opts;
  const bracketedMask = opts.bracketedMask ?? mask;
  let count = 0;
  const [sOpen, sClose] = pickPrivateUseSentinel(raw);
  const found: Array<{ key: string; bracketed: boolean }> = [];
  const placeholder = (key: string, bracketed: boolean): string => {
    found.push({ key, bracketed });
    count += 1;
    return `${sOpen}${found.length - 1}${sClose}`;
  };

  let text = raw.replace(
    /\[([0-9a-fA-F:]+(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}|[0-9a-fA-F:]+)(%[A-Za-z0-9_.-]+)?\]/g,
    (full, core: string, zone: string | undefined) => {
      if (!isValidIpv6Core(core)) return full;
      return placeholder(`${core.toLowerCase()}${zone ?? ""}`, true);
    },
  );

  text = text.replace(
    UNBRACKETED_IPV6_RE,
    (
      full,
      v4Core: string | undefined,
      v4Zone: string | undefined,
      hexCore: string | undefined,
      hexZone: string | undefined,
      offset: number,
    ) => {
      const core = v4Core ?? hexCore ?? "";
      const zone = v4Zone ?? hexZone;
      if (!isSafeUnbracketedIpv6(core, Boolean(zone))) {
        const before = getNormalizedPrefixBeforeIp(text, offset, true);
        if (!EXPLICIT_ADDR_CONTEXT_RE.test(before)) return full;
      }
      return placeholder(`${core.toLowerCase()}${zone ?? ""}`, false);
    },
  );

  text = text.replace(
    /(?<![A-Za-z0-9_.])(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}(?![A-Za-z0-9_]|\.\d)/g,
    (full, offset: number) => {
      const before = getNormalizedPrefixBeforeIp(text, offset, true);
      if (EXPLICIT_VERSION_CONTEXT_RE.test(before)) return full;
      return placeholder(full, false);
    },
  );

  if (found.length === 0) return { text, count };
  const reservedAliasIds = new Set<number>();
  if (/redacted_ip_/i.test(raw)) {
    for (const m of raw.matchAll(/\bREDACTED_IP_(\d+)\b/gi)) {
      reservedAliasIds.add(Number(m[1]));
    }
  }
  let nextAliasId = 1;
  const aliasByKey = new Map<string, number>();
  const sentinelRe = new RegExp(`${sOpen}(\\d+)${sClose}`, "g");
  text = text.replace(sentinelRe, (_m, idRaw: string, offset: number, whole: string) => {
    const entry = found[Number(idRaw)]!;
    let aliasIndex = aliasByKey.get(entry.key);
    if (aliasIndex === undefined) {
      while (reservedAliasIds.has(nextAliasId)) nextAliasId += 1;
      aliasIndex = nextAliasId;
      reservedAliasIds.add(aliasIndex);
      nextAliasId += 1;
      aliasByKey.set(entry.key, aliasIndex);
    }
    const before = getNormalizedPrefixBeforeIp(whole, offset, true);
    if (HOST_TAG_CONTEXT_RE.test(before)) return `REDACTED_IP_${aliasIndex}`;
    return entry.bracketed ? bracketedMask : mask;
  });

  return { text, count };
}

const utf8Encoder = new TextEncoder();

/** Exact UTF-8 byte length in both Node and browser environments. */
export function getUtf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

/** Max of UTF-16 code-unit length and UTF-8 byte length (ASCII fast path). */
export function measureMaxCharOrUtf8Bytes(s: string): number {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional ASCII fast path
  return /[^\x00-\x7f]/.test(s) ? Math.max(s.length, getUtf8ByteLength(s)) : s.length;
}

const HTML_COMMENT_RECORD_BOUNDARY_RE =
  /^\s*(?:\[\s*(?:rank(?:\s*[:=#]?\s*\d+)?|local_rank|global_rank|worker(?:_[^\]\r\n]+|\b)|enginecore(?:_[^\]\r\n]+|\b)|host(?:\s*[:=][^\]\r\n]*)?|node(?:\s*[:=][^\]\r\n]*)?|pid\s*[:=#]?\s*\d*|\d+|error|warn(?:ing)?|info|critical|fatal|debug|panic|trace)\s*\]|\(\s*(?:[A-Za-z_][A-Za-z0-9_]*|rank\b|pid\s*[:=])[^)\r\n]{0,64}\)|(?:host|node)[_-][A-Za-z0-9._:-]+|(?:host(?:name)?|node(?:_name|_rank)?|pid|rank|global_rank|local_rank|device_id|device|npu)(?:[^\S\r\n]*[:=#][^\S\r\n]*|[^\S\r\n]+)['"]?[A-Za-z0-9_.:-]+|(?:vllmWorker|Worker|EngineCore)_(?:TP|DP|PP|EP)\s*[_:-]?\s*\d+\b|(?:HCCL|CANN|RUNTIME|ASCENDCL|GE|DRV)\(\d+,|[IWEF]\d{4}[^\S\r\n]+\d{2}:\d{2}:\d{2}|(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{2}[-/]\d{2}[ T/]\d{2}|\d{2}:\d{2}:\d{2})|(?:ERROR|WARN(?:ING)?|INFO|CRITICAL|FATAL|DEBUG|PANIC|TRACE)\b|vllm:[A-Za-z0-9_:]+|#[^\S\r\n]*(?:HELP|TYPE)[^\S\r\n]+\S|Traceback\b|File[^\S\r\n]+"[^"\r\n]+",[^\S\r\n]*line[^\S\r\n]+\d+|[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)\b)/i;

const HTML_COMMENT_PRE_MARKER_RE =
  /\[\s*(?:rank(?:\s*[:=#]?\s*\d+)?|local_rank|global_rank|worker(?:_[^\]\r\n]+|\b)|enginecore(?:_[^\]\r\n]+|\b))\s*\]|\b(?:global_rank|local_rank|pid)\s*[:=#]\s*\d+\b|\b(?:vllmWorker|Worker|EngineCore)_(?:TP|DP|PP|EP)[_:-]?\s*\d+\b|\b(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}[T ]\d{2}:\d{2}:\d{2}|\d{2}:\d{2}:\d{2})\b/i;

function isDiagnosticRecordBoundaryLine(line: string): boolean {
  const commentIdx = line.indexOf("<!--");
  const head = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  if (HTML_COMMENT_RECORD_BOUNDARY_RE.test(head)) return true;
  if (commentIdx === 0) return false;
  return HTML_COMMENT_PRE_MARKER_RE.test(head);
}

/**
 * Strip only closed `<!-- ... -->` comments that lie on one line or wrap non-record continuation
 * lines, never across independent diagnostic log records. Runs in O(N) time and preserves newlines.
 */
export function stripBoundedHtmlComments(text: string): string {
  if (!text.includes("<!--") || !text.includes("-->")) return text;
  const lines = text.split("\n");
  const outChunks: string[] = [];
  let chunkStart = 0;

  const stripChunk = (fromLine: number, toExclLine: number): string => {
    const chunk = lines.slice(fromLine, toExclLine).join("\n");
    if (!chunk.includes("<!--") || !chunk.includes("-->")) return chunk;
    let out = "";
    let pos = 0;
    while (pos < chunk.length) {
      const open = chunk.indexOf("<!--", pos);
      if (open === -1) {
        out += chunk.slice(pos);
        break;
      }
      const close = chunk.indexOf("-->", open + 4);
      if (close === -1) {
        out += chunk.slice(pos);
        break;
      }
      out += chunk.slice(pos, open);
      const body = chunk.slice(open, close + 3);
      for (let k = 0; k < body.length; k += 1) {
        if (body[k] === "\n") out += "\n";
      }
      pos = close + 3;
    }
    return out;
  };

  for (let i = 1; i < lines.length; i += 1) {
    if (isDiagnosticRecordBoundaryLine(lines[i]!)) {
      outChunks.push(stripChunk(chunkStart, i));
      chunkStart = i;
    }
  }
  outChunks.push(stripChunk(chunkStart, lines.length));
  return outChunks.join("\n");
}

const DIAGNOSTIC_PROMPT_NEUTRALIZE_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/<!--/g, "<\\!--"],
  [/[<＜]([|｜])([^\s<>＜＞|｜]{1,64})([|｜])[>＞]/g, "<\\$1$2\\$3>"],
  [/\[(\/?INST)\]/gi, "[\\$1]"],
  [/<<(\/?SYS)>>/gi, "<\\<$1>>"],
  [/^([^\S\n]*role):(\s*)(system|developer|assistant)/gim, "$1\\:$2$3"],
  [/^([^\S\n]*)(system|developer|assistant|human):/gim, "$1$2\\:"],
  [/<(\/?)(script|iframe|object|embed)\b/gi, "<\\$1$2"],
  [/(javascript|vbscript):/gi, "$1\\:"],
  [/data:(text\/html|application\/javascript)/gi, "data\\:$1"],
];

/** Neutralize chat-template, role-prefix, and active HTML/URI triggers identically across client and server. */
export function neutralizeDiagnosticPromptTokens(text: string): string {
  let out = text;
  for (const [pattern, replacement] of DIAGNOSTIC_PROMPT_NEUTRALIZE_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Measure length (or UTF-8 byte length when `enforceBytes=true`) after exact comment/control/token neutralization. */
export function measurePostNeutralizationLength(text: string, enforceBytes: boolean): number {
  const preCleaned = stripDiagnosticControlAndInvisibleChars(text);
  const afterComments = stripBoundedHtmlComments(preCleaned);
  const neutralized = neutralizeDiagnosticPromptTokens(afterComments);
  if (!enforceBytes) return neutralized.length;
  return measureMaxCharOrUtf8Bytes(neutralized);
}
