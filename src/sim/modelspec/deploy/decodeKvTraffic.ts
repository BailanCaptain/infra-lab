import type { AscendFamily } from "../../rules/types";
import { indexerBytesPerTokenLayer, linearStateBytesPerSeqLayer, mlaSlotBytes } from "../analyze";
import { layerVisitCount } from "../executionSchedule";
import { linearShards } from "../hybridCache";
import { type KvCacheDtype, kvDtypeBytes } from "../precisions";
import { getPerRankKvHeadLayout } from "../rankProjections";
import type { AttentionSpec, LayerSpec, ModelSpec } from "../types";
import { extractWave4FeaturesFromSpec } from "./presetsGate";
import type { DeployPlanReport } from "./types";

export interface DecodeKvReadParams {
  spec: ModelSpec;
  /** Layers resident on the inspected (bottleneck) PP stage. Defaults to all layers. */
  stageLayers?: readonly LayerSpec[];
  tpSize: number;
  dcpSize: number;
  /** Shards of a recurrent (GDN / KDA) state, see `linearShards`. Defaults to TP. */
  stateShards?: number;
  kvElemBytes: number;
  kvCacheDtype?: KvCacheDtype | undefined;
  hardwareFamily?: AscendFamily | undefined;
  decodeContextLen: number;
}

export interface DecodeKvReadBreakdown {
  /** Main K/V (or latent) rows read by attention, after sliding-window / sparse caps. */
  mainBytes: number;
  /** Lightweight index scans by index-owning layers (DSA / QSA / MSA / CED). */
  indexBytes: number;
  /** Local sliding-window rows of compressed-source architectures (V4 / V4.1). */
  windowBytes: number;
  /** Recurrent GDN / KDA state read + write (O(1) in context). */
  stateBytes: number;
  /** Runtime layer visits on the stage that read KV or state (GLM-5.4 loops count twice). */
  readingVisits: number;
  /** Index scans performed (e.g. GLM-5.4 = 21 + 7 = 28 at PP=1). */
  indexScans: number;
  totalBytes: number;
}

/** V4.1 hardware-selected CED cache rows (vllm-ascend models/deepseek_v41/cache_config.py L38–115):
 * A5 packs FP4 main + BF16 scales, a 4-bit index and an MXFP8 SWA row; A2/A3 keep BF16 + INT8. */
function cedRows(a: AttentionSpec, a5: boolean) {
  const width = a.kvHeadDim ?? a.kvLoraRank ?? 512;
  const idx = a.indexHeadDim ?? 128;
  return {
    main: a5 ? Math.floor(width / 2) + Math.floor(width / 16) * 2 : width * 2,
    index: a5 ? Math.floor(idx / 2) + Math.floor(idx / 32) : idx + 2,
    swa: a5 ? width + Math.floor(width / 32) * 2 : width * 2,
  };
}

/** Per-sequence HBM bytes read in one Decode step, summed per executed layer.
 * Unlike the allocator page (q2Capacity), this never includes unified-pool
 * padding: GDN state slots that pad a hybrid page, PLE banks, or the four
 * CED storage sources standing in for forty reading layers. */
export function decodeKvReadPerSeq(p: DecodeKvReadParams): DecodeKvReadBreakdown {
  const { spec, tpSize, kvElemBytes, kvCacheDtype } = p;
  const ctx = Math.max(0, p.decodeContextLen);
  const dcp = Math.max(1, p.dcpSize);
  const shards = Math.max(1, p.stateShards ?? tpSize);
  const a5 = p.hardwareFamily === "A5";
  const layers = p.stageLayers ?? spec.layers;
  let mainBytes = 0;
  let indexBytes = 0;
  let windowBytes = 0;
  let stateBytes = 0;
  let readingVisits = 0;
  let indexScans = 0;

  for (const layer of layers) {
    const a = layer.attention;
    const visits = layerVisitCount(spec, layer.index);
    let main = 0;
    let index = 0;
    let window = 0;
    let state = 0;
    let scans = 0;
    if (a.kind === "linear_kda") {
      state = 2 * linearStateBytesPerSeqLayer(a, shards).singleBlockBytes;
    } else if (a.isKvSource !== undefined) {
      // DeepSeek-V4.1 CED/YOCO: every layer keeps its own 128-slot local window.
      // Layers bound to a source attend Top-K rows of that source's compressed cache.
      const srcIdx = a.kvSourceLayer;
      const src = srcIdx !== undefined ? (spec.layers[srcIdx]?.attention ?? a) : undefined;
      const rows = cedRows(src ?? a, a5);
      window = Math.min(ctx, a.slidingWindow ?? 128) * rows.swa;
      if (src) {
        const compressed = ctx / Math.max(1, src.kvCompressRatio ?? 1);
        main = (Math.min(compressed, a.sparseTopK ?? 512) * rows.main) / dcp;
        if (a.v41?.indexLayer === layer.index) {
          index = compressed * rows.index;
          scans = 1;
        }
      }
    } else if (a.v4) {
      const row = a5 && kvElemBytes === 1 ? 608 : 1024;
      window = Math.min(ctx, a.slidingWindow ?? 128) * row;
      const ratio = a.v4.ratio;
      if (ratio === 4) {
        main = (Math.min(ctx / 4, a.sparseTopK ?? 512) * row) / dcp;
        index = (ctx / 4) * (a5 ? 132 : 130);
        scans = 1;
      } else if (ratio === 128) {
        main = ((ctx / 128) * row) / dcp;
      }
    } else {
      const src = a.kvSharedFrom !== undefined ? (spec.layers[a.kvSharedFrom]?.attention ?? a) : a;
      const slot =
        src.kvLoraRank !== undefined
          ? mlaSlotBytes(src, kvElemBytes, undefined, kvCacheDtype)
          : 2 * getPerRankKvHeadLayout(src, tpSize).localKvDim * (a.qsa ? 2 : kvElemBytes);
      const cap =
        a.slidingWindow ?? a.sparseTopK ?? a.qsa?.budget ?? (a.msa ? a.msa.topK * a.msa.block : undefined);
      main = ((cap !== undefined ? Math.min(ctx, cap) : ctx) * slot) / dcp;
      if (a.kind === "dsa" && a.reusedIndexFrom === undefined) {
        // Replicated per rank (sfa_cp.py), never sharded by DCP.
        index = ctx * indexerBytesPerTokenLayer(a);
        scans = 1;
      } else if (a.qsa) {
        index = (ctx / a.qsa.ratio) * a.qsa.dim * 2;
        scans = 1;
      } else if (a.msa) {
        index = ctx * a.msa.dim * kvElemBytes;
        scans = 1;
      }
    }
    mainBytes += main * visits;
    indexBytes += index * visits;
    windowBytes += window * visits;
    stateBytes += state * visits;
    indexScans += scans * visits;
    readingVisits += visits;
  }
  return {
    mainBytes,
    indexBytes,
    windowBytes,
    stateBytes,
    readingVisits,
    indexScans,
    totalBytes: mainBytes + indexBytes + windowBytes + stateBytes,
  };
}

/** Layers of the bottleneck PP stage of an evaluated plan. */
export function bottleneckStageLayers(plan: DeployPlanReport): readonly LayerSpec[] {
  const slices = plan.fourQuestions.q2Capacity.ppStageSlices;
  const slice = slices?.find((s) => s.isBottleneck) ?? slices?.[0];
  if (!slice) return plan.spec.layers;
  return plan.spec.layers.filter((l) => l.index >= slice.layerStart && l.index <= slice.layerEnd);
}

/** Per-rank Decode KV HBM read traffic of a plan at an arbitrary steady-state
 * context, e.g. `inputLen + (outputLen − 1) / 2` in workload sweeps. */
export function decodeKvTrafficForPlan(plan: DeployPlanReport, batchPerRank: number, contextLen: number) {
  const { spec, inputSummary: s } = plan;
  const hasMla = extractWave4FeaturesFromSpec(spec).includes("MLA");
  const read = decodeKvReadPerSeq({
    spec,
    stageLayers: bottleneckStageLayers(plan),
    tpSize: s.tpSize,
    dcpSize: s.dcpSize,
    stateShards: linearShards(spec, plan.version, s.tpSize, s.pcpSize),
    kvElemBytes: kvDtypeBytes(s.kvCacheDtype, hasMla),
    kvCacheDtype: s.kvCacheDtype,
    hardwareFamily: plan.card.family,
    decodeContextLen: contextLen,
  });
  return Math.round(Math.max(0, batchPerRank) * read.totalBytes);
}
