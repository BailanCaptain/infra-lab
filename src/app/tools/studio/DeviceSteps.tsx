import { lazy, Suspense, useState } from "react";
import {
  fixedSupport,
  kernelEffect,
  releaseTrials,
  type StepMethod,
  stepSummary,
} from "../../../sim/pareto/a3/deviceSteps";
import { registeredSteps as data } from "../../../sim/pareto/a3/registeredSteps";
import { pins } from "../../../sim/pareto/a3/stepSources";
import { compactNumber as num } from "./perfFormat";
import { TransferStudy } from "./TransferStudy";

const ProjectionProfile = lazy(() => import("./ProjectionProfile"));

const methods = [
  ["aligned", "仅比较有同批次计时的负载"],
  ["unchanged", "直接沿用旧版服务结果"],
  ["available", "有同批次计时才修正"],
  ["peak", "所有负载套用并发 64 的计时"],
] as const;
type Row = ReturnType<typeof releaseTrials>[number];
const id = (r: Row) => [r.to, r.dp, r.concurrency].join("/");
const delta = (x: number | null) => (x === null ? "—" : (x > 0 ? "+" : "") + num(x) + "%");
const fmt = (v: number | null | undefined) => (v === undefined || v === null ? "—" : num(v));
function InspectRow({ row: r }: { row: Row }) {
  const line = (
    title: string,
    a: number | undefined,
    b: number | undefined,
    c: number | undefined,
    error: number | null,
  ) => (
    <tr>
      <th>{title}</th>
      <td>{fmt(a)}</td>
      <td>{fmt(b)}</td>
      <td>{fmt(c)}</td>
      <td>{delta(error)}</td>
    </tr>
  );
  const { dp } = r;
  return (
    <>
      <p>
        DP{dp} TP{16 / dp} EP16 · DSpark K{dp === 2 ? 4 : 2} ·{" "}
        {r.concurrency === 1 ? "8 条请求" : "三轮各 " + (r.concurrency === 64 ? 512 : 256) + " 条"}
      </p>
      <p>
        {r.batch
          ? `验稿批次 ${r.batch} 的设备耗时由 ${fmt(r.device?.before)} 变为 ${fmt(r.device?.after)} ms。时延乘以 ${num(r.ratio, 4)}，吞吐除以相同比例。`
          : "此档沿用旧版服务数据。"}
        {r.pass === null
          ? "时延数据不全，无法判断三项是否都通过。"
          : r.pass
            ? "三项误差均在 3% 内。"
            : "至少一项误差超过 3%。"}
      </p>
      <div className="mc-scroll">
        <table aria-label="跨版本性能误差">
          <thead>
            <tr>
              <th>指标</th>
              <th>旧版实测</th>
              <th>估计</th>
              <th>新版实测</th>
              <th>偏差</th>
            </tr>
          </thead>
          <tbody>
            {line("TTFT · ms", r.prior.ttftMs, r.estimate.ttftMs, r.truth.ttftMs, r.errors.ttftMs)}
            {line("TPOT · ms", r.prior.tpotMs, r.estimate.tpotMs, r.truth.tpotMs, r.errors.tpotMs)}
            {line(
              "每卡 tok/s",
              r.prior.outputTps / 8,
              r.perCard.estimate,
              r.perCard.truth,
              r.errors.outputTps,
            )}
          </tbody>
        </table>
      </div>
      {r.prefill && r.truth.ttftMs !== undefined && (
        <p>
          若单独按预填充 B4 的耗时换算 TTFT（{fmt(r.prefill.before)} → {fmt(r.prefill.after)} ms）， 估计为{" "}
          {fmt(r.prefill.estimate)} ms，偏差 {delta(100 * (r.prefill.estimate / r.truth.ttftMs - 1))}。
          实际请求的预填充批次组成未知。
        </p>
      )}
      {r.reportedBestTpot !== undefined && (
        <p>新版只给出最佳一轮的平均 TPOT {fmt(r.reportedBestTpot)} ms，未拿它与旧版的中位数比较。</p>
      )}
      {r.rounds.length > 0 && (
        <p>
          三轮 TPOT 偏差分别为 {r.rounds.map((x) => delta(x.errors.tpotMs)).join("、")}，每卡输出偏差分别为{" "}
          {r.rounds.map((x) => delta(x.errors.outputTps)).join("、")}。缺少逐轮 TTFT。
          同一个预测值覆盖这三轮，最坏相对误差至少为 TPOT {fmt(r.floor.tpotMs)}%、每卡输出{" "}
          {fmt(r.floor.outputTps)}%。
        </p>
      )}
    </>
  );
}
function CompareSteps() {
  const [method, pick] = useState<StepMethod>("aligned");
  const [key, choose] = useState("185/2/64");
  const [origin, setOrigin] = useState<179 | 182 | 185>(179);
  const rows = releaseTrials(data, method, origin);
  const control = fixedSupport(rows);
  const s = stepSummary(rows),
    repeat = stepSummary(rows.flatMap((x) => x.rounds));
  const selected = rows.find((x) => id(x) === key) ?? rows[0]!;
  return (
    <>
      <h3>用旧服务与新步时估计新版性能</h3>
      <p>
        910_9362 · 8 张 A3 物理卡 · ZStep · 混合量化 · 128 → 100 token ·
        关闭前缀缓存。限定相同硬件、布局和负载。
      </p>
      <div className="pf-filters">
        <label>
          换算方法
          <select
            className="pf-select"
            value={method}
            onChange={(e) => pick(e.currentTarget.value as StepMethod)}
          >
            {methods.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          基线版本
          <select
            className="pf-select"
            value={origin}
            onChange={(e) =>
              setOrigin(e.currentTarget.value === "185" ? 185 : e.currentTarget.value === "182" ? 182 : 179)
            }
          >
            <option value="179">#179</option>
            <option value="182">#182</option>
            <option value="185">#185 → #191 留出</option>
          </select>
        </label>
        <label>
          新版与负载
          <select className="pf-select" value={id(selected)} onChange={(e) => choose(e.currentTarget.value)}>
            {rows.map((r) => (
              <option key={id(r)} value={id(r)}>
                #{r.to} · DP{r.dp} TP{16 / r.dp} · 并发 {r.concurrency}
              </option>
            ))}
          </select>
        </label>
      </div>
      <InspectRow row={selected} />
      <p>
        共 {s.n} 组，{s.complete} 组三项完整，{s.passed} 组全部通过。按汇总值，TPOT 通过 {s.tpotMs.passed}/
        {s.tpotMs.n}，每卡输出通过 {s.outputTps.passed}/{s.outputTps.n}。
        {repeat.n > 0
          ? `按逐轮数据，分别为 ${repeat.tpotMs.passed}/${repeat.tpotMs.n} 和 ${repeat.outputTps.passed}/${repeat.outputTps.n}。`
          : "未披露逐轮数据。"}
      </p>
      {method !== "unchanged" && (
        <p>
          同一组负载，沿用旧值与本次换算的平均绝对百分比误差分别为 TTFT {fmt(control.prior.ttftMs.mean)}% →{" "}
          {fmt(s.ttftMs.mean)}%（{s.ttftMs.n} 组）， TPOT {fmt(control.prior.tpotMs.mean)}% →{" "}
          {fmt(s.tpotMs.mean)}%，每卡输出 {fmt(control.prior.outputTps.mean)}% → {fmt(s.outputTps.mean)}%。
        </p>
      )}
      <p>
        {origin === 185
          ? "#191 单独留出。多轮吞吐按中位数，时延的跨轮汇总方式未披露。DP4 并发 10 的验证批次不明确。"
          : "多轮压测分别取均值时延和吞吐的中位数。"}
        每卡按服务总输出除以 8。仅核对版本变化，估计时不使用新版服务结果。
      </p>
      <p>
        {(["179", "182", "185", "191", "raw"] as const).map((k) => (
          <a key={k} href={pins[k].url} target="_blank" rel="noreferrer">
            {k === "raw" ? "逐轮数据" : "#" + k} ↗{" "}
          </a>
        ))}
      </p>
      <TransferStudy />
      <h3>只看算子耗时会差多少</h3>
      <p>
        另一台 910_9392 上的 W4A8 对照。累计 43 次 MegaMoe 与 86
        次共享专家矩阵乘，再把这两项或整步全部算子的时间变化换算为吞吐偏差。算子可能重叠，调度与排队也会改变结果。
      </p>
      <div className="mc-scroll">
        <table aria-label="按算子变化估计吞吐的偏差">
          <thead>
            <tr>
              <th>布局</th>
              <th>并发</th>
              <th>两项节省</th>
              <th>全部节省</th>
              <th>两项推算</th>
              <th>全部推算</th>
            </tr>
          </thead>
          <tbody>
            {data.ablation.map(kernelEffect).map((x) => (
              <tr key={x.dp + "/" + x.concurrency}>
                <th>
                  DP{x.dp} TP{16 / x.dp}
                </th>
                <td>{x.concurrency}</td>
                <td>{num(x.attributed)} ms</td>
                <td>{num(x.measured)} ms</td>
                <td>{delta(x.operators.errors.outputTps)}</td>
                <td>{delta(x.summed.errors.outputTps)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        DP2 比较基线与 Opt-5，DP4 比较 Opt-23 与 Opt-5，未合并两种对照。
        <a href={pins["92"].url} target="_blank" rel="noreferrer">
          单步与服务原表 ↗
        </a>
      </p>
    </>
  );
}
export function DeviceSteps({ model }: { model: string }) {
  const [open, set] = useState(false);
  const isV41Base = model === "DeepSeek-V4.1-Flash";
  const isV41Variant = model === "DeepSeek-V4.1-Flash-1017";
  const deep = isV41Base || isV41Variant;
  if (!deep && model !== "GLM-5.3-Flash") return null;
  const heading = isV41Variant
    ? "DeepSeek-V4.1-Flash-1017 · 同架构基线步时对照（采集自 DeepSeek-V4.1-Flash）"
    : isV41Base
      ? "DeepSeek-V4.1-Flash · 从设备计时到服务吞吐"
      : "GLM-5.3-Flash · 算子表与真机 Profile";
  return (
    <details className="pf-panel pf-device-steps" onToggle={(e) => set(e.currentTarget.open)}>
      <summary>{heading}</summary>
      {open &&
        (deep ? (
          <CompareSteps />
        ) : (
          <Suspense fallback={<p>正在读取算子表…</p>}>
            <ProjectionProfile value={data.kpool} />
          </Suspense>
        ))}
    </details>
  );
}
