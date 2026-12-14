import { ArrowRight, ArrowUpRight, CheckCircle2, ChevronRight, CircleAlert, Terminal } from "lucide-react";
import { useMemo } from "react";
import type { Model } from "../../../sim/modelspec/catalog";
import { fullLengthCapacity } from "../../../sim/modelspec/placement";
import { modelEvidence } from "../../../sim/pareto/a3/evidence";
import type { AnalysisSection } from "./navigation";
import {
  allocation,
  changePlan,
  fixed,
  gib,
  type Plan,
  patchPool,
  precisions,
  quant,
  type Solution,
  solve,
  verdictText,
} from "./plan";
import type { Panel } from "./Settings";

interface Props {
  m: Model;
  s: Plan;
  out: Solution;
  pool: number;
  rank: number;
}
export function Resources({
  m,
  out,
  pool,
  rank,
  switchPage,
  panel,
}: Omit<Props, "s"> & {
  switchPage: (i: number, target?: AnalysisSection) => void;
  panel: (next: Panel) => void;
}) {
  const proof = modelEvidence(m);
  const linkLabel = proof.a3.points
    ? "A3 实测 · " + proof.a3.points + " 条记录"
    : proof.a3.related
      ? "A3 相关版本 · " + proof.a3.related + " 条记录"
      : proof.otherPlatforms.length
        ? proof.otherPlatforms.join(" / ") + " 实测"
        : proof.traces
          ? "A3 设备轨迹 · " + proof.traces + " 份"
          : proof.comparisons
            ? "查看同模型实验对照"
            : "暂无公开实测 · 推算所需吞吐";
  const { pd } = out,
    plan = out.plans[pool]!,
    mem = allocation(plan, rank),
    capacity = fullLengthCapacity(plan),
    cap = plan.fourQuestions.q2Capacity,
    dies = plan.card.diesPerPhysicalCard;
  const demand = mem.weight + mem.runtime;
  const scale = mem.over > 0 ? demand : mem.hbm;
  const capture =
    plan.headroomStatus === "overflow"
      ? "超出预留"
      : plan.headroomStatus === "risk"
        ? "可能超出预留"
        : "计入预留";

  return (
    <aside className="st-inspect" aria-label="方案资源">
      <section>
        <div className="st-row">
          <strong>部署概览</strong>
          <button
            type="button"
            className="st-verdict"
            data-verdict={out.verdict}
            onClick={() => switchPage(3)}
          >
            {out.verdict === "pass" ? <CheckCircle2 /> : <CircleAlert />}
            {verdictText[out.verdict]}
          </button>
        </div>
        <div className="st-values">
          <div>
            节点<b>{out.nodes}</b>
          </div>
          <div>
            物理卡<b>{out.cards}</b>
          </div>
          <div>
            Ranks<b>{out.ranks}</b>
          </div>
        </div>
        <small>
          {pd
            ? `${pd.clusterTotals.prefillInstances}P + ${pd.clusterTotals.decodeInstances}D · 独占节点`
            : out.layout.count === 1
              ? `单实例 · 每节点 ${out.perNode / dies} 张物理卡`
              : `${out.layout.count} 副本 · ${plan.placement.nodes > 1 ? plan.placement.nodes + " 节点 / 副本" : out.layout.slots + " 副本 / 节点上限"}`}{" "}
          · {dies} rank / 卡
        </small>
        {out.support.some((info) => info.unsupported || info.state === "retired") && (
          <button type="button" className="st-more" data-verdict="blocked" onClick={() => switchPage(3)}>
            {out.support.some((info) => info.unsupported)
              ? "适配矩阵包含不支持项"
              : "当前版本已停止维护该模型"}{" "}
            <ChevronRight />
          </button>
        )}
      </section>
      <section>
        <div className="st-row">
          <strong>显存分配</strong>
          <code>
            {pd ? (pool ? "D · " : "P · ") : ""}Rank {rank}
          </code>
        </div>
        {plan.inputSummary.ppSize > 1 && mem.stage && (
          <p>
            PP {mem.stage.stageIndex} · L{mem.stage.layerStart}–L{mem.stage.layerEnd}
            {mem.stage.isBottleneck ? " · 显存瓶颈段" : ""}
          </p>
        )}
        <div className="st-kv" data-over={mem.over > 0}>
          <span>{mem.over > 0 ? "预计超出预算" : "KV Cache 可用空间"}</span>
          <strong>
            {fixed(mem.over > 0 ? mem.over : mem.kv)} <small>GiB</small>
          </strong>
          {mem.over > 0 ? (
            <p role="alert">权重和运行时需要 {fixed(demand)} GiB。</p>
          ) : (
            <small>
              估算区间 {fixed(Math.max(0, gib(mem.stage?.kvPoolLowBytes ?? cap.kvPoolLowBytes)))} –{" "}
              {fixed(Math.max(0, gib(mem.stage?.kvPoolHighBytes ?? cap.kvPoolHighBytes)))} GiB
            </small>
          )}
        </div>
        <div className="st-bar" aria-hidden="true">
          {mem.sections.slice(0, mem.over > 0 ? 2 : 4).map((v) => (
            <span
              key={v.name}
              data-reserve={v.name === "预算外预留"}
              title={`${v.name} ${fixed(v.value)} GiB`}
              style={{ width: `${(100 * Math.max(0, v.value)) / scale}%`, backgroundColor: v.color }}
            />
          ))}
          {mem.over > 0 && <i style={{ left: `${(100 * mem.budget) / scale}%` }} />}
        </div>
        {mem.sections.map((v) => (
          <div className="st-row st-line" key={v.name}>
            <i style={{ background: v.color }} />
            {v.name}
            <code>
              {fixed(v.value)} <small>GiB</small>
            </code>
          </div>
        ))}
        <div className="st-row st-line st-budget">
          预算 / {plan.inputSummary.totalDeviceGiB === undefined ? "标称" : "可见"}{" "}
          <code>
            {fixed(mem.budget)} / {Number(mem.hbm.toFixed(3))} <small>GiB</small>
          </code>
        </div>
        <small className="st-post-kv" data-headroom={plan.headroomStatus}>
          录图与裕度约 {fixed(mem.postKv)} GiB，{capture}
        </small>
        <button type="button" className="st-more" onClick={() => panel("显存")}>
          查看显存明细 <ChevronRight />
        </button>
      </section>
      <section className="st-throughput">
        <div className="st-row">
          <strong>{pd ? (pool ? "Decode" : "Prefill") + " · " : ""}单实例满长容量</strong>
          <button type="button" className="st-more" aria-label="前往性能分析" onClick={() => switchPage(2)}>
            性能分析 <ArrowUpRight />
          </button>
        </div>
        <p className="st-length">
          <b>{capacity.point}</b> 条 <span>×</span> {plan.inputSummary.maxModelLen.toLocaleString("en-US")}{" "}
          tokens
        </p>
        <small>按 KV 空间和调度上限估算{pd ? "，未计跨池传输" : "，未计时延目标"}。</small>
        <button
          type="button"
          className="st-evidence-link"
          onClick={() => switchPage(2, proof.available ? "evidence" : "load")}
          aria-label={proof.available ? "查看公开依据，" + linkLabel : "查看性能分析"}
        >
          <i data-available={proof.available} />
          {linkLabel}
          <ChevronRight />
        </button>
      </section>
      {out.checks.length > 0 && (
        <section>
          <strong>需要关注</strong>
          <p>{out.checks[0]!.title}</p>
          <button type="button" className="st-more" onClick={() => switchPage(3)}>
            查看 {out.checks.length} 条检查项 <ChevronRight />
          </button>
        </section>
      )}
      <div className="st-launch">
        <button type="button" className="mc-primary" onClick={() => switchPage(3)}>
          <Terminal /> 检查配置与启动命令 <ArrowRight />
        </button>
      </div>
    </aside>
  );
}
export function QuantComparison({
  m,
  s,
  out,
  pool,
  rank,
  change,
}: Props & { change: (patch: Partial<Plan>) => void }) {
  const { pd } = out;
  const current = pool ? s.decode.weightPrecision : s.weightPrecision;
  const solutions = useMemo(
    () =>
      [...new Set([...precisions, current])].map((precision) => {
        const patch = patchPool(s, pool, { weightPrecision: precision });
        const solution = precision === current ? out : solve(m, changePlan(s, patch), out.layout.exclusive);
        return { solution, precision, patch };
      }),
    [m, s, out, pool, current],
  );
  const budget = allocation(out.plans[pool]!, rank).budget;
  const maxWeight = Math.max(
    budget * 1.12,
    ...solutions.map(({ solution }) => allocation(solution.plans[pool]!, rank).weight),
  );
  return (
    <section className="st-precision">
      <div className="st-row">
        <strong>量化对比{pd && (pool ? " · Decode" : " · Prefill")}</strong>
        <small>
          权重 / Rank · <span>显存预算 {fixed(budget)} GiB</span>
        </small>
      </div>
      {solutions.map(({ solution: x, precision, patch }) => {
        const a = allocation(x.plans[pool]!, rank);
        return (
          <button type="button" key={precision} aria-pressed={x === out} onClick={() => change(patch)}>
            <span className="mc-radio" />
            <span className="st-type">{quant[precision]}</span>
            <span className="mc-track">
              <span style={{ width: `${(100 * a.weight) / maxWeight}%` }} />
              <i style={{ left: `${(100 * budget) / maxWeight}%` }} />
            </span>
            <b>
              {fixed(a.weight)} <small>GiB</small>
            </b>
            <span data-verdict={x.verdict}>{verdictText[x.verdict]}</span>
          </button>
        );
      })}
      <p>
        {pd && "仅修改当前池的精度，检查涵盖两个池。"}
        {m.quant?.kind === "modelscope" && current === m.source.quantHint?.suggestedPrecision
          ? `当前使用权重 ${m.quant.revision.slice(0, 8)} 的量化清单。`
          : m.source.quantPrecisionMap && current === m.source.quantHint?.suggestedPrecision
            ? "当前使用导入的量化清单。"
            : "当前按精度估算，未绑定对应权重。"}
        虚线标记显存预算。
      </p>
    </section>
  );
}
