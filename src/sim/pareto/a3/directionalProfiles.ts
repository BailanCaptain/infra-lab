/**
 * Isolated directional device-profile evidence (e.g., vLLM-Ascend #25516).
 * Strictly excluded from end-to-end accuracy gates, public.json, corpus,
 * holdout validation, and cross-model calibration.
 */
export interface DirectionalSourcePin {
  readonly id: string;
  readonly url: string;
  readonly sha256: string;
  readonly cacheFile: string;
}

export interface ProfileEnvironment {
  readonly hardware: "A3";
  readonly dies: number;
  readonly physicalCards: number;
  readonly model: string;
  readonly weightLabel: string;
  readonly experts: number;
  readonly tp: number;
  readonly dp: number;
  readonly vllmVersion: string;
  readonly vllmAscendVersion: string;
  readonly cannVersion: string;
  readonly torchNpuVersion: string;
  readonly expertPlacementStrategy: string;
}

export interface ProfileWorkload {
  readonly requests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly temperature: number;
  readonly speculativeConfig: "unknown";
  readonly maxNumBatchedTokens: "unknown";
}

export interface DeviceBreakdown {
  readonly label: string;
  readonly enableEp: boolean;
  readonly totalDeviceUs: number;
  readonly collectivesUs: number;
  readonly hcomAllToAllVUs: number;
  readonly hcomAllReduceUs: number;
  readonly allreduceAicpuKernelUs: number;
  readonly hcomAllGatherUs: number;
  readonly commonMoeUs: number;
  readonly expertGmmUs: number;
  readonly groupedMatmulSwigluQuantUs: number;
  readonly groupedMatmulUs: number;
  readonly sharedRoutingUs: number;
  readonly moeInitRoutingV3Us: number;
  readonly moeTokenUnpermuteUs: number;
  readonly moeGatingTopKUs: number | "absent";
  readonly otherDeviceUs: number;
}

export interface DirectionalDeviceProfile {
  readonly kind: "directional-device-profile";
  readonly accuracyEligible: false;
  readonly scope: {
    readonly hardware: "A3";
    readonly dies: 2;
    readonly physicalCards: 1;
    readonly appliesToAllEpScales: false;
    readonly generatesSpeedupRecommendation: false;
  };
  readonly source: DirectionalSourcePin;
  readonly environment: ProfileEnvironment;
  readonly workload: ProfileWorkload;
  readonly sameRuler: {
    readonly attention: {
      readonly label: "Attention";
      readonly calls: number;
      readonly baselineUs: number;
      readonly variantUs: number;
    };
    readonly matMulV3: {
      readonly calls: number;
      readonly baselineUs: number;
      readonly variantUs: number;
    };
  };
  readonly baseline: DeviceBreakdown;
  readonly variant: DeviceBreakdown;
  readonly deltasUs: {
    readonly expertGmmUs: number;
    readonly sharedRoutingUs: number;
    readonly commonMoeUs: number;
    readonly collectivesUs: number;
    readonly otherDeviceUs: number;
    readonly totalDeviceUs: number;
  };
  readonly unloggedProbeTtft: {
    readonly baselineS: number;
    readonly variantS: number;
    readonly deltaS: number;
    readonly logRetained: false;
    readonly primaryEvidence: false;
  };
  readonly unknowns: readonly string[];
  /** Verbatim Caveats bullets from #25516 source report (unmodified). */
  readonly sourceCaveats: readonly string[];
  /** Analytical and modeling limitations derived from reviewing #25516. */
  readonly derivedLimitations: readonly string[];
}

export interface DiagnosticDevicePin {
  readonly kind: "diagnostic-device-profile";
  readonly accuracyEligible: false;
  readonly canBackfillIssue25516: false;
  readonly source: DirectionalSourcePin;
  readonly model: string;
  readonly dies: number;
  readonly physicalCards: number;
  readonly tp: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly mtpTokens: number;
  readonly maxNumBatchedTokens: number;
  readonly totalDeviceUs: number;
  readonly gdnFamilyUs: number;
  readonly chunkGdnUs: number;
  readonly chunkGdnAicMac: number;
  readonly chunkGdnAivScalar: number;
  readonly fusedInferAttentionScoreCalls: number;
  readonly cumsumCalls: number;
  readonly cumsumUs: number;
  readonly notes: readonly string[];
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  if (!Object.isFrozen(value)) Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) {
    const prop = (value as Record<PropertyKey, unknown>)[key];
    if (typeof prop === "object" && prop !== null && !Object.isFrozen(prop)) {
      deepFreeze(prop);
    }
  }
  return value;
}

export const ISSUE_25516_SOURCE_CAVEATS = deepFreeze([
  "Single workload, single model, one repetition per arm; device time from one profiler trace each (same-ruler check passed). **TTFT numbers (4.22 / 5.36 s) come from probe runs whose logs were not retained** — the device-time deltas in the table are the primary evidence.",
  "We did **not** test EP on 4+ dies, where the trade-off may flip.",
  "We can share both `op_summary` CSVs and the launch logs.",
] as const);

export const ISSUE_25516_DERIVED_LIMITATION =
  "两份报告的 Attention 调用数具有共同因子 17，可能涉及相似的执行路径，原始记录不足以确认。AllToAllV 预处理包含两处显式设备到主机的切分元数据传输及潜在同步点，尚缺逐算子时间线证明其对通信耗时的贡献。";

export const ISSUE_25516_LIMITATION = ISSUE_25516_DERIVED_LIMITATION;

export const a3EpDirection25516: DirectionalDeviceProfile = deepFreeze<DirectionalDeviceProfile>({
  kind: "directional-device-profile",
  accuracyEligible: false,
  scope: {
    hardware: "A3",
    dies: 2,
    physicalCards: 1,
    appliesToAllEpScales: false,
    generatesSpeedupRecommendation: false,
  },
  source: {
    id: "25516",
    url: "https://github.com/vllm-project/vllm-ascend/issues/25516",
    sha256: "15c54a7fb8ba22904aaab8e49c088e6974a906f6f1c785e3b186283135def5d3",
    cacheFile: "25516.md",
  },
  environment: {
    hardware: "A3",
    dies: 2,
    physicalCards: 1,
    model: "Qwen3.6-35B-A3B",
    weightLabel: "Qwen3.6-35B-A3B-w8a8",
    experts: 256,
    tp: 2,
    dp: 1,
    vllmVersion: "0.30.0",
    vllmAscendVersion: "0.30.0",
    cannVersion: "9.2.1",
    torchNpuVersion: "2.10.0",
    expertPlacementStrategy: "linear",
  },
  workload: {
    requests: 1,
    inputTokens: 61861,
    outputTokens: 32,
    temperature: 0,
    speculativeConfig: "unknown",
    maxNumBatchedTokens: "unknown",
  },
  sameRuler: {
    attention: { label: "Attention", calls: 187, baselineUs: 1009856, variantUs: 1010039 },
    matMulV3: { calls: 292, baselineUs: 285107, variantUs: 284407 },
  },
  baseline: {
    label: "baseline (EP off)",
    enableEp: false,
    totalDeviceUs: 3714100,
    collectivesUs: 332821,
    hcomAllToAllVUs: 0,
    hcomAllReduceUs: 260772,
    allreduceAicpuKernelUs: 72049,
    hcomAllGatherUs: 0,
    commonMoeUs: 735218,
    expertGmmUs: 498379,
    groupedMatmulSwigluQuantUs: 268725,
    groupedMatmulUs: 229654,
    sharedRoutingUs: 236839,
    moeInitRoutingV3Us: 125017,
    moeTokenUnpermuteUs: 111822,
    moeGatingTopKUs: 76010,
    otherDeviceUs: 2646061,
  },
  variant: {
    label: "+EP (EP on)",
    enableEp: true,
    totalDeviceUs: 4991468,
    collectivesUs: 1623094,
    hcomAllToAllVUs: 1225045,
    hcomAllReduceUs: 252479,
    allreduceAicpuKernelUs: 73859,
    hcomAllGatherUs: 71711,
    commonMoeUs: 543154,
    expertGmmUs: 313153,
    groupedMatmulSwigluQuantUs: 181883,
    groupedMatmulUs: 131270,
    sharedRoutingUs: 230001,
    moeInitRoutingV3Us: 91314,
    moeTokenUnpermuteUs: 138687,
    moeGatingTopKUs: "absent",
    otherDeviceUs: 2825220,
  },
  deltasUs: {
    expertGmmUs: -185226,
    sharedRoutingUs: -6838,
    commonMoeUs: -192064,
    collectivesUs: 1290273,
    otherDeviceUs: 179159,
    totalDeviceUs: 1277368,
  },
  unloggedProbeTtft: {
    baselineS: 4.22,
    variantS: 5.36,
    deltaS: 1.14,
    logRetained: false,
    primaryEvidence: false,
  },
  unknowns: [
    "未披露投机解码与 MTP 参数，禁止用独立报告 #25514 的 MTP=7 反填 #25516。",
    "未披露 max_num_batched_tokens、图模式与逐层混合量化提交。",
    "TTFT 4.22 s → 5.36 s 来自未保留日志的独立探测，非同一 Profiler 轨迹。",
    "EP 开启后 MoeGatingTopK 未以原内核名出现，保留 absent 语义，不假设该成本归零。",
  ],
  sourceCaveats: ISSUE_25516_SOURCE_CAVEATS,
  derivedLimitations: [
    ISSUE_25516_DERIVED_LIMITATION,
    "单模型、单请求、每臂单次采样，仅覆盖 A3 2 Die（1 张物理卡）TP2，不得外推至 4+ Die EP 或自动输出关闭 EP 提速结论。",
  ],
});

export const a3DiagnosticIssue25514: DiagnosticDevicePin = deepFreeze<DiagnosticDevicePin>({
  kind: "diagnostic-device-profile",
  accuracyEligible: false,
  canBackfillIssue25516: false,
  source: {
    id: "25514",
    url: "https://github.com/vllm-project/vllm-ascend/issues/25514",
    sha256: "305fb6287aeee334e04f816658b281e1d76d694f37add81fe63c8aa626eb960a",
    cacheFile: "25514.md",
  },
  model: "Qwen3.6-35B-A3B",
  dies: 2,
  physicalCards: 1,
  tp: 2,
  inputTokens: 61861,
  outputTokens: 422,
  mtpTokens: 7,
  maxNumBatchedTokens: 16384,
  totalDeviceUs: 6802069,
  gdnFamilyUs: 900981,
  chunkGdnUs: 446040,
  chunkGdnAicMac: 0.07,
  chunkGdnAivScalar: 0.48,
  fusedInferAttentionScoreCalls: 2142,
  cumsumCalls: 5040,
  cumsumUs: 182864,
  notes: [
    "独立设备诊断档案，仅用于 GDN、CausalConv1d、AI_CPU Cumsum 与 MTP 路径定位。",
    "#25514 输出长度为 422，使用 MTP=7。#25516 输出长度为 32，投机配置未知，两份报告不得互相补齐参数。",
  ],
});

function isNonNegSafeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

function isSafeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v);
}

export function verifyDirectionalClosure(p: DirectionalDeviceProfile) {
  const { attention, matMulV3 } = p.sameRuler;
  if (
    !isNonNegSafeInt(attention.calls) ||
    !isNonNegSafeInt(attention.baselineUs) ||
    !isNonNegSafeInt(attention.variantUs) ||
    !isNonNegSafeInt(matMulV3.calls) ||
    !isNonNegSafeInt(matMulV3.baselineUs) ||
    !isNonNegSafeInt(matMulV3.variantUs)
  ) {
    return false;
  }
  const checkArm = (a: DeviceBreakdown, requireAbsentTopK: boolean) => {
    const ints = [
      a.totalDeviceUs,
      a.collectivesUs,
      a.hcomAllToAllVUs,
      a.hcomAllReduceUs,
      a.allreduceAicpuKernelUs,
      a.hcomAllGatherUs,
      a.commonMoeUs,
      a.expertGmmUs,
      a.groupedMatmulSwigluQuantUs,
      a.groupedMatmulUs,
      a.sharedRoutingUs,
      a.moeInitRoutingV3Us,
      a.moeTokenUnpermuteUs,
      a.otherDeviceUs,
    ];
    if (!ints.every(isNonNegSafeInt)) return false;
    if (requireAbsentTopK) {
      if (a.moeGatingTopKUs !== "absent") return false;
    } else if (!isNonNegSafeInt(a.moeGatingTopKUs)) {
      return false;
    }
    const collectivesSum =
      a.hcomAllToAllVUs + a.hcomAllReduceUs + a.allreduceAicpuKernelUs + a.hcomAllGatherUs;
    const expertGmmSum = a.groupedMatmulSwigluQuantUs + a.groupedMatmulUs;
    const sharedRoutingSum = a.moeInitRoutingV3Us + a.moeTokenUnpermuteUs;
    const commonMoeSum = expertGmmSum + sharedRoutingSum;
    const totalSum = collectivesSum + commonMoeSum + a.otherDeviceUs;
    return (
      collectivesSum === a.collectivesUs &&
      expertGmmSum === a.expertGmmUs &&
      sharedRoutingSum === a.sharedRoutingUs &&
      commonMoeSum === a.commonMoeUs &&
      totalSum === a.totalDeviceUs
    );
  };
  const d = p.deltasUs;
  if (
    ![
      d.expertGmmUs,
      d.sharedRoutingUs,
      d.commonMoeUs,
      d.collectivesUs,
      d.otherDeviceUs,
      d.totalDeviceUs,
    ].every(isSafeInt)
  ) {
    return false;
  }
  return (
    checkArm(p.baseline, false) &&
    checkArm(p.variant, true) &&
    p.variant.expertGmmUs - p.baseline.expertGmmUs === d.expertGmmUs &&
    p.variant.sharedRoutingUs - p.baseline.sharedRoutingUs === d.sharedRoutingUs &&
    p.variant.commonMoeUs - p.baseline.commonMoeUs === d.commonMoeUs &&
    p.variant.collectivesUs - p.baseline.collectivesUs === d.collectivesUs &&
    p.variant.otherDeviceUs - p.baseline.otherDeviceUs === d.otherDeviceUs &&
    p.variant.totalDeviceUs - p.baseline.totalDeviceUs === d.totalDeviceUs &&
    d.collectivesUs + d.commonMoeUs + d.otherDeviceUs === d.totalDeviceUs
  );
}
