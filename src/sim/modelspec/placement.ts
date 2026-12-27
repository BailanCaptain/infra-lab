import type { DeployPlanReport } from "./deployCalculator";
import { type AscendCalcCardSpec, getCardMaxRanksPerNode } from "./deployCards";
import { resolveCatalogLayerSpec } from "./draftWeights";

export interface PpLayerRange {
  readonly startLayer: number;
  readonly endLayer: number;
  readonly layerCount: number;
  readonly effectiveStages: number;
  readonly remainderLayers: number;
}

/**
 * 与 `deployCalculator.ts` (`getContiguousPpStages`) 及上游 `vllm/distributed/utils.py:get_pp_indices` 完全一致：
 * 无法整除时的余数层从倒数第 2 段往前依次各加 1 层（末段保留给 final_norm / lm_head）。
 */
export function computePpLayerRange(totalLayers: number, ppSize: number, ppStage: number): PpLayerRange {
  const safeLayers = Math.max(1, Math.trunc(totalLayers));
  const safePp = Math.max(1, Math.trunc(ppSize));
  const effectiveStages = Math.min(safePp, safeLayers);
  const base = Math.floor(safeLayers / effectiveStages);
  const rem = safeLayers % effectiveStages;
  if (ppStage < 0 || ppStage >= effectiveStages) {
    return {
      startLayer: safeLayers,
      endLayer: safeLayers - 1,
      layerCount: 0,
      effectiveStages,
      remainderLayers: rem,
    };
  }
  // vLLM distributes the remainder backwards from the penultimate
  // partition. Exactly [firstExtra, effectiveStages - 1) get one more.
  const firstExtra = effectiveStages - 1 - rem;
  const offset = ppStage * base + Math.max(0, ppStage - firstExtra);
  const count = base + Number(ppStage >= firstExtra && ppStage < effectiveStages - 1);
  return {
    startLayer: offset,
    endLayer: offset + count - 1,
    layerCount: count,
    effectiveStages,
    remainderLayers: rem,
  };
}

export interface EpExpertRange {
  readonly count: number;
  readonly startExpert: number;
  readonly endExpert: number;
  readonly capacityPerRank: number;
}

/**
 * 与上游 `vllm_ascend/ops/moe/expert_map_manager.py` 的连续商数 + 余数切分一致：
 * 前 `E % EP` 个 EP rank 各分得 `floor(E / EP) + 1` 个专家，其余 rank 各分得 `floor(E / EP)` 个专家。
 */
export function computeEpExpertRange(numExperts: number, epWorldSize: number, epRank: number): EpExpertRange {
  const safeExperts = Math.max(0, Math.trunc(numExperts));
  const safeWorld = Math.max(1, Math.trunc(epWorldSize));
  const capacityPerRank = safeExperts > 0 ? Math.ceil(safeExperts / safeWorld) : 0;
  if (safeExperts === 0 || epRank < 0 || epRank >= safeWorld) {
    return { count: 0, startExpert: safeExperts, endExpert: safeExperts - 1, capacityPerRank };
  }
  const base = Math.floor(safeExperts / safeWorld);
  const rem = safeExperts % safeWorld;
  const count = epRank < rem ? base + 1 : base;
  const startExpert = epRank < rem ? epRank * (base + 1) : rem * (base + 1) + (epRank - rem) * base;
  return {
    count,
    startExpert,
    endExpert: startExpert + count - 1,
    capacityPerRank,
  };
}

export function parallelCoordinates(rank: number, tpSize: number, ppSize: number, pcpSize: number) {
  const lane = tpSize * pcpSize;
  const pp = Math.floor(rank / lane) % ppSize;
  const dp = Math.floor(rank / (lane * ppSize));
  return {
    pp,
    dp,
    pcp: Math.floor(rank / tpSize) % pcpSize,
    tp: rank % tpSize,
    ep: dp * lane + (rank % lane),
  };
}

// Canonical logical order [DP, PP, PCP, TP]. DCP subdivides TP.
// These are continuous placements; a runtime device list can remap any physical slot.
// A rank is a logical device. On a dual-die board, two ranks can
// occupy two cards, and a spare die on a different host cannot be reused.
export function placeDevices(
  card: AscendCalcCardSpec,
  worldSize: number,
  localLimit?: number,
  devices?: readonly number[],
) {
  const physicalLimit = getCardMaxRanksPerNode(card.id);
  const perNode = Math.min(localLimit ?? physicalLimit, physicalLimit);
  const nodes = Math.ceil(worldSize / perNode);
  const localRanks = Math.min(worldSize, perNode);
  const invalid =
    devices !== undefined &&
    (devices.length < localRanks ||
      new Set(devices).size !== devices.length ||
      devices.some((n) => !Number.isSafeInteger(n) || n < 0 || n >= physicalLimit));
  const order = invalid ? undefined : devices;
  function cardsFor(count: number) {
    return order
      ? new Set(order.slice(0, count).map((n) => Math.floor(n / card.diesPerPhysicalCard))).size
      : Math.ceil(count / card.diesPerPhysicalCard);
  }
  const lastCount = worldSize - (nodes - 1) * perNode;
  const full = cardsFor(localRanks);
  const last = cardsFor(lastCount);
  return { nodes, perNode, order, invalid, full, last, cards: full * (nodes - 1) + last };
}

export function rankLocation(plan: DeployPlanReport, rank: number) {
  const { tpSize, ppSize, pcpSize } = plan.inputSummary;
  const { perNode, order } = plan.placement;
  const local = order?.[rank % perNode] ?? rank % perNode;
  const coords = parallelCoordinates(rank, tpSize, ppSize, pcpSize);
  const stage = plan.fourQuestions.q2Capacity.ppStageSlices?.find((s) => s.stageIndex === coords.pp);
  return {
    rank,
    node: Math.floor(rank / perNode),
    card: Math.floor(local / plan.card.diesPerPhysicalCard),
    die: local % plan.card.diesPerPhysicalCard,
    ...coords,
    stage,
  };
}

export function expertPlacement(plan: DeployPlanReport, index: number) {
  const resolved = resolveCatalogLayerSpec(plan.spec, index);
  if (!resolved) return { reason: "层号超出模型范围。" };
  const { mlp } = resolved.layer;
  const s = plan.inputSummary;
  if (mlp.kind !== "moe") return { reason: "本层为 Dense 前馈网络。" };
  if (!s.enableEp || s.epWorldSize < 2) return { reason: "当前没有独立的 EP 分组，专家没有唯一归属 Rank。" };
  if (s.enableEplb || s.numRedundantExperts)
    return { reason: "启用了 EPLB 或冗余专家，需要实际 expert_map 才能定位。" };

  const stage = resolved.isDraft
    ? null
    : plan.fourQuestions.q2Capacity.ppStageSlices?.find((v) => index >= v.layerStart && index <= v.layerEnd);
  if (!resolved.isDraft && !stage && s.ppSize > 1) return { reason: "层与流水段的对应关系未确定。" };
  const width = Math.floor(mlp.numExperts / s.epWorldSize);
  const extra = mlp.numExperts % s.epWorldSize;
  const lane = s.tpSize * s.pcpSize;
  const pp = resolved.isDraft ? Math.max(0, s.ppSize - 1) : (stage?.stageIndex ?? 0);
  const rankFor = (expert: number) => {
    const split = extra * (width + 1);
    const ep =
      expert < split ? Math.floor(expert / (width + 1)) : extra + Math.floor((expert - split) / width);
    return (Math.floor(ep / lane) * s.ppSize + pp) * lane + (ep % lane);
  };
  const rangeFor = (rank: number) => {
    const loc = rankLocation(plan, rank);
    if (loc.pp !== pp) return null;
    const range = computeEpExpertRange(mlp.numExperts, s.epWorldSize, loc.ep);
    return range.count ? { start: range.startExpert, end: range.endExpert } : null;
  };
  return { width, extra, pp, rankFor, rangeFor };
}

/** Resident full-length sequences per instance, assuming balanced DP.
 * KV blocks and the scheduler budget are local to a DP group. Fractions
 * of a sequence cannot be pooled across workers. */
export function fullLengthCapacity(plan: DeployPlanReport) {
  const { maxNumSeqs, dpSize } = plan.inputSummary;
  const {
    maxConcurrencyPoint,
    maxConcurrencyRange: [low, high],
  } = plan.fourQuestions.q2Capacity;
  const usable = (value: number) => Math.max(0, Math.min(maxNumSeqs, Math.floor(value))) * dpSize;
  return { low: usable(low), point: usable(maxConcurrencyPoint), high: usable(high) };
}

/** Instances do not split a physical board between independent deployments,
 * even when a model uses only one die. Explicit device masks are never shifted.
 * A distributed replica reserves its own set of hosts. */
export function replicaSlots(
  card: AscendCalcCardSpec,
  p: ReturnType<typeof placeDevices>,
  ranks: number,
  exclusive: boolean,
  hostRanks = getCardMaxRanksPerNode(card.id),
) {
  const perHost = Math.min(getCardMaxRanksPerNode(card.id), hostRanks);
  const boards = Math.ceil(perHost / card.diesPerPhysicalCard);
  if (exclusive || p.nodes > 1 || p.order) return 1;
  return Math.max(1, Math.min(Math.floor(boards / p.cards), Math.floor(perHost / ranks)));
}

export function replicaPlacement(
  main: DeployPlanReport,
  count: number,
  exclusive: boolean,
  hostRanks = getCardMaxRanksPerNode(main.card.id),
) {
  const ranks = main.fourQuestions.q2Capacity.currentTotalCards;
  const p =
    hostRanks < main.placement.perNode
      ? placeDevices(main.card, ranks, hostRanks, main.placement.order)
      : main.placement;
  const slots = replicaSlots(main.card, p, ranks, exclusive, hostRanks);
  return {
    count,
    slots,
    exclusive,
    nodes: Math.ceil(count / slots) * p.nodes,
    cards: count * p.cards,
    ranks: count * ranks,
  };
}
