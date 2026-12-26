import type { PdGatewayPolicy } from "../../../sim/pareto/a3/pdEvents";
import type { StepOpFamily } from "../../../sim/pareto/a3/stepLayerClock";
import type { ScoreInstanceStateV25 } from "../../../sim/pareto/a3/workbenchV25Contracts";

/* ==========================================================================
   V25 Stage 02 Live Runtime Score — Copy, Labels & Terminology Truth Source
   ========================================================================== */

export const GATEWAY_POLICY_LABELS_V25: Readonly<Record<PdGatewayPolicy | "legacy-greedy", string>> =
  Object.freeze({
    "round-robin-proxy": "轮询 Proxy",
    "motor-kv-aware": "KV 感知均衡（教学模型）",
    "legacy-greedy": "兼容贪心基线",
  });

export const GATEWAY_POLICY_SHORT_LABELS_V25: Readonly<Record<PdGatewayPolicy, string>> = Object.freeze({
  "round-robin-proxy": "轮询 Proxy",
  "motor-kv-aware": "KV 感知均衡（教学模型）",
});

export const INSTANCE_STATE_LABELS_V25: Readonly<Record<ScoreInstanceStateV25, string>> = Object.freeze({
  prefill: "预填",
  decode: "解码",
  mixed: "混批",
  holding: "押留",
  transferring: "搬运",
  idle: "空闲",
});

export const SCORE_MODE_LABELS_V25 = Object.freeze({
  fleet: "N Reqs",
  follow: "1 Req",
  isolatedCompare: "独占对照",
} as const);

export const MOONCAKE_EVENT_LABELS_V25 = Object.freeze({
  read: "D→P READ",
  payload: "P⇒D KV 载荷",
  ack: "D→P ACK 释放源块",
} as const);

export const OP_FAMILY_CHAIN_LABELS_V25: Readonly<Record<StepOpFamily, string>> = Object.freeze({
  proj: "融合投影",
  index: "索引复用",
  state: "状态更新",
  att: "稀疏注意力",
  route: "Top-8 路由",
  up: "专家投影",
  ffn: "专家 FFN",
  comm: "归约",
  out: "词表输出",
});

export const LIVE_SCORE_COPY_V25 = Object.freeze({
  stageTitle: "02 运行现场",
  emptyNoRunTitle: "暂无可回放运行现场",
  emptyNoRunHint: "请先在 01 部署落卡完成配置校验，或在 03 性能与 AISBench 选择一个已算负载点。",
  followTraceBadge: "原负载内追踪",
  isolatedBaselineLabel: "独占重跑基线（同 ms/px）",
  isolatedDiffCaption: "两次运行之差（不全部归为调度开销）",
  uncollectedKvLabel: "未采集",
  physicalBlocksButtonLabel: "查看物理块区间",
  slotLeasesTitle: "当前序列槽租约",
  queueSearchTitle: "排队请求列表",
  queueSearchPlaceholder: "搜索请求编号，如 #17 或 17",
  subPixelZoomHint: "点击原位缩放至事件 ±25% 毫秒透镜",
  lensBackHint: "Esc 按层退回",
  rulerNotReachedWait: "已等",
  rulerNotReachedElapsed: "已用",
  rulerInProgressTag: "进行中",
  rulerSettledTag: "结算",
  rulerTpotEmpty: "—",
  handoffWaitLabels: Object.freeze({
    behindOtherHeads: "排在其他队首后",
    linkBusyByOthers: "链路搬运他人载荷",
    blockedAtHeadByTarget: "队首被目标槽/KV 挡住",
    uncovered: "未归因间隙",
  }),
});

export function formatGatewayPolicyLabelV25(
  policy: PdGatewayPolicy | "legacy-greedy" | null | undefined,
): string {
  if (!policy) return "未启用网关";
  return GATEWAY_POLICY_LABELS_V25[policy] ?? policy;
}

export function formatDurationSmartV25(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return "—";
  if (Math.abs(ms) >= 1000) return `${(ms / 1000).toFixed(3)} s`;
  if (Math.abs(ms) >= 1) return `${ms.toFixed(3)} ms`;
  return `${(ms * 1000).toFixed(1)} µs`;
}

export function formatOpChainTitleV25(
  family: StepOpFamily,
  reusedIndexFrom?: number | null,
  selectedExperts?: number | null,
): string {
  if (family === "index" && reusedIndexFrom !== null && reusedIndexFrom !== undefined) {
    return `L${reusedIndexFrom} 索引复用`;
  }
  if (family === "route" && selectedExperts !== null && selectedExperts !== undefined) {
    return `Top-${selectedExperts} 路由`;
  }
  return OP_FAMILY_CHAIN_LABELS_V25[family] ?? family;
}
