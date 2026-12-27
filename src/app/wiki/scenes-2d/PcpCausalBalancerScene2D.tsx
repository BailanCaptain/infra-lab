import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { CP_TOKENS, mechanismFrame, PCP_EXAMPLE, pcpMotion } from "../scene-parallel-mechanisms";
import {
  formatMathText,
  MatrixGroupFrame,
  OpticalCell,
  OpticalSectionFrame,
  RoleLegendChip,
} from "./MatrixPrimitives";
import { computePcpCausalModel, type PcpSplitMode } from "./scene2dMath";
import { computeDynamicCpReadFrame } from "./scene2dNarrative";
import { formatMathNumber, useMonographPalette } from "./useMonographPalette";

const CH4 = [0, 1, 2, 3] as const;

export interface PcpCausalBalancerScene2DProps {
  readonly progress: number;
  readonly mode?: PcpSplitMode;
  readonly inspectedRow?: number;
  readonly onChangeMode?: (mode: PcpSplitMode) => void;
  readonly onChangeInspectedRow?: (row: number) => void;
  readonly onSeek: (progress: number) => void;
}

export function PcpCausalBalancerScene2D({
  progress,
  mode: controlledMode,
  inspectedRow: controlledRow,
  onChangeMode,
  onChangeInspectedRow,
}: PcpCausalBalancerScene2DProps) {
  const palette = useMonographPalette();
  const [localMode, setLocalMode] = useState<PcpSplitMode>("paired");
  const [localRow, setLocalRow] = useState<number>(7);
  const mode = controlledMode ?? localMode;
  const inspectedRow = controlledRow ?? localRow;
  const setMode = (next: PcpSplitMode) => {
    setLocalMode(next);
    onChangeMode?.(next);
  };
  const setInspectedRow = (next: number) => {
    setLocalRow(next);
    onChangeInspectedRow?.(next);
  };

  const model = computePcpCausalModel(mode, inspectedRow);
  const f = mechanismFrame(2, progress);
  const motion = pcpMotion(progress);
  // Single source of truth shared with WikiScene CPReadout & semanticKey.ts
  const read0 = computeDynamicCpReadFrame(2, progress, 0, { pcpMode: mode });
  const read1 = computeDynamicCpReadFrame(2, progress, 1, { pcpMode: mode });
  const getRowProgress = (q: number, ownerCard: 0 | 1) => {
    const cardRead = ownerCard === 0 ? read0 : read1;
    const computed = f.phase > 2 || cardRead.complete;
    const isTracked = q === cardRead.query;
    const consumed = computed
      ? q + 1
      : f.phase < 2
        ? 0
        : isTracked
          ? cardRead.consumed
          : Math.min(q, Math.floor((cardRead.consumed / (cardRead.query + 1)) * (q + 1)));
    const scanning = f.phase === 2 && !computed && isTracked;
    return { computed, consumed, scanning };
  };
  const inspectedState = getRowProgress(model.inspectedRow, model.inspectedOwner);
  const inspectedComputed = inspectedState.computed;
  const inspectedScanning = f.phase === 2 && !inspectedComputed;
  const inspectedConsumed = inspectedState.consumed;
  const inspectedRunningU = model.visibleKeys
    .slice(0, inspectedConsumed)
    .reduce((sum, p) => sum + PCP_EXAMPLE.values[p]![0]!, 0);
  const isModified = mode !== "paired" || inspectedRow !== 7;

  const phaseBanner =
    f.phase === 0
      ? `1/4 完整 8 位序列 [p0..p7] 切分 · 卡0 领 [${model.cardRows[0]!.join(",")}]，卡1 领 [${model.cardRows[1]!.join(",")}]`
      : f.phase === 1
        ? motion.gather >= 1
          ? "2/4 各卡投影生成本地 Q/K/V · All-Gather 已补齐远端 K/V（p0..p7 全键列就绪）"
          : "2/4 各卡投影生成本地 Q/K/V · 正在 All-Gather 临时补齐远端 K/V…"
        : f.phase === 2
          ? read0.complete && read1.complete
            ? `3/4 因果下三角全部算完：卡0 [${model.cardRows[0]!.map((r) => `q${r}`).join(",")}] · 卡1 [${model.cardRows[1]!.map((r) => `q${r}`).join(",")}]`
            : `3/4 并行扫描因果下三角：卡0 追踪 q${read0.query}（${read0.consumed}/${read0.query + 1}对）· 卡1 追踪 q${read1.query}（${read1.consumed}/${read1.query + 1}对）`
          : `4/4 输出留在负责卡：卡0 [${model.cardRows[0]!.map((r) => `o${r}`).join(",")}] | 卡1 [${model.cardRows[1]!.map((r) => `o${r}`).join(",")}]`;

  return (
    <div className="wiki-s2d" data-scene-2d="pcp-causal-balancer">
      <div className="wiki-s2d-toolbar">
        <fieldset className="wiki-s2d-control-group" aria-label="切换查询位置切分策略">
          <button
            type="button"
            className="wiki-s2d-keycap"
            data-testid="pcp-mode-paired"
            aria-pressed={mode === "paired"}
            onClick={() => setMode("paired")}
          >
            头尾对称配对 [0,1,6,7] | [2,3,4,5]（18 : 18 均衡）
          </button>
          <button
            type="button"
            className="wiki-s2d-keycap"
            data-testid="pcp-mode-contiguous"
            aria-pressed={mode === "contiguous"}
            onClick={() => setMode("contiguous")}
          >
            连续对半切 [0..3] | [4..7]（10 : 26 偏载反例）
          </button>
        </fieldset>
        <div className="wiki-s2d-control-group">
          <span className="wiki-s2d-badge wiki-mechanism-label name">追踪 Q{model.inspectedRow}</span>
          {isModified && (
            <button
              type="button"
              className="wiki-s2d-reset-btn"
              onClick={() => {
                setMode("paired");
                setInspectedRow(7);
              }}
            >
              <RotateCcw size={12} />
              复位默认
            </button>
          )}
        </div>
      </div>

      <div className="wiki-s2d-stage-banner">
        <strong>{phaseBanner}</strong>
        <span className="wiki-s2d-invariant-pill">点击任一查询行 q0..q7 核对该行合法因果键数与输出均值</span>
      </div>

      <div className="wiki-s2d-pcp-layout">
        <OpticalSectionFrame
          tone="output"
          palette={palette}
          active
          header="8×8 因果下三角可见掩码矩阵（归属由左侧卡标区分，色相仅表计算角色）"
          badge={`总合法组合 ∑(q+1) = ${model.totalCausalPairs} 对`}
        >
          <div className="wiki-s2d-pcp-grid-wrap">
            <div className="wiki-s2d-pcp-header-row">
              <span className="wiki-s2d-pcp-corner">查询 \ 键</span>
              {[0, 1, 2, 3, 4, 5, 6, 7].map((p) => (
                <span key={p} className="wiki-s2d-pcp-colhead">
                  p{p}
                </span>
              ))}
              <span className="wiki-s2d-pcp-counthead">归属·对数</span>
            </div>
            {[0, 1, 2, 3, 4, 5, 6, 7].map((q) => {
              const ownerCard: 0 | 1 = model.cardRows[0]!.includes(q) ? 0 : 1;
              const { computed: rowComputed, consumed: rowConsumed, scanning: rowScanning } = getRowProgress(
                q,
                ownerCard,
              );
              const isSelected = model.inspectedRow === q;
              return (
                <button
                  key={q}
                  type="button"
                  className={`wiki-s2d-pcp-row${isSelected ? " is-selected" : ""}`}
                  style={{
                    borderLeftColor: ownerCard === 0 ? palette.ink : palette.comm,
                    borderLeftStyle: ownerCard === 0 ? "solid" : "dashed",
                    outlineColor: isSelected ? palette.focus : rowScanning ? palette.comm : "transparent",
                  }}
                  onClick={() => setInspectedRow(q)}
                >
                  <span className="wiki-s2d-pcp-rowhead">
                    q{q}「{CP_TOKENS[q]}」
                  </span>
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((p) => {
                    const causalVisible = p <= q;
                    const cellDone = rowComputed || p < rowConsumed;
                    const cellRole = cellDone ? palette.roles.output : palette.roles.kv;
                    return (
                      <span
                        key={p}
                        className={`wiki-s2d-pcp-cell${causalVisible ? " is-causal" : " is-masked"}`}
                        style={
                          causalVisible
                            ? {
                                backgroundColor: cellRole.fill,
                                borderColor: isSelected ? palette.focus : cellRole.ink,
                                color: palette.ink,
                              }
                            : {
                                backgroundColor: palette.roles.pad.fill,
                                borderColor: palette.structLine,
                                color: palette.secondary,
                              }
                        }
                      >
                        {causalVisible ? "1" : formatMathText("−∞")}
                      </span>
                    );
                  })}
                  <span className="wiki-s2d-pcp-rowsum" style={{ color: palette.ink }}>
                    <span
                      className="wiki-s2d-owner-chip"
                      style={{ borderStyle: ownerCard === 0 ? "solid" : "dashed" }}
                    >
                      卡{ownerCard}
                    </span>{" "}
                    {f.phase >= 3 ? `o${q}` : `${q + 1}对`}
                  </span>
                </button>
              );
            })}
          </div>
        </OpticalSectionFrame>

        <div className="wiki-s2d-pcp-side">
          <OpticalSectionFrame
            tone={mode === "paired" ? "output" : "weight"}
            palette={palette}
            active
            header="同尺度双卡合法 Q–K 组合数对比"
            badge={mode === "paired" ? "18 : 18 对数配平" : "10 : 26 对数失衡"}
          >
            {[0, 1].map((card) => {
              const count = model.cardVisibleCounts[card]!;
              const rows = model.cardRows[card]!;
              const barRole = count > 18 ? palette.roles.weight : palette.roles.output;
              const pct = Math.round((count / 26) * 100);
              return (
                <div key={card} className="wiki-s2d-load-meter">
                  <div className="wiki-s2d-load-head">
                    <strong>
                      <span
                        className="wiki-s2d-owner-chip"
                        style={{ borderStyle: card === 0 ? "solid" : "dashed" }}
                      >
                        卡{card}
                      </span>{" "}
                      负责行 [{rows.map((r) => `q${r}`).join(", ")}]
                    </strong>
                    <span>
                      {rows.map((r) => r + 1).join("+")} = <b>{count} 对</b>
                    </span>
                  </div>
                  <div className="wiki-s2d-load-track" style={{ borderColor: palette.structLine }}>
                    <div
                      className="wiki-s2d-load-fill"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: barRole.fill,
                        borderRight: `2px solid ${barRole.ink}`,
                      }}
                    />
                  </div>
                </div>
              );
            })}
            <p className="wiki-s2d-load-summary">
              {mode === "paired"
                ? formatMathText(
                    "最大单卡合法 Q–K 对数由 26 降至 18（−30.8%），两卡在该指标下达到平衡；实际耗时仍取决于内核分块、访存与通信。",
                  )
                : "连续对半切下卡 1 承担 26 对合法组合（卡 0 为 10 对），在跨卡同步点上可能产生等待；实际耗时仍取决于内核分块、访存与通信。"}
            </p>
          </OpticalSectionFrame>

          <OpticalSectionFrame
            tone="output"
            palette={palette}
            active={f.phase >= 2}
            header={`单行因果核对：q${model.inspectedRow}「${model.inspectedToken}」`}
            badge={`当前归卡 ${model.inspectedOwner}`}
          >
            <div className="wiki-s2d-pcp-inspect">
              <div className="wiki-s2d-kv-mini">
                可见键 p0..p{model.inspectedRow}（共 <strong>{model.visibleKeys.length}</strong> 格，等权 1/
                {model.visibleKeys.length}）· 遮蔽未来键{" "}
                <strong>{model.maskedKeys.length ? `p${model.maskedKeys[0]}..p7` : "0 格"}</strong>
              </div>
              <div className="wiki-s2d-kv-mini">
                {inspectedComputed ? (
                  <>
                    首通道均值：({model.visibleKeys.map((p) => PCP_EXAMPLE.values[p]![0]).join("+")}) ÷{" "}
                    {model.visibleKeys.length} = {model.inspectedCh0Sum} ÷ {model.visibleKeys.length} ={" "}
                    <strong>{formatMathNumber(model.inspectedOutput[0]!)}</strong>
                  </>
                ) : inspectedScanning ? (
                  inspectedConsumed > 0 ? (
                    <>
                      正在累计首通道（已读 {inspectedConsumed}/{model.visibleKeys.length} 项）：
                      {formatMathNumber(inspectedRunningU)} ÷ {inspectedConsumed} ={" "}
                      <strong>
                        {formatMathNumber(+(inspectedRunningU / inspectedConsumed).toFixed(2))}
                      </strong>
                      （待收齐全部 {model.visibleKeys.length} 项）
                    </>
                  ) : (
                    <>
                      正在累计首通道（开始扫描 p0，共 {model.visibleKeys.length} 项合法键）
                    </>
                  )
                ) : (
                  <>
                    待卡 {model.inspectedOwner} 扫描合法键 p0..p{model.inspectedRow}（共{" "}
                    {model.visibleKeys.length} 对）后计算首通道均值与输出 o{model.inspectedRow}
                  </>
                )}
              </div>
              <div className="wiki-s2d-inline-vec">
                <span>输出 o{model.inspectedRow}：</span>
                <MatrixGroupFrame
                  tone="output"
                  completion={inspectedComputed ? "complete" : "empty"}
                  palette={palette}
                  className="wiki-s2d-vec4"
                >
                  {CH4.map((c) => (
                    <OpticalCell
                      key={c}
                      value={inspectedComputed ? model.inspectedOutput[c]! : null}
                      tone="output"
                      palette={palette}
                      receiving={inspectedScanning && !inspectedComputed}
                      focused={inspectedComputed && c === 0}
                    />
                  ))}
                </MatrixGroupFrame>
              </div>
              <small>
                查询分工只重排负载归属，All-Gather 临时补齐 K/V 后因果可见范围与输出数值分毫不改。
              </small>
            </div>
          </OpticalSectionFrame>
        </div>
      </div>

      <div className="wiki-s2d-legend-bar">
        <RoleLegendChip tone="kv" label="待扫描合法因果格 (p ≤ q)" palette={palette} />
        <RoleLegendChip tone="output" label="已算完因果行与驻卡输出 o_q" palette={palette} />
        <RoleLegendChip tone="pad" label="因果掩码遮蔽格 (−∞)" palette={palette} />
      </div>
    </div>
  );
}
