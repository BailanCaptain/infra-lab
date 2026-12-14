import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { defaultLoad, type Workload } from "./performance";

const fields = [
  ["input", "输入长度", "token"],
  ["output", "输出长度", "token"],
  ["qps", "请求速率", "QPS"],
  ["budget", "节点上限", "台"],
  ["first", "TTFT 上限", "ms"],
  ["next", "TPOT 上限", "ms"],
  ["reserve", "吞吐预留", "%"],
  ["concurrency", "单实例并发", "请求"],
] as const;

export function ServiceGoals({
  w,
  set,
  split,
  multiple,
}: {
  w: Workload;
  set: (w: Workload) => void;
  split: boolean;
  multiple: boolean;
}) {
  return (
    <section className="st-goals" aria-label="服务负载与时延目标">
      <div className="st-row">
        <strong>
          <SlidersHorizontal />
          服务目标
        </strong>
        <button type="button" className="st-text" onClick={() => set(defaultLoad)}>
          <RotateCcw />
          恢复示例
        </button>
      </div>
      <div className="st-load">
        {fields.map(([key, label, unit]) => (
          <label key={key}>
            {key === "concurrency" && (split || multiple) ? "回放总并发" : label}
            <span>
              <input
                type="number"
                aria-label={key === "concurrency" && (split || multiple) ? "回放总并发" : label}
                min={key === "reserve" ? 0 : key === "qps" || key === "first" || key === "next" ? 0.001 : 1}
                step={key === "reserve" || key === "qps" || key === "first" || key === "next" ? "any" : 1}
                value={Number.isFinite(w[key]) ? w[key] : ""}
                onChange={(e) => {
                  set({ ...w, [key]: e.target.valueAsNumber });
                }}
              />
              {unit}
            </span>
          </label>
        ))}
      </div>
      <div className="st-row st-targets">
        <div className="mc-options">
          {(["P50", "P95"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={v === w.percentile}
              onClick={() => set({ ...w, percentile: v })}
            >
              {v}
            </button>
          ))}
        </div>
        {split ? (
          <small>P/D 实例按独占节点计算</small>
        ) : (
          <label>
            <input
              type="checkbox"
              checked={w.isolated}
              onChange={(e) => set({ ...w, isolated: e.target.checked })}
            />
            每个副本独占一个节点
          </label>
        )}
      </div>
    </section>
  );
}
