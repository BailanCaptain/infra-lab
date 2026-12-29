import {
  buildLayerExecution,
  kvDtypeBytes,
  resolveLayerOpWeightBytes,
  weightPrecisionBytes,
} from "../../modelspec/layerExecution";
import type { CompiledLayerSlice, CompiledStepOperation } from "./stepLayerClock";
import type { RankBinding } from "./workbenchContracts";
import { expertDispatch } from "./workbenchExpertDispatch";
import type { RuntimeLane } from "./workbenchRuntime";
import type { WorkbenchPlayableSource } from "./workbenchV2Query";

const bands = ["attention", "reduce", "router", "dispatch", "ffn", "combine", "other"] as const;
export type Band = (typeof bands)[number];
function bandFor(op: CompiledStepOperation): Band {
  if (op.isVocabHead) return "other";
  if (op.opPhase === "moe_dispatch" || op.semanticOp === "mc2_dispatch") return "dispatch";
  if (op.opPhase === "moe_combine" || op.semanticOp === "mc2_combine") return "combine";
  if (op.family === "comm") return op.opPhase === "attn_out" || op.opPhase === "attn_in" ? "reduce" : "other";
  if (op.family === "route") return "router";
  if (op.family === "up" || op.family === "ffn") return "ffn";
  return "attention";
}

export function splitLayerClock(slice: CompiledLayerSlice) {
  const pieces = bands.map((key) => ({ key, ops: slice.operations.filter((o) => bandFor(o) === key) }));
  return pieces.map(({ key, ops }) => ({
    key,
    ops,
    ms: ops.reduce((s, o) => s + o.durationMs, 0),
    bytes: ops.reduce((s, o) => s + (o.payloadBytes ?? 0) * o.callCount, 0),
  }));
}

/** Project expert work onto the existing synchronous FFN slice. No modeled
 * imbalance, shared expert, or idle time is ever added to the operator bill. */
export function rankTimes(weights: readonly number[], syncMs: number) {
  const max = Math.max(0, ...weights);
  const barrierNs = Math.round(syncMs * 1e6);
  return weights.map((w) => {
    const computeNs = max ? Math.round((barrierNs * w) / max) : barrierNs;
    return { computeNs, waitNs: barrierNs - computeNs, barrierNs };
  });
}

function cardGroups(bindings: readonly RankBinding[]) {
  const grouped = new Map<string, RankBinding[]>();
  for (const b of bindings) {
    const key = `${b.physicalHostId}-${b.cardIndex}`;
    const list = grouped.get(key) ?? [];
    list.push(b);
    grouped.set(key, list);
  }
  return [...grouped.values()];
}

export function operatorFacts(src: WorkbenchPlayableSource, lane: RuntimeLane, slice: CompiledLayerSlice) {
  const step = lane.step;
  if (!step) throw new Error("当前无运行批次");
  const { model, roles, rankBindings } = src.deployment;
  const role = roles.find((r) => r.role === lane.ld.role)!;
  const { spec } = model,
    layer = spec.layers[slice.layerIndex]!,
    mlp = layer.mlp;
  const tokens = step.scheduledTokens;
  const bindings = rankBindings.filter((b) => b.instanceId === lane.name);
  const byCard = cardGroups(bindings);
  const summary = role.plan.inputSummary;
  const ep = role.enableEp ? summary.epWorldSize : 1;
  const effectivePrec = summary.effectiveWeightPrecision || summary.weightPrecision;
  const weightBytes = weightPrecisionBytes(effectivePrec);
  const staticNoMoe = /MoE.*(?:FP16|BF16)/i.test(effectivePrec);
  const expertWeightBytes = staticNoMoe ? 2 : weightBytes;
  const quantLayerEntry = role.plan.quantPrecisionMap?.layers[slice.layerIndex];
  const moduleWeightBytes = quantLayerEntry
    ? (opKey: string) => resolveLayerOpWeightBytes(quantLayerEntry, opKey)
    : undefined;
  const kvBytes = kvDtypeBytes(summary.kvCacheDtype, role.plan.wave4Arch.hasMla);
  const plan = buildLayerExecution(spec, slice.layerIndex, {
    phase: step.members.every((m) => m.phase === "decode") ? "decode" : "prefill",
    prefillTokens: tokens,
    decodeBatch: tokens,
    contextLen: Math.max(1, ...step.members.map((m) => m.prefixBefore)),
    tp: role.tpSize,
    ep,
    dp: role.dpSize,
    pp: role.ppSize,
    pcp: summary.pcpSize,
    dcp: summary.dcpSize,
    enableSharedExpertDp: Boolean(summary.enableSharedExpertDp),
    weightBytes,
    expertWeightBytes,
    moduleWeightBytes,
    kvBytes,
    kvCacheDtype: summary.kvCacheDtype,
  });
  const projection = plan.steps.find((o) => !o.isCommStep && o.opId.endsWith("attn.o_proj"));
  const a = layer.attention;
  const headWidth =
    a.kind === "linear_kda"
      ? (a.linearNumValueHeads ?? a.numHeads) * (a.linearValueHeadDim ?? a.headDim)
      : a.numHeads * (a.vHeadDim ?? a.headDim);
  const dims = {
    tokens,
    headWidth,
    localWidth: Math.ceil(headWidth / role.tpSize),
    hidden: spec.hidden,
    weight: projection?.weightShape,
    output: projection?.localOutputShape,
  };
  const split = splitLayerClock(slice);
  const totals = Object.fromEntries(split.map((x) => [x.key, x.ms])) as Record<Band, number>;
  const commMs = slice.operations.reduce((n, o) => n + (o.family === "comm" ? o.durationMs : 0), 0);
  const seed =
    ((step.stepIndex + 1) * 1009 + (slice.layerIndex + 1) * 7919 + (lane.ld.flatLaneIndex + 1) * 37) >>> 0;
  // Without EP the teaching stripes count logical routing work, not exclusive shard ownership.
  const route =
    mlp.kind === "moe"
      ? expertDispatch(tokens, mlp.numExperts, mlp.topK, role.enableEp ? ep : bindings.length, seed)
      : null;
  const shared = mlp.kind === "moe" ? mlp.numSharedExperts : 0;
  const indexOf = (b: RankBinding) => (role.enableEp ? b.memory.ep : bindings.indexOf(b));
  const weights = bindings.map((b) =>
    route && role.enableEp ? (route.bins[indexOf(b)]?.total ?? 0) + (tokens * shared) / bindings.length : 1,
  );
  const times = rankTimes(weights, totals.ffn);
  const cards = byCard.map((group, i) => {
    const ranks = group.map((b) => ({
      ...times[bindings.indexOf(b)]!,
      binding: b,
      bin: route?.bins[indexOf(b)],
    }));
    const bins = ranks.flatMap((r) => (r.bin ? [r.bin] : []));
    const experts = bins.flatMap((b) =>
      Array.from({ length: b.count }, (_, j) => ({
        id: b.startExpert + j,
        count: route!.counts[b.startExpert + j]!,
      })),
    );
    const total = bins.reduce((s, b) => s + b.total, 0);
    const from = byCard.map((srcGroup) =>
      srcGroup.reduce((s, b) => s + bins.reduce((n, bin) => n + (bin.from[indexOf(b)] ?? 0), 0), 0),
    );
    const computeNs = Math.max(...ranks.map((r) => r.computeNs));
    const active = experts.filter((e) => e.count > 0).length;
    const remote = total - (from[i] ?? 0);
    return { index: i, card: group[0]!.cardIndex, ranks, experts, total, from, computeNs, active, remote };
  });
  const slow = cards.reduce((a, b) => (a.computeNs >= b.computeNs ? a : b));
  const meanRankMs = times.reduce((s, t) => s + t.computeNs, 0) / times.length / 1e6;
  const allocated = step.members.reduce((n, m) => n + Math.max(0, m.blocksDuring - m.blocksBefore), 0);
  // PD reserves pages before execution. Intersect this step's written token
  // interval with live physical allocations instead of counting new leases.
  const written: number[] = [],
    retained: number[] = [];
  for (const allocation of src.kvBlockAllocations) {
    if (
      allocation.flatLaneIndex !== lane.ld.flatLaneIndex ||
      allocation.allocMs > step.startMs ||
      allocation.freeMs <= step.startMs
    )
      continue;
    const member = step.members.find((m) => m.reqId === allocation.reqId);
    const first = member ? Math.floor(member.prefixBefore / role.blockSizeTokens) : 0;
    const end = member ? Math.ceil(member.processedAfter / role.blockSizeTokens) : 0;
    allocation.blockIds.forEach((id, i) => {
      const logical = i + allocation.firstLogicalBlock;
      (logical >= first && logical < end ? written : retained).push(id);
    });
  }
  const pages = [...written.slice(0, 3), ...retained, ...written.slice(3)].slice(0, 7);
  const peakExpert = slow.experts.reduce<(typeof slow.experts)[number] | undefined>(
    (max, e) => (!max || e.count > max.count ? e : max),
    undefined,
  );
  return {
    slice,
    step,
    plan,
    role,
    route,
    ep,
    shared,
    dims,
    allocated,
    written,
    pages,
    split,
    totals,
    commMs,
    meanRankMs,
    slow,
    peakExpert,
    cards,
    criticalMs: slice.durationMs,
  };
}
export type OperatorFacts = ReturnType<typeof operatorFacts>;
