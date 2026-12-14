import "../../design/tools.css";
import { useContext, useMemo, useState } from "react";
import type { WikiToolSpec } from "../../content/wiki/toolFence";
import {
  ASCEND_KNOB_CATALOG,
  evaluateKnobRecipe,
  KNOB_GOAL_LABELS,
  type KnobTuningGoal,
} from "../../sim/knobs";
import { useOptionalWikiAssistant } from "../wiki/assistant-context";
import { DiagramPageContext } from "../wiki/page-context";
import { KnobEditor, KnobPreview, type Recipe, type Source, SourceSelect } from "./KnobEditor";
import {
  appendKnobRadarStateParams,
  matchExactKnobPresetId,
  matchesKnobFilter,
  resolveInitialRadarState,
} from "./knobLink";

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,127}$/i;
const MINIMAL_COLLAPSED_LIMIT = 8;
function resolveEmbeddedFromPage(pageCtxSlug: string, assistantCurrentId: string | undefined): string {
  if (pageCtxSlug && SAFE_SLUG_RE.test(pageCtxSlug.trim())) return pageCtxSlug.trim();
  if (assistantCurrentId && SAFE_SLUG_RE.test(assistantCurrentId.trim())) return assistantCurrentId.trim();
  if (typeof window !== "undefined") {
    const m = /^#\/wiki\/([a-z0-9][a-z0-9-_]{0,127})/i.exec(window.location.hash ?? "");
    if (m?.[1]) return m[1];
  }
  return "";
}

interface Props {
  mode?: "minimal" | "full" | undefined;
  title?: string | undefined;
  summary?: string | undefined;
  initialPresetId?: string | undefined;
}
export function AscendKnobRadarView({ mode = "minimal", initialPresetId, title, summary }: Props) {
  const slug = useContext(DiagramPageContext);
  const assistant = useOptionalWikiAssistant();
  const [initial] = useState(() => resolveInitialRadarState(initialPresetId, undefined));
  const [{ context, selections }, edit] = useState<Recipe>(initial);
  const [goalFilter, goal] = useState<"all" | KnobTuningGoal>("all");
  const [kindFilter, kind] = useState<Source>("all");
  const [searchQuery, filter] = useState("");
  const [expanded, expand] = useState(mode === "full");
  const matches = useMemo(
    () =>
      ASCEND_KNOB_CATALOG.filter((k) => matchesKnobFilter(k, goalFilter, kindFilter, searchQuery)).sort(
        (a, b) => Number(b.id in selections) - Number(a.id in selections),
      ),
    [goalFilter, kindFilter, searchQuery, selections],
  );
  const result = useMemo(() => evaluateKnobRecipe(context, selections), [context, selections]);
  const from = resolveEmbeddedFromPage(slug, assistant?.wikiHost?.currentId);
  const q = new URLSearchParams({ tab: "knobs" });
  if (from) q.set("fromPage", from);
  appendKnobRadarStateParams(q, {
    context,
    selections,
    matchedPresetId: matchExactKnobPresetId(context, selections, initialPresetId),
    goalFilter,
    kindFilter,
    searchQuery,
  });
  return (
    <div
      className="wt-root wt-root-embedded kn-wiki"
      data-testid="ascend-knob-radar-view"
      data-version={context.version}
      data-mode={mode}
    >
      <header className="wiki-tool-head">
        <div className="wt-embedded-title-group">
          <strong className="wiki-tool-title">{title ?? "昇腾参数验证"}</strong>
          <span className="wiki-tool-badge">{mode === "minimal" ? "精简模式" : "全部参数"}</span>
        </div>
        <a className="wt-open-workbench" href={"#/tools?" + q}>
          在推理工作台检查参数 ↗
        </a>
      </header>
      {summary && <p className="wt-subtitle">{summary}</p>}
      <div className="kn-line">
        <strong>
          {context.soc} · {context.version} · TP {context.tpSize} / DP {context.dpSize} ·{" "}
          {result.blockers.length} 项阻断
        </strong>
        <button type="button" className="kn-action" onClick={() => edit(initial)}>
          还原参数
        </button>
      </div>
      <div className="kn-line">
        <input
          type="search"
          placeholder="搜索启动参数"
          value={searchQuery}
          onChange={(e) => filter(e.target.value)}
          aria-label="搜索启动参数"
        />
        <select
          value={goalFilter}
          onChange={(e) => goal(e.target.value as KnobTuningGoal | "all")}
          aria-label="调优目标"
        >
          <option value="all">全部目标</option>
          {Object.entries(KNOB_GOAL_LABELS).map(([k, label]) => (
            <option value={k} key={k}>
              {label}
            </option>
          ))}
        </select>
        <SourceSelect value={kindFilter} change={kind} />
      </div>
      <KnobEditor
        context={context}
        selections={selections}
        result={result}
        update={edit}
        matches={expanded ? matches : matches.slice(0, MINIMAL_COLLAPSED_LIMIT)}
      />
      {mode === "minimal" && matches.length > MINIMAL_COLLAPSED_LIMIT && (
        <button
          type="button"
          className="kn-action"
          data-testid="knob-minimal-expand-toggle"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          {expanded ? "收起" : `展开全部 ${matches.length} 项开关`}
        </button>
      )}
      <details>
        <summary>查看对应启动命令</summary>
        <KnobPreview
          command={result.shellCommand}
          config={result.additionalConfigObj}
          blocked={!!result.blockers.length}
          changes={[]}
          original={initial.selections}
          selections={selections}
        />
      </details>
    </div>
  );
}
export function WikiKnobRadarBlock({ spec }: { spec: WikiToolSpec }) {
  const mode = spec.mode === "minimal" || spec.mode === "full" ? spec.mode : "minimal";
  return (
    <AscendKnobRadarView
      mode={mode}
      title={spec.title}
      summary={spec.summary}
      initialPresetId={spec.preset}
    />
  );
}
