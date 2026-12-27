import "../../../../../design/workbench-v2-runtime.css";
import { Box, ChartColumn, ChevronLeft, Pause, Play, Settings2 } from "lucide-react";
import { lazy, type RefObject, Suspense, useEffect, useEffectEvent, useMemo, useState } from "react";
import { Link } from "react-router";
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
import { DUAL_DECODE, type RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchConfigOverrides } from "@/sim/pareto/a3/workbenchTrace";
import { classifyPdHandoffWaitAt } from "@/sim/pareto/a3/workbenchV2Query";
import type { ToolsBackTarget } from "../../../workbenchHandoffStore";
import { isInteractiveOrEditableTarget } from "../../keyboard";
import { stepClockToNeighbor } from "../../v25/shell/workbenchV25State";
import { HBM_CAUSAL_SEGMENT_META, type HbmCausalSegment } from "../deploy/causalHover";
import { type ExperimentActions, ExperimentMenu } from "../ExperimentMenu";
import { LoadControl, type LoadProps } from "../LoadControl";
import { MixedFlow } from "./MixedFlow";
import { PdFlow } from "./PdFlow";
import { PerformancePanel } from "./PerformancePanel";
import { RequestTrace, TraceStrip } from "./RequestTrace";
import { num, tag } from "./RuntimeDetails";
import { SensitivityProbeCard } from "./SensitivityProbeCard";
import { type ReplaySource, type RuntimeInput, useRuntimeSweep } from "./useRuntimeSweep";

const loadAnalysisStage = () => import("./AnalysisStage").then((m) => ({ default: m.AnalysisStage }));
const loadOperatorStage = () => import("./OperatorStage").then((m) => ({ default: m.OperatorStage }));
const LazyAnalysisStage = lazy(loadAnalysisStage);
const LazyOperatorStage = lazy(loadOperatorStage);

interface Props extends RuntimeInput, LoadProps {
  backTarget?: ToolsBackTarget;
  experiment: ExperimentActions;
  memory: RefObject<Map<string, { clock: number; speed: number }>>;
  trigger: RefObject<HTMLButtonElement | null>;
  night: boolean;
  conditional: boolean;
  modelName: string;
  settingsOpen?: boolean;
  causalSegment?: HbmCausalSegment | null;
  onCausalSegmentChange?: (seg: HbmCausalSegment | null) => void;
  onDeploy: () => void;
  onSettings: () => void;
  onSwitchTopology?: (topology: "mixed" | "pd") => void;
  onPatch: (patch: WorkbenchConfigOverrides) => void;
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
function Replay(props: Props & { sweep: ReturnType<typeof useRuntimeSweep>; source: ReplaySource | null }) {
  const { sweep, source, memory, night, load, onLoad, config: c, onPatch } = props;
  const [focus, setFocus] = useState<number | null>(null);
  const [panel, open] = useState<"ab" | "report" | null>(null);
  const [bottomDeckTab, setBottomDeckTab] = useState<"perf" | "probe">("perf");
  const [abVariable, setAbVariable] = useState<"budget" | "ratio">("budget");
  const [laneIndex, inspectLane] = useState<number | null>(null);
  const [playing, play] = useState(false);
  const [clock, setClock] = useState(() =>
    source ? (memory.current.get(source.id)?.clock ?? representativeClock(source.src)) : 0,
  );
  const [speed, setSpeed] = useState(() => (source ? (memory.current.get(source.id)?.speed ?? 1) : 1));
  const end = source?.src.playbackEndMs ?? 1;
  const steps = useMemo(() => (source ? stepTimes(source.src) : []), [source]);
  const fact = useMemo(() => (source ? runtimeFacts(source.src, clock) : null), [source, clock]);
  const pd = c.topology === "pd";
  const measuring = !!props.experiment.measurement;
  useEffect(() => {
    if (!source) return;
    const cache = memory.current;
    cache.set(source.id, { clock, speed });
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
  }, [clock, speed, source, memory]);
  useEffect(() => {
    if (!playing || !source) return;
    let last = performance.now(),
      id = 0;
    const tick = (now: number) => {
      if (document.hidden) {
        last = now;
      } else if (now - last >= 14) {
        const dt = (now - last) * speed;
        last = now;
        setClock((t) => Math.min(end, t + dt));
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, source, end, speed]);
  useEffect(() => {
    if (clock >= end) play(false);
  }, [clock, end]);

  function seek(ms: number) {
    play(false);
    setClock(Math.min(ms, end));
  }
  function choose(x: number) {
    if (x !== sweep.x) onLoad({ ...load, [load.kind === "closed" ? "concurrency" : "qps"]: x });
  }
  const selected = source?.src.requests.find((r) => r.id === focus);
  const trace = useMemo(
    () => (source && selected ? requestMetrics(source.src, selected) : null),
    [source, selected],
  );
  const inspecting = laneIndex !== null && fact && source;
  const togglePlayback = () => {
    if (clock >= end) setClock(0);
    play(!playing);
  };
  const shortcut = useEffectEvent((e: KeyboardEvent) => {
    if (
      !source ||
      panel ||
      measuring ||
      props.settingsOpen ||
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    )
      return;
    if (e.key === "Escape") {
      if (laneIndex !== null) inspectLane(null);
      else if (focus !== null) setFocus(null);
      else return;
    } else {
      if (laneIndex !== null || isInteractiveOrEditableTarget(e.target)) return;
      if (e.code === "Space") {
        if (!e.repeat) togglePlayback();
      } else if (e.key === "ArrowRight") seek(nextStepAt(steps, clock));
      else if (e.key === "ArrowLeft") seek(stepClockToNeighbor(steps, clock, -1));
      else return;
    }
    e.preventDefault();
  });
  useEffect(() => {
    const handle = (e: KeyboardEvent) => shortcut(e);
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  }, []);
  const scene =
    source && fact
      ? {
          replay: source,
          fact,
          focus,
          trace,
          playing,
          causalSegment: props.causalSegment ?? null,
          seek,
          pick: (id: number) => {
            play(false);
            setFocus(id === focus ? null : id);
          },
          inspect: (lane: RuntimeLane) => {
            play(false);
            inspectLane(lane.ld.flatLaneIndex);
          },
        }
      : null;
  return (
    <section
      className="wb2 wb2-live"
      data-testid="wb2-runtime"
      data-night={night}
      data-playing={playing}
      data-topology={c.topology}
      data-clock={clock}
      data-run={source?.src.identity.runId}
    >
      {panel || measuring ? (
        <Suspense
          fallback={
            <div className="wb2-pending" role="status">
              正在加载对比与压测分析…
            </div>
          }
        >
          <LazyAnalysisStage
            input={props}
            current={sweep}
            experiment={props.experiment}
            initial={measuring ? "report" : (panel ?? "report")}
            initialVariable={abVariable}
            clock={clock}
            deploy={props.onDeploy}
            close={() => {
              open(null);
              setAbVariable("budget");
              props.experiment.reconcile(null);
            }}
          />
        </Suspense>
      ) : (
        <>
          <header className="wb2-bar" data-testid="wb25-workbench-bar">
            <div className="wb2-brand">
              {props.backTarget?.fromPage && (
                <Link
                  className="wb2-back-link"
                  to={{ pathname: props.backTarget.pathname, hash: props.backTarget.hash }}
                  aria-label="返回章节"
                  title={`返回 ${props.backTarget.fromPage}`}
                  data-testid="wb2-back-to-wiki"
                >
                  <ChevronLeft size={15} />
                  <span>返回章节</span>
                </Link>
              )}
              <Box size={23} strokeWidth={1.45} />
              infra-lab · 推理工作台
              <ExperimentMenu
                live
                actions={props.experiment}
                label={props.modelName}
                pause={() => play(false)}
              />
              <small>{props.conditional ? "条件仿真" : "推演估算"}</small>
            </div>
            <nav data-testid="wb25-stage-tabs" aria-label="工作台视图">
              <button type="button" data-testid="wb25-tab-deploy" onClick={props.onDeploy}>
                01 物理部署
              </button>
              <button type="button" data-testid="wb25-tab-live" aria-current="page">
                02 运行与性能
              </button>
            </nav>
            <div className="wb2-transport">
              <button
                type="button"
                data-testid="wb2-play"
                aria-label={playing ? "暂停" : "播放"}
                disabled={!source}
                onClick={togglePlayback}
              >
                {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
              </button>
              <output>{(clock / 1000).toFixed(2)}s</output>
              <input
                aria-label="回放时钟"
                data-testid="wb2-scrub"
                type="range"
                min={0}
                max={end}
                step="any"
                value={clock}
                disabled={!source}
                onPointerDown={() => play(false)}
                onChange={(e) => seek(Number(e.target.value))}
              />
              <button
                type="button"
                disabled={!source || clock >= end}
                onClick={() => seek(nextStepAt(steps, clock))}
              >
                单步
              </button>
              <button
                type="button"
                aria-label="播放倍速"
                onClick={() => setSpeed(speed === 4 ? 0.25 : speed * 2)}
              >
                {speed}×
              </button>
            </div>
          </header>
          {inspecting && source && fact && laneIndex !== null ? (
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
                causalSegment={props.causalSegment ?? null}
                onCausalSegmentChange={props.onCausalSegmentChange}
                choose={inspectLane}
                back={() => inspectLane(null)}
              />
            </Suspense>
          ) : (
            <>
              <div className="wb2-summary wb2-live-tools">
                <LoadControl load={load} live custom={props.custom} onLoad={onLoad} />
                <select
                  aria-label="运行架构"
                  value={c.topology}
                  onChange={(e) => {
                    const nextTopo = e.target.value === "pd" ? "pd" : "mixed";
                    if (props.onSwitchTopology) {
                      props.onSwitchTopology(nextTopo);
                    } else {
                      onPatch(
                        nextTopo === "pd"
                          ? { topology: "pd", prefillInstances: 3, ...DUAL_DECODE }
                          : { topology: "mixed", instanceCount: 1 },
                      );
                    }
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
                {fact ? <Conservation fact={fact} /> : <span>计算负载点…</span>}
                <button
                  type="button"
                  className="wb2-plain"
                  onClick={() => {
                    play(false);
                    setAbVariable("budget");
                    open("ab");
                  }}
                >
                  <Settings2 size={15} /> 调参 A/B 对比
                </button>
                <button
                  type="button"
                  className="wb2-plain"
                  disabled={!source}
                  onClick={() => {
                    play(false);
                    open("report");
                  }}
                >
                  <ChartColumn size={15} /> 展开完整压测表
                </button>
              </div>
              {source && fact && scene ? (
                <div
                  className="wb2-live-body"
                  data-testid="wb2-live-body"
                  data-trace={!!trace}
                  data-causal-segment={props.causalSegment ?? ""}
                >
                  <div className="wb2-live-top">
                    {trace ? (
                      <TraceStrip trace={trace} exit={() => setFocus(null)} />
                    ) : props.causalSegment ? (
                      <div
                        className="wb2-causal-banner"
                        data-testid="wb2-runtime-causal-banner"
                        role="status"
                      >
                        <span>
                          <strong>
                            跨幕因果聚焦 · {HBM_CAUSAL_SEGMENT_META[props.causalSegment].fullLabel}
                          </strong>
                          ：{HBM_CAUSAL_SEGMENT_META[props.causalSegment].runtimeLink}
                        </span>
                        {props.onCausalSegmentChange && (
                          <button
                            type="button"
                            className="wb2-plain"
                            onClick={() => props.onCausalSegmentChange?.(null)}
                          >
                            清除聚焦 ×
                          </button>
                        )}
                      </div>
                    ) : (
                      <DiagnosisStrip
                        fact={fact}
                        source={source}
                        load={load}
                        x={sweep.x}
                        onCompare={(variable = "budget") => {
                          play(false);
                          setAbVariable(variable);
                          open("ab");
                        }}
                      />
                    )}
                  </div>
                  {pd ? <PdFlow {...scene} /> : <MixedFlow {...scene} />}
                  {trace ? (
                    <RequestTrace
                      key={trace.request.id}
                      replay={source}
                      trace={trace}
                      load={load}
                      seek={seek}
                      compare={() => {
                        play(false);
                        setAbVariable("budget");
                        open("ab");
                      }}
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
                          load={load}
                          choose={choose}
                          report={source.report}
                          fact={fact}
                          src={source.src}
                        />
                      ) : (
                        <SensitivityProbeCard
                          docked
                          plan={source.src.deployment.primaryPlan}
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

export function RuntimeStage(props: Props) {
  const { load, revision, side } = props;
  // Exclude `load.slo` from `<Series key>` so editing SLO thresholds updates AISBench reports
  // & chart threshold lines reactively without tearing down or re-running sweep workers.
  const key = JSON.stringify([
    revision,
    side,
    props.experimentId,
    load.kind,
    loadSlots(load.kind, loadValue(load)),
  ]);
  return <Series key={key} {...props} />;
}
