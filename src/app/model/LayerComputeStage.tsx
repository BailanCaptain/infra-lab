import {
  Fragment,
  forwardRef,
  memo,
  type ReactNode,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { fmtBytes } from "../../sim/modelspec/analyze";
import type {
  BottleneckKind,
  ComputeUnit,
  ExecutionStep,
  LayerExecutionPlan,
  MatrixRole,
} from "../../sim/modelspec/layerExecution";
import { motionAt } from "./layerFlow";

export interface LayerComputeStageHandle {
  /** Imperatively updates 60fps/120fps animated packets & scan progress with zero React re-render. */
  setFraction: (fraction: number) => void;
}

const UNIT_LABEL: Record<ComputeUnit, string> = {
  cube: "AI Core · Cube",
  vector: "AI Core · Vector",
  mte: "MTE · HBM 搬运",
  hccl: "HCCL · 集合通信",
};

const BOTTLENECK_LABEL: Record<BottleneckKind, string> = {
  compute: "Cube 算力主导",
  memory: "HBM 带宽受限",
  comm: "HCCL 跨卡同步",
  mixed: "算力/访存均衡",
};

function fmtFlops(n: number): string {
  if (n <= 0) return "0";
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)} TFLOP`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GFLOP`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MFLOP`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)} KFLOP`;
  return `${Math.round(n)} FLOP`;
}

function packetStyle(role: MatrixRole): {
  readonly fill: string;
  readonly stroke: string;
  readonly dashed: boolean;
  readonly marker: "in" | "kv" | "out" | "comm" | "pr";
} {
  if (role === "partial") {
    return {
      fill: "var(--mx-role-pr-bg)",
      stroke: "var(--mx-role-pr-ink)",
      dashed: true,
      marker: "pr",
    };
  }
  if (role === "output") {
    return {
      fill: "var(--mx-role-y-bg)",
      stroke: "var(--mx-role-y-ink)",
      dashed: false,
      marker: "out",
    };
  }
  if (role === "kv") {
    return {
      fill: "var(--mx-role-kv-bg)",
      stroke: "var(--mx-role-kv-ink)",
      dashed: false,
      marker: "kv",
    };
  }
  if (role === "comm") {
    return {
      fill: "var(--mx-role-comm-bg)",
      stroke: "var(--mx-role-comm)",
      dashed: true,
      marker: "comm",
    };
  }
  return {
    fill: "var(--mx-role-x-bg)",
    stroke: "var(--mx-role-x-ink)",
    dashed: false,
    marker: "in",
  };
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/** Replaces Unicode subscript `Pᵣ` (`U+1D63`) with crisp ASCII `P_r` for SVG `<text>` / `title` tooltips. */
function stripUnicodePr(raw: string): string {
  return raw.replaceAll("P\u1d63", "P_r");
}

/** Renders `"Pᵣ"` (`U+1D63`) in HTML strings as real `<span class="mx-sub-sym">P<sub>r</sub></span>`. */
function renderWithHtmlPr(raw: string): ReactNode {
  if (!raw.includes("P\u1d63")) return raw;
  const parts = raw.split("P\u1d63");
  return parts.map((part, idx) =>
    idx === 0 ? (
      part
    ) : (
      <Fragment key={`pr-${String(idx)}`}>
        <span className="mx-sub-sym">
          P<sub>r</sub>
        </span>
        {part}
      </Fragment>
    ),
  );
}

/**
 * Formats a tensor shape or slice label to fit cleanly inside `boxWidth` SVG units without
 * unnecessary truncation: preserves spaced `A × B` whenever width permits, compacts spaces around
 * operators (`[16×4×5120]`) on narrower boxes, and truncates only when compact form still exceeds capacity.
 */
function fitSvgLabel(raw: string, boxWidth: number, charWidth = 8.2): string {
  const maxChars = Math.max(10, Math.floor((boxWidth - 12) / charWidth));
  if (raw.length <= maxChars) return raw;
  const compact = raw.replace(/\s*([×·+/|])\s*/g, "$1");
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, Math.max(8, maxChars - 1))}…`;
}

const VB_W = 720;
const LEFT_X = 12;
const LEFT_W = 136;
const CENTER_X = 172;
const CENTER_W = 376;
const RIGHT_X = 572;
const RIGHT_W = 136;
const BODY_TOP = 56;

interface StageLayout {
  readonly height: number;
  readonly laneTop: number;
  readonly laneH: number;
  readonly laneGap: number;
  readonly laneYs: readonly number[];
  readonly bodyBottom: number;
}

function computeLayout(visibleRanks: number, foldedRanks: number): StageLayout {
  const laneH = visibleRanks === 1 ? 148 : visibleRanks === 2 ? 96 : visibleRanks === 3 ? 74 : 64;
  const laneGap = visibleRanks === 1 ? 0 : visibleRanks <= 2 ? 14 : 10;
  const laneTop = BODY_TOP + 22;
  const laneYs = Array.from({ length: visibleRanks }, (_, i) => laneTop + i * (laneH + laneGap));
  const lanesBottom = visibleRanks > 0 ? laneYs[visibleRanks - 1]! + laneH : laneTop + 148;
  const foldPad = foldedRanks > 0 ? 36 : 14;
  const bodyBottom = Math.max(laneTop + 172, lanesBottom + foldPad);
  return {
    height: bodyBottom + 18,
    laneTop,
    laneH,
    laneGap,
    laneYs,
    bodyBottom,
  };
}

export interface LayerComputeStageProps {
  readonly plan: LayerExecutionPlan;
  readonly stepIndex: number;
  readonly initialFraction: number;
  readonly inspectedRank: number;
  readonly onSelectStep: (stepIndex: number) => void;
}

export const LayerComputeStage = memo(
  forwardRef<LayerComputeStageHandle, LayerComputeStageProps>(function LayerComputeStage(
    { plan, stepIndex, initialFraction, inspectedRank: _inspectedRank, onSelectStep },
    ref,
  ) {
    const uid = `lcs${useId().replace(/[^a-z0-9_-]/gi, "")}`;
    const safeIdx = Math.max(0, Math.min(plan.steps.length - 1, stepIndex));
    const step: ExecutionStep = plan.steps[safeIdx]!;
    const layout = useMemo(
      () => computeLayout(step.visibleRankCount, step.foldedRankCount),
      [step.visibleRankCount, step.foldedRankCount],
    );

    // Refs for zero-React-render 60fps imperative animation updates
    const readGroupRef = useRef<SVGGElement>(null);
    const readPktsRef = useRef<(SVGGElement | null)[]>([]);
    const kvReadPktsRef = useRef<(SVGGElement | null)[]>([]);
    const scanRectsRef = useRef<(SVGRectElement | null)[]>([]);
    const focusFramesRef = useRef<(SVGRectElement | null)[]>([]);
    const writeGroupRef = useRef<SVGGElement>(null);
    const writePktsRef = useRef<(SVGGElement | null)[]>([]);
    const commRingRef = useRef<SVGCircleElement>(null);
    const kvFillRef = useRef<SVGRectElement>(null);
    const kvDeltaRef = useRef<SVGRectElement>(null);
    const kvPulseRef = useRef<SVGRectElement>(null);
    const kvBytesTextRef = useRef<SVGTextElement>(null);
    const stripRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
      const strip = stripRef.current;
      if (!strip) return;
      const activePill = strip.querySelector<HTMLElement>(`[data-step-index="${safeIdx}"]`);
      if (!activePill) return;
      const stripRect = strip.getBoundingClientRect();
      const pillRect = activePill.getBoundingClientRect();
      if (pillRect.left < stripRect.left + 4) {
        strip.scrollLeft = Math.max(0, strip.scrollLeft - (stripRect.left + 12 - pillRect.left));
      } else if (pillRect.right > stripRect.right - 4) {
        strip.scrollLeft = Math.max(0, strip.scrollLeft + (pillRect.right - (stripRect.right - 12)));
      }
    }, [safeIdx]);

    const midY = (layout.laneTop + layout.bodyBottom - 10) * 0.5;
    const isKvRead =
      step.kvAction === "read" || step.kvAction === "shared_read" || step.kvAction === "state_update";
    const isKvWrite =
      step.kvAction === "write" || step.kvAction === "state_update" || step.kvAction === "read_write";
    const kvAlreadyWritten = plan.kvWriteStepIndex >= 0 && safeIdx > plan.kvWriteStepIndex;
    const kvAtWriteStep = plan.kvWriteStepIndex >= 0 && safeIdx === plan.kvWriteStepIndex;

    const tankTop = BODY_TOP + 34;
    const tankH = Math.max(114, layout.bodyBottom - tankTop - 46);
    const maxTankBytes = Math.max(1, plan.kvAfterBytesPerRank, plan.kvBeforeBytesPerRank);
    const isInPlaceRefresh =
      plan.kvAfterBytesPerRank > 0 && plan.kvAfterBytesPerRank === plan.kvBeforeBytesPerRank;
    const baseFillRatio =
      plan.kvBeforeBytesPerRank <= 0
        ? 0
        : Math.min(0.82, Math.max(0.1, 0.78 * (plan.kvBeforeBytesPerRank / maxTankBytes)));
    const targetFillRatio =
      plan.kvAfterBytesPerRank <= 0
        ? 0
        : isInPlaceRefresh
          ? baseFillRatio
          : Math.min(0.86, Math.max(baseFillRatio + 0.05, 0.78 * (plan.kvAfterBytesPerRank / maxTankBytes)));

    const applyFraction = useMemo(() => {
      return (fraction: number) => {
        const f = clamp01(fraction);
        const m = motionAt(f);
        const inRead = f < 0.5;
        const inProc = f >= 0.5 && f < 0.8;
        const inWrite = f >= 0.8;

        // 1. Read phase packets: 0% -> 100% smooth arrival from Left X to Center Rank lanes
        if (readGroupRef.current) {
          readGroupRef.current.setAttribute("opacity", inRead ? "1" : "0");
        }
        const readStartX = LEFT_X + LEFT_W + 2;
        const readEndX = CENTER_X - 4;
        const readX = readStartX + (readEndX - readStartX) * m.read;
        for (let r = 0; r < layout.laneYs.length; r++) {
          const ly = layout.laneYs[r]! + layout.laneH * 0.5;
          const pkt = readPktsRef.current[r];
          if (pkt) {
            const y = midY + (ly - midY) * m.read;
            pkt.setAttribute("transform", `translate(${readX.toFixed(1)},${y.toFixed(1)})`);
          }
          const kvPkt = kvReadPktsRef.current[r];
          if (kvPkt) {
            if (inRead && isKvRead) {
              const kx = RIGHT_X - 4 + (CENTER_X + CENTER_W + 4 - (RIGHT_X - 4)) * m.read;
              const ky = midY + (ly - midY) * m.read;
              kvPkt.setAttribute("opacity", "1");
              kvPkt.setAttribute("transform", `translate(${kx.toFixed(1)},${ky.toFixed(1)})`);
            } else {
              kvPkt.setAttribute("opacity", "0");
            }
          }
        }

        // 2. Process phase: focus 2px Vermilion outline + smooth compute sweep across each rank lane
        const scanW = CENTER_W - 16;
        for (let r = 0; r < layout.laneYs.length; r++) {
          const rect = scanRectsRef.current[r];
          if (rect) {
            if (inProc) {
              rect.setAttribute("opacity", "0.22");
              rect.setAttribute("width", (scanW * m.process).toFixed(1));
            } else {
              rect.setAttribute("opacity", "0");
              rect.setAttribute("width", "0");
            }
          }
          const frame = focusFramesRef.current[r];
          if (frame) {
            frame.setAttribute("opacity", inProc ? "1" : inWrite ? "0.45" : "0.22");
          }
        }
        if (commRingRef.current) {
          if (step.isCommStep && (inProc || inRead) && layout.laneYs.length > 0) {
            const prog = inRead ? m.read * 0.35 : 0.35 + m.process * 0.65;
            const firstCy = layout.laneYs[0]! + layout.laneH * 0.5;
            const lastCy = layout.laneYs[layout.laneYs.length - 1]! + layout.laneH * 0.5;
            const cy = firstCy + (lastCy - firstCy) * prog;
            commRingRef.current.setAttribute("opacity", "1");
            commRingRef.current.setAttribute("cy", cy.toFixed(1));
          } else {
            commRingRef.current.setAttribute("opacity", "0");
          }
        }

        // 3. Write phase: 0% -> 100% continuous handoff (ZERO 32% truncation!)
        if (writeGroupRef.current) {
          writeGroupRef.current.setAttribute("opacity", inWrite ? "1" : "0");
        }
        const writeStartX = CENTER_X + CENTER_W - 6;
        const writeEndX = isKvWrite ? RIGHT_X + 6 : CENTER_X + CENTER_W + 22;
        const wx = writeStartX + (writeEndX - writeStartX) * m.write;
        for (let r = 0; r < layout.laneYs.length; r++) {
          const ly = layout.laneYs[r]! + layout.laneH * 0.5;
          const wp = writePktsRef.current[r];
          if (wp) {
            const wy = isKvWrite ? ly + (midY - ly) * m.write : ly;
            wp.setAttribute("transform", `translate(${wx.toFixed(1)},${wy.toFixed(1)})`);
          }
        }

        // 4. Persistent HBM KV/State tank water level & byte readout interpolated by writeProgress
        const writeProg = kvAtWriteStep ? (inWrite ? m.write : 0) : kvAlreadyWritten ? 1 : 0;
        const curBytes = Math.round(
          plan.kvBeforeBytesPerRank + writeProg * (plan.kvAfterBytesPerRank - plan.kvBeforeBytesPerRank),
        );
        if (kvBytesTextRef.current) {
          kvBytesTextRef.current.textContent = `${fmtBytes(curBytes)}/卡`;
        }
        if (kvFillRef.current && kvDeltaRef.current) {
          const curRatio = baseFillRatio + (targetFillRatio - baseFillRatio) * writeProg;
          const baseH = tankH * baseFillRatio;
          const curH = tankH * curRatio;
          const deltaH = Math.max(0, curH - baseH);
          kvFillRef.current.setAttribute("y", (tankTop + tankH - baseH).toFixed(1));
          kvFillRef.current.setAttribute("height", baseH.toFixed(1));
          kvDeltaRef.current.setAttribute("y", (tankTop + tankH - curH).toFixed(1));
          kvDeltaRef.current.setAttribute("height", deltaH.toFixed(1));
        }
        if (kvPulseRef.current) {
          if (isInPlaceRefresh && kvAtWriteStep && (inProc || inWrite)) {
            const pulseAlpha = inProc ? 0.35 + 0.55 * m.process : 0.9 * (1 - 0.5 * m.write);
            const fillH = tankH * baseFillRatio;
            kvPulseRef.current.setAttribute("y", (tankTop + tankH - fillH).toFixed(1));
            kvPulseRef.current.setAttribute("height", fillH.toFixed(1));
            kvPulseRef.current.setAttribute("opacity", pulseAlpha.toFixed(2));
          } else {
            kvPulseRef.current.setAttribute("opacity", "0");
          }
        }
      };
    }, [
      layout,
      midY,
      isKvRead,
      isKvWrite,
      kvAlreadyWritten,
      kvAtWriteStep,
      isInPlaceRefresh,
      baseFillRatio,
      targetFillRatio,
      tankTop,
      tankH,
      step.isCommStep,
      plan.kvBeforeBytesPerRank,
      plan.kvAfterBytesPerRank,
    ]);

    useImperativeHandle(ref, () => ({ setFraction: applyFraction }), [applyFraction]);

    useEffect(() => {
      applyFraction(initialFraction);
    }, [applyFraction, initialFraction]);

    // Left zone Input X geometry: thick Prefill brick vs batched Decode matrix vs 1-row Decode vector
    const isPrefill = plan.phase === "prefill";
    const isBatchedDecode = !isPrefill && plan.decodeBatch > 1;
    const xRows = isPrefill ? 6 : isBatchedDecode ? Math.min(4, plan.decodeBatch) : 1;
    const xBoxH = isPrefill
      ? Math.min(138, Math.max(92, tankH * 0.78))
      : isBatchedDecode
        ? Math.min(64, 24 + xRows * 8)
        : 32;
    const xBoxY = midY - xBoxH * 0.5;
    const isMatMulStep = step.unit === "cube" && !step.isCommStep;
    const inputOpTag = step.isCommStep
      ? "跨卡通信同步"
      : !isMatMulStep
        ? step.unit === "mte"
          ? "访存搬运"
          : "逐元素 / 归约"
        : isPrefill
          ? "多词 GEMM"
          : isBatchedDecode
            ? `小批 GEMM (B=${plan.decodeBatch})`
            : "单行 GEMV";
    const isMlaPureLatent = plan.kvMode === "mla" && (plan.mlaSplit?.ropeDim ?? 64) <= 0;
    const mlaDividerRatio =
      plan.kvMode === "mla" && !isMlaPureLatent && plan.mlaSplit
        ? Math.min(
            0.84,
            Math.max(
              0.65,
              plan.mlaSplit.latentDim / Math.max(1, plan.mlaSplit.latentDim + plan.mlaSplit.ropeDim),
            ),
          )
        : 0.78;
    const xCols = 6;
    const xInnerX = LEFT_X + 18;
    const xInnerW = LEFT_W - 30;
    const showMoeGrid = Boolean(
      step.moe &&
        (step.kind === "router" ||
          step.kind === "expert" ||
          step.comm === "alltoall_dispatch" ||
          step.comm === "alltoall_combine" ||
          step.kind === "combine"),
    );

    const readPktStyle = packetStyle(step.inputRole);
    const writePktStyle = packetStyle(step.outputRole);
    const inputBoxStyle =
      step.inputRole === "partial" || step.inputRole === "comm" ? readPktStyle : packetStyle("input");
    const domainTag = step.parallelDomain === "ep" ? "EP" : step.parallelDomain === "tp" ? "TP" : "";
    const hasPinnedHighRank = step.ranks.some((r) => r.rankIndex >= 4);

    return (
      <div className="mx-compute-stage">
        <div ref={stripRef} className="mx-step-strip" role="tablist" aria-label="本层计算与通信步骤">
          {plan.steps.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={s.stepIndex === safeIdx}
              className="mx-step-pill"
              data-step-index={s.stepIndex}
              data-op-index={s.opIndex}
              data-unit={s.unit}
              data-comm={s.isCommStep || undefined}
              data-done={s.stepIndex < safeIdx || undefined}
              title={`${s.stepIndex + 1}. ${s.name} · ${stripUnicodePr(s.localOutputShape)}`}
              onClick={() => onSelectStep(s.stepIndex)}
            >
              <span className="mx-step-num">{String(s.stepIndex + 1).padStart(2, "0")}</span>
              <span>{s.shortLabel}</span>
            </button>
          ))}
        </div>

        <div className="mx-compute-canvas-wrap">
          <svg
            className="mx-compute-svg"
            viewBox={`0 0 ${VB_W} ${layout.height}`}
            role="img"
            aria-label={`第 ${plan.layerIndex} 层多卡计算演示：${step.name}`}
          >
            <defs>
              <marker
                id={`${uid}-in`}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M1,1 L7,4 L1,7 Z" fill="var(--mx-role-x-ink)" />
              </marker>
              <marker
                id={`${uid}-kv`}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M1,1 L7,4 L1,7 Z" fill="var(--mx-role-kv-ink)" />
              </marker>
              <marker
                id={`${uid}-out`}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M1,1 L7,4 L1,7 Z" fill="var(--mx-role-y-ink)" />
              </marker>
              <marker
                id={`${uid}-comm`}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M1,1 L7,4 L1,7 Z" fill="var(--mx-role-comm)" />
              </marker>
              <marker
                id={`${uid}-pr`}
                viewBox="0 0 8 8"
                refX="7"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M1,1 L7,4 L1,7 Z" fill="var(--mx-role-pr-ink)" />
              </marker>
            </defs>

            {/* Zone column headers */}
            <text x={LEFT_X} y={24} className="mx-svg-head" fontSize={15}>
              Ⅰ {step.inputRole === "partial" ? "局部和 P_r" : "输入激活 X"}
            </text>
            <text x={LEFT_X} y={44} className="mx-svg-sub" fontSize={14}>
              {isPrefill ? `Prefill T=${plan.effectiveTokens}` : `Decode B=${plan.decodeBatch}×1`}
            </text>

            <text x={CENTER_X} y={24} className="mx-svg-head" fontSize={15}>
              Ⅱ{" "}
              {step.parallelDomain === "ep"
                ? `昇腾并行台（EP · ${step.groupTotalRanks} 卡）`
                : step.parallelDomain === "tp"
                  ? `昇腾并行台（TP · ${step.groupTotalRanks} 卡）`
                  : "逻辑单卡计算台"}
            </text>
            <text x={CENTER_X} y={44} className="mx-svg-sub" fontSize={14}>
              {step.shortLabel} · {UNIT_LABEL[step.unit]}
            </text>

            <text x={RIGHT_X} y={24} className="mx-svg-head" fontSize={15}>
              Ⅲ HBM 缓存
            </text>
            <text x={RIGHT_X} y={44} className="mx-svg-sub" fontSize={14}>
              {plan.kvMode === "linear_state"
                ? "固定递推态"
                : plan.kvMode === "sliding_window"
                  ? "局部滑窗 KV"
                  : plan.kvMode === "shared_kv"
                    ? "跨层共享 KV"
                    : plan.kvMode === "compressed_kv"
                      ? "压缩 KV 槽"
                      : plan.kvMode === "mla"
                        ? "MLA 潜向量"
                        : "常驻 KV 槽"}
            </text>

            {/* Structural zone backgrounds */}
            <rect
              x={LEFT_X}
              y={BODY_TOP}
              width={LEFT_W}
              height={layout.bodyBottom - BODY_TOP}
              rx={8}
              className="mx-zone-bg"
            />
            <rect
              x={CENTER_X}
              y={BODY_TOP}
              width={CENTER_W}
              height={layout.bodyBottom - BODY_TOP}
              rx={8}
              className="mx-zone-bg"
            />
            <rect
              x={RIGHT_X}
              y={BODY_TOP}
              width={RIGHT_W}
              height={layout.bodyBottom - BODY_TOP}
              rx={8}
              className="mx-zone-bg"
              data-role="kv-zone"
            />

            {/* LEFT ZONE: Input Activation X (Role X: #A63860/#F8E8EE day, #FF98BD/#37212D night) */}
            <g className="mx-zone-input">
              {/* Left input bracket per DESIGN.md §1.1 */}
              <path
                d={`M${xInnerX - 5},${xBoxY} h-5 v${xBoxH} h5`}
                fill="none"
                stroke={inputBoxStyle.stroke}
                strokeWidth={1.75}
              />
              <rect
                x={xInnerX}
                y={xBoxY}
                width={xInnerW}
                height={xBoxH}
                rx={4}
                fill={inputBoxStyle.fill}
                stroke={inputBoxStyle.stroke}
                strokeWidth={1.5}
                strokeDasharray={inputBoxStyle.dashed ? "4 3" : undefined}
              />
              {/* Matrix cell grid lines inside X */}
              {Array.from({ length: xCols - 1 }, (_, ci) => xInnerX + ((ci + 1) * xInnerW) / xCols).map(
                (gx) => (
                  <line
                    key={`xc-${gx.toFixed(1)}`}
                    x1={gx}
                    y1={xBoxY + 1}
                    x2={gx}
                    y2={xBoxY + xBoxH - 1}
                    stroke={inputBoxStyle.stroke}
                    strokeOpacity={0.28}
                    strokeWidth={0.9}
                  />
                ),
              )}
              {xRows > 1 &&
                Array.from({ length: xRows - 1 }, (_, ri) => xBoxY + ((ri + 1) * xBoxH) / xRows).map((gy) => (
                  <line
                    key={`xr-${gy.toFixed(1)}`}
                    x1={xInnerX + 1}
                    y1={gy}
                    x2={xInnerX + xInnerW - 1}
                    y2={gy}
                    stroke={inputBoxStyle.stroke}
                    strokeOpacity={0.28}
                    strokeWidth={0.9}
                  />
                ))}
              <text
                x={LEFT_X + LEFT_W * 0.5}
                y={xBoxY - 10}
                textAnchor="middle"
                className="mx-svg-mono"
                fontSize={14}
              >
                <title>{stripUnicodePr(step.localInputShape)}</title>
                {fitSvgLabel(stripUnicodePr(step.localInputShape), LEFT_W - 4)}
              </text>
              <text
                x={LEFT_X + LEFT_W * 0.5}
                y={xBoxY + xBoxH + 20}
                textAnchor="middle"
                className="mx-svg-muted"
                fontSize={14}
              >
                {inputOpTag}
              </text>
              {plan.residualStreams > 1 && (
                <text
                  x={LEFT_X + LEFT_W * 0.5}
                  y={xBoxY + xBoxH + 40}
                  textAnchor="middle"
                  className="mx-svg-muted"
                  fontSize={14}
                >
                  {plan.residualStreams} 路残差
                </text>
              )}
            </g>

            {/* Connector rails from Left X -> Center Ranks */}
            <g className="mx-rails">
              {layout.laneYs.map((ly) => {
                const cy = ly + layout.laneH * 0.5;
                return (
                  <path
                    key={`in-rail-${ly}`}
                    d={`M${LEFT_X + LEFT_W},${midY} C${LEFT_X + LEFT_W + 16},${midY} ${CENTER_X - 16},${cy} ${CENTER_X - 2},${cy}`}
                    fill="none"
                    stroke={readPktStyle.stroke}
                    strokeWidth={1.6}
                    strokeDasharray={readPktStyle.dashed ? "4 3" : undefined}
                    strokeOpacity={0.78}
                    markerEnd={`url(#${uid}-${readPktStyle.marker})`}
                  />
                );
              })}
              {/* Connector rails Center <-> Right HBM KV */}
              {layout.laneYs.map((ly) => {
                const cy = ly + layout.laneH * 0.5;
                const activeKvEdge = isKvRead || isKvWrite;
                return (
                  <path
                    key={`kv-rail-${ly}`}
                    d={
                      isKvRead
                        ? `M${RIGHT_X},${midY} C${RIGHT_X - 16},${midY} ${CENTER_X + CENTER_W + 16},${cy} ${CENTER_X + CENTER_W + 2},${cy}`
                        : `M${CENTER_X + CENTER_W},${cy} C${CENTER_X + CENTER_W + 16},${cy} ${RIGHT_X - 16},${midY} ${RIGHT_X - 2},${midY}`
                    }
                    fill="none"
                    stroke={activeKvEdge ? "var(--mx-role-kv-ink)" : "var(--mx-struct-line)"}
                    strokeWidth={activeKvEdge ? 1.85 : 1.15}
                    strokeDasharray={activeKvEdge ? undefined : "4 3"}
                    strokeOpacity={activeKvEdge ? 0.9 : 0.65}
                    markerEnd={activeKvEdge ? `url(#${uid}-kv)` : undefined}
                  />
                );
              })}
            </g>

            {/* CENTER ZONE: Up to 4 Parallel Ascend Rank Compute Lanes */}
            <g className="mx-zone-ranks">
              {step.ranks.map((lane, r) => {
                const ly = layout.laneYs[r]!;
                const lh = layout.laneH;
                const lx = CENTER_X + 8;
                const lw = CENTER_W - 16;
                const isInspected =
                  step.parallelDomain !== "single" && lane.rankIndex === step.activeGroupRank;
                const slotBadge = step.parallelDomain === "single" ? "单卡" : `R${lane.rankIndex}`;
                const weightX = lx + 56;
                const weightW = step.hasWeight && !step.isCommStep ? 136 : 0;
                const outX = weightW > 0 ? weightX + weightW + 8 : lx + 56;
                const outW = Math.max(116, lx + lw - outX - (step.isCommStep ? 24 : 8));
                const isPartial = lane.role === "partial";
                const isComm = step.isCommStep;
                const outFill = isComm
                  ? step.comm === "allreduce"
                    ? "var(--mx-role-y-bg)"
                    : "var(--mx-role-comm-bg)"
                  : isPartial
                    ? "var(--mx-role-pr-bg)"
                    : lane.role === "kv"
                      ? "var(--mx-role-kv-bg)"
                      : lane.role === "input"
                        ? "var(--mx-role-x-bg)"
                        : "var(--mx-role-y-bg)";
                const outStroke = isComm
                  ? step.comm === "allreduce"
                    ? "var(--mx-role-y-ink)"
                    : "var(--mx-role-comm)"
                  : isPartial
                    ? "var(--mx-role-pr-ink)"
                    : lane.role === "kv"
                      ? "var(--mx-role-kv-ink)"
                      : lane.role === "input"
                        ? "var(--mx-role-x-ink)"
                        : "var(--mx-role-y-ink)";

                return (
                  <g key={`rank-${lane.rankIndex}`}>
                    {/* Rank lane base tray */}
                    <rect
                      x={lx}
                      y={ly}
                      width={lw}
                      height={lh}
                      rx={6}
                      className="mx-rank-lane"
                      data-inspected={isInspected || undefined}
                    />
                    {/* 60fps imperative scan sweep */}
                    <rect
                      ref={(el) => {
                        scanRectsRef.current[r] = el;
                      }}
                      x={lx}
                      y={ly}
                      width={0}
                      height={lh}
                      rx={6}
                      fill={isComm ? "var(--mx-role-comm)" : "var(--mx-role-focus)"}
                      opacity={0}
                    />
                    {/* 2px Signal Vermilion focus outline per DESIGN.md §1.1 */}
                    <rect
                      ref={(el) => {
                        focusFramesRef.current[r] = el;
                      }}
                      x={lx}
                      y={ly}
                      width={lw}
                      height={lh}
                      rx={6}
                      fill="none"
                      stroke={isComm ? "var(--mx-role-comm)" : "var(--mx-role-focus)"}
                      strokeWidth={2}
                      opacity={0.22}
                    />

                    {/* Hardware slot badge (compact R0/R1/R2/R3 with >=16px clearance before W block) */}
                    <text x={lx + 10} y={ly + lh * 0.5 + 5} className="mx-svg-rank" fontSize={14}>
                      <title>{lane.label}</title>
                      {slotBadge}
                    </text>

                    {/* Resident Weight W block (Role W: Amber #965600/#FBF0D9 day, #F4BA55/#342916 night) */}
                    {weightW > 0 && (
                      <g>
                        <line
                          x1={weightX}
                          y1={ly + 6}
                          x2={weightX + weightW}
                          y2={ly + 6}
                          stroke="var(--mx-role-w-ink)"
                          strokeWidth={1.6}
                        />
                        <rect
                          x={weightX}
                          y={ly + 9}
                          width={weightW}
                          height={lh - 16}
                          rx={4}
                          fill="var(--mx-role-w-bg)"
                          stroke="var(--mx-role-w-ink)"
                          strokeWidth={1.35}
                        />
                        <text
                          x={weightX + weightW * 0.5}
                          y={ly + lh * 0.5 - (lh >= 72 ? 5 : -5)}
                          textAnchor="middle"
                          className="mx-svg-w-ink"
                          fontSize={14}
                        >
                          W · {fmtBytes(lane.weightReadBytes ?? step.weightReadBytes)}
                        </text>
                        {lh >= 72 && (
                          <text
                            x={weightX + weightW * 0.5}
                            y={ly + lh * 0.5 + 17}
                            textAnchor="middle"
                            className="mx-svg-mono"
                            fontSize={14}
                          >
                            <title>{step.weightShape || "常驻权重"}</title>
                            {step.weightShape ? fitSvgLabel(step.weightShape, weightW, 7.9) : "常驻权重"}
                          </text>
                        )}
                      </g>
                    )}

                    {/* Output / Partial P_r / MoE Expert Grid block */}
                    <g>
                      <rect
                        x={outX}
                        y={ly + 8}
                        width={outW}
                        height={lh - 16}
                        rx={4}
                        fill={outFill}
                        stroke={outStroke}
                        strokeWidth={1.5}
                        strokeDasharray={isPartial ? "4 3" : undefined}
                      />
                      {showMoeGrid && lane.expertRange ? (
                        <g>
                          {(() => {
                            const cells = 12;
                            const cellGap = 3;
                            const gridX = outX + 8;
                            const gridW = outW - 16;
                            const cellW = (gridW - (cells - 1) * cellGap) / cells;
                            const span = Math.max(1, lane.expertRange.end - lane.expertRange.start + 1);
                            const hitBuckets = new Set(
                              (lane.activeExpertIds ?? []).map((id) =>
                                Math.min(
                                  cells - 1,
                                  Math.floor(((id - lane.expertRange!.start) / span) * cells),
                                ),
                              ),
                            );
                            const barY = ly + (lh >= 72 ? 14 : 12);
                            const barH = lh >= 72 ? 20 : 14;
                            return (
                              <>
                                {Array.from({ length: cells }, (_, ci) => ({
                                  slot: ci,
                                  cx: gridX + ci * (cellW + cellGap),
                                  active: hitBuckets.has(ci),
                                })).map((cell) => (
                                  <rect
                                    key={`ec-${lane.rankIndex}-${cell.slot}`}
                                    x={cell.cx}
                                    y={barY}
                                    width={Math.max(4, cellW)}
                                    height={barH}
                                    rx={2}
                                    fill="var(--mx-role-w-bg)"
                                    stroke={cell.active ? "var(--mx-role-focus)" : "var(--mx-role-empty)"}
                                    strokeWidth={cell.active ? 1.85 : 0.9}
                                    strokeDasharray={cell.active ? undefined : "2 2"}
                                    opacity={cell.active ? 1 : 0.55}
                                  />
                                ))}
                                <text
                                  x={outX + outW * 0.5}
                                  y={ly + lh - 12}
                                  textAnchor="middle"
                                  className="mx-svg-ink"
                                  fontSize={14}
                                >
                                  E{lane.expertRange.start}–{lane.expertRange.end} ·{" "}
                                  {lane.activeExpertIds?.length ?? 0} 命中
                                </text>
                              </>
                            );
                          })()}
                        </g>
                      ) : (
                        <>
                          <text
                            x={outX + outW * 0.5}
                            y={ly + lh * 0.5 - (lh >= 72 ? 5 : -5)}
                            textAnchor="middle"
                            className={lh >= 72 ? "mx-svg-ink" : "mx-svg-mono"}
                            fontSize={14}
                          >
                            <title>
                              {lh >= 72
                                ? isPartial
                                  ? `局部和 P${lane.rankIndex}`
                                  : stripUnicodePr(lane.sliceLabel)
                                : stripUnicodePr(lane.outputLabel)}
                            </title>
                            {lh >= 72
                              ? isPartial
                                ? `局部和 P${lane.rankIndex}`
                                : fitSvgLabel(stripUnicodePr(lane.sliceLabel), outW, 8.6)
                              : fitSvgLabel(stripUnicodePr(lane.outputLabel), outW, 8.2)}
                          </text>
                          {lh >= 72 && (
                            <text
                              x={outX + outW * 0.5}
                              y={ly + lh * 0.5 + 17}
                              textAnchor="middle"
                              className="mx-svg-mono"
                              fontSize={14}
                            >
                              <title>{stripUnicodePr(lane.outputLabel)}</title>
                              {fitSvgLabel(stripUnicodePr(lane.outputLabel), outW, 8.2)}
                            </text>
                          )}
                        </>
                      )}
                    </g>
                  </g>
                );
              })}

              {/* HCCL Collective Overlay Bus (Purple #8036A7 / #CD9AF4) */}
              {step.isCommStep && layout.laneYs.length > 1 && (
                <g className="mx-comm-bus">
                  <line
                    x1={CENTER_X + CENTER_W - 18}
                    y1={layout.laneYs[0]! + layout.laneH * 0.5}
                    x2={CENTER_X + CENTER_W - 18}
                    y2={layout.laneYs[layout.laneYs.length - 1]! + layout.laneH * 0.5}
                    stroke="var(--mx-role-comm)"
                    strokeWidth={3}
                    strokeDasharray={step.comm === "allreduce" ? undefined : "5 3"}
                  />
                  <circle
                    ref={commRingRef}
                    cx={CENTER_X + CENTER_W - 18}
                    cy={layout.laneTop}
                    r={6}
                    fill="var(--mx-role-comm)"
                    opacity={0}
                  />
                </g>
              )}

              {/* Folded rank disclosure badge when active TP/EP group > 4 */}
              {step.foldedRankCount > 0 && (
                <g>
                  <rect
                    x={CENTER_X + 8}
                    y={layout.bodyBottom - 30}
                    width={CENTER_W - 16}
                    height={24}
                    rx={4}
                    className="mx-fold-pill"
                  />
                  <text
                    x={CENTER_X + CENTER_W * 0.5}
                    y={layout.bodyBottom - 13}
                    textAnchor="middle"
                    className="mx-svg-muted"
                    fontSize={14}
                  >
                    {hasPinnedHighRank
                      ? `… 省略 ${step.foldedRankCount} 张 ${domainTag} 卡（已含 R${step.activeGroupRank}）`
                      : `… 其余 ${step.foldedRankCount} 张 ${domainTag} 卡（至 R${step.groupTotalRanks - 1}）折叠`}
                  </text>
                </g>
              )}
            </g>

            {/* RIGHT ZONE: Resident Blue HBM KV Cache / Linear State Tank */}
            <g className="mx-zone-kv">
              {/* Open-corner empty tank frame per DESIGN.md §1.1 */}
              <rect
                x={RIGHT_X + 12}
                y={tankTop}
                width={RIGHT_W - 24}
                height={tankH}
                rx={4}
                fill="var(--mx-card-bg)"
                stroke="var(--mx-role-empty)"
                strokeWidth={1.35}
                strokeDasharray="6 4"
              />
              {/* Persistent historical KV fill */}
              <rect
                ref={kvFillRef}
                x={RIGHT_X + 14}
                y={tankTop + tankH}
                width={RIGHT_W - 28}
                height={0}
                rx={2}
                fill="var(--mx-role-kv-bg)"
                stroke="var(--mx-role-kv-ink)"
                strokeWidth={1.35}
              />
              {/* Newly appended KV delta slice */}
              <rect
                ref={kvDeltaRef}
                x={RIGHT_X + 14}
                y={tankTop + tankH}
                width={RIGHT_W - 28}
                height={0}
                rx={2}
                fill="var(--mx-role-kv-ink)"
                opacity={0.72}
              />
              {/* In-place refresh pulse outline for fixed linear state / saturated sliding window */}
              <rect
                ref={kvPulseRef}
                x={RIGHT_X + 12}
                y={tankTop + tankH}
                width={RIGHT_W - 24}
                height={0}
                rx={3}
                fill="none"
                stroke="var(--mx-role-kv-ink)"
                strokeWidth={2.5}
                opacity={0}
              />
              {/* Paired K/V vertical divider (standard/SWA/shared/compressed) vs asymmetric c_KV|k_pe (MLA); none for linear_state or NoPE MLA */}
              {plan.kvMode !== "linear_state" && !isMlaPureLatent && (
                <line
                  x1={
                    plan.kvMode === "mla"
                      ? RIGHT_X + 14 + (RIGHT_W - 28) * mlaDividerRatio
                      : RIGHT_X + RIGHT_W * 0.5
                  }
                  y1={tankTop + 2}
                  x2={
                    plan.kvMode === "mla"
                      ? RIGHT_X + 14 + (RIGHT_W - 28) * mlaDividerRatio
                      : RIGHT_X + RIGHT_W * 0.5
                  }
                  y2={tankTop + tankH - 2}
                  stroke="var(--mx-role-kv-ink)"
                  strokeOpacity={0.35}
                  strokeDasharray="3 3"
                />
              )}
              <text
                x={RIGHT_X + RIGHT_W * 0.5}
                y={tankTop - 10}
                textAnchor="middle"
                className="mx-svg-kv-ink"
                fontSize={14}
              >
                {plan.kvMode === "linear_state"
                  ? "固定状态"
                  : plan.kvMode === "mla"
                    ? isMlaPureLatent
                      ? "c_KV 纯潜向量"
                      : "c_KV │ k_pe"
                    : "K │ V 槽"}
              </text>
              <text
                ref={kvBytesTextRef}
                x={RIGHT_X + RIGHT_W * 0.5}
                y={tankTop + tankH + 20}
                textAnchor="middle"
                className="mx-svg-ink"
                fontSize={14}
              >
                {fmtBytes(step.residentBytesPerRank)}/卡
              </text>
              <text
                x={RIGHT_X + RIGHT_W * 0.5}
                y={tankTop + tankH + 38}
                textAnchor="middle"
                className="mx-svg-muted"
                fontSize={14}
              >
                {isInPlaceRefresh && kvAtWriteStep
                  ? "原地刷新"
                  : kvAlreadyWritten || kvAtWriteStep
                    ? "常驻 HBM"
                    : isPrefill
                      ? "等待写入"
                      : `历史 ${plan.contextLen}`}
              </text>
            </g>

            {/* Imperative 60fps Animated Packets (Read / KV-Read / Write) */}
            <g ref={readGroupRef} opacity={0} pointerEvents="none">
              {layout.laneYs.map((ly, r) => (
                <g
                  key={`rp-${ly}`}
                  ref={(el) => {
                    readPktsRef.current[r] = el;
                  }}
                >
                  <rect
                    x={-11}
                    y={-6}
                    width={22}
                    height={12}
                    rx={6}
                    fill={readPktStyle.fill}
                    stroke={readPktStyle.stroke}
                    strokeWidth={1.5}
                    strokeDasharray={readPktStyle.dashed ? "3 2" : undefined}
                  />
                  <path
                    d="M-3,-2.5 L3,0 L-3,2.5"
                    fill="none"
                    stroke={readPktStyle.stroke}
                    strokeWidth={1.4}
                  />
                </g>
              ))}
              {layout.laneYs.map((ly, r) => (
                <g
                  key={`kvp-${ly}`}
                  ref={(el) => {
                    kvReadPktsRef.current[r] = el;
                  }}
                  opacity={0}
                >
                  <rect
                    x={-11}
                    y={-6}
                    width={22}
                    height={12}
                    rx={6}
                    fill="var(--mx-role-kv-bg)"
                    stroke="var(--mx-role-kv-ink)"
                    strokeWidth={1.5}
                  />
                  <path
                    d="M3,-2.5 L-3,0 L3,2.5"
                    fill="none"
                    stroke="var(--mx-role-kv-ink)"
                    strokeWidth={1.4}
                  />
                </g>
              ))}
            </g>

            <g ref={writeGroupRef} opacity={0} pointerEvents="none">
              {layout.laneYs.map((ly, r) => (
                <g
                  key={`wp-${ly}`}
                  ref={(el) => {
                    writePktsRef.current[r] = el;
                  }}
                >
                  <rect
                    x={-11}
                    y={-6}
                    width={22}
                    height={12}
                    rx={6}
                    fill={writePktStyle.fill}
                    stroke={writePktStyle.stroke}
                    strokeWidth={1.5}
                    strokeDasharray={writePktStyle.dashed ? "3 2" : undefined}
                  />
                  <path
                    d="M-3,-2.5 L3,0 L-3,2.5"
                    fill="none"
                    stroke={writePktStyle.stroke}
                    strokeWidth={1.4}
                  />
                </g>
              ))}
            </g>
          </svg>
        </div>

        {/* Concise Engineering Telemetry Bar + 4D Role Legend */}
        <div className="mx-compute-telemetry">
          <div className="mx-telemetry-head">
            <span className="mx-unit-chip" data-unit={step.unit}>
              {UNIT_LABEL[step.unit]}
            </span>
            <span className="mx-bottleneck-chip" data-bottleneck={step.bottleneck}>
              {step.comm === "h2d_gather" ? "Host→NPU 搬运受限" : BOTTLENECK_LABEL[step.bottleneck]}
            </span>
            <p className="mx-telemetry-summary">{renderWithHtmlPr(step.summary)}</p>
          </div>
          <div className="mx-telemetry-metrics">
            <span>
              单卡输出 <code>{renderWithHtmlPr(step.localOutputShape)}</code>
            </span>
            <span>
              权重读 <code>{fmtBytes(step.weightReadBytes)}</code>
            </span>
            <span>
              计算量 <code>{fmtFlops(step.flops)}</code>
            </span>
            {step.kvTrafficBytes > 0 && (
              <span>
                {step.kvAction === "engram_lookup"
                  ? "HBM 查表"
                  : step.kind === "index"
                    ? "索引键读取"
                    : "KV/状态流量"}{" "}
                <code>{fmtBytes(step.kvTrafficBytes)}</code>
              </span>
            )}
            {step.commBytes > 0 && (
              <span className="mx-comm-stat">
                {step.comm === "h2d_gather" ? "Host → NPU (PCIe/HCCS)" : "HCCL 通信"}{" "}
                <code>{fmtBytes(step.commBytes)}</code>
                {step.comm === "h2d_gather" ? "" : "/卡"}
              </span>
            )}
            <span className="mx-shard-note">{renderWithHtmlPr(step.shardNote)}</span>
          </div>
          <div className="mx-role-legend">
            <span>
              <i data-role="x" />
              输入激活 X
            </span>
            <span>
              <i data-role="w" />
              常驻权重 W
            </span>
            <span>
              <i data-role="pr" />
              <span className="mx-sub-sym">
                局部和 P<sub>r</sub>（虚框）
              </span>
            </span>
            <span>
              <i data-role="y" />
              归约输出 Y
            </span>
            <span>
              <i data-role="kv" />
              常驻 KV / 状态
            </span>
            <span>
              <i data-role="comm" />
              HCCL 通信
            </span>
          </div>
        </div>
      </div>
    );
  }),
);
