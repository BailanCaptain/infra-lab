/**
 * Centralized path-aware parameter version resolver shared by:
 * - `scripts/wiki/reader-plugin.ts` (build-time serve fence stamping)
 * - `src/app/wiki/CompiledHastView.tsx` (runtime Doctor handoff fallback)
 * - `src/app/wiki/paramVersion.ts` (catalog & page version lookup)
 *
 * Lives in `src/sim/shared/` (outside the `sim-rules` Vite chunk) so WikiPage does not statically
 * pull `sim-rules` / `sim-modelspec` into its chunk closure.
 */
import {
  ASCEND_TARGET_VERSIONS,
  type AscendTargetVersion,
  resolveActiveBaselineVersion,
  type VersionProvenance,
  type WireAscendTargetVersion,
} from "./doctorTraitContract";

export interface ParamVersionCatalogEntryLike {
  readonly additionalConfigPath?: string | undefined;
  readonly statusByVersion: Readonly<Partial<Record<WireAscendTargetVersion, string>>>;
}

export interface ParamVersionCatalogLookup {
  readonly getUnifiedParamByWikiParamId: (id: string) => ParamVersionCatalogEntryLike | null;
  readonly getUnifiedParamByAdditionalConfigPath: (path: string) => ParamVersionCatalogEntryLike | null;
  /** Leaf keys that are supported in `v0.34.0+` (`v0.34.0` / `main`). */
  readonly postBaselineAdditionalSubkeys?: ReadonlySet<string>;
  /** Leaf keys that are supported ONLY on `main` (absent in `v0.34.0`). */
  readonly mainOnlyAdditionalSubkeys?: ReadonlySet<string>;
}

export interface ParamVersionPageLike {
  readonly id: string;
  readonly type: string;
  readonly verified: readonly string[];
  readonly summary?: string | undefined;
}

export interface ParsedServeCouplingHint {
  readonly enableFusedMc2?: number | undefined;
  readonly mainOnlyAdditionalConfigKeys?: readonly string[] | undefined;
}

/**
 * Exact path-aware upstream rules (verified against `vllm-ascend@4fdaeb39` & `d9945916`).
 */
export interface PathVersionRule {
  readonly v034: boolean;
  readonly main: boolean;
  readonly note: string;
}

export const PATH_AWARE_PARAM_VERSION_RULES: Readonly<Record<string, PathVersionRule>> = Object.freeze({
  // v0.34.0-only (`4fdaeb39:ascend_config.py:681` + `kv_trace_config.py:16-17`); extra="forbid" on main@d9945916
  kv_trace: { v034: true, main: false, note: "kv_trace 仅存在于 v0.34.0，main 已移除" },
  "kv_trace.enabled": { v034: true, main: false, note: "kv_trace.enabled 仅存在于 v0.34.0" },
  "kv_trace.action": { v034: true, main: false, note: "kv_trace.action 仅存在于 v0.34.0" },
  // main-only under Option 1 Dec 6 lock (`d9945916:ascend_config.py`)
  npu_op_timeout_seconds: {
    v034: false,
    main: true,
    note: "npu_op_timeout_seconds 在 Dec 6 锁定窗口中仅存在于 main",
  },
  operator_timeout_ms: {
    v034: false,
    main: true,
    note: "operator_timeout_ms 在 Dec 6 锁定窗口中仅存在于 main",
  },
  // shared_engram: v0.34.0 uses singular `endpoint`; main adds `endpoints` while keeping `endpoint` as compat alias
  shared_engram: { v034: true, main: true, note: "shared_engram 自 v0.34.0 起可用" },
  "shared_engram.endpoint": {
    v034: true,
    main: true,
    note: "shared_engram.endpoint 在 v0.34.0 与 main（兼容别名）均可用",
  },
  "shared_engram.endpoints": {
    v034: false,
    main: true,
    note: "shared_engram.endpoints 仅在 main 可用",
  },
});

const V034_SUPPORTED_FALLBACK_KEYS = new Set<string>([
  "store_port_base",
  "expert_offload_config",
  "expert_placement_path",
  "fp8_mode",
  "shared_engram",
  "runtime_config",
  "runtime_config_path",
  "runtime_config_hot_reload",
  "quantized_all_reduce_config",
  "gdn_internal_prefill_checkpoints",
  "kv_pool_range_debug",
  "megamoe_shared_expert_fusion",
  "kv_trace",
]);

const MAIN_ONLY_FALLBACK_KEYS = new Set<string>([
  "npu_op_timeout_seconds",
  "operator_timeout_ms",
  "shared_engram.endpoints",
]);

const JSON_PROP_KEY_RE = /["']([a-zA-Z_][a-zA-Z0-9_.]*)["']\s*:/g;
const ENABLE_FUSED_MC2_MODE3_RE = /["']enable_fused_mc2["']\s*:\s*3\b/;
const V034_PLUS_SUMMARY_RE = /^(?:main\s*分支新增|v0\.3[4-9](?:\.\d+)?(?:rc)?\s*(?:起|与\s*main\s*新增))/i;
const MAIN_ONLY_SUMMARY_RE = /^main\s*分支新增/i;

function flattenObjectPaths(obj: Record<string, unknown>, prefix = "", out: string[] = []): string[] {
  for (const [key, val] of Object.entries(obj)) {
    const dotted = prefix ? `${prefix}.${key}` : key;
    out.push(dotted);
    if (val && typeof val === "object" && !Array.isArray(val)) {
      flattenObjectPaths(val as Record<string, unknown>, dotted, out);
    }
  }
  return out;
}

/**
 * Extract balanced `--additional-config` JSON object(s) from a shell command and return
 * full dotted paths (e.g. `shared_engram.endpoints`, `kv_trace.action`), falling back to
 * regex key extraction if the JSON snippet is partial or templated.
 */
export function extractAdditionalConfigPaths(commandText: string): {
  readonly paths: readonly string[];
  readonly enableFusedMc2Value?: number | undefined;
} {
  const paths = new Set<string>();
  let enableFusedMc2Value: number | undefined;
  let enableFusedMc2Pos = -1;

  // 1. Dotted CLI flags: `--additional-config.shared_engram.endpoints '[...]'` or `--additional-config.shared_engram '{"endpoints":[...]}'`
  const dottedRe = /(?:^|[\s;|&])--additional[-_]config\.([a-zA-Z_][a-zA-Z0-9_.]*)(?:=|\s+)?/g;
  let foundDotted = false;
  let dottedMatch = dottedRe.exec(commandText);
  while (dottedMatch !== null) {
    foundDotted = true;
    const fullPath = dottedMatch[1]!;
    const segs = fullPath.split(".");
    for (let i = 0; i < segs.length; i++) {
      paths.add(segs.slice(0, i + 1).join("."));
    }
    let valIdx = dottedMatch.index + dottedMatch[0].length;
    while (valIdx < commandText.length && /\s/.test(commandText[valIdx]!)) valIdx++;
    const quote = commandText[valIdx] === "'" || commandText[valIdx] === '"' ? commandText[valIdx] : null;
    const afterQuote = quote ? valIdx + 1 : valIdx;
    if (commandText[afterQuote] === "{") {
      let rawSlice: string | null = null;
      if (quote === '"') {
        let endQuote = -1;
        let escaped = false;
        for (let j = afterQuote; j < commandText.length; j++) {
          const ch = commandText[j]!;
          if (escaped) {
            escaped = false;
            continue;
          }
          if (ch === "\\") {
            escaped = true;
            continue;
          }
          if (ch === '"') {
            endQuote = j;
            break;
          }
        }
        if (endQuote > afterQuote) {
          rawSlice = commandText
            .slice(afterQuote, endQuote)
            .replace(/\\\r?\n/g, " ")
            .replace(/\\"/g, '"')
            .replace(/\\\\/g, "\\");
        }
      }
      if (rawSlice === null) {
        let depth = 0;
        let inStr: string | null = null;
        let escaped = false;
        let end = -1;
        for (let j = afterQuote; j < commandText.length; j++) {
          const ch = commandText[j]!;
          if (inStr) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === inStr) inStr = null;
            continue;
          }
          if (ch === '"' || ch === "'") {
            inStr = ch;
            continue;
          }
          if (ch === "{") depth++;
          else if (ch === "}") {
            depth--;
            if (depth === 0) {
              end = j + 1;
              break;
            }
          }
        }
        if (end > afterQuote) {
          rawSlice = commandText.slice(afterQuote, end).replace(/\\\r?\n/g, " ");
        }
      }
      if (rawSlice) {
        try {
          const parsed = JSON.parse(rawSlice) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            for (const p of flattenObjectPaths(parsed as Record<string, unknown>, fullPath)) paths.add(p);
          }
        } catch {
          JSON_PROP_KEY_RE.lastIndex = 0;
          let m = JSON_PROP_KEY_RE.exec(rawSlice);
          while (m !== null) {
            if (m[1]) paths.add(`${fullPath}.${m[1]}`);
            m = JSON_PROP_KEY_RE.exec(rawSlice);
          }
        }
      }
    } else if (fullPath === "enable_fused_mc2") {
      const scalarMatch = /^([^\s;|&]+)/.exec(commandText.slice(valIdx));
      if (scalarMatch?.[1]) {
        const parsedNum = Number(scalarMatch[1].replace(/^['"]|['"]$/g, ""));
        if (Number.isFinite(parsedNum) && dottedMatch.index >= enableFusedMc2Pos) {
          enableFusedMc2Value = parsedNum;
          enableFusedMc2Pos = dottedMatch.index;
        }
      }
    }
    dottedMatch = dottedRe.exec(commandText);
  }

  // 2. Locate `--additional-config` / `--additional_config` JSON objects (single-quoted, double-quoted escaped, or bare)
  const flagRe = /(?:^|[\s;|&])--additional[-_]config(?:=|\s+)/g;
  let flagMatch = flagRe.exec(commandText);
  const additionalRawSlices: string[] = [];
  while (flagMatch !== null) {
    let idx = flagMatch.index + flagMatch[0].length;
    while (idx < commandText.length && /\s/.test(commandText[idx]!)) idx++;
    const quote = commandText[idx] === "'" || commandText[idx] === '"' ? commandText[idx] : null;
    if (quote) idx++;
    if (commandText[idx] === "{") {
      let rawSlice: string | null = null;
      if (quote === '"') {
        // Consume until matching unescaped closing `"` and unescape shell `\"` / `\\`
        let endQuote = -1;
        let escaped = false;
        for (let j = idx; j < commandText.length; j++) {
          const ch = commandText[j]!;
          if (escaped) {
            escaped = false;
            continue;
          }
          if (ch === "\\") {
            escaped = true;
            continue;
          }
          if (ch === '"') {
            endQuote = j;
            break;
          }
        }
        if (endQuote > idx) {
          rawSlice = commandText
            .slice(idx, endQuote)
            .replace(/\\\r?\n/g, " ")
            .replace(/\\"/g, '"')
            .replace(/\\\\/g, "\\");
        }
      }
      if (rawSlice === null) {
        let depth = 0;
        let inStr: string | null = null;
        let escaped = false;
        let end = -1;
        for (let j = idx; j < commandText.length; j++) {
          const ch = commandText[j]!;
          if (inStr) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === inStr) inStr = null;
            continue;
          }
          if (ch === '"' || ch === "'") {
            inStr = ch;
            continue;
          }
          if (ch === "{") depth++;
          else if (ch === "}") {
            depth--;
            if (depth === 0) {
              end = j + 1;
              break;
            }
          }
        }
        if (end > idx) {
          rawSlice = commandText.slice(idx, end).replace(/\\\r?\n/g, " ");
        }
      }
      if (rawSlice) {
        additionalRawSlices.push(rawSlice);
        try {
          const parsed = JSON.parse(rawSlice) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const rec = parsed as Record<string, unknown>;
            for (const p of flattenObjectPaths(rec)) paths.add(p);
            if (typeof rec.enable_fused_mc2 === "number" && flagMatch.index >= enableFusedMc2Pos) {
              enableFusedMc2Value = rec.enable_fused_mc2;
              enableFusedMc2Pos = flagMatch.index;
            }
          }
        } catch {
          // Scoped fallback regex ONLY on this `--additional-config` JSON slice (never other flags!)
          JSON_PROP_KEY_RE.lastIndex = 0;
          let m = JSON_PROP_KEY_RE.exec(rawSlice);
          while (m !== null) {
            if (m[1]) paths.add(m[1]);
            m = JSON_PROP_KEY_RE.exec(rawSlice);
          }
          if (flagMatch.index >= enableFusedMc2Pos && ENABLE_FUSED_MC2_MODE3_RE.test(rawSlice)) {
            enableFusedMc2Value = 3;
            enableFusedMc2Pos = flagMatch.index;
          }
        }
      }
    }
    flagMatch = flagRe.exec(commandText);
  }

  // Fallback for bare/partial JSON snippets only when NO other non-additional config flag is present
  if (
    additionalRawSlices.length === 0 &&
    !foundDotted &&
    !/--(?:speculative|compilation|kv[-_]transfer|hf[-_]overrides|override)[-_a-z]*\b/i.test(commandText)
  ) {
    if (commandText.trimStart().startsWith("{") || /--additional[-_]config\b/.test(commandText)) {
      JSON_PROP_KEY_RE.lastIndex = 0;
      let m = JSON_PROP_KEY_RE.exec(commandText);
      while (m !== null) {
        if (m[1]) paths.add(m[1]);
        m = JSON_PROP_KEY_RE.exec(commandText);
      }
      if (enableFusedMc2Value === undefined && ENABLE_FUSED_MC2_MODE3_RE.test(commandText)) {
        enableFusedMc2Value = 3;
      }
    }
  }

  return { paths: [...paths], enableFusedMc2Value };
}

export function isCatalogEntryMainOnly(entry: ParamVersionCatalogEntryLike): boolean {
  return entry.statusByVersion["v0.34.0"] !== "supported" && entry.statusByVersion.main === "supported";
}

export function isCatalogEntryV034Plus(entry: ParamVersionCatalogEntryLike): boolean {
  return entry.statusByVersion["v0.34.0"] === "supported" || entry.statusByVersion.main === "supported";
}

export interface ResolveParamRuleVersionInput {
  readonly commandText: string;
  readonly rawInput?: string | undefined;
  readonly page?: ParamVersionPageLike | undefined;
  readonly coupling?: ParsedServeCouplingHint | undefined;
  readonly catalog?: ParamVersionCatalogLookup | undefined;
  readonly activeWindow?: readonly string[] | undefined;
}

export interface ResolveParamRuleVersionResult {
  readonly version: AscendTargetVersion;
  readonly provenance: VersionProvenance<AscendTargetVersion>;
  readonly reason: string;
  readonly hasVersionConflict: boolean;
}

/**
 * Single path-aware resolver determining the best active `AscendTargetVersion` for a Wiki
 * `vllm serve` command fence or parameter page.
 */
export function resolveParamRuleVersion(input: ResolveParamRuleVersionInput): ResolveParamRuleVersionResult {
  const activeWindow = input.activeWindow ?? ASCEND_TARGET_VERSIONS;
  const baseline = resolveActiveBaselineVersion(activeWindow);
  const effectiveCommandText = input.commandText ?? input.rawInput ?? "";
  const { paths, enableFusedMc2Value } = extractAdditionalConfigPaths(effectiveCommandText);
  const fusedMc2 = input.coupling?.enableFusedMc2 ?? enableFusedMc2Value;

  let requiresV034Only = false;
  let requiresMainOnly = false;
  let requiresV034Plus = false;
  let reason = `默认基线 ${baseline}`;

  // 1. Explicit path-aware rules take top priority (exact dotted path before leaf).
  for (const path of paths) {
    const exactRule = PATH_AWARE_PARAM_VERSION_RULES[path];
    if (exactRule) {
      if (exactRule.v034 && !exactRule.main) {
        requiresV034Only = true;
        reason = exactRule.note;
      } else if (!exactRule.v034 && exactRule.main) {
        requiresMainOnly = true;
        reason = exactRule.note;
      } else if (exactRule.v034 && exactRule.main) {
        requiresV034Plus = true;
        reason = exactRule.note;
      }
      continue;
    }

    if (input.catalog) {
      const entry = input.catalog.getUnifiedParamByAdditionalConfigPath(path);
      if (entry) {
        if (isCatalogEntryMainOnly(entry)) {
          requiresMainOnly = true;
          reason = `参数 ${path} 仅在 main 支持`;
        } else if (isCatalogEntryV034Plus(entry)) {
          requiresV034Plus = true;
          reason = `参数 ${path} 自 v0.34.0 起支持`;
        }
        continue;
      }
      const leaf = path.split(".").at(-1) ?? path;
      if (input.catalog.mainOnlyAdditionalSubkeys?.has(leaf)) {
        requiresMainOnly = true;
        reason = `子键 ${path} 仅在 main 支持`;
      } else if (input.catalog.postBaselineAdditionalSubkeys?.has(leaf)) {
        requiresV034Plus = true;
        reason = `子键 ${path} 自 v0.34.0 起支持`;
      }
    } else {
      const leaf = path.split(".").at(-1) ?? path;
      if (MAIN_ONLY_FALLBACK_KEYS.has(path) || MAIN_ONLY_FALLBACK_KEYS.has(leaf)) {
        requiresMainOnly = true;
        reason = `参数 ${path} 仅在 main 支持`;
      } else if (V034_SUPPORTED_FALLBACK_KEYS.has(path) || V034_SUPPORTED_FALLBACK_KEYS.has(leaf)) {
        requiresV034Plus = true;
        reason = `参数 ${path} 自 v0.34.0 起支持`;
      }
    }
  }

  // 2. Fix P2-06 bug: `enable_fused_mc2 === 3` is supported in v0.34.0@4fdaeb39 (NOT main-only!).
  if (fusedMc2 === 3) {
    requiresV034Plus = true;
    if (!requiresV034Only && !requiresMainOnly) {
      reason = "enable_fused_mc2=3 已在 v0.34.0（4fdaeb39）支持";
    }
  }

  // 3. Honor parsed mainOnlyAdditionalConfigKeys, excluding keys explicitly supported in v0.34.0.
  for (const key of input.coupling?.mainOnlyAdditionalConfigKeys ?? []) {
    const rule = PATH_AWARE_PARAM_VERSION_RULES[key];
    if (rule?.v034) {
      requiresV034Plus = true;
      continue;
    }
    if (V034_SUPPORTED_FALLBACK_KEYS.has(key)) {
      requiresV034Plus = true;
      continue;
    }
    requiresMainOnly = true;
    reason = `参数 ${key} 仅在 main 支持`;
  }

  // 4. Page-level hints (param catalog entry or frontmatter verified/summary).
  if (input.page) {
    const pageEntry = input.catalog?.getUnifiedParamByWikiParamId(input.page.id);
    if (pageEntry) {
      if (isCatalogEntryMainOnly(pageEntry)) {
        requiresMainOnly = true;
        reason = `页面 ${input.page.id} 仅在 main 支持`;
      } else if (isCatalogEntryV034Plus(pageEntry)) {
        requiresV034Plus = true;
        reason = `页面 ${input.page.id} 自 v0.34.0 起支持`;
      }
    } else if (input.page.id === "kv-trace-7927dd9521ca") {
      requiresV034Only = true;
      reason = "kv_trace 仅存在于 v0.34.0";
    } else if (input.page.id === "npu-op-timeout-seconds-b0b26172f243") {
      requiresMainOnly = true;
      reason = "npu_op_timeout_seconds 仅在 main 支持";
    } else if (input.page.verified.includes("main") && !input.page.verified.includes("releases/v0.34.0")) {
      requiresMainOnly = true;
      reason = `页面 ${input.page.id} 仅标注 main`;
    } else if (input.page.verified.includes("releases/v0.34.0")) {
      requiresV034Plus = true;
      reason = `页面 ${input.page.id} 自 v0.34.0 起可用`;
    } else if (input.page.type === "param" && input.page.summary) {
      const trimmedSummary = input.page.summary.trim();
      if (MAIN_ONLY_SUMMARY_RE.test(trimmedSummary)) {
        requiresMainOnly = true;
        reason = `参数摘要声明 main 分支新增`;
      } else if (V034_PLUS_SUMMARY_RE.test(trimmedSummary)) {
        requiresV034Plus = true;
        reason = `参数摘要声明 v0.34.0+ 支持`;
      }
    }
  }

  const hasVersionConflict = requiresV034Only && requiresMainOnly;
  let version: AscendTargetVersion = baseline;
  if (hasVersionConflict) {
    version = "v0.34.0";
    reason = "命令同时包含仅 v0.34.0 支持的参数与仅 main 支持的参数（存在跨版本冲突），暂按 v0.34.0 口径打开";
  } else if (requiresV034Only) {
    version = "v0.34.0";
  } else if (requiresMainOnly) {
    version = "main";
  } else if (requiresV034Plus) {
    version = "v0.34.0";
  }

  return {
    version,
    provenance: {
      requestedVersion: version,
      effectiveVersion: version,
      versionSource: version === baseline ? "default" : "command-inferred",
      wasLegacyRedirect: false,
    },
    reason,
    hasVersionConflict,
  };
}
