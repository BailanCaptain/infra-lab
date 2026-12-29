import type { EvidenceJump } from "./MetricEvidence";
import "../../../../../design/workbench-v2-analysis.css";
import { Box, ChevronLeft } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { getCardMaxRanksPerNode } from "@/sim/modelspec/deployCards";
import { GLM52_BASELINE_SCRIPT, GLM52_CHALLENGE_ID } from "@/sim/pareto/a3/glm52ChallengePreset";
import {
  budgetExample,
  comparisonSnapshot,
  type Pair,
  topologyExample,
} from "@/sim/pareto/a3/workbenchComparison";
import { loadValue, runtimeAxis } from "@/sim/pareto/a3/workbenchRuntime";
import {
  DEPLOYMENT_DEFAULTS,
  DUAL_DECODE,
  defaultRuntimeLoad,
  type RuntimeLoad,
} from "@/sim/pareto/a3/workbenchSnapshots";
import {
  checkResolvedDeploymentDimensions,
  evaluateWorkbenchDeployment,
  type WorkbenchConfigOverrides,
  type WorkbenchDeploymentReport,
} from "@/sim/pareto/a3/workbenchTrace";
import { resolveCapability } from "@/sim/pareto/a3/workloadSweepEngine";
import type { ParetoThroughputUnit } from "@/viz2d/workbench/v2/paretoGeometry";
import { type ExperimentActions, ExperimentMenu } from "../ExperimentMenu";
import { AnalysisCharts, type LiveParetoExportExtras } from "./AnalysisCharts";
import { AnalysisReport, MeasurementReport } from "./AnalysisReport";
import { ClusterComparison, PairedTrace } from "./ClusterComparison";
import { num } from "./RuntimeDetails";
import { type RuntimeInput, useRuntimeSweep } from "./useRuntimeSweep";

export type Sweep = ReturnType<typeof useRuntimeSweep>;
type Case = "current" | "ratio" | "budget";
type Mode = "report" | "ab";
const variables = {
  budget: "批预算 · max_num_batched_tokens",
  ratio: "P/D 配比",
  slots: "D 池最大序列数",
  gateway: "网关策略",
  parallel: "并行度 · TP / DP",
  memory: "显存比例",
};
type Variable = keyof typeof variables;
type Config = WorkbenchDeploymentReport["effectiveConfig"];
const ratio = (p: number, d: number) => `${p}P + ${d}D`;
function effectivePoolNodes(
  tp: number,
  dp: number,
  pp: number,
  pcp: number,
  dpLocal: number | undefined,
  maxRanksPerNode: number,
) {
  const world = tp * dp * pp * pcp;
  const validDpLocal =
    dpLocal !== undefined &&
    Number.isSafeInteger(dpLocal) &&
    dpLocal >= 1 &&
    dpLocal <= dp &&
    dp % dpLocal === 0 &&
    dpLocal * tp * pp * pcp <= maxRanksPerNode
      ? dpLocal
      : undefined;
  const localLimit = validDpLocal ? validDpLocal * tp * pp * pcp : maxRanksPerNode;
  return Math.max(1, Math.ceil(world / Math.max(1, localLimit)));
}

export function analysisChoices(c: Config, v: Variable) {
  const pMaxRanksPerNode = getCardMaxRanksPerNode(c.cardId);
  const dMaxRanksPerNode = getCardMaxRanksPerNode(c.decodeCardId ?? c.cardId);
  const pNodes = effectivePoolNodes(c.tpSize, c.dpSize, c.ppSize, c.pcpSize, c.dpLocalSize, pMaxRanksPerNode);
  const dTp = c.decodeTpSize ?? c.tpSize;
  const dDp = c.decodeDpSize ?? c.dpSize;
  const dPp = c.decodePpSize ?? c.ppSize;
  const dPcp = c.decodePcpSize ?? c.pcpSize;
  const dLocalDp = c.decodeDpLocalSize ?? c.dpLocalSize;
  const dNodes = effectivePoolNodes(dTp, dDp, dPp, dPcp, dLocalDp, dMaxRanksPerNode);
  const totalNodes = c.prefillInstances * pNodes + c.decodeInstances * dNodes;

  switch (v) {
    case "budget": {
      const syncDecodeBudget =
        c.topology === "pd" &&
        c.decodeMaxNumBatchedTokens !== undefined &&
        c.decodeMaxNumBatchedTokens === c.maxNumBatchedTokens;
      return [2048, 4096, 8192, 16384].map((x) => ({
        name: `${num(x)} tok`,
        patch: syncDecodeBudget
          ? { maxNumBatchedTokens: x, decodeMaxNumBatchedTokens: x }
          : { maxNumBatchedTokens: x },
      }));
    }
    case "ratio": {
      const pairs: { name: string; patch: WorkbenchConfigOverrides }[] = [];
      for (let p = 1; p * pNodes < totalNodes; p++) {
        const remNodes = totalNodes - p * pNodes;
        if (remNodes % dNodes === 0) {
          const d = remNodes / dNodes;
          if (
            d >= 1 &&
            checkResolvedDeploymentDimensions({ ...c, prefillInstances: p, decodeInstances: d }) === null
          ) {
            pairs.push({
              name: ratio(p, d),
              patch: { prefillInstances: p, decodeInstances: d },
            });
          }
        }
      }
      return pairs;
    }
    case "slots":
      return [4, 8, 10, 16, 24, 32, 64].map((x) => ({ name: `${x} 槽`, patch: { decodeMaxNumSeqs: x } }));
    case "gateway":
      return (["motor-kv-aware", "round-robin-proxy"] as const).map((x) => ({
        name: x === "motor-kv-aware" ? "MindIE Motor" : "轮询 Proxy",
        patch: { pdGatewayPolicy: x },
      }));
    case "parallel": {
      const world = c.tpSize * c.dpSize;
      return [1, 2, 4, 8]
        .filter((dp) => Number.isInteger(world / dp))
        .map((dp) => {
          const tp = world / dp;
          const ranksPerDpReplica = Math.max(1, tp * c.ppSize * c.pcpSize);
          const maxLocalDp = Math.max(1, Math.floor(pMaxRanksPerNode / ranksPerDpReplica));
          const dpLocalSize = Math.min(dp, maxLocalDp);
          return {
            name: `TP${tp} · DP${dp}`,
            patch: { tpSize: tp, dpSize: dp, dpLocalSize },
          };
        });
    }
    case "memory":
      return [0.85, 0.9, 0.92, 0.95, 0.98].map((x) => ({
        name: x.toFixed(2),
        patch: { gpuMemoryUtilization: x },
      }));
  }
}
function describe(c: Config, v: Variable) {
  switch (v) {
    case "budget":
      return `${num(c.maxNumBatchedTokens)} tok`;
    case "ratio":
      return ratio(c.prefillInstances, c.decodeInstances);
    case "slots":
      return `${c.decodeMaxNumSeqs ?? c.maxNumSeqs} 槽`;
    case "gateway":
      return c.pdGatewayPolicy === "motor-kv-aware"
        ? "MindIE Motor"
        : c.pdGatewayPolicy === "round-robin-proxy"
          ? "轮询 Proxy"
          : "兼容贪心";
    case "parallel":
      return `TP${c.tpSize} · DP${c.dpSize}`;
    case "memory":
      return c.gpuMemoryUtilization.toFixed(2);
  }
}
function formatPrecisionBadge(precision: string): string {
  const upper = precision.toUpperCase();
  if (upper === "W8A8_DYNAMIC") return "W8A8-Dyn";
  if (upper === "FP8_BLOCK") return "FP8";
  if (upper === "W8A8SC_310P") return "W8A8SC";
  return upper;
}

function detectSavedPairVariable(
  aCfg: Config,
  bCfg: Config,
): { readonly variable: Variable; readonly labelA: string; readonly labelB: string } {
  if (aCfg.pdGatewayPolicy !== bCfg.pdGatewayPolicy) {
    return {
      variable: "gateway",
      labelA: describe(aCfg, "gateway"),
      labelB: describe(bCfg, "gateway"),
    };
  }
  if (aCfg.prefillInstances !== bCfg.prefillInstances || aCfg.decodeInstances !== bCfg.decodeInstances) {
    return {
      variable: "ratio",
      labelA: describe(aCfg, "ratio"),
      labelB: describe(bCfg, "ratio"),
    };
  }
  if ((aCfg.decodeMaxNumSeqs ?? aCfg.maxNumSeqs) !== (bCfg.decodeMaxNumSeqs ?? bCfg.maxNumSeqs)) {
    return {
      variable: "slots",
      labelA: describe(aCfg, "slots"),
      labelB: describe(bCfg, "slots"),
    };
  }
  if (aCfg.maxNumBatchedTokens !== bCfg.maxNumBatchedTokens) {
    return {
      variable: "budget",
      labelA: describe(aCfg, "budget"),
      labelB: describe(bCfg, "budget"),
    };
  }
  if (aCfg.tpSize !== bCfg.tpSize || aCfg.dpSize !== bCfg.dpSize) {
    return {
      variable: "parallel",
      labelA: describe(aCfg, "parallel"),
      labelB: describe(bCfg, "parallel"),
    };
  }
  if (Math.abs(aCfg.gpuMemoryUtilization - bCfg.gpuMemoryUtilization) > 1e-4) {
    return {
      variable: "memory",
      labelA: describe(aCfg, "memory"),
      labelB: describe(bCfg, "memory"),
    };
  }
  return {
    variable: "budget",
    labelA: "已保存方案 A",
    labelB: "已保存方案 B",
  };
}

export interface SavedAbPair {
  readonly overridesA: WorkbenchConfigOverrides;
  readonly overridesB: WorkbenchConfigOverrides;
  readonly reportA: WorkbenchDeploymentReport;
  readonly reportB: WorkbenchDeploymentReport;
}

interface Props {
  suspended: boolean;
  onJump: (
    jump: EvidenceJump,
    load: RuntimeLoad,
    exportCtx?: {
      sweepData?: import("@/viz2d/workbench/v2/export/exportSweepData").ExportSweepDataset | null;
      chartExtras?: Readonly<Record<string, unknown>>;
      baselineReport?: WorkbenchDeploymentReport | null;
    },
  ) => void;
  input: RuntimeInput;
  savedPair?: SavedAbPair | null;
  experiment: ExperimentActions;
  initial: Mode;
  initialVariable?: "budget" | "ratio";
  current: Sweep;
  clock: number;
  close: () => void;
  deploy: () => void;
}

function preset(kind: Case, input: RuntimeInput) {
  if (kind === "current") return input;
  const burst = kind === "budget" ? budgetExample() : null;
  const load = defaultRuntimeLoad("pd");
  const deployment = {
    model: { presetId: GLM52_CHALLENGE_ID },
    scriptText: GLM52_BASELINE_SCRIPT,
    overrides: {
      ...DEPLOYMENT_DEFAULTS,
      ...DUAL_DECODE,
      ...(burst ? { maxNumBatchedTokens: 8192 } : { decodeInstances: 1, decodeMaxNumSeqs: 16 }),
    },
  };
  const c = evaluateWorkbenchDeployment(deployment).effectiveConfig;
  const workload = burst?.jobs ?? topologyExample();
  return {
    ...input,
    deployment,
    config: { ...c, load: burst ? { ...load, kind: "open" as const, qps: burst.qps } : load },
    jobs: workload,
    workload,
    consent: false,
  };
}

export function AnalysisStage(props: Props) {
  const { experiment, input, savedPair = null, initial, close } = props;
  const savedDetected = useMemo(
    () =>
      savedPair
        ? detectSavedPairVariable(savedPair.reportA.effectiveConfig, savedPair.reportB.effectiveConfig)
        : null,
    [savedPair],
  );
  const [mode, change] = useState(initial);
  const [scenario, pick] = useState<Case>("current");
  const [useSavedPair, setUseSavedPair] = useState<boolean>(() => Boolean(savedPair && initial === "ab"));
  const [variable, select] = useState<Variable>(
    savedPair && initial === "ab" && savedDetected
      ? savedDetected.variable
      : (props.initialVariable ?? "budget"),
  );
  const [choice, setChoice] = useState<string | null>(null);
  const [load, setLoad] = useState(input.config.load);
  const [pair, track] = useState<Pair | null>(null);
  const [showMeasured, measure] = useState(true);
  const [consentKey, accept] = useState("");
  const measured = experiment.measurement;
  const ab = mode === "ab";
  const preservingSavedPair = Boolean(ab && useSavedPair && savedPair && scenario === "current");
  const plan = useMemo(() => {
    if (preservingSavedPair && savedPair) {
      return {
        ...input,
        deployment: { ...input.deployment, overrides: savedPair.overridesA },
        config: { ...savedPair.reportA.effectiveConfig, load: input.config.load },
      };
    }
    return preset(scenario, input);
  }, [preservingSavedPair, savedPair, scenario, input]);
  const c = plan.config;
  const hasRatioAlternatives =
    analysisChoices(c, "ratio").filter((o) => o.name !== describe(c, "ratio")).length > 0;
  const effectiveVariable: Variable = variable === "ratio" && !hasRatioAlternatives ? "budget" : variable;
  const nameA = preservingSavedPair && savedDetected ? savedDetected.labelA : describe(c, effectiveVariable);
  const options = analysisChoices(c, effectiveVariable).filter((o) => o.name !== nameA);
  const primary =
    effectiveVariable === "budget"
      ? c.maxNumBatchedTokens === 4096
        ? "8,192 tok"
        : "4,096 tok"
      : effectiveVariable === "ratio"
        ? ratio(c.prefillInstances - 1, c.decodeInstances + 1)
        : effectiveVariable === "slots"
          ? "16 槽"
          : effectiveVariable === "memory"
            ? "0.95"
            : null;
  const option = options.find((o) => o.name === (choice ?? primary)) ?? options[0];
  const resolvedNameB = preservingSavedPair && savedDetected ? savedDetected.labelB : (option?.name ?? "—");
  const patch: WorkbenchConfigOverrides = option?.patch ?? {};
  const base = { ...plan, config: { ...c, load }, side: "A" as const };
  const selectionKey = JSON.stringify([scenario, preservingSavedPair ? "saved" : effectiveVariable, choice]);
  const candidate = {
    ...base,
    consent: plan.consent || consentKey === selectionKey,
    side: "B" as const,
    deployment: {
      ...base.deployment,
      overrides:
        preservingSavedPair && savedPair ? savedPair.overridesB : { ...base.deployment.overrides, ...patch },
    },
  };
  function chooseCase(next: Case) {
    const cfg = preset(next, input);
    setUseSavedPair(false);
    setLoad(cfg.config.load);
    select(next === "ratio" ? "ratio" : "budget");
    setChoice(null);
    pick(next);
    track(null);
    change("ab");
  }
  useEffect(() => {
    function handleAnalysisEscape(e: KeyboardEvent) {
      if (props.suspended || e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      if (pair) track(null);
      else close();
    }
    document.addEventListener("keydown", handleAnalysisEscape);
    return () => document.removeEventListener("keydown", handleAnalysisEscape);
  }, [pair, close, props.suspended]);
  const pd = c.topology === "pd";
  const topology = pd ? ratio(c.prefillInstances, c.decodeInstances) : "单机混部";
  const precisionSummary = (() => {
    const pStr = formatPrecisionBadge(c.weightPrecision);
    const dRaw = pd ? (c.decodeWeightPrecision ?? c.weightPrecision) : c.weightPrecision;
    const dStr = formatPrecisionBadge(dRaw);
    return pd && dRaw !== c.weightPrecision ? `P:${pStr} / D:${dStr}` : pStr;
  })();
  const label = ab
    ? scenario === "current"
      ? preservingSavedPair
        ? "已载入 A/B 方案"
        : "当前基线"
      : scenario === "budget"
        ? "长短混合"
        : "固定总资源: 4 台 A3 (32 卡) · 短问答"
    : "当前实验";
  const key = [
    scenario,
    preservingSavedPair ? "saved" : effectiveVariable,
    resolvedNameB,
    load.kind,
    ab,
    candidate.consent,
  ].join(":");
  const current = loadValue(load);
  const choose = (x: number) => setLoad({ ...load, [load.kind === "closed" ? "concurrency" : "qps"]: x });
  const canReuse =
    scenario === "current" &&
    !preservingSavedPair &&
    load.kind === input.config.load.kind &&
    current === props.current.x;
  const selectOptions =
    preservingSavedPair && resolvedNameB && !options.some((o) => o.name === resolvedNameB)
      ? [{ name: resolvedNameB, patch: {} }, ...options]
      : options;
  const summary = (
    <div className="wb5-config">
      <div>
        <strong>
          {label}
          {ab && scenario === "ratio" ? " " : ` · ${topology} · ${precisionSummary} · `}
          {load.kind === "closed" ? "C=" : "QPS="}
          {+current.toFixed(3)}
        </strong>
        {ab && (
          <>
            <span>基准 A　{nameA}</span>→
            <label>
              实验 B
              <select
                aria-label="候选 B"
                value={resolvedNameB}
                onChange={(e) => {
                  setUseSavedPair(false);
                  setChoice(e.target.value);
                }}
              >
                {selectOptions.map((o) => (
                  <option key={o.name}>{o.name}</option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      {ab && !measured ? (
        <div>
          <button type="button" aria-pressed={scenario === "ratio"} onClick={() => chooseCase("ratio")}>
            4 台配比
          </button>
          <button type="button" aria-pressed={scenario === "budget"} onClick={() => chooseCase("budget")}>
            2.84s 算例
          </button>
          {scenario !== "current" && (
            <button type="button" onClick={() => chooseCase("current")}>
              还原基线
            </button>
          )}
          <select
            aria-label="对比变量"
            value={effectiveVariable}
            onChange={(e) => {
              setUseSavedPair(false);
              select(e.target.value as Variable);
              setChoice(null);
            }}
          >
            {Object.entries(variables).map(([k, title]) => (
              <option
                key={k}
                value={k}
                disabled={
                  (!pd && ["ratio", "slots", "gateway"].includes(k)) ||
                  (k === "ratio" && !hasRatioAlternatives) ||
                  (k === "parallel" && c.tpSize * c.dpSize < 2)
                }
              >
                变量 · {title}
              </option>
            ))}
          </select>
        </div>
      ) : measured ? (
        <button type="button" onClick={() => measure(!showMeasured)}>
          {showMeasured ? "查看推演估算" : "查看真机对账"}
        </button>
      ) : (
        <b>全程 · 客户端请求　/　流式输出间隔</b>
      )}
    </div>
  );
  return (
    <dialog
      open={!props.suspended}
      hidden={props.suspended}
      className="wb5"
      aria-label={ab ? "调参 A/B 对比" : "完整压测表"}
      data-testid="wb5-analysis"
      data-mode={ab ? "ab" : "report"}
      data-case={scenario}
      data-variable={effectiveVariable}
      data-x={current}
    >
      <PairedSweeps
        key={key}
        {...{
          base,
          candidate,
          ab,
          canReuse,
          pair,
          track,
          scenario,
          load,
          choose,
          variable: effectiveVariable,
          summary,
          showMeasured,
          props,
          setLoad,
        }}
        accept={() => accept(selectionKey)}
        nameA={nameA}
        nameB={resolvedNameB}
        change={() => {
          chooseCase("current");
          change(ab ? "report" : "ab");
        }}
      />
    </dialog>
  );
}

interface Session {
  accept: () => void;
  props: Props;
  setLoad: (load: RuntimeLoad) => void;
  base: RuntimeInput;
  candidate: RuntimeInput;
  ab: boolean;
  canReuse: boolean;
  pair: Pair | null;
  track: (p: Pair | null) => void;
  scenario: Case;
  load: RuntimeLoad;
  choose: (v: number) => void;
  nameA: string;
  nameB: string;
  variable: Variable;
  summary: React.ReactNode;
  change: () => void;
  showMeasured: boolean;
}

function PairedSweeps({
  accept,
  props,
  setLoad,
  base,
  candidate,
  ab,
  canReuse,
  pair,
  track,
  scenario,
  load,
  choose,
  nameA,
  nameB,
  variable,
  summary,
  change,
  showMeasured,
}: Session) {
  const fresh = useRuntimeSweep(base, !canReuse, { isolated: true });
  const left = canReuse ? props.current : fresh;
  const capability = useMemo(
    () =>
      ab
        ? resolveCapability(
            { ...candidate.deployment, jobs: candidate.jobs },
            runtimeAxis(load.kind, loadValue(load)),
            { acceptTightBudgetRisk: candidate.consent },
          )
        : null,
    [ab, candidate.deployment, candidate.jobs, candidate.consent, load],
  );
  const right = useRuntimeSweep(candidate, ab && capability?.kind === "sim", { isolated: true });
  const a = left.replay,
    b = ab ? right.replay : null;
  const snap = useMemo(() => (a && b ? comparisonSnapshot(a, b) : null), [a, b]);
  const [frame, seek] = useState<number | null>(null);
  const [expanded, expand] = useState(true);
  const [paretoUnit, setParetoUnit] = useState<ParetoThroughputUnit>("chip");
  const [paretoExport, setParetoExport] = useState<LiveParetoExportExtras | null>(null);
  const handleParetoExportChange = useCallback((next: LiveParetoExportExtras) => {
    setParetoExport((prev) =>
      prev &&
      prev.paretoDataset === next.paretoDataset &&
      prev.paretoUnit === next.paretoUnit &&
      prev.paretoSloTpotMs === next.paretoSloTpotMs
        ? prev
        : next,
    );
  }, []);
  const { experiment, close, deploy } = props;
  const measured = experiment.measurement;
  const error =
    left.failure ||
    (capability && capability.kind !== "sim" ? capability.reasons.join(" · ") : ab ? right.failure : "");
  const active = b ?? a;
  const leftSlots = left.slots;
  const leftPoints = left.points;
  const leftX = left.x;
  const rightSlots = right.slots;
  const rightPoints = right.points;
  const exportSweepData = useMemo(() => {
    const buildSeries = (
      side: "A" | "B",
      label: string,
      slots: readonly number[],
      points: Sweep["points"],
      cards: number,
      canBoot: boolean,
    ) => ({
      side,
      label,
      points: slots.map((slot) => {
        const pt = points[slot];
        const sum = pt?.summary;
        const tok = sum?.outputTokPerSec ?? null;
        return {
          x: slot,
          outputTokPerSec: tok,
          throughputPerCardTokPerSec: tok !== null ? tok / Math.max(1, cards) : null,
          goodputReqPerSec: sum?.goodputReqPerSec ?? null,
          ttftMs: sum?.ttftP95Ms ?? null,
          tpotMs: sum?.tpotP95Ms ?? null,
          itlMs: sum?.itlP95Ms ?? null,
          sloMet:
            !canBoot || tok === null
              ? false
              : sum?.goodputReqPerSec !== null && sum?.goodputReqPerSec !== undefined
                ? sum.goodputReqPerSec > 0 &&
                  (load.slo.ttftMs === null || (sum.ttftP95Ms ?? Infinity) <= load.slo.ttftMs) &&
                  (load.slo.tpotMs === null || (sum.tpotP95Ms ?? Infinity) <= load.slo.tpotMs) &&
                  (load.slo.e2elMs === null || (sum.e2elP95Ms ?? Infinity) <= load.slo.e2elMs)
                : undefined,
        };
      }),
    });
    if (!a) return null;
    const primary = buildSeries(
      "A",
      ab && b ? `A · ${nameA}` : nameA,
      leftSlots,
      leftPoints,
      a.src.deployment.hardware.totalPhysicalCards,
      a.src.deployment.canBoot,
    );
    const comparison =
      ab && b
        ? buildSeries(
            "B",
            `B · ${nameB}`,
            rightSlots,
            rightPoints,
            b.src.deployment.hardware.totalPhysicalCards,
            b.src.deployment.canBoot,
          )
        : null;
    return {
      axisKind: load.kind,
      axisLabel: load.kind === "closed" ? "并发请求数 C（闭环仿真）" : "请求到达率 QPS（开环仿真）",
      slots: leftSlots,
      selectedX: leftX,
      provenance: "simulated" as const,
      provenanceDetail: "A3 离散事件调度与算子时钟多负载点扫描推演（simulated）",
      primary,
      comparison,
    };
  }, [a, b, ab, nameA, nameB, leftSlots, leftPoints, leftX, rightSlots, rightPoints, load]);

  const mergedChartExtras = useMemo(() => {
    const baseExtras = experiment.chartExtras ?? {};
    if (!paretoExport) return Object.keys(baseExtras).length > 0 ? baseExtras : undefined;
    return {
      ...baseExtras,
      paretoDataset: paretoExport.paretoDataset,
      paretoUnit: paretoExport.paretoUnit,
      paretoSloTpotMs: paretoExport.paretoSloTpotMs,
    };
  }, [experiment.chartExtras, paretoExport]);

  const actions = active
    ? {
        ...experiment,
        load,
        model: base.deployment.model ?? {},
        report: active.src.deployment,
        baselineReport: ab && b && a ? a.src.deployment : null,
        sweepData: exportSweepData,
        ...(mergedChartExtras ? { chartExtras: mergedChartExtras } : {}),
        jobs: active.series.jobs.map(({ input, output, arrivalMs, cachedTokens }) => ({
          input,
          output,
          arrivalMs,
          ...(cachedTokens !== undefined ? { cachedTokens } : {}),
        })),
      }
    : {
        ...experiment,
        ...(mergedChartExtras ? { chartExtras: mergedChartExtras } : {}),
      };
  function select(x: number) {
    seek(null);
    choose(x);
  }
  return (
    <>
      <header className="wb2-bar">
        <div className="wb2-brand">
          <Box size={22} strokeWidth={1.5} />
          infra-lab · 推理工作台
          <ExperimentMenu
            actions={actions}
            live
            label={ab && b ? `B · ${nameB}` : experiment.report.model.displayName}
          />
          <small>
            {measured && showMeasured
              ? "真机实测"
              : capability?.conditional || base.consent
                ? "条件仿真"
                : "推演估算"}
          </small>
        </div>
        <nav aria-label="工作台视图">
          <button type="button" onClick={deploy}>
            01 物理部署
          </button>
          <button type="button" aria-current="page" onClick={close}>
            02 运行与性能
          </button>
        </nav>
        <div className="wb5-toolbar">
          {!pair && !measured && (
            <button type="button" aria-pressed={ab} onClick={change}>
              {ab ? "● 调参 A/B 对比已开启" : "调参 A/B 对比"}
            </button>
          )}
          <b>{pair ? "请求双轨对照" : "● 完整 AISBench 压测视图"}</b>
          <button
            type="button"
            aria-label={pair ? "返回 A/B 对比" : "关闭"}
            onClick={() => (pair ? track(null) : close())}
          >
            {pair ? (
              <>
                <ChevronLeft size={15} /> 返回 A/B 对比
              </>
            ) : (
              "收回至半屏"
            )}
          </button>
        </div>
      </header>
      {pair && a && b && !measured && (
        <PairedTrace key={pair.sourceKey} {...{ a, b, pair }} back={() => track(null)} />
      )}
      <div className="wb5-analysis-content" hidden={!!pair && !!a && !!b && !measured}>
        {summary}
        {error ? (
          <div className="wb2-pending" role="alert">
            <div className="wb5-risk">
              <h3>{capability?.kind === "requiresConsent" ? "候选 B · 显存预算偏紧" : "无法完成对比"}</h3>
              <p>{error}</p>
              {capability?.kind === "requiresConsent" ? (
                <button type="button" className="wb2-plain" onClick={accept}>
                  确认风险，按点估推演 B
                </button>
              ) : (
                <p>请更换参数或返回部署检查。</p>
              )}
            </div>
          </div>
        ) : !a || (ab && !b) ? (
          <div className="wb2-pending" role="status">
            推演中 · 同一请求序列　{ab ? "基准 A 与实验 B" : "当前实验"}　
            {Object.keys(left.points).length + (ab ? Object.keys(right.points).length : 0)} /{" "}
            {left.slots.length * (ab ? 2 : 1)} 个负载点
          </div>
        ) : (
          <div className="wb5-workspace" data-ab={ab} data-testid="wb5-ready">
            {b && snap && (
              <ClusterComparison
                {...{ a, b, snap, nameA, nameB, variable, frame, seek }}
                clock={scenario === "current" ? props.clock : null}
              />
            )}
            <div className="wb5-bottom">
              {measured && showMeasured ? (
                <MeasurementReport run={b ?? a} measured={measured} load={load} />
              ) : (
                <AnalysisReport
                  onJump={(jump) =>
                    props.onJump(jump, load, {
                      sweepData: exportSweepData,
                      ...(mergedChartExtras ? { chartExtras: mergedChartExtras } : {}),
                      baselineReport: ab && b && a ? a.src.deployment : null,
                    })
                  }
                  {...{ a, b, snap, load, track, expanded, expand }}
                  switchKind={(kind) => {
                    seek(null);
                    setLoad({ ...load, kind });
                  }}
                />
              )}
              <AnalysisCharts
                left={left}
                right={b ? right : null}
                {...{ load, a, b, nameA, nameB }}
                paretoUnit={paretoUnit}
                onParetoUnitChange={setParetoUnit}
                onParetoExportChange={handleParetoExportChange}
                choose={select}
              />
            </div>
          </div>
        )}
      </div>
    </>
  );
}
