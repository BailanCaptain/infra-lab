import { formatDurationSmartV25, LIVE_SCORE_COPY_V25 } from "../../../../../content/workbench/v25";
import type { RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type {
  IsolatedCompareStateV25,
  ScoreSnapshotV25,
} from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  SCORE_PALETTES_V25,
  type ScoreLayoutGeometryV25,
  type ScoreThemeModeV25,
} from "../../../../../viz2d/workbench/score";

export interface RequestLifecycleRulerProps {
  readonly layout: ScoreLayoutGeometryV25;
  readonly snapshot: ScoreSnapshotV25;
  readonly theme: ScoreThemeModeV25;
  readonly selectedItlIndex: number | null;
  readonly isolatedStatus?: IsolatedCompareStateV25 | undefined;
  readonly onSelectItlGap: (reqId: RequestId, intervalIndex: number, startMs: number, endMs: number) => void;
}

function phaseFill(phase: string, palette: (typeof SCORE_PALETTES_V25)["porcelain"]): string {
  if (phase === "prefill" || phase === "decode" || phase === "rebuild") return palette.weight;
  if (phase === "transferring") return palette.comm;
  if (phase === "waiting-handoff") return palette.kv;
  return palette.control;
}

export function RequestLifecycleRuler(props: RequestLifecycleRulerProps) {
  const { layout, snapshot, theme, selectedItlIndex } = props;
  const palette = SCORE_PALETTES_V25[theme];
  const rulerRow = layout.rows.find((r) => r.kind === "requestRuler");
  const focused = snapshot.focusedRequestPath;
  const handoff = snapshot.activeHandoff;
  const ruler = layout.ruler;

  if (!rulerRow) return null;

  // Strict 4-phase timing text (§1.1, §1.3 & P1-06):
  // NEVER leak settled total transfer duration (e.g. 3.406 ms) before `t >= transferEndAckMs`!
  let waitSummaryText: string | null = null;
  let waitBreakdownTitle: string | undefined;
  if (focused && handoff && handoff.reqId === focused.reqId && handoff.waitBreakdown) {
    const wb = handoff.waitBreakdown;
    const t = snapshot.clockMs;
    const networkStartMs = handoff.payloadStartMs ?? handoff.readIssuedMs;
    const payloadEndMs = handoff.payloadEndMs;
    const ackDoneMs = handoff.ackDoneMs ?? payloadEndMs;

    waitBreakdownTitle = [
      `${LIVE_SCORE_COPY_V25.handoffWaitLabels.behindOtherHeads} ${formatDurationSmartV25(wb.behindOtherHeadsMs)}`,
      `${LIVE_SCORE_COPY_V25.handoffWaitLabels.linkBusyByOthers} ${formatDurationSmartV25(wb.linkBusyByOthersMs)}`,
      `${LIVE_SCORE_COPY_V25.handoffWaitLabels.blockedAtHeadByTarget} ${formatDurationSmartV25(wb.blockedAtHeadByTargetMs)}`,
    ].join(" · ");

    if (!wb.isSettled || (networkStartMs !== null && t < networkStartMs)) {
      waitSummaryText = `已等交接 ${formatDurationSmartV25(wb.totalWaitMs)}`;
    } else if (networkStartMs !== null && payloadEndMs !== null && t < payloadEndMs) {
      const elapsedMs = Math.max(0, t - networkStartMs);
      const totalDur = Math.max(1e-9, payloadEndMs - networkStartMs);
      const pct = Math.min(99, Math.max(0, Math.round((elapsedMs / totalDur) * 100)));
      waitSummaryText = `交接已等 ${formatDurationSmartV25(wb.totalWaitMs)} · 正在搬运（已传 ${elapsedMs.toFixed(2)} ms / ${pct}%）`;
    } else if (payloadEndMs !== null && ackDoneMs !== null && t < ackDoneMs) {
      waitSummaryText = `交接已等 ${formatDurationSmartV25(wb.totalWaitMs)} · 载荷已达，等待 ACK`;
    } else if (networkStartMs !== null && payloadEndMs !== null && t >= (ackDoneMs ?? payloadEndMs)) {
      const xferDur = payloadEndMs - networkStartMs;
      waitSummaryText = `交接共等 ${formatDurationSmartV25(wb.totalWaitMs)}，搬运 ${formatDurationSmartV25(xferDur)}`;
    } else {
      waitSummaryText = `交接共等 ${formatDurationSmartV25(wb.totalWaitMs)}`;
    }
  }

  const tpotText =
    focused && focused.tpotMsSoFar !== null
      ? `TPOT ${focused.tpotMsSoFar.toFixed(3)} ms${focused.tpotFinal ? "" : ` (${LIVE_SCORE_COPY_V25.rulerInProgressTag})`}`
      : `TPOT ${LIVE_SCORE_COPY_V25.rulerTpotEmpty}`;

  const selectedGap =
    selectedItlIndex !== null
      ? (ruler.itlGaps.find((g) => g.intervalIndex === selectedItlIndex) ?? null)
      : null;

  const minTextX = ruler.rect.x + 36;
  const maxTextX = ruler.rect.x + ruler.rect.width - 36;
  const clampLabelX = (x: number) => Math.max(minTextX, Math.min(maxTextX, x));

  // Compute honest isolated-vs-original delta only when corresponding metrics have settled (P1-05 / P1-07)
  let isolatedLabelText: string | null = null;
  if (ruler.isolatedBaseline && ruler.isolatedBaseline.e2elMs !== null) {
    const ttftPart =
      ruler.isolatedBaseline.ttftMs !== null
        ? ` TTFT ${formatDurationSmartV25(ruler.isolatedBaseline.ttftMs)} ·`
        : "";
    const isoText = `${LIVE_SCORE_COPY_V25.isolatedBaselineLabel}${ttftPart} E2EL ${formatDurationSmartV25(ruler.isolatedBaseline.e2elMs)}`;
    if (focused?.e2elFinal && focused.e2elMsSoFar !== null) {
      const diffMs = focused.e2elMsSoFar - ruler.isolatedBaseline.e2elMs;
      const sign = diffMs >= 0 ? "+" : "−";
      isolatedLabelText = `${isoText} · 两次运行之差 ${sign}${formatDurationSmartV25(Math.abs(diffMs))}`;
    } else if (focused?.ttftFinal && focused.ttftMsSoFar !== null && ruler.isolatedBaseline.ttftMs !== null) {
      const ttftDiff = focused.ttftMsSoFar - ruler.isolatedBaseline.ttftMs;
      const sign = ttftDiff >= 0 ? "+" : "−";
      isolatedLabelText = `${isoText} · TTFT 差 ${sign}${formatDurationSmartV25(Math.abs(ttftDiff))}（原运行 E2EL 待结算）`;
    } else {
      isolatedLabelText = `${isoText}（原运行待结算）`;
    }
  }

  return (
    <>
      {/* Left anchor summary box for RequestLifecycleRuler */}
      <div
        className="wb25-ruler-anchor"
        data-testid="v25-request-ruler-anchor"
        style={{
          left: `${rulerRow.anchorRect.x}px`,
          top: `${rulerRow.anchorRect.y}px`,
          width: `${rulerRow.anchorRect.width}px`,
          height: `${rulerRow.anchorRect.height}px`,
        }}
      >
        <div className="wb25-ruler-summary wb25-mono">
          {focused ? `${focused.label} ${tpotText}` : "点击任意 #k 追踪请求生命周期尺"}
        </div>
        <div className="wb25-ruler-sub wb25-mono" title={waitBreakdownTitle}>
          {selectedGap
            ? `ITL[${selectedGap.intervalIndex}] ${selectedGap.itlMs.toFixed(3)} ms`
            : (waitSummaryText ??
              (focused?.ttftMsSoFar !== null && focused?.ttftMsSoFar !== undefined
                ? `${focused.ttftFinal ? "TTFT" : `${LIVE_SCORE_COPY_V25.rulerNotReachedWait} TTFT`} ${formatDurationSmartV25(focused.ttftMsSoFar)}`
                : "—"))}
        </div>
      </div>

      {/* Right SVG ruler overlay aligned identically to timeScale (ms/px) */}
      <svg
        data-testid="v25-request-ruler-svg"
        width={ruler.rect.width}
        height={ruler.rect.height}
        viewBox={`${ruler.rect.x} ${ruler.rect.y} ${ruler.rect.width} ${ruler.rect.height}`}
        style={{
          position: "absolute",
          left: `${ruler.rect.x}px`,
          top: `${ruler.rect.y}px`,
          pointerEvents: "auto",
          overflow: "visible",
        }}
        aria-label="请求分段耗时尺"
      >
        {/* Top bracket: s -> f (TTFT) */}
        {ruler.ttftBracket && (
          <g data-testid="v25-ruler-ttft-bracket">
            <path
              d={`M ${ruler.ttftBracket.x0} ${ruler.barY0 - 2} L ${ruler.ttftBracket.x0} ${ruler.barY0 - 7} L ${ruler.ttftBracket.x1} ${ruler.barY0 - 7} L ${ruler.ttftBracket.x1} ${ruler.barY0 - 2}`}
              fill="none"
              stroke={palette.control}
              strokeWidth={1}
              strokeDasharray={ruler.ttftBracket.final ? undefined : "3 2"}
            />
            <text
              x={clampLabelX((ruler.ttftBracket.x0 + ruler.ttftBracket.x1) / 2)}
              y={ruler.barY0 - 9}
              textAnchor="middle"
              fill={palette.inkMuted}
              fontSize={12}
              fontFamily="var(--font-mono, 'JetBrains Mono', monospace)"
            >
              {`${ruler.ttftBracket.final ? "TTFT" : "已等"} ${formatDurationSmartV25(ruler.ttftBracket.ms)}`}
            </text>
          </g>
        )}

        {/* Mutually-exclusive phase bars strictly inside [sentMs, min(t, completedMs)] ∩ [t0, t1] */}
        {ruler.phaseBars.map((bar) => (
          <rect
            key={bar.eventId}
            data-ruler-phase={bar.phase}
            x={bar.rect.x}
            y={bar.rect.y}
            width={bar.rect.width}
            height={bar.rect.height}
            fill={phaseFill(bar.phase, palette)}
            opacity={bar.phase.includes("wait") ? 0.55 : 0.92}
          />
        ))}

        {/* Visual ITL interval highlights inside SVG */}
        {ruler.itlGaps.map((gap) => {
          const isSelected = selectedItlIndex === gap.intervalIndex;
          if (!isSelected) return null;
          return (
            <rect
              key={`itl-gap-vis:${gap.intervalIndex}`}
              x={gap.hitRect.x}
              y={gap.hitRect.y}
              width={gap.hitRect.width}
              height={gap.hitRect.height}
              fill={palette.accent}
              fillOpacity={0.14}
              stroke={palette.accent}
              strokeWidth={1}
              pointerEvents="none"
            />
          );
        })}

        {/* Output token ticks growing live after firstTokenMs */}
        {ruler.outputTicks.map((tick) => (
          <line
            key={tick.eventId}
            x1={tick.x}
            y1={ruler.barY0 - 3}
            x2={tick.x}
            y2={ruler.barY1 + 3}
            stroke={palette.token}
            strokeWidth={tick.ordinal === 1 ? 2 : 1.25}
            pointerEvents="none"
          />
        ))}

        {/* Bottom bracket: s -> e (E2EL) with explicit duration readout (P1-07) */}
        {ruler.e2elBracket && (
          <g data-testid="v25-ruler-e2el-bracket">
            <path
              d={`M ${ruler.e2elBracket.x0} ${ruler.barY1 + 2} L ${ruler.e2elBracket.x0} ${ruler.barY1 + 7} L ${ruler.e2elBracket.x1} ${ruler.barY1 + 7} L ${ruler.e2elBracket.x1} ${ruler.barY1 + 2}`}
              fill="none"
              stroke={palette.control}
              strokeWidth={1}
              strokeDasharray={ruler.e2elBracket.final ? undefined : "3 2"}
            />
            <text
              x={clampLabelX((ruler.e2elBracket.x0 + ruler.e2elBracket.x1) / 2)}
              y={ruler.barY1 + 19}
              textAnchor="middle"
              fill={palette.inkMuted}
              fontSize={12}
              fontFamily="var(--font-mono, 'JetBrains Mono', monospace)"
              data-testid="v25-ruler-e2el-label"
            >
              {`${ruler.e2elBracket.final ? "E2EL" : LIVE_SCORE_COPY_V25.rulerNotReachedElapsed} ${formatDurationSmartV25(ruler.e2elBracket.ms)}`}
            </text>
          </g>
        )}

        {/* Isolated single-request baseline fine line at IDENTICAL ms/px (§1.3) */}
        {ruler.isolatedBaseline && (
          <g data-testid="v25-isolated-baseline-line">
            <line
              x1={ruler.isolatedBaseline.sentX}
              y1={ruler.baselineY}
              x2={ruler.isolatedBaseline.endX}
              y2={ruler.baselineY}
              stroke={palette.control}
              strokeWidth={1.5}
              strokeDasharray="5 3"
            />
            <circle cx={ruler.isolatedBaseline.sentX} cy={ruler.baselineY} r={2.5} fill={palette.control} />
            {ruler.isolatedBaseline.firstTokenX !== null && (
              <circle
                cx={ruler.isolatedBaseline.firstTokenX}
                cy={ruler.baselineY}
                r={2.5}
                fill={palette.token}
              />
            )}
            <circle cx={ruler.isolatedBaseline.endX} cy={ruler.baselineY} r={2.5} fill={palette.control} />
            {isolatedLabelText && (
              <text
                x={Math.min(ruler.rect.x + ruler.rect.width - 6, ruler.isolatedBaseline.endX + 6)}
                y={ruler.baselineY + 4}
                textAnchor={
                  ruler.isolatedBaseline.endX + 180 > ruler.rect.x + ruler.rect.width ? "end" : "start"
                }
                fill={palette.inkMuted}
                fontSize={12}
                fontFamily="var(--font-mono, 'JetBrains Mono', monospace)"
              >
                {isolatedLabelText}
              </text>
            )}
          </g>
        )}
        {/* Isolated single-request loading / error feedback when baseline not yet rendered (P1-05) */}
        {!ruler.isolatedBaseline &&
          (props.isolatedStatus?.kind === "loading" || props.isolatedStatus?.kind === "error") && (
            <text
              x={ruler.rect.x + 8}
              y={ruler.baselineY + 4}
              fill={props.isolatedStatus.kind === "error" ? palette.danger : palette.inkMuted}
              fontSize={12}
              fontFamily="var(--font-mono, 'JetBrains Mono', monospace)"
              data-testid={
                props.isolatedStatus.kind === "error"
                  ? "v25-isolated-baseline-error"
                  : "v25-isolated-baseline-loading"
              }
            >
              {props.isolatedStatus.kind === "loading"
                ? "正在计算单请求独占基线…"
                : `独占基线计算失败：${props.isolatedStatus.message}`}
            </text>
          )}
      </svg>

      {/* Accessible native <button> overlays for clickable ITL interval gaps */}
      {ruler.itlGaps.map((gap) => (
        <button
          key={`itl-gap:${gap.intervalIndex}`}
          type="button"
          data-itl-gap={gap.intervalIndex}
          aria-label={`ITL 间隔 ${gap.intervalIndex}，时长 ${gap.itlMs.toFixed(3)} ms，点击展开同批步与算子透镜`}
          onClick={() => props.onSelectItlGap(gap.reqId, gap.intervalIndex, gap.startMs, gap.endMs)}
          style={{
            position: "absolute",
            left: `${gap.hitRect.x}px`,
            top: `${gap.hitRect.y}px`,
            width: `${gap.hitRect.width}px`,
            height: `${gap.hitRect.height}px`,
            padding: 0,
            margin: 0,
            border: 0,
            background: "transparent",
            cursor: "pointer",
          }}
        />
      ))}
    </>
  );
}
