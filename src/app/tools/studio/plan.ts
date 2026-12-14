import type { Model } from "../../../sim/modelspec/catalog";
import {
  buildCurrentPlanCliHint,
  type DeployPlanReport,
  evaluateDeployFit,
  evaluateDeployPlan,
  type WeightPrecision,
} from "../../../sim/modelspec/deployCalculator";
import { getCardMaxRanksPerNode } from "../../../sim/modelspec/deployCards";
import type { ParsedDraftModelConfig } from "../../../sim/modelspec/modelResolution";
import {
  buildPdServeCliCommands,
  evaluatePdDeployPlan,
  type PoolDeployInput,
} from "../../../sim/modelspec/pdDeployCalculator";
import { rankLocation, replicaPlacement } from "../../../sim/modelspec/placement";
import { rankMemoryBudget } from "../../../sim/modelspec/rankMemory";
import type { SupportedPdConnector } from "../../../sim/modelspec/scriptImporter";
import { ascendSupport } from "../../../sim/modelspec/support";
import { publicModelName } from "../../../sim/pareto/a3/evidence";
import type { AscendTargetVersion } from "../../../sim/rules/types";
import type { CalcState } from "../calc/CalcRecommendationEngine";
import { buildDeployViewSharedParams } from "../workbenchHandoff";

export type Plan = Omit<CalcState, "version"> & {
  version: AscendTargetVersion;
  split: boolean;
  keepDecode?: boolean | undefined;
  instanceCount: number;
  decode: PoolDeployInput;
  connector: SupportedPdConnector;
  inflight: number;
  draft?: ParsedDraftModelConfig | undefined;
  visibleDevices?: readonly number[] | undefined;
  dynamicEplb?: boolean | undefined;
};
export const quant: Record<WeightPrecision, string> = {
  bf16: "BF16",
  fp16: "FP16",
  w8a8: "W8A8 静态",
  w8a8_dynamic: "W8A8",
  w4a8: "W4A8",
  fp8_block: "FP8 Block",
  w8a8sc_310p: "W8A8SC",
};
export const precisions: readonly WeightPrecision[] = ["bf16", "w8a8_dynamic", "w4a8"];
export const originLabel = {
  example: "项目样例",
  excerpt: "文本结构摘录",
  snapshot: "配置快照",
  hub: "Hub 配置",
  local: "本地配置",
  estimate: "骨架估算",
};
export function baseline(m: Model) {
  const name = publicModelName(m);
  return name === "Qwen3.5-397B-A17B" ? "qwen" : name === "GLM-5.3-Flash" ? "glm" : undefined;
}

export function starter(m: Model): Plan {
  const qwen = baseline(m) === "qwen";
  const v41 = Boolean(m.spec.layers[0]?.attention.v41);
  const large = m.backbone > 150e9;
  const common: PoolDeployInput & Pick<CalcState, "weightNzMode" | "useV2ModelRunner"> = {
    cardId: "a3-die64g",
    instanceCount: 1,
    weightPrecision:
      m.source.quantHint?.suggestedPrecision ?? (qwen || v41 ? "w4a8" : large ? "w8a8_dynamic" : "bf16"),
    kvCacheDtype: "auto",
    weightNzMode: 1,
    tpSize: qwen || v41 ? 4 : large ? 16 : m.backbone > 60e9 ? 4 : m.backbone > 20e9 ? 2 : 1,
    ppSize: 1,
    dpSize: v41 ? 4 : qwen ? 2 : 1,
    pcpSize: 1,
    dcpSize: 1,
    enableEp: m.moe,
    gpuMemoryUtilization: 0.9,
    maxModelLen: Math.min(16384, m.spec.maxPosition),
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 64,
    cudagraphMode: "PIECEWISE",
    useV2ModelRunner: undefined,
  };
  const initial: Plan = {
    ...common,
    version: "v0.34.0",
    split: false,
    decode: { ...common },
    connector: "MooncakeConnectorV1",
    inflight: 0,
    prefillTokens: 512,
    decodeBatchSize: 16,
    decodeContextLen: 4096,
  };
  return checkedStarter(m, initial);
}

/** This is the starting point of an edit, not a workload-optimal recommendation.
 * Preserve the selected checkpoint, its precision metadata, and context length.
 * Unknown matrix entries remain unknown in the result. */
function checkedStarter(m: Model, initial: Plan): Plan {
  const base = { ...initial };
  const support = ascendSupport(m, base.version, base, false);
  const modes = support.matching.filter((x) => x.sameCheckpoint).map((x) => x.precision);
  if (!m.source.quantHint && !modes.includes(support.mode)) {
    if (modes.includes("W8A8") && m.backbone >= 100e9) base.weightPrecision = "w8a8_dynamic";
    else if (modes.includes("W4A8") && m.backbone >= 100e9) base.weightPrecision = "w4a8";
  }
  if (support.features.some((f) => f.key === base.cudagraphMode && f.state === "no")) {
    base.cudagraphMode = "FULL_DECODE_ONLY";
    if (
      ascendSupport(m, base.version, base, false).features.some(
        (f) => f.key === base.cudagraphMode && f.state === "no",
      )
    )
      base.cudagraphMode = "NONE";
  }
  const make = (tpSize: number, dpSize: number, ppSize: number): Plan => {
    const plan = { ...base, tpSize, dpSize, ppSize, enableEp: m.moe && tpSize * dpSize > 1 };
    return { ...plan, decode: asPool(plan) };
  };
  const eligible = (s: Plan) => {
    if (ascendSupport(m, s.version, s, false).unsupported) return false;
    const fit = evaluateDeployFit(singleInput(m, s));
    return fit.verdict !== "blocked" && fit.oomStatus === "fits" && fit.headroomStatus !== "overflow";
  };
  const first = make(base.tpSize, base.dpSize, base.ppSize);
  if (eligible(first)) return first;
  // Limit TP to one server. Try EP before adding pipeline stages. The full
  // calculator validates even the last PP rank and non-uniform quantization.
  const perNode = getCardMaxRanksPerNode(base.cardId);
  const useDp = m.moe || m.spec.engram?.dpSharedMemory;
  const full = m.spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention;
  const tpOptions = [16, 8, 4, 2, 1].filter((tp) => tp <= perNode && (!full || full.numHeads % tp === 0));
  for (let world = 1; world <= 128; world *= 2) {
    for (const pp of [1, 2, 4, 8]) {
      if (pp > world || pp > m.spec.numLayers) continue;
      for (const tp of tpOptions) {
        const dp = world / (pp * tp);
        if (!Number.isInteger(dp) || (!useDp && dp !== 1) || dp > 16) continue;
        if (tp === base.tpSize && dp === base.dpSize && pp === base.ppSize) continue;
        const candidate = make(tp, dp, pp);
        if (eligible(candidate)) return candidate;
      }
    }
  }
  // Preserve visible blockers when the bounded search has no viable placement.
  return first;
}

function singleInput(m: Model, s: Plan) {
  return {
    ...buildDeployViewSharedParams(s),
    totalDeviceGiB: s.totalDeviceGiB,
    model: m.spec,
    cliModelName: s.cliModelName ?? "MODEL_PATH",
    isCustomConfigJson: m.source.tier !== "preset",
    quantPrecisionMap: matchesQuant(m, s) ? m.source.quantPrecisionMap : undefined,
    draftModelSpec: s.draft?.spec,
    visibleDevices: s.visibleDevices,
    ...(s.dynamicEplb ? { dynamicEplb: true } : {}),
  };
}

/** Remove only options which depend on a switch the user has disabled. */
export function normalizeExperts<T extends PoolDeployInput>(side: T): T {
  const next = { ...side };
  if (!next.enableEp) {
    delete next.enableEplb;
    delete next.enableSharedExpertDp;
  }
  if (!next.enableEplb) {
    delete next.dynamicEplb;
    delete next.numRedundantExperts;
  }
  return next;
}

export function changePlan(s: Plan, patch: Partial<Plan>): Plan {
  const next = normalizeExperts({ ...s, ...patch });
  if (next.cardId !== s.cardId && next.totalDeviceGiB === s.totalDeviceGiB) delete next.totalDeviceGiB;
  if (patch.maxModelLen !== undefined && patch.autoMaxModelLen === undefined) delete next.autoMaxModelLen;
  // A new Decode pool starts with the current settings. From then on, its
  // parameters belong to it, including across a temporary switch to colocated.
  if (s.split && !next.split) next.keepDecode = true;
  if (patch.split && !s.split && !patch.decode && !s.keepDecode) {
    next.decode = { ...asPool(next), instanceCount: s.decode.instanceCount };
  }
  if (patch.decode) next.decode = normalizeExperts(patch.decode);
  if (
    patch.decode &&
    next.decode.cardId !== s.decode.cardId &&
    next.decode.totalDeviceGiB === s.decode.totalDeviceGiB
  )
    delete next.decode.totalDeviceGiB;
  if (next.split) delete next.keepDecode;
  return next;
}

export function patchPool(
  s: Plan,
  pool: number,
  patch: Partial<
    Pick<
      Plan,
      "weightPrecision" | "gpuMemoryUtilization" | "totalDeviceGiB" | "cardId" | "maxModelLen" | "enableEp"
    >
  >,
): Partial<Plan> {
  return pool && s.split ? { decode: { ...s.decode, ...patch } } : patch;
}

export function matchesQuant(m: Model, side: PoolDeployInput) {
  return !!m.source.quantPrecisionMap && m.source.quantHint?.suggestedPrecision === side.weightPrecision;
}

export function asPool(s: Plan): PoolDeployInput {
  const {
    decode,
    keepDecode,
    version,
    split,
    connector,
    inflight,
    prefillTokens,
    decodeBatchSize,
    decodeContextLen,
    cliModelName,
    autoMaxModelLen,
    allowLongMaxModelLen,
    draft,
    ...pool
  } = s;
  return { ...pool, enforceEager: s.cudagraphMode === "NONE" };
}
export const gib = (n: number) => n / 2 ** 30;
export const fixed = (n: number) => n.toFixed(2);
export function allocation(report: DeployPlanReport, rank?: number) {
  const { fourQuestions: q } = report;
  const hbm = gib(report.totalHbmBytes);
  const budget = gib(report.requestedBytes);
  const stage = rank === undefined ? undefined : rankLocation(report, rank).stage;
  const bytes = rankMemoryBudget(report, stage);
  const weight = gib(bytes.weight);
  const kv = gib(bytes.kv);
  const runtime = gib(bytes.runtime);
  const used = q.q2Capacity.currentTotalCards;
  return {
    hbm,
    stage,
    over: gib(bytes.over),
    postKv: gib(bytes.postKv),
    budget,
    weight,
    kv,
    runtime,
    used,
    space: hbm - budget,
    sections: [
      { name: "常驻权重", value: weight, color: "var(--color-weight)" },
      { name: "运行时及其他", value: runtime, color: "var(--color-token)" },
      { name: "KV Cache 池", value: kv, color: "var(--color-kv)" },
      { name: "预算外预留", value: hbm - budget, color: "var(--color-line-strong)" },
    ],
  };
}

export function solve(m: Model, s: Plan, exclusive = false) {
  const cliModelHint = s.cliModelName ?? "MODEL_PATH";
  const model = { ...m.source, cliModelHint };
  const pd = s.split
    ? evaluatePdDeployPlan({
        model,
        version: s.version,
        connector: s.connector,
        prefill: asPool(s),
        decode: s.decode,
        prefillInflightTokensPerInstance: s.inflight,
        draftModelSpec: s.draft?.spec,
      })
    : null;
  const main = pd?.prefillPlan ?? evaluateDeployPlan(singleInput(m, s));
  const plans = pd ? [main, pd.decodePlan] : [main];
  const perNode = getCardMaxRanksPerNode(main.card.id);
  const layout = replicaPlacement(main, s.instanceCount, exclusive);
  const cards = pd?.clusterTotals.totalPhysicalCards ?? layout.cards;
  const nodes = pd?.clusterTotals.totalNodes ?? layout.nodes;
  const ranks = pd?.clusterTotals.totalRanks ?? layout.ranks;
  const instructions = pd ? buildPdServeCliCommands(pd) : null;
  const commands = instructions
    ? [instructions.prefillCommand, instructions.decodeCommand]
    : [buildCurrentPlanCliHint(main)];
  const checks = plans.flatMap((p, i) =>
    [...p.fourQuestions.q1Fit.blockers, ...p.fourQuestions.q1Fit.warnings].map((f) => ({
      ...f,
      pool: pd ? (i ? "Decode" : "Prefill") : "实例",
    })),
  );
  for (const f of pd?.crossPoolChecks.findings ?? []) checks.push({ ...f, pool: "跨池" });
  const verdicts = plans.map((p) => p.fourQuestions.q1Fit.verdict);
  if (pd) verdicts.push(pd.crossPoolChecks.verdict);
  const verdict = verdicts.includes("blocked") ? "blocked" : verdicts.includes("warn") ? "warn" : "pass";
  return {
    precision: s.weightPrecision,
    plans,
    layout,
    ranks,
    perNode,
    support: (pd ? [s, s.decode] : [s]).map((side) => ascendSupport(m, s.version, side, s.split)),
    pd,
    checks,
    cards,
    nodes,
    commands,
    verdict,
  };
}
export type Solution = ReturnType<typeof solve>;
export const verdictText: Record<string, string> = {
  blocked: "存在阻断",
  warn: "需要复核",
  pass: "静态检查通过",
};
