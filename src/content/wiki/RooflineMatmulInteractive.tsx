import { type KeyboardEvent, type PointerEvent, useId, useMemo, useRef, useState } from "react";
import { eduBtnStyle, type InteractiveDiagramProps, WikiEduSandboxShell } from "./WikiEduSandboxShell";

export { ROOFLINE_MATMUL_INTENSITY_APPROVED_SHA256 } from "./interactive-diagram-hashes";

export const ROOFLINE_PRECISIONS = ["BF16", "W8A8"] as const;
export type RooflinePrecision = (typeof ROOFLINE_PRECISIONS)[number];

export const ROOFLINE_M_STOPS = [1, 4, 16, 64, 128, 228, 256, 512] as const;
export type RooflineMStop = (typeof ROOFLINE_M_STOPS)[number];
export type RooflineDiagramMode = "sandbox" | "svg";

const HIDDEN_K = 4096;
const HIDDEN_N = 4096;
const SCHEMATIC_BW_TBS = 1.6;
const MIB = 1024 * 1024;

export interface RooflineMatmulState {
  readonly mRows: number;
  readonly precision: RooflinePrecision;
  readonly unitLabel: "FLOP/B" | "OP/B";
  readonly rateUnit: "TFLOP/s" | "TOP/s";
  readonly flops: number;
  readonly flopsText: string;
  readonly weightMiB: number;
  readonly actMiB: number;
  readonly totalMiB: number;
  readonly weightSharePct: number;
  readonly intensity: number;
  readonly ridgePoint: number;
  readonly peakComputeTops: number;
  readonly achievedTops: number;
  readonly ceilingUtilizationPct: number;
  readonly isComputeBound: boolean;
  readonly regimeBadge: string;
  readonly regimeTone: "is-bad" | "is-mid" | "is-good";
}

function formatOps(ops: number, isW8A8: boolean): string {
  const suffix = isW8A8 ? "OPs" : "FLOPs";
  if (ops >= 1e9) return `${(ops / 1e9).toFixed(2)} G${suffix}`;
  return `${(ops / 1e6).toFixed(2)} M${suffix}`;
}

export function computeRooflineMatmulState(
  rawMRows: number,
  precision: RooflinePrecision,
): RooflineMatmulState {
  const mRows = Math.min(512, Math.max(1, Math.round(rawMRows)));
  const isW8A8 = precision === "W8A8";
  const flops = 2 * mRows * HIDDEN_K * HIDDEN_N;
  const weightBytes = (isW8A8 ? 1 : 2) * HIDDEN_K * HIDDEN_N;
  const actReadBytes = (isW8A8 ? 1 : 2) * mRows * HIDDEN_K;
  const actWriteBytes = 2 * mRows * HIDDEN_N;
  const totalBytes = weightBytes + actReadBytes + actWriteBytes;

  const rawIntensity = flops / totalBytes;
  const intensity = Number(rawIntensity.toFixed(2));
  const peakComputeTops = isW8A8 ? 640 : 320;
  const ridgePoint = Number((peakComputeTops / SCHEMATIC_BW_TBS).toFixed(1));
  const rawAchieved = Math.min(peakComputeTops, rawIntensity * SCHEMATIC_BW_TBS);
  const achievedTops = Number(rawAchieved.toFixed(2));
  const ceilingUtilizationPct = Number(((rawAchieved / peakComputeTops) * 100).toFixed(1));
  const isComputeBound = rawIntensity >= ridgePoint;

  const weightMiB = Number((weightBytes / MIB).toFixed(2));
  const actMiB = Number(((actReadBytes + actWriteBytes) / MIB).toFixed(2));
  const totalMiB = Number((totalBytes / MIB).toFixed(2));
  const weightSharePct = Number(((weightBytes / totalBytes) * 100).toFixed(2));

  let regimeBadge: string;
  let regimeTone: "is-bad" | "is-mid" | "is-good";
  if (isComputeBound) {
    regimeBadge = "越过脊点 · 算力平顶";
    regimeTone = "is-good";
  } else if (mRows === 1) {
    regimeBadge = "深陷带宽墙 · 极度饥饿";
    regimeTone = "is-bad";
  } else {
    regimeBadge = "沿带宽斜坡爬升";
    regimeTone = "is-mid";
  }

  return {
    mRows,
    precision,
    unitLabel: isW8A8 ? "OP/B" : "FLOP/B",
    rateUnit: isW8A8 ? "TOP/s" : "TFLOP/s",
    flops,
    flopsText: formatOps(flops, isW8A8),
    weightMiB,
    actMiB,
    totalMiB,
    weightSharePct,
    intensity,
    ridgePoint,
    peakComputeTops,
    achievedTops,
    ceilingUtilizationPct,
    isComputeBound,
    regimeBadge,
    regimeTone,
  };
}

const CROSSOVER_M = 228;
const CROSSOVER_BF16 = computeRooflineMatmulState(CROSSOVER_M, "BF16");
const CROSSOVER_W8A8 = computeRooflineMatmulState(CROSSOVER_M, "W8A8");

function nearestStopIndex(mRows: number): number {
  let bestIdx = 0;
  let bestDist = Math.abs(ROOFLINE_M_STOPS[0] - mRows);
  for (let i = 1; i < ROOFLINE_M_STOPS.length; i++) {
    const dist = Math.abs(ROOFLINE_M_STOPS[i]! - mRows);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function mapLogX(intensity: number): number {
  const clamped = Math.min(1000, Math.max(0.8, intensity));
  const t = (Math.log10(clamped) - Math.log10(0.8)) / (Math.log10(1000) - Math.log10(0.8));
  return Math.round(46 + t * 310);
}

function mapLogY(tops: number): number {
  const clamped = Math.min(1100, Math.max(1.2, tops));
  const t = (Math.log10(clamped) - Math.log10(1.2)) / (Math.log10(1100) - Math.log10(1.2));
  return Math.round(176 - t * 142);
}

/** 将 Roofline 对数横坐标反向映射回词元行数 M，并在脊点附近提供磁吸阻尼卡点。 */
export function resolveRooflineMRowsFromLogX(
  svgX: number,
  precision: RooflinePrecision,
): { readonly mRows: number; readonly snappedRidge: boolean } {
  const ridgeM = precision === "W8A8" ? 235 : 222;
  const ridgeState = computeRooflineMatmulState(ridgeM, precision);
  const ridgeX = mapLogX(ridgeState.ridgePoint);
  if (Math.abs(svgX - ridgeX) <= 7) {
    return { mRows: ridgeM, snappedRidge: true };
  }
  const t = Math.min(1, Math.max(0, (svgX - 46) / 310));
  const targetIntensity = 0.8 * (1000 / 0.8) ** t;
  let lo = 1;
  let hi = 512;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (computeRooflineMatmulState(mid, precision).intensity < targetIntensity) lo = mid + 1;
    else hi = mid;
  }
  const prevM = Math.max(1, lo - 1);
  const currDiff = Math.abs(computeRooflineMatmulState(lo, precision).intensity - targetIntensity);
  const prevDiff = Math.abs(computeRooflineMatmulState(prevM, precision).intensity - targetIntensity);
  return { mRows: prevDiff < currDiff ? prevM : lo, snappedRidge: false };
}
export interface RooflineMatmulInteractiveProps extends InteractiveDiagramProps {
  readonly initialMode?: RooflineDiagramMode | undefined;
  readonly initialMRows?: number | undefined;
  readonly initialPrecision?: RooflinePrecision | undefined;
}

export function RooflineMatmulInteractive({
  id,
  safeSvg,
  caption,
  scrollRef,
  scrollable,
  onScroll,
  initialMode = "sandbox",
  initialMRows = 1,
  initialPrecision = "BF16",
}: RooflineMatmulInteractiveProps) {
  const [mode, setMode] = useState<RooflineDiagramMode>(initialMode);
  const [mRows, setMRows] = useState<number>(initialMRows);
  const [precision, setPrecision] = useState<RooflinePrecision>(initialPrecision);
  const [draggingDot, setDraggingDot] = useState(false);
  const [ridgeSnapped, setRidgeSnapped] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const sliderId = useId();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const mAxis = `${id}-${uid}-rf-axis`;

  const state = useMemo(() => computeRooflineMatmulState(mRows, precision), [mRows, precision]);
  const stopIdx = nearestStopIndex(state.mRows);

  const applyM = (nextM: number) => {
    setMode("sandbox");
    setMRows(Math.min(512, Math.max(1, Math.round(nextM))));
  };

  const applyPrecision = (nextP: RooflinePrecision) => {
    setMode("sandbox");
    setPrecision(nextP);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (
      typeof HTMLInputElement !== "undefined" &&
      event.target instanceof HTMLInputElement &&
      (event.key.startsWith("Arrow") ||
        event.key === "Home" ||
        event.key === "End" ||
        event.key === "PageUp" ||
        event.key === "PageDown")
    ) {
      return;
    }
    if (
      scrollable &&
      typeof Element !== "undefined" &&
      event.target instanceof Element &&
      event.target.classList.contains("wiki-diagram-svg") &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      return;
    }
    switch (event.key) {
      case "0":
      case "Escape":
        event.preventDefault();
        setMode("svg");
        break;
      case "ArrowRight":
        event.preventDefault();
        applyM(ROOFLINE_M_STOPS[Math.min(ROOFLINE_M_STOPS.length - 1, stopIdx + 1)]!);
        break;
      case "ArrowLeft":
        event.preventDefault();
        applyM(ROOFLINE_M_STOPS[Math.max(0, stopIdx - 1)]!);
        break;
      case "1":
        event.preventDefault();
        applyPrecision("BF16");
        break;
      case "2":
        event.preventDefault();
        applyPrecision("W8A8");
        break;
    }
  };

  const ridgeX = mapLogX(state.ridgePoint);
  const roofY = mapLogY(state.peakComputeTops);
  const startX = mapLogX(0.8);
  const startY = mapLogY(0.8 * SCHEMATIC_BW_TBS);
  const dotX = mapLogX(state.intensity);
  const dotY = mapLogY(state.achievedTops);
  const dotColor = state.isComputeBound
    ? "var(--color-token)"
    : state.mRows === 1
      ? "var(--color-danger)"
      : "var(--color-comm)";
  const calloutX = Math.min(296, Math.max(108, dotX));
  const calloutY = dotY > 112 ? dotY - 16 : Math.min(168, dotY + 24);

  const ridgeM = state.precision === "W8A8" ? 235 : 222;
  const isAtRidge = state.mRows === ridgeM && (ridgeSnapped || draggingDot);

  const clientXToSvgX = (clientX: number): number => {
    const svg = svgRef.current;
    if (!svg) return dotX;
    const ctm = typeof svg.getScreenCTM === "function" ? svg.getScreenCTM() : null;
    if (ctm && ctm.a !== 0) return (clientX - ctm.e) / ctm.a;
    const rect = svg.getBoundingClientRect();
    return rect.width > 0 ? ((clientX - rect.left) / rect.width) * 380 : dotX;
  };

  const applyDraggedPoint = (clientX: number) => {
    const { mRows: nextM, snappedRidge } = resolveRooflineMRowsFromLogX(clientXToSvgX(clientX), precision);
    setMode("sandbox");
    setRidgeSnapped(snappedRidge);
    setMRows(nextM);
  };

  const handleDotPointerDown = (event: PointerEvent<SVGGElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingDot(true);
    applyDraggedPoint(event.clientX);
  };

  const handleDotPointerMove = (event: PointerEvent<SVGGElement>) => {
    if (!draggingDot) return;
    event.preventDefault();
    applyDraggedPoint(event.clientX);
  };

  const handleDotPointerEnd = (event: PointerEvent<SVGGElement>) => {
    if (!draggingDot) return;
    setDraggingDot(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleDotKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    const step = event.shiftKey ? 16 : 1;
    let next: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") next = state.mRows + step;
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = state.mRows - step;
    else if (event.key === "Home") next = 1;
    else if (event.key === "End") next = 512;
    if (next !== null) {
      event.preventDefault();
      event.stopPropagation();
      const clamped = Math.min(512, Math.max(1, next));
      setRidgeSnapped(clamped === ridgeM);
      applyM(clamped);
    }
  };
  const isSinglePreset = mode === "sandbox" && state.mRows === 1;
  const isWatershedPreset = mode === "sandbox" && state.mRows === ridgeM;
  const isPrefillPreset = mode === "sandbox" && state.mRows === 512;

  return (
    <WikiEduSandboxShell
      id={id}
      caption={caption}
      safeSvg={safeSvg}
      mode={mode}
      onToggleMode={setMode}
      scrollRef={scrollRef}
      scrollable={scrollable}
      onScroll={onScroll}
      kickerTag="母版 B · 连续调参权衡"
      kickerTitle="Roofline 算术强度 × 行数 M 与量化位宽"
      question="为什么单请求 Decode 连芯片 1% 算力都发挥不出来，拼批和 W8A8 怎么破局？"
      toolbarLabel="Roofline 行数 M 与量化精度调节"
      onToolbarKeyDown={handleKeyDown}
      extraRootAttrs={{
        "data-m-rows": state.mRows,
        "data-precision": state.precision,
        "data-bound": state.isComputeBound ? "compute" : "memory",
      }}
      toolbar={
        <>
          <fieldset className="wiki-edu-btn-row" aria-label="权重与激活精度切换">
            {ROOFLINE_PRECISIONS.map((p) => {
              const active = mode === "sandbox" && state.precision === p;
              return (
                <button
                  key={p}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`roofline-prec-${p}`}
                  aria-pressed={active}
                  style={eduBtnStyle(active, "dark")}
                  onClick={() => applyPrecision(p)}
                >
                  {p === "BF16" ? "BF16 (2字节)" : "W8A8 (1字节)"}
                </button>
              );
            })}
          </fieldset>

          <fieldset className="wiki-edu-btn-row" aria-label="打包词元行数 M 调节">
            <label htmlFor={sliderId} className="wiki-edu-slider-chip">
              <span className="mono">{`M = ${state.mRows}`}</span>
              <input
                id={sliderId}
                type="range"
                min={1}
                max={512}
                step={1}
                value={state.mRows}
                data-testid="roofline-m-slider"
                aria-valuetext={`M=${state.mRows} tokens`}
                onPointerDown={() => setMode("sandbox")}
                onChange={(e) => applyM(Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="roofline-preset-decode"
              aria-pressed={isSinglePreset}
              style={eduBtnStyle(isSinglePreset, "dark")}
              onClick={() => applyM(1)}
            >
              单请求 M=1
            </button>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="roofline-preset-watershed"
              aria-pressed={isWatershedPreset}
              style={eduBtnStyle(isWatershedPreset, "teal")}
              onClick={() => applyM(ridgeM)}
            >
              {`试试 M=${ridgeM} 脊点`}
            </button>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="roofline-preset-prefill"
              aria-pressed={isPrefillPreset}
              style={eduBtnStyle(isPrefillPreset, "teal")}
              onClick={() => applyM(512)}
            >
              长文 M=512
            </button>
          </fieldset>
        </>
      }
      takeawayBadge={state.regimeBadge}
      takeawayTone={state.isComputeBound ? "default" : state.mRows === 1 ? "danger" : "warn"}
      takeaway={
        state.isComputeBound ? (
          <>
            <strong>进入算力平顶区</strong>：搬 1 次 <strong>{`${state.weightMiB} MiB`}</strong>{" "}
            权重一口气算完 <strong>{`${state.mRows} 行`}</strong>词元，强度达{" "}
            <strong>{`${state.intensity} ${state.unitLabel}`}</strong>
            ，越过脊点 <strong>{state.ridgePoint}</strong> 达到理论 Roofline
            平顶上限（实测还受核间等待与未融合量化影响）！
          </>
        ) : (
          <>
            <strong>受困显存带宽斜坡</strong>：<span className="mono">{`M=${state.mRows}`}</span> 时权重占流量{" "}
            <strong>{`${state.weightSharePct}%`}</strong>，强度仅{" "}
            <strong>{`${state.intensity} ${state.unitLabel}`}</strong>
            ，仅触及理论屋顶的 <strong>{`${state.ceilingUtilizationPct}%`}</strong>！
          </>
        )
      }
      kpi={`I = ${state.intensity} ${state.unitLabel} · 理想吞吐上限 ${state.achievedTops} ${state.rateUnit}`}
      detailsSummary="查看工程与源码细节（Qwen3-8B q_proj 精确算式 / M=228 脊点交错 / 950DT BF16 脊点左移）"
      detailsContent={
        <>
          按 <code>Qwen3-8B</code> 线性投影 <code>[M, 4096] × [4096, 4096]</code> 核算：乘加量{" "}
          <code>2MNK = {state.flopsText}</code>，理想 HBM 总流量 <code>{state.totalMiB.toFixed(2)} MiB</code>
          （权重 <code>{state.weightMiB.toFixed(2)} MiB</code> + 激活读写{" "}
          <code>{state.actMiB.toFixed(2)} MiB</code>）。教学标尺采用 <code>β_HBM = 1.6 TB/s</code>、BF16{" "}
          <code>320 TFLOP/s</code>（脊点 <code>200 FLOP/B</code>，<code>M=222</code>）；W8A8 同时把屋顶翻倍至{" "}
          <code>640 TOP/s</code>（脊点 <code>400 OP/B</code>）并把权重压半，使算术强度近似翻倍，临界行数仅因 2
          字节 BF16 输出写回微移至 <code>M=235</code>——例如在 <code>{`M=${CROSSOVER_M}`}</code> 处，BF16
          已越脊点（
          <code>{`${CROSSOVER_BF16.intensity} ${CROSSOVER_BF16.unitLabel}`}</code>），W8A8 仍在斜坡（
          <code>{`${CROSSOVER_W8A8.intensity} ${CROSSOVER_W8A8.unitLabel} < ${CROSSOVER_W8A8.ridgePoint}`}</code>
          ）但理想吞吐上限已跃升至 <code>{`${CROSSOVER_W8A8.achievedTops} ${CROSSOVER_W8A8.rateUnit}`}</code>
          。注意：原生分块 FP8 在 Atlas A2/A3 上（<code>v0.34.0</code> 起）启动即由{" "}
          <code>_require_fp8_weight_matmul()</code> 抛 <code>NotImplementedError</code> 阻断，不再静默展开回
          BF16；仅昇腾 950 支持（默认 <code>fp8_mode=&quot;mxfp8&quot;</code> 重定量为 1B MXFP8，或显式开启{" "}
          <code>fp8_mode=&quot;native&quot;</code> 原生 128×128 分块 FP8；<code>950DT</code>{" "}
          凭 <code>4.0 TB/s</code> 将仅 Cube BF16 脊点左移至 <code>486 ÷ 4.0 = 121.5 FLOP/B</code>
          ，不可直接拿该数值套算 MXFP8 屋顶）；长上下文非共享 GQA KV 强度恒锁 <code>≈ 4 FLOP/B</code>，稀疏
          MoE 单专家有效行数还会被路由分流稀释，线上可开启 <code>--enable-mfu-metrics</code> 对账。
        </>
      }
    >
      <div className="wiki-edu-dual-grid">
        <div className={`wiki-edu-panel${state.mRows === 1 ? " is-oom" : ""}`}>
          <div className="wiki-edu-panel-head">
            <span className="wiki-edu-panel-title">① 搬运账本：权重摊薄了多少？</span>
            <span className={`wiki-edu-badge ${state.regimeTone}`}>{`权重占 ${state.weightSharePct}%`}</span>
          </div>

          <div className="wiki-edu-lane-box">
            <div className="wiki-edu-lane-label">
              <span>本步 HBM 读写构成</span>
              <span className="mono">{`总流量 ${state.totalMiB.toFixed(2)} MiB`}</span>
            </div>
            <div
              className="wiki-edu-track"
              style={{
                display: "flex",
                height: 28,
                borderRadius: 6,
                overflow: "hidden",
                border: "1px solid var(--color-line-strong)",
                background: "var(--color-surface)",
              }}
            >
              <div
                className="wiki-edu-op is-piece"
                style={{
                  flex: Math.max(0.06, state.weightMiB / state.totalMiB),
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "0 8px",
                  fontSize: 12,
                  fontWeight: 700,
                  whiteSpace: "nowrap",
                  background: "var(--color-weight-soft)",
                  color: "var(--color-weight-ink)",
                  borderRight: "1px solid var(--color-weight)",
                }}
              >
                {`权重 ${state.weightMiB.toFixed(0)}M`}
              </div>
              <div
                className="wiki-edu-op is-full"
                title={
                  state.actMiB / state.totalMiB < 0.03
                    ? "示意保底宽：按真实占比绘制将不足 1 像素，精确值见下方说明"
                    : undefined
                }
                style={{
                  flex: Math.max(0.03, state.actMiB / state.totalMiB),
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: state.actMiB / state.totalMiB >= 0.14 ? "0 8px" : "0 2px",
                  fontSize: 12,
                  fontWeight: 700,
                  whiteSpace: "nowrap",
                  background: "var(--color-token-soft)",
                  color: "var(--color-token-ink)",
                }}
              >
                {state.actMiB / state.totalMiB >= 0.14 ? `激活 ${state.actMiB.toFixed(2)}M` : ""}
              </div>
            </div>
            {state.actMiB / state.totalMiB < 0.14 && (
              <div className="wiki-edu-lane-label" style={{ marginTop: 2 }}>
                <span>
                  {state.actMiB / state.totalMiB < 0.03
                    ? "激活占比极微（绿条示意保底宽，几乎全在搬权重）"
                    : "激活读写仅占极窄比例（几乎全在搬权重）"}
                </span>
                <span className="mono">{`激活 ${state.actMiB.toFixed(2)} MiB (${(100 - state.weightSharePct).toFixed(2)}%)`}</span>
              </div>
            )}
          </div>

          <div className="wiki-edu-metrics">
            <div className="wiki-edu-metric-row">
              <span className="wiki-edu-metric-label">本步乘加总量</span>
              <span className="wiki-edu-metric-val">{state.flopsText}</span>
            </div>
            <div className="wiki-edu-metric-row">
              <span className="wiki-edu-metric-label">权重复用次数 × 单卡理想吞吐上限</span>
              <span className="wiki-edu-metric-val">{`复用 ${state.mRows}× · ${state.achievedTops} ${state.rateUnit}`}</span>
            </div>
            {!state.isComputeBound && (
              <button
                type="button"
                className="wiki-edu-btn"
                data-testid="roofline-apply-boost"
                style={eduBtnStyle(false)}
                onClick={() => {
                  if (state.precision === "BF16" && state.mRows < 16) {
                    applyPrecision("W8A8");
                    applyM(16);
                  } else {
                    applyM(512);
                  }
                }}
              >
                {state.precision === "BF16" && state.mRows < 16
                  ? "⚡ 试试 W8A8 + 拼批 M=16 提速"
                  : "⚡ 推到 M=512 冲上算力屋顶"}
              </button>
            )}
          </div>
        </div>

        <div className="wiki-edu-panel">
          <div className="wiki-edu-panel-head">
            <span className="wiki-edu-panel-title">② Roofline 对数屋顶落点</span>
            <span className={`wiki-edu-badge ${state.isComputeBound ? "is-good" : "is-warn"}`}>
              {`屋顶占比 ${state.ceilingUtilizationPct}%`}
            </span>
          </div>

          <svg
            ref={svgRef}
            viewBox="0 0 380 204"
            width="380"
            height="204"
            style={{ width: "100%", height: "auto", display: "block" }}
            role="img"
            aria-label={`Roofline 工作点：M=${state.mRows}, ${state.precision}, I=${state.intensity}`}
          >
            <defs>
              <marker
                id={mAxis}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M0,1 L9,5 L0,9 z" fill="var(--color-ink-muted)" />
              </marker>
            </defs>
            <rect
              x="38"
              y="18"
              width="326"
              height="162"
              rx="8"
              fill="var(--color-surface)"
              stroke="var(--color-line)"
            />
            <line
              x1="46"
              y1="176"
              x2="358"
              y2="176"
              stroke="var(--color-ink-muted)"
              strokeWidth="1.4"
              markerEnd={`url(#${mAxis})`}
            />
            <line
              x1="46"
              y1="176"
              x2="46"
              y2="24"
              stroke="var(--color-ink-muted)"
              strokeWidth="1.4"
              markerEnd={`url(#${mAxis})`}
            />

            <line
              x1={ridgeX}
              y1={roofY}
              x2={ridgeX}
              y2="176"
              stroke={isAtRidge ? "var(--color-reader-accent)" : "var(--color-line-strong)"}
              strokeWidth={isAtRidge ? "1.8" : "1.4"}
              strokeDasharray="4 3"
            />
            <path
              d={`M ${startX} ${startY} L ${ridgeX} ${roofY} L 356 ${roofY}`}
              fill="none"
              stroke={state.precision === "W8A8" ? "var(--color-comm)" : "var(--color-kv)"}
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <line
              x1={dotX}
              y1={dotY}
              x2={dotX}
              y2="176"
              stroke={dotColor}
              strokeWidth="1.2"
              strokeDasharray="3 3"
              opacity={draggingDot ? 0.9 : 0.45}
            />

            <g
              className="wiki-tank-drag-handle"
              style={{ cursor: "ew-resize" }}
              role="slider"
              tabIndex={0}
              data-testid="roofline-dot-drag-handle"
              data-dragging={draggingDot ? "true" : "false"}
              data-detent={isAtRidge ? "true" : "false"}
              aria-label="左右拖拽 Roofline 工作点沿带宽斜坡爬升越过脊点"
              aria-orientation="horizontal"
              aria-valuemin={1}
              aria-valuemax={512}
              aria-valuenow={state.mRows}
              aria-valuetext={`M=${state.mRows}, 算术强度 ${state.intensity} ${state.unitLabel}`}
              onPointerDown={handleDotPointerDown}
              onPointerMove={handleDotPointerMove}
              onPointerUp={handleDotPointerEnd}
              onPointerCancel={handleDotPointerEnd}
              onKeyDown={handleDotKeyDown}
            >
              <circle cx={dotX} cy={dotY} r="18" fill="transparent" />
              <circle
                cx={dotX}
                cy={dotY}
                r={draggingDot ? "12" : "10"}
                fill={dotColor}
                fillOpacity={draggingDot || isAtRidge ? "0.22" : "0.12"}
              />
              <circle
                className="wiki-tank-handle-pill"
                cx={dotX}
                cy={dotY}
                r="7.5"
                fill={isAtRidge ? "var(--color-reader-accent)" : dotColor}
                stroke="var(--color-surface-elevated)"
                strokeWidth="2"
              />
            </g>

            <text x="56" y="38" fontSize="12" fontWeight="700" fill="var(--color-danger)">
              带宽斜坡
            </text>
            <text
              x="354"
              y={roofY - 8}
              textAnchor="end"
              fontSize="12"
              fontWeight="700"
              fill="var(--color-token)"
            >
              算力平顶
            </text>
            <text x={ridgeX} y="194" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
              {`脊点 ${state.ridgePoint}`}
            </text>
            <text
              x={calloutX}
              y={calloutY}
              textAnchor="middle"
              fontSize="12"
              fontWeight="700"
              fill="var(--color-ink)"
            >
              {`↔ M=${state.mRows} (${state.intensity})`}
            </text>
          </svg>
        </div>
      </div>
    </WikiEduSandboxShell>
  );
}
