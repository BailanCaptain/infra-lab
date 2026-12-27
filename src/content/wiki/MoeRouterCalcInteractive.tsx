import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import {
  eduBtnStyle,
  type InteractiveDiagramProps,
  shouldPassKeyToRangeInput,
  WikiEduSandboxShell,
} from "./WikiEduSandboxShell";

export {
  MOE_ROUTER_CALC_APPROVED_SHA256,
  MOE_ROUTER_CALC_QWEN3_APPROVED_SHA256,
} from "./interactive-diagram-hashes";

export type MoeCalcStep = 1 | 2 | 3 | 4;
export type MoeCalcMode = "sandbox" | "svg";

export interface MoeStepMeta {
  readonly step: MoeCalcStep;
  readonly shortBtn: string;
  readonly badgeText: string;
}

export const MOE_CALC_STEPS: readonly MoeStepMeta[] = [
  { step: 1, shortBtn: "① Router 打分 z", badgeText: "步骤 1 / 4 · 门控线性点积" },
  { step: 2, shortBtn: "② Softmax + 重归一", badgeText: "步骤 2 / 4 · 选 Top-k 并重归一" },
  { step: 3, shortBtn: "③ 仅激活专家计算", badgeText: "步骤 3 / 4 · 稀疏条件计算" },
  { step: 4, shortBtn: "④ 按权重加权合回", badgeText: "步骤 4 / 4 · 加权归约输出" },
];

export const MOE_TOPK_OPTIONS = [1, 2, 3] as const;
export type MoeTopK = (typeof MOE_TOPK_OPTIONS)[number];

const EXPERT_BASE_VECS: Readonly<Record<1 | 2 | 3 | 4 | 5 | 6, readonly [number, number, number, number]>> = {
  1: [1, 1, 0, 0],
  2: [2, 0, 1, -1],
  3: [0, 1, 2, 1],
  4: [1, 0, -1, 2],
  5: [-1, 2, 0, 1],
  6: [0, -1, 1, 2],
};

const SUBSCRIPTS: Readonly<Record<1 | 2 | 3 | 4 | 5 | 6, string>> = {
  1: "₁",
  2: "₂",
  3: "₃",
  4: "₄",
  5: "₅",
  6: "₆",
};

function fmtMinusNum(val: number, decimals?: number): string {
  const clean = Math.abs(val) < 1e-9 ? 0 : val;
  const absStr =
    decimals !== undefined
      ? Math.abs(clean).toFixed(decimals)
      : Math.abs(clean - Math.round(clean)) < 1e-6
        ? `${Math.round(Math.abs(clean))}`
        : Math.abs(clean).toFixed(2);
  return clean < 0 ? `−${absStr}` : absStr;
}

export interface MoeComputedExpert {
  readonly id: 1 | 2 | 3 | 4 | 5 | 6;
  readonly logit: number;
  readonly logitText: string;
  readonly prob: number;
  readonly selected: boolean;
  readonly rankOrder: number | null;
  readonly normWeight: number;
  readonly vec: readonly [number, number, number, number];
  readonly compactVec: string;
}

export interface MoeRouterComputedState {
  readonly topK: MoeTopK;
  readonly e3Logit: number;
  readonly experts: readonly MoeComputedExpert[];
  readonly selectedOrdered: readonly MoeComputedExpert[];
  readonly pickedProbSum: number;
  readonly outVec: readonly [number, number, number, number];
  readonly outVecDisplay: string;
  readonly outVecExact6: string;
  readonly weightsExact6: string;
}

export function computeMoeRouterCalcState(topK: MoeTopK, rawE3Logit: number): MoeRouterComputedState {
  const e3Logit = Math.min(4, Math.max(-2, Math.round(rawE3Logit)));
  const rawLogits: readonly [number, number, number, number, number, number] = [0, 2, e3Logit, 0, -1, 0];
  const maxZ = Math.max(...rawLogits);
  const exps = rawLogits.map((z) => Math.exp(z - maxZ));
  const sumExp = exps.reduce((a, b) => a + b, 0);
  const probs = exps.map((e) => e / sumExp);

  const ids = [1, 2, 3, 4, 5, 6] as const;
  const rankedIds = [...ids].sort((a, b) => {
    const diff = rawLogits[b - 1]! - rawLogits[a - 1]!;
    if (Math.abs(diff) > 1e-9) return diff;
    return a - b;
  });
  const pickedIds = rankedIds.slice(0, topK);
  const pickedSet = new Set<number>(pickedIds);
  const pickedProbSum = pickedIds.reduce((acc, id) => acc + probs[id - 1]!, 0);

  const experts: MoeComputedExpert[] = ids.map((id) => {
    const logit = rawLogits[id - 1]!;
    const prob = probs[id - 1]!;
    const selected = pickedSet.has(id);
    const rankIdx = pickedIds.indexOf(id);
    const normWeight = selected && pickedProbSum > 0 ? prob / pickedProbSum : 0;
    const vec = EXPERT_BASE_VECS[id];
    const compactVec = `[${vec.map((v) => fmtMinusNum(v)).join(",")}]`;
    return {
      id,
      logit,
      logitText: fmtMinusNum(logit),
      prob,
      selected,
      rankOrder: rankIdx >= 0 ? rankIdx : null,
      normWeight,
      vec,
      compactVec,
    };
  });

  const selectedOrdered = pickedIds.map((id) => experts[id - 1]!);
  const out0 = selectedOrdered.reduce((s, ex) => s + ex.normWeight * ex.vec[0], 0);
  const out1 = selectedOrdered.reduce((s, ex) => s + ex.normWeight * ex.vec[1], 0);
  const out2 = selectedOrdered.reduce((s, ex) => s + ex.normWeight * ex.vec[2], 0);
  const out3 = selectedOrdered.reduce((s, ex) => s + ex.normWeight * ex.vec[3], 0);
  const outVec: readonly [number, number, number, number] = [out0, out1, out2, out3];

  return {
    topK,
    e3Logit,
    experts,
    selectedOrdered,
    pickedProbSum,
    outVec,
    outVecDisplay: `[${outVec.map((v) => fmtMinusNum(v)).join(", ")}]`,
    outVecExact6: `[${outVec.map((v) => fmtMinusNum(v, 6)).join(", ")}]`,
    weightsExact6: `[${selectedOrdered.map((ex) => ex.normWeight.toFixed(6)).join(", ")}]`,
  };
}

export interface MoeRouterCalcInteractiveProps extends InteractiveDiagramProps {
  readonly initialMode?: MoeCalcMode | undefined;
  readonly initialStep?: MoeCalcStep | undefined;
  readonly initialTopK?: MoeTopK | undefined;
  readonly initialE3Logit?: number | undefined;
}

export function MoeRouterCalcInteractive({
  id,
  safeSvg,
  caption,
  scrollRef,
  scrollable,
  onScroll,
  initialMode = "sandbox",
  initialStep = 2,
  initialTopK = 2,
  initialE3Logit = 1,
}: MoeRouterCalcInteractiveProps) {
  const [mode, setMode] = useState<MoeCalcMode>(initialMode);
  const [step, setStep] = useState<MoeCalcStep>(initialStep);
  const [topK, setTopK] = useState<MoeTopK>(initialTopK);
  const [e3Logit, setE3Logit] = useState<number>(initialE3Logit);
  const [playing, setPlaying] = useState(false);

  const spec = MOE_CALC_STEPS[step - 1]!;
  const calc = useMemo(() => computeMoeRouterCalcState(topK, e3Logit), [topK, e3Logit]);
  const sliderId = useId();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const mTeal = `${id}-${uid}-moe-teal`;

  useEffect(() => {
    if (!playing || mode !== "sandbox") return;
    const timer = setInterval(() => {
      setStep((prev) => {
        if (prev >= 4) {
          setPlaying(false);
          return 4;
        }
        return (prev + 1) as MoeCalcStep;
      });
    }, 1650);
    return () => clearInterval(timer);
  }, [playing, mode]);

  const selectStep = (next: MoeCalcStep) => {
    setPlaying(false);
    setMode("sandbox");
    setStep(next);
  };

  const togglePlay = () => {
    setMode("sandbox");
    if (playing) {
      setPlaying(false);
      return;
    }
    if (step >= 4) setStep(1);
    setPlaying(true);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (shouldPassKeyToRangeInput(event.target, event.key)) return;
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
      case "ArrowRight":
        event.preventDefault();
        selectStep(Math.min(4, step + 1) as MoeCalcStep);
        break;
      case "ArrowLeft":
        event.preventDefault();
        selectStep(Math.max(1, step - 1) as MoeCalcStep);
        break;
      case "1":
      case "2":
      case "3":
      case "4":
        event.preventDefault();
        selectStep(Number(event.key) as MoeCalcStep);
        break;
      case "0":
      case "Escape":
        event.preventDefault();
        setPlaying(false);
        setMode("svg");
        break;
    }
  };

  const applyTopK = (nextK: MoeTopK) => {
    setPlaying(false);
    setMode("sandbox");
    setTopK(nextK);
    if (step < 2) setStep(2);
  };

  const applyE3Logit = (nextZ: number) => {
    setPlaying(false);
    setMode("sandbox");
    setE3Logit(Math.min(4, Math.max(-2, Math.round(nextZ))));
  };

  const logitsListText = `[${calc.experts.map((e) => e.logitText).join(", ")}]`;
  const selNames = calc.selectedOrdered.map((e) => `专家 ${e.id}`).join("、");
  const selRawProbsText = `[${calc.selectedOrdered.map((e) => e.prob.toFixed(2)).join(", ")}]`;
  const selWeightsText = `[${calc.selectedOrdered.map((e) => e.normWeight.toFixed(2)).join(", ")}]`;
  const pickedSumText = calc.pickedProbSum.toFixed(2);

  const liveTakeaway =
    step === 1
      ? `门控线性层给 6 位候选专家打出原始分数 z = ${logitsListText}，专家前馈矩阵尚未启动（Softmax 与挑人见第 ② 步）。`
      : step === 2
        ? `全池 Softmax 挑出 Top-${calc.topK}（${selNames}，原概率 ${selRawProbsText}，之和 ${pickedSumText}），各自除以 ${pickedSumText} 重归一得 ${selWeightsText}（数学和 = 1，两位小数受舍入影响）。`
        : step === 3
          ? `6 位专家权重常驻显存，但本 token 仅唤醒 ${selNames}（${calc.topK} / 6）执行矩阵乘，跳过其余 ${6 - calc.topK} 位休眠专家！`
          : calc.topK === 1
            ? `单选 ${selNames}（重归一权重 1.00）直接输出 ${calc.outVecDisplay} 交回主干（Qwen3-30B-A3B 零共享专家）。`
            : `${calc.topK} 份入选专家输出按重归一权重 ${selWeightsText} 逐维加权相加，合回 ${calc.outVecDisplay} 交回主干（零共享专家）。`;

  const liveKpi =
    step === 1
      ? `z = ${logitsListText}`
      : step === 2
        ? `÷ ${pickedSumText} → 权重 ${selWeightsText}`
        : step === 3
          ? `激活 ${calc.topK} / 6 专家（跳过 ${6 - calc.topK} 位）`
          : `输出 ${calc.outVecDisplay}`;

  const dynamicDetail =
    step === 1
      ? `Router 是 [H, E] 轻量线性层（Qwen3-30B-A3B 为 [2048, 128]），FP32 点积得原始 logits z = ${logitsListText}；此时尚未做 Softmax，不区分激活与休眠专家。`
      : step === 2
        ? `标准 Softmax Top-k（norm_topk_prob = true，无路由偏置 b、无额外缩放因子）：选中 ${selNames}（等分按专家 ID 升序），原概率和 Σp = ${calc.pickedProbSum.toFixed(6)}，重归一权重精确值 ${calc.weightsExact6}（数学和严格等于 1，两位小数显示受舍入影响）。`
        : step === 3
          ? `仅 ${selNames} 执行 gate/up/down 投影，跳过 ${6 - calc.topK} 位。落到 Qwen3-30B-A3B：每层 128 个专家（BF16 1.125 GiB）仅激活 8 个（6.25% = 1/16），全模型 30.5B 总参单 token 激活约 3.3B；休眠专家仍占显存。`
          : `逐维加权归约（精确 6 位小数）：Σ α_j · E_j(x) = ${calc.outVecExact6}（权重 ${calc.weightsExact6}）。Qwen3-30B-A3B 设 num_shared_experts = 0，与 DeepSeek/GLM 的 sigmoid + 偏置 + 常驻共享专家路径不同。`;

  return (
    <WikiEduSandboxShell
      id={id}
      caption={caption}
      safeSvg={safeSvg}
      mode={mode}
      onToggleMode={(next) => {
        setPlaying(false);
        setMode(next);
      }}
      scrollRef={scrollRef}
      scrollable={scrollable}
      onScroll={onScroll}
      kickerTag="交互沙盘 · 路由手算推演"
      kickerTitle="稀疏 MoE 路由手算（Qwen3-30B-A3B 标准 Softmax Top-k）"
      question="一层放了上百个专家权重，为什么每个词算起来却跟小模型一样快？"
      toolbarLabel="MoE 路由四步与 Top-k 参数控制"
      onToolbarKeyDown={handleKeyDown}
      extraRootAttrs={{
        "data-step": step,
        "data-topk": calc.topK,
        "data-e3-logit": calc.e3Logit,
      }}
      toolbar={
        <>
          <fieldset className="wiki-edu-btn-row" aria-label="MoE 四步路由演化">
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="moe-calc-autoplay"
              aria-pressed={playing}
              style={eduBtnStyle(playing, "accent")}
              onClick={togglePlay}
            >
              {playing ? "暂停" : "▶ 自动演示"}
            </button>
            {MOE_CALC_STEPS.map((item) => {
              const active = mode === "sandbox" && step === item.step;
              return (
                <button
                  key={item.step}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`moe-calc-step-${item.step}`}
                  aria-pressed={active}
                  aria-current={active ? "step" : undefined}
                  style={eduBtnStyle(active, "teal")}
                  onClick={() => selectStep(item.step)}
                >
                  {item.shortBtn}
                </button>
              );
            })}
          </fieldset>

          <fieldset className="wiki-edu-btn-row" aria-label="Top-k 与专家 3 分数调节">
            {MOE_TOPK_OPTIONS.map((k) => {
              const active = mode === "sandbox" && calc.topK === k;
              return (
                <button
                  key={k}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`moe-topk-${k}`}
                  aria-pressed={active}
                  style={eduBtnStyle(active, "dark")}
                  onClick={() => applyTopK(k)}
                >
                  {`Top-${k}`}
                </button>
              );
            })}
            <label htmlFor={sliderId} className="wiki-edu-slider-chip">
              <span className="mono">{`E3 分数 z₃ = ${fmtMinusNum(calc.e3Logit)}`}</span>
              <input
                id={sliderId}
                type="range"
                min={-2}
                max={4}
                step={1}
                value={calc.e3Logit}
                data-testid="moe-e3-slider"
                aria-valuetext={`专家 3 门控分数 ${calc.e3Logit}`}
                onPointerDown={() => setMode("sandbox")}
                onChange={(e) => applyE3Logit(Number(e.target.value))}
              />
            </label>
          </fieldset>
        </>
      }
      takeawayBadge={spec.badgeText}
      takeawayTone={step >= 3 ? "accent" : "default"}
      takeaway={liveTakeaway}
      kpi={liveKpi}
      detailsSummary="查看精确 6 位验算、128 选 8 参数账与 Sigmoid 变体差异"
      detailsContent={dynamicDetail}
    >
      <div style={{ width: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
        <svg
          viewBox="0 0 840 246"
          width="840"
          height="246"
          style={{ width: "100%", minWidth: "840px", height: "auto", display: "block" }}
          role="img"
          aria-label={`MoE 6 专家打分、Top-${calc.topK} 重归一与加权合回（步骤 ${step}）`}
        >
          <defs>
            <marker
              id={mTeal}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0,1 L9,5 L0,9 z" fill="var(--color-token)" />
            </marker>
          </defs>

          {calc.experts.map((ex, idx) => {
            const rowY = 14 + idx * 38;
            const cy = rowY + 15;
            const isPicked = step >= 2 && ex.selected;
            const rowFill = isPicked
              ? "var(--color-token-soft)"
              : step === 1
                ? "var(--color-surface)"
                : "var(--color-surface-sunken)";
            const rowStroke = isPicked ? "var(--color-token)" : "var(--color-line)";
            const barFill = isPicked
              ? "var(--color-token)"
              : step === 1
                ? "var(--color-kv)"
                : "var(--color-line-strong)";
            const barW =
              step === 1
                ? Number(Math.max(8, ((ex.logit + 2) / 6) * 116).toFixed(1))
                : Number(Math.max(5, ex.prob * 116).toFixed(1));
            const targetCy = ex.rankOrder !== null ? 52 + ex.rankOrder * 40 + 17 : cy;
            return (
              <g key={ex.id}>
                <rect
                  x="12"
                  y={rowY}
                  width="284"
                  height="30"
                  rx="6"
                  fill={rowFill}
                  stroke={rowStroke}
                  strokeWidth={isPicked ? "1.6" : "1.2"}
                  opacity={step >= 2 && !ex.selected ? 0.62 : 1}
                />
                <text x="22" y={rowY + 20} fontSize="12" fontWeight="700" fill="var(--color-ink)">
                  {`E${ex.id} z=${ex.logitText}`}
                </text>
                <rect
                  x="92"
                  y={rowY + 8}
                  width="118"
                  height="14"
                  rx="4"
                  fill="var(--color-surface-elevated)"
                  stroke="var(--color-line)"
                />
                <rect x="92" y={rowY + 8} width={barW} height="14" rx="4" fill={barFill} />
                <text
                  x="286"
                  y={rowY + 20}
                  textAnchor="end"
                  fontSize="12"
                  fontWeight="700"
                  fill={step === 1 ? "var(--color-ink-muted)" : "var(--color-ink)"}
                >
                  {step === 1 ? "待算 p" : `p=${ex.prob.toFixed(2)}`}
                </text>
                {isPicked && ex.rankOrder !== null && (
                  <path
                    className={`wiki-edu-wire${step >= 4 ? " is-flow" : ""}`}
                    d={`M 298 ${cy} C 360 ${cy}, 372 ${targetCy}, 430 ${targetCy}`}
                    fill="none"
                    stroke="var(--color-token)"
                    strokeWidth={Number((1.6 + ex.normWeight * 3.2).toFixed(1))}
                    markerEnd={`url(#${mTeal})`}
                  />
                )}
              </g>
            );
          })}

          <rect
            x="434"
            y="14"
            width="394"
            height="30"
            rx="6"
            fill={step >= 2 ? "var(--color-weight-soft)" : "var(--color-surface)"}
            stroke={step >= 2 ? "var(--color-weight)" : "var(--color-line)"}
            strokeWidth="1.4"
            strokeDasharray={step === 1 ? "4 3" : undefined}
          />
          <text
            x="631"
            y="34"
            textAnchor="middle"
            fontSize="12"
            fontWeight="700"
            fill={step >= 2 ? "var(--color-ink)" : "var(--color-ink-muted)"}
          >
            {step === 1
              ? "② 待全池 Softmax 挑出 Top-k 并做 ÷ Σp 重归一"
              : `重归一 (norm_topk_prob)：Σp_top${calc.topK} = ${pickedSumText} → 各 ÷ ${pickedSumText}`}
          </text>

          {calc.selectedOrdered.map((sel, idx) => {
            const slotY = 52 + idx * 40;
            const slotCy = slotY + 17;
            const wText = sel.normWeight.toFixed(2);
            const label =
              step === 1
                ? `待定 Top-${idx + 1} 槽位`
                : step === 2
                  ? `专家 ${sel.id}：p=${sel.prob.toFixed(2)} ÷ ${pickedSumText} → α=${wText}`
                  : `${wText} × E${SUBSCRIPTS[sel.id]}(x) ${sel.compactVec}`;
            return (
              <g key={`slot-${sel.id}`}>
                <rect
                  x="434"
                  y={slotY}
                  width="268"
                  height="34"
                  rx="7"
                  fill={step === 1 ? "var(--color-surface)" : "var(--color-token-soft)"}
                  stroke={step === 1 ? "var(--color-line)" : "var(--color-token)"}
                  strokeWidth={step === 1 ? "1.2" : "1.5"}
                  strokeDasharray={step === 1 ? "4 3" : undefined}
                />
                <text
                  x="568"
                  y={slotY + 21}
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="700"
                  fill={step === 1 ? "var(--color-ink-muted)" : "var(--color-ink)"}
                >
                  {label}
                </text>
                {step >= 2 && (
                  <path
                    className={`wiki-edu-wire${step >= 4 ? " is-flow" : ""}`}
                    d={`M 704 ${slotCy} C 756 ${slotCy}, 764 166, 764 176`}
                    fill="none"
                    stroke={step >= 3 ? "var(--color-token)" : "var(--color-line-strong)"}
                    strokeWidth={step >= 3 ? Number((1.5 + sel.normWeight * 2.6).toFixed(1)) : 1.4}
                    markerEnd={`url(#${mTeal})`}
                  />
                )}
              </g>
            );
          })}

          <rect
            x="434"
            y="180"
            width="394"
            height="54"
            rx="8"
            fill={step >= 4 ? "var(--color-weight-soft)" : "var(--color-surface)"}
            stroke={step >= 4 ? "var(--color-weight)" : "var(--color-line)"}
            strokeWidth="1.6"
          />
          <text x="631" y="203" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
            {step >= 4 ? `加权输出 y = ${calc.outVecDisplay}` : "第 ④ 步：按重归一权重逐维加权相加 [1, 4]"}
          </text>
          <text x="631" y="224" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
            {step === 1
              ? "当前仅完成 Router 点积打分（零共享专家）"
              : `Top-${calc.topK} 数学权重和 = 1（两位小数受舍入）· 跳过 ${6 - calc.topK} 位专家`}
          </text>
        </svg>
      </div>
    </WikiEduSandboxShell>
  );
}
