import { useEffect, useMemo } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { preserveWikiBackParams, workbenchHandoffStore } from "../workbenchHandoff";
import type { Panel } from "./Settings";
import { studioSessionKey } from "./session";

const analysisSections = ["load", "evidence", "size", "replay", "bench"] as const;
export type AnalysisSection = (typeof analysisSections)[number];

const panels: Record<Panel, string> = {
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
const pages = ["topology", "model", "performance", "check", "compare"];
export function routePanel(params: URLSearchParams): Panel | null {
  const tab = params.get("tab");
  const raw =
    params.get("task") ?? (tab === "radar" ? "knobs" : tab === "calculator" ? params.get("panel") : tab);
  if (raw === "pareto" || params.get("mode") === "pareto") return "搜索";
  const explicit = Object.entries(panels).find(([, key]) => key === raw)?.[0];
  if (explicit) return explicit as Panel;
  if (tab === "calculator" && workbenchHandoffStore.getState().calculatorScriptPayload) return "脚本";
  return null;
}

export function useStudioNavigation(modelOnly: boolean, hasBase: boolean) {
  const [params, navigate] = useSearchParams();
  const location = useLocation();
  const travel = useNavigate();
  const session = studioSessionKey(location);
  useEffect(() => {
    // Stamp the entry once, so Back/Forward returns to the same private draft.
    if (location.key === "default" && !location.state?.studioSession) {
      const { pathname, search, hash } = location;
      void travel(
        { pathname, search, hash },
        { replace: true, preventScrollReset: true, state: { ...location.state, studioSession: session } },
      );
    }
  }, [location, session, travel]);
  const detail = useMemo(() => (modelOnly ? null : routePanel(params)), [params, modelOnly]);
  let tab = modelOnly ? 1 : params.get("tab") === "plan" ? 2 : pages.indexOf(params.get("view") ?? "");
  if (tab < 0) tab = detail && ["命令", "排障", "调优", "案例", "脚本", "对账"].includes(detail) ? 3 : 0;
  if (tab === 4 && !hasBase) tab = 0;
  const section = analysisSections.find((x) => x === params.get("analysis")) ?? "load";
  function update(
    i: number,
    panel: Panel | null,
    replace = false,
    scenario?: string,
    target: AnalysisSection = "load",
  ) {
    const buildNext = (source: URLSearchParams) => {
      const old = source.get("tab");
      const legacy = old && ["knobs", "radar", "doctor", "troubleshoot", "wargame"].includes(old);
      const next = legacy ? new URLSearchParams() : new URLSearchParams(source);
      preserveWikiBackParams(next, source);
      for (const key of ["tab", "panel", "task", "view", "case", "mode", "analysis"]) next.delete(key);
      // Preserve published calculator links' implicit defaults across refresh.
      if (old === "calculator") next.set("tab", "calculator");
      if (i > 0) next.set("view", pages[i]!);
      if (i === 2 && target !== "load") next.set("analysis", target);
      if (panel) next.set("task", panels[panel]);
      if (scenario) next.set("case", scenario);
      return next;
    };
    if (buildNext(params).toString() === params.toString()) return;
    navigate((prev) => buildNext(prev), {
      replace,
      preventScrollReset: true,
      state: { studioSession: session },
    });
  }
  return {
    tab,
    detail,
    params,
    explore: (page: "topology" | "model" | "full", q: URLSearchParams) => {
      preserveWikiBackParams(q, params);
      if (page === "full") q.set("catalog", "1");
      if (page === "model") q.set("view", "model");
      travel(
        { pathname: page === "full" ? "/model" : "/tools", search: q.toString() },
        { state: { studioSession: session } },
      );
    },
    section,
    selectSection: (target: AnalysisSection) => update(2, null, true, undefined, target),
    panel: (p: Panel | null, scenario?: string) => update(tab, p, !!detail, scenario, section),
    show: (i: number, target?: AnalysisSection) => update(i, null, !!detail, undefined, target),
  };
}
