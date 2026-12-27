import { useState } from "react";
import { inferenceFrame } from "../scene-inference";
import { MatrixGroupFrame, OpticalCell, RoleLegendChip } from "./MatrixPrimitives";
import { QueryVernierControl } from "./QueryVernierControl";
import { type AttentionQueryPreset, computeAttentionDcpModel, formatExactMassOrZ } from "./scene2dMath";
import { formatMathNumber, useMonographPalette } from "./useMonographPalette";

const CH4 = [0, 1, 2, 3] as const;
const POS8 = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const Q_DESC: Record<AttentionQueryPreset, string> = {
  2: "（默认算例）",
  0: "（等权）",
  "-2": "（奇偶翻转）",
};

export interface AttentionQkvScene2DProps {
  readonly progress: number;
  readonly q0: AttentionQueryPreset;
  readonly focusCh?: number;
  readonly onChangeQ0: (next: AttentionQueryPreset) => void;
  readonly onChangeFocusCh?: (ch: number) => void;
  readonly onSeek: (progress: number) => void;
}

export function AttentionQkvScene2D({
  progress,
  q0,
  focusCh: controlledFocusCh,
  onChangeQ0,
  onChangeFocusCh,
  onSeek,
}: AttentionQkvScene2DProps) {
  const palette = useMonographPalette();
  const [localFocusCh, setLocalFocusCh] = useState<number>(0);
  const focusCh = controlledFocusCh ?? localFocusCh;
  const setFocusCh = (ch: number) => {
    setLocalFocusCh(ch);
    onChangeFocusCh?.(ch);
  };
  const model = computeAttentionDcpModel(q0);
  const f = inferenceFrame(0, progress);
  const activeRow = Math.min(7, Math.floor(f.local * 8));
  const rowLocal = f.local * 8 - activeRow;
  const scoredRows = f.phase > 1 ? 8 : f.phase === 1 ? activeRow + Number(rowLocal >= 0.45) : 0;
  const rowSettled = rowLocal >= 0.78;
  const settledRows = f.phase > 3 ? 8 : f.phase === 3 ? activeRow + Number(rowSettled) : 0;

  const partialOut = [0, 1, 2, 3].map((c) =>
    model.rowContributions.slice(0, settledRows).reduce((s, r) => s + r[c]!, 0),
  );
  const isModified = q0 !== 2 || focusCh !== 0;

  return (
    <div className="wiki-s2d" data-scene-2d="attention-qkv">
      <QueryVernierControl
        q0={q0}
        testIdPrefix="attn"
        ariaLabel="调整查询向量 Q₇ 首通道 q"
        label="查询 Q₇ = [q, 0, 0, 0]："
        descriptions={Q_DESC}
        showReset={isModified}
        onSelect={(preset) => {
          onChangeQ0(preset);
          if (progress === 0) onSeek(1);
        }}
        onReset={() => {
          setFocusCh(0);
          onChangeQ0(2);
        }}
      />

      <div className="wiki-s2d-query-strip">
        <div className="wiki-s2d-query-box">
          <span className="wiki-s2d-tag">本卡 NPU 0 · 单头位置 7 查询</span>
          <div className="wiki-s2d-inline-vec">
            <strong>Q₇ [1×4]</strong>
            {CH4.map((c) => (
              <OpticalCell key={c} value={model.query[c]!} tone="input" palette={palette} focused={c === 0} />
            ))}
          </div>
        </div>
        <svg className="wiki-s2d-flow-arrow" viewBox="0 0 132 32" aria-hidden="true">
          <line x1="4" y1="16" x2="122" y2="16" stroke={palette.comm} strokeWidth="1.8" />
          <polygon points="128,16 119,11 119,21" fill={palette.comm} />
          <text x="64" y="11" textAnchor="middle" fill={palette.secondary} fontSize="12.5">
            ÷ √dₖ (= 2) → exp
          </text>
        </svg>
        <div className="wiki-s2d-stat-pill">
          <span>全局原始总份数 Z = ∑ mᵢ</span>
          <strong>{f.phase >= 2 ? formatExactMassOrZ(model.totalMass) : "待累加"}</strong>
        </div>
      </div>

      <div className="wiki-s2d-table-wrap">
        <table className="wiki-s2d-attn-table" aria-label="八位置单头注意力逐行贡献矩阵">
          <thead>
            <tr>
              <th>历史位置</th>
              <th>K [8×4] · 匹配键</th>
              <th>原始份数 mᵢ</th>
              <th>占比 αᵢ = mᵢ / Z</th>
              <th>V [8×4] · 内容值</th>
              <th>本行贡献 αᵢ · Vᵢ</th>
            </tr>
          </thead>
          <tbody>
            {POS8.map((i) => {
              const kRow = model.keys[i]!;
              const scored =
                f.phase > 1 || (f.phase === 1 && (i < activeRow || (i === activeRow && rowLocal >= 0.45)));
              const scoreReceiving = f.phase === 1 && i === activeRow && !scored;
              const normalized = f.phase >= 2;
              const rowContributing = f.phase === 3 && i === activeRow && rowLocal >= 0.2 && !rowSettled;
              const rowDone =
                f.phase > 3 || (f.phase === 3 && (i < activeRow || (i === activeRow && rowSettled)));
              const isFocusRow = (f.phase === 1 || f.phase === 3) && i === activeRow && settledRows < 8;
              const sharePct = +(model.weights[i]! * 100).toFixed(2);

              return (
                <tr key={i} className={isFocusRow ? "is-active-row" : undefined}>
                  <td className="wiki-s2d-pos-cell">
                    <strong>p{i}</strong>
                    <span>
                      「{model.tokens[i]}」· {i % 2 === 0 ? "偶" : "奇"}
                    </span>
                  </td>
                  <td>
                    <div className="wiki-s2d-vec4">
                      {CH4.map((c) => (
                        <OpticalCell
                          key={c}
                          value={+kRow[c]!.toFixed(2)}
                          tone="kv"
                          palette={palette}
                          focused={isFocusRow && f.phase === 1 && c === 0}
                        />
                      ))}
                    </div>
                  </td>
                  <td>
                    <div className="wiki-s2d-vec1">
                      <OpticalCell
                        value={scored ? formatExactMassOrZ(model.masses[i]!) : null}
                        tone="partial"
                        palette={palette}
                        partialFrame
                        receiving={scoreReceiving}
                      />
                    </div>
                  </td>
                  <td className="wiki-s2d-share-cell">
                    {normalized ? (
                      <div className="wiki-s2d-share-meter">
                        <span className="wiki-s2d-share-frac">{model.weightTexts[i]}</span>
                        <div className="wiki-s2d-share-track" style={{ borderColor: palette.structLine }}>
                          <div
                            className="wiki-s2d-share-fill"
                            style={{
                              width: `${Math.min(100, model.weights[i]! * 400)}%`,
                              backgroundColor: palette.roles.weight.ink,
                            }}
                          />
                        </div>
                        <small>{sharePct}%</small>
                      </div>
                    ) : (
                      <span className="wiki-s2d-muted-slot">待归一化</span>
                    )}
                  </td>
                  <td>
                    <div className="wiki-s2d-vec4">
                      {CH4.map((c) => (
                        <OpticalCell
                          key={c}
                          value={model.values[i]![c]!}
                          tone="kv"
                          palette={palette}
                          focused={c === focusCh && (rowContributing || settledRows === 8)}
                        />
                      ))}
                    </div>
                  </td>
                  <td>
                    <div className="wiki-s2d-vec4">
                      {CH4.map((c) => (
                        <OpticalCell
                          key={c}
                          value={
                            rowDone || rowContributing ? +model.rowContributions[i]![c]!.toFixed(2) : null
                          }
                          tone={rowDone ? "output" : "partial"}
                          palette={palette}
                          partialFrame={!rowDone}
                          receiving={f.phase === 3 && i === activeRow && rowLocal < 0.2}
                          focused={c === focusCh && rowDone}
                        />
                      ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="wiki-s2d-output-dock" style={{ borderColor: palette.roles.output.ink }}>
        <div className="wiki-s2d-output-main">
          <div className="wiki-s2d-output-label">
            <strong>合成上下文 O = ∑ αᵢ Vᵢ [1×4]</strong>
            <span>
              {settledRows === 8
                ? "点击任一输出通道切换逐列验算"
                : f.phase === 3
                  ? `已汇入 ${settledRows} / 8 行贡献（全部落稳后定稿）`
                  : "等待第 4 步按占比累加 V"}
            </span>
          </div>
          <MatrixGroupFrame
            tone="output"
            completion={settledRows === 8 ? "complete" : settledRows > 0 ? "partial" : "empty"}
            palette={palette}
            className="wiki-s2d-vec4"
          >
            {CH4.map((c) => (
              <OpticalCell
                key={c}
                value={settledRows > 0 ? +partialOut[c]!.toFixed(2) : null}
                tone={settledRows === 8 ? "output" : "partial"}
                palette={palette}
                partialFrame={settledRows > 0 && settledRows < 8}
                receiving={f.phase === 3 && settledRows === 0}
                focused={settledRows === 8 && focusCh === c}
                title={`点击追踪输出通道 ${c}`}
                onClick={() => setFocusCh(c)}
              />
            ))}
          </MatrixGroupFrame>
        </div>
        <div className="wiki-s2d-equation-bar">
          <code>
            {settledRows === 8 ? (
              <>
                通道 {focusCh}：偶行 4×({model.weightTexts[0]})×均值{" "}
                {formatMathNumber(model.cards[0]!.localOutput[focusCh]!)} + 奇行 4×({model.weightTexts[1]})
                ×均值 {formatMathNumber(model.cards[1]!.localOutput[focusCh]!)} ={" "}
                <strong>{formatMathNumber(model.mergedOutput[focusCh]!)}</strong>
                {"  "}· 整表 O = [{model.mergedOutput.map(formatMathNumber).join(", ")}]
              </>
            ) : f.phase === 3 ? (
              <>
                通道 {focusCh} 累加中（已汇入 {settledRows}/8 行）：当前累计 ={" "}
                <strong>{formatMathNumber(+partialOut[focusCh]!.toFixed(2))}</strong> · 暂存行 [
                {partialOut.map((v) => formatMathNumber(+v.toFixed(2))).join(", ")}]
              </>
            ) : f.phase === 2 ? (
              <>
                全局归一化完成：Z = ∑ mᵢ = {formatExactMassOrZ(model.totalMass)} → 偶行占比{" "}
                {model.weightTexts[0]}，奇行占比 {model.weightTexts[1]}（等待第 4 步按占比累加 V）
              </>
            ) : f.phase === 1 ? (
              <>
                逐行匹配评分中（已算 {scoredRows}/8 行）：偶行份数 {formatExactMassOrZ(model.masses[0]!)}
                ，奇行份数 {formatExactMassOrZ(model.masses[1]!)}（待汇总 Z）
              </>
            ) : (
              <>
                初始态：Q₇ = [{formatMathNumber(q0)}, 0, 0, 0] 待与 8 行 K 点积评分（推进时间轴查看 αᵢ 与合成
                O）
              </>
            )}
          </code>
        </div>
      </div>

      <div className="wiki-s2d-legend-bar">
        <RoleLegendChip tone="input" label="查询 Q" palette={palette} />
        <RoleLegendChip tone="kv" label="历史 K / V" palette={palette} />
        <RoleLegendChip tone="partial" label="未归一化份数 mᵢ" palette={palette} dashed />
        <RoleLegendChip tone="weight" label="Softmax 占比 αᵢ" palette={palette} />
        <RoleLegendChip tone="output" label="加权输出 O" palette={palette} />
      </div>
    </div>
  );
}
