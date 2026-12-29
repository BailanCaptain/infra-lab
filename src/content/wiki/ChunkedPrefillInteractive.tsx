import { type KeyboardEvent, type PointerEvent, useId, useMemo, useRef, useState } from "react";
import { eduBtnStyle, type InteractiveDiagramProps, WikiEduSandboxShell } from "./WikiEduSandboxShell";

export const CHUNKED_BUDGET_OPTIONS = [512, 1024, 2048, 4096] as const;
export type ChunkedBudgetOption = (typeof CHUNKED_BUDGET_OPTIONS)[number];

export const DECODE_CONCURRENCY_OPTIONS = [0, 2, 8, 32] as const;
export type DecodeConcurrencyOption = (typeof DECODE_CONCURRENCY_OPTIONS)[number];

export const SPEC_DRAFT_OPTIONS = [0, 3] as const;
export type SpecDraftOption = (typeof SPEC_DRAFT_OPTIONS)[number];

export type ChunkedDiagramMode = "svg" | "sandbox";

/** 与 chunked-prefill.md「Qwen3-8B 在 2048 预算下怎样切开 6,000 词」主算例完全对齐 */
export const NEW_PROMPT_TOKENS = 6000;

export interface ChunkStepSlice {
  readonly stepIndex: number;
  readonly decodeTokens: number;
  readonly prefillTokens: number;
  readonly startPos: number;
  readonly endPos: number;
  readonly historyReadPositions: number;
  readonly stepCostUnits: number;
  readonly emitsFirstToken: boolean;
}

export interface ChunkedPrefillPlan {
  readonly budget: ChunkedBudgetOption;
  readonly decodeConcurrency: DecodeConcurrencyOption;
  readonly specDraftK: SpecDraftOption;
  readonly decodeSlotsPerStep: number;
  readonly prefillCapacityPerStep: number;
  readonly firstStepSlack: number;
  readonly chunkCount: number;
  readonly slices: readonly ChunkStepSlice[];
  readonly cumulativeHistoryPositions: number;
  readonly peakStepUnits: number;
  readonly totalTtftUnits: number;
}

export function computeChunkedPrefillPlan(
  budget: ChunkedBudgetOption,
  decodeConcurrency: DecodeConcurrencyOption,
  specDraftK: SpecDraftOption = 0,
): ChunkedPrefillPlan {
  const decodeSlotsPerStep = decodeConcurrency * (1 + specDraftK);
  const prefillCapacityPerStep = Math.max(1, budget - decodeSlotsPerStep);
  const slices: ChunkStepSlice[] = [];
  let computed = 0;
  let stepIndex = 1;
  while (computed < NEW_PROMPT_TOKENS) {
    const prefillTokens = Math.min(NEW_PROMPT_TOKENS - computed, prefillCapacityPerStep);
    const startPos = computed;
    const endPos = computed + prefillTokens - 1;
    const historyReadPositions = computed + prefillTokens;
    const stepCostUnits = Math.round(140 + decodeSlotsPerStep * 2 + prefillTokens + computed * 0.12);
    computed += prefillTokens;
    slices.push({
      stepIndex,
      decodeTokens: decodeSlotsPerStep,
      prefillTokens,
      startPos,
      endPos,
      historyReadPositions,
      stepCostUnits,
      emitsFirstToken: computed >= NEW_PROMPT_TOKENS,
    });
    stepIndex++;
  }
  const firstSlice = slices[0]!;
  const firstStepSlack = Math.max(0, budget - decodeSlotsPerStep - firstSlice.prefillTokens);
  const cumulativeHistoryPositions = slices.reduce((acc, s) => acc + s.historyReadPositions, 0);
  const peakStepUnits = Math.max(...slices.map((s) => s.stepCostUnits));
  const totalTtftUnits = slices.reduce((acc, s) => acc + s.stepCostUnits, 0);

  return {
    budget,
    decodeConcurrency,
    specDraftK,
    decodeSlotsPerStep,
    prefillCapacityPerStep,
    firstStepSlack,
    chunkCount: slices.length,
    slices,
    cumulativeHistoryPositions,
    peakStepUnits,
    totalTtftUnits,
  };
}

/** 固定共享时间轴标尺：按最薄预算 (512) + 32 并发 + K=3 的最慢 TTFT 封顶，保证调小预算时首字点真实右移 */
const FIXED_AXIS_REF_UNITS = computeChunkedPrefillPlan(512, 32, 3).totalTtftUnits;
const GANTT_AXIS_X0 = 84;
const GANTT_AXIS_W = 640;

/** 根据甘特轨拖拽横坐标吸附到最近的单步批预算档位（512 / 1024 / 2048 / 4096）。 */
export function resolveChunkedBudgetFromGanttX(
  svgX: number,
  decodeConcurrency: DecodeConcurrencyOption,
  specDraftK: SpecDraftOption,
): ChunkedBudgetOption {
  let bestBudget: ChunkedBudgetOption = CHUNKED_BUDGET_OPTIONS[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const opt of CHUNKED_BUDGET_OPTIONS) {
    const p = computeChunkedPrefillPlan(opt, decodeConcurrency, specDraftK);
    const firstEndX =
      GANTT_AXIS_X0 + Math.min(1, p.slices[0]!.stepCostUnits / FIXED_AXIS_REF_UNITS) * GANTT_AXIS_W;
    const dist = Math.abs(svgX - firstEndX);
    if (dist < bestDist) {
      bestDist = dist;
      bestBudget = opt;
    }
  }
  return bestBudget;
}

export interface ChunkedPrefillInteractiveProps extends InteractiveDiagramProps {
  readonly initialMode?: ChunkedDiagramMode | undefined;
  readonly initialBudget?: ChunkedBudgetOption | undefined;
  readonly initialDecodeConcurrency?: DecodeConcurrencyOption | undefined;
  readonly initialSpecDraftK?: SpecDraftOption | undefined;
}

export function ChunkedPrefillInteractive({
  id,
  safeSvg,
  caption,
  scrollRef,
  scrollable,
  onScroll,
  initialMode = "sandbox",
  initialBudget = 2048,
  initialDecodeConcurrency = 2,
  initialSpecDraftK = 0,
}: ChunkedPrefillInteractiveProps) {
  const [mode, setMode] = useState<ChunkedDiagramMode>(initialMode);
  const [budget, setBudget] = useState<ChunkedBudgetOption>(initialBudget);
  const [decodeConcurrency, setDecodeConcurrency] =
    useState<DecodeConcurrencyOption>(initialDecodeConcurrency);
  const [specDraftK, setSpecDraftK] = useState<SpecDraftOption>(initialSpecDraftK);
  const [draggingCut, setDraggingCut] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const sliderId = useId();
  const plan = useMemo(
    () => computeChunkedPrefillPlan(budget, decodeConcurrency, specDraftK),
    [budget, decodeConcurrency, specDraftK],
  );
  const budgetIdx = CHUNKED_BUDGET_OPTIONS.indexOf(budget);

  const applyBudget = (next: ChunkedBudgetOption) => {
    setMode("sandbox");
    setBudget(next);
  };

  const applyDecode = (next: DecodeConcurrencyOption) => {
    setMode("sandbox");
    setDecodeConcurrency(next);
  };

  const applySpecK = (next: SpecDraftOption) => {
    setMode("sandbox");
    setSpecDraftK(next);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (typeof HTMLInputElement !== "undefined" && event.target instanceof HTMLInputElement) return;
    if (
      scrollable &&
      typeof Element !== "undefined" &&
      event.target instanceof Element &&
      event.target.classList.contains("wiki-diagram-svg") &&
      (event.key === "ArrowLeft" || event.key === "ArrowRight")
    ) {
      return;
    }
    if (event.key === "0" || event.key === "Escape") {
      event.preventDefault();
      setMode("svg");
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      applyBudget(CHUNKED_BUDGET_OPTIONS[Math.min(3, budgetIdx + 1)]!);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      applyBudget(CHUNKED_BUDGET_OPTIONS[Math.max(0, budgetIdx - 1)]!);
    }
  };

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const mFirstTok = `${id}-${uid}-chunk-first`;
  const firstChunk = plan.slices[0]!.prefillTokens;
  const hasDecodeUsers = plan.decodeSlotsPerStep > 0;
  const isDecodeStalled = hasDecodeUsers && plan.peakStepUnits >= 3000;
  const isManySteps = plan.chunkCount >= 5;
  const sliceSeqText = `[${plan.slices.map((s) => s.prefillTokens).join(", ")}]`;
  const costSeqText = `[${plan.slices.map((s) => s.stepCostUnits).join(", ")}]`;

  const colGap = plan.chunkCount > 8 ? 4 : 8;
  const slotTotalW = 800;
  const colW = (slotTotalW - (plan.chunkCount - 1) * colGap) / plan.chunkCount;
  const axisX0 = GANTT_AXIS_X0;
  const axisW = GANTT_AXIS_W;
  let accUnits = 0;
  const timeSegments = plan.slices.map((s) => {
    const x0 = axisX0 + (accUnits / FIXED_AXIS_REF_UNITS) * axisW;
    accUnits += s.stepCostUnits;
    const x1 = axisX0 + Math.min(1, accUnits / FIXED_AXIS_REF_UNITS) * axisW;
    return { slice: s, x0, x1, w: Math.max(4, x1 - x0) };
  });
  const firstStepEndX = timeSegments[0]?.x1 ?? axisX0;
  const endX = timeSegments[timeSegments.length - 1]?.x1 ?? axisX0;

  const clientXToSvgX = (clientX: number): number => {
    const svg = svgRef.current;
    if (!svg) return firstStepEndX;
    const ctm = typeof svg.getScreenCTM === "function" ? svg.getScreenCTM() : null;
    if (ctm && ctm.a !== 0) return (clientX - ctm.e) / ctm.a;
    const rect = svg.getBoundingClientRect();
    return rect.width > 0 ? ((clientX - rect.left) / rect.width) * 840 : firstStepEndX;
  };

  const applyDraggedCut = (clientX: number) => {
    const nextBudget = resolveChunkedBudgetFromGanttX(clientXToSvgX(clientX), decodeConcurrency, specDraftK);
    applyBudget(nextBudget);
  };

  const handleCutPointerDown = (event: PointerEvent<SVGGElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingCut(true);
    applyDraggedCut(event.clientX);
  };

  const handleCutPointerMove = (event: PointerEvent<SVGGElement>) => {
    if (!draggingCut) return;
    event.preventDefault();
    applyDraggedCut(event.clientX);
  };

  const handleCutPointerEnd = (event: PointerEvent<SVGGElement>) => {
    if (!draggingCut) return;
    setDraggingCut(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleCutKeyDown = (event: KeyboardEvent<SVGGElement>) => {
    let nextIdx: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") nextIdx = Math.min(3, budgetIdx + 1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") nextIdx = Math.max(0, budgetIdx - 1);
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = 3;
    if (nextIdx !== null) {
      event.preventDefault();
      event.stopPropagation();
      applyBudget(CHUNKED_BUDGET_OPTIONS[nextIdx]!);
    }
  };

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
      kickerTag="连续调参权衡"
      kickerTitle="Chunked Prefill（6,000 词长提问 × 预算与投机槽位跷跷板）"
      question="一条 6,000 token 长提问插队时，把预算切薄为什么能让老用户更丝滑、却把新请求首字推晚？"
      toolbarLabel="Chunked Prefill 预算、并发与投机槽位控制"
      onToolbarKeyDown={handleKeyDown}
      extraRootAttrs={{
        "data-budget": budget,
        "data-decode": decodeConcurrency,
        "data-spec-k": specDraftK,
      }}
      toolbar={
        <>
          <fieldset className="wiki-edu-btn-row" aria-label="单步批预算 max_num_batched_tokens">
            <label htmlFor={sliderId} className="wiki-edu-slider-chip">
              <span>{`预算 ${budget}`}</span>
              <input
                id={sliderId}
                type="range"
                min={0}
                max={CHUNKED_BUDGET_OPTIONS.length - 1}
                step={1}
                value={budgetIdx}
                data-testid="chunked-budget-slider"
                aria-valuetext={`${budget} tokens`}
                onPointerDown={() => setMode("sandbox")}
                onChange={(e) => {
                  const next = CHUNKED_BUDGET_OPTIONS[Number(e.target.value)];
                  if (next !== undefined) applyBudget(next);
                }}
              />
            </label>
            {CHUNKED_BUDGET_OPTIONS.map((opt) => {
              const active = mode === "sandbox" && budget === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`chunked-budget-${opt}`}
                  aria-pressed={active}
                  aria-current={active ? "step" : undefined}
                  style={eduBtnStyle(active, "teal")}
                  onClick={() => applyBudget(opt)}
                >
                  {opt === 2048 ? "2048 (默认)" : `${opt}`}
                </button>
              );
            })}
          </fieldset>

          <fieldset className="wiki-edu-btn-row" aria-label="在聊老用户数与投机草稿数">
            {DECODE_CONCURRENCY_OPTIONS.map((dec) => {
              const active = mode === "sandbox" && decodeConcurrency === dec;
              return (
                <button
                  key={dec}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`chunked-decode-${dec}`}
                  aria-pressed={active}
                  aria-current={active ? "step" : undefined}
                  style={eduBtnStyle(active, "dark")}
                  onClick={() => applyDecode(dec)}
                >
                  {`老用户 ${dec}`}
                </button>
              );
            })}
            {SPEC_DRAFT_OPTIONS.map((k) => {
              const active = mode === "sandbox" && specDraftK === k;
              return (
                <button
                  key={k}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`chunked-spec-${k}`}
                  aria-pressed={active}
                  style={eduBtnStyle(active, "accent")}
                  onClick={() => applySpecK(k)}
                >
                  {k === 0 ? "无投机 (1槽/人)" : "投机 K=3 (4槽/人)"}
                </button>
              );
            })}
          </fieldset>
        </>
      }
      takeawayBadge={`${plan.chunkCount} 步算完 6,000 词`}
      takeawayTone={isDecodeStalled ? "danger" : isManySteps ? "warn" : "default"}
      takeaway={
        isDecodeStalled ? (
          <>
            <strong>预算开太大（{plan.budget}）</strong>：每步先扣{" "}
            <strong>{`${plan.decodeSlotsPerStep} 个 Decode 槽位`}</strong>后，6,000 词切为{" "}
            <span className="mono">{sliceSeqText}</span>（仅 {plan.chunkCount}{" "}
            步出首字，下轨橙箭头最靠左）；但第 1 步单步塞入 <strong>{`${firstChunk} 词`}</strong>（步成本{" "}
            <strong>{plan.peakStepUnits}</strong>
            ），老用户吐字明显停顿！
          </>
        ) : !hasDecodeUsers && plan.chunkCount <= 2 ? (
          <>
            <strong>无老用户独占预填充（D=0）</strong>：当前无在跑 Decode（老请求 ITL 无样本），6,000 词切为{" "}
            <span className="mono">{sliceSeqText}</span>，{plan.chunkCount} 步算完即出首字。
          </>
        ) : isManySteps ? (
          <>
            <strong>预算切很薄（{plan.budget}）</strong>：
            {hasDecodeUsers
              ? `单步峰值成本压低至 ${plan.peakStepUnits}（下轨绿色吐字点极密），但 `
              : "当前无在跑 Decode（ITL 无样本），"}
            6,000 词被迫切成 <strong>{`${plan.chunkCount} 步`}</strong>，下轨橙色首字箭头明显右移（累计成本{" "}
            <strong>{plan.totalTtftUnits}</strong>）。
          </>
        ) : (
          <>
            <strong>平衡甜点档（{plan.budget}）</strong>：
            {hasDecodeUsers ? (
              <>
                每步先保{" "}
                <strong>{`${decodeConcurrency} 位老用户 × ${1 + specDraftK} 槽 = ${plan.decodeSlotsPerStep} 槽`}</strong>
                ，余下 <strong>{`${plan.prefillCapacityPerStep} 格`}</strong>给长文（切为{" "}
                <span className="mono">{sliceSeqText}</span>），第 {plan.chunkCount} 步末发首字。
              </>
            ) : (
              <>
                每步切 <strong>{`${plan.prefillCapacityPerStep} 格`}</strong>（
                <span className="mono">{sliceSeqText}</span>），第 {plan.chunkCount} 步发出首字。
              </>
            )}
          </>
        )
      }
      kpi={`切片 ${sliceSeqText} · 共 ${plan.chunkCount} 步 · 峰值步成本 ${plan.peakStepUnits} · 累计 TTFT ${plan.totalTtftUnits}`}
      detailsSummary="查看 v0.34.0 昇腾耦合规则（2048 默认回落 / 1+K 投机槽 / SP+PCP 取整 / 自适应阈值）"
      detailsContent={
        <>
          单步预算 <code>max_num_batched_tokens = {plan.budget}</code> 先扣减在跑 Decode 槽位（
          <code>
            {decodeConcurrency} × (1+{specDraftK}) = {plan.decodeSlotsPerStep}
          </code>
          ），每步余 <code>{plan.prefillCapacityPerStep}</code> token 切给 6,000 词新提示词（
          <code>[{plan.slices.map((s) => s.prefillTokens).join(" + ")}]</code>），跨步累计读取历史{" "}
          {plan.cumulativeHistoryPositions.toLocaleString()} 个位置（
          {(plan.cumulativeHistoryPositions / NEW_PROMPT_TOKENS).toFixed(2)}×）。昇腾 <code>v0.34.0</code>{" "}
          在线 <code>vllm serve</code> 因参数解析期尚未初始化 <code>torch_npu</code>（抛{" "}
          <code>NotImplementedError</code>）默认落到 <code>2048</code>；开 <code>SP + PCP &gt; 1</code> 时按{" "}
          <code>tp × pcp</code> 向上取整；单请求独跑豁免 <code>long_prefill_token_threshold</code> 截断，开{" "}
          <code>long_prefill_token_threshold_adaptive</code> 按人均预算兜底，<code>PP &gt; 1</code>{" "}
          非末级可按需放宽预算压低 TTFT。
        </>
      }
    >
      <style>{`
        .chunked-desktop-svg { display: block; width: 100%; max-width: 840px; height: auto; }
        .chunked-mobile-stack { display: none; }
        @container reader-main (max-width: 868px) {
          .chunked-desktop-svg { display: none; }
          .chunked-mobile-stack { display: flex; flex-direction: column; gap: 10px; }
        }
      `}</style>
      <div style={{ display: "flex", flexDirection: "column", gap: "12px", minWidth: 0 }}>
        <div className="chunked-desktop-svg">
          <svg
            ref={svgRef}
            viewBox="0 0 840 246"
            width="840"
            height="246"
            style={{ width: "100%", maxWidth: "840px", height: "auto", display: "block" }}
            role="img"
            aria-label={`Chunked Prefill 双轨图：预算 ${plan.budget}，老用户 ${decodeConcurrency} 人（占 ${plan.decodeSlotsPerStep} 槽），切 ${plan.chunkCount} 步`}
          >
            <defs>
              <marker
                id={mFirstTok}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M0,1 L9,5 L0,9 z" fill="var(--color-accent)" />
              </marker>
            </defs>

            <rect
              x="10"
              y="8"
              width="820"
              height="114"
              rx="9"
              fill="var(--color-surface)"
              stroke="var(--color-line)"
              strokeWidth="1.3"
            />
            <text x="20" y="28" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
              ① 上轨：每步批预算槽位（Decode 优先 + Prefill + 剩余空槽）
            </text>
            <text x="820" y="28" textAnchor="end" fontSize="12" fontWeight="700" fill="var(--color-kv-ink)">
              {`B=${plan.budget} · 共 ${plan.chunkCount} 步`}
            </text>

            {plan.slices.map((s, idx) => {
              const x = 20 + idx * (colW + colGap);
              const cx = Number((x + colW / 2).toFixed(1));
              const boxH = 54;
              const boxY = 40;
              const slack = Math.max(0, plan.budget - s.decodeTokens - s.prefillTokens);
              const decH = s.decodeTokens > 0 ? Math.max(8, (s.decodeTokens / plan.budget) * boxH) : 0;
              const remH = Math.max(0, boxH - decH);
              const nonDecTokens = s.prefillTokens + slack;
              const prefH =
                s.prefillTokens > 0 && nonDecTokens > 0
                  ? Math.min(remH, Math.max(slack > 0 ? 4 : remH, (s.prefillTokens / nonDecTokens) * remH))
                  : 0;
              const slackH = Math.max(0, remH - prefH);
              return (
                <g key={s.stepIndex}>
                  {slackH > 0 && (
                    <rect x={x} y={boxY} width={colW} height={slackH} fill="var(--color-surface-sunken)" />
                  )}
                  <rect
                    x={x}
                    y={boxY + slackH}
                    width={colW}
                    height={prefH}
                    fill={isDecodeStalled && idx === 0 ? "var(--color-accent-soft)" : "var(--color-kv-soft)"}
                  />
                  {decH > 0 && (
                    <rect
                      x={x}
                      y={boxY + slackH + prefH}
                      width={colW}
                      height={decH}
                      fill="var(--color-token-soft)"
                    />
                  )}
                  <rect
                    x={x}
                    y={boxY}
                    width={colW}
                    height={boxH}
                    rx="5"
                    fill="none"
                    stroke={s.emitsFirstToken ? "var(--color-accent)" : "var(--color-kv)"}
                    strokeWidth={s.emitsFirstToken ? "1.8" : "1.3"}
                  />
                  {colW >= 42 && (
                    <>
                      <text
                        x={cx}
                        y="62"
                        textAnchor="middle"
                        fontSize="12"
                        fontWeight="700"
                        fill="var(--color-ink)"
                      >
                        {`S${s.stepIndex}`}
                      </text>
                      <text
                        x={cx}
                        y="83"
                        textAnchor="middle"
                        fontSize="12"
                        fontWeight="700"
                        fill="var(--color-kv-ink)"
                      >
                        {`${s.prefillTokens}`}
                      </text>
                    </>
                  )}
                  {colW >= 54 && (
                    <text x={cx} y="112" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
                      {plan.chunkCount <= 4 ? `D${s.decodeTokens}·余${slack}` : `D${s.decodeTokens}`}
                    </text>
                  )}
                </g>
              );
            })}

            <rect
              x="10"
              y="130"
              width="820"
              height="108"
              rx="9"
              fill="var(--color-surface)"
              stroke={isDecodeStalled ? "var(--color-accent)" : "var(--color-line)"}
              strokeWidth={isDecodeStalled ? "1.6" : "1.3"}
            />
            <text x="20" y="150" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
              ② 下轨：统一标尺模拟耗时轴 · 拖拽首步预算切割边界
            </text>
            <text
              x="820"
              y="150"
              textAnchor="end"
              fontSize="12"
              fontWeight="700"
              fill={isDecodeStalled ? "var(--color-accent)" : "var(--color-token)"}
            >
              {hasDecodeUsers ? `峰值步成本 ${plan.peakStepUnits}` : "老请求 ITL 无样本"}
            </text>

            <line
              x1={axisX0}
              y1="231"
              x2={axisX0 + axisW}
              y2="231"
              stroke="var(--color-line)"
              strokeWidth="1.2"
              strokeDasharray="4 3"
            />

            <text x="20" y="181" fontSize="12" fontWeight="700" fill="var(--color-ink)">
              老请求
            </text>
            {!hasDecodeUsers ? (
              <g>
                <rect
                  x={axisX0}
                  y="163"
                  width={Math.max(180, endX - axisX0)}
                  height="26"
                  rx="5"
                  fill="var(--color-surface-sunken)"
                  stroke="var(--color-line)"
                  strokeDasharray="5 3"
                />
                <text
                  x={axisX0 + Math.max(180, endX - axisX0) / 2}
                  y="181"
                  textAnchor="middle"
                  fontSize="12"
                  fill="var(--color-ink-muted)"
                >
                  D = 0：无在跑老请求（ITL 无样本）
                </text>
              </g>
            ) : (
              <g>
                {timeSegments.map(({ slice, x0, x1, w }) => {
                  const highCost = slice.stepCostUnits >= 3000;
                  return (
                    <g key={slice.stepIndex}>
                      <rect
                        x={x0}
                        y="163"
                        width={w}
                        height="26"
                        rx="4"
                        fill={highCost ? "var(--color-accent-soft)" : "var(--color-token-soft)"}
                        stroke={highCost ? "var(--color-accent)" : "var(--color-token)"}
                        strokeWidth="1.3"
                      />
                      <circle
                        cx={x1}
                        cy="176"
                        r="4"
                        fill={highCost ? "var(--color-accent)" : "var(--color-token)"}
                      />
                    </g>
                  );
                })}
                <text
                  x={Math.min(754, endX + 10)}
                  y="181"
                  fontSize="12"
                  fontWeight="700"
                  fill="var(--color-token)"
                >
                  吐字点
                </text>
              </g>
            )}

            <text x="20" y="220" fontSize="12" fontWeight="700" fill="var(--color-ink)">
              新长文
            </text>
            {timeSegments.map(({ slice, x0, w }) => (
              <g key={slice.stepIndex}>
                <rect
                  x={x0}
                  y="202"
                  width={w}
                  height="26"
                  rx="4"
                  fill={slice.emitsFirstToken ? "var(--color-accent-soft)" : "var(--color-kv-soft)"}
                  stroke={slice.emitsFirstToken ? "var(--color-accent)" : "var(--color-kv)"}
                  strokeWidth="1.4"
                />
                {w >= 54 && (
                  <text
                    x={x0 + w / 2}
                    y="220"
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="700"
                    fill="var(--color-ink)"
                  >
                    {`${slice.stepCostUnits}`}
                  </text>
                )}
              </g>
            ))}
            <line
              x1={endX}
              y1="215"
              x2={Math.min(746, endX + 18)}
              y2="215"
              stroke="var(--color-accent)"
              strokeWidth="1.8"
              markerEnd={`url(#${mFirstTok})`}
            />
            <text
              x={Math.min(754, endX + 24)}
              y="220"
              fontSize="12"
              fontWeight="700"
              fill="var(--color-accent)"
            >
              {`首字S${plan.chunkCount}`}
            </text>

            <g
              className="wiki-tank-drag-handle"
              style={{ cursor: "ew-resize" }}
              role="slider"
              tabIndex={0}
              data-testid="chunked-budget-drag-handle"
              data-dragging={draggingCut ? "true" : "false"}
              data-tension={isDecodeStalled ? "true" : "false"}
              aria-label="左右拖拽首步批预算切割边界调节 max_num_batched_tokens"
              aria-orientation="horizontal"
              aria-valuemin={CHUNKED_BUDGET_OPTIONS[0]}
              aria-valuemax={CHUNKED_BUDGET_OPTIONS[CHUNKED_BUDGET_OPTIONS.length - 1]}
              aria-valuenow={plan.budget}
              aria-valuetext={`批预算 ${plan.budget} tokens，切分 ${plan.chunkCount} 步`}
              onPointerDown={handleCutPointerDown}
              onPointerMove={handleCutPointerMove}
              onPointerUp={handleCutPointerEnd}
              onPointerCancel={handleCutPointerEnd}
              onKeyDown={handleCutKeyDown}
            >
              <rect x={firstStepEndX - 14} y="156" width="28" height="78" fill="transparent" />
              <line
                x1={firstStepEndX}
                y1="158"
                x2={firstStepEndX}
                y2="234"
                stroke={isDecodeStalled ? "var(--color-accent)" : "var(--color-reader-accent)"}
                strokeWidth={draggingCut ? "2.6" : "2"}
                strokeDasharray={draggingCut ? undefined : "4 2"}
              />
              <rect
                className="wiki-tank-handle-pill"
                x={Math.min(726, Math.max(88, firstStepEndX - 42))}
                y="186"
                width="84"
                height="20"
                rx="10"
                fill={isDecodeStalled ? "var(--color-accent)" : "var(--color-reader-accent)"}
                stroke="var(--color-surface-elevated)"
                strokeWidth="1.4"
              />
              <text
                x={Math.min(768, Math.max(130, firstStepEndX))}
                y="200"
                textAnchor="middle"
                fontSize="12"
                fontWeight="700"
                fill="var(--color-ink-inverse)"
              >
                {`↔ B=${plan.budget}`}
              </text>
            </g>
          </svg>
        </div>

        <div className="chunked-mobile-stack" data-testid="chunked-mobile-stack">
          <div className="wiki-edu-panel">
            <div className="wiki-edu-panel-head">
              <span className="wiki-edu-panel-title">① 每步批预算槽位切分</span>
              <span className="wiki-edu-badge is-mid">{`B=${plan.budget} · 共 ${plan.chunkCount} 步`}</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {plan.slices.map((s) => {
                const decPct = Math.round((s.decodeTokens / plan.budget) * 100);
                const prefPct = Math.round((s.prefillTokens / plan.budget) * 100);
                return (
                  <div key={s.stepIndex} className="wiki-edu-lane-box">
                    <div className="wiki-edu-lane-label">
                      <span>{`S${s.stepIndex}${s.emitsFirstToken ? " · 首字吐出" : ""}`}</span>
                      <strong>{`Decode ${s.decodeTokens} + Prefill ${s.prefillTokens}（成本 ${s.stepCostUnits}）`}</strong>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        height: "14px",
                        borderRadius: "5px",
                        background: "var(--color-surface-sunken)",
                        overflow: "hidden",
                      }}
                    >
                      {decPct > 0 && (
                        <div
                          style={{
                            width: `${decPct}%`,
                            background: "var(--color-token-soft)",
                            borderRight: "1px solid var(--color-token)",
                          }}
                        />
                      )}
                      {prefPct > 0 && (
                        <div
                          style={{
                            width: `${prefPct}%`,
                            background:
                              s.emitsFirstToken || isDecodeStalled
                                ? "var(--color-accent-soft)"
                                : "var(--color-kv-soft)",
                            borderRight:
                              s.emitsFirstToken || isDecodeStalled
                                ? "1.5px solid var(--color-accent)"
                                : "1px solid var(--color-kv)",
                          }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="wiki-edu-dual-grid">
          <div className={`wiki-edu-note-card${isDecodeStalled ? " is-oom" : ""}`}>
            <strong>老请求 ITL（步成本序列）</strong>：
            {hasDecodeUsers
              ? `每步 ${decodeConcurrency} 人 × ${1 + specDraftK} 槽 = ${plan.decodeSlotsPerStep} 槽优先，步成本 ${costSeqText}（峰值 ${plan.peakStepUnits}）。`
              : "D = 0 无在跑 Decode 请求，预算全部供 6,000 词新长文使用。"}
          </div>
          <div className="wiki-edu-note-card">
            <strong>v0.34.0 昇腾耦合边界</strong>：在线默认回落 <code>2048</code>；开 <code>SP+PCP</code> 按{" "}
            <code>tp×pcp</code> 向上取整；独跑豁免截断，开 <code>adaptive</code> 按人均预算兜底。
          </div>
        </div>
      </div>
    </WikiEduSandboxShell>
  );
}
