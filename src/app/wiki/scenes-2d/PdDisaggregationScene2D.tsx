import { RotateCcw } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { inferenceFrame, pdStageStatus } from "../scene-inference";
import { MatrixGroupFrame, OpticalCell, OpticalSectionFrame, RoleLegendChip } from "./MatrixPrimitives";
import type { Scene2DPlaybackHandle } from "./Scene2DRouter";
import type { PdArchMode } from "./scene2dState";
import { useMonographPalette } from "./useMonographPalette";

const PD_POOL_IDS = Array.from({ length: 14 }, (_, i) => i);
const PD_S3_STATE = [12, 8, 4, 2] as const;
const PD_S4_STATE = [15, 10, 6, 3] as const;
const PD_BLOCK_ROWS = [
  [
    [1, 2, 3, 4],
    [2, 3, 4, 5],
  ],
  [
    [3, 4, 5, 6],
    [4, 5, 6, 7],
  ],
] as const;

export interface PdDisaggregationScene2DProps {
  readonly progress: number;
  readonly archMode?: PdArchMode;
  readonly onChangeArchMode?: (mode: PdArchMode) => void;
  readonly onSeek: (progress: number) => void;
  readonly playbackRef?: RefObject<Scene2DPlaybackHandle | null> | undefined;
}

export function PdDisaggregationScene2D({
  progress,
  archMode: controlledArchMode,
  onChangeArchMode,
  onSeek: _onSeek,
  playbackRef,
}: PdDisaggregationScene2DProps) {
  const palette = useMonographPalette();
  const lane0BarRef = useRef<HTMLDivElement>(null);
  const lane1BarRef = useRef<HTMLDivElement>(null);
  const lane2BarRef = useRef<HTMLDivElement>(null);
  const [localArchMode, setLocalArchMode] = useState<PdArchMode>("attention");
  const archMode = controlledArchMode ?? localArchMode;
  const setArchMode = (next: PdArchMode) => {
    setLocalArchMode(next);
    onChangeArchMode?.(next);
  };
  useEffect(() => {
    if (!playbackRef) return;
    playbackRef.current = {
      updateContinuous(nextProgress: number) {
        const nf = inferenceFrame(2, nextProgress);
        const npd = pdStageStatus(nextProgress);
        if (lane0BarRef.current) {
          lane0BarRef.current.style.width = `${npd.received[0] ? 100 : nf.phase === 2 ? Math.round(nf.travel * 100) : 0}%`;
        }
        if (lane1BarRef.current) {
          lane1BarRef.current.style.width = `${npd.received[1] ? 100 : nf.phase === 3 ? Math.round(nf.travel * 100) : 0}%`;
        }
        if (lane2BarRef.current) {
          lane2BarRef.current.style.width = `${npd.released ? 100 : nf.phase === 4 ? Math.round(nf.travel * 100) : 0}%`;
        }
      },
    };
    return () => {
      playbackRef.current = null;
    };
  }, [playbackRef]);
  const isHybrid = archMode === "hybrid";
  const f = inferenceFrame(2, progress);
  const pd = pdStageStatus(progress);

  const pSourceBlocks = [7, 12] as const;
  const dDestBlocks = [3, 5] as const;

  return (
    <div className="wiki-s2d" data-scene-2d="pd-disaggregation">
      <div className="wiki-s2d-toolbar">
        <fieldset className="wiki-s2d-control-group" aria-label="交接点状态边界对照">
          <span className="wiki-s2d-control-label">交接点架构分支：</span>
          <button
            type="button"
            className="wiki-s2d-keycap"
            data-testid="pd-mode-attention"
            aria-pressed={archMode === "attention"}
            onClick={() => setArchMode("attention")}
          >
            纯注意力（P 算满 p0..p3 · D 退 1 格重算 p3）
          </button>
          <button
            type="button"
            className="wiki-s2d-keycap"
            data-testid="pd-mode-hybrid"
            aria-pressed={archMode === "hybrid"}
            onClick={() => setArchMode("hybrid")}
          >
            混合递推状态（P 停在 p2 交 S₃ · D 单次算 p3→S₄）
          </button>
        </fieldset>
        {archMode !== "attention" && (
          <button type="button" className="wiki-s2d-reset-btn" onClick={() => setArchMode("attention")}>
            <RotateCcw size={12} />
            复位纯注意力
          </button>
        )}
      </div>

      <OpticalSectionFrame
        tone={pd.released ? "pad" : "kv"}
        palette={palette}
        dashed={pd.released}
        active={!pd.released}
        header={
          isHybrid
            ? "上泳道 · Prefill 实例（P 池 #0..#13 + 定长递推状态 S₃）"
            : "上泳道 · Prefill 实例（P 池独立块空间 #0..#13）"
        }
        badge={
          pd.released
            ? isHybrid
              ? "已收完成通知 · 源块 #7,#12 与 S₃ 缓冲已释放"
              : "已收完成通知 · 源块 #7, #12 已释放归池"
            : f.phase === 4
              ? "等待 D 完成通知后才释放源端"
              : isHybrid
                ? "停在 p3 更新前 · 押住 KV(p0..p2) 与 S₃"
                : "传输押块持有中（延迟归还）"
        }
      >
        <section className="wiki-s2d-pool-strip" aria-label="P 实例物理块号带">
          <span className="wiki-s2d-pool-label">P 池块号：</span>
          {PD_POOL_IDS.map((id) => {
            const isTarget = id === 7 || id === 12;
            return (
              <span
                key={id}
                className={`wiki-s2d-pool-slot${isTarget ? (pd.released ? " is-freed" : " is-held") : ""}`}
                style={
                  isTarget
                    ? {
                        backgroundColor: pd.released ? palette.roles.pad.fill : palette.roles.kv.fill,
                        borderColor: pd.released ? palette.roles.pad.ink : palette.roles.kv.ink,
                        color: palette.ink,
                      }
                    : { borderColor: palette.structLine, color: palette.secondary }
                }
              >
                #{id}
              </span>
            );
          })}
        </section>

        <div className="wiki-s2d-block-pair">
          {pSourceBlocks.map((blockId, idx) => (
            <div key={blockId} className="wiki-s2d-block-card" style={{ borderColor: palette.structLine }}>
              <div className="wiki-s2d-block-head">
                <strong>P 源块 #{blockId}</strong>
                <span>
                  {pd.released
                    ? "空闲可再分配"
                    : pd.received[idx]
                      ? "D 已读完 · 等完成通知释放"
                      : f.phase === idx + 2
                        ? "正在被 D 远端读取"
                        : "押块保留"}
                </span>
              </div>
              <div className="wiki-s2d-col-headers">
                <span className="wiki-s2d-row-tag">位置</span>
                {["K₀", "K₁", "V₀", "V₁"].map((h) => (
                  <span key={h} className="wiki-s2d-minihead">
                    {h}
                  </span>
                ))}
              </div>
              {PD_BLOCK_ROWS[idx]!.map((rowVals, r) => {
                const pos = idx * 2 + r;
                const hybridSkipped = isHybrid && pos === 3;
                return (
                  <div key={pos} className="wiki-s2d-matrix-row">
                    <span className="wiki-s2d-row-tag">p{pos}</span>
                    <div className="wiki-s2d-vec4">
                      {[0, 1, 2, 3].map((c) => (
                        <OpticalCell
                          key={c}
                          value={hybridSkipped ? null : rowVals[c]!}
                          tone={pd.released ? "pad" : "kv"}
                          palette={palette}
                          partialFrame={pd.released}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
              {isHybrid && idx === 1 && (
                <div className="wiki-s2d-matrix-row">
                  <span className="wiki-s2d-row-tag">S₃</span>
                  <MatrixGroupFrame
                    tone="partial"
                    completion="partial"
                    palette={palette}
                    className="wiki-s2d-vec4"
                  >
                    {[0, 1, 2, 3].map((c) => (
                      <OpticalCell
                        key={c}
                        value={PD_S3_STATE[c]!}
                        tone={pd.released ? "pad" : "partial"}
                        palette={palette}
                        partialFrame
                      />
                    ))}
                  </MatrixGroupFrame>
                </div>
              )}
            </div>
          ))}
        </div>
      </OpticalSectionFrame>

      <div className="wiki-s2d-corridor" style={{ borderColor: palette.structLine }}>
        <div className="wiki-s2d-corridor-lane">
          <span className="wiki-s2d-corridor-title">RoCE RDMA 批量拉取 ①</span>
          <code>P#7 → D#3（p0, p1）</code>
          <div className="wiki-s2d-progress-rail">
            <div
              ref={lane0BarRef}
              style={{
                width: `${pd.received[0] ? 100 : f.phase === 2 ? Math.round(f.travel * 100) : 0}%`,
                backgroundColor: palette.comm,
              }}
            />
          </div>
          <small>{pd.received[0] ? "已落稳 D#3" : f.phase === 2 ? "D 主动直读传输中…" : "待拉取"}</small>
        </div>
        <div className="wiki-s2d-corridor-lane">
          <span className="wiki-s2d-corridor-title">RoCE RDMA 批量拉取 ②</span>
          <code>{isHybrid ? "P#12 → D#5（p2 KV + 状态 S₃）" : "P#12 → D#5（p2, p3）"}</code>
          <div className="wiki-s2d-progress-rail">
            <div
              ref={lane1BarRef}
              style={{
                width: `${pd.received[1] ? 100 : f.phase === 3 ? Math.round(f.travel * 100) : 0}%`,
                backgroundColor: palette.comm,
              }}
            />
          </div>
          <small>
            {pd.received[1]
              ? isHybrid
                ? "p2 KV 与 S₃ 已落稳 D"
                : "已落稳 D#5"
              : f.phase === 3
                ? "D 主动直读传输中…"
                : "待拉取"}
          </small>
        </div>
        <div className="wiki-s2d-corridor-lane">
          <span className="wiki-s2d-corridor-title">反向传输完成通知</span>
          <code>D → P 完成信号（仅管释放源端）</code>
          <div className="wiki-s2d-progress-rail">
            <div
              ref={lane2BarRef}
              style={{
                width: `${pd.released ? 100 : f.phase === 4 ? Math.round(f.travel * 100) : 0}%`,
                backgroundColor: palette.roles.output.ink,
              }}
            />
          </div>
          <small>
            {pd.released
              ? "通知已达 · P 放块（读成功才续算）"
              : f.phase === 4
                ? "发送完成通知中（失败亦须通知防押块）…"
                : "拉取结束后触发"}
          </small>
        </div>
      </div>

      <OpticalSectionFrame
        tone={pd.resumed ? "output" : "kv"}
        palette={palette}
        active={pd.allocated}
        header={
          isHybrid
            ? "下泳道 · Decode 实例（D 池 #0..#13 · D#3≠P#7 + 递推状态槽）"
            : "下泳道 · Decode 实例（D 池独立块空间 #0..#13 · D#3≠P#7）"
        }
        badge={
          pd.resumed
            ? isHybrid
              ? "单次算完 p3（S₃→S₄）· 产出首词进入 Decode"
              : "p3 重算完成 · 产出首 token 进入 Decode"
            : pd.recomputing
              ? isHybrid
                ? "正在 S₃ 上单次更新 p3 → S₄ 求首词 logits"
                : "正在重算末位 p3 获取首 token logits"
              : pd.queued
                ? isHybrid
                  ? "p0..p2 KV 与 S₃ 就绪 · 已重新入队待调度"
                  : "远端 KV 已收齐 · 请求重新入队待上核"
                : pd.allocated
                  ? isHybrid
                    ? "块 #3,#5 与 S₃ 槽已备好（WAITING_FOR_REMOTE_KVS）"
                    : "目的块 #3, #5 已就绪（WAITING_FOR_REMOTE_KVS）"
                  : "等待调度器分配目的块"
        }
      >
        <section className="wiki-s2d-pool-strip" aria-label="D 实例物理块号带">
          <span className="wiki-s2d-pool-label">D 池块号：</span>
          {PD_POOL_IDS.map((id) => {
            const isDest = id === 3 || id === 5;
            return (
              <span
                key={id}
                className={`wiki-s2d-pool-slot${isDest && pd.allocated ? " is-held" : ""}`}
                style={
                  isDest && pd.allocated
                    ? {
                        backgroundColor: pd.resumed ? palette.roles.output.fill : palette.roles.kv.fill,
                        borderColor: pd.resumed ? palette.roles.output.ink : palette.roles.kv.ink,
                        color: palette.ink,
                      }
                    : { borderColor: palette.structLine, color: palette.secondary }
                }
              >
                #{id}
              </span>
            );
          })}
        </section>
        <div className="wiki-s2d-block-pair">
          {dDestBlocks.map((blockId, idx) => {
            const arrived = pd.received[idx]!;
            const pulling = f.phase === idx + 2 && !arrived;
            return (
              <div key={blockId} className="wiki-s2d-block-card" style={{ borderColor: palette.structLine }}>
                <div className="wiki-s2d-block-head">
                  <strong>
                    D 目的块 #{blockId}（接 P#{pSourceBlocks[idx]}）
                  </strong>
                  <span>
                    {arrived
                      ? "历史副本已落稳"
                      : pulling
                        ? "接收远端 KV 中…"
                        : pd.allocated
                          ? "空槽待收"
                          : "未分配"}
                  </span>
                </div>
                <div className="wiki-s2d-col-headers">
                  <span className="wiki-s2d-row-tag">位置</span>
                  {["K₀", "K₁", "V₀", "V₁"].map((h) => (
                    <span key={h} className="wiki-s2d-minihead">
                      {h}
                    </span>
                  ))}
                </div>
                {PD_BLOCK_ROWS[idx]!.map((rowVals, r) => {
                  const pos = idx * 2 + r;
                  const isLastToken = pos === 3;
                  const showRecompute = isLastToken && (pd.recomputing || pd.resumed);
                  const written = arrived && !(isHybrid && isLastToken && !pd.resumed);
                  return (
                    <div key={pos} className="wiki-s2d-matrix-row">
                      <span className="wiki-s2d-row-tag">
                        p{pos}
                        {isLastToken && f.phase === 5 ? "*" : ""}
                      </span>
                      <div className="wiki-s2d-vec4">
                        {[0, 1, 2, 3].map((c) => (
                          <OpticalCell
                            key={c}
                            value={written ? rowVals[c]! : null}
                            tone={showRecompute ? "output" : "kv"}
                            palette={palette}
                            receiving={pd.allocated && !written}
                            focused={showRecompute}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
                {isHybrid && idx === 1 && (
                  <div className="wiki-s2d-matrix-row">
                    <span className="wiki-s2d-row-tag">{pd.resumed ? "S₄" : "S₃"}</span>
                    <MatrixGroupFrame
                      tone={pd.resumed ? "output" : "partial"}
                      completion={pd.resumed ? "complete" : arrived ? "partial" : "empty"}
                      palette={palette}
                      className="wiki-s2d-vec4"
                    >
                      {[0, 1, 2, 3].map((c) => (
                        <OpticalCell
                          key={c}
                          value={pd.resumed ? PD_S4_STATE[c]! : arrived ? PD_S3_STATE[c]! : null}
                          tone={pd.resumed ? "output" : "partial"}
                          palette={palette}
                          partialFrame={!pd.resumed}
                          receiving={pd.allocated && !arrived}
                          focused={pd.recomputing || pd.resumed}
                        />
                      ))}
                    </MatrixGroupFrame>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="wiki-s2d-footnote">
          {isHybrid
            ? "混合递推状态边界：定长状态 S（图中 S₃ / S₄ 数值为教学示意）无法从 S₄ 倒退回 S₃，故 P 停在 p2 交出 S₃，D 仅对 p3 执行一次 S₃→S₄ 更新并采样首词。"
            : "纯注意力交接边界：KV 不含词表打分 logits，故 P 算满 p0..p3，D 收齐后将已算进度退回 1 格重算 p3 并采样首词。"}
        </div>
      </OpticalSectionFrame>

      <div className="wiki-s2d-legend-bar">
        <RoleLegendChip tone="kv" label="实例本地 KV 物理块" palette={palette} />
        <RoleLegendChip tone="pad" label="收到完成通知后已释放源块" palette={palette} dashed />
        <RoleLegendChip
          tone="output"
          label={isHybrid ? "D 端承接 S₃ 单次更新 p3→S₄ 与首词恢复" : "D 端末位重算 p3 与首词恢复"}
          palette={palette}
        />
      </div>
    </div>
  );
}
