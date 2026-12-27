import type { AisBenchPerfReport } from "./aisBenchTypes";
import { GLM52_SYNTHETIC_JOBS } from "./glm52ChallengePreset";
import type { LaneStepFact, RequestLifecycleV2, RequestPhaseV2 } from "./workbenchContracts";
import type { RuntimeLoad } from "./workbenchSnapshots";
import {
  decodeLaneStepFact,
  findActiveFlatStepAt,
  queryLaneResourcesAt,
  resolveRequestPhaseAtClock,
  type WorkbenchPlayableSource,
} from "./workbenchV2Query";
import type { Axis, SweepInput } from "./workbenchV25Contracts";

export type AISBenchReport = AisBenchPerfReport;

/** Repeat the same 36 prompts with a contiguous long-document burst. Only
 * request lengths change. Admission, eviction and timing all come from the engine. */
export function runtimeJobs(
  maxLength: number,
  custom?: WorkbenchPlayableSource["deployment"]["jobs"],
  options?: {
    readonly preserveArrivals?: boolean;
    readonly prefillMaxLength?: number;
  },
): SweepInput["jobs"] {
  if (custom?.length) {
    return custom.map((j, i) => ({
      ...j,
      arrivalMs: options?.preserveArrivals ? j.arrivalMs : 0,
      sourceKey: `user:${i}`,
    }));
  }
  const prefillCap =
    options?.prefillMaxLength !== undefined
      ? Math.max(1, options.prefillMaxLength - 1)
      : Number.POSITIVE_INFINITY;
  return Array.from({ length: 72 }, (_, i) => {
    const job = GLM52_SYNTHETIC_JOBS[i % GLM52_SYNTHETIC_JOBS.length]!;
    const output = Math.min(job.output, Math.max(1, maxLength - 1));
    const input = Math.max(
      1,
      Math.min(maxLength - output, prefillCap, job.input + (i >= 36 && i < 60 ? 3072 : 0)),
    );
    return { arrivalMs: 0, input, output, sourceKey: `mix:${i}` };
  });
}
export const loadValue = (load: RuntimeLoad) => (load.kind === "closed" ? load.concurrency : load.qps);
export const runtimeAxis = (kind: RuntimeLoad["kind"], x: number): Axis =>
  kind === "closed" ? { kind, concurrency: x } : { kind, rate: x, burstiness: 1, clientCap: null };
export function loadSlots(kind: RuntimeLoad["kind"], value: number) {
  return [
    ...new Set([...(kind === "closed" ? [1, 4, 8, 16, 24, 32, 64] : [0.5, 1, 2, 4, 8, 12, 16]), value]),
  ].sort((a, b) => a - b);
}

type Bucket = "waiting" | "prefill" | "handoff" | "decode" | "running" | "preempted";
export type Population = Record<Bucket, RequestLifecycleV2[]>;

function classify(phase: RequestPhaseV2, pd: boolean, request: RequestLifecycleV2, t: number): Bucket | null {
  if (phase === "unarrived" || phase === "completed") return null;
  if (phase === "ingress-waiting" || phase === "local-reserved") return "waiting";
  if (!pd) return phase === "preempted" ? "preempted" : "running";
  if (phase === "transferring" || phase === "waiting-handoff") return "handoff";
  if (
    phase === "decode-reserved" ||
    phase === "decode" ||
    (phase === "waiting-peer" && t >= (request.networkEndMs ?? Infinity))
  )
    return "decode";
  return "prefill";
}

/** Every clock lookup starts from half-open lifecycle intervals. A lease, batch
 * member or historical transfer is never added as a second request. */
export function populationAt(src: WorkbenchPlayableSource, t: number) {
  const population: Population = {
    waiting: [],
    prefill: [],
    handoff: [],
    decode: [],
    running: [],
    preempted: [],
  };
  let arrived = 0,
    completed = 0;
  const inFlight: RequestLifecycleV2[] = [];
  for (const r of src.requests) {
    if (t < r.arrivalMs) continue;
    arrived++;
    if (t >= r.endMs) {
      completed++;
      continue;
    }
    const bucket = classify(resolveRequestPhaseAtClock(src.bundle, r, t), src.topology === "pd", r, t);
    if (bucket) {
      population[bucket].push(r);
      inFlight.push(r);
    }
  }
  return { population, arrived, completed, inFlight, count: arrived - completed };
}

export function stepTimes(src: WorkbenchPlayableSource) {
  const times = new Set<number>([0, src.playbackEndMs]);
  for (let i = 0; i < src.bundle.stepTimes.length; i += 4) times.add(src.bundle.stepTimes[i]!);
  return [...times].sort((a, b) => a - b);
}
export function nextStepAt(times: readonly number[], t: number) {
  return times.find((value) => value > t + 1e-6) ?? times.at(-1) ?? 0;
}

export function runtimeFacts(src: WorkbenchPlayableSource, clock: number) {
  const t = Math.max(0, Math.min(clock, src.playbackEndMs));
  const population = populationAt(src, t);
  const lanes = queryLaneResourcesAt(src, t).map((resource, i) => {
    const ld = src.bundle.lanes[i]!;
    const index = findActiveFlatStepAt(src.bundle, ld, t);
    const step = index === null ? null : decodeLaneStepFact(src, ld, index);
    const previous = index !== null && index > ld.stepOffset ? decodeLaneStepFact(src, ld, index - 1) : null;
    let lastPureDecode: LaneStepFact | null = null;
    if (index !== null && index > ld.stepOffset) {
      for (let k = index - 1; k >= ld.stepOffset; k--) {
        const cand = decodeLaneStepFact(src, ld, k);
        if (cand.members.length > 0 && cand.members.every((m) => m.phase === "decode")) {
          lastPureDecode = cand;
          break;
        }
      }
    }
    const name = resource.lane.instanceId;
    const assigned = (r: RequestLifecycleV2) =>
      r.assignedInstanceId === name && src.requestAssignedFlatLane[r.id] === i;
    const waiting = population.population.waiting.filter(assigned);
    const running =
      resource.role === "decode"
        ? population.population.decode.filter(
            (r) =>
              r.decodeInstanceId === name &&
              src.pdReservations.some(
                (p) => p.reqId === r.id && p.targetLane?.laneIndex === ld.lane.laneIndex,
              ),
          )
        : (resource.role === "mixed" ? population.population.running : population.population.prefill).filter(
            assigned,
          );
    const spans = src.pdReservations.filter(
      (p) =>
        p.sourceLane.instanceId === name &&
        p.sourceLane.laneIndex === ld.lane.laneIndex &&
        p.prefillEndMs <= t,
    );
    const handoffs = spans.filter((p) => population.population.handoff.some((r) => r.id === p.reqId));
    const lastDelivered = spans
      .filter((p) => p.transferEndMs !== null && p.transferEndMs <= t)
      .sort((a, b) => b.transferEndMs! - a.transferEndMs!)[0];
    const preemption = src.preemptions.findLast((e) => e.flatLaneIndex === i && e.timeMs <= t);
    const pct = step
      ? Math.min(1, (t - step.startMs) / Math.max(0.0001, step.computeEndMs - step.startMs))
      : 0;
    return {
      resource,
      step,
      previous,
      lastPureDecode,
      running,
      waiting,
      handoffs,
      lastDelivered,
      preemption,
      pct,
      name,
      ld,
    };
  });
  return { ...population, t, lanes, topology: src.topology, runId: src.identity.runId };
}
export type RuntimeFactSnapshot = ReturnType<typeof runtimeFacts>;
export type RuntimeLane = RuntimeFactSnapshot["lanes"][number];

export const durationOf = (s: LaneStepFact) => s.frameEndMs - s.startMs;

/** Bookmark actual scheduler decisions. Prefer an active transfer, or a full
 * mixed chunk immediately following pure decode, with KV pressure in view. */
export function representativeClock(src: WorkbenchPlayableSource) {
  let best = -Infinity,
    time = src.playbackEndMs * 0.4;
  const candidate = (t: number, score: number) => {
    if (score > best) {
      best = score;
      time = t;
    }
  };
  if (src.topology === "pd") {
    for (const p of src.pdReservations) {
      if (p.transferStartMs === null || p.transferEndMs === null) continue;
      const t = (p.transferStartMs + p.transferEndMs) / 2;
      const { population: g, count } = populationAt(src, t);
      const breadth = [g.waiting, g.prefill, g.handoff, g.decode].filter((a) => a.length).length;
      const busy = new Set(g.prefill.map((r) => r.assignedInstanceId)).size;
      const holding = g.handoff.some(
        (r) => resolveRequestPhaseAtClock(src.bundle, r, t) === "waiting-handoff",
      );
      candidate(t, count * 1000 + breadth * 100 + busy * 20 + (holding ? 10 : 0) + g.decode.length);
    }
  } else {
    const lane = src.bundle.lanes[0]!;
    let pure = false;
    for (let i = lane.stepOffset; i < lane.stepOffset + lane.stepCount; i++) {
      const step = decodeLaneStepFact(src, lane, i);
      const decoding = step.members.some((m) => m.phase === "decode");
      const chunk = step.members.some((m) => m.phase !== "decode");
      if (decoding && chunk) {
        const t = step.startMs + durationOf(step) * 0.44;
        const { count } = populationAt(src, t);
        const last = src.preemptions.findLast((e) => e.timeMs <= t);
        candidate(
          t,
          count * 100 +
            (pure ? 30 : 0) +
            (last ? 20 : 0) +
            (10 * step.scheduledTokens) / step.tokenBudget -
            (last ? (t - last.timeMs) / src.playbackEndMs : 0),
        );
      }
      pure = decoding && !chunk;
    }
  }
  return time;
}
