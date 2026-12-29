import { useState } from "react";
import { buildMeasurementContext, type Measurement, reconcile } from "@/sim/pareto/a3/aisBenchReconcile";
import type { AisBenchPerfReport, Stat } from "@/sim/pareto/a3/aisBenchTypes";
import { type ABComparisonSnapshot, type Pair, tokenGoodput } from "@/sim/pareto/a3/workbenchComparison";
import type { RuntimeLoad } from "@/sim/pareto/a3/workbenchSnapshots";
import { DISTRIBUTION_HEIGHT, distributionGeometry } from "@/viz2d/workbench/v2/distributionGeometry";
import { type EvidenceJump, MetricEvidence } from "./MetricEvidence";
import { tag } from "./RuntimeDetails";
import { TelemetrySplitStrip } from "./TelemetrySplitStrip";
import type { ReplaySource } from "./useRuntimeSweep";

const stats: Stat[] = ["Avg", "P50", "P90", "P95", "P99"];
const labels = ["改善", "基本持平", "退化"];
export const fmt = (x: number | null, d = 1) =>
  x === null ? "—" : x.toLocaleString("en-US", { maximumFractionDigits: d });
export const percent = (a: number | null, b: number | null) =>
  a === null || b === null || a === 0 ? null : (100 * (b - a)) / a;
const delta = (v: number | null) => (v === null ? "—" : `${(v > 0 ? "+" : "") + v.toFixed(1)}%`);
const metrics = [
  ["TTFT", "首词时延 · ms"],
  ["TPOT", "均耗 · ms/tok"],
  ["ITL", "相邻间隔 · ms"],
  ["E2EL", "端到端 · s"],
  ["InputTokens", "输入 · tok"],
  ["OutputTokens", "输出 · tok"],
  ["PrefillTokenThroughput", "预填 · tok/s"],
  ["OutputTokenThroughput", "生成 · tok/s"],
] as const;
function Totals({ a, b }: { a: ReplaySource; b: ReplaySource | null }) {
  const values = (s: ReplaySource) => {
    const t = s.report.totals;
    return [
      t.OutputTokenThroughput.scalar.value,
      t.RequestThroughput.scalar.value,
      t.Goodput.scalar.value,
      tokenGoodput(s),
      t.Preemptions.scalar.value,
      t.Truncation.scalar.value,
    ];
  };
  const l = values(a),
    r = b ? values(b) : null;
  const show = (i: number) => fmt(l[i]!, 2) + (r ? ` → ${fmt(r[i]!, 2)}` : "");
  return (
    <div className="wb5-totals">
      {["Output Throughput", "Request Throughput", "Request Goodput @ SLO", "抢占 / 截断"].map((label, i) => {
        const d = r ? percent(l[i]!, r[i]!) : null;
        return (
          <div key={label} data-better={i === 2 && d != null && d > 0}>
            <b>{label}</b>
            <strong>
              {show(i === 3 ? 4 : i)} <small>{i === 3 ? "次" : i === 0 ? "tok/s" : "req/s"}</small>
            </strong>
            {i === 3 ? (
              <span>截断 {show(5)} 次</span>
            ) : i === 2 ? (
              <span>Token Goodput {show(3)}</span>
            ) : r ? (
              <b data-worse={d !== null && d < 0}>{delta(d)}</b>
            ) : (
              <span>{i === 0 ? "输出词吞吐" : "每秒请求数 RPS"}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Tail({
  snap,
  expanded,
  expand,
  track,
}: {
  snap: ABComparisonSnapshot;
  expanded: boolean;
  expand: (v: boolean) => void;
  track: (p: Pair) => void;
}) {
  const { improved, unchanged, regressed, pairs } = snap;
  const parts = distributionGeometry(improved, unchanged, regressed.length);
  return (
    <div className="wb5-tail">
      <b>
        逐请求收益与长尾退化 · TTFT <small>（有效配对 {pairs.length} 条 · ±1% 或 1 ms 内持平）</small>
      </b>
      <div className="wb5-shares">
        {parts.map(({ count, width }, i) => (
          <span key={labels[i]}>
            <i />
            {labels[i]} {count} 条（{(width * 100).toFixed(1)}%）
          </span>
        ))}
        <button type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? "收起 ↑" : "查看退化 ↓"}
        </button>
      </div>
      <div
        className="wb5-distribution"
        data-testid="wb5-distribution"
        style={{ height: DISTRIBUTION_HEIGHT }}
        data-total={pairs.length}
      >
        {parts.map(({ width, count }, i) => (
          <i key={labels[i]} data-count={count} style={{ width: `${width * 100}%` }} />
        ))}
      </div>
      {expanded && (
        <div className="wb5-chips">
          {regressed.length
            ? regressed.map((p) => (
                <button
                  type="button"
                  key={p.sourceKey}
                  data-key={p.sourceKey}
                  title={`输入 ${p.a.inputTokens} tok · 查看 A/B 双轨`}
                  onClick={() => track(p)}
                >
                  {tag(p.a.id)} +{fmt(p.delta)}ms ↗
                </button>
              ))
            : "无退化请求"}
        </div>
      )}
    </div>
  );
}
function Metadata({ a, b, close }: { a: ReplaySource; b: ReplaySource | null; close: () => void }) {
  return (
    <section className="wb5-meta" aria-label="样本与统计口径">
      <button type="button" className="wb2-plain" onClick={close}>
        收起明细
      </button>
      {[a, ...(b ? [b] : [])].map((s, i) => {
        const r = s.report;
        return (
          <div key={s === a ? "a" : "b"}>
            <h3>
              {i ? "实验 B" : "当前基线"} · {r.tool.name} / {r.tool.version} · {r.tool.calculator}
            </h3>
            <p>
              样本 {r.requestCount} 条，ITL {r.itlIntervalCount} 个间隔 · {r.stage} · {r.window.kind} 窗口{" "}
              {fmt(r.window.durationMs)} ms
            </p>
            <p>
              边界 {r.boundary} · 分位 {r.quantile} · {r.window.inclusion}
            </p>
            <p>
              成功 {r.counts.success} · 达标 {r.counts.passed} · 排除 {r.counts.excluded} · seed{" "}
              {s.series.seed}
            </p>
            <div>
              {Object.entries(r.totals).map(([k, v]) => (
                <span key={k}>
                  {k}　
                  <b>
                    {fmt(v.scalar.value, 3)} {v.unit}
                  </b>
                </span>
              ))}
            </div>
            <p>Token Goodput @ SLO　{fmt(tokenGoodput(s), 2)} tok/s</p>
            <p>{r.warnings.join(" · ")}</p>
          </div>
        );
      })}
    </section>
  );
}
interface ReportProps {
  onJump: (jump: EvidenceJump) => void;
  a: ReplaySource;
  b: ReplaySource | null;
  snap: ABComparisonSnapshot | null;
  load: RuntimeLoad;
  track: (p: Pair) => void;
  expanded: boolean;
  expand: (v: boolean) => void;
  switchKind: (k: RuntimeLoad["kind"]) => void;
}
export function AnalysisReport({
  onJump,
  a,
  b,
  snap,
  load,
  track,
  expanded,
  expand,
  switchKind,
}: ReportProps) {
  const [meta, more] = useState(false);
  const tail = !!(
    snap &&
    b &&
    a.src.deployment.effectiveConfig.maxNumBatchedTokens !==
      b.src.deployment.effectiveConfig.maxNumBatchedTokens
  );
  const [breakdown, dist] = useState(false);
  const show = snap && (tail ? !breakdown : breakdown);
  const { slo } = load;
  return (
    <section className="wb5-report" data-testid="wb5-report">
      <h3>
        AISBench (default_perf) {b ? "压测对比表" : "全字段压测报告"}
        <button type="button" onClick={() => more(!meta)}>
          样本 {a.report.requestCount} · 窗口与工具 ↗
        </button>
      </h3>
      <div className="wb5-switch">
        <button type="button" aria-pressed={load.kind === "closed"} onClick={() => switchKind("closed")}>
          闭环并发 C={load.concurrency}
        </button>
        <button type="button" aria-pressed={load.kind === "open"} onClick={() => switchKind("open")}>
          开环 QPS={+load.qps.toFixed(3)}
        </button>
        <span>
          SLO　TTFT ≤ {fmt(slo.ttftMs)} ms · TPOT ≤ {fmt(slo.tpotMs)} ms
        </span>
      </div>
      <table className="wb5-table">
        <thead>
          <tr>
            <th>指标与物理段</th>
            {stats.map((k) => (
              <th key={k}>
                {k}
                {b && (k === "P95" || k === "P99") ? " (A→B)" : ""}
              </th>
            ))}
            <th>{b ? "Δ 变化" : "样本数"}</th>
          </tr>
        </thead>
        <tbody>
          {metrics.slice(0, b ? 4 : metrics.length).map(([key, label]) => {
            const row = a.report.sampleRows[key];
            const next = b?.report.sampleRows[key];
            const val = (r: AisBenchPerfReport["sampleRows"][typeof key], stat: Stat) => {
              const v = r.cells[stat].value;
              return v == null
                ? "—"
                : fmt(key === "E2EL" ? v / 1000 : v, key === "TTFT" ? 0 : key === "E2EL" ? 2 : 1);
            };
            const change = (stat: Stat) => percent(row.cells[stat].value, next?.cells[stat].value ?? null);
            const p95 = change("P95"),
              p99 = change("P99");
            return (
              <tr key={key}>
                <th>
                  {key.replace("TokenThroughput", " TPS")}
                  <small>{label}</small>
                </th>
                {stats.map((k) => (
                  <td
                    key={k}
                    data-stat={k}
                    data-metric={key}
                    data-a={row.cells[k].value}
                    data-b={next?.cells[k].value}
                    data-tail={!!next && k === "P99" && (p99 ?? 0) > 0}
                  >
                    <span className="wb5-values">
                      <span>
                        <MetricEvidence replay={a} metric={key} stat={k} onJump={onJump}>
                          {val(row, k)}
                        </MetricEvidence>
                      </span>
                      {next && b && (
                        <span>
                          →
                          <MetricEvidence replay={b} metric={key} stat={k} onJump={onJump}>
                            {val(next, k)}
                          </MetricEvidence>
                        </span>
                      )}
                    </span>
                  </td>
                ))}
                <td>
                  {next ? (
                    <>
                      <b data-worse={(p95 ?? 0) > 0}>{delta(p95)}</b>
                      {(p99 ?? 0) > 0 && <small data-worse="true">P99 {delta(p99)}</small>}
                    </>
                  ) : (
                    row.sampleCount
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {show ? <Tail {...{ snap, expanded, expand, track }} /> : <Totals a={a} b={b} />}
      <footer>
        <span>
          MeanConcurrency {fmt(a.report.totals.MeanConcurrency.scalar.value)}
          {b && ` → ${fmt(b.report.totals.MeanConcurrency.scalar.value)}`}
        </span>
        <span>
          Token Goodput @ SLO　{fmt(tokenGoodput(a), 2)}
          {b && ` → ${fmt(tokenGoodput(b), 2)}`} tok/s
        </span>
        {b ? (
          <button type="button" onClick={() => dist(!breakdown)}>
            {show ? "吞吐与抢占" : "逐请求分布"} ↗
          </button>
        ) : (
          <b>
            达标 {a.report.counts.passed} / {a.report.requestCount}
          </b>
        )}
      </footer>
      {meta && <Metadata a={a} b={b} close={() => more(false)} />}
    </section>
  );
}

export function MeasurementReport({
  run,
  measured,
  load,
}: {
  run: ReplaySource;
  measured: Measurement;
  load: RuntimeLoad;
}) {
  const { issues, rows } = reconcile(run.report, measured, buildMeasurementContext(run.src.deployment, load));
  return (
    <section className="wb5-report wb5-reconcile" data-testid="wb5-reconcile">
      <h3>
        真机实测 × 推演估算　<small>{measured.name}</small>
      </h3>
      <TelemetrySplitStrip meta={measured.telemetryMeta} boundary={measured.report.boundary} />
      {issues.length ? (
        <div role="alert">口径不兼容，暂停计算偏差。{issues.join(" · ")}</div>
      ) : (
        <p>百分比偏差 =（推演估算 − 真机实测）/ 真机实测。未采集或分母为零时留空。</p>
      )}
      <table className="wb5-table">
        <thead>
          <tr>
            <th>指标</th>
            <th>统计</th>
            <th>真机实测</th>
            <th>推演估算</th>
            <th>偏差</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.scope + r.metric + r.stat}>
              <th>{r.metric}</th>
              <td>{r.stat}</td>
              <td>{fmt(r.importedValue, 3)}</td>
              <td>{fmt(r.derivedValue, 3)}</td>
              <td data-testid="wb5-deviation">{delta(r.relativeDeltaPct)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {measured.report.tool.name} · {measured.report.tool.version} · {measured.report.stage} ·{" "}
        {measured.report.requestCount ?? "未声明"} 条请求
      </p>
      <p>{measured.report.warnings.join(" · ")}</p>
    </section>
  );
}
