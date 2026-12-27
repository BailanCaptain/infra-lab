import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { eduBtnStyle, type InteractiveDiagramProps, WikiEduSandboxShell } from "./WikiEduSandboxShell";

export { SPECULATIVE_DECODING_APPROVED_SHA256 } from "./interactive-diagram-hashes";

export type SpecDecodeStep = 1 | 2 | 3 | 4;
export type SpecDecodeMode = "sandbox" | "svg";
export const SPEC_VERDICT_BRANCHES = ["first-wrong", "mismatch-3", "all-hit"] as const;
export type SpecVerdictBranch = (typeof SPEC_VERDICT_BRANCHES)[number];

export interface SpecVerifySlot {
  readonly pos: number;
  readonly inputWord: string;
  readonly inputRole: string;
  readonly mainPred: string;
  readonly predTargetPos: number;
  readonly verdict: "hit" | "mismatch" | "discard" | "bonus";
  readonly compareBadge: string;
  readonly committedWord: string | null;
  readonly kvValidAfterVerify: boolean;
}

export interface SpecSandboxComputedState {
  readonly branch: SpecVerdictBranch;
  readonly branchLabel: string;
  readonly slots: readonly SpecVerifySlot[];
  readonly acceptedDrafts: number;
  readonly committedCount: number;
  readonly committedWords: readonly string[];
  readonly totalComputedBeforeRollback: number;
  readonly nextOverwritePos: number;
  readonly discardedKvCount: number;
  readonly nextAnchorWord: string;
}

interface BranchScenarioSpec {
  readonly label: string;
  readonly shortBtn: string;
  readonly drafts: readonly [string, string, string];
  readonly mainPreds: readonly [string, string, string, string];
}

const BRANCH_SCENARIOS: Record<SpecVerdictBranch, BranchScenarioSpec> = {
  "first-wrong": {
    label: "首词即错（保底进 1 词）",
    shortBtn: "首词即错 · 进 1 词",
    drafts: ["跳", "在", "垫子"],
    mainPreds: ["坐", "下", "垫子", "上"],
  },
  "mismatch-3": {
    label: "第 3 词错（正文算例 · 进 3 词）",
    shortBtn: "第 3 词错 · 进 3 词",
    drafts: ["坐", "在", "床"],
    mainPreds: ["坐", "在", "垫子", "上"],
  },
  "all-hit": {
    label: "3 词全中（含奖励词 · 进 4 词）",
    shortBtn: "全猜中 · 进 4 词",
    drafts: ["坐", "在", "垫子"],
    mainPreds: ["坐", "在", "垫子", "上"],
  },
};

export interface SpecStepMeta {
  readonly step: SpecDecodeStep;
  readonly shortBtn: string;
  readonly badgeText: string;
}

export const SPEC_DECODE_STEPS: readonly SpecStepMeta[] = [
  { step: 1, shortBtn: "① 草稿连猜 3 词", badgeText: "步骤 1 / 4 · 轻量草拟 (K=3)" },
  { step: 2, shortBtn: "② 主模型一次并验", badgeText: "步骤 2 / 4 · 4 格并行前向" },
  { step: 3, shortBtn: "③ 错开一格批改", badgeText: "步骤 3 / 4 · 逐位核对" },
  { step: 4, shortBtn: "④ 落盘与下轮续猜", badgeText: "步骤 4 / 4 · 写回与 KV 覆写" },
];

export function computeSpecDecodeState(branch: SpecVerdictBranch = "mismatch-3"): SpecSandboxComputedState {
  const scenario = BRANCH_SCENARIOS[branch];
  const inputWords = ["猫", ...scenario.drafts] as const;

  let divergeIdx = -1;
  for (let i = 0; i < 3; i++) {
    if (scenario.mainPreds[i] !== scenario.drafts[i]) {
      divergeIdx = i;
      break;
    }
  }
  const acceptedDrafts = divergeIdx === -1 ? 3 : divergeIdx;
  const committedWords: string[] = [];
  const slots: SpecVerifySlot[] = [];

  for (let idx = 0; idx < 4; idx++) {
    const pos = 5 + idx;
    const predTargetPos = pos + 1;
    const inputWord = inputWords[idx]!;
    const mainPred = scenario.mainPreds[idx]!;
    const inputRole = idx === 0 ? "已定末词" : `草稿 ${idx}`;
    const kvValidAfterVerify = idx <= acceptedDrafts;

    if (idx < 3) {
      if (divergeIdx === -1 || idx < divergeIdx) {
        committedWords.push(mainPred);
        slots.push({
          pos,
          inputWord,
          inputRole,
          mainPred,
          predTargetPos,
          verdict: "hit",
          compareBadge: `✓ ${mainPred} = ${scenario.drafts[idx]}`,
          committedWord: mainPred,
          kvValidAfterVerify,
        });
      } else if (idx === divergeIdx) {
        committedWords.push(mainPred);
        slots.push({
          pos,
          inputWord,
          inputRole,
          mainPred,
          predTargetPos,
          verdict: "mismatch",
          compareBadge: `✗ ${mainPred} ≠ ${scenario.drafts[idx]}`,
          committedWord: mainPred,
          kvValidAfterVerify,
        });
      } else {
        slots.push({
          pos,
          inputWord,
          inputRole,
          mainPred,
          predTargetPos,
          verdict: "discard",
          compareBadge: "受错词污染",
          committedWord: null,
          kvValidAfterVerify,
        });
      }
    } else if (divergeIdx === -1) {
      committedWords.push(mainPred);
      slots.push({
        pos,
        inputWord,
        inputRole,
        mainPred,
        predTargetPos,
        verdict: "bonus",
        compareBadge: `★ 奖励词「${mainPred}」`,
        committedWord: mainPred,
        kvValidAfterVerify: true,
      });
    } else {
      slots.push({
        pos,
        inputWord,
        inputRole,
        mainPred,
        predTargetPos,
        verdict: "discard",
        compareBadge: `读过错词「${scenario.drafts[divergeIdx]}」`,
        committedWord: null,
        kvValidAfterVerify: false,
      });
    }
  }

  return {
    branch,
    branchLabel: scenario.label,
    slots,
    acceptedDrafts,
    committedCount: committedWords.length,
    committedWords,
    totalComputedBeforeRollback: 9,
    nextOverwritePos: 5 + acceptedDrafts + 1,
    discardedKvCount: 3 - acceptedDrafts,
    nextAnchorWord: committedWords[committedWords.length - 1]!,
  };
}

export interface SpeculativeDecodingInteractiveProps extends InteractiveDiagramProps {
  readonly initialMode?: SpecDecodeMode | undefined;
  readonly initialStep?: SpecDecodeStep | undefined;
  readonly initialBranch?: SpecVerdictBranch | undefined;
}

export function SpeculativeDecodingInteractive({
  id,
  safeSvg,
  caption,
  scrollRef,
  scrollable,
  onScroll,
  initialMode = "sandbox",
  initialStep = 3,
  initialBranch = "mismatch-3",
}: SpeculativeDecodingInteractiveProps) {
  const [mode, setMode] = useState<SpecDecodeMode>(initialMode);
  const [step, setStep] = useState<SpecDecodeStep>(initialStep);
  const [branch, setBranch] = useState<SpecVerdictBranch>(initialBranch);
  const [playing, setPlaying] = useState(false);

  const spec = SPEC_DECODE_STEPS[step - 1]!;
  const state = useMemo(() => computeSpecDecodeState(branch), [branch]);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const mTeal = `${id}-${uid}-sd-teal`;
  const mRed = `${id}-${uid}-sd-red`;
  const mMuted = `${id}-${uid}-sd-muted`;

  useEffect(() => {
    if (!playing || mode !== "sandbox") return;
    const timer = setInterval(() => {
      setStep((prev) => {
        if (prev >= 4) {
          setPlaying(false);
          return 4;
        }
        return (prev + 1) as SpecDecodeStep;
      });
    }, 1650);
    return () => clearInterval(timer);
  }, [playing, mode]);

  const selectStep = (next: SpecDecodeStep) => {
    setPlaying(false);
    setMode("sandbox");
    setStep(next);
  };

  const selectBranch = (next: SpecVerdictBranch) => {
    setPlaying(false);
    setMode("sandbox");
    setBranch(next);
    if (step < 3) setStep(3);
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
        selectStep(Math.min(4, step + 1) as SpecDecodeStep);
        break;
      case "ArrowLeft":
        event.preventDefault();
        selectStep(Math.max(1, step - 1) as SpecDecodeStep);
        break;
      case "1":
      case "2":
      case "3":
      case "4":
        event.preventDefault();
        selectStep(Number(event.key) as SpecDecodeStep);
        break;
      case "0":
      case "Escape":
        event.preventDefault();
        setPlaying(false);
        setMode("svg");
        break;
    }
  };

  const draftsList = state.slots
    .slice(1)
    .map((s) => s.inputWord)
    .join("、");
  const predsList = state.slots.map((s) => s.mainPred).join("、");
  const committedList = state.committedWords.join("、");

  const dynamicTakeaway =
    step === 1
      ? `接在已定末词「猫」(位置 5) 后，草稿层快速连猜 3 个候选 [${draftsList}]，拼成 1 + 3 = 4 格送给主模型。`
      : step === 2
        ? `主模型只搬 1 次权重、把 4 格并行算完，每个位置同时给出“下一格答案”：[${predsList}]。`
        : branch === "first-wrong"
          ? `第 1 个候选「${state.slots[1]!.inputWord}」就和主模型预测「${state.slots[0]!.mainPred}」不符！立即改写「${state.slots[0]!.mainPred}」停笔，后 3 格作废，保底净进 1 词。`
          : branch === "all-hit"
            ? `3 个候选 [${draftsList}] 全部命中！末格预测的「${state.nextAnchorWord}」也顺势成立成为 bonus token，一轮净进 4 词（K+1 上限）。`
            : `错位核对：前 2 词「坐、在」命中，第 3 格「垫子 ≠ 床」立即停笔改写「垫子」，第 4 格读过错词作废，一轮净收 [${committedList}] 共 3 词。`;

  const dynamicKpi =
    step <= 2 ? "1 + 3 = 4 格单次并验" : `本轮净写 ${state.committedCount} 词（保底 1 / 封顶 4）`;

  const dynamicDetails =
    state.discardedKvCount > 0
      ? `本算例演示 Greedy（取最高分词）下的错位核对：已算进度从位置 ${state.totalComputedBeforeRollback} 退回位置 ${state.nextOverwritePos}，被拒的 ${state.discardedKvCount} 格旧 KV 无需显式擦除，下一轮从「${state.nextAnchorWord} + 新草稿 3 词」原地覆写（KDA 等递推层通过 K+1 份状态槽切回有效状态）。随机采样（T > 0）的拒绝采样 min(1, p/q) 与残差补抽规则见下文对应小节。`
      : `3 个草稿候选全部命中时，末格「${state.slots[3]!.inputWord}」的历史完全正确，因此它预测的「${state.nextAnchorWord}」可直接作为 bonus token 落盘，本轮零 KV 回退，下一轮从「${state.nextAnchorWord}」(位置 9) 续猜 3 词。随机采样（T > 0）规则见下文。`;

  const startX = 203;
  const colStep = 178;
  const boxW = 152;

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
      kickerTag="交互沙盘 · Greedy K=3 错位核对"
      kickerTitle="投机解码：草稿连猜 3 词 × 主模型一次批改"
      question="草稿层猜错会不会把输出带偏？为什么最差也保底进 1 词、全对能进 4 词？"
      toolbarLabel="投机解码四步演进与三种命中情景控制"
      onToolbarKeyDown={handleKeyDown}
      extraRootAttrs={{
        "data-step": step,
        "data-k": 3,
        "data-branch": branch,
      }}
      toolbar={
        <>
          <fieldset className="wiki-edu-btn-row" aria-label="四种核对步骤">
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="spec-decode-autoplay"
              aria-pressed={playing}
              style={eduBtnStyle(playing, "dark")}
              onClick={togglePlay}
            >
              {playing ? "暂停" : "▶ 自动演示"}
            </button>
            {SPEC_DECODE_STEPS.map((item) => {
              const active = mode === "sandbox" && step === item.step;
              return (
                <button
                  key={item.step}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`spec-decode-step-${item.step}`}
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

          <fieldset className="wiki-edu-btn-row" aria-label="三种草稿命中结果">
            {SPEC_VERDICT_BRANCHES.map((br) => {
              const active = mode === "sandbox" && branch === br;
              return (
                <button
                  key={br}
                  type="button"
                  className="wiki-edu-btn"
                  data-testid={`spec-decode-branch-${br}`}
                  aria-pressed={active}
                  style={eduBtnStyle(active, br === "all-hit" ? "accent" : "dark")}
                  onClick={() => selectBranch(br)}
                >
                  {BRANCH_SCENARIOS[br].shortBtn}
                </button>
              );
            })}
          </fieldset>
        </>
      }
      takeawayBadge={spec.badgeText}
      takeawayTone={step === 4 ? "accent" : branch === "first-wrong" && step >= 3 ? "warn" : "default"}
      takeaway={dynamicTakeaway}
      kpi={dynamicKpi}
      detailsSummary="查看被拒 KV 原地覆写、KDA 状态槽与随机采样入口说明"
      detailsContent={dynamicDetails}
    >
      <div style={{ width: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
        <svg
          viewBox="0 0 840 286"
          width="840"
          height="286"
          style={{ width: "100%", minWidth: "840px", height: "auto", display: "block" }}
          role="img"
          aria-label={`投机解码 Greedy K=3 错位核对：${state.branchLabel}，步骤 ${step}`}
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
            <marker
              id={mRed}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M0,1 L9,5 L0,9 z" fill="var(--color-danger)" />
            </marker>
            <marker
              id={mMuted}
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

          <text x="16" y="20" fontSize="12.5" fontWeight="700" fill="var(--color-ink)">
            Greedy (K=3) 错开一格核对：第 i 格的预测对比第 i+1 格的草稿候选
          </text>
          <text x="824" y="20" textAnchor="end" fontSize="12" fontWeight="700" fill="var(--color-token)">
            {state.branchLabel}
          </text>

          <text x="16" y="56" fontSize="12" fontWeight="700" fill="var(--color-ink-muted)">
            ① 送入主模型
          </text>
          <text x="16" y="102" fontSize="12" fill="var(--color-ink-muted)">
            错位比对
          </text>
          <text x="16" y="148" fontSize="12" fontWeight="700" fill="var(--color-ink-muted)">
            ② 主模型预测
          </text>
          <text x="16" y="204" fontSize="12" fontWeight="700" fill="var(--color-ink-muted)">
            ③ 落盘与 KV
          </text>

          {state.slots.map((slot, idx) => {
            const cx = startX + idx * colStep;
            const isConfirmed = idx === 0;
            const invalidInput = step >= 3 && !slot.kvValidAfterVerify;
            const isDiscardPred = step >= 3 && slot.verdict === "discard";
            const isMismatchPred = step >= 3 && slot.verdict === "mismatch";
            const isBonusPred = step >= 3 && slot.verdict === "bonus";

            return (
              <g key={slot.pos}>
                <rect
                  x={cx - boxW / 2}
                  y="34"
                  width={boxW}
                  height="38"
                  rx="7"
                  fill={
                    invalidInput
                      ? "var(--color-surface-sunken)"
                      : isConfirmed
                        ? "var(--color-token-soft)"
                        : "var(--color-surface)"
                  }
                  stroke={invalidInput ? "var(--color-line)" : "var(--color-token)"}
                  strokeWidth="1.4"
                  strokeDasharray={isConfirmed ? undefined : "4 3"}
                />
                <text
                  x={cx}
                  y="58"
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="700"
                  fill={invalidInput ? "var(--color-ink-muted)" : "var(--color-ink)"}
                >
                  {`位${slot.pos}「${slot.inputWord}」${isConfirmed ? "·定" : `·猜${idx}`}`}
                </text>

                <rect
                  x={cx - boxW / 2}
                  y="124"
                  width={boxW}
                  height="38"
                  rx="7"
                  fill={
                    step < 2
                      ? "var(--color-surface)"
                      : isDiscardPred
                        ? "var(--color-surface-sunken)"
                        : isMismatchPred
                          ? "var(--color-danger-soft)"
                          : isBonusPred
                            ? "var(--color-token-soft)"
                            : "var(--color-weight-soft)"
                  }
                  stroke={
                    step < 2
                      ? "var(--color-line)"
                      : isDiscardPred
                        ? "var(--color-line)"
                        : isMismatchPred
                          ? "var(--color-danger)"
                          : isBonusPred
                            ? "var(--color-token)"
                            : "var(--color-weight)"
                  }
                  strokeWidth="1.5"
                />
                <text
                  x={cx}
                  y="148"
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="700"
                  fill={isDiscardPred ? "var(--color-ink-muted)" : "var(--color-ink)"}
                >
                  {step < 2
                    ? "等待一次前向"
                    : isDiscardPred
                      ? `预位${slot.predTargetPos}：作废`
                      : isMismatchPred
                        ? `改写位${slot.predTargetPos}「${slot.mainPred}」`
                        : isBonusPred
                          ? `★ 奖励位${slot.predTargetPos}「${slot.mainPred}」`
                          : `预位${slot.predTargetPos}「${slot.mainPred}」`}
                </text>

                <rect
                  x={cx - boxW / 2}
                  y="180"
                  width={boxW}
                  height="42"
                  rx="7"
                  fill={
                    step < 3
                      ? "var(--color-surface)"
                      : slot.committedWord
                        ? isMismatchPred
                          ? "var(--color-weight-soft)"
                          : "var(--color-token-soft)"
                        : "var(--color-danger-soft)"
                  }
                  stroke={
                    step < 3
                      ? "var(--color-line)"
                      : slot.committedWord
                        ? isMismatchPred
                          ? "var(--color-weight)"
                          : "var(--color-token)"
                        : "var(--color-danger)"
                  }
                  strokeWidth="1.3"
                  strokeDasharray={step >= 3 && !slot.committedWord ? "4 2" : undefined}
                />
                <text
                  x={cx}
                  y="198"
                  textAnchor="middle"
                  fontSize="12"
                  fontWeight="700"
                  fill={
                    step < 3
                      ? "var(--color-ink-muted)"
                      : slot.committedWord
                        ? "var(--color-ink)"
                        : "var(--color-danger-ink)"
                  }
                >
                  {step < 3
                    ? `待核对 KV 位 ${slot.pos}`
                    : slot.committedWord
                      ? `写下「${slot.committedWord}」(位${slot.predTargetPos})`
                      : "作废不写"}
                </text>
                <text
                  x={cx}
                  y="216"
                  textAnchor="middle"
                  fontSize="12"
                  fill={invalidInput ? "var(--color-danger-ink)" : "var(--color-ink-muted)"}
                >
                  {step < 3
                    ? "单次前向写入"
                    : invalidInput
                      ? `KV 位${slot.pos} 下轮覆写`
                      : `KV 位${slot.pos} 保留`}
                </text>
              </g>
            );
          })}

          {step >= 3 &&
            state.slots.slice(0, 3).map((slot, idx) => {
              const xCand = startX + (idx + 1) * colStep;
              const xPred = startX + idx * colStep;
              const midX = (xCand + xPred) / 2;
              const stroke =
                slot.verdict === "hit"
                  ? "var(--color-token)"
                  : slot.verdict === "mismatch"
                    ? "var(--color-danger)"
                    : "var(--color-ink-muted)";
              const marker = slot.verdict === "hit" ? mTeal : slot.verdict === "mismatch" ? mRed : mMuted;
              const pillFill =
                slot.verdict === "hit"
                  ? "var(--color-token-soft)"
                  : slot.verdict === "mismatch"
                    ? "var(--color-danger-soft)"
                    : "var(--color-surface-sunken)";
              const textFill =
                slot.verdict === "hit"
                  ? "var(--color-token-ink)"
                  : slot.verdict === "mismatch"
                    ? "var(--color-danger-ink)"
                    : "var(--color-ink-muted)";
              return (
                <g key={`cmp-${slot.pos}`}>
                  <path
                    className={`wiki-edu-wire${slot.verdict === "hit" ? " is-flow" : ""}`}
                    d={`M ${xCand - 12} 72 L ${xPred + 18} 122`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth="1.8"
                    strokeDasharray={slot.verdict === "discard" ? "4 3" : undefined}
                    markerEnd={`url(#${marker})`}
                  />
                  <rect
                    x={midX - 46}
                    y="86"
                    width="92"
                    height="22"
                    rx="11"
                    fill={pillFill}
                    stroke={stroke}
                    strokeWidth="1.2"
                  />
                  <text x={midX} y="101" textAnchor="middle" fontSize="12" fontWeight="700" fill={textFill}>
                    {slot.compareBadge}
                  </text>
                </g>
              );
            })}

          {step >= 3 && branch === "all-hit" && (
            <g>
              <path
                className="wiki-edu-wire is-flow"
                d={`M ${startX + 3 * colStep} 162 L ${startX + 3 * colStep} 178`}
                fill="none"
                stroke="var(--color-token)"
                strokeWidth="1.8"
                markerEnd={`url(#${mTeal})`}
              />
            </g>
          )}

          <rect
            x="16"
            y="234"
            width="808"
            height="40"
            rx="8"
            fill={
              step >= 4
                ? state.discardedKvCount > 0
                  ? "var(--color-weight-soft)"
                  : "var(--color-token-soft)"
                : "var(--color-surface)"
            }
            stroke={
              step >= 4
                ? state.discardedKvCount > 0
                  ? "var(--color-weight)"
                  : "var(--color-token)"
                : "var(--color-line)"
            }
            strokeWidth="1.4"
          />
          <text
            x="420"
            y="259"
            textAnchor="middle"
            fontSize="12"
            fontWeight="700"
            fill={step >= 4 ? "var(--color-ink)" : "var(--color-ink-muted)"}
          >
            {step < 4
              ? "第 ④ 步汇总本轮净写词数，并把最后一个已确认词交给下轮草稿继续连猜 3 词"
              : state.discardedKvCount > 0
                ? `净写 ${state.committedCount} 词 [${committedList}] · 计数 9→${state.nextOverwritePos}，下轮从「${state.nextAnchorWord}」原地覆写 ${state.discardedKvCount} 格旧 KV 并续猜 3 词`
                : `全中零回滚 · 净写 4 词 [${committedList}]（含奖励词「${state.nextAnchorWord}」），下轮从位置 9 续猜 3 词`}
          </text>
        </svg>
      </div>
    </WikiEduSandboxShell>
  );
}
