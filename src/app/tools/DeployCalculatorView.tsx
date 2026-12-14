import { useId, useMemo, useState } from "react";
import { catalog, getCatalogModel, type Model } from "../../sim/modelspec/catalog";
import { selectVisibleCatalogModels } from "../../sim/modelspec/catalogTier";
import { ASCEND_CALC_CARDS } from "../../sim/modelspec/deployCards";
import { matchExtendedPresetId } from "../../sim/modelspec/modelResolution";
import { MAX_DEPLOY_OVERLAY_RANKS } from "../model/hardwareDeployOverlay";
import {
  formatHardware3dLinkLabel,
  isCurrentDeployPlanValid,
  resolveCanonicalRecommendedPlan,
} from "./calc/CalcRecommendationEngine";
import {
  DeployVerdictStrip,
  FourQuestionsDetails,
  LaunchCommandCard,
  SevenStageSection,
} from "./calc/CalcVerdictAndReconcile";
import {
  CacheArchitecture,
  MinimalRooflineBody,
  matchInitialPresetId,
  matchWave4ByToken,
  QuickScreenBody,
  RooflineSvgChart,
} from "./calc/CalcVisualCharts";
import { WeightAnatomyCard, WeightBoundaryNotices } from "./calc/WeightAnatomyCard";
import { hardwareDeployment } from "./studio/hardware";
import { importConfig } from "./studio/importModel";
import { PdTransfer } from "./studio/PdTransfer";
import { changePlan, type Plan, quant, solve } from "./studio/plan";
import { planParams, readModel, readPlan } from "./studio/route";

interface Props {
  mode?: "quick-screen" | "minimal" | "full" | undefined;
  title?: string | undefined;
  summary?: string | undefined;
  initialModel?: string | undefined;
  embedded?: boolean | undefined;
  searchParams?: URLSearchParams | undefined;
}

function resolveInput(props: Props) {
  const params = new URLSearchParams(props.searchParams);
  if (!params.has("tab")) params.set("tab", "calculator");
  const token = props.initialModel?.trim();
  const custom = token && token.startsWith("{");
  if (token && !custom && !params.has("preset")) {
    params.set(
      "preset",
      matchExtendedPresetId(token) ?? matchWave4ByToken(token)?.id ?? matchInitialPresetId(token),
    );
  }
  const m = custom && token ? importConfig(token) : readModel(params);
  return { m, s: readPlan(m, params) };
}

/** Inline wiki examples share the workbench model, solver, and deep link.
 * Standalone editing, imports, comparison and reconciliation live in Studio. */
export function DeployCalculatorView(props: Props) {
  try {
    const initial = resolveInput(props);
    return (
      <InlineEstimate
        key={(props.initialModel ?? "") + (props.searchParams?.toString() ?? "")}
        initial={initial}
        {...props}
      />
    );
  } catch (err) {
    return (
      <div role="alert" data-testid="calc-gate-error">
        {err instanceof Error ? err.message : "请检查 config.json"}
      </div>
    );
  }
}
function InlineEstimate({
  initial,
  mode = "full",
  title,
  summary,
}: Props & { initial: { m: Model; s: Plan } }) {
  const uid = useId();
  const [{ m, s }, set] = useState(initial);
  const change = (patch: Partial<Plan>) => set((prev) => ({ ...prev, s: changePlan(prev.s, patch) }));
  const out = useMemo(() => solve(m, s), [m, s]);
  const plan = out.plans[0]!;
  const hardware = useMemo(() => hardwareDeployment(m, s, out, 0), [m, s, out]);
  const hardwareLink = hardware?.href;
  const recommendation = useMemo(
    () =>
      mode === "full" && !s.split && !isCurrentDeployPlanValid(plan)
        ? resolveCanonicalRecommendedPlan(plan, s)
        : null,
    [mode, plan, s],
  );
  const selectModel = (id: string) => {
    const next = getCatalogModel(id) ?? initial.m;
    set({
      m: next,
      s: changePlan(s, {
        enableEp: next.moe && s.enableEp,
        maxModelLen: Math.min(s.maxModelLen, next.spec.maxPosition),
      }),
    });
  };
  const options = [...new Set([1, 2, 4, 8, 16, 32, 64, s.tpSize])].sort((a, b) => a - b);
  const visibleCatalog = useMemo(
    () =>
      selectVisibleCatalogModels(catalog, {
        activeModelId: m.id,
        extraModelIds: [initial.m.id],
      }),
    [m.id, initial.m.id],
  );
  let workbench: string | undefined;
  try {
    workbench = `#/tools?${planParams(m, s)}`;
  } catch {
    /* A large local configuration must be imported as a file. */
  }
  return (
    <div
      data-testid="deploy-calculator-view"
      data-mode={mode}
      className="wt-root wt-calc-root wt-root-embedded"
    >
      <header className="wiki-tool-head">
        <div className="wt-embedded-title-group">
          <strong className="wiki-tool-title">{title ?? "部署显存估算"}</strong>
          <span className="wiki-tool-badge">
            {mode === "minimal" ? "计算与带宽" : mode === "quick-screen" ? "显存速算" : "部署明细"}
          </span>
        </div>
        {workbench && (
          <a className="wt-open-workbench" href={workbench}>
            在推理工作台继续 →
          </a>
        )}
      </header>
      {summary && <p className="wt-subtitle">{summary}</p>}
      <div className="wt-inline-inputs">
        <label>
          模型
          <select value={m.id} onChange={(e) => selectModel(e.target.value)} data-testid="calc-model-select">
            {!getCatalogModel(initial.m.id) && <option value={initial.m.id}>{initial.m.name}</option>}
            {visibleCatalog.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          昇腾硬件卡型
          <select
            value={s.cardId}
            onChange={(e) => change({ cardId: e.target.value as Plan["cardId"] })}
            data-testid="calc-card"
          >
            {ASCEND_CALC_CARDS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.shortName}
              </option>
            ))}
          </select>
        </label>
        <label>
          权重精度
          <select
            value={s.weightPrecision}
            onChange={(e) => change({ weightPrecision: e.target.value as Plan["weightPrecision"] })}
          >
            {Object.entries(quant).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          TP
          <select
            value={s.tpSize}
            data-testid="calc-tp"
            onChange={(e) => change({ tpSize: Number(e.target.value) })}
          >
            {options.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {(
          [
            ["maxModelLen", "最大序列长度"],
            ["maxNumBatchedTokens", "每步 token 预算"],
            ["maxNumSeqs", "最大序列数"],
            ...(mode === "minimal"
              ? ([
                  ["prefillTokens", "Prefill 长度"],
                  ["decodeBatchSize", "Decode 批量"],
                  ["decodeContextLen", "上下文长度"],
                ] as const)
              : []),
          ] as const
        ).map(([key, label]) => (
          <label key={key} htmlFor={`${uid}-${key}`}>
            {label}
            {key === "maxModelLen" && s.autoMaxModelLen ? (
              <input
                id={`${uid}-${key}`}
                defaultValue="auto"
                key="auto"
                onBlur={(e) => {
                  const v = e.currentTarget.value.trim();
                  if (/^\d+$/.test(v) && +v > 0 && +v <= 1048576) change({ maxModelLen: +v });
                  else e.currentTarget.value = "auto";
                }}
              />
            ) : (
              <input
                type="number"
                min={1}
                max={key === "maxNumSeqs" || key === "decodeBatchSize" ? 65536 : 1048576}
                id={`${uid}-${key}`}
                key={String(s[key])}
                defaultValue={s[key]}
                onBlur={(e) => {
                  const el = e.currentTarget;
                  if (el.value && el.validity.valid) change({ [key]: el.valueAsNumber });
                  else el.value = String(s[key]);
                }}
              />
            )}
          </label>
        ))}
        <label>
          显存利用率
          <input
            type="number"
            key={s.gpuMemoryUtilization}
            min=".1"
            max=".99"
            step=".0001"
            defaultValue={s.gpuMemoryUtilization}
            onBlur={(e) => {
              const el = e.currentTarget;
              if (el.value && el.validity.valid) change({ gpuMemoryUtilization: el.valueAsNumber });
              else el.value = String(s.gpuMemoryUtilization);
            }}
          />
        </label>
      </div>
      <CacheArchitecture plan={plan} />
      {mode === "minimal" ? (
        <MinimalRooflineBody plan={plan} />
      ) : mode === "quick-screen" ? (
        <QuickScreenBody plan={plan} />
      ) : (
        <>
          <DeployVerdictStrip
            plan={plan}
            canonicalRecommendation={recommendation}
            onApplyRecommended={
              recommendation ? () => change({ ...recommendation.nextState, version: s.version }) : undefined
            }
          />
          {!out.pd && (
            <LaunchCommandCard
              plan={plan}
              canonicalRecommendation={recommendation}
              hardware3dHref={hardwareLink ?? null}
            />
          )}
          {out.pd && <PdTransfer pd={out.pd} />}
          {out.plans.map((side, i) => (
            <details key={i === 0 ? "main" : "decode"} data-testid="calc-engineering-details">
              <summary>
                {out.pd ? (i ? "Decode" : "Prefill") : "实例"} · {side.card.shortName} · TP{" "}
                {side.inputSummary.tpSize}
              </summary>
              <FourQuestionsDetails plan={side} canonicalRecommendation={recommendation} />
              <WeightBoundaryNotices
                boundary={side.weightBoundaryMetadata}
                onOpenDraftConfig={
                  workbench
                    ? () => {
                        window.location.hash = `${workbench}&task=parameters`;
                      }
                    : undefined
                }
                onJumpToReconcile={
                  workbench
                    ? () => {
                        window.location.hash = `${workbench}&task=reconcile`;
                      }
                    : undefined
                }
                testId={out.pd ? "pd-boundary-notices" : undefined}
                standaloneDraftIncluded={!!s.draft}
                draftConfigName={s.draft?.displayName}
              />
              <WeightAnatomyCard plan={side} />
              <SevenStageSection plan={side} />
              <RooflineSvgChart roofline={side.roofline} />
              <pre>{out.commands[i]}</pre>
            </details>
          ))}
        </>
      )}
      {(mode !== "full" || out.pd) &&
        (hardwareLink ? (
          <a
            href={hardwareLink}
            data-testid="calc-open-3d-hardware"
            className={isCurrentDeployPlanValid(plan) ? "wt-assistant-btn" : "wt-3d-overflow-link"}
          >
            {out.pd ? "查看双池硬件拓扑" : formatHardware3dLinkLabel(plan)}
          </a>
        ) : (
          <p data-testid="calc-open-3d-hardware-cap-notice">
            当前 {out.ranks.toLocaleString("en-US")} Rank，超过硬件视图上限{" "}
            {MAX_DEPLOY_OVERLAY_RANKS.toLocaleString("en-US")}。
          </p>
        ))}
    </div>
  );
}
