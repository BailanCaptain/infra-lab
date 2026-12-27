import { RotateCcw } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { OFFLOAD_C_DATA, OFFLOAD_DATA } from "../scene-optimization";
import { MatrixGroupFrame, OpticalCell, OpticalSectionFrame, RoleLegendChip } from "./MatrixPrimitives";
import type { Scene2DPlaybackHandle } from "./Scene2DRouter";
import { effectiveOffloadState } from "./scene2dNarrative";
import { useMonographPalette } from "./useMonographPalette";

const KV_HEADERS = ["K₀", "K₁", "V₀", "V₁"] as const;
const NPU_POOL_SAMPLE = [0, 1, 2, 5, 7, 8, 9, 10, 11] as const;

/** Keep DMA progress strictly monotonic: byte copies fill 0..90%, final 90..100% requires completion notification. */
function computeDmaProgressPct(
  notifiedDone: boolean,
  transferring: boolean,
  stageIndex: number,
  travel: number,
  page0Done: boolean,
  page1Done: boolean,
): number {
  if (notifiedDone) return 100;
  if (transferring) return Math.round(((stageIndex + travel) / 2) * 90);
  if (page1Done) return 90;
  if (page0Done) return 45;
  return 0;
}

export interface KvCpuOffloadScene2DProps {
  readonly progress: number;
  readonly holdBarrier?: boolean;
  readonly onChangeHoldBarrier?: (hold: boolean) => void;
  readonly onSeek: (progress: number) => void;
  readonly playbackRef?: RefObject<Scene2DPlaybackHandle | null> | undefined;
}

export function KvCpuOffloadScene2D({
  progress,
  holdBarrier: controlledHold,
  onChangeHoldBarrier,
  onSeek,
  playbackRef,
}: KvCpuOffloadScene2DProps) {
  const palette = useMonographPalette();
  const d2hBarRef = useRef<HTMLDivElement>(null);
  const h2dBarRef = useRef<HTMLDivElement>(null);
  const [localHold, setLocalHold] = useState(false);
  const holdBarrier = controlledHold ?? localHold;
  const setHoldBarrier = (next: boolean) => {
    setLocalHold(next);
    onChangeHoldBarrier?.(next);
  };
  useEffect(() => {
    if (!playbackRef) return;
    playbackRef.current = {
      updateContinuous(nextProgress: number) {
        const nf = effectiveOffloadState(nextProgress, holdBarrier);
        const nfSaving = nf.phase === 1 || nf.phase === 2;
        const nfLoading = nf.allocated && (nf.phase === 5 || nf.phase === 6);
        if (d2hBarRef.current) {
          d2hBarRef.current.style.width = `${computeDmaProgressPct(nf.hostReady, nfSaving, nf.phase - 1, nf.travel, nf.saved[0]!, nf.saved[1]!)}%`;
        }
        if (h2dBarRef.current) {
          h2dBarRef.current.style.width = `${computeDmaProgressPct(nf.ready, nfLoading, nf.phase - 5, nf.travel, nf.loaded[0]!, nf.loaded[1]!)}%`;
        }
      },
    };
    return () => {
      playbackRef.current = null;
    };
  }, [holdBarrier, playbackRef]);
  const f = effectiveOffloadState(progress, holdBarrier);
  const showC = f.reclaimed && !f.allocated;
  const saving = f.phase === 1 || f.phase === 2;
  const loading = f.allocated && (f.phase === 5 || f.phase === 6);

  return (
    <div className="wiki-s2d" data-scene-2d="kv-cpu-offload">
      <div className="wiki-s2d-toolbar">
        <fieldset className="wiki-s2d-control-group" aria-label="整段完成通知屏障实验">
          <span className="wiki-s2d-control-label">完成通知屏障：</span>
          <button
            type="button"
            className="wiki-s2d-keycap"
            data-testid="offload-barrier-release"
            aria-pressed={!holdBarrier}
            onClick={() => setHoldBarrier(false)}
          >
            正常放行整段完成通知
          </button>
          <button
            type="button"
            className="wiki-s2d-keycap"
            data-testid="offload-barrier-hold"
            aria-pressed={holdBarrier}
            onClick={() => {
              setHoldBarrier(true);
              if (progress === 0) onSeek((2 + 0.85) / 8);
            }}
          >
            暂扣整段完成通知（观测字节到达 ≠ 段可用）
          </button>
        </fieldset>
        {holdBarrier && (
          <button type="button" className="wiki-s2d-reset-btn" onClick={() => setHoldBarrier(false)}>
            <RotateCcw size={12} />
            放行通知
          </button>
        )}
      </div>

      <div className="wiki-s2d-address-strip" style={{ borderColor: palette.structLine }}>
        <div className="wiki-s2d-pool-strip">
          <span className="wiki-s2d-pool-label">NPU 显存页带：</span>
          {NPU_POOL_SAMPLE.map((pageId) => {
            const isOld = pageId === 2 || pageId === 7;
            const isNew = pageId === 9 || pageId === 10;
            const activeKv = (isNew && f.allocated) || (isOld && !f.allocated);
            const evictedOld = isOld && f.allocated;
            return (
              <span
                key={pageId}
                className={`wiki-s2d-pool-slot${evictedOld ? " is-freed" : ""}`}
                style={
                  activeKv
                    ? {
                        backgroundColor: palette.roles.kv.fill,
                        borderColor: palette.roles.kv.ink,
                        borderStyle: showC || f.overwriting || (isNew && !f.ready) ? "dashed" : "solid",
                        color: palette.ink,
                        fontWeight: 600,
                      }
                    : evictedOld
                      ? {
                          backgroundColor: palette.roles.pad.fill,
                          borderColor: palette.roles.pad.ink,
                          color: palette.secondary,
                        }
                      : { borderColor: palette.structLine, color: palette.secondary }
                }
              >
                页{pageId}
              </span>
            );
          })}
        </div>
        <span className="wiki-s2d-address-note">
          {f.barrierHeld
            ? f.phase >= 4
              ? "通知持续暂扣：主机槽未登记哈希 → 请求 B 未命中前缀、未分配新页 9,10（点击放行立即恢复）"
              : "通知已暂扣：主机槽字节虽达，未登记块哈希前禁止前缀复用"
            : f.allocated
              ? "页 2,7 已被请求 C 覆写淘汰 → 请求 B 命中主机槽 0,1 后另分新页 9,10"
              : showC
                ? "A 归还后请求 C 立即覆写页 2,7（本地前缀失效，主机段仍完好）"
                : "页 2,7（离散物理页） ↔ 主机槽 0,1（连续逻辑段 Chunk）"}
        </span>
      </div>

      <div className="wiki-s2d-offload-grid">
        <OpticalSectionFrame
          tone="kv"
          palette={palette}
          dashed={(f.allocated && !f.ready) || f.overwriting}
          active
          header="左池 · NPU 设备显存（HBM 按页分配）"
          badge={
            f.allocated
              ? f.ready
                ? "B 新页 9, 10（已就绪）"
                : "B 新页 9, 10（待回装）"
              : showC
                ? "C 已覆盖页 2, 7"
                : f.overwriting
                  ? "C 正在覆写 A 旧页 2, 7"
                  : f.released
                    ? "A 已归还引用"
                    : "A 持有页 2, 7"
          }
        >
          <div className="wiki-s2d-stack">
            {[0, 1].map((pageIdx) => {
              const rows = OFFLOAD_DATA.slice(pageIdx * 2, pageIdx * 2 + 2);
              const cRows = OFFLOAD_C_DATA.slice(pageIdx * 2, pageIdx * 2 + 2);
              const loadActive = f.phase === pageIdx + 5;
              const isLoaded = f.loaded[pageIdx]!;
              const pageWritten = f.allocated ? isLoaded : true;
              const activeRows = f.allocated ? rows : showC ? cRows : rows;
              const ownerTag = f.allocated
                ? "请求 B"
                : showC
                  ? "请求 C"
                  : f.overwriting
                    ? "旧 A → 覆写为 C"
                    : "请求 A";
              const pageLabel = f.allocated
                ? `显存新页 ${[9, 10][pageIdx]}`
                : showC
                  ? `页 ${[2, 7][pageIdx]}（淘汰 A）`
                  : f.overwriting
                    ? `页 ${[2, 7][pageIdx]}（A 旧值覆写中）`
                    : `显存页 ${[2, 7][pageIdx]}`;
              const isPendingCommit = (f.allocated && !f.ready) || f.overwriting;

              return (
                <div
                  key={pageIdx}
                  className="wiki-s2d-block-card"
                  style={{
                    borderColor: isPendingCommit ? palette.roles.partial.ink : palette.structLine,
                    borderStyle: isPendingCommit ? "dashed" : "solid",
                  }}
                >
                  <div className="wiki-s2d-block-head">
                    <strong>
                      <span className="wiki-s2d-owner-chip">{ownerTag}</span> {pageLabel}
                    </strong>
                    <span>
                      {pageWritten
                        ? f.allocated && !f.ready
                          ? "字节已达·等通知"
                          : f.overwriting
                            ? "C 正在覆写 A 旧页"
                            : "有效 KV"
                        : loadActive
                          ? "H2D 写回中"
                          : "空页挂起"}
                    </span>
                  </div>
                  <div className="wiki-s2d-col-headers">
                    <span className="wiki-s2d-row-tag">位置</span>
                    {KV_HEADERS.map((col) => (
                      <span key={col} className="wiki-s2d-colhead wiki-inference-label status">
                        {col}
                      </span>
                    ))}
                  </div>
                  {[0, 1].map((r) => {
                    const pos = pageIdx * 2 + r;
                    return (
                      <div key={r} className="wiki-s2d-matrix-row">
                        <span className="wiki-s2d-row-tag">
                          {showC ? `C·p${pos}` : f.overwriting ? `旧A·p${pos}` : `p${pos}`}
                        </span>
                        <div className="wiki-s2d-vec4">
                          {[0, 1, 2, 3].map((c) => (
                            <OpticalCell
                              key={c}
                              value={pageWritten ? activeRows[r]![c]! : null}
                              tone="kv"
                              palette={palette}
                              partialFrame={isPendingCommit}
                              receiving={(loadActive && !isLoaded) || f.overwriting}
                              valueClassName="wiki-inference-label value"
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </OpticalSectionFrame>

        <div className="wiki-s2d-dma-bridge" style={{ borderColor: palette.structLine }}>
          <div className="wiki-s2d-dma-channel">
            <strong>D2H 保存流</strong>
            <span>页 2,7 → 槽 0,1</span>
            <div className="wiki-s2d-progress-rail">
              <div
                ref={d2hBarRef}
                style={{
                  width: `${computeDmaProgressPct(f.hostReady, saving, f.phase - 1, f.travel, f.saved[0]!, f.saved[1]!)}%`,
                  backgroundColor: palette.roles.kv.ink,
                }}
              />
            </div>
            <small>
              {f.hostReady
                ? "整段完成通知已登记"
                : f.barrierHeld && f.saved[1]
                  ? "通知已暂扣（2/2 页待登记）"
                  : f.saved[1]
                    ? "2/2 页到达 · 等整段通知"
                    : `${f.saved.filter(Boolean).length}/2 页已复制`}
            </small>
          </div>
          <div
            className="wiki-s2d-dma-barrier"
            style={{ borderColor: f.hostReady && !f.barrierHeld ? palette.roles.output.ink : palette.focus }}
          >
            <span>整段哈希屏障</span>
            <strong>
              {f.barrierHeld
                ? "通知已暂扣 (Barrier Held)"
                : f.hostReady
                  ? "段可用 (Chunk Ready)"
                  : "未收齐通知不可复用"}
            </strong>
          </div>
          <div className="wiki-s2d-dma-channel">
            <strong>H2D 回装流</strong>
            <span>槽 0,1 → 新页 9,10</span>
            <div className="wiki-s2d-progress-rail">
              <div
                ref={h2dBarRef}
                style={{
                  width: `${computeDmaProgressPct(f.ready, loading, f.phase - 5, f.travel, f.loaded[0]!, f.loaded[1]!)}%`,
                  backgroundColor: palette.roles.output.ink,
                }}
              />
            </div>
            <small>
              {f.ready
                ? "全组通知已达 · 可恢复 B"
                : f.barrierHeld
                  ? "主机未登记 · H2D 未启动"
                  : f.loaded[1]
                    ? "字节已达 · 等完成通知"
                    : `${f.loaded.filter(Boolean).length}/2 页已搬回`}
            </small>
          </div>
        </div>

        <OpticalSectionFrame
          tone="kv"
          palette={palette}
          dashed={!f.hostReady && (f.saved[0] || saving)}
          active={f.saved[0] || saving}
          header="右池 · CPU 主机内存（DRAM 按段 Chunk 管理）"
          badge={f.hostReady ? "完整段已就绪（常驻可复用）" : `${f.saved.filter(Boolean).length} / 2 页到达`}
        >
          <div className="wiki-s2d-stack">
            {[0, 1].map((slotIdx) => {
              const rows = OFFLOAD_DATA.slice(slotIdx * 2, slotIdx * 2 + 2);
              const saveActive = f.phase === slotIdx + 1;
              const isSaved = f.saved[slotIdx]!;
              const isHostPendingCommit = isSaved && !f.hostReady;
              return (
                <div
                  key={slotIdx}
                  className="wiki-s2d-block-card"
                  style={{
                    borderColor: isHostPendingCommit ? palette.roles.partial.ink : palette.structLine,
                    borderStyle: isHostPendingCommit ? "dashed" : "solid",
                  }}
                >
                  <div className="wiki-s2d-block-head">
                    <strong>
                      主机槽 {slotIdx}（位置 {slotIdx * 2}–{slotIdx * 2 + 1}）
                    </strong>
                    <span>
                      {f.hostReady
                        ? "整段可用"
                        : isSaved
                          ? "字节到达·等整段通知"
                          : saveActive
                            ? "D2H 写入中"
                            : "空闲槽"}
                    </span>
                  </div>
                  <div className="wiki-s2d-col-headers">
                    <span className="wiki-s2d-row-tag">位置</span>
                    {KV_HEADERS.map((col) => (
                      <span key={col} className="wiki-s2d-colhead wiki-inference-label status">
                        {col}
                      </span>
                    ))}
                  </div>
                  {[0, 1].map((r) => (
                    <div key={r} className="wiki-s2d-matrix-row">
                      <span className="wiki-s2d-row-tag">p{slotIdx * 2 + r}</span>
                      <div className="wiki-s2d-vec4">
                        {[0, 1, 2, 3].map((c) => (
                          <OpticalCell
                            key={c}
                            value={isSaved ? rows[r]![c]! : null}
                            tone="kv"
                            palette={palette}
                            partialFrame={isHostPendingCommit}
                            receiving={saveActive && !isSaved}
                            valueClassName="wiki-inference-label value"
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </OpticalSectionFrame>
      </div>

      {f.phase === 7 && (
        <div
          className="wiki-s2d-output-dock"
          style={{ borderColor: f.resumed ? palette.roles.output.ink : palette.focus }}
        >
          <div className="wiki-s2d-output-main">
            <div className="wiki-s2d-output-label">
              <strong>
                {f.barrierHeld
                  ? "整段通知持续暂扣 · 请求 B 未命中主机前缀，未启动回装与 p4 续算"
                  : "请求 B 恢复计算 · 接续写出位置 4 新 K/V"}
              </strong>
              <span>
                {f.barrierHeld
                  ? "主机槽 0,1 字节虽在，未放行登记通知前禁止命中、禁止分新页 9,10 与上核生成 p4"
                  : "页号从 2,7 换成 9,10 不影响前缀内容，主机槽 0,1 原段继续保留"}
              </span>
            </div>
            <div className="wiki-s2d-matrix-row">
              <span className="wiki-s2d-row-tag">p4</span>
              <MatrixGroupFrame
                tone="output"
                completion={f.resumed ? "complete" : "empty"}
                palette={palette}
                className="wiki-s2d-vec4"
              >
                {[0, 1, 2, 3].map((c) => (
                  <OpticalCell
                    key={c}
                    value={f.resumed ? [4, 5, 6, 7][c]! : null}
                    tone="output"
                    palette={palette}
                    receiving={!f.resumed}
                    focused={f.resumed}
                    valueClassName="wiki-inference-label value"
                  />
                ))}
              </MatrixGroupFrame>
            </div>
          </div>
        </div>
      )}

      <div className="wiki-s2d-legend-bar">
        <RoleLegendChip tone="kv" label="KV 缓存页与主机段（请求归属由标签区分）" palette={palette} />
        <RoleLegendChip tone="partial" label="虚线框：字节到达但完成通知未齐" palette={palette} dashed />
        <RoleLegendChip tone="output" label="通知收齐后恢复续算的新步 p4" palette={palette} />
      </div>
    </div>
  );
}
