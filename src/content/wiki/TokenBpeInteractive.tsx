import { type KeyboardEvent, useEffect, useId, useMemo, useState } from "react";
import { eduBtnStyle, type InteractiveDiagramProps, WikiEduSandboxShell } from "./WikiEduSandboxShell";

export { TOKEN_BPE_APPROVED_SHA256 } from "./interactive-diagram-hashes";

export type TokenBpeMode = "sandbox" | "svg";
export const TOKEN_BPE_PRESETS = ["tuili", "ben"] as const;
export type TokenBpePresetId = (typeof TOKEN_BPE_PRESETS)[number];

export interface BpeRuleEntry {
  readonly id: number;
  readonly left: string;
  readonly right: string;
  readonly merged: string;
  readonly note: string;
  readonly isCompound?: boolean;
  readonly isMissing?: boolean;
}

export const BPE_MERGE_RULES: readonly BpeRuleEntry[] = [
  { id: 1, left: "E6", right: "8E", merged: "E6 8E", note: "「推」前两字节" },
  { id: 2, left: "E7", right: "90", merged: "E7 90", note: "「理」前两字节" },
  { id: 3, left: "E6 8E", right: "A8", merged: "推", note: "凑齐 3 字节「推」" },
  { id: 4, left: "E7 90", right: "86", merged: "理", note: "凑齐 3 字节「理」" },
  { id: 5, left: "推", right: "理", merged: "推理", note: "高频双字词成块", isCompound: true },
];

const BEN_MERGE_RULES: readonly BpeRuleEntry[] = [
  { id: 1, left: "E7", right: "8A", merged: "E7 8A", note: "「犇」前两字节" },
  { id: 2, left: "E7 8A", right: "87", merged: "缺此规则", note: "词表未收录 · 停在 2 块", isMissing: true },
];

const DEMO_VOCAB_IDS: Readonly<Record<string, number>> = {
  推理: 9123,
  推: 5412,
  理: 5809,
  "E7 8A": 148201,
  "E6 8E": 1390,
  "E7 90": 1440,
  "87": 135,
  A8: 168,
  "86": 134,
};

export interface BpeTreeNode {
  readonly nodeId: string;
  readonly label: string;
  readonly startByte: number;
  readonly endByte: number;
  readonly tier: 0 | 1 | 2 | 3;
  readonly ruleId: number | null;
  readonly createdAtMerge: number;
  readonly leftChildId: string | null;
  readonly rightChildId: string | null;
}

export interface BpeSimulationResult {
  readonly preset: TokenBpePresetId;
  readonly word: string;
  readonly step: number;
  readonly maxStep: number;
  readonly isLookupStep: boolean;
  readonly rawHexBytes: readonly string[];
  readonly rules: readonly BpeRuleEntry[];
  readonly allNodes: readonly BpeTreeNode[];
  readonly activeRootNodes: readonly BpeTreeNode[];
  readonly mergesApplied: number;
  readonly activeRuleId: number | null;
  readonly doneRuleIds: readonly number[];
  readonly tokenIds: readonly number[];
  readonly stoppedEarlyReason: string | null;
  readonly stepBadge: string;
  readonly stepSummary: string;
  readonly kpiText: string;
  readonly detailTitle: string;
  readonly detailText: string;
}

export function getTokenBpeMaxStep(preset: TokenBpePresetId, enableCompoundMerge: boolean): number {
  if (preset === "ben") return 2; // 0: 3 bytes, 1: E7+8A (stops at 2), 2: vocab lookup
  return enableCompoundMerge ? 6 : 5; // 0: 6 bytes, 1..5(or 4): 1 merge per step, last: lookup
}

export function runBpeSimulation(
  preset: TokenBpePresetId,
  enableCompoundMerge: boolean,
  rawStep: number,
): BpeSimulationResult {
  const word = preset === "tuili" ? "推理" : "犇";
  const maxStep = getTokenBpeMaxStep(preset, enableCompoundMerge);
  const step = Math.min(maxStep, Math.max(0, Math.round(rawStep)));
  const isLookupStep = step === maxStep;
  const targetMerges = isLookupStep ? maxStep - 1 : step;
  const rules = preset === "tuili" ? BPE_MERGE_RULES : BEN_MERGE_RULES;

  const encoded = new TextEncoder().encode(word);
  const rawHexBytes = Array.from(encoded, (b) => b.toString(16).toUpperCase().padStart(2, "0"));

  const allNodes: BpeTreeNode[] = rawHexBytes.map((hex, idx) => ({
    nodeId: `b-${idx}`,
    label: hex,
    startByte: idx,
    endByte: idx,
    tier: 0,
    ruleId: null,
    createdAtMerge: 0,
    leftChildId: null,
    rightChildId: null,
  }));

  let working: BpeTreeNode[] = [...allNodes];
  const doneRuleIds: number[] = [];
  let activeRuleId: number | null = null;
  let lastAppliedRule: BpeRuleEntry | null = null;

  for (let round = 1; round <= targetMerges && working.length > 1; round++) {
    let bestIdx = -1;
    let bestRule: BpeRuleEntry | null = null;
    for (let i = 0; i < working.length - 1; i++) {
      const a = working[i]!;
      const b = working[i + 1]!;
      for (const r of rules) {
        if (r.isMissing) continue;
        if (r.isCompound && !enableCompoundMerge) continue;
        if (r.left === a.label && r.right === b.label) {
          if (!bestRule || r.id < bestRule.id) {
            bestRule = r;
            bestIdx = i;
          }
        }
      }
    }
    if (!bestRule || bestIdx < 0) break;
    const leftNode = working[bestIdx]!;
    const rightNode = working[bestIdx + 1]!;
    const nextTier = Math.min(3, Math.max(leftNode.tier, rightNode.tier) + 1) as 1 | 2 | 3;
    const mergedNode: BpeTreeNode = {
      nodeId: `m-${round}`,
      label: bestRule.merged,
      startByte: leftNode.startByte,
      endByte: rightNode.endByte,
      tier: nextTier,
      ruleId: bestRule.id,
      createdAtMerge: round,
      leftChildId: leftNode.nodeId,
      rightChildId: rightNode.nodeId,
    };
    allNodes.push(mergedNode);
    working = [...working.slice(0, bestIdx), mergedNode, ...working.slice(bestIdx + 2)];
    doneRuleIds.push(bestRule.id);
    if (!isLookupStep && round === step) {
      activeRuleId = bestRule.id;
      lastAppliedRule = bestRule;
    }
  }

  let stoppedEarlyReason: string | null = null;
  if (preset === "ben" && step >= 1) {
    stoppedEarlyReason = "词表缺 E7 8A + 87 规则，停在 [E7 8A, 87] 两段字节块（2 字节 + 1 字节）";
  } else if (preset === "tuili" && !enableCompoundMerge && step >= 4) {
    stoppedEarlyReason = "已关闭末轮双字合并，停在「推」「理」2 个单字";
  }

  const tokenIds = working.map(
    (node) => DEMO_VOCAB_IDS[node.label] ?? Number.parseInt(node.label.slice(0, 2), 16),
  );
  const byteCount = rawHexBytes.length;
  const mergeCount = doneRuleIds.length;
  const remainCount = working.length;
  const idListText = tokenIds.join(", ");

  let stepBadge: string;
  let stepSummary: string;
  let kpiText: string;
  if (step === 0) {
    stepBadge = `第 0 / ${maxStep} 步 · UTF-8 原始字节`;
    stepSummary = `先将「${word}」按 UTF-8 拆为 ${byteCount} 个原始单字节 [${rawHexBytes.join(" ")}]。256 种单字节全部在基础词表中兜底，绝不产生未知词 <unk>。`;
    kpiText = `${byteCount} 字节 · 0 次合并`;
  } else if (isLookupStep) {
    stepBadge = `第 ${maxStep} / ${maxStep} 步 · 查词表得编号`;
    stepSummary =
      preset === "ben"
        ? `生僻字「犇」无法继续合并，直接把 2 段字节块 [E7 8A, 87]（2 字节 + 1 字节）查表映射为示意编号 [${idListText}]；流式输出时由 IncrementalDetokenizer 攒齐 3 字节再吐出「犇」。`
        : enableCompoundMerge
          ? `6 个字节经 5 次逐对合并压成 1 块「推理」，对照词表查出示意编号 [${idListText}]（序列长度较单字节缩小 6 倍）。`
          : `关闭双字合并后停在「推」「理」2 块，查表得到 2 个示意编号 [${idListText}]。`;
    kpiText = `「${word}」→ 示意编号 [${idListText}]`;
  } else {
    stepBadge = `第 ${step} / ${maxStep} 步 · 规则 ${activeRuleId ?? mergeCount}`;
    const ruleDesc = lastAppliedRule
      ? `命中优先级最高的规则 ${lastAppliedRule.id}（${lastAppliedRule.left} + ${lastAppliedRule.right} → ${lastAppliedRule.merged}）`
      : `已完成 ${mergeCount} 次合并`;
    const extraStop = stoppedEarlyReason ? `；随后${stoppedEarlyReason}` : "";
    stepSummary = `每轮只合并排名最前的 1 对相邻块：本轮${ruleDesc}，总块数 −1，剩 ${remainCount} 块${extraStop}。`;
    kpiText = `${byteCount} 字节 − ${mergeCount} 次合并 = 剩 ${remainCount} 块`;
  }

  const detailTitle =
    preset === "ben"
      ? "生僻字「犇」(E7 8A 87) 与流式反分词缓冲"
      : "「推理」(E6 8E A8 E7 90 86) 单步块数守恒与词表规模";
  const detailText =
    preset === "ben"
      ? "常用汉字 UTF-8 占 3 字节。当合并表只收录 E7+8A 而缺少 E7 8A+87 时，「犇」停在 [E7 8A, 87] 两段字节块（2 字节 + 1 字节，示意编号 [148201, 135]）；流式生成吐出首段编号时，主机端 IncrementalDetokenizer 会暂存字节缓冲，待下一编号 ID 135（字节 0x87）凑齐完整 3 字节后再吐出「犇」避免乱码。"
      : "每次合并严格消耗 1 对相邻块，满足 N_tok = N_byte − 合并次数（全句「推理引擎怎么工作」8 字 24 字节 = 24 − 16 字内 − 4 双字 = 4 token）。图中合并表与编号为教学示意；真实 Qwen3-8B 标准词表 vocab_size = 151,936（eos = 151645）。";

  return {
    preset,
    word,
    step,
    maxStep,
    isLookupStep,
    rawHexBytes,
    rules,
    allNodes,
    activeRootNodes: working,
    mergesApplied: mergeCount,
    activeRuleId,
    doneRuleIds,
    tokenIds,
    stoppedEarlyReason,
    stepBadge,
    stepSummary,
    kpiText,
    detailTitle,
    detailText,
  };
}

export interface TokenBpeInteractiveProps extends InteractiveDiagramProps {
  readonly initialMode?: TokenBpeMode | undefined;
  readonly initialStep?: number | undefined;
  readonly initialPreset?: TokenBpePresetId | undefined;
  readonly initialCompoundMerge?: boolean | undefined;
}

export function TokenBpeInteractive({
  id,
  safeSvg,
  caption,
  scrollRef,
  scrollable,
  onScroll,
  initialMode = "sandbox",
  initialStep = 2,
  initialPreset = "tuili",
  initialCompoundMerge = true,
}: TokenBpeInteractiveProps) {
  const [mode, setMode] = useState<TokenBpeMode>(initialMode);
  const [preset, setPreset] = useState<TokenBpePresetId>(initialPreset);
  const [compoundMerge, setCompoundMerge] = useState<boolean>(initialCompoundMerge);
  const [step, setStep] = useState<number>(() =>
    Math.min(getTokenBpeMaxStep(initialPreset, initialCompoundMerge), Math.max(0, initialStep)),
  );
  const [playing, setPlaying] = useState(false);

  const sim = useMemo(() => runBpeSimulation(preset, compoundMerge, step), [preset, compoundMerge, step]);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const mTeal = `${id}-${uid}-bpe-teal`;
  const mAmber = `${id}-${uid}-bpe-amber`;

  useEffect(() => {
    if (!playing || mode !== "sandbox") return;
    const maxS = getTokenBpeMaxStep(preset, compoundMerge);
    const timer = setInterval(() => {
      setStep((prev) => {
        if (prev >= maxS) {
          setPlaying(false);
          return maxS;
        }
        return prev + 1;
      });
    }, 1450);
    return () => clearInterval(timer);
  }, [playing, mode, preset, compoundMerge]);

  const selectStep = (next: number) => {
    setPlaying(false);
    setMode("sandbox");
    setStep(Math.min(sim.maxStep, Math.max(0, next)));
  };

  const switchPreset = (nextPreset: TokenBpePresetId) => {
    setPlaying(false);
    setMode("sandbox");
    setPreset(nextPreset);
    setStep(1);
  };

  const toggleCompound = () => {
    setPlaying(false);
    setMode("sandbox");
    setCompoundMerge((prev) => {
      const next = !prev;
      const nextMax = getTokenBpeMaxStep(preset, next);
      setStep((s) => Math.min(s, nextMax));
      return next;
    });
  };

  const togglePlay = () => {
    setMode("sandbox");
    if (playing) {
      setPlaying(false);
      return;
    }
    if (sim.step >= sim.maxStep) setStep(0);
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
        selectStep(sim.step + 1);
        break;
      case "ArrowLeft":
        event.preventDefault();
        selectStep(sim.step - 1);
        break;
      case "Escape":
        event.preventDefault();
        setPlaying(false);
        setMode("svg");
        break;
    }
  };

  const byteCount = sim.rawHexBytes.length;
  const remainCount = sim.activeRootNodes.length;
  const leafSpan = byteCount === 6 ? 88 : 156;
  const leafStartX = byteCount === 6 ? 24 : 68;
  const leafW = byteCount === 6 ? 76 : 118;
  const nodeMap = new Map(sim.allNodes.map((n) => [n.nodeId, n]));
  const rootIds = new Set(sim.activeRootNodes.map((n) => n.nodeId));
  const cxOf = (n: BpeTreeNode) => leafStartX + ((n.startByte + n.endByte) / 2) * leafSpan + leafW / 2;
  const yOf = (tier: BpeTreeNode["tier"]) => 22 + tier * 56;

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
      kickerTag="交互沙盘 · 逐对归并演化"
      kickerTitle="字节级 BPE 分词（每步仅合并排名最前的 1 对）"
      question="为什么常见词能合并成 1 个编号，生僻字却会停在半字字节且永不报未知词？"
      toolbarLabel="字节级 BPE 逐轮合并控制"
      onToolbarKeyDown={handleKeyDown}
      extraRootAttrs={{
        "data-step": sim.step,
        "data-max-step": sim.maxStep,
        "data-preset": preset,
        "data-compound": compoundMerge ? "true" : "false",
      }}
      toolbar={
        <>
          <div className="wiki-edu-btn-row">
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="token-bpe-autoplay"
              aria-pressed={playing}
              style={eduBtnStyle(playing, "dark")}
              onClick={togglePlay}
            >
              {playing ? "暂停" : "▶ 自动单步"}
            </button>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="token-bpe-prev"
              disabled={sim.step <= 0}
              style={eduBtnStyle(false)}
              onClick={() => selectStep(sim.step - 1)}
            >
              ‹ 上一轮
            </button>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="token-bpe-next"
              disabled={sim.step >= sim.maxStep}
              style={eduBtnStyle(sim.step < sim.maxStep, "teal")}
              onClick={() => selectStep(sim.step + 1)}
            >
              下一轮 ›
            </button>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="token-bpe-lookup"
              aria-pressed={mode === "sandbox" && sim.isLookupStep}
              style={eduBtnStyle(mode === "sandbox" && sim.isLookupStep, "accent")}
              onClick={() => selectStep(sim.maxStep)}
            >
              {`直达查词表 (${sim.maxStep}/${sim.maxStep})`}
            </button>
          </div>

          <fieldset className="wiki-edu-btn-row" aria-label="输入词与双字合并开关">
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="token-bpe-preset-tuili"
              aria-pressed={mode === "sandbox" && preset === "tuili"}
              style={eduBtnStyle(mode === "sandbox" && preset === "tuili", "dark")}
              onClick={() => switchPreset("tuili")}
            >
              常见词「推理」(6 字节)
            </button>
            <button
              type="button"
              className="wiki-edu-btn"
              data-testid="token-bpe-preset-ben"
              aria-pressed={mode === "sandbox" && preset === "ben"}
              style={eduBtnStyle(mode === "sandbox" && preset === "ben", "dark")}
              onClick={() => switchPreset("ben")}
            >
              生僻字「犇」(3 字节停 2 块)
            </button>
            {preset === "tuili" && (
              <button
                type="button"
                className="wiki-edu-btn"
                data-testid="token-bpe-toggle-compound"
                aria-pressed={mode === "sandbox" && compoundMerge}
                style={eduBtnStyle(mode === "sandbox" && compoundMerge, "teal")}
                onClick={toggleCompound}
              >
                {compoundMerge ? "末轮双字合并：开" : "末轮双字合并：关"}
              </button>
            )}
          </fieldset>
        </>
      }
      takeawayBadge={sim.stepBadge}
      takeawayTone={sim.stoppedEarlyReason ? "warn" : sim.isLookupStep ? "accent" : "default"}
      takeaway={sim.stepSummary}
      kpi={sim.kpiText}
      detailsSummary="查看块数守恒公式、半字流式反分词与 151,936 词表说明"
      detailsContent={
        <>
          <strong>{sim.detailTitle}</strong>：{sim.detailText}
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        <div className="wiki-edu-panel">
          <div className="wiki-edu-panel-head">
            <span className="wiki-edu-panel-title">
              {`UTF-8 原始字节 → 逐轮归并树 → 词表映射（原文：「${sim.word}」）`}
            </span>
            <span className={`wiki-edu-badge ${sim.stoppedEarlyReason ? "is-warn" : "is-good"}`}>
              {`${byteCount} 字节 − ${sim.mergesApplied} 次合并 = ${remainCount} 块`}
            </span>
          </div>

          <div style={{ width: "100%", overflowX: "auto", WebkitOverflowScrolling: "touch" }}>
            <svg
              viewBox="0 0 840 244"
              width="840"
              height="244"
              style={{ width: "100%", minWidth: "840px", height: "auto", display: "block" }}
              role="img"
              aria-label={`BPE 逐轮归并树：「${sim.word}」第 ${sim.step} / ${sim.maxStep} 步`}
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
                  id={mAmber}
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M0,1 L9,5 L0,9 z" fill="var(--color-weight)" />
                </marker>
              </defs>

              {sim.allNodes
                .filter((n) => n.leftChildId && n.rightChildId)
                .map((parent) => {
                  const left = nodeMap.get(parent.leftChildId!)!;
                  const right = nodeMap.get(parent.rightChildId!)!;
                  const px = cxOf(parent);
                  const py = yOf(parent.tier);
                  const isFresh = !sim.isLookupStep && parent.createdAtMerge === sim.step;
                  const stroke = isFresh ? "var(--color-token)" : "var(--color-kv)";
                  return (
                    <g key={`wire-${parent.nodeId}`}>
                      <path
                        d={`M ${cxOf(left)} ${yOf(left.tier) + 34} L ${px - 10} ${py}`}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isFresh ? "2.2" : "1.5"}
                      />
                      <path
                        d={`M ${cxOf(right)} ${yOf(right.tier) + 34} L ${px + 10} ${py}`}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isFresh ? "2.2" : "1.5"}
                      />
                    </g>
                  );
                })}

              {sim.allNodes.map((node) => {
                const cx = cxOf(node);
                const ny = yOf(node.tier);
                const boxW = node.tier === 0 ? leafW : Math.min(168, leafW + node.tier * 22);
                const isRoot = rootIds.has(node.nodeId);
                const isFresh = !sim.isLookupStep && node.createdAtMerge === sim.step && sim.step > 0;
                const fill = isFresh
                  ? "var(--color-token-soft)"
                  : isRoot
                    ? "var(--color-weight-soft)"
                    : "var(--color-surface)";
                const stroke = isFresh
                  ? "var(--color-token)"
                  : isRoot
                    ? "var(--color-weight)"
                    : "var(--color-line)";
                return (
                  <g key={node.nodeId}>
                    <rect
                      x={cx - boxW / 2}
                      y={ny}
                      width={boxW}
                      height="34"
                      rx="7"
                      fill={fill}
                      stroke={stroke}
                      strokeWidth={isRoot || isFresh ? "1.8" : "1.3"}
                    />
                    <text
                      x={cx}
                      y={ny + 22}
                      textAnchor="middle"
                      fontSize="12"
                      fontWeight="700"
                      fill="var(--color-ink)"
                    >
                      {node.ruleId ? `R${node.ruleId}:${node.label}` : `0x${node.label}`}
                    </text>
                  </g>
                );
              })}

              {sim.stoppedEarlyReason && (
                <g>
                  <rect
                    x="40"
                    y="192"
                    width="490"
                    height="34"
                    rx="7"
                    fill="var(--color-danger-soft)"
                    stroke="var(--color-danger)"
                    strokeDasharray="4 3"
                  />
                  <text
                    x="285"
                    y="214"
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="700"
                    fill="var(--color-danger-ink)"
                  >
                    {`停止合并：${sim.stoppedEarlyReason}`}
                  </text>
                </g>
              )}

              <path
                className={`wiki-edu-wire${sim.isLookupStep ? " is-flow" : ""}`}
                d="M 556 122 L 592 122"
                fill="none"
                stroke={sim.isLookupStep ? "var(--color-weight)" : "var(--color-token)"}
                markerEnd={`url(#${sim.isLookupStep ? mAmber : mTeal})`}
              />

              <rect
                x="598"
                y="22"
                width="226"
                height="202"
                rx="10"
                fill={sim.isLookupStep ? "var(--color-weight-soft)" : "var(--color-surface)"}
                stroke={sim.isLookupStep ? "var(--color-weight)" : "var(--color-line)"}
                strokeWidth="1.6"
              />
              <text x="711" y="48" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--color-ink)">
                {sim.isLookupStep ? "词表映射结果" : "当前序列片段"}
              </text>
              <text x="711" y="70" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
                {`剩余 ${remainCount} 块（${sim.rawHexBytes.join(" ")}）`}
              </text>
              {sim.isLookupStep ? (
                sim.activeRootNodes.map((rn, idx) => (
                  <g key={`out-${rn.nodeId}`}>
                    <rect
                      x="614"
                      y={88 + idx * 52}
                      width="194"
                      height="40"
                      rx="7"
                      fill="var(--color-surface-elevated)"
                      stroke="var(--color-weight)"
                      strokeWidth="1.4"
                    />
                    <text
                      x="711"
                      y={113 + idx * 52}
                      textAnchor="middle"
                      fontSize="12"
                      fontWeight="700"
                      fill="var(--color-ink)"
                    >
                      {`「${rn.label}」→ 示意编号 ${sim.tokenIds[idx]}`}
                    </text>
                  </g>
                ))
              ) : (
                <g>
                  <rect
                    x="614"
                    y="92"
                    width="194"
                    height="62"
                    rx="7"
                    fill="var(--color-token-soft)"
                    stroke="var(--color-token)"
                  />
                  <text
                    x="711"
                    y="118"
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="700"
                    fill="var(--color-token-ink)"
                  >
                    {sim.activeRootNodes.map((n) => n.label).join(" ")}
                  </text>
                  <text x="711" y="140" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
                    {`第 ${sim.maxStep} 步查词表映射编号`}
                  </text>
                </g>
              )}
              <text x="711" y="210" textAnchor="middle" fontSize="12" fill="var(--color-ink-muted)">
                256 单字节兜底零未知词
              </text>
            </svg>
          </div>
        </div>

        <div className="wiki-edu-panel">
          <div className="wiki-edu-panel-head">
            <span className="wiki-edu-panel-title">合并优先级表（排位越靠前越先合并）</span>
            <span className="wiki-edu-badge is-mid">{`已应用 ${sim.mergesApplied} 次合并`}</span>
          </div>
          <div className="wiki-edu-tok-list">
            {sim.rules.map((rule) => {
              const isDisabledCompound = Boolean(rule.isCompound && !compoundMerge);
              const isActive = sim.activeRuleId === rule.id;
              const isDone = sim.doneRuleIds.includes(rule.id);
              const tone =
                rule.isMissing || isDisabledCompound
                  ? "is-cow"
                  : isActive
                    ? "is-sys is-hit"
                    : isDone
                      ? "is-priv"
                      : "is-empty";
              return (
                <div key={`${preset}-${rule.id}`} className={`wiki-edu-tok-pill ${tone}`}>
                  <span>
                    {rule.isMissing
                      ? `缺项：${rule.left} + ${rule.right} → 无法合并`
                      : `规则 ${rule.id}：${rule.left} + ${rule.right} → ${rule.merged}`}
                  </span>
                  <span className="wiki-edu-ptr-tag">
                    {rule.isMissing
                      ? "无此规则 · 停驻"
                      : isDisabledCompound
                        ? "开关已关"
                        : isActive
                          ? "本轮命中"
                          : isDone
                            ? "已合并"
                            : rule.note}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </WikiEduSandboxShell>
  );
}
