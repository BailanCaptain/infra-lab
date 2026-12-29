import { type CudaGraphMode, DEFAULT_RULE_VERSION, type RuleVersion } from "../../rules/types";
import { analyzeParams } from "../analyze";
import { isNativeFloat } from "../precisions";
import type { ModelSpec } from "../types";
import { evaluateDeployPlan } from "./evaluator";
import { findWave4DemoPreset, getMoeInfo, resolveSpecOrThrow, WAVE4_DEMO_PRESETS } from "./presetsGate";
import {
  type AscendCalcCardId,
  type AscendCalcCardSpec,
  DEFAULT_GPU_MEMORY_UTILIZATION,
  type DeployPlanInput,
  type DeployPlanReport,
  getAscendCalcCard,
  type KvCacheDtype,
  type WeightPrecision,
} from "./types";

export interface SmartStarterOptions {
  /** 用户当前/偏好的昇腾卡型（默认 a2-64g） */
  cardId?: AscendCalcCardId | undefined;
  /** 规则基线版本（默认 DEFAULT_RULE_VERSION） */
  version?: RuleVersion | undefined;
  /** 可选目标上下文长度 */
  maxModelLen?: number | undefined;
}

export interface ColocatedStarterDefaults {
  cardId: AscendCalcCardId;
  weightPrecision: WeightPrecision;
  kvCacheDtype: KvCacheDtype;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  pcpSize: number;
  dcpSize: number;
  enableEp: boolean;
  gpuMemoryUtilization: number;
  maxModelLen: number;
  cudagraphMode: CudaGraphMode;
  rationale: string;
}

export interface ColocatedAutoFixResult {
  solved: boolean;
  changed: boolean;
  patch: Partial<DeployPlanInput>;
  report: DeployPlanReport;
  summary: string;
  changes: readonly string[];
}

function isDeployPlanHealthy(report: DeployPlanReport): boolean {
  return (
    report.fourQuestions.q1Fit.verdict !== "blocked" &&
    report.fourQuestions.q2Capacity.oomStatus === "fits" &&
    report.headroomStatus !== "overflow"
  );
}

function sanitizePrecisionForCard(
  precision: WeightPrecision,
  card: AscendCalcCardSpec,
  isMoe: boolean,
): WeightPrecision {
  if (card.family === "310P") {
    return precision === "fp16" || precision === "w8a8sc_310p" ? precision : "w8a8sc_310p";
  }
  if (precision === "w8a8sc_310p") {
    return isMoe ? "w8a8_dynamic" : "w8a8";
  }
  if ((precision === "fp8_block" || isNativeFloat(precision)) && !card.supportsNativeFp8) {
    return isMoe ? "w8a8_dynamic" : "w8a8";
  }
  return precision;
}

function buildColocatedDiff(
  original: DeployPlanInput,
  resolved: DeployPlanReport,
): { patch: Partial<DeployPlanInput>; changes: string[] } {
  const s = resolved.inputSummary;
  const patch: Partial<DeployPlanInput> = {};
  const changes: string[] = [];

  if ((original.weightPrecision ?? "bf16") !== s.weightPrecision) {
    patch.weightPrecision = s.weightPrecision;
    changes.push(`精度 ${original.weightPrecision ?? "bf16"} → ${s.weightPrecision}`);
  }
  if ((original.kvCacheDtype ?? "auto") !== s.kvCacheDtype) {
    patch.kvCacheDtype = s.kvCacheDtype;
    changes.push(`KV 精度 ${original.kvCacheDtype ?? "auto"} → ${s.kvCacheDtype}`);
  }
  if ((original.tpSize ?? 1) !== s.tpSize) {
    patch.tpSize = s.tpSize;
    changes.push(`TP=${original.tpSize ?? 1} → ${s.tpSize}`);
  }
  if ((original.ppSize ?? 1) !== s.ppSize) {
    patch.ppSize = s.ppSize;
    changes.push(`PP=${original.ppSize ?? 1} → ${s.ppSize}`);
  }
  if ((original.dpSize ?? 1) !== s.dpSize) {
    patch.dpSize = s.dpSize;
    changes.push(`DP=${original.dpSize ?? 1} → ${s.dpSize}`);
  }
  if ((original.pcpSize ?? 1) !== s.pcpSize) {
    patch.pcpSize = s.pcpSize;
    changes.push(`PCP=${original.pcpSize ?? 1} → ${s.pcpSize}`);
  }
  if ((original.dcpSize ?? 1) !== s.dcpSize) {
    patch.dcpSize = s.dcpSize;
    changes.push(`DCP=${original.dcpSize ?? 1} → ${s.dcpSize}`);
  }
  if (Boolean(original.enableEp) !== s.enableEp) {
    patch.enableEp = s.enableEp;
    changes.push(s.enableEp ? "开启 EP" : "关闭 EP");
  }
  if (original.enableSharedExpertDp && !s.enableSharedExpertDp) {
    patch.enableSharedExpertDp = false;
    changes.push("清理 shared_expert_dp");
  }
  if (original.enableEplb && !s.enableEplb) {
    patch.enableEplb = false;
    patch.dynamicEplb = false;
    patch.numRedundantExperts = 0;
    changes.push("关闭当前机型不支持的 EPLB");
  } else {
    const origRedundant = Math.max(0, Math.trunc(original.numRedundantExperts ?? 0));
    const nextRedundant = Math.max(0, Math.trunc(s.numRedundantExperts ?? 0));
    if (origRedundant !== nextRedundant) {
      patch.numRedundantExperts = nextRedundant;
      changes.push(`冗余专家 ${origRedundant} → ${nextRedundant}`);
    }
  }
  if (
    Math.abs((original.gpuMemoryUtilization ?? DEFAULT_GPU_MEMORY_UTILIZATION) - s.gpuMemoryUtilization) >
    1e-4
  ) {
    patch.gpuMemoryUtilization = s.gpuMemoryUtilization;
    changes.push(`显存预算 u → ${s.gpuMemoryUtilization.toFixed(2)}`);
  }
  if (original.cudagraphMode !== undefined && original.cudagraphMode !== s.cudagraphMode) {
    patch.cudagraphMode = s.cudagraphMode;
    changes.push(`图模式 → ${s.cudagraphMode}`);
  }
  if (original.maxModelLen !== undefined && original.maxModelLen !== s.maxModelLen) {
    patch.maxModelLen = s.maxModelLen;
    changes.push(`max_model_len → ${s.maxModelLen}`);
  }

  return { patch, changes };
}

function computeAlignedRedundantCandidates(params: {
  numExperts: number;
  requested: number;
  epWorldSize: number;
  canUseEplb: boolean;
  enableEp: boolean;
  hasEplbFlag: boolean;
}): number[] {
  const { numExperts, requested, epWorldSize, canUseEplb, enableEp, hasEplbFlag } = params;
  const safe = Math.max(0, Math.trunc(requested));
  if (safe === 0) return [0];
  if (!canUseEplb || !enableEp || !hasEplbFlag || numExperts <= 0 || epWorldSize <= 1) return [0];
  if ((numExperts + safe) % epWorldSize === 0) return [safe];
  const rem = (numExperts + safe) % epWorldSize;
  const down = safe - rem;
  const up = safe + (epWorldSize - rem);
  const cands: number[] = [];
  if (down > 0 && up - safe >= safe - down) {
    cands.push(down, up, 0);
  } else {
    if (up > 0) cands.push(up);
    if (down > 0) cands.push(down);
    cands.push(0);
  }
  return Array.from(new Set(cands));
}

/**
 * 混部单池「一键修成最小可行配比」：保留用户卡型与尽可能多的参数意图，自动消除规则硬阻断、OOM 与 1-u 余量溢出。
 */
export function solveMinimalViableColocatedPlan(input: DeployPlanInput): ColocatedAutoFixResult {
  const initial = evaluateDeployPlan(input);
  if (isDeployPlanHealthy(initial)) {
    return {
      solved: true,
      changed: false,
      patch: {},
      report: initial,
      summary: "当前混部配置无阻塞且显存余量充足，无需调整。",
      changes: [],
    };
  }

  const spec = initial.spec;
  const card = initial.card;
  const isMoe = initial.isMoe;
  const moeInfo = getMoeInfo(spec);
  const maxPos = spec.maxPosition > 0 ? spec.maxPosition : 32768;
  const baseCudagraph: CudaGraphMode = card.family === "310P" ? "NONE" : (input.cudagraphMode ?? "PIECEWISE");
  const baseKv: KvCacheDtype =
    isNativeFloat(input.kvCacheDtype) && card.family !== "A5" ? "auto" : (input.kvCacheDtype ?? "auto");
  const baseUtil =
    initial.headroomStatus === "overflow"
      ? card.family === "310P"
        ? 0.85
        : 0.9
      : Math.min(
          card.family === "310P" ? 0.85 : 0.94,
          Math.max(0.75, input.gpuMemoryUtilization ?? (card.family === "310P" ? 0.85 : isMoe ? 0.9 : 0.92)),
        );
  const canUseEplb = card.family === "A3" || card.family === "A5";
  const hasEplbFlag = Boolean(input.enableEplb || input.dynamicEplb);
  const origRedundant = Math.max(0, Math.trunc(input.numRedundantExperts ?? 0));
  const initialMaxLen =
    input.maxModelLen !== undefined && input.maxModelLen > maxPos && !input.allowLongMaxModelLen
      ? maxPos
      : (input.maxModelLen ?? Math.min(maxPos, 32768));

  const sanitizedPrec = sanitizePrecisionForCard(input.weightPrecision ?? "bf16", card, isMoe);
  const precisionOrder: WeightPrecision[] =
    card.family === "310P"
      ? Array.from(new Set<WeightPrecision>([sanitizedPrec, "w8a8sc_310p"]))
      : Array.from(
          new Set<WeightPrecision>([
            sanitizedPrec,
            ...(isMoe ? (["w8a8_dynamic", "w4a8"] as const) : (["w8a8", "w8a8_dynamic", "w4a8"] as const)),
          ]),
        );

  const maxLenCandidates = Array.from(
    new Set<number>([initialMaxLen, Math.min(initialMaxLen, 8192), Math.min(initialMaxLen, 4096)]),
  ).filter((n) => n >= 512);

  for (const candMaxLen of maxLenCandidates) {
    for (const prec of precisionOrder) {
      const sanitizedInput: DeployPlanInput = {
        ...input,
        model: spec,
        weightPrecision: prec,
        kvCacheDtype: baseKv,
        cudagraphMode: baseCudagraph,
        gpuMemoryUtilization: baseUtil,
        maxModelLen: candMaxLen,
        enableEp: isMoe,
        ...((input.tpSize ?? 1) <= 1 ? { enableSharedExpertDp: false } : {}),
        ...(!canUseEplb ? { enableEplb: false, dynamicEplb: false, numRedundantExperts: 0 } : {}),
      };

      const directEpWorld = isMoe
        ? Math.max(1, Math.round(input.tpSize ?? 1)) *
          Math.max(1, Math.round(input.dpSize ?? 1)) *
          Math.max(1, Math.round(input.pcpSize ?? 1))
        : 1;
      const directRedundantCands = computeAlignedRedundantCandidates({
        numExperts: moeInfo.numExperts,
        requested: origRedundant,
        epWorldSize: directEpWorld,
        canUseEplb,
        enableEp: isMoe,
        hasEplbFlag,
      });

      let directProbe: DeployPlanReport | null = null;
      for (const candRedundant of directRedundantCands) {
        const direct = evaluateDeployPlan({
          ...sanitizedInput,
          numRedundantExperts: candRedundant,
        });
        if (!directProbe) directProbe = direct;
        if (isDeployPlanHealthy(direct)) {
          const { patch, changes } = buildColocatedDiff(input, direct);
          return {
            solved: true,
            changed: changes.length > 0,
            patch,
            report: direct,
            summary:
              changes.length > 0 ? `已自动修成最小可行配比：${changes.join("，")}。` : "已修成可行配比。",
            changes,
          };
        }
      }

      const q4 = directProbe!.fourQuestions.q4Recommendation;
      if (q4.feasible && !q4.unsolvable && q4.recommendedTp !== null && q4.recommendedPp !== null) {
        const recTp = q4.recommendedTp;
        const recPp = q4.recommendedPp;
        const recDp = q4.recommendedDp ?? 1;
        const recPcp = q4.recommendedPcp ?? 1;
        const recDcp = q4.recommendedDcp ?? 1;
        const recPrec = sanitizePrecisionForCard(q4.recommendedPrecision, card, isMoe);
        const recUtil = q4.recommendedGpuMemoryUtilization;
        // Prefer EP=on for multi-rank MoE when equally healthy (Ascend MoE production standard)
        const epPreference: boolean[] =
          isMoe && recTp * recDp * recPcp > 1 && !q4.recommendedEnableEp
            ? [true, false]
            : [q4.recommendedEnableEp];

        for (const recEp of epPreference) {
          const recEpWorld = recEp ? recTp * recDp * recPcp : 1;
          const recRedundantCands = computeAlignedRedundantCandidates({
            numExperts: moeInfo.numExperts,
            requested: origRedundant,
            epWorldSize: recEpWorld,
            canUseEplb,
            enableEp: recEp,
            hasEplbFlag,
          });
          for (const candRedundant of recRedundantCands) {
            const candidate: DeployPlanInput = {
              ...sanitizedInput,
              weightPrecision: recPrec,
              tpSize: recTp,
              ppSize: recPp,
              dpSize: recDp,
              pcpSize: recPcp,
              dcpSize: recDcp,
              enableEp: recEp,
              ...(recTp <= 1 || !recEp ? { enableSharedExpertDp: false } : {}),
              numRedundantExperts: candRedundant,
              gpuMemoryUtilization: recUtil,
            };
            const candReport = evaluateDeployPlan(candidate);
            if (isDeployPlanHealthy(candReport)) {
              const { patch, changes } = buildColocatedDiff(input, candReport);
              return {
                solved: true,
                changed: changes.length > 0,
                patch,
                report: candReport,
                summary:
                  changes.length > 0 ? `已自动修成最小可行配比：${changes.join("，")}。` : "已修成可行配比。",
                changes,
              };
            }
          }
        }
      }
    }
  }

  return {
    solved: false,
    changed: false,
    patch: {},
    report: initial,
    summary: `在 ${card.shortName} 上即使降精并扩展至 64 逻辑卡仍无可行解，建议改换更大显存卡型（如 Atlas A2 64G / A3 / 950DT）。`,
    changes: [],
  };
}

/**
 * 切换模型时的智能合理起步默认值（混部单池）：
 * 依据模型规模、MoE/MLA 架构与目标卡型，优先给出生产常见且经 `evaluateDeployPlan` 验证可直接启动的精度与并行配比。
 */
export function getSmartColocatedStarterDefaults(
  model: string | ModelSpec | Record<string, unknown>,
  options?: SmartStarterOptions,
): ColocatedStarterDefaults {
  const spec = resolveSpecOrThrow(model);
  const cardId: AscendCalcCardId = options?.cardId ?? "a2-64g";
  const version: RuleVersion = options?.version ?? DEFAULT_RULE_VERSION;
  const card = getAscendCalcCard(cardId);
  const moe = getMoeInfo(spec);
  const paramsB = analyzeParams(spec).total / 1e9;
  const maxPos = spec.maxPosition > 0 ? spec.maxPosition : 32768;
  const starterMaxLen = Math.min(maxPos, options?.maxModelLen ?? (card.family === "310P" ? 8192 : 32768));
  const defaultUtil = card.family === "310P" ? 0.85 : moe.isMoe ? 0.9 : 0.92;
  const cudagraphMode: CudaGraphMode = card.family === "310P" ? "NONE" : "PIECEWISE";

  const starterPrecision: WeightPrecision =
    card.family === "310P"
      ? paramsB >= 10
        ? "w8a8sc_310p"
        : "fp16"
      : moe.isMoe
        ? "w8a8_dynamic"
        : paramsB >= 55
          ? "w8a8_dynamic"
          : card.hbmGiB <= 32 && paramsB >= 20
            ? "w8a8"
            : "bf16";

  // 1. Check curated Wave4 demo preset recommendation first (verified via evaluateDeployPlan)
  const matchedWave4 =
    typeof model === "string" ? findWave4DemoPreset(model) : WAVE4_DEMO_PRESETS.find((w) => w.id === spec.id);
  if (matchedWave4) {
    const curatedPrec = sanitizePrecisionForCard(matchedWave4.recommendedPrecision, card, moe.isMoe);
    const curatedTp = matchedWave4.recommendedTp;
    const curatedPp =
      card.id === "a3-die64g" && matchedWave4.id === "deepseek-v3-mla" ? 1 : matchedWave4.recommendedPp;
    const curatedDp =
      card.id === "a3-die64g" && matchedWave4.id === "deepseek-v3-mla" ? 2 : matchedWave4.recommendedDp;
    const curatedEp = matchedWave4.recommendedEnableEp && moe.isMoe;
    const curatedReport = evaluateDeployPlan({
      model: spec,
      cardId,
      version,
      weightPrecision: curatedPrec,
      kvCacheDtype: "auto",
      tpSize: curatedTp,
      ppSize: curatedPp,
      dpSize: curatedDp,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: curatedEp,
      gpuMemoryUtilization: defaultUtil,
      maxModelLen: starterMaxLen,
      cudagraphMode,
    });
    if (isDeployPlanHealthy(curatedReport)) {
      return {
        cardId,
        weightPrecision: curatedPrec,
        kvCacheDtype: "auto",
        tpSize: curatedTp,
        ppSize: curatedPp,
        dpSize: curatedDp,
        pcpSize: 1,
        dcpSize: 1,
        enableEp: curatedEp,
        gpuMemoryUtilization: defaultUtil,
        maxModelLen: starterMaxLen,
        cudagraphMode,
        rationale: `已按 ${spec.name} 推荐生产起步配比载入（${curatedPrec.toUpperCase()} · TP=${curatedTp}${curatedPp > 1 ? ` PP=${curatedPp}` : ""}${curatedDp > 1 ? ` DP=${curatedDp}` : ""}${curatedEp ? " · EP=开" : ""}），可直接启动。`,
      };
    }
  }

  // 2. Search clean power-of-2 production topologies (preferring PP=1 and EP=on for multi-rank MoE)
  const firstAttn = spec.layers[0]?.attention;
  const fullAttn = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? firstAttn;
  const hasMla = spec.layers.some(
    (l) => l.attention.kind === "mla" || (l.attention.kind === "dsa" && l.attention.kvLoraRank !== undefined),
  );
  const isGlmNext = (spec.modelType ?? "").toLowerCase().startsWith("glm5_next");
  const validTps = [1, 2, 4, 8, 16].filter((tp) => {
    if (isGlmNext && spec.numAttentionHeads !== undefined && spec.numAttentionHeads % tp !== 0) {
      return false;
    }
    if (firstAttn && firstAttn.numHeads % tp !== 0) return false;
    if (fullAttn && fullAttn.kind !== "linear_kda" && fullAttn.numHeads % tp !== 0) return false;
    if (!hasMla && fullAttn && fullAttn.kind !== "linear_kda") {
      return fullAttn.numKvHeads >= tp ? fullAttn.numKvHeads % tp === 0 : tp % fullAttn.numKvHeads === 0;
    }
    return true;
  });

  const numKvHeads = fullAttn && fullAttn.kind !== "linear_kda" ? fullAttn.numKvHeads : 8;
  const prodCandidates: Array<{ tp: number; pp: number; dp: number; enableEp: boolean }> = [];
  if (moe.isMoe) {
    // Power-of-2 worlds [1, 2, 4, 8, 16, 32], preferring PP=1 and EP=on (and avoiding KV replication when DP can share EP)
    for (const world of [1, 2, 4, 8, 16, 32]) {
      const combosForWorld: Array<{ tp: number; pp: number; dp: number; enableEp: boolean; score: number }> =
        [];
      for (const pp of [1, 2, 4]) {
        if (world % pp !== 0) continue;
        const perStage = world / pp;
        for (const tp of validTps) {
          if (perStage % tp !== 0) continue;
          const dp = perStage / tp;
          if (dp < 1 || (dp & (dp - 1)) !== 0) continue;
          if (world === 1) {
            combosForWorld.push({ tp: 1, pp: 1, dp: 1, enableEp: false, score: 0 });
          } else {
            const kvRepPenalty = !hasMla && tp > numKvHeads ? 2 : 0;
            const ppPenalty = (pp - 1) * 10;
            const tpTooSmallPenalty = tp === 1 && dp > 4 ? 3 : 0;
            combosForWorld.push({
              tp,
              pp,
              dp,
              enableEp: true,
              score: ppPenalty + kvRepPenalty + tpTooSmallPenalty,
            });
          }
        }
      }
      combosForWorld.sort((a, b) => a.score - b.score || b.tp - a.tp);
      for (const c of combosForWorld) {
        prodCandidates.push({ tp: c.tp, pp: c.pp, dp: c.dp, enableEp: c.enableEp });
      }
    }
  } else {
    for (const pp of [1, 2, 4]) {
      for (const tp of validTps) {
        if (tp * pp > 32) continue;
        prodCandidates.push({ tp, pp, dp: 1, enableEp: false });
      }
    }
  }

  for (const cand of prodCandidates) {
    const rep = evaluateDeployPlan({
      model: spec,
      cardId,
      version,
      weightPrecision: starterPrecision,
      kvCacheDtype: "auto",
      tpSize: cand.tp,
      ppSize: cand.pp,
      dpSize: cand.dp,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: cand.enableEp,
      gpuMemoryUtilization: defaultUtil,
      maxModelLen: starterMaxLen,
      cudagraphMode,
    });
    if (isDeployPlanHealthy(rep)) {
      const s = rep.inputSummary;
      return {
        cardId,
        weightPrecision: s.weightPrecision,
        kvCacheDtype: s.kvCacheDtype,
        tpSize: s.tpSize,
        ppSize: s.ppSize,
        dpSize: s.dpSize,
        pcpSize: s.pcpSize,
        dcpSize: s.dcpSize,
        enableEp: s.enableEp,
        gpuMemoryUtilization: s.gpuMemoryUtilization,
        maxModelLen: s.maxModelLen,
        cudagraphMode: s.cudagraphMode,
        rationale: `已为 ${spec.name} 自动匹配 ${card.shortName} 合理起步配比（${s.weightPrecision.toUpperCase()} · TP=${s.tpSize}${s.ppSize > 1 ? ` PP=${s.ppSize}` : ""}${s.dpSize > 1 ? ` DP=${s.dpSize}` : ""}${s.enableEp ? " · EP=开" : ""}），避免默认沿用高精/低卡导致爆红 OOM。`,
      };
    }
  }

  // 3. Fallback to full solver (handles quantization downgrade / constrained cards / non-standard heads)
  const solved = solveMinimalViableColocatedPlan({
    model: spec,
    cardId,
    version,
    weightPrecision: starterPrecision,
    kvCacheDtype: "auto",
    tpSize: 1,
    ppSize: 1,
    dpSize: 1,
    pcpSize: 1,
    dcpSize: 1,
    enableEp: moe.isMoe,
    gpuMemoryUtilization: defaultUtil,
    maxModelLen: starterMaxLen,
    cudagraphMode,
  });

  const s = solved.report.inputSummary;
  return {
    cardId,
    weightPrecision: s.weightPrecision,
    kvCacheDtype: s.kvCacheDtype,
    tpSize: s.tpSize,
    ppSize: s.ppSize,
    dpSize: s.dpSize,
    pcpSize: s.pcpSize,
    dcpSize: s.dcpSize,
    enableEp: s.enableEp,
    gpuMemoryUtilization: s.gpuMemoryUtilization,
    maxModelLen: s.maxModelLen,
    cudagraphMode: s.cudagraphMode,
    rationale: solved.solved
      ? `已为 ${spec.name} 自动匹配 ${card.shortName} 合理起步配比（${s.weightPrecision.toUpperCase()} · TP=${s.tpSize}${s.ppSize > 1 ? ` PP=${s.ppSize}` : ""}${s.dpSize > 1 ? ` DP=${s.dpSize}` : ""}${s.enableEp ? " · EP=开" : ""}），避免默认沿用高精/低卡导致爆红 OOM。`
      : `当前卡型 ${card.shortName} 无法装下 ${spec.name}，已填入最保守量化起步值，建议改换更大显存卡型。`,
  };
}
