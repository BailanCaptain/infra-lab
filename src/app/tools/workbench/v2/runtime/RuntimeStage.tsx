import type { EvidenceJump } from "./MetricEvidence";
import "../../../../../design/workbench-v2-runtime.css";
import { ChartColumn, Settings2 } from "lucide-react";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { requestMetrics, summarizeRunTtftAttribution } from "@/sim/pareto/a3/workbenchRequestMetrics";
import {
  durationOf,
  loadSlots,
  loadValue,
  nextStepAt,
  type RuntimeFactSnapshot,
  type RuntimeLane,
  representativeClock,
  runtimeFacts,
  stepTimes,
} from "@/sim/pareto/a3/workbenchRuntime";
import type { RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import { classifyPdHandoffWaitAt } from "@/sim/pareto/a3/workbenchV2Query";
import { isInteractiveOrEditableTarget } from "../../keyboard";
import {
  createPlaybackClockStore,
  type PlaybackClockStore,
  usePlaybackClock,
} from "../../playbackClockStore";
import type { WorkbenchControllerResult } from "../../v25/shell/useWorkbenchController";
import { stepClockToNeighbor } from "../../v25/shell/workbenchV25State";
import { HBM_CAUSAL_SEGMENT_META, type HbmCausalSegment } from "../deploy/causalHover";
import { LoadControl } from "../LoadControl";
import { MixedFlow } from "./MixedFlow";
import type { LiveRooflineExportExtras } from "./OperatorStage";
import { PdFlow } from "./PdFlow";
import { PerformancePanel } from "./PerformancePanel";
import { RequestTrace, TraceStrip } from "./RequestTrace";
import { num, tag } from "./RuntimeDetails";
import { RuntimeHeader, RuntimeHeaderTransport } from "./RuntimeHeader";
import { SensitivityProbeCard } from "./SensitivityProbeCard";
import { type ReplaySource, type RuntimeInput, useRuntimeSweep } from "./useRuntimeSweep";

const loadEvidence = () => import("./RuntimeEvidence").then((m) => ({ default: m.RuntimeEvidence }));
const RuntimeEvidence = import.meta.env.MODE === "test" ? (await loadEvidence()).default : lazy(loadEvidence);

const loadAnalysisStage = () => import("./AnalysisStage").then((m) => ({ default: m.AnalysisStage }));
const loadOperatorStage = () => import("./OperatorStage").then((m) => ({ default: m.OperatorStage }));
const LazyAnalysisStage =
  import.meta.env.MODE === "test" ? (await loadAnalysisStage()).default : lazy(loadAnalysisStage);
const LazyOperatorStage = lazy(loadOperatorStage);

interface Props extends RuntimeInput {
  wb: WorkbenchControllerResult;
  onDeploy: () => void;
}

function DiagnosisStrip({
  fact,
  source,
  load,
  x,
  onCompare,
}: {
  fact: RuntimeFactSnapshot;
  source: ReplaySource;
  load: RuntimeLoad;
  x: number;
  onCompare: (variable?: "budget" | "ratio") => void;
}) {
  const loadTag = load.kind === "closed" ? `C=${x}` : `${x} QPS`;
  const rows = source.report.sampleRows;
  const ttftP95 = rows.TTFT.cells.P95.value;
  const tpotP95 = rows.TPOT.cells.P95.value;
  const itlP95 = rows.ITL.cells.P95.value;
  const itlP50 = rows.ITL.cells.P50.value;
  const { ttftMs: sloTtft, tpotMs: sloTpot, maxItlMs: sloItl } = load.slo;
  const ttftOver = ttftP95 !== null && sloTtft !== null && ttftP95 > sloTtft;
  const tpotOver = tpotP95 !== null && sloTpot !== null && tpotP95 > sloTpot;
  const itlOver = itlP95 !== null && sloItl !== null && itlP95 > sloItl;
  const attribution = useMemo(
    () => (fact.topology === "pd" ? summarizeRunTtftAttribution(source.src, sloTtft) : null),
    [fact.topology, source.src, sloTtft],
  );

  if (fact.topology === "pd" && attribution) {
    const preLanes = fact.lanes.filter((l) => l.ld.role === "prefill");
    const decLanes = fact.lanes.filter((l) => l.ld.role === "decode");
    const fullDecode = decLanes.filter((l) => l.running.length >= l.resource.maxSeqs);
    const waitingHandoffs = preLanes.flatMap((l) =>
      l.handoffs.filter((h) => h.transferStartMs === null || h.transferStartMs > fact.t),
    );
    const dBlockedHandoffs = waitingHandoffs.filter(
      (h) => classifyPdHandoffWaitAt(source.src, h.reqId, fact.t)?.kind !== "link-busy",
    );
    const kvOnlyHandoffs = dBlockedHandoffs.filter((h) => {
      const ws = classifyPdHandoffWaitAt(source.src, h.reqId, fact.t);
      return Boolean(ws?.reasons.includes("kv") && !ws.reasons.includes("sequence"));
    });
    const linkWaitHandoffs = waitingHandoffs.filter(
      (h) => classifyPdHandoffWaitAt(source.src, h.reqId, fact.t)?.kind === "link-busy",
    );
    const waitingIngress = fact.population.waiting;
    const pHosts = new Set(preLanes.map((l) => l.name)).size;
    const dHosts = new Set(decLanes.map((l) => l.name)).size;
    const hasBottleneck =
      fullDecode.length > 0 || waitingHandoffs.length > 0 || ttftOver || tpotOver || itlOver;
    const formatReqList = (list: typeof waitingHandoffs) => {
      const head = list
        .slice(0, 3)
        .map((h) => tag(h.reqId))
        .join("、");
      return list.length > 3 ? `${head} 等 ${list.length} 条` : head;
    };
    const ratio = ttftOver && ttftP95 !== null && sloTtft !== null ? (ttftP95 / sloTtft).toFixed(1) : null;
    const tpotRatio =
      tpotOver && tpotP95 !== null && sloTpot !== null ? (tpotP95 / sloTpot).toFixed(1) : null;
    const itlRatio = itlOver && itlP95 !== null && sloItl !== null ? (itlP95 / sloItl).toFixed(1) : null;
    const suggestRatio = ttftOver && attribution.dominantCategory === "d-admission" && pHosts > 1;
    const actionLabel = suggestRatio
      ? `比较 P/D 配比取舍 (${pHosts}P+${dHosts}D ↔ ${pHosts - 1}P+${dHosts + 1}D) →`
      : "进入 A/B 调参对比 →";

    const frameNote =
      fullDecode.length > 0 && dBlockedHandoffs.length > 0 ? (
        <>
          当前帧 <strong>Decode {fullDecode.map((l) => l.name).join("、")}</strong> 瞬时满槽（
          <b className="wb2-diag-em">
            {fullDecode.map((l) => `${l.running.length}/${l.resource.maxSeqs}`).join(", ")}
          </b>
          ），<b className="wb2-diag-em">{formatReqList(dBlockedHandoffs)}</b> 暂留交接
        </>
      ) : fullDecode.length > 0 && linkWaitHandoffs.length > 0 ? (
        <>
          当前帧 <strong>Decode {fullDecode.map((l) => l.name).join("、")}</strong> 瞬时满槽（
          <b className="wb2-diag-em">
            {fullDecode.map((l) => `${l.running.length}/${l.resource.maxSeqs}`).join(", ")}
          </b>
          ），<b className="wb2-diag-em">{formatReqList(linkWaitHandoffs)}</b> 瞬时等 RDMA 链路
        </>
      ) : fullDecode.length > 0 ? (
        <>
          当前帧 <strong>Decode {fullDecode.map((l) => l.name).join("、")}</strong> 瞬时满槽（
          <b className="wb2-diag-em">
            {fullDecode.map((l) => `${l.running.length}/${l.resource.maxSeqs}`).join(", ")}
          </b>
          ）
        </>
      ) : dBlockedHandoffs.length > 0 ? (
        <>
          当前帧 <b className="wb2-diag-em">{formatReqList(dBlockedHandoffs)}</b>{" "}
          {kvOnlyHandoffs.length === dBlockedHandoffs.length ? "暂留交接等 D 显存释放" : "暂留交接等 D 准入"}
        </>
      ) : linkWaitHandoffs.length > 0 ? (
        <>
          当前帧 <b className="wb2-diag-em">{formatReqList(linkWaitHandoffs)}</b> 瞬时等 RDMA 链路
        </>
      ) : waitingIngress.length > 0 ? (
        <>
          当前帧 Prefill 侧排队 <b className="wb2-diag-em">{waitingIngress.length} 条</b>（
          {waitingIngress
            .slice(0, 3)
            .map((r) => tag(r.id))
            .join("、")}
          ）
        </>
      ) : null;

    return (
      <div className="wb2-diag-strip" data-testid="wb2-diagnosis" data-state={hasBottleneck ? "warn" : "ok"}>
        <div className="wb2-diag-main">
          <span className="wb2-diag-badge">
            <i />
            {hasBottleneck ? `实时瓶颈指认 (${loadTag})` : `运行畅通 (${loadTag})`}
          </span>
          <span className="wb2-diag-text">
            {!hasBottleneck ? (
              <>
                各池槽位充裕、零跨机等待，首字 TTFT P95（
                <b>{ttftP95 !== null ? `${num(Math.round(ttftP95))} ms` : "—"}</b>）与吐词 TPOT P95（
                <b>{tpotP95 !== null ? `${tpotP95.toFixed(1)} ms/tok` : "—"}</b>）均达标
              </>
            ) : ttftOver && ttftP95 !== null ? (
              <>
                整轮 TTFT P95 达 <b className="wb2-diag-em">{num(Math.round(ttftP95))} ms</b>（超阈值 {ratio}
                ×，主因在 <strong>{attribution.dominantLabel}</strong>）
                {frameNote ? <>；{frameNote}</> : "；当前帧各池瞬时无积压"}
              </>
            ) : tpotOver && tpotP95 !== null ? (
              <>
                整轮单字生成 TPOT P95 达 <b className="wb2-diag-em">{tpotP95.toFixed(1)} ms/tok</b>（超阈值{" "}
                {tpotRatio ?? "—"}×）{frameNote ? <>；{frameNote}</> : null}
              </>
            ) : itlOver && itlP95 !== null ? (
              <>
                整轮吐字顿挫 ITL P95 达 <b className="wb2-diag-em">{itlP95.toFixed(1)} ms</b>（超阈值{" "}
                {itlRatio ?? "—"}×）{frameNote ? <>；{frameNote}</> : null}
              </>
            ) : (
              <>整轮 TTFT / TPOT 均达标{frameNote ? <>；{frameNote}</> : null}</>
            )}
          </span>
        </div>
        <button
          type="button"
          className="wb2-diag-btn"
          onClick={() => onCompare(suggestRatio ? "ratio" : "budget")}
        >
          {actionLabel}
        </button>
      </div>
    );
  }

  // Mixed topology diagnosis
  const lane = fact.lanes[0]!;
  const step = lane.step;
  const prev = lane.previous;
  const pureDecodeStep = lane.lastPureDecode;
  const isMixedStep =
    !!step &&
    step.members.some((m) => m.phase === "decode") &&
    step.members.some((m) => m.phase !== "decode");
  const curMs = step ? durationOf(step) : 0;
  const prevMs = prev ? durationOf(prev) : 0;
  const pureDecodeMs = pureDecodeStep ? durationOf(pureDecodeStep) : 0;
  const baselineMs = pureDecodeMs > 0 ? pureDecodeMs : prevMs;
  const baselineLabel = pureDecodeMs > 0 ? "纯解码步" : "上一拍";
  const stretchMs = isMixedStep && baselineMs > 0 ? Math.max(0, curMs - baselineMs) : 0;
  const preemptTotal = source.report.totals.Preemptions.scalar.value ?? 0;
  const preemptNow = fact.population.preempted.length;
  const hasBottleneck = ttftOver || tpotOver || itlOver || preemptNow > 0 || stretchMs > 5;
  const ttftRatio = ttftOver && ttftP95 !== null && sloTtft !== null ? (ttftP95 / sloTtft).toFixed(1) : null;
  const tpotRatio = tpotOver && tpotP95 !== null && sloTpot !== null ? (tpotP95 / sloTpot).toFixed(1) : null;
  const itlRatio = itlOver && itlP95 !== null && sloItl !== null ? (itlP95 / sloItl).toFixed(1) : null;
  const refMs = pureDecodeMs > 0 ? pureDecodeMs : prevMs > 0 ? prevMs : itlP50;
  const refLabel = pureDecodeMs > 0 ? "纯解码步" : prevMs > 0 ? "上一拍" : "ITL P50";
  const itlStretchX = itlP95 !== null && refMs !== null && refMs > 0 ? (itlP95 / refMs).toFixed(1) : null;

  return (
    <div className="wb2-diag-strip" data-testid="wb2-diagnosis" data-state={hasBottleneck ? "warn" : "ok"}>
      <div className="wb2-diag-main">
        <span className="wb2-diag-badge">
          <i />
          {hasBottleneck ? `实时瓶颈指认 (${loadTag})` : `运行畅通 (${loadTag})`}
        </span>
        <span className="wb2-diag-text">
          {!hasBottleneck ? (
            <>
              单机混部负载平稳、零 KV 抢占，首字 TTFT P95（
              <b>{ttftP95 !== null ? `${num(Math.round(ttftP95))} ms` : "—"}</b>）与吐词 TPOT P95（
              <b>{tpotP95 !== null ? `${tpotP95.toFixed(1)} ms/tok` : "—"}</b>）均达标
            </>
          ) : isMixedStep && stretchMs > 1 ? (
            <>
              当前混批 <strong>Chunked Prefill</strong> 与解码同批执行，较{baselineLabel}单步耗时拉伸{" "}
              <b className="wb2-diag-em">+{stretchMs.toFixed(1)} ms</b> 至{" "}
              <b className="wb2-diag-em">{curMs.toFixed(1)} ms</b>
              {itlOver && itlP95 !== null ? (
                <>
                  {" "}
                  → 吐字顿挫 ITL P95 达 <b className="wb2-diag-em">{itlP95.toFixed(1)} ms</b>（超阈值{" "}
                  {itlRatio}×）
                </>
              ) : itlP95 !== null ? (
                <>
                  {" "}
                  → 吐字顿挫 ITL P95 升至 <b className="wb2-diag-em">{itlP95.toFixed(1)} ms</b>
                  {itlStretchX ? `（约为${refLabel} ${itlStretchX}×）` : ""}
                  {tpotOver && tpotP95 !== null ? (
                    <>
                      ，TPOT P95 达 <b className="wb2-diag-em">{tpotP95.toFixed(1)} ms/tok</b>（超阈值{" "}
                      {tpotRatio}×）
                    </>
                  ) : ttftOver && ttftP95 !== null ? (
                    <>
                      ，TTFT P95 达 <b className="wb2-diag-em">{num(Math.round(ttftP95))} ms</b>（超阈值{" "}
                      {ttftRatio}×）
                    </>
                  ) : null}
                </>
              ) : ttftOver && ttftP95 !== null ? (
                <>
                  {" "}
                  → TTFT P95 达 <b className="wb2-diag-em">{num(Math.round(ttftP95))} ms</b>（超阈值{" "}
                  {ttftRatio}×）
                </>
              ) : null}
              {preemptTotal > 0 ? `，累计触发 ${preemptTotal} 次 KV 抢占` : ""}
            </>
          ) : preemptNow > 0 || preemptTotal > 0 ? (
            <>
              单机共用 KV 承压，当前挂起 <b className="wb2-diag-em">{preemptNow} 条</b>（全程抢占{" "}
              <b className="wb2-diag-em">{preemptTotal} 次</b>）
              {ttftOver && ttftP95 !== null
                ? ` → 拖慢 TTFT P95 至 ${num(Math.round(ttftP95))} ms（超阈值 ${ttftRatio}×）`
                : tpotOver && tpotP95 !== null
                  ? ` → 拖慢 TPOT P95 至 ${tpotP95.toFixed(1)} ms/tok（超阈值 ${tpotRatio}×）`
                  : ""}
            </>
          ) : (
            <>
              单机混部预填分块与解码共用算力
              {ttftOver && ttftP95 !== null
                ? ` → TTFT P95 达 ${num(Math.round(ttftP95))} ms（超阈值 ${ttftRatio}×）`
                : tpotOver && tpotP95 !== null
                  ? ` → TPOT P95 达 ${tpotP95.toFixed(1)} ms/tok（超阈值 ${tpotRatio}×）`
                  : itlOver && itlP95 !== null
                    ? ` → ITL P95 达 ${itlP95.toFixed(1)} ms（超阈值 ${itlRatio}×）`
                    : ""}
            </>
          )}
        </span>
      </div>
      <button type="button" className="wb2-diag-btn" onClick={() => onCompare("budget")}>
        {hasBottleneck ? "对比批预算 / P/D 分离取舍 →" : "进入 A/B 调参对比 →"}
      </button>
    </div>
  );
}

function Conservation({ fact }: { fact: RuntimeFactSnapshot }) {
  const { population: p, count } = fact;
  const parts =
    fact.topology === "pd"
      ? [p.waiting, p.prefill, p.handoff, p.decode]
      : [p.waiting, p.running, p.preempted];
  const names =
    fact.topology === "pd" ? ["排队", "预填", "交接", "解码"] : ["Waiting", "Running", "Preempted"];
  return (
    <span
      className="wb2-conserved"
      data-testid="wb2-conservation"
      data-count={count}
      data-arrived={fact.arrived}
      data-completed={fact.completed}
      data-buckets={JSON.stringify(parts.map((a) => a.map((r) => r.id)))}
    >
      守恒 C={count}（{parts.map((a, i) => `${names[i]} ${a.length}`).join(" + ")}）
    </span>
  );
}
const MemoSensitivityProbeCard = memo(SensitivityProbeCard);

function RuntimeConservation({
  clockStore,
  source,
}: {
  clockStore: PlaybackClockStore;
  source: ReplaySource | null;
}) {
  const { clockMs } = usePlaybackClock(clockStore);
  const fact = useMemo(() => (source ? runtimeFacts(source.src, clockMs) : null), [source, clockMs]);
  return fact ? <Conservation fact={fact} /> : <span>计算负载点…</span>;
}

function RuntimeOperatorHost({
  clockStore,
  source,
  laneIndex,
  causalSegment,
  onCausalSegmentChange,
  onRooflineExportChange,
  choose,
  back,
}: {
  clockStore: PlaybackClockStore;
  source: ReplaySource;
  laneIndex: number;
  causalSegment: HbmCausalSegment | null;
  onCausalSegmentChange?: ((seg: HbmCausalSegment | null) => void) | undefined;
  onRooflineExportChange?: ((extras: LiveRooflineExportExtras | null) => void) | undefined;
  choose: (lane: number) => void;
  back: () => void;
}) {
  const { clockMs, playing } = usePlaybackClock(clockStore);
  const fact = useMemo(() => runtimeFacts(source.src, clockMs), [source, clockMs]);
  return (
    <Suspense
      fallback={
        <div className="wb2-pending" role="status">
          正在加载算子排布视图…
        </div>
      }
    >
      <LazyOperatorStage
        replay={source}
        fact={fact}
        index={laneIndex}
        transportPlaying={playing}
        causalSegment={causalSegment}
        onCausalSegmentChange={onCausalSegmentChange}
        onRooflineExportChange={onRooflineExportChange}
        choose={choose}
        back={back}
      />
    </Suspense>
  );
}

function RuntimeLiveFlowView({
  clockStore,
  source,
  pd,
  load,
  sweepX,
  focus,
  trace,
  causalSegment,
  onCausalSegmentChange,
  onClearFocus,
  onCompare,
  seek,
  pick,
  inspect,
}: {
  clockStore: PlaybackClockStore;
  source: ReplaySource;
  pd: boolean;
  load: RuntimeLoad;
  sweepX: number;
  focus: number | null;
  trace: ReturnType<typeof requestMetrics> | null;
  causalSegment: HbmCausalSegment | null;
  onCausalSegmentChange?: ((seg: HbmCausalSegment | null) => void) | undefined;
  onClearFocus: () => void;
  onCompare: (variable?: "budget" | "ratio") => void;
  seek: (ms: number) => void;
  pick: (id: number) => void;
  inspect: (lane: RuntimeLane) => void;
}) {
  const { clockMs, playing } = usePlaybackClock(clockStore);
  const fact = useMemo(() => runtimeFacts(source.src, clockMs), [source, clockMs]);
  const scene = useMemo(
    () => ({
      replay: source,
      fact,
      focus,
      trace,
      playing,
      causalSegment,
      seek,
      pick,
      inspect,
    }),
    [source, fact, focus, trace, playing, causalSegment, seek, pick, inspect],
  );

  return (
    <>
      <div className="wb2-live-top">
        {trace ? (
          <TraceStrip trace={trace} exit={onClearFocus} />
        ) : causalSegment ? (
          <div className="wb2-causal-banner" data-testid="wb2-runtime-causal-banner" role="status">
            <span>
              <strong>跨幕因果聚焦 · {HBM_CAUSAL_SEGMENT_META[causalSegment].fullLabel}</strong>：
              {HBM_CAUSAL_SEGMENT_META[causalSegment].runtimeLink}
            </span>
            {onCausalSegmentChange && (
              <button type="button" className="wb2-plain" onClick={() => onCausalSegmentChange(null)}>
                清除聚焦 ×
              </button>
            )}
          </div>
        ) : (
          <DiagnosisStrip fact={fact} source={source} load={load} x={sweepX} onCompare={onCompare} />
        )}
      </div>
      {pd ? <PdFlow {...scene} /> : <MixedFlow {...scene} />}
    </>
  );
}

function Replay(props: Props & { sweep: ReturnType<typeof useRuntimeSweep>; source: ReplaySource | null }) {
  const { sweep, wb } = props;
  const { replayMemory: memory, changeLoad: onLoad, handlePatchDraftB: onPatch } = wb;
  const [jump, setJump] = useState<
    | (EvidenceJump & {
        load: RuntimeLoad;
        sweepData?: import("@/viz2d/workbench/v2/export/exportSweepData").ExportSweepDataset | null;
        chartExtras?: Readonly<Record<string, unknown>>;
        baselineReport?: import("@/sim/pareto/a3/workbenchTrace").WorkbenchDeploymentReport | null;
      })
    | null
  >(null);
  const source = jump?.replay ?? props.source;
  const load = jump?.load ?? props.config.load;
  const c = jump?.replay.src.deployment.effectiveConfig ?? props.config;
  const sectionRef = useRef<HTMLElement | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const [localPanel, open] = useState<"ab" | "report" | null>(null);
  const panel = wb.panel === "compare" ? "ab" : localPanel;
  const [bottomDeckTab, setBottomDeckTab] = useState<"perf" | "probe">("perf");
  const [abVariable, setAbVariable] = useState<"budget" | "ratio">("budget");
  const [laneIndex, inspectLane] = useState<number | null>(null);
  const [liveRooflineExtras, setLiveRooflineExtras] = useState<LiveRooflineExportExtras | null>(null);
  const handleRooflineExportChange = useCallback((next: LiveRooflineExportExtras | null) => {
    setLiveRooflineExtras((prev) =>
      prev?.rooflineDataset === next?.rooflineDataset && prev?.referenceCardId === next?.referenceCardId
        ? prev
        : next,
    );
  }, []);

  const liveExportSweepData = useMemo(() => {
    if (jump) return jump.sweepData ?? null;
    if (!source) return null;
    const cards = Math.max(1, source.src.deployment.hardware.totalPhysicalCards);
    const canBoot = source.src.deployment.canBoot;
    return {
      axisKind: load.kind,
      axisLabel: load.kind === "closed" ? "并发请求数 C（闭环仿真）" : "请求到达率 QPS（开环仿真）",
      slots: sweep.slots,
      selectedX: sweep.x,
      provenance: "simulated" as const,
      provenanceDetail: "A3 离散事件调度与算子时钟多负载点扫描推演（simulated）",
      primary: {
        side: "A" as const,
        label: source.src.deployment.model.displayName,
        points: sweep.slots.map((slot) => {
          const pt = sweep.points[slot];
          const sum = pt?.summary;
          const tok = sum?.outputTokPerSec ?? null;
          return {
            x: slot,
            outputTokPerSec: tok,
            throughputPerCardTokPerSec: tok !== null ? tok / cards : null,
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
      },
      comparison: null,
    };
  }, [jump, source, sweep.slots, sweep.points, sweep.x, load]);

  const liveExperiment = useMemo(() => {
    const baseExtras = {
      ...(wb.experiment.chartExtras ?? {}),
      ...(jump?.chartExtras ?? {}),
    };
    const mergedExtras = liveRooflineExtras
      ? {
          ...baseExtras,
          rooflineDataset: liveRooflineExtras.rooflineDataset,
          referenceCardId: liveRooflineExtras.referenceCardId,
        }
      : Object.keys(baseExtras).length > 0
        ? baseExtras
        : undefined;
    const jumpJobs = jump
      ? jump.replay.series.jobs.map(({ input, output, arrivalMs, cachedTokens }) => ({
          input,
          output,
          arrivalMs,
          ...(cachedTokens !== undefined ? { cachedTokens } : {}),
        }))
      : undefined;
    return {
      ...wb.experiment,
      ...(jump
        ? {
            report: jump.replay.src.deployment,
            load: jump.load,
            baselineReport: jump.baselineReport ?? null,
            ...(jumpJobs ? { jobs: jumpJobs } : {}),
          }
        : {}),
      ...(liveExportSweepData ? { sweepData: liveExportSweepData } : { sweepData: null }),
      ...(mergedExtras ? { chartExtras: mergedExtras } : {}),
    };
  }, [wb.experiment, jump, liveExportSweepData, liveRooflineExtras]);

  const savedAbPair = useMemo(
    () =>
      wb.hasSideB && wb.reportB && wb.effectiveOverridesB
        ? {
            overridesA: wb.effectiveOverridesA,
            overridesB: wb.effectiveOverridesB,
            reportA: wb.reportA,
            reportB: wb.reportB,
          }
        : null,
    [wb.hasSideB, wb.reportA, wb.reportB, wb.effectiveOverridesA, wb.effectiveOverridesB],
  );
  const end = source?.src.playbackEndMs ?? 1;
  const steps = useMemo(() => (source ? stepTimes(source.src) : []), [source]);
  const clockStore = useMemo(
    () =>
      createPlaybackClockStore({
        initialClockMs: source
          ? (memory.current.get(source.id)?.clock ?? representativeClock(source.src))
          : 0,
        durationMs: end,
        initialSpeed: source ? (memory.current.get(source.id)?.speed ?? 1) : 1,
        minFrameIntervalMs: 14,
        maxDeltaMs: 1000,
      }),
    [source, end, memory],
  );
  const pd = c.topology === "pd";
  const showEvidence = useCallback(
    (
      target: EvidenceJump,
      activeLoad: RuntimeLoad = props.config.load,
      exportCtx?: {
        sweepData?: import("@/viz2d/workbench/v2/export/exportSweepData").ExportSweepDataset | null;
        chartExtras?: Readonly<Record<string, unknown>>;
        baselineReport?: import("@/sim/pareto/a3/workbenchTrace").WorkbenchDeploymentReport | null;
      },
    ) => {
      setJump({
        ...target,
        load: activeLoad,
        ...(exportCtx?.sweepData !== undefined ? { sweepData: exportCtx.sweepData } : {}),
        ...(exportCtx?.chartExtras !== undefined ? { chartExtras: exportCtx.chartExtras } : {}),
        ...(exportCtx?.baselineReport !== undefined ? { baselineReport: exportCtx.baselineReport } : {}),
      });
      setFocus(target.focus.reqId);
      inspectLane(null);
    },
    [props.config.load],
  );
  useEffect(() => {
    if (!jump) return;
    clockStore.setPlaying(false);
    clockStore.seek(jump.focus.clockMs);
  }, [jump, clockStore]);
  const measuring = !!wb.experiment.measurement;

  useEffect(() => {
    const syncDomAndMemory = () => {
      const snap = clockStore.getSnapshot();
      const el = sectionRef.current;
      if (el) {
        el.dataset.clock = String(snap.clockMs);
        el.dataset.playing = String(snap.playing);
      }
      if (source) {
        const cache = memory.current;
        cache.set(source.id, { clock: snap.clockMs, speed: snap.speed });
        if (cache.size > 64) cache.delete(cache.keys().next().value!);
      }
    };
    syncDomAndMemory();
    const unsub = clockStore.subscribe(syncDomAndMemory);
    return () => {
      unsub();
      clockStore.stop();
    };
  }, [clockStore, source, memory]);

  const seek = useCallback(
    (ms: number) => {
      clockStore.seek(ms);
    },
    [clockStore],
  );
  const pause = useCallback(() => {
    clockStore.setPlaying(false);
  }, [clockStore]);
  const choose = useCallback(
    (x: number) => {
      if (x !== sweep.x) onLoad({ ...load, [load.kind === "closed" ? "concurrency" : "qps"]: x });
    },
    [sweep.x, onLoad, load],
  );
  const pick = useCallback(
    (id: number) => {
      clockStore.setPlaying(false);
      setFocus((prev) => (id === prev ? null : id));
    },
    [clockStore],
  );
  const inspect = useCallback(
    (lane: RuntimeLane) => {
      clockStore.setPlaying(false);
      inspectLane(lane.ld.flatLaneIndex);
    },
    [clockStore],
  );
  const openCompare = useCallback(
    (variable: "budget" | "ratio" = "budget") => {
      clockStore.setPlaying(false);
      setJump(null);
      setFocus(null);
      setAbVariable(variable);
      open("ab");
    },
    [clockStore],
  );
  const clearFocus = useCallback(() => {
    setFocus(null);
    setJump(null);
    if (!jump) return;
    requestAnimationFrame(() => {
      const cell = jump.origin.isConnected
        ? jump.origin
        : sectionRef.current?.querySelector<HTMLButtonElement>(
            `.wb2-metrics [data-metric="${jump.metric}"][data-stat="${jump.stat}"] button`,
          );
      cell?.focus();
    });
  }, [jump]);

  const selected = source?.src.requests.find((r) => r.id === focus);
  const trace = useMemo(
    () => (source && selected ? requestMetrics(source.src, selected) : null),
    [source, selected],
  );
  const inspecting = laneIndex !== null && Boolean(source);
  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    if (
      !source ||
      (!jump && (panel || measuring)) ||
      wb.settingsOpen ||
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    )
      return;
    if (e.key === "Escape") {
      if (laneIndex !== null) inspectLane(null);
      else if (focus !== null || jump) clearFocus();
      else return;
    } else {
      if (laneIndex !== null || isInteractiveOrEditableTarget(e.target)) return;
      const curClock = clockStore.getSnapshot().clockMs;
      if (e.code === "Space") {
        if (!e.repeat) clockStore.togglePlay();
      } else if (e.key === "ArrowRight") seek(nextStepAt(steps, curClock));
      else if (e.key === "ArrowLeft") seek(stepClockToNeighbor(steps, curClock, -1));
      else return;
    }
    e.preventDefault();
  });
  useEffect(() => {
    const handle = (e: KeyboardEvent) => shortcut(e);
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, []);

  const initialClockSnap = clockStore.getSnapshot();
  return (
    <section
      ref={sectionRef}
      className="wb2 wb2-live"
      data-testid="wb2-runtime"
      data-panel={jump ? "flow" : (panel ?? "flow")}
      data-night={wb.viewport.theme === "basalt"}
      data-playing={initialClockSnap.playing}
      data-topology={c.topology}
      data-clock={initialClockSnap.clockMs}
      data-run={source?.src.identity.runId}
    >
      {(panel || measuring) && (
        <Suspense
          fallback={
            <div className="wb2-pending" role="status">
              正在加载对比与压测分析…
            </div>
          }
        >
          <LazyAnalysisStage
            input={props}
            savedPair={savedAbPair}
            suspended={!!jump}
            onJump={showEvidence}
            current={sweep}
            experiment={liveExperiment}
            initial={measuring ? "report" : (panel ?? "report")}
            initialVariable={abVariable}
            clock={clockStore.getSnapshot().clockMs}
            deploy={props.onDeploy}
            close={() => {
              open(null);
              if (props.wb.panel === "compare") props.wb.navigateRuntime(null);
              setAbVariable("budget");
              wb.experiment.reconcile(null);
            }}
          />
        </Suspense>
      )}
      {(jump || (!panel && !measuring)) && (
        <>
          <RuntimeHeader wb={props.wb} experiment={liveExperiment} pause={pause} onDeploy={props.onDeploy}>
            <RuntimeHeaderTransport
              clockStore={clockStore}
              hasSource={Boolean(source)}
              steps={steps}
              onSeek={seek}
            />
          </RuntimeHeader>
          {wb.urlNotice && (
            <div className="wb2-foot" data-warn="true" role="status" data-testid="wb2-url-notice-banner">
              <span>{wb.urlNotice}</span>
              <button type="button" onClick={() => wb.setUrlNotice(null)}>
                知道了
              </button>
            </div>
          )}
          {inspecting && source && laneIndex !== null ? (
            <RuntimeOperatorHost
              clockStore={clockStore}
              source={source}
              laneIndex={laneIndex}
              causalSegment={wb.causalSegment ?? null}
              onCausalSegmentChange={wb.setCausalSegment}
              onRooflineExportChange={handleRooflineExportChange}
              choose={inspectLane}
              back={() => inspectLane(null)}
            />
          ) : (
            <>
              <div className="wb2-summary wb2-live-tools">
                {jump ? (
                  <>
                    <button
                      type="button"
                      className="wb2-plain"
                      data-testid="wb2-evidence-return"
                      onClick={clearFocus}
                    >
                      ← 返回 {jump.metric} {jump.stat}
                    </button>
                    <strong role="status">
                      贡献请求 {tag(jump.focus.reqId!)} ·{" "}
                      {jump.focus.stepIndex !== null ? `Step ${jump.focus.stepIndex} · ` : ""}
                      {jump.focus.clockMs.toFixed(3)} ms
                    </strong>
                    <RuntimeConservation clockStore={clockStore} source={source} />
                  </>
                ) : (
                  <>
                    <LoadControl load={load} live custom={!!wb.customJobs} onLoad={onLoad} />
                    <select
                      aria-label="运行架构"
                      value={c.topology}
                      onChange={(e) => {
                        const nextTopo = e.target.value === "pd" ? "pd" : "mixed";
                        wb.handleSwitchTopology(nextTopo);
                      }}
                    >
                      <option value="pd">P/D 分离</option>
                      <option value="mixed">单机混部</option>
                    </select>
                    {pd ? (
                      <select
                        aria-label="网关策略"
                        value={c.pdGatewayPolicy ?? "legacy-greedy"}
                        onChange={(e) => {
                          if (e.target.value === "motor-kv-aware" || e.target.value === "round-robin-proxy") {
                            onPatch({ pdGatewayPolicy: e.target.value });
                          }
                        }}
                      >
                        {c.pdGatewayPolicy === undefined ? (
                          <option value="legacy-greedy">网关 · 兼容贪心 (缺省)</option>
                        ) : null}
                        <option value="motor-kv-aware">网关 · MindIE Motor</option>
                        <option value="round-robin-proxy">网关 · 轮询</option>
                      </select>
                    ) : (
                      <span>共用 KV · 无跨机网关</span>
                    )}
                    <select
                      value={c.maxNumBatchedTokens}
                      aria-label="批预算"
                      onChange={(e) => onPatch({ maxNumBatchedTokens: Number(e.target.value) })}
                    >
                      {[...new Set([2048, 4096, 8192, c.maxNumBatchedTokens])]
                        .sort((a, b) => a - b)
                        .map((n) => (
                          <option value={n} key={n}>
                            批预算 · {num(n)} tok
                          </option>
                        ))}
                    </select>
                    <RuntimeConservation clockStore={clockStore} source={source} />
                    <button type="button" className="wb2-plain" onClick={() => openCompare("budget")}>
                      <Settings2 size={15} /> 调参 A/B 对比
                    </button>
                    <button
                      type="button"
                      className="wb2-plain"
                      disabled={!source}
                      onClick={() => {
                        pause();
                        open("report");
                      }}
                    >
                      <ChartColumn size={15} /> 展开完整压测表
                    </button>
                  </>
                )}
              </div>
              {source ? (
                <div
                  className="wb2-live-body"
                  data-testid="wb2-live-body"
                  data-trace={!!trace}
                  data-causal-segment={wb.causalSegment ?? ""}
                >
                  <RuntimeLiveFlowView
                    clockStore={clockStore}
                    source={source}
                    pd={pd}
                    load={load}
                    sweepX={sweep.x}
                    focus={focus}
                    trace={trace}
                    causalSegment={wb.causalSegment ?? null}
                    onCausalSegmentChange={wb.setCausalSegment}
                    onClearFocus={clearFocus}
                    onCompare={openCompare}
                    seek={seek}
                    pick={jump ? (id) => (id === focus ? clearFocus() : pick(id)) : pick}
                    inspect={inspect}
                  />
                  {trace ? (
                    <RequestTrace
                      key={trace.request.id}
                      replay={source}
                      trace={trace}
                      load={load}
                      seek={seek}
                      compare={() => openCompare("budget")}
                    />
                  ) : (
                    <div className="wb2-bottom-deck" data-testid="wb2-bottom-deck">
                      <div className="wb2-deck-tabs" role="tablist" aria-label="性能与探针视图">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={bottomDeckTab === "perf"}
                          data-testid="wb2-deck-tab-perf"
                          onClick={() => setBottomDeckTab("perf")}
                        >
                          性能曲线与 AISBench 报表
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={bottomDeckTab === "probe"}
                          data-testid="wb2-deck-tab-probe"
                          onClick={() => setBottomDeckTab("probe")}
                        >
                          参数拐点探针
                          <span className="wb2-deck-badge">T4 物理包络</span>
                        </button>
                      </div>
                      {bottomDeckTab === "perf" ? (
                        <PerformancePanel
                          {...sweep}
                          replay={source}
                          onJump={showEvidence}
                          load={load}
                          choose={choose}
                          report={source.report}
                          topology={c.topology}
                          runId={source.src.identity.runId}
                          clockStore={clockStore}
                          src={source.src}
                        />
                      ) : (
                        <MemoSensitivityProbeCard
                          docked
                          plan={source.src.deployment.decodePlan ?? source.src.deployment.primaryPlan}
                          baselinePdRatio={
                            pd ? Math.max(0.25, c.prefillInstances / Math.max(1, c.decodeInstances)) : 1
                          }
                        />
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="wb2-pending" role="status">
                  {sweep.failure ||
                    `正在推演 ${pd ? "P/D 分离" : "单机混部"} · ${load.kind === "closed" ? "C=" : "QPS="}${sweep.x}，已完成 ${Object.keys(sweep.points).length} / ${sweep.slots.length} 个负载点`}
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
function Series(props: Props) {
  const sweep = useRuntimeSweep(props);
  return <Replay {...props} sweep={sweep} key={sweep.replay?.id ?? "pending"} source={sweep.replay} />;
}

export function RuntimeStage({ wb }: { wb: WorkbenchControllerResult }) {
  const { runtimeLoad: load, revision, effectiveSide: side, experimentId } = wb;
  const onDeploy = () => {
    wb.setMeasurement(null);
    wb.handleSelectStage("deploy");
  };
  // Exclude `load.slo` from `<Series key>` so editing SLO thresholds updates AISBench reports
  // & chart threshold lines reactively without tearing down or re-running sweep workers.
  const key = JSON.stringify([
    revision,
    side,
    experimentId,
    load.kind,
    loadSlots(load.kind, loadValue(load)),
  ]);
  if ((wb.panel === "timeline" || wb.panel === "perf") && !wb.experiment.measurement) {
    return (
      <Suspense
        fallback={
          <div className="wb2-pending" role="status">
            正在加载请求时间线与性能证据…
          </div>
        }
      >
        <RuntimeEvidence
          key={[
            revision,
            wb.anchor.axisKind ?? (wb.panel === "perf" ? "closed" : "trace"),
            wb.perfWorkloadPreset,
          ].join(":")}
          wb={wb}
          onDeploy={onDeploy}
        />
      </Suspense>
    );
  }
  return (
    <Series
      key={key}
      wb={wb}
      onDeploy={onDeploy}
      revision={revision}
      side={side}
      experimentId={experimentId}
      deployment={{
        model: wb.modelInput,
        scriptText: wb.scriptText,
        overrides: side === "B" && wb.effectiveOverridesB ? wb.effectiveOverridesB : wb.effectiveOverridesA,
      }}
      config={{ ...wb.activeReport.effectiveConfig, load }}
      jobs={wb.customJobs}
      consent={wb.acceptTightBudgetRisk}
    />
  );
}
