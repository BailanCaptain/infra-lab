import { GIB, type KvCacheDtype, type WeightPrecision } from "../modelspec/deployCalculator";
import type { AscendCalcCardSpec } from "../modelspec/deployCards";
import { placeDevices, replicaSlots } from "../modelspec/placement";
import type { SupportedPdConnector } from "../modelspec/scriptImporter";
import type { ModelSpec } from "../modelspec/types";
import type { CudaGraphMode } from "../rules/types";
import type { ParetoSolverOptions } from "./types";

export interface ColocatedCandidateSpec {
  readonly id: string;
  readonly tpSize: number;
  readonly ppSize: number;
  readonly dpSize: number;
  readonly replicaCount: number;
  readonly enableEp: boolean;
  readonly weightPrecision: WeightPrecision;
  readonly kvCacheDtype: KvCacheDtype;
  readonly cudagraphMode: CudaGraphMode;
}

export interface PdCandidateSpec {
  readonly id: string;
  readonly connector: SupportedPdConnector;
  readonly prefillInstances: number;
  readonly decodeInstances: number;
  readonly prefillTp: number;
  readonly prefillPp: number;
  readonly prefillDp: number;
  readonly decodeTp: number;
  readonly decodeDp: number;
  readonly prefillEnableEp: boolean;
  readonly decodeEnableEp: boolean;
  readonly weightPrecision: WeightPrecision;
  readonly kvCacheDtype: KvCacheDtype;
  readonly prefillGraphMode: CudaGraphMode;
  readonly decodeGraphMode: CudaGraphMode;
}

export interface ModelArchitectureFlags {
  readonly isMoe: boolean;
  readonly hasMla: boolean;
  readonly hasEngram: boolean;
  readonly numAttentionHeads: number;
  readonly numKvHeads: number;
  readonly numLayers: number;
}

function minWeightBytesPerParam(prec: WeightPrecision): number {
  if (prec === "w4a8") return 0.5;
  if (prec === "w8a8" || prec === "w8a8_dynamic" || prec === "fp8_block" || prec === "w8a8sc_310p") {
    return 1.0;
  }
  return 2.0;
}

function isGuaranteedWeightOom(params: {
  totalModelParams: number | undefined;
  prec: WeightPrecision;
  shardDivisor: number;
  cardHbmGiB: number;
}): boolean {
  if (!params.totalModelParams || params.totalModelParams <= 0) return false;
  const lowerBoundBytes =
    (params.totalModelParams * minWeightBytesPerParam(params.prec)) / Math.max(1, params.shardDivisor);
  // Conservative 0.96× guard against raw card HBM (weights alone cannot exceed usable card HBM)
  return lowerBoundBytes > params.cardHbmGiB * GIB * 0.96;
}

export function extractModelArchitectureFlags(spec: ModelSpec): ModelArchitectureFlags {
  const isMoe = spec.layers.some((l) => l.mlp.kind === "moe");
  const hasMla = spec.layers.some(
    (l) => l.attention.kind === "mla" || (l.attention.kind === "dsa" && l.attention.kvLoraRank !== undefined),
  );
  const hasEngram = Boolean(spec.engram?.enabled);
  const primaryAttn =
    spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? spec.layers[0]?.attention;
  return {
    isMoe,
    hasMla,
    hasEngram,
    numAttentionHeads: primaryAttn?.numHeads ?? spec.numAttentionHeads ?? 1,
    numKvHeads: primaryAttn?.numKvHeads ?? 1,
    numLayers: spec.numLayers,
  };
}

export function getCandidatePrecisions(
  card: AscendCalcCardSpec,
  isMoe: boolean,
  options?: ParetoSolverOptions,
): readonly WeightPrecision[] {
  if (options?.allowedPrecisions && options.allowedPrecisions.length > 0) {
    return options.allowedPrecisions;
  }
  if (card.family === "310P") {
    return ["fp16", "w8a8sc_310p"];
  }
  if (card.supportsNativeFp8) {
    return isMoe ? ["bf16", "w8a8_dynamic", "fp8_block", "w4a8"] : ["bf16", "w8a8", "fp8_block", "w4a8"];
  }
  return isMoe ? ["bf16", "w8a8_dynamic", "w4a8"] : ["bf16", "w8a8", "w8a8_dynamic", "w4a8"];
}

export function getCandidateKvDtypes(
  card: AscendCalcCardSpec,
  hasMla: boolean,
  options?: ParetoSolverOptions,
): readonly KvCacheDtype[] {
  if (options?.allowedKvDtypes && options.allowedKvDtypes.length > 0) {
    return options.allowedKvDtypes;
  }
  if (card.family === "310P") {
    return ["auto"];
  }
  if (card.supportsNativeFp8 && !hasMla) {
    return ["auto", "int8", "mxfp8"];
  }
  return ["auto", "int8"];
}

export function getCandidateGraphModes(card: AscendCalcCardSpec): readonly CudaGraphMode[] {
  if (card.family === "310P") return ["NONE"];
  return ["FULL_DECODE_ONLY", "PIECEWISE"];
}

export function getValidTpSizes(
  flags: ModelArchitectureFlags,
  totalLogicalCards: number,
  cardsPerNode: number,
): readonly number[] {
  const maxIntraTp = Math.min(totalLogicalCards, Math.max(cardsPerNode, 8), 16);
  const candidates = [1, 2, 4, 8, 16].filter((tp) => {
    if (tp > maxIntraTp) return false;
    if (flags.numAttentionHeads % tp !== 0) return false;
    if (!flags.hasMla && flags.numKvHeads % tp !== 0 && tp % flags.numKvHeads !== 0) {
      return false;
    }
    return true;
  });
  return candidates.length > 0 ? candidates : [1];
}

export function enumerateColocatedCandidates(params: {
  card: AscendCalcCardSpec;
  flags: ModelArchitectureFlags;
  totalLogicalCards: number;
  cardsPerNode: number;
  totalModelParams?: number;
  options?: ParetoSolverOptions;
}): readonly ColocatedCandidateSpec[] {
  const { card, flags, totalLogicalCards, cardsPerNode, totalModelParams, options } = params;
  if (options?.includeColocated === false) return [];

  const tpChoices = getValidTpSizes(flags, totalLogicalCards, cardsPerNode);
  const bf16FitsComfortablyInNode =
    totalModelParams !== undefined &&
    totalModelParams > 0 &&
    (totalModelParams * 2) / Math.max(1, cardsPerNode) < (options?.totalDeviceGiB ?? card.hbmGiB) * GIB * 0.5;
  const ppChoices =
    options?.allowPp === false || bf16FitsComfortablyInNode
      ? [1]
      : [1, 2, 4].filter((pp) => pp <= totalLogicalCards && flags.numLayers >= pp);
  const precisions = getCandidatePrecisions(card, flags.isMoe, options);
  const kvDtypes = getCandidateKvDtypes(card, flags.hasMla, options);
  const graphModes = getCandidateGraphModes(card);

  const out: ColocatedCandidateSpec[] = [];
  const seen = new Set<string>();
  const emittedOomProbeByPrec = new Set<WeightPrecision>();

  for (const tpSize of tpChoices) {
    for (const ppSize of ppChoices) {
      if (tpSize * ppSize > totalLogicalCards) continue;
      if (ppSize > 1 && tpSize < Math.min(cardsPerNode, tpChoices[tpChoices.length - 1] ?? 1)) {
        continue;
      }

      const maxDp = Math.min(8, Math.floor(totalLogicalCards / (tpSize * ppSize)));
      const dpChoices = flags.isMoe
        ? [1, 2, 4, 8].filter((dp) => {
            if (dp > maxDp) return false;
            if (totalLogicalCards >= 16 && dp === 8 && tpSize > 4) return false;
            return true;
          })
        : [1];

      for (const dpSize of dpChoices) {
        const ranksPerInstance = tpSize * ppSize * dpSize;
        if (ranksPerInstance > totalLogicalCards) continue;

        const p = placeDevices(card, ranksPerInstance, cardsPerNode);
        const maxReplicas =
          Math.floor(totalLogicalCards / cardsPerNode / p.nodes) *
          replicaSlots(card, p, ranksPerInstance, !!options?.exclusiveReplicas, cardsPerNode);
        if (maxReplicas < 1) continue;
        const replicaChoices = Array.from(new Set<number>(maxReplicas > 1 ? [1, maxReplicas] : [1]));
        const epChoices: readonly boolean[] =
          flags.isMoe && tpSize * dpSize > 1 ? (tpSize * dpSize >= 4 ? [true] : [true, false]) : [false];

        for (const enableEp of epChoices) {
          for (const weightPrecision of precisions) {
            const shardDiv = tpSize * ppSize * (enableEp ? dpSize : 1);
            if (
              isGuaranteedWeightOom({
                totalModelParams,
                prec: weightPrecision,
                shardDivisor: shardDiv,
                cardHbmGiB: options?.totalDeviceGiB ?? card.hbmGiB,
              })
            ) {
              // Emit 1 representative real probe per precision so real deployCalculator logs exact OOM status
              if (!emittedOomProbeByPrec.has(weightPrecision)) {
                emittedOomProbeByPrec.add(weightPrecision);
                const probeId = `coloc-tp${tpSize}-pp${ppSize}-dp${dpSize}-r1-${enableEp ? "ep" : "noep"}-${weightPrecision}-kv_auto-${graphModes[0]!}`;
                if (!seen.has(probeId)) {
                  seen.add(probeId);
                  out.push({
                    id: probeId,
                    tpSize,
                    ppSize,
                    dpSize,
                    replicaCount: 1,
                    enableEp,
                    weightPrecision,
                    kvCacheDtype: "auto",
                    cudagraphMode: graphModes[0]!,
                  });
                }
              }
              continue;
            }

            const isFloatWeight = weightPrecision === "bf16" || weightPrecision === "fp16";
            const effectiveKvChoices = kvDtypes.filter((kv) => {
              if (kv === "int8" && isFloatWeight) return false;
              if (totalLogicalCards > 8 && !options?.allowedKvDtypes && kv !== "auto") return false;
              return true;
            });
            const kvList: readonly KvCacheDtype[] =
              effectiveKvChoices.length > 0 ? effectiveKvChoices : ["auto"];

            for (const replicaCount of replicaChoices) {
              for (const kvCacheDtype of kvList) {
                // On <=8-card nodes with auto KV emit both FULL_DECODE_ONLY and PIECEWISE for direct comparison;
                // on larger clusters or non-auto KV emit primary graph mode (solver auto-falls back to PIECEWISE on headroom overflow).
                const activeGraphs =
                  totalLogicalCards <= 8 && kvCacheDtype === "auto" ? graphModes : [graphModes[0]!];
                for (const cudagraphMode of activeGraphs) {
                  const id = `coloc-tp${tpSize}-pp${ppSize}-dp${dpSize}-r${replicaCount}-${enableEp ? "ep" : "noep"}-${weightPrecision}-kv_${kvCacheDtype}-${cudagraphMode}`;
                  if (seen.has(id)) continue;
                  seen.add(id);
                  out.push({
                    id,
                    tpSize,
                    ppSize,
                    dpSize,
                    replicaCount,
                    enableEp,
                    weightPrecision,
                    kvCacheDtype,
                    cudagraphMode,
                  });
                }
              }
            }
          }
        }
      }
    }
  }
  return out;
}

export function enumerateDisaggregatedPdCandidates(params: {
  card: AscendCalcCardSpec;
  flags: ModelArchitectureFlags;
  totalLogicalCards: number;
  cardsPerNode: number;
  totalModelParams?: number;
  options?: ParetoSolverOptions;
}): readonly PdCandidateSpec[] {
  const { card, flags, totalLogicalCards, cardsPerNode, totalModelParams, options } = params;
  if (options?.includeDisaggregatedPd === false || totalLogicalCards < 2) return [];

  const connector: SupportedPdConnector = options?.pdConnector ?? "MooncakeConnectorV1";
  const precisions = getCandidatePrecisions(card, flags.isMoe, options);

  if (card.family === "310P") {
    const prec = precisions[0] ?? "w8a8sc_310p";
    return [
      {
        id: `pd-1P1D-tp1-tp1-${prec}-kv_auto-NONE`,
        connector,
        prefillInstances: 1,
        decodeInstances: 1,
        prefillTp: 1,
        prefillPp: 1,
        prefillDp: 1,
        decodeTp: 1,
        decodeDp: 1,
        prefillEnableEp: false,
        decodeEnableEp: false,
        weightPrecision: prec,
        kvCacheDtype: "auto",
        prefillGraphMode: "NONE",
        decodeGraphMode: "NONE",
      },
    ];
  }

  // Avoid over-sharding tiny models across 16-way TP where AllReduce latency dominates tiny weights
  const maxSensiblePdTp =
    totalModelParams !== undefined && totalModelParams > 0
      ? totalModelParams < 15e9
        ? 4
        : totalModelParams < 100e9
          ? 8
          : 16
      : 16;
  const tpChoices = getValidTpSizes(
    flags,
    Math.min(maxSensiblePdTp, Math.floor(totalLogicalCards / 2)),
    cardsPerNode,
  );
  const allTpChoices = getValidTpSizes(flags, Math.min(maxSensiblePdTp, totalLogicalCards - 1), cardsPerNode);
  const pdPrecisions = precisions.slice(0, 3);
  const pdKvDtypes = getCandidateKvDtypes(card, flags.hasMla, options).filter((kv) =>
    kv === "int8" ? flags.hasMla : true,
  );
  const effectiveKvDtypes: readonly KvCacheDtype[] = pdKvDtypes.length > 0 ? pdKvDtypes : ["auto"];
  // FULL_DECODE_ONLY dominates PIECEWISE on Decode TPOT; solver automatically probes PIECEWISE if headroom overflows
  const primaryDecodeGraph: CudaGraphMode = "FULL_DECODE_ONLY";

  const out: PdCandidateSpec[] = [];
  const seen = new Set<string>();

  for (const decodeTp of tpChoices) {
    // Domain-4 production PD pairs: TP_P === TP_D or TP_P === 2 * TP_D
    const validPrefillTps = allTpChoices.filter(
      (ptp) => (ptp === decodeTp || ptp === decodeTp * 2) && ptp % decodeTp === 0,
    );

    for (const prefillTp of validPrefillTps) {
      if (prefillTp + decodeTp > totalLogicalCards) continue;

      const decodeDpChoices = flags.isMoe
        ? [1, 2].filter((dp) => prefillTp + decodeTp * dp <= totalLogicalCards)
        : [1];

      for (const decodeDp of decodeDpChoices) {
        // In packed mode, even TP1 reserves a physical board. For dedicated
        // pools, every instance occupies at least one whole host.
        const cost = (ranks: number) =>
          options?.exclusivePools
            ? cardsPerNode * Math.ceil(ranks / cardsPerNode)
            : Math.min(cardsPerNode, Math.ceil(ranks / card.diesPerPhysicalCard) * card.diesPerPhysicalCard) *
              Math.ceil(ranks / cardsPerNode);
        const pUnit = cost(prefillTp);
        const dUnit = cost(decodeTp * decodeDp);
        if (pUnit + dUnit > totalLogicalCards) continue;

        // Curated cluster-filling mPnD splits (1P1D + decode-heavy + balanced + prefill-heavy)
        const splitPairs: [number, number][] = [[1, 1]];
        const maxDFor1P = Math.floor((totalLogicalCards - pUnit) / dUnit);
        if (maxDFor1P >= 2) {
          splitPairs.push([1, maxDFor1P]);
          if (maxDFor1P >= 4) splitPairs.push([1, Math.floor(maxDFor1P / 2)]);
        }
        for (const pCount of [2, 4]) {
          const rem = totalLogicalCards - pCount * pUnit;
          if (rem < dUnit) break;
          const maxD = Math.floor(rem / dUnit);
          if (maxD >= 1) splitPairs.push([pCount, maxD]);
        }

        const uniqSplits = Array.from(
          new Map(splitPairs.map(([p, d]) => [`${p}x${d}`, [p, d] as const])).values(),
        );

        for (const weightPrecision of pdPrecisions) {
          const prefillEnableEp = flags.isMoe && prefillTp > 1;
          const decodeEnableEp = flags.isMoe && decodeTp * decodeDp > 1;
          const pShard = prefillTp;
          const dShard = decodeTp * (decodeEnableEp ? decodeDp : 1);
          if (
            isGuaranteedWeightOom({
              totalModelParams,
              prec: weightPrecision,
              shardDivisor: pShard,
              cardHbmGiB: options?.totalDeviceGiB ?? card.hbmGiB,
            }) ||
            isGuaranteedWeightOom({
              totalModelParams,
              prec: weightPrecision,
              shardDivisor: dShard,
              cardHbmGiB: options?.decodeTotalDeviceGiB ?? card.hbmGiB,
            })
          ) {
            continue;
          }

          const isFloatWeight = weightPrecision === "bf16" || weightPrecision === "fp16";
          const activeKvDtypes = effectiveKvDtypes.filter((kv) => {
            if (kv === "int8" && isFloatWeight) return false;
            if (totalLogicalCards > 8 && !options?.allowedKvDtypes && kv !== "auto") return false;
            return true;
          });
          const kvList: readonly KvCacheDtype[] = activeKvDtypes.length > 0 ? activeKvDtypes : ["auto"];

          for (const kvCacheDtype of kvList) {
            for (const [prefillInstances, decodeInstances] of uniqSplits) {
              const id = `pd-${prefillInstances}P${decodeInstances}D-ptp${prefillTp}-dtp${decodeTp}-ddp${decodeDp}-${weightPrecision}-kv_${kvCacheDtype}-${primaryDecodeGraph}`;
              if (seen.has(id)) continue;
              seen.add(id);
              out.push({
                id,
                connector,
                prefillInstances,
                decodeInstances,
                prefillTp,
                prefillPp: 1,
                prefillDp: 1,
                decodeTp,
                decodeDp,
                prefillEnableEp,
                decodeEnableEp,
                weightPrecision,
                kvCacheDtype,
                prefillGraphMode: "PIECEWISE",
                decodeGraphMode: primaryDecodeGraph,
              });
            }
          }
        }
      }
    }
  }

  return out;
}
