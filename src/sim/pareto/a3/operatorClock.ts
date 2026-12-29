import { indexerBytesPerTokenLayer, mlaSlotBytes } from "../../modelspec/analyze";
import { kvDtypeBytes } from "../../modelspec/precisions";
import { getPerRankKvHeadLayout } from "../../modelspec/rankProjections";
import {
  type Execution,
  isDefaultExecution,
  type Stack,
  snapshotExecution,
  unsupportedClock,
  unsupportedExecution,
} from "./clockSupport";
import {
  type Basis,
  type BasisTimes,
  bases,
  type CommDomain,
  type CommPrimitive,
  assertBillConservation as checkBillConservation,
  emptyTimes,
  type OpPhase,
  type SemanticOp,
  type Stage,
  stages,
} from "./costBasis";
import { batchRows, type Clock, resolveUniformDecode } from "./events";
import { dispatchGraph, type GraphDispatch } from "./graphDispatch";
import {
  convProxy,
  hcProxy,
  type Kernel,
  kdaProxy,
  kernelSources,
  lookupKernel,
  mc2Proxy,
  type ProxyHit,
  sparseProxy,
} from "./kernels";
import { type LinearPrice, priceLayers, pricingAssumptions } from "./layerPricing";
import profile from "./profile.json";
import { linearFallbackUs, roof } from "./roofline";

export { type SemanticOp, type Stage, semanticOps, stages } from "./costBasis";
export {
  type ExpertActivationPrecision,
  type ExpertExecution,
  type ExpertFusionPath,
  type ExpertKernelTimingBasis,
  type ExpertRuntimeTimingEvidence,
  type ExpertWeightPrecision,
  pricingAssumptions,
  resolveExpertExecution,
  resolveExpertRuntimeTimingEvidence,
  UNBOUND_STATIC_W8A8_MOE_ASSUMPTION,
} from "./layerPricing";

export interface AllToAllTransferBytes {
  readonly sendBytes: number;
  readonly receiveBytes: number;
  /** Full-duplex per-rank link bottleneck max(sendBytes, receiveBytes) used to query symmetric HCCL AllToAllV curves. */
  readonly effectiveBytes: number;
}
export interface AllToAllVolume {
  readonly localShard: number;
  readonly localFanout: number;
  readonly routedRows: number;
  readonly scale?: AllToAllTransferBytes;
  readonly dispatch: AllToAllTransferBytes;
  readonly combine: AllToAllTransferBytes;
}
export function allToAllTransferVolume(
  localShard: number,
  routedRows: number,
  routedHidden: number,
  topK: number,
  quant: boolean,
): AllToAllVolume {
  const localFanout = localShard * topK;
  const elemBytes = quant ? 1 : 2;
  const pair = (sendBytes: number, receiveBytes: number): AllToAllTransferBytes =>
    Object.freeze({ sendBytes, receiveBytes, effectiveBytes: Math.max(sendBytes, receiveBytes) });
  return Object.freeze({
    localShard,
    localFanout,
    routedRows,
    ...(quant ? { scale: pair(4 * localFanout, 4 * routedRows) } : {}),
    dispatch: pair(localFanout * routedHidden * elemBytes, routedRows * routedHidden * elemBytes),
    combine: pair(routedRows * routedHidden * 2, localFanout * routedHidden * 2),
  });
}

function resolveAllToAllRows(
  tp: number,
  self: number,
  active: number,
  total: number,
  peak: number,
  lanes?: readonly number[],
): number {
  if (lanes !== undefined) {
    return lanes.reduce((sum, m) => sum + Math.max(tp, m), 0);
  }
  if (tp <= 1) return total;
  if (active === 1) return Math.max(tp, self);
  if (active === 2) return Math.max(tp, self) + Math.max(tp, total - self);
  const known = peak > self ? Math.max(tp, self) + Math.max(tp, peak) : Math.max(tp, self);
  const k = peak > self ? active - 2 : active - 1;
  const remSum = peak > self ? total - self - peak : total - self;
  if (k === 0) return known;
  const q = Math.floor(remSum / k),
    rem = remSum - q * k;
  const minRem = rem * Math.max(tp, q + 1) + (k - rem) * Math.max(tp, q);
  let maxRem: number;
  if (peak === 1) {
    maxRem = k * Math.max(tp, 1);
  } else {
    const extra = remSum - k,
      cap = peak - 1;
    const hi = Math.floor(extra / cap);
    const mid = hi < k ? 1 + (extra - hi * cap) : 0;
    const lo = hi < k ? k - hi - 1 : 0;
    maxRem = hi * Math.max(tp, peak) + (hi < k ? Math.max(tp, mid) : 0) + lo * Math.max(tp, 1);
  }
  if (minRem !== maxRem) {
    throw Error("普通 EP AllToAll 在多活跃 DP 不均分时需提供 activeLaneRows");
  }
  return known + minRem;
}
export interface Charge {
  stage: Stage;
  semanticOp: SemanticOp;
  operator: string;
  count: number;
  rows: number;
  weightBytes?: number;
  dims: readonly number[];
  us: number;
  basis: Basis;
  version?: string;
  proxyReason?: string;
  axis?: readonly [number, number];
  layers?: readonly number[];
  payloadBytes?: number;
  commDomain?: CommDomain;
  participantRanks?: number;
  commPrimitive?: CommPrimitive;
  opPhase?: OpPhase;
  flopsPerCall?: number;
  hbmBytesPerCall?: number;
}
export interface StepBill {
  graph?: GraphDispatch;
  assumptions: readonly string[];
  ms: number;
  stageUs: Record<Stage, number>;
  basisUs: BasisTimes;
  charges: Charge[];
}
export { unsupportedClock } from "./clockSupport";

const ops = profile.operators;
const bf = ops.MatMulV2;
const valid = (v: number) => Number.isSafeInteger(v) && v >= 1;

const nativeClocks = new WeakSet<object>();
const clockExecutions = new WeakMap<object, Execution>();

export function isNativeClock(fn: unknown): boolean {
  return typeof fn === "function" && nativeClocks.has(fn);
}

export function clockExecution(fn: unknown): Execution | undefined {
  return typeof fn === "function" ? clockExecutions.get(fn) : undefined;
}

export function assertBillConservation(bill: StepBill) {
  checkBillConservation(bill, { requireStage: true });
}

function checkInternalLedger(bill: StepBill) {
  const stepUs = bill.ms * 1000;
  const { charges, stageUs, basisUs } = bill;
  if (!Number.isFinite(stepUs) || stepUs <= 0 || charges.length === 0) throw Error("算子账单耗时不守恒");
  const stageSum: Record<Stage, number> = {
    projection: 0,
    attention: 0,
    index: 0,
    state: 0,
    ffn: 0,
    experts: 0,
    norm: 0,
    communication: 0,
    head: 0,
  };
  const basisSum = emptyTimes();
  let chargesUs = 0;
  for (let i = 0; i < charges.length; i++) {
    const c = charges[i]!;
    if (!Number.isFinite(c.us) || c.us <= 0 || !c.operator || !c.semanticOp) {
      throw Error("算子账单耗时不守恒");
    }
    chargesUs += c.us;
    stageSum[c.stage] += c.us;
    basisSum[c.basis] += c.us;
  }
  const tol = 1e-6 * Math.max(1, stepUs);
  if (!(Math.abs(chargesUs - stepUs) <= tol)) throw Error("算子账单耗时不守恒");
  for (const k of stages) {
    if (!Number.isFinite(stageUs[k]) || stageUs[k] < 0 || !(Math.abs(stageSum[k] - stageUs[k]) <= tol)) {
      throw Error("算子账单耗时不守恒");
    }
  }
  for (const k of bases) {
    if (!Number.isFinite(basisUs[k]) || basisUs[k] < 0 || !(Math.abs(basisSum[k] - basisUs[k]) <= tol)) {
      throw Error("算子账单耗时不守恒");
    }
  }
}

/** Sum of causal query-key pairs, with an absolute prefix and optional
 * sliding/sparse cap. The full ramp must be counted before saturation. */
export function causalPairs(prefix: number, n: number, limit = Infinity) {
  const ramp = Math.min(n, Math.max(0, limit - prefix));
  return ramp * (prefix + (ramp + 1) / 2) + (n === ramp ? 0 : (n - ramp) * limit);
}

function empty(assumptions: readonly string[]): StepBill {
  return {
    assumptions,
    ms: 0,
    stageUs: {
      projection: 0,
      attention: 0,
      index: 0,
      state: 0,
      ffn: 0,
      experts: 0,
      norm: 0,
      communication: 0,
      head: 0,
    },
    basisUs: emptyTimes(),
    charges: [],
  };
}

/** Text-only, autoregressive, one-host prior. Kernel timings are not
 * end-to-end measurements. The ledger uses a serialized per-rank path
 * to expose the contributions and gaps instead of claiming a time bound. */
export function operatorClock(
  stack: Stack,
  mode: Execution = {},
  // Optional research control for weight traffic only. Routed rows
  // and transport volumes are independent of this assumption.
  touchedPerRank?: (experts: number, topK: number, rows: number, ep: number) => number,
  // A research control for small dynamic INT8 layers only. Keep out of deployment defaults.
  smallInt8Proxy?: (k: number, n: number, rows: number) => ProxyHit | undefined,
): Clock<StepBill> {
  const clockReason = unsupportedClock(stack);
  if (clockReason) throw Error(clockReason);
  const exec = snapshotExecution(mode);
  const execReason = unsupportedExecution(stack, exec);
  if (execReason) throw Error(execReason);
  const { useProxies = true, flashComm1, fusedMc2, graphPadding = false } = exec;
  const checkedSmallInt8Proxy = smallInt8Proxy
    ? (k: number, n: number, rows: number): ProxyHit | undefined => {
        const rawHit = smallInt8Proxy(k, n, rows);
        if (rawHit === undefined) return undefined;
        if (typeof rawHit !== "object" || rawHit === null) throw Error("无效代理算子耗时");
        const { us, source, lower, upper, reason } = rawHit;
        if (
          typeof us !== "number" ||
          !Number.isFinite(us) ||
          us <= 0 ||
          typeof lower !== "number" ||
          !Number.isFinite(lower) ||
          lower < 0 ||
          typeof upper !== "number" ||
          !Number.isFinite(upper) ||
          upper < lower ||
          typeof source !== "number" ||
          !Number.isSafeInteger(source) ||
          source < 0 ||
          source >= kernelSources.length ||
          typeof reason !== "string"
        ) {
          throw Error("无效代理算子耗时");
        }
        return { us, source, lower, upper, reason };
      }
    : undefined;
  const { inputSummary: x, spec } = stack;
  const { tpSize: tp, dpSize: dp } = x;
  const h = spec.hidden,
    world = tp * dp;
  const ep = x.enableEp ? world : 1;
  const kvBytes = kvDtypeBytes(
    x.kvCacheDtype,
    spec.layers.some((l) => l.attention.kvLoraRank !== undefined),
  );
  const layers = priceLayers(stack);
  const hasMoE = layers.some((g) => g.layer.mlp.kind === "moe");
  const assumptions = Object.freeze([...pricingAssumptions(stack)]);
  // Projection, FFN and communication do not change as a fixed decode
  // batch advances by one position. Avoid rebuilding their ledgers per step.
  const cache = new Map<string, StepBill>();

  // Fixed-length closed-loop jobs often repeat the same 1,024 steps
  // for many waves. Reuse only identical, validated lane shapes. Bound
  // both ledgers and key storage for long, heterogeneous traces.
  const shapes = new Map<string, StepBill>();
  let cacheBudget = 3_000_000;
  function ledger(base?: StepBill) {
    let currentLayers: readonly number[] | undefined;
    let currentPhase: OpPhase | undefined;
    const bill = base
      ? {
          ...base,
          stageUs: { ...base.stageUs },
          basisUs: { ...base.basisUs },
          charges: base.charges.slice(),
        }
      : empty(assumptions);
    function setLayers(indices: readonly number[] | undefined) {
      currentLayers = indices && indices.length > 0 ? Object.freeze([...indices]) : undefined;
    }
    function setPhase(phase: OpPhase | undefined) {
      currentPhase = phase;
    }
    interface CommChargeMeta {
      readonly payloadBytes: number;
      readonly commDomain: CommDomain;
      readonly participantRanks: number;
      readonly commPrimitive: CommPrimitive;
      readonly opPhase?: OpPhase;
    }
    interface WorkChargeMeta {
      readonly flopsPerCall: number;
      readonly hbmBytesPerCall: number;
    }
    function add(
      stage: Stage,
      semanticOp: SemanticOp,
      operator: string,
      rows: number,
      dims: readonly number[],
      count: number,
      fallback: number,
      kernel?: Kernel,
      proxy?: () => ProxyHit | undefined,
      note?: string,
      weightBytes?: number,
      commMeta?: CommChargeMeta,
      workMeta?: WorkChargeMeta,
    ) {
      const direct = kernel ? lookupKernel(kernel, dims, rows) : undefined;
      const derived = !direct && useProxies ? proxy?.() : undefined;
      const hit = direct ?? derived;
      const us = count * (hit?.us ?? fallback);
      if (!Number.isFinite(us) || us <= 0) throw Error(`无效算子耗时 ${operator}`);
      const basis = derived
        ? "proxy"
        : hit
          ? hit.lower === hit.upper
            ? "sample"
            : "interpolation"
          : "estimate";
      bill.stageUs[stage] += us;
      bill.basisUs[basis] += us;
      bill.ms += us / 1000;
      const source = hit ? kernelSources[hit.source]! : undefined;
      const effectivePhase = commMeta?.opPhase ?? currentPhase;
      bill.charges.push(
        Object.freeze({
          stage,
          semanticOp,
          ...(weightBytes !== undefined ? { weightBytes } : {}),
          // Neighbouring dimensions do not establish which matrix kernel will run.
          operator:
            derived && (kernel === "mm8" || operator === "local expert reorder")
              ? operator
              : (source?.operator ?? operator),
          count,
          rows,
          dims: Object.freeze([...dims]),
          us,
          basis,
          ...(derived ? { proxyReason: derived.reason } : note ? { proxyReason: note } : {}),
          ...(hit && source
            ? { version: source.version, axis: Object.freeze([hit.lower, hit.upper] as const) }
            : {}),
          ...(currentLayers !== undefined ? { layers: currentLayers } : {}),
          ...(commMeta !== undefined
            ? {
                payloadBytes: commMeta.payloadBytes,
                commDomain: commMeta.commDomain,
                participantRanks: commMeta.participantRanks,
                commPrimitive: commMeta.commPrimitive,
              }
            : {}),
          ...(effectivePhase !== undefined ? { opPhase: effectivePhase } : {}),
          ...(workMeta !== undefined
            ? { flopsPerCall: workMeta.flopsPerCall, hbmBytesPerCall: workMeta.hbmBytesPerCall }
            : {}),
        }),
      );
    }
    return { bill, add, setLayers, setPhase };
  }

  function fixed(
    scheduledRows: number,
    executedRows: number,
    groupRows: number,
    logits: number,
    scheduledPeak: number,
    mc2: boolean,
    expertRows: number,
  ) {
    const key = [scheduledRows, executedRows, groupRows, logits, scheduledPeak, mc2 ? 1 : 0, expertRows].join(
      "/",
    );
    const saved = cache.get(key);
    if (saved) return saved;
    const { bill, add, setLayers, setPhase } = ledger();
    function linear(
      stage: Stage,
      semanticOp: SemanticOp,
      k: number,
      n: number,
      count: number,
      b: number,
      rows = executedRows,
      staticQuant = false,
    ) {
      const kernel = b === 2 ? "mm16" : b === 1 && x.weightNzMode !== 0 ? "mm8" : undefined;
      // A dynamic quantization is per merged matrix input, not once for
      // all projections in a layer. Keep floating-point branches untouched.
      if (b < 2) {
        const dynamic = !staticQuant;
        add(
          stage === "projection" ? "norm" : stage,
          "input_quant",
          dynamic ? "DynamicQuant" : "AscendQuant",
          rows,
          [k],
          count,
          roof(ops.DynamicQuant, 3 * rows * k),
          dynamic ? "DynamicQuant" : undefined,
          undefined,
          dynamic ? undefined : "静态 W8A8 借用量化带宽估算 BF16 读与 INT8 写，未单独采到融合量化。",
        );
      }
      add(
        stage,
        semanticOp,
        b === 0.5 ? "W4A8 Linear" : b === 1 ? "W8A8 Linear" : b === 4 ? "FP32 Linear" : "BF16 Linear",
        rows,
        [k, n],
        count,
        linearFallbackUs(rows, k, n, b),
        staticQuant ? undefined : kernel,
        staticQuant && kernel
          ? () => {
              const sample = lookupKernel(kernel, [k, n], rows);
              return sample
                ? { ...sample, reason: "同形状 INT8 矩阵乘，原表未区分静态量化和逐 token 缩放。" }
                : undefined;
            }
          : kernel === "mm8" && checkedSmallInt8Proxy
            ? () => checkedSmallInt8Proxy(k, n, rows)
            : undefined,
        staticQuant ? "静态 W8A8 以相同维度分解估算，不含融合调度收益。" : undefined,
        b,
      );
    }
    type Collective = "allReduce" | "alltoallv" | "allGather" | "reduceScatter";
    const collectiveOp: Record<Collective, SemanticOp> = {
      allReduce: "collective_all_reduce",
      alltoallv: "collective_all_to_all",
      allGather: "collective_all_gather",
      reduceScatter: "collective_reduce_scatter",
    };
    function transport(kind: Collective, ranks: number, size: number) {
      const endpoint = Math.min(2 ** 29, Math.max(128, size));
      const t = lookupKernel(kind, [ranks], endpoint);
      if (!t) throw Error(`缺少 HCCL 档位 ${kind} ${ranks}`);
      return t.us * Math.max(1, size / endpoint);
    }
    function collective(
      kind: Collective,
      ranks: number,
      size: number,
      count: number,
      domain: CommDomain,
      commPhase: OpPhase,
      payload?: string,
    ) {
      if (ranks <= 1) return;
      // msmodeling's comm_bench measures one input shard for AllGather,
      // one output shard for ReduceScatter and per-rank total for AllToAllV.
      const label = `hcom_${kind}_`;
      const semantic = collectiveOp[kind];
      const commMeta = {
        payloadBytes: size,
        commDomain: domain,
        participantRanks: ranks,
        commPrimitive: kind,
        opPhase: commPhase,
      } as const;
      if (!payload) {
        add(
          "communication",
          semantic,
          label,
          size,
          [ranks],
          count,
          transport(kind, ranks, size),
          kind,
          undefined,
          undefined,
          undefined,
          commMeta,
        );
        return;
      }
      // HCCL microbench rows are BF16. At equal bytes a different wire
      // type is a proxy, never exact. For the no-proxy ablation use only
      // an affine message model fitted to the two ends of this link.
      const lo = 128,
        hi = 2 ** 29;
      const entry = transport(kind, ranks, lo);
      const trend = entry + ((transport(kind, ranks, hi) - entry) * Math.max(0, size - lo)) / (hi - lo);
      add(
        "communication",
        semantic,
        label,
        size,
        [ranks],
        count,
        trend,
        undefined,
        () => {
          const hit = lookupKernel(kind, [ranks], size);
          return hit && { ...hit, reason: `${payload}，采用等字节 BF16 通信表。` };
        },
        `${payload}，按 BF16 通信两端点估计启动与传输耗时。`,
        undefined,
        commMeta,
      );
    }
    // In the Qwen3.5 SP path the same sharded hidden state survives
    // both sublayers. Attention and the TP-sharded shared branch gather
    // separately. Routed experts return already partitioned rows.
    const executedShards = Math.ceil(executedRows / tp);
    const executedLaneRows = flashComm1 ? executedShards : executedRows;
    const executedShardBytes = 2 * executedShards * h;
    const scheduledShards = Math.ceil(scheduledRows / tp);
    const scheduledLaneRows = flashComm1 ? scheduledShards : scheduledRows;
    function tpOut(count: number, commPhase: OpPhase) {
      if (flashComm1) collective("reduceScatter", tp, executedShardBytes, count, "tp", commPhase);
      else collective("allReduce", tp, 2 * executedRows * h, count, "tp", commPhase);
    }
    function route(
      r: number,
      k: number,
      e: number,
      slots: number,
      routed: number,
      count: number,
      fp32Router: boolean,
      quant: boolean,
      dispatch: typeof add,
    ) {
      // Only the MC2 input is masked to the cross-DP peak before top-k.
      // Ordinary AllToAll routes the current active DP lane's own TP shard.
      const mc2Local = Math.ceil(scheduledPeak / tp);
      const localShard = Math.max(1, scheduledShards);
      const topRows = ep === 1 ? expertRows : mc2 ? mc2Local : localShard;
      const memory = (bytes: number) => roof(ops.RmsNorm, bytes);
      const combine = (rows: number) =>
        add(
          "experts",
          "route_weighted_combine",
          "weighted combine",
          rows,
          [r, k],
          count,
          memory(2 * rows * r + rows * k * (2 * r + 6)),
          "combine",
        );
      add(
        "experts",
        "router_topk",
        "router top-k",
        topRows,
        [e, k],
        count,
        roof(ops.RmsNorm, topRows * (e * (fp32Router ? 4 : 2) + k * 6)),
        fp32Router ? undefined : "topK",
      );
      if (!x.enableEp || ep <= 1) {
        // No sequence parallelism. Experts sharded across TP*DP still
        // process the concatenated DP tokens. Only DP gathers the inputs.
        collective("allGather", dp, 2 * scheduledPeak * r, count, "dp", "moe_dispatch");
        collective(
          "allGather",
          dp,
          (fp32Router ? 4 : 2) * scheduledPeak * e,
          count,
          "dp",
          "moe_dispatch",
          fp32Router ? "FP32 路由得分" : undefined,
        );
        // TokenDispatcherWithAllGather keeps every destination on each TP
        // lane. InitRouting sorts and expands; for W8A8 the per-row scale
        // can be produced by the same kernel. Do not bill DynamicQuant twice.
        add(
          "experts",
          "route_init",
          "MoeInitRouting",
          topRows,
          [r, k],
          count,
          memory(2 * topRows * r + routed * ((quant ? 1 : 2) * r + 8 + (quant ? 4 : 0)) + 4 * slots),
        );
        combine(topRows);
        collective("reduceScatter", dp, 2 * scheduledPeak * r, count, "dp", "moe_combine");
        collective("allReduce", tp, 2 * scheduledRows * r, count, "tp", "ffn_out");
        return;
      }
      if (mc2) {
        const fanout = mc2Local * k;
        const send = fanout * r * (quant ? 1 : 2),
          receive = fanout * r * 2;
        for (const dir of ["dispatch", "combine"] as const) {
          const bytes = dir === "dispatch" ? send : receive;
          const message = transport("alltoallv", ep, bytes);
          const primitive = dir === "dispatch" ? "mc2_dispatch" : "mc2_combine";
          const phase: OpPhase = dir === "dispatch" ? "moe_dispatch" : "moe_combine";
          // The surrogate includes the transport. Never double-bill it
          // as a second HCCL collective.
          dispatch(
            "communication",
            primitive,
            `MC2 ${dir}`,
            mc2Local,
            [ep, r, k],
            count,
            message,
            undefined,
            quant
              ? () =>
                  mc2Proxy(
                    dir,
                    ep,
                    message,
                    transport("alltoallv", ep, 8 * 6144 * (dir === "dispatch" ? 1 : 2)),
                  )
              : undefined,
            undefined,
            undefined,
            {
              payloadBytes: bytes,
              commDomain: "ep",
              participantRanks: ep,
              commPrimitive: primitive,
              opPhase: phase,
            },
          );
        }
      } else {
        const xfer = allToAllTransferVolume(localShard, routed, r, k, quant);
        const { localFanout } = xfer;
        collective("allGather", ep, 4 * slots * ep, count, "ep", "moe_dispatch", "专家计数");
        add(
          "experts",
          "route_duplicate",
          "duplicate and permute",
          localShard,
          [r, k],
          count,
          memory(2 * localShard * r + localFanout * (2 * r + 8)),
          "duplicate",
        );
        if (quant && xfer.scale) {
          const s = xfer.scale;
          add(
            "experts",
            "route_quant",
            "DynamicQuant",
            localFanout,
            [r],
            count,
            roof(ops.DynamicQuant, 3 * localFanout * r),
            "DynamicQuant",
          );
          collective(
            "alltoallv",
            ep,
            s.effectiveBytes,
            count,
            "ep",
            "moe_dispatch",
            s.sendBytes === s.receiveBytes
              ? "量化缩放因子"
              : `量化缩放因子（发 ${s.sendBytes} B / 收 ${s.receiveBytes} B，按单 rank 收发瓶颈查表）`,
          );
        }
        const d = xfer.dispatch;
        collective(
          "alltoallv",
          ep,
          d.effectiveBytes,
          count,
          "ep",
          "moe_dispatch",
          quant
            ? d.sendBytes === d.receiveBytes
              ? "INT8 路由向量"
              : `INT8 路由向量（发 ${d.sendBytes} B / 收 ${d.receiveBytes} B，按单 rank 收发瓶颈查表）`
            : undefined,
        );
        if (slots > 1) {
          add(
            "experts",
            "route_local_reorder",
            "local expert reorder",
            routed,
            [r],
            count,
            memory(routed * r * (quant ? 2 : 4)),
            undefined,
            quant
              ? () => {
                  const hit = lookupKernel("permute8", [r], routed);
                  return (
                    hit && {
                      ...hit,
                      reason: "量化 InitRouting 缺少同算子测量，借用 INT8 行重排，未测缩放因子处理。",
                    }
                  );
                }
              : undefined,
          );
          add(
            "experts",
            "route_local_restore",
            "local expert restore",
            routed,
            [r],
            count,
            memory(routed * r * 4),
            "unpermute",
          );
        }
        collective("alltoallv", ep, xfer.combine.effectiveBytes, count, "ep", "moe_combine");
        combine(localShard);
      }
      if (!flashComm1)
        collective("allGather", tp, 2 * (mc2 ? mc2Local : localShard) * r, count, "tp", "ffn_out");
    }
    function dense(width: number, count: number, up: LinearPrice, down: LinearPrice) {
      linear("ffn", "ffn_up", h, 2 * width, count, up.bytes, executedRows, up.staticQuant);
      add(
        "ffn",
        "ffn_activation",
        "SwiGlu",
        executedRows,
        [2 * width],
        count,
        roof(ops.SwiGlu, 6 * executedRows * width),
        "SwiGlu",
      );
      linear("ffn", "ffn_down", width, h, count, down.bytes, executedRows, down.staticQuant);
    }
    for (const {
      layer: { mlp: f, attention: a, residualStreams },
      count,
      layerIndices,
      projections,
      expertBytes,
      expert,
      up,
      down,
    } of layers) {
      setLayers(layerIndices);
      if (residualStreams && residualStreams > 1) {
        // Two mHC pairs per GLM5Next block. Post may execute in the
        // following block but the final deferred post always materializes.
        const r = residualStreams,
          coeff = r * (r + 2);
        const traffic = executedRows * (2 * h * (r + 1) + 4 * r * (r + 1));
        add(
          "norm",
          "mhc_pre",
          "HcPre",
          executedRows,
          [r, h],
          count * 2,
          roof(bf, traffic + 4 * coeff * h * r, 2 * executedRows * r * h * coeff),
          undefined,
          () => hcProxy("hcPre", r, h, executedRows),
        );
        add(
          "norm",
          "mhc_post",
          "HcPost",
          executedRows,
          [r, h],
          count * 2,
          roof(bf, traffic + 2 * executedRows * r * h, 2 * executedRows * r * h * (r + 1)),
          undefined,
          () => hcProxy("hcPost", r, h, executedRows),
        );
      }
      add(
        "norm",
        "rms_norm",
        "RmsNorm",
        executedLaneRows,
        [h],
        2 * count,
        roof(ops.RmsNorm, 4 * executedLaneRows * h),
        "RmsNorm",
      );
      if (flashComm1) collective("allGather", tp, executedShardBytes, count, "tp", "attn_in");
      for (const p of projections) {
        const firstRole = p.roles[0];
        const isIdx = firstRole === "indexer";
        const isOutProj = firstRole === "o_proj" || firstRole === "o_a_proj" || firstRole === "o_b_proj";
        if (isOutProj) setPhase("attn_out_proj");
        linear(
          isIdx ? "index" : "projection",
          isIdx ? "index_linear" : "attention_linear",
          p.params / p.out,
          p.out,
          count,
          p.bytes,
          executedRows,
          p.staticQuant,
        );
        if (isOutProj) setPhase(undefined);
      }
      if (a.kind === "dsa" && a.reusedIndexFrom === undefined) {
        const dim = a.indexHeadDim ?? 128;
        linear("index", "index_linear", h, dim + (a.indexNumHeads ?? 64), count, 2);
        if (a.indexKpool) linear("index", "index_linear", h, dim, count, 2);
      }
      tpOut(count, "attn_out");
      if (f.kind === "dense") {
        dense(f.intermediate / tp, count, up, down);
        collective("allReduce", tp, 2 * executedRows * h, count, "tp", "ffn_out");
        continue;
      }
      linear("experts", "router_linear", h, f.numExperts, count, f.routerFp32 ? 4 : 2, scheduledLaneRows);
      if (f.sharedIntermediate > 0) {
        if (flashComm1) collective("allGather", tp, executedShardBytes, count, "tp", "shared_in");
        setPhase("shared_ffn");
        dense(
          (f.numSharedExperts * f.sharedIntermediate) / (x.enableSharedExpertDp ? 1 : tp),
          count,
          up,
          down,
        );
        setPhase(undefined);
        if (x.enableEp && !x.enableSharedExpertDp) tpOut(count, "shared_out");
      }
      const e = f.numExperts,
        k = f.topK,
        r = f.routedHidden ?? h;
      // Independent uniform top-k routing. Redundant copies do not
      // increase expected logical experts touched by a token.
      const touched =
        touchedPerRank !== undefined
          ? touchedPerRank(e, k, expertRows, ep)
          : (e * (1 - (1 - k / e) ** expertRows)) / ep;
      if (
        typeof touched !== "number" ||
        !Number.isFinite(touched) ||
        !(touched > 0 && touched <= Math.ceil(e / ep))
      )
        throw Error("无效活跃专家数");
      const width = f.moeIntermediate / (x.enableEp ? 1 : world);
      const routed = (expertRows * k) / ep;
      const bytes = touched * r * width * expertBytes;
      const slots = Math.ceil((e + (x.enableEplb ? (x.numRedundantExperts ?? 0) : 0)) / ep);
      if (!expert) throw Error("缺少 MoE 专家执行描述");
      // Sparse expert histograms are not published. Only consult the
      // grouped table in the high-load regime, as in build_profile.audit.
      const use = routed >= 128 * slots && x.weightNzMode !== 0;
      const b = expert.inputActivationPrecision === "bf16" ? 2 : 1;
      const midBytes = expert.intermediateActivationPrecision === "bf16" ? 2 : 1;
      const fused =
        expert.fusionPath === "grouped_matmul_swiglu_quant" ||
        expert.fusionPath === "grouped_matmul_swiglu_quant_v2";
      const both = 2 * width;
      const component = fusedMc2 ? ledger() : null;
      const compute = component?.add ?? add;
      const gateUpBytes = 2 * bytes + routed * (b * r + (fused ? midBytes * width : 2 * both));
      const gateUpFlops = 4 * routed * r * width;
      compute(
        "experts",
        "expert_gate_up",
        expert.fusionPath === "grouped_matmul_swiglu_quant_v2"
          ? "grouped_matmul_swiglu_quant_v2"
          : "expert gate/up",
        routed,
        [r, fused ? width : both, slots],
        count,
        roof(
          b === 2 ? bf : fused ? ops.GroupedMatmulSwigluQuant : ops.GroupedMatmul,
          gateUpBytes,
          gateUpFlops,
        ),
        use && expert.fusionPath === "grouped_matmul_swiglu_quant"
          ? "swiglu8"
          : use && !fused && expert.weightPrecision === "int4"
            ? "group4"
            : use && !fused && expert.weightPrecision === "int8"
              ? "group8"
              : undefined,
        undefined,
        expert.fusionPath === "grouped_matmul_swiglu_quant_v2"
          ? "W4A8 融合核缺少同算子实测，按 INT4 权重流量与融合屋顶线单核估算，不拆出独立激活或量化核。"
          : undefined,
        expertBytes,
        undefined,
        { flopsPerCall: gateUpFlops, hbmBytesPerCall: gateUpBytes },
      );
      if (expert.fusionPath === "dequant_situ_quant") {
        compute(
          "experts",
          "expert_activation",
          "dequant_situ_quant",
          routed,
          [both, width],
          count,
          roof(ops.DynamicQuant, routed * (2 * both + midBytes * width + 4)),
          undefined,
          undefined,
          "W4A8 dequant_situ_quant 融合激活与动态量化缺少实测，按 BF16 读与 INT8+scale 写带宽单核估算，不拆出独立 DynamicQuant。",
        );
      } else if (!fused) {
        const isSwiglu = expert.activation === "silu";
        compute(
          "experts",
          "expert_activation",
          isSwiglu ? "SwiGlu" : expert.activation,
          routed,
          [both],
          count,
          roof(ops.SwiGlu, 6 * routed * width),
          isSwiglu ? "SwiGlu" : undefined,
          undefined,
          isSwiglu ? undefined : "该激活函数缺少独立微基准，借用 SwiGlu 访存带宽估算 BF16 激活读写。",
        );
        if (expert.intermediateActivationPrecision === "int8") {
          compute(
            "experts",
            "expert_activation_quant",
            "DynamicQuant",
            routed,
            [width],
            count,
            roof(ops.DynamicQuant, 3 * routed * width),
            "DynamicQuant",
          );
        }
      }
      const downBytes = bytes + routed * (midBytes * width + 2 * r);
      const downFlops = 2 * routed * width * r;
      compute(
        "experts",
        "expert_down",
        "expert down",
        routed,
        [width, r, slots],
        count,
        roof(midBytes === 2 ? bf : ops.GroupedMatmul, downBytes, downFlops),
        use && expert.weightPrecision === "int8"
          ? "group8"
          : use && expert.weightPrecision === "int4"
            ? "group4"
            : undefined,
        undefined,
        undefined,
        expertBytes,
        undefined,
        { flopsPerCall: downFlops, hbmBytesPerCall: downBytes },
      );
      route(
        r,
        k,
        e,
        slots,
        routed,
        count,
        !!f.routerFp32,
        expert.inputActivationPrecision === "int8",
        compute,
      );
      if (component) {
        // No measured duration for dispatch_ffn_combine. Model exactly
        // one kernel. Keep the decomposed costs only as sensitivity inputs.
        const { communication, experts } = component.bill.stageUs;
        const overlap = fusedMc2 === "overlap";
        const estimate = overlap ? Math.max(communication, experts) : communication + experts;
        add(
          "experts",
          "expert_fused",
          "FUSED_MC2",
          Math.ceil(scheduledPeak / tp),
          [ep, r, k],
          count,
          estimate / count,
          undefined,
          undefined,
          `按通信与专家计算${overlap ? "完全重叠" : "串行"}拆估，缺少同版本融合核实测。每层通信 ${(communication / count).toFixed(1)} μs，计算 ${(experts / count).toFixed(1)} μs`,
        );
      }
    }
    setLayers(undefined);
    setPhase(undefined);
    if (flashComm1) collective("allGather", tp, executedShardBytes, 1, "tp", "endpoint");
    const streams = spec.layers[0]?.residualStreams;
    if (streams && streams > 1) {
      // Expand once before block zero and average once after the last block.
      add(
        "norm",
        "mhc_endpoint",
        "mHC expand / mean",
        executedRows,
        [streams, h],
        2,
        roof(ops.RmsNorm, 2 * executedRows * h * (1 + streams)),
      );
    }
    if (logits) linear("head", "lm_head", h, Math.ceil(spec.vocab / tp), 1, 2, logits);
    if (cache.size < 256) cache.set(key, bill);
    return bill;
  }
  const run: Clock<StepBill> = (
    batch,
    active,
    groupRows,
    maxLaneRows,
    uniformDecode,
    configuredDp,
    activeLaneRows,
  ) => {
    const scheduledRows = batchRows(batch);
    let lanes: readonly number[] | undefined;
    let laneSum: number | undefined;
    let laneMax: number | undefined;
    if (activeLaneRows !== undefined) {
      if (!Array.isArray(activeLaneRows)) throw Error("无效调度批次");
      const copy = Array.from(activeLaneRows);
      if (!valid(active) || copy.length !== active || !copy.every(valid)) throw Error("无效调度批次");
      laneSum = copy.reduce((s, m) => s + m, 0);
      laneMax = copy.reduce((s, m) => Math.max(s, m), 0);
      if (
        !copy.includes(scheduledRows) ||
        (groupRows !== undefined && groupRows !== laneSum) ||
        (maxLaneRows !== undefined && maxLaneRows !== laneMax)
      ) {
        throw Error("无效调度批次");
      }
      lanes = copy;
    }
    const total =
      groupRows ?? laneSum ?? (active < 3 || maxLaneRows === 1 ? scheduledRows * active : undefined);
    let scheduledPeak: number | undefined = maxLaneRows ?? laneMax;
    if (
      scheduledPeak === undefined &&
      total !== undefined &&
      valid(active) &&
      valid(scheduledRows) &&
      valid(total)
    ) {
      if (active === 1) {
        scheduledPeak = scheduledRows;
      } else if (active === 2) {
        scheduledPeak = Math.max(scheduledRows, total - scheduledRows);
      } else if (total >= scheduledRows + active - 1) {
        const peakMin = Math.max(scheduledRows, Math.ceil((total - scheduledRows) / (active - 1)));
        const peakMax = Math.max(scheduledRows, total - scheduledRows - (active - 2));
        if (peakMin === peakMax) scheduledPeak = peakMin;
      }
    }
    const feasibleDpShape =
      total !== undefined &&
      scheduledPeak !== undefined &&
      valid(active) &&
      valid(scheduledRows) &&
      valid(total) &&
      valid(scheduledPeak) &&
      scheduledPeak >= scheduledRows &&
      (active === 1
        ? total === scheduledRows && scheduledPeak === scheduledRows
        : scheduledPeak === scheduledRows
          ? total - scheduledRows >= active - 1 && total - scheduledRows <= (active - 1) * scheduledPeak
          : total - scheduledRows - scheduledPeak >= active - 2 &&
            total - scheduledRows - scheduledPeak <= (active - 2) * scheduledPeak);
    if (
      total === undefined ||
      scheduledPeak === undefined ||
      (configuredDp !== undefined && configuredDp !== dp) ||
      !feasibleDpShape ||
      active > dp ||
      !Number.isSafeInteger(batch.logits) ||
      batch.logits < 0 ||
      batch.logits > batch.chunks.length + batch.contexts.length ||
      !batch.contexts.every(valid) ||
      batch.chunks.some((c) => !valid(c.tokens) || !Number.isSafeInteger(c.prefix) || c.prefix < 0)
    )
      throw Error("无效调度批次");
    // A mixed peer can veto a decode graph even at identical row counts.
    // Do not infer the missing shape of idle ranks or unknown DP peers.
    const eligible = resolveUniformDecode(batch, active, dp, uniformDecode);
    if (eligible === "invalid") throw Error("无效调度批次");
    // On A3 the fused override precedes the ordinary graph-capacity
    // comparison. Reuse the TP-aligned profile_run capacity.
    const mc2 = ep > 1 && (!!fusedMc2 || scheduledPeak <= (x.mc2TokensCapacity ?? 0));
    // Non-SP AllGather pads all DP inputs to the longest lane before routing.
    // PrepareAndFinalizeWithAll2All pads only active lanes with 0 < m < tp to tp.
    const expertRows = !hasMoE
      ? total
      : ep === 1
        ? dp * scheduledPeak
        : !mc2 && !flashComm1
          ? resolveAllToAllRows(tp, scheduledRows, active, total, scheduledPeak, lanes)
          : total;
    const graph = graphPadding
      ? Object.freeze(dispatchGraph(stack.graphCapture, scheduledRows, scheduledPeak, eligible))
      : undefined;
    // Only project the padded shape. Expert selections, logits, recurrent
    // state and attention keep their scheduled counts. No fictitious KV.
    const executedRows = graph?.executed ?? scheduledRows;
    const cacheable = batch.contexts.length + batch.chunks.length <= 128;
    const key = cacheable
      ? [
          active,
          graph?.kind ?? "",
          executedRows,
          total,
          scheduledPeak,
          expertRows,
          batch.logits,
          batch.contexts.join(","),
          batch.chunks.map((c) => `${c.tokens}/${c.prefix}`).join(","),
        ].join(":")
      : "";
    const cached = cacheable && shapes.get(key);
    if (cached) return ledger(cached).bill;
    const common = fixed(scheduledRows, executedRows, total, batch.logits, scheduledPeak, mc2, expertRows);
    const { bill, add, setLayers } = ledger(common);
    if (graph) bill.graph = graph;
    for (const {
      layer: { attention: a },
      count,
      layerIndices,
    } of layers) {
      setLayers(layerIndices);
      const heads = a.numHeads / tp;
      if (a.kind === "linear_kda") {
        const kh = (a.linearNumKeyHeads ?? a.numHeads) / tp;
        const vh = (a.linearNumValueHeads ?? a.numHeads) / tp;
        const kd = a.linearKeyHeadDim ?? a.headDim,
          vd = a.linearValueHeadDim ?? a.headDim;
        const width = kh * kd * 2 + vh * vd;
        // The gated output norm follows the recurrent/chunk operation.
        // These are traffic estimates. KDA and GDN cores exclude this op.
        add(
          "norm",
          "rms_norm",
          "Gated RMSNorm",
          scheduledRows,
          [vh, vd],
          count,
          roof(ops.RmsNorm, 6 * scheduledRows * vh * vd + 2 * vd),
        );
        const k = a.linearConvKernelDim ?? 4;
        const seqs = batch.chunks.length + batch.contexts.length;
        const convBytes = 4 * width * (scheduledRows + seqs * (k - 1));
        const convFlops = 2 * scheduledRows * width * k;
        add(
          "state",
          "causal_conv",
          "CausalConv1d",
          scheduledRows,
          [width, k, seqs],
          count,
          roof(ops.RmsNorm, convBytes),
          "conv",
          () => convProxy(width, k, scheduledRows),
          undefined,
          undefined,
          undefined,
          { flopsPerCall: convFlops, hbmBytesPerCall: convBytes },
        );
        const recurrent = (n: number, num: number, prefill: boolean) => {
          if (n === 0) return;
          const state = vh * kd * vd;
          const isKda = a.linearVariant === "kda";
          if (!isKda && prefill) {
            // vllm-ascend 4fdaeb39, ops/triton/fla/chunk.py. The WY
            // representation produces temporary matrices per 64-token
            // block. A partial block may not span two request boundaries.
            const block = 64;
            const tiles = batch.chunks.reduce((sum, c) => sum + Math.ceil(c.tokens / block), 0);
            const cells = tiles * block * block * vh;
            const padded = tiles * block * vh;
            const snapshot = tiles * state * 2;
            const r = n * vh;
            const dims = [vh, kd, vd, tiles];
            const part = (op: string, bytes: number, flops: number) =>
              add(
                "state",
                "linear_state",
                `GDN · ${op}`,
                n,
                dims,
                count,
                Math.max(roof(bf, bytes, flops), bytes / ops.RmsNorm.bytesPerUs),
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                { flopsPerCall: flops, hbmBytesPerCall: bytes },
              );
            // Materialized K Kᵀ (FP32), triangular inverse (BF16),
            // transformed W, U and recurrent checkpoints. Ignore cache
            // reuse and control flow, and label all parts as estimates.
            part("KKT", 2 * r * kd + 4 * cells, 2 * cells * kd);
            part("三角求解", 6 * cells, (cells * block) / 3);
            part("WY", 2 * cells + 4 * r * (kd + vd), 2 * cells * (kd + vd));
            part(
              "状态更新",
              4 * r * (kd + vd) + snapshot + 2 * num * state * (a.linearStateDtypeBytes ?? 4),
              4 * padded * kd * vd,
            );
            part("分块输出", 4 * r * (kd + vd) + snapshot, 2 * padded * kd * vd + 2 * cells * (kd + vd));
            return;
          }
          const dims = prefill ? [vh, vd, num] : [vh, vd];
          const work = 6 * n * state;
          const size = 2 * n * (width + vh * vd) + 2 * num * state * (a.linearStateDtypeBytes ?? 4);
          add(
            "state",
            "linear_state",
            isKda ? "KDA" : "GDN",
            n,
            dims,
            count,
            Math.max(roof(bf, size, work), size / ops.RmsNorm.bytesPerUs),
            isKda && kd === vd && kh === vh ? (prefill ? "chunk" : "recurrent") : undefined,
            isKda && kd === vd && kh === vh
              ? () => kdaProxy(prefill ? "chunk" : "recurrent", dims, n)
              : undefined,
            undefined,
            undefined,
            undefined,
            { flopsPerCall: work, hbmBytesPerCall: size },
          );
        };
        recurrent(batch.contexts.length, batch.contexts.length, false);
        recurrent(scheduledRows - batch.contexts.length, batch.chunks.length, true);
        continue;
      }
      if (a.kvLoraRank) {
        const d = a.kvLoraRank + (a.qLoraRank ?? 0);
        add(
          "norm",
          "rms_norm",
          "MLA Q/KV RMSNorm",
          scheduledRows,
          [a.qLoraRank ?? 0, a.kvLoraRank],
          count,
          roof(ops.RmsNorm, (4 * scheduledRows + 2) * d),
        );
      } else {
        const q = heads * a.headDim;
        const { localKvDim } = getPerRankKvHeadLayout(a, tp);
        if (a.qkNorm)
          add(
            "norm",
            "rms_norm",
            "QK RMSNorm + RoPE",
            scheduledRows,
            [q, localKvDim],
            count,
            roof(ops.RmsNorm, 4 * scheduledRows * (q + localKvDim)),
          );
        if (a.outputGate)
          add(
            "attention",
            "attention_gate",
            "Sigmoid gate",
            scheduledRows,
            [q],
            count,
            roof(ops.RmsNorm, 6 * scheduledRows * q),
          );
      }
      const cap = a.sparseTopK ?? a.slidingWindow ?? Infinity;
      let pairs = 0,
        reads = 0,
        fullPairs = 0,
        fullReads = 0;
      for (const { tokens: n, prefix } of batch.chunks) {
        pairs += causalPairs(prefix, n, cap);
        fullPairs += causalPairs(prefix, n);
        reads += Math.min(prefix, cap) + n;
        fullReads += prefix + n;
      }
      for (const ctx of batch.contexts) {
        const size = Math.min(ctx, cap);
        pairs += size;
        reads += size;
        fullPairs += ctx;
        fullReads += ctx;
      }
      const { localKvDim } = getPerRankKvHeadLayout(a, tp);
      const storage = a.kvLoraRank
        ? mlaSlotBytes(a, kvBytes, undefined, x.kvCacheDtype)
        : 2 * localKvDim * kvBytes;
      const dot = a.kvLoraRank ? 2 * a.kvLoraRank + (a.qkRopeHeadDim ?? 64) : 2 * a.headDim;
      // Mixed SFA submits one token-major tensor plus per-sequence lengths.
      // There is no matching mixed trace. Approximate the whole launch from
      // the corresponding token count and explicitly flag the grouping.
      const proxyPhase = batch.chunks.some((c) => c.tokens > 1) ? "Prefill" : "Decode";
      const regrouped = proxyPhase === "Prefill" && (batch.chunks.length > 1 || batch.contexts.length > 0);
      const attnBytes = reads * storage + 2 * scheduledRows * heads * dot;
      const attnFlops = 2 * heads * pairs * dot;
      add(
        "attention",
        "attention_core",
        a.kind.toUpperCase(),
        scheduledRows,
        [heads, localKvDim],
        count,
        roof(bf, attnBytes, attnFlops),
        undefined,
        a.kind === "dsa" && a.sparseTopK && a.kvLoraRank
          ? () =>
              sparseProxy(
                `sparse${proxyPhase}`,
                [heads, a.kvLoraRank!, a.sparseTopK!],
                scheduledRows,
                1,
                regrouped,
              )
          : undefined,
        undefined,
        undefined,
        undefined,
        { flopsPerCall: attnFlops, hbmBytesPerCall: attnBytes },
      );
      if (a.kind === "dsa" && a.reusedIndexFrom === undefined) {
        const d = a.indexHeadDim ?? 128,
          num = a.indexNumHeads ?? 64,
          ratio = a.indexKpool ?? 1;
        const indexBytes = indexerBytesPerTokenLayer(a);
        const idxHbmBytes = fullReads * indexBytes + 2 * scheduledRows * num * d;
        const idxFlops = (2 * fullPairs * d * num) / ratio;
        add(
          "index",
          "index_scores",
          "index scores",
          scheduledRows,
          [num, d],
          count,
          roof(bf, idxHbmBytes, idxFlops),
          undefined,
          a.sparseTopK
            ? () =>
                sparseProxy(`index${proxyPhase}`, [num, d, a.sparseTopK!], scheduledRows, ratio, regrouped)
            : undefined,
          undefined,
          undefined,
          undefined,
          { flopsPerCall: idxFlops, hbmBytesPerCall: idxHbmBytes },
        );
      }
    }
    checkInternalLedger(bill);
    if (cacheable && shapes.size < 4096 && cacheBudget > 0) {
      cacheBudget -=
        128 +
        2 * key.length +
        8 * common.charges.length +
        192 * (bill.charges.length - common.charges.length);
      shapes.set(key, ledger(bill).bill);
    }
    return bill;
  };
  const clock = Object.freeze(Object.assign(run, { configuredDp: dp }));
  clockExecutions.set(clock, exec);
  if (touchedPerRank === undefined && smallInt8Proxy === undefined && isDefaultExecution(exec)) {
    nativeClocks.add(clock);
  }
  return clock;
}
