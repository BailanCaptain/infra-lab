import { Play } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { fmtBytes, fmtCount } from "../../sim/modelspec/analyze";
import type { Model } from "../../sim/modelspec/catalog";
import type { DeployPlanReport } from "../../sim/modelspec/deployCalculator";
import type { LayerGraph } from "../../sim/modelspec/graph";
import type { ComputeRole } from "./layerIdentity";
import { buildLayerTensorBlueprint, type LayerOpBlueprint, type MatrixGlyphSpec } from "./modelBlueprint";

const HAS_CJK_RE = /[\u4e00-\u9fff]/;

const ROLE_GLYPH_TAG: Record<ComputeRole, ReactNode> = {
  input: "X",
  weight: "W",
  partial: (
    <span className="mx-sub-sym">
      P<sub>r</sub>
    </span>
  ),
  kv: "KV",
  comm: "Comm",
  output: "Y",
};

function MatrixGlyphSvg({
  mat,
  multiplicityBadge,
}: {
  mat: MatrixGlyphSpec;
  multiplicityBadge?: string | undefined;
}) {
  const w = Math.round(mat.widthPx);
  const h = Math.round(mat.heightPx);
  const svgW = w + 10;
  const svgH = h + 10;
  return (
    <div className="mx-ltb-mat-item">
      <div className="mx-ltb-mat-fig">
        <svg
          width={svgW}
          height={svgH}
          viewBox={`0 0 ${svgW} ${svgH}`}
          aria-hidden="true"
          className="mx-ltb-mat-svg"
        >
          {/* Top & left dimension axes encoding resident weight W (DESIGN.md §1.1) */}
          <line x1="5" y1="3" x2={5 + w} y2="3" className="mx-ltb-axis-line" />
          <line x1="3" y1="5" x2="3" y2={5 + h} className="mx-ltb-axis-line" />
          <rect
            x="5"
            y="5"
            width={w}
            height={h}
            rx="2"
            className="mx-ltb-mat-rect"
            data-dormant={!mat.active || undefined}
          />
          {w >= 26 && (
            <line
              x1={5 + Math.round(w / 2)}
              y1="6"
              x2={5 + Math.round(w / 2)}
              y2={4 + h}
              className="mx-ltb-mat-grid"
            />
          )}
          {h >= 24 && (
            <line
              x1="6"
              y1={5 + Math.round(h / 2)}
              x2={4 + w}
              y2={5 + Math.round(h / 2)}
              className="mx-ltb-mat-grid"
            />
          )}
        </svg>
        {multiplicityBadge && <em className="mx-ltb-mat-mult">{multiplicityBadge}</em>}
      </div>
      <div className="mx-ltb-mat-meta">
        <span>{mat.label}</span>
        <code>{mat.shapeText}</code>
      </div>
    </div>
  );
}

function OpRowCard({
  op,
  relState,
  isSelected,
  moeNumExperts,
  onSelect,
  onHover,
}: {
  op: LayerOpBlueprint;
  relState: "selected" | "input" | "output" | "idle";
  isSelected: boolean;
  moeNumExperts: number;
  onSelect: (idx: number) => void;
  onHover: (idx: number | null) => void;
}) {
  const pct =
    op.layerWeightShare > 0
      ? op.layerWeightShare * 100 >= 0.1
        ? `${(op.layerWeightShare * 100).toFixed(1)}%`
        : "<0.1%"
      : null;
  const isExpertBundle = op.kind === "expert" && moeNumExperts > 0;

  return (
    <div className="mx-ltb-row" data-tap={op.residualTap ?? undefined}>
      <span className="mx-ltb-tap-node" aria-hidden="true" data-tap={op.residualTap ?? undefined} />
      <button
        type="button"
        className="mx-ltb-op mx-layer-op"
        data-testid="mx-layer-op"
        data-ordinal={op.ordinal}
        data-role={op.role}
        data-state={relState}
        aria-label={op.name}
        aria-pressed={isSelected}
        onClick={() => onSelect(op.index)}
        onPointerEnter={(e) => {
          if (e.pointerType !== "touch") onHover(op.index);
        }}
        onPointerLeave={() => onHover(null)}
        onFocus={() => onHover(op.index)}
        onBlur={() => onHover(null)}
      >
        <div className="mx-ltb-op-main">
          <div className="mx-ltb-op-title">
            <code className="mx-ltb-ord">{op.ordinal}</code>
            <span className="mx-ltb-role-pill" data-role={op.role}>
              {ROLE_GLYPH_TAG[op.role]}
            </span>
            <strong className="mx-ltb-name">{op.name}</strong>
            {relState === "input" && (
              <em className="mx-ltb-dep-tag" data-dep="in">
                上游输入
              </em>
            )}
            {relState === "output" && (
              <em className="mx-ltb-dep-tag" data-dep="out">
                下游去向
              </em>
            )}
          </div>
          <div className="mx-ltb-op-sub">
            <code className="mx-ltb-out-shape" data-cjk={HAS_CJK_RE.test(op.outputShape) || undefined}>
              → {op.outputShape}
            </code>
            {op.shardBadge && <span className="mx-ltb-shard-pill">{op.shardBadge}</span>}
          </div>
        </div>

        {(op.matrices.length > 0 || op.totalParams > 0 || op.memorySlot) && (
          <div className="mx-ltb-op-quant">
            {op.matrices.length > 0 && (
              <div className="mx-ltb-matrices">
                {op.matrices.map((mat, mIdx) => (
                  <MatrixGlyphSvg
                    key={mat.id}
                    mat={mat}
                    multiplicityBadge={
                      isExpertBundle && mIdx === op.matrices.length - 1 ? `×${moeNumExperts}` : undefined
                    }
                  />
                ))}
              </div>
            )}

            {op.memorySlot && (
              <div className="mx-ltb-mem-slot" data-kind={op.memorySlot.kind}>
                <div className="mx-ltb-mem-bars" aria-hidden="true">
                  {op.memorySlot.slotSegments.map((seg) => (
                    <span key={seg.label} style={{ flex: seg.flex }} data-dashed={seg.dashed || undefined}>
                      {op.memorySlot?.kind === "kv_mla" ? null : seg.label}
                    </span>
                  ))}
                </div>
                {op.memorySlot.kind === "kv_mla" && (
                  <div className="mx-ltb-mem-labels">
                    {op.memorySlot.slotSegments.map((seg) => (
                      <code key={seg.label}>{seg.label}</code>
                    ))}
                  </div>
                )}
                <div className="mx-ltb-mem-labels">
                  <strong>{op.memorySlot.primaryLabel}</strong>
                  <small>{op.memorySlot.secondaryLabel}</small>
                </div>
              </div>
            )}

            {op.totalParams > 0 && (
              <div className="mx-ltb-weight-meter">
                <div className="mx-ltb-weight-nums">
                  <b>{fmtCount(op.totalParams)}</b>
                  {pct && <span>占本层 {pct}</span>}
                </div>
                <div className="mx-ltb-share-track" aria-hidden="true">
                  <span
                    className="mx-ltb-share-total"
                    style={{ width: `${Math.min(100, op.layerWeightShare * 100)}%` }}
                  >
                    {op.activeFractionWithinOp < 0.999 && op.activeFractionWithinOp > 0 && (
                      <i
                        className="mx-ltb-share-active"
                        style={{ width: `${Math.min(100, op.activeFractionWithinOp * 100)}%` }}
                      />
                    )}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </button>
    </div>
  );
}

export function LayerTensorBlueprint({
  m,
  plan,
  graph,
  layer,
  rank,
  selected,
  onSelectOp,
  onOpenCompute,
}: {
  m: Model;
  plan: DeployPlanReport;
  graph: LayerGraph;
  layer: number;
  rank: number;
  selected: number;
  onSelectOp: (stepIndex: number) => void;
  onOpenCompute: (stepIndex: number) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const bp = useMemo(
    () => buildLayerTensorBlueprint(m, plan, graph, layer, rank),
    [m, plan, graph, layer, rank],
  );

  const focusIndex = hovered !== null && bp.ops[hovered] ? hovered : Math.min(selected, bp.ops.length - 1);
  const focusOp = bp.ops[focusIndex]!;
  const activePct = (bp.activeRatio * 100).toFixed(bp.activeRatio >= 0.999 ? 0 : 2);
  const moeNumExperts = bp.moeNumExperts;
  const railCount = Math.min(4, Math.max(1, bp.residualStreams));

  const resolveState = (op: LayerOpBlueprint): "selected" | "input" | "output" | "idle" => {
    if (op.index === selected) return "selected";
    if (focusOp.inputIndices.includes(op.index)) return "input";
    if (focusOp.consumerIndices.includes(op.index)) return "output";
    return "idle";
  };

  return (
    <div className="mx-ltb-root" data-testid="mx-layer-blueprint">
      <header className="mx-ltb-header">
        <div className="mx-ltb-headline">
          <div>
            <span className="mx-bp-kicker">
              单层定量矩阵解剖 · L{String(bp.layerIndex).padStart(2, "0")}
              {bp.draftTag ? ` (${bp.draftTag})` : ""}
            </span>
            <h3>
              {bp.attentionTitle} <span>·</span> {bp.ffnTitle}
            </h3>
          </div>
          <div className="mx-ltb-summary-pills">
            <span>
              本层权重 <b>{fmtCount(bp.totalParams)}</b>
            </span>
            <span>
              每 token 激活 <b>{fmtCount(bp.activeParams)}</b> ({activePct}%)
            </span>
            <span>
              {!bp.rankOnLayerStage
                ? `R${rank} 位于 PP${bp.rankPpStage} (本层在 PP${bp.layerPpStage})`
                : bp.rankKvBytesPerToken > 0
                  ? `单卡长期 KV +${fmtBytes(bp.rankKvBytesPerToken)}/tok`
                  : bp.rankStateBytesPerSeq > 0
                    ? `单卡固定状态 ${fmtBytes(bp.rankStateBytesPerSeq)}/序列`
                    : "长期 KV 增量 0"}
              {bp.rankWindow &&
                ` · 滑窗 ${bp.rankWindow.size} 封顶 ${fmtBytes(bp.rankWindow.size * bp.rankWindow.bytesPerToken)}`}
            </span>
            <span>{bp.residualMechanismLabel}</span>
          </div>
        </div>

        <div className="mx-ltb-toolbar">
          <div className="mx-ltb-role-legend">
            <span data-role="input">
              <i />X 输入
            </span>
            <span data-role="weight">
              <i />W 权重矩阵
            </span>
            <span data-role="partial">
              <i />
              <span className="mx-sub-sym">
                P<sub>r</sub> 中间态
              </span>
            </span>
            <span data-role="kv">
              <i />
              KV 缓存/状态
            </span>
            <span data-role="comm">
              <i />
              Comm 路由
            </span>
            <span data-role="output">
              <i />Y 输出汇聚
            </span>
          </div>

          <button type="button" className="mx-ltb-play-jump" onClick={() => onOpenCompute(selected)}>
            <Play />
            在计算演示中定位算子 #{bp.ops[selected]?.ordinal ?? String(selected + 1).padStart(2, "0")}
          </button>
        </div>
      </header>

      <div className="mx-ltb-columns">
        {([0, 1] as const).map((colIdx) => {
          const colOps = bp.columnOps[colIdx];
          return (
            <section
              key={colIdx}
              className="mx-ltb-col"
              aria-label={colIdx === 0 ? "Ⅰ 注意力与状态子层" : "Ⅱ 前馈与残差子层"}
            >
              <div className="mx-ltb-col-head">
                <em>{colIdx === 0 ? "Ⅰ" : "Ⅱ"}</em>
                <strong>{colIdx === 0 ? "注意力与状态" : "前馈与残差"}</strong>
                <span>{colIdx === 0 ? bp.attentionTitle : bp.ffnTitle}</span>
              </div>

              <div className="mx-ltb-rail-body" data-streams={railCount}>
                <div className="mx-ltb-bus" aria-hidden="true">
                  {["s0", "s1", "s2", "s3"].slice(0, railCount).map((streamKey) => (
                    <i key={streamKey} />
                  ))}
                </div>
                <div className="mx-ltb-op-list">
                  {colOps.map((op) => (
                    <OpRowCard
                      key={op.id}
                      op={op}
                      relState={resolveState(op)}
                      isSelected={op.index === selected}
                      moeNumExperts={moeNumExperts}
                      onSelect={onSelectOp}
                      onHover={setHovered}
                    />
                  ))}
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
