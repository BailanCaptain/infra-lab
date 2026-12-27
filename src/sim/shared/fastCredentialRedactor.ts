/**
 * Fast synchronous token / CLI / env / URL / HTTP header / JSON / PEM / IP credential redactor
 * with ZERO static dependency on the `yaml` AST parser (~8 KiB gz total).
 *
 * Used by `QuickSearch` (`Ctrl+K`) for 99.9% of queries synchronously with zero UI delay.
 * Inputs containing YAML document/mapping syntax or deep structured escapes are detected by
 * `needsYamlAstRedaction()` so callers hold live previews behind the lazy `yamlAstRedactor`.
 */
import {
  ALREADY_REDACTED_RE,
  BEARER_PROSE_STOP_RE,
  DIAGNOSTIC_INVISIBLE_FORMAT_RE,
  type DiagnosticRedactionMasks,
  isCredentialKey,
  isNonSecretLiteralText,
  isWeakCredentialKey,
  type RedactCountResult,
  redactIpAddresses,
  stripDiagnosticControlAndInvisibleChars,
  stripTerminalControlSequences,
  WORKBENCH_REDACTION_MASKS,
} from "./redactorCore";

export {
  type DiagnosticRedactionMasks,
  isCredentialKey,
  isNonSecretLiteralText,
  isWeakCredentialKey,
  type RedactCountResult,
  redactIpAddresses,
  stripDiagnosticControlAndInvisibleChars,
  stripTerminalControlSequences,
  WORKBENCH_REDACTION_MASKS,
};

const YAML_DOC_MARKER_RE = /(?:^|[\r\n])[ \t]*(?:---|\.\.\.)(?:[ \t\r\n]|$)/;
const YAML_KEY_NEWLINE_OR_BLOCK_RE =
  /(?:^|[\r\n])[ \t]*(?:["'][^"'\r\n]+["']|[A-Za-z0-9_.-]+)[ \t]*:[ \t]*(?:[\r\n]|$|[|>][-+]?\d*(?:[ \t]*(?:#[^\r\n]*)?)?(?:[\r\n]|$)|#)/;
const YAML_INDENTED_BLOCK_RE =
  /[\r\n][ \t]+(?:-[ \t]|(?:["'][^"'\r\n]+["']|[A-Za-z0-9_.-]+)[ \t]*:(?:[ \t\r\n]|$))/;
const YAML_ANCHOR_ALIAS_RE = /&[A-Za-z0-9_-]+[\s\S]*\*[A-Za-z0-9_-]+/;
const YAML_MERGE_OR_TAG_RE = /(?:^|[\r\n,{])[ \t]*<<[ \t]*:|(?:^|[\s:,[{])!(?:!|<[^>]+>)/;
const YAML_FLOW_UNQUOTED_MAP_RE = /(?:\{|,)[ \t]*[A-Za-z_][A-Za-z0-9_.-]*[ \t]*:(?!\/\/)/;
const HEREDOC_RE = /<<-?[ \t]*['"]?[A-Za-z0-9_-]+/;
const MULTILINE_QUOTED_CONT_RE = /["'][^"'\r\n]*\\[\r\n]/;
const MULTILINE_YAML_ENTRY_RE = /(?:^|[\r\n])[ \t]*(?:-[ \t]|(?:["'][^"'\r\n]+["']|[A-Za-z0-9_.-]+)[ \t]*:)/;
const HAS_NAME_KEY_RE = /["']?name["']?[ \t]*[:=]/i;
const HAS_VALUE_KEY_RE = /["']?value["']?[ \t]*[:=]/i;
const COLLECTION_VALUE_RE = /[:=][ \t]*[[{]/;
const CREDENTIAL_HINT_WORD_RE =
  /key|secret|pass|pwd|token|auth|cred|cookie|bearer|jwt|oauth|session|\bak\b|\bsk\b/i;
const NETRC_OR_XML_CRED_RE =
  /\b(?:machine|default)\b[\s\S]*\bpassword\b|<[A-Za-z][A-Za-z0-9_.:-]*[^>]*>[\s\S]*(?:password|secret|token|key|auth|cookie|cred)/i;

/**
 * Conservative detector for inputs requiring full multi-document YAML 1.2 AST or deep structured
 * escape redaction (`yamlAstRedactor.ts`). When true, `QuickSearch` holds live Ask previews and
 * command handoffs behind the resolved AST redactor promise so unredacted YAML never renders.
 */
export function needsYamlAstRedaction(raw: string): boolean {
  if (!raw) return false;
  const cleaned = stripTerminalControlSequences(raw).replace(DIAGNOSTIC_INVISIBLE_FORMAT_RE, "");
  if (YAML_DOC_MARKER_RE.test(cleaned)) return true;
  if (YAML_KEY_NEWLINE_OR_BLOCK_RE.test(cleaned)) return true;
  if (YAML_INDENTED_BLOCK_RE.test(cleaned)) return true;
  if (YAML_ANCHOR_ALIAS_RE.test(cleaned)) return true;
  if (YAML_MERGE_OR_TAG_RE.test(cleaned)) return true;
  if (YAML_FLOW_UNQUOTED_MAP_RE.test(cleaned)) return true;
  if (HEREDOC_RE.test(cleaned) || MULTILINE_QUOTED_CONT_RE.test(cleaned)) return true;
  if (cleaned.includes('\\"')) return true;
  if (HAS_NAME_KEY_RE.test(cleaned) && HAS_VALUE_KEY_RE.test(cleaned)) return true;
  if (COLLECTION_VALUE_RE.test(cleaned) && CREDENTIAL_HINT_WORD_RE.test(cleaned)) return true;
  if (NETRC_OR_XML_CRED_RE.test(cleaned)) return true;
  if ((cleaned.includes("\n") || cleaned.includes("\r")) && MULTILINE_YAML_ENTRY_RE.test(cleaned)) {
    return true;
  }
  return false;
}

const AUTH_SCHEME_SRC =
  "(?:Bearer|Basic|Token|ApiKey|Digest|Negotiate|NTLM|DPoP|HOBA|Mutual|Vapid|OAuth|Hawk|Signature|AWS4-HMAC-SHA256|SCRAM-[A-Za-z0-9-]+)";
const CONTAINER_LOGIN_RE = /\b(?:docker|podman|nerdctl|helm|crictl)\s+login\b/i;
const SSHPASS_RE = /\bsshpass\b/i;
const MYSQL_RE = /\b(?:mysql|mariadb|mysqldump|mysqladmin|mysqlsh)\b/i;
const OBSUTIL_RE = /\bobsutil\b/i;
const CURL_RE = /\bcurl\b/i;
const MULTIVALUE_FLAG_RE = /^--(?:api[-_]?keys?|tokens?|bearer[-_]?tokens?)$/i;
const QUOTED_OR_BARE_VAL_SRC = `(?:"(?:\\\\[^\\r\\n]|[^"\\\\\\r\\n])*"|'(?:''|[^'\\r\\n])*'|[^\\s"'|&;<>(){}\\[\\],]+)`;

const URI_HOST_RE =
  /^(\[[0-9a-fA-F:.]+(?:%[A-Za-z0-9_.-]+)?\]|(?:[\p{L}\p{M}\p{N}_]|%[0-9a-fA-F]{2})(?:[\p{L}\p{M}\p{N}_-]|%[0-9a-fA-F]{2}|(?:\.(?=[\p{L}\p{M}\p{N}_%])))*)(?::\d{1,5})?/u;
const URI_TRAIL_PUNCT_RE = /^[,;.)\]}\u3000-\u303f\uff00-\uffef]/;

function isJwtJsonSeg(seg: string): boolean {
  if (seg.startsWith("eyJ")) return true;
  if (seg.length % 4 === 1) return false;
  try {
    const sample = seg.slice(0, 64).replace(/-/g, "+").replace(/_/g, "/");
    const pad = sample.length % 4 === 0 ? "" : "=".repeat(4 - (sample.length % 4));
    const decoded = atob(`${sample}${pad}`).trimStart();
    return decoded.startsWith('{"') || decoded === "{}";
  } catch {
    return false;
  }
}

/**
 * Fast synchronous redaction pass for single-line CLI commands, env assignments, URL userinfo and
 * query params, HTTP Authorization/Cookie/API-key headers, inline JSON objects, PEM blocks,
 * provider token prefixes, JWTs, and IPv4/IPv6 addresses.
 */
export function redactDiagnosticCredentialsFast(
  raw: string,
  masks: DiagnosticRedactionMasks = WORKBENCH_REDACTION_MASKS,
): RedactCountResult {
  let count = 0;
  let text = stripTerminalControlSequences(raw)
    .replace(DIAGNOSTIC_INVISIBLE_FORMAT_RE, "")
    .replace(/\r\n?/g, "\n");

  const bump = <T>(val: T): T => {
    count += 1;
    return val;
  };

  // 1. PEM private key blocks (closed or truncated)
  if (text.includes("PRIVATE KEY")) {
    text = text.replace(
      /-----BEGIN [A-Z0-9 _-]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 _-]*PRIVATE KEY(?: BLOCK)?-----|$)/gi,
      () => bump(masks.privateKeyMask),
    );
  }

  // 2. URI userinfo credentials (`scheme://user:pass@host` and `//user:pass@host`)
  const redactUri = (full: string, prefix: string, authority: string, requireNetPath: boolean): string => {
    const lastAt = authority.lastIndexOf("@");
    if (lastAt <= 0) return full;
    const userinfo = authority.slice(0, lastAt);
    const hostTail = authority.slice(lastAt + 1);
    if (/^\[REDACTED(?:_[A-Z]+)?\]$/i.test(userinfo)) return full;
    const hostM = URI_HOST_RE.exec(hostTail);
    if (!hostM) return full;
    const rest = hostTail.slice(hostM[0].length);
    if (rest !== "" && !URI_TRAIL_PUNCT_RE.test(rest)) return full;
    if (requireNetPath) {
      const hostCore = hostM[1]!;
      const ok =
        userinfo.includes(":") ||
        hostCore.startsWith("[") ||
        hostCore.toLowerCase() === "localhost" ||
        hostCore.includes(".") ||
        /:\d{1,5}$/.test(hostM[0]);
      if (!ok) return full;
    }
    return bump(`${prefix}${masks.authMask}@${hostTail}`);
  };
  if (text.includes("@")) {
    text = text.replace(
      /(?<![A-Za-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)([^/?#\s"<>]+)/gi,
      (full, scheme: string, auth: string) => redactUri(full, scheme, auth, false),
    );
    text = text.replace(
      /(?<![A-Za-z0-9+.:/\\-])(\/\/)([^/?#\s"<>]+)/g,
      (full, prefix: string, auth: string) => redactUri(full, prefix, auth, true),
    );
  }

  // 2.5 URL query-string credential parameters
  if (text.includes("?")) {
    text = text.replace(/\?([^\s"'<>#]+)/g, (full, rawQuery: string) => {
      if (!rawQuery.includes("=")) return full;
      let changed = false;
      const parts = rawQuery.split("&").map((seg) => {
        const eq = seg.indexOf("=");
        if (eq <= 0) return seg;
        const k = seg.slice(0, eq);
        const v = seg.slice(eq + 1);
        if (!v || ALREADY_REDACTED_RE.test(v)) return seg;
        let decoded = k;
        try {
          decoded = decodeURIComponent(k.replace(/\+/g, " "));
        } catch {
          decoded = k;
        }
        if (!isCredentialKey(decoded)) return seg;
        if (isWeakCredentialKey(decoded) && isNonSecretLiteralText(decoded, v)) return seg;
        changed = true;
        count += 1;
        return `${k}=${masks.keyMask}`;
      });
      return changed ? `?${parts.join("&")}` : full;
    });
  }

  // 3. CLI credential flags (--api-key, --hf-token, --password, curl -u/-b, docker/mysql/sshpass -p, obsutil -i/-k).
  // Match ONLY the flag token first so non-secret boolean switches (e.g. `--trust-remote-code`) NEVER swallow
  // a subsequent credential flag (`--api-key SECRET`).
  const isCurl = CURL_RE.test(text);
  const isContainerLogin = CONTAINER_LOGIN_RE.test(text);
  const isSshpass = SSHPASS_RE.test(text);
  const isMysql = MYSQL_RE.test(text);
  const isObsutil = OBSUTIL_RE.test(text);

  const cliAnchorRe =
    /(?<![A-Za-z0-9_-])(--[A-Za-z][A-Za-z0-9_-]*(?![A-Za-z0-9_-])|-[sSfkLiIvNg46ORZnGaq]*(?:b[uU]|[uUb])|-p|-[ik])/g;
  const cliEqValRe = new RegExp(`[ \\t]*=[ \\t]*(${QUOTED_OR_BARE_VAL_SRC})`, "y");
  const cliContSepRe = /(?:[ \t]+(?:\\\n[ \t]*)*|\\\n[ \t]*)/y;
  const cliTokenValRe = new RegExp(`(${QUOTED_OR_BARE_VAL_SRC})`, "y");
  const cliEdits: Array<{ start: number; end: number; replacement: string }> = [];

  let fm = cliAnchorRe.exec(text);
  while (fm !== null) {
    const flag = fm[1]!;
    const flagStart = fm.index;
    const flagEnd = flagStart + flag.length;
    const isLongUser = /^--(?:proxy-)?user(?:name)?$/i.test(flag);
    const isShortCurl = !flag.startsWith("--") && flag !== "-p" && flag !== "-i" && flag !== "-k";
    const isShortPwd = flag === "-p";
    const isShortObs = flag === "-i" || flag === "-k";
    const isCmdShortSecret =
      (isShortPwd && (isContainerLogin || isSshpass || isMysql)) || (isShortObs && isObsutil);

    if (!isLongUser && !isShortCurl && !isCmdShortSecret && !isCredentialKey(flag)) {
      fm = cliAnchorRe.exec(text);
      continue;
    }

    // Quoted flag wrapper (`"--api-key" SECRET`)
    const beforeCh = flagStart > 0 ? text[flagStart - 1] : "";
    const wrappedQuote = (beforeCh === '"' || beforeCh === "'") && text[flagEnd] === beforeCh ? beforeCh : "";
    const effectiveEnd = wrappedQuote ? flagEnd + 1 : flagEnd;
    const renderedFlag = wrappedQuote ? `${flag}${wrappedQuote}` : flag;

    // 3a. `--flag=val`
    cliEqValRe.lastIndex = effectiveEnd;
    const eqM = cliEqValRe.exec(text);
    if (eqM) {
      const eqVal = eqM[1]!;
      const allowEq =
        eqVal !== '""' &&
        eqVal !== "''" &&
        !ALREADY_REDACTED_RE.test(eqVal) &&
        !(!isCmdShortSecret && isWeakCredentialKey(flag) && isNonSecretLiteralText(flag, eqVal)) &&
        !(isLongUser && !isCurl && /^\d+(?::\d+)?$/.test(eqVal)) &&
        !(
          isShortCurl &&
          !isCurl &&
          !(flag.endsWith("b") ? eqVal.includes("=") : eqVal.includes(":") && !/^\d+:\d+$/.test(eqVal))
        );
      if (allowEq) {
        cliEdits.push({
          start: flagStart,
          end: effectiveEnd + eqM[0].length,
          replacement: `${renderedFlag}=${masks.flagMask}`,
        });
        count += 1;
        cliAnchorRe.lastIndex = effectiveEnd + eqM[0].length;
      }
      fm = cliAnchorRe.exec(text);
      continue;
    }

    // 3b. Space / `\\\n` separated operand(s)
    if (isShortPwd && isMysql && !isContainerLogin && !isSshpass) {
      fm = cliAnchorRe.exec(text);
      continue;
    }
    const maxArgs = MULTIVALUE_FLAG_RE.test(flag) ? Number.POSITIVE_INFINITY : 1;
    let cursor = effectiveEnd;
    let outChunk = renderedFlag;
    let anyMasked = false;
    let argCount = 0;
    while (cursor < text.length && argCount < maxArgs) {
      cliContSepRe.lastIndex = cursor;
      const sepM = cliContSepRe.exec(text);
      if (!sepM) break;
      const tokStart = cursor + sepM[0].length;
      cliTokenValRe.lastIndex = tokStart;
      const tokM = cliTokenValRe.exec(text);
      if (!tokM) break;
      const tok = tokM[1]!;
      if (tok.startsWith("-")) break;
      if (!isCmdShortSecret && isWeakCredentialKey(flag) && isNonSecretLiteralText(flag, tok)) break;
      if (
        isLongUser &&
        !isCurl &&
        (!tok.includes(":") || /^\d+:\d+$/.test(tok.replace(/^["']|["']$/g, "")))
      ) {
        break;
      }
      if (
        isShortCurl &&
        !isCurl &&
        !(flag.endsWith("b") ? tok.includes("=") : tok.includes(":") && !/^\d+:\d+$/.test(tok))
      ) {
        break;
      }
      if (tok === '""' || tok === "''" || ALREADY_REDACTED_RE.test(tok)) {
        outChunk += `${sepM[0]}${tok}`;
      } else {
        outChunk += `${sepM[0]}${masks.flagMask}`;
        count += 1;
        anyMasked = true;
      }
      cursor = tokStart + tok.length;
      argCount += 1;
    }
    if (anyMasked) {
      cliEdits.push({ start: flagStart, end: cursor, replacement: outChunk });
      cliAnchorRe.lastIndex = Math.max(cliAnchorRe.lastIndex, cursor);
    }
    fm = cliAnchorRe.exec(text);
  }
  if (cliEdits.length > 0) {
    let rebuilt = "";
    let prev = 0;
    for (const edit of cliEdits) {
      rebuilt += text.slice(prev, edit.start) + edit.replacement;
      prev = edit.end;
    }
    rebuilt += text.slice(prev);
    text = rebuilt;
  }

  // Attached short secret flags (`curl -uuser:pass`, `mysql -pSECRET`, `obsutil -iAK -kSK`)
  if (isCurl || isContainerLogin || isSshpass || isMysql || isObsutil) {
    text = text.replace(
      /(?<![A-Za-z0-9_-])(-[sSfkLiIvNg46ORZnGaq]*(?:b[uU]|[uUb])|-p|-[ik])([^\s"'|&;<>()[\]{}=][^\s"'|&;<>()[\]{}]*)/g,
      (full, flag: string, val: string) => {
        if (ALREADY_REDACTED_RE.test(val)) return full;
        if (flag === "-p" && !(isContainerLogin || isSshpass || isMysql)) return full;
        if ((flag === "-i" || flag === "-k") && !isObsutil) return full;
        if (flag !== "-p" && flag !== "-i" && flag !== "-k" && !isCurl) return full;
        return bump(`${flag}${masks.flagMask}`);
      },
    );
  }

  // 4. HTTP Authorization / Proxy-Authorization headers (quoted & bare)
  const quotedAuthRe = new RegExp(
    `(["'])((?:Proxy-)?Authorization[ \\t]*:[ \\t]*)(?:(${AUTH_SCHEME_SRC})([ \\t]+))?([^"'\\r\\n]+)\\1`,
    "gi",
  );
  text = text.replace(
    quotedAuthRe,
    (full, q: string, hdr: string, scheme: string | undefined, sp: string | undefined, val: string) => {
      const trimmed = val.trim();
      if (!trimmed || ALREADY_REDACTED_RE.test(trimmed)) return full;
      return bump(`${q}${hdr}${scheme ? `${scheme}${sp ?? " "}` : ""}${masks.tokenMask}${q}`);
    },
  );
  const bareAuthRe = new RegExp(
    `(?<![A-Za-z0-9_-])((?:Proxy-)?Authorization[ \\t]*:[ \\t]*)(?:(${AUTH_SCHEME_SRC})([ \\t]+))?([^\\r\\n"'|;&]+)`,
    "gi",
  );
  text = text.replace(
    bareAuthRe,
    (full, hdr: string, scheme: string | undefined, sp: string | undefined, val: string) => {
      const trimmed = val.trim();
      if (!trimmed || ALREADY_REDACTED_RE.test(trimmed)) return full;
      if (/^\[REDACTED(?:_[A-Z]+)?\](?:\s|$)/.test(trimmed)) return full;
      return bump(`${hdr}${scheme ? `${scheme}${sp ?? " "}` : ""}${masks.tokenMask}`);
    },
  );

  // 5. Quoted credential headers (`"X-Api-Key: secret"`, `"Cookie: a=1; b=2"`) & bare `Cookie:`
  text = text.replace(
    /(["'])([A-Za-z][A-Za-z0-9_.-]{0,96})([ \t]*:[ \t]*)([^"'\r\n]+)\1/g,
    (full, q: string, header: string, sep: string, body: string) => {
      if (/^(?:proxy-)?authorization$/i.test(header) || !isCredentialKey(header)) return full;
      const trimmed = body.trim();
      if (!trimmed || ALREADY_REDACTED_RE.test(trimmed)) return full;
      return bump(`${q}${header}${sep}${masks.keyMask}${q}`);
    },
  );
  text = text.replace(
    /(?<![A-Za-z0-9_-])((?:Set-)?Cookie[ \t]*:[ \t]*)([^\r\n"'|&]+)/gi,
    (full, hdr: string, body: string) => {
      if (!body.includes("=") || /^\[REDACTED(?:_[A-Z]+)?\]/.test(body.trim())) return full;
      return bump(`${hdr}${masks.keyMask}`);
    },
  );

  // 6. Standalone `Bearer <token>` outside headers
  text = text.replace(
    /(?<![A-Za-z0-9_-])\b(Bearer)([ \t]+)("[^"\r\n]*"|'[^'\r\n]*'|[A-Za-z0-9._~+/=:-]+)/gi,
    (full, bearer: string, sp: string, rawTok: string) => {
      if (ALREADY_REDACTED_RE.test(rawTok) || BEARER_PROSE_STOP_RE.test(rawTok)) return full;
      if (rawTok.startsWith('"') || rawTok.startsWith("'")) {
        const q = rawTok[0]!;
        const inner = rawTok.slice(1, -1);
        if (!inner || ALREADY_REDACTED_RE.test(inner)) return full;
        return bump(`${bearer}${sp}${q}${masks.tokenMask}${q}`);
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTok)) return full;
      return bump(`${bearer}${sp}${masks.tokenMask}`);
    },
  );

  // 7. Inline JSON `"key": "value"` / `"key": [...]` & env/shell/config `KEY=val` / `key: val`
  text = text.replace(
    /("([A-Za-z_][A-Za-z0-9_.-]{0,96})"|'([A-Za-z_][A-Za-z0-9_.-]{0,96})'|(?<![A-Za-z0-9_.-])([A-Za-z_][A-Za-z0-9_.-]{0,96}))([ \t]*[:=][ \t]*)(\[[^\]\r\n]*\]|"(?:\\[^\r\n]|[^"\\\r\n])*"|'(?:''|[^'\r\n])*'|[^\s"'|&;<>(){}[\],]+)/g,
    (
      full,
      rawKeyTok: string,
      dqKey: string | undefined,
      sqKey: string | undefined,
      bareKey: string | undefined,
      sep: string,
      val: string,
    ) => {
      const key = dqKey ?? sqKey ?? bareKey ?? "";
      if (!key || !isCredentialKey(key)) return full;
      if (val === '""' || val === "''" || val === "[]" || ALREADY_REDACTED_RE.test(val)) return full;
      if (isWeakCredentialKey(key) && isNonSecretLiteralText(key, val)) return full;
      if (val.startsWith("[") && val.endsWith("]")) {
        const inner = val.slice(1, -1).trim();
        if (!inner || ALREADY_REDACTED_RE.test(inner)) return full;
        return bump(`${rawKeyTok}${sep}[${masks.keyMask}]`);
      }
      if (val.startsWith('"') && val.endsWith('"')) {
        return bump(`${rawKeyTok}${sep}"${masks.keyMask}"`);
      }
      if (val.startsWith("'") && val.endsWith("'")) {
        return bump(`${rawKeyTok}${sep}'${masks.keyMask}'`);
      }
      return bump(`${rawKeyTok}${sep}${masks.keyMask}`);
    },
  );

  // 8. Standalone provider secret prefixes & compact JWTs
  text = text.replace(
    /\b(?:sk-[A-Za-z0-9_-]{10,}|hf_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[0-9A-Za-z-]{10,})\b/g,
    () => bump(masks.keyMask),
  );
  if (text.includes(".")) {
    text = text.replace(
      /\b((?:e[3wxyz]|[ICD][A-Za-z0-9_-])[A-Za-z0-9_-]{1,})\.((?:e[3wxyz]|[ICD][A-Za-z0-9_-])[A-Za-z0-9_-]{1,})(?:\.([A-Za-z0-9_-]+))?\b/g,
      (full, hdr: string, payload: string) => {
        if (!isJwtJsonSeg(hdr) || !isJwtJsonSeg(payload)) return full;
        return bump(masks.keyMask);
      },
    );
  }

  // 9. IPv4 + RFC-4291 IPv6 addresses
  const ipRes = redactIpAddresses(text, { mask: masks.ipMask, bracketedMask: masks.bracketedIpMask });
  text = ipRes.text;
  count += ipRes.count;

  return { text, count };
}

/**
 * Two-pass fast synchronous sanitizer mirroring `sanitizeDiagnosticText` for non-YAML inputs.
 */
export function sanitizeDiagnosticTextFast(raw: string): { sanitized: string; redactionCount: number } {
  const pass1 = redactDiagnosticCredentialsFast(raw, WORKBENCH_REDACTION_MASKS);
  const stripped = stripDiagnosticControlAndInvisibleChars(pass1.text);
  if (stripped === pass1.text) {
    return { sanitized: stripped, redactionCount: pass1.count };
  }
  const pass2 = redactDiagnosticCredentialsFast(stripped, WORKBENCH_REDACTION_MASKS);
  return { sanitized: pass2.text, redactionCount: pass1.count + pass2.count };
}

/**
 * Known public vLLM / vLLM-Ascend P/D KV connector names that are safe to preserve verbatim
 * in diagnostic blockers and shareable URLs. Any unknown or private connector identifier from
 * a locally imported script collapses to `"UnsupportedConnector"` so private tokens, hostnames,
 * or internal names can never leak into shareable links.
 */
const KNOWN_PUBLIC_PD_CONNECTORS = new Set<string>([
  "MooncakeConnector",
  "MooncakeConnectorV1",
  "MooncakeConnectorV2",
  "MooncakeLayerwiseConnector",
  "MooncakeStoreConnector",
  "NixlConnector",
  "LMCacheConnector",
  "LMCacheConnectorV1",
  "SharedStorageConnector",
  "P2pNcclConnector",
  "LLMDataDistCMgrConnector",
  "MultiConnector",
  "OffloadingConnector",
  "UnsupportedConnector",
]);

function sanitizeSingleConnectorToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "UnsupportedConnector";
  const { sanitized, redactionCount } = sanitizeDiagnosticTextFast(trimmed);
  const clean = sanitized.trim();
  if (redactionCount > 0 || !KNOWN_PUBLIC_PD_CONNECTORS.has(clean)) {
    return "UnsupportedConnector";
  }
  return clean;
}

/**
 * Sanitize an untrusted P/D KV connector identifier before placing it into export blockers or
 * shareable URLs. Supports `"ConnA / ConnB"` dual-pool mismatch labels.
 */
export function sanitizeDiagnosticConnectorLabel(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "UnsupportedConnector";
  const parts = raw.split(/\s*\/\s*/);
  if (parts.length === 2 && parts[0]?.trim() && parts[1]?.trim()) {
    return `${sanitizeSingleConnectorToken(parts[0]!)} / ${sanitizeSingleConnectorToken(parts[1]!)}`;
  }
  return sanitizeSingleConnectorToken(raw);
}

const UNSUPPORTED_CONN_QUOTED_RE = /(不支持的 P\/D KV 连接器\s*)"([^"]+)"/g;

/**
 * Redact credentials, IPs, private connector identifiers, and control characters from a
 * diagnostic export-blocker reason before persisting it in URLs or hardware overlays.
 */
export function sanitizeDiagnosticBlockerReasonFast(raw: string, maxLength = 240): string | null {
  if (typeof raw !== "string") return null;
  const connRedacted = raw.replace(
    UNSUPPORTED_CONN_QUOTED_RE,
    (_full, prefix: string, conn: string) => `${prefix}"${sanitizeDiagnosticConnectorLabel(conn)}"`,
  );
  const { sanitized } = sanitizeDiagnosticTextFast(connRedacted);
  const collapsed = Array.from(sanitized, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? " " : ch;
  })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!collapsed) return null;
  return collapsed.length > maxLength ? `${collapsed.slice(0, Math.max(1, maxLength - 1))}…` : collapsed;
}

const SHAREABLE_SPEC_INT_KEYS: Readonly<Record<string, readonly [number, number]>> = Object.freeze({
  num_speculative_tokens: [0, 64],
  draft_tensor_parallel_size: [1, 128],
  prompt_lookup_max: [1, 1024],
  prompt_lookup_min: [1, 1024],
});
const SHAREABLE_SPEC_BOOL_KEYS = new Set<string>(["disable_padded_drafter_batch"]);
const SHAREABLE_SPEC_STR_KEYS = new Set<string>(["method", "quantization"]);
const SAFE_SPEC_TOKEN_RE = /^[A-Za-z0-9._-]{1,32}$/;
const SUSPICIOUS_SPEC_SECRET_RE =
  /(?:token|secret|pass(?:word)?|pwd|apikey|api[_-]?key|auth|cred|bearer|cookie|session|jwt|private|sk[-_]|hf_|gh[pousr]_|github_pat_|glpat-|akia|asia|aiza|xox[baprs]-)/i;
const SPEC_URL_OR_AUTH_RE = /(?:[a-z][a-z0-9+.-]*:\/\/|\/\/[^/\s]+@|\?[^\s]*=)/i;

/**
 * Recursively inspects a speculative_config object for embedded credentials, tokens, URLs with
 * auth/query params, IPs, or credential-named keys. Returns true when ANY field is unsafe to
 * serialize into a shareable URL or hardware overlay.
 */
export function hasSpeculativeConfigCredential(raw: unknown, depth = 0): boolean {
  if (raw === undefined || raw === null || typeof raw === "boolean" || typeof raw === "number") {
    return false;
  }
  if (depth > 4) return true;
  if (typeof raw === "string") {
    const { sanitized, redactionCount } = sanitizeDiagnosticTextFast(raw);
    if (redactionCount > 0 || sanitized !== raw) return true;
    if (SPEC_URL_OR_AUTH_RE.test(raw)) return true;
    if (SUSPICIOUS_SPEC_SECRET_RE.test(raw)) return true;
    return false;
  }
  if (Array.isArray(raw)) {
    return raw.some((item) => hasSpeculativeConfigCredential(item, depth + 1));
  }
  if (typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (
        k !== "num_speculative_tokens" &&
        k !== "num_speculative_tokens_per_batch_size" &&
        k !== "speculative_token_tree" &&
        k !== "suffix_decoding_corpus_tokens" &&
        isCredentialKey(k)
      ) {
        return true;
      }
      if (hasSpeculativeConfigCredential(v, depth + 1)) return true;
    }
    return false;
  }
  return true;
}

/**
 * Strict allowlist sanitizer for speculative_config objects placed into shareable URLs or
 * hardware deploy overlays. Permits only known non-secret scalar fields (`method`,
 * `num_speculative_tokens`, `draft_tensor_parallel_size`, `prompt_lookup_max`,
 * `prompt_lookup_min`, `disable_padded_drafter_batch`, `quantization`) and flags `rejected: true`
 * whenever private paths, credentials, or unknown keys are present so callers can fail closed.
 */
export function sanitizeShareableSpeculativeConfig(raw: unknown): {
  readonly value: Record<string, string | number | boolean> | undefined;
  readonly rejected: boolean;
} {
  if (raw === undefined || raw === null) return { value: undefined, rejected: false };
  if (typeof raw !== "object" || Array.isArray(raw)) return { value: undefined, rejected: true };
  const out: Record<string, string | number | boolean> = {};
  let rejected = false;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === undefined) continue;
    const intBounds = SHAREABLE_SPEC_INT_KEYS[k];
    if (intBounds) {
      if (typeof v === "number" && Number.isSafeInteger(v) && v >= intBounds[0] && v <= intBounds[1]) {
        out[k] = v;
      } else {
        rejected = true;
      }
      continue;
    }
    if (SHAREABLE_SPEC_BOOL_KEYS.has(k)) {
      if (typeof v === "boolean") out[k] = v;
      else rejected = true;
      continue;
    }
    if (SHAREABLE_SPEC_STR_KEYS.has(k)) {
      if (typeof v === "string") {
        const trimmed = v.trim();
        const { sanitized, redactionCount } = sanitizeDiagnosticTextFast(trimmed);
        if (
          redactionCount === 0 &&
          sanitized.trim() === trimmed &&
          SAFE_SPEC_TOKEN_RE.test(trimmed) &&
          !SUSPICIOUS_SPEC_SECRET_RE.test(trimmed)
        ) {
          out[k] = trimmed;
          continue;
        }
      }
      rejected = true;
      continue;
    }
    rejected = true;
  }
  return { value: Object.keys(out).length > 0 ? out : undefined, rejected };
}
