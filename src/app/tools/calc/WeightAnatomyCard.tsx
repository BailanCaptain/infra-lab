import { useMemo, useState } from "react";
import { fmtBytes } from "../../../sim/modelspec/analyze";
import {
  type CalcEvidenceLevel,
  type DeployPlanReport,
  GIB,
  type PpStageCapacitySlice,
  type WeightAnatomyBreakdown,
  type WeightBoundaryMetadata,
} from "../../../sim/modelspec/deployCalculator";

export interface WeightAnatomyCardProps {
  plan: DeployPlanReport;
  title?: string | undefined;
  compact?: boolean | undefined;
  testId?: string | undefined;
}

type HbmBucketKey =
  | "attentionBytes"
  | "denseMlpBytes"
  | "routedExpertBytes"
  | "eplbRedundantBytes"
  | "sharedExpertBytes"
  | "embedLmHeadBytes"
  | "normRouterBytes"
  | "quantScaleBytes"
  | "nzPaddingBytes"
  | "engramNpuBytes"
  | "specDraftBytes";

interface AnatomyBucketMeta {
  readonly key: HbmBucketKey;
  readonly label: string;
  readonly shortLabel: string;
  readonly color: string;
  readonly desc: string;
}

const ANATOMY_BUCKETS: readonly AnatomyBucketMeta[] = [
  {
    key: "attentionBytes",
    label: "注意力投影（QKV/O · MLA · KDA · DSA）",
    shortLabel: "注意力投影",
    color: "var(--color-kv)",
    desc: "包含 Q/K/V/O 投影权重；MLA 含 q_a/q_b/kv_a/kv_b/o，KDA 含线性投影与短卷积，DSA 含稀疏索引器。",
  },
  {
    key: "denseMlpBytes",
    label: "稠密 FFN 层（Gate / Up / Down）",
    shortLabel: "稠密 FFN",
    color: "var(--color-token)",
    desc: "稠密模型全部层的 FFN，或 MoE 模型首 k 个稠密替换层（first_k_dense_replace）按 1/TP 切分。",
  },
  {
    key: "routedExpertBytes",
    label: "MoE 路由专家（基础槽）",
    shortLabel: "路由专家",
    color: "var(--color-weight)",
    desc: "EP 开启时按 EP=TP×DP×PCP 切分本卡逻辑专家；EP 关闭且 DP>1 时 FusedMoE 仍展平切分权重并跨 DP 通信。",
  },
  {
    key: "eplbRedundantBytes",
    label: "EPLB 冗余专家副本",
    shortLabel: "EPLB 冗余",
    color: "var(--color-accent)",
    desc: "开启 EPLB 冗余专家（num_redundant_experts > 0，仅 A3/950 支持）时额外常驻的物理热点专家副本。",
  },
  {
    key: "sharedExpertBytes",
    label: "MoE 共享专家",
    shortLabel: "共享专家",
    color: "var(--color-ep)",
    desc: "默认按 1/TP 切分；开启 enable_shared_expert_dp（且 EP=开、TP>1）时每卡全量复制以省 TP 通信。",
  },
  {
    key: "embedLmHeadBytes",
    label: "词表 Embed + LM Head",
    shortLabel: "词表 / Head",
    color: "var(--color-tp)",
    desc: "embed_tokens 驻留 PP 首段，lm_head 驻留 PP 末段（tie_word_embeddings=true 且 PP=1 时不重复计）。",
  },
  {
    key: "normRouterBytes",
    label: "Norm + Router Gate",
    shortLabel: "Norm / 路由",
    color: "var(--color-control)",
    desc: "RMSNorm、QK-Norm、MLA LayerNorm、final_norm 与 MoE Router Gate（保留浮点高精度，不量化）。",
  },
  {
    key: "quantScaleBytes",
    label: "量化 Scale / Offset 元数据",
    shortLabel: "量化 Scale",
    color: "var(--color-comm)",
    desc: "W8A8 per-channel、W4A8 group+channel 或 A5 MXFP8 1/32 E8M0 块缩放因子常驻显存。",
  },
  {
    key: "nzPaddingBytes",
    label: "FRACTAL_NZ 对齐填充",
    shortLabel: "NZ 填充",
    color: "var(--color-pcp)",
    desc: "16×16/16×32 分形排布产生的 [0%, 3%] 对齐冗余（点估 1.4%，310P 与 nz=2 全矩阵强制生效）。",
  },
  {
    key: "engramNpuBytes",
    label: "Engram NPU 常驻词表",
    shortLabel: "Engram HBM",
    color: "var(--color-dcp)",
    desc: "engram_cpu_offload=false 时按 ETP 切分常驻在 NPU HBM 中的条件记忆词表权重。",
  },
  {
    key: "specDraftBytes",
    label: "投机解码草稿权重（MTP / DSpark / 独立草稿）",
    shortLabel: "投机草稿",
    color: "var(--color-cp)",
    desc: "投机解码常驻草稿权重（MTP 与一体打包 DSpark 挂在 PP 末段，独立草稿按本卡并行计入；不含已归入量化 Scale / NZ 填充桶的增量）。",
  },
];

const EVIDENCE_BADGE: Readonly<Record<CalcEvidenceLevel, { text: string; cls: string }>> = {
  C: { text: "[C] 源码实证", cls: "is-c" },
  D: { text: "[D] 公式推导", cls: "is-d" },
  I: { text: "[I] 工程区间", cls: "is-i" },
};

function fmtGiBShort(bytes: number): string {
  const gib = bytes / GIB;
  if (gib >= 10) return `${gib.toFixed(2)} GiB`;
  if (gib >= 0.01) return `${gib.toFixed(3)} GiB`;
  return fmtBytes(bytes);
}

function fmtSignedGiBDelta(deltaBytes: number): string {
  const abs = Math.abs(deltaBytes);
  const sign = deltaBytes > 0 ? "+" : deltaBytes < 0 ? "−" : "±";
  return `${sign}${fmtGiBShort(abs)}`;
}

function getDraftShortLabel(mode: "mtp" | "bundled_dspark" | "standalone_draft"): string {
  if (mode === "mtp") return "MTP 草稿层";
  if (mode === "bundled_dspark") return "DSpark 草稿";
  return "独立草稿模型";
}

function getStageRoleLabel(slice: PpStageCapacitySlice, totalStages: number): string {
  if (totalStages <= 1) return "单段全层";
  if (slice.layerCount === 0) return "空段（无层）";
  const parts: string[] = [];
  if (slice.hasEmbedding) parts.push("首段 · Embed");
  if (slice.hasLmHead) parts.push("末段 · LM Head");
  if (parts.length === 0) parts.push("中间层段");
  return parts.join(" + ");
}

export function WeightAnatomyCard({
  plan,
  title = "单卡模块级权重解剖（Stage 3 组成）",
  compact = false,
  testId = "calc-weight-anatomy",
}: WeightAnatomyCardProps) {
  const slices = plan.fourQuestions.q2Capacity.ppStageSlices;
  const bottleneckIdx = useMemo(() => {
    if (!slices || slices.length <= 1) return 0;
    const hit = slices.findIndex((s) => s.isBottleneck);
    return hit >= 0 ? hit : 0;
  }, [slices]);

  const [selectedStage, setSelectedStage] = useState<number | null>(null);
  const [activeBucketKey, setActiveBucketKey] = useState<HbmBucketKey | null>(null);
  const [tableOpen, setTableOpen] = useState<boolean>(false);

  const effectiveStageIdx =
    selectedStage !== null && slices && selectedStage < slices.length ? selectedStage : bottleneckIdx;
  const activeSlice = slices && slices.length > 0 ? slices[effectiveStageIdx] : undefined;
  const anatomy: WeightAnatomyBreakdown = activeSlice?.weightAnatomy ?? plan.weightAnatomy;

  const nonZeroBuckets = useMemo(() => {
    const total = Math.max(1, anatomy.totalPointBytes);
    return ANATOMY_BUCKETS.map((meta) => {
      const bytes = anatomy[meta.key];
      const pct = (bytes / total) * 100;
      const evidence = anatomy.evidenceTags[meta.key];
      if (meta.key === "specDraftBytes" && anatomy.specDraftDetail) {
        const d = anatomy.specDraftDetail;
        const overheadParts: string[] = [];
        if (d.scaleBytes > 0) overheadParts.push(`Scale ${fmtGiBShort(d.scaleBytes)}`);
        if (d.nzBytes > 0) overheadParts.push(`NZ ${fmtGiBShort(d.nzBytes)}`);
        const overheadNote =
          overheadParts.length > 0
            ? `（另含归入对应桶的 ${overheadParts.join(" + ")}，草稿总增量 ${fmtGiBShort(d.totalDeltaBytes)}）`
            : "";
        return {
          ...meta,
          label: d.label,
          shortLabel: getDraftShortLabel(d.mode),
          desc: `${d.evidenceNote}${overheadNote}`,
          bytes,
          pct,
          evidence,
        };
      }
      return { ...meta, bytes, pct, evidence };
    }).filter((item) => item.bytes > 0);
  }, [anatomy]);

  const focusedBucket = useMemo(() => {
    if (activeBucketKey) {
      const found = nonZeroBuckets.find((b) => b.key === activeBucketKey);
      if (found) return found;
    }
    if (nonZeroBuckets.length === 0) return null;
    return nonZeroBuckets.reduce((max, item) => (item.bytes > max.bytes ? item : max), nonZeroBuckets[0]!);
  }, [activeBucketKey, nonZeroBuckets]);

  const s = plan.inputSummary;
  const hasMultiplePp = Boolean(slices && slices.length > 1);
  const sharedDpActive = Boolean(plan.isMoe && s.enableEp && s.tpSize > 1 && s.enableSharedExpertDp);
  const eplbRedundantCount = s.numRedundantExperts ?? 0;
  const hasEplbBlocker = plan.fourQuestions.q1Fit.blockers.some((b) => b.id.includes("eplb"));

  return (
    <section
      className={`wt-anatomy-card${compact ? " is-compact" : ""}`}
      data-testid={testId}
      aria-label={title}
    >
      <div className="wt-anatomy-head">
        <div className="wt-anatomy-head-main">
          <strong className="wt-anatomy-title">{title}</strong>
          <div className="wt-anatomy-badges">
            <span className="wt-anatomy-total-pill" data-testid={`${testId}-total`}>
              {fmtGiBShort(anatomy.totalPointBytes)}
            </span>
            <span className="wt-baseline-pill">{s.effectiveWeightPrecision}</span>
            {sharedDpActive && <span className="wt-anatomy-tag is-ep">shared_expert_dp 全量复制</span>}
            {anatomy.eplbRedundantBytes > 0 && eplbRedundantCount > 0 && !hasEplbBlocker && (
              <span className="wt-anatomy-tag is-accent">EPLB +{eplbRedundantCount} 冗余专家</span>
            )}
            {anatomy.engramHostDramBytes > 0 && (
              <span className="wt-anatomy-tag is-host">
                Host DRAM 卸载 {fmtGiBShort(anatomy.engramHostDramBytes)}/机 [C]
              </span>
            )}
            {anatomy.specDraftBytes > 0 && anatomy.specDraftDetail && (
              <span className="wt-anatomy-tag is-draft" data-testid={`${testId}-draft-badge`}>
                {getDraftShortLabel(anatomy.specDraftDetail.mode)}
                {anatomy.specDraftDetail.layerCount > 0 ? ` ×${anatomy.specDraftDetail.layerCount}` : ""} +
                {fmtGiBShort(anatomy.specDraftDetail.totalDeltaBytes)}
              </span>
            )}
            {anatomy.mixedPrecisionDetail?.applied && (
              <span className="wt-anatomy-tag is-mixed" data-testid={`${testId}-mixed-precision-badge`}>
                逐层混合精度回算{" "}
                {Math.abs(anatomy.mixedPrecisionDetail.byteDeltaVsUniform) >= 1024
                  ? fmtSignedGiBDelta(anatomy.mixedPrecisionDetail.byteDeltaVsUniform)
                  : "已校准"}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          className="wt-preset-btn wt-anatomy-toggle-btn"
          data-testid={`${testId}-toggle-table`}
          onClick={() => setTableOpen((v) => !v)}
        >
          {tableOpen ? "收起字节明细" : "展开字节明细"}
        </button>
      </div>

      {hasMultiplePp && slices && (
        <div className="wt-anatomy-pp-tabs" role="tablist" aria-label="按 PP Stage 切换单卡权重解剖">
          {slices.map((sl) => {
            const isSelected = sl.stageIndex === effectiveStageIdx;
            const layerLabel = sl.layerCount > 0 ? `L${sl.layerStart}–L${sl.layerEnd}` : "0 层";
            return (
              <button
                key={sl.stageIndex}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-testid={`${testId}-pp-${sl.stageIndex}`}
                className={`wt-anatomy-pp-pill${isSelected ? " is-active" : ""}${sl.isBottleneck ? " is-bottleneck" : ""}`}
                onClick={() => setSelectedStage(sl.stageIndex)}
              >
                <span className="wt-anatomy-pp-id">
                  PP#{sl.stageIndex}
                  {sl.isBottleneck && <em>瓶颈</em>}
                </span>
                <span className="wt-anatomy-pp-meta">
                  {layerLabel} · {fmtGiBShort(sl.weightAnatomy.totalPointBytes)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {activeSlice && hasMultiplePp && (
        <div className="wt-anatomy-stage-context">
          <span>
            当前检视 <strong>PP#{activeSlice.stageIndex}</strong>（
            {getStageRoleLabel(activeSlice, slices?.length ?? 1)}，共 {activeSlice.layerCount} 层）
          </span>
          <span className="mono">
            本段权重 {fmtGiBShort(activeSlice.wPointBytes)} · 可用 KV 池{" "}
            {fmtGiBShort(activeSlice.kvPoolPointBytes)}
          </span>
        </div>
      )}

      {anatomy.mixedPrecisionDetail?.applied && (
        <div className="wt-anatomy-provenance" data-testid={`${testId}-mixed-precision-note`}>
          <span className="wt-ev-mini is-c">[C]</span>
          <span>
            <strong>quant_model_description.json 逐层混合精度已生效：</strong>
            {anatomy.mixedPrecisionDetail.summary}
            {Math.abs(anatomy.mixedPrecisionDetail.byteDeltaVsUniform) >= 1024
              ? `（较纯均匀量化 ${fmtSignedGiBDelta(anatomy.mixedPrecisionDetail.byteDeltaVsUniform)}）`
              : ""}
          </span>
        </div>
      )}

      {/* Interactive 11-Bucket Stacked Bar */}
      <div className="wt-anatomy-bar-wrap">
        <div className="wt-anatomy-bar" role="img" aria-label="单卡权重模块级构成堆叠条">
          {nonZeroBuckets.map((bucket) => {
            const isFocused = focusedBucket?.key === bucket.key;
            const visualWidth = Math.max(bucket.pct, 0.8);
            return (
              <button
                key={bucket.key}
                type="button"
                className={`wt-anatomy-seg${isFocused ? " is-focused" : ""}`}
                style={{ width: `${visualWidth}%`, background: bucket.color }}
                title={`${bucket.shortLabel}: ${fmtGiBShort(bucket.bytes)} (${bucket.pct.toFixed(1)}%)`}
                onMouseEnter={() => setActiveBucketKey(bucket.key)}
                onFocus={() => setActiveBucketKey(bucket.key)}
                onClick={() => setActiveBucketKey(bucket.key)}
              >
                <span className="sr-only">
                  {bucket.shortLabel} {fmtGiBShort(bucket.bytes)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Focused Inspector Strip */}
        {focusedBucket && (
          <div className="wt-anatomy-inspector" data-testid={`${testId}-inspector`}>
            <div className="wt-anatomy-inspector-head">
              <span className="wt-anatomy-swatch" style={{ background: focusedBucket.color }} />
              <strong>{focusedBucket.label}</strong>
              <span className={`wt-ev-pill ${EVIDENCE_BADGE[focusedBucket.evidence].cls}`}>
                {EVIDENCE_BADGE[focusedBucket.evidence].text}
              </span>
              <span className="wt-anatomy-inspector-val mono">
                {fmtGiBShort(focusedBucket.bytes)}（{focusedBucket.pct.toFixed(1)}%）
              </span>
            </div>
            <p className="wt-anatomy-inspector-desc">{focusedBucket.desc}</p>
          </div>
        )}
      </div>

      {/* Interactive Legend Grid — 2-line structured metric tiles (zero 1-char CJK truncation) */}
      <div className={`wt-anatomy-legend${compact ? " is-compact" : ""}`}>
        {nonZeroBuckets.map((bucket) => {
          const isFocused = focusedBucket?.key === bucket.key;
          return (
            <button
              key={bucket.key}
              type="button"
              className={`wt-anatomy-legend-item${isFocused ? " is-focused" : ""}`}
              onMouseEnter={() => setActiveBucketKey(bucket.key)}
              onClick={() => setActiveBucketKey(bucket.key)}
            >
              <span className="wt-anatomy-legend-top">
                <span className="wt-anatomy-swatch" style={{ background: bucket.color }} />
                <span className="wt-anatomy-legend-name">{bucket.shortLabel}</span>
                <span className={`wt-ev-mini ${EVIDENCE_BADGE[bucket.evidence].cls}`}>
                  [{bucket.evidence}]
                </span>
              </span>
              <span className="wt-anatomy-legend-meta">
                <span className="wt-anatomy-legend-val mono">{fmtGiBShort(bucket.bytes)}</span>
                <span className="wt-anatomy-legend-pct mono">{bucket.pct.toFixed(1)}%</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Expandable Exact Byte Table */}
      {tableOpen && (
        <div className="wt-table-wrap wt-anatomy-table-wrap" data-testid={`${testId}-table`}>
          <table className="wt-table">
            <thead>
              <tr>
                <th>权重模块</th>
                <th style={{ textAlign: "right" }}>单卡点估</th>
                <th style={{ textAlign: "right" }}>占比</th>
                <th>证据</th>
                <th>切分与构成说明</th>
              </tr>
            </thead>
            <tbody>
              {nonZeroBuckets.map((b) => (
                <tr key={b.key}>
                  <td>
                    <span className="wt-anatomy-table-name">
                      <span className="wt-anatomy-swatch" style={{ background: b.color }} />
                      <strong>{b.shortLabel}</strong>
                    </span>
                  </td>
                  <td style={{ textAlign: "right" }} className="mono">
                    <strong>{fmtGiBShort(b.bytes)}</strong>
                  </td>
                  <td style={{ textAlign: "right" }} className="mono">
                    {b.pct.toFixed(1)}%
                  </td>
                  <td>
                    <span className={`wt-ev-pill ${EVIDENCE_BADGE[b.evidence].cls}`}>
                      {EVIDENCE_BADGE[b.evidence].text}
                    </span>
                  </td>
                  <td style={{ color: "var(--color-ink-muted)" }}>{b.desc}</td>
                </tr>
              ))}
              <tr className="wt-anatomy-sum-row">
                <td>
                  <strong>单卡 HBM 权重合计（Stage 3 守恒闭环）</strong>
                </td>
                <td style={{ textAlign: "right" }} className="mono">
                  <strong>{fmtGiBShort(anatomy.totalPointBytes)}</strong>
                </td>
                <td style={{ textAlign: "right" }} className="mono">
                  <strong>100.0%</strong>
                </td>
                <td>
                  <span className="wt-ev-pill is-d">[C/D] 守恒</span>
                </td>
                <td style={{ color: "var(--color-ink-muted)" }}>
                  {ANATOMY_BUCKETS.length} 项 HBM 桶精确加和等于 Stage 3 单卡权重点估
                  {anatomy.engramHostDramBytes > 0
                    ? `（另含 Host DRAM 卸载 ${fmtGiBShort(anatomy.engramHostDramBytes)}/机，不占 NPU HBM）`
                    : ""}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export interface WeightBoundaryNoticesProps {
  boundary: WeightBoundaryMetadata;
  onJumpToReconcile?: (() => void) | undefined;
  onOpenQuantDesc?: (() => void) | undefined;
  onOpenDraftConfig?: (() => void) | undefined;
  draftConfigJson?: string | undefined;
  onDraftConfigJsonChange?: ((json: string) => void) | undefined;
  draftConfigOpen?: boolean | undefined;
  onDraftConfigOpenChange?: ((open: boolean) => void) | undefined;
  draftConfigName?: string | null | undefined;
  draftConfigError?: string | null | undefined;
  standaloneDraftIncluded?: boolean | undefined;
  testId?: string | undefined;
}

export function WeightBoundaryNotices({
  boundary,
  onJumpToReconcile,
  onOpenQuantDesc,
  onOpenDraftConfig,
  draftConfigJson = "",
  onDraftConfigJsonChange,
  draftConfigOpen = false,
  onDraftConfigOpenChange,
  draftConfigName,
  draftConfigError,
  standaloneDraftIncluded = false,
  testId = "calc-boundary-notices",
}: WeightBoundaryNoticesProps) {
  const showDraftActiveStrip = standaloneDraftIncluded && Boolean(draftConfigName);
  const showInlineDraftEditor =
    Boolean(onDraftConfigJsonChange) && (draftConfigOpen || Boolean(draftConfigError));

  if (!boundary.hasAnyNotice && !showDraftActiveStrip && !showInlineDraftEditor) {
    return null;
  }

  const handleToggleDraft = () => {
    if (onDraftConfigOpenChange) {
      onDraftConfigOpenChange(!draftConfigOpen);
    } else {
      onOpenDraftConfig?.();
    }
  };

  return (
    <section className="wt-boundary-stack" data-testid={testId} aria-label="权重估算边界提示">
      {/* 1. Independent standalone draft model omitted */}
      {boundary.standaloneDraftOmitted && (
        <div
          className="wt-boundary-strip is-warn"
          data-testid="calc-boundary-notice-draft-omitted"
          role="status"
        >
          <div className="wt-boundary-body">
            <span className="wt-boundary-badge is-warn">草稿未计入</span>
            <span>
              已启用独立草稿模型（<code>{boundary.standaloneDraftOmitted.method}</code>
              {boundary.standaloneDraftOmitted.draftModelPath
                ? ` · ${boundary.standaloneDraftOmitted.draftModelPath}`
                : ""}
              ，k={boundary.standaloneDraftOmitted.numSpecTokens}），当前显存总账
              <strong>不含独立草稿权重</strong>，请预留草稿显存余量或贴入草稿 <code>config.json</code>。
            </span>
          </div>
          <div className="wt-boundary-actions">
            {(onDraftConfigJsonChange || onOpenDraftConfig) && (
              <button
                type="button"
                className="wt-preset-btn wt-boundary-btn"
                data-testid="calc-boundary-action-paste-draft"
                onClick={handleToggleDraft}
              >
                {draftConfigOpen ? "收起草稿 JSON" : "贴入草稿 config.json"}
              </button>
            )}
            {onJumpToReconcile && (
              <button
                type="button"
                className="wt-preset-btn wt-boundary-btn"
                data-testid="calc-boundary-action-reconcile-draft"
                onClick={onJumpToReconcile}
              >
                去「已有日志对账」→
              </button>
            )}
          </div>
        </div>
      )}

      {/* Loaded standalone draft compact control strip */}
      {showDraftActiveStrip && (
        <div className="wt-boundary-strip is-ok" data-testid="calc-standalone-draft-active" role="status">
          <div className="wt-boundary-body">
            <span className="wt-boundary-badge is-ok">草稿已入账</span>
            <span>
              已计入独立草稿模型 <strong>{draftConfigName}</strong> 单卡常驻权重。
            </span>
          </div>
          {onDraftConfigJsonChange && (
            <div className="wt-boundary-actions">
              <button type="button" className="wt-preset-btn wt-boundary-btn" onClick={handleToggleDraft}>
                {draftConfigOpen ? "收起" : "修改草稿 JSON"}
              </button>
              <button
                type="button"
                className="wt-preset-btn wt-boundary-btn"
                data-testid="calc-inline-draft-clear"
                onClick={() => {
                  onDraftConfigJsonChange("");
                  onDraftConfigOpenChange?.(false);
                }}
              >
                清除
              </button>
            </div>
          )}
        </div>
      )}

      {/* Optional inline standalone draft config.json paste box */}
      {showInlineDraftEditor && onDraftConfigJsonChange && (
        <div className="wt-boundary-draft-editor" data-testid="calc-inline-draft-editor">
          <div className="wt-boundary-draft-head">
            <span>粘贴独立草稿模型（DSpark / Eagle3 / Draft Model）的 config.json</span>
            {onDraftConfigOpenChange && (
              <button
                type="button"
                className="wt-preset-btn wt-boundary-btn"
                onClick={() => onDraftConfigOpenChange(false)}
              >
                收起
              </button>
            )}
          </div>
          <textarea
            className="wt-textarea wt-textarea-compact wt-resolver-json-input"
            data-testid="calc-inline-draft-json"
            spellCheck={false}
            value={draftConfigJson}
            onChange={(e) => onDraftConfigJsonChange(e.target.value)}
            placeholder="粘贴草稿模型 config.json（包含 hidden_size / num_hidden_layers / num_attention_heads 等），将自动解析并计入权重解剖..."
          />
          {draftConfigError && draftConfigJson.trim().length > 0 && (
            <div className="wt-resolver-error" data-testid="calc-inline-draft-error" role="alert">
              {draftConfigError}
            </div>
          )}
        </div>
      )}

      {/* 2. Quantized custom config.json without quant_model_description.json */}
      {boundary.uniformQuantAssumed && (
        <div
          className="wt-boundary-strip is-info"
          data-testid="calc-boundary-notice-uniform-quant"
          role="status"
        >
          <div className="wt-boundary-body">
            <span className="wt-boundary-badge is-info">均匀量化假设</span>
            <span>
              当前基于自定义 <code>config.json</code> 按均匀{" "}
              <code>{boundary.uniformQuantAssumed.weightPrecision}</code> 估算，不含{" "}
              <code>quant_model_description.json</code> 中的混合精度保留浮点层（如首尾敏感层 /{" "}
              <code>lm_head</code>）字节差额。
            </span>
          </div>
          <div className="wt-boundary-actions">
            {onOpenQuantDesc && (
              <button
                type="button"
                className="wt-preset-btn wt-boundary-btn"
                data-testid="calc-boundary-action-paste-quant"
                onClick={onOpenQuantDesc}
              >
                补贴 quant_model_description.json
              </button>
            )}
            {onJumpToReconcile && (
              <button
                type="button"
                className="wt-preset-btn wt-boundary-btn"
                data-testid="calc-boundary-action-reconcile-quant"
                onClick={onJumpToReconcile}
              >
                去「已有日志对账」→
              </button>
            )}
          </div>
        </div>
      )}

      {/* 3. Multimodal text_config unwrapped */}
      {boundary.multimodalTextOnly && (
        <div
          className="wt-boundary-strip is-info"
          data-testid="calc-boundary-notice-multimodal"
          role="status"
        >
          <div className="wt-boundary-body">
            <span className="wt-boundary-badge is-info">仅语言主干</span>
            <span>
              检测到多模态配置（已解包 <code>text_config</code>），当前<strong>仅计算语言模型主干</strong>
              ，不含 <code>vision_config</code>（ViT / Projector）权重与动态分辨率图像激活峰值。
            </span>
          </div>
          {onJumpToReconcile && (
            <div className="wt-boundary-actions">
              <button
                type="button"
                className="wt-preset-btn wt-boundary-btn"
                data-testid="calc-boundary-action-reconcile-multimodal"
                onClick={onJumpToReconcile}
              >
                去「已有日志对账」→
              </button>
            </div>
          )}
        </div>
      )}

      {/* 4. Unrecognized config.json fields (collapsible compact hint) */}
      {boundary.unrecognizedFields && boundary.unrecognizedFields.count > 0 && (
        <details className="wt-boundary-details" data-testid="calc-boundary-notice-unrecognized">
          <summary className="wt-boundary-details-summary">
            <span className="wt-boundary-body">
              <span className="wt-boundary-badge is-neutral">
                未识别字段 ×{boundary.unrecognizedFields.count}
              </span>
              <span>
                配置中含 {boundary.unrecognizedFields.count}{" "}
                个未识别结构字段（若含厂商自定义旁路层，请以日志对账为准）。
              </span>
            </span>
            <span className="wt-boundary-actions">
              {onJumpToReconcile && (
                <button
                  type="button"
                  className="wt-preset-btn wt-boundary-btn"
                  data-testid="calc-boundary-action-reconcile-unrecognized"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onJumpToReconcile();
                  }}
                >
                  去「已有日志对账」→
                </button>
              )}
              <span className="wt-boundary-expand-hint">展开字段</span>
            </span>
          </summary>
          <div className="wt-boundary-field-list" data-testid="calc-boundary-unrecognized-list">
            {boundary.unrecognizedFields.fields.map((field) => (
              <code key={field} className="wt-code-inline">
                {field}
              </code>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
