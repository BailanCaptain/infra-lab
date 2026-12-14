import { useMemo, useState } from "react";
import { validDeviceTotal } from "../../../sim/modelspec/deployCards";
import { a3DeviceReports } from "../../../sim/modelspec/deviceMemory";
import { residentCapacity } from "../../../sim/modelspec/kvAdmission";
import { loggedDeviceTotal, parseAscendStartupLog } from "../../../sim/modelspec/startupLogParser";
import type { DetailProps } from "./Details";
import { changePlan, fixed, gib, patchPool, solve } from "./plan";
import "./deviceBudget.css";

type Props = Pick<DetailProps, "current" | "pool" | "change">;
function budgetControls({ current, pool, change }: Props) {
  const { s, out } = current;
  const plan = out.plans[pool]!;
  const { card } = plan;
  const selected = plan.inputSummary.totalDeviceGiB;
  const role = s.split ? (pool ? "Decode" : "Prefill") : "当前实例";
  return {
    card,
    selected,
    role,
    apply: (totalDeviceGiB?: number) => change(changePlan(s, patchPool(s, pool, { totalDeviceGiB }))),
  };
}
export function LoggedBudget({ log, ...props }: Props & { log: string }) {
  const { card, selected, role, apply } = budgetControls(props);
  const snapshot = useMemo(() => loggedDeviceTotal(parseAscendStartupLog(log)), [log]);
  if (!snapshot) return null;
  if ("error" in snapshot) return <p role="alert">{snapshot.error}</p>;
  const total = snapshot.value;
  const upper = "upper" in snapshot ? snapshot.upper : total;
  if (!validDeviceTotal(card.id, upper))
    return (
      <p role="alert">
        日志中的设备总量 {fixed(upper)} GiB 超过 {role} 的硬件规格，无法代入。
      </p>
    );
  return (
    <div className="st-budget-log">
      <span>
        {upper > total
          ? `各设备总量为 ${fixed(total)}–${fixed(upper)} GiB，按最小值试算。`
          : `日志显示单设备总量 ${fixed(total)} GiB。`}
        请核对 {role} 的硬件与驱动。
      </span>
      {selected === total ? (
        <strong>已采用该总量</strong>
      ) : (
        <button className="mc-btn" type="button" onClick={() => apply(total)}>
          用日志总量试算
        </button>
      )}
    </div>
  );
}

export function DeviceBudget(props: Props) {
  const {
    current: { m, s, out, w },
    pool,
  } = props;
  const { card, selected, role, apply } = budgetControls(props);
  const [value, edit] = useState("");
  const a3 = card.id === "a3-die64g";
  const sample = a3DeviceReports[0];
  const n = Number(value);
  const valid = validDeviceTotal(card.id, n);
  const options = useMemo(() => {
    const totals = new Set([undefined, ...(a3 ? [sample.total] : []), selected]);
    return Array.from(totals, (total) => {
      const plan =
        total === selected
          ? out.plans[pool]!
          : solve(m, changePlan(s, patchPool(s, pool, { totalDeviceGiB: total })), w.isolated).plans[pool]!;
      const cap = plan.fourQuestions.q2Capacity;
      const maxLen = plan.inputSummary.maxModelLen;
      return {
        total,
        label: total === undefined ? "标称" : a3 && total === sample.total ? "样本" : "自定义",
        budget: gib(plan.requestedBytes),
        blocks: cap.kvBytesPerBlock ? cap.usableBlocksPoint : null,
        count: residentCapacity(plan, maxLen).point,
        maxLen,
        blocked: plan.fourQuestions.q1Fit.verdict === "blocked",
      };
    });
  }, [a3, m, out, pool, s, selected, w.isolated]);
  const mismatch = options.some((o) => o.maxLen !== options[0]!.maxLen);
  return (
    <section className="st-device-budget" aria-label="单设备显存预算">
      <div className="st-row">
        <strong>单设备显存预算</strong>
        <span>
          {role} · {card.shortName}
        </span>
      </div>
      <p>
        按单个逻辑设备可见总量 × {Number(((pool ? s.decode : s).gpuMemoryUtilization * 100).toFixed(2))}%
        计算。满长并发为单实例静态容量，受各并行段、KV 和序列上限约束。
        {!mismatch && <>按每条 {options[0]!.maxLen.toLocaleString("en-US")} token 计算。</>}
      </p>
      <div className="mc-scroll">
        <table aria-label="显存预算对照">
          <thead>
            <tr>
              <th>总量 · GiB</th>
              <th>预算 · GiB</th>
              <th>可用块</th>
              <th>满长并发</th>
              <th>选择</th>
            </tr>
          </thead>
          <tbody>
            {options.map((x) => (
              <tr key={x.label} data-current={x.total === selected}>
                <td>
                  {x.label} {Number((x.total ?? card.hbmGiB).toFixed(5))}
                  <small> GiB</small>
                </td>
                <td data-label="预算 · GiB">{fixed(x.budget)}</td>
                <td data-label="可用块">{x.blocks?.toLocaleString("en-US") ?? "—"}</td>
                <td data-label="满长并发">
                  {x.blocked ? "阻断" : x.count}
                  {mismatch && " · " + x.maxLen + " tok"}
                </td>
                <td>
                  {x.total === selected ? (
                    <strong>当前</strong>
                  ) : (
                    <button type="button" className="st-text" onClick={() => apply(x.total)}>
                      {x.total === undefined ? "恢复标称" : "按样本试算"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {a3 && (
        <p>
          公开 A3 记录的可见总量为 61.27–61.28 GiB，表中取 61.27 GiB 试算。设备之间可能不同。
          {a3DeviceReports.map((x) => (
            <a key={x.id} href={x.url} target="_blank" rel="noreferrer">
              {" "}
              #{x.id} ↗
            </a>
          ))}
        </p>
      )}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) {
            apply(n);
            edit("");
          }
        }}
      >
        <label>
          设备可见总量 · GiB
          <input
            type="number"
            min="0"
            max={card.hbmGiB}
            step="any"
            value={value}
            onChange={(e) => edit(e.target.value)}
            placeholder={String(selected ?? card.hbmGiB)}
          />
        </label>
        <button disabled={!valid} type="submit" className="mc-btn">
          按输入试算
        </button>
      </form>
      {value && !valid ? (
        <p role="alert">请输入大于 0 且不超过 {card.hbmGiB} GiB 的单设备总量。</p>
      ) : (
        <p>
          使用启动日志中 Free memory on device 括号内斜线右侧的总量。只更新 {role}{" "}
          的预算假设，不修改启动参数。
        </p>
      )}
    </section>
  );
}
