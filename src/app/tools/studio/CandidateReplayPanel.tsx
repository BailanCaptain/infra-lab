import { type ReactNode, useMemo, useRef, useState } from "react";
import type { Job } from "../../../sim/pareto/a3/events";
import type { Configuration } from "./archive";
import {
  type CandidateReplay,
  type CandidateRun,
  canRescoreCandidateReplay,
  matchesCandidateReplayTask,
  physicalCandidateTaskKey,
  scoreCandidateReplay,
} from "./candidateReplay";
import { duration, fmt, compactNumber as num } from "./perfFormat";
import { quant } from "./plan";
import { formatSchedulerChanges, type SchedulerSearchMode, type SearchResult } from "./search";
import { useTraffic } from "./TrafficProvider";
import { TrafficSource } from "./TrafficSource";
import { TransferNote, TransferSource, useTransferSource } from "./TransferSource";
import { useReplay } from "./useReplay";
import "./candidateReplay.css";

type Props = Configuration & {
  rows: SearchResult["rows"];
  schedulerMode?: SchedulerSearchMode | undefined;
  pick: (index: number) => void;
  index: number;
  children?: ReactNode;
  initialReport?: CandidateReplay | undefined;
};

function tpotFooter(
  report: CandidateReplay,
  w: Configuration["w"],
  traceJobs: readonly { output: number }[] | undefined,
) {
  if (report.info.arrival !== "trace") {
    return w.output === 1
      ? "只生成首字，按 TTFT 判定，无 TPOT。达标 QPS 只计满足首字时延的请求。"
      : "达标 QPS 只计同时满足首字和逐字时延的请求。";
  }
  const matchingJobs = traceJobs && traceJobs.length === report.info.requests ? traceJobs : undefined;
  if (matchingJobs && matchingJobs.length > 0) {
    const hasSingle = matchingJobs.some((j) => j.output === 1);
    const hasMulti = matchingJobs.some((j) => j.output > 1);
    if (hasSingle && !hasMulti) return "只生成首字，按 TTFT 判定，无 TPOT。达标 QPS 只计满足首字时延的请求。";
    if (hasMulti && !hasSingle) return "达标 QPS 只计同时满足首字和逐字时延的请求。";
    return "轨迹同时含单 token 与多 token 请求：单 token 请求仅按首字时延判定（不计入 TPOT），多 token 请求需同时满足首字和逐字时延。";
  }
  const scores = [report.current, ...report.rows].flatMap((r) => r.values.map((v) => v.score));
  const out = report.info.traffic?.output;
  const allSingle = scores.length > 0 ? scores.every((s) => s.nextMs === null) : out?.mean === 1;
  if (allSingle || out?.mean === 1)
    return "只生成首字，按 TTFT 判定，无 TPOT。达标 QPS 只计满足首字时延的请求。";
  if (out && (out.p50 < 2 || out.mean < 2))
    return "轨迹同时含单 token 与多 token 请求：单 token 请求仅按首字时延判定（不计入 TPOT），多 token 请求需同时满足首字和逐字时延。";
  return "按轨迹实际输出长度判定：多 token 请求需同时满足首字和逐字时延，若有单 token 请求则仅核对首字时延。";
}

function resolveValidInitialSeed(
  props: Pick<Props, "m" | "s" | "w" | "rows" | "schedulerMode" | "initialReport">,
  sourceJobs: readonly Job[] | undefined,
): { arrival: "burst" | "target" | "trace"; rate: string } | null {
  const { m, s, w, rows, schedulerMode, initialReport } = props;
  if (!initialReport || !canRescoreCandidateReplay(initialReport, w)) return null;
  const claimedArrival = initialReport.info.arrival;
  if (claimedArrival === "trace" && (!sourceJobs || sourceJobs.length === 0)) return null;
  const hasPools = s.split || rows.some((r) => r.next.split);
  const claimedRate =
    hasPools &&
    !initialReport.info.inferred &&
    initialReport.info.curve === null &&
    initialReport.info.bands.length === 1
      ? String(initialReport.info.bands[0])
      : "";
  const claimedPayloadGiBps = hasPools && claimedRate ? Number(claimedRate) : undefined;
  const assumedLink = hasPools && claimedPayloadGiBps === undefined;
  const simQps = assumedLink || claimedArrival === "target" ? w.qps : undefined;
  const simReserve = assumedLink ? w.reserve : undefined;
  const claimedInput: CandidateRun = {
    configuration: {
      m,
      s,
      w: {
        input: w.input,
        output: w.output,
        concurrency: w.concurrency,
        isolated: w.isolated,
        ...(simQps !== undefined ? { qps: simQps } : {}),
        ...(simReserve !== undefined ? { reserve: simReserve } : {}),
      },
    },
    rows,
    ...(schedulerMode ? { schedulerMode } : {}),
    ...(claimedArrival === "trace"
      ? { jobs: sourceJobs! }
      : { arrival: claimedArrival, requests: initialReport.info.requests }),
    ...(claimedPayloadGiBps !== undefined ? { payloadGiBps: claimedPayloadGiBps } : {}),
  };
  return matchesCandidateReplayTask(initialReport, claimedInput)
    ? { arrival: claimedArrival, rate: claimedRate }
    : null;
}

export function CandidateReplayPanel({
  m,
  s,
  w,
  rows,
  schedulerMode,
  pick,
  index,
  children,
  initialReport,
}: Props) {
  const { source } = useTraffic();
  const [initialSeed] = useState(() =>
    resolveValidInitialSeed({ m, s, w, rows, schedulerMode, initialReport }, source?.jobs),
  );
  const [rate, changeRate] = useState(initialSeed?.rate ?? "");
  const [arrival, send] = useState<"burst" | "target" | "trace">(
    initialSeed ? initialSeed.arrival : source ? "trace" : "burst",
  );
  const jobs = arrival === "trace" ? source?.jobs : undefined;
  const [band, chooseBand] = useState(0);
  const [staticView, showStatic] = useState(false);
  const hasPools = s.split || rows.some((r) => r.next.split);
  const network = useTransferSource(hasPools, rate);
  const transfer = network.settings;
  const payloadGiBps = transfer?.payloadGiBps;
  const overheadMs = transfer?.overheadMs;
  const transferProfile = transfer?.transferProfile;
  const { input, output, concurrency, isolated, qps, reserve } = w;
  const assumedLink = hasPools && payloadGiBps === undefined && transferProfile === undefined;
  const simQps = assumedLink || arrival === "target" ? qps : undefined;
  const simReserve = assumedLink ? reserve : undefined;
  const enabled = s.cardId === "a3-die64g";
  const taskCacheRef = useRef<{ key: string; task: { candidates: CandidateRun } } | null>(null);
  const task = useMemo<{ candidates: CandidateRun }>(() => {
    const candidateRun: CandidateRun = {
      configuration: {
        m,
        s,
        w: {
          input,
          output,
          concurrency,
          isolated,
          ...(simQps !== undefined ? { qps: simQps } : {}),
          ...(simReserve !== undefined ? { reserve: simReserve } : {}),
        },
      },
      rows,
      ...(schedulerMode ? { schedulerMode } : {}),
      ...(arrival === "trace" ? { jobs: jobs ?? [] } : { arrival }),
      ...(payloadGiBps !== undefined ? { payloadGiBps } : {}),
      ...(overheadMs !== undefined ? { overheadMs } : {}),
      ...(transferProfile !== undefined ? { transferProfile } : {}),
    };
    const key = physicalCandidateTaskKey(candidateRun);
    if (taskCacheRef.current?.key === key) return taskCacheRef.current.task;
    const next = { candidates: candidateRun };
    taskCacheRef.current = { key, task: next };
    return next;
  }, [
    m,
    s,
    rows,
    schedulerMode,
    input,
    output,
    concurrency,
    isolated,
    simQps,
    simReserve,
    arrival,
    jobs,
    payloadGiBps,
    overheadMs,
    transferProfile,
  ]);
  const { start, stop, running, progress, candidates, error } = useReplay(task);
  const initialTaskRef = useRef(task);
  const boundInitial = useMemo(() => {
    if (!initialReport || initialTaskRef.current !== task) return undefined;
    const expectedInput: CandidateRun =
      task.candidates.jobs === undefined && task.candidates.requests === undefined
        ? { ...task.candidates, requests: initialReport.info.requests }
        : task.candidates;
    return matchesCandidateReplayTask(initialReport, expectedInput) ? initialReport : undefined;
  }, [initialReport, task]);
  const rawReport = candidates ?? boundInitial;
  const report = useMemo(
    () =>
      rawReport && canRescoreCandidateReplay(rawReport, w) ? scoreCandidateReplay(rawReport, w) : undefined,
    [rawReport, w],
  );
  if (!enabled) return <>{children}</>;
  const active = report && !staticView;
  const links = report?.info.bands ?? [];
  const slot = band < links.length ? band : 0;
  const disabled = !!network.error;
  const focus = report?.rows[index];
  const v = focus?.values[focus.mode === "pd" ? slot : 0];
  // A single schedule at the KV point estimate cannot certify the whole
  // capacity interval. Count such passes apart from KV-robust ones.
  const pending = (x: NonNullable<typeof focus>) => "kvStable" in x && x.kvStable === false;
  const passed = (report?.rows ?? []).filter((x) => x.values.length > 0 && x.values.every((r) => r.passes));
  const unverified = passed.filter(pending).length;
  return (
    <>
      <div className="st-trial-controls">
        <label>
          请求方式
          <select disabled={running} value={arrival} onChange={(e) => send(e.target.value as typeof arrival)}>
            <option value="burst">并发打满</option>
            <option value="trace">本地轨迹{source && " · " + source.stats.requests + " 条"}</option>
            <option value="target">按 {w.qps} QPS 到达</option>
          </select>
        </label>
        {hasPools && <TransferSource link={network} />}
        {hasPools && network.mode === "rate" && (
          <label>
            统一跨池净带宽 · GiB/s
            <input
              type="number"
              step="any"
              min="0"
              disabled={running}
              placeholder="自动对照两档"
              value={rate}
              onChange={(e) => {
                changeRate(e.target.value);
                chooseBand(0);
              }}
            />
          </label>
        )}
        <button
          type="button"
          className="mc-btn"
          disabled={!running && (disabled || (arrival === "trace" && !jobs))}
          onClick={() => {
            if (running) {
              stop();
              return;
            }
            showStatic(false);
            chooseBand(0);
            start();
          }}
        >
          {running ? "停止对照" : report ? "重新对照" : "同负载回放"}
        </button>
        {report && (
          <button type="button" className="st-text" onClick={() => showStatic(!staticView)}>
            {staticView ? "查看回放" : "查看静态容量"}
          </button>
        )}
      </div>
      {hasPools && <TransferNote link={network} />}
      {arrival === "trace" && <TrafficSource search />}
      {running && (
        <p role="status">
          回放相同的 {jobs?.length ?? w.concurrency * 4} 条请求 · {progress?.done ?? 0} / {rows.length + 1}
        </p>
      )}
      {(disabled || error) && <p role="alert">{network.error ?? error}</p>}
      {active && report ? (
        <section aria-label="候选同负载回放" className="st-trial-report">
          <p>
            {report.coverage} / {rows.length} 个候选完成回放 · {report.info.requests} 请求 · 总并发{" "}
            {w.concurrency} · {w.percentile} ·{" "}
            {report.info.required === null
              ? "从计划到达计时，仅检验本批请求"
              : `需 ${num(report.info.required, 4)} 达标 QPS`}
            。
          </p>
          {report.info.clockAssumptions.map((note) => (
            <p key={note} className="pf-assumption">
              {note}
            </p>
          ))}
          <div className="st-row">
            <strong>
              {links.length > 1 ? "两档均通过或混部通过" : "模拟通过"} {passed.length - unverified} 个
              {unverified > 0 && `，另有 ${unverified} 个仅点估通过、KV 区间待验证`}
              {report.conditional > 0 && `，另有 ${report.conditional} 个仅部分通过`}
            </strong>
            {links.length > 1 && (
              <label>
                共享带宽
                <select value={slot} onChange={(e) => chooseBand(Number(e.target.value))}>
                  {links.map((n, i) => (
                    <option key={n} value={i}>
                      {num(n, 5)} GiB/s · {i ? "2× 下限" : "理论下限"}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {report.info.curve && <p>分池统一采用 {report.info.curve}，逐请求计算交接耗时。</p>}
          {report.info.inferred && (
            <p>
              按最大平均传输量反推带宽下限，所有分池都用同一条共享链路，另测 2 倍带宽。固定交接开销设为 0。
            </p>
          )}
          <div className="mc-scroll">
            <table aria-label="候选逐请求性能对照">
              <thead>
                <tr>
                  <th>部署方案</th>
                  <th>物理卡</th>
                  <th>TTFT</th>
                  <th>TPOT</th>
                  <th>tok/s/卡</th>
                  <th>达标 QPS</th>
                  <th>判定</th>
                </tr>
              </thead>
              <tbody>
                {[report.current, ...report.rows].map((item) => {
                  const i = item.position,
                    value = item.values[item.mode === "mixed" ? 0 : slot];
                  return (
                    <tr key={i} data-changed={index === i}>
                      <td>
                        {i < 0 ? (
                          <strong>当前部署</strong>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="st-text"
                              aria-pressed={index === i}
                              onClick={() => pick(i)}
                            >
                              {item.label} · {quant[item.precision]}
                            </button>
                            {item.schedulerChanges.length > 0 && (
                              <small>{formatSchedulerChanges(item.schedulerChanges)}</small>
                            )}
                          </>
                        )}
                      </td>
                      {value && item.error === null ? (
                        <>
                          <td>{item.cards}</td>
                          <td>{duration(value.score.firstMs)}</td>
                          <td>{duration(value.score.nextMs)}</td>
                          <td>{num(value.outputPerCard)}</td>
                          <td>{fmt(value.score.goodQps)}</td>
                          <td>
                            {!item.withinBudget
                              ? "超预算"
                              : value.passes
                                ? pending(item)
                                  ? "点估通过 · KV 区间待验证"
                                  : "通过"
                                : !value.score.meetsLatency
                                  ? "时延超限"
                                  : report.info.required === null
                                    ? "部分超时"
                                    : "吞吐不足"}
                          </td>
                        </>
                      ) : (
                        <td colSpan={6}>{item.error}</td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {v && (
            <p>
              所选方案 · {v.score.pass} / {v.score.total} 请求达标。
              {v.margin && (
                <>
                  {" "}
                  等比例耗时余量 {fmt((v.margin.factor - 1) * 100)}%，受限于 {v.margin.binding}。
                </>
              )}
              {focus && pending(focus) && " 仅在 KV 点估容量下回放，估计区间内的调度尚待验证。"}
              {focus && "curve" in focus && focus.curve && (
                <>
                  传输命中 {focus.curve.exact} 条，插值 {focus.curve.interpolated} 条。
                </>
              )}
              {focus && "logical" in focus && focus.logical && " 仅按逻辑 KV 载荷计算。"}
              {focus &&
                focus.schedulerChanges.length > 0 &&
                ` ${formatSchedulerChanges(focus.schedulerChanges)}。`}
              {focus && focus.clockAssumptions.length > 0 && ` ${focus.clockAssumptions.join(" ")}`}
            </p>
          )}
          <p>
            {tpotFooter(report, w, source?.jobs)}
            模拟未校准，保持原搜索顺序。应用方案将同步总并发 {w.concurrency}。
          </p>
        </section>
      ) : (
        children
      )}
    </>
  );
}
