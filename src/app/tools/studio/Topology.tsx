import { lazy, Suspense, useMemo } from "react";
import type { Model } from "../../../sim/modelspec/catalog";
import { getCardMaxRanksPerNode } from "../../../sim/modelspec/deployCards";
import { rankLocation } from "../../../sim/modelspec/placement";
import { hardwareDeployment } from "./hardware";
import type { Workload } from "./performance";
import { fixed, type Plan, quant, type Solution } from "./plan";

const Board = lazy(() => import("./Board"));

export function Topology({
  m,
  s,
  out,
  pool,
  rank,
  select,
  switchPool,
  w,
}: {
  m: Model;
  s: Plan;
  out: Solution;
  pool: number;
  w: Workload;
  rank: number;
  select: (n: number) => void;
  switchPool: (i: number) => void;
}) {
  const { pd } = out;
  const plan = out.plans[pool]!;
  const { perNode, nodes, order, full, last } = plan.placement;
  const physicalLimit = getCardMaxRanksPerNode(plan.card.id);
  const dies = plan.card.diesPerPhysicalCard;
  const location = rankLocation(plan, rank);
  const { node } = location;
  const start = node * perNode;
  const { tpSize, dpSize, ppSize, pcpSize, epWorldSize, enableEp } = plan.inputSummary;
  const used = plan.fourQuestions.q2Capacity.currentTotalCards;
  const slots = physicalLimit / dies;
  const local = Math.min(perNode, used - start);
  const assigned = new Map(Array.from({ length: local }, (_, i) => [order?.[i] ?? i, start + i]));
  const nodeDpGroups =
    dpSize > 1
      ? [...new Set(Array.from({ length: local }, (_, i) => rankLocation(plan, start + i).dp))].sort(
          (a, b) => a - b,
        )
      : [];
  const deployment = useMemo(() => hardwareDeployment(m, s, out, pool, w), [m, s, out, pool, w]);
  const chips = plan.card.family === "310P" ? "Chip" : "Die";
  const hardware = plan.card.family === "A5" ? "Ascend 950DT" : `Atlas ${plan.card.family}`;
  const precision = pool ? s.decode.weightPrecision : s.weightPrecision;
  return (
    <div className="st-topology">
      <div className="st-project">
        <div>
          <h1 title={m.name}>{m.name}</h1>
          <small>
            {hardware} <span>·</span>{" "}
            {pd ? (pool ? "Decode" : "Prefill") : s.instanceCount > 1 ? `混部 × ${s.instanceCount}` : "混部"}
            <span>·</span> {pd || s.instanceCount > 1 ? "每实例 " : ""}
            {nodes} 节点 / {used} Ranks
          </small>
        </div>
        <div className="st-strategy">
          <span>
            {quant[precision]}
            <i />
            {s.version}
          </span>
          <small>
            <span>TP {tpSize}</span>
            <span>DP {dpSize}</span>
            {ppSize > 1 && <span>PP {ppSize}</span>}
            {pcpSize > 1 && <span>PCP {pcpSize}</span>}
            {enableEp && <span>EP {epWorldSize}</span>}
          </small>
        </div>
      </div>
      {pd && (
        <div className="st-pools">
          {["Prefill", "Decode"].map((name, i) => (
            <button key={name} type="button" aria-pressed={pool === i} onClick={() => switchPool(i)}>
              {name} ·{" "}
              {i ? pd.clusterTotals.decodeTotalPhysicalCards : pd.clusterTotals.prefillTotalPhysicalCards} 卡
            </button>
          ))}
          <span title="满长单请求 KV 传输量估算">
            KV → {fixed(pd.kvHandoffAccounting.singleReqTransferMiBAtMaxLen)} MiB / 满长请求
          </span>
        </div>
      )}
      <div className="st-stage">
        <div className="st-node">
          <select aria-label="节点" value={node} onChange={(e) => select(+e.target.value * perNode)}>
            {Array.from({ length: Math.min(512, nodes) }, (_, i) => i).map((i) => (
              <option value={i} key={i}>
                {pool ? "D" : pd ? "P" : "Node"} {String(i).padStart(2, "0")}
              </option>
            ))}
            {node >= 512 && <option value={node}>Node {node}</option>}
          </select>
          <small>
            {node === nodes - 1 ? last : full} / {slots} 卡
          </small>
        </div>
        <Suspense fallback={<span className="st-loading">正在加载硬件模型…</span>}>
          <Board
            key={plan.card.id}
            deployment={deployment}
            plan={plan}
            rank={rank}
            select={select}
            switchPool={switchPool}
          />
        </Suspense>
      </div>
      <div className="st-ranks">
        <div className="st-row">
          <strong>Rank 映射</strong>
          <small title={order ? "根据可见设备顺序映射" : "假定按设备编号连续放置"}>
            {pd || s.instanceCount > 1 ? "单实例 · " : ""}
            {order ? "按可见设备顺序映射" : "按卡号连续放置"} · {dies} Rank / 卡
          </small>
        </div>
        {nodeDpGroups.length > 0 && (
          <div className="st-dp-legend" role="note" aria-label="DP 分组着色图例">
            {nodeDpGroups.map((dp) => (
              <span key={dp} className="st-dp-swatch" data-group={dp % 4}>
                <i aria-hidden="true" />
                DP {dp}
              </span>
            ))}
          </div>
        )}
        <div className="st-chips" data-slots={slots}>
          {Array.from({ length: slots }, (_, i) => i).map((i) => {
            const ranks = Array.from({ length: dies }, (_, d) => ({ n: assigned.get(i * dies + d), d }));
            return (
              <div
                key={i}
                data-used={ranks.some(({ n }) => n !== undefined)}
                data-selected={location.card === i}
              >
                <span>卡 {i}</span>
                <div>
                  {ranks.every(({ n }) => n === undefined) ? (
                    <small>空闲</small>
                  ) : (
                    ranks.map(({ n, d }) =>
                      n === undefined ? (
                        <span key={`free${i * dies + d}`}>—</span>
                      ) : (
                        <button
                          key={n}
                          type="button"
                          aria-label={`Rank ${n}`}
                          title={`Rank ${n} · 卡 ${i}${dies > 1 ? ` / ${chips} ${d}` : ""} · DP ${rankLocation(plan, n).dp}`}
                          data-group={rankLocation(plan, n).dp % 4}
                          aria-pressed={rank === n}
                          onClick={() => select(n)}
                        >
                          {n}
                        </button>
                      ),
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="st-location">
          <span>R{rank}</span>卡 {location.card}
          {dies > 1 && ` / ${chips} ${location.die}`}
          <span>DP {location.dp}</span>
          <span>TP {location.tp}</span>
          {ppSize > 1 && <span>PP {location.pp}</span>}
          {pcpSize > 1 && <span>PCP {location.pcp}</span>}
          {enableEp && <span>EP {location.ep}</span>}
        </div>
      </div>
    </div>
  );
}
