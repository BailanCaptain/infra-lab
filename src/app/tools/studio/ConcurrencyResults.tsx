import { CornerDownLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { type ConcurrencyScan, scanWaves, scoreScan } from "./concurrencyScan";
import { LoadCurves } from "./LoadCurves";
import { OperatorEvidence } from "./OperatorEvidence";
import { compactNumber as num } from "./perfFormat";
import type { Workload } from "./performance";

export function ConcurrencyResults({
  data,
  w,
  set,
}: {
  data: ConcurrencyScan;
  w: Workload;
  set: (w: Workload) => void;
}) {
  const [selected, select] = useState(w.concurrency);
  const { points, required, fastest, minimum, nodes, withinBudget } = useMemo(
    () => scoreScan(data, w),
    [data, w],
  );
  const pinned = points.find((p) => p.concurrency === selected)!;
  const score = pinned.score;
  const highlight = minimum ?? fastest;
  const ratio = Math.min(1, score.goodQps / required);
  return (
    <section className="pf-scan" aria-label="并发扫描结果">
      <div className="st-row pf-top">
        <h3>
          并发扫描 <span>无卡模拟</span>
        </h3>
        <span>
          {data.nodes} 节点 · {data.cards} 张物理卡 · 当前总并发 {w.concurrency} · 每档 {scanWaves} 轮
        </span>
      </div>
      <LoadCurves
        scan
        points={points}
        selected={selected}
        choose={select}
        first={w.first}
        next={w.next}
        perCard={data.cards}
        statistic={w.percentile}
        note={(c) => {
          const v = points.find((p) => p.concurrency === c)!.score;
          return `${v.pass} / ${v.total} 请求满足时延 · ${num(v.goodQps, 3)} QPS`;
        }}
      />
      <div className="pf-scan-focus">
        <div className="pf-scan-meter" data-warn={ratio < 1 || !score.meetsLatency || !withinBudget}>
          <span>已选并发 {selected} · 合格请求速率</span>
          <strong>
            {num(score.goodQps, 3)} <small>/ {num(required, 3)} QPS</small>
          </strong>
          <div>
            <i style={{ width: ratio * 100 + "%" }} />
          </div>
        </div>
        <div>
          <b>
            {!withinBudget
              ? `当前布局需要 ${nodes} 个节点，超过 ${w.budget} 个节点的上限。以下曲线仅供性能对照。`
              : minimum
                ? `已扫描档位中，最低达标并发为 ${minimum.concurrency}`
                : !fastest
                  ? "所有档位均超出时延上限"
                  : `已扫描的 ${points.length} 档均未同时满足时延和速率`}
          </b>
          {fastest && (
            <p>
              在 {w.percentile} 时延限制内，并发 {fastest.concurrency} 的合格请求速率最高，约{" "}
              {num(fastest.score.goodQps, 3)} QPS。
            </p>
          )}
        </div>
      </div>
      <div className="st-row pf-scan-actions">
        {highlight && highlight.concurrency !== selected && (
          <button className="st-text" type="button" onClick={() => select(highlight.concurrency)}>
            查看并发 {highlight.concurrency}
          </button>
        )}
        {selected !== w.concurrency && (
          <>
            <button type="button" className="st-text" onClick={() => select(w.concurrency)}>
              回到并发 {w.concurrency}
            </button>
            <button type="button" className="st-text" onClick={() => set({ ...w, concurrency: selected })}>
              用并发 {selected} 试算 <CornerDownLeft />
            </button>
          </>
        )}
      </div>
      <OperatorEvidence sources={pinned.sources} selected={selected} />
      <p>
        {w.output === 1 ? "只生成首字，按 TTFT 判定，无 TPOT" : "每条请求须同时满足 TTFT 和 TPOT"}
        ，合格请求数除以整批耗时。速率目标含 {w.reserve}% 预留。仅比较已模拟的闭环档位，未计全部服务开销。
        {data.link !== null && <>两池带宽固定为 {num(data.link, 3)} GiB/s，按目标最低净带宽假设。</>}
      </p>
    </section>
  );
}
