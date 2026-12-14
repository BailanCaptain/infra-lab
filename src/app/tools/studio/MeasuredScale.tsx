import { useState } from "react";
import type { BenchmarkSeries } from "../../../sim/pareto/a3/benchmarks";
import { type MeasuredScale, measuredScale } from "../../../sim/pareto/a3/measuredScale";
import { duration, compactNumber as num } from "./perfFormat";
import type { Demand, Workload } from "./performance";

const label = { pass: "达标", miss: "未达标", unknown: "无法判定" };
const basis = {
  reported: "原文披露",
  contiguous: "假设连续排卡",
  "full-node": "按整机折算",
  unknown: "未知",
};
function interval(low: number, high: number) {
  const digits = high < 0.01 ? 7 : 4;
  return low === high ? num(low, digits) : num(low, digits) + " – " + num(high, digits);
}
function Layout({ name, value }: { name: string; value: MeasuredScale["nominal"] }) {
  if (!value) return null;
  return (
    <div>
      <span>{name}</span>
      <strong>
        {value.cards} 卡 <small> / {value.nodes} 节点</small>
      </strong>
      <span>
        {value.replicas} 副本 · 总并发 {value.totalConcurrency}
      </span>
      {!value.withinBudget && <em>超出节点上限</em>}
    </div>
  );
}
function Bounds({ value: x }: { value: MeasuredScale }) {
  const { goal: g, fixed } = x;
  return (
    <div className="pf-bounds">
      <p>
        {x.cards} 张 A3 物理卡（{basis[x.cardBasis]}） · 每副本并发 {x.concurrency} · {x.runs.length} 轮 ×{" "}
        {x.requests} 请求{x.equalArms && "（假设两版本等分）"}
      </p>
      <p>
        按服务目标核对 {g.percentile}，TTFT ≤ {duration(g.first)}，TPOT ≤ {duration(g.next)}。
        <b data-verdict={x.status}>
          {x.status === "pass" ? "各轮两项均达标" : x.status === "miss" ? "至少一轮未达标" : "分位证据不足"}
        </b>
      </p>
      <div className="pf-scale-grid">
        <div>
          <span>{x.exact ? "逐请求达标 QPS" : "单副本联合达标 QPS"}</span>
          <strong>{interval(x.lowQps, x.highQps)}</strong>
          <span>含预留需 {num(x.required, 5)} QPS</span>
        </div>
        <Layout name="仅按总吞吐" value={x.nominal} />
        <Layout name={x.exact ? "按逐请求达标数" : "按联合达标下界"} value={x.conservative} />
      </div>
      {g.concurrency !== undefined && (
        <p className="pf-fixed-check">
          固定总并发 {g.concurrency} 时，
          {fixed ? (
            <>
              {fixed.replicas} 副本{fixed.replicas > 1 ? "线性换算" : ""}约{" "}
              {interval(fixed.lowQps, fixed.highQps)} 达标 QPS，
              <b data-verdict={fixed.rate}>速率{label[fixed.rate]}</b>
              {!fixed.withinBudget && "。该布局超出节点上限"}。
            </>
          ) : (
            "无法均分成报告的并发档，暂无相同条件下的速率。"
          )}
        </p>
      )}
      {!x.conservative && (
        <p>
          {x.status === "miss"
            ? "保持每副本并发不变时，增加副本无法解决已观察到的时延超限。"
            : x.status === "unknown"
              ? "现有统计量不足以确认每轮时延，暂不推算满足两项约束的卡数。"
              : "联合达标率下界过低，无法给出有限的卡数。"}
        </p>
      )}
      <details>
        <summary>逐轮依据与换算条件</summary>
        <div className="mc-scroll">
          <table aria-label="单副本逐轮时延与达标请求">
            <thead>
              <tr>
                <th>轮次</th>
                <th>TTFT</th>
                <th>TPOT</th>
                <th>同时达标数</th>
                {x.exact && <th>仅看汇总时</th>}
                <th>总 QPS</th>
              </tr>
            </thead>
            <tbody>
              {x.runs.map((p, i) => (
                <tr key={p.repeat ?? p.line}>
                  <th>{p.repeat ?? i + 1}</th>
                  <td>{label[p.first.status]}</td>
                  <td>{label[p.next.status]}</td>
                  <td>
                    {interval(p.low, p.high)} / {x.requests}
                  </td>
                  {x.exact && <td>{interval(p.bounds.low, p.bounds.high)}</td>}
                  <td>{num(p.totalQps, 5)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {x.exact ? (
          <p>
            每轮逐条核对同一请求的两项时延，再除以该轮总时长。上方采用三轮中的最低速率。“仅看汇总时”展示隐藏逐请求数据后能推导的达标数范围。
          </p>
        ) : (
          <p>
            假设报告中各请求都成功并生成 {x.output} 个 token。按线性样本分位、非负时延
            {x.halfUnit > 0 ? "和报告舍入范围" : ""}
            约束各项达标数，再求两者交集的上下界。各轮分别换算，速率两端均取跨轮最小值。
          </p>
        )}
        <p>
          按每节点最多 {x.slots} 副本、{g.budget}{" "}
          个节点核对。多副本保持报告的单副本并发，假设均匀分流、无争用。规模随总并发变化，尚无多副本验证。
        </p>
      </details>
    </div>
  );
}

type Row = Demand["observed"][number];
const id = ({ value: x }: Row) => x.series + "/" + x.concurrency;
export function HistoricalScales({ entries, open }: { entries: Row[]; open?: () => void }) {
  const [key, set] = useState("");
  const item = entries.find((r) => id(r) === key) ?? entries[0];
  if (!item) return null;
  const { value: x, differences, unknown, url } = item;
  return (
    <section className="pf-panel pf-scales" aria-label="历史单副本换算">
      <div className="st-row pf-top">
        <h2>历史单副本换算</h2>
        {open ? (
          <button type="button" className="st-text" onClick={open}>
            查看相关记录
          </button>
        ) : null}
      </div>
      <p>同模型、同权重精度与输入输出长度。以下沿用报告配置，仅供核对。</p>
      {entries.length > 1 ? (
        <select aria-label="用于换算的实测配置" value={id(item)} onChange={(e) => set(e.currentTarget.value)}>
          {entries.map((r) => (
            <option key={id(r)} value={id(r)}>
              {r.value.variant} · 并发 {r.value.concurrency} · {r.value.source}
            </option>
          ))}
        </select>
      ) : (
        <strong>{x.variant}</strong>
      )}
      <Bounds value={x} />
      <details>
        <summary>
          与当前方案有 {differences.length} 项已知差异，{unknown.length} 项待确认
        </summary>
        {differences.map((d) => (
          <p key={d.field}>
            {d.field} · 当前 {d.current}，报告 {d.reported}
          </p>
        ))}
        <p>待确认 · {unknown.join("、")}</p>
        <a href={url} target="_blank" rel="noreferrer">
          查看原始报告 · {x.source}
        </a>
      </details>
    </section>
  );
}
export function ReportScale({
  series,
  clients,
  w,
}: {
  series: BenchmarkSeries;
  clients: number;
  w: Workload;
}) {
  const value = measuredScale(series, clients, w);
  return value ? (
    <details className="pf-report-scale">
      <summary>用报告负载换算副本数 · 服务目标 {w.percentile}</summary>
      <p>
        使用报告的 {value.inputKind === "approximate" ? "2033–2034" : value.input} → {value.output} token
        与当前服务的时延、速率、节点约束。仅适用于该次实测的部署条件。
      </p>
      <Bounds value={value} />
    </details>
  ) : null;
}
