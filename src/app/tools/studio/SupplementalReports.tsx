import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { getCorpusOrEmpty } from "../../../sim/pareto/a3/corpus";
import { auditWindow, type TrafficWindow } from "../../../sim/pareto/a3/measurements";
import { compareArms, type Study } from "../../../sim/pareto/a3/studies";
import { duration, compactNumber as num } from "./perfFormat";
import type { Demand } from "./performance";

function Source({ id }: { id: string }) {
  const src = getCorpusOrEmpty().sources[id];
  if (!src) return <span>原始记录 · {id}</span>;
  return (
    <a href={src.url} target="_blank" rel="noreferrer">
      原始记录 · {id} <ArrowUpRight />
    </a>
  );
}

export function WindowReport({ w }: { w: TrafficWindow }) {
  const audit = auditWindow(w);
  return (
    <>
      <p>
        {num(w.requests)} 次请求 · {num(w.failed)} 次失败 · 平均输入 {num(w.inputMean)}，输出{" "}
        {num(w.outputMean)} · {num(w.durationSeconds, 3)} s
      </p>
      <div className="pf-wdetail">
        <strong>{num(w.outputTps)} 输出 tok/s</strong>
        <span>{num(w.qps)} QPS</span>
        <span>P95 TTFT {duration(w.p95Ms.ttft)}</span>
        <span>P95 TPOT {duration(w.p95Ms.tpot)}</span>
      </div>
      <p>
        按成功请求数与平均长度反算，输出 {num(audit.outputTps)} tok/s，平均在途 {num(audit.avgConcurrency)}{" "}
        条。{audit.issues.join("。")}
      </p>
    </>
  );
}

function SingleStudy({ study }: { study: Study }) {
  const [from, left] = useState(study.arms[0]!.id);
  const [to, right] = useState(study.arms.at(-1)!.id);
  const comparison = compareArms(study, from, to);
  const delta = (n: number | null) => (n === null ? "—" : (n > 0 ? "+" : "") + num(n, 1) + "%");
  const labels = {
    dp: "DP",
    tp: "TP",
    maxSeqs: "调度上限",
    utilization: "显存利用率",
    speculative: "投机解码",
  };
  return (
    <section className="pf-panel pf-study" aria-label="同机对照实验">
      <div className="st-row pf-top">
        <h2>
          同机对照实验 <Source id={study.source} />
        </h2>
        <span>独立对照 · 不纳入校准</span>
      </div>
      <p>
        {study.model} · {study.quant} · {study.platform} · {study.cards} 张物理卡 · {study.software} ·{" "}
        {study.input} → {study.output}
      </p>
      <div className="pf-filters">
        {(
          [
            ["基线", comparison.left, left],
            ["对比", comparison.right, right],
          ] as const
        ).map(([name, a, choose]) => (
          <label key={name}>
            {name}
            <select className="pf-select" value={a.id} onChange={(e) => choose(e.target.value)}>
              {study.arms.map((item) => (
                <option
                  key={item.id}
                  value={item.id}
                  disabled={a !== item && (from === item.id || to === item.id)}
                >
                  {item.label}
                </option>
              ))}
            </select>
            <small>
              TP {a.tp} · DP {a.dp} · 最大序列数 {a.maxSeqs} · {num(a.utilization * 100)}% · 表{" "}
              {a.tables.join(" / ")}
            </small>
          </label>
        ))}
      </div>
      <p>
        {comparison.changed.length
          ? "变化项　" + comparison.changed.map((k) => labels[k]).join("、")
          : "复测条件按原文核对"}
        。{study.notes}
      </p>
      {comparison.rows.length ? (
        <div className="mc-scroll">
          <table aria-label="同负载对照">
            <thead>
              <tr>
                <th>并发</th>
                <th>基线 tok/s/卡</th>
                <th>对比 tok/s/卡</th>
                <th>输出变化</th>
                <th>TTFT 变化</th>
                <th>TPOT 变化</th>
              </tr>
            </thead>
            <tbody>
              {comparison.rows.map((r) => (
                <tr key={r.concurrency}>
                  <td>{r.concurrency}</td>
                  <td>{num(r.before.outputPerCard)}</td>
                  <td>{num(r.after.outputPerCard)}</td>
                  <td>{delta(r.changePct.outputTps)}</td>
                  <td>{delta(r.changePct.ttftMs)}</td>
                  <td>{delta(r.changePct.tpotMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>两组没有相同的并发档位。</p>
      )}
    </section>
  );
}

export function SupplementalReports({ model, result }: { model: string; result: Demand }) {
  const live = getCorpusOrEmpty();
  const studies = model ? live.studies?.filter((x) => x.model === model) : result.studies.map((x) => x.study);
  const windows = model
    ? live.windows?.filter((x) => x.model === model)
    : result.windows.map((x) => x.report);
  const excluded = model
    ? live.excluded?.filter((x) => x.model === model)
    : result.excluded.map((x) => x.report);
  return (
    <>
      {studies?.map((s) => (
        <SingleStudy key={s.id} study={s} />
      ))}
      {windows?.map((r) => (
        <section key={r.id} className="pf-panel pf-window">
          <div className="st-row pf-top">
            <h2>
              压测窗口 <Source id={r.source} />
            </h2>
            <span>
              {r.model} · {r.platform}
            </span>
          </div>
          <p>
            {r.label} · 并发 {r.concurrency}
          </p>
          <WindowReport w={r.window} />
          <p className="pf-mismatch">{r.notes}</p>
        </section>
      ))}
      {excluded?.map((r) => (
        <section key={r.source + "/" + r.point.line} className="pf-panel">
          <div className="st-row pf-top">
            <h2>
              未采用的报告 <Source id={r.source} />
            </h2>
            <span>
              {r.model} · {r.platform}
            </span>
          </div>
          <p>
            并发 {r.point.concurrency} · 输出 {r.point.outputTps} tok/s · TTFT {duration(r.point.ttftMs)} ·
            TPOT {duration(r.point.tpotMs)}
          </p>
          <p className="pf-mismatch">{r.notes}</p>
        </section>
      ))}
    </>
  );
}
