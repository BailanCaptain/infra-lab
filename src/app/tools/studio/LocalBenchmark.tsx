import { Clipboard, FileUp, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  asDiagnosticBench,
  type BenchReport,
  DIAGNOSTIC_ONLY_REASON,
} from "../../../sim/pareto/a3/measurements";
import { copyTextToClipboard } from "../workbenchHandoff";
import type { Configuration } from "./archive";
import { benchmarkCommandForPlan, reconcileWithPlan } from "./measurementCore";
import { duration, compactNumber as num } from "./perfFormat";
import type { Workload } from "./performance";
import { type AnalysisProps, ReplayPanel } from "./ReplayPanel";
import { WindowReport } from "./SupplementalReports";
import { createStudioWorkerLease, type StudioWorkerLease } from "./studioWorkerClient";
import type { MeasurementImportOutput } from "./studioWorkerProtocol";

type ImportReply = MeasurementImportOutput | { readonly error: string };

type Check = ReturnType<typeof reconcileWithPlan>;
type Command = Awaited<ReturnType<typeof benchmarkCommandForPlan>>;

function CommandBox({ config, out }: { config: Configuration; out: AnalysisProps["out"] }) {
  const [answer, ready] = useState<{ config: Configuration; cmd?: Command; error?: string }>();
  const [copied, copy] = useState("");
  const state = answer?.config === config ? answer : undefined;
  useEffect(() => {
    let live = true;
    benchmarkCommandForPlan(config, out).then(
      (cmd) => {
        if (live) ready({ config, cmd });
      },
      (e) => {
        if (live) ready({ config, error: e.message });
      },
    );
    return () => {
      live = false;
    };
  }, [config, out]);
  const command = state?.cmd;
  return (
    <section className="pf-panel pf-command">
      <div className="st-row pf-top">
        <h3>生成压测命令</h3>
        {command && (
          <button
            className="st-text"
            type="button"
            onClick={async () =>
              copy((await copyTextToClipboard(command.command)) ? command.command : "error")
            }
          >
            <Clipboard />
            {copied === command.command ? "已复制" : copied === "error" ? "复制失败" : "复制命令"}
          </button>
        )}
      </div>
      {state?.error ? (
        <p className="pf-alert">{state.error}</p>
      ) : !command ? (
        <p>正在计算方案摘要…</p>
      ) : (
        <>
          <p>
            用于已启动的服务。先设置 <code>BASE_URL</code>、<code>MODEL_ID</code>、<code>TOKENIZER</code>
            ，再在压测机的 Bash 中执行。固定长度、忽略 EOS、并发打满，共 {num(command.requests)} 条请求。
          </p>
          <pre>{command.command}</pre>
          <p>
            命令将当前部署摘要与物理卡数写入结果。它们是核对标签，不能证明运行时环境与方案相同。部署摘要随模型、权重、版本和拓扑改变，调整负载不会改变摘要。
          </p>
        </>
      )}
    </section>
  );
}

export function ImportedBench({
  props,
  config,
  report,
  set,
  initialCheck: _initialCheck,
}: {
  props: AnalysisProps;
  config: Configuration;
  report: BenchReport;
  set: (w: Workload) => void;
  initialCheck?: Check;
}) {
  const { w } = config;
  const audit = useMemo(() => {
    try {
      return { check: reconcileWithPlan(config, report, props.out), error: undefined };
    } catch (e) {
      return { check: undefined, error: e instanceof Error ? e.message : "压测核对失败" };
    }
  }, [config, report, props.out]);
  const check = audit.check;
  const accuracyEligible = check?.accuracyEligible ?? false;
  const pureDiagnosticFlag =
    !!check && check.differences.length === 1 && check.differences[0] === DIAGNOSTIC_ONLY_REASON;
  const trace = useMemo(
    () => (accuracyEligible ? report : asDiagnosticBench(report)),
    [accuracyEligible, report],
  );
  const canApply =
    !!report.cap && report.cap <= 65536 && (!report.fixed || report.inputMean + report.outputMean <= 1048576);
  const different =
    report.cap !== w.concurrency ||
    (report.fixed && (report.inputMean !== w.input || report.outputMean !== w.output));
  return (
    <>
      <section className="pf-panel pf-measured">
        <div className="st-row pf-top">
          <h3>实测结果</h3>
          <span>
            {num(report.n)} 条 · {duration(report.durationMs)} · {num(report.qps, 3)} QPS
          </span>
        </div>
        <p>
          {report.fixed ? "定长" : "平均"} {num(report.inputMean)} → {num(report.outputMean)} · 并发上限{" "}
          {report.cap ?? "未知"} · 平均在途 {num(report.avgConcurrency)}
          {report.peakConcurrency !== null ? ` · 峰值在途 ${num(report.peakConcurrency)}` : ""} ·{" "}
          {report.closedLoop ? "无限速闭环" : "按原始记录到达"}
        </p>
        <div className="pf-wdetail">
          <strong>{num(report.outputTps)} 输出 tok/s</strong>
          <span>
            {check?.outputPerCard == null
              ? check?.tag === "match" && check.cardStatus === "match"
                ? pureDiagnosticFlag
                  ? "诊断模式，暂不换算每卡"
                  : "负载未对齐，暂不换算每卡"
                : "未确认物理卡分母"
              : num(check.outputPerCard) + " tok/s/物理卡"}
          </span>
          {check && (
            <span>
              时延达标 {check.good.pass} / {report.n} · {num(check.good.qps, 3)} QPS
            </span>
          )}
        </div>
        <div className="mc-scroll">
          <table aria-label="本地实测时延">
            <thead>
              <tr>
                <th>时延</th>
                <th>均值</th>
                <th>P50</th>
                <th>P95</th>
                <th>P99</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["TTFT", report.ttftMs],
                  ["TPOT", report.tpotMs],
                ] as const
              ).map(([name, v]) => (
                <tr key={name}>
                  <td>{name}</td>
                  {(["mean", "p50", "p95", "p99"] as const).map((k) => (
                    <td key={k}>{duration(v?.[k])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {report.tpotCount < report.n && <p>只有生成超过一个 token 的 {report.tpotCount} 条请求计入 TPOT。</p>}
        {audit.error && <p role="alert">{audit.error}</p>}
        {check && (
          <>
            {check.differences.length ? (
              <p className="pf-mismatch">需要核对　{check.differences.join("、")}</p>
            ) : (
              <p>部署标签、卡数和压测条件与工作台一致。标签按计划生成，请自行核对服务器实际启动参数。</p>
            )}
            {check.tier === "rejected" && (
              <p className="pf-mismatch">部署摘要与当前方案冲突，已拒绝同环境对照与轨迹回放。</p>
            )}
            {check.tier === "diagnostic" && (
              <p className="pf-mismatch">
                {check.cardStatus === "conflict"
                  ? `诊断模式：物理卡数与当前方案冲突（记录 ${check.reportedCards} 张，当前方案 ${check.planCards} 张）。${check.canReplay ? "仅保留请求时间线回放供瓶颈诊断，" : ""}不按当前方案卡数换算实测每卡吞吐，不计入同环境预测精度，也不用于自动校准当前部署。`
                  : check.tag === "absent" || check.cardStatus === "absent"
                    ? `诊断模式：缺少完整的部署摘要或物理卡标签，无法确认实测运行环境。${check.canReplay ? "仅保留请求时间线回放供诊断参考，" : ""}不按当前方案卡数换算实测每卡吞吐，不计入同环境预测精度，也不用于自动校准当前部署。`
                    : pureDiagnosticFlag
                      ? `诊断模式：当前记录已限定为诊断用途。${check.canReplay ? "仅保留请求时间线回放供瓶颈诊断，" : ""}不按当前方案卡数换算实测每卡吞吐，不计入同环境预测精度，也不用于自动校准当前部署。`
                      : `诊断模式：压测负载与当前服务目标尚未对齐。${check.canReplay ? "仅保留请求时间线回放供瓶颈诊断，" : ""}不换算实测每卡吞吐，不计入同环境预测精度，也不用于自动校准当前部署。`}
              </p>
            )}
            {canApply && different && (
              <button
                className="st-text"
                type="button"
                onClick={() =>
                  set({
                    ...w,
                    concurrency: report.cap!,
                    ...(report.fixed ? { input: report.inputMean, output: report.outputMean } : {}),
                  })
                }
              >
                带入{report.fixed ? "长度与" : ""}并发上限
              </button>
            )}
            {!check.canReplay && (
              <p>轨迹回放需要一致的部署标签或无标签、明确的并发上限，以及开始时间或无限速闭环记录。</p>
            )}
          </>
        )}
      </section>
      {check?.canReplay && <ReplayPanel {...props} trace={trace} />}
    </>
  );
}

export function LocalBenchmark({
  set,
  ...props
}: Omit<AnalysisProps, "result"> & { result: AnalysisProps["result"] | null; set: (w: Workload) => void }) {
  const { m, s, w, result } = props;
  const config = useMemo(() => ({ m, s, w }), [m, s, w]);
  const leaseRef = useRef<StudioWorkerLease | null>(null);
  const [data, read] = useState<ImportReply>();
  const [loading, wait] = useState(false);
  useEffect(
    () => () => {
      leaseRef.current?.dispose();
      leaseRef.current = null;
    },
    [],
  );
  function clear() {
    leaseRef.current?.cancelActive();
    wait(false);
    read(undefined);
  }
  function load(file: File) {
    clear();
    wait(true);
    if (!leaseRef.current) leaseRef.current = createStudioWorkerLease();
    const lease = leaseRef.current;
    lease.dispatch("measurement", file, {
      errorFallback: "压测文件读取失败。请核对文件和浏览器支持。",
      messageErrorFallback: "压测文件读取失败。请核对文件和浏览器支持。",
      startupFallback: "浏览器未能启动本地解析线程。",
      onResult: (outcome) => {
        wait(false);
        read(outcome.ok ? outcome.result : { error: outcome.error });
      },
    });
  }
  return (
    <>
      <section className="pf-panel">
        <div className="st-row pf-top">
          <h2>本地压测</h2>
          {(loading || data) && (
            <button className="st-text" type="button" onClick={clear}>
              <X />
              {loading ? "取消" : "清除结果"}
            </button>
          )}
        </div>
        <label
          className="pf-upload"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) load(f);
          }}
        >
          <FileUp />
          <span>
            <strong>{loading ? "正在校验压测文件…" : "选择或拖入单轮压测结果"}</strong>
            <small>vLLM bench serve 详细 JSON 或 OmniInfer 日志 · 最大 64 MiB</small>
          </span>
          <input
            aria-label="导入压测文件"
            type="file"
            accept=".json,.log,.txt"
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (f) load(f);
            }}
          />
        </label>
        <p>
          在当前浏览器内解析。页面只接收数字统计与方案标签，离开此页会清除结果。公开实测和无卡回放都可以独立使用。
        </p>
        {data && "error" in data && (
          <p className="pf-alert" role="alert">
            {data.error}
          </p>
        )}
      </section>
      {data && "window" in data && (
        <section className="pf-panel pf-window">
          <h3>OmniInfer 统计窗口</h3>
          <WindowReport w={data.window} />
          <p className="pf-mismatch">只有汇总窗口，无法核对整套服务卡数或逐请求回放。</p>
        </section>
      )}
      {result && data && "report" in data && (
        <ImportedBench props={{ ...props, result }} config={config} set={set} report={data.report} />
      )}
      {result && <CommandBox config={config} out={props.out} />}
    </>
  );
}
