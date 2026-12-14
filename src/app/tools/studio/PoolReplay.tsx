import { useMemo, useState } from "react";
import { assessScale } from "../../../sim/pareto/a3/serviceWindow";
import { liveMinimumGiBps, type ReplayOutput } from "./browserExperiment";
import { duration, compactNumber as number } from "./perfFormat";
import type { Workload } from "./performance";
import type { Plan } from "./plan";
import { scaleNote } from "./scaleNote";

type Sim = Extract<ReplayOutput, { mode: "pd" }>;
type Scenario = Sim["sensitivity"][number]["scenarios"][number];
const label = (r: Scenario) => r.P + "P + " + r.D + "D";
const gain = (v: number, base: number) => {
  const relative = 100 * (v / base - 1);
  return (relative >= 0.05 ? "+" : "") + (Math.abs(relative) < 0.05 ? "0" : number(relative, 1)) + "%";
};
const fraction = (n: number) => number(100 * n, 1) + "%";

export function PoolReplay({
  data,
  w,
  s,
  change,
}: {
  data: Sim;
  w: Workload;
  s: Plan;
  change: (p: Partial<Plan>) => void;
}) {
  const [ratio, set] = useState(1);
  const chosen = data.sensitivity.find((x) => x.ratio === ratio) ?? data.sensitivity[0]!;
  const curve = data.assumptions.curve;
  const rows = chosen.scenarios;
  const base = rows[0]!;
  const max = Math.max(...rows.map((x) => x.outputPerSecond));
  const comparison = useMemo(() => assessScale(data.sensitivity, w, data.info.arrival), [data, w]);
  const trial = comparison.groups.find((x) => x.ratio === chosen.ratio)!;
  const eligible = rows.filter((x) => x.nodes <= w.budget);
  const minimumGiBps = liveMinimumGiBps(data, w);
  const top = eligible.reduce((a, b) => (a.outputPerSecond > b.outputPerSecond ? a : b), base);
  const stat = w.percentile === "P95" ? "p95" : "p50";
  const fast = eligible.reduce((a, b) => (a.profile.ttftMs[stat] < b.profile.ttftMs[stat] ? a : b), base);
  const statName = w.percentile;
  const showRaw = trial.selected !== null && eligible.length > 1;
  return (
    <section className="pf-panel pf-pd-replay" aria-label="分池回放比较">
      <div className="st-row pf-top">
        <h3>加 Prefill 还是 Decode</h3>
        <span>
          {number(chosen.payloadGiBps, 4)} GiB/s · {curve ? "等效带宽" : "跨池净带宽"}
        </span>
      </div>
      {data.sensitivity.length > 1 && (
        <div className="st-row pf-network">
          <div className="mc-options">
            {data.sensitivity.map((x) => (
              <button type="button" key={x.ratio} onClick={() => set(x.ratio)} aria-pressed={chosen === x}>
                {x.ratio}× 带宽
              </button>
            ))}
          </div>
          <span>{curve ? "按倍速缩放整段交接时间" : "仅改变带宽"}，保持到达序列和并发</span>
        </div>
      )}
      <div className="pf-scale-note" role="status">
        <strong>{scaleNote(trial)}</strong>
        {comparison.agreement === "changes" && <span>不同带宽下的扩容方向有变化，先核实链路净带宽。</span>}
        {comparison.agreement === "same" && trial.choice && trial.choice !== "current" && (
          <span>三档带宽下优先验证的方向一致。</span>
        )}
      </div>
      <div className="pf-pd-options">
        {rows.map((row, i) => {
          const scored = trial.scenarios[i]!;
          const score = scored.score;
          return (
            <div key={label(row)}>
              <div className="st-row">
                <strong>{label(row)}</strong>
                <span data-warn={!scored.withinBudget}>
                  {row.nodes} 节点 · {row.cards} 卡{!scored.withinBudget ? " · 超预算" : ""}
                </span>
              </div>
              <div className="pf-magnitude">
                <b style={{ width: fraction(row.outputPerSecond / max) }} />
              </div>
              <div className="pf-raw-rate">
                <strong>{number(row.outputPerSecond, 1)}</strong> tok/s
                <b>{row === base ? "当前" : gain(row.outputPerSecond, base.outputPerSecond)}</b>
              </div>
              <dl>
                <div>
                  <dt>每卡 tok/s</dt>
                  <dd>{number(row.outputPerCard)}</dd>
                </div>
                <div>
                  <dt>{statName} TTFT</dt>
                  <dd data-warn={score.firstMs > w.first}>{duration(score.firstMs)}</dd>
                </div>
                <div>
                  <dt>{statName} TPOT</dt>
                  <dd data-warn={score.nextMs !== null && score.nextMs > w.next}>{duration(score.nextMs)}</dd>
                </div>
                <div>
                  <dt>QPS</dt>
                  <dd>{number(row.qps, 3)}</dd>
                </div>
                <div>
                  <dt>达标请求</dt>
                  <dd>
                    {number(score.pass)} / {number(score.total)}
                  </dd>
                </div>
                <div>
                  <dt>达标 QPS</dt>
                  <dd>
                    <strong>{number(score.goodQps, 3)}</strong>
                  </dd>
                </div>
              </dl>
              <div className="pf-busy">
                {(
                  [
                    ["P", row.pBusyFraction],
                    ["链路", row.linkBusyFraction],
                    ["D", row.dBusyFraction],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <span>{k}</span>
                    <i>
                      <b style={{ width: fraction(v) }} />
                    </i>
                    {fraction(v)}
                  </div>
                ))}
              </div>
              <span>等待 D 释放容量 {duration(row.dBlockedMs)}</span>
              {row !== base && (
                <button
                  className="st-text"
                  type="button"
                  onClick={() =>
                    change({ instanceCount: row.P, decode: { ...s.decode, instanceCount: row.D } })
                  }
                >
                  {scored.withinBudget ? "试算" : "超预算试算"} {label(row)}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {showRaw && (
        <p>
          节点上限内，
          {top.outputPerSecond / base.outputPerSecond > 1.0005 ? (
            <>
              <strong>{label(top)}</strong> 的输出最高，较当前{" "}
              {gain(top.outputPerSecond, base.outputPerSecond)}
            </>
          ) : (
            "新增实例对本轮输出没有明显增益"
          )}
          。
          {fast.profile.ttftMs[stat] / base.profile.ttftMs[stat] < 0.9995 ? (
            <>
              <strong>{label(fast)}</strong> 的 {statName} TTFT 最短，较当前{" "}
              {gain(fast.profile.ttftMs[stat], base.profile.ttftMs[stat])}。
            </>
          ) : (
            "新增实例未明显缩短本轮首字时延。"
          )}
        </p>
      )}
      <p>
        先检查节点上限和两项时延分位数。
        {comparison.fromArrival
          ? "TTFT 包含到达后等待客户端空位的时间，按达标请求数比较。"
          : "按达标请求速率比较，满足含预留目标后优先少用节点和卡。"}
        横条表示整个回放期间各池与链路的忙碌时间占比。
        {curve ? (
          <>
            {curve.label} 采样点命中 {curve.exact} 条，插值 {curve.interpolated} 条。平均交接{" "}
            {number(curve.totalMs / data.info.requests / chosen.ratio, 3)} ms。
          </>
        ) : data.assumedLink ? (
          "基准带宽按服务目标反推。"
        ) : (
          "基准带宽取自输入值。"
        )}
        {!data.assumedLink &&
          (minimumGiBps !== null
            ? `按当前目标需至少 ${number(minimumGiBps, 4)} GiB/s 连续有效带宽。`
            : "按当前目标，固定交接开销已占满传输预算。")}
        每条请求平均传输 {number(data.payloadBytes / 2 ** 20 / data.info.requests)} MiB，
        {data.logical ? "按逻辑 KV 估计" : "按当前块布局估计"}。模拟采用 Mooncake V1 冷拉取，Decode 发出首字。
      </p>
      {ratio !== 1 && (
        <p className="pf-alert">
          带宽切换只影响本节。其他图表均使用基准带宽 {number(data.assumptions.payloadGiBps, 4)} GiB/s。
        </p>
      )}
    </section>
  );
}
