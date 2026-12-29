import type { AscendCalcCardId } from "../../../../sim/modelspec/deployCards";
import {
  buildLayerExecution,
  type ExecutionStep,
  kvDtypeBytes,
  resolveLayerOpWeightBytes,
  weightPrecisionBytes,
} from "../../../../sim/modelspec/layerExecution";
import type { Basis } from "../../../../sim/pareto/a3/costBasis";
import type { RuntimeLoad } from "../../../../sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchDeploymentReport } from "../../../../sim/pareto/a3/workbenchTrace";
import {
  ROOFLINE_BASIS_GLYPHS,
  type RooflineChannel,
  type RooflineDataset,
  type RooflineHcclBar,
  type RooflineOperatorPoint,
  type RooflinePhase,
  type RooflineRegime,
  resolveRooflineCeiling,
} from "../rooflineGeometry";
import type { ProvenanceKind } from "./monographTheme";

export interface ResolvedExportRoofline {
  readonly dataset: RooflineDataset;
  readonly referenceCardId: AscendCalcCardId | null;
  readonly provenance: ProvenanceKind;
  readonly provenanceDetail: string;
}

function isRooflineDataset(value: unknown): value is RooflineDataset {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<RooflineDataset>;
  return (
    typeof v.layerIndex === "number" &&
    v.ceiling !== undefined &&
    Array.isArray(v.points) &&
    Array.isArray(v.hcclBars)
  );
}

function pickRepresentativeLayer(report: WorkbenchDeploymentReport): number {
  const layers = report.model.spec.layers;
  if (layers.length === 0) return 0;
  const moeIdx = layers.findIndex((l) => l.mlp.kind === "moe");
  if (moeIdx >= 0) return moeIdx;
  return Math.min(layers.length - 1, Math.floor(layers.length / 2));
}

function channelForStep(step: ExecutionStep): RooflineChannel {
  if (step.kind === "attention" || step.opId.includes("self_attn") || step.opId.includes("linear_attn")) {
    return "attention";
  }
  if (step.unit === "vector" || step.unit === "mte") return "vector";
  return "cube";
}

function analyticalEfficiency(step: ExecutionStep, ai: number, ridge: number): number {
  if (step.kind === "attention") return 0.64;
  if (step.unit === "vector" || step.unit === "mte") return 0.56;
  return ai >= ridge ? 0.72 : 0.78;
}

/**
 * Resolve a RooflineDataset for Monograph vector export:
 * - Consumes caller-supplied live compiled `extras.rooflineDataset` when present.
 * - Otherwise synthesizes a deterministic analytical layer Roofline + separated HCCL
 *   bandwidth dataset directly from `report` & `buildLayerExecution`, honestly badged `analytical`.
 */
export function resolveExportRooflineDataset(
  report: WorkbenchDeploymentReport,
  load: RuntimeLoad,
  extras?: Readonly<Record<string, unknown>>,
): ResolvedExportRoofline {
  const refCard =
    typeof extras?.referenceCardId === "string" ? (extras.referenceCardId as AscendCalcCardId) : null;

  if (extras && isRooflineDataset(extras.rooflineDataset)) {
    const ds = extras.rooflineDataset;
    const hasMeasuredSample =
      ds.basisCounts.sample > 0 || ds.basisCounts.interpolation > 0 || ds.basisCounts.proxy > 0;
    return {
      dataset: ds,
      referenceCardId: refCard,
      provenance: hasMeasuredSample ? "simulated" : "analytical",
      provenanceDetail: hasMeasuredSample
        ? `单层 L${ds.layerIndex} 算子时钟 Roofline + 独立 HCCL 带宽带（A3 核表推演）`
        : `单层 L${ds.layerIndex} 物理屋顶线解析估算（analytical）`,
    };
  }

  const isPd = report.effectiveConfig.topology === "pd";
  const plan = report.decodePlan ?? report.primaryPlan;
  const roleTag = isPd ? (report.decodePlan ? "Decode 池" : "Prefill 池") : "混部池";
  const s = plan.inputSummary;
  const activePrec = s.effectiveWeightPrecision || s.weightPrecision;
  const ceiling = resolveRooflineCeiling(plan.card, activePrec);
  const layerIndex = pickRepresentativeLayer(report);
  const isOpenLoopFallback = load.kind === "open";
  const decodeBatch = Math.max(
    1,
    Math.min(256, isOpenLoopFallback ? Math.round(load.qps * 4) : Math.round(load.concurrency)),
  );
  const contextLen = Math.min(4096, Math.max(512, Math.floor(s.maxModelLen * 0.25)));
  const phase: RooflinePhase = "decode";
  const weightBytes = weightPrecisionBytes(activePrec);
  const staticNoMoe = /MoE.*(?:FP16|BF16)/i.test(activePrec);
  const expertWeightBytes = staticNoMoe ? 2 : weightBytes;
  const quantLayerEntry = plan.quantPrecisionMap?.layers[layerIndex];
  const moduleWeightBytes = quantLayerEntry
    ? (opKey: string) => resolveLayerOpWeightBytes(quantLayerEntry, opKey)
    : undefined;
  const kvBytes = kvDtypeBytes(s.kvCacheDtype, plan.wave4Arch.hasMla);

  const layerPlan = buildLayerExecution(report.model.spec, layerIndex, {
    phase,
    prefillTokens: 512,
    decodeBatch,
    contextLen,
    tp: s.tpSize,
    ep: s.enableEp ? Math.max(1, s.epWorldSize) : 1,
    pp: s.ppSize,
    dp: s.dpSize,
    pcp: s.pcpSize,
    dcp: s.dcpSize,
    enableSharedExpertDp: s.enableSharedExpertDp,
    weightBytes,
    expertWeightBytes,
    moduleWeightBytes,
    kvBytes,
    kvCacheDtype: s.kvCacheDtype,
  });

  const points: RooflineOperatorPoint[] = [];
  const hcclBars: RooflineHcclBar[] = [];
  const basisCounts: Record<Basis, number> = { sample: 0, interpolation: 0, proxy: 0, estimate: 0 };
  let totalComputeMs = 0;
  let totalHcclMs = 0;
  let totalHcclPayloadBytes = 0;
  const basis: Basis = "estimate";
  const glyph = ROOFLINE_BASIS_GLYPHS[basis].glyph;

  for (const step of layerPlan.steps) {
    if (step.isCommStep && step.comm !== "none" && step.commBytes > 0) {
      const effectiveLink = Math.max(1, ceiling.interconnectBandwidthGBs * 0.72);
      const durationMs = step.commBytes / (effectiveLink * 1e6) + 0.018;
      const effectiveBandwidthGBs = step.commBytes / (durationMs * 1e6);
      const utilizationPct = Math.max(
        0,
        Math.min(100, (100 * effectiveBandwidthGBs) / Math.max(1, ceiling.interconnectBandwidthGBs)),
      );
      basisCounts[basis] += 1;
      totalHcclMs += durationMs;
      totalHcclPayloadBytes += step.commBytes;
      hcclBars.push(
        Object.freeze({
          id: `hccl-${step.stepIndex}-${step.opId}`,
          opIndex: step.stepIndex,
          title: step.shortLabel || step.name,
          operator: step.name,
          semanticOp: step.comm,
          basis,
          glyph,
          bandIndex: step.parallelDomain === "ep" ? 2 : 1,
          domain: step.parallelDomain === "ep" ? "ep" : "tp",
          primitive:
            step.comm === "allreduce"
              ? "allReduce"
              : step.comm === "alltoall_dispatch"
                ? "mc2_dispatch"
                : step.comm === "alltoall_combine"
                  ? "mc2_combine"
                  : "collective",
          participantRanks: Math.max(1, step.groupTotalRanks),
          callCount: 1,
          payloadBytes: step.commBytes,
          durationMs,
          effectiveBandwidthGBs,
          linkCeilingGBs: ceiling.interconnectBandwidthGBs,
          utilizationPct,
        }),
      );
      continue;
    }

    const rawBytes = step.weightReadBytes + step.activationBytes + step.kvTrafficBytes;
    // Skip zero-FLOP pure memory transfers / no-op steps from log-log compute scatter
    if (step.flops <= 0 || rawBytes <= 0) continue;
    const safeBytes = Math.max(1, rawBytes);
    const safeFlops = step.flops;
    const arithmeticIntensity = safeFlops / safeBytes;
    const isUnquantizedStaticW8MoeExpert =
      (ceiling.precisionId === "w8a8" || staticNoMoe) &&
      ceiling.secondaryPeakTflops !== null &&
      ceiling.secondaryRidgePointFlopPerByte !== null &&
      (step.kind === "expert" ||
        step.opId.includes(".experts") ||
        step.opId.includes("moe_experts") ||
        step.opId.includes("routed_expert") ||
        step.opId.includes("expert_gate_up") ||
        step.opId.includes("expert_down"));
    const opPeakTflops = isUnquantizedStaticW8MoeExpert ? ceiling.secondaryPeakTflops! : ceiling.peakTflops;
    const opRidge = isUnquantizedStaticW8MoeExpert
      ? ceiling.secondaryRidgePointFlopPerByte!
      : ceiling.ridgePointFlopPerByte;
    const ceilingTflops = Math.max(
      1e-6,
      Math.min(opPeakTflops, (Math.max(0, arithmeticIntensity) * ceiling.hbmBandwidthGBs) / 1000),
    );
    const eff = analyticalEfficiency(step, arithmeticIntensity, opRidge);
    const idealTflops = ceilingTflops * eff;
    const rawDurationMs = safeFlops / (idealTflops * 1e9);
    const durationMs = Math.max(1e-4, rawDurationMs);
    // Keep achievedTflops & efficiencyPct strictly consistent with safeFlops / (durationMs * 1e9)
    const achievedTflops = safeFlops / (durationMs * 1e9);
    const efficiencyPct = Math.max(0, Math.min(100, (100 * achievedTflops) / ceilingTflops));
    const regime: RooflineRegime =
      arithmeticIntensity >= opRidge * 1.15
        ? "compute"
        : arithmeticIntensity <= opRidge * 0.85
          ? "memory"
          : "ridge";
    basisCounts[basis] += 1;
    totalComputeMs += durationMs;
    points.push(
      Object.freeze({
        id: `op-${step.stepIndex}-${step.opId}`,
        opIndex: step.stepIndex,
        title: step.shortLabel || step.name,
        operator: step.name,
        semanticOp: step.opId,
        basis,
        glyph,
        channel: channelForStep(step),
        bandIndex: step.kind === "attention" ? 0 : 2,
        rows: decodeBatch,
        dims: [],
        callCount: 1,
        durationMs,
        flops: safeFlops,
        hbmBytes: safeBytes,
        arithmeticIntensity,
        achievedTflops,
        ceilingTflops,
        efficiencyPct,
        regime,
      }),
    );
  }

  const dataset: RooflineDataset = Object.freeze({
    layerIndex,
    phase,
    ceiling,
    points: Object.freeze(points),
    hcclBars: Object.freeze(hcclBars),
    totalComputeMs,
    totalHcclMs,
    totalHcclPayloadBytes,
    basisCounts: Object.freeze(basisCounts),
  });

  return {
    dataset,
    referenceCardId: refCard,
    provenance: "analytical",
    provenanceDetail: `${roleTag} L${layerIndex} Decode (B=${decodeBatch}${isOpenLoopFallback ? ` 示意自 ${load.qps} QPS` : ""}, S=${contextLen}) Roofline 与独立 HCCL 解析估算（analytical）`,
  };
}
