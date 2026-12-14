import { useState } from "react";
import { type PoolShape, sizePools } from "../../../sim/pareto/pdCapacity";
import type { Workload } from "./performance";
import type { Plan } from "./plan";

const number = (x: number, digits = 2) => x.toLocaleString("en-US", { maximumFractionDigits: digits });
const rate = (x: number) => number(Math.ceil(x * 100 - Number.EPSILON * x * 200) / 100);
const fields = [
  ["prefill", "单个 P 输入", "tok/s"],
  ["decode", "单个 D 输出", "tok/s"],
  ["link", "跨池有效带宽", "GiB/s"],
] as const;
const empty = { prefill: "", decode: "", link: "" };

export function PoolSizing({
  s,
  w,
  shape,
  blocked,
  change,
}: {
  s: Plan;
  w: Workload;
  shape: PoolShape;
  blocked: boolean;
  change: (patch: Partial<Plan>) => void;
}) {
  const [values, edit] = useState(empty);
  const { prefill, decode, link } = values;
  const started = !!(prefill || decode || link);
  const valid = (raw: string) => Number.isFinite(+raw) && +raw >= 0.001 && +raw <= 1e10;
  const ready = valid(prefill) && valid(decode) && (!link || valid(link));
  const rates = ready
    ? { inputPerSecond: +prefill, outputPerSecond: +decode, ...(link ? { payloadGiBPerSecond: +link } : {}) }
    : undefined;
  const { candidates, current, best, target, linkFits, ratio, transferRateGiB } = sizePools(shape, w, rates);
  const unit = ratio < 0.01 ? ratio.toPrecision(3) : number(ratio, 3);
  const summary = blocked
    ? "当前长度、显存或配置存在阻断，以下只比较吞吐要求。"
    : !current.fits
      ? "当前实例规模已超过节点上限。"
      : !ready
        ? null
        : current.meets
          ? "按输入值，现有实例的吞吐已够。"
          : !linkFits
            ? `跨池链路达不到 ${rate(transferRateGiB)} GiB/s 的目标。单独增加实例无法达标。`
            : best?.meets
              ? `按输入值，吞吐达标需要 ${best.p}P + ${best.d}D，共 ${best.nodes} 个节点。`
              : target && !target.fits && (target.p > 256 || target.d > 256)
                ? "按输入值，所需实例超过试算范围。"
                : target
                  ? `节点上限内无法达标。按输入值，至少需要 ${target.nodes} 个节点，缺 ${target.nodes - w.budget} 个。`
                  : null;
  return (
    <section className="st-pool-sizing" aria-label="双池扩容比较">
      <h3>加 Prefill 还是 Decode</h3>
      <p>
        当前配置下，单个 P 的输入吞吐需达到单个 D 输出吞吐的 <b>{unit} 倍</b>
        ，两池的请求处理能力才相等。低于这个比值，先看 Prefill。高于这个比值，先看 Decode。还需核对链路。
      </p>
      <div className="mc-scroll">
        <table aria-label="双池扩容选项">
          <thead>
            <tr>
              <th>实例</th>
              <th>节点</th>
              <th>
                P <span>输入</span>下限
              </th>
              <th>
                D <span>输出</span>下限
              </th>
              {ready && !blocked && (
                <th>
                  <span>折算 </span>QPS
                </th>
              )}
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((row) => (
              <tr key={row.id} data-changed={!blocked && best?.id === row.id}>
                <td>
                  {row.p}P + {row.d}D
                </td>
                <td>{row.nodes}</td>
                <td data-relief={row.p > shape.p}>{rate(row.inputRate)}</td>
                <td data-relief={row.d > shape.d}>{rate(row.outputRate)}</td>
                {ready && !blocked && <td>{number(row.qps!, 3)}</td>}
                <td>
                  {row === current ? (
                    "当前"
                  ) : !row.fits ? (
                    "超预算"
                  ) : blocked ? (
                    "待复核"
                  ) : (
                    <button
                      className="st-text"
                      type="button"
                      aria-label={`试算 ${row.p}P ${row.d}D`}
                      onClick={() =>
                        change({ instanceCount: row.p, decode: { ...s.decode, instanceCount: row.d } })
                      }
                    >
                      试算
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        下限为每个实例需达到的 tok/s，按整组节点扩容。每个 P 需要 {shape.pNodes} 台，每个 D 需要{" "}
        {shape.dNodes} 台。
      </p>
      <details className="st-proof">
        <summary>已有参考吞吐，按处理能力比较</summary>
        <p>
          可填相同模型、配置、输入输出长度和缓存条件下的参考值。仅在本页做假设推算，改变配置后需重新填写。
        </p>
        <div className="st-load st-pool-rates">
          {fields.map(([key, label, suffix]) => (
            <label key={key}>
              {label}
              <span>
                <input
                  type="number"
                  min="0.001"
                  step="any"
                  max="10000000000"
                  aria-label={label}
                  value={values[key]}
                  placeholder={key === "link" ? "可选" : "未填"}
                  onChange={(e) => edit({ ...values, [key]: e.target.value })}
                />
                {suffix}
              </span>
            </label>
          ))}
        </div>
        {started && !ready && <p role="alert">请填写两个实例的正数吞吐。带宽可留空。</p>}
        {started && (
          <button type="button" className="st-text" onClick={() => edit(empty)}>
            清空假设
          </button>
        )}
        {ready && !blocked && (
          <p>
            当前限制来自 {current.limiting.join(" 和 ")}。{link ? "链路带宽按双池合计。" : "未计链路上限。"}
            取最慢一环，按副本线性扩展并扣除预留。未模拟排队和时延。
          </p>
        )}
      </details>
      {summary && (
        <p role="status" className="st-callout" data-sufficient={!blocked && current.fits && current.meets}>
          {summary}
        </p>
      )}
    </section>
  );
}
