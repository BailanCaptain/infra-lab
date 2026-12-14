import { planSettings, qwenBreakdown } from "../../src/sim/pareto/a3/forwardReplay";
import { forwardRevision, forwardTraces, traceStats } from "../../src/sim/pareto/a3/forwardWindows";
import { kernelRevision } from "../../src/sim/pareto/a3/kernels";

export function auditWindows() {
  if (forwardRevision !== kernelRevision) throw Error("算子和轨迹版本不一致");
  const comparisons = forwardTraces
    .filter((t) => t.model === planSettings.model)
    .map((t) => qwenBreakdown(t));
  return {
    revision: forwardRevision,
    unit: "us",
    assumptions: planSettings,
    scope:
      "单 rank 的相邻注意力起点。假设 BF16 TP16，解码 16 行各 4096 上下文。有效序列、部署版本、设备和微基准是否独立均未核实。条件列使用轨迹结构，只用于解释误差。",
    traces: forwardTraces.map((t) => ({ ...t, stats: traceStats(t) })),
    comparisons,
  };
}
export function printWindows(r: ReturnType<typeof auditWindows>) {
  const fmt = (x: number) => Number(x.toFixed(2));
  console.log(r.scope);
  console.table(
    r.traces.map((t) => ({
      模型: t.model,
      阶段: t.phase,
      行: t.tokens,
      片段: t.stats.n,
      均值μs: fmt(t.stats.mean / 1e3),
      中位μs: fmt(t.stats.median / 1e3),
      最慢μs: fmt(t.stats.max / 1e3),
      通信行: t.commRows,
      通信区间: t.distinctComm,
      通信并集ms: fmt(t.commNs / 1e6),
      重叠ms: fmt(t.overlapNs / 1e6),
    })),
  );
  for (const c of r.comparisons) {
    console.log(
      "Qwen3-32B",
      c.phase,
      "· μs / 片段。基线未单列 KV 写入。条件列仅替换有同形状微基准的项和预填充集合通信。",
    );
    console.table(
      c.rows.map((s) => ({
        分项: s.label,
        实测: fmt(s.actual),
        基线: fmt(s.baseline),
        条件: fmt(s.conditional),
        替换: s.changed ? "是" : "",
        基线减实测: fmt(s.baseline - s.actual),
      })),
    );
    console.table(
      (["baseline", "conditional"] as const).map((k) => ({
        比较: k,
        实测: fmt(c.target),
        估计: fmt(c[k].us),
        "总偏差 %": fmt(c[k].errorPercent),
        "分项绝对差之和 / 实测 %": fmt(c[k].absoluteComponentPercent),
      })),
    );
  }
}
