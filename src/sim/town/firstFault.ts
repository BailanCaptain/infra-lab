import { judgeWarGameSubmission } from "../wargame/judge";
import { getWarGameScenario } from "../wargame/scenarios";
import type { Report, Settings } from "./replay";

const scenario = getWarGameScenario("rank3-oom-ei0006");
// Arrival order in the merged file is not chronological. Preserve that order
// in the player's log, derive the replay and answer from device timestamps.
export function investigate({ utilization, source, cause }: Settings): Report {
  const logs = scenario.telemetryText.split("\n");
  const errors = logs.filter((line) => line.includes(" ERROR ") && line.includes("[Rank ")).sort();
  const first = errors[0]!;
  const rank = Number(/\[Rank (\d+)\]/.exec(first)![1]);
  const command = scenario.initialCommand.replace(
    /(--gpu-memory-utilization\s+)\S+/,
    (_, flag) => flag + (utilization / 100).toFixed(2),
  );
  const result = judgeWarGameSubmission({
    scenarioId: scenario.id,
    selectedOptionId: cause,
    commandText: command,
  });
  const sourceOK = source === rank;
  const checks = [
    { label: "首错卡", passed: sourceOK, detail: sourceOK ? first : "比较每卡第一条错误的时间戳。" },
    ...result.checks,
  ];
  const passed = sourceOK && result.passed;
  return {
    id: 5,
    passed,
    logs,
    checks,
    command,
    readings: [
      { name: "切池前预留", value: 100 - utilization, unit: "%" },
      {
        name: "判卷通过",
        value: checks.filter((c) => c.passed).length,
        unit: `/ ${checks.length}`,
        ok: passed,
      },
    ],
    // This is the incident trace followed by an optional corrected restart.
    // The current planner's headroom estimate is not an observed OOM event.
    trace: [
      { label: "原始启动 · 划分 KV", end: 1 },
      { label: `${first.slice(11, 23)} · 首条异常`, end: 2, outage: rank },
      { label: "其余卡等待建链", end: 3, outage: rank },
      passed ? { label: "修复演练 · 四塔复明", end: 4 } : { label: "等待定位与修复", end: 4, outage: rank },
    ],
    evidence: [
      `案例 ${scenario.code} · ${scenario.cardLabel} · ${scenario.version}`,
      "拖动时间轴可回看合并日志中的原始启动故障。修复判定使用同一模型、四卡拓扑和录图约束。",
      ...(passed ? [scenario.question.explanation] : []),
    ],
  };
}
