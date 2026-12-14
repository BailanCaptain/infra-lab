import { ArrowUpRight, ChevronDown } from "lucide-react";
import { type CSSProperties, useState } from "react";
import { type Basis, bases } from "../../../sim/pareto/a3/costBasis";
import type { Stage } from "../../../sim/pareto/a3/operatorClock";
import type { operatorSources } from "./experiment";
import { duration, compactNumber as num } from "./perfFormat";

export const stages: Record<Stage, string> = {
  projection: "注意力投影",
  attention: "注意力",
  index: "稀疏索引",
  state: "线性状态",
  ffn: "前馈网络",
  experts: "路由专家",
  norm: "归一化",
  communication: "集合通信",
  head: "输出头",
};
export const basis: Record<Basis, string> = {
  sample: "实测点",
  interpolation: "表内插值",
  proxy: "相近算子",
  estimate: "模型估算",
};
export const colors: Record<Basis, string> = {
  sample: "var(--pf-output)",
  interpolation: "var(--pf-first)",
  proxy: "var(--pf-next)",
  estimate: "var(--pf-warn)",
};
const notes: Record<Basis, string> = {
  sample: "形状和规模直接命中公开算子表，同一形状仍可能使用不同的软件版本。",
  interpolation: "同一形状在表内相邻规模之间插值。",
  proxy: "使用相近尺寸、算子或实现的计时，无法确认当前内核和实测一致。",
  estimate: "没有直接匹配的计时，按计算量、内存流量或通信成本模型估算。",
};

type Info = ReturnType<typeof operatorSources>;
const share = (ms: number, total: number) =>
  ms > 0 && ms / total < 0.0001 ? "<0.01%" : num((100 * ms) / total, 2) + "%";

export function OperatorEvidence({ sources, selected }: { sources: Info; selected?: number }) {
  const [which, choose] = useState(0);
  const [focus, filter] = useState<Basis | null>(null);
  const [open, toggle] = useState(false);
  const active = sources.groups[which] ?? sources.groups[0]!;
  const { ms, operators } = active;
  const groupAssumptions = active.assumptions ?? sources.assumptions ?? [];
  if (!ms) return null;
  const total = bases.reduce((n, k) => n + ms[k], 0);
  if (!total) return null;
  const detail = focus && ms[focus] > 0 ? focus : null;
  const rows = detail ? operators.filter((x) => x.basis === detail) : operators;
  return (
    <section className="pf-basis" aria-label="算子耗时来源">
      <div className="st-row">
        <h3>算子耗时来源 {selected !== undefined && <small>并发 {selected}</small>}</h3>
        {sources.groups.length > 1 && (
          <div className="mc-options">
            {sources.groups.map((g, i) => (
              <button
                type="button"
                key={g.name}
                aria-label={g.name + " 耗时来源"}
                aria-pressed={active === g}
                onClick={() => choose(i)}
              >
                {g.name}
              </button>
            ))}
          </div>
        )}
        <a
          href={`https://github.com/Ascend/msmodeling/tree/${sources.revision}`}
          target="_blank"
          rel="noreferrer"
        >
          Ascend/msmodeling · {sources.revision.slice(0, 8)}
          <ArrowUpRight />
        </a>
      </div>
      <div className="pf-basis-bar" aria-hidden="true">
        {bases.map(
          (k) =>
            ms[k] > 0 && (
              <span
                key={k}
                style={{ flex: ms[k], background: colors[k], opacity: !detail || detail === k ? 1 : 0.35 }}
              />
            ),
        )}
      </div>
      <div className="pf-basis-list">
        {bases.map((k) => (
          <button
            type="button"
            key={k}
            aria-pressed={detail === k}
            style={{ "--basis": colors[k] } as CSSProperties}
            disabled={!ms[k]}
            onClick={() => {
              const next = k === detail ? null : k;
              filter(next);
              toggle(!!next);
            }}
          >
            <i />
            {basis[k]}
            <b>{share(ms[k], total)}</b>
          </button>
        ))}
      </div>
      <div className="st-row pf-basis-legend">
        <span>
          {sources.groups.length > 1 ? active.name + " 池各实例" : "所有副本"}累计 {duration(total)}，不含排队
          {sources.groups.length > 1 ? "和跨池传输" : ""}。占比按耗时计算。
        </span>
        <button
          type="button"
          className="st-text"
          aria-expanded={open}
          onClick={() => {
            filter(null);
            toggle(!open);
          }}
        >
          {open ? "收起来源明细" : "展开来源明细"} <ChevronDown />
        </button>
      </div>
      {groupAssumptions.map((note) => (
        <p key={note} className="pf-assumption">
          {note}
        </p>
      ))}
      {open && (
        <div className="pf-basis-data">
          <p>
            {detail ? notes[detail] : "每步取最慢的 DP 路径，按算子和版本合并不同输入形状。"}
            {detail && (
              <button type="button" className="st-text" onClick={() => filter(null)}>
                显示全部来源
              </button>
            )}
          </p>
          <div className="mc-scroll">
            <table aria-label="各算子按累计耗时排序">
              <thead>
                <tr>
                  <th>算子 / 模块</th>
                  <th>耗时来源</th>
                  <th>累计</th>
                  <th>占全部</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={[x.stage, x.operator, x.basis, x.version].join("/")}>
                    <td>
                      <code>{x.operator}</code>
                      <small>{stages[x.stage]}</small>
                    </td>
                    <td>
                      {basis[x.basis]}
                      <small>{x.version}</small>
                    </td>
                    <td>{duration(x.us / 1000)}</td>
                    <td>{share(x.us / 1000, total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            公开表涵盖 {sources.versions.join("、")}
            。版本列记录计时来源。各实例可以并行，累计耗时与请求时延口径不同。
          </p>
        </div>
      )}
    </section>
  );
}
