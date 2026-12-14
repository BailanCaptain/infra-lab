import {
  ASCEND_KNOB_CATALOG,
  type AscendKnobSpec,
  createRawJsonLiteral,
  getKnobById,
  getKnobDisplayName,
  KNOB_GOAL_LABELS,
  KNOB_RECIPE_PRESETS,
  type KnobEntryKind,
  type KnobFixAction,
  type KnobRecipePreset,
  type KnobSandboxContext,
  type KnobSelectionMap,
  type KnobTuningGoal,
  parseLosslessJson,
  stringifyLosslessJson,
  URL_SEL_CORRUPT_SENTINEL_PREFIX,
  URL_SEL_PARSE_ERROR_KEY,
} from "../../sim/knobs";
import { BASELINE_KNOB_CONTEXT, parsePositiveTopologyInt } from "./workbenchContext";

type GoalFilter = "all" | KnobTuningGoal;
type EntryKindFilter = "all" | KnobEntryKind;
const CATALOG_ID_SET: ReadonlySet<string> = new Set(ASCEND_KNOB_CATALOG.map((spec) => spec.id));
const GOAL_KEYS: readonly KnobTuningGoal[] = ["ttft", "tpot", "memory", "comm", "graph", "pitfall"];
const CONTEXT_FIELD_LABELS: Readonly<Record<keyof KnobSandboxContext, string>> = {
  version: "目标版本",
  soc: "芯片",
  modelKind: "模型形态",
  graphMode: "图模式",
  tpSize: "TP",
  dpSize: "DP",
  ppSize: "PP",
  epEnabled: "EP",
  sleepMode: "Sleep",
  rforkEnabled: "RFork",
  loraEnabled: "LoRA",
  pdRole: "PD角色",
};

interface FixPreviewLine {
  readonly kind: "add" | "del" | "ctx";
  readonly text: string;
}
function formatKnobValue(val: string | number | boolean): string {
  if (typeof val === "boolean") return val ? "true" : "false";
  return String(val);
}
export function matchesKnobFilter(
  spec: AscendKnobSpec,
  goalFilter: GoalFilter,
  kindFilter: EntryKindFilter,
  rawQuery: string,
): boolean {
  if (goalFilter !== "all" && !spec.goals.includes(goalFilter)) return false;
  if (kindFilter !== "all" && spec.entryKind !== kindFilter) return false;
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const goalText = spec.goals.map((g) => KNOB_GOAL_LABELS[g]).join(" ");
  const haystack = [
    spec.name,
    spec.id,
    spec.jsonPath ?? "",
    spec.cliFlag ?? "",
    spec.summaryZh,
    spec.mechanismZh,
    spec.tradeoffZh,
    spec.replacementHintZh ?? "",
    goalText,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(q);
}

export function matchExactKnobPresetId(
  context: KnobSandboxContext,
  selections: KnobSelectionMap,
  preferredId?: string,
): string | undefined {
  const matches = (p: KnobRecipePreset): boolean => {
    const ctxKeys = Object.keys(p.context) as Array<keyof KnobSandboxContext>;
    for (const k of ctxKeys) {
      if (k === "ppSize") {
        if ((p.context.ppSize ?? 1) !== (context.ppSize ?? 1)) return false;
      } else if (p.context[k] !== context[k]) {
        return false;
      }
    }
    if ((p.context.ppSize ?? 1) !== (context.ppSize ?? 1)) return false;
    const pSelKeys = Object.keys(p.selections);
    const curSelKeys = Object.keys(selections);
    if (pSelKeys.length !== curSelKeys.length) return false;
    for (const k of pSelKeys) {
      if (!Object.hasOwn(selections, k) || selections[k] !== p.selections[k]) return false;
    }
    return true;
  };
  if (preferredId) {
    const pref = KNOB_RECIPE_PRESETS.find((p) => p.id === preferredId);
    if (pref && matches(pref)) return pref.id;
  }
  return KNOB_RECIPE_PRESETS.find(matches)?.id;
}
function formatContextFieldValue(val: unknown): string {
  if (typeof val === "boolean") return val ? "开" : "关";
  return String(val);
}

export function buildFixActionPreviewLines(
  fix: KnobFixAction,
  context: KnobSandboxContext,
  selections: KnobSelectionMap,
): readonly FixPreviewLine[] {
  const lines: FixPreviewLine[] = [];
  if (fix.nextContextPatch) {
    for (const [key, nextVal] of Object.entries(fix.nextContextPatch) as Array<
      [keyof KnobSandboxContext, KnobSandboxContext[keyof KnobSandboxContext]]
    >) {
      if (nextVal === undefined) continue;
      const prevVal = key === "ppSize" ? (context.ppSize ?? 1) : context[key];
      if (prevVal === nextVal) continue;
      const label = CONTEXT_FIELD_LABELS[key] ?? String(key);
      lines.push({
        kind: "ctx",
        text: `${label}: ${formatContextFieldValue(prevVal)} → ${formatContextFieldValue(nextVal)}`,
      });
    }
  }
  if (fix.nextSelections) {
    for (const [knobId, nextVal] of Object.entries(fix.nextSelections)) {
      const name = getKnobDisplayName(knobId);
      const hasPrev = Object.hasOwn(selections, knobId);
      const prevVal = hasPrev ? selections[knobId] : undefined;
      if (nextVal === null) {
        if (hasPrev && prevVal !== undefined) {
          lines.push({ kind: "del", text: `- ${name} = ${formatKnobValue(prevVal)}` });
        } else {
          lines.push({ kind: "del", text: `- 移除 ${name}` });
        }
      } else if (hasPrev && prevVal !== undefined) {
        if (prevVal !== nextVal) {
          lines.push({
            kind: "add",
            text: `${name}: ${formatKnobValue(prevVal)} → ${formatKnobValue(nextVal)}`,
          });
        }
      } else {
        lines.push({ kind: "add", text: `+ ${name} = ${formatKnobValue(nextVal)}` });
      }
    }
  }
  return lines;
}

interface ParsedRadarInit {
  context: KnobSandboxContext;
  selections: Record<string, string | number | boolean>;
  presetId: string;
  goalFilter: GoalFilter;
  kindFilter: EntryKindFilter;
  searchQuery: string;
}

const CUSTOM_CONTEXT_URL_KEYS = [
  "model",
  "graph",
  "tp",
  "dp",
  "pp",
  "pd",
  "ep",
  "sleep",
  "rfork",
  "lora",
] as const;

function parseUrlBoolFlag(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  const norm = raw.trim().toLowerCase();
  if (norm === "1" || norm === "true") return true;
  if (norm === "0" || norm === "false") return false;
  return undefined;
}

const UTF8_ENCODER = new TextEncoder();

function utf8ByteLength(text: string): number {
  return UTF8_ENCODER.encode(text).byteLength;
}

interface UrlUnsafeBareInt {
  readonly source: string;
  readonly floatVal: number;
}

const URL_UNSAFE_BARE_INTS = new WeakMap<object, UrlUnsafeBareInt>();

function parseUrlSelections(raw: string | null): Record<string, string | number | boolean> | undefined {
  if (raw === null) return undefined;
  const rawBytes = utf8ByteLength(raw);
  if (rawBytes === 0 || rawBytes > 262144) {
    return { [URL_SEL_PARSE_ERROR_KEY]: rawBytes > 262144 ? "oversized" : "malformed" };
  }
  const trimmed = raw.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
  if (trimmed === "none") return {};
  if (trimmed.length === 0 || !trimmed.startsWith("{")) {
    return { [URL_SEL_PARSE_ERROR_KEY]: "malformed" };
  }
  try {
    const parsed = parseLosslessJson(trimmed, (source, floatVal, isIntToken) => {
      if (!Number.isFinite(floatVal)) {
        if (isIntToken) {
          const box = {};
          URL_UNSAFE_BARE_INTS.set(box, { source, floatVal });
          return box;
        }
        return `${URL_SEL_CORRUPT_SENTINEL_PREFIX}non_finite`;
      }
      if (isIntToken && !Number.isSafeInteger(floatVal)) {
        const box = {};
        URL_UNSAFE_BARE_INTS.set(box, { source, floatVal });
        return box;
      }
      return floatVal;
    });
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || URL_UNSAFE_BARE_INTS.has(parsed)) {
      return { [URL_SEL_PARSE_ERROR_KEY]: "malformed" };
    }
    const out: Record<string, string | number | boolean> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (key === URL_SEL_PARSE_ERROR_KEY) {
        out[URL_SEL_PARSE_ERROR_KEY] = typeof val === "string" && val.length <= 64 ? val : "malformed";
        continue;
      }
      if (!CATALOG_ID_SET.has(key)) continue;
      const spec = getKnobById(key);
      const bareInt = val && typeof val === "object" ? URL_UNSAFE_BARE_INTS.get(val) : undefined;
      if (bareInt) {
        if (spec?.valueType === "int" || spec?.valueType === "float") {
          out[key] =
            utf8ByteLength(bareInt.source) <= 4096
              ? bareInt.source
              : `${URL_SEL_CORRUPT_SENTINEL_PREFIX}oversized`;
        } else {
          out[key] = Number.isFinite(bareInt.floatVal)
            ? bareInt.floatVal
            : `${URL_SEL_CORRUPT_SENTINEL_PREFIX}non_finite`;
        }
      } else if (typeof val === "string") {
        out[key] = utf8ByteLength(val) <= 4096 ? val : `${URL_SEL_CORRUPT_SENTINEL_PREFIX}oversized`;
      } else if (typeof val === "number" || typeof val === "boolean") {
        out[key] = val;
      } else if (val !== undefined) {
        out[key] = `${URL_SEL_CORRUPT_SENTINEL_PREFIX}non_primitive`;
      }
    }
    return out;
  } catch {
    return { [URL_SEL_PARSE_ERROR_KEY]: "malformed" };
  }
}

function serializeUrlSelectionEntries(
  sortedEntries: ReadonlyArray<readonly [string, string | number | boolean | undefined]>,
): string {
  const obj: Record<string, unknown> = {};
  for (const [k, val] of sortedEntries) {
    if (val === undefined) continue;
    if (typeof val === "number") {
      if (!Number.isFinite(val)) {
        obj[k] = `${URL_SEL_CORRUPT_SENTINEL_PREFIX}non_finite`;
      } else if (!Number.isSafeInteger(val) && Number.isInteger(val)) {
        // Preserve float token classification across URL write-back so e.g. 1e20 never flips to bare integer
        obj[k] = createRawJsonLiteral(val.toExponential(), { isIntToken: false, floatVal: val });
      } else {
        obj[k] = val;
      }
    } else {
      obj[k] = val;
    }
  }
  return stringifyLosslessJson(obj);
}

export function appendKnobRadarStateParams(
  params: URLSearchParams,
  opts: {
    context: KnobSandboxContext;
    selections: KnobSelectionMap;
    matchedPresetId?: string | undefined;
    goalFilter: GoalFilter;
    kindFilter: EntryKindFilter;
    searchQuery: string;
    omitDefaultPreset?: boolean | undefined;
  },
): void {
  const { context, selections, matchedPresetId, goalFilter, kindFilter, searchQuery, omitDefaultPreset } =
    opts;
  const defaultPresetId = KNOB_RECIPE_PRESETS[0]?.id;
  if (matchedPresetId) {
    if (!omitDefaultPreset || matchedPresetId !== defaultPresetId) {
      params.set("preset", matchedPresetId);
    }
  } else {
    params.set("ver", context.version);
    params.set("soc", context.soc);
    params.set("model", context.modelKind);
    params.set("graph", context.graphMode);
    params.set("tp", String(context.tpSize));
    params.set("dp", String(context.dpSize));
    params.set("pp", String(context.ppSize ?? 1));
    params.set("pd", context.pdRole);
    params.set("ep", context.epEnabled ? "1" : "0");
    params.set("sleep", context.sleepMode ? "1" : "0");
    params.set("rfork", context.rforkEnabled ? "1" : "0");
    params.set("lora", context.loraEnabled ? "1" : "0");
    const sortedEntries = Object.entries(selections)
      .filter(([, val]) => val !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    params.set("sel", sortedEntries.length === 0 ? "none" : serializeUrlSelectionEntries(sortedEntries));
  }
  if (goalFilter !== "all") params.set("goal", goalFilter);
  if (kindFilter !== "all") params.set("kind", kindFilter);
  if (searchQuery.trim()) params.set("q", searchQuery.trim().slice(0, 80));
}

export function resolveInitialRadarState(
  initialPresetId: string | undefined,
  searchParams: URLSearchParams | undefined,
): ParsedRadarInit {
  const urlPreset = searchParams?.get("preset")?.trim();
  const hasExplicitSel = Boolean(searchParams?.has("sel"));
  const hasCustomCtxParam = Boolean(
    searchParams && CUSTOM_CONTEXT_URL_KEYS.some((key) => searchParams.has(key)),
  );
  const useCustomBase = !urlPreset && (hasExplicitSel || hasCustomCtxParam);

  const targetPresetId = urlPreset || initialPresetId || KNOB_RECIPE_PRESETS[0]!.id;
  const matchedPreset = useCustomBase
    ? undefined
    : (KNOB_RECIPE_PRESETS.find((p) => p.id === targetPresetId) ?? KNOB_RECIPE_PRESETS[0]);

  let context: KnobSandboxContext = matchedPreset
    ? { ...matchedPreset.context, ppSize: matchedPreset.context.ppSize ?? 1 }
    : { ...BASELINE_KNOB_CONTEXT, ppSize: BASELINE_KNOB_CONTEXT.ppSize ?? 1 };
  let selections: Record<string, string | number | boolean> = matchedPreset
    ? { ...matchedPreset.selections }
    : {};

  if (searchParams) {
    const ver = searchParams.get("ver")?.trim();
    if (ver === "v0.30.0" || ver === "v0.32.0rc" || ver === "v0.34.0" || ver === "main") {
      context = { ...context, version: ver };
    }

    const soc = searchParams.get("soc")?.trim();
    if (soc === "A2" || soc === "A3" || soc === "310P" || soc === "A5") {
      context = { ...context, soc };
    }

    const model = searchParams.get("model")?.trim();
    if (model === "dense" || model === "moe" || model === "mla_moe" || model === "engram_moe") {
      context = { ...context, modelKind: model };
    }

    const graph = searchParams.get("graph")?.trim();
    if (
      graph === "FULL_AND_PIECEWISE" ||
      graph === "FULL_DECODE_ONLY" ||
      graph === "PIECEWISE" ||
      graph === "NONE"
    ) {
      context = { ...context, graphMode: graph };
    }

    const tpParsed = parsePositiveTopologyInt(searchParams.get("tp"));
    if (tpParsed !== null) {
      context = { ...context, tpSize: tpParsed as KnobSandboxContext["tpSize"] };
    }

    const dpParsed = parsePositiveTopologyInt(searchParams.get("dp"));
    if (dpParsed !== null) {
      context = { ...context, dpSize: dpParsed as KnobSandboxContext["dpSize"] };
    }

    const ppParsed = parsePositiveTopologyInt(searchParams.get("pp"));
    if (ppParsed !== null) {
      context = { ...context, ppSize: ppParsed as NonNullable<KnobSandboxContext["ppSize"]> };
    }

    const pd = searchParams.get("pd")?.trim();
    if (pd === "none" || pd === "prefill" || pd === "decode") {
      context = { ...context, pdRole: pd };
    }

    const epFlag = parseUrlBoolFlag(searchParams.get("ep"));
    if (epFlag !== undefined) context = { ...context, epEnabled: epFlag };

    const sleepFlag = parseUrlBoolFlag(searchParams.get("sleep"));
    if (sleepFlag !== undefined) context = { ...context, sleepMode: sleepFlag };

    const rforkFlag = parseUrlBoolFlag(searchParams.get("rfork"));
    if (rforkFlag !== undefined) context = { ...context, rforkEnabled: rforkFlag };

    const loraFlag = parseUrlBoolFlag(searchParams.get("lora"));
    if (loraFlag !== undefined) context = { ...context, loraEnabled: loraFlag };

    const parsedSel = parseUrlSelections(searchParams.get("sel"));
    if (parsedSel !== undefined) {
      selections = parsedSel;
    }
  }

  const rawGoal = searchParams?.get("goal")?.trim() as GoalFilter | undefined;
  const goalFilter: GoalFilter =
    rawGoal && (rawGoal === "all" || GOAL_KEYS.includes(rawGoal)) ? rawGoal : "all";

  const rawKind = searchParams?.get("kind")?.trim() as EntryKindFilter | undefined;
  const kindFilter: EntryKindFilter =
    rawKind === "env" || rawKind === "additional_config" || rawKind === "cli_core" ? rawKind : "all";

  const searchQuery = searchParams?.get("q")?.slice(0, 120) ?? "";

  return {
    context,
    selections,
    presetId: matchedPreset?.id ?? "",
    goalFilter,
    kindFilter,
    searchQuery,
  };
}
