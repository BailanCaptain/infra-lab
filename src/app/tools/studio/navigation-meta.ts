import { workbenchHandoffStore } from "../workbenchHandoffStore";

export type StudioPanel =
  | "显存"
  | "参数"
  | "脚本"
  | "对账"
  | "搜索"
  | "命令"
  | "排障"
  | "案例"
  | "调优"
  | "方案";

export type StandaloneDiagnosticTask = "命令" | "排障" | "调优" | "案例";

export const STUDIO_PANELS: Record<StudioPanel, string> = {
  显存: "memory",
  参数: "parameters",
  脚本: "script",
  对账: "reconcile",
  搜索: "search",
  命令: "doctor",
  排障: "troubleshoot",
  案例: "wargame",
  调优: "knobs",
  方案: "plans",
};

export const STANDALONE_TASK_TITLES: Record<StandaloneDiagnosticTask, string> = {
  命令: "启动配置检查",
  排障: "日志排障",
  调优: "参数与验证",
  案例: "故障案例",
};

export const STANDALONE_TASK_TAB_PARAM: Record<StandaloneDiagnosticTask, string> = {
  命令: "doctor",
  排障: "troubleshoot",
  调优: "knobs",
  案例: "wargame",
};

export function routePanel(params: URLSearchParams): StudioPanel | null {
  const tab = params.get("tab");
  const raw =
    params.get("task") ?? (tab === "radar" ? "knobs" : tab === "calculator" ? params.get("panel") : tab);
  if (raw === "pareto" || params.get("mode") === "pareto") return "搜索";
  const explicit = Object.entries(STUDIO_PANELS).find(([, key]) => key === raw)?.[0];
  if (explicit) return explicit as StudioPanel;
  if (tab === "calculator" && workbenchHandoffStore.getState().calculatorScriptPayload) return "脚本";
  return null;
}

const SHARED_NAV_KEYS: ReadonlySet<string> = new Set(["tab", "fromPage", "fromAnchor", "fromTitle"]);

const DOCTOR_KEYS: ReadonlySet<string> = new Set([
  "topology",
  "preset",
  "hw",
  "dhw",
  "ver",
  "fromVer",
  "hint",
  "roce",
  "mid",
  "traits",
  "cmd",
  "pcmd",
  "dcmd",
]);

const TROUBLESHOOT_KEYS: ReadonlySet<string> = new Set([
  "panel",
  "fixture",
  "scenario",
  "step",
  "ghost",
  "zoom",
  "ver",
  "soc",
  "err",
  "model",
  "rank",
  "line",
  "cap",
]);

const KNOB_KEYS: ReadonlySet<string> = new Set([
  "preset",
  "ver",
  "soc",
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
  "sel",
  "goal",
  "kind",
  "q",
]);

const WARGAME_KEYS: ReadonlySet<string> = new Set(["case"]);

const KNOB_MODEL_KINDS: ReadonlySet<string> = new Set(["dense", "moe", "mla_moe", "engram_moe"]);
const KNOB_DISCRIMINATOR_KEYS = [
  "sel",
  "soc",
  "pd",
  "sleep",
  "rfork",
  "lora",
  "goal",
  "kind",
  "q",
  "graph",
] as const;

const STANDALONE_DOCTOR_PRESET_RE = /^(?:minimal|full|pd)-/;
const STANDALONE_KNOB_PRESET_RE = /^preset-/;

/**
 * Closed-set query parameter whitelist deciding whether a `/tools` URL can mount
 * the lightweight `StandaloneDiagnosticShell` without pulling the ~1.67 MB `Studio` bundle.
 * Any `task=*`, saved Studio session, Studio deployment/load/view param, or model catalog `preset`
 * returns `null` so `ToolsPage` mounts full `<LazyStudio>` with model/card/plan context intact.
 */
export function resolveStandaloneDiagnosticTask(
  params: URLSearchParams,
  hasSavedStudioSession: boolean,
): StandaloneDiagnosticTask | null {
  if (hasSavedStudioSession || params.has("task")) return null;
  const tab = params.get("tab");
  const allowed =
    tab === "doctor"
      ? DOCTOR_KEYS
      : tab === "troubleshoot"
        ? TROUBLESHOOT_KEYS
        : tab === "knobs" || tab === "radar"
          ? KNOB_KEYS
          : tab === "wargame"
            ? WARGAME_KEYS
            : null;
  if (!allowed) return null;

  for (const key of params.keys()) {
    if (!SHARED_NAV_KEYS.has(key) && !allowed.has(key)) return null;
  }

  const preset = params.get("preset")?.trim();
  if (tab === "doctor") {
    const topo = params.get("topology");
    if (topo !== null && topo !== "single" && topo !== "pd") return null;
    if (preset && !STANDALONE_DOCTOR_PRESET_RE.test(preset)) return null;
    return "命令";
  }
  if (tab === "troubleshoot") {
    const panel = params.get("panel");
    if (panel !== null && panel !== "logs" && panel !== "timeline") return null;
    return "排障";
  }
  if (tab === "knobs" || tab === "radar") {
    if (preset && !STANDALONE_KNOB_PRESET_RE.test(preset)) return null;
    const model = params.get("model")?.trim();
    if (model && !KNOB_MODEL_KINDS.has(model)) return null;
    if (
      !preset &&
      (params.has("tp") || params.has("dp") || params.has("pp") || params.has("ep")) &&
      !model &&
      !KNOB_DISCRIMINATOR_KEYS.some((k) => params.has(k))
    ) {
      return null;
    }
    return "调优";
  }
  return "案例";
}
