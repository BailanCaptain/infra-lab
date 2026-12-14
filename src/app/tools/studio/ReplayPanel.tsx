import { Play, Square, Timer } from "lucide-react";
import { useMemo, useState } from "react";
import { assessCapacity } from "../../../sim/pareto/a3/capacitySweep";
import { describeExecution, type Execution, unsupportedExecution } from "../../../sim/pareto/a3/clockSupport";
import type { BenchReport } from "../../../sim/pareto/a3/measurements";
import { assessScale, scoreService } from "../../../sim/pareto/a3/serviceWindow";
import type { Configuration } from "./archive";
import { type ReplayOutput, simulationRateDeps, type WorkerInput } from "./browserExperiment";
import { CapacityReplay } from "./CapacityReplay";
import { OperatorDetails } from "./OperatorDetails";
import { OperatorEvidence } from "./OperatorEvidence";
import { PoolReplay } from "./PoolReplay";
import { duration, compactNumber as num } from "./perfFormat";
import type { Demand } from "./performance";
import {
  historyConflict,
  historyConflictHeadline,
  latencyPassCount,
  replayBlocker,
  replayReadiness,
} from "./performance";
import type { Plan, Solution } from "./plan";
import { ReplayBlockedCard } from "./ReplayBlockedCard";
import { RequestWaterfall } from "./RequestWaterfall";
import { SizingResults } from "./SizingResults";
import { StartupSource, useStartupSource } from "./StartupSource";
import { useTraffic } from "./TrafficProvider";
import { TrafficSource } from "./TrafficSource";
import { TransferNote, TransferSource, useTransferSource } from "./TransferSource";
import { useReplay, useSimulationRequest } from "./useReplay";

export type AnalysisProps = Configuration & {
  out: Solution;
  result: Demand;
  change: (p: Partial<Plan>) => void;
};

/** Conditions that can overturn this run's conclusion. All of them are
 * read from results already computed, never from an extra simulation.
 * A startup log only refines the replica comparison, not this header. */
export function replayFlags(data: ReplayOutput, w: Configuration["w"]) {
  const flags: string[] = [];
  if (data.info.nodes > w.budget)
    flags.push(`当前布局需要 ${data.info.nodes} 个节点，超过 ${w.budget} 个节点的上限。`);
  if (data.info.conditional) flags.push("当前按成功启动的假设计算。");
  if (data.mode === "mixed" && data.capacity?.basis === "plan") {
    const kv = assessCapacity(data.capacity, w, data.info.arrival);
    if (kv.changes) flags.push("KV 容量在预计区间内变化时，副本选择会改变。");
    if (data.capacity.startupRisk) flags.push("KV 容量下界放不下一条满长请求。");
  }
  if (data.mode === "pd" && assessScale(data.sensitivity, w, data.info.arrival).agreement === "changes")
    flags.push("跨池带宽变化时，扩容方向会改变。");
  return flags;
}

function historyNote(history: NonNullable<Demand["history"]>, cards: number) {
  const t = history.targets.throughput;
  const j = history.targets.joint;
  const need = [
    t
      ? `按总吞吐需 ${t.cards} 张物理卡（${t.replicas} 副本 × 并发 ${t.perReplica}，总并发 ${t.concurrency}）`
      : history.cards.throughput !== null
        ? `按总吞吐需 ${history.cards.throughput} 张物理卡`
        : "",
    j
      ? `按联合达标速率下界需 ${j.cards} 张物理卡（${j.replicas} 副本 × 并发 ${j.perReplica}，总并发 ${j.concurrency}）`
      : history.cards.joint !== null
        ? `按联合达标速率下界需 ${history.cards.joint} 张物理卡`
        : "",
  ].filter(Boolean);
  const trials = history.trials.map(({ instances, clients, reference: r }) =>
    r?.value
      ? `${instances} 副本 × 并发 ${clients}（${r.kind === "measured" ? "实测档" : "档间插值"} TTFT ${duration(r.value.first)}，TPOT ${duration(r.value.next)}）`
      : `${instances} 副本 × 并发 ${clients}（无实测或插值）`,
  );
  const range =
    history.jointLowQps !== null && history.jointHighQps !== null
      ? ` 当前配额按两版请求等分、线性分位数估计，联合达标速率约 ${num(history.jointLowQps, 3)} – ${num(history.jointHighQps, 3)} QPS。`
      : "";
  return `#22911 同布局两版保守值${need.length ? "：" + need.join("，") : ""}，当前 ${cards} 张。按每副本客户端配额对照 ${trials.join("、")}。${range}`;
}
export function LatencyHeader({
  data,
  w,
  peer,
  differences,
  history,
}: {
  data: ReplayOutput;
  w: Configuration["w"];
  peer?: Demand["peer"];
  differences?: readonly string[];
  history?: Demand["history"];
}) {
  const stat = w.percentile === "P95" ? "p95" : "p50";
  const first = data.profile.ttftMs[stat],
    next = data.tpotMs?.[stat];
  const closed = data.info.arrival === "burst";
  const required = w.qps / (1 - w.reserve / 100);
  const perCard = closed && !data.info.trace ? (required * w.output) / data.info.cards : null;
  const metrics = [
    {
      name: "每卡输出",
      value: num(data.outputPerCard),
      unit: "tok/s",
      tail:
        perCard === null
          ? `共 ${num(data.outputPerSecond)} tok/s`
          : `至少 ${num(perCard, perCard < 1 ? 4 : 2)} tok/s`,
      raw: data.outputPerCard,
      limit: perCard,
      over: perCard !== null && data.outputPerCard < perCard,
      color: "var(--pf-output)",
    },
    {
      name: w.percentile + " TTFT" + (data.info.arrival === "burst" ? "" : " · 含等待"),
      raw: first,
      limit: w.first,
      value: duration(first),
      tail: "上限 " + duration(w.first),
      over: first > w.first,
      color: "var(--pf-first)",
    },
    {
      name: w.percentile + " TPOT",
      raw: next,
      limit: w.next,
      value: duration(next),
      tail: next !== undefined ? "上限 " + duration(w.next) : "仅生成首字",
      over: next !== undefined && next > w.next,
      color: "var(--pf-next)",
    },
  ];
  const score = scoreService(data.profile, w);
  const submitted = latencyPassCount(data.timings, w.first, w.next);
  const errors = data.score?.[stat];
  const delta = (x: number | null) => (x === null ? "—" : (x > 0 ? "+" : "") + num(x, 2) + "%");
  const fits = score.meetsLatency && score.pass > 0 && score.goodQps >= required * (1 - 8 * Number.EPSILON);
  // Only a fixed-length closed loop that reaches the configured client cap matches the published harness.
  const underfilled = closed && !data.info.trace && data.info.requests < w.concurrency;
  const conflict =
    closed && !data.info.trace
      ? historyConflict(history, fits, { requests: data.info.requests, concurrency: w.concurrency })
      : null;
  const flags = [
    ...(underfilled && history
      ? [
          `本轮仅提交 ${data.info.requests} 条请求，未达到目标并发 ${w.concurrency}，不与稳态并发 ${w.concurrency} 的历史曲线作冲突判定。`,
        ]
      : []),
    ...replayFlags(data, w),
  ];
  return (
    <section className="pf-panel pf-head" aria-label="模拟结果">
      <div className="st-row pf-top">
        <h3>
          {score.meetsLatency ? "时延达标" : "时延超限"}
          {closed &&
            (score.goodQps < w.qps
              ? " · 吞吐不足"
              : score.goodQps < required
                ? " · 预留不足"
                : " · 速率达标")}{" "}
          <span>
            无卡模拟{data.info.conditional ? " · 假设启动成功" : ""}
            {data.mode === "mixed" && data.capacity && data.capacity.basis !== "plan" ? " · 方案原估算" : ""}
          </span>
        </h3>
        <span>
          {data.info.nodes} 节点 · {data.info.cards} 张物理卡 · {data.info.requests} 请求 ·{" "}
          {duration(data.elapsedMs)}
        </span>
      </div>
      <div className="pf-headline">
        {metrics.map((metric, i) => (
          <div key={metric.name}>
            <span>
              <i style={{ background: metric.color }} />
              {metric.name}
            </span>
            <strong>
              {metric.value} {metric.unit && <small>{metric.unit}</small>}
            </strong>
            {metric.limit !== null && metric.raw !== undefined && (
              <div className="pf-bullet" data-over={metric.over} aria-hidden="true">
                <i
                  style={{
                    background: metric.color,
                    width: `${(96 * metric.raw) / Math.max(metric.raw, metric.limit)}%`,
                  }}
                />
                <em style={{ left: `${(96 * metric.limit) / Math.max(metric.raw, metric.limit)}%` }} />
              </div>
            )}
            <span data-warn={metric.over}>{metric.tail}</span>
            {data.score && errors && (
              <b>
                {i === 1 && data.info.arrival !== "burst" ? "服务端 TTFT 偏差 " : "偏差 "}
                {delta([data.score.output, errors.ttft, errors.tpot][i]!)}
              </b>
            )}
          </div>
        ))}
      </div>
      {(conflict || flags.length > 0) && (
        <div className="pf-flags" role="note">
          {conflict && (
            <p data-risk="true">
              <strong>{historyConflictHeadline(conflict)}</strong> {historyNote(conflict, data.info.cards)}
            </p>
          )}
          {flags.map((flag) => (
            <p key={flag}>{flag}</p>
          ))}
        </div>
      )}
      {peer && (
        <div className="pf-contrast">
          <strong>历史对照 · 单副本并发 {peer.concurrency}</strong>
          <span>{num(peer.perCard)} tok/s/卡</span>
          <span>TTFT {duration(peer.first)}</span>
          <span>TPOT {duration(peer.next)}</span>
          <p>
            #22911 两版取较低吞吐、较高时延。
            {differences?.length ? `差异项有${differences.join("、")}。` : ""}
            软件与权重提交未对齐，差距不能直接当作预测误差。
          </p>
        </div>
      )}
      <div className="pf-wdetail">
        {!closed && <strong>合格请求 {num(score.goodQps, 3)} QPS</strong>}
        {perCard !== null && <span>总输出 {num(data.outputPerSecond)} tok/s</span>}
        <span>
          {num(score.pass)} / {num(score.total)} 请求同时满足时延要求
        </span>
        <span>整批 {num(data.qps, 3)} QPS</span>
        <span>
          {w.percentile} 服务端排队 {duration(data.waiting[stat])}
        </span>
      </div>
      {score.pass < score.total && (
        <p className="pf-misses">
          仅 TTFT 超限 {num(score.firstOnly)} 条　仅 TPOT 超限 {num(score.nextOnly)} 条　两项均超限{" "}
          {num(score.both)} 条
        </p>
      )}
      {data.info.arrival === "burst" && (
        <div className="pf-ratecheck" data-warn={score.goodQps < required || !score.meetsLatency}>
          <span>合格请求 {num(score.goodQps, 3)} QPS</span>
          <i>
            <b style={{ width: 100 * Math.min(1, score.goodQps / required) + "%" }} />
            <em style={{ left: (1 - w.reserve / 100) * 100 + "%" }} />
          </i>
          <span>含预留需 {num(required, 3)} QPS</span>
          <p>
            {score.goodQps < w.qps
              ? `距目标 ${w.qps} QPS 差 ${num(w.qps - score.goodQps, 3)} QPS`
              : score.goodQps < required
                ? "达到业务速率，预留不足"
                : !score.meetsLatency
                  ? "达标请求速率足够，时延分位数仍超限"
                  : "达标请求速率达到含预留目标"}
            。竖线为业务目标，合格请求速率按同时满足时延的请求数除以整批耗时计算。
          </p>
        </div>
      )}
      {data.info.arrival !== "burst" && (
        <p>
          {w.percentile} 客户端等待 {duration(data.wait[stat])}。达标判断与上方 TTFT 均从计划到达起算。
          单看服务端，{w.percentile} TTFT 为 {duration(data.ttftMs[stat])}，{num(submitted)} 条达标。
        </p>
      )}
      {data.info.arrival === "target" && (
        <p>
          按 {w.qps} QPS 提交，最多同时 {w.concurrency} 条在途。整轮吞吐包含最后一批请求完成所需的时间。
        </p>
      )}
      <OperatorEvidence sources={data.sources} />
      {data.score && (
        <p>偏差 =（模拟值 ÷ 实测值 − 1）× 100%。输出偏差按总吞吐对照，单卡模拟按当前方案分摊。</p>
      )}
    </section>
  );
}

export function ReplayDetails({
  output,
  w,
  s,
  change,
}: Pick<AnalysisProps, "s" | "w" | "change"> & { output: ReplayOutput }) {
  return (
    <>
      {output.mode === "pd" && <PoolReplay data={output} w={w} s={s} change={change} />}
      {output.mode === "mixed" && output.capacity && (
        <CapacityReplay
          key={output.capacity.point}
          conditional={output.info.conditional}
          capacity={output.capacity}
          w={w}
          arrival={output.info.arrival}
          change={change}
        />
      )}
      <RequestWaterfall data={output} />
      {output.mode === "mixed" && <OperatorDetails data={output} />}
    </>
  );
}
export function ReplayPanel({
  m,
  s,
  w,
  out,
  result,
  change,
  trace,
  set,
  startSize,
  openEvidence,
}: AnalysisProps & {
  trace?: BenchReport;
  set?: (w: Configuration["w"]) => void;
  startSize?: boolean;
  openEvidence?: (() => void) | undefined;
}) {
  const { source } = useTraffic();
  const [arrival, mode] = useState<"burst" | "target" | "size" | "trace">(
    startSize && set ? "size" : !trace && source ? "trace" : "burst",
  );
  const local = arrival === "trace";
  const jobs = local ? source?.jobs : undefined;
  const [vary, setVary] = useState(false);
  const [limit, setLimit] = useState(128);
  const sizing = arrival === "size";
  const [count, edit] = useState("");
  const [bandwidth, link] = useState("");
  const [overhead, delay] = useState("");
  const network = useTransferSource(s.split, bandwidth, overhead);
  const transfer = network.settings;
  const [queue, setQueue] = useState(false);
  const [pad, setPad] = useState(false);
  const [flash, setFlash] = useState(false);
  const [fused, setFused] = useState<Execution["fusedMc2"]>();
  const plan = out.plans[0];
  const canPad = !!plan && !s.split && !unsupportedExecution(plan, { graphPadding: true });
  const canFlash = !!plan && !s.split && !unsupportedExecution(plan, { flashComm1: true });
  const canFuse = canFlash && !unsupportedExecution(plan, { fusedMc2: "serial" });
  const execution = useMemo<Execution | undefined>(
    () =>
      s.split
        ? undefined
        : {
            ...(queue ? { prequeue: true } : {}),
            ...(pad && canPad ? { graphPadding: true } : {}),
            ...(canFlash && flash ? { flashComm1: true } : {}),
            ...(canFuse && fused ? { fusedMc2: fused } : {}),
          },
    [queue, canFlash, canFuse, s.split, flash, fused, pad, canPad],
  );
  const n = jobs?.length ?? (count === "" ? w.concurrency * 4 : Number(count));
  const [open, toggle] = useState(!trace);
  const block = replayBlocker(m, out, true);
  const startup = useStartupSource(!sizing && !s.split && !block ? plan : undefined);
  const { conditional, pool } = startup;
  const ready = trace || local ? undefined : replayReadiness(m, w, out, true);
  // ScoreCriteria (TTFT/TPOT, percentile, budget, and non-arrival/non-link QPS/reserve) re-score live without re-running the Worker.
  const { input: prompt, output: tokens, concurrency, qps, reserve, isolated } = w;
  const replayArrival = arrival === "size" ? "burst" : arrival;
  const { simQps, simReserve } = simulationRateDeps(
    {
      split: s.split,
      payloadGiBps: transfer.payloadGiBps,
      transferProfile: transfer.transferProfile,
      arrival: replayArrival,
      hasBenchTrace: !!trace,
    },
    { qps, reserve },
  );
  const input = useSimulationRequest({
    m,
    s,
    input: prompt,
    output: tokens,
    concurrency,
    isolated,
    simQps,
    simReserve,
    requests: trace || arrival === "trace" ? undefined : n,
    arrival: replayArrival,
    trace,
    jobs,
    transfer,
    execution,
    ...(s.split ? { sweep: true } : { kvSweep: true, conditional, pool }),
  });
  const sizingInput = useMemo<WorkerInput>(
    () => ({
      sizing: {
        configuration: { m, s, w },
        requests: n,
        maxLayouts: limit,
        ...(s.split ? transfer : { ...(execution ? { execution } : {}), varyConcurrency: vary }),
      },
    }),
    [m, s, w, n, limit, transfer, execution, vary],
  );
  const task = sizing ? sizingInput : input;
  const { start, stop, running, output, error, sizing: report } = useReplay(task);
  const validation =
    block ??
    (sizing ? replayBlocker(m, out) : startup.error) ??
    ready?.error ??
    (!trace && !local && (!Number.isSafeInteger(n) || n < 1 || n > 262144)
      ? "请求数应为 1 到 262144 的整数。"
      : sizing && n % w.concurrency !== 0
        ? "规模推算需要完整轮次，请求数须为总并发 " + w.concurrency + " 的整数倍。"
        : network.error);
  return (
    <>
      <section className="pf-panel pf-run" aria-label="回放设置">
        <div className="st-row pf-top">
          <h2>{trace ? "同批请求回放" : sizing ? "A3 规模推算" : "A3 算子回放"}</h2>
          <span>
            {s.split ? "P/D 分离 · 冷拉取" : s.instanceCount + " 副本 · 混部"} · 总并发{" "}
            {trace?.cap ?? w.concurrency}
          </span>
        </div>
        {block ? (
          <ReplayBlockedCard
            m={m}
            s={s}
            w={w}
            out={out}
            result={result}
            block={block}
            change={change}
            openEvidence={openEvidence}
          />
        ) : (
          <>
            {trace && (
              <p>
                使用实测的 {trace.n} 条请求{trace.hasStarts ? "和开始时间" : "，按无限速闭环提交"}
                {trace.cap !== null && trace.cap !== w.concurrency
                  ? `，临时按实测并发上限 ${trace.cap} 诊断回放（当前目标并发 ${w.concurrency} 保持不变）`
                  : ""}
                。
                {s.split && (
                  <button className="st-text" type="button" onClick={() => toggle(!open)}>
                    {open ? "收起传输设置" : "设置传输"}
                  </button>
                )}
              </p>
            )}
            {open && (
              <>
                {!trace && (
                  <div className="st-row pf-arrival">
                    <div className="mc-options">
                      <button type="button" aria-pressed={arrival === "burst"} onClick={() => mode("burst")}>
                        并发打满
                      </button>
                      <button
                        type="button"
                        aria-pressed={arrival === "target"}
                        onClick={() => mode("target")}
                      >
                        按 {w.qps} QPS 到达
                      </button>
                      <button type="button" aria-pressed={local} onClick={() => mode("trace")}>
                        本地轨迹{source && " · " + source.stats.requests + " 条"}
                      </button>
                      {set && (
                        <button type="button" aria-pressed={sizing} onClick={() => mode("size")}>
                          规模推算
                        </button>
                      )}
                    </div>
                    {!local && (
                      <label>
                        请求总数
                        <input
                          type="number"
                          min="1"
                          max="262144"
                          value={count}
                          placeholder={String(w.concurrency * 4)}
                          onChange={(e) => edit(e.target.value)}
                        />
                      </label>
                    )}
                  </div>
                )}
                {local && <TrafficSource />}
                {sizing && (
                  <>
                    <div className="pf-sizing-options">
                      <label>
                        每组最多
                        <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
                          {[16, 32, 64, 128, 256, 512, 1024].map((n) => (
                            <option key={n} value={n}>
                              {n} 档
                            </option>
                          ))}
                        </select>
                      </label>
                      {!s.split && (
                        <label>
                          <input type="checkbox" checked={vary} onChange={(e) => setVary(e.target.checked)} />
                          另算可调总并发
                        </label>
                      )}
                    </div>
                    <p>
                      在 {w.budget} 个节点内比较{s.split ? " P/D 实例配比" : "副本数"}，固定总并发{" "}
                      {w.concurrency}。按 {w.percentile} 时延与含预留的{" "}
                      {num(w.qps / (1 - w.reserve / 100), 4)} 达标 QPS 筛选，优先减少物理卡数。
                      {vary && !s.split && " 另按均分客户端扫描并发档，耗时较长。"}
                    </p>
                  </>
                )}
                {s.split && (
                  <>
                    <div className="pf-transfer-controls">
                      <TransferSource link={network} />
                    </div>
                    <TransferNote link={network} />
                    {network.mode === "rate" && (
                      <div className="pf-link">
                        <label>
                          跨池净带宽 · GiB/s
                          <input
                            type="number"
                            value={bandwidth}
                            placeholder={
                              trace || local
                                ? "按轨迹反推"
                                : overhead
                                  ? "按目标反推"
                                  : num(result.perPool?.transferRateGiB ?? 0, 4) + " · 反推"
                            }
                            min="0.0001"
                            step="any"
                            onChange={(e) => link(e.target.value)}
                          />
                        </label>
                        <label>
                          每请求固定开销 · ms
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={overhead}
                            placeholder="0"
                            onChange={(e) => delay(e.target.value)}
                          />
                        </label>
                        <p>
                          留空时，按 {w.qps} QPS 和 {w.reserve}% 预留反推跨池净带宽。同步对比一半与两倍带宽。
                        </p>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
            {startup.plan && <StartupSource source={startup} />}
            {execution && (
              <details className="pf-execution">
                <summary>
                  执行假设 <span>{describeExecution(execution)}</span>
                </summary>
                <div>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!execution.prequeue}
                      onChange={(e) => setQueue(e.target.checked)}
                    />
                    提前提交一批
                  </label>
                  {canPad && (
                    <label>
                      <input
                        type="checkbox"
                        checked={!!execution.graphPadding}
                        onChange={(e) => setPad(e.target.checked)}
                      />
                      按录图补齐
                    </label>
                  )}
                  {canFlash && (
                    <label>
                      <input
                        type="checkbox"
                        checked={!!execution.flashComm1}
                        onChange={(e) => setFlash(e.target.checked)}
                      />
                      FlashComm1
                    </label>
                  )}
                  {canFuse && (
                    <label>
                      融合 MC2
                      <select
                        value={execution.fusedMc2 ?? ""}
                        onChange={(e) =>
                          setFused(
                            e.target.value === "serial"
                              ? "serial"
                              : e.target.value === "overlap"
                                ? "overlap"
                                : undefined,
                          )
                        }
                      >
                        <option value="">按分离算子估计</option>
                        <option value="serial">通信和计算相加</option>
                        <option value="overlap">通信和计算完全重叠</option>
                      </select>
                    </label>
                  )}
                </div>
                <p>
                  仅影响本次回放。提前提交让下一批先进入执行队列，推迟接收客户端补入的新请求。
                  {canPad && "按录图补齐会调整投影和通信等算子形状，不增加有效 token。"}
                  {canFlash && "FlashComm1 按序列分片估算通信。"}
                  {canFuse && "融合 MC2 缺少匹配的设备采样，两种假设仅用于比较敏感性。"}
                </p>
              </details>
            )}
            {(ready?.note || (!trace && (!local || jobs) && n < w.concurrency)) && (
              <p>
                {n < w.concurrency ? "请求总数小于目标并发，本轮最多提交 " + n + " 条请求。" : ready?.note}
              </p>
            )}
            <div className="st-row pf-go">
              <span>
                <Timer />
                实验估计 · 尚未通过 3% 精度验证
              </span>
              <button
                type="button"
                className="mc-primary"
                disabled={(!!validation || (local && !jobs)) && !running}
                onClick={running ? stop : start}
              >
                {running ? (
                  <>
                    <Square />
                    {sizing ? "停止推算" : "停止回放"}
                  </>
                ) : (
                  <>
                    <Play />
                    {sizing
                      ? report
                        ? "重新推算"
                        : "开始推算"
                      : trace
                        ? "回放实测请求"
                        : output
                          ? "重新回放"
                          : "开始回放"}
                  </>
                )}
              </button>
            </div>
            {running && (
              <p role="status">
                {sizing ? "正在逐档回放并核对服务目标…" : "正在计算调度、KV 驻留和逐步耗时…"}
              </p>
            )}
            {(validation || error) && (
              <p role="alert" className="pf-alert">
                {validation ?? error}
              </p>
            )}
          </>
        )}
      </section>
      {report && set && (
        <SizingResults report={report} configuration={{ m, s, w }} change={change} set={set} link={link} />
      )}
      {output && (
        <>
          <LatencyHeader data={output} w={w} history={trace || local ? null : result.history} />
          <ReplayDetails output={output} w={w} s={s} change={change} />
        </>
      )}
      <div className="pf-note">
        {report?.info.warning ??
          output?.info.warning ??
          "使用公开的 A3 算子采样、表内插值和理论估算。仅用于比较假设，实际服务还有软件版本、路由与框架开销。"}
      </div>
    </>
  );
}
