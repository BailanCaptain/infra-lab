import { evaluateDeployPlan } from "../../modelspec/deployCalculator";
import { type ForwardTrace, traceStats } from "./forwardWindows";
import { lookupKernel } from "./kernels";
import { type Charge, operatorClock } from "./operatorClock";

const matrixKeys = ["qkv", "out", "gateUp", "down"];
const labels = {
  matmul: "四个矩阵乘",
  norm: "残差与归一化",
  rope: "QKV 拆分 / QK 归一化 / RoPE",
  cache: "KV 写入",
  activation: "SwiGLU",
  attention: "注意力",
  comm: "集合通信",
  residual: "其他事件、空档与重叠净额",
};
type Key = keyof typeof labels;
function chargeKey(c: Charge): Key {
  if (c.stage === "communication") return "comm";
  if (c.operator.startsWith("MatMul")) return "matmul";
  if (c.operator === "SwiGlu") return "activation";
  if (c.operator === "RmsNorm") return "norm";
  if (c.operator === "QK RMSNorm + RoPE") return "rope";
  if (c.operator === "GQA") return "attention";
  throw Error(`未归类的 Qwen3 计费项 ${c.operator}`);
}
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
export const planSettings = {
  model: "Qwen3-32B",
  cardId: "a3-die64g",
  version: "v0.30.0",
  weightPrecision: "bf16",
  tpSize: 16,
  dpSize: 1,
  enableEp: false,
  maxNumSeqs: 32,
  maxModelLen: 8192,
  maxNumBatchedTokens: 8192,
  gpuMemoryUtilization: 0.9,
  kvCacheDtype: "auto",
} as const;

// A diagnostic replay at tensor shapes seen on one rank. No service numbers, no fitting.
// The alternate path gets the operator names and tensor dimensions from the trace,
// never any target durations. The baseline has no explicit cache-write component.
export function qwenBreakdown(t: ForwardTrace, decodeContext = 4096) {
  const pre = t.phase === "prefill",
    m = t.tokens,
    widths = t.groupsNs;
  if (
    t.model !== planSettings.model ||
    (pre ? m !== 4112 : m !== 16) ||
    !widths ||
    !t.micro ||
    !Number.isInteger(decodeContext) ||
    decodeContext < 1 ||
    decodeContext > planSettings.maxModelLen
  )
    throw Error("需要 Qwen3-32B 的已知形状与有效上下文");
  const plan = evaluateDeployPlan(planSettings);
  if (plan.spec.layers.length !== 64 || t.marks !== plan.spec.layers.length)
    throw Error("模型与定位点不匹配");
  const perLayer = traceStats(t);
  const bill = operatorClock(plan)(
    {
      contexts: pre ? [] : Array<number>(m).fill(decodeContext),
      chunks: pre ? [{ tokens: m, prefix: 0 }] : [],
      logits: 1,
    },
    1,
    m,
    m,
  );
  const charges = bill.charges.filter((c) => c.stage !== "head");
  const base = (k: Key) =>
    sum(charges.filter((c) => chargeKey(c) === k).map((c) => c.us)) / plan.spec.layers.length;
  const alternate = (k: Key) => {
    if (k === "comm" && pre) {
      const shard = 2 * 5120 * (m / planSettings.tpSize);
      return (
        2 *
        sum(
          (["allGather", "reduceScatter"] as const).map((op) => {
            const sample = lookupKernel(op, [planSettings.tpSize], shard);
            if (!sample) throw Error("缺少 TP16 通信测量");
            return sample.us;
          }),
        )
      );
    }
    if (k === "norm" || k === "rope" || k === "cache" || k === "attention") {
      const hit = t.micro?.[k];
      if (hit) return hit.us * (k === "norm" ? 2 : 1);
    }
    return undefined;
  };
  const observed = (k: Exclude<Key, "residual">) => {
    const parts = k === "matmul" ? matrixKeys : [k];
    const ns =
      k === "comm"
        ? t.commNs
        : sum(
            parts.map((name) => {
              if (widths[name] === undefined) throw Error(`未核对算子 ${name}`);
              return widths[name];
            }),
          );
    return ns / perLayer.n / 1000;
  };
  const target = perLayer.mean / 1000;
  const named = (Object.keys(labels) as Key[]).filter((k): k is Exclude<Key, "residual"> => k !== "residual");
  const net = target - sum(named.map(observed));
  const rows = ([...named, "residual"] as const).map((key) => {
    const baseline = base(key),
      replacement = alternate(key),
      actual = key === "residual" ? net : observed(key);
    return {
      key,
      label: labels[key],
      actual,
      baseline,
      conditional: replacement ?? baseline,
      changed: replacement !== undefined,
    };
  });
  const assess = (k: "baseline" | "conditional") => {
    const us = sum(rows.map((r) => r[k]));
    const absUs = sum(rows.map((r) => Math.abs(r[k] - r.actual)));
    return { us, errorPercent: (us / target - 1) * 100, absoluteComponentPercent: (100 * absUs) / target };
  };
  return {
    phase: t.phase,
    inputRows: m,
    decodeContext: pre ? null : decodeContext,
    target,
    baseline: assess("baseline"),
    conditional: assess("conditional"),
    rows,
    charges,
  };
}
