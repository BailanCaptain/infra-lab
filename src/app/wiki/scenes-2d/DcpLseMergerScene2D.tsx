import { type RefObject, useEffect, useRef } from "react";
import { dcpMergeFrame, mechanismFrame } from "../scene-parallel-mechanisms";
import {
  formatMathText,
  MatrixGroupFrame,
  OpticalCell,
  OpticalSectionFrame,
  RoleLegendChip,
} from "./MatrixPrimitives";
import { QueryVernierControl } from "./QueryVernierControl";
import type { Scene2DPlaybackHandle } from "./Scene2DRouter";
import { type AttentionQueryPreset, computeAttentionDcpModel, formatExactMassOrZ } from "./scene2dMath";
import { computeDynamicCpReadFrame } from "./scene2dNarrative";
import { formatMathNumber, useMonographPalette } from "./useMonographPalette";

const CH4 = [0, 1, 2, 3] as const;
const fmtZ = (z: number) => formatExactMassOrZ(z);
const DCP_Q_DESC: Record<AttentionQueryPreset, string> = {
  2: "（默认算例）",
  0: "（零查询对照）",
  "-2": "（负查询翻转）",
};

export interface DcpLseMergerScene2DProps {
  readonly progress: number;
  readonly q0: AttentionQueryPreset;
  readonly onChangeQ0: (next: AttentionQueryPreset) => void;
  readonly onSeek: (progress: number) => void;
  readonly playbackRef?: RefObject<Scene2DPlaybackHandle | null> | undefined;
}

function computeDcpTransferTravel(progress: number): number {
  const frame = mechanismFrame(3, progress);
  const merge = dcpMergeFrame(progress);
  if (frame.phase < 2) return 0;
  if (frame.phase === 2) return 0.08 + frame.local * 0.72;
  if (merge.enabled && merge.landed < 1) return 0.8 + merge.landed * 0.2;
  return 1;
}

export function DcpLseMergerScene2D({
  progress,
  q0,
  onChangeQ0,
  onSeek,
  playbackRef,
}: DcpLseMergerScene2DProps) {
  const palette = useMonographPalette();
  const dot0Ref = useRef<SVGCircleElement | null>(null);
  const dot1Ref = useRef<SVGCircleElement | null>(null);
  const model = computeAttentionDcpModel(q0);
  const frame = mechanismFrame(3, progress);
  const merge = dcpMergeFrame(progress);
  const [card0, card1] = model.cards;
  const exchanged = frame.phase >= 2;
  const landed = merge.enabled && merge.landed === 1;
  const transferTravel = computeDcpTransferTravel(progress);

  useEffect(() => {
    if (!playbackRef) return;
    playbackRef.current = {
      updateContinuous(nextProgress: number) {
        const u = computeDcpTransferTravel(nextProgress);
        if (dot0Ref.current) dot0Ref.current.setAttribute("cx", (-165 + 165 * u).toFixed(2));
        if (dot1Ref.current) dot1Ref.current.setAttribute("cx", (165 - 165 * u).toFixed(2));
      },
    };
    return () => {
      playbackRef.current = null;
    };
  }, [playbackRef]);

  const headingText = merge.complete
    ? `按全局份额合并完成 · O = [${model.mergedOutput.map(formatMathNumber).join(", ")}]`
    : merge.weighted
      ? `两份局部答案已乘 ${card0.mergeShareText} 与 ${card1.mergeShareText} · 待同列相加`
      : landed
        ? "跨卡 [Oᵣ, LSEᵣ] 已落稳 · 本卡还原 Zᵣ = exp(LSEᵣ) 并按份额加权"
        : exchanged
          ? "跨卡传输 [Oᵣ, LSEᵣ] 中（K/V 留在原卡不搬动）…"
          : frame.phase === 1
            ? "同一个查询 Q₇ · 两张卡各自独立读取本地 4 行奇偶历史"
            : "DCP 完整 8 位历史 [p0..p7] 交错分存：卡 0 存偶数 0,2,4,6 · 卡 1 存奇数 1,3,5,7";

  const z0Pct = landed ? Math.round(card0.mergeWeight * 1000) / 10 : 50;
  const z1Pct = landed ? Math.round(card1.mergeWeight * 1000) / 10 : 50;
  const tiltDeg = landed ? +((card1.mergeWeight - card0.mergeWeight) * 14).toFixed(2) : 0;

  return (
    <div className="wiki-s2d" data-scene-2d="dcp-lse-merger">
      <QueryVernierControl
        q0={q0}
        testIdPrefix="dcp"
        ariaLabel="调整跨卡同源查询 Q₇ 首通道 q"
        label="同源查询 Q₇ = [q, 0, 0, 0]："
        descriptions={DCP_Q_DESC}
        showReset={q0 !== 2}
        onSelect={(preset) => {
          onChangeQ0(preset);
          if (progress === 0) onSeek(1);
        }}
        onReset={() => onChangeQ0(2)}
      />

      <div className="wiki-s2d-stage-banner">
        <strong className="wiki-s2d-heading wiki-mechanism-label heading">{headingText}</strong>
        <span className="wiki-s2d-invariant-pill">
          {formatMathText("算例 Kᵢ=[K₀,0,1,−1]（Q₇ 后三项为 0）；改变 q 时单卡局部均值 O₀、O₁ 恒定不变")}
        </span>
      </div>

      <div className="wiki-s2d-dual-grid">
        {[card0, card1].map((card) => {
          const read = computeDynamicCpReadFrame(3, progress, card.card, { q0 });
          const cardDone = exchanged || (frame.phase === 1 && read.complete);
          const hasPartial =
            !cardDone && frame.phase === 1 && read.consumed > 0 && read.fullChannels !== null;
          const rowMassTxt = fmtZ(model.masses[card.indices[0]!]!);
          return (
            <OpticalSectionFrame
              key={card.card}
              tone="kv"
              palette={palette}
              active={frame.phase >= 1}
              header={`卡 ${card.card} · ${card.card === 0 ? "偶数" : "奇数"}位置 [${card.indices.join(", ")}]`}
              badge={frame.phase >= 1 ? `mᵢ = ${rowMassTxt} / 行` : "驻卡 K/V [4×4]"}
            >
              <div className="wiki-s2d-kv-pair-row" aria-hidden="true">
                <span className="wiki-s2d-row-tag">行</span>
                <span className="wiki-s2d-kv-mini" style={{ minWidth: "56px" }}>
                  匹配 K₀
                </span>
                <span className="wiki-s2d-kv-mini">内容值 V₀ · V₁ · V₂ · V₃</span>
              </div>
              <div className="wiki-s2d-mini-rows">
                {card.indices.map((pos, idx) => {
                  const rowRead = exchanged || (frame.phase === 1 && idx < read.consumed);
                  const rowReading = frame.phase === 1 && idx === read.index && !read.complete;
                  return (
                    <div
                      key={pos}
                      className={`wiki-s2d-kv-pair-row${rowReading ? " is-reading" : ""}`}
                      style={{ opacity: frame.phase === 0 && frame.split < 1 ? 0.85 : 1 }}
                    >
                      <span className="wiki-s2d-row-tag">p{pos}</span>
                      <span className="wiki-s2d-kv-mini" style={{ minWidth: "56px" }}>
                        K₀={formatMathNumber(+model.keys[pos]![0]!.toFixed(2))}
                      </span>
                      <div className="wiki-s2d-vec4">
                        {CH4.map((c) => (
                          <OpticalCell
                            key={c}
                            value={model.values[pos]![c]!}
                            tone="kv"
                            palette={palette}
                            focused={rowReading || (rowRead && c === 0)}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="wiki-s2d-card-stats">
                <div className="wiki-s2d-stat-line">
                  <span>
                    {cardDone
                      ? `局部归一化 O${card.card ? "₁" : "₀"}（恒定）`
                      : hasPartial
                        ? `暂存局部均值（已读 ${read.consumed}/4 行）`
                        : `局部归一化 O${card.card ? "₁" : "₀"}（待读取）`}
                  </span>
                  <MatrixGroupFrame
                    tone="partial"
                    completion={cardDone || hasPartial ? "partial" : "empty"}
                    palette={palette}
                    className="wiki-s2d-vec4"
                  >
                    {CH4.map((c) => (
                      <OpticalCell
                        key={c}
                        value={
                          cardDone
                            ? card.localOutput[c]!
                            : hasPartial
                              ? +read.fullChannels![c]!.toFixed(2)
                              : null
                        }
                        tone="partial"
                        palette={palette}
                        partialFrame
                        receiving={frame.phase === 1 && !cardDone && !hasPartial}
                      />
                    ))}
                  </MatrixGroupFrame>
                </div>
                <div className="wiki-s2d-lse-chip">
                  {cardDone ? (
                    <>
                      <span>
                        LSE{card.card ? "₁" : "₀"} = ln({fmtZ(card.normalizerZ)}) ≈{" "}
                        {formatMathNumber(+card.lse.toFixed(2))}
                      </span>
                      <strong>
                        Z{card.card ? "₁" : "₀"} = exp(LSE) = {fmtZ(card.normalizerZ)}
                        {landed ? `（占 ${card.mergeShareText}）` : ""}
                      </strong>
                    </>
                  ) : hasPartial ? (
                    <>
                      <span>已累加 {read.consumed}/4 行权重份数</span>
                      <strong>当前 Z = {fmtZ(read.total.z)}（读满 4 行后求 LSE）</strong>
                    </>
                  ) : (
                    <>
                      <span>LSE{card.card ? "₁" : "₀"} 待本卡读完 4 行后记录</span>
                      <strong>{frame.phase === 1 ? "正在对齐第 1 行 K/V…" : "等待进入第 2 阶段"}</strong>
                    </>
                  )}
                </div>
              </div>
            </OpticalSectionFrame>
          );
        })}
      </div>

      <div className="wiki-s2d-balance-box" style={{ borderColor: palette.structLine }}>
        <div className="wiki-s2d-balance-head">
          <span>跨卡 all_to_all_single 交换 [Oᵣ, LSEᵣ] · Zᵣ = exp(LSEᵣ) 权重天平</span>
          <strong>
            {landed
              ? `Z₀ : Z₁ = ${fmtZ(card0.normalizerZ)} : ${fmtZ(card1.normalizerZ)} → ${card0.mergeShareText} : ${card1.mergeShareText}`
              : exchanged
                ? "[Oᵣ, LSEᵣ] 正在跨卡传往合并接收槽…"
                : "等待两卡读完 4 行历史后交换 [Oᵣ, LSEᵣ]"}
          </strong>
        </div>
        <div className="wiki-s2d-svg-scroll">
          <svg
            className="wiki-s2d-balance-svg"
            viewBox="0 0 600 88"
            role="img"
            aria-label="双卡 LSE 还原份额天平"
          >
            <title>双卡 LSE 还原份额天平</title>
            <text
              x="24"
              y="14"
              textAnchor="start"
              fill={landed ? palette.ink : palette.secondary}
              fontSize="13"
              fontWeight="600"
            >
              {landed
                ? `卡0: Z₀=${fmtZ(card0.normalizerZ)} (${card0.mergeShareText})`
                : exchanged
                  ? "卡0 [O₀, LSE₀] 传输中…"
                  : "卡0 份额待交换"}
            </text>
            <text
              x="576"
              y="14"
              textAnchor="end"
              fill={landed ? palette.ink : palette.secondary}
              fontSize="13"
              fontWeight="600"
            >
              {landed
                ? `卡1: Z₁=${fmtZ(card1.normalizerZ)} (${card1.mergeShareText})`
                : exchanged
                  ? "卡1 [O₁, LSE₁] 传输中…"
                  : "卡1 份额待交换"}
            </text>
            <rect
              x="24"
              y="22"
              width={(552 * z0Pct) / 100}
              height="20"
              rx="2"
              fill={landed ? palette.roles.weight.fill : palette.paper}
              stroke={landed ? palette.roles.weight.ink : exchanged ? palette.comm : palette.emptySlot}
              strokeWidth="1.3"
              strokeDasharray={landed ? undefined : "4 3"}
            />
            <rect
              x={24 + (552 * z0Pct) / 100}
              y="22"
              width={(552 * z1Pct) / 100}
              height="20"
              rx="2"
              fill={landed ? palette.roles.weight.fill : palette.paper}
              stroke={landed ? palette.comm : exchanged ? palette.comm : palette.emptySlot}
              strokeWidth="1.3"
              strokeDasharray={landed ? undefined : "4 3"}
            />
            {landed && (552 * z0Pct) / 100 >= 56 && (
              <text
                x={24 + (276 * z0Pct) / 100}
                y="36"
                textAnchor="middle"
                fill={palette.ink}
                fontSize="12"
                fontWeight="600"
              >
                {card0.mergeShareText}
              </text>
            )}
            {landed && (552 * z1Pct) / 100 >= 56 && (
              <text
                x={24 + (552 * z0Pct) / 100 + (276 * z1Pct) / 100}
                y="36"
                textAnchor="middle"
                fill={palette.ink}
                fontSize="12"
                fontWeight="600"
              >
                {card1.mergeShareText}
              </text>
            )}
            <g transform={`translate(300, 62) rotate(${tiltDeg})`}>
              <line x1="-175" y1="0" x2="175" y2="0" stroke={palette.comm} strokeWidth="2.4" />
              <circle cx="-165" cy="0" r="5" fill={palette.roles.weight.ink} />
              <circle cx="165" cy="0" r="5" fill={palette.comm} />
              {exchanged && !landed && (
                <>
                  <circle
                    ref={dot0Ref}
                    cx={(-165 + 165 * transferTravel).toFixed(2)}
                    cy="-8"
                    r="4.5"
                    fill={palette.focus}
                  />
                  <circle
                    ref={dot1Ref}
                    cx={(165 - 165 * transferTravel).toFixed(2)}
                    cy="-8"
                    r="4.5"
                    fill={palette.focus}
                  />
                </>
              )}
            </g>
            <polygon points="300,63 291,83 309,83" fill={palette.focus} />
          </svg>
        </div>
      </div>

      <div className="wiki-s2d-compare-grid">
        <div className="wiki-s2d-compare-card is-exact" style={{ borderColor: palette.roles.output.ink }}>
          <div className="wiki-s2d-compare-head">
            <strong>精确 LSE 重归一化（npu_attention_update）</strong>
            <span>{landed ? `${card0.mergeShareText}×O₀ + ${card1.mergeShareText}×O₁` : "待落稳合并"}</span>
          </div>
          <MatrixGroupFrame
            tone="output"
            completion={merge.complete ? "complete" : merge.weighted ? "partial" : "empty"}
            palette={palette}
            className="wiki-s2d-vec4"
          >
            {CH4.map((c) => (
              <OpticalCell
                key={c}
                value={
                  merge.complete
                    ? model.mergedOutput[c]!
                    : merge.weighted
                      ? +card0.weightedContribution[c]!.toFixed(2)
                      : null
                }
                stagedAddon={
                  merge.weighted && !merge.complete
                    ? formatMathText(`+${formatMathNumber(+card1.weightedContribution[c]!.toFixed(2))}`)
                    : undefined
                }
                tone={merge.complete ? "output" : "partial"}
                palette={palette}
                partialFrame={!merge.complete}
                receiving={exchanged && !merge.complete && !merge.weighted}
                focused={merge.complete && c === 0}
              />
            ))}
          </MatrixGroupFrame>
          <small>
            {merge.complete
              ? `首通道 = ${formatMathNumber(model.mergedOutput[0]!)}（与单卡八位置整表结果严格等价）`
              : merge.weighted
                ? `卡0贡献 [${card0.weightedContribution.map(formatMathNumber).join(",")}] + 卡1 [${card1.weightedContribution.map(formatMathNumber).join(",")}]`
                : "等待跨卡 [Oᵣ, LSEᵣ] 落稳加权后写入"}
          </small>
        </div>

        <div className="wiki-s2d-compare-card is-fallacy" style={{ borderColor: palette.structLine }}>
          <div className="wiki-s2d-compare-head">
            <strong>错误直接平均对照 (O₀ + O₁) ÷ 2</strong>
            <span>丢弃 LSE 份额</span>
          </div>
          <div className="wiki-s2d-vec4">
            {CH4.map((c) => (
              <OpticalCell
                key={c}
                value={landed ? model.naiveAverage[c]! : null}
                tone="pad"
                palette={palette}
                receiving={exchanged && !landed}
              />
            ))}
          </div>
          <small>
            {!landed
              ? "待两卡局部 [O₀, LSE₀]、[O₁, LSE₁] 落稳后对比丢弃 LSE 的偏差"
              : model.naiveDeltaCh0 === 0
                ? "仅在 q=0（Z₀=Z₁=4）特例下巧合等于 20"
                : formatMathText(
                    `首通道锁死在 20，偏离真实值 Δ = ${model.naiveDeltaCh0 > 0 ? "+" : ""}${formatMathNumber(model.naiveDeltaCh0)}！`,
                  )}
          </small>
        </div>
      </div>

      <div className="wiki-s2d-legend-bar">
        <RoleLegendChip tone="kv" label="驻卡奇偶 K/V（不跨卡搬动）" palette={palette} />
        <RoleLegendChip tone="partial" label="恒定局部均值 O₀ / O₁" palette={palette} dashed />
        <RoleLegendChip tone="weight" label="对数统计 LSEᵣ → Zᵣ" palette={palette} />
        <RoleLegendChip tone="output" label="LSE 重归一化全局 O" palette={palette} />
      </div>
    </div>
  );
}
