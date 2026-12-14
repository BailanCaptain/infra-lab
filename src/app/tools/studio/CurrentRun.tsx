import { ArrowUpRight, BookOpenText, ChartSpline, ChevronRight, Play, Square } from "lucide-react";
import { useMemo } from "react";
import { modelEvidence } from "../../../sim/pareto/a3/evidence";
import { liveMinimumGiBps, simulationRateDeps } from "./browserExperiment";
import { ConcurrencyResults } from "./ConcurrencyResults";
import { scanWaves } from "./concurrencyScan";
import { compactNumber } from "./perfFormat";
import { defaultLoad, replayReadiness } from "./performance";
import { firstClockDiagnosis } from "./ReplayBlockedCard";
import { type AnalysisProps, LatencyHeader, ReplayDetails } from "./ReplayPanel";
import { useReplay, useSimulationRequest } from "./useReplay";

type Props = AnalysisProps & {
  set: (w: AnalysisProps["w"]) => void;
  open: (v: "size" | "replay" | "evidence") => void;
};

/** One explicit, fixed-length, closed-loop trial. The full replay panel
 * owns all custom traces, startup logs and execution overrides. */
export function CurrentRun({ m, s, w, out, result, change, open, set }: Props) {
  const { input, output: tokens, concurrency, qps, reserve, isolated } = w;
  const ready = replayReadiness(m, w, out);
  const { simQps, simReserve } = simulationRateDeps({ split: s.split, arrival: "burst" }, { qps, reserve });
  const request = useSimulationRequest({
    m,
    s,
    input,
    output: tokens,
    concurrency,
    isolated,
    simQps,
    simReserve,
    arrival: "burst",
    requests: concurrency * scanWaves,
    ...(s.split ? { sweep: true } : { kvSweep: true }),
  });
  const { start, stop, running, output, error } = useReplay(request);
  const scanInput = useMemo(
    () => ({
      scan: {
        m,
        s,
        w: {
          ...defaultLoad,
          input,
          output: tokens,
          concurrency,
          isolated,
          ...(simQps !== undefined ? { qps: simQps } : {}),
          ...(simReserve !== undefined ? { reserve: simReserve } : {}),
        },
      },
    }),
    [m, s, input, tokens, concurrency, isolated, simQps, simReserve],
  );
  const scanner = useReplay(scanInput);
  const activity = scanner.scan
    ? `${scanner.scan.levels.length} 档，共 ${scanner.scan.levels.reduce((n, p) => n + p.profile.timings.length / 2, 0).toLocaleString("en-US")} 条请求`
    : scanner.running
      ? "固定长度，分档运行"
      : `固定长度，共 ${concurrency * scanWaves} 条请求`;
  const rawDiagnosis = ready.error ? firstClockDiagnosis(out) : null;
  const diagnosis = rawDiagnosis?.summary === ready.error ? rawDiagnosis : null;
  const proof = ready.error ? modelEvidence(m) : null;
  const hasEvidence =
    Boolean(ready.error) &&
    (Boolean(proof?.available) ||
      result.references.length > 0 ||
      result.studies.length > 0 ||
      result.windows.length > 0 ||
      result.excluded.length > 0);
  const evidenceLabel =
    proof && proof.a3.points === 0 && proof.a3.related > 0 ? "查看同系列公开实测" : "查看本模型公开实测";
  const heading = ready.error ? "A3 算子模拟暂不可用" : ready.queue ? "请求需要排队" : "A3 算子模拟 · 实验值";
  return (
    <section className="pf-probe" aria-label="当前方案模拟">
      <div className="st-row">
        <div>
          <strong>{heading}</strong>
          <span>
            {diagnosis?.headline ?? ready.error ?? `${ready.note ?? activity} · 未通过 3% 精度验证`}
          </span>
        </div>
        {!ready.error && (
          <>
            <button type="button" className="st-text" onClick={() => open("size")}>
              按目标推算规模 <ArrowUpRight />
            </button>
            <button
              type="button"
              className="pf-scan-button"
              onClick={() => {
                if (scanner.running || scanner.scan) scanner.stop();
                else {
                  stop();
                  scanner.start();
                }
              }}
            >
              {scanner.running ? (
                <>
                  <Square />
                  停止扫描
                </>
              ) : scanner.scan ? (
                "收起并发扫描"
              ) : (
                <>
                  <ChartSpline />
                  扫描并发
                </>
              )}
            </button>
            <button
              type="button"
              className="mc-primary"
              onClick={
                running || output
                  ? stop
                  : () => {
                      scanner.stop();
                      start();
                    }
              }
            >
              {running ? (
                <>
                  <Square />
                  停止模拟
                </>
              ) : output ? (
                "收起模拟结果"
              ) : (
                <>
                  <Play />
                  模拟当前方案
                </>
              )}
            </button>
          </>
        )}
      </div>
      {scanner.running && (
        <p role="status">
          正在扫描总并发{scanner.progress ? ` · ${scanner.progress.done} / ${scanner.progress.total}` : "…"}
        </p>
      )}
      {scanner.error && (
        <p className="pf-alert" role="alert">
          {scanner.error}
        </p>
      )}
      {scanner.scan && <ConcurrencyResults data={scanner.scan} w={w} set={set} />}
      {running && <p role="status">正在模拟 {concurrency * scanWaves} 条请求的调度、排队与执行…</p>}
      {error && (
        <p className="pf-alert" role="alert">
          {error}
        </p>
      )}
      {output && (
        <>
          <LatencyHeader
            data={output}
            w={w}
            peer={result.peer}
            differences={result.differences}
            history={result.history}
          />
          <p>
            {output.mode === "pd" &&
              output.assumedLink &&
              (() => {
                const minLink = liveMinimumGiBps(output, w);
                return minLink !== null ? (
                  <>链路按目标所需的最低净带宽 {compactNumber(minLink, 3)} GiB/s 试算，未测量网络。</>
                ) : null;
              })()}
            {output.info.warning}
          </p>
          <details className="pf-inspect-run">
            <summary>
              <ChevronRight />
              {s.split ? "查看分池扩容、链路与请求时序" : "查看副本、KV 容量、请求时序与算子耗时"}
            </summary>
            <ReplayDetails output={output} w={w} s={s} change={change} />
          </details>
        </>
      )}
      {(ready.error || output || error || scanner.scan || scanner.error) && (
        <div className="pf-probe-links">
          <button type="button" className="st-text" onClick={() => open("replay")}>
            {ready.error ? "查看原因与可回放标尺" : "进入回放"} <ArrowUpRight />
          </button>
          {hasEvidence && (
            <button type="button" className="st-text" onClick={() => open("evidence")}>
              <BookOpenText />
              {evidenceLabel} <ArrowUpRight />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
