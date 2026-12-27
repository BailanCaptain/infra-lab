import { RotateCcw } from "lucide-react";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import {
  COLLECTIVE_INPUT,
  COLLECTIVE_STEPS,
  COLLECTIVE_SUM,
  COLLECTIVES,
  collectiveFrame,
  collectiveInputs,
  collectiveSeconds,
  RANKS,
} from "../scene-collective";
import { MatrixGroupFrame, OpticalCell, RoleLegendChip } from "./MatrixPrimitives";
import type { Scene2DPlaybackHandle } from "./Scene2DRouter";
import type { CollectiveSelection } from "./scene2dState";
import { useMonographPalette } from "./useMonographPalette";

const TRIAD_META = [
  ["rank 0 单根卡", "原样复制", "四卡同拿 [1,2,3,4]"],
  ["rank 0 单根卡", "按卡切块分发", "每卡各得 1 块"],
  ["四卡各出 1 块", "原样拼接", "仅根卡 rank 0 收齐"],
  ["四卡各出 1 块", "原样拼接", "四卡均收齐 [1,2,3,4]"],
  ["四卡各出 4 块", "按位置 SUM 相加", "仅根卡得 [1111..4444]"],
  ["四卡各出 4 块", "按位置 SUM 相加", "每卡各留 1 块归约值"],
  ["四卡各出 4 块", "先归约分片再收集", "四卡同拿 [1111..4444]"],
  ["四卡各出 4 块", "第 j 块发往 rank j", "按源 rank 重排（矩阵转置）"],
  ["四卡各出 4 块", "前 3 轮累加 · 后 3 轮复制", "逻辑环 6 轮后四卡同拿全集"],
] as const;

export interface CollectiveCommScene2DProps {
  readonly kind: number;
  readonly progress: number;
  readonly selection?: CollectiveSelection | null;
  readonly onChangeSelection?: (sel: CollectiveSelection | null) => void;
  readonly onSeek: (progress: number) => void;
  readonly playbackRef?: RefObject<Scene2DPlaybackHandle | null> | undefined;
}

function sampleCubic(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

const rankX = (r: number) => 85 + r * 150;

function ringPointAt(from: number, to: number, u: number): [number, number] {
  if (from === 3 && to === 0) {
    return [sampleCubic(rankX(3), rankX(3), rankX(0), rankX(0), u), sampleCubic(54, 78, 78, 54, u)];
  }
  const x1 = rankX(from) + 36;
  const x2 = rankX(to) - 36;
  return [x1 + (x2 - x1) * u, 38];
}

export function CollectiveCommScene2D({
  kind,
  progress,
  selection: controlledSel,
  onChangeSelection,
  onSeek,
  playbackRef,
}: CollectiveCommScene2DProps) {
  const palette = useMonographPalette();
  const ringArrowId = `s2d-ring-arrow-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const transferDotsRef = useRef<Map<string, SVGCircleElement>>(new Map());
  const [localSel, setLocalSel] = useState<CollectiveSelection | null>(null);
  const rawSelection = controlledSel !== undefined ? controlledSel : localSel;
  const selection = rawSelection?.mode === "cell" && kind !== 7 ? null : rawSelection;
  const setSelection = (next: CollectiveSelection | null) => {
    setLocalSel(next);
    onChangeSelection?.(next);
  };

  const lesson = COLLECTIVES[kind]!;
  const steps = COLLECTIVE_STEPS[kind]!;
  const f = collectiveFrame(kind, progress);
  const initial = collectiveInputs(kind);
  const triad = TRIAD_META[kind]!;
  const seekAction = (action: number, frac = 0.02) =>
    onSeek(
      action < 0 ? 0 : action >= steps.length ? 1 : (4 + (action + frac) * 3.6) / collectiveSeconds(kind),
    );

  const recvSlots = RANKS.map(() => new Set<number>());
  const arrivedMap = RANKS.map(() => [null, null, null, null] as (number | null)[]);
  const arrivedOpMap = RANKS.map(() => [null, null, null, null] as ("copy" | "sum" | null)[]);
  if (f.current && !f.applied) {
    for (const t of f.current.transfers) {
      t.targets.forEach((slot, idx) => {
        recvSlots[t.to]!.add(slot);
        arrivedOpMap[t.to]![slot] = t.operation;
        if (f.arrived) arrivedMap[t.to]![slot] = t.values[idx]!;
      });
    }
  }

  const toggleBlock = (b: number) => {
    if (selection?.mode === "block" && selection.block === b) setSelection(null);
    else setSelection({ mode: "block", block: b });
  };

  const clickInputCell = (r: number, b: number) => {
    if (kind === 7) {
      const val = initial[r]![b] ?? 0;
      if (selection?.mode === "cell" && selection.sourceRank === r && selection.sourceSlot === b) {
        setSelection(null);
      } else {
        setSelection({
          mode: "cell",
          sourceRank: r,
          sourceSlot: b,
          targetRank: b,
          targetSlot: r,
          value: val,
        });
      }
      return;
    }
    toggleBlock(b);
  };

  const clickOutputCell = (r: number, b: number) => {
    if (kind === 7) {
      const val = initial[b]![r] ?? 0;
      if (selection?.mode === "cell" && selection.targetRank === r && selection.targetSlot === b) {
        setSelection(null);
      } else {
        setSelection({
          mode: "cell",
          sourceRank: b,
          sourceSlot: r,
          targetRank: r,
          targetSlot: b,
          value: val,
        });
      }
      return;
    }
    toggleBlock(b);
  };

  const isInputFocused = (r: number, b: number) =>
    selection?.mode === "cell"
      ? selection.sourceRank === r && selection.sourceSlot === b
      : selection?.mode === "block" && selection.block === b;

  const isOutputFocused = (r: number, b: number) =>
    selection?.mode === "cell"
      ? selection.targetRank === r && selection.targetSlot === b
      : selection?.mode === "block" && (kind === 7 ? selection.block === r : selection.block === b);

  useEffect(() => {
    if (!playbackRef) return;
    playbackRef.current = {
      updateContinuous(nextProgress: number) {
        const nf = collectiveFrame(kind, nextProgress);
        const transfers = nf.current?.transfers;
        if (!transfers) return;
        const u = nf.arrived ? 1 : Math.max(kind === 8 ? 0.08 : 0.12, nf.travel);
        for (let i = 0; i < transfers.length; i += 1) {
          const t = transfers[i]!;
          const dot = transferDotsRef.current.get(`${t.from}-${t.to}`);
          if (!dot) continue;
          if (kind === 8) {
            if (nf.action < 4) continue;
            const [rx, ry] = ringPointAt(t.from, t.to, u);
            dot.setAttribute("cx", String(rx));
            dot.setAttribute("cy", String(ry));
            continue;
          }
          const x1 = 85 + t.from * 150;
          const x2 = 85 + t.to * 150;
          const isLocal = t.from === t.to;
          const dotX = isLocal ? x1 : sampleCubic(x1, x1, x2, x2, u);
          const dotY = isLocal ? 26 + 38 * u : sampleCubic(26, 45, 49, 66, u);
          dot.setAttribute("cx", String(dotX));
          dot.setAttribute("cy", String(dotY));
        }
      },
    };
    return () => {
      playbackRef.current = null;
    };
  }, [kind, playbackRef]);

  return (
    <div className="wiki-s2d" data-scene-2d="collective-communication">
      <div className="wiki-s2d-toolbar">
        <section className="wiki-s2d-triad-pills" aria-label="集合通信三问定界">
          <span>
            ① 谁出数据：<strong>{triad[0]}</strong>
          </span>
          <span>
            ② 到达动作：<strong>{triad[1]}</strong>
          </span>
          <span>
            ③ 结果归谁：<strong>{triad[2]}</strong>
          </span>
        </section>
        <fieldset className="wiki-s2d-control-group" aria-label="按块号高亮追踪">
          <span className="wiki-s2d-control-label">追踪块：</span>
          {RANKS.map((b) => (
            <button
              key={b}
              type="button"
              className="wiki-s2d-keycap"
              aria-pressed={selection?.mode === "block" && selection.block === b}
              onClick={() => toggleBlock(b)}
            >
              块 {b}
            </button>
          ))}
          {selection?.mode === "cell" && (
            <span className="wiki-s2d-badge" data-testid="collective-cell-trace">
              发前 r{selection.sourceRank}[槽{selection.sourceSlot}]={selection.value} ↔ 发后 r
              {selection.targetRank}[槽{selection.targetSlot}]
            </span>
          )}
          {selection !== null && (
            <button type="button" className="wiki-s2d-reset-btn" onClick={() => setSelection(null)}>
              <RotateCcw size={12} />
              清除
            </button>
          )}
        </fieldset>
      </div>

      {kind === 8 ? (
        <div className="wiki-s2d-ring-lab">
          <div className="wiki-s2d-stage-banner">
            <strong>逻辑通信圆环（0 → 1 → 2 → 3 → 0）· 3 轮 Reduce-Scatter + 3 轮 All-Gather</strong>
            <span className="wiki-s2d-invariant-pill">
              明确边界：圆环仅表示逻辑收发邻居次序，不代表 NPU 机内 HCCS 物理接线拓扑
            </span>
          </div>
          <fieldset className="wiki-s2d-ring-stepper wiki-s2d-control-group" aria-label="逻辑环 3+3 轮步进">
            <button
              type="button"
              className="wiki-s2d-keycap"
              data-testid="ring-step-0"
              aria-pressed={f.intro}
              onClick={() => onSeek(0)}
            >
              0. 输入初态
            </button>
            <button
              type="button"
              className="wiki-s2d-keycap"
              aria-pressed={!f.intro && f.action < 4}
              onClick={() => seekAction(3, 0.92)}
            >
              装入工作区
            </button>
            {[0, 1, 2, 3, 4, 5].map((roundIdx) => (
              <button
                key={roundIdx}
                type="button"
                className="wiki-s2d-keycap"
                aria-pressed={f.action === roundIdx + 4}
                onClick={() => seekAction(roundIdx + 4)}
              >
                第{roundIdx + 1}轮 · {roundIdx < 3 ? "RS求和" : "AG复制"}
              </button>
            ))}
            <button
              type="button"
              className="wiki-s2d-keycap"
              aria-pressed={f.ended}
              onClick={() => onSeek(1)}
            >
              终态 [{COLLECTIVE_SUM.join(",")}]
            </button>
          </fieldset>

          <div className="wiki-s2d-ring-arena">
            <div className="wiki-s2d-svg-scroll">
              <svg
                className="wiki-s2d-ring-svg"
                viewBox="0 0 620 112"
                role="img"
                aria-label="四卡逻辑通信环单轮四链路并发"
              >
                <title>四卡逻辑通信环单轮四链路并发</title>
                <defs>
                  <marker
                    id={ringArrowId}
                    markerWidth="7"
                    markerHeight="7"
                    refX="6"
                    refY="3.5"
                    orient="auto"
                  >
                    <polygon points="0,0 7,3.5 0,7" fill={palette.comm} />
                  </marker>
                </defs>
                {[0, 1, 2].map((r) => (
                  <line
                    key={r}
                    x1={rankX(r) + 36}
                    y1="38"
                    x2={rankX(r + 1) - 36}
                    y2="38"
                    stroke={f.action >= 4 && !f.ended ? palette.comm : palette.structLine}
                    strokeWidth="2.2"
                    markerEnd={`url(#${ringArrowId})`}
                  />
                ))}
                <path
                  d={`M ${rankX(3)} 54 C ${rankX(3)} 78, ${rankX(0)} 78, ${rankX(0)} 54`}
                  fill="none"
                  stroke={f.action >= 4 && !f.ended ? palette.comm : palette.structLine}
                  strokeWidth="2"
                  strokeDasharray="5 3"
                  markerEnd={`url(#${ringArrowId})`}
                />
                {f.action >= 4 &&
                  !f.ended &&
                  f.current?.transfers.map((t) => {
                    const u = f.arrived ? 1 : Math.max(0.08, f.travel);
                    const [rx, ry] = ringPointAt(t.from, t.to, u);
                    return (
                      <circle
                        key={`ring-dot-${t.from}-${t.to}`}
                        ref={(node) => {
                          const key = `${t.from}-${t.to}`;
                          if (node) transferDotsRef.current.set(key, node);
                          else transferDotsRef.current.delete(key);
                        }}
                        cx={rx}
                        cy={ry}
                        r="4.8"
                        fill={palette.focus}
                      />
                    );
                  })}
                {RANKS.map((r) => (
                  <g key={r} transform={`translate(${rankX(r)}, 36)`}>
                    <rect
                      x="-34"
                      y="-16"
                      width="68"
                      height="32"
                      rx="4"
                      fill={palette.roles.kv.fill}
                      stroke={palette.roles.kv.ink}
                      strokeWidth="1.4"
                    />
                    <text x="0" y="5" textAnchor="middle" fill={palette.ink} fontSize="14" fontWeight="600">
                      rank {r}
                    </text>
                  </g>
                ))}
                {f.action >= 4 && !f.ended && f.current && (
                  <text
                    x="310"
                    y="104"
                    textAnchor="middle"
                    fill={palette.comm}
                    fontSize="13.5"
                    fontWeight="600"
                  >
                    {f.current.transfers
                      .map((t) => `r${t.from}→r${t.to}[块${t.slots[0]}:${t.values[0]}]`)
                      .join("  ·  ")}
                  </text>
                )}
              </svg>
            </div>

            <div className="wiki-s2d-cards4">
              {RANKS.map((r) => (
                <div key={r} className="wiki-s2d-rank-card" style={{ borderColor: palette.structLine }}>
                  <div className="wiki-s2d-block-head">
                    <strong>rank {r}</strong>
                    <span>初值 ×10^{r}</span>
                  </div>
                  <div className="wiki-s2d-mini-caption">发前持有：[{COLLECTIVE_INPUT[r]!.join(", ")}]</div>
                  <MatrixGroupFrame
                    tone={f.ended ? "output" : "partial"}
                    completion={f.ended ? "complete" : f.intro ? "empty" : "partial"}
                    palette={palette}
                    className="wiki-s2d-vec4"
                  >
                    {RANKS.map((b) => {
                      const val = f.output[r]![b];
                      const staged = arrivedMap[r]![b];
                      const op = arrivedOpMap[r]![b];
                      const hasStagedOverVal = val !== null && staged !== null;
                      const isCompleteBlock = !hasStagedOverVal && val === COLLECTIVE_SUM[b];
                      return (
                        <OpticalCell
                          key={b}
                          value={val ?? staged}
                          stagedAddon={
                            hasStagedOverVal ? (op === "sum" ? `+${staged}` : `→${staged}`) : undefined
                          }
                          tone={isCompleteBlock ? "output" : "partial"}
                          palette={palette}
                          partialFrame={!isCompleteBlock}
                          receiving={recvSlots[r]!.has(b) && val === null && staged === null}
                          focused={
                            (selection?.mode === "block" && selection.block === b) || recvSlots[r]!.has(b)
                          }
                          onClick={() => toggleBlock(b)}
                        />
                      );
                    })}
                  </MatrixGroupFrame>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="wiki-s2d-collective-grid">
          <div className="wiki-s2d-tier-label">① 发前各卡持有（输入 Input · 4 卡 × 4 块）</div>
          <div className="wiki-s2d-cards4">
            {RANKS.map((r) => {
              const isRoot = (kind < 3 || kind === 4) && r === 0;
              return (
                <div key={r} className="wiki-s2d-rank-card" style={{ borderColor: palette.structLine }}>
                  <div className="wiki-s2d-block-head">
                    <strong>
                      rank {r}
                      {isRoot ? " · 根卡" : ""}
                    </strong>
                    <span>发前</span>
                  </div>
                  <div className="wiki-s2d-vec4">
                    {RANKS.map((b) => (
                      <OpticalCell
                        key={b}
                        value={initial[r]![b]}
                        tone="input"
                        palette={palette}
                        focused={isInputFocused(r, b)}
                        onClick={() => clickInputCell(r, b)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="wiki-s2d-bus-box" style={{ borderColor: palette.structLine }}>
            <div className="wiki-s2d-svg-scroll">
              <svg
                className="wiki-s2d-bus-svg"
                viewBox="0 0 620 74"
                role="img"
                aria-label={`${lesson.name} 传输路径`}
              >
                <title>{`${lesson.name} 传输路径`}</title>
                <line
                  x1="55"
                  y1="47"
                  x2="565"
                  y2="47"
                  stroke={palette.structLine}
                  strokeWidth="1.2"
                  strokeDasharray="4 4"
                />
                {f.current?.transfers.map((t) => {
                  const x1 = rankX(t.from);
                  const x2 = rankX(t.to);
                  const mid = Math.max(120, Math.min(500, (x1 + x2) / 2));
                  const u = f.arrived ? 1 : Math.max(0.12, f.travel);
                  const isLocal = t.from === t.to;
                  const dotX = isLocal ? x1 : sampleCubic(x1, x1, x2, x2, u);
                  const dotY = isLocal ? 26 + 38 * u : sampleCubic(26, 45, 49, 66, u);
                  return (
                    <g key={`${t.from}-${t.to}`}>
                      <path
                        d={isLocal ? `M ${x1} 26 L ${x1} 66` : `M ${x1} 26 C ${x1} 45, ${x2} 49, ${x2} 66`}
                        fill="none"
                        stroke={isLocal ? palette.roles.output.ink : palette.comm}
                        strokeWidth="2.3"
                        strokeDasharray={isLocal ? "3 2" : undefined}
                      />
                      <circle
                        ref={(node) => {
                          const key = `${t.from}-${t.to}`;
                          if (node) transferDotsRef.current.set(key, node);
                          else transferDotsRef.current.delete(key);
                        }}
                        cx={dotX}
                        cy={dotY}
                        r="4.8"
                        fill={palette.focus}
                      />
                      <text
                        x={mid}
                        y="16"
                        textAnchor="middle"
                        fill={palette.ink}
                        fontSize="13.5"
                        fontWeight="600"
                      >
                        {isLocal
                          ? `rank ${t.from} 本地留存 [${t.values.join(",")}] ${t.operation === "sum" ? "(本地+SUM)" : "(不走网络)"}`
                          : `r${t.from}→r${t.to} [${t.values.join(",")}] ${t.operation === "sum" ? "(+SUM)" : "(跨卡复制)"}`}
                      </text>
                    </g>
                  );
                })}
                {!f.current && (
                  <text x="310" y="42" textAnchor="middle" fill={palette.secondary} fontSize="14">
                    {f.intro ? `初态就绪 · ${lesson.input}` : `通信完成 · ${lesson.output}`}
                  </text>
                )}
              </svg>
            </div>
          </div>

          <div className="wiki-s2d-tier-label">
            ② 暂存与发后各卡结果（Output ·{" "}
            {kind === 7 ? "点击任一格溯源转置输入槽" : "先落稳暂存，再写入结果"}）
          </div>
          <div className="wiki-s2d-cards4">
            {RANKS.map((r) => {
              const isSumPrimitive = kind === 4 || kind === 5 || kind === 6;
              const noOutput = (kind === 2 || kind === 4) && r !== 0;
              const rankHasAny =
                f.output[r]!.some((v) => v !== null) || arrivedMap[r]!.some((v) => v !== null);
              const rankHasOnlyPartial =
                isSumPrimitive &&
                rankHasAny &&
                !f.ended &&
                RANKS.some((b) => {
                  const v = f.output[r]![b];
                  return arrivedMap[r]![b] !== null || (v !== null && v !== COLLECTIVE_SUM[b]);
                });
              return (
                <div key={r} className="wiki-s2d-rank-card" style={{ borderColor: palette.structLine }}>
                  <div className="wiki-s2d-block-head">
                    <strong>rank {r}</strong>
                    <span>
                      {noOutput
                        ? "无新输出"
                        : f.ended
                          ? "已完成"
                          : f.arrived && recvSlots[r]!.size
                            ? "暂存待写"
                            : rankHasOnlyPartial
                              ? "累加中"
                              : "结果槽"}
                    </span>
                  </div>
                  <MatrixGroupFrame
                    tone={rankHasOnlyPartial ? "partial" : "output"}
                    completion={noOutput || !rankHasAny ? "empty" : f.ended ? "complete" : "partial"}
                    palette={palette}
                    className="wiki-s2d-vec4"
                  >
                    {RANKS.map((b) => {
                      const outVal = f.output[r]![b];
                      const stagedVal = arrivedMap[r]![b];
                      const op = arrivedOpMap[r]![b];
                      const hasStagedOverOut = outVal !== null && stagedVal !== null;
                      const isReceiving = recvSlots[r]!.has(b);
                      const isFinalCell =
                        outVal !== null &&
                        !hasStagedOverOut &&
                        (!isSumPrimitive || outVal === COLLECTIVE_SUM[b]);
                      const isPartialCell = stagedVal !== null || (outVal !== null && !isFinalCell);
                      return (
                        <OpticalCell
                          key={b}
                          value={outVal ?? stagedVal}
                          stagedAddon={
                            hasStagedOverOut ? (op === "sum" ? `+${stagedVal}` : `→${stagedVal}`) : undefined
                          }
                          tone={isFinalCell ? "output" : "partial"}
                          palette={palette}
                          partialFrame={isPartialCell}
                          receiving={isReceiving && outVal === null && stagedVal === null}
                          focused={isOutputFocused(r, b) || isReceiving}
                          onClick={() => clickOutputCell(r, b)}
                        />
                      );
                    })}
                  </MatrixGroupFrame>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="wiki-s2d-legend-bar">
        <RoleLegendChip tone="input" label="发前持有 (Input)" palette={palette} />
        <RoleLegendChip tone="partial" label="已达暂存 / 中间累加" palette={palette} dashed />
        <RoleLegendChip tone="output" label="发后落稳结果 (Output)" palette={palette} />
      </div>
    </div>
  );
}
