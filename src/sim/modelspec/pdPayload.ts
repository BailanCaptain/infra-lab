import { kvBytesPerTokenLayer, linearStateBytesPerSeqLayer } from "./analyze";
import type { DeployPlanReport } from "./deployCalculator";
import { blocksAtLength } from "./kvAdmission";
import type { PdDeployPlanReport } from "./pdDeployCalculator";
import { plePageBytes, qsaRing } from "./qwenFlashNext";

/** Minimal plan shape needed to lay out one logical KV copy (lets the evaluator
 * reuse this before a full report exists, e.g. for the EPD vision ledger). */
export interface GlobalKvLayoutSource {
  spec: DeployPlanReport["spec"];
  card: Pick<DeployPlanReport["card"], "family">;
  inputSummary: Pick<DeployPlanReport["inputSummary"], "kvCacheDtype">;
}

/** One logical copy of every state, with no TP replication, scheduler slack
 * or speculative pages. This is a shape calculation, not an RDMA trace.
 * Sliding-window layers (V4 / V4.1 local windows, Hy4-flash 512-SWA MLA) only
 * carry their bounded window, mirroring vLLM V1 SlidingWindowSpec groups. */
export function globalKvLayout(plan: GlobalKvLayoutSource, elem: number) {
  const { spec } = plan;
  const a5 = plan.card.family === "A5";
  const primary = spec.layers.find((l) => l.attention.kind !== "linear_kda")?.attention;
  let kvBytesPerTokenGlobal = 0,
    fixedLinearStateBytesGlobal = 0,
    fixedAuxiliaryBytes = 0;
  const windows = new Map<number, number>();
  for (const layer of spec.layers) {
    const a = layer.attention;
    fixedAuxiliaryBytes += plePageBytes(layer, spec.hidden, 0);
    if (a.kind === "linear_kda") {
      fixedLinearStateBytesGlobal += linearStateBytesPerSeqLayer(a).singleBlockBytes;
    } else if (a.isKvSource !== undefined) {
      // vllm-ascend models/deepseek_v41/cache_config.py L42–60: all 40 backbone
      // layers keep an AscendSlidingWindowMLASpec window (BF16 on A2/A3, MXFP8 on A5).
      const width = a.kvHeadDim ?? a.kvLoraRank ?? 512;
      const swaRow = a5 ? width + Math.floor(width / 32) * 2 : width * 2;
      const size = a.slidingWindow ?? 128;
      windows.set(size, (windows.get(size) ?? 0) + swaRow);
      if (!a.isKvSource) continue;
      const index = a.indexHeadDim ?? 128;
      const main = a5 ? Math.floor(width / 2) + Math.floor(width / 16) * 2 : width * 2;
      const idx = a5 ? Math.floor(index / 2) + Math.floor(index / 32) : index + 2;
      kvBytesPerTokenGlobal += (main + idx) / (a.kvCompressRatio ?? 1);
    } else if (a.v4) {
      const size = a.slidingWindow ?? 128;
      const main = a5 && elem === 1 ? 608 : 1024;
      windows.set(size, (windows.get(size) ?? 0) + main);
      const ratio = a.v4.ratio;
      if (ratio) kvBytesPerTokenGlobal += (main + (ratio === 4 ? (a5 ? 132 : 130) : 0)) / ratio;
    } else if (a.slidingWindow !== undefined && a.slidingWindow > 0) {
      const size = a.slidingWindow;
      const bytes = kvBytesPerTokenLayer(a, elem, undefined, plan.inputSummary.kvCacheDtype);
      windows.set(size, (windows.get(size) ?? 0) + bytes);
    } else {
      kvBytesPerTokenGlobal += kvBytesPerTokenLayer(
        a,
        a.qsa ? 2 : elem,
        undefined,
        plan.inputSummary.kvCacheDtype,
      );
      if (a.qsa) fixedAuxiliaryBytes += qsaRing(a.qsa, 0).bytes;
    }
  }
  const plain = spec.layers.every(
    ({ attention: a }) =>
      (a.kind === "gqa" || a.kind === "mha" || a.kind === "mqa") &&
      !a.msa &&
      !a.qsa &&
      !a.slidingWindow &&
      !a.v4 &&
      a.isKvSource === undefined &&
      a.numKvHeads === primary?.numKvHeads,
  );
  return {
    kvBytesPerTokenGlobal,
    fixedLinearStateBytesGlobal,
    fixedAuxiliaryBytes,
    windows: [...windows].map(([size, bytesPerToken]) => ({ size, bytesPerToken })),
    plain,
    numKvHeads: primary?.numKvHeads ?? 1,
    numAttentionHeads: primary?.numHeads ?? spec.numAttentionHeads ?? 1,
  };
}

export type GlobalKvLayout = ReturnType<typeof globalKvLayout>;
export function logicalPayload(layout: GlobalKvLayout, tokens: number) {
  return Math.ceil(
    layout.kvBytesPerTokenGlobal * tokens +
      layout.fixedLinearStateBytesGlobal +
      layout.fixedAuxiliaryBytes +
      layout.windows.reduce((sum, w) => sum + Math.min(tokens, w.size) * w.bytesPerToken, 0),
  );
}

/** On the plain V1 GQA path, full page lengths are transferred, including
 * the partially filled last page. P and D occupy separate boards. The critical
 * rank carries its own shard, not the sum of all parallel reads.
 * See mooncake_connector.py@4fdaeb39 L1016–1037. Mixed cache ABIs, prefix hits,
 * compression, push, and offload need their own segment metadata. */
export function handoffPayload(pd: PdDeployPlanReport, tokens: number) {
  if (!Number.isSafeInteger(tokens) || tokens < 1) throw Error("无效的跨池输入长度");
  const layout = pd.kvHandoffAccounting.layout;
  const p = pd.prefillPlan.inputSummary,
    d = pd.decodePlan.inputSummary;
  const uniqueBytes = logicalPayload(layout, tokens);
  const coldPull =
    layout.plain &&
    pd.connector === "MooncakeConnectorV1" &&
    pd.crossPoolChecks.verdict !== "blocked" &&
    tokens <= Math.min(p.maxModelLen, d.maxModelLen) &&
    p.tpSize === d.tpSize &&
    layout.numKvHeads % d.tpSize === 0 &&
    [p, d].every(
      (x) =>
        x.ppSize === 1 && x.dcpSize === 1 && x.pcpSize === 1 && !x.numSpecTokens && x.kvCacheDtype === "auto",
    );
  if (!coldPull)
    return {
      basis: "logical" as const,
      uniqueBytes,
      perRankBytes: null,
      aggregateBytes: null,
      blocks: null,
      loadBytes: uniqueBytes,
    };
  const blocks = Math.ceil(tokens / p.effectiveBlockSize);
  const aggregateBytes = blocks * p.effectiveBlockSize * layout.kvBytesPerTokenGlobal;
  return {
    basis: "cold-pages" as const,
    uniqueBytes,
    blocks,
    perRankBytes: aggregateBytes / d.tpSize,
    aggregateBytes,
    loadBytes: aggregateBytes,
  };
}

/** MooncakeConnectorV1 at 4fdaeb39 and d9945916:
 * _state_prefill_token_count leaves the last prompt token to D for compressed
 * caches or a state group. For plain attention D replays one token. */
export function pullBoundary(pd: PdDeployPlanReport, input: number) {
  if (pd.connector !== "MooncakeConnectorV1") throw Error("仅适用于 Mooncake V1 拉取");
  if (!Number.isSafeInteger(input) || input < 1) throw Error("无效的交接长度");
  const state = pd.prefillPlan.spec.layers.some(
    (l) => l.attention.kind === "linear_kda" || l.attention.v4 || l.attention.v41,
  );
  const truncated = state && input > 1;
  const prefillTokens = input - Number(truncated);
  return { truncated, prefillTokens, decodePrefix: input - 1, payload: handoffPayload(pd, prefillTokens) };
}

/** The proxy submits the original prompt with max_tokens=1 to P before
 * any connector-specific scheduling truncation. Only D needs the full
 * output budget. Never reject a long completion on P alone. */
export function pdRequestShape(pd: PdDeployPlanReport, input: number, output: number) {
  if (!Number.isSafeInteger(output) || output < 1) throw Error("无效的生成长度");
  const isPull = pd.connector === "MooncakeConnectorV1";
  const { prefillTokens, payload } = isPull
    ? pullBoundary(pd, input)
    : { prefillTokens: input, payload: handoffPayload(pd, input) };
  const prefillLength = input + 1;
  const decodeLength = input + output;
  return {
    prefillTokens,
    payload,
    prefillLength,
    decodeLength,
    firstOnDecode: isPull,
    prefillFits: prefillLength <= pd.prefillPlan.inputSummary.maxModelLen,
    decodeFits: decodeLength <= pd.decodePlan.inputSummary.maxModelLen,
  };
}

/** Holding blocks on P is distinct from sending bytes. If only a token sum
 * is supplied assume a compact sequence split on the busiest DP lane. An
 * actual list preserves rounding and fixed state for EACH request. */
export function heldPrefill(plan: DeployPlanReport, inflight: number | readonly number[]) {
  const max = plan.inputSummary.maxModelLen;
  const requests = typeof inflight === "number" ? null : inflight;
  if (
    requests
      ? requests.some((n) => !Number.isSafeInteger(n) || n < 1 || n > max)
      : !Number.isSafeInteger(inflight) || (inflight as number) < 0
  )
    throw Error("无效的在途请求长度");
  const total = typeof inflight === "number" ? inflight : 0;
  const full = Math.floor(total / max),
    tail = total % max;
  const stages = plan.fourQuestions.q2Capacity.ppStageSlices ?? [];
  if (!stages.length) throw Error("缺少 Prefill 流水段布局");
  const rows = stages.map((s) => {
    const blocks = (tokens: number) => (tokens > 0 ? blocksAtLength(s.layout, tokens) : 0);
    const pages = requests
      ? requests.reduce((sum, n) => sum + blocks(n), 0)
      : full * blocks(max) + blocks(tail);
    const held = pages * s.kvBytesPerBlock;
    const usable =
      s.kvBytesPerBlock > 0
        ? (Math.floor((s.kvPoolPointBytes - s.fixedLinearStateBytes) / s.kvBytesPerBlock) - 1) *
          s.kvBytesPerBlock
        : s.kvPoolPointBytes - s.fixedLinearStateBytes;
    return { stage: s.stageIndex, held, margin: usable - held };
  });
  return rows.reduce((a, b) => (a.margin <= b.margin ? a : b));
}
