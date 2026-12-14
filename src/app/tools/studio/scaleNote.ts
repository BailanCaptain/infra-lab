import type { assessScale } from "../../../sim/pareto/a3/serviceWindow";
import { compactNumber as num } from "./perfFormat";

type Trial = ReturnType<typeof assessScale>["groups"][number];
export function scaleNote(trial: Trial) {
  const row = trial.selected;
  switch (trial.reason) {
    case "over-budget":
      return "当前部署已超出节点上限。增加实例会继续超出上限。";
    case "no-room":
      return "节点上限内无法再放下一个完整实例。";
    case "latency":
      return "节点上限内没有方案同时满足时延分位数要求并完成达标请求。";
    case "sufficient":
      return "当前方案的时延和达标请求速率已满足本轮目标，暂不加节点。";
    case "served":
      return "按这批请求的到达节奏，当前方案全部达标。需提高到达速率才能检验预留。";
    case "no-gain":
      return "本轮增加实例没有改善达标请求表现，保留当前规模。";
  }
  const target = trial.requiredQps;
  const direction = trial.choice === "prefill" ? "Prefill" : "Decode";
  const diff = row!.score.pass - trial.scenarios[0]!.score.pass;
  const change =
    trial.reason === "more-served"
      ? diff > 0
        ? "有 " + num(diff) + " 条额外请求达标"
        : "可满足时延分位数要求"
      : "达标请求速率为 " +
        num(row!.score.goodQps, 3) +
        " QPS，" +
        (trial.reason === "reaches-rate" ? "达到" : "仍低于") +
        "含预留的 " +
        num(target!, 3) +
        " QPS";
  return (
    "优先验证增加一个 " +
    direction +
    " 实例。" +
    row!.P +
    "P + " +
    row!.D +
    "D 占用 " +
    row!.nodes +
    " 个节点，" +
    change +
    "。"
  );
}
