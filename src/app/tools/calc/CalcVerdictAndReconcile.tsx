import { Zap } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { fmtBytes } from "../../../sim/modelspec/analyze";
import {
  buildCurrentPlanCliHint,
  type ColocatedAutoFixResult,
  type DeployPlanReport,
  type Wave4DemoPreset,
} from "../../../sim/modelspec/deployCalculator";
import {
  type LogReconciliationReport,
  parseAscendStartupLog,
  reconcileStartupLog,
  SAMPLE_ASCEND_STARTUP_LOGS,
  type SampleStartupLogTemplate,
} from "../../../sim/modelspec/startupLogParser";
import { MAX_DEPLOY_OVERLAY_RANKS } from "../../model/hardwareDeployOverlay";
import { useOptionalWikiAssistant } from "../../wiki/assistant-context";
import { ToolDeepLinkChip } from "../ToolDeepLinkChip";
import {
  copyTextToClipboard,
  type DeployChatAnalysisPayload,
  sanitizeDiagnosticText,
  stripDiagnosticControlAndInvisibleChars,
  stripTerminalControlSequences,
} from "../workbenchHandoff";
import {
  type CanonicalRecommendedPlan,
  formatHardware3dLinkLabel,
  formatHumanPrecisionLabel,
  formatTopologySummaryBadge,
  isCurrentDeployPlanValid,
  selectContextualPrincipleWikiIds,
} from "./CalcRecommendationEngine";
import {
  EVIDENCE_META,
  fmtGiB,
  fmtGiBRange,
  HbmStackedBar,
  RECON_STATUS_META,
  resolveSafeDeepLink,
  SourceRefList,
} from "./CalcVisualCharts";
export const DEMO_HUMAN_LABELS: Readonly<Record<Wave4DemoPreset["id"], string>> = {
  "deepseek-v3-mla": "DeepSeek-V3（MLA 潜向量）",
  "deepseek-v4-1-flash": "DeepSeek-V4.1-Flash（CED+CSA2+Engram）",
  "glm-5-3-flash": "GLM-5.3-Flash（KDA+DSA 混合）",
  "hybrid-kda-gqa": "Kimi-Linear（KDA+GQA 混合）",
  "csa2-sparse-mla": "DeepSeek-V4（CSA2 稀疏索引）",
  "engram-conditional": "Qwen3-Engram（条件记忆）",
};

export function DeployVerdictStrip({
  plan,
  canonicalRecommendation,
  colocatedAutoFix,
  onApplyRecommended,
  autoFixNotice,
  estimationBadge,
  estimationModelName,
}: {
  plan: DeployPlanReport;
  canonicalRecommendation: CanonicalRecommendedPlan | null;
  colocatedAutoFix?: ColocatedAutoFixResult | null | undefined;
  onApplyRecommended?: (() => void) | undefined;
  autoFixNotice?: string | null | undefined;
  estimationBadge?: string | null | undefined;
  estimationModelName?: string | undefined;
}) {
  const { q1Fit, q2Capacity, q3Roofline } = plan.fourQuestions;
  const currentPlanValid = isCurrentDeployPlanValid(plan);
  const isBlocked = !currentPlanValid;
  const isTightBudget = !isBlocked && q2Capacity.oomStatus === "tight_budget_oom_risk";
  const isWarn = !isBlocked && (isTightBudget || q1Fit.verdict === "warn" || plan.headroomStatus === "risk");
  const stripTone = isBlocked ? "is-blocked" : isWarn ? "is-warn" : "is-pass";
  const fitText =
    q2Capacity.oomStatus !== "fits" && q2Capacity.oomStatus !== "tight_budget_oom_risk"
      ? "显存不足（需加卡或降精度）"
      : plan.headroomStatus === "overflow"
        ? "录图穿透 1−u 余量（OOM）"
        : q1Fit.verdict === "blocked"
          ? "存在配置阻塞"
          : isTightBudget
            ? "显存偏紧（高并发或录图有 OOM 风险）"
            : isWarn
              ? "可装下（有提示）"
              : "装得下 ✓";
  const fitClass = isBlocked ? "is-danger" : isWarn ? "is-warning" : "is-token";
  const curPrecLabel = formatHumanPrecisionLabel(plan.inputSummary.weightPrecision);
  const recPrec = canonicalRecommendation?.nextState.weightPrecision;
  const recPrecLabel = recPrec ? formatHumanPrecisionLabel(recPrec) : null;
  const minCardsValueText =
    q2Capacity.minCardsRecommended !== null
      ? `当前 ${curPrecLabel} 至少 ${q2Capacity.minCardsRecommended} 卡`
      : `当前 ${curPrecLabel} 单节点超限`;
  const minCardsSubText = (() => {
    if (canonicalRecommendation && recPrec && recPrecLabel && recPrec !== plan.inputSummary.weightPrecision) {
      const { theoreticalMinCards, canonicalCards } = canonicalRecommendation;
      if (theoreticalMinCards !== null && theoreticalMinCards < canonicalCards) {
        return `改${recPrecLabel}理论最少 ${theoreticalMinCards} 卡（推荐 ${canonicalCards} 卡整机并行）`;
      }
      return `改${recPrecLabel}推荐 ${canonicalCards} 卡整机并行（当前 ${q2Capacity.currentTotalCards} 逻辑卡）`;
    }
    if (q2Capacity.minPhysicalCardsRecommended !== null) {
      if (
        canonicalRecommendation &&
        q2Capacity.minCardsRecommended !== null &&
        canonicalRecommendation.canonicalCards > q2Capacity.minCardsRecommended
      ) {
        return `${curPrecLabel} 约 ${q2Capacity.minPhysicalCardsRecommended} 张物理卡 · 推荐 ${canonicalRecommendation.canonicalCards} 卡整机并行`;
      }
      return `${curPrecLabel} 约 ${q2Capacity.minPhysicalCardsRecommended} 张物理卡（当前 ${q2Capacity.currentTotalCards} 逻辑卡）`;
    }
    return `当前 ${q2Capacity.currentTotalCards} 逻辑卡（单节点 64 卡内无解）`;
  })();
  const bottleneckLabel =
    q3Roofline.primaryBottleneck === "memory-bound"
      ? "带宽墙（Memory-bound）"
      : q3Roofline.primaryBottleneck === "compute-bound"
        ? "算力墙（Compute-bound）"
        : q3Roofline.primaryBottleneck;

  return (
    <div className={`wt-verdict-strip ${stripTone}`} data-testid="calc-verdict-strip" role="status">
      <div className="wt-verdict-item">
        <span className="wt-verdict-label">当前配置能否装下</span>
        <span className={`wt-verdict-value ${fitClass}`}>{fitText}</span>
        <span className="wt-verdict-sub">
          {plan.card.shortName} · {plan.inputSummary.effectiveWeightPrecision} · TP={plan.inputSummary.tpSize}
        </span>
      </div>
      <div className="wt-verdict-item">
        <span className="wt-verdict-label">建议最少卡数</span>
        <span className="wt-verdict-value">{minCardsValueText}</span>
        <span className="wt-verdict-sub">{minCardsSubText}</span>
      </div>
      <div className="wt-verdict-item">
        <span className="wt-verdict-label">每 Rank 可用 KV 缓存</span>
        <span className="wt-verdict-value is-token">
          {fmtGiBRange(q2Capacity.kvPoolLowBytes, q2Capacity.kvPoolHighBytes)}
        </span>
        <span className="wt-verdict-sub">
          满长并发 [{q2Capacity.maxConcurrencyRange[0].toFixed(1)}x,{" "}
          {q2Capacity.maxConcurrencyRange[1].toFixed(1)}x]
        </span>
      </div>
      <div className="wt-verdict-item">
        <span className="wt-verdict-label">当前主要瓶颈</span>
        <span className="wt-verdict-value">{bottleneckLabel}</span>
        <span className="wt-verdict-sub">
          {Math.abs(plan.roofline.prefillPeakComputeTflops - plan.roofline.decodePeakComputeTflops) > 1e-6
            ? `Prefill 脊点 ${plan.roofline.prefillRidgePointFlopsPerByte.toFixed(1)} / Decode ${plan.roofline.decodeRidgePointFlopsPerByte.toFixed(1)} FLOP/B`
            : `硬件脊点 ${plan.roofline.ridgePointFlopsPerByte.toFixed(1)} FLOP/B`}
        </span>
      </div>
      {estimationBadge && (
        <div className="wt-verdict-estimate-badge" data-testid="calc-verdict-estimate-badge">
          <span className="wt-verdict-estimate-pill">{estimationBadge}</span>
          <span>
            当前按近似骨架（{estimationModelName ?? plan.spec.name}）估算。导入 config.json
            后可按实际结构复核。
          </span>
        </div>
      )}
      {!currentPlanValid &&
        (canonicalRecommendation || (colocatedAutoFix?.solved && colocatedAutoFix.changed)) &&
        onApplyRecommended && (
          <div className="wt-verdict-cta-bar" data-testid="calc-verdict-cta-bar">
            <span style={{ fontSize: 13, color: "var(--color-ink)" }}>
              当前配置（<strong>{formatTopologySummaryBadge(plan.inputSummary)}</strong>
              ）无法直接启动；一键修正后，下方启动命令与 3D 硬件拓扑将自动对齐：
            </span>
            <button
              type="button"
              className="wt-assistant-btn wt-autofix-btn"
              data-testid="calc-apply-recommended-plan"
              onClick={onApplyRecommended}
            >
              <Zap size={13} aria-hidden="true" />
              <span>
                {canonicalRecommendation
                  ? canonicalRecommendation.buttonLabel
                  : `一键修成最小可行配比${colocatedAutoFix?.changes.length ? ` (${colocatedAutoFix.changes.slice(0, 3).join(" · ")})` : ""}`}
              </span>
            </button>
          </div>
        )}
      {currentPlanValid && autoFixNotice && (
        <div className="wt-verdict-cta-bar is-applied" data-testid="calc-autofix-notice">
          <span style={{ fontSize: 12.5, color: "var(--color-token)", fontWeight: 600 }}>
            {autoFixNotice}
          </span>
        </div>
      )}
    </div>
  );
}

export function InlineFitAlertBox({ plan }: { plan: DeployPlanReport }) {
  const { q1Fit } = plan.fourQuestions;
  if (q1Fit.blockers.length === 0 && q1Fit.silentRewrites.length === 0) return null;
  const hasBlockers = q1Fit.blockers.length > 0;
  return (
    <div
      className={`wt-calc-inline-alert ${hasBlockers ? "is-danger" : "is-warn"}`}
      data-testid="calc-inline-fit-alerts"
      role="status"
    >
      {q1Fit.blockers.map((b) => (
        <div key={b.id} className="wt-calc-inline-alert-row is-danger">
          <strong>[阻断] {b.title}：</strong>
          {b.message}
          {b.remediation ? `（建议：${b.remediation}）` : ""}
        </div>
      ))}
      {q1Fit.silentRewrites.map((rw) => (
        <div key={rw.id} className="wt-calc-inline-alert-row is-warn">
          <strong>[静默改写 {rw.param}]</strong>（{rw.fromValue} → {rw.toValue}）：{rw.message}
        </div>
      ))}
    </div>
  );
}

export function LaunchCommandCard({
  plan,
  canonicalRecommendation,
  hardware3dHref,
  onHandoffToDoctor,
}: {
  plan: DeployPlanReport;
  canonicalRecommendation: CanonicalRecommendedPlan | null;
  hardware3dHref: string | null;
  onHandoffToDoctor?: (() => void) | undefined;
}) {
  const [copied, setCopied] = useState(false);
  const { q2Capacity, q4Recommendation } = plan.fourQuestions;
  const currentPlanValid = isCurrentDeployPlanValid(plan);
  const isTightBudget = currentPlanValid && q2Capacity.oomStatus === "tight_budget_oom_risk";
  const currentPlanCli = useMemo(() => buildCurrentPlanCliHint(plan), [plan]);
  const activeCli = currentPlanValid
    ? currentPlanCli
    : (canonicalRecommendation?.cliHint ?? q4Recommendation.cliHint);
  const activeRationale = currentPlanValid
    ? isTightBudget
      ? "静态估算显存偏紧，高并发或录图期间仍可能超出预算。以下是启动命令草稿。"
      : "显存估算在预算内。以下命令使用所选并行度、上下文与图模式，仍需核对权重和运行环境。"
    : (canonicalRecommendation?.rationale ?? q4Recommendation.rationale);
  const hwLinkLabel = formatHardware3dLinkLabel(plan);
  const contextualPrinciples = useMemo(() => selectContextualPrincipleWikiIds(plan), [plan]);

  const handleCopyCli = () => {
    void copyTextToClipboard(activeCli).then((ok) => {
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
    });
  };

  return (
    <article className="wt-card wt-calc-cli-card">
      <div className="wt-calc-cli-head">
        <strong style={{ fontSize: 14.5 }}>
          {currentPlanValid ? "启动命令与下一步验证" : "推荐起步拓扑与启动命令"}
        </strong>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {activeCli && (
            <button type="button" className="wt-preset-btn" onClick={handleCopyCli}>
              {copied ? "已复制命令" : "复制命令"}
            </button>
          )}
          {onHandoffToDoctor && activeCli && (
            <button
              type="button"
              className="wt-preset-btn"
              data-testid="handoff-to-doctor"
              onClick={onHandoffToDoctor}
            >
              送去配置体检 →
            </button>
          )}
          {hardware3dHref ? (
            <a
              href={hardware3dHref}
              className={currentPlanValid ? "wt-assistant-btn" : "wt-3d-overflow-link"}
              data-testid="calc-open-3d-hardware"
              style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}
            >
              {hwLinkLabel}
            </a>
          ) : (
            <span
              className="wt-stat-pill is-warn"
              data-testid="calc-open-3d-hardware-cap-notice"
              aria-disabled="true"
              title={`3D 整机透视最多支持 ${MAX_DEPLOY_OVERLAY_RANKS.toLocaleString()} Ranks`}
            >
              3D 透视上限 {MAX_DEPLOY_OVERLAY_RANKS.toLocaleString()} Ranks（当前{" "}
              {q2Capacity.currentTotalCards.toLocaleString()} Ranks，请调低并行度）
            </span>
          )}
        </div>
      </div>
      <p style={{ margin: 0, fontSize: 13, color: "var(--color-ink-muted)" }}>{activeRationale}</p>
      {activeCli && (
        <pre
          data-testid="calc-handoff-cli"
          style={{
            margin: 0,
            padding: "9px 11px",
            borderRadius: 8,
            background: "var(--color-surface-sunken)",
            border: "1px solid var(--color-line)",
            fontFamily: "var(--font-mono)",
            fontSize: 12.5,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {activeCli}
        </pre>
      )}
      {currentPlanValid && canonicalRecommendation && currentPlanCli !== canonicalRecommendation.cliHint && (
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--color-ink-muted)" }}>
          <strong>标准整机参考：</strong>
          {canonicalRecommendation.rationale}
        </p>
      )}
      <div
        data-testid="calc-contextual-principles"
        style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}
      >
        <span style={{ fontSize: 12, fontWeight: 700, color: "var(--color-ink-muted)" }}>关联原理页：</span>
        {contextualPrinciples.map((id) => (
          <ToolDeepLinkChip key={`ctx-${id}`} link={resolveSafeDeepLink(id)} />
        ))}
        {q4Recommendation.relatedWikiIds.includes("hccl-buffer") &&
          !contextualPrinciples.includes("hccl-buffer") && (
            <ToolDeepLinkChip link={resolveSafeDeepLink("hccl-buffer")} />
          )}
      </div>
    </article>
  );
}

export function FourQuestionsDetails({
  plan,
  canonicalRecommendation,
}: {
  plan: DeployPlanReport;
  canonicalRecommendation: CanonicalRecommendedPlan | null;
}) {
  const { q1Fit, q2Capacity, q3Roofline } = plan.fourQuestions;
  const curPrecLabel = formatHumanPrecisionLabel(plan.inputSummary.weightPrecision);
  const recPrec = canonicalRecommendation?.nextState.weightPrecision;
  const recPrecLabel = recPrec ? formatHumanPrecisionLabel(recPrec) : null;
  const q1Tone =
    q1Fit.verdict === "blocked"
      ? "var(--color-danger)"
      : q1Fit.verdict === "warn"
        ? "var(--color-warning)"
        : "var(--color-token)";
  const q2Tone =
    q2Capacity.oomStatus === "fits"
      ? "var(--color-token)"
      : q2Capacity.oomStatus === "tight_budget_oom_risk"
        ? "var(--color-warning)"
        : "var(--color-danger)";
  const q2StatusLabel =
    q2Capacity.oomStatus === "fits"
      ? "装得下"
      : q2Capacity.oomStatus === "tight_budget_oom_risk"
        ? "显存偏紧（有 OOM 风险）"
        : q2Capacity.oomStatus;

  return (
    <div
      className="wt-calc-4q-grid"
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
        gap: 12,
      }}
    >
      <article className="wt-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <strong style={{ fontSize: 14.5 }}>Q1 · 模型与精度兼容吗</strong>
          <span
            style={{
              padding: "2px 7px",
              borderRadius: 4,
              fontSize: 11.5,
              fontWeight: 700,
              color: q1Tone,
              border: `1px solid ${q1Tone}`,
            }}
          >
            {q1Fit.verdict === "blocked"
              ? "阻塞"
              : q1Fit.verdict === "warn"
                ? "可跑但有改写/风险"
                : "兼容通过"}
          </span>
        </div>
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--color-ink)" }}>{q1Fit.summary}</p>
        {q1Fit.blockers.map((b) => (
          <div key={b.id} style={{ fontSize: 13, color: "var(--color-danger)" }}>
            • <strong>{b.title}</strong>：{b.message}
            {b.remediation ? ` 建议：${b.remediation}` : ""}
          </div>
        ))}
        {q1Fit.silentRewrites.map((rw) => (
          <div key={rw.id} style={{ fontSize: 13, color: "var(--color-warning)" }}>
            • <strong>静默改写 {rw.param}</strong>（{rw.fromValue} → {rw.toValue}）：{rw.message}
          </div>
        ))}
        {q1Fit.warnings.slice(0, 3).map((w) => (
          <div key={w.id} style={{ fontSize: 13, color: "var(--color-ink-muted)" }}>
            • <strong>提示</strong>：{w.title} — {w.message}
          </div>
        ))}
      </article>

      <article className="wt-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <strong style={{ fontSize: 14.5 }}>Q2 · 显存装得下吗，剩多少 KV</strong>
          <span
            style={{
              padding: "2px 7px",
              borderRadius: 4,
              fontSize: 11.5,
              fontWeight: 700,
              color: q2Tone,
              border: `1px solid ${q2Tone}`,
            }}
          >
            {q2StatusLabel}
          </span>
        </div>
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--color-ink)" }}>{q2Capacity.summary}</p>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, fontSize: 13 }}>
          <span>
            当前 {curPrecLabel} 最少卡数：
            <strong>{q2Capacity.minCardsRecommended ?? "超限"}</strong>
            {q2Capacity.minPhysicalCardsRecommended !== null
              ? `（${q2Capacity.minPhysicalCardsRecommended} 物理卡）`
              : ""}
          </span>
          {canonicalRecommendation &&
            recPrec &&
            recPrecLabel &&
            recPrec !== plan.inputSummary.weightPrecision && (
              <span>
                改{recPrecLabel}最少卡数：
                <strong>
                  {canonicalRecommendation.theoreticalMinCards !== null &&
                  canonicalRecommendation.theoreticalMinCards < canonicalRecommendation.canonicalCards
                    ? `理论 ${canonicalRecommendation.theoreticalMinCards} 卡 / 推荐 ${canonicalRecommendation.canonicalCards} 卡`
                    : `${canonicalRecommendation.canonicalCards} 卡`}
                </strong>
              </span>
            )}
          <span>
            单 token 分页 KV：<strong>{fmtBytes(q2Capacity.perTokenPagedKvBytes)}</strong>
          </span>
          {q2Capacity.perSeqFixedLinearStateBytes > 0 && (
            <span>
              单序列线性状态：<strong>{fmtBytes(q2Capacity.perSeqFixedLinearStateBytes)}</strong>
            </span>
          )}
          <span>
            KV 块（{q2Capacity.effectiveBlockSize} tok）：
            <strong>{fmtBytes(q2Capacity.kvBytesPerBlock)}</strong>
          </span>
          <span>
            可用 KV 块 <strong>[{q2Capacity.usableBlocksRange.join(", ")}]</strong>
          </span>
          <span>
            总词元槽位：
            <strong>{q2Capacity.totalKvTokenSlotsPoint.toLocaleString()}</strong>
          </span>
        </div>
      </article>

      <article className="wt-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <strong style={{ fontSize: 14.5 }}>Q3 · 跑起来卡算力还是卡带宽</strong>
          <span className="wt-stat-pill is-warn">{q3Roofline.primaryBottleneck}</span>
        </div>
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--color-ink)" }}>{q3Roofline.summary}</p>
        {plan.roofline.moeRouterDilutedRows !== null && (
          <div style={{ fontSize: 13, color: "var(--color-warning)" }}>
            MoE 路由稀释后单专家有效行 M_eff = {plan.roofline.moeRouterDilutedRows.toFixed(2)}（每卡{" "}
            {plan.roofline.localExpertsPerRank} 个本地专家），Decode 线性层更难爬过脊点。
          </div>
        )}
      </article>
    </div>
  );
}

export function SevenStageSection({ plan }: { plan: DeployPlanReport }) {
  const [expandedStage, setExpandedStage] = useState<number | null>(null);

  return (
    <section className="wt-section wt-calc-stages">
      <div className="wt-section-head">
        <h3 className="wt-section-title">冷启动显存 · 每 Rank 七阶段明细</h3>
        <span className="wt-section-meta">
          预算内 = 总显存 × u（{fmtGiB(plan.requestedBytes)}）｜ 预算外 1−u（
          {fmtGiB(plan.unbudgetedHeadroomBytes)}）用来支付录图 + 150 MiB 裕度；HCCL 归入非 Torch
          固定区，不重复扣减
        </span>
      </div>

      <HbmStackedBar plan={plan} />

      <div
        className="wt-card"
        style={{
          padding: 0,
          overflowX: "auto",
        }}
      >
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: 13.5,
          }}
        >
          <thead>
            <tr style={{ background: "var(--color-surface)", borderBottom: "1px solid var(--color-line)" }}>
              <th style={{ textAlign: "left", padding: "9px 12px" }}>阶段</th>
              <th style={{ textAlign: "left", padding: "9px 12px" }}>账目名称</th>
              <th style={{ textAlign: "right", padding: "9px 12px" }}>点估计</th>
              <th style={{ textAlign: "right", padding: "9px 12px" }}>估算区间 [低, 高]</th>
              <th style={{ textAlign: "left", padding: "9px 12px" }}>证据等级</th>
              <th style={{ textAlign: "right", padding: "9px 12px" }}>公式与源码</th>
            </tr>
          </thead>
          <tbody>
            {plan.stages.map((st) => {
              const ev = EVIDENCE_META[st.evidenceLevel];
              const isOpen = expandedStage === st.stageIndex;
              return (
                <Fragment key={st.id}>
                  <tr
                    style={{
                      borderBottom: "1px solid var(--color-line)",
                      background: isOpen ? "var(--color-canvas)" : "transparent",
                    }}
                  >
                    <td
                      style={{
                        padding: "9px 12px",
                        fontFamily: "var(--font-mono)",
                        fontVariantNumeric: "tabular-nums",
                        fontWeight: 700,
                      }}
                    >
                      S{st.stageIndex}
                    </td>
                    <td style={{ padding: "9px 12px", fontWeight: 600 }}>{st.title}</td>
                    <td
                      style={{
                        padding: "9px 12px",
                        textAlign: "right",
                        fontFamily: "var(--font-mono)",
                        fontVariantNumeric: "tabular-nums",
                        fontWeight: 700,
                      }}
                    >
                      {fmtGiB(st.pointEstimateBytes)}
                    </td>
                    <td
                      style={{
                        padding: "9px 12px",
                        textAlign: "right",
                        fontFamily: "var(--font-mono)",
                        fontVariantNumeric: "tabular-nums",
                        color: "var(--color-ink-muted)",
                      }}
                    >
                      {fmtGiBRange(st.lowBytes, st.highBytes)}
                    </td>
                    <td style={{ padding: "9px 12px" }}>
                      <span
                        style={{
                          display: "inline-block",
                          padding: "2px 6px",
                          borderRadius: 4,
                          fontSize: 11.5,
                          fontWeight: 600,
                          color: ev.color,
                          background: ev.bg,
                        }}
                      >
                        {ev.tag}
                      </span>
                    </td>
                    <td style={{ padding: "9px 12px", textAlign: "right" }}>
                      <button
                        type="button"
                        className="wt-preset-btn"
                        style={{ padding: "3px 10px", fontSize: 13 }}
                        onClick={() => setExpandedStage(isOpen ? null : st.stageIndex)}
                      >
                        {isOpen ? "收起" : "展开明细"}
                      </button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr key={`${st.id}-detail`} style={{ borderBottom: "1px solid var(--color-line)" }}>
                      <td colSpan={6} style={{ padding: "11px 14px", background: "var(--color-surface)" }}>
                        <div style={{ fontFamily: "var(--font-mono)", fontSize: 13, marginBottom: 6 }}>
                          <strong>公式：</strong>
                          {st.formula}
                        </div>
                        {st.notes.map((n) => (
                          <div
                            key={n}
                            style={{ fontSize: 13.5, color: "var(--color-ink-muted)", marginBottom: 4 }}
                          >
                            • {n}
                          </div>
                        ))}
                        <SourceRefList sources={st.sources} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <div
        className="wt-card wt-calc-hccl-box"
        style={{
          borderColor: "color-mix(in srgb, var(--color-comm) 45%, var(--color-line))",
          background: "color-mix(in srgb, var(--color-comm-soft) 50%, var(--color-surface-elevated))",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8 }}>
          <strong style={{ color: "var(--color-comm)", fontSize: 14.5 }}>
            Stage 5 · HCCL 通信域配置 / 条件复用与不重扣守恒
          </strong>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 13.5, fontWeight: 700 }}>
            逐组配置和 {plan.hcclEstimate.totalConfiguredMiB.toLocaleString()} MiB（
            {plan.hcclEstimate.configuredGroupCount} 组） · 条件复用下界{" "}
            {plan.hcclEstimate.conditionalReuseLowerBoundMiB} MiB（
            {plan.hcclEstimate.uniqueMaterializedGroups.length} 域）
          </span>
        </div>
        <div
          style={{
            padding: "9px 12px",
            borderRadius: 10,
            background: "var(--color-surface-elevated)",
            border: "1px solid color-mix(in srgb, var(--color-comm) 35%, var(--color-line))",
            fontSize: 13.5,
            color: "var(--color-ink)",
          }}
        >
          <strong>严禁在 profile_run 峰值之上二次重扣 HCCL：</strong>
          {plan.workspaceHcclOverlap.explanation}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {plan.hcclEstimate.uniqueMaterializedGroups.map((g) => (
            <div
              key={`${g.groupName}-${g.ranksSignature}-${g.reuseDomain}`}
              style={{
                padding: "6px 10px",
                borderRadius: 8,
                background: "var(--color-surface-elevated)",
                border: "1px solid var(--color-line)",
                fontSize: 13,
                fontFamily: "var(--font-mono)",
              }}
            >
              <strong>{g.groupName}</strong> · {g.bufferSizeMiB ?? 0} MiB · domain={g.reuseDomain} · ranks=
              {g.ranksSignature}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function formatReconcileValue(value: number | null, unit: "GiB" | "tokens"): string {
  if (value === null) return "—";
  if (unit === "tokens") return `${Math.round(value).toLocaleString()} tok`;
  return `${value.toFixed(2)} GiB`;
}

export function formatReconcileDelta(delta: number | null, unit: "GiB" | "tokens"): string {
  if (delta === null) return "—";
  const sign = delta > 0 ? "+" : "";
  if (unit === "tokens") return `${sign}${Math.round(delta).toLocaleString()} tok`;
  return `${sign}${delta.toFixed(2)} GiB`;
}

export function buildReconcileAssistantAttachment(input: {
  plan: DeployPlanReport;
  recon: LogReconciliationReport;
  lines: string;
  deployAnalysis?: DeployChatAnalysisPayload | undefined;
}) {
  const { plan, recon, lines, deployAnalysis } = input;
  const sanitizeControlJoined = (raw: string) => {
    const pass1 = sanitizeDiagnosticText(stripTerminalControlSequences(raw));
    const noControls = stripDiagnosticControlAndInvisibleChars(pass1.sanitized);
    if (noControls === pass1.sanitized) return pass1;
    const pass2 = sanitizeDiagnosticText(noControls);
    return {
      sanitized: pass2.sanitized,
      redactionCount: pass1.redactionCount + pass2.redactionCount,
    };
  };
  const sanitizeSingleLineLabel = (raw: string, fallback: string) => {
    const res = sanitizeControlJoined(raw);
    const clean = res.sanitized.replace(/[\r\n\t]+/g, " ").trim();
    return {
      text: clean || fallback,
      count: res.redactionCount,
    };
  };
  const specLabel = sanitizeSingleLineLabel(plan.spec.name, "custom-model");
  const cardLabel = sanitizeSingleLineLabel(plan.card.name, plan.card.id);
  const cardShortLabel = sanitizeSingleLineLabel(plan.card.shortName, plan.card.id);
  const summaryClean = sanitizeControlJoined(recon.summary);
  const safeSpecName = specLabel.text;
  const safeCardName = cardLabel.text;
  const safeCardShort = cardShortLabel.text;
  const safeSummary = summaryClean.sanitized.replace(/[\r\n\t]+/g, " ").trim();
  const safeLines = sanitizeControlJoined(lines).sanitized;
  const rawPrompt = [
    `我在昇腾 ${safeCardName} 上用 ${safeSpecName}（${plan.inputSummary.weightPrecision}，TP=${plan.inputSummary.tpSize}，PP=${plan.inputSummary.ppSize}，EP=${plan.inputSummary.enableEp ? plan.inputSummary.epWorldSize : "关"}，u=${plan.inputSummary.gpuMemoryUtilization}）做启动日志对账：`,
    safeSummary,
    safeLines,
    "请结合 vLLM-Ascend 7 级显存账目与 HCCL 不二次扣减守恒，帮我分析偏差根因和调参建议。",
  ].join("\n\n");
  const promptResult = sanitizeDiagnosticText(rawPrompt);
  const redactionCount =
    specLabel.count +
    Math.max(cardLabel.count, cardShortLabel.count) +
    summaryClean.redactionCount +
    promptResult.redactionCount;
  const safeTitle = sanitizeDiagnosticText(
    `启动日志对账脱敏快照（${safeSpecName} · ${safeCardShort}）`,
  ).sanitized;
  const safeSuggestedQuestion = sanitizeDiagnosticText(
    `请结合 ${safeSpecName} 在 ${safeCardShort} 上的 7 级显存对账结果，分析偏差根因与调参建议。`,
  ).sanitized;
  return {
    title: safeTitle,
    summary: safeSummary,
    sanitizedBlock: promptResult.sanitized,
    redactionCount,
    suggestedQuestion: safeSuggestedQuestion,
    ...(deployAnalysis ? { analysis: deployAnalysis } : {}),
  };
}

export function ReconcileLogSection({
  plan,
  deployAnalysis,
  hardware3dHref,
  logText,
  onLogTextChange,
  activeTemplateId,
  onApplyTemplate,
}: {
  plan: DeployPlanReport;
  deployAnalysis?: DeployChatAnalysisPayload | undefined;
  hardware3dHref: string | null;
  logText: string;
  onLogTextChange: (next: string) => void;
  activeTemplateId: string | null;
  onApplyTemplate: (tpl: SampleStartupLogTemplate) => void;
}) {
  const assistant = useOptionalWikiAssistant();
  const parsed = useMemo(() => parseAscendStartupLog(logText), [logText]);
  const recon: LogReconciliationReport = useMemo(() => reconcileStartupLog(plan, parsed), [plan, parsed]);

  const handleAskAssistant = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!assistant) return;
    const lines = recon.items
      .filter((it) => it.status !== "missing")
      .map(
        (it) =>
          `- ${it.title}: 实测 ${formatReconcileValue(it.measured, it.unit)} vs 预测 [${it.predictedLow}, ${it.predictedHigh}] ${it.unit}（${RECON_STATUS_META[it.status].label}，Δ=${formatReconcileDelta(it.delta, it.unit)}）`,
      )
      .join("\n");
    assistant.openChat({
      pendingAttachment: buildReconcileAssistantAttachment({ plan, recon, lines, deployAnalysis }),
      submit: false,
      trigger: event.currentTarget,
    });
  };

  return (
    <section className="wt-section wt-calc-reconcile">
      <div className="wt-presets">
        <span className="wt-presets-label">示例启动日志（点击自动同步上方模型与卡型）：</span>
        {SAMPLE_ASCEND_STARTUP_LOGS.map((tpl) => (
          <button
            key={tpl.id}
            type="button"
            className={`wt-preset-btn${activeTemplateId === tpl.id ? " is-active" : ""}`}
            onClick={() => onApplyTemplate(tpl)}
          >
            <span>{tpl.title}</span>
            <span
              style={{
                padding: "1px 6px",
                borderRadius: 4,
                fontSize: 11.5,
                background: tpl.isReferenceTemplate ? "var(--color-weight-soft)" : "var(--color-kv-soft)",
                color: tpl.isReferenceTemplate ? "var(--color-warning)" : "var(--color-kv)",
                fontWeight: 700,
              }}
            >
              {tpl.isReferenceTemplate ? "参考模板 · 非真机实测" : "910B3 真机实测 [M]"}
            </span>
          </button>
        ))}
        <button type="button" className="wt-preset-btn" onClick={() => onLogTextChange("")}>
          清空日志
        </button>
      </div>

      <div className="wt-editor-card">
        <div className="wt-editor-head">
          <span className="wt-editor-title">
            粘贴真实 vllm serve 启动日志（自动解析权重 / profile_run / KV / ACLGraph）
          </span>
          <span className="wt-baseline-pill">
            对照基准：{plan.spec.name} · {plan.card.shortName} · TP={plan.inputSummary.tpSize} · u=
            {plan.inputSummary.gpuMemoryUtilization.toFixed(2)}
          </span>
        </div>
        <textarea
          className="wt-textarea"
          data-testid="calc-log-input"
          value={logText}
          onChange={(e) => onLogTextChange(e.target.value)}
          placeholder="粘贴包含 Loading model weights took / Memory profiling takes / Available KV cache memory / NPU KV cache size / Graph capturing finished / Actual usage 的启动日志..."
        />
      </div>

      <div
        className={`wt-summary-bar${recon.overallStatus === "aligned" ? " is-pass" : recon.overallStatus === "oom-risk" ? " is-blocked" : ""}`}
      >
        <div className="wt-summary-left">
          <span
            className={
              recon.overallStatus === "oom-risk"
                ? "wt-blocked-banner"
                : recon.overallStatus === "aligned"
                  ? "wt-pass-banner"
                  : "wt-warn-banner"
            }
          >
            {recon.summary}
          </span>
          <span className="wt-stat-pill">已提取行：{parsed.matchedLines.length}</span>
          {recon.impliedKvBytesPerToken !== null && (
            <span className="wt-stat-pill is-warn">
              日志反推单 token KV：{fmtBytes(recon.impliedKvBytesPerToken)}
            </span>
          )}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {assistant && (
            <button type="button" className="wt-assistant-btn" onClick={handleAskAssistant}>
              送入问答助手分析偏差
            </button>
          )}
          {hardware3dHref ? (
            <a
              href={hardware3dHref}
              className={isCurrentDeployPlanValid(plan) ? "wt-assistant-btn" : "wt-3d-overflow-link"}
              data-testid="calc-open-3d-hardware"
              style={{ textDecoration: "none", display: "inline-flex", alignItems: "center" }}
            >
              {formatHardware3dLinkLabel(plan)}
            </a>
          ) : (
            <span
              className="wt-stat-pill is-warn"
              data-testid="calc-open-3d-hardware-cap-notice"
              aria-disabled="true"
            >
              3D 透视上限 {MAX_DEPLOY_OVERLAY_RANKS.toLocaleString()} Ranks（当前{" "}
              {plan.fourQuestions.q2Capacity.currentTotalCards.toLocaleString()} Ranks）
            </span>
          )}
        </div>
      </div>

      <div
        data-testid="hccl-no-double-count-guard"
        style={{
          padding: "10px 14px",
          borderRadius: "var(--radius-field)",
          border: "1px solid color-mix(in srgb, var(--color-comm) 42%, var(--color-line))",
          background: "color-mix(in srgb, var(--color-comm-soft) 55%, var(--color-surface-elevated))",
          fontSize: 13.5,
          color: "var(--color-ink)",
        }}
      >
        <strong style={{ color: "var(--color-comm)" }}>
          HCCL 不二次扣减守恒（hcclDoubleCounted: {String(recon.hcclDoubleCounted)}）：
        </strong>
        {recon.hcclAccountingNote}
      </div>

      {recon.logErrors.length > 0 && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "var(--radius-field)",
            border: "1px solid var(--color-danger)",
            background: "color-mix(in srgb, var(--color-danger) 10%, var(--color-surface-elevated))",
            color: "var(--color-danger)",
            fontSize: 13.5,
          }}
        >
          <strong>日志中检测到启动异常 / OOM 报错：</strong>
          {recon.logErrors.map((err) => (
            <div key={err} style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, marginTop: 4 }}>
              {err}
            </div>
          ))}
        </div>
      )}

      <div className="wt-card" style={{ padding: 0, overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
          <thead>
            <tr style={{ background: "var(--color-surface)", borderBottom: "1px solid var(--color-line)" }}>
              <th style={{ textAlign: "left", padding: "9px 12px" }}>对账项</th>
              <th style={{ textAlign: "right", padding: "9px 12px" }}>静态估算区间</th>
              <th style={{ textAlign: "right", padding: "9px 12px" }}>日志实测值</th>
              <th style={{ textAlign: "right", padding: "9px 12px" }}>偏差 Δ</th>
              <th style={{ textAlign: "left", padding: "9px 12px" }}>状态</th>
              <th style={{ textAlign: "left", padding: "9px 12px" }}>诊断结论与可能成因</th>
            </tr>
          </thead>
          <tbody>
            {recon.items.map((it) => {
              const st = RECON_STATUS_META[it.status];
              return (
                <tr key={it.id} style={{ borderBottom: "1px solid var(--color-line)" }}>
                  <td style={{ padding: "9px 12px", fontWeight: 600 }}>{it.title}</td>
                  <td
                    style={{
                      padding: "9px 12px",
                      textAlign: "right",
                      fontFamily: "var(--font-mono)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    [{it.unit === "tokens" ? it.predictedLow.toLocaleString() : it.predictedLow.toFixed(2)},{" "}
                    {it.unit === "tokens" ? it.predictedHigh.toLocaleString() : it.predictedHigh.toFixed(2)}]{" "}
                    {it.unit === "tokens" ? "tok" : "GiB"}
                  </td>
                  <td
                    style={{
                      padding: "9px 12px",
                      textAlign: "right",
                      fontFamily: "var(--font-mono)",
                      fontVariantNumeric: "tabular-nums",
                      fontWeight: 700,
                    }}
                  >
                    {formatReconcileValue(it.measured, it.unit)}
                  </td>
                  <td
                    style={{
                      padding: "9px 12px",
                      textAlign: "right",
                      fontFamily: "var(--font-mono)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {formatReconcileDelta(it.delta, it.unit)}
                  </td>
                  <td style={{ padding: "9px 12px" }}>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "2px 7px",
                        borderRadius: 4,
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: st.color,
                        background: st.bg,
                        border: `1px solid ${st.border}`,
                        whiteSpace: "nowrap",
                      }}
                    >
                      {st.label}
                    </span>
                  </td>
                  <td style={{ padding: "9px 12px", color: "var(--color-ink-muted)" }}>
                    <div style={{ color: "var(--color-ink)" }}>{it.summary}</div>
                    {it.likelyRootCauses.map((c) => (
                      <div key={c} style={{ fontSize: 13, marginTop: 3 }}>
                        • {c}
                      </div>
                    ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
