import { type DiagnosticRedactionMasks, redactDiagnosticCredentials } from "./yamlRedactor";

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

/** Binary-search surrogate-safe UTF-8 byte prefix slice. */
export function sliceUtf8BytesSafe(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  if (getUtf8ByteLength(text) <= maxBytes) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    let sliceEnd = mid;
    const prev = text.charCodeAt(sliceEnd - 1);
    if (prev >= 0xd800 && prev <= 0xdbff && sliceEnd < text.length) {
      const next = text.charCodeAt(sliceEnd);
      if (next >= 0xdc00 && next <= 0xdfff) sliceEnd -= 1;
    }
    if (sliceEnd <= lo) break;
    if (getUtf8ByteLength(text.slice(0, sliceEnd)) <= maxBytes) lo = sliceEnd;
    else hi = sliceEnd - 1;
  }
  const last = lo > 0 ? text.charCodeAt(lo - 1) : 0;
  return last >= 0xd800 && last <= 0xdbff ? text.slice(0, lo - 1) : text.slice(0, lo);
}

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
 * lines, never across independent diagnostic log records (`[Rank N]`, host/pid-prefixed ranks,
 * timestamps, etc.). Runs in O(N) time and preserves newline counts.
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

export const WORKBENCH_REDACTION_MASKS: DiagnosticRedactionMasks = {
  keyMask: "[REDACTED_KEY]",
  tokenMask: "[REDACTED_TOKEN]",
  flagMask: "[REDACTED]",
  privateKeyMask: "[REDACTED_PRIVATE_KEY]",
  authMask: "[REDACTED_AUTH]",
  ipMask: "<REDACTED_IP>",
  bracketedIpMask: "[<REDACTED_IP>]",
};

export function sanitizeDiagnosticText(raw: string): { sanitized: string; redactionCount: number } {
  const pass1 = redactDiagnosticCredentials(raw, WORKBENCH_REDACTION_MASKS);
  const stripped = stripDiagnosticControlAndInvisibleChars(pass1.text);
  if (stripped === pass1.text) {
    return { sanitized: stripped, redactionCount: pass1.count };
  }
  const pass2 = redactDiagnosticCredentials(stripped, WORKBENCH_REDACTION_MASKS);
  return { sanitized: pass2.text, redactionCount: pass1.count + pass2.count };
}
