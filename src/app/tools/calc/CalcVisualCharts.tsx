import { type CSSProperties, useMemo } from "react";
import { sourceUrl } from "../../../content/wiki/links";
import { parseRepoRef } from "../../../content/wiki/schema";
import {
  LEGACY_BASELINE_BADGE_TEXT,
  type ResolvedToolDeepLink,
  resolveToolDeepLink,
} from "../../../content/wiki/toolDeeplinks";
import { analyzeParams, fmtBytes, fmtCount } from "../../../sim/modelspec/analyze";
import {
  type CalcEvidenceLevel,
  type DeployPlanReport,
  GIB,
  MIB,
  type RooflineAnalysis,
  WAVE4_DEMO_PRESETS,
  type Wave4DemoPreset,
} from "../../../sim/modelspec/deployCalculator";
import { MODEL_PRESETS } from "../../../sim/modelspec/presets";
import type { ReconciliationItemStatus } from "../../../sim/modelspec/startupLogParser";
import { engramParameters } from "../../../sim/modelspec/types";
import { ToolDeepLinkChip } from "../ToolDeepLinkChip";
import { formatHumanPrecisionLabel } from "./CalcRecommendationEngine";

const WAVE4_WIKI_FALLBACK: Record<string, { id: string; label?: string }> = {
  kda: { id: "linear-attention", label: "KDA（线性注意力）" },
  "attention-variants": { id: "sparse-attention", label: "注意力变体与稀疏注意力" },
};

export function resolveSafeDeepLink(
  pageId: string,
  opts?: { anchor?: string | undefined; label?: string | undefined },
): ResolvedToolDeepLink {
  try {
    return resolveToolDeepLink(pageId, opts);
  } catch {
    const mapped = WAVE4_WIKI_FALLBACK[pageId];
    if (mapped) {
      try {
        return resolveToolDeepLink(mapped.id, {
          anchor: opts?.anchor,
          label: opts?.label ?? mapped.label,
        });
      } catch {
        // fall through to honest static fallback
      }
    }
    return {
      pageId,
      canonicalId: pageId,
      href: `#/wiki/${pageId}`,
      label: opts?.label ?? pageId,
      verified: [],
      isV030Verified: false,
      isLegacyBaseline: true,
      badgeText: LEGACY_BASELINE_BADGE_TEXT,
    };
  }
}

export function matchWave4ByToken(token?: string): Wave4DemoPreset | undefined {
  if (!token) return undefined;
  const norm = token.trim().toLowerCase();
  const alnum = norm.replace(/[^a-z0-9]/g, "");
  return WAVE4_DEMO_PRESETS.find(
    (d) =>
      d.id.toLowerCase() === norm ||
      d.id.toLowerCase().replace(/[^a-z0-9]/g, "") === alnum ||
      d.shortLabel.toLowerCase().replace(/[^a-z0-9]/g, "") === alnum,
  );
}

export function matchInitialPresetId(initialModel?: string): string {
  if (!initialModel) return "qwen3-8b";
  const norm = initialModel
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const hit = MODEL_PRESETS.find(
    (p) =>
      p.id.toLowerCase().replace(/[^a-z0-9]/g, "") === norm ||
      p.name.toLowerCase().replace(/[^a-z0-9]/g, "") === norm,
  );
  return hit ? hit.id : "qwen3-8b";
}

export function fmtGiB(bytes: number): string {
  return `${(bytes / GIB).toFixed(2)} GiB`;
}

export function fmtGiBRange(lowBytes: number, highBytes: number): string {
  if (Math.abs(highBytes - lowBytes) < 1024 * 1024) return fmtGiB(lowBytes);
  return `[${(lowBytes / GIB).toFixed(2)}, ${(highBytes / GIB).toFixed(2)}] GiB`;
}

export const EVIDENCE_META: Record<CalcEvidenceLevel, { tag: string; color: string; bg: string }> = {
  C: { tag: "[C] 源码实证", color: "var(--color-kv-ink)", bg: "var(--color-kv-soft)" },
  D: { tag: "[D] 公式推导", color: "var(--color-token-ink)", bg: "var(--color-token-soft)" },
  I: { tag: "[I] 工程区间", color: "var(--color-weight-ink)", bg: "var(--color-weight-soft)" },
};

export const RECON_STATUS_META: Record<
  ReconciliationItemStatus,
  { label: string; color: string; bg: string; border: string }
> = {
  "within-interval": {
    label: "区间内吻合",
    color: "var(--color-token-ink)",
    bg: "var(--color-token-soft)",
    border: "color-mix(in srgb, var(--color-token) 40%, var(--color-line))",
  },
  "above-interval": {
    label: "高于预测上界",
    color: "var(--color-weight-ink)",
    bg: "var(--color-weight-soft)",
    border: "color-mix(in srgb, var(--color-weight) 45%, var(--color-line))",
  },
  "below-interval": {
    label: "低于预测下界",
    color: "var(--color-kv-ink)",
    bg: "var(--color-kv-soft)",
    border: "color-mix(in srgb, var(--color-kv) 40%, var(--color-line))",
  },
  "oom-risk": {
    label: "OOM 风险",
    color: "var(--color-danger-ink)",
    bg: "var(--color-danger-soft)",
    border: "color-mix(in srgb, var(--color-danger) 48%, var(--color-line))",
  },
  missing: {
    label: "日志未提供",
    color: "var(--color-ink-muted)",
    bg: "var(--color-surface-sunken)",
    border: "var(--color-line)",
  },
};

export function SourceRefList({ sources }: { sources: readonly string[] }) {
  if (sources.length === 0) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
      {sources.map((src) => {
        if (src.startsWith("wiki:")) {
          const id = src.slice(5);
          return <ToolDeepLinkChip key={src} link={resolveSafeDeepLink(id)} />;
        }
        const repoRef = parseRepoRef(src);
        const href = repoRef ? sourceUrl(repoRef) : src.startsWith("http") ? src : null;
        if (href) {
          return (
            <a
              key={src}
              href={href}
              target="_blank"
              rel="noreferrer"
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 12,
                color: "var(--color-kv)",
                background: "var(--color-surface)",
                border: "1px solid var(--color-line)",
                borderRadius: 4,
                padding: "2px 7px",
                textDecoration: "none",
              }}
            >
              {src} ↗
            </a>
          );
        }
        return (
          <code
            key={src}
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              color: "var(--color-ink-muted)",
              background: "var(--color-surface-sunken)",
              borderRadius: 6,
              padding: "2px 6px",
            }}
          >
            {src}
          </code>
        );
      })}
    </div>
  );
}

export function CacheArchitecture({ plan }: { plan: DeployPlanReport }) {
  const {
    wave4Arch: arch,
    inputSummary: s,
    fourQuestions: { q2Capacity: cap },
  } = plan;
  if (!arch.activeFeatures.length) return null;
  const { mla, csa2, kda, engram } = arch;
  const linear = plan.spec.layers.some((l) => l.attention.linearVariant === "gdn") ? "GDN" : "KDA";
  const wikiIds = [
    mla && "mla",
    csa2 && "sparse-attention",
    kda && "linear-attention",
    engram && "engram-conditional-memory",
    "kv-cache-spec",
  ].filter((id): id is string => !!id);
  return (
    <section className="wt-cache-architecture" data-testid="wave4-arch-active">
      <strong>
        缓存与常驻状态 · {arch.activeFeatures.map((x) => (x === "KDA" ? linear : x)).join(" / ")}
      </strong>
      {mla && (
        <p>
          <b>MLA</b>　潜向量 {mla.kvLoraRank} + {mla.qkRopeHeadDim} 维，每个 token 占{" "}
          <code>{mla.latentBytesPerTokenPerLayer} B/tok/层</code>，约为等效 MHA 的 1/
          {mla.compressionRatio.toFixed(1)}。
          {mla.replicatedAcrossTp && `TP ${s.tpSize} 内各 Rank 都需保留完整向量。`}
          {mla.dcpSize > 1 && `DCP ${mla.dcpSize} 沿序列维分摊。`}
        </p>
      )}
      {csa2 && (
        <p>
          <b>稀疏索引</b>　
          {plan.indexerLayout && plan.indexerLayout.basis !== "unsupported" ? (
            <>
              全模型含 {plan.indexerLayout.owners} 层独立索引，其中 INT8 {plan.indexerLayout.int8} 层。每个
              token 另存 {plan.indexerLayout.bytesPerToken.toLocaleString("en-US")} B。
            </>
          ) : (
            <>单个索引层每 token 另存 {csa2.indexerBytesPerTokenPerLayer} B。</>
          )}
          按 top-{csa2.indexTopk} 选取，当前 Decode 步估计读取 {csa2.effectiveDecodeContextLen}{" "}
          个位置的主缓存。
        </p>
      )}
      {kda && (
        <p>
          <b>{linear}</b>　共 {kda.linearLayerCount} 层线性注意力和 {kda.fullAttnLayerCount} 层全注意力。单
          Rank 的递推与短卷积状态约占{" "}
          <code>{(kda.perSeqFixedLinearStateBytes / MIB).toFixed(2)} MiB/seq</code>。
          {cap.linearStatePooledInBlocks
            ? "状态与分页缓存共用块池，不再单独预扣。"
            : `按 ${s.maxNumSeqs} 条序列预留 ${fmtGiB(kda.totalFixedLinearStateBytes)}。`}
          分页 KV 约占 {fmtBytes(kda.perTokenPagedKvBytes)}/tok。
        </p>
      )}
      {engram && (
        <p>
          <b>Engram</b>　{engram.layerCount} 层条件记忆，ETP {engram.etpSize}。
          {plan.fourQuestions.q1Fit.blockers.some(
            (b) => b.id === "calc-engram-dp-shared-requires-cpu-offload",
          ) ? (
            <strong role="alert">配置校验冲突，启用共享内存需要同时启用 CPU 卸载。</strong>
          ) : engram.cpuOffload ? (
            `权重卸载到主机，${engram.dpSharedMemory ? "节点内共享" : "每进程独立"}，每节点约需 ${fmtGiB(engram.hostDramBytesPerNode)} DRAM。`
          ) : (
            `每 Rank 常驻 ${fmtGiB(engram.npuWeightBytesPerRank)} HBM。`
          )}
          {plan.spec.engram?.numEmbeddings && (
            <>
              完整表有 {fmtCount(engramParameters(plan.spec.engram))} 项。按配置每项{" "}
              {plan.spec.engram.dtypeBytes} 字节计，具体权重中的表精度需单独核对。若为 8 位表，单份原始数据约{" "}
              {fmtGiB(engramParameters(plan.spec.engram))}，还需计入缩放参数。
            </>
          )}
        </p>
      )}
      <div>
        {wikiIds.map((id) => (
          <ToolDeepLinkChip key={id} link={resolveSafeDeepLink(id)} />
        ))}
      </div>
    </section>
  );
}

export function HbmStackedBar({ plan, compact = false }: { plan: DeployPlanReport; compact?: boolean }) {
  const total = Math.max(1, plan.totalHbmBytes);
  const wBytes = plan.stages[2].pointEstimateBytes;
  const actBytes = plan.stages[3].pointEstimateBytes;
  const nonTorchBytes = plan.stages[4].pointEstimateBytes;
  const kvBytes = plan.stages[5].pointEstimateBytes;
  const aclBytes = plan.stages[6].pointEstimateBytes;
  const uPct = Math.min(100, (plan.requestedBytes / total) * 100);
  const segs = [
    { id: "w", label: "权重", bytes: wBytes, color: "var(--color-weight)" },
    { id: "act", label: "试跑激活峰值", bytes: actBytes, color: "var(--color-accent)" },
    { id: "nt", label: "非 Torch / HCCL", bytes: nonTorchBytes, color: "var(--color-comm)" },
    { id: "kv", label: "可用 KV 池", bytes: kvBytes, color: "var(--color-kv)" },
  ];
  const usedInBudget = wBytes + actBytes + nonTorchBytes + kvBytes;
  const overflow = usedInBudget > plan.requestedBytes;
  const headOverflow = aclBytes > plan.unbudgetedHeadroomBytes;

  return (
    <div
      className="wt-calc-hbm-bar"
      style={{
        padding: compact ? "10px 12px" : "14px 16px",
        borderRadius: "var(--radius-card)",
        border: "1px solid var(--color-line)",
        background: "var(--color-surface-elevated)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          gap: 6,
          fontSize: 13.5,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <strong>
          单卡 HBM {plan.card.hbmGiB} GiB 账目拆解（u = {plan.inputSummary.gpuMemoryUtilization.toFixed(2)} →
          预算 {fmtGiB(plan.requestedBytes)} ｜ 预算外 1−u 余量 {fmtGiB(plan.unbudgetedHeadroomBytes)}）
        </strong>
        <span
          style={{
            color: overflow || headOverflow ? "var(--color-danger)" : "var(--color-token)",
            fontWeight: 600,
          }}
        >
          {overflow ? "预算内超额（OOM）" : headOverflow ? "录图穿透 1−u 余量" : "7 级账目闭环"}
        </span>
      </div>
      <div
        style={{
          position: "relative",
          display: "flex",
          height: compact ? 22 : 28,
          borderRadius: 8,
          overflow: "hidden",
          background: "var(--color-surface-sunken)",
          border: "1px solid var(--color-line)",
        }}
      >
        {segs.map((s) => {
          const pct = Math.min(100, Math.max(0, (s.bytes / total) * 100));
          if (pct <= 0.2) return null;
          return (
            <div
              key={s.id}
              title={`${s.label}: ${fmtGiB(s.bytes)}`}
              style={{
                width: `${pct}%`,
                background: s.color,
                transition: "width 180ms ease",
              }}
            />
          );
        })}
        <div
          title={`Stage 7 ACLGraph + 150 MiB 裕度: ${fmtGiB(aclBytes)}（由 1−u 余量支付）`}
          style={{
            position: "absolute",
            left: `${uPct}%`,
            top: 0,
            bottom: 0,
            width: `${Math.min(100 - uPct, (aclBytes / total) * 100)}%`,
            background: headOverflow
              ? "var(--color-danger)"
              : "repeating-linear-gradient(45deg, var(--color-token), var(--color-token) 4px, var(--color-token-soft) 4px, var(--color-token-soft) 8px)",
          }}
        />
        <div
          title={`requested_memory = M_total × u (${fmtGiB(plan.requestedBytes)})`}
          style={{
            position: "absolute",
            left: `${uPct}%`,
            top: 0,
            bottom: 0,
            width: 2,
            background: "var(--color-ink)",
          }}
        />
      </div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "6px 14px",
          fontSize: 13.5,
          color: "var(--color-ink-muted)",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {segs.map((s) => (
          <span key={s.id} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span
              style={{ width: 10, height: 10, borderRadius: 3, background: s.color, display: "inline-block" }}
            />
            <span>
              {s.label} <strong style={{ color: "var(--color-ink)" }}>{fmtGiB(s.bytes)}</strong>
            </span>
          </span>
        ))}
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: 3,
              background: headOverflow ? "var(--color-danger)" : "var(--color-token)",
              display: "inline-block",
            }}
          />
          <span>
            Stage 7 录图+150M <strong style={{ color: "var(--color-ink)" }}>{fmtGiB(aclBytes)}</strong> / 1−u{" "}
            {fmtGiB(plan.unbudgetedHeadroomBytes)}
          </span>
        </span>
      </div>
    </div>
  );
}

export function RooflineSvgChart({
  roofline,
  compact = false,
}: {
  roofline: RooflineAnalysis;
  compact?: boolean;
}) {
  const width = compact ? 540 : 680;
  const height = compact ? 235 : 275;
  const padL = 62;
  const padR = 24;
  const padT = 26;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const hasSplitRoof = Math.abs(roofline.prefillPeakComputeTflops - roofline.decodePeakComputeTflops) > 1e-6;
  const minX = 1;
  const maxX = Math.max(
    1024,
    Math.ceil(
      Math.max(
        roofline.prefillIntensityFlopsPerByte,
        roofline.prefillRidgePointFlopsPerByte,
        roofline.decodeRidgePointFlopsPerByte,
      ) * 2.2,
    ),
  );
  const minY = 1;
  const maxY = Math.max(roofline.maxPeakComputeTflops * 1.45, 64);
  const logX = (v: number) =>
    padL +
    ((Math.log10(Math.max(minX, v)) - Math.log10(minX)) / (Math.log10(maxX) - Math.log10(minX))) * plotW;
  const logY = (v: number) =>
    padT +
    plotH -
    ((Math.log10(Math.max(minY, v)) - Math.log10(minY)) / (Math.log10(maxY) - Math.log10(minY))) * plotH;

  const decodeSlopeMinY = Math.min(
    roofline.decodePeakComputeTflops,
    (minX * roofline.hbmBandwidthGBs) / 1000,
  );
  const ridgeX = logX(roofline.decodeRidgePointFlopsPerByte);
  const ridgeY = logY(roofline.decodePeakComputeTflops);
  const roofPath = `M ${logX(minX)} ${logY(decodeSlopeMinY)} L ${ridgeX} ${ridgeY} L ${logX(maxX)} ${ridgeY}`;

  const prefillSlopeMinY = Math.min(
    roofline.prefillPeakComputeTflops,
    (minX * roofline.hbmBandwidthGBs) / 1000,
  );
  const prefillRidgeX = logX(roofline.prefillRidgePointFlopsPerByte);
  const prefillRidgeY = logY(roofline.prefillPeakComputeTflops);
  const prefillRoofPath = `M ${logX(minX)} ${logY(prefillSlopeMinY)} L ${prefillRidgeX} ${prefillRidgeY} L ${logX(maxX)} ${prefillRidgeY}`;

  const ridgeLabelOnLeft = Math.min(ridgeX, prefillRidgeX) > padL + 165;
  const ridgeLabelX = ridgeLabelOnLeft ? ridgeX - 6 : ridgeX + 6;
  const ridgeLabelAnchor = ridgeLabelOnLeft ? "end" : "start";
  const ridgeLabelY = padT + plotH - 10;
  const prefillRidgeLabelX = ridgeLabelOnLeft ? prefillRidgeX - 6 : prefillRidgeX + 6;
  const prefillRidgeLabelY = padT + plotH - 28;
  const prefillPeakHigher = roofline.prefillPeakComputeTflops > roofline.decodePeakComputeTflops;
  const prefillPeakLabelY = prefillPeakHigher
    ? Math.max(16, prefillRidgeY - 8)
    : Math.min(padT + plotH - 42, prefillRidgeY + 15);
  const decodePeakLabelY = hasSplitRoof
    ? prefillPeakHigher
      ? Math.min(padT + plotH - 42, ridgeY + 15)
      : Math.max(16, ridgeY - 8)
    : Math.max(14, ridgeY - 11);
  const shortDecodePrecision =
    roofline.computePrecisionLabel.split("（")[0] ?? roofline.computePrecisionLabel;

  const points = [
    {
      id: "kv",
      label: `Decode KV (${roofline.decodeKvAttnIntensityFlopsPerByte.toFixed(1)})`,
      xVal: roofline.decodeKvAttnIntensityFlopsPerByte,
      yVal: roofline.decodeKvAttnAchievedTflops,
      color: "var(--color-kv)",
      dy: -12,
    },
    {
      id: "dec",
      label: `Decode GEMM (${roofline.decodeLinearIntensityFlopsPerByte.toFixed(1)})`,
      xVal: roofline.decodeLinearIntensityFlopsPerByte,
      yVal: roofline.decodeLinearAchievedTflops,
      color: "var(--color-weight)",
      dy: 20,
    },
    {
      id: "pre",
      label: `Prefill (${roofline.prefillIntensityFlopsPerByte.toFixed(0)})`,
      xVal: roofline.prefillIntensityFlopsPerByte,
      yVal: roofline.prefillAchievedTflops,
      color: "var(--color-token)",
      dy: -11,
    },
  ];
  const xTicks = [1, 4, 16, 64, 256, 1024].filter((t) => t <= maxX);

  return (
    <div className="wt-calc-roofline-chart" style={{ width: "100%", overflowX: "auto" }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        role="img"
        aria-label={
          hasSplitRoof
            ? `Roofline 对照图：Prefill 脊点 ${roofline.prefillRidgePointFlopsPerByte.toFixed(1)} FLOP/B，Decode 脊点 ${roofline.decodeRidgePointFlopsPerByte.toFixed(1)} FLOP/B`
            : `Roofline 对照图：脊点 ${roofline.ridgePointFlopsPerByte.toFixed(1)} FLOP/B`
        }
        style={{
          display: "block",
          maxWidth: width,
          height: "auto",
          background: "transparent",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {xTicks.map((t) => (
          <g key={t}>
            <line
              x1={logX(t)}
              x2={logX(t)}
              y1={padT}
              y2={padT + plotH}
              stroke="var(--color-line)"
              strokeDasharray="3 4"
            />
            <text
              x={logX(t)}
              y={padT + plotH + 18}
              textAnchor="middle"
              fontSize="13.5"
              fill="var(--color-ink-muted)"
              fontFamily="var(--font-mono)"
            >
              {t}
            </text>
          </g>
        ))}
        <line
          x1={padL}
          x2={padL + plotW}
          y1={padT + plotH}
          y2={padT + plotH}
          stroke="var(--color-ink-muted)"
        />
        <line x1={padL} x2={padL} y1={padT} y2={padT + plotH} stroke="var(--color-ink-muted)" />
        <line
          x1={ridgeX}
          x2={ridgeX}
          y1={padT}
          y2={padT + plotH}
          stroke="var(--color-danger)"
          strokeDasharray="5 4"
          strokeWidth="1.5"
        />
        {hasSplitRoof && (
          <>
            <line
              x1={prefillRidgeX}
              x2={prefillRidgeX}
              y1={padT}
              y2={padT + plotH}
              stroke="var(--color-token)"
              strokeDasharray="4 4"
              strokeWidth="1.3"
              strokeOpacity="0.75"
            />
            <path
              d={prefillRoofPath}
              data-testid="roofline-prefill-ceiling"
              fill="none"
              stroke="var(--color-token)"
              strokeWidth="2.2"
              strokeDasharray="6 4"
            />
          </>
        )}
        <path d={roofPath} fill="none" stroke="var(--color-ink)" strokeWidth="2.4" />
        {hasSplitRoof && (
          <text
            x={prefillRidgeLabelX}
            y={prefillRidgeLabelY}
            textAnchor={ridgeLabelAnchor}
            fontSize="12.5"
            fontWeight="700"
            fill="var(--color-token)"
            paintOrder="stroke"
            stroke="var(--color-surface-elevated)"
            strokeWidth={3.5}
            strokeLinejoin="round"
          >
            Prefill 脊点 {roofline.prefillRidgePointFlopsPerByte.toFixed(1)} FLOP/B
          </text>
        )}
        <text
          x={ridgeLabelX}
          y={ridgeLabelY}
          textAnchor={ridgeLabelAnchor}
          fontSize={hasSplitRoof ? "12.5" : "13.5"}
          fontWeight="700"
          fill="var(--color-danger)"
          paintOrder="stroke"
          stroke="var(--color-surface-elevated)"
          strokeWidth={3.5}
          strokeLinejoin="round"
        >
          {hasSplitRoof
            ? `Decode 脊点 ${roofline.decodeRidgePointFlopsPerByte.toFixed(1)} FLOP/B`
            : `脊点 ${roofline.ridgePointFlopsPerByte.toFixed(1)} FLOP/B`}
        </text>
        {hasSplitRoof && (
          <text
            x={padL + 6}
            y={prefillPeakLabelY}
            fontSize="12.5"
            fill="var(--color-token)"
            fontWeight="700"
            paintOrder="stroke"
            stroke="var(--color-surface-elevated)"
            strokeWidth={3.5}
            strokeLinejoin="round"
          >
            Prefill 峰值 {roofline.prefillPeakComputeTflops}{" "}
            {roofline.prefillPrecisionLabel.includes("INT") ? "TOPS" : "TFLOP/s"} (
            {roofline.prefillPrecisionLabel})
          </text>
        )}
        <text
          x={padL + 6}
          y={decodePeakLabelY}
          fontSize={hasSplitRoof ? "12.5" : "13.5"}
          fill="var(--color-ink)"
          fontWeight="600"
          paintOrder="stroke"
          stroke="var(--color-surface-elevated)"
          strokeWidth={3.5}
          strokeLinejoin="round"
        >
          {hasSplitRoof
            ? `Decode 峰值 ${roofline.decodePeakComputeTflops} ${shortDecodePrecision.includes("INT") ? "TOPS" : "TFLOP/s"} (${shortDecodePrecision})`
            : `峰值 ${roofline.peakComputeTflops} ${roofline.computePrecisionLabel.includes("INT") ? "TOPS" : "TFLOP/s"} (${roofline.computePrecisionLabel})`}
        </text>
        {points.map((pt) => {
          const cx = logX(pt.xVal);
          const cy = logY(pt.yVal);
          const anchor = cx > width - 155 ? "end" : "start";
          const dx = anchor === "end" ? -10 : 10;
          const labelY =
            pt.id === "pre" ? Math.max(16, cy - 11) : Math.min(padT + plotH - 6, Math.max(14, cy + pt.dy));
          return (
            <g key={pt.id}>
              <circle
                cx={cx}
                cy={cy}
                r="6.5"
                data-point-id={pt.id}
                data-achieved-tflops={pt.yVal.toFixed(1)}
                fill={pt.color}
                stroke="var(--color-surface-elevated)"
                strokeWidth="2"
              />
              <text
                x={cx + dx}
                y={labelY}
                textAnchor={anchor}
                fontSize="13.5"
                fontWeight="700"
                fill={pt.color}
                paintOrder="stroke"
                stroke="var(--color-surface-elevated)"
                strokeWidth={3.5}
                strokeLinejoin="round"
              >
                {pt.label}
              </text>
            </g>
          );
        })}
        <text
          x={padL + plotW / 2}
          y={height - 6}
          textAnchor="middle"
          fontSize="13.5"
          fill="var(--color-ink-muted)"
        >
          算术强度（FLOP / Byte，对数轴）
        </text>
        <text
          x={16}
          y={padT + plotH / 2}
          textAnchor="middle"
          fontSize="13.5"
          fill="var(--color-ink-muted)"
          transform={`rotate(-90 16 ${padT + plotH / 2})`}
        >
          {roofline.prefillPrecisionLabel.includes("INT") || roofline.computePrecisionLabel.includes("INT")
            ? hasSplitRoof
              ? "TFLOP/s · TOPS"
              : "TOPS"
            : "TFLOP/s"}
        </text>
      </svg>
    </div>
  );
}

export function MetricTile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "accent" | "token" | "weight" | "kv" | "danger";
}) {
  const accentColor =
    tone === "danger"
      ? "var(--color-danger)"
      : tone === "token"
        ? "var(--color-token)"
        : tone === "weight"
          ? "var(--color-weight)"
          : tone === "kv"
            ? "var(--color-kv)"
            : tone === "accent"
              ? "var(--color-accent)"
              : "var(--color-ink)";
  return (
    <div
      style={{
        padding: "11px 13px",
        borderRadius: "var(--radius-field)",
        border: "1px solid var(--color-line)",
        background: "var(--color-surface-elevated)",
        display: "flex",
        flexDirection: "column",
        gap: 3,
      }}
    >
      <span style={{ fontSize: 13.5, color: "var(--color-ink-muted)" }}>{label}</span>
      <strong
        style={{
          fontSize: 18,
          lineHeight: 1.3,
          color: accentColor,
          fontFamily: "var(--font-mono)",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {value}
      </strong>
      {sub && (
        <span style={{ fontSize: 13, color: "var(--color-ink-muted)", fontVariantNumeric: "tabular-nums" }}>
          {sub}
        </span>
      )}
    </div>
  );
}

export function QuickScreenBody({ plan }: { plan: DeployPlanReport }) {
  const params = useMemo(() => analyzeParams(plan.spec), [plan.spec]);
  const { q1Fit, q2Capacity } = plan.fourQuestions;
  const gridStyle: CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
    gap: 10,
  };

  return (
    <div className="wt-calc-quick" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={gridStyle}>
        <MetricTile
          label="总参数 / 激活参数"
          value={`${fmtCount(params.total)} / ${fmtCount(params.active)}`}
          sub={plan.isMoe ? "MoE 稀疏激活架构" : "稠密架构（全参激活）"}
          tone="token"
        />
        <MetricTile
          label="单卡常驻权重（Stage 3）"
          value={fmtGiB(plan.stages[2].pointEstimateBytes)}
          sub={`区间 ${fmtGiBRange(plan.stages[2].lowBytes, plan.stages[2].highBytes)} · ${plan.inputSummary.effectiveWeightPrecision}`}
          tone="weight"
        />
        <MetricTile
          label={`单 token / 每 ${q2Capacity.effectiveBlockSize}-tok 块 KV`}
          value={`${fmtBytes(q2Capacity.kvBytesPerTokenPerRank)} / ${fmtBytes(q2Capacity.kvBytesPerBlock)}`}
          sub={`可用 KV 池 ${fmtGiBRange(q2Capacity.kvPoolLowBytes, q2Capacity.kvPoolHighBytes)}`}
          tone="kv"
        />
        <MetricTile
          label={`建议最少卡数（${formatHumanPrecisionLabel(plan.inputSummary.weightPrecision)}）`}
          value={`${q2Capacity.minCardsRecommended ?? "—"} 逻辑卡`}
          sub={`约 ${q2Capacity.minPhysicalCardsRecommended ?? "—"} 张物理卡（当前 ${q2Capacity.currentTotalCards} 逻辑卡）`}
          tone={
            q2Capacity.oomStatus === "fits"
              ? "token"
              : q2Capacity.oomStatus === "tight_budget_oom_risk"
                ? "weight"
                : "danger"
          }
        />
      </div>
      <HbmStackedBar plan={plan} compact />
      {(q1Fit.blockers.length > 0 || q1Fit.silentRewrites.length > 0) && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            padding: "11px 14px",
            borderRadius: "var(--radius-field)",
            border: `1px solid ${q1Fit.blockers.length > 0 ? "var(--color-danger)" : "var(--color-weight)"}`,
            background:
              q1Fit.blockers.length > 0
                ? "color-mix(in srgb, var(--color-danger) 8%, var(--color-surface-elevated))"
                : "var(--color-weight-soft)",
          }}
        >
          {q1Fit.blockers.map((b) => (
            <div key={b.id} style={{ fontSize: 13.5, color: "var(--color-danger)" }}>
              <strong>[阻塞] {b.title}：</strong>
              {b.message}
              {b.remediation ? `（建议：${b.remediation}）` : ""}
            </div>
          ))}
          {q1Fit.silentRewrites.map((rw) => (
            <div key={rw.id} style={{ fontSize: 13.5, color: "var(--color-warning)" }}>
              <strong>[静默改写] {rw.title}：</strong>
              {rw.fromValue} → {rw.toValue}。{rw.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MinimalRooflineBody({ plan }: { plan: DeployPlanReport }) {
  const { roofline } = plan;
  const { q2Capacity, q3Roofline } = plan.fourQuestions;
  const hasSplitRoof = Math.abs(roofline.prefillPeakComputeTflops - roofline.decodePeakComputeTflops) > 1e-6;
  const shortDecodePrecision =
    roofline.computePrecisionLabel.split("（")[0] ?? roofline.computePrecisionLabel;
  const moeNote =
    roofline.moeRouterDilutedRows !== null && roofline.localExpertsPerRank !== null
      ? `MoE 路由稀释：M_eff = (B × topK) / 本卡专家(${roofline.localExpertsPerRank}) = ${roofline.moeRouterDilutedRows.toFixed(2)}`
      : `稠密层有效行数 M_eff = B = ${roofline.decodeLinearMEff.toFixed(0)}`;

  return (
    <div className="wt-calc-minimal" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
          gap: 10,
        }}
      >
        <MetricTile
          label={hasSplitRoof ? "分阶段脊点（Prefill / Decode）" : "硬件脊点（算力 / 带宽）"}
          value={
            hasSplitRoof
              ? `${roofline.prefillRidgePointFlopsPerByte.toFixed(1)} / ${roofline.decodeRidgePointFlopsPerByte.toFixed(1)} FLOP/B`
              : `${roofline.ridgePointFlopsPerByte.toFixed(1)} FLOP/B`
          }
          sub={
            hasSplitRoof
              ? `Prefill ${roofline.prefillPeakComputeTflops} (${roofline.prefillPrecisionLabel}) · Decode ${roofline.decodePeakComputeTflops} (${shortDecodePrecision})`
              : `${roofline.peakComputeTflops} ${roofline.computePrecisionLabel} ÷ ${roofline.hbmBandwidthGBs} GB/s`
          }
          tone="danger"
        />
        <MetricTile
          label={`Prefill（${roofline.prefillTokens} tok）`}
          value={`${roofline.prefillIntensityFlopsPerByte.toFixed(1)} FLOP/B`}
          sub={
            roofline.prefillRegime === "compute-bound" ? "算力墙（Compute-bound）" : "带宽墙（Memory-bound）"
          }
          tone="token"
        />
        <MetricTile
          label={`Decode GEMM（B=${roofline.decodeBatchSize}）`}
          value={`${roofline.decodeLinearIntensityFlopsPerByte.toFixed(1)} FLOP/B`}
          sub={moeNote}
          tone="weight"
        />
        <MetricTile
          label={roofline.attentionModeLabel}
          value={`${roofline.decodeKvAttnIntensityFlopsPerByte.toFixed(1)} FLOP/B`}
          sub={`单步 KV/态流量 ${fmtBytes(roofline.decodeKvTrafficBytesPerStep)}（有效 ctx=${roofline.effectiveDecodeContextLen}）`}
          tone="kv"
        />
      </div>
      <div className="wt-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <RooflineSvgChart roofline={roofline} compact />
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--color-ink-muted)" }}>{q3Roofline.summary}</p>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "6px 16px",
            paddingTop: 8,
            borderTop: "1px solid var(--color-line)",
            fontSize: 13.5,
          }}
        >
          <span>
            可用 KV 池：
            <strong>{fmtGiBRange(q2Capacity.kvPoolLowBytes, q2Capacity.kvPoolHighBytes)}</strong>
          </span>
          <span>
            可用块数：
            <strong>
              [{q2Capacity.usableBlocksRange[0]}, {q2Capacity.usableBlocksRange[1]}]
            </strong>
          </span>
          <span>
            满长并发（{plan.inputSummary.maxModelLen}）：
            <strong>
              [{q2Capacity.maxConcurrencyRange[0].toFixed(1)}x, {q2Capacity.maxConcurrencyRange[1].toFixed(1)}
              x]
            </strong>
          </span>
        </div>
      </div>
    </div>
  );
}
