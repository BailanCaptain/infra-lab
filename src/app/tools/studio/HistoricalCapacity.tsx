import { ArrowUpRight, Check, Copy } from "lucide-react";
import { useState } from "react";
import type { Model } from "../../../sim/modelspec/catalog";
import { models, SOURCE } from "../../../sim/pareto/a3/planning";
import { copyTextToClipboard } from "../workbenchHandoff";
import { LoadCurves } from "./LoadCurves";
import { compactNumber, fmt } from "./perfFormat";
import { type Demand, referenceSettings, type Workload } from "./performance";
import { baseline, type Plan } from "./plan";

type Fixed = NonNullable<NonNullable<Demand["reference"]>["fixed"]>;

function FixedClients({ fixed }: { fixed: Fixed }) {
  const { cap, rows, best, hasUnknown, underTarget, targetQps } = fixed;
  const max = Math.max(targetQps, ...rows.map((r) => r.highQps));
  const pos = (n: number) => (100 * n) / max + "%";
  return (
    <section className="pf-fixed" aria-label="固定总并发下的历史换算">
      <div className="st-row">
        <h3>固定总并发 {cap}</h3>
        <span>含预留目标 {compactNumber(targetQps, 3)} 达标 QPS</span>
      </div>
      {rows.length > 0 && (
        <div className="pf-client-range">
          {rows.map((r) => (
            <div key={r.concurrency} data-best={r === best}>
              <span>
                {r.replicas} 副本 × 并发 {r.concurrency}
              </span>
              <div aria-hidden="true">
                {r.meets && (
                  <>
                    <i style={{ width: pos(r.highQps) }} />
                    <i style={{ width: pos(r.lowQps) }} />
                  </>
                )}
                <b style={{ left: pos(targetQps) }} />
              </div>
              <span>
                {r.meets
                  ? fmt(r.lowQps, 3) + " – " + fmt(r.highQps, 3) + " QPS"
                  : r.support === "unknown"
                    ? "边界未定"
                    : "时延超限"}
              </span>
            </div>
          ))}
        </div>
      )}
      <p>
        {!rows.length
          ? "节点上限内没有能均分到实测档的组合。"
          : !best
            ? rows.every((r) => r.support === "miss")
              ? "这些均分组合都超出时延目标。"
              : rows.every((r) => r.support === "unknown")
                ? "均分组合处于舍入边界，尚无已证明满足时延的组合。"
                : "均分组合中尚无已证明满足时延的档位（含舍入边界未定项，其余超出时延目标）。"
            : best.covers
              ? "按下界试算可覆盖目标。"
              : underTarget
                ? "所有可比组合的上界都低于目标。"
                : hasUnknown
                  ? "含舍入边界未定项或上下界跨过目标，无法判定。"
                  : "上下界跨过目标，无法判定。"}
        {rows.length > 0 && "只比较节点上限内有实测的均分方案。按两版请求等分、各副本独立估算达标速率范围。"}
      </p>
    </section>
  );
}

export function HistoricalCapacity({
  m,
  s,
  w,
  result,
  set,
  change,
}: {
  m: Model;
  s: Plan;
  w: Workload;
  result: Demand;
  set: (w: Workload) => void;
  change: (patch: Partial<Plan>) => void;
}) {
  const [source, pick] = useState<"both" | "base" | "fused">("both");
  const [selected, choose] = useState<number>();
  const [joint, selectJoint] = useState(true);
  const [copied, mark] = useState("");
  const id = baseline(m);
  const ref = id ? models[id] : undefined;
  const history = result?.reference;
  if (!ref || !history?.rows.length) return null;
  const focused = history.rows.find((r) => r.concurrency === selected);
  const undecided = history.rows.filter((r) => r.support === "unknown").map((r) => r.concurrency);
  const row = focused?.meets ? focused : joint ? (history.bestJoint ?? history.best) : history.best;
  // A measured point and a proposed operating point answer different questions.
  // Only an explicit selection should constrain automatic sizing.
  const even = !s.split && w.concurrency % s.instanceCount === 0;
  const clients = even ? w.concurrency / s.instanceCount : null;
  const anchor = clients === null ? null : history.rows.find((r) => r.concurrency === clients);
  const closest =
    clients === null
      ? null
      : history.rows.reduce((a, b) =>
          Math.abs(b.concurrency - clients) < Math.abs(a.concurrency - clients) ? b : a,
        );
  const show = focused ?? anchor ?? closest ?? row ?? history.rows[0]!;
  const context = (active: number) =>
    s.split
      ? "历史仅含混部"
      : clients === null
        ? "当前并发无法均分到副本"
        : !anchor
          ? `单副本并发 ${clients} 无实测`
          : active === anchor.concurrency
            ? "与当前单副本并发相同"
            : `当前单副本并发 ${clients}`;
  const bounds = row?.joint;
  const conservative = !!(joint && bounds?.conservativeReplicas);
  const replicas = (conservative ? bounds!.conservativeReplicas : row?.replicas) ?? 0;
  const cards = replicas * history.groupCards;
  const nodes = Math.ceil(replicas / history.slots);
  const capacity = conservative
    ? bounds!.lowQps * history.slots * w.budget * (1 - w.reserve / 100)
    : (row?.budgetCapacity ?? 0);
  const note =
    row && bounds
      ? [
          `按两版请求等分、每版 ${bounds.assumedPerArm} 条，使用线性分位数估计。每副本两项同时达标的处理速率约 ${fmt(bounds.lowQps, 3)} 至 ${fmt(bounds.highQps, 3)} QPS。`,
          `按总吞吐需 ${row.replicas} 个副本。` +
            (bounds.conservativeReplicas !== null
              ? `按达标速率下界需 ${bounds.conservativeReplicas} 个副本。`
              : "达标速率下界为零，暂时只能按总吞吐试算。"),
        ].join("")
      : "";
  const summary =
    row && ref
      ? `${m.name} · A3 ${ref.quant} · TP${ref.tp} DP${ref.dp} · 并发 ${row.concurrency} / 副本
总并发 ${row.concurrency * replicas}（当前配置 ${w.concurrency}），输入 ${w.input}，输出 ${w.output}，${w.qps} QPS，预留 ${w.reserve}%
${w.percentile} TTFT ${row.first} ms · TPOT ${row.next} ms · ${fmt(row.perCard)} tok/s/物理卡
历史双版本保守值（${ref.versions?.join(" / ")}），按副本线性扩展，未计跨副本干扰。按${conservative ? "达标速率下界" : "总吞吐"}试算 ${replicas} 副本 / ${nodes} 节点 / ${cards} 张物理卡
${note}
${w.isolated ? "副本独占节点" : "允许同节点部署多个副本"}，节点上限 ${w.budget}，目标 TTFT ≤ ${w.first} ms，TPOT ≤ ${w.next} ms。
${SOURCE}`
      : "";
  const max = Math.max(1, ...(history?.rows.map((r) => Math.max(r.base.rate, r.fused.rate)) ?? []));
  const points = history.rows.map((r) => ({
    concurrency: r.concurrency,
    ...(source === "both" ? { first: r.first, next: r.next, rate: r.rate } : r[source]),
  }));
  return (
    <>
      <section className="pf-panel pf-history" aria-label="A3 公开实测与副本试算">
        <div className="st-row pf-top">
          <h2>
            历史单副本曲线{" "}
            <a href={SOURCE} target="_blank" rel="noreferrer">
              A3 实测 · #22911 <ArrowUpRight />
            </a>
          </h2>
          <select
            aria-label="实测版本"
            className="pf-select"
            value={source}
            onChange={(e) => pick(e.target.value as typeof source)}
          >
            <option value="both">两版保守值</option>
            <option value="base">基线 {ref.versions?.[0]}</option>
            <option value="fused">融合 {ref.versions?.[1]}</option>
          </select>
        </div>
        <p className="pf-conditions">
          {m.name} · {ref.quant} · TP {ref.tp} / DP {ref.dp} / EP {ref.tp * ref.dp} · 每副本{" "}
          {history.groupCards} 张物理卡 · {w.input} → {w.output} tokens
        </p>
        <div className="pf-diff" data-warn="true">
          <span>
            {s.split && "应用后将切换到混部。"}
            {result.differences.length
              ? `与当前配置不同 · ${result.differences.join("、")}。软件与权重提交未对齐。`
              : "拓扑与主要参数一致，尚未核对实际权重与软件提交。"}
          </span>
          <button className="st-text" type="button" onClick={() => change(referenceSettings(m, w))}>
            按实测参数试算单副本
          </button>
        </div>
        <LoadCurves
          perReplica
          points={points}
          selected={show.concurrency}
          note={(n) =>
            [context(n), row && row.concurrency !== n ? "扩容试算用 " + row.concurrency : null]
              .filter(Boolean)
              .join("　·　")
          }
          perCard={history.groupCards}
          first={w.first}
          next={w.next}
          statistic={w.percentile}
          choose={choose}
        />
        {source !== "both" && <p>图表显示所选版本。副本试算始终使用两版的较高时延和较低吞吐。</p>}
        {history.fixed && <FixedClients fixed={history.fixed} />}
        <section className="st-replicas">
          <div className="st-row pf-action">
            <strong>允许调整总并发</strong>
            {row && (
              <select
                className="pf-select"
                aria-label="副本试算口径"
                value={conservative ? "joint" : "nominal"}
                onChange={(e) => selectJoint(e.target.value === "joint")}
              >
                <option value="joint" disabled={row.joint.conservativeReplicas === null}>
                  达标速率下界
                </option>
                <option value="nominal">总吞吐</option>
              </select>
            )}
            {selected !== undefined && (
              <button type="button" className="st-text" onClick={() => choose(undefined)}>
                自动选档
              </button>
            )}
            {row && (
              <button
                className="st-text"
                type="button"
                onClick={async () => mark((await copyTextToClipboard(summary)) ? summary : "error")}
              >
                <Copy />
                {copied === summary ? "已复制" : copied === "error" ? "复制失败" : "复制方案"}
              </button>
            )}
          </div>
          {focused && !focused.meets && row && (
            <p className="pf-alert">
              并发 {selected} 的双版时延{focused.support === "unknown" ? "处于舍入边界，无法判定" : "超限"}
              ，以下按并发 {row.concurrency} 试算。
            </p>
          )}
          {row ? (
            <>
              <div className="st-row pf-boards">
                <div>
                  <h2>
                    {nodes} 节点 · {cards} 张物理卡
                  </h2>
                  <span>
                    {replicas} 个副本 · 单副本并发 {row.concurrency} · 总并发 {replicas * row.concurrency}
                  </span>
                </div>
                <div className="st-nodes">
                  {Array.from({ length: Math.min(nodes, 12) }, (_, slot) => slot).map((i) => (
                    <span key={i}>
                      {Array.from({ length: history.perNode }, (_, slot) => slot).map((j) => (
                        <i
                          key={j}
                          data-active={
                            j <
                            Math.min(
                              cards - i * history.groupCards * history.slots,
                              history.groupCards * history.slots,
                            )
                          }
                        />
                      ))}
                    </span>
                  ))}
                  {nodes > 12 && "…"}
                </div>
              </div>
              {replicas * row.concurrency !== w.concurrency && (
                <p className="pf-client-change">
                  试算会把总并发从 {w.concurrency} 改为 {replicas * row.concurrency}
                  ，并套用历史部署参数。框架版本不变，量化权重需重新核对。
                </p>
              )}
              <p className="pf-joint-note">{note} 未知实际逐请求配对和跨副本争用。</p>
              <div className="st-row pf-scale">
                <p>
                  <b data-warn={nodes > w.budget}>
                    {nodes > w.budget ? `缺 ${nodes - w.budget} 个节点` : "在节点预算内"}
                  </b>{" "}
                  · 每节点最多 {history.slots} 个副本。
                  <br />
                  用满 {w.budget} 节点、扣除预留后约 {fmt(capacity, 3)} {conservative ? "达标 QPS" : "总 QPS"}
                  。
                </p>
                {row && replicas <= 100000 && row.concurrency * replicas <= 65536 && (
                  <button
                    type="button"
                    className="mc-primary"
                    onClick={() => {
                      set({ ...w, concurrency: row.concurrency * replicas });
                      change({
                        ...referenceSettings(m, w),
                        instanceCount: replicas,
                      });
                    }}
                  >
                    用 {replicas} 个历史配置副本试算
                  </button>
                )}
              </div>
            </>
          ) : undecided.length > 0 ? (
            <p>
              {history.rows.every((r) => r.support === "unknown")
                ? "各实测并发档均处于舍入边界，尚无已证明满足双版时延的档位。"
                : `尚无已证明满足双版时延的并发档：并发 ${undecided.join("、")} 处于舍入边界无法判定，其余实测档超出时延目标。`}
            </p>
          ) : (
            <p>时延未达标。没有两版都达标的并发档，增加副本无法保证单请求时延会改善。</p>
          )}
        </section>
      </section>
      <section className="pf-panel pf-records">
        <div className="st-row">
          <h3>实测明细</h3>
          <span>时延按 {w.percentile} 统计</span>
        </div>
        <div className="mc-scroll">
          <table aria-label="A3 公开实测各并发档">
            <thead>
              <tr>
                <th>并发</th>
                <th>{w.percentile} TTFT</th>
                <th>TPOT</th>
                <th>输出 tok/s/卡</th>
                <th>双版时延</th>
              </tr>
            </thead>
            <tbody>
              {history.rows.map((r) => {
                const point = source === "both" ? r : r[source];
                return (
                  <tr key={r.concurrency} data-changed={(focused ?? row) === r}>
                    <td>
                      <button
                        className="st-text"
                        type="button"
                        disabled={!r.meets}
                        aria-pressed={(focused ?? row) === r}
                        onClick={() => {
                          choose(r.concurrency);
                        }}
                      >
                        {(focused ?? row) === r && <Check />}
                        {r.concurrency}
                      </button>
                    </td>
                    <td>{fmt(point.first)} ms</td>
                    <td>{fmt(point.next)} ms</td>
                    <td>
                      <span className="st-rate" style={{ width: `${(point.rate / max) * 44}%` }} />
                      {fmt(point.rate / history.groupCards)}
                    </td>
                    <td data-verdict={r.meets ? "pass" : "warn"}>
                      {r.meets ? "满足" : r.support === "unknown" ? "边界未定" : "超限"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p>
          自动选档取满足时延目标且所需节点最少的并发。两版逐项取较高时延和较低吞吐，按副本线性扩展，未计排队与多副本干扰。
          {undecided.length > 0 &&
            ` 并发 ${undecided.join("、")} 的报告值与目标相差不超过 0.005 ms（原表保留两位小数），无法判定是否达标，不参与自动选档。`}
        </p>
        <details className="st-proof">
          <summary>实测环境与复现范围</summary>
          <p>
            随机定长输入，固定生成 256 token，忽略 EOS，不限请求速率。{w.percentile}{" "}
            描述单次压测的请求分布，吞吐取整次压测的输出总量除以用时。物理卡按两个 Die 紧凑排布。
          </p>
          {id === "qwen" ? (
            <>
              <p>
                vLLM c410543d · CANN 9.3 · 8 Die。最大序列 262144，显存利用率 90%，EPLB 冗余专家 16，未启用
                MTP。一次完整对照，共 1600 条请求。
              </p>
              <p>
                原实验还启用了 FlashComm1 和 fused MC2，禁用前缀缓存和 CPU 绑核。这些开关与 EPLB
                采样窗口未自动写入启动命令。
              </p>
            </>
          ) : (
            <p>
              16 Die，INT8 KV，开启 EPLB。各档使用两版首次完成的结果，共 640
              条请求。最大序列按本次输入加输出设置，显存利用率按 90% 试算。原记录未确认这两项和冗余专家数。
            </p>
          )}
          <p>
            每步最多 8192 token，最多 64 个序列，图模式
            FULL_DECODE_ONLY。试算会重设当前分池、并行、投机和显存参数，保留模型、量化描述与规则版本。
          </p>
        </details>
      </section>
    </>
  );
}
