import { useState } from "react";
import type { BenchmarkSeries } from "../../../sim/pareto/a3/benchmarks";
import { getCorpusOrEmpty } from "../../../sim/pareto/a3/corpus";
import type { CurveStatistic } from "../../../sim/pareto/a3/curve";
import { observedPeers } from "../../../sim/pareto/a3/observedPeers";
import { duration, compactNumber as num } from "./perfFormat";

const fields = [
  ["ttftMs", "TTFT"],
  ["tpotMs", "TPOT"],
  ["outputPerCard", "每卡 tok/s"],
] as const;
const pct = (x: number) => (x > 0 ? "+" : "") + num(x, 2) + "%";
export function ObservedPeers({
  series,
  concurrency,
  stat,
  label,
}: {
  series: BenchmarkSeries;
  concurrency: number;
  stat: CurveStatistic;
  label: string;
}) {
  const [id, choose] = useState("");
  const live = getCorpusOrEmpty();
  const result = observedPeers(live.series, series, concurrency, stat);
  if (!result) return null;
  const { base, alternatives } = result;
  const other = alternatives.find((x) => x.series === id) ?? alternatives[0]!;
  const hasRuns = base.rounds > 1 || other.rounds > 1;
  const source = live.sources[other.source];
  const change = other.deltaPct;
  const cost = change.outputPerCard;
  const slower = change.tpotMs;
  const gain = cost.low > 0 && slower.low > 0;
  const loss = cost.high < 0 && slower.high < 0;
  return (
    <details className="pf-peers">
      <summary>同负载实测对照 · {alternatives.length} 组可比配置</summary>
      <p>
        基准为 {base.variant}，{base.cards} 张物理卡 · 并发 {concurrency} · {label}。
        {base.combinedOnly ? "原文只披露两侧合计请求数。" : "每轮 " + base.requests + " 条请求。"}
        {result.unreportedQuantization && "量化精度未披露。"}
        {result.unreportedPrefix && "缓存策略未披露。"}
      </p>
      <label>
        对照配置
        <select className="pf-select" value={other.series} onChange={(e) => choose(e.target.value)}>
          {alternatives.map((x) => (
            <option key={x.series} value={x.series}>
              {x.variant}
            </option>
          ))}
        </select>
      </label>
      <div className="mc-scroll">
        <table aria-label="同负载实测差异">
          <thead>
            <tr>
              <th>指标</th>
              <th>基准</th>
              <th>对照</th>
              <th>变化</th>
              {hasRuns && <th>跨轮范围</th>}
            </tr>
          </thead>
          <tbody>
            {fields.map(([k, title]) => {
              const format = k === "outputPerCard" ? (x: number) => num(x, 2) : duration;
              const d = change[k];
              return (
                <tr key={k}>
                  <td>{title}</td>
                  <td>{format(base.values[k].middle)}</td>
                  <td>{format(other.values[k].middle)}</td>
                  <td>{pct(d.middle)}</td>
                  {hasRuns && (
                    <td>
                      {pct(d.low)} 至 {pct(d.high)}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {hasRuns && (
        <p>
          取基准 {base.rounds} 轮和对照 {other.rounds}{" "}
          轮各指标的中位数。范围取所有跨轮组合，未做置信区间估计。
        </p>
      )}
      <p>
        {gain && <strong>对照配置每卡吞吐更高，逐字时延也更长。</strong>}
        {loss && <strong>对照配置逐字时延更短，每卡吞吐也更低。</strong>}
        对比包含整套部署的差异，无法单独归因给某个参数。
        {other.source !== base.source && "两份报告的运行时间与启动设置不同，TP16 基线实际批次预算未知。"}
        {source ? (
          <a href={source.url} target="_blank" rel="noreferrer">
            {" "}
            对照原文 · {other.source}
          </a>
        ) : (
          <span> 对照原文 · {other.source}</span>
        )}
      </p>
    </details>
  );
}
