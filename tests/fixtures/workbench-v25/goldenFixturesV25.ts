/**
 * V25 Golden Reference Fixtures (§1.1, §3.4, §5.2, §7.1 & Vol. II)
 *
 * Verified deterministic simulation reference constants for the 5 golden scenarios
 * (S1–S5) and AISBench statistical micro-fixtures.
 *
 * All simulation timestamps are in milliseconds (ms). Internal parity checks compare
 * full floating-point values; display formatting checks apply ±0.5 ULP at the printed
 * decimal place (§7.2).
 */

export const S1_70K_BLOCKED_FIXTURE = Object.freeze({
  id: "S1",
  name: "GLM-5.2 原脚本 70K 上下文阻断与三张处方",
  presetId: "glm-5.2-w8a8-challenge",
  baselineConfig: Object.freeze({
    topology: "mixed" as const,
    tpSize: 16,
    dpSize: 1,
    ppSize: 1,
    gpuMemoryUtilization: 0.9,
    maxModelLen: 70_000,
    maxNumBatchedTokens: 8192,
  }),
  hbmPerDie: Object.freeze({
    totalHbmGiB: 64,
    requestedBudgetGiB: 57.6,
    weightGiB: 47.543188,
    runtimeGiB: 4.95651,
    kvPoolGiB: 5.100303,
    unbudgetedReserveGiB: 6.4,
    postKvGraphPointGiB: 0.584127,
    floatFallbackModuleCount: 99,
    floatFallbackExtraBytes: 1_663_534_203,
  }),
  kvAdmission: Object.freeze({
    blockSizeTokens: 128,
    kvBytesPerBlock: 12_189_696, // 11.625 MiB
    kvMiBPerBlock: 11.625,
    requiredBlocksForMaxLen: 547,
    usableBlocksPoint: 448,
    usableBlocksRange: Object.freeze([162, 651] as const),
    deficitBlocks: 99,
    deficitBytes: 1_206_779_904, // 99 * 12,189,696 B
    deficitDisplayGiB: 1.124,
    longestJobTokens: 6336,
    requiredBlocksForLongestJob: 50,
  }),
  prescriptions: Object.freeze({
    keep70k: Object.freeze({
      id: "keep-70k",
      label: "保住 70K",
      patch: Object.freeze({
        gpuMemoryUtilization: 0.94,
        maxNumBatchedTokens: 2048,
      }),
      changeCount: 2,
      usableBlocksPoint: 825,
      usableBlocksRange: Object.freeze([569, 987] as const),
      requiredBlocks: 547,
      lowerBoundHeadroomBlocks: 22,
      unbudgetedReserveGiB: 3.84,
    }),
    keepBudget: Object.freeze({
      id: "keep-budget",
      label: "保持运行预算",
      patch: Object.freeze({
        maxModelLen: 20_736,
      }),
      changeCount: 1,
      usableBlocksPoint: 448,
      usableBlocksRange: Object.freeze([162, 651] as const),
      requiredBlocks: 162,
      sacrificedContextTokens: 49_264,
    }),
    fitCurrentBatch: Object.freeze({
      id: "fit-current-batch",
      label: "仅满足这批请求",
      patch: Object.freeze({
        maxModelLen: 8192,
      }),
      changeCount: 1,
      usableBlocksPoint: 448,
      usableBlocksRange: Object.freeze([162, 651] as const),
      requiredBlocks: 64,
      longestJobTokens: 6336,
    }),
  }),
});

export const S2_MIXED_2439MS_ITL_FIXTURE = Object.freeze({
  id: "S2",
  name: "混部 8192 上限下 #01 首二输出间 2439.213 ms ITL 停顿",
  presetId: "glm-5.2-w8a8-challenge",
  overrides: Object.freeze({
    topology: "mixed" as const,
    maxModelLen: 8192,
  }),
  focusReqId: 0,
  focusReqLabel: "#01",
  focusIntervalIndex: 0,
  output0Ms: 1139.357693,
  output1Ms: 3578.570202,
  itlMs: 2439.212509,
  itlDisplayMs: 2439.213,
  coBatchStep: Object.freeze({
    scheduledTokensBreakdown: Object.freeze([1, 1024, 3072, 512, 3583] as const),
    totalScheduledTokens: 8192,
    decodeReqId: 0,
    decodeReqLabel: "#01",
    chunkedPrefillReqId: 4,
    chunkedPrefillReqLabel: "#05",
  }),
});

export interface S3SevenFrameReference {
  readonly clockMs: number;
  readonly p01UsedBlocks: number;
  readonly p02UsedBlocks: number;
  readonly d01UsedBlocks: number;
  readonly d01UsedSeqs: number;
  readonly d01MaxSeqs: number;
  readonly req17Status: string;
}

export const S3_2P1D_REQ17_SEVEN_FRAMES_FIXTURE = Object.freeze({
  id: "S3",
  name: "2P1D 模式下 #17 满槽等待、拉取搬运、ACK 释放至首词全链路",
  presetId: "glm-5.2-w8a8-challenge",
  overrides: Object.freeze({
    topology: "pd" as const,
    prefillInstances: 2,
    decodeInstances: 1,
    maxModelLen: 8192,
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 4,
    decodeMaxNumSeqs: 4,
    payloadGiBps: 20,
    pdGatewayPolicy: "round-robin-proxy" as const,
    pdGatewayApiReplicas: 1,
  }),
  focusReqId: 16,
  focusReqLabel: "#17",
  releaserReqId: 10,
  releaserReqLabel: "#11",
  pauseClockMs: 13_669.0,
  pauseHeadline: "#17 在 P01 等 D01 空出序列槽",
  pauseReadings: "槽 4/4　KV 67/448　链路 0/20 GiB/s",
  pauseQueuedBehindHeadCount: 19,
  decodeTotalBlocks: 448,
  timelineMs: Object.freeze({
    sentMs: 908.0,
    prefillStartMs: 6017.839,
    prefillQueueWaitMs: 5109.839,
    prefillEndMs: 6792.709,
    becameHeadMs: 12_540.716,
    targetReserveAndReadMs: 13_670.788,
    payloadMidpointMs: 13_672.491,
    transferEndAckMs: 13_674.194,
    decodeFirstStepMs: 13_697.558,
    postTransferWaitMs: 23.364,
    firstTokenMs: 13_723.374,
    completedMs: 16_177.857,
  }),
  metrics: Object.freeze({
    ttftMs: 12_815.374,
    e2elMs: 15_269.857,
    tpotMs: 25.837,
    sourceRetainedBlocks: 6,
    targetReservedTotalBlocks: 7,
    payloadTargetBlocks: 6,
    growthReservedBlocks: 1,
    payloadBytes: 73_138_176,
    payloadMiB: 69.75,
  }),
  handoffWaitBreakdownMs: Object.freeze({
    behindOtherHeadsMs: 5641.293,
    linkBusyByOthersMs: 106.714,
    otherPayloadsCount: 8,
    blockedAtHeadByTargetMs: 1130.072,
    totalWaitMs: 6878.079,
    payloadTransferMs: 3.406,
    inProgressWaitAt13669Ms: 6876.291,
    inProgressDisplaySeconds: "6.876 s",
    settledWaitDisplaySeconds: "6.878 s",
  }),
  sevenFrames: Object.freeze([
    Object.freeze({
      clockMs: 7000.0,
      p01UsedBlocks: 250,
      p02UsedBlocks: 76,
      d01UsedBlocks: 114,
      d01UsedSeqs: 4,
      d01MaxSeqs: 4,
      req17Status: "排在第 8 位",
    }),
    Object.freeze({
      clockMs: 12_550.0,
      p01UsedBlocks: 186,
      p02UsedBlocks: 222,
      d01UsedBlocks: 67,
      d01UsedSeqs: 4,
      d01MaxSeqs: 4,
      req17Status: "已成为队首",
    }),
    Object.freeze({
      clockMs: 13_669.0,
      p01UsedBlocks: 192,
      p02UsedBlocks: 222,
      d01UsedBlocks: 67,
      d01UsedSeqs: 4,
      d01MaxSeqs: 4,
      req17Status: "等待 #11 释放",
    }),
    Object.freeze({
      clockMs: 13_672.491,
      p01UsedBlocks: 192,
      p02UsedBlocks: 222,
      d01UsedBlocks: 64,
      d01UsedSeqs: 4,
      d01MaxSeqs: 4,
      req17Status: "正在搬运 KV",
    }),
    Object.freeze({
      clockMs: 13_675.0,
      p01UsedBlocks: 186,
      p02UsedBlocks: 222,
      d01UsedBlocks: 64,
      d01UsedSeqs: 4,
      d01MaxSeqs: 4,
      req17Status: "ACK 完成，等待计算",
    }),
    Object.freeze({
      clockMs: 13_710.0,
      p01UsedBlocks: 186,
      p02UsedBlocks: 222,
      d01UsedBlocks: 64,
      d01UsedSeqs: 4,
      d01MaxSeqs: 4,
      req17Status: "D 计算首词",
    }),
    Object.freeze({
      clockMs: 13_724.0,
      p01UsedBlocks: 186,
      p02UsedBlocks: 222,
      d01UsedBlocks: 64,
      d01UsedSeqs: 4,
      d01MaxSeqs: 4,
      req17Status: "已收到首词",
    }),
  ] as readonly S3SevenFrameReference[]),
});

export const S4_4P4D_GATEWAY_AB_FIXTURE = Object.freeze({
  id: "S4",
  name: "4P4D 网关策略 A/B 对照（轮询 vs KV 感知均衡教学模型）",
  presetId: "glm-5.2-w8a8-challenge",
  sharedOverrides: Object.freeze({
    topology: "pd" as const,
    prefillInstances: 4,
    decodeInstances: 4,
    maxModelLen: 8192,
    maxNumBatchedTokens: 8192,
    maxNumSeqs: 4,
    decodeMaxNumSeqs: 4,
    payloadGiBps: 20,
    pdGatewayApiReplicas: 1,
  }),
  policyA: "round-robin-proxy" as const,
  policyB: "motor-kv-aware" as const,
  policyBDisplayLabel: "KV 感知均衡（教学模型）",
  firstRoutingDivergence: Object.freeze({
    timeMs: 68,
    reqId: 4,
    reqLabel: "#05",
    prefillInstanceA: "P01",
    prefillInstanceB: "P04",
    decodeInstanceA: "D02",
    decodeInstanceB: "D04",
  }),
  kpis: Object.freeze({
    ttftP95MsA: 6544.157,
    ttftP95MsB: 6471.478,
    outputTokPerSecA: 341.913,
    outputTokPerSecB: 351.176,
  }),
});

export const S5_C24_BATCH4096_GOODPUT_FIXTURE = Object.freeze({
  id: "S5",
  name: "闭环 C=24、144 条请求下批预算 8192→4096 吞吐上升但 Goodput 下降",
  presetId: "glm-5.2-w8a8-challenge",
  workload: Object.freeze({
    axisKind: "closed" as const,
    concurrency: 24,
    repeatRounds: 4,
    totalRequests: 144,
    readyMs: 0,
  }),
  sharedOverrides: Object.freeze({
    topology: "mixed" as const,
    maxModelLen: 8192,
    maxNumSeqs: 64,
  }),
  batchBudgetA: 8192,
  batchBudgetB: 4096,
  derivedBlockPool: Object.freeze({
    usableBlocksA: 448,
    usableBlocksB: 549,
    peakBlocksA: 448,
    peakBlocksB: 548,
  }),
  summary: Object.freeze({
    windowDurationSecA: 143.824136,
    windowDurationSecB: 137.004787,
    outputTokPerSecA: 134.831,
    outputTokPerSecB: 141.542,
    outputDeltaPct: 4.98,
    passedA: 75,
    passedB: 44,
    goodputReqPerSecA: 0.52147,
    goodputDisplayA: "0.521",
    goodputReqPerSecB: 0.321157,
    goodputDisplayB: "0.321",
    goodputDeltaPct: -38.41,
    lostCount: 37,
    gainedCount: 6,
    netDelta: -31,
  }),
  focusRequest25: Object.freeze({
    reqId: 24,
    reqLabel: "#25",
    sentMsA: 17_853.041,
    sentMsB: 19_903.479,
    ttftMsA: 4251.464,
    ttftMsB: 628.004,
    tpotMsA: 130.414,
    tpotMsB: 152.104,
    mixedStepCountA: 14,
    mixedStepCountB: 34,
    mixedStepTotalMsA: 15_270.99,
    mixedStepTotalMsB: 19_155.084,
    longestMixedStepB: Object.freeze({
      stepIndex: 197,
      startMs: 39_279.7749064975,
      endMs: 40_419.194914246924,
    }),
  }),
});

export const AISBENCH_P99_36_SAMPLES_FIXTURE = Object.freeze({
  sampleCount: 36,
  quantile: 0.99,
  rankH: 34.65,
  lowerIndex0Based: 34,
  upperIndex0Based: 35,
  lowerRank1Based: 35,
  upperRank1Based: 36,
  lowerWeight: 0.35,
  upperWeight: 0.65,
});

export const AISBENCH_TPOT_VS_ITL_TWO_REQ_FIXTURE = Object.freeze({
  requests: Object.freeze([
    Object.freeze({
      reqId: 0,
      outputTokens: 2,
      intervalsMs: Object.freeze([100] as const),
      expectedTpotMs: 100,
    }),
    Object.freeze({
      reqId: 1,
      outputTokens: 10,
      intervalsMs: Object.freeze([20, 20, 20, 20, 20, 20, 20, 20, 20] as const),
      expectedTpotMs: 20,
    }),
  ] as const),
  expectedTpotAvgMs: 60,
  expectedItlAvgMs: 28,
  expectedRequestCount: 2,
  expectedItlRequestCount: 2,
  expectedItlIntervalCount: 10,
  expectedItlP99Ms: 92.8,
});
