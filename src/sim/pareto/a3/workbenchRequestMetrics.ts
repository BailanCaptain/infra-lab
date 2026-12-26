import type { RequestLifecycleV2, RequestPhaseV2 } from "./workbenchContracts";
import {
  decodeLaneStepFact,
  findActiveFlatStepAt,
  resolvePdHandoffWaitSpans,
  type WorkbenchPlayableSource,
} from "./workbenchV2Query";

const names = {
  "ingress-waiting": "入口排队",
  "local-reserved": "等批预算",
  prefill: "Prefill",
  preempted: "抢占等待",
  rebuild: "重算",
  "waiting-handoff": "等 D 准入",
  "link-wait": "等 RDMA 链路",
  transferring: "RDMA",
  "decode-reserved": "等 D 调度",
  decode: "首词计算",
  "waiting-peer": "等同步",
  gateway: "网关",
  other: "未归类",
  stream: "Decode",
} as const;
type Kind = keyof typeof names;
export interface RequestSegment {
  kind: Kind;
  label: string;
  start: number;
  end: number;
  ms: number;
  wait: boolean;
}

/** All offsets are relative to the client send time, in ms. Split at the
 * first write even when the first decode step runs on another machine. */
export function requestMetrics(src: WorkbenchPlayableSource, request: RequestLifecycleV2) {
  const r = request;
  const ttft = r.firstTokenMs - r.arrivalMs,
    e2e = r.endMs - r.arrivalMs;
  const decode = r.endMs - r.firstTokenMs;
  const tpot = r.outputTokens > 1 ? decode / (r.outputTokens - 1) : null;
  const reservation = src.pdReservations.find((p) => p.reqId === r.id);
  const route = src.pdGateway?.decisions.find((d) => d.requestId === r.id && d.phase === "prefill");
  const parts: RequestSegment[] = [];
  let cursor = 0;
  function append(kind: Kind, until: number) {
    const end = Math.min(ttft, until - r.arrivalMs);
    if (end <= cursor) return;
    const last = parts.at(-1);
    if (last?.kind === kind) {
      last.ms = end - last.start;
      last.end = end;
    } else
      parts.push({
        kind,
        label: names[kind],
        start: cursor,
        end,
        ms: end - cursor,
        wait: kind.includes("wait") || kind.includes("reserved") || kind === "preempted",
      });
    cursor = end;
  }
  // Routing is usually an instantaneous decision. Never charge a fictional network RTT.
  if (route) append("gateway", route.timeMs);
  for (const span of r.spans) {
    if (span.startMs >= r.firstTokenMs) break;
    const kind: RequestPhaseV2 = span.phase;
    if (kind === "unarrived" || kind === "completed") continue;
    append("other", span.startMs);
    if (kind === "waiting-handoff") {
      const waitSpans = resolvePdHandoffWaitSpans(src, r.id);
      if (waitSpans.length > 0) {
        for (const ws of waitSpans) {
          const segStart = Math.max(span.startMs, ws.startMs);
          const segEnd = Math.min(span.endMs, ws.endMs);
          if (segEnd <= segStart + 1e-12) continue;
          if (segStart > r.arrivalMs + cursor + 1e-9) append("waiting-handoff", segStart);
          append(ws.kind === "link-busy" ? "link-wait" : "waiting-handoff", segEnd);
        }
        append("waiting-handoff", span.endMs);
      } else if (reservation?.targetReserveMs != null) {
        append(kind, Math.min(span.endMs, reservation.targetReserveMs));
        append("link-wait", span.endMs);
      } else append(kind, span.endMs);
    } else append(kind, span.endMs);
  }
  append("other", r.firstTokenMs);
  const worst = parts.filter((s) => s.wait).sort((a, b) => b.ms - a.ms)[0];
  const dominant = parts.reduce<RequestSegment | undefined>((a, b) => (!a || b.ms > a.ms ? b : a), undefined);
  const time = r.writeEvents.length ? r.writeEvents.map((e) => e.timeMs) : r.writeTimestampsMs;
  const intervals = time.slice(1).map((t, i) => ({
    start: time[i]! - r.arrivalMs,
    end: t - r.arrivalMs,
    ms: t - time[i]!,
    write: r.writeEvents[i + 1],
  }));
  const max = intervals.reduce<(typeof intervals)[number] | undefined>(
    (a, b) => (!a || b.ms > a.ms ? b : a),
    undefined,
  );
  const peak = max ? peakStep(src, r, max) : null;
  const stream: RequestSegment = {
    kind: "stream",
    label: names.stream,
    start: ttft,
    end: e2e,
    ms: decode,
    wait: false,
  };
  return {
    request: r,
    ttft,
    e2e,
    tpot,
    decode,
    parts,
    stream,
    worst,
    dominant,
    intervals,
    peak,
    reservation,
    route,
  };
}
export type RequestMetrics = ReturnType<typeof requestMetrics>;

function peakStep(
  src: WorkbenchPlayableSource,
  r: RequestLifecycleV2,
  peak: {
    start: number;
    end: number;
    ms: number;
    write: RequestLifecycleV2["writeEvents"][number] | undefined;
  },
) {
  const lane = peak.write?.lane;
  const ld = src.bundle.lanes.find(
    (l) => l.lane.instanceId === lane?.instanceId && l.lane.laneIndex === lane.laneIndex,
  );
  const at = r.arrivalMs + peak.end;
  const index = ld ? findActiveFlatStepAt(src.bundle, ld, at - Math.min(1e-5, peak.ms / 2)) : null;
  const step = ld && index !== null ? decodeLaneStepFact(src, ld, index) : null;
  const valid = step?.stepIndex === peak.write?.stepIndex && step?.members.some((m) => m.reqId === r.id);
  return {
    ...peak,
    stepIndex: peak.write?.stepIndex,
    seekMs: valid && step ? (step.startMs + step.computeEndMs) / 2 : Math.max(r.arrivalMs, at - 1e-5),
    mixed: !!(
      valid &&
      step?.members.some((m) => m.phase !== "decode") &&
      step.members.some((m) => m.phase === "decode")
    ),
  };
}

export function samplePosition(
  values: readonly (number | null)[],
  value: number | null,
  p50: number | null,
  p99: number | null,
) {
  if (value === null || p50 === null || p99 === null) return null;
  const valid = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const less = valid.filter((v) => v < value).length;
  const ties = valid.filter((v) => v === value).length;
  const percentile = valid.length > 1 ? (100 * (less + Math.max(0, ties - 1) / 2)) / (valid.length - 1) : 50;
  // Extend the plotted range for requests outside [P50,P99] instead of pinning them to a percentile.
  const lo = Math.min(p50, value),
    hi = Math.max(p99, value);
  const x = (n: number) => (hi === lo ? 0.5 : (n - lo) / (hi - lo));
  return { value, p50, p99, percentile, x: x(value), median: x(p50), tail: x(p99) };
}

export type TtftAttributionCategory =
  | "p-queue"
  | "prefill"
  | "d-admission"
  | "link-wait"
  | "transfer"
  | "d-first-step";

export interface TtftBreakdownMs {
  readonly pQueue: number;
  readonly ingressWaiting: number;
  readonly localReserved: number;
  readonly prefill: number;
  readonly dAdmission: number;
  readonly linkWait: number;
  readonly transfer: number;
  readonly dFirstStep: number;
  readonly total: number;
}

export interface RunTtftAttribution {
  readonly topology: "pd" | "mixed";
  readonly p95Ms: number;
  readonly p95ContributorReqIds: readonly number[];
  readonly p95Breakdown: TtftBreakdownMs;
  readonly dominantCategory: TtftAttributionCategory;
  readonly dominantLabel: string;
  readonly p95CauseTag: string;
  readonly exceedingCount: number;
  readonly exceedingBreakdown: TtftBreakdownMs | null;
  readonly exceedingDominantCategory: TtftAttributionCategory | null;
  readonly kneeLabel: string;
  readonly kneeDetail: string;
}

const runAttributionCache = new WeakMap<WorkbenchPlayableSource, Map<string, RunTtftAttribution>>();

function emptyBreakdown(): {
  pQueue: number;
  ingressWaiting: number;
  localReserved: number;
  prefill: number;
  dAdmission: number;
  linkWait: number;
  transfer: number;
  dFirstStep: number;
  total: number;
} {
  return {
    pQueue: 0,
    ingressWaiting: 0,
    localReserved: 0,
    prefill: 0,
    dAdmission: 0,
    linkWait: 0,
    transfer: 0,
    dFirstStep: 0,
    total: 0,
  };
}

function accumulateWeighted(
  acc: ReturnType<typeof emptyBreakdown>,
  parts: readonly RequestSegment[],
  weight: number,
): void {
  for (const seg of parts) {
    const w = seg.ms * weight;
    acc.total += w;
    switch (seg.kind) {
      case "ingress-waiting":
        acc.ingressWaiting += w;
        acc.pQueue += w;
        break;
      case "local-reserved":
      case "preempted":
        acc.localReserved += w;
        acc.pQueue += w;
        break;
      case "prefill":
      case "rebuild":
      case "waiting-peer":
        acc.prefill += w;
        break;
      case "waiting-handoff":
        acc.dAdmission += w;
        break;
      case "link-wait":
        acc.linkWait += w;
        break;
      case "transferring":
        acc.transfer += w;
        break;
      case "decode-reserved":
      case "decode":
        acc.dFirstStep += w;
        break;
      default:
        break;
    }
  }
}

function pickDominantCategory(b: TtftBreakdownMs): TtftAttributionCategory {
  const entries: readonly (readonly [TtftAttributionCategory, number])[] = [
    ["p-queue", b.pQueue],
    ["prefill", b.prefill],
    ["d-admission", b.dAdmission],
    ["link-wait", b.linkWait],
    ["transfer", b.transfer],
    ["d-first-step", b.dFirstStep],
  ];
  let best: TtftAttributionCategory = "p-queue";
  let bestVal = -1;
  for (const [cat, val] of entries) {
    if (val > bestVal) {
      best = cat;
      bestVal = val;
    }
  }
  return best;
}

function describeCategory(
  topology: "pd" | "mixed",
  category: TtftAttributionCategory,
  breakdown: TtftBreakdownMs,
): { readonly dominantLabel: string; readonly p95CauseTag: string } {
  if (topology === "mixed") {
    if (category === "prefill") {
      return { dominantLabel: "混批预填分块计算", p95CauseTag: "预填分块主因 ↑" };
    }
    return { dominantLabel: "混批入口排队", p95CauseTag: "混批排队主因 ↑" };
  }
  switch (category) {
    case "p-queue":
      return {
        dominantLabel:
          breakdown.ingressWaiting > breakdown.localReserved ? "P 侧入口排队" : "P 侧等批预算排队",
        p95CauseTag: "P 侧排队主因 ↑",
      };
    case "prefill":
      return { dominantLabel: "P 侧预填计算", p95CauseTag: "P 侧计算主因 ↑" };
    case "d-admission":
      return { dominantLabel: "等 D 空槽 / KV 准入", p95CauseTag: "等 D 空槽主因 ↑" };
    case "link-wait":
      return { dominantLabel: "跨机 RDMA 链路排队", p95CauseTag: "跨机链路排队 ↑" };
    case "transfer":
      return { dominantLabel: "跨机 RDMA 传输", p95CauseTag: "RDMA 传输主因 ↑" };
    case "d-first-step":
      return { dominantLabel: "D 侧首步解码调度", p95CauseTag: "D 侧首步主因 ↑" };
  }
}

function describeKnee(
  topology: "pd" | "mixed",
  category: TtftAttributionCategory,
): { readonly kneeLabel: string; readonly kneeDetail: string } {
  if (topology === "mixed") {
    return {
      kneeLabel: "混批饱和",
      kneeDetail: "吞吐趋平，混批排队与单步拉伸使 Goodput 骤降",
    };
  }
  switch (category) {
    case "p-queue":
      return {
        kneeLabel: "P 侧排队超标",
        kneeDetail: "吞吐趋平，P 侧排队拖高 TTFT 使 Goodput 骤降",
      };
    case "prefill":
      return {
        kneeLabel: "P 侧算力见顶",
        kneeDetail: "吞吐趋平，长输入预填计算超标使 Goodput 骤降",
      };
    case "d-admission":
      return {
        kneeLabel: "D 槽位饱和",
        kneeDetail: "吞吐见顶，等 D 空槽超标使 Goodput 骤降",
      };
    case "link-wait":
    case "transfer":
      return {
        kneeLabel: "RDMA 链路饱和",
        kneeDetail: "吞吐见顶，跨机链路排队拖高 TTFT 使 Goodput 骤降",
      };
    case "d-first-step":
      return {
        kneeLabel: "D 侧首步超标",
        kneeDetail: "吞吐趋平，D 侧首步调度拉长 TTFT 使 Goodput 骤降",
      };
  }
}

/**
 * Computes full-run statistical TTFT attribution strictly from `src.requests` (never from any
 * playback clock instant `t`). Uses exact linear-interpolated P95 contributors for the P95 cause
 * and all TTFT SLO-exceeding requests for the throughput knee explanation.
 */
export function summarizeRunTtftAttribution(
  src: WorkbenchPlayableSource,
  sloTtftMs: number | null,
): RunTtftAttribution {
  let byKey = runAttributionCache.get(src);
  if (!byKey) {
    byKey = new Map();
    runAttributionCache.set(src, byKey);
  }
  const cacheKey = sloTtftMs === null ? "none" : String(sloTtftMs);
  const cached = byKey.get(cacheKey);
  if (cached) return cached;

  const sorted = [...src.requests]
    .map((r) => ({ req: r, ttft: r.firstTokenMs - r.arrivalMs }))
    .filter((x) => Number.isFinite(x.ttft) && x.ttft >= 0)
    .sort((a, b) => a.ttft - b.ttft || a.req.id - b.req.id);

  const p95Acc = emptyBreakdown();
  const contributorReqIds: number[] = [];
  let p95Ms = 0;

  if (sorted.length > 0) {
    const pos = 0.95 * (sorted.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    const frac = pos - lo;
    const loItem = sorted[lo]!;
    const hiItem = sorted[hi]!;
    if (lo === hi) {
      p95Ms = loItem.ttft;
      contributorReqIds.push(loItem.req.id);
      accumulateWeighted(p95Acc, requestMetrics(src, loItem.req).parts, 1);
    } else {
      const wLo = 1 - frac;
      const wHi = frac;
      p95Ms = loItem.ttft * wLo + hiItem.ttft * wHi;
      contributorReqIds.push(loItem.req.id, hiItem.req.id);
      accumulateWeighted(p95Acc, requestMetrics(src, loItem.req).parts, wLo);
      accumulateWeighted(p95Acc, requestMetrics(src, hiItem.req).parts, wHi);
    }
  }

  const p95Breakdown: TtftBreakdownMs = Object.freeze({ ...p95Acc });
  const dominantCategory = pickDominantCategory(p95Breakdown);
  const { dominantLabel, p95CauseTag } = describeCategory(src.topology, dominantCategory, p95Breakdown);

  const exceedingItems = sloTtftMs !== null ? sorted.filter((x) => x.ttft > sloTtftMs) : [];
  let exceedingBreakdown: TtftBreakdownMs | null = null;
  let exceedingDominantCategory: TtftAttributionCategory | null = null;
  if (exceedingItems.length > 0) {
    const exAcc = emptyBreakdown();
    const w = 1 / exceedingItems.length;
    for (const item of exceedingItems) {
      accumulateWeighted(exAcc, requestMetrics(src, item.req).parts, w);
    }
    exceedingBreakdown = Object.freeze({ ...exAcc });
    exceedingDominantCategory = pickDominantCategory(exceedingBreakdown);
  }

  const kneeCat = exceedingDominantCategory ?? dominantCategory;
  const { kneeLabel, kneeDetail } = describeKnee(src.topology, kneeCat);

  const result: RunTtftAttribution = Object.freeze({
    topology: src.topology,
    p95Ms,
    p95ContributorReqIds: Object.freeze(contributorReqIds),
    p95Breakdown,
    dominantCategory,
    dominantLabel,
    p95CauseTag,
    exceedingCount: exceedingItems.length,
    exceedingBreakdown,
    exceedingDominantCategory,
    kneeLabel,
    kneeDetail,
  });
  byKey.set(cacheKey, result);
  return result;
}
