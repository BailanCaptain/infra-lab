import { type CaptureSettings, captureSettings } from "./graphCapture";
import { getWeightPrecisionSpec, isNativeFloat, kvDtypeBytes } from "./precisions";
/**
 * PD 分离双池联合算账引擎（Prefill 池 + Decode 池）。
 * 共享同一份 `ResolvedModelSource`，独立调用 `evaluateDeployPlan` 核算 P / D 各自 7 级显存，
 * 直接复用 `src/sim/rules/domain4CpPd.ts` 全套 Mooncake/NIXL 跨池硬约束，并精确核算：
 * - 连接器方向与 P 端押块语义（MooncakeConnectorV1 / NixlConnector 为 D 主动拉取 + P 延迟释块；MooncakeLayerwiseConnector 为 P 逐层推送、P 完即释放）
 * - 去重后的单请求跨池 KV 传输量与 `kvHeadMergeRatio = min(TP_P, H_kv) / min(TP_D, H_kv)`（MLA 恒为 1:1）
 * - 全集群逻辑卡 / 物理卡 / 节点数与异构硬件标识。
 */

import { domain4Rules } from "../rules/domain4CpPd";
import {
  type CouplingCheckInput,
  type CudaGraphMode,
  DEFAULT_RULE_VERSION,
  type RuleMatch,
  type RuleVersion,
  VERIFIED_COMMITS,
} from "../rules/types";
import { analyzeParams, indexerBytesPerTokenLayer } from "./analyze";
import {
  buildCurrentPlanCliHint,
  type DeployPlanFinding,
  type DeployPlanReport,
  evaluateDeployPlan,
  evaluateDeployPlanFast,
  GIB,
  getAscendCalcCard,
  type KvCacheDtype,
  MIB,
  type WeightPrecision,
} from "./deployCalculator";
import { type AscendCalcCardId, getCardMaxRanksPerNode } from "./deployCards";
import type { ResolvedModelSource } from "./modelResolution";
import { type GlobalKvLayout, globalKvLayout, heldPrefill, logicalPayload } from "./pdPayload";
import { replicaPlacement } from "./placement";
import type { SupportedPdConnector } from "./scriptImporter";
import type { ModelSpec, QuantPrecisionMap } from "./types";

export interface PoolDeployInput extends CaptureSettings {
  totalDeviceGiB?: number | undefined;
  cardId: AscendCalcCardId;
  /** 该池部署多少个独立实例（如 2P4D 中的 2 和 4） */
  instanceCount: number;
  weightPrecision: WeightPrecision;
  activationDtype?: "bfloat16" | "float16" | undefined;
  kvCacheDtype: KvCacheDtype;
  indexerKvDtype?: "int8" | undefined;
  weightNzMode?: 0 | 1 | 2 | undefined;
  enableMlapo?: boolean | undefined;
  tpSize: number;
  ppSize: number;
  dpSize: number;
  dpLocalSize?: number | undefined;
  pcpSize: number;
  dcpSize: number;
  enableEp: boolean;
  enableSharedExpertDp?: boolean | undefined;
  enableEplb?: boolean | undefined;
  dynamicEplb?: boolean | undefined;
  numRedundantExperts?: number | undefined;
  gpuMemoryUtilization: number;
  maxModelLen: number;
  allowLongMaxModelLen?: boolean | undefined;
  maxNumBatchedTokens: number;
  maxNumSeqs: number;
  cudagraphMode: CudaGraphMode;
  enforceEager?: boolean | undefined;
  useV2ModelRunner?: boolean | undefined;
  hcclBuffsizeMiB?: number | undefined;
  blockSize?: number | undefined;
  userSpecifiedBlockSize?: boolean | undefined;
  visibleDevices?: readonly number[] | undefined;
  numSpecTokens?: number | undefined;
  speculativeConfig?: Readonly<Record<string, unknown>> | undefined;
  draftModelSpec?: ModelSpec | undefined;
  draftWeightPrecision?: WeightPrecision | undefined;
  includeVisionEncoder?: boolean | undefined;
}

export interface PdDeployPlanInput {
  model: ResolvedModelSource;
  version?: RuleVersion | undefined;
  connector: SupportedPdConnector;
  prefill: PoolDeployInput;
  decode: PoolDeployInput;
  /** Opt-in: include multimodal Vision Encoder (ViT + EC-Cache) on Prefill pool (Decode pool always skips ViT). */
  includeVisionEncoder?: boolean | undefined;
  /** P 端在途押块估算：单实例平均并发在途预填充/等待 D 拉取的 token 总量（可选） */
  /** 如果有逐请求数据，按最忙的 DP 组逐条计算，优先于总 token 估算。 */
  prefillInflightLengths?: readonly number[];
  prefillInflightTokensPerInstance?: number | undefined;
  /** 可选：来自 quant_model_description.json 的逐层/逐模块精度映射（默认自动取 model.quantPrecisionMap） */
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  /** 可选：D 池投机解码使用的独立草稿模型 ModelSpec */
  draftModelSpec?: ModelSpec | undefined;
  /** 可选：D 池独立草稿模型权重精度 */
  draftWeightPrecision?: WeightPrecision | undefined;
  /** 可选：跳过单池 Q4 1..64 卡推荐穷举（工作台实时滑块交互专用，Q1–Q3 与 Stages 1–7 全等） */
  skipRecommendation?: boolean | undefined;
}

export interface PdCrossPoolChecks {
  verdict: "pass" | "warn" | "blocked";
  tpDivisible: boolean;
  decodePpIsOne: boolean;
  decodePcpIsOne: boolean;
  ppPcpMutexOk: boolean;
  gqaC8Allowed: boolean;
  kvDtypeAligned: boolean;
  blockSizeAligned: boolean;
  /** Hardware-selected cache ABI (e.g. V4.1 A5 packed vs A2/A3 BF16+INT8 CED pages) matches. */
  cacheAbiAligned?: boolean;
  findings: readonly DeployPlanFinding[];
}

export interface PdKvHandoffAccounting {
  layout: GlobalKvLayout;
  prefillLimitingStage: number;
  /** 连接器传输方向语义：MooncakeV1 / Nixl 为 D 主动拉取（d-pull），MooncakeLayerwise 为 P 逐层推送（p-push） */
  transferDirection: "d-pull" | "p-push";
  /** KV 头合并比：MLA 为 1；GQA/MHA/MQA 为 min(TP_P, H_kv) / min(TP_D, H_kv) */
  kvHeadMergeRatio: number;
  /** 去重后的全模型单 token 唯一 KV 字节数（不含 TP 复制份，含全 PP 层与稀疏索引器） */
  kvBytesPerTokenGlobal: number;
  /** 混合线性注意力（KDA 等）每请求全层唯一固定递推态字节数 */
  fixedLinearStateBytesGlobal: number;
  /** P 端单卡延迟归还押块占用估算（GiB；MooncakeLayerwise 为 0） */
  prefillHeldWindowGiB: number;
  /** P 端单卡 KV 池扣除在途押块后的剩余余量（GiB，负值表示在途押块超池） */
  prefillPoolMarginAfterHoldGiB: number;
  /** 单条满长请求跨实例唯一 KV（+ 线性递推态）网络传输载荷（MiB） */
  singleReqTransferMiBAtMaxLen: number;
  /** 面向 UI 与 3D 走廊的准确机制说明 */
  handoffMechanismNote: string;
}

export interface PdClusterTotals {
  prefillInstances: number;
  decodeInstances: number;
  prefillRanksPerInstance: number;
  decodeRanksPerInstance: number;
  prefillNodesPerInstance: number;
  decodeNodesPerInstance: number;
  prefillTotalRanks: number;
  decodeTotalRanks: number;
  prefillTotalPhysicalCards: number;
  decodeTotalPhysicalCards: number;
  prefillTotalNodes: number;
  decodeTotalNodes: number;
  totalRanks: number;
  totalPhysicalCards: number;
  sharedNodes: number;
  totalNodes: number;
  isHeterogeneousHardware: boolean;
}

/** Placement is shared by the static report and every cached solver variant.
 * The studio reserves distinct hosts per P/D instance. Explicit packed searches
 * may share a host (never a board) when both pools fit and use identical devices.
 * Fill complete hosts from the larger role, then the remaining host with the
 * smaller role. The planner does not assume remapping for fixed device masks. */
export function pdClusterTotals(
  prefillPlan: DeployPlanReport,
  decodePlan: DeployPlanReport,
  prefillInstances: number,
  decodeInstances: number,
  packedHostRanks?: number,
): PdClusterTotals {
  const isHeterogeneousHardware = prefillPlan.card.id !== decodePlan.card.id;
  const packed =
    packedHostRanks !== undefined &&
    !isHeterogeneousHardware &&
    !prefillPlan.placement.order &&
    !decodePlan.placement.order;
  const group = (plan: DeployPlanReport, count: number) => {
    const ranks = plan.fourQuestions.q2Capacity.currentTotalCards;
    const allocation = replicaPlacement(plan, count, !packed, packed ? packedHostRanks : undefined);
    const cards = allocation.cards / count;
    const unitNodes = allocation.nodes / Math.ceil(count / allocation.slots);
    return { ranks, cards, unitNodes, count, slots: allocation.slots, nodes: allocation.nodes };
  };
  const p = group(prefillPlan, prefillInstances);
  const d = group(decodePlan, decodeInstances);
  let sharedNodes = 0;
  if (packed && p.unitNodes === 1 && d.unitNodes === 1) {
    const [big, small] = p.cards > d.cards || (p.cards === d.cards && p.ranks >= d.ranks) ? [p, d] : [d, p];
    const used = ((big.count - 1) % big.slots) + 1;
    const ranks = Math.min(packedHostRanks, getCardMaxRanksPerNode(prefillPlan.card.id));
    const cards = Math.ceil(ranks / prefillPlan.card.diesPerPhysicalCard);
    const overlap = Math.min(
      small.count,
      Math.floor((cards - used * big.cards) / small.cards),
      Math.floor((ranks - used * big.ranks) / small.ranks),
    );
    if (overlap > 0) {
      sharedNodes = 1;
      small.nodes = 1 + Math.ceil((small.count - overlap) / small.slots);
    }
  }
  return {
    prefillInstances,
    decodeInstances,
    prefillRanksPerInstance: p.ranks,
    decodeRanksPerInstance: d.ranks,
    prefillNodesPerInstance: p.unitNodes,
    decodeNodesPerInstance: d.unitNodes,
    prefillTotalRanks: p.count * p.ranks,
    decodeTotalRanks: d.count * d.ranks,
    prefillTotalPhysicalCards: p.count * p.cards,
    decodeTotalPhysicalCards: d.count * d.cards,
    prefillTotalNodes: p.nodes,
    decodeTotalNodes: d.nodes,
    sharedNodes,
    totalRanks: p.count * p.ranks + d.count * d.ranks,
    totalPhysicalCards: p.count * p.cards + d.count * d.cards,
    totalNodes: p.nodes + d.nodes - sharedNodes,
    isHeterogeneousHardware,
  };
}

export interface PdDeployPlanReport {
  model: ResolvedModelSource;
  version: RuleVersion;
  connector: SupportedPdConnector;
  prefillPlan: DeployPlanReport;
  decodePlan: DeployPlanReport;
  crossPoolChecks: PdCrossPoolChecks;
  kvHandoffAccounting: PdKvHandoffAccounting;
  clusterTotals: PdClusterTotals;
}

function getDomain4Rule(id: string) {
  return domain4Rules.find((r) => r.id === id);
}

function ruleMatchToPlanFinding(match: RuleMatch): DeployPlanFinding {
  return {
    id: match.ruleId,
    severity: match.judgment === "error" ? "error" : "warn",
    title: match.title,
    message: match.message,
    ...(match.remediation ? { remediation: match.remediation } : {}),
    sources: match.sources,
  };
}

function resolveEffectiveAutoFloatDtype(plan: DeployPlanReport): "float16" | "bfloat16" {
  const s = plan.inputSummary;
  if (
    s.activationDtype === "float16" ||
    plan.card.family === "310P" ||
    s.weightPrecision === "fp16" ||
    s.weightPrecision === "w8a8sc_310p"
  ) {
    return "float16";
  }
  if (s.activationDtype === "bfloat16" || s.weightPrecision === "bf16") {
    return "bfloat16";
  }
  return plan.spec.dtype === "float16" ? "float16" : "bfloat16";
}

function resolveEffectiveKvDtypeLabel(
  plan: DeployPlanReport,
): "float16" | "bfloat16" | Exclude<KvCacheDtype, "auto"> {
  const kd = plan.inputSummary.kvCacheDtype;
  if (kd === "int8") return "int8";
  if (isNativeFloat(kd)) {
    // Per deployCalculator.ts#L4693: MLA falls back to 2B float when mxfp8 KV is requested
    return kd === "mxfp8" && plan.wave4Arch.hasMla ? resolveEffectiveAutoFloatDtype(plan) : kd;
  }
  return resolveEffectiveAutoFloatDtype(plan);
}

function resolveKvElemBytesForPool(plan: DeployPlanReport): number {
  return kvDtypeBytes(resolveEffectiveKvDtypeLabel(plan));
}

/**
 * 规整单个 PD 池的输入参数：
 * - 强制 TP/PP/DP/PCP/DCP/instanceCount 为 >= 1 的整数
 * - P3 收口：每当 `tpSize <= 1` 或 `enableEp === false` 时清理残留 `enableSharedExpertDp`
 * - 关闭 EP 时同步清理 `enableEplb` / `dynamicEplb` / `numRedundantExperts`
 */
export function sanitizePoolDeployInput(pool: PoolDeployInput): PoolDeployInput {
  const tpSize = Math.max(1, Math.trunc(pool.tpSize || 1));
  const ppSize = Math.max(1, Math.trunc(pool.ppSize || 1));
  const dpSize = Math.max(1, Math.trunc(pool.dpSize || 1));
  const pcpSize = Math.max(1, Math.trunc(pool.pcpSize || 1));
  const dcpSize = Math.max(1, Math.trunc(pool.dcpSize || 1));
  const instanceCount = Math.max(1, Math.trunc(pool.instanceCount || 1));
  const enableEp = Boolean(pool.enableEp);

  const sanitized: PoolDeployInput = {
    ...pool,
    tpSize,
    ppSize,
    dpSize,
    pcpSize,
    dcpSize,
    instanceCount,
    enableEp,
  };

  if (tpSize <= 1 || !enableEp) {
    sanitized.enableSharedExpertDp = undefined;
  }
  if (!enableEp) {
    sanitized.enableEplb = undefined;
    sanitized.dynamicEplb = undefined;
    sanitized.numRedundantExperts = undefined;
  }
  return sanitized;
}

/**
 * 合并 UI/脚本对单个 PD 池的局部补丁并自动规整（例如 TP 调为 1 时立即清除残留 `enableSharedExpertDp`）。
 */
export function applyPdPoolPatch(prev: PoolDeployInput, patch: Partial<PoolDeployInput>): PoolDeployInput {
  return sanitizePoolDeployInput({
    ...prev,
    ...patch,
  });
}

/**
 * 评估 PD 分离双池部署方案（共享模型真源 + 独立双池 7 级显存 + 跨池规则联检 + KV 交接与集群总账）。
 */
export function evaluatePdDeployPlan(input: PdDeployPlanInput): PdDeployPlanReport {
  const version = input.version ?? DEFAULT_RULE_VERSION;
  const cleanPrefill = sanitizePoolDeployInput(input.prefill);
  const cleanDecode = sanitizePoolDeployInput(input.decode);
  const resolvedQuantPrecisionMap =
    input.quantPrecisionMap ?? input.model.quantPrecisionMap ?? input.model.quantHint?.precisionMap;
  const isCustomConfigJson = input.model.tier === "hf-config-json";
  const evalPool = (pool: PoolDeployInput, kvConsumer: boolean): DeployPlanReport => {
    // A shared ModelSlim description only applies to pools running the
    // corresponding checkpoint precision. The two pools may use different weights.
    const sourcePrecision = input.model.quantHint?.suggestedPrecision;
    const useQuantMap = !sourcePrecision || sourcePrecision === pool.weightPrecision;
    const resolvedDraftSpec = pool.draftModelSpec ?? input.draftModelSpec;
    const resolvedDraftPrec = pool.draftWeightPrecision ?? input.draftWeightPrecision;
    const evaluatePool = input.skipRecommendation ? evaluateDeployPlanFast : evaluateDeployPlan;
    return evaluatePool({
      model: input.model.spec,
      ...(input.model.cliModelHint ? { cliModelName: input.model.cliModelHint } : {}),
      cardId: pool.cardId,
      kvConsumer,
      enableMlapo: pool.enableMlapo,
      visibleDevices: pool.visibleDevices,
      version,
      weightPrecision: pool.weightPrecision,
      ...(pool.activationDtype ? { activationDtype: pool.activationDtype } : {}),
      kvCacheDtype: pool.kvCacheDtype,
      indexerKvDtype: pool.indexerKvDtype,
      ...(pool.weightNzMode !== undefined ? { weightNzMode: pool.weightNzMode } : {}),
      tpSize: pool.tpSize,
      ppSize: pool.ppSize,
      dpSize: pool.dpSize,
      ...(pool.dpLocalSize !== undefined ? { dpLocalSize: pool.dpLocalSize } : {}),
      pcpSize: pool.pcpSize,
      dcpSize: pool.dcpSize,
      enableEp: pool.enableEp,
      ...(pool.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
      ...(pool.enableEplb !== undefined ? { enableEplb: pool.enableEplb } : {}),
      ...(pool.dynamicEplb !== undefined ? { dynamicEplb: pool.dynamicEplb } : {}),
      ...(pool.numRedundantExperts !== undefined && pool.numRedundantExperts > 0
        ? { numRedundantExperts: pool.numRedundantExperts }
        : {}),
      totalDeviceGiB: pool.totalDeviceGiB,
      gpuMemoryUtilization: pool.gpuMemoryUtilization,
      maxModelLen: pool.maxModelLen,
      ...(pool.allowLongMaxModelLen !== undefined ? { allowLongMaxModelLen: pool.allowLongMaxModelLen } : {}),
      maxNumBatchedTokens: pool.maxNumBatchedTokens,
      maxNumSeqs: pool.maxNumSeqs,
      ...captureSettings(pool),
      cudagraphMode: pool.cudagraphMode,
      ...(pool.enforceEager !== undefined ? { enforceEager: pool.enforceEager } : {}),
      ...(pool.useV2ModelRunner !== undefined ? { useV2ModelRunner: pool.useV2ModelRunner } : {}),
      ...(pool.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: pool.hcclBuffsizeMiB } : {}),
      ...(pool.blockSize !== undefined ? { blockSize: pool.blockSize } : {}),
      ...(pool.userSpecifiedBlockSize ? { userSpecifiedBlockSize: true } : {}),
      ...(pool.numSpecTokens !== undefined ? { numSpecTokens: pool.numSpecTokens } : {}),
      ...(pool.speculativeConfig ? { speculativeConfig: pool.speculativeConfig } : {}),
      ...(useQuantMap && resolvedQuantPrecisionMap ? { quantPrecisionMap: resolvedQuantPrecisionMap } : {}),
      ...(resolvedDraftSpec ? { draftModelSpec: resolvedDraftSpec } : {}),
      ...(resolvedDraftPrec ? { draftWeightPrecision: resolvedDraftPrec } : {}),
      ...(isCustomConfigJson ? { isCustomConfigJson: true } : {}),
      ...((pool.includeVisionEncoder ?? input.includeVisionEncoder) ? { includeVisionEncoder: true } : {}),
    });
  };

  const prefillPlan = evalPool(cleanPrefill, false);
  const decodePlan = evalPool(cleanDecode, true);

  const pS = prefillPlan.inputSummary;
  const dS = decodePlan.inputSummary;
  const globalKv = globalKvLayout(prefillPlan, resolveKvElemBytesForPool(prefillPlan));
  const hasMla = prefillPlan.wave4Arch.hasMla;
  const hasCsa2 = prefillPlan.wave4Arch.hasCsa2;
  const hasKda = prefillPlan.wave4Arch.hasKda;

  const findings: DeployPlanFinding[] = [];
  const pushRuleMatch = (ruleId: string, ci: CouplingCheckInput): boolean => {
    const rule = getDomain4Rule(ruleId);
    if (!rule) return false;
    const match = rule.evaluate(ci, version);
    if (match) {
      findings.push(ruleMatchToPlanFinding(match));
      return true;
    }
    return false;
  };

  // 1. TP_P % TP_D == 0 (Mooncake): per mooncake-connector.md#L147-L148 & pd-disaggregation.md#L261,
  // pure MLA (hasMla && !hasKda) replicates single latent head across TP and does NOT require TP_P % TP_D == 0;
  // non-MLA (GQA/MHA/MQA) and Hybrid MLA+KDA/Mamba (mooncake_connector.py#L4041) DO enforce TP_P % TP_D == 0.
  const requiresMooncakeTpDivisible = !hasMla || hasKda;
  const tpBlocked = requiresMooncakeTpDivisible
    ? pushRuleMatch("d4-mooncake-tp-p-divisible-tp-d", {
        kvConnector: input.connector,
        prefillTpSize: pS.tpSize,
        decodeTpSize: dS.tpSize,
      })
    : false;
  const tpDivisible = !tpBlocked;

  // 2. Decode PP == 1 (Mooncake)
  const decodePpBlocked = pushRuleMatch("d4-mooncake-decode-pp-eq-1", {
    kvConnector: input.connector,
    kvRole: "kv_consumer",
    ppSize: dS.ppSize,
  });
  const decodePpIsOne = !decodePpBlocked;

  // 3. Decode PCP == 1 (Mooncake)
  const decodePcpBlocked = pushRuleMatch("d4-mooncake-decode-pcp-eq-1", {
    kvConnector: input.connector,
    kvRole: "kv_consumer",
    pcpSize: dS.pcpSize,
  });
  const decodePcpIsOne = !decodePcpBlocked;

  // 4. PP > 1 && PCP > 1 mutex on P or D (Mooncake)
  const pPpPcpBlocked = pushRuleMatch("d4-mooncake-pp-pcp-mutex", {
    kvConnector: input.connector,
    kvRole: "kv_producer",
    ppSize: pS.ppSize,
    pcpSize: pS.pcpSize,
  });
  const dPpPcpBlocked =
    !pPpPcpBlocked &&
    pushRuleMatch("d4-mooncake-pp-pcp-mutex", {
      kvConnector: input.connector,
      kvRole: "kv_consumer",
      ppSize: dS.ppSize,
      pcpSize: dS.pcpSize,
    });
  const ppPcpMutexOk = !pPpPcpBlocked && !dPpPcpBlocked;

  // 5. Mooncake non-layerwise GQA + C8 (int8) KV forbidden
  const eitherC8 = pS.kvCacheDtype === "int8" || dS.kvCacheDtype === "int8";
  const gqaC8Blocked = eitherC8
    ? pushRuleMatch("d4-mooncake-gqa-c8-forbidden", {
        kvConnector: input.connector,
        enableC8Quant: true,
        useMla: hasMla,
        usesSfaSparse: hasCsa2,
        numAttentionHeads: globalKv.numAttentionHeads,
        numKvHeads: globalKv.numKvHeads,
      })
    : false;
  const gqaC8Allowed = !gqaC8Blocked;

  // 6. Effective KV cache dtype alignment between P & D (catches BF16 vs FP16 even when both request "auto")
  const pEffKvDtype = resolveEffectiveKvDtypeLabel(prefillPlan);
  const dEffKvDtype = resolveEffectiveKvDtypeLabel(decodePlan);
  // Compare every owning layer. Equal total page sizes can still put
  // INT8+scale on different layers at the two ends of a raw KV handoff.
  const badIndexLayer = prefillPlan.spec.layers.find((l, i) => {
    const a = l.attention,
      b = decodePlan.spec.layers[i]!.attention;
    return a.kind === "dsa" && indexerBytesPerTokenLayer(a) !== indexerBytesPerTokenLayer(b);
  });
  const kvDtypeAligned = pEffKvDtype === dEffKvDtype && !badIndexLayer;
  if (badIndexLayer)
    findings.push({
      id: "pd-indexer-cache-mismatch",
      severity: "error",
      title: "两端的稀疏索引缓存布局不同",
      message: `第 ${badIndexLayer.index} 层的索引项大小不同，当前方案无法按相同页面直接传输。`,
      remediation: "请对齐两端的 indexer_kv_dtype 和量化描述中生效的索引层。",
      sources: ["vllm_ascend/core/kv_cache_interface.py · AscendSFAIndexerCacheSpec"],
    });
  if (pEffKvDtype !== dEffKvDtype) {
    findings.push({
      id: "pd-kv-cache-dtype-mismatch",
      severity: "error",
      title: "Prefill 与 Decode 的生效 KV Cache 精度不一致",
      message: `Prefill 生效 KV 精度为 '${pEffKvDtype}'（配置 '${pS.kvCacheDtype}'），Decode 生效 KV 精度为 '${dEffKvDtype}'（配置 '${dS.kvCacheDtype}'），跨实例 KV 布局字节格式不兼容。`,
      remediation: "统一 P / D 两侧的 --kv-cache-dtype 与激活精度（如统一 BF16 或 FP16）。",
      sources: [
        "wiki:pd-disaggregation",
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L2259`,
      ],
    });
  }

  // 7. Effective block_size alignment between P & D
  const blockSizeAligned = pS.effectiveBlockSize === dS.effectiveBlockSize;
  if (!blockSizeAligned) {
    findings.push({
      id: "pd-block-size-mismatch",
      severity: "error",
      title: "Prefill 与 Decode 的生效 block_size 不一致",
      message: `Prefill 生效 block_size=${pS.effectiveBlockSize}，Decode 生效 block_size=${dS.effectiveBlockSize}，分页块大小不同会导致跨实例块号映射错位。`,
      remediation: "在 P / D 两侧显式统一 --block-size（常规 128，MXFP8 需为 512 倍数）。",
      sources: [
        "wiki:pd-disaggregation",
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/distributed/kv_transfer/kv_p2p/mooncake_connector.py#L2259`,
      ],
    });
  }

  // 8. Hardware-selected CED / V4 cache ABI (DeepSeek-V4 / V4.1*): physical page layout is
  // selected from the card (A5 packed/aligned rows vs A2/A3 BF16 + 130 B index rows), independent
  // of --kv-cache-dtype, so heterogeneous A5 <-> A2/A3 pages cannot be copied 1:1.
  const usesCed = prefillPlan.spec.layers.some(
    (l) => l.attention.isKvSource !== undefined || Boolean(l.attention.v4),
  );
  const pPacked = prefillPlan.card.family === "A5";
  const dPacked = decodePlan.card.family === "A5";
  if (usesCed && pPacked !== dPacked) {
    const isV4Only = prefillPlan.spec.layers.every((l) => l.attention.isKvSource === undefined);
    findings.push({
      id: "pd-ced-cache-abi-mismatch",
      severity: "error",
      title: isV4Only
        ? "Prefill 与 Decode 的 DeepSeek-V4 压缩缓存物理布局不同"
        : "Prefill 与 Decode 的 V4.1 CED 缓存物理布局不同",
      message: `${prefillPlan.card.shortName}（${pPacked ? "A5 硬件对齐布局" : "A2/A3 130 B 索引布局"}，单块 ${prefillPlan.fourQuestions.q2Capacity.kvBytesPerBlock.toLocaleString("en-US")} B）与 ${decodePlan.card.shortName}（${dPacked ? "A5 硬件对齐布局" : "A2/A3 130 B 索引布局"}，单块 ${decodePlan.fourQuestions.q2Capacity.kvBytesPerBlock.toLocaleString("en-US")} B）的物理块布局不同，即使 --kv-cache-dtype 与 block_size 相同，跨池页面也无法按字节直接传输。`,
      remediation: "让 P / D 两池同为 Ascend 950（950PR / 950DT）或同为 A2 / A3。",
      sources: [
        isV4Only
          ? `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/models/deepseek_v4/cache_config.py`
          : `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/models/deepseek_v41/cache_config.py#L38-L115`,
        "wiki:pd-disaggregation",
      ],
    });
  }

  // 9. C8_MXFP KV only supports the MooncakeConnectorV1 handoff path.
  if (
    (pS.kvCacheDtype === "mxfp8" || dS.kvCacheDtype === "mxfp8") &&
    input.connector !== "MooncakeConnectorV1"
  ) {
    findings.push({
      id: "pd-mxfp8-kv-connector-unsupported",
      severity: "error",
      title: "MXFP8 (C8_MXFP) KV 仅支持 MooncakeConnectorV1 交接",
      message: `C8_MXFP 注意力在 ${input.connector} 下会拒绝启动。`,
      remediation: "改用 MooncakeConnectorV1，或将 KV 精度改为 auto / int8。",
      sources: [
        `vllm-ascend@${VERIFIED_COMMITS.vllmAscendV034}:vllm_ascend/attention/attention_c8_mxfp.py#L880`,
        "wiki:kv-cache-quantization",
      ],
    });
  }

  // 10. NixlConnector note on Ascend
  if (input.connector === "NixlConnector") {
    findings.push({
      id: "pd-nixl-ascend-note",
      severity: "warn",
      title: "NixlConnector 为上游通用/CUDA 拉取路径（30s 动态心跳租约）",
      message:
        "昇腾生产集群默认主力连接器为 MooncakeConnectorV1 / MooncakeLayerwiseConnector；NixlConnector 采用 30s 初始租约 + 5s 心跳续约（20s 续约窗口），请确认部署环境已启用对应传输后端。",
      sources: ["wiki:pd-disaggregation"],
    });
  }

  const hasCrossError = findings.some((f) => f.severity === "error");
  const hasCrossWarn = findings.some((f) => f.severity === "warn");
  const crossVerdict: "pass" | "warn" | "blocked" = hasCrossError
    ? "blocked"
    : hasCrossWarn
      ? "warn"
      : "pass";

  // KV Handoff Accounting
  const isLayerwise = input.connector === "MooncakeLayerwiseConnector";
  const transferDirection: "d-pull" | "p-push" = isLayerwise ? "p-push" : "d-pull";

  // Per mooncake-connector.md#L138-L148:
  // MLA replicates single latent head across TP => 1:1; GQA merges min(TP_P, H_kv) / min(TP_D, H_kv)
  const kvHeadMergeRatio = hasMla
    ? 1
    : Math.min(pS.tpSize, Math.max(1, globalKv.numKvHeads)) /
      Math.max(1, Math.min(dS.tpSize, Math.max(1, globalKv.numKvHeads)));

  const transferMaxLen = Math.min(pS.maxModelLen, dS.maxModelLen);
  const singleReqTransferMiBAtMaxLen = logicalPayload(globalKv, transferMaxLen) / MIB;
  const inflight =
    input.prefillInflightLengths ??
    input.prefillInflightTokensPerInstance ??
    Math.min(pS.maxNumBatchedTokens, pS.maxModelLen);
  const held = heldPrefill(prefillPlan, isLayerwise ? 0 : inflight);
  const prefillHeldWindowGiB = held.held / GIB;
  const prefillPoolMarginAfterHoldGiB = held.margin / GIB;

  const handoffMechanismNote = isLayerwise
    ? "MooncakeLayerwiseConnector（P 逐层推送）：D 端在 Prefill 启动前预分配目的块，P 端算完每层立即向 D 推送，单请求 P 端完成后立即释放源块（无请求后延迟押块）。"
    : input.connector === "NixlConnector"
      ? "NixlConnector（D 主动拉取 + 30s 动态心跳租约）：P 端完成后延迟归还源块，D 端约每 5s 发心跳续约（20s 续约窗口）并批量拉取，读完回报后 P 释放源块。"
      : "MooncakeConnectorV1（D 主动拉取 + P 延迟释块）：P 端算完提示词后延迟归还源块（失联兜底超时 480s），D 端持地址簿批量直读显存并回报完成后 P 才释放源块。";

  return {
    model: input.model,
    version,
    connector: input.connector,
    prefillPlan,
    decodePlan,
    crossPoolChecks: {
      verdict: crossVerdict,
      tpDivisible,
      decodePpIsOne,
      decodePcpIsOne,
      ppPcpMutexOk,
      gqaC8Allowed,
      kvDtypeAligned,
      blockSizeAligned,
      cacheAbiAligned: !(usesCed && pPacked !== dPacked),
      findings,
    },
    kvHandoffAccounting: {
      layout: globalKv,
      prefillLimitingStage: held.stage,
      transferDirection,
      kvHeadMergeRatio,
      kvBytesPerTokenGlobal: globalKv.kvBytesPerTokenGlobal,
      fixedLinearStateBytesGlobal: globalKv.fixedLinearStateBytesGlobal,
      prefillHeldWindowGiB,
      prefillPoolMarginAfterHoldGiB,
      singleReqTransferMiBAtMaxLen,
      handoffMechanismNote,
    },
    clusterTotals: pdClusterTotals(
      prefillPlan,
      decodePlan,
      cleanPrefill.instanceCount,
      cleanDecode.instanceCount,
    ),
  };
}

/**
 * 一键生成带 `--kv-transfer-config` 的 Prefill (`kv_producer`) 与 Decode (`kv_consumer`) 启动命令。
 */
export function buildPdServeCliCommands(report: PdDeployPlanReport): {
  prefillCommand: string;
  decodeCommand: string;
} {
  const pS = report.prefillPlan.inputSummary;
  const dS = report.decodePlan.inputSummary;
  const extraConfig = {
    prefill: { dp_size: pS.dpSize, tp_size: pS.tpSize },
    decode: { dp_size: dS.dpSize, tp_size: dS.tpSize },
  };
  const pTransfer = JSON.stringify({
    kv_connector: report.connector,
    kv_role: "kv_producer",
    kv_port: 30000,
    kv_connector_extra_config: extraConfig,
  });
  const dTransfer = JSON.stringify({
    kv_connector: report.connector,
    kv_role: "kv_consumer",
    kv_port: 31000,
    kv_connector_extra_config: extraConfig,
  });
  // Vision weights / encoder activations are excluded from the budgeted ledger: disable
  // multimodal inputs so neither pool profiles or serves an unbudgeted ViT (deployPackTar parity).
  const mmFlag =
    report.prefillPlan.visionEncoderAvailable && !report.prefillPlan.visionEncoderLedger?.includedInBudget
      ? ` --limit-mm-per-prompt '{"image":0,"video":0}'`
      : "";
  return {
    prefillCommand: `${buildCurrentPlanCliHint(report.prefillPlan)}${mmFlag} --port 8100 --kv-transfer-config '${pTransfer}'`,
    decodeCommand: `${buildCurrentPlanCliHint(report.decodePlan)}${mmFlag} --port 8200 --kv-transfer-config '${dTransfer}'`,
  };
}

// ─── PD 智能起步默认值 & 一键修成最小可行配比 ───────────────────────────────

export interface SmartPdStarterOptions {
  /** 可选指定 Prefill 池卡型 */
  prefillCardId?: AscendCalcCardId | undefined;
  /** 可选指定 Decode 池卡型 */
  decodeCardId?: AscendCalcCardId | undefined;
  /** 可选规则基线版本 */
  version?: RuleVersion | undefined;
  /** 可选连接器（默认 MooncakeConnectorV1） */
  connector?: SupportedPdConnector | undefined;
  /** 可选目标上下文长度 */
  maxModelLen?: number | undefined;
}

export interface PdStarterDefaults {
  connector: SupportedPdConnector;
  prefill: PoolDeployInput;
  decode: PoolDeployInput;
  prefillInflightTokensPerInstance: number;
  rationale: string;
}

export interface PdAutoFixResult {
  solved: boolean;
  changed: boolean;
  connector: SupportedPdConnector;
  prefill: PoolDeployInput;
  decode: PoolDeployInput;
  report: PdDeployPlanReport;
  summary: string;
  changes: readonly string[];
}

function isSinglePoolPlanHealthy(plan: DeployPlanReport): boolean {
  return (
    plan.fourQuestions.q1Fit.verdict !== "blocked" &&
    plan.fourQuestions.q2Capacity.oomStatus === "fits" &&
    plan.headroomStatus !== "overflow"
  );
}

function isPdReportHealthy(report: PdDeployPlanReport): boolean {
  return (
    isSinglePoolPlanHealthy(report.prefillPlan) &&
    isSinglePoolPlanHealthy(report.decodePlan) &&
    report.crossPoolChecks.verdict !== "blocked" &&
    report.kvHandoffAccounting.prefillPoolMarginAfterHoldGiB >= 0
  );
}

function sanitizePoolPrecisionForCard(
  precision: WeightPrecision,
  cardId: AscendCalcCardId,
  isMoe: boolean,
  forceFp16Float: boolean,
  forceBf16Float: boolean,
): WeightPrecision {
  const card = getAscendCalcCard(cardId);
  if (card.family === "310P") {
    return precision === "fp16" || precision === "w8a8sc_310p" ? precision : "w8a8sc_310p";
  }
  if (precision === "w8a8sc_310p") {
    return isMoe ? "w8a8_dynamic" : "w8a8";
  }
  if ((precision === "fp8_block" || isNativeFloat(precision)) && !card.supportsNativeFp8) {
    return isMoe ? "w8a8_dynamic" : "w8a8";
  }
  if (forceFp16Float && precision === "bf16") {
    return "fp16";
  }
  if (forceBf16Float && precision === "fp16") {
    return "bf16";
  }
  return precision;
}

function computeAlignedPdRedundantCandidates(params: {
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

function getValidTpChoicesForModel(model: ResolvedModelSource): number[] {
  const spec = model.spec;
  const firstAttn = spec.layers[0]?.attention;
  const fullAttn = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention ?? firstAttn;
  const hasMla = spec.layers.some(
    (l) => l.attention.kind === "mla" || (l.attention.kind === "dsa" && l.attention.kvLoraRank !== undefined),
  );
  const isGlmNext = (spec.modelType ?? "").toLowerCase().startsWith("glm5_next");
  return [1, 2, 4, 8, 16].filter((tp) => {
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
}

interface PoolCandidateEntry {
  pool: PoolDeployInput;
  ranks: number;
  precisionStep: number;
  preservesHealthyOrig: boolean;
}

function searchPoolCandidatesByTp(params: {
  model: ResolvedModelSource;
  version: RuleVersion;
  role: "prefill" | "decode";
  basePool: PoolDeployInput;
  isMoe: boolean;
  numExperts: number;
  origPoolHealthy: boolean;
  validTps: readonly number[];
  precisionOrder: readonly WeightPrecision[];
  quantPrecisionMap?: QuantPrecisionMap | undefined;
  draftModelSpec?: ModelSpec | undefined;
  draftWeightPrecision?: WeightPrecision | undefined;
}): PoolCandidateEntry[] {
  const {
    model,
    version,
    role,
    basePool,
    isMoe,
    numExperts,
    origPoolHealthy,
    validTps,
    precisionOrder,
    quantPrecisionMap,
    draftModelSpec,
    draftWeightPrecision,
  } = params;
  const card = getAscendCalcCard(basePool.cardId);
  const canUseEplb = card.family === "A3" || card.family === "A5";
  const hasEplbFlag = Boolean(basePool.enableEplb || basePool.dynamicEplb);
  const origRedundant = Math.max(0, Math.trunc(basePool.numRedundantExperts ?? 0));
  const maxRanksPerNode = getCardMaxRanksPerNode(basePool.cardId);
  const results: PoolCandidateEntry[] = [];

  const evalSingle = (cand: PoolDeployInput): boolean => {
    const clean = sanitizePoolDeployInput(cand);
    const sourcePrecision = model.quantHint?.suggestedPrecision;
    const useQuantMap = !sourcePrecision || sourcePrecision === clean.weightPrecision;
    const rep = evaluateDeployPlanFast({
      model: model.spec,
      ...(model.cliModelHint ? { cliModelName: model.cliModelHint } : {}),
      cardId: clean.cardId,
      version,
      weightPrecision: clean.weightPrecision,
      ...(clean.activationDtype ? { activationDtype: clean.activationDtype } : {}),
      kvCacheDtype: clean.kvCacheDtype,
      indexerKvDtype: clean.indexerKvDtype,
      kvConsumer: role === "decode",
      enableMlapo: clean.enableMlapo,
      ...(clean.weightNzMode !== undefined ? { weightNzMode: clean.weightNzMode } : {}),
      tpSize: clean.tpSize,
      ppSize: clean.ppSize,
      dpSize: clean.dpSize,
      pcpSize: clean.pcpSize,
      dcpSize: clean.dcpSize,
      enableEp: clean.enableEp,
      ...(clean.enableSharedExpertDp ? { enableSharedExpertDp: true } : {}),
      ...(clean.enableEplb !== undefined ? { enableEplb: clean.enableEplb } : {}),
      ...(clean.dynamicEplb !== undefined ? { dynamicEplb: clean.dynamicEplb } : {}),
      ...(clean.numRedundantExperts !== undefined && clean.numRedundantExperts > 0
        ? { numRedundantExperts: clean.numRedundantExperts }
        : {}),
      totalDeviceGiB: clean.totalDeviceGiB,
      gpuMemoryUtilization: clean.gpuMemoryUtilization,
      maxModelLen: clean.maxModelLen,
      ...(clean.allowLongMaxModelLen !== undefined
        ? { allowLongMaxModelLen: clean.allowLongMaxModelLen }
        : {}),
      maxNumBatchedTokens: clean.maxNumBatchedTokens,
      maxNumSeqs: clean.maxNumSeqs,
      ...captureSettings(clean),
      cudagraphMode: clean.cudagraphMode,
      ...(clean.enforceEager !== undefined ? { enforceEager: clean.enforceEager } : {}),
      ...(clean.useV2ModelRunner !== undefined ? { useV2ModelRunner: clean.useV2ModelRunner } : {}),
      ...(clean.hcclBuffsizeMiB !== undefined ? { hcclBuffsizeMiB: clean.hcclBuffsizeMiB } : {}),
      ...(clean.blockSize !== undefined ? { blockSize: clean.blockSize } : {}),
      ...(clean.userSpecifiedBlockSize ? { userSpecifiedBlockSize: true } : {}),
      ...(clean.numSpecTokens !== undefined ? { numSpecTokens: clean.numSpecTokens } : {}),
      ...(clean.speculativeConfig ? { speculativeConfig: clean.speculativeConfig } : {}),
      ...(useQuantMap && quantPrecisionMap ? { quantPrecisionMap } : {}),
      ...((clean.draftModelSpec ?? draftModelSpec)
        ? { draftModelSpec: clean.draftModelSpec ?? draftModelSpec }
        : {}),
      ...((clean.draftWeightPrecision ?? draftWeightPrecision)
        ? { draftWeightPrecision: clean.draftWeightPrecision ?? draftWeightPrecision }
        : {}),
      ...(model.tier === "hf-config-json" ? { isCustomConfigJson: true } : {}),
    });
    return isSinglePoolPlanHealthy(rep);
  };

  // First try keeping the pool's exact sanitized original topology (plus EPLB alignment if needed)
  const tryWithAlignedEplb = (candBase: PoolDeployInput): PoolDeployInput | null => {
    const epWorld = candBase.enableEp ? candBase.tpSize * candBase.dpSize * candBase.pcpSize : 1;
    const redCands = computeAlignedPdRedundantCandidates({
      numExperts,
      requested: origRedundant,
      epWorldSize: epWorld,
      canUseEplb,
      enableEp: candBase.enableEp,
      hasEplbFlag,
    });
    for (const red of redCands) {
      const cand = sanitizePoolDeployInput({
        ...candBase,
        ...(origRedundant > 0 || red > 0 ? { numRedundantExperts: red } : {}),
      });
      if (evalSingle(cand)) return cand;
    }
    return null;
  };

  const directHealthy = tryWithAlignedEplb(basePool);
  if (directHealthy) {
    results.push({
      pool: directHealthy,
      ranks: directHealthy.tpSize * directHealthy.ppSize * directHealthy.dpSize,
      precisionStep: 0,
      preservesHealthyOrig: origPoolHealthy,
    });
  }

  const dpChoices = isMoe ? [1, 2, 4, 8, 16] : [1];
  const ppChoices = role === "decode" ? [1] : [1, 2, 4];
  const totalParams = analyzeParams(model.spec).total;
  const budgetBytes =
    Math.floor((basePool.totalDeviceGiB ?? card.hbmGiB) * GIB) * basePool.gpuMemoryUtilization;
  const minBytesPerParamForPrec = (prec: WeightPrecision): number => {
    if (isNativeFloat(prec)) return getWeightPrecisionSpec(prec).bytesPerParam;
    if (prec === "w4a8") return 0.5;
    if (prec === "bf16" || prec === "fp16") return 1.95;
    return 0.95;
  };
  const isAlreadyQuantized = (prec: WeightPrecision): boolean =>
    isNativeFloat(prec) ||
    prec === "w8a8" ||
    prec === "w8a8_dynamic" ||
    prec === "fp8_block" ||
    prec === "w8a8sc_310p";

  for (let pIdx = 0; pIdx < precisionOrder.length; pIdx += 1) {
    const prec = precisionOrder[pIdx]!;
    // Never downgrade a working higher precision (e.g. w8a8_dynamic/bf16) to lossy INT4 w4a8
    if (pIdx > 0 && prec === "w4a8" && results.length > 0) {
      break;
    }
    const minTotalWeightBytes = totalParams * minBytesPerParamForPrec(prec);
    let foundWithinOneNode = false;
    let foundAnyAtPrec = false;

    for (const tp of validTps) {
      // Build (pp, dp) combos sorted by minimal total ranks (preferring pp=1)
      const combos: Array<{ pp: number; dp: number; ranks: number }> = [];
      for (const pp of ppChoices) {
        for (const dp of dpChoices) {
          const ranks = tp * pp * dp;
          if (ranks > 64) continue;
          // Sound lower-bound pruning: if evenly-sharded weights alone exceed HBM budget, skip
          if (minTotalWeightBytes / ranks >= budgetBytes) continue;
          combos.push({ pp, dp, ranks });
        }
      }
      combos.sort((a, b) => a.ranks - b.ranks || a.pp - b.pp || a.dp - b.dp);

      for (const { pp, dp, ranks } of combos) {
        const candBase = sanitizePoolDeployInput({
          ...basePool,
          weightPrecision: prec,
          tpSize: tp,
          ppSize: pp,
          dpSize: dp,
          pcpSize: 1,
          dcpSize: 1,
          enableEp: isMoe,
        });
        const solvedCand = tryWithAlignedEplb(candBase);
        if (solvedCand) {
          const sameAsDirect =
            directHealthy !== null &&
            solvedCand.weightPrecision === directHealthy.weightPrecision &&
            solvedCand.tpSize === directHealthy.tpSize &&
            solvedCand.ppSize === directHealthy.ppSize &&
            solvedCand.dpSize === directHealthy.dpSize;
          if (!sameAsDirect) {
            results.push({
              pool: solvedCand,
              ranks,
              precisionStep: pIdx,
              preservesHealthyOrig: false,
            });
          }
          foundAnyAtPrec = true;
          if (ranks <= maxRanksPerNode) foundWithinOneNode = true;
          break;
        }
      }
    }

    // Preserve user's precision when pool is already healthy, already quantized and feasible, or fits within 1 node
    if (
      pIdx === 0 &&
      (origPoolHealthy || foundWithinOneNode || (isAlreadyQuantized(prec) && foundAnyAtPrec)) &&
      results.length > 0 &&
      card.family !== "310P"
    ) {
      break;
    }
    // If a standard quantized tier (w8a8 / w8a8_dynamic) already solved this pool, stop before w4a8
    if (pIdx >= 1 && foundAnyAtPrec) {
      break;
    }
  }

  return results;
}

function summarizePdAutoFixChanges(
  orig: PdDeployPlanInput,
  nextConnector: SupportedPdConnector,
  nextPrefill: PoolDeployInput,
  nextDecode: PoolDeployInput,
): string[] {
  const changes: string[] = [];
  if (orig.connector !== nextConnector) {
    changes.push(`连接器 ${orig.connector} → ${nextConnector}`);
  }
  const diffPool = (label: "P" | "D", a: PoolDeployInput, b: PoolDeployInput) => {
    const parts: string[] = [];
    if (a.weightPrecision !== b.weightPrecision) parts.push(`${a.weightPrecision}→${b.weightPrecision}`);
    if (a.indexerKvDtype !== b.indexerKvDtype)
      parts.push(`索引缓存 ${a.indexerKvDtype ?? "auto"} → ${b.indexerKvDtype ?? "auto"}`);
    if (a.kvCacheDtype !== b.kvCacheDtype) parts.push(`KV:${a.kvCacheDtype}→${b.kvCacheDtype}`);
    if (a.activationDtype !== b.activationDtype) {
      parts.push(b.activationDtype ? `act:${b.activationDtype}` : "act:auto");
    }
    if (a.tpSize !== b.tpSize) parts.push(`TP=${a.tpSize}→${b.tpSize}`);
    if (a.ppSize !== b.ppSize) parts.push(`PP=${a.ppSize}→${b.ppSize}`);
    if (a.dpSize !== b.dpSize) parts.push(`DP=${a.dpSize}→${b.dpSize}`);
    if (a.pcpSize !== b.pcpSize) parts.push(`PCP=${a.pcpSize}→${b.pcpSize}`);
    if (a.dcpSize !== b.dcpSize) parts.push(`DCP=${a.dcpSize}→${b.dcpSize}`);
    if (a.enableEp !== b.enableEp) parts.push(b.enableEp ? "开EP" : "关EP");
    if (a.enableSharedExpertDp && !b.enableSharedExpertDp) parts.push("清shared_expert_dp");
    if (a.enableEplb && !b.enableEplb) {
      parts.push("关EPLB");
    } else if ((a.numRedundantExperts ?? 0) !== (b.numRedundantExperts ?? 0)) {
      parts.push(`冗余专家=${a.numRedundantExperts ?? 0}→${b.numRedundantExperts ?? 0}`);
    }
    if (Math.abs(a.gpuMemoryUtilization - b.gpuMemoryUtilization) > 1e-4) {
      parts.push(`u=${b.gpuMemoryUtilization.toFixed(2)}`);
    }
    if (a.cudagraphMode !== b.cudagraphMode) parts.push(`图=${b.cudagraphMode}`);
    if (a.maxModelLen !== b.maxModelLen) parts.push(`max_len=${b.maxModelLen}`);
    if ((a.blockSize ?? 128) !== (b.blockSize ?? 128)) parts.push(`block=${b.blockSize ?? 128}`);
    if (parts.length > 0) {
      changes.push(`${label} 池：${parts.join(" / ")}`);
    }
  };
  diffPool("P", orig.prefill, nextPrefill);
  diffPool("D", orig.decode, nextDecode);
  return changes;
}

/**
 * PD 双池「一键修成最小可行配比」：
 * 联合消除单池 OOM、1-u 余量溢出、硬件精度/图模式冲突与 `domain4CpPd` 跨池硬阻断（TP_P%TP_D、PP_D=1、PCP_D=1、GQA+C8、KV 精度与 block_size 对齐），
 * 并同步清理 TP=1 时的残留 `enableSharedExpertDp`。
 */
export function solveMinimalViablePdPlan(input: PdDeployPlanInput): PdAutoFixResult {
  const version = input.version ?? DEFAULT_RULE_VERSION;
  const initial = evaluatePdDeployPlan(input);
  const cleanOrigP = sanitizePoolDeployInput(input.prefill);
  const cleanOrigD = sanitizePoolDeployInput(input.decode);

  if (isPdReportHealthy(initial)) {
    const cleanChanged =
      Boolean(input.prefill.enableSharedExpertDp) !== Boolean(cleanOrigP.enableSharedExpertDp) ||
      Boolean(input.decode.enableSharedExpertDp) !== Boolean(cleanOrigD.enableSharedExpertDp);
    return {
      solved: true,
      changed: cleanChanged,
      connector: input.connector,
      prefill: cleanOrigP,
      decode: cleanOrigD,
      report: initial,
      summary: cleanChanged
        ? "已清理 TP=1 残留参数，当前 PD 双池配置可直接启动。"
        : "当前 PD 双池配置已通过全部显存与跨池联检，无需修改。",
      changes: cleanChanged ? ["清理 TP=1 残留 shared_expert_dp"] : [],
    };
  }

  const isMoe = initial.prefillPlan.isMoe;
  const firstMoeLayer = input.model.spec.layers.find((l) => l.mlp.kind === "moe");
  const numExperts = firstMoeLayer && firstMoeLayer.mlp.kind === "moe" ? firstMoeLayer.mlp.numExperts : 0;
  const hasMla = initial.prefillPlan.wave4Arch.hasMla;
  const hasKda = initial.prefillPlan.wave4Arch.hasKda;
  const has310p = cleanOrigP.cardId === "310p-24g" || cleanOrigD.cardId === "310p-24g";
  const maxPos = input.model.spec.maxPosition > 0 ? input.model.spec.maxPosition : 32768;

  // Align connector & KV cache dtype cleanly before searching topologies
  let targetConnector: SupportedPdConnector = input.connector;
  let alignedKv: KvCacheDtype =
    cleanOrigP.kvCacheDtype === cleanOrigD.kvCacheDtype ? cleanOrigP.kvCacheDtype : "auto";
  if (
    isNativeFloat(alignedKv) &&
    [cleanOrigP, cleanOrigD].some((pool) => getAscendCalcCard(pool.cardId).family !== "A5")
  ) {
    alignedKv = "auto";
  }
  // If user requested GQA + int8 KV on MooncakeConnectorV1, switch to MooncakeLayerwiseConnector to satisfy rule
  if (alignedKv === "int8" && !hasMla && targetConnector === "MooncakeConnectorV1") {
    targetConnector = "MooncakeLayerwiseConnector";
  }

  // Detect non-310P float16 vs bfloat16 mismatch under effective auto float KV cache
  const pEffKv = resolveEffectiveKvDtypeLabel(initial.prefillPlan);
  const dEffKv = resolveEffectiveKvDtypeLabel(initial.decodePlan);
  const forceBf16Float =
    !has310p && pEffKv !== dEffKv && (alignedKv === "auto" || (alignedKv === "mxfp8" && hasMla));
  const needsBlockReset = !initial.crossPoolChecks.blockSizeAligned || alignedKv === "mxfp8";

  const origPHealthy = isSinglePoolPlanHealthy(initial.prefillPlan);
  const origDHealthy = isSinglePoolPlanHealthy(initial.decodePlan);

  const buildSanitizedBasePool = (pool: PoolDeployInput, role: "prefill" | "decode"): PoolDeployInput => {
    const card = getAscendCalcCard(pool.cardId);
    const canUseEplb = card.family === "A3" || card.family === "A5";
    const defaultU = card.family === "310P" ? 0.85 : role === "prefill" ? 0.9 : 0.92;
    const cappedU = Math.min(card.family === "310P" ? 0.85 : 0.93, Math.max(0.75, pool.gpuMemoryUtilization));
    const planForPool = role === "prefill" ? initial.prefillPlan : initial.decodePlan;
    const safeU = planForPool.headroomStatus === "overflow" ? defaultU : cappedU;
    const safeMaxLen = Math.min(maxPos, Math.max(512, pool.maxModelLen));
    const safePrec = sanitizePoolPrecisionForCard(
      pool.weightPrecision,
      pool.cardId,
      isMoe,
      has310p,
      forceBf16Float,
    );
    const safeActDtype: "bfloat16" | "float16" | undefined =
      has310p && card.family !== "310P"
        ? "float16"
        : forceBf16Float
          ? input.model.spec.dtype === "float16"
            ? "bfloat16"
            : undefined
          : pool.activationDtype;

    return sanitizePoolDeployInput({
      ...pool,
      weightPrecision: safePrec,
      activationDtype: safeActDtype,
      kvCacheDtype: alignedKv,
      indexerKvDtype:
        cleanOrigP.indexerKvDtype === cleanOrigD.indexerKvDtype ? pool.indexerKvDtype : undefined,
      cudagraphMode: card.family === "310P" ? "NONE" : pool.cudagraphMode,
      gpuMemoryUtilization: safeU,
      maxModelLen: safeMaxLen,
      ppSize: role === "decode" ? 1 : pool.ppSize,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: isMoe,
      ...(needsBlockReset
        ? { blockSize: alignedKv === "mxfp8" ? 512 : 128, userSpecifiedBlockSize: false }
        : {}),
      ...(!canUseEplb
        ? { enableEplb: undefined, dynamicEplb: undefined, numRedundantExperts: undefined }
        : {}),
    });
  };

  const baseP = buildSanitizedBasePool(cleanOrigP, "prefill");
  const baseD = buildSanitizedBasePool(cleanOrigD, "decode");

  const validTps = getValidTpChoicesForModel(input.model);
  const buildPrecisionOrder = (pool: PoolDeployInput): WeightPrecision[] => {
    const card = getAscendCalcCard(pool.cardId);
    if (card.family === "310P") {
      return Array.from(new Set<WeightPrecision>([pool.weightPrecision, "w8a8sc_310p"]));
    }
    return Array.from(
      new Set<WeightPrecision>([
        pool.weightPrecision,
        ...(isMoe ? (["w8a8_dynamic", "w4a8"] as const) : (["w8a8", "w8a8_dynamic", "w4a8"] as const)),
      ]),
    );
  };

  const pPrecOrder = buildPrecisionOrder(baseP);
  const dPrecOrder = buildPrecisionOrder(baseD);
  const requiresTpDivisible = (!hasMla || hasKda) && targetConnector !== "NixlConnector";

  const maxLenAttempts = Array.from(
    new Set<number>([
      Math.min(baseP.maxModelLen, baseD.maxModelLen),
      Math.min(baseP.maxModelLen, baseD.maxModelLen, 8192),
      Math.min(baseP.maxModelLen, baseD.maxModelLen, 4096),
    ]),
  ).filter((n) => n >= 512);

  for (const lenLimit of maxLenAttempts) {
    const pScaled: PoolDeployInput = { ...baseP, maxModelLen: Math.min(baseP.maxModelLen, lenLimit) };
    const dScaled: PoolDeployInput = { ...baseD, maxModelLen: Math.min(baseD.maxModelLen, lenLimit) };

    const resolvedQuantMap =
      input.quantPrecisionMap ?? input.model.quantPrecisionMap ?? input.model.quantHint?.precisionMap;
    const pCandidates = searchPoolCandidatesByTp({
      model: input.model,
      version,
      role: "prefill",
      basePool: pScaled,
      isMoe,
      numExperts,
      origPoolHealthy: origPHealthy,
      validTps,
      precisionOrder: pPrecOrder,
      ...(resolvedQuantMap ? { quantPrecisionMap: resolvedQuantMap } : {}),
      ...(input.draftModelSpec ? { draftModelSpec: input.draftModelSpec } : {}),
      ...(input.draftWeightPrecision ? { draftWeightPrecision: input.draftWeightPrecision } : {}),
    });
    const dCandidates = searchPoolCandidatesByTp({
      model: input.model,
      version,
      role: "decode",
      basePool: dScaled,
      isMoe,
      numExperts,
      origPoolHealthy: origDHealthy,
      validTps,
      precisionOrder: dPrecOrder,
      ...(resolvedQuantMap ? { quantPrecisionMap: resolvedQuantMap } : {}),
      ...(input.draftModelSpec ? { draftModelSpec: input.draftModelSpec } : {}),
      ...(input.draftWeightPrecision ? { draftWeightPrecision: input.draftWeightPrecision } : {}),
    });

    interface ScoredPair {
      connector: SupportedPdConnector;
      prefill: PoolDeployInput;
      decode: PoolDeployInput;
      score: number;
    }

    const pairs: ScoredPair[] = [];
    for (const pc of pCandidates) {
      for (const dc of dCandidates) {
        if (requiresTpDivisible && pc.pool.tpSize % dc.pool.tpSize !== 0) continue;
        // Strongly preserve any already-healthy pool untouched; avoid unnecessary lossy precision drops
        const preserveBonus = (pc.preservesHealthyOrig ? -500 : 0) + (dc.preservesHealthyOrig ? -500 : 0);
        const totalRanks = pc.ranks * pc.pool.instanceCount + dc.ranks * dc.pool.instanceCount;
        const perInstRanks = pc.ranks + dc.ranks;
        const tpDrift =
          Math.abs(pc.pool.tpSize - cleanOrigP.tpSize) + Math.abs(dc.pool.tpSize - cleanOrigD.tpSize);
        const precPenalty =
          (pc.precisionStep + dc.precisionStep) * 12 +
          (pc.pool.weightPrecision === "w4a8" && cleanOrigP.weightPrecision !== "w4a8" ? 120 : 0) +
          (dc.pool.weightPrecision === "w4a8" && cleanOrigD.weightPrecision !== "w4a8" ? 120 : 0);
        const ppPenalty = (pc.pool.ppSize - 1) * 4;
        const score =
          preserveBonus + perInstRanks * 10 + totalRanks * 0.5 + precPenalty + ppPenalty + tpDrift * 0.25;
        pairs.push({
          connector: targetConnector,
          prefill: pc.pool,
          decode: dc.pool,
          score,
        });
      }
    }

    pairs.sort((a, b) => a.score - b.score);

    for (const pair of pairs) {
      const rep = evaluatePdDeployPlan({
        ...input,
        version,
        connector: pair.connector,
        prefill: pair.prefill,
        decode: pair.decode,
      });
      if (isPdReportHealthy(rep)) {
        const changes = summarizePdAutoFixChanges(input, pair.connector, pair.prefill, pair.decode);
        return {
          solved: true,
          changed: changes.length > 0,
          connector: pair.connector,
          prefill: pair.prefill,
          decode: pair.decode,
          report: rep,
          summary:
            changes.length > 0
              ? `已一键修成最小可行 PD 配比：${changes.join("；")}。`
              : "已修成可行 PD 配比。",
          changes,
        };
      }
      // If only prefill held window overflowed under MooncakeConnectorV1, try MooncakeLayerwiseConnector (0 held window)
      if (
        pair.connector === "MooncakeConnectorV1" &&
        rep.crossPoolChecks.verdict !== "blocked" &&
        isSinglePoolPlanHealthy(rep.prefillPlan) &&
        isSinglePoolPlanHealthy(rep.decodePlan) &&
        rep.kvHandoffAccounting.prefillPoolMarginAfterHoldGiB < 0
      ) {
        const lwRep = evaluatePdDeployPlan({
          ...input,
          version,
          connector: "MooncakeLayerwiseConnector",
          prefill: pair.prefill,
          decode: pair.decode,
        });
        if (isPdReportHealthy(lwRep)) {
          const changes = summarizePdAutoFixChanges(
            input,
            "MooncakeLayerwiseConnector",
            pair.prefill,
            pair.decode,
          );
          return {
            solved: true,
            changed: true,
            connector: "MooncakeLayerwiseConnector",
            prefill: pair.prefill,
            decode: pair.decode,
            report: lwRep,
            summary: `已一键修成最小可行 PD 配比：${changes.join("；")}。`,
            changes,
          };
        }
      }
    }
  }

  return {
    solved: false,
    changed: false,
    connector: input.connector,
    prefill: cleanOrigP,
    decode: cleanOrigD,
    report: initial,
    summary:
      "当前双池卡型组合即使降精并扩展拓扑仍无法满足 PD 约束，建议调整卡型（如换用 Atlas A3 / A2 64G / 950DT）。",
    changes: [],
  };
}

/**
 * 切入 PD 分离模式或切换模型时的智能合理起步默认值：
 * - 大规模 MoE/MLA（如 DeepSeek-V3 / Qwen3-235B / GLM-5.3-Flash）默认给出经典异构/同构生产起步配比（W8A8_DYNAMIC + EP=开 + 合法 TP/DP + 有效连接器）
 * - 中小稠密模型（如 Qwen3-8B / 32B）给出合理精简 1P2D 配比
 * - 经 `evaluatePdDeployPlan` 兜底校验，确保首屏即通过显存与 `domain4CpPd` 全套联检。
 */
export function getSmartPdStarterDefaults(
  model: ResolvedModelSource,
  options?: SmartPdStarterOptions,
): PdStarterDefaults {
  const version = options?.version ?? DEFAULT_RULE_VERSION;
  const spec = model.spec;
  const paramsB = analyzeParams(spec).total / 1e9;
  const isMoe = spec.layers.some((l) => l.mlp.kind === "moe");
  const hasMla = spec.layers.some(
    (l) => l.attention.kind === "mla" || (l.attention.kind === "dsa" && l.attention.kvLoraRank !== undefined),
  );
  const maxPos = spec.maxPosition > 0 ? spec.maxPosition : 32768;
  const connector: SupportedPdConnector = options?.connector ?? "MooncakeConnectorV1";

  const isVeryLarge = paramsB >= 150 || (hasMla && paramsB >= 100);
  const prefillCardId: AscendCalcCardId = options?.prefillCardId ?? (isVeryLarge ? "a3-die64g" : "a2-64g");
  const decodeCardId: AscendCalcCardId = options?.decodeCardId ?? "a2-64g";
  const has310p = prefillCardId === "310p-24g" || decodeCardId === "310p-24g";
  const starterMaxLen = Math.min(maxPos, options?.maxModelLen ?? (has310p ? 8192 : 32768));

  const starterPrec = (cardId: AscendCalcCardId): WeightPrecision => {
    const card = getAscendCalcCard(cardId);
    if (card.family === "310P") return paramsB >= 10 ? "w8a8sc_310p" : "fp16";
    if (isMoe || paramsB >= 55) return "w8a8_dynamic";
    if (card.hbmGiB <= 32 && paramsB >= 20) return "w8a8";
    return has310p ? "fp16" : "bf16";
  };

  let prefillInstances = 1;
  let decodeInstances = 2;
  let pTp = 4;
  let pDp = 1;
  let dTp = 2;
  let dDp = 1;

  if (paramsB >= 400) {
    // DeepSeek-V3 / 671B class: classic 2P(A3 TP8 DP2 EP16) -> 4D(A2 TP4 DP4 EP16)
    prefillInstances = 2;
    decodeInstances = 4;
    pTp = 8;
    pDp = 2;
    dTp = 4;
    dDp = 4;
  } else if (paramsB >= 150) {
    // Qwen3-235B / large MoE: 1P(TP8 DP1 EP8) -> 2D(TP4 DP2 EP8)
    prefillInstances = 1;
    decodeInstances = 2;
    pTp = 8;
    pDp = 1;
    dTp = 4;
    dDp = 2;
  } else if (paramsB >= 50) {
    // 70B/72B dense or medium-large MoE
    prefillInstances = 1;
    decodeInstances = 2;
    pTp = 4;
    pDp = 1;
    dTp = 4;
    dDp = 1;
  } else if (paramsB >= 20) {
    // 30B-A3B / 32B
    prefillInstances = 1;
    decodeInstances = 2;
    pTp = 4;
    pDp = 1;
    dTp = 2;
    dDp = 1;
  } else {
    // 7B/8B/14B
    prefillInstances = 1;
    decodeInstances = 2;
    pTp = 2;
    pDp = 1;
    dTp = 1;
    dDp = 1;
  }

  const validTps = getValidTpChoicesForModel(model);
  const pickNearestValidTp = (target: number): number => {
    if (validTps.includes(target)) return target;
    const larger = validTps.find((t) => t >= target);
    return larger ?? validTps[validTps.length - 1] ?? 1;
  };
  pTp = pickNearestValidTp(pTp);
  dTp = pickNearestValidTp(dTp);
  if (pTp < dTp || pTp % dTp !== 0) {
    pTp = Math.max(pTp, dTp);
    if (pTp % dTp !== 0) dTp = pTp;
  }

  const makeStarterPool = (
    role: "prefill" | "decode",
    cardId: AscendCalcCardId,
    instanceCount: number,
    tpSize: number,
    dpSize: number,
  ): PoolDeployInput => {
    const card = getAscendCalcCard(cardId);
    return sanitizePoolDeployInput({
      cardId,
      instanceCount,
      weightPrecision: starterPrec(cardId),
      ...(has310p && card.family !== "310P" ? { activationDtype: "float16" as const } : {}),
      kvCacheDtype: "auto",
      tpSize,
      ppSize: 1,
      dpSize,
      pcpSize: 1,
      dcpSize: 1,
      enableEp: isMoe,
      gpuMemoryUtilization: card.family === "310P" ? 0.85 : role === "prefill" ? 0.9 : 0.92,
      maxModelLen: starterMaxLen,
      maxNumBatchedTokens: role === "prefill" ? 4096 : 2048,
      maxNumSeqs: role === "prefill" ? 64 : 128,
      cudagraphMode: card.family === "310P" ? "NONE" : "PIECEWISE",
    });
  };

  const candidatePrefill = makeStarterPool("prefill", prefillCardId, prefillInstances, pTp, pDp);
  const candidateDecode = makeStarterPool("decode", decodeCardId, decodeInstances, dTp, dDp);
  const inflight = Math.min(4096, starterMaxLen);

  const initialReport = evaluatePdDeployPlan({
    model,
    version,
    connector,
    prefill: candidatePrefill,
    decode: candidateDecode,
    prefillInflightTokensPerInstance: inflight,
  });

  if (isPdReportHealthy(initialReport)) {
    return {
      connector,
      prefill: candidatePrefill,
      decode: candidateDecode,
      prefillInflightTokensPerInstance: inflight,
      rationale: `已为 ${model.displayName} 载入可直接启动的 PD 起步配比（${candidatePrefill.instanceCount}P ${getAscendCalcCard(candidatePrefill.cardId).shortName} TP${candidatePrefill.tpSize}${candidatePrefill.dpSize > 1 ? `·DP${candidatePrefill.dpSize}` : ""} → ${candidateDecode.instanceCount}D ${getAscendCalcCard(candidateDecode.cardId).shortName} TP${candidateDecode.tpSize}${candidateDecode.dpSize > 1 ? `·DP${candidateDecode.dpSize}` : ""}，${connector}）。`,
    };
  }

  const fixed = solveMinimalViablePdPlan({
    model,
    version,
    connector,
    prefill: candidatePrefill,
    decode: candidateDecode,
    prefillInflightTokensPerInstance: inflight,
  });

  return {
    connector: fixed.connector,
    prefill: fixed.prefill,
    decode: fixed.decode,
    prefillInflightTokensPerInstance: Math.min(inflight, fixed.prefill.maxModelLen),
    rationale: fixed.solved
      ? `已为 ${model.displayName} 自动求解可行 PD 起步配比（${fixed.prefill.instanceCount}P TP${fixed.prefill.tpSize} → ${fixed.decode.instanceCount}D TP${fixed.decode.tpSize}，${fixed.connector}）。`
      : `当前卡型组合无法直接装下 ${model.displayName}，已给出最保守 PD 起步配置，建议更换更高显存卡型。`,
  };
}
