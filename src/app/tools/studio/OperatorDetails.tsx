import { useState } from "react";
import type { Charge, Stage } from "../../../sim/pareto/a3/operatorClock";
import type { ReplayOutput } from "./browserExperiment";
import { basis, colors, stages } from "./OperatorEvidence";
import { duration, compactNumber as num } from "./perfFormat";

type Sim = Extract<ReplayOutput, { mode: "mixed" }>;
const pct = (v: number) => num(100 * v, 1) + "%";
type Phase = keyof Sim["critical"]["phases"];
const phaseLabel: Record<Phase, string> = { prefill: "Prefill", mixed: "混合步", decode: "Decode" };

function Schedule({ snapshot }: { snapshot: Sim["critical"] }) {
  const { bins, steps } = snapshot;
  const [target, inspect] = useState(0);
  const chosen = bins[target] ?? bins[0]!;
  const lanes = [
    {
      key: "peakBlocks",
      label: "KV 块峰值",
      color: "var(--pf-first)",
      max: Math.max(1, ...bins.map((b) => b.peakBlocks)),
    },
    {
      key: "peakWaiting",
      label: "排队峰值",
      color: "var(--pf-next)",
      max: Math.max(1, ...bins.map((b) => b.peakWaiting)),
    },
  ] as const;
  const offset = bins[0]!.startMs;
  const prior = bins.slice(0, target).reduce((sum, b) => sum + b.steps, 0);
  return (
    <div className="pf-schedule">
      <div className="st-row">
        <strong>调度过程</strong>
        <span>
          第 {prior + 1}
          {chosen.steps > 1 ? "–" + (prior + chosen.steps) : ""} / {num(steps)} 步
        </span>
      </div>
      <div className="pf-histograms">
        {lanes.map((l) => (
          <div className="pf-hist" key={l.key}>
            <div>
              {l.label} <b>{num(chosen[l.key])}</b>
            </div>
            <div>
              <svg viewBox={`0 0 ${bins.length} 100`} preserveAspectRatio="none" aria-hidden="true">
                {bins.map((b, i) => (
                  <rect
                    key={b.startMs}
                    x={i}
                    width=".99"
                    y={100 - (b[l.key] * 100) / l.max}
                    height={(b[l.key] * 100) / l.max}
                    fill={l.color}
                    opacity={i === target ? 1 : 0.38}
                  />
                ))}
              </svg>
              <span style={{ left: ((target + 0.5) * 100) / bins.length + "%" }} />
            </div>
          </div>
        ))}
        <input
          type="range"
          aria-label="选取调度区间"
          min={0}
          max={bins.length - 1}
          step={1}
          value={target}
          aria-valuetext={`第 ${prior + 1} 至 ${prior + chosen.steps} 步`}
          onChange={(e) => inspect(e.currentTarget.valueAsNumber)}
          onPointerMove={(e) => {
            if (e.pointerType === "touch") return;
            const rect = e.currentTarget.getBoundingClientRect();
            inspect(
              Math.min(
                bins.length - 1,
                Math.max(0, Math.floor(((e.clientX - rect.x) / rect.width) * bins.length)),
              ),
            );
          }}
        />
      </div>
      <div className="pf-wdetail">
        <strong>
          {duration(chosen.startMs - offset)} – {duration(chosen.endMs - offset)}
        </strong>
        <span>忙碌 {duration(chosen.busyMs)}</span>
        <span>Prefill {num(chosen.prefillTokens)} tokens</span>
        <span>Decode {num(chosen.decodeTokens)} tokens</span>
      </div>
      <p>
        横轴按调度步排列，{steps > bins.length ? `每 ${bins[0]!.steps} 步合并，最后一段可能较短` : "每步一列"}
        。KV 块按各 DP 副本合计，峰值取自每段中占用最高的一步。
      </p>
    </div>
  );
}

/** Identical projections can occur in multiple layer groups. Sum only
 * rows with the same operator shape and the same source evidence. */
function groupCharges(charges: readonly Charge[]) {
  const groups = new Map<string, Charge>();
  for (const charge of charges) {
    const { count, us, ...shape } = charge;
    const key = JSON.stringify(shape);
    const row = groups.get(key);
    if (row) {
      row.count += count;
      row.us += us;
    } else groups.set(key, { ...charge });
  }
  return [...groups].sort((a, b) => b[1].us - a[1].us);
}

export function OperatorDetails({ data }: { data: Sim }) {
  const c = data.critical;
  const all = Object.keys(phaseLabel) as Phase[];
  const used = all.filter((k) => c.phases[k].representative);
  const [choice, pick] = useState<Phase>(used[0]!);
  const phase = c.phases[choice].representative ? choice : used[0]!;
  const sample = c.phases[phase].representative!;
  const bills = groupCharges(sample.cost.charges);
  const [limit, expand] = useState(false);
  const rows = (Object.keys(c.stageMs) as Stage[])
    .filter((k) => c.stageMs[k] > 0)
    .sort((a, b) => c.stageMs[b] - c.stageMs[a]);
  const total = rows.reduce((n, k) => n + c.stageMs[k], 0);
  const sources = (Object.keys(basis) as Charge["basis"][]).filter((k) => c.basisMs[k] > 0);
  return (
    <>
      <section className="pf-panel pf-clock" aria-label="算子耗时构成">
        <div className="st-row pf-top">
          <h3>算子耗时构成</h3>
          <span>
            最后完成的副本 #{data.criticalIndex + 1} · {num(c.steps)} 步 · {duration(total)}
          </span>
        </div>
        <p>
          {data.info.weightSource === "modelscope"
            ? "ModelSlim 逐层精度 · " + data.info.weightRevision?.slice(0, 12)
            : data.info.weightSource === "local"
              ? "本地逐层精度映射"
              : "按候选权重精度估算"}{" "}
          · 本轮配置未做设备标定
        </p>
        <div className="pf-evidence-bar" aria-hidden="true">
          {sources.map((k) => (
            <i key={k} style={{ width: (c.basisMs[k] * 100) / total + "%", background: colors[k] }} />
          ))}
        </div>
        <div className="pf-wlegend">
          {sources.map((k) => (
            <span key={k}>
              <i style={{ background: colors[k] }} />
              {basis[k]} {pct(c.basisMs[k] / total)}
            </span>
          ))}
        </div>
        <div className="pf-stages">
          {rows.map((k) => (
            <div key={k}>
              <span>{stages[k]}</span>
              <i>
                <b style={{ width: (c.stageMs[k] * 100) / total + "%" }} />
              </i>
              <span>{duration(c.stageMs[k])}</span>
              <b>{pct(c.stageMs[k] / total)}</b>
            </div>
          ))}
        </div>
        <p>
          各步取最慢的 DP 路径。上方比例按耗时加权，实测点指算子表直接命中。整条服务链仍为模拟。{data.active}{" "}
          / {data.instances} 个实例处理过请求，共抢占 {num(data.preemptions)} 次。
          {data.deferredRequests > 0 && (
            <>有 {num(data.deferredRequests)} 条请求因当时 KV 空间不足以容纳完整输入而推迟入队。</>
          )}
        </p>
        <Schedule snapshot={c} />
      </section>
      <section className="pf-panel pf-rep" aria-label="代表步算子明细">
        <div className="st-row pf-top">
          <h3>各阶段最慢的一步</h3>
          <div className="mc-options">
            {used.map((key) => (
              <button
                type="button"
                key={key}
                aria-pressed={key === phase}
                onClick={() => {
                  pick(key);
                  expand(false);
                }}
              >
                {phaseLabel[key]}
              </button>
            ))}
          </div>
        </div>
        <p>
          {phaseLabel[phase]} 共 {num(c.phases[phase].steps)} 步，合计 {duration(c.phases[phase].durationMs)}
          。其中第 {sample.batch} 步耗时 {duration(sample.cost.ms)}，关键路径处理 {num(sample.prefillTokens)}{" "}
          个输入 token 和 {num(sample.decodeTokens)} 个解码 token。
        </p>
        {c.graph && sample.cost.graph && (
          <p className="pf-shape">
            最慢副本的关键路径共 {num(c.graph.paddedSteps)} 步补齐 {num(c.graph.extraRows)} 行。
            {c.graph.unknown > 0 && `另有 ${num(c.graph.unknown)} 步缺少空闲 DP 形状，沿用有效行数。`}
            本步
            {
              { decode: "用解码图", mixed: "用混合图", eager: "未命中录图", unknown: "未推断录图" }[
                sample.cost.graph.kind
              ]
            }
            ，有效 {num(sample.cost.graph.scheduled)} 行，投影按 {num(sample.cost.graph.executed)}{" "}
            行计。未计图启动耗时。
          </p>
        )}
        <div className="mc-scroll">
          <table aria-label="单步算子耗时">
            <thead>
              <tr>
                <th>算子与形状</th>
                <th>调用</th>
                <th>累计 µs</th>
                <th>依据</th>
              </tr>
            </thead>
            <tbody>
              {bills.slice(0, limit ? undefined : 6).map(([key, r]) => (
                <tr key={key}>
                  <td>
                    {r.operator}
                    <small>
                      {stages[r.stage]}
                      {r.weightBytes
                        ? " · " +
                          (r.weightBytes === 0.5
                            ? "INT4"
                            : r.weightBytes === 1
                              ? "INT8"
                              : r.weightBytes === 2
                                ? "BF16"
                                : "FP32")
                        : ""}{" "}
                      · {[r.rows, ...r.dims].join(" × ")}
                    </small>
                  </td>
                  <td>{num(r.count)}</td>
                  <td>{num(r.us)}</td>
                  <td>
                    <span style={{ color: colors[r.basis] }}>{basis[r.basis]}</span>
                    {r.axis && (
                      <small>
                        {r.axis[0] === r.axis[1] ? r.axis[0] : r.axis.join("–")} · {r.version}
                      </small>
                    )}
                    {r.proxyReason && <small>{r.proxyReason}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {bills.length > 6 && (
          <button type="button" className="st-text" onClick={() => expand(!limit)}>
            {limit ? "收起明细" : `展开全部 ${bills.length} 项`}
          </button>
        )}
        <p>
          算子库{" "}
          <a
            href={`https://github.com/Ascend/msmodeling/tree/${data.info.kernelRevision}`}
            target="_blank"
            rel="noreferrer"
          >
            Ascend/msmodeling · {data.info.kernelRevision.slice(0, 9)}
          </a>
        </p>
      </section>
    </>
  );
}
