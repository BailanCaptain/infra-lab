import { useMemo, useState } from "react";
import { assessCapacity, type CapacitySweep } from "../../../sim/pareto/a3/capacitySweep";
import type { Arrival } from "../../../sim/pareto/a3/serviceWindow";
import { duration, compactNumber as num } from "./perfFormat";
import type { Workload } from "./performance";
import type { Plan } from "./plan";

const range = ({ low, high }: { low: number; high: number }) =>
  low === high ? num(low) : num(low) + "–" + num(high);
type Scenario = ReturnType<typeof assessCapacity>["scenarios"][number];
function note(t: Scenario, open: boolean) {
  switch (t.action) {
    case "keep":
      return open ? "当前副本已处理这批到达请求，余量仍需加压验证。" : "当前副本已达到本轮时延和速率目标。";
    case "expand":
      return open ? "增加一个副本后，这批请求可全部满足时延要求。" : "增加一个副本后，模拟时延和速率均达标。";
    case "over-budget":
      return "当前部署已超过节点上限。";
    case "no-room":
      return t.more ? "增加一个副本会超过节点上限。" : "当前方案已达到副本上限。";
    case "both-miss":
      return "再加一个副本仍有目标未满足。";
  }
}

export function CapacityReplay({
  capacity: c,
  conditional,
  w,
  arrival,
  change,
}: {
  capacity: CapacitySweep;
  conditional: boolean;
  w: Workload;
  arrival: Arrival;
  change: (p: Partial<Plan>) => void;
}) {
  const [selected, pick] = useState(c.point);
  const result = useMemo(() => assessCapacity(c, w, arrival), [c, w, arrival]);
  const { scenarios } = result;
  const trial =
    scenarios.find((t) => t.blocks === selected) ??
    scenarios.find((t) => t.blocks === c.point) ??
    scenarios[0]!;
  const rows = trial.more ? [trial.main, trial.more] : [trial.main];
  const peak = Math.max(...rows.map((r) => r.score.goodQps));
  const visible = scenarios.length > 1;
  const count = c.high - c.low + 1;
  const label = result.required === null ? "全部请求达标" : "含预留 " + num(result.required, 3) + " QPS";
  // A recommendation needs the whole interval, a full boot and exact DP
  // capacities. Otherwise say why, and describe only the chosen capacity.
  const settled = result.stable && result.decision !== null;
  const reasons = (
    [
      [result.changes, "副本选择随 KV 容量变化。"],
      [!result.complete, "仅覆盖部分容量，尚无法确认完整区间。"],
      [c.startupRisk, "容量下界无法容纳满长请求。"],
      [c.conditional, "仅在成功启动的假设下成立。"],
      [c.assumedDp, "部分 DP 容量来自推断。"],
    ] as const
  ).flatMap(([on, text]) => (on ? [text] : []));
  const budget = (r: Scenario["main"]) =>
    !r.withinBudget
      ? "超节点上限"
      : r.fits
        ? "模拟通过"
        : !r.score.meetsLatency
          ? "时延超限"
          : result.required === null
            ? "部分超限"
            : "速率不足";
  return (
    <section aria-label="混部副本对照" className="pf-panel pf-kv">
      <div className="st-row pf-top">
        <h3>副本对照</h3>
        <span>
          {c.basis === "plan" ? "" : "启动日志 · "}
          {c.perDp ? (
            c.perDp.map((n, i) => "DP" + i + " " + num(n) + " 块").join(" · ")
          ) : (
            <>单 DP 可用 {range(c)} 个 KV 块</>
          )}
        </span>
      </div>
      {c.basis !== "plan" && (
        <p>
          {c.perDp
            ? "按各 DP 的实际容量分别调度。"
            : c.observedDp !== undefined
              ? "仅观测到 DP" + c.observedDp + "，其余 DP 假设容量相同。"
              : "按相同的单 DP 容量调度。"}
          额外副本沿用同一容量假设。此处不改变主预测。
        </p>
      )}
      {conditional && <p>假设该方案已启动。结果仅用于分析容量变化，不作为扩容建议。</p>}
      {visible && (
        <div className="pf-kv-picker">
          <label>
            查看容量
            <select aria-label="查看 KV 容量" value={trial.blocks} onChange={(e) => pick(+e.target.value)}>
              {scenarios.map((t) => (
                <option key={t.blocks} value={t.blocks}>
                  {range(t)} 块{t.blocks === c.point ? " · 点估计" : ""}
                </option>
              ))}
            </select>
          </label>
          <div>
            <span aria-hidden="true" className="pf-kv-rail">
              {scenarios.map((t) => (
                <i
                  key={t.blocks}
                  data-active={t === trial}
                  style={{
                    left: ((t.low - c.low) / count) * 100 + "%",
                    width: ((t.high - t.low + 1) / count) * 100 + "%",
                  }}
                />
              ))}
            </span>
            <small>
              覆盖 {num(result.covered)} / {num(count)} 种容量
            </small>
          </div>
        </div>
      )}
      <table className="pf-kv-grid" aria-label="同一负载下的副本方案">
        <thead>
          <tr className="pf-kv-head">
            {["实例", "达标 QPS", w.percentile + " TTFT", w.percentile + " TPOT", "每卡 tok/s", "结果"].map(
              (x) => (
                <th scope="col" key={x}>
                  {x}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.instances} className="pf-kv-r">
              <th scope="row">
                <b>{r.instances} 副本</b>
                <small>
                  {r.nodes} 节点 · {r.cards} 卡
                </small>
              </th>
              <td className="pf-kv-speed">
                <small>达标 QPS</small>
                <b>{num(r.score.goodQps, 3)}</b>
                <i>
                  <i style={{ width: (peak ? r.score.goodQps / peak : 0) * 100 + "%" }} />
                </i>
              </td>
              <td data-over={r.score.firstMs > w.first}>
                <small>{w.percentile} TTFT</small>
                {duration(r.score.firstMs)}
              </td>
              <td data-over={(r.score.nextMs ?? 0) > w.next}>
                <small>{w.percentile} TPOT</small>
                {duration(r.score.nextMs)}
              </td>
              <td>
                <small>每卡 tok/s</small>
                {num(r.outputPerCard)}
              </td>
              <td data-ok={r.fits}>
                {budget(r)}
                <small>{r.preemptions ? num(r.preemptions) + " 次抢占" : "无抢占"}</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="pf-kv-text">
        <div>
          <strong>{settled ? note(trial, result.required === null) : reasons.join("")}</strong>
          <span>
            {label} · 同一批请求和总并发
            {visible || count === 1 || c.missing.length ? "" : " · 区间内调度不变"}
          </span>
          {!settled && (
            <span>
              按所选 {range(trial)} 块：{note(trial, result.required === null)}
            </span>
          )}
        </div>
        {!conditional && !c.assumedDp && trial.more?.withinBudget && (
          <button
            type="button"
            className="st-text"
            onClick={() => change({ instanceCount: trial.more!.instances })}
          >
            试用 {trial.more.instances} 个副本
          </button>
        )}
      </div>
      {(!result.complete || c.startupRisk) && (
        <p>
          {c.startupRisk && "少于 " + num(c.minimum) + " 块时无法容纳满长请求。"}
          {!result.complete && "斜纹区间尚未回放，结果仅覆盖标记的容量。"}
        </p>
      )}
    </section>
  );
}
