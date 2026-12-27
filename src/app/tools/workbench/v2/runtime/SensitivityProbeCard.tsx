import { ChevronDown, ChevronRight, SlidersHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import type { DeployPlanReport } from "@/sim/modelspec/deployCalculator";
import {
  buildPrefixCacheInputFromPlan,
  buildSpeculativeInputFromPlan,
  evaluatePrefixCacheSensitivity,
  evaluateSpeculativeCrossover,
} from "@/sim/pareto/sensitivityExplorers";

interface Props {
  readonly plan: DeployPlanReport;
  readonly baselinePdRatio?: number;
  /** When docked inside Act 02's tabbed bottom deck, expand body directly without duplicate accordion header. */
  readonly docked?: boolean;
}

type ProbeTab = "prefix" | "speculative";

const CHART_W = 420;
const CHART_H = 148;
const PAD_L = 42;
const PAD_R = 14;
const PAD_T = 14;
const PAD_B = 26;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;

export function SensitivityProbeCard({ plan, baselinePdRatio = 1, docked = false }: Props) {
  const [expanded, setExpanded] = useState(docked);
  const isOpen = docked || expanded;
  const [tab, setTab] = useState<ProbeTab>("prefix");

  const defaultPrefix = useMemo(
    () => buildPrefixCacheInputFromPlan(plan, { baselinePdRatio }),
    [plan, baselinePdRatio],
  );
  const defaultSpec = useMemo(() => buildSpeculativeInputFromPlan(plan), [plan]);

  const [promptTokens, setPromptTokens] = useState(defaultPrefix.promptTokens);
  const [sharedPrefixTokens, setSharedPrefixTokens] = useState(defaultPrefix.sharedPrefixTokens);

  const [alpha, setAlpha] = useState(defaultSpec.acceptanceRateAlpha);
  const [draftK, setDraftK] = useState(defaultSpec.draftTokensK);
  const [batchSize, setBatchSize] = useState(defaultSpec.batchSize);

  const blockSize = Math.max(1, defaultPrefix.blockSize ?? plan.inputSummary.effectiveBlockSize);
  const maxPrompt = Math.max(blockSize * 4, Math.min(16384, Math.max(4096, plan.inputSummary.maxModelLen)));
  const effectivePromptTokens = Math.min(maxPrompt, Math.max(blockSize, promptTokens));
  const clampedShared = Math.min(sharedPrefixTokens, effectivePromptTokens);

  const prefixRes = useMemo(
    () =>
      evaluatePrefixCacheSensitivity({
        promptTokens: effectivePromptTokens,
        sharedPrefixTokens: clampedShared,
        blockSize,
        baselinePdRatio,
      }),
    [effectivePromptTokens, clampedShared, blockSize, baselinePdRatio],
  );

  const specRes = useMemo(
    () =>
      evaluateSpeculativeCrossover({
        ...defaultSpec,
        draftTokensK: draftK,
        acceptanceRateAlpha: alpha,
        batchSize,
      }),
    [defaultSpec, draftK, alpha, batchSize],
  );

  const prefixPath = useMemo(() => {
    if (prefixRes.sweep.length === 0) return "";
    return prefixRes.sweep
      .map((pt, i) => {
        const x = PAD_L + (pt.sharedPrefixTokens / Math.max(1, prefixRes.promptTokens)) * PLOT_W;
        const y = PAD_T + (1 - pt.prefillWorkRatio) * PLOT_H;
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [prefixRes]);

  const specCurve = useMemo(() => {
    const batches = specRes.batchGrid;
    const pts = batches.map((b, idx) => {
      const cell = evaluateSpeculativeCrossover({
        ...defaultSpec,
        draftTokensK: draftK,
        acceptanceRateAlpha: alpha,
        batchSize: b,
        alphaGrid: [alpha],
        batchGrid: [b],
      }).current;
      const x = PAD_L + (idx / Math.max(1, batches.length - 1)) * PLOT_W;
      return { batch: b, speedup: cell.speedupRatio, regime: cell.verifyRegime, x };
    });
    const maxY = Math.max(2.2, ...pts.map((p) => p.speedup)) * 1.08;
    const toY = (v: number) => PAD_T + (1 - Math.min(maxY, Math.max(0, v)) / maxY) * PLOT_H;
    const d = pts
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${toY(p.speedup).toFixed(1)}`)
      .join(" ");
    return { pts, maxY, toY, d, oneY: toY(1) };
  }, [specRes.batchGrid, defaultSpec, draftK, alpha]);

  const currentBreakEven = useMemo(() => {
    const exact = specRes.breakEvenByBatch.find((item) => item.batchSize === batchSize);
    if (exact) return exact.breakEvenAlpha;
    return specRes.breakEvenByBatch.reduce((best, item) =>
      Math.abs(item.batchSize - batchSize) < Math.abs(best.batchSize - batchSize) ? item : best,
    ).breakEvenAlpha;
  }, [specRes.breakEvenByBatch, batchSize]);

  const currentCrossover = useMemo(() => {
    return specRes.crossoverByAlpha.reduce((best, item) =>
      Math.abs(item.alpha - alpha) < Math.abs(best.alpha - alpha) ? item : best,
    );
  }, [specRes.crossoverByAlpha, alpha]);
  const currentCrossoverLabel = useMemo(() => {
    const { crossoverBatchSize: maxB, minBeneficialBatchSize: minB, crossoverExceedsCap } = currentCrossover;
    if (maxB === null) return "任意批均不回本";
    if (crossoverExceedsCap) {
      return minB && minB > 1
        ? `B ≥ ${minB}（超出 ${maxB}+ 上限仍净加速）`
        : `B > ${maxB}（超出扫描上限仍净加速）`;
    }
    if (minB && minB > 1) {
      return `${minB} ≤ B ≤ ${maxB}`;
    }
    return `B ≤ ${maxB}`;
  }, [currentCrossover]);

  const curPrefixX = PAD_L + (clampedShared / Math.max(1, prefixRes.promptTokens)) * PLOT_W;
  const curPrefixY = PAD_T + (1 - prefixRes.current.prefillWorkRatio) * PLOT_H;
  const twoBlocks = 2 * blockSize;
  const longPrompt = Math.min(maxPrompt, Math.max(4096, blockSize * 8));

  return (
    <section
      className={`wb2-probe${docked ? " is-docked" : ""}`}
      data-testid="wb2-sensitivity-probe"
      aria-label="参数拐点探针（T4 物理包络）"
    >
      {!docked && (
        <div className="wb2-probe-head">
          <button
            type="button"
            className="wb2-probe-toggle"
            aria-expanded={expanded}
            data-testid="wb2-sensitivity-probe-toggle"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            <SlidersHorizontal size={14} aria-hidden="true" />
            <strong>参数拐点探针</strong>
            <span className="wb2-probe-tier" data-testid="wb2-probe-tier-badge">
              T4 物理包络 · 非实测微秒分位
            </span>
            <span className="wb2-probe-summary">
              {tab === "prefix"
                ? `块长 ${blockSize} tok · 命中 ${prefixRes.current.hitTokens}/${prefixRes.promptTokens} · 相对 TTFT ${prefixRes.current.relativeTtftSpeedup}×`
                : `K=${draftK} α=${alpha.toFixed(2)} B=${batchSize} · R=${specRes.current.speedupRatio.toFixed(2)}×`}
            </span>
          </button>
        </div>
      )}

      {isOpen && (
        <div className="wb2-probe-body" data-testid="wb2-sensitivity-probe-body">
          <div className="wb2-probe-tabs" role="tablist" aria-label="T4 物理包络探针模式">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "prefix"}
              data-testid="wb2-probe-tab-prefix"
              onClick={() => setTab("prefix")}
            >
              {`${blockSize}-tok 块对齐 Prefix-Cache 复用`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "speculative"}
              data-testid="wb2-probe-tab-speculative"
              onClick={() => setTab("speculative")}
            >
              MTP / Eagle 投机加速 × Batch 拐点
            </button>
          </div>

          {tab === "prefix" ? (
            <div className="wb2-probe-grid" data-testid="wb2-probe-panel-prefix">
              <div className="wb2-probe-controls">
                <label className="wb2-probe-slider">
                  <span>
                    总提示词长度 L = <b>{effectivePromptTokens}</b> tok
                  </span>
                  <input
                    type="range"
                    min={blockSize}
                    max={maxPrompt}
                    step={1}
                    value={effectivePromptTokens}
                    aria-label="总提示词长度 L"
                    onChange={(e) => setPromptTokens(Number(e.target.value))}
                  />
                </label>
                <div className="wb2-probe-presets">
                  <button
                    type="button"
                    onClick={() => {
                      setPromptTokens(twoBlocks);
                      setSharedPrefixTokens(twoBlocks);
                    }}
                  >
                    L={twoBlocks} (整块陷阱)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPromptTokens(twoBlocks + 1);
                      setSharedPrefixTokens(twoBlocks);
                    }}
                  >
                    L={twoBlocks + 1} (跃升命中)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPromptTokens(longPrompt);
                      setSharedPrefixTokens(Math.floor(longPrompt / 2));
                    }}
                  >
                    L={longPrompt} / S={Math.floor(longPrompt / 2)}
                  </button>
                </div>
                <label className="wb2-probe-slider">
                  <span>
                    共享前缀长度 S = <b>{clampedShared}</b> tok（整块 H = {prefixRes.current.hitTokens} tok）
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={effectivePromptTokens}
                    step={1}
                    value={clampedShared}
                    aria-label="共享前缀长度 S"
                    onChange={(e) => setSharedPrefixTokens(Number(e.target.value))}
                  />
                </label>
                <dl className="wb2-probe-metrics">
                  <div>
                    <dt>命中块 / 浪费尾词</dt>
                    <dd>
                      {prefixRes.current.hitBlocks} 块（{prefixRes.current.hitTokens} tok） /{" "}
                      {prefixRes.current.wastedPartialBlockTokens} tok
                    </dd>
                  </div>
                  <div>
                    <dt>Prefill 计算量比例</dt>
                    <dd>{(prefixRes.current.prefillWorkRatio * 100).toFixed(1)}%</dd>
                  </div>
                  <div>
                    <dt>相对 TTFT 加速倍率</dt>
                    <dd>{prefixRes.current.relativeTtftSpeedup.toFixed(2)}×</dd>
                  </div>
                  <div>
                    <dt>P:D 均衡比例偏移</dt>
                    <dd>
                      {prefixRes.baselinePdRatio.toFixed(2)} → {prefixRes.current.effectivePdRatio.toFixed(2)}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="wb2-probe-chart-wrap">
                <svg
                  className="wb2-probe-svg"
                  viewBox={`0 0 ${CHART_W} ${CHART_H}`}
                  role="img"
                  aria-label={`${blockSize}-token 块对齐 Prefill 计算量阶梯悬崖曲线`}
                >
                  {[0.25, 0.5, 0.75, 1].map((tick) => {
                    const y = PAD_T + (1 - tick) * PLOT_H;
                    return (
                      <g key={tick}>
                        <line x1={PAD_L} y1={y} x2={CHART_W - PAD_R} y2={y} className="wb2-probe-gridline" />
                        <text x={PAD_L - 6} y={y + 4} textAnchor="end" className="wb2-probe-axis-text">
                          {Math.round(tick * 100)}%
                        </text>
                      </g>
                    );
                  })}
                  <path d={prefixPath} fill="none" className="wb2-probe-line" />
                  <line
                    x1={curPrefixX}
                    y1={PAD_T}
                    x2={curPrefixX}
                    y2={PAD_T + PLOT_H}
                    className="wb2-probe-cursor"
                  />
                  <circle cx={curPrefixX} cy={curPrefixY} r={4.5} className="wb2-probe-dot" />
                  <text x={PAD_L} y={CHART_H - 6} className="wb2-probe-axis-text">
                    S=0
                  </text>
                  <text x={CHART_W - PAD_R} y={CHART_H - 6} textAnchor="end" className="wb2-probe-axis-text">
                    S={prefixRes.promptTokens} (B={blockSize})
                  </text>
                </svg>
                <p className="wb2-probe-note" data-testid="wb2-probe-prefix-note">
                  {prefixRes.lastTokenBoundaryNote}
                </p>
              </div>
            </div>
          ) : (
            <div className="wb2-probe-grid" data-testid="wb2-probe-panel-speculative">
              <div className="wb2-probe-controls">
                <label className="wb2-probe-slider">
                  <span>
                    单步接受率 α = <b>{alpha.toFixed(2)}</b>（期望步进{" "}
                    {specRes.current.expectedProgressTokens.toFixed(2)} tok/轮）
                  </span>
                  <input
                    type="range"
                    min={0.2}
                    max={0.95}
                    step={0.01}
                    value={alpha}
                    aria-label="单步接受率 alpha"
                    onChange={(e) => setAlpha(Number(e.target.value))}
                  />
                </label>
                <label className="wb2-probe-slider">
                  <span>
                    每轮草稿步数 K = <b>{draftK}</b>
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={6}
                    step={1}
                    value={draftK}
                    aria-label="草稿步数 K"
                    onChange={(e) => setDraftK(Number(e.target.value))}
                  />
                </label>
                <label className="wb2-probe-slider">
                  <span>
                    Decode 批大小 B = <b>{batchSize}</b>
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={128}
                    step={1}
                    value={batchSize}
                    aria-label="Decode 批大小 B"
                    onChange={(e) => setBatchSize(Number(e.target.value))}
                  />
                </label>
                <dl className="wb2-probe-metrics">
                  <div>
                    <dt>全周期加速比 R_K(α, B)</dt>
                    <dd data-beneficial={specRes.current.netBeneficial ? "true" : "false"}>
                      {specRes.current.speedupRatio.toFixed(2)}×（
                      {specRes.current.netBeneficial ? "净加速" : "验证开销反超"}）
                    </dd>
                  </div>
                  <div>
                    <dt>主模型验证阶段区段</dt>
                    <dd>
                      {specRes.current.verifyRegime === "compute-bound" ? "算力受限（高批拥挤）" : "访存受限"}{" "}
                      · 脊点 {specRes.ridgeTokensPerRank} tok
                    </dd>
                  </div>
                  <div>
                    <dt>当前批大小临界 α*(B)</dt>
                    <dd>
                      {currentBreakEven !== null ? `α ≥ ${currentBreakEven.toFixed(2)}` : "当前批无法回本"}
                    </dd>
                  </div>
                  <div>
                    <dt>当前接受率净加速批窗口 B*(α)</dt>
                    <dd data-testid="wb2-probe-crossover-window">{currentCrossoverLabel}</dd>
                  </div>
                </dl>
              </div>
              <div className="wb2-probe-chart-wrap">
                <svg
                  className="wb2-probe-svg"
                  viewBox={`0 0 ${CHART_W} ${CHART_H}`}
                  role="img"
                  aria-label="MTP 投机加速比随批大小变化曲线与 1.0x 拐点线"
                >
                  <line
                    x1={PAD_L}
                    y1={specCurve.oneY}
                    x2={CHART_W - PAD_R}
                    y2={specCurve.oneY}
                    className="wb2-probe-breakeven"
                  />
                  <text x={PAD_L - 6} y={specCurve.oneY + 4} textAnchor="end" className="wb2-probe-axis-text">
                    1.0×
                  </text>
                  <text x={PAD_L - 6} y={PAD_T + 8} textAnchor="end" className="wb2-probe-axis-text">
                    {specCurve.maxY.toFixed(1)}×
                  </text>
                  <path d={specCurve.d} fill="none" className="wb2-probe-line" />
                  {specCurve.pts.map((p) => (
                    <g key={p.batch}>
                      <circle
                        cx={p.x}
                        cy={specCurve.toY(p.speedup)}
                        r={p.batch === batchSize ? 5 : 3}
                        className={p.speedup >= 1 ? "wb2-probe-dot" : "wb2-probe-dot is-warn"}
                      />
                      <text x={p.x} y={CHART_H - 6} textAnchor="middle" className="wb2-probe-axis-text">
                        B{p.batch}
                      </text>
                    </g>
                  ))}
                </svg>
                <p className="wb2-probe-note" data-testid="wb2-probe-spec-note">
                  {specRes.disclaimer}
                </p>
              </div>
            </div>
          )}

          <p className="wb2-probe-disclaimer">
            {tab === "prefix"
              ? prefixRes.disclaimer
              : `证据等级：${specRes.evidenceTier} · 仅用于结构拐点与量纲分析，不替代 AISBench 真机压测。`}
          </p>
        </div>
      )}
    </section>
  );
}
