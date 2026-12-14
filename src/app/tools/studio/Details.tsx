import { lazy, useEffect, useMemo, useState } from "react";
import type { Model } from "../../../sim/modelspec/catalog";
import { evaluateDeployPlan } from "../../../sim/modelspec/deployCalculator";
import type { SampleStartupLogTemplate } from "../../../sim/modelspec/startupLogParser";
import { resolveCanonicalRecommendedPlan } from "../calc/CalcRecommendationEngine";
import {
  FourQuestionsDetails,
  ReconcileLogSection,
  SevenStageSection,
} from "../calc/CalcVerdictAndReconcile";
import { CacheArchitecture, RooflineSvgChart, resolveSafeDeepLink } from "../calc/CalcVisualCharts";
import { WeightAnatomyCard, WeightBoundaryNotices } from "../calc/WeightAnatomyCard";
import { ToolDeepLinkChip } from "../ToolDeepLinkChip";
import { buildDeployViewChatAnalysis, workbenchHandoffStore } from "../workbenchHandoff";
import Advanced from "./Advanced";
import Candidates from "./Candidates";
import { DeviceBudget, LoggedBudget } from "./DeviceBudget";
import { hardwareDeployment } from "./hardware";
import { PdTransfer } from "./PdTransfer";
import Plans from "./Plans";
import type { Workload } from "./performance";
import { changePlan, type Plan } from "./plan";
import type { Snapshot } from "./Review";
import ScriptImport from "./ScriptImport";
import type { Panel } from "./Settings";

const Tuning = lazy(() => import("./Tuning"));

export interface DetailProps {
  current: Snapshot;
  detail: Panel;
  pool: number;
  setPool: (pool: number) => void;
  panel: (p: Panel | null) => void;
  change: (next: Plan) => void;
  apply: (m: Model, s: Plan, w?: Workload) => void;
  view: string;
  compare: (other: Snapshot) => void;
}

export default function Details(props: DetailProps) {
  const { current, detail, pool, setPool, panel } = props;
  const { s, m, out } = current;
  const plan = out.plans[pool]!;
  const [pending] = useState(() =>
    detail === "对账" ? workbenchHandoffStore.getState().reconcilePayload : null,
  );
  useEffect(() => {
    if (pending) workbenchHandoffStore.consumeReconcile();
  }, [pending]);
  const [log, setLog] = useState(pending?.logText ?? "");
  const [tpl, setTpl] = useState<SampleStartupLogTemplate | null>(null);
  const example = useMemo(() => (tpl ? evaluateDeployPlan(tpl.recommendedPlanInput) : null), [tpl]);
  const recommendation = useMemo(
    () =>
      detail === "显存" && !out.pd && out.verdict !== "pass" && !m.quant && !s.draft
        ? resolveCanonicalRecommendedPlan(plan, s)
        : null,
    [plan, s, detail, out, m],
  );
  return (
    <div className="st-panel-body">
      {detail === "方案" && <Plans {...props} />}
      {out.pd && ["显存", "对账", "参数", "调优"].includes(detail) && (
        <div className="mc-options st-side-switch">
          {["Prefill", "Decode"].map((label, i) => (
            <button type="button" key={label} aria-pressed={pool === i} onClick={() => setPool(i)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {detail === "参数" && <Advanced {...props} />}
      {detail === "脚本" && <ScriptImport {...props} />}
      {detail === "搜索" && <Candidates {...props} />}
      {detail === "调优" && <Tuning key={pool} {...props} />}
      {detail === "显存" && (
        <>
          <DeviceBudget key={pool} current={current} pool={pool} change={props.change} />
          {out.pd && <PdTransfer pd={out.pd} />}
          <FourQuestionsDetails plan={plan} canonicalRecommendation={recommendation} />
          {recommendation && (
            <section className="st-callout">
              <strong>可复核的配置</strong>
              <p>
                {recommendation.summary}　{recommendation.rationale}
              </p>
              <button
                type="button"
                className="mc-btn"
                onClick={() => {
                  props.change(
                    changePlan(s, {
                      ...recommendation.nextState,
                      version: s.version,
                      visibleDevices: undefined,
                    }),
                  );
                  panel(null);
                }}
              >
                应用并复核
              </button>
            </section>
          )}
          <WeightBoundaryNotices
            boundary={plan.weightBoundaryMetadata}
            onJumpToReconcile={() => panel("对账")}
            onOpenDraftConfig={() => panel("参数")}
            testId={out.pd ? "pd-boundary-notices" : undefined}
            standaloneDraftIncluded={!!s.draft}
            draftConfigName={s.draft?.displayName}
          />
          <CacheArchitecture plan={plan} />
          <WeightAnatomyCard plan={plan} />
          <SevenStageSection plan={plan} />
          <div className="st-actions">
            <ToolDeepLinkChip link={resolveSafeDeepLink("hccl-buffer")} />
            <ToolDeepLinkChip link={resolveSafeDeepLink("kv-cache-memory-profiling")} />
          </div>
          <details>
            <summary>计算强度与带宽上限 · Roofline</summary>
            <RooflineSvgChart roofline={plan.roofline} />
            {plan.roofline.notes.map((n) => (
              <p key={n}>{n}</p>
            ))}
          </details>
          <button type="button" className="mc-btn" onClick={() => panel("对账")}>
            用启动日志对账
          </button>
        </>
      )}
      {detail === "对账" && (
        <>
          {tpl ? (
            <div className="st-callout">
              正在对照示例配置，当前方案不变。{tpl.disclaimer}
              <button
                className="st-text"
                type="button"
                onClick={() => {
                  setTpl(null);
                  setLog(pending?.logText ?? "");
                }}
              >
                返回当前方案
              </button>
            </div>
          ) : (
            pending && (
              <p>
                来自{pending.sourceLabel}，按当前{out.pd ? (pool ? " Decode " : " Prefill ") : ""}
                实例对照。请核对硬件与并行度。
              </p>
            )
          )}
          {!tpl && log && <LoggedBudget current={current} pool={pool} change={props.change} log={log} />}
          <ReconcileLogSection
            plan={example ?? plan}
            deployAnalysis={
              tpl
                ? undefined
                : buildDeployViewChatAnalysis(
                    m.source.compactConfigJson ? JSON.parse(m.source.compactConfigJson) : m.id,
                    pool ? Object.assign({}, s, s.decode) : s,
                  )
            }
            hardware3dHref={tpl ? null : (hardwareDeployment(m, s, out, pool)?.href ?? null)}
            logText={log}
            onLogTextChange={(v) => {
              setLog(v);
              setTpl(null);
            }}
            activeTemplateId={tpl?.id ?? null}
            onApplyTemplate={(t) => {
              setLog(t.logText);
              setTpl(t);
            }}
          />
        </>
      )}
    </div>
  );
}
