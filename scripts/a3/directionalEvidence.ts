import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evaluateDeployPlan } from "../../src/sim/modelspec/deployCalculator";
import { resolveCalibrationModelInput } from "../../src/sim/pareto/a3/calibrationFixtures";
import type { SemanticOp } from "../../src/sim/pareto/a3/costBasis";
import {
  a3DiagnosticIssue25514,
  a3EpDirection25516,
  type DirectionalSourcePin,
  verifyDirectionalClosure,
} from "../../src/sim/pareto/a3/directionalProfiles";
import { limitsFromPlan, simulate } from "../../src/sim/pareto/a3/events";
import { operatorClock, type StepBill } from "../../src/sim/pareto/a3/operatorClock";
import type { MeasuredHistoricalVersion } from "../../src/sim/rules/types";
import { resolveHistoricalReplayVersion } from "../../src/sim/rules/versionNormalization";

const HISTORICAL_MEASURED_VERSION: MeasuredHistoricalVersion = "v0.30.0";

export const PREDECLARED_BATCH_BUDGETS = Object.freeze([4096, 8192, 16384, 32768] as const);

const COLLECTIVE_OPS = new Set<SemanticOp>([
  "collective_all_reduce",
  "collective_all_gather",
  "collective_reduce_scatter",
  "collective_all_to_all",
  "mc2_dispatch",
  "mc2_combine",
]);

const EXPERT_GMM_OPS = new Set<SemanticOp>(["expert_gate_up", "expert_down", "expert_fused"]);

/**
 * Full simulated MoE routing/dispatch semantic ops (including W8A8 EP-path
 * `route_quant` dynamic quantization from `operatorClock.ts` so EP routing quant
 * is never silently dropped into `otherUs`).
 *
 * Scope boundaries:
 * - `router_linear` (dense gating MatMul `hidden -> numExperts`) is intentionally
 *   kept separate in `otherUs`: it runs as a standard MatMul (counted in
 *   `otherDeviceUs` in `#25516`) and has zero EP OFF/ON delta at DP=1.
 * - Distinct from `#25516`'s hardware 4-kernel `commonMoeUs`
 *   (`GroupedMatmulSwigluQuant` + `GroupedMatmul` + `MoeInitRoutingV3` +
 *   `MoeTokenUnpermute`), where only 2 routing kernels are shared and
 *   `MoeGatingTopK` is `"absent"` in EP ON.
 */
const FULL_ROUTING_OPS = new Set<SemanticOp>([
  "router_topk",
  "route_init",
  "route_duplicate",
  "route_quant",
  "route_local_reorder",
  "route_local_restore",
  "route_weighted_combine",
]);

export function sha256Normalized(text: string): string {
  return createHash("sha256").update(text.replaceAll("\r", "")).digest("hex");
}

export function verifyCachedDirectionalSource(pin: DirectionalSourcePin, cacheDir: string) {
  const raw = readFileSync(join(cacheDir, pin.cacheFile), "utf8");
  const text = raw.replaceAll("\r", "");
  const sha256 = sha256Normalized(text);
  if (sha256 !== pin.sha256) {
    throw Error(`方向证据来源摘要不匹配 ${pin.id}: 期望 ${pin.sha256}, 实际 ${sha256}`);
  }
  return { id: pin.id, sha256, text };
}

const STRICT_INT_US_RE = /^(0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\s+us)?$/;
const STRICT_PAIR_CALLS_US_RE =
  /^(0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)\s*\/\s*(0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)\s+us$/;
const STRICT_SECONDS_RE = /^(?:0|[1-9]\d*)(?:\.\d+)?\s+s$/;

export function parseNonNegativeIntUsCell(cell: string): number {
  const trimmed = cell.trim();
  const unwrapped =
    trimmed.startsWith("**") && trimmed.endsWith("**") && trimmed.length >= 4
      ? trimmed.slice(2, -2).trim()
      : trimmed;
  const m = unwrapped.match(STRICT_INT_US_RE);
  if (!m) throw Error(`无法解析非负整数微秒单元格: ${cell}`);
  const value = Number(m[1]!.replaceAll(",", ""));
  if (!Number.isSafeInteger(value) || value < 0) {
    throw Error(`非负安全整数越界: ${cell}`);
  }
  return value;
}

function parseSecondsCell(cell: string): number {
  const trimmed = cell.trim();
  if (!STRICT_SECONDS_RE.test(trimmed)) throw Error(`无法解析秒单元格: ${cell}`);
  const value = Number.parseFloat(trimmed);
  if (!Number.isFinite(value) || value < 0) throw Error(`无效秒数值: ${cell}`);
  return value;
}

function parseSectionBullets(markdown: string, heading: string): string[] {
  const lines = markdown.replaceAll("\r", "").split("\n");
  const start = lines.findIndex((l) => l.trim() === heading);
  if (start < 0) throw Error(`缺少章节标题: ${heading}`);
  const bullets: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (line.startsWith("#")) break;
    if (line.startsWith("- ")) bullets.push(line.slice(2).trim());
  }
  if (bullets.length === 0) throw Error(`章节下缺少列表项: ${heading}`);
  return bullets;
}

function tableCells(markdown: string, rowMarker: string): string[] {
  const line = markdown
    .replaceAll("\r", "")
    .split("\n")
    .find((l) => l.startsWith("|") && l.includes(rowMarker));
  if (!line) throw Error(`缺少表格行: ${rowMarker}`);
  return line
    .split("|")
    .slice(1, -1)
    .map((c) => c.trim());
}

export function parseIssue25516(markdown: string) {
  const attn = tableCells(markdown, "Attention calls / duration");
  const mm3 = tableCells(markdown, "MatMulV3 calls / duration");
  const pairCallsUs = (cell: string) => {
    const m = cell.trim().match(STRICT_PAIR_CALLS_US_RE);
    if (!m) throw Error(`无法解析同尺核对单元格: ${cell}`);
    return {
      calls: parseNonNegativeIntUsCell(m[1]!),
      us: parseNonNegativeIntUsCell(m[2]!),
    };
  };
  const total = tableCells(markdown, "**Total device time**");
  const a2a = tableCells(markdown, "`hcom_alltoallv_`");
  const ar = tableCells(markdown, "`hcom_allReduce_`");
  const arCpu = tableCells(markdown, "`allreduceAicpuKernel`");
  const ag = tableCells(markdown, "`hcom_allGather_`");
  const comm = tableCells(markdown, "**Collective total**");
  const moe4 = tableCells(markdown, "**MoE (4 kernels common to both)**");
  const gmm1 = tableCells(markdown, "`GroupedMatmulSwigluQuant`");
  const gmm2 = tableCells(markdown, "`GroupedMatmul`");
  const initR = tableCells(markdown, "`MoeInitRoutingV3`");
  const unp = tableCells(markdown, "`MoeTokenUnpermute`");
  const topk = tableCells(markdown, "`MoeGatingTopK`");
  const ttft = tableCells(markdown, "| TTFT |");
  const topkVariant: number | "absent" = /absent/i.test(topk[2]!)
    ? "absent"
    : parseNonNegativeIntUsCell(topk[2]!);
  const bAttn = pairCallsUs(attn[1]!);
  const vAttn = pairCallsUs(attn[2]!);
  const bMm3 = pairCallsUs(mm3[1]!);
  const vMm3 = pairCallsUs(mm3[2]!);
  if (bAttn.calls !== vAttn.calls || bMm3.calls !== vMm3.calls) {
    throw Error("#25516 同尺核对调用次数不一致");
  }
  const bTotal = parseNonNegativeIntUsCell(total[1]!);
  const vTotal = parseNonNegativeIntUsCell(total[2]!);
  const bComm = parseNonNegativeIntUsCell(comm[1]!);
  const vComm = parseNonNegativeIntUsCell(comm[2]!);
  const bMoe4 = parseNonNegativeIntUsCell(moe4[1]!);
  const vMoe4 = parseNonNegativeIntUsCell(moe4[2]!);
  const bGmm1 = parseNonNegativeIntUsCell(gmm1[1]!);
  const bGmm2 = parseNonNegativeIntUsCell(gmm2[1]!);
  const bInitR = parseNonNegativeIntUsCell(initR[1]!);
  const bUnp = parseNonNegativeIntUsCell(unp[1]!);
  const vGmm1 = parseNonNegativeIntUsCell(gmm1[2]!);
  const vGmm2 = parseNonNegativeIntUsCell(gmm2[2]!);
  const vInitR = parseNonNegativeIntUsCell(initR[2]!);
  const vUnp = parseNonNegativeIntUsCell(unp[2]!);
  return {
    sameRuler: {
      attention: { calls: bAttn.calls, baselineUs: bAttn.us, variantUs: vAttn.us },
      matMulV3: { calls: bMm3.calls, baselineUs: bMm3.us, variantUs: vMm3.us },
    },
    baseline: {
      totalDeviceUs: bTotal,
      collectivesUs: bComm,
      hcomAllToAllVUs: parseNonNegativeIntUsCell(a2a[1]!),
      hcomAllReduceUs: parseNonNegativeIntUsCell(ar[1]!),
      allreduceAicpuKernelUs: parseNonNegativeIntUsCell(arCpu[1]!),
      hcomAllGatherUs: parseNonNegativeIntUsCell(ag[1]!),
      commonMoeUs: bMoe4,
      expertGmmUs: bGmm1 + bGmm2,
      groupedMatmulSwigluQuantUs: bGmm1,
      groupedMatmulUs: bGmm2,
      sharedRoutingUs: bInitR + bUnp,
      moeInitRoutingV3Us: bInitR,
      moeTokenUnpermuteUs: bUnp,
      moeGatingTopKUs: parseNonNegativeIntUsCell(topk[1]!),
      otherDeviceUs: bTotal - bComm - bMoe4,
    },
    variant: {
      totalDeviceUs: vTotal,
      collectivesUs: vComm,
      hcomAllToAllVUs: parseNonNegativeIntUsCell(a2a[2]!),
      hcomAllReduceUs: parseNonNegativeIntUsCell(ar[2]!),
      allreduceAicpuKernelUs: parseNonNegativeIntUsCell(arCpu[2]!),
      hcomAllGatherUs: parseNonNegativeIntUsCell(ag[2]!),
      commonMoeUs: vMoe4,
      expertGmmUs: vGmm1 + vGmm2,
      groupedMatmulSwigluQuantUs: vGmm1,
      groupedMatmulUs: vGmm2,
      sharedRoutingUs: vInitR + vUnp,
      moeInitRoutingV3Us: vInitR,
      moeTokenUnpermuteUs: vUnp,
      moeGatingTopKUs: topkVariant,
      otherDeviceUs: vTotal - vComm - vMoe4,
    },
    unloggedProbeTtftS: {
      baseline: parseSecondsCell(ttft[1]!),
      variant: parseSecondsCell(ttft[2]!),
    },
    sourceCaveats: parseSectionBullets(markdown, "### Caveats"),
  };
}

export function parseIssue25514(markdown: string) {
  const text = markdown.replaceAll("\r", "");
  const totalMatch = text.match(/total\s+([\d,]+)\s+us/);
  const mtpMatch = text.match(/"num_speculative_tokens":\s*(\d+)/);
  const batchMatch = text.match(/--max-num-batched-tokens\s+(\d+)/);
  const wlMatch = text.match(/([\d,]+)\s+input\s*\/\s*(\d+)\s+output tokens/);
  const gdn = tableCells(text, "**GDN family total**");
  const chunk = tableCells(text, "`ChunkGatedDeltaRuleFwd`");
  const fia = tableCells(text, "`FusedInferAttentionScore`");
  const cumsum = tableCells(text, "`Cumsum` (partly GDN)");
  if (!totalMatch || !mtpMatch || !batchMatch || !wlMatch) throw Error("无法解析 #25514 核心元数据");
  return {
    inputTokens: parseNonNegativeIntUsCell(wlMatch[1]!),
    outputTokens: parseNonNegativeIntUsCell(wlMatch[2]!),
    mtpTokens: parseNonNegativeIntUsCell(mtpMatch[1]!),
    maxNumBatchedTokens: parseNonNegativeIntUsCell(batchMatch[1]!),
    totalDeviceUs: parseNonNegativeIntUsCell(totalMatch[1]!),
    gdnFamilyUs: parseNonNegativeIntUsCell(gdn[2]!),
    chunkGdnUs: parseNonNegativeIntUsCell(chunk[2]!),
    chunkGdnAicMac: Number.parseFloat(chunk[4]!.replaceAll("*", "")),
    chunkGdnAivScalar: Number.parseFloat(chunk[6]!.replaceAll("*", "")),
    fusedInferAttentionScoreCalls: parseNonNegativeIntUsCell(fia[2]!),
    cumsumCalls: parseNonNegativeIntUsCell(cumsum[1]!),
    cumsumUs: parseNonNegativeIntUsCell(cumsum[2]!),
  };
}

export interface WindowSemanticTotals {
  steps: number;
  totalUs: number;
  collectivesUs: number;
  expertGmmUs: number;
  routingFullUs: number;
  otherUs: number;
}

export const emptyWindow = (): WindowSemanticTotals => ({
  steps: 0,
  totalUs: 0,
  collectivesUs: 0,
  expertGmmUs: 0,
  routingFullUs: 0,
  otherUs: 0,
});

export function addBillToWindow(win: WindowSemanticTotals, bill: Pick<StepBill, "charges">) {
  win.steps++;
  for (const c of bill.charges) {
    win.totalUs += c.us;
    if (COLLECTIVE_OPS.has(c.semanticOp)) win.collectivesUs += c.us;
    else if (EXPERT_GMM_OPS.has(c.semanticOp)) win.expertGmmUs += c.us;
    else if (FULL_ROUTING_OPS.has(c.semanticOp)) win.routingFullUs += c.us;
    else win.otherUs += c.us;
  }
}

function simulateArm(enableEp: boolean, maxNumBatchedTokens: number) {
  const env = a3EpDirection25516.environment;
  const wl = a3EpDirection25516.workload;
  const plan = evaluateDeployPlan({
    model: resolveCalibrationModelInput(env.model),
    cardId: "a3-die64g",
    version: resolveHistoricalReplayVersion(HISTORICAL_MEASURED_VERSION),
    weightPrecision: "w8a8_dynamic",
    tpSize: env.tp,
    dpSize: env.dp,
    enableEp,
    enableEplb: false,
    maxModelLen: 65536,
    maxNumSeqs: 32,
    maxNumBatchedTokens,
    cudagraphMode: "FULL_DECODE_ONLY",
    gpuMemoryUtilization: 0.9,
    kvCacheDtype: "auto",
  });
  if (plan.placement.cards !== env.physicalCards) {
    throw Error(`物理卡数不匹配: 期望 ${env.physicalCards}, 实际 ${plan.placement.cards}`);
  }
  const prefill = emptyWindow();
  const decode = emptyWindow();
  const fullRequest = emptyWindow();
  const sim = simulate(
    limitsFromPlan(plan),
    [{ arrivalMs: 0, input: wl.inputTokens, output: wl.outputTokens }],
    operatorClock(plan),
    {
      clientConcurrency: 1,
      onCriticalCost(cost, batch) {
        addBillToWindow(fullRequest, cost);
        if (batch.chunks.length > 0 && batch.contexts.length === 0) addBillToWindow(prefill, cost);
        else if (batch.chunks.length === 0) addBillToWindow(decode, cost);
      },
    },
  );
  return {
    enableEp,
    cards: plan.placement.cards,
    ttftMs: sim.ttftMs.p50,
    elapsedMs: sim.elapsedMs,
    windows: { prefill, decode, fullRequest },
  };
}

export function evaluateEpDirection25516(budgets: readonly number[] = PREDECLARED_BATCH_BUDGETS) {
  if (!verifyDirectionalClosure(a3EpDirection25516)) {
    throw Error("#25516 方向证据微秒账单未闭合");
  }
  if (!Array.isArray(budgets)) {
    throw Error("方向性评估 budgets 必须为数组");
  }
  const snapshot = Object.freeze(Array.from(budgets));
  if (snapshot.length === 0) {
    throw Error("方向性评估 budgets 不能为空");
  }
  const seen = new Set<number>();
  for (const b of snapshot) {
    if (!Number.isSafeInteger(b) || b <= 0) {
      throw Error(`方向性评估 budget 必须为正安全整数: ${String(b)}`);
    }
    if (seen.has(b)) {
      throw Error(`方向性评估 budgets 不允许重复值: ${b}`);
    }
    seen.add(b);
  }
  const isOfficialPredeclaredSet =
    snapshot.length === PREDECLARED_BATCH_BUDGETS.length &&
    PREDECLARED_BATCH_BUDGETS.every((b) => seen.has(b));
  const runs = snapshot.map((maxNumBatchedTokens) => {
    const epOff = simulateArm(false, maxNumBatchedTokens);
    const epOn = simulateArm(true, maxNumBatchedTokens);
    const fullDelta = {
      collectivesUs: epOn.windows.fullRequest.collectivesUs - epOff.windows.fullRequest.collectivesUs,
      expertGmmUs: epOn.windows.fullRequest.expertGmmUs - epOff.windows.fullRequest.expertGmmUs,
      routingFullUs: epOn.windows.fullRequest.routingFullUs - epOff.windows.fullRequest.routingFullUs,
      totalUs: epOn.windows.fullRequest.totalUs - epOff.windows.fullRequest.totalUs,
      ttftMs: epOn.ttftMs - epOff.ttftMs,
      elapsedMs: epOn.elapsedMs - epOff.elapsedMs,
    };
    const fullRequestElapsedDirection =
      fullDelta.elapsedMs > 0
        ? ("slower_ep_on" as const)
        : fullDelta.elapsedMs < 0
          ? ("faster_ep_on" as const)
          : ("tie" as const);
    return {
      maxNumBatchedTokens,
      epOff,
      epOn,
      fullDelta,
      verdicts: {
        collectives: fullDelta.collectivesUs > 0 ? ("agree" as const) : ("disagree" as const),
        expertGmm: fullDelta.expertGmmUs < 0 ? ("agree" as const) : ("disagree" as const),
        deviceTimeDirection: fullDelta.totalUs > 0 ? ("agree" as const) : ("disagree" as const),
        routingFullDeltaUs: fullDelta.routingFullUs,
        conditionalTtft: fullDelta.ttftMs > 0 ? ("agree" as const) : ("disagree" as const),
        fullRequestElapsedDirection,
        fullRequestElapsedVerified: false as const,
        absoluteEndToEnd: "unverified" as const,
        speculativeConfig: "unknown" as const,
      },
      percentageErrorAgainstFullProfile: null,
    };
  });
  const exploratoryRunAgreement = {
    collectivesAgree: runs.every((r) => r.verdicts.collectives === "agree"),
    expertGmmAgree: runs.every((r) => r.verdicts.expertGmm === "agree"),
    deviceTimeAgree: runs.every((r) => r.verdicts.deviceTimeDirection === "agree"),
    conditionalTtftAgree: runs.every((r) => r.verdicts.conditionalTtft === "agree"),
  };
  return {
    kind: "directional-device-evaluation" as const,
    evaluationScope: isOfficialPredeclaredSet
      ? ("official-predeclared-4-budget" as const)
      : ("exploratory-custom-budgets" as const),
    accuracyEligible: false as const,
    profile: a3EpDirection25516,
    diagnosticPin25514: a3DiagnosticIssue25514,
    budgets: snapshot,
    runs,
    summary: {
      isOfficialPredeclaredSet,
      allBudgetsCollectivesAgree: isOfficialPredeclaredSet && exploratoryRunAgreement.collectivesAgree,
      allBudgetsExpertGmmAgree: isOfficialPredeclaredSet && exploratoryRunAgreement.expertGmmAgree,
      allBudgetsDeviceTimeAgree: isOfficialPredeclaredSet && exploratoryRunAgreement.deviceTimeAgree,
      allBudgetsConditionalTtftAgree:
        isOfficialPredeclaredSet && exploratoryRunAgreement.conditionalTtftAgree,
      fullRequestElapsedVerified: false as const,
      exploratoryRunAgreement,
      absoluteEndToEnd: "unverified" as const,
      speculativeConfig: "unknown" as const,
      generatesSpeedupRecommendation: false as const,
    },
  };
}
