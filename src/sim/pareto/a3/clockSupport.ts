import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import { isV034OrMain } from "../../rules/types";

import { priceLayers } from "./layerPricing";
export type Stack = Pick<
  DeployPlanReport,
  | "quantPrecisionMap"
  | "spec"
  | "inputSummary"
  | "card"
  | "weightAnatomy"
  | "placement"
  | "graphCapture"
  | "version"
>;

export interface Execution {
  /** Omit kernel proxies only for ablation, never to claim higher coverage. */
  useProxies?: boolean;
  /** Admit new jobs one submitted batch behind client feedback. */
  prequeue?: boolean;
  /** Shape sensitivity for MRv2 without timing data for graph launch overhead. */
  graphPadding?: boolean;
  /** Default true. False admits a prompt as soon as the first chunk fits. */
  reserveFullInput?: boolean;
  /** Qwen3.5 MoE sequence parallelism, as in the #22911 comparison. */
  flashComm1?: boolean;
  /** Separate sensitivity cases for the unmeasured fused dispatch/FFN/combine. */
  fusedMc2?: "serial" | "overlap";
}

const reflectApply = Reflect.apply;
const reflectOwnKeys = Reflect.ownKeys;
const getOwnPropDesc = Object.getOwnPropertyDescriptor;
const objectIs = Object.is;
const objectFreeze = Object.freeze;
const objectCreate = Object.create;
const arrayIsArray = Array.isArray;

const executionKeys = objectFreeze([
  "useProxies",
  "prequeue",
  "graphPadding",
  "reserveFullInput",
  "flashComm1",
  "fusedMc2",
] as const);
const executionKeySet = new Set<string>(executionKeys);
const executionSnapshots = new WeakSet<object>();
const emptyExecution: Execution = objectFreeze({});
executionSnapshots.add(emptyExecution);

type ExecKey = (typeof executionKeys)[number];
type ScannedExecProp =
  | { key: ExecKey; kind: "data"; value: unknown }
  | { key: ExecKey; kind: "accessor"; get: (() => unknown) | undefined };

function trySnapshotExecution(raw?: Execution): Execution | null {
  if (raw === undefined) return emptyExecution;
  if (typeof raw !== "object" || raw === null || arrayIsArray(raw)) return null;
  if (executionSnapshots.has(raw)) return raw;
  const ownKeys = reflectOwnKeys(raw);
  const props: ScannedExecProp[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < ownKeys.length; i++) {
    const k = ownKeys[i];
    if (typeof k !== "string" || !executionKeySet.has(k)) return null;
    const desc = getOwnPropDesc(raw, k);
    if (!desc || !desc.enumerable) return null;
    seen.add(k);
    const key = k as ExecKey;
    props.push(
      "value" in desc ? { key, kind: "data", value: desc.value } : { key, kind: "accessor", get: desc.get },
    );
  }
  const omitted: string[] = [];
  for (let i = 0; i < executionKeys.length; i++) {
    const k = executionKeys[i]!;
    if (!seen.has(k)) {
      if (k in raw) return null;
      omitted.push(k);
    }
  }
  const values: Record<string, unknown> = objectCreate(null);
  for (const p of props) {
    values[p.key] = p.kind === "data" ? p.value : p.get ? reflectApply(p.get, raw, []) : undefined;
  }
  if (reflectOwnKeys(raw).length !== props.length) return null;
  for (const p of props) {
    const d = getOwnPropDesc(raw, p.key);
    if (!d || !d.enumerable) return null;
    if (p.kind === "data") {
      if (!("value" in d) || !objectIs(d.value, p.value)) return null;
    } else if (!("get" in d) || !objectIs(d.get, p.get)) {
      return null;
    }
  }
  for (const k of omitted) {
    if (k in raw) return null;
  }
  const { useProxies, prequeue, graphPadding, reserveFullInput, flashComm1, fusedMc2 } = values;
  if (
    (useProxies !== undefined && typeof useProxies !== "boolean") ||
    (prequeue !== undefined && typeof prequeue !== "boolean") ||
    (graphPadding !== undefined && typeof graphPadding !== "boolean") ||
    (reserveFullInput !== undefined && typeof reserveFullInput !== "boolean") ||
    (flashComm1 !== undefined && typeof flashComm1 !== "boolean") ||
    (fusedMc2 !== undefined && fusedMc2 !== "serial" && fusedMc2 !== "overlap")
  ) {
    return null;
  }
  const snap: Execution = objectFreeze({
    ...(useProxies !== undefined ? { useProxies } : {}),
    ...(prequeue !== undefined ? { prequeue } : {}),
    ...(graphPadding !== undefined ? { graphPadding } : {}),
    ...(reserveFullInput !== undefined ? { reserveFullInput } : {}),
    ...(flashComm1 !== undefined ? { flashComm1 } : {}),
    ...(fusedMc2 !== undefined ? { fusedMc2 } : {}),
  });
  executionSnapshots.add(snap);
  return snap;
}

export function snapshotExecution(raw?: Execution): Execution {
  const snap = trySnapshotExecution(raw);
  if (!snap) throw Error("未知执行路径");
  return snap;
}

export function isDefaultExecution(raw?: Execution): boolean {
  const exec = trySnapshotExecution(raw);
  if (!exec) return false;
  return (
    (exec.useProxies ?? true) === true &&
    !exec.prequeue &&
    !exec.graphPadding &&
    (exec.reserveFullInput ?? true) === true &&
    !exec.flashComm1 &&
    exec.fusedMc2 === undefined
  );
}

export function sameExecution(a?: Execution, b?: Execution): boolean {
  const sa = snapshotExecution(a);
  const sb = snapshotExecution(b);
  return (
    (sa.useProxies ?? true) === (sb.useProxies ?? true) &&
    Boolean(sa.prequeue) === Boolean(sb.prequeue) &&
    Boolean(sa.graphPadding) === Boolean(sb.graphPadding) &&
    (sa.reserveFullInput ?? true) === (sb.reserveFullInput ?? true) &&
    Boolean(sa.flashComm1) === Boolean(sb.flashComm1) &&
    sa.fusedMc2 === sb.fusedMc2
  );
}

export function describeExecution(raw: Execution) {
  const mode = snapshotExecution(raw);
  return [
    ...(mode.reserveFullInput === false ? ["仅检查当前分块"] : []),
    ...(mode.graphPadding ? ["按录图补齐"] : []),
    mode.prequeue ? "提前提交一批" : "同步反馈",
    ...(mode.flashComm1 ? ["FlashComm1"] : []),
    ...(mode.fusedMc2 ? [mode.fusedMc2 === "serial" ? "融合 MC2 分项相加" : "融合 MC2 完全重叠"] : []),
    ...(mode.useProxies === false ? ["禁用相近算子"] : []),
  ].join(" · ");
}

export function unsupportedExecution(
  { spec, inputSummary: x, version, graphCapture }: Stack,
  raw: Execution,
) {
  const mode = trySnapshotExecution(raw);
  if (!mode) return "未知执行路径";
  if (
    mode.graphPadding &&
    (!isV034OrMain(version) ||
      !x.useV2ModelRunner ||
      x.numSpecTokens ||
      graphCapture.error ||
      !graphCapture.sharedTokenLimit)
  )
    return "按录图补齐需要 v0.34.0 或 main 的 MRv2、有明确录图档位且未启用投机解码";
  if (!(mode.flashComm1 || mode.fusedMc2)) return;
  if (
    !x.enableEp ||
    x.tpSize < 2 ||
    spec.modelType !== "qwen3_5_moe_text" ||
    spec.layers.some((l) => l.mlp.kind !== "moe")
  )
    return "此执行路径仅对照 Qwen3.5 MoE、TP > 1 且启用 EP";
  if (x.enableSharedExpertDp) return "该对照要求共享专家权重按 TP 分片";
  if (mode.fusedMc2 && x.weightPrecision !== "w4a8") return "融合 MC2 仅对照当前有公开配置的 W4A8 路径";
}

export function unsupportedClock(stack: Stack) {
  const { spec, card, inputSummary: x, weightAnatomy, placement, quantPrecisionMap } = stack;
  if (card.id !== "a3-die64g") return "算子库对应 Atlas A3 单 Die 64 GiB";
  if (placement.nodes !== 1 || x.tpSize * x.dpSize > 16) return "缺少同拓扑的跨机通信曲线";
  if (x.ppSize !== 1 || x.pcpSize !== 1 || x.dcpSize !== 1) return "未建模 PP、PCP 或 DCP 的调度";
  if (x.numSpecTokens || weightAnatomy.specDraftBytes) return "缺少当前草稿模型的逐步接受长度";
  if (weightAnatomy.mixedPrecisionDetail && !quantPrecisionMap) return "缺少本次部署使用的模块精度映射";
  if (![1, 2, 4, 8, 16].includes(x.tpSize) || ![1, 2, 4, 8, 16].includes(x.tpSize * x.dpSize))
    return "缺少该通信组大小的实测曲线";
  if (
    !["bf16", "w8a8", "w8a8_dynamic", "w4a8"].includes(x.weightPrecision) ||
    x.activationDtype === "float16" ||
    x.kvCacheDtype === "mxfp8"
  )
    return "算子库限 BF16 激活、BF16 或 INT8 KV，权重支持 BF16、W8A8 与 W4A8";
  if (spec.engram?.enabled || spec.layers.some((l) => l.attention.v4 || l.attention.v41 || l.hyperConnection))
    return "尚未覆盖条件嵌入搬运、压缩 KV 和多流残差";
  if (spec.layers.some((l) => l.attention.qsa || l.attention.msa || l.attentionResidual))
    return "缺少当前稀疏索引或跨层残差的执行成本";
  if (quantPrecisionMap) {
    try {
      priceLayers(stack);
    } catch (e) {
      return e instanceof Error ? e.message : "无法映射模块精度";
    }
  }
  if (x.enableSharedExpertDp && x.dpSize > 1) return "尚未覆盖共享专家 DP 的跨组调度";
}
