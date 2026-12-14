import { useState } from "react";
import type { Configuration } from "./archive";
import { HistoricalScales } from "./MeasuredScale";
import { duration, fmt, compactNumber as num } from "./perfFormat";
import { historyConflictHeadline, historyConflictTitle } from "./performance";
import type { Plan } from "./plan";
import type { SizedRow, SizingReport } from "./sizing";
import { shapeName, sizingPlan } from "./sizingPlan";
import "./sizing.css";

function Contrast({ history, flexible }: { history: SizingReport["historical"]; flexible?: boolean }) {
  const data = flexible ? history?.flexible : history?.fixed;
  if (!history || !data) return null;
  return (
    <div className="pf-crosscheck" data-risk={data.conflict}>
      <strong>{historyConflictTitle(data)}</strong>
      <a href={history.source} target="_blank" rel="noreferrer">
        A3 · #22911
      </a>
      {data.conflict && <p>{historyConflictHeadline(data)}</p>}
      {data.trials.map(({ clients, reference, instances }) => (
        <p key={clients}>
          {instances} 副本 × 并发 {clients} ·{" "}
          {reference?.value ? (
            <>
              {reference.kind === "measured" ? "实测档" : "档间插值"} TTFT {duration(reference.value.first)}
              ，TPOT {duration(reference.value.next)}，每副本 {num(reference.value.rate)} tok/s。
            </>
          ) : (
            "无可用实测或插值，不做外推。"
          )}
          {reference?.support === "unknown" && " 报告值处于舍入边界，无法判定是否达标。"}
          {reference?.kind === "interpolated" && (
            <>
              {" "}
              相邻实测为
              {reference.nearby
                .map((x) => `并发 ${x.concurrency}（${duration(x.first)} / ${duration(x.next)}）`)
                .join("、")}
              。
            </>
          )}
        </p>
      ))}
      {data.linearQps !== null && (
        <p>
          按历史两版较低吞吐线性扩展约 {fmt(data.linearQps)} 总 QPS。
          {data.jointLowQps !== null && data.jointHighQps !== null
            ? `按两版请求等分、线性分位数估计，联合达标速率约 ${fmt(data.jointLowQps)} – ${fmt(data.jointHighQps)} QPS（缺少逐请求配对，仅能给出上下界）。`
            : "缺少逐请求数据，联合达标率未知。"}
        </p>
      )}
      {history.best && (
        <p>
          按历史总吞吐试算，每副本并发 {history.best.concurrency}（总并发{" "}
          {history.best.replicas * history.best.concurrency}），需 {history.best.replicas} 副本、
          {history.best.activeCards} 张物理卡。
          {history.joint && (
            <>
              {" "}
              若按两版请求等分、线性分位数估计达标速率下界，单副本并发 {history.joint.concurrency}（总并发{" "}
              {history.joint.joint.conservativeReplicas! * history.joint.concurrency}）时需{" "}
              {history.joint.joint.conservativeReplicas} 副本、{history.joint.cards} 张物理卡。
            </>
          )}
          {!flexible &&
            "上述历史卡数对应各自公开实测档的总并发，固定当前总并发仅增加物理卡不会自动达到该档速率。"}
        </p>
      )}
      <p>
        {history.differences.length > 0 ? "配置差异含" + history.differences.join("、") + "。" : ""}
        权重与软件提交未核实，仅作参照。
      </p>
    </div>
  );
}

type Sweep = Pick<
  SizingReport["result"],
  "total" | "passed" | "complete" | "rows" | "chosen" | "fastest" | "required" | "resilient"
>;
function conclusion(r: Sweep) {
  if (!r.total) return "节点上限容纳不了一个完整布局";
  if (r.chosen) return `${r.complete ? "模拟中" : "抽样中"}通过的最少物理卡数为 ${r.chosen.cards} 张`;
  if (!r.fastest) return "已测布局均未同时满足时延和有效请求要求";
  return `时延合格的布局最高 ${fmt(r.fastest.score.goodQps)} 达标 QPS，仍缺 ${fmt(r.required - r.fastest.score.goodQps)} QPS`;
}
const keyOf = (r: SizingReport["result"]["base"]) => shapeName(r) + "/" + r.concurrency;
function headroom(row: SizedRow) {
  const n = (row.margin.factor - 1) * 100;
  return (n > 0 ? "+" : "") + fmt(n) + "%";
}
function Margin({ candidate: r, other }: { candidate: SizedRow; other: SizedRow | null }) {
  const lead = other && other.margin.factor > r.margin.factor + 0.0001;
  return (
    <p className="pf-margin">
      {r.fits ? "整体耗时余量 " + headroom(r) : "整体耗时需缩短约 " + fmt(100 * (1 - r.margin.factor)) + "%"}
      ，最先受限于 {r.margin.binding}。
      {lead && (
        <>
          {" "}
          已测布局中，{shapeName(other)}、{other.cards} 卡、总并发 {other.concurrency} 的耗时余量最大，为{" "}
          {headroom(other)}。
        </>
      )}
    </p>
  );
}
function ScoreTable({
  title,
  sweep,
  percentile,
  base,
}: {
  title: string;
  sweep: Sweep;
  percentile: string;
  base?: SizingReport["result"]["base"];
}) {
  const featured = sweep.chosen ?? sweep.fastest ?? sweep.resilient;
  return (
    <div className="mc-scroll pf-layouts">
      <table aria-label={title}>
        <thead>
          <tr>
            <th>布局</th>
            <th>节点 / 卡</th>
            <th>总并发</th>
            <th>{percentile} TTFT</th>
            <th>{percentile} TPOT</th>
            <th>tok/s/卡</th>
            <th>达标 QPS</th>
            <th>耗时余量</th>
            <th>模拟结果</th>
          </tr>
        </thead>
        <tbody>
          {sweep.rows.map((r) => (
            <tr key={keyOf(r)} data-changed={featured === r}>
              <td>
                {shapeName(r)}
                {base && keyOf(base) === keyOf(r) ? " · 当前" : ""}
              </td>
              <td>
                {r.nodes} / {r.cards}
              </td>
              <td>{r.concurrency}</td>
              <td>{duration(r.score.firstMs)}</td>
              <td>{duration(r.score.nextMs)}</td>
              <td>{num(r.outputPerCard)}</td>
              <td>{fmt(r.score.goodQps)}</td>
              <td>{headroom(r)}</td>
              <td>{r.fits ? "通过" : !r.score.meetsLatency ? "时延超限" : "吞吐不足"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
type KvRow = SizedRow & { kvStable: boolean };
export function applySizedRow(
  configuration: Configuration,
  row: SizedRow,
  change: (p: Partial<Plan>) => void,
  set: (w: Configuration["w"]) => void,
) {
  const next = sizingPlan(configuration, row);
  change(next.patch);
  set(next.load);
}
/** A point estimate and a KV-robust layout, both applied only on request.
 * "Robust" covers the simulated KV interval, not production behaviour. */
export function KvChoice(props: {
  chosen: KvRow;
  robust: KvRow | null;
  complete: boolean;
  base: SizingReport["result"]["base"];
  apply: (row: SizedRow) => void;
}) {
  const { chosen, robust, complete, base, apply } = props;
  const partial = complete ? "" : "仅覆盖已抽样的布局。";
  if (chosen.kvStable)
    return (
      <p className="pf-kv-choice">在预计 KV 容量区间内，模拟的调度结果不变。这不代表生产环境的性能稳定。</p>
    );
  if (!robust)
    return (
      <p className="pf-kv-choice" data-warn="true">
        点估方案在预计 KV 容量区间内的调度可能改变。已评估的布局中，暂无同时满足目标且在预计 KV
        容量区间内保持调度稳定的方案。{partial}
      </p>
    );
  const columns: [string, KvRow][] = [
    ["点估方案", chosen],
    ["KV 稳健方案", robust],
  ];
  const facts: [string, (r: KvRow) => string][] = [
    ["布局", (r) => shapeName(r) + " · 总并发 " + r.concurrency],
    ["节点 / 物理卡", (r) => r.nodes + " / " + r.cards],
    ["达标 QPS", (r) => fmt(r.score.goodQps)],
    ["KV 容量区间", (r) => (r.kvStable ? "调度不变" : "调度可能改变")],
  ];
  return (
    <div className="pf-kv-choice">
      <div className="mc-scroll">
        <table aria-label="点估方案与 KV 稳健方案">
          <thead>
            <tr>
              <th scope="col">对比项</th>
              {columns.map(([name]) => (
                <th scope="col" key={name}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {facts.map(([label, value]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {columns.map(([name, r]) => (
                  <td key={name}>{value(r)}</td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row">操作</th>
              {columns.map(([name, r]) => {
                const current = keyOf(r) === keyOf(base);
                return (
                  <td key={name}>
                    <button
                      type="button"
                      className="st-text"
                      aria-label={"试用 " + name}
                      disabled={current}
                      onClick={() => apply(r)}
                    >
                      {current ? "当前" : "试用"}
                    </button>
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        两者均为无卡模拟，不会自动替换当前方案。KV
        稳健仅指预计容量区间内的调度结果不变，不代表生产环境的性能稳定。
        {partial}
      </p>
    </div>
  );
}
function KeyStats({ candidate: r }: { candidate: SizedRow }) {
  return (
    <div className="pf-sized-plan">
      <b>
        {shapeName(r)} · {r.nodes} 节点 · {r.cards} 张物理卡
      </b>
      <span>
        总并发 {r.concurrency} · {r.score.pass} / {r.score.total} 请求达标
      </span>
      <div>
        {[
          ["达标 QPS", fmt(r.score.goodQps)],
          ["TTFT", duration(r.score.firstMs)],
          ["TPOT", duration(r.score.nextMs)],
          ["每卡输出", num(r.outputPerCard) + " tok/s"],
        ].map(([k, v]) => (
          <span key={k}>
            {k}
            <strong>{v}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}
function Bandwidth({
  r,
  link,
}: {
  r: Extract<SizingReport["result"], { mode: "pd" }>;
  link: (v: string) => void;
}) {
  return (
    <div className="pf-bandwidth">
      <h3>共享链路敏感性</h3>
      <p>
        {r.assumed
          ? "未提供带宽。反推值是连续传输的理论下限，有限请求还需等待首批预填充与末批解码。"
          : "三档共用同一请求序列。"}
        {r.logical && "传输量按逻辑 KV 估计。"}
        {r.curve ? (
          <>
            {r.curve.label} 命中 {r.curve.exact} 条，插值 {r.curve.interpolated}{" "}
            条。三档按倍速缩放整段交接时间，下列数值为等效带宽。
          </>
        ) : (
          <>固定开销 {num(r.overheadMs)} ms/请求。</>
        )}
      </p>
      {r.bands.map((b) => (
        <div key={b.ratio} data-main={b.ratio === 1}>
          <span>
            {num(b.payloadGiBps, 5)} GiB/s{" "}
            {b.ratio === 1 ? (r.assumed ? "· 理论下限" : "· 当前") : `· ${b.ratio}×`}
          </span>
          <span>
            {b.chosen ? `${shapeName(b.chosen)} · ${fmt(b.chosen.score.goodQps)} 达标 QPS` : "无通过布局"}
          </span>
          {!r.curve && b.ratio !== 1 && (
            <button type="button" className="st-text" onClick={() => link(String(b.payloadGiBps))}>
              填入带宽
            </button>
          )}
        </div>
      ))}
      {r.allLinks && <p>三档均通过的最少卡布局为 {shapeName(r.allLinks)}。</p>}
    </div>
  );
}
export function SizingResults({
  report,
  configuration,
  change,
  set,
  link,
}: {
  report: SizingReport;
  configuration: Configuration;
  change: (p: Partial<Plan>) => void;
  set: (w: Configuration["w"]) => void;
  link: (v: string) => void;
}) {
  const [error, fail] = useState("");
  const { info, result: r, historical } = report;
  const { workload: g } = info;
  const alt = r.mode === "mixed" ? r.alternative : null;
  const compare = r.chosen ?? r.fastest ?? r.resilient;
  function apply(row: SizedRow) {
    try {
      applySizedRow(configuration, row, change, set);
    } catch (e) {
      fail(e instanceof Error ? e.message : "请重新推算");
    }
  }
  return (
    <>
      <section className="pf-panel pf-sized" aria-label="规模推算结果">
        <div className="st-row pf-top">
          <h2>固定总并发 {g.concurrency}</h2>
          <span>
            {r.rows.length} / {r.total} 布局 · {r.passed} 通过
          </span>
        </div>
        <p className="pf-conditions">
          {g.budget} 节点内 · {g.percentile} · 含预留需 {num(r.required, 4)} 达标 QPS · {info.requests} 请求
        </p>
        {info.clockAssumptions.map((note) => (
          <p key={note} className="pf-assumption">
            {note}
          </p>
        ))}
        <h3>{conclusion(r)}</h3>
        {compare && (
          <>
            <KeyStats candidate={compare} />
            <Margin candidate={compare} other={r.resilient} />
            {r.mode === "mixed" && r.chosen ? (
              <KvChoice
                chosen={r.chosen}
                robust={r.kvStableChoice}
                complete={r.complete}
                base={r.base}
                apply={apply}
              />
            ) : (
              compare.mode === "mixed" && (
                <p>
                  {compare.kvStable
                    ? "在预计 KV 容量区间内，调度结果不变。"
                    : "KV 容量波动可能改变结果，请复核。"}
                </p>
              )
            )}
            {compare.mode === "mixed" && compare.preemptions > 0 && (
              <p>共发生 {compare.preemptions} 次抢占。</p>
            )}
            <Contrast history={historical} />
            {r.chosen && keyOf(r.chosen) !== keyOf(r.base) && (
              <button type="button" className="st-text" onClick={() => apply(r.chosen!)}>
                试用此布局
              </button>
            )}
          </>
        )}
        {r.mode === "pd" && <Bandwidth r={r} link={link} />}
        <p>
          现配置 {shapeName(r.base)} · {r.base.nodes} 节点 · {r.base.cards} 张物理卡 ·{" "}
          {fmt(r.base.score.goodQps)} 达标 QPS{r.base.nodes > g.budget ? " · 超出节点上限" : ""}。
        </p>
        {r.rows.length > 0 && (
          <ScoreTable title="固定并发布局对照" sweep={r} percentile={g.percentile} base={r.base} />
        )}
        {!r.complete && <p>仅对已抽样的布局排序，未覆盖所有组合。</p>}
        <p>
          {g.output === 1
            ? "只生成首字，按 TTFT 判定，无 TPOT。达标 QPS 只计满足首字时延的请求。"
            : "达标 QPS 只计同时满足两项时延的请求。"}
          每卡输出按全部生成 token
          和实际物理卡数计算。耗时余量假设调度不变、全链路用时等比例变化，仅用于压力测试。
        </p>
      </section>
      {alt && (
        <section className="pf-panel pf-sized" aria-label="调整并发后的模拟对照">
          <div className="st-row pf-top">
            <h2>允许调整总并发</h2>
            <span>
              {alt.rows.length} / {alt.total} 档 · {alt.passed} 通过
            </span>
          </div>
          <p>
            副本均分客户端，单副本最多一批驻留请求。每档按达标 QPS 推算副本数，再核对 {g.percentile} 时延。
            {!alt.complete && "本轮仅抽样。"}
          </p>
          <h3>{conclusion(alt)}</h3>
          {alt.chosen && (
            <>
              <KeyStats candidate={alt.chosen} />
              <Margin candidate={alt.chosen} other={alt.resilient} />
              <p>
                每副本并发 {alt.chosen.perInstance} · {g.waves} 轮
              </p>
              <KvChoice
                chosen={alt.chosen}
                robust={alt.kvStableChoice}
                complete={alt.complete}
                base={r.base}
                apply={apply}
              />
              <Contrast history={historical} flexible />
              {keyOf(alt.chosen) !== keyOf(r.base) && (
                <button type="button" className="st-text" onClick={() => apply(alt.chosen!)}>
                  试用 {alt.chosen.instances} 副本，设置总并发 {alt.chosen.concurrency}
                </button>
              )}
            </>
          )}
          {alt.rows.length > 0 && (
            <details>
              <summary>查看逐档模拟结果</summary>
              <ScoreTable title="可调并发布局对照" sweep={alt} percentile={g.percentile} />
            </details>
          )}
        </section>
      )}
      {!historical && <HistoricalScales entries={report.observed} />}
      {error && (
        <p role="alert" className="pf-alert">
          {error}
        </p>
      )}
    </>
  );
}
