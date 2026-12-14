import { ArrowUpRight, ChevronRight } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import type { BenchmarkSeries, BenchmarkSource, Role } from "../../../sim/pareto/a3/benchmarks";
import { getCorpusOrEmpty } from "../../../sim/pareto/a3/corpus";
import {
  auditCurve,
  availableStatistics,
  type CurveStatistic,
  queryCurve,
  sample,
  trialGrid,
} from "../../../sim/pareto/a3/curve";
import type { PerformanceReference } from "../../../sim/pareto/a3/evidence";
import { publicModelName } from "../../../sim/pareto/a3/evidence";
import { repeatFloor } from "../../../sim/pareto/a3/forecast";
import forwardTraces from "../../../sim/pareto/a3/forwardCatalog.json";
import { DeviceSteps } from "./DeviceSteps";
import { LoadCurves } from "./LoadCurves";
import { ReportScale } from "./MeasuredScale";
import { ObservedPeers } from "./ObservedPeers";
import { duration, compactNumber as num } from "./perfFormat";
import type { Workload } from "./performance";
import type { AnalysisProps } from "./ReplayPanel";
import { SpeculativeComparison } from "./SpeculativeComparison";
import { SupplementalReports } from "./SupplementalReports";
import { useSimDataHydration } from "./useSimDataHydration";

const statLabel: Record<CurveStatistic, string> = {
  p50: "P50",
  p90: "P90",
  p95: "P95",
  p99: "P99",
  "p95/mean": "TTFT P95 · TPOT 均值",
  mean: "均值",
  "acs-first": "ACS 报告值",
  unreported: "未披露口径",
  "p50/mean": "TTFT 中位数 · TPOT 均值",
  "p50/unreported": "TTFT 中位数 · TPOT 口径未披露",
};
const shape = { fixed: "定长", approximate: "约", mean: "平均", short: "短输入", unreported: "输入未披露" };
const windowLabel = { full: "全程", steady: "稳态", unreported: "统计窗口未知" };
const cardLabels = {
  reported: "原文披露",
  contiguous: "连续映射推算",
  "full-node": "按整机折算",
  unknown: "未说明排卡",
};
const ForwardProfile = lazy(() => import("./ForwardTrace"));
const traceModels = new Set(forwardTraces.map((t) => t.model));
const outputLabel = (s: BenchmarkSeries) => s.output ?? (s.outputCap ? "最多 " + s.outputCap : "输出未披露");
const seriesName = (s: BenchmarkSeries) =>
  [
    s.platform,
    s.engine,
    s.quant,
    s.deployment.mixed ? "混部" : "P/D",
    s.input ?? shape[s.inputKind],
    "→",
    outputLabel(s),
    s.variant,
    s.revision?.slice(0, 7),
    "· " + s.id,
  ]
    .filter(Boolean)
    .join(" ");

function role(r: Role) {
  return [
    r.ranks + " ranks",
    r.instances && r.instances + " 实例",
    r.tp && "TP " + r.tp,
    r.dp && "DP " + r.dp,
    r.pp && "PP " + r.pp,
    r.ep && "EP " + r.ep,
    r.attentionDp && "Attention DP " + r.attentionDp,
    r.pcp && "PCP " + r.pcp,
    r.draft !== undefined ? "投机 " + r.draft + " 步" : undefined,
    r.graph,
    r.maxTokens && "调度 " + r.maxTokens,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Setup({
  s,
  source,
  match,
}: {
  s: BenchmarkSeries;
  source: BenchmarkSource;
  match: PerformanceReference | undefined;
}) {
  const d = s.deployment;
  const x = s.launch;
  const flags = x
    ? [
        x.maxLength && "最大长度 " + x.maxLength,
        x.maxSeqs && "最大序列 " + x.maxSeqs,
        x.maxTokens && "调度 " + x.maxTokens,
        x.graph,
        x.kv && "KV " + x.kv,
        x.eplb !== undefined ? (x.eplb ? "EPLB 开" : "EPLB 关") : undefined,
        x.redundant === undefined ? undefined : "冗余专家 " + x.redundant,
        x.utilization && "显存 " + num(x.utilization * 100) + "%",
        x.cann && "CANN " + x.cann,
      ].filter(Boolean)
    : [];
  return (
    <details className="pf-provenance">
      <summary>
        <ChevronRight />
        {match
          ? `配置差异 ${match.differences.length} 项 · 未核对 ${match.unknown.length} 项`
          : "查看公开环境与来源"}
      </summary>
      {match && (
        <>
          {!!match.differences.length && (
            <div className="mc-scroll">
              <table aria-label="当前方案与记录差异">
                <thead>
                  <tr>
                    <th>对照项</th>
                    <th>当前方案</th>
                    <th>实测记录</th>
                  </tr>
                </thead>
                <tbody>
                  {match.differences.map((x) => (
                    <tr key={x.field}>
                      <td>{x.field}</td>
                      <td>{x.current}</td>
                      <td>{x.reported}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p>未核对　{match.unknown.join("、")}</p>
        </>
      )}
      <p>
        {s.engine} {s.revision} {s.core && " · " + s.core} · {s.quant} · {s.platform} ·{" "}
        {s.cards !== null ? s.cards + " 张物理卡 · " : ""}
        {cardLabels[s.cardBasis]}
      </p>
      {d.mixed ? (
        <p>混部　{role(d.mixed)}</p>
      ) : (
        <>
          <p>Prefill　{role(d.prefill)}</p>
          <p>Decode　{role(d.decode)}</p>
        </>
      )}
      {flags.length > 0 && <p>{flags.join(" · ")}</p>}
      <p>
        来源摘要 SHA-256 <code>{source.sha256}</code>
      </p>
    </details>
  );
}

function Accuracy({ series, stat }: { series: BenchmarkSeries; stat: CurveStatistic }) {
  const audit = auditCurve(series, stat);
  if (!audit) return null;
  const rows = [
    ["TTFT", "ttftMs"],
    ["TPOT", "tpotMs"],
    ["输出吞吐", "outputTps"],
  ] as const;
  return (
    <details className="pf-provenance">
      <summary>
        <ChevronRight />
        逐档留出验证 · {audit.pass} / {audit.count} 档三项误差 ≤ 3%
      </summary>
      <p>
        {audit.rounds > 1 && (
          <>
            按每档 {audit.rounds} 轮各项中位数计算。要求每轮都达标时，通过 {audit.allRounds} / {audit.count}{" "}
            档。
          </>
        )}
        每次隐去一个内部并发档的全部指标，只用其余 {audit.count + 1}{" "}
        档作插值。此处衡量这条曲线的插值误差，不能证明其他长度、模型或集群也有相同精度。
      </p>
      <div className="mc-scroll">
        <table aria-label="逐档留出误差">
          <thead>
            <tr>
              <th>并发</th>
              {rows.map(([name]) => (
                <th key={name}>{name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {audit.tests.map((t) => (
              <tr key={t.concurrency}>
                <td>{t.concurrency}</td>
                {rows.map(([, k]) => (
                  <td key={k} data-warn={t.errors[k] > 3}>
                    {num(t.errors[k])}%
                  </td>
                ))}
              </tr>
            ))}
            {(
              [
                ["平均绝对百分比误差", audit.mean],
                ["最大绝对百分比误差", audit.worst],
              ] as const
            ).map(([name, r]) => (
              <tr key={name}>
                <td>{name}</td>
                {rows.map(([, k]) => (
                  <td key={k}>{num(r[k])}%</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

interface SweepProps {
  series: BenchmarkSeries;
  match: PerformanceReference | undefined;
  w: Workload;
  set: (v: Workload) => void;
}
function Sweep({ series: s, match, w, set }: SweepProps) {
  const options = availableStatistics(s);
  const [metric, pick] = useState<CurveStatistic>();
  const stat = metric ?? match?.statistic ?? s.statistic;
  const source = getCorpusOrEmpty().sources[s.source]!;
  const sorted = [...s.points].sort((a, b) => a.concurrency - b.concurrency);
  const aggregate = trialGrid(s);
  const unique = aggregate?.points ?? sorted.filter((p, i) => p.concurrency !== sorted[i - 1]?.concurrency);
  const [entered, edit] = useState<string>();
  const single = unique.length === 1 ? unique[0]!.concurrency : undefined;
  const value = entered ?? String(single ?? w.concurrency);
  const n = Number(value);
  const query = Number.isSafeInteger(n) && n > 0 && n <= 65536 ? queryCurve(s, n, stat) : null;
  const raw = query?.kind === "observed" ? query.observations : [];
  const grid = unique.map((p) => {
    const x = sample(p, stat, s.statistic);
    return { concurrency: p.concurrency, first: x.ttftMs, next: x.tpotMs, rate: x.outputTps };
  });
  const same = statLabel[stat] === w.percentile;
  const exact = raw.length > 0;
  const nearest = unique.reduce((p, v) =>
    Math.abs(v.concurrency - n) < Math.abs(p.concurrency - n) ? v : p,
  );
  const canApply =
    !!match &&
    s.inputKind === "fixed" &&
    s.input !== null &&
    s.output !== null &&
    s.prefix !== "primed" &&
    Number.isSafeInteger(n) &&
    n >= 1 &&
    n <= 65536;
  const interpolated = query?.kind === "interpolated" ? query : undefined;
  const duplicates = raw.length > 1 ? repeatFloor(raw) : null;
  return (
    <>
      <section className="pf-panel pf-sweep">
        <div className="st-row pf-top">
          <h2>
            {s.model}
            <a href={source.url} target="_blank" rel="noreferrer">
              原始记录 · {s.source} <ArrowUpRight />
            </a>
            {source.attachment && (
              <a href={source.attachment.url} target="_blank" rel="noreferrer">
                {source.attachment.url.endsWith(".csv")
                  ? "逐轮 CSV"
                  : source.attachment.url.endsWith(".tar.gz")
                    ? "压测归档"
                    : "原始 JSON"}{" "}
                <ArrowUpRight />
              </a>
            )}
          </h2>
          <div className="mc-options">
            {options.map((o) => (
              <button type="button" key={o} aria-pressed={o === stat} onClick={() => pick(o)}>
                {statLabel[o]}
              </button>
            ))}
          </div>
        </div>
        <p className="pf-conditions">
          {s.platform} · {s.quant} · {s.engine} · {shape[s.inputKind]} {s.input} → {outputLabel(s)} ·{" "}
          {windowLabel[s.window]} ·{" "}
          {s.cards === null ? "物理卡数未知" : s.cards + " 张物理卡 · " + cardLabels[s.cardBasis]}
        </p>
        <p>{s.notes}</p>
        {match && match.differences.length > 0 && (
          <p className="pf-mismatch">
            与当前方案不同　
            {match.differences
              .slice(0, 5)
              .map((x) => x.field)
              .join("、")}
            {match.differences.length > 5 ? " 等" : ""}
          </p>
        )}
        <Setup s={s} source={source} match={match} />
        {unique.length > 1 && (
          <LoadCurves
            key={stat}
            points={grid}
            perCard={s.cards}
            statistic={statLabel[stat]}
            selected={nearest.concurrency}
            choose={(cc) => edit(String(cc))}
            {...(same ? { first: w.first, next: w.next } : {})}
            note={[
              !exact && "距查询值最近的实测",
              sorted.length > unique.length &&
                (aggregate ? "每档取 " + aggregate.rounds + " 轮各项中位数" : "每档仅绘首条记录"),
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        )}
        <div className="pf-query">
          <div className="st-row">
            <label>
              查询并发
              <input type="number" min="1" max="65536" value={value} onChange={(e) => edit(e.target.value)} />
            </label>
            {n !== w.concurrency && (
              <button className="st-text" type="button" onClick={() => edit(String(w.concurrency))}>
                用目标并发 {w.concurrency}
              </button>
            )}
            {canApply && (
              <button
                className="st-text"
                type="button"
                onClick={() => set({ ...w, concurrency: n, input: s.input!, output: s.output! })}
              >
                带入长度与并发
              </button>
            )}
          </div>
          {!query ? (
            <p>请输入 1 至 65536 的整数。</p>
          ) : query.kind === "unavailable" ? (
            <p>
              {query.reason}。保留上游实测值，不外推。
              <button type="button" className="st-text" onClick={() => edit(String(nearest.concurrency))}>
                查看并发 {nearest.concurrency} 实测
              </button>
            </p>
          ) : null}
          {exact && (
            <p>
              {raw[0]?.clientLimit
                ? "客户端上限 " + raw[0].clientLimit + " · 最多同时在途 " + n
                : "并发 " + n}
              {raw[0]?.requestRate ? " · 目标 " + raw[0].requestRate + " req/s" : ""}
              {raw[0]?.actualConcurrency ? " · 实际在途 " + raw[0].actualConcurrency : ""}
              {" · "}原文实测 {raw.length} 条，{statLabel[stat]}
              {raw[0]?.speculation && raw[0].speculation.rounds > 1
                ? " · " + raw[0].speculation.rounds + " 轮均值，每轮 " + raw[0].requests + " 请求"
                : raw[0]?.requests
                  ? " · " + raw[0].requests + " 请求"
                  : ""}
              {raw[0]?.steadyRequests ? " · 稳态 " + raw[0].steadyRequests + " 请求" : ""}
            </p>
          )}
          {interpolated && (
            <p>
              并发 {n} · <b>同配置插值</b>，使用 {interpolated.anchors.length} 档实测。
              {interpolated.rounds > 1 && <>每档 {interpolated.rounds} 轮，各项取中位数。</>}
              {!interpolated.audit && "实测档位不足以做留出验证。"}
            </p>
          )}
          {(exact || interpolated) && (
            <div className="mc-scroll">
              <table aria-label="并发查询结果">
                <thead>
                  <tr>
                    <th>依据</th>
                    <th>TTFT</th>
                    <th>TPOT</th>
                    <th>输出 tok/s</th>
                    <th>每卡 tok/s</th>
                  </tr>
                </thead>
                <tbody>
                  {raw.map((r) => (
                    <tr key={r.line + "-" + r.repeat}>
                      <td>
                        {source.attachment?.url.endsWith(".csv") ? "CSV 行" : "原文"} {r.line}
                        {r.repeat !== undefined ? " · 第 " + r.repeat + " 次" : ""}
                        {r.attempt && r.attempt > 1 ? " · 第 " + r.attempt + " 次尝试" : ""}
                        {r.tailWarning && <span className="pf-alert"> · 尾延迟告警</span>}
                        {r.acceptedLength !== undefined && <> · 接受长度 {num(r.acceptedLength, 3)}</>}
                        {r.queueMeanMs !== undefined && <> · 平均排队 {duration(r.queueMeanMs)}</>}
                        {r.ttftP95Ms !== undefined && <> · TTFT P95 {duration(r.ttftP95Ms)}</>}
                      </td>
                      <td>{duration(r.ttftMs)}</td>
                      <td>{duration(r.tpotMs)}</td>
                      <td>{num(r.outputTps)}</td>
                      <td>{r.outputPerCard === null ? "—" : num(r.outputPerCard)}</td>
                    </tr>
                  ))}
                  {interpolated && (
                    <tr>
                      <td>插值</td>
                      <td>{duration(interpolated.estimate.ttftMs)}</td>
                      <td>{duration(interpolated.estimate.tpotMs)}</td>
                      <td>{num(interpolated.estimate.outputTps)}</td>
                      <td>{interpolated.outputPerCard === null ? "—" : num(interpolated.outputPerCard)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {raw.map(
            (r) =>
              r.outputReplicates && (
                <p key={r.line + "-" + r.repeat}>
                  各轮服务输出 {r.outputReplicates.map((x) => num(x)).join(" / ")} tok/s，原记录取
                  {r.outputSelection === "median" ? "中位数" : "首次结果"}。
                </p>
              ),
          )}
          {exact && stat === "mean" && <SpeculativeComparison series={s} concurrency={n} />}
          {exact && <ObservedPeers series={s} concurrency={n} stat={stat} label={statLabel[stat]} />}
          {exact && <ReportScale series={s} clients={n} w={w} />}
          {duplicates && (
            <p>
              覆盖这 {raw.length} 轮观测时，单值预测的最坏相对误差下限为 TTFT {num(duplicates.ttftMs)}%、TPOT{" "}
              {num(duplicates.tpotMs)}%、输出吞吐 {num(duplicates.outputTps)}%。
              {Math.max(duplicates.ttftMs, duplicates.tpotMs, duplicates.outputTps) > 3 + 1e-10 && (
                <b>无法同时覆盖每轮的 3% 误差要求。</b>
              )}
            </p>
          )}
          {interpolated?.stress && (
            <p>
              按这条曲线留出时的最大倍数偏差放宽，TTFT 约 {duration(interpolated.stress.low.ttftMs)} –{" "}
              {duration(interpolated.stress.high.ttftMs)}，TPOT 约 {duration(interpolated.stress.low.tpotMs)}{" "}
              – {duration(interpolated.stress.high.tpotMs)}，输出 {num(interpolated.stress.low.outputTps)} –{" "}
              {num(interpolated.stress.high.outputTps)} tok/s。区间只反映历史误差。
            </p>
          )}
        </div>
        <Accuracy series={s} stat={stat} />
      </section>
    </>
  );
}

export function ReferenceExplorer({ m, w, result, set }: AnalysisProps & { set: (v: Workload) => void }) {
  const corpusHydration = useSimDataHydration(["corpus"]);
  const live = getCorpusOrEmpty();
  const models = useMemo(
    () =>
      [
        ...new Set(
          [
            ...live.series,
            ...forwardTraces,
            ...(live.studies ?? []),
            ...(live.windows ?? []),
            ...(live.excluded ?? []),
          ].map((x) => x.model),
        ),
      ].sort(),
    [live],
  );
  const count = useMemo(() => live.series.reduce((n, s) => n + s.points.length, 0), [live]);
  const [model, filter] = useState("");
  const [pin, choose] = useState("");
  const related = result.references;
  const matches = related.filter((x) => !model || x.series.model === model);
  const list = model ? live.series.filter((x) => x.model === model) : matches.map((r) => r.series);
  const active = list.find((s) => s.id === pin) ?? list[0];
  const match = matches.find((x) => x.series === active);
  const available = result.studies.length + result.windows.length + result.excluded.length;
  const traceModel = model || publicModelName(m) || "";
  const withTrace = traceModels.has(traceModel);
  const empty = !model && !list.length && !available && !withTrace;
  return (
    <>
      <section className="pf-panel pf-library">
        <div className="st-row pf-top">
          <h2>公开实测</h2>
          <span>
            {corpusHydration.ready
              ? `${count} 个实测点 · ${live.series.length} 组配置 · ${forwardTraces.length} 份设备轨迹`
              : corpusHydration.error
                ? "公开实测加载失败"
                : "正在载入公开实测基线…"}
          </span>
        </div>
        {!corpusHydration.ready && corpusHydration.error && (
          <p role="alert" className="pf-alert">
            {corpusHydration.error.message}
            <button type="button" className="st-text" onClick={corpusHydration.retry}>
              重试载入公开实测
            </button>
          </p>
        )}
        <div className="pf-filters">
          <label>
            模型
            <select
              className="pf-select"
              value={model}
              onChange={(e) => {
                filter(e.target.value);
                choose("");
              }}
            >
              <option value="">当前模型及相关版本 · {m.name}</option>
              {models.map((id) => (
                <option value={id} key={id}>
                  {id}
                  {traceModels.has(id) ? " · 设备轨迹" : ""}
                </option>
              ))}
            </select>
          </label>
          {active && (
            <label>
              实验条件 · {list.length} 组
              <select className="pf-select" value={active.id} onChange={(e) => choose(e.target.value)}>
                {list.map((s) => (
                  <option key={s.id} value={s.id}>
                    {seriesName(s)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {withTrace && !list.length ? (
          <p>此模型有单 rank 的算子轨迹，暂无对应的服务压测曲线。选择阶段可查看各片段的实际耗时。</p>
        ) : empty ? (
          <p>{m.name} 缺少可核对的公开记录。可以在上方浏览其他模型的实验条件。</p>
        ) : model && !matches.length ? (
          <p className="pf-mismatch">正在浏览其他模型。记录与当前方案独立，不用于当前方案的时延推算。</p>
        ) : (
          <p>按检查点、硬件、负载、框架和统计口径对照。公开结果未核对全部部署条件，不能直接代表线上性能。</p>
        )}
      </section>
      {withTrace && (
        <Suspense fallback={<p>正在读取设备轨迹…</p>}>
          <ForwardProfile key={traceModel} model={traceModel} />
        </Suspense>
      )}
      {active && <DeviceSteps key={active.model} model={active.model} />}
      {active && <Sweep key={active.id} series={active} match={match} w={w} set={set} />}
      <SupplementalReports model={model} result={result} />
    </>
  );
}
