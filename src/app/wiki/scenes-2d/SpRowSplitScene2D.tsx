import { RotateCcw } from "lucide-react";
import { useState } from "react";
import {
  mechanismFrame,
  SP_NORMALIZED,
  SP_PARTIALS,
  SP_PROJECTED,
  SP_RMS,
  SP_SUM,
  SP_TOKENS,
  SP_WEIGHT_COLUMNS,
  spNormalization,
  spProjection,
} from "../scene-parallel-mechanisms";
import { MatrixGroupFrame, OpticalCell, OpticalSectionFrame, RoleLegendChip } from "./MatrixPrimitives";
import { formatMathNumber, useMonographPalette } from "./useMonographPalette";

const CH4 = [0, 1, 2, 3] as const;

export interface SpRowSplitScene2DProps {
  readonly progress: number;
  readonly inspectRow?: number;
  readonly onChangeInspectRow?: (row: number) => void;
  readonly onSeek: (progress: number) => void;
}

export function SpRowSplitScene2D({
  progress,
  inspectRow: controlledRow,
  onChangeInspectRow,
}: SpRowSplitScene2DProps) {
  const palette = useMonographPalette();
  const [localRow, setLocalRow] = useState<number>(0);
  const inspectRow = controlledRow ?? localRow;
  const setInspectRow = (r: number) => {
    setLocalRow(r);
    onChangeInspectRow?.(r);
  };

  const f = mechanismFrame(1, progress);
  const norm = spNormalization(progress);
  const proj = spProjection(progress);
  const rsProgressRows = f.phase > 1 ? 4 : f.phase === 1 ? f.local * 4 : 0;
  const agProgressRows = f.phase > 3 ? 4 : f.phase === 3 ? Math.max(0, (f.local - 0.18) / 0.82) * 4 : 0;
  const rowOwner = Math.floor(inspectRow / 2);
  const inspectRsDone = f.phase > 1 || (f.phase === 1 && rsProgressRows >= inspectRow + 0.62);
  const inspectNormDone =
    f.phase > 2 ||
    (f.phase === 2 &&
      (norm.written[inspectRow]! >= 1 || (norm.rows.includes(inspectRow) && norm.divided === 1)));
  const inspectAgDone = f.phase > 3 || (f.phase === 3 && agProgressRows >= inspectRow + 0.65);
  const inspectProjDone = f.phase === 4 && (progress >= 1 || proj.written[inspectRow]! >= 1);
  const showingFullTensorIntro = f.phase === 0 && f.local < 0.4;

  return (
    <div className="wiki-s2d" data-scene-2d="sequence-parallel">
      <div className="wiki-s2d-toolbar">
        <fieldset className="wiki-s2d-control-group" aria-label="选择追踪的 token 行">
          <span className="wiki-s2d-control-label">追踪 token 行验算：</span>
          {SP_TOKENS.map((tok, r) => (
            <button
              key={tok}
              type="button"
              className="wiki-s2d-keycap"
              aria-pressed={inspectRow === r}
              onClick={() => setInspectRow(r)}
            >
              t{r}「{tok}」（归卡{Math.floor(r / 2)}）
            </button>
          ))}
        </fieldset>
        {inspectRow !== 0 && (
          <button type="button" className="wiki-s2d-reset-btn" onClick={() => setInspectRow(0)}>
            <RotateCcw size={12} />
            复位 t0
          </button>
        )}
      </div>

      <div className="wiki-s2d-equation-bar">
        <code>
          {showingFullTensorIntro ? (
            <>
              完整逻辑激活 [4×4]（行 t0–t3 × 4 通道）准备沿行边界 t1 | t2 切分；当前追踪行 t{inspectRow}「
              {SP_TOKENS[inspectRow]}」（归卡{rowOwner}）
            </>
          ) : f.phase === 0 ? (
            <>
              t{inspectRow}「{SP_TOKENS[inspectRow]}」初态：卡0 部分和 [
              {SP_PARTIALS[0]![inspectRow]!.join(",")}] 与 卡1 部分和 [
              {SP_PARTIALS[1]![inspectRow]!.join(",")}] 尚未归约相加
            </>
          ) : f.phase === 1 ? (
            inspectRsDone ? (
              <>
                t{inspectRow}「{SP_TOKENS[inspectRow]}」Reduce-Scatter 落稳：[
                {SP_PARTIALS[0]![inspectRow]!.join(",")}] + [{SP_PARTIALS[1]![inspectRow]!.join(",")}] ={" "}
                <strong>[{SP_SUM[inspectRow]!.join(",")}]</strong>（归卡{rowOwner} 持有）
              </>
            ) : (
              <>
                t{inspectRow}「{SP_TOKENS[inspectRow]}」Reduce-Scatter 传输中：待两卡部分和落稳后在卡
                {rowOwner} 逐通道相加
              </>
            )
          ) : f.phase === 2 ? (
            inspectNormDone ? (
              <>
                t{inspectRow}「{SP_TOKENS[inspectRow]}」本地 RMSNorm（卡{rowOwner}）：[
                {SP_SUM[inspectRow]!.join(",")}] ÷ RMS({SP_RMS[inspectRow]}) ={" "}
                <strong>[{SP_NORMALIZED[inspectRow]!.map(formatMathNumber).join(",")}]</strong>
              </>
            ) : (
              <>
                t{inspectRow}「{SP_TOKENS[inspectRow]}」本地 RMSNorm（卡{rowOwner}）：正在求均方根 RMS(
                {SP_RMS[inspectRow]}) 并逐通道缩放…
              </>
            )
          ) : f.phase === 3 ? (
            inspectAgDone ? (
              <>
                t{inspectRow}「{SP_TOKENS[inspectRow]}」All-Gather 已落稳：归一化行 [
                {SP_NORMALIZED[inspectRow]!.map(formatMathNumber).join(",")}] 已由卡{rowOwner}{" "}
                复制补齐至另一卡
              </>
            ) : (
              <>
                t{inspectRow}「{SP_TOKENS[inspectRow]}」All-Gather 传输中：卡{rowOwner}{" "}
                正把已归一化行复制发往卡
                {1 - rowOwner}…
              </>
            )
          ) : inspectProjDone ? (
            <>
              t{inspectRow}「{SP_TOKENS[inspectRow]}」全链路：[{SP_PARTIALS[0]![inspectRow]!.join(",")}] + [
              {SP_PARTIALS[1]![inspectRow]!.join(",")}] = <strong>[{SP_SUM[inspectRow]!.join(",")}]</strong> →
              ÷ RMS({SP_RMS[inspectRow]}) ={" "}
              <strong>[{SP_NORMALIZED[inspectRow]!.map(formatMathNumber).join(",")}]</strong> → TP 列切输出 [
              {SP_PROJECTED[inspectRow]!.map((x) => formatMathNumber(+x.toFixed(2))).join(", ")}]
            </>
          ) : (
            <>
              t{inspectRow}「{SP_TOKENS[inspectRow]}」TP 列切投影中：完整归一化行 [
              {SP_NORMALIZED[inspectRow]!.map(formatMathNumber).join(",")}] 正与两卡权重列逐通道点积…
            </>
          )}
        </code>
      </div>

      <div className="wiki-s2d-dual-grid">
        {[0, 1].map((card) => {
          const ownedRows = card === 0 ? [0, 1] : [2, 3];
          return (
            <OpticalSectionFrame
              key={card}
              tone="output"
              palette={palette}
              active
              header={`卡 ${card} · 归一化负责行 [${ownedRows.map((r) => `t${r} ${SP_TOKENS[r]}`).join("、")}]`}
              badge={`TP 权重列 [${SP_WEIGHT_COLUMNS[card]!.map(formatMathNumber).join(",")}]ᵀ`}
            >
              <div className="wiki-s2d-sp-steps">
                <div className="wiki-s2d-sp-stage">
                  <div className="wiki-s2d-sp-stage-head">
                    <strong>① 行切部分和 P{card} [4×4]</strong>
                    <span>沿行边界切开，4 通道完整保留</span>
                  </div>
                  {CH4.map((r) => (
                    <div key={r} className={`wiki-s2d-matrix-row${r === 1 ? " has-row-cut" : ""}`}>
                      <span className="wiki-s2d-row-tag">t{r}</span>
                      <div className="wiki-s2d-vec4">
                        {CH4.map((c) => (
                          <OpticalCell
                            key={c}
                            value={SP_PARTIALS[card]![r]![c]!}
                            tone="partial"
                            palette={palette}
                            partialFrame
                            focused={inspectRow === r}
                            valueClassName="wiki-mechanism-label value"
                            onClick={() => setInspectRow(r)}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="wiki-s2d-sp-stage">
                  <div className="wiki-s2d-sp-stage-head">
                    <strong>② Reduce-Scatter → 本地 RMSNorm [2×4]</strong>
                    <span>仅对本卡 2 行求 ÷ RMS，零跨卡通信</span>
                  </div>
                  {ownedRows.map((r) => {
                    const rsDone = f.phase > 1 || (f.phase === 1 && rsProgressRows >= r + 0.62);
                    const previewed = norm.rows.includes(r) && norm.divided === 1;
                    const committed = norm.written[r]! >= 1;
                    const normDone = f.phase > 2 || (f.phase === 2 && (committed || previewed));
                    const activeVals = normDone ? SP_NORMALIZED[r]! : rsDone ? SP_SUM[r]! : null;
                    return (
                      <div key={r} className="wiki-s2d-sp-norm-row">
                        <span className="wiki-s2d-row-tag">t{r}</span>
                        <MatrixGroupFrame
                          tone={normDone ? "output" : "input"}
                          completion={normDone || rsDone ? "complete" : "empty"}
                          palette={palette}
                          className="wiki-s2d-vec4"
                        >
                          {CH4.map((c) => (
                            <OpticalCell
                              key={c}
                              value={activeVals ? +activeVals[c]!.toFixed(2) : null}
                              tone={normDone ? "output" : "input"}
                              palette={palette}
                              receiving={f.phase === 1 && !rsDone}
                              focused={inspectRow === r}
                              valueClassName="wiki-mechanism-label value"
                              onClick={() => setInspectRow(r)}
                            />
                          ))}
                        </MatrixGroupFrame>
                        <span className="wiki-s2d-rms-chip">
                          {normDone ? `已 ÷ ${SP_RMS[r]}` : rsDone ? `RMS=${SP_RMS[r]}` : "待归约"}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="wiki-s2d-sp-stage">
                  <div className="wiki-s2d-sp-stage-head">
                    <strong>③ All-Gather [4×4] → ④ TP 列切输出</strong>
                    <span>
                      乘{" "}
                      <span
                        className="wiki-s2d-rms-chip"
                        style={{
                          backgroundColor: palette.roles.weight.fill,
                          borderColor: palette.roles.weight.ink,
                        }}
                      >
                        W{card}=[{SP_WEIGHT_COLUMNS[card]!.map(formatMathNumber).join(",")}]ᵀ
                      </span>{" "}
                      得第 {card} 列
                    </span>
                  </div>
                  {[0, 1, 2, 3].map((r) => {
                    const isLocal = Math.floor(r / 2) === card;
                    const localNormCommitted = f.phase > 2 || (f.phase === 2 && norm.written[r]! >= 1);
                    const agReady =
                      f.phase > 3 ||
                      (f.phase === 3 && (isLocal || agProgressRows >= r + 0.65)) ||
                      (f.phase === 2 && isLocal && localNormCommitted);
                    const projDone = f.phase === 4 && (progress >= 1 || proj.written[r]! >= 1);
                    return (
                      <div key={r} className="wiki-s2d-sp-proj-row">
                        <span
                          className="wiki-s2d-row-tag"
                          title={isLocal ? "本卡保留行" : "All-Gather 补齐行"}
                        >
                          t{r}·{isLocal ? "本" : "收"}
                        </span>
                        <div className="wiki-s2d-vec4">
                          {CH4.map((c) => (
                            <OpticalCell
                              key={c}
                              value={agReady ? +SP_NORMALIZED[r]![c]!.toFixed(2) : null}
                              tone="output"
                              palette={palette}
                              receiving={f.phase === 3 && !isLocal && !agReady}
                              focused={inspectRow === r}
                              valueClassName="wiki-mechanism-label value"
                              onClick={() => setInspectRow(r)}
                            />
                          ))}
                        </div>
                        <span className="wiki-s2d-proj-arrow">→</span>
                        <div className="wiki-s2d-vec1">
                          <OpticalCell
                            value={projDone ? +SP_PROJECTED[r]![card]!.toFixed(2) : null}
                            tone="output"
                            palette={palette}
                            receiving={f.phase === 4 && !projDone}
                            focused={inspectRow === r && projDone}
                            valueClassName="wiki-mechanism-label value"
                            onClick={() => setInspectRow(r)}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </OpticalSectionFrame>
          );
        })}
      </div>

      <div className="wiki-s2d-legend-bar">
        <RoleLegendChip tone="partial" label="TP 行切部分和 Pᵣ" palette={palette} dashed />
        <RoleLegendChip tone="input" label="RS 求和后真值" palette={palette} />
        <RoleLegendChip tone="output" label="归一化激活与列切投影输出（本/收标示来源）" palette={palette} />
        <RoleLegendChip tone="weight" label="TP 列并行权重 W₀, W₁" palette={palette} />
      </div>
    </div>
  );
}
