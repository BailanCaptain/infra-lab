import { ArrowUpRight, ChevronLeft, ChevronRight, Cpu, Layers3 } from "lucide-react";
import { type CSSProperties, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmtBytes, fmtCount } from "../../sim/modelspec/analyze";
import type { Model } from "../../sim/modelspec/catalog";
import type { DeployPlanReport } from "../../sim/modelspec/deployCalculator";
import type { LayerGraph } from "../../sim/modelspec/graph";
import { overviewConvGrouping, routeSlotGrouping } from "./layerIdentity";
import {
  type ActiveLayerCrossSection,
  buildActiveLayerCrossSection,
  buildArchitectureSpine,
  buildRankShardingMap,
  buildWholeModelLedger,
} from "./modelBlueprint";

const HAS_CJK_RE = /[\u4e00-\u9fff]/;

function AttentionCrossSectionSvg({ cross, hatchId }: { cross: ActiveLayerCrossSection; hatchId: string }) {
  if (cross.attentionKind === "linear") {
    const convGroup = overviewConvGrouping(Math.max(1, cross.convKernel), 8);
    const totalSpan = Math.max(1, convGroup.semanticCount);
    const gapCount = Math.max(0, convGroup.groupCounts.length - 1);
    const availW = 86 - gapCount * 3;
    let curX = 103;
    const tapBars = convGroup.groupCounts.map((span, idx) => {
      const w =
        idx === convGroup.groupCounts.length - 1
          ? Math.max(4, 189 - curX)
          : Math.max(4, Math.round((availW * span) / totalSpan));
      const bar = { id: `tap-${curX}-${span}`, x: curX, w };
      curX += w + 3;
      return bar;
    });
    const hasConvGroupNote = Boolean(convGroup.groupLabel);
    return (
      <svg
        className="mx-bp-mech-svg"
        viewBox="0 0 372 78"
        role="img"
        aria-label={`${cross.attentionTitle} 固定递推状态与短卷积示意图`}
      >
        <rect x="6" y="12" width="72" height="54" rx="3" className="mx-svg-role-x" />
        <text x="42" y="35" textAnchor="middle" className="mx-svg-ink-x">
          输入 X
        </text>
        <text x="42" y="53" textAnchor="middle" className="mx-svg-sub">
          T×{cross.hiddenSize}
        </text>

        <line x1="78" y1="39" x2="94" y2="39" className="mx-svg-struct" />

        <g>
          <rect
            x="94"
            y={hasConvGroupNote ? "8" : "10"}
            width="104"
            height={hasConvGroupNote ? "62" : "58"}
            rx="3"
            className="mx-svg-role-pr"
          />
          <text x="146" y={hasConvGroupNote ? "25" : "29"} textAnchor="middle" className="mx-svg-ink">
            短卷积 ({cross.convKernel}阶)
          </text>
          {tapBars.map((bar) => (
            <rect
              key={bar.id}
              x={bar.x}
              y={hasConvGroupNote ? "32" : "39"}
              width={bar.w}
              height={hasConvGroupNote ? "13" : "18"}
              rx="2"
              className="mx-svg-role-kv"
            />
          ))}
          {convGroup.groupLabel && (
            <text x="146" y="61" textAnchor="middle" className="mx-svg-sub">
              {convGroup.groupLabel}
            </text>
          )}
        </g>

        <line x1="198" y1="39" x2="214" y2="39" className="mx-svg-struct" />

        <g>
          <rect x="214" y="8" width="152" height="62" rx="3" className="mx-svg-role-kv" />
          <text x="290" y="28" textAnchor="middle" className="mx-svg-ink-kv">
            递推态 S (O(1))
          </text>
          <text x="290" y="46" textAnchor="middle" className="mx-svg-mono">
            {cross.linearValueHeads}×{cross.linearValueDim}×{cross.linearKeyDim}
          </text>
          <text x="290" y="62" textAnchor="middle" className="mx-svg-sub">
            {fmtBytes(cross.stateBytesPerSeq)}/序列
          </text>
        </g>
      </svg>
    );
  }

  if (cross.attentionKind === "mla" || cross.attentionKind === "grouped_ced") {
    const latent = cross.kvLoraRank ?? 512;
    const rope = cross.qkRopeHeadDim;
    const hasDonor = cross.kvSharedSourceLayer !== null;
    const latentW = rope > 0 ? 80 : 122;
    const ropeW = rope > 0 ? 40 : 0;
    return (
      <svg
        className="mx-bp-mech-svg"
        viewBox="0 0 372 78"
        role="img"
        aria-label={`${cross.attentionTitle} 低秩潜向量与缓存压缩示意图`}
      >
        <rect x="6" y="10" width="72" height="58" rx="3" className="mx-svg-role-x" />
        <text x="42" y="34" textAnchor="middle" className="mx-svg-ink-x">
          隐状态 H
        </text>
        <text x="42" y="53" textAnchor="middle" className="mx-svg-mono">
          {cross.hiddenSize}
        </text>

        <path d="M78,18 L104,25 M78,60 L104,53" className="mx-svg-funnel" />

        {hasDonor ? (
          <g>
            <rect
              x="104"
              y="17"
              width="122"
              height="44"
              rx="3"
              fill={`url(#${hatchId})`}
              className="mx-svg-role-kv-dashed"
            />
            <text x="165" y="36" textAnchor="middle" className="mx-svg-ink-kv">
              复用 L{cross.kvSharedSourceLayer} KV
            </text>
            <text x="165" y="53" textAnchor="middle" className="mx-svg-sub">
              全局写入 0 B
            </text>
          </g>
        ) : (
          <g>
            <rect x="104" y="17" width={latentW} height="44" rx="3" className="mx-svg-role-kv" />
            <text x={104 + latentW / 2} y="36" textAnchor="middle" className="mx-svg-ink-kv">
              {cross.attentionKind === "grouped_ced" ? "共享 K/V" : "c_KV"}
            </text>
            <text x={104 + latentW / 2} y="53" textAnchor="middle" className="mx-svg-mono">
              {latent}
              {cross.kvCompressRatio > 1 ? ` (${cross.kvCompressRatio}:1)` : ""}
            </text>
            {rope > 0 && (
              <>
                <rect
                  x={104 + latentW + 2}
                  y="17"
                  width={ropeW}
                  height="44"
                  rx="3"
                  className="mx-svg-role-kv"
                />
                <text x={104 + latentW + 2 + ropeW / 2} y="36" textAnchor="middle" className="mx-svg-ink-kv">
                  RoPE
                </text>
                <text x={104 + latentW + 2 + ropeW / 2} y="53" textAnchor="middle" className="mx-svg-mono">
                  {rope}
                </text>
              </>
            )}
          </g>
        )}

        <line x1="228" y1="39" x2="244" y2="39" className="mx-svg-struct" />

        <g>
          <rect x="244" y="10" width="122" height="58" rx="3" className="mx-svg-role-y" />
          <text x="305" y="29" textAnchor="middle" className="mx-svg-ink-y">
            {cross.numQueryHeads} 查询头
          </text>
          <text x="305" y="46" textAnchor="middle" className="mx-svg-mono">
            {cross.sparseTopK ? `Top ≤${cross.sparseTopK}` : `${cross.numQueryHeads}×${cross.queryHeadDim}`}
          </text>
          <text x="305" y="61" textAnchor="middle" className="mx-svg-sub">
            {cross.reusedIndexSourceLayer !== null
              ? `复用 L${cross.reusedIndexSourceLayer} 索引`
              : cross.slidingWindow
                ? `滑窗 ${cross.slidingWindow}`
                : `${fmtBytes(cross.kvBytesPerToken)}/tok`}
          </text>
        </g>
      </svg>
    );
  }

  // Standard MHA / GQA / MQA head-grouping schematic (exact integer multiple qTicks = kvTicks * groupShown)
  const rawKv = Math.max(1, cross.numKvHeads);
  const exactGroup = Math.max(1, cross.gqaGroupSize);
  const maxQTicks = 24;
  let groupShown = exactGroup;
  let kvTicks = 1;
  let gqaCombDisclosure: string | null = null;
  if (exactGroup <= 12) {
    const maxKv = Math.max(1, Math.floor(maxQTicks / exactGroup));
    if (rawKv <= maxKv) {
      kvTicks = rawKv;
    } else {
      let bestDiv = 0;
      for (let d = maxKv; d >= 2; d--) {
        if (rawKv % d === 0) {
          bestDiv = d;
          break;
        }
      }
      kvTicks = bestDiv > 0 ? bestDiv : maxKv;
      gqaCombDisclosure =
        rawKv % kvTicks === 0
          ? `${kvTicks} 组示意 × ${rawKv / kvTicks} KV`
          : `示意 ${kvTicks}/${rawKv} 组 KV`;
    }
  } else {
    kvTicks = Math.min(rawKv, 2);
    groupShown = Math.max(4, Math.floor(maxQTicks / kvTicks));
    gqaCombDisclosure = `每 KV 共享 ${exactGroup} Q`;
  }
  const qTicks = kvTicks * groupShown;
  const qSlotW = 120 / qTicks;
  const kvSlotW = 120 / kvTicks;
  const qSlots = Array.from({ length: qTicks }, (_, idx) => ({
    id: `q-${idx}`,
    x: 46 + idx * qSlotW + 0.75,
  }));
  const kvSlots = Array.from({ length: kvTicks }, (_, idx) => ({
    id: `kv-${idx}`,
    x0: 46 + idx * kvSlotW + 2,
  }));
  return (
    <svg
      className="mx-bp-mech-svg"
      viewBox="0 0 372 78"
      role="img"
      aria-label={`${cross.attentionTitle} 查询头与 KV 头分组共享示意图`}
    >
      <g>
        <text x="6" y="24" className="mx-svg-ink-x">
          Q头
        </text>
        <text x="6" y="60" className="mx-svg-ink-kv">
          KV
        </text>
        {qSlots.map((slot) => (
          <rect
            key={slot.id}
            x={slot.x}
            y="10"
            width={Math.max(2.6, qSlotW - 1.5)}
            height="19"
            rx="1.5"
            className="mx-svg-role-x"
          />
        ))}
        {kvSlots.map((slot) => {
          const x0 = slot.x0;
          const w = Math.max(6, kvSlotW - 4);
          const cx = x0 + w / 2;
          return (
            <g key={slot.id}>
              <path d={`M${x0 + 2},30 L${cx},43 M${x0 + w - 2},30 L${cx},43`} className="mx-svg-struct" />
              <rect x={x0} y="45" width={w} height="20" rx="2" className="mx-svg-role-kv" />
            </g>
          );
        })}
      </g>

      <g>
        <rect x="174" y="10" width="192" height="58" rx="3" className="mx-svg-role-y" />
        <text x="270" y="29" textAnchor="middle" className="mx-svg-ink-y">
          {cross.numQueryHeads}Q : {cross.numKvHeads}KV ({cross.gqaGroupSize}:1)
        </text>
        <text x="270" y="46" textAnchor="middle" className="mx-svg-stat">
          头维 {cross.queryHeadDim} · {fmtBytes(cross.kvBytesPerToken)}/tok
        </text>
        <text x="270" y="61" textAnchor="middle" className="mx-svg-sub">
          {cross.sparseTopK ? `稀疏预算 ≤${cross.sparseTopK}` : (gqaCombDisclosure ?? "未分片 BF16 KV 基准")}
        </text>
      </g>
    </svg>
  );
}

function FfnCrossSectionSvg({ cross, hatchId }: { cross: ActiveLayerCrossSection; hatchId: string }) {
  if (cross.ffnKind === "dense") {
    const ratio = cross.hiddenSize > 0 ? (cross.denseIntermediate / cross.hiddenSize).toFixed(2) : "1.00";
    return (
      <svg
        className="mx-bp-mech-svg"
        viewBox="0 0 372 74"
        role="img"
        aria-label={`稠密前馈网络 ${cross.hiddenSize} 到 ${cross.denseIntermediate} 维度扩张示意图`}
      >
        <rect x="6" y="19" width="70" height="36" rx="3" className="mx-svg-role-x" />
        <text x="41" y="42" textAnchor="middle" className="mx-svg-mono">
          H={cross.hiddenSize}
        </text>

        <polygon points="80,19 102,7 102,67 80,55" className="mx-svg-funnel-fill" />

        <rect x="102" y="7" width="168" height="60" rx="3" className="mx-svg-role-w" />
        <text x="186" y="26" textAnchor="middle" className="mx-svg-ink-w">
          Gate·Up ({ratio}×)
        </text>
        <text x="186" y="43" textAnchor="middle" className="mx-svg-mono">
          2×[{cross.hiddenSize}×{cross.denseIntermediate}]
        </text>
        <text x="186" y="59" textAnchor="middle" className="mx-svg-sub">
          {cross.denseAct} · 100% 参与
        </text>

        <polygon points="270,7 292,19 292,55 270,67" className="mx-svg-funnel-fill" />

        <rect x="296" y="19" width="70" height="36" rx="3" className="mx-svg-role-y" />
        <text x="331" y="42" textAnchor="middle" className="mx-svg-mono">
          H={cross.hiddenSize}
        </text>
      </svg>
    );
  }

  const routedRatio = cross.moeNumExperts > 0 ? cross.moeTopK / cross.moeNumExperts : 0;
  const routeGroup = routeSlotGrouping(cross.moeTopK);
  const hasShared = cross.moeNumSharedExperts > 0;
  const trackW = hasShared ? 236 : 356;
  const activeW = Math.max(3, Math.min(trackW, trackW * routedRatio));
  return (
    <svg
      className="mx-bp-mech-svg"
      viewBox="0 0 372 78"
      role="img"
      aria-label={`混合专家 ${cross.moeNumExperts} 选 ${cross.moeTopK} 稀疏激活比例示意图`}
    >
      <text x="8" y="20" className="mx-svg-ink-w">
        {routeGroup.groupLabel
          ? `路由 ${cross.moeTopK}/${cross.moeNumExperts} (${routeGroup.groupLabel})`
          : `路由 ${cross.moeTopK}/${cross.moeNumExperts} 激活 (${(routedRatio * 100).toFixed(2)}%)`}
      </text>
      <rect
        x="8"
        y="27"
        width={trackW}
        height="20"
        rx="3"
        fill={`url(#${hatchId})`}
        className="mx-svg-role-w-idle"
      />
      <rect x="8" y="27" width={activeW} height="20" rx="2" className="mx-svg-role-w-active" />
      <text x="8" y="64" className="mx-svg-mono">
        [{cross.moeRoutedHidden}×{cross.moeIntermediate}]×3 = {fmtCount(cross.moePerExpertParams)}
      </text>

      {hasShared && (
        <g>
          <rect x="252" y="10" width="114" height="58" rx="3" className="mx-svg-role-w" />
          <text x="309" y="29" textAnchor="middle" className="mx-svg-ink-w">
            共享 ×{cross.moeNumSharedExperts}
          </text>
          <text x="309" y="46" textAnchor="middle" className="mx-svg-mono">
            {cross.hiddenSize}×{cross.moeSharedIntermediate}
          </text>
          <text x="309" y="61" textAnchor="middle" className="mx-svg-sub">
            {fmtCount(cross.moeSharedTotalParams)} 常驻
          </text>
        </g>
      )}
    </svg>
  );
}

function windowedLayers(indices: readonly number[], currentLayer: number, cap = 10): readonly number[] {
  if (indices.length <= cap) return indices;
  const pos = indices.indexOf(currentLayer);
  const centerIdx = pos >= 0 ? pos : 0;
  const half = Math.floor((cap - 2) / 2);
  let start = Math.max(1, centerIdx - half);
  const end = Math.min(indices.length - 2, start + (cap - 3));
  start = Math.max(1, end - (cap - 3));
  const picked = new Set<number>([indices[0]!, indices[indices.length - 1]!]);
  for (let i = start; i <= end; i++) {
    picked.add(indices[i]!);
  }
  return [...picked].sort((a, b) => a - b);
}

export function ModelOverviewBlueprint({
  m,
  plan,
  graph,
  layer,
  rank,
  expert,
  onPickLayer,
  onPickOp,
  onSelectRank,
  onOpenLayerView,
  onLocateHardware,
}: {
  m: Model;
  plan: DeployPlanReport;
  graph: LayerGraph;
  layer: number;
  rank: number;
  expert: number | null;
  onPickLayer: (n: number) => void;
  onPickOp: (stepIndex: number) => void;
  onSelectRank: (r: number) => void;
  onOpenLayerView: () => void;
  onLocateHardware: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const motifListRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(960);
  const [ledgerMode, setLedgerMode] = useState<"physical" | "logical">("physical");
  const pageScope = `${m.id}:${rank}:${expert ?? "none"}:${plan.fourQuestions.q2Capacity.currentTotalCards}`;
  const [pageState, setPageState] = useState<{ scope: string; page: number } | null>(null);
  const manualPage = pageState?.scope === pageScope ? pageState.page : null;
  const rawUid = useId().replace(/[^a-z0-9_-]/gi, "");
  const hatchId = `mx-hatch-${rawUid}`;

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) {
        setStageWidth(Math.floor(entry.contentRect.width));
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const maxRanksPerPage =
    stageWidth >= 960 ? 16 : stageWidth >= 820 ? 12 : stageWidth >= 680 ? 8 : stageWidth >= 500 ? 6 : 4;

  const ledger = useMemo(() => buildWholeModelLedger(m, plan, rank), [m, plan, rank]);
  const spine = useMemo(() => buildArchitectureSpine(m.spec), [m.spec]);
  const cross = useMemo(() => buildActiveLayerCrossSection(m, graph, layer), [m, graph, layer]);
  const sharding = useMemo(
    () => buildRankShardingMap(plan, layer, rank, expert, maxRanksPerPage, manualPage),
    [plan, layer, rank, expert, maxRanksPerPage, manualPage],
  );

  const activePct = (ledger.activeRatio * 100).toFixed(ledger.activeRatio >= 0.999 ? 0 : 2);
  const segments = ledgerMode === "physical" ? ledger.physicalSegments : ledger.logicalSegments;
  const activeMotifId =
    spine.motifs.find((g) => layer >= g.startLayer && layer <= g.endLayer)?.id ?? spine.motifs[0]?.id;

  useLayoutEffect(() => {
    void activeMotifId;
    const listEl = motifListRef.current;
    const activeCard = listEl?.querySelector<HTMLElement>(".mx-bp-motif-card[data-active]");
    if (listEl && activeCard && listEl.scrollHeight > listEl.clientHeight + 4) {
      const targetTop =
        activeCard.offsetTop - Math.max(0, (listEl.clientHeight - activeCard.offsetHeight) / 2);
      listEl.scrollTop = Math.max(0, targetTop);
    }
  }, [activeMotifId]);

  return (
    <div className="mx-bp-root" ref={hostRef} data-testid="mx-overview-blueprint">
      <svg className="mx-bp-defs" aria-hidden="true" width="0" height="0">
        <defs>
          <pattern
            id={hatchId}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="6" height="6" className="mx-svg-hatch-bg" />
            <line x1="0" y1="0" x2="0" y2="6" className="mx-svg-hatch-line" />
          </pattern>
        </defs>
      </svg>

      {/* Zone A: Quantitative Parameter, Activation Sparsity & HBM Footprint Ledger */}
      <section className="mx-bp-ledger" aria-label="全模型参数量与单卡显存分布">
        <div className="mx-bp-sparsity">
          <div className="mx-bp-kpi-pair">
            <div>
              <span className="mx-bp-kicker">主干参数量</span>
              <strong className="mx-bp-hero-num">{fmtCount(ledger.backboneParams)}</strong>
            </div>
            <div>
              <span className="mx-bp-kicker">每 token 激活</span>
              <strong className="mx-bp-hero-num mx-bp-hero-active">
                {fmtCount(ledger.activeParams)}
                <em>{activePct}%</em>
              </strong>
            </div>
          </div>
          <div className="mx-bp-active-bar" role="img" aria-label={`每 token 激活参数占比 ${activePct}%`}>
            <span
              className="mx-bp-active-fill"
              style={{ width: `${Math.max(2, Math.min(100, ledger.activeRatio * 100))}%` }}
            />
          </div>
          <div className="mx-bp-extra-tags">
            <span>{m.moe ? "稀疏 MoE 激活" : "稠密全参数参与"}</span>
            {ledger.draftLayerCount > 0 && ledger.draftKindLabel && (
              <span>
                + {ledger.draftLayerCount} 层 {ledger.draftKindLabel} 草稿 ({fmtCount(ledger.draftParams)})
              </span>
            )}
            {ledger.tableLabel && (
              <span>
                + {ledger.tableLabel} ({fmtCount(ledger.tableParams)})
              </span>
            )}
          </div>
        </div>

        <div className="mx-bp-anatomy">
          <div className="mx-bp-anatomy-head">
            <span className="mx-bp-kicker">
              {ledgerMode === "physical"
                ? `${ledger.physicalRankLabel} · ${fmtBytes(ledger.physicalTotalBytes)}`
                : `逻辑主干参数构成 · ${fmtCount(ledger.logicalTotalParams)}`}
            </span>
            <fieldset className="mx-bp-seg-switch" aria-label="权重构成口径切换">
              <button
                type="button"
                aria-pressed={ledgerMode === "physical"}
                onClick={() => setLedgerMode("physical")}
              >
                单卡权重
              </button>
              <button
                type="button"
                aria-pressed={ledgerMode === "logical"}
                onClick={() => setLedgerMode("logical")}
              >
                逻辑参数
              </button>
            </fieldset>
          </div>

          <ul className="mx-bp-stack-bar" aria-label="权重构成比例条">
            {segments.map((seg) => (
              <li
                key={seg.id}
                className="mx-bp-stack-seg"
                data-tone={seg.tone}
                style={{ flexGrow: Math.max(0.015, seg.share), flexBasis: 0 }}
                title={`${seg.label}: ${seg.formatted} (${(seg.share * 100).toFixed(1)}%)`}
              />
            ))}
          </ul>

          <div className="mx-bp-legend-row">
            <div className="mx-bp-seg-chips">
              {segments.slice(0, 4).map((seg) => (
                <span key={seg.id} className="mx-bp-seg-chip" data-tone={seg.tone}>
                  <i aria-hidden="true" />
                  {seg.shortLabel} <b>{seg.formatted}</b> ({(seg.share * 100).toFixed(1)}%)
                </span>
              ))}
            </div>
            <div className="mx-bp-kv-strip">
              <span>
                单卡分页 KV <b>{fmtBytes(ledger.rankKvBytesPerToken)}/tok</b>
              </span>
              {ledger.rankStateBytesPerSeq > 0 && (
                <span>
                  固定状态 <b>{fmtBytes(ledger.rankStateBytesPerSeq)}/序列</b>
                  {ledger.linearStatePooledInBlocks ? " (块池统一管理)" : ""}
                </span>
              )}
              {ledger.engramHostDramBytesPerNode > 0 && (
                <span>
                  Host 记忆表 <b>{fmtBytes(ledger.engramHostDramBytesPerNode)}/节点</b>
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Zone B: Heterogeneous Architecture Spine & Active Layer Quantitative Cross-Section */}
      <section className="mx-bp-arch" aria-label="异构主干层序与当前层剖面">
        <section className="mx-bp-spine" aria-label="模型主干层序谱系">
          <div className="mx-bp-spine-head">
            <span className="mx-bp-kicker">
              主干谱系 · {spine.numLayers} 物理层
              {spine.executionSteps !== spine.numLayers ? ` (${spine.executionSteps} 执行步)` : ""}
            </span>
          </div>

          <div className="mx-bp-terminal">
            <span className="mx-bp-term-role" data-role="input">
              X
            </span>
            <div>
              <strong>Token IDs → Embedding</strong>
              <code>
                [{spine.vocab.toLocaleString("en-US")} × {spine.hidden}]
              </code>
            </div>
          </div>

          <div className="mx-bp-motif-list" ref={motifListRef}>
            {spine.motifs.map((motif) => {
              const isSelectedMotif = motif.id === activeMotifId && layer < spine.numLayers;
              const visibleLayerChips = isSelectedMotif
                ? windowedLayers(motif.layerIndices, layer, 10)
                : motif.layerIndices.length <= 4
                  ? motif.layerIndices
                  : [];
              const targetOnClick = motif.layerIndices.includes(layer) ? layer : motif.startLayer;
              return (
                <div
                  key={motif.id}
                  className="mx-bp-motif-card"
                  data-active={isSelectedMotif || undefined}
                  data-phase={motif.schedulePhase ?? undefined}
                >
                  <button
                    type="button"
                    className="mx-bp-motif-main"
                    aria-pressed={isSelectedMotif}
                    onClick={() => onPickLayer(targetOnClick)}
                  >
                    <div className="mx-bp-motif-top">
                      <code className="mx-bp-motif-span">
                        {motif.startLayer === motif.endLayer
                          ? `L${String(motif.startLayer).padStart(2, "0")}`
                          : `L${String(motif.startLayer).padStart(2, "0")}–L${String(motif.endLayer).padStart(2, "0")}`}
                      </code>
                      <strong>{motif.title}</strong>
                    </div>
                    <div className="mx-bp-motif-units" aria-hidden="true">
                      {motif.patternUnits.map((u) => (
                        <span
                          key={u.sampleLayer}
                          className="mx-bp-unit-pill"
                          style={{ "--unit-hue": u.attnHue } as CSSProperties}
                        >
                          {u.attnName}
                        </span>
                      ))}
                    </div>
                    <small className="mx-bp-motif-sub">{motif.subtitle}</small>
                  </button>

                  {visibleLayerChips.length > 0 && (
                    <fieldset className="mx-bp-layer-chips" aria-label={`${motif.title} 快捷选层`}>
                      {visibleLayerChips.map((idx, pos) => {
                        const prev = pos > 0 ? visibleLayerChips[pos - 1]! : null;
                        const hasGap = prev !== null && idx - prev > 1;
                        return (
                          <span key={idx} className="mx-bp-chip-wrap">
                            {hasGap && <em className="mx-bp-chip-gap">…</em>}
                            <button
                              type="button"
                              className="mx-bp-layer-chip"
                              aria-label={`L${idx}`}
                              aria-pressed={idx === layer}
                              onClick={() => onPickLayer(idx)}
                            >
                              L{idx}
                            </button>
                          </span>
                        );
                      })}
                    </fieldset>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mx-bp-terminal">
            <span className="mx-bp-term-role" data-role="output">
              Y
            </span>
            <div>
              <strong>
                Final Norm → LM Head ({spine.tieWordEmbeddings ? "共享词表权重" : "独立输出权重"})
              </strong>
              <code>
                [{spine.hidden} × {spine.vocab.toLocaleString("en-US")}]
              </code>
            </div>
          </div>

          {spine.draft && (
            <section className="mx-bp-draft-branch" aria-label="投机草稿层分支">
              <span className="mx-bp-draft-kicker">
                投机分支 · {spine.draft.count} 层 {spine.draft.kindLabel}
              </span>
              <div className="mx-bp-layer-chips">
                {spine.draft.layerIndices.map((dIdx) => (
                  <button
                    key={dIdx}
                    type="button"
                    className="mx-bp-layer-chip mx-bp-draft-chip"
                    aria-label={`L${dIdx}`}
                    aria-pressed={dIdx === layer}
                    onClick={() => onPickLayer(dIdx)}
                  >
                    L{dIdx} · {spine.draft!.kindLabel}
                  </button>
                ))}
              </div>
            </section>
          )}
        </section>

        {/* Right 60%: Selected Layer Quantitative Cross-Section */}
        <section className="mx-bp-cross" aria-label="当前选中层量化剖面">
          <div className="mx-bp-cross-head">
            <div>
              <span className="mx-bp-kicker">
                当前剖面 · L{String(cross.layerIndex).padStart(2, "0")}
                {cross.draftTag ? ` (${cross.draftTag})` : ""}
                {cross.residualStreams > 1 ? ` · ${cross.residualStreams} 路残差` : ""}
              </span>
              <h3>
                {cross.attentionTitle} <span>+</span>{" "}
                {cross.ffnKind === "moe"
                  ? `MoE (${cross.moeNumExperts} 选 ${cross.moeTopK})`
                  : `Dense (${cross.denseIntermediate})`}
              </h3>
            </div>
            <div className="mx-bp-cross-meta">
              <span>
                本层 <b>{fmtCount(cross.totalParams)}</b> · 激活 <b>{fmtCount(cross.activeParams)}</b> (
                {(cross.activeRatio * 100).toFixed(cross.activeRatio >= 0.999 ? 0 : 2)}%)
              </span>
              <button type="button" className="mx-bp-open-layer" onClick={onOpenLayerView}>
                <Layers3 />
                单层张量解剖
              </button>
            </div>
          </div>

          <div className="mx-bp-subpanel">
            <div className="mx-bp-subhead">
              <em>Ⅰ</em>
              <strong>注意力与状态机制</strong>
              <span>{cross.attentionTitle}</span>
            </div>
            <AttentionCrossSectionSvg cross={cross} hatchId={hatchId} />
            <fieldset className="mx-bp-bank-strip" aria-label="注意力子层部件">
              {cross.attentionBanks.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className="mx-bp-bank-btn"
                  data-testid="mx-attn-bank"
                  data-role={b.role}
                  aria-label={`展开 ${b.opName}`}
                  onClick={() => onPickOp(b.opIndex)}
                >
                  <b>{b.shortLabel}</b>
                  <small data-cjk={HAS_CJK_RE.test(b.shapeLabel) || undefined}>{b.shapeLabel}</small>
                </button>
              ))}
            </fieldset>
          </div>

          <div className="mx-bp-subpanel">
            <div className="mx-bp-subhead">
              <em>Ⅱ</em>
              <strong>前馈与稀疏路由机制</strong>
              <span>{cross.ffnKind === "moe" ? "MoE 路由与专家" : "Dense 前馈"}</span>
            </div>
            <FfnCrossSectionSvg cross={cross} hatchId={hatchId} />
            <fieldset className="mx-bp-bank-strip" aria-label="前馈子层部件">
              {cross.ffnBanks.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className="mx-bp-bank-btn"
                  data-testid="mx-ffn-bank"
                  data-role={b.role}
                  aria-label={`展开 ${b.opName}`}
                  onClick={() => onPickOp(b.opIndex)}
                >
                  <b>{b.shortLabel}</b>
                  <small data-cjk={HAS_CJK_RE.test(b.shapeLabel) || undefined}>{b.shapeLabel}</small>
                </button>
              ))}
            </fieldset>
          </div>
        </section>
      </section>

      {/* Zone C: Interactive TP × EP × PP Physical Ascend Die / Rank Sharding Map */}
      <section className="mx-bp-sharding" aria-label="物理昇腾卡与并行切分拓扑">
        <div className="mx-bp-shard-head">
          <div className="mx-bp-shard-title">
            <Cpu aria-hidden="true" />
            <strong>{sharding.cardName}</strong>
            <code>
              TP {sharding.tpSize} · PP {sharding.ppSize} · DP {sharding.dpSize}
              {sharding.pcpSize > 1 ? ` · PCP ${sharding.pcpSize}` : ""}
              {sharding.dcpSize > 1 ? ` · DCP ${sharding.dcpSize}` : ""}
              {sharding.enableEp ? ` · EP ${sharding.epWorldSize}` : ""}
            </code>
            <span>
              共 {sharding.worldSize} Ranks / {sharding.physicalCards} 物理卡
              {sharding.nodes > 1 ? ` / ${sharding.nodes} 节点` : ""}
            </span>
          </div>

          <div className="mx-bp-shard-actions">
            {sharding.expertOwnerLocationLabel && (
              <output className="mx-bp-owner-callout" data-testid="mx-expert-owner-callout">
                {sharding.expertOwnerLocationLabel}
              </output>
            )}
            {sharding.totalPages > 1 && (
              <fieldset className="mx-bp-pager" aria-label="Rank 视图翻页">
                <button
                  type="button"
                  aria-label="上一组物理卡"
                  disabled={sharding.pageIndex <= 0}
                  onClick={() => setPageState({ scope: pageScope, page: sharding.pageIndex - 1 })}
                >
                  <ChevronLeft />
                </button>
                <span>
                  {sharding.pageIndex + 1} / {sharding.totalPages}
                </span>
                <button
                  type="button"
                  aria-label="下一组物理卡"
                  disabled={sharding.pageIndex >= sharding.totalPages - 1}
                  onClick={() => setPageState({ scope: pageScope, page: sharding.pageIndex + 1 })}
                >
                  <ChevronRight />
                </button>
              </fieldset>
            )}
            <button type="button" className="mx-bp-locate-btn" onClick={onLocateHardware}>
              硬件拓扑定位 <ArrowUpRight />
            </button>
          </div>
        </div>

        <div className="mx-bp-card-grid">
          {sharding.visibleCards.map((cardBox) => (
            <div key={cardBox.key} className="mx-bp-card-enclosure">
              <div className="mx-bp-card-cap">
                <span>
                  节点 {cardBox.node} · 卡 {cardBox.card}
                </span>
                {sharding.ppSize > 1 && <code>{cardBox.ppStagesLabel}</code>}
              </div>
              <div className="mx-bp-die-row">
                {cardBox.slots.map((slot) => (
                  <button
                    key={slot.rank}
                    type="button"
                    className="mx-bp-rank-slot"
                    data-testid={`mx-rank-slot-${slot.rank}`}
                    data-off-stage={!slot.onActiveLayerStage || undefined}
                    data-owner={slot.isExpertOwner || undefined}
                    aria-pressed={slot.isSelectedRank}
                    aria-label={`Rank ${slot.rank}，节点 ${slot.node} 卡 ${slot.card} ${slot.dieUnitLabel} ${slot.die}，${slot.qShardLabel}，${slot.kvShardLabel}，${slot.ffnShardLabel}`}
                    onClick={() => onSelectRank(slot.rank)}
                  >
                    <div className="mx-bp-slot-top">
                      <strong>R{slot.rank}</strong>
                      <span>
                        {sharding.diesPerPhysicalCard > 1
                          ? `${slot.dieUnitLabel} ${slot.die}`
                          : `TP${slot.tp}`}
                      </span>
                    </div>
                    <div className="mx-bp-slot-slices">
                      <code
                        data-cjk={HAS_CJK_RE.test(`${slot.qShardLabel} ${slot.kvShardLabel}`) || undefined}
                      >
                        {slot.qShardLabel} · {slot.kvShardLabel}
                      </code>
                      <b
                        className="mx-bp-slot-ffn"
                        data-cjk={HAS_CJK_RE.test(slot.ffnShardLabel) || undefined}
                      >
                        {slot.ffnShardLabel}
                      </b>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        {sharding.placementNote && <p className="mx-bp-shard-note">{sharding.placementNote}</p>}
      </section>
    </div>
  );
}
