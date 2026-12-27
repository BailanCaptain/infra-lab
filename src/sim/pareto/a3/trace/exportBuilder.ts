import { limitsFromPlan, simulate } from "../events";
import { isKernelsLoaded } from "../kernels";
import { operatorClock } from "../operatorClock";
import type { ComparisonReportV2 } from "../workbenchContracts";
import { buildComparisonReportV2 } from "../workbenchV2Compare";
import { formatRequestLabel } from "./scriptParser";
import { sameNumberArray } from "./simulationRunner";
import type {
  ScriptParamAuditEntry,
  WorkbenchComparisonReport,
  WorkbenchConfigOverrides,
  WorkbenchDeploymentReport,
  WorkbenchSimulationRun,
} from "./types";

export interface CompareWorkbenchRunsOptions {
  readonly focusedReqId?: number | undefined;
  readonly noiseThresholdPct?: number | undefined;
  readonly probeKvBoundary?: boolean | undefined;
}

export function detectGlobalFirstDivergence(
  baseRun: WorkbenchSimulationRun,
  candidateRun: WorkbenchSimulationRun,
): WorkbenchComparisonReport["globalFirstDivergence"] {
  if (
    baseRun.topology === "mixed" &&
    candidateRun.topology === "mixed" &&
    baseRun._internal.mixedInstances.length === candidateRun._internal.mixedInstances.length
  ) {
    interface MixedDivCandidate {
      readonly clockMs: number;
      readonly kind: "admission" | "queue-order" | "batch-tokens" | "output";
      readonly summary: string;
    }
    const state: { best: MixedDivCandidate | null } = { best: null };
    const consider = (clockMs: number, kind: MixedDivCandidate["kind"], summary: string) => {
      if (!state.best || clockMs < state.best.clockMs - 1e-6) {
        state.best = { clockMs, kind, summary };
      }
    };
    const multiInst = baseRun._internal.mixedInstances.length > 1;
    for (let m = 0; m < baseRun._internal.mixedInstances.length; m++) {
      const bInst = baseRun._internal.mixedInstances[m]!;
      const cInst = candidateRun._internal.mixedInstances[m]!;
      const bFrames = bInst.frames;
      const cFrames = cInst.frames;
      const n = Math.min(bFrames.length, cFrames.length);
      for (let i = 0; i < n; i++) {
        const bf = bFrames[i]!;
        const cf = cFrames[i]!;
        const stepClockMs = Math.min(bf.startMs, cf.startMs);
        if (state.best && stepClockMs > state.best.clockMs + 1e-6) break;
        const maxLanes = Math.max(bf.lanes.length, cf.lanes.length);
        const multiLane = maxLanes > 1;
        const prefixFor = (laneIdx: number) =>
          `${multiInst ? `${bInst.instanceId} ` : ""}${multiLane ? `DP${laneIdx} ` : ""}第 ${i + 1} 步`;
        let foundInStep = false;
        for (let laneIdx = 0; laneIdx < maxLanes; laneIdx++) {
          const bLane = bf.lanes[laneIdx];
          const cLane = cf.lanes[laneIdx];
          if (!bLane || !cLane) {
            consider(
              stepClockMs,
              "admission",
              `${prefixFor(laneIdx)}（${stepClockMs.toFixed(1)} ms）活跃 DP 通道数分歧：A 为 ${bf.lanes.length} 通道，B 为 ${cf.lanes.length} 通道`,
            );
            foundInStep = true;
            break;
          }
          const bIds = bLane.active.map((a) => a.id);
          const cIds = cLane.active.map((a) => a.id);
          if (!sameNumberArray(bIds, cIds)) {
            consider(
              stepClockMs,
              "admission",
              `${prefixFor(laneIdx)}（${stepClockMs.toFixed(1)} ms）准入批次分歧：A 入批 [${bIds.map(formatRequestLabel).join(", ")}]，B 入批 [${cIds.map(formatRequestLabel).join(", ")}]`,
            );
            foundInStep = true;
            break;
          }
          const bToks = bLane.active.map((a) => a.tokens);
          const cToks = cLane.active.map((a) => a.tokens);
          if (!sameNumberArray(bToks, cToks)) {
            consider(
              stepClockMs,
              "batch-tokens",
              `${prefixFor(laneIdx)}（${stepClockMs.toFixed(1)} ms）步内 Token 配额分歧：A 分配 ${bLane.scheduledTokens} Token，B 分配 ${cLane.scheduledTokens} Token`,
            );
            foundInStep = true;
            break;
          }
          if (!sameNumberArray(bLane.waiting, cLane.waiting)) {
            consider(
              stepClockMs,
              "queue-order",
              `${prefixFor(laneIdx)}（${stepClockMs.toFixed(1)} ms）等待队列顺序发生换位：队首由 ${bLane.waiting[0] !== undefined ? formatRequestLabel(bLane.waiting[0]) : "空"} 变为 ${cLane.waiting[0] !== undefined ? formatRequestLabel(cLane.waiting[0]) : "空"}`,
            );
            foundInStep = true;
            break;
          }
        }
        if (foundInStep) break;
        if (Math.abs(bf.endMs - cf.endMs) > 1e-3) {
          consider(
            Math.min(bf.endMs, cf.endMs),
            "output",
            `${multiInst ? `${bInst.instanceId} ` : ""}第 ${i + 1} 步完成时刻分歧：A 于 ${bf.endMs.toFixed(1)} ms 结束，B 于 ${cf.endMs.toFixed(1)} ms 结束`,
          );
          break;
        }
      }
    }
    if (state.best) return Object.freeze(state.best);
  }

  let earliestMs = Infinity;
  let kind: "admission" | "queue-order" | "batch-tokens" | "handoff" | "output" = "output";
  let summary = "";

  // Also scan across all P/D workers & all DP lanes when comparing same-pool-shape P/D runs
  if (
    baseRun.topology === "pd" &&
    candidateRun.topology === "pd" &&
    baseRun._internal.pdWorkers.length === candidateRun._internal.pdWorkers.length
  ) {
    for (let wIdx = 0; wIdx < baseRun._internal.pdWorkers.length; wIdx++) {
      const bW = baseRun._internal.pdWorkers[wIdx]!;
      const cW = candidateRun._internal.pdWorkers[wIdx]!;
      if (bW.instanceId !== cW.instanceId) continue;
      const nFrames = Math.min(bW.frames.length, cW.frames.length);
      for (let fi = 0; fi < nFrames; fi++) {
        const bf = bW.frames[fi]!;
        const cf = cW.frames[fi]!;
        const stepClockMs = Math.min(bf.startMs, cf.startMs);
        if (stepClockMs > earliestMs + 1e-6) break;
        const maxLanes = Math.max(bf.lanes.length, cf.lanes.length);
        const multiLane = maxLanes > 1;
        let foundInStep = false;
        for (let li = 0; li < maxLanes; li++) {
          const bl = bf.lanes[li];
          const cl = cf.lanes[li];
          const prefix = `${bW.instanceId} ${multiLane ? `DP${li} ` : ""}第 ${fi + 1} 步`;
          if (!bl || !cl) {
            if (stepClockMs < earliestMs - 1e-6) {
              earliestMs = stepClockMs;
              kind = "admission";
              summary = `${prefix}（${stepClockMs.toFixed(1)} ms）活跃 DP 通道数分歧`;
            }
            foundInStep = true;
            break;
          }
          const bSched = bl.scheduled.map((s) => s.id);
          const cSched = cl.scheduled.map((s) => s.id);
          if (!sameNumberArray(bSched, cSched)) {
            if (stepClockMs < earliestMs - 1e-6) {
              earliestMs = stepClockMs;
              kind = "admission";
              summary = `${prefix}（${stepClockMs.toFixed(1)} ms）入批序列分歧：A 为 [${bSched.map(formatRequestLabel).join(", ")}]，B 为 [${cSched.map(formatRequestLabel).join(", ")}]`;
            }
            foundInStep = true;
            break;
          }
          const bTok = bl.scheduled.map((s) => s.tokens);
          const cTok = cl.scheduled.map((s) => s.tokens);
          if (!sameNumberArray(bTok, cTok)) {
            if (stepClockMs < earliestMs - 1e-6) {
              earliestMs = stepClockMs;
              kind = "batch-tokens";
              summary = `${prefix}（${stepClockMs.toFixed(1)} ms）步内 Token 配额分歧：A 为 ${bl.scheduledTokens} Token，B 为 ${cl.scheduledTokens} Token`;
            }
            foundInStep = true;
            break;
          }
        }
        if (foundInStep) break;
      }
    }
  }
  const count = Math.min(baseRun.requests.length, candidateRun.requests.length);
  for (let i = 0; i < count; i++) {
    const br = baseRun.requests[i]!;
    const cr = candidateRun.requests[i]!;
    if (Math.abs(br.startMs - cr.startMs) > 1e-3) {
      const t = Math.min(br.startMs, cr.startMs);
      if (t < earliestMs) {
        earliestMs = t;
        kind = "admission";
        summary = `${br.label} 首次入批时刻分歧：A 为 ${br.startMs.toFixed(1)} ms，B 为 ${cr.startMs.toFixed(1)} ms`;
      }
    }
    if (
      br.networkStartMs !== undefined &&
      cr.networkStartMs !== undefined &&
      Math.abs(br.networkStartMs - cr.networkStartMs) > 1e-3
    ) {
      const t = Math.min(br.networkStartMs, cr.networkStartMs);
      if (t < earliestMs) {
        earliestMs = t;
        kind = "handoff";
        summary = `${br.label} P→D 拉取启动时刻分歧：A 为 ${br.networkStartMs.toFixed(1)} ms，B 为 ${cr.networkStartMs.toFixed(1)} ms`;
      }
    }
    if (Math.abs(br.firstTokenMs - cr.firstTokenMs) > 1e-3) {
      const t = Math.min(br.firstTokenMs, cr.firstTokenMs);
      if (t < earliestMs) {
        earliestMs = t;
        kind = "output";
        summary = `${br.label} 首字产出时刻分歧：A 为 ${br.firstTokenMs.toFixed(1)} ms，B 为 ${cr.firstTokenMs.toFixed(1)} ms`;
      }
    }
  }

  return Number.isFinite(earliestMs) ? Object.freeze({ clockMs: earliestMs, kind, summary }) : null;
}

export function compareWorkbenchRuns(
  baseRun: WorkbenchSimulationRun,
  candidateRun: WorkbenchSimulationRun,
  options?: number | CompareWorkbenchRunsOptions,
): WorkbenchComparisonReport {
  const opts: CompareWorkbenchRunsOptions =
    typeof options === "number" ? { focusedReqId: options } : (options ?? {});
  const noiseThresholdPct = opts.noiseThresholdPct ?? 1.5;

  const throughputDeltaTokPerSec =
    candidateRun.metrics.throughputTokPerSec - baseRun.metrics.throughputTokPerSec;
  const throughputDeltaPct =
    baseRun.metrics.throughputTokPerSec > 0
      ? (throughputDeltaTokPerSec / baseRun.metrics.throughputTokPerSec) * 100
      : 0;
  const ttftP95DeltaMs = candidateRun.metrics.ttftP95Ms - baseRun.metrics.ttftP95Ms;
  const tpotP95DeltaMs =
    baseRun.metrics.tpotP95Ms !== null && candidateRun.metrics.tpotP95Ms !== null
      ? candidateRun.metrics.tpotP95Ms - baseRun.metrics.tpotP95Ms
      : null;
  const elapsedDeltaMs = candidateRun.metrics.elapsedMs - baseRun.metrics.elapsedMs;

  const globalFirstDivergence = detectGlobalFirstDivergence(baseRun, candidateRun);

  const count = Math.min(baseRun.requests.length, candidateRun.requests.length);
  const fasterReqIds: number[] = [];
  const slowerReqIds: number[] = [];
  let unchangedCount = 0;
  const earlierStartReqIds: number[] = [];
  const laterStartReqIds: number[] = [];
  let unchangedStartCount = 0;
  for (let i = 0; i < count; i++) {
    const delta = candidateRun.requests[i]!.endToEndMs - baseRun.requests[i]!.endToEndMs;
    if (delta < -1e-3) fasterReqIds.push(i);
    else if (delta > 1e-3) slowerReqIds.push(i);
    else unchangedCount++;

    const startDelta = candidateRun.requests[i]!.startMs - baseRun.requests[i]!.startMs;
    if (startDelta < -1e-3) earlierStartReqIds.push(i);
    else if (startDelta > 1e-3) laterStartReqIds.push(i);
    else unchangedStartCount++;
  }

  let conflictNotice: string | null = null;
  if (throughputDeltaPct > 0.05 && slowerReqIds.length > 0) {
    conflictNotice = `整批吞吐提升 ${throughputDeltaPct.toFixed(2)}%，但 ${count} 条请求中有 ${slowerReqIds.length} 条端到端返回更晚（${fasterReqIds.length} 条更快）：全局吞吐改善伴随局部请求排队或步间拉长代价。`;
  } else if (throughputDeltaPct < -0.05 && fasterReqIds.length > 0) {
    conflictNotice = `整批吞吐下降 ${Math.abs(throughputDeltaPct).toFixed(2)}%，但有 ${fasterReqIds.length} 条请求端到端更快返回。`;
  }

  let focusedRequestDivergence: WorkbenchComparisonReport["focusedRequestDivergence"] = null;
  if (opts.focusedReqId !== undefined && opts.focusedReqId >= 0 && opts.focusedReqId < count) {
    const br = baseRun.requests[opts.focusedReqId]!;
    const cr = candidateRun.requests[opts.focusedReqId]!;
    let firstDivMs: number | null = null;
    let divReason = "两方案下该请求关键阶段时刻无显著差异";
    if (Math.abs(br.startMs - cr.startMs) > 1e-3) {
      firstDivMs = Math.min(br.startMs, cr.startMs);
      divReason = `入批时刻由 ${br.startMs.toFixed(1)} ms 变为 ${cr.startMs.toFixed(1)} ms`;
    } else if (
      br.networkStartMs !== undefined &&
      cr.networkStartMs !== undefined &&
      Math.abs(br.networkStartMs - cr.networkStartMs) > 1e-3
    ) {
      firstDivMs = Math.min(br.networkStartMs, cr.networkStartMs);
      divReason = `P→D 跨池拉取时刻由 ${br.networkStartMs.toFixed(1)} ms 变为 ${cr.networkStartMs.toFixed(1)} ms`;
    } else if (Math.abs(br.firstTokenMs - cr.firstTokenMs) > 1e-3) {
      firstDivMs = Math.min(br.firstTokenMs, cr.firstTokenMs);
      divReason = `首字产出时刻由 ${br.firstTokenMs.toFixed(1)} ms 变为 ${cr.firstTokenMs.toFixed(1)} ms`;
    } else if (Math.abs(br.endMs - cr.endMs) > 1e-3) {
      const idx = br.writeTimestampsMs.findIndex(
        (ts, k) => cr.writeTimestampsMs[k] !== undefined && Math.abs(ts - cr.writeTimestampsMs[k]!) > 1e-3,
      );
      firstDivMs =
        idx >= 0
          ? Math.min(br.writeTimestampsMs[idx]!, cr.writeTimestampsMs[idx]!)
          : Math.min(br.endMs, cr.endMs);
      divReason = `解码步推进速度分歧，完成时刻由 ${br.endMs.toFixed(1)} ms 变为 ${cr.endMs.toFixed(1)} ms`;
    }
    focusedRequestDivergence = Object.freeze({
      reqId: br.id,
      label: br.label,
      firstDivergenceMs: firstDivMs,
      summary: divReason,
      baseEndToEndMs: br.endToEndMs,
      candidateEndToEndMs: cr.endToEndMs,
      endToEndDeltaMs: cr.endToEndMs - br.endToEndMs,
      stageDeltasMs: Object.freeze({
        waitPrefill: cr.durationsMs.waitPrefill - br.durationsMs.waitPrefill,
        prefill: cr.durationsMs.prefill - br.durationsMs.prefill,
        waitTransfer: cr.durationsMs.waitTransfer - br.durationsMs.waitTransfer,
        transfer: cr.durationsMs.transfer - br.durationsMs.transfer,
        waitDecode: cr.durationsMs.waitDecode - br.durationsMs.waitDecode,
        decode: cr.durationsMs.decode - br.durationsMs.decode,
      }),
    });
  }

  const candBlocks = candidateRun.deployment.kvCapacity.usableBlocksPerDpLane;
  const throughputWithinNoiseBand = Math.abs(throughputDeltaPct) < noiseThresholdPct;
  let kvBlockBoundaryFlip = false;
  let probedPlusOneBlocks: number | null = null;
  let plusOneElapsedDeltaMs: number | null = null;
  let probeSkipReason: WorkbenchComparisonReport["sensitivity"]["probeSkipReason"];
  let probeErrorDetail: string | undefined;

  if (opts.probeKvBoundary === false) {
    probeSkipReason = "disabled-by-caller";
  } else if (
    candidateRun.topology !== "mixed" ||
    candidateRun.deployment.effectiveConfig.instanceCount !== 1
  ) {
    probeSkipReason = "topology-not-applicable";
  } else if (Math.abs(elapsedDeltaMs) <= 1e-3) {
    probeSkipReason = "identical-elapsed";
  } else if (!isKernelsLoaded()) {
    probeSkipReason = "kernels-not-loaded";
  } else {
    try {
      const candPlan = candidateRun.deployment.primaryPlan;
      const conditionalEvidence =
        candPlan.fourQuestions.q2Capacity.oomStatus === "tight_budget_oom_risk" &&
        candidateRun.deployment.effectiveConfig.allowTightBudgetConditional
          ? ("conditional" as const)
          : undefined;
      const baseLimits = limitsFromPlan(candPlan, conditionalEvidence);
      const plusOneBlocks = baseLimits.blocks + 1;
      const probed = simulate(
        { ...baseLimits, blocks: plusOneBlocks },
        candidateRun.jobs,
        operatorClock(candPlan),
        {
          clientConcurrency: candidateRun.jobs.length,
          ...(candidateRun.deployment.effectiveConfig.shortRequestFirst
            ? { shortRequestFirst: candidateRun.deployment.effectiveConfig.shortRequestFirst }
            : {}),
        },
      );
      probeSkipReason = "probed";
      probedPlusOneBlocks = plusOneBlocks;
      plusOneElapsedDeltaMs = probed.elapsedMs - baseRun.metrics.elapsedMs;
      if (
        (elapsedDeltaMs < -1 && plusOneElapsedDeltaMs > 1) ||
        (elapsedDeltaMs > 1 && plusOneElapsedDeltaMs < -1)
      ) {
        kvBlockBoundaryFlip = true;
      }
    } catch (err) {
      probeSkipReason = "probe-error";
      probeErrorDetail = err instanceof Error ? err.message : String(err);
    }
  }

  const isSensitive = throughputWithinNoiseBand || kvBlockBoundaryFlip;
  const sensitivityStatus: WorkbenchComparisonReport["sensitivity"]["status"] = kvBlockBoundaryFlip
    ? "boundary-flip"
    : throughputWithinNoiseBand
      ? "noise-band"
      : throughputDeltaPct <= -noiseThresholdPct
        ? "degraded"
        : probedPlusOneBlocks !== null
          ? "robust-gain"
          : "not-probed";
  let warning: string | null = null;
  if (kvBlockBoundaryFlip && probedPlusOneBlocks !== null && plusOneElapsedDeltaMs !== null) {
    warning = `KV 块边界高度敏感：当前方案 B 吞吐变化仅 ${throughputDeltaPct >= 0 ? "+" : ""}${throughputDeltaPct.toFixed(2)}%（总耗时 ${elapsedDeltaMs.toFixed(1)} ms），当可用 KV 块仅波动 +1 块（${candBlocks} → ${probedPlusOneBlocks} 块，对应显存利用率约 ±0.0001）时，总耗时差值即反转至 +${plusOneElapsedDeltaMs.toFixed(1)} ms（胜负方向翻转）。该差异属于块边界调度噪声带，不可直接作为普适调优结论，须以真机启动日志实测 num_gpu_blocks 复核。`;
  } else if (throughputWithinNoiseBand) {
    warning = `吞吐变化幅度仅 ${throughputDeltaPct >= 0 ? "+" : ""}${throughputDeltaPct.toFixed(2)}%（低于 ${noiseThresholdPct.toFixed(1)}% 稳健显著性阈值），对运行时显存微调与批次对齐敏感，建议结合真机实测确认。`;
  }

  return Object.freeze({
    metricsDelta: Object.freeze({
      throughputDeltaPct,
      throughputDeltaTokPerSec,
      ttftP95DeltaMs,
      tpotP95DeltaMs,
      elapsedDeltaMs,
    }),
    globalFirstDivergence,
    focusedRequestDivergence,
    requestOutcomes: Object.freeze({
      total: count,
      fasterCount: fasterReqIds.length,
      slowerCount: slowerReqIds.length,
      unchangedCount,
      fasterReqIds: Object.freeze(fasterReqIds),
      slowerReqIds: Object.freeze(slowerReqIds),
      earlierStartCount: earlierStartReqIds.length,
      laterStartCount: laterStartReqIds.length,
      unchangedStartCount,
      earlierStartReqIds: Object.freeze(earlierStartReqIds),
      laterStartReqIds: Object.freeze(laterStartReqIds),
      conflictNotice,
    }),
    sensitivity: Object.freeze({
      status: sensitivityStatus,
      probeSkipReason,
      ...(probeErrorDetail !== undefined ? { probeErrorDetail } : {}),
      isSensitive,
      throughputWithinNoiseBand,
      kvBlockBoundaryFlip,
      candidateBlocks: candBlocks,
      probedPlusOneBlocks,
      candidateElapsedDeltaMs: elapsedDeltaMs,
      plusOneElapsedDeltaMs,
      warning,
    }),
  });
}

export interface ExportVerificationPlanInput {
  readonly baseRun: WorkbenchSimulationRun;
  readonly candidateRun: WorkbenchSimulationRun;
  readonly comparison?: WorkbenchComparisonReport | undefined;
  readonly focusedReqId?: number | undefined;
}

export function exportVerificationPlanMarkdown(input: ExportVerificationPlanInput): string {
  const { baseRun, candidateRun, focusedReqId } = input;
  const cmp =
    input.comparison ??
    compareWorkbenchRuns(baseRun, candidateRun, focusedReqId !== undefined ? { focusedReqId } : undefined);
  const aCfg = baseRun.deployment.effectiveConfig;
  const bCfg = candidateRun.deployment.effectiveConfig;
  const model = candidateRun.deployment.model;
  const jobs = candidateRun.jobs;
  const jobCount = jobs.length;

  const fullConfigKeys: (keyof WorkbenchConfigOverrides)[] = [
    "version",
    "cardId",
    "topology",
    "weightPrecision",
    "activationDtype",
    "kvCacheDtype",
    "blockSize",
    "tpSize",
    "dpSize",
    "dpLocalSize",
    "ppSize",
    "pcpSize",
    "dcpSize",
    "enableEp",
    "enableSharedExpertDp",
    "enableEplb",
    "numRedundantExperts",
    "maxModelLen",
    "maxNumBatchedTokens",
    "maxNumSeqs",
    "gpuMemoryUtilization",
    "cudagraphMode",
    "enforceEager",
    "maxCudagraphCaptureSize",
    "weightNzMode",
    "enableMlapo",
    "useV2ModelRunner",
    "hcclBuffsizeMiB",
    "visibleDevices",
    "instanceCount",
    "prefillInstances",
    "decodeInstances",
    "decodeMaxModelLen",
    "decodeMaxNumBatchedTokens",
    "decodeMaxNumSeqs",
    "decodeGpuMemoryUtilization",
    "payloadGiBps",
    "allowTightBudgetConditional",
  ];

  const formatCfgVal = (
    cfg: WorkbenchDeploymentReport["effectiveConfig"],
    dep: WorkbenchDeploymentReport,
    key: keyof WorkbenchConfigOverrides,
  ): string => {
    const raw = cfg[key];
    if (key === "blockSize") {
      return raw !== undefined ? String(raw) : `${dep.kvCapacity.blockSizeTokens} (auto)`;
    }
    if (key === "visibleDevices") {
      return Array.isArray(raw) && raw.length > 0 ? raw.join(",") : "-";
    }
    if (
      (key === "decodeMaxModelLen" ||
        key === "decodeMaxNumBatchedTokens" ||
        key === "decodeMaxNumSeqs" ||
        key === "decodeGpuMemoryUtilization") &&
      raw === undefined
    ) {
      if (cfg.topology !== "pd") return "-";
      const fallback =
        key === "decodeMaxModelLen"
          ? cfg.maxModelLen
          : key === "decodeMaxNumBatchedTokens"
            ? cfg.maxNumBatchedTokens
            : key === "decodeMaxNumSeqs"
              ? cfg.maxNumSeqs
              : cfg.gpuMemoryUtilization;
      return `${String(fallback)} (继承)`;
    }
    return raw === undefined ? "-" : String(raw);
  };

  const diffRows: string[] = [];
  const fullConfigRows: string[] = [];
  for (const k of fullConfigKeys) {
    const sa = formatCfgVal(aCfg, baseRun.deployment, k);
    const sb = formatCfgVal(bCfg, candidateRun.deployment, k);
    const changed = sa !== sb;
    fullConfigRows.push(`| \`${k}\` | \`${sa}\` | \`${sb}\` | ${changed ? "**已变更**" : "一致"} |`);
    if (changed) {
      diffRows.push(`| \`${k}\` | \`${sa}\` | \`${sb}\` |`);
    }
  }
  const srfA = JSON.stringify(aCfg.shortRequestFirst ?? false);
  const srfB = JSON.stringify(bCfg.shortRequestFirst ?? false);
  const srfChanged = srfA !== srfB;
  fullConfigRows.push(
    `| \`shortRequestFirst\` | \`${srfA}\` | \`${srfB}\` | ${srfChanged ? "**已变更**" : "一致"} |`,
  );
  if (srfChanged) {
    diffRows.push(`| \`shortRequestFirst\` | \`${srfA}\` | \`${srfB}\` |`);
  }
  if (diffRows.length === 0) {
    diffRows.push("| （无参数差异） | - | - |");
  }

  const minArr = jobs.reduce((mn, j) => Math.min(mn, j.arrivalMs), Infinity);
  const maxArr = jobs.reduce((mx, j) => Math.max(mx, j.arrivalMs), 0);
  const minIn = jobs.reduce((mn, j) => Math.min(mn, j.input), Infinity);
  const maxIn = jobs.reduce((mx, j) => Math.max(mx, j.input), 0);
  const minOut = jobs.reduce((mn, j) => Math.min(mn, j.output), Infinity);
  const maxOut = jobs.reduce((mx, j) => Math.max(mx, j.output), 0);
  const totalIn = jobs.reduce((s, j) => s + j.input, 0);
  const totalOut = jobs.reduce((s, j) => s + j.output, 0);

  const originLine =
    model.originRepo && model.originRevision
      ? `${model.source.tier}（\`${model.originRepo}\` @ \`${model.originRevision.slice(0, 12)}\`，置信度 \`${model.source.confidence}\`）`
      : `${model.source.tier}（置信度 \`${model.source.confidence}\`）`;

  const quantMap = model.quantPrecisionMap;
  const quantLayerExplanation = quantMap
    ? quantMap.mappedLayerCount !== model.spec.numLayers
      ? `；量化描述文件含 ${quantMap.mappedModuleCount} 个模块（${quantMap.quantizedModuleCount} 量化 + ${quantMap.floatModuleCount} 浮点，覆盖 ${quantMap.mappedLayerCount} 个层索引条目：${model.spec.numLayers} 层主干 Transformer 之外的额外层索引对应 MTP / 附加预测层条目）`
      : `；量化描述文件含 ${quantMap.mappedModuleCount} 个模块（${quantMap.quantizedModuleCount} 量化 + ${quantMap.floatModuleCount} 浮点，覆盖 ${quantMap.mappedLayerCount} 层）`
    : "";

  const audit = candidateRun.deployment.scriptAudit;
  const modeledParams = audit?.modeledParams ?? [];
  const checkedOnlyParams = audit?.checkedOnlyParams ?? [];
  const unmodeled = audit?.unmodeledParams ?? [];
  const unrecognized = model.unrecognizedFields;

  let sensitivityLine: string;
  switch (cmp.sensitivity.status) {
    case "boundary-flip":
    case "noise-band":
      sensitivityLine = `- **敏感性警告（暂缓直接下结论）**：${cmp.sensitivity.warning ?? "处于块边界敏感噪声带，须真机复核。"}`;
      break;
    case "degraded":
      sensitivityLine = `- **评估结论（候选方案整体退化，不建议采用）**：候选方案 B 整批吞吐下降 \`${Math.abs(cmp.metricsDelta.throughputDeltaPct).toFixed(2)}%\`（${cmp.requestOutcomes.slowerCount}/${cmp.requestOutcomes.total} 条请求端到端变慢），整体性能劣化，不建议上线采用。`;
      break;
    case "robust-gain":
      sensitivityLine = `- **敏感性复算（正向收益超出单块抖动带）**：已执行 +1 KV 块（\`${cmp.sensitivity.candidateBlocks} → ${cmp.sensitivity.probedPlusOneBlocks}\` 块）边界探测且未发生方向反转，候选方案吞吐提升 \`+${cmp.metricsDelta.throughputDeltaPct.toFixed(2)}%\` 超出单块抖动带（仍须核对局部变慢请求是否在业务 SLO 容忍范围内）。`;
      break;
    case "not-probed": {
      const skipClause =
        cmp.sensitivity.probeSkipReason === "disabled-by-caller"
          ? "调用方显式关闭了 +1 KV 块敏感性探测（probeKvBoundary=false）"
          : cmp.sensitivity.probeSkipReason === "probe-error"
            ? `单块边界探测执行异常（${cmp.sensitivity.probeErrorDetail ?? "算子时钟未就绪"}），未按稳健收益放行`
            : cmp.sensitivity.probeSkipReason === "kernels-not-loaded"
              ? "A3 算子耗时标定表尚未就绪，未执行 +1 KV 块敏感性探测"
              : cmp.sensitivity.probeSkipReason === "identical-elapsed"
                ? "两方案总耗时一致，未触发单块翻转探测"
                : `当前拓扑（\`${bCfg.topology === "pd" ? `${bCfg.prefillInstances}P${bCfg.decodeInstances}D 分池` : `${bCfg.instanceCount} 实例`}\`）不适用单实例混部 +1 KV 块边界抖动复算`;
      sensitivityLine = `- **敏感性探测状态（未执行单块抖动探测）**：${skipClause}；观测到吞吐变化 \`${cmp.metricsDelta.throughputDeltaPct >= 0 ? "+" : ""}${cmp.metricsDelta.throughputDeltaPct.toFixed(2)}%\`，不可省略真机核验。`;
      break;
    }
  }

  // Zero truncation: emit the complete request arrival trajectory so CSV export -> re-import is 100% lossless!
  const csvFullRows = jobs.map((j) => `${j.arrivalMs},${j.input},${j.output}`);

  const lines: string[] = [
    `# ${model.displayName} 推理配置验证计划`,
    "",
    "## 1. 实验身份、模型溯源与变更摘要",
    `- **模型与精度**：${model.displayName}（ID: \`${model.id}\`，精度 \`${bCfg.weightPrecision}\`，主干 \`${model.spec.numLayers}\` 层${quantLayerExplanation}）`,
    `- **模型结构来源**：${originLine}`,
    `- **框架规则集与仿真引擎**：vLLM-Ascend \`${bCfg.version}\` 确定性事件与算子标定推演（条件推演工具，非物理真机实测）`,
    `- **硬件底座**：${candidateRun.deployment.hardware.cardName}（方案 A: ${baseRun.deployment.hardware.totalPhysicalCards} 张物理卡 / ${baseRun.deployment.hardware.totalRanks} 逻辑 Die；方案 B: ${candidateRun.deployment.hardware.totalPhysicalCards} 张物理卡 / ${candidateRun.deployment.hardware.totalRanks} 逻辑 Die）`,
    `- **可用 KV 块/通道**：方案 A \`${baseRun.deployment.kvCapacity.usableBlocksPerDpLane}\` 块 → 方案 B \`${candidateRun.deployment.kvCapacity.usableBlocksPerDpLane}\` 块（块粒度 \`${candidateRun.deployment.kvCapacity.blockSizeTokens}\` Token）`,
    "",
    "### 变更字段对照",
    "| 配置项 | 基线方案 A | 候选方案 B |",
    "| :--- | :--- | :--- |",
    ...diffRows,
    "",
    "## 2. 预期收益、局部代价与工程结论",
    `- **整批吞吐**：\`${baseRun.metrics.throughputTokPerSec.toFixed(2)}\` → \`${candidateRun.metrics.throughputTokPerSec.toFixed(2)} tok/s\`（\`${cmp.metricsDelta.throughputDeltaPct >= 0 ? "+" : ""}${cmp.metricsDelta.throughputDeltaPct.toFixed(2)}%\`）`,
    `- **TTFT P95**：\`${baseRun.metrics.ttftP95Ms.toFixed(1)}\` → \`${candidateRun.metrics.ttftP95Ms.toFixed(1)} ms\`（\`${cmp.metricsDelta.ttftP95DeltaMs >= 0 ? "+" : ""}${cmp.metricsDelta.ttftP95DeltaMs.toFixed(1)} ms\`）`,
    `- **TPOT P95**：\`${baseRun.metrics.tpotP95Ms?.toFixed(2) ?? "-"}\` → \`${candidateRun.metrics.tpotP95Ms?.toFixed(2) ?? "-"} ms\``,
    `- **请求级胜负分布**：共 **${cmp.requestOutcomes.total} 条**请求，**${cmp.requestOutcomes.fasterCount} 条更快**，**${cmp.requestOutcomes.slowerCount} 条更慢**，${cmp.requestOutcomes.unchangedCount} 条持平`,
    sensitivityLine,
  ];

  if (cmp.requestOutcomes.conflictNotice) {
    lines.push(`- **全局与局部权衡提示**：${cmp.requestOutcomes.conflictNotice}`);
  }
  if (cmp.globalFirstDivergence) {
    lines.push(`- **全局首次分歧**：${cmp.globalFirstDivergence.summary}`);
  }
  if (cmp.focusedRequestDivergence) {
    const fd = cmp.focusedRequestDivergence;
    lines.push(
      `- **关注请求 ${fd.label}**：端到端 \`${fd.baseEndToEndMs.toFixed(1)}\` → \`${fd.candidateEndToEndMs.toFixed(1)} ms\`（\`${fd.endToEndDeltaMs >= 0 ? "+" : ""}${fd.endToEndDeltaMs.toFixed(1)} ms\`）；${fd.summary}`,
    );
  }

  lines.push("", "## 3. 完整复现配置与请求负载基线");
  lines.push(
    `- **请求流量规模**：共 **${jobCount} 条**请求，到达时刻跨度 \`${Number.isFinite(minArr) ? minArr : 0} .. ${maxArr} ms\`，输入长度 \`${Number.isFinite(minIn) ? minIn : 0} .. ${maxIn} Token\`（合计 \`${totalIn}\` Token），输出长度 \`${Number.isFinite(minOut) ? minOut : 0} .. ${maxOut} Token\`（合计 \`${totalOut}\` Token）。`,
    "",
    "| 完整生效配置项 | 基线方案 A | 候选方案 B | 状态 |",
    "| :--- | :--- | :--- | :--- |",
    ...fullConfigRows,
    "",
    "<details><summary>点击展开完整可复现请求轨迹 CSV（arrivalMs,input,output）</summary>",
    "",
    "```csv",
    "arrivalMs,input,output",
    ...csvFullRows,
    "```",
    "</details>",
  );

  lines.push("", "## 4. 启动脚本三态审计与模拟器边界披露");
  if (unrecognized.length > 0) {
    lines.push(
      `- **模型未纳入建模字段**：\`${unrecognized.join("`, `")}\`（已原样保留披露，未影响主干权重与算子形状）`,
    );
  }
  if (audit) {
    const formatAuditedParam = (p: ScriptParamAuditEntry): string =>
      p.isOverridden
        ? `\`${p.name}\`（脚本原值 \`${String(p.scriptValue)}\` → 实验生效 \`${String(p.effectiveValue)}\`）`
        : `\`${p.name}=${String(p.effectiveValue ?? p.scriptValue)}\``;
    const overriddenCount = modeledParams.filter((p) => p.isOverridden).length;
    lines.push(
      `- **脚本已建模参数（${modeledParams.length} 项${overriddenCount > 0 ? `，其中 ${overriddenCount} 项已由实验配置覆盖` : ""}）**：${modeledParams.length > 0 ? modeledParams.map(formatAuditedParam).join("、") : "无"}`,
      `- **仅静态校验参数（${checkedOnlyParams.length} 项）**：${checkedOnlyParams.length > 0 ? checkedOnlyParams.map(formatAuditedParam).join("、") : "无"}`,
    );
    if (unmodeled.length > 0) {
      lines.push(
        `- **尚未建模参数（${unmodeled.length} 项，绝不伪造收益）**：${unmodeled.map((u) => `\`${u.name}\`（原值 \`${String(u.scriptValue)}\`：${u.explanation}）`).join("；")}`,
      );
    } else {
      lines.push("- **尚未建模参数（0 项）**：当前脚本无额外未建模 CLI/环境参数。");
    }
    if (audit.entries.length > 0) {
      lines.push(
        "",
        "| 脚本参数 | 三态归类 | 脚本原值 | 候选 B 生效值 | 状态 |",
        "| :--- | :--- | :--- | :--- | :--- |",
        ...audit.entries.map((e) => {
          const effStr = e.tier === "unmodeled" ? "—" : String(e.effectiveValue ?? e.scriptValue);
          const statusStr =
            e.tier === "unmodeled"
              ? "未建模（未生效）"
              : e.isOverridden
                ? "**已由实验配置覆盖**"
                : e.tier === "checked-only"
                  ? "静态核对一致"
                  : "脚本原值生效";
          return `| \`${e.name}\` | \`${e.tier}\` | \`${String(e.scriptValue)}\` | \`${effStr}\` | ${statusStr} |`;
        }),
      );
    }
  } else {
    lines.push("- **启动脚本审计**：本次实验直接通过结构化配置运行，未绑定外部 Shell 脚本。");
  }
  if (candidateRun.assumptions.length > 0) {
    lines.push(`- **算子标定与估算假设**：${candidateRun.assumptions.join("；")}`);
  }

  lines.push(
    "",
    "## 5. 真机上线核对清单",
    `1. 启动后核对 vLLM-Ascend 日志中的 \`# GPU blocks\` / \`Available KV cache memory\` 是否落在预测区间 \`[${candidateRun.deployment.kvCapacity.usableBlocksRange[0]}, ${candidateRun.deployment.kvCapacity.usableBlocksRange[1]}]\` 块内（点估 \`${candidateRun.deployment.kvCapacity.usableBlocksPerDpLane}\` 块）。`,
    `2. 在冷前缀（关闭或清空 Prefix Cache）条件下重放本计划附带的相同 **${jobCount} 条**到达轨迹，同时采集整批吞吐与逐请求 TTFT / TPOT / 端到端延迟，核对局部变慢请求是否在业务 SLO 容忍范围内。`,
    "3. 若启用了 P/D 分池或短请求优先策略，核对 Mooncake 连接器拉取等待耗时、实际跨池 KV 传输带宽与 D 实例并发槽位/KV 块占用峰值。",
  );

  return lines.join("\n");
}

export function compareWorkbenchRunsV2(
  baseRun: WorkbenchSimulationRun,
  candidateRun: WorkbenchSimulationRun,
  options?: number | CompareWorkbenchRunsOptions,
): ComparisonReportV2 {
  const legacy = compareWorkbenchRuns(baseRun, candidateRun, options);
  return buildComparisonReportV2(baseRun, candidateRun, legacy, options);
}
