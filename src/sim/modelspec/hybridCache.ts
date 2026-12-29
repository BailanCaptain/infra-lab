import { linearStateBytesPerSeqLayer, mlaSlotBytes } from "./analyze";
import type { KvCacheDtype } from "./precisions";
import { plePageBytes, qsaRing } from "./qwenFlashNext";
import type { AttentionSpec, LayerSpec, ModelSpec } from "./types";

function roundUp(n: number, alignment: number) {
  return Math.ceil(n / alignment) * alignment;
}

/** Interleave the globally ordered owners, then project groups onto this worker.
 * Empty groups keep their scheduler tables, only local owners consume slots.
 * vllm@62d4bc3c v1/core/kv_cache_planning.py L1517–1562. */
export function projectGroups(
  members: readonly LayerSpec[],
  localIds: ReadonlySet<number>,
  width: number,
  draft = 0,
  localDraft = 0,
) {
  const count = Math.ceil((members.length + draft) / width);
  const sizes = Array<number>(count).fill(0);
  for (let i = 0; i < members.length + localDraft; i++) {
    if (i < members.length && !localIds.has(members[i]!.index)) continue;
    const group = i % count;
    sizes[group] = sizes[group]! + 1;
  }
  return { count, slots: Math.max(0, ...sizes) };
}

/** Head-parallel KDA shards states across TP × PCP (4fdaeb39 ops/head_parallel.py). */
export function linearShards(spec: ModelSpec, _version: string, tp: number, pcp: number) {
  const headParallel = spec.layers[0]?.attentionResidual || spec.modelType.startsWith("glm5_next");
  return tp * (headParallel ? pcp : 1);
}

export function sharedStatePool(spec: ModelSpec) {
  return (
    Boolean(spec.layers[0]?.attentionResidual) || spec.layers.some((l) => l.attention.linearVariant === "gdn")
  );
}

export function fullPageToken(attn: AttentionSpec, tp: number, elem: number, dtype?: KvCacheDtype) {
  if (attn.kvLoraRank) return mlaSlotBytes(attn, elem, undefined, dtype);
  return 2 * (attn.qsa ? 2 : elem) * Math.max(1, Math.ceil(attn.numKvHeads / tp)) * attn.headDim;
}

/** GQA and QSA store K and V at the local head width. The QSA index is replicated.
 * vllm@62d4bc3c platforms/interface.py aligns attention pages to a GDN state.
 * vllm-ascend@4fdaeb39 models/qwen4_exp/model.py L214–226 excludes PLE
 * from alignment. Ascend's QSA kernel works on 128-token subpages.
 */
export function hybridBlockSize(
  spec: ModelSpec,
  tp: number,
  k: number,
  base: number,
  elem: number,
  stateShards: number,
  dtype?: KvCacheDtype,
) {
  const attn = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention;
  if (!attn) return base;
  const token = fullPageToken(attn, tp, elem, dtype);
  let state = 0;
  for (const layer of spec.layers) {
    state = Math.max(state, linearStateBytesPerSeqLayer(layer.attention, stateShards, k).singleBlockBytes);
  }
  const alignment = roundUp(base, 128);
  return roundUp(Math.max(base, Math.ceil(state / token)), alignment);
}

/** vllm@62d4bc3c v1/core/kv_cache_utils.py L1528–1576. Form groups
 * globally, then project interleaved state layers onto each PP stage.
 * Only the widest local group allocates pages. Even a group with no
 * layers on this rank retains its global scheduler block table (L2593–2614).
 * K3.1 uses MLA slots as its budget, excluding separate index pages
 * (vllm-ascend@4fdaeb39 models/kimi_k3/paired_sfa_cache.py L111–166).
 * Standard mamba_cache_mode=none.
 */
export function hybridLayout(spec: ModelSpec, local: readonly LayerSpec[], draft: number, k: number) {
  const linear = spec.layers.filter((l) => l.attention.kind === "linear_kda");
  const full = spec.numLayers - linear.length + draft;
  if (!linear.length || full === draft) return;
  const low = Math.min(full, linear.length),
    high = Math.max(full, linear.length);
  const width = spec.layers[0]?.attentionResidual ? full : high < low * 1.5 ? high : low;
  const localIds = new Set(local.map((l) => l.index));
  const allFull = spec.layers.filter((l) => l.attention.kind !== "linear_kda");
  const last = localIds.has(spec.numLayers - 1);
  const main = projectGroups(allFull, localIds, width, draft, last ? draft : 0);
  const recurrent = projectGroups(linear, localIds, width);
  return {
    slots: Math.max(main.slots, recurrent.slots),
    fullGroups: main.count,
    stateGroups: recurrent.count,
    extraBlocks: recurrent.count * (1 + k),
  };
}

/** vllm-ascend@4fdaeb39 models/qwen4_exp/cache_config.py L234–319, 558–621.
 * GDN groups alias the main K/V slab using disjoint block IDs. PLE gets
 * a private, unpadded bank. The raw ring has its own scheduler group.
 * QSA main + compressed share one table. Standard BF16 KV, PCP=DCP=1. */
export function qsaLayout(
  spec: ModelSpec,
  layers: readonly LayerSpec[],
  opts: {
    tp: number;
    k: number;
    block: number;
    globalMtp: number;
  },
) {
  const { tp, k, block, globalMtp } = opts;
  const { hidden } = spec;
  const allFull = spec.layers.filter((l) => l.attention.qsa);
  const a = allFull[0]?.attention;
  if (!a?.qsa) return;
  const q = a.qsa;
  const ids = new Set(layers.map((l) => l.index));
  const draftLayers = ids.has(spec.numLayers - 1) ? globalMtp : 0;
  const width = allFull.length + globalMtp;
  const allGdn = spec.layers.filter((l) => l.attention.linearVariant === "gdn");
  const allPle = spec.layers.filter((l) => l.hyperConnection?.ple);
  const gdn = allGdn.filter((l) => ids.has(l.index));
  const ple = allPle.filter((l) => ids.has(l.index));
  const stateGroup = projectGroups(allGdn, ids, width);
  const pleGroup = projectGroups(allPle, ids, width);
  const slots = Math.max(
    allFull.filter((l) => ids.has(l.index)).length + draftLayers,
    stateGroup.slots,
    pleGroup.slots,
  );
  const gdnGroups = stateGroup.count;
  const pleGroups = pleGroup.count;
  const pleBytes = ple.reduce((n, l) => n + plePageBytes(l, hidden, k), 0);
  const mainPerToken = Math.max(1, Math.ceil(a.numKvHeads / tp)) * a.headDim * 4;
  const state = gdn.reduce(
    (m, l) => Math.max(m, linearStateBytesPerSeqLayer(l.attention, tp, k).singleBlockBytes),
    0,
  );
  const mainBytes = roundUp(Math.max(state, block * mainPerToken), 128 * mainPerToken);
  // qwen4_exp/cache_config.py L240–256: the manager block is promoted until one QSA_MAIN
  // slot holds a GDN state (minimum_block_size, 128-aligned: 128 → 1,152 at TP=1), and
  // QSA_COMPRESSED shares that composite block table, so the index page uses the same block.
  const effectiveBlock = mainBytes / mainPerToken;
  const ring = qsaRing(q, k);
  const indexBytes = (effectiveBlock / q.ratio) * q.dim * 2;
  const slotBytes = roundUp(mainBytes + ring.bytes + indexBytes, 16);
  const bytesPerBlock = slotBytes * slots + pleBytes;
  const extraBlocks = 1 + (gdnGroups + pleGroups) * (1 + k);
  return {
    bytesPerBlock,
    effectiveBlock,
    slots,
    mainBytes,
    ringBytes: ring.bytes,
    indexBytes,
    pleBytes,
    gdnGroups,
    pleGroups,
    extraBlocks,
  };
}
