import { ArrowUpRight } from "lucide-react";
import { useMemo, useState } from "react";
import { qwenBreakdown } from "../../../sim/pareto/a3/forwardReplay";
import {
  type ForwardTrace,
  forwardSource,
  type SliceBudget,
  traceStats,
  tryGetForwardWindows,
} from "../../../sim/pareto/a3/forwardWindows";
import { tryGetKernels } from "../../../sim/pareto/a3/kernels";
import { compactNumber as num } from "./perfFormat";
import { useSimDataHydration } from "./useSimDataHydration";

const palette = [
  ["work", "非通信算子", "var(--pf-first)"],
  ["overlap", "两者重叠", "var(--pf-next)"],
  ["communication", "仅通信", "var(--pf-output)"],
  ["aiCpu", "仅 AI CPU", "var(--pf-warn)"],
  ["unobserved", "未覆盖", "var(--dim)"],
] as const;
const us = (ns: number) => num(ns / 1e3) + " μs";
const signed = (v: number) => (v > 0 ? "+" : "") + num(v) + "%";
const phase = (s: ForwardTrace) => (s.phase === "decode" ? "解码" : "预填充");
function Ledger({ trace: t }: { trace: ForwardTrace }) {
  const result = useMemo(() => qwenBreakdown(t), [t]);
  const { baseline, conditional, target, rows } = result;
  return (
    <details className="pf-provenance fw-ledger">
      <summary>
        拆开看估算偏差 · 基线 {signed(baseline.errorPercent)}，按轨迹结构重算{" "}
        {signed(conditional.errorPercent)}
      </summary>
      <p>
        用 A3、BF16、TP16、v0.30.0 模拟一个片段。
        {t.phase === "decode"
          ? "假设每行上下文 4,096，仅残差归一化能按张量形状替换。"
          : "按实际的两次 AllGather 和两次 ReduceScatter 重算通信，归一化每次 257 行。"}
        原轨迹的软硬件版本和有效序列未核实。
      </p>
      <div className="mc-scroll">
        <table aria-label="片段耗时拆分">
          <thead>
            <tr>
              <th>平均每段 · μs</th>
              <th>实测</th>
              <th>基线</th>
              <th>按结构重算</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.label}</td>
                <td>{num(r.actual)}</td>
                <td>{r.baseline ? num(r.baseline) : "—"}</td>
                <td data-repriced={r.changed || undefined}>{r.conditional ? num(r.conditional) : "—"}</td>
              </tr>
            ))}
            <tr>
              <th>合计</th>
              <th>{num(target)}</th>
              <th>{num(baseline.us)}</th>
              <th>{num(conditional.us)}</th>
            </tr>
            <tr>
              <td>分项绝对差之和 / 实测合计</td>
              <td>—</td>
              <td>{num(baseline.absoluteComponentPercent)}%</td>
              <td>{num(conditional.absoluteComponentPercent)}%</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        加粗的重算项来自同形状微基准或通信表，横线表示未单独计时。总偏差会掩盖分项间的抵消。重算已知执行路径，不能当成对新部署的盲测。
      </p>
    </details>
  );
}
function Legend({ values }: { values: SliceBudget }) {
  return (
    <dl className="fw-parts">
      {palette.map(([k, name, color]) => (
        <div key={k}>
          <dt>
            <i style={{ background: color }} />
            {name}
          </dt>
          <dd>{us(values[k])}</dd>
        </div>
      ))}
    </dl>
  );
}
function IntervalChart({ trace: t }: { trace: ForwardTrace }) {
  const stats = useMemo(() => traceStats(t), [t]);
  const [i, set] = useState(stats.slowest);
  const { slices, n, slowest } = stats;
  const label = `第 ${i + 1} / ${n} 段 · ${us(t.layerNs[i]!)}`;
  return (
    <>
      <div className="st-row fw-total">
        <strong>{label}</strong>
        <button type="button" onClick={() => set(slowest)}>
          定位最慢片段
        </button>
      </div>
      <div className="fw-chart">
        <div className="fw-bars" aria-hidden="true">
          {slices.map((s, j) => (
            <div key={stats.startsNs[j]} data-current={i === j || undefined}>
              {palette.map(([k, , color]) => (
                <span key={k} style={{ background: color, height: (100 * s[k]) / stats.max + "%" }} />
              ))}
            </div>
          ))}
        </div>
        <input
          type="range"
          min={1}
          max={n}
          step={1}
          value={i + 1}
          onChange={(e) => set(e.currentTarget.valueAsNumber - 1)}
          aria-label="选择层间片段"
          aria-valuetext={label}
        />
      </div>
      <Legend values={slices[i]!} />
      <div className="fw-operators">
        <div>本段耗时前三 · 同类取并集，含重叠，排除 AI CPU</div>
        {t.leaders[i]?.map(({ op, ns }) => (
          <div className="fw-item" key={op}>
            <span>{op}</span>
            <i style={{ width: (100 * ns) / t.layerNs[i]! + "%" }} />
            <b>{us(ns)}</b>
          </div>
        ))}
      </div>
      {t.special[i] && (
        <p className="pf-mismatch">
          本段包含{" "}
          {Object.entries(t.special[i]!)
            .map(([name, ns]) => `${name}（${us(ns)}）`)
            .join("、")}
          。仅凭注意力起点不能把这段时间归为一个普通解码层。
        </p>
      )}
      <p>
        {n} 个片段合计 {num(t.spanNs / 1e6)} ms，平均 {us(stats.mean)}，中位 {us(stats.median)}。{t.commRows}{" "}
        行通信记录对应 {t.distinctComm} 个不同区间，合并后占 {num(t.commNs / 1e6)} ms，其中 {us(t.overlapNs)}{" "}
        与非通信算子重叠。
      </p>
      {t.model === "Qwen3-32B" && <Ledger trace={t} />}
      <p>
        只统计同一 rank 相邻两次 {t.anchor}{" "}
        启动之间的时间。图中每柱代表一个片段，拖动或用方向键查看。未覆盖时间的原因未知。张量行数不能直接当成并发数。
      </p>
      <a href={forwardSource + t.file} target="_blank" rel="noreferrer">
        查看原始 CSV <ArrowUpRight size={13} />
      </a>
    </>
  );
}
export default function ForwardProfile({ model }: { model: string }) {
  const needsKernels = model === "Qwen3-32B";
  const fwState = useSimDataHydration(needsKernels ? ["forwardWindows", "kernels"] : ["forwardWindows"]);
  const [file, select] = useState("");
  const fw = tryGetForwardWindows();
  const kernelsReady = !needsKernels || tryGetKernels() !== null;
  if (!fw || !kernelsReady) {
    return (
      <section className="pf-panel pf-forward">
        <div className="st-row pf-top">
          <h2>单 rank 执行轨迹</h2>
        </div>
        {fwState.error ? (
          <p role="alert" className="pf-alert">
            {fwState.error.message}
            <button type="button" className="st-text" onClick={fwState.retry}>
              重试载入设备轨迹
            </button>
          </p>
        ) : (
          <p role="status">正在读取设备轨迹…</p>
        )}
      </section>
    );
  }
  const traces = fw.traces.filter((t) => t.model === model);
  const t = traces.find((v) => v.file === file) ?? traces[0];
  if (!t) return null;
  return (
    <section className="pf-panel pf-forward">
      <div className="st-row pf-top">
        <h2>单 rank 执行轨迹</h2>
        <select
          aria-label="执行阶段"
          className="pf-select"
          value={t.file}
          onChange={(e) => select(e.currentTarget.value)}
        >
          {traces.map((s) => (
            <option key={s.file} value={s.file}>
              {phase(s)} · {num(s.tokens)} 行
            </option>
          ))}
        </select>
      </div>
      <p>{model} · Ascend msModeling · 设备侧局部计时。无法由此换算请求的 TTFT、TPOT 或每卡吞吐。</p>
      <IntervalChart key={t.file} trace={t} />
    </section>
  );
}
