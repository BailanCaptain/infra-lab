import { getAscendCalcCard } from "../../modelspec/deployCards";
import dense from "../../modelspec/presets/Qwen3-8B.config.json";
import moe from "../../modelspec/presets/Qwen3-30B-A3B.config.json";
import coder from "../../modelspec/presets/Qwen3-Coder-30B-A3B-Instruct.config.json";
import profile from "./profile.json";

const card = getAscendCalcCard("a3-die64g");
const op = profile.operators;
const models = {
  "Qwen3-8B": dense,
  "Qwen3-30B-A3B": moe,
  "Qwen3-Coder-30B-A3B-Instruct": coder,
};

export interface A3Scenario {
  model: keyof typeof models;
  tp: 1 | 2 | 4;
  expertParallel: boolean;
  inputTokens: number;
  outputTokens: number;
  concurrency: number;
  requests: number;
  prefillBudget: number;
  // Linear EAGLE3 only. Emitted includes the target token per verification round.
  eagle?: { steps: number; emitted: number };
}

function validate(s: A3Scenario) {
  const fields = [
    "model",
    "tp",
    "expertParallel",
    "inputTokens",
    "outputTokens",
    "concurrency",
    "requests",
    "prefillBudget",
    "eagle",
  ];
  if (s && Object.keys(s).some((key) => !fields.includes(key)))
    throw new Error("含不支持的预测参数，请检查 A3Scenario");
  if (
    !s ||
    typeof s.model !== "string" ||
    !Object.hasOwn(models, s.model) ||
    ![1, 2, 4].includes(s.tp) ||
    typeof s.expertParallel !== "boolean"
  )
    throw new Error("仅支持 A3 W8A8 指定模型及 TP1/2/4");
  if (s.expertParallel && (s.tp === 1 || s.model === "Qwen3-8B")) throw new Error("EP 需要多 Die MoE");
  const counts = [s.inputTokens, s.outputTokens, s.concurrency, s.requests, s.prefillBudget];
  if (
    !counts.every((n) => Number.isSafeInteger(n) && n > 0) ||
    s.outputTokens < 2 ||
    s.inputTokens + s.outputTokens > models[s.model].max_position_embeddings ||
    s.prefillBudget < s.inputTokens
  )
    throw new Error("长度或负载无效，当前要求至少两个输出 token 且单条输入能放入 prefill 预算");
  if (
    s.eagle !== undefined &&
    (!Number.isSafeInteger(s.eagle?.steps) ||
      Object.keys(s.eagle).some((key) => key !== "steps" && key !== "emitted") ||
      s.eagle.steps < 1 ||
      !Number.isFinite(s.eagle.emitted) ||
      s.eagle.emitted < 1 ||
      s.eagle.emitted > s.eagle.steps + 1)
  )
    throw new Error("EAGLE3 每轮产出须在 1 到 steps+1 之间");
}

type Cost = typeof op.MatMulV2;
function cost(o: Cost, bytes: number, ops = 0) {
  return Math.max(
    o.floorUs,
    bytes / Math.min(o.bytesPerUs, card.hbmBandwidthGBs * 1000),
    ops ? ops / o.opsPerUs : 0,
  );
}

// HCCL latencies in microseconds, measured at 128 B ... 512 MiB.
function collective(kind: keyof typeof profile.hccl, tp: A3Scenario["tp"], bytes: number) {
  if (tp === 1) return 0;
  const curve = profile.hccl[kind][tp];
  const size = Math.max(128, bytes);
  const i = Math.floor(Math.log2(size)) - 7;
  if (i >= curve.length - 1) return (curve.at(-1)! * size) / 2 ** 29;
  return curve[i]! + (curve[i + 1]! - curve[i]!) * (size / 2 ** (i + 7) - 1);
}

function linear(rows: number, k: number, n: number, bf16 = false) {
  return cost(
    bf16 ? op.MatMulV2 : op.QuantBatchMatmulV3,
    (k * n + rows * k) * (bf16 ? 2 : 1) + 2 * rows * n,
    2 * rows * k * n,
  );
}

function ffn(s: A3Scenario, rows: number) {
  const m = models[s.model];
  const h = m.hidden_size;
  if (!("num_experts" in m)) {
    const width = m.intermediate_size / s.tp;
    return (
      linear(rows, h, 2 * width) +
      cost(op.SwiGlu, 6 * rows * width) +
      cost(op.DynamicQuant, 3 * rows * width) +
      linear(rows, width, h)
    );
  }
  // Expected distinct experts under uniform, independent top-k routing.
  const e = m.num_experts;
  const k = m.num_experts_per_tok;
  const ep = s.expertParallel ? s.tp : 1;
  const touched = (e * (1 - (1 - k / e) ** rows)) / ep;
  const width = (m.moe_intermediate_size * ep) / s.tp;
  const routed = (rows * k) / ep;
  const weights = h * width;
  const gate = cost(
    op.GroupedMatmulSwigluQuant,
    2 * weights * touched + routed * (h + width),
    4 * routed * weights,
  );
  const down = cost(op.GroupedMatmul, weights * touched + routed * (width + 2 * h), 2 * routed * weights);
  const exchange = s.expertParallel ? 2 * collective("alltoallv", s.tp, 2 * h * routed) : 0;
  return linear(rows, h, e, true) + gate + down + exchange;
}

function forwardUs(s: A3Scenario, batch: number, prefill: boolean) {
  const m = models[s.model];
  const h = m.hidden_size;
  const q = (m.num_attention_heads * m.head_dim) / s.tp;
  const kv = (m.num_key_value_heads * m.head_dim) / s.tp;
  const steps = s.eagle?.steps ?? 0;
  const tokens = prefill ? s.inputTokens : 1 + steps;
  const rows = tokens * batch;
  const context = prefill ? (tokens + 1) / 2 : s.inputTokens + (s.outputTokens - 1) / 2;
  // Analytical GQA proxy: BF16 GEMM rate and bandwidth, KV read once per sequence.
  const attention = cost(
    op.MatMulV2,
    4 * (rows * q + batch * kv * (prefill ? tokens : context)),
    4 * rows * q * context,
  );
  const projections = linear(rows, h, q + 2 * kv) + linear(rows, q, h);
  const vectors =
    2 * cost(op.RmsNorm, 4 * rows * h) +
    cost(op.DynamicQuant, 3 * rows * h) * 2 +
    cost(op.DynamicQuant, 3 * rows * q);
  const sync = collective("allReduce", s.tp, 2 * rows * h) * (s.expertParallel ? 1 : 2);
  const target = (projections + attention + vectors + sync + ffn(s, rows)) * m.num_hidden_layers;
  const logits = linear(prefill ? batch : rows, h, m.vocab_size / s.tp, true);
  // Draft checkpoint internals vary. Approximate one BF16 dense block plus LM head per step.
  const draft =
    prefill || !steps
      ? 0
      : steps *
        (linear(batch, h, q + 2 * kv, true) +
          linear(batch, q, h, true) +
          linear(batch, h, (2 * m.intermediate_size) / s.tp, true) +
          linear(batch, m.intermediate_size / s.tp, h, true) +
          linear(batch, h, m.vocab_size / s.tp, true) +
          2 * collective("allReduce", s.tp, 2 * batch * h));
  return target + logits + draft;
}

// Closed-loop, fixed lengths. Each wave prefills in groups then decodes together.
// The first token belongs to prefill. Earlier groups wait for subsequent prefills.
function wave(s: A3Scenario, batch: number) {
  const group = Math.min(batch, Math.floor(s.prefillBudget / s.inputTokens));
  const full = Math.floor(batch / group);
  const tail = batch % group;
  const prefillUs = forwardUs(s, group, true);
  const totalPrefillUs = full * prefillUs + (tail ? forwardUs(s, tail, true) : 0);
  const ttftUs = ((group * prefillUs * full * (full + 1)) / 2 + tail * totalPrefillUs) / batch;
  const rounds = Math.ceil((s.outputTokens - 1) / (s.eagle?.emitted ?? 1));
  return { prefill: totalPrefillUs, decode: rounds * forwardUs(s, batch, false), ttftUs };
}

function replay(s: A3Scenario) {
  validate(s);
  const batch = Math.min(s.requests, s.concurrency);
  const m = models[s.model];
  const kvBytesPerDie =
    (batch *
      (s.inputTokens + s.outputTokens) *
      m.num_hidden_layers *
      m.num_key_value_heads *
      m.head_dim *
      4) /
    s.tp;
  if (kvBytesPerDie > card.hbmGiB * 2 ** 30) throw new Error("仅 KV 已超过单 Die 容量，无法按该并发回放");
  // Main block weights only, one byte per weight. Passing this lower bound is not proof of fit.
  const ffnWidth = "num_experts" in m ? m.num_experts * m.moe_intermediate_size : m.intermediate_size;
  const blockWeights =
    (m.num_hidden_layers *
      m.hidden_size *
      (2 * m.head_dim * (m.num_attention_heads + m.num_key_value_heads) + 3 * ffnWidth)) /
    s.tp;
  if (kvBytesPerDie + blockWeights > card.hbmGiB * 2 ** 30)
    throw new Error("主干权重与 KV 已超过单 Die 容量");
  const full = Math.floor(s.requests / batch);
  const tail = s.requests % batch;
  const a = wave(s, batch);
  const b = tail ? wave(s, tail) : { prefill: 0, decode: 0, ttftUs: 0 };
  const mean = (key: keyof typeof a) => (full * batch * a[key] + tail * b[key]) / s.requests;
  return {
    ttftUs: mean("ttftUs"),
    meanPrefill: mean("prefill"),
    meanDecode: mean("decode"),
    totalPrefill: full * a.prefill + b.prefill,
    totalDecode: full * a.decode + b.decode,
  };
}

export interface A3Anchor {
  scenario: A3Scenario;
  ttftMs: number;
  tpotMs: number;
}

// Infer phase multipliers from another workload. No throughput label is used.
function calibrate(s: A3Scenario, anchor: A3Anchor) {
  const a = anchor.scenario;
  if (
    a.model !== s.model ||
    a.tp !== s.tp ||
    a.expertParallel !== s.expertParallel ||
    a.prefillBudget !== s.prefillBudget ||
    a.eagle ||
    s.eagle
  )
    throw new Error("校准仅支持同模型、同 TP/EP、同 prefill 预算的普通解码");
  const base = replay(a);
  const prefill = (anchor.ttftMs * 1000) / base.ttftUs;
  const e2e = (anchor.ttftMs + (a.outputTokens - 1) * anchor.tpotMs) * 1000;
  const decode = (e2e - prefill * base.meanPrefill) / base.meanDecode;
  if (![anchor.ttftMs, anchor.tpotMs, prefill, decode].every((x) => Number.isFinite(x) && x > 0))
    throw new Error("校准值与调度假设不相容");
  return { prefill, decode };
}

export function predictA3(s: A3Scenario, anchor?: A3Anchor) {
  const raw = replay(s);
  const scale = anchor ? calibrate(s, anchor) : { prefill: 1, decode: 1 };
  const elapsedUs = raw.totalPrefill * scale.prefill + raw.totalDecode * scale.decode;
  const ttftUs = raw.ttftUs * scale.prefill;
  const e2eUs = raw.meanPrefill * scale.prefill + raw.meanDecode * scale.decode;
  const service = (s.requests * s.outputTokens * 1e6) / elapsedUs;
  const cards = Math.ceil(s.tp / card.diesPerPhysicalCard);
  return {
    ttftMs: ttftUs / 1000,
    tpotMs: (e2eUs - ttftUs) / (s.outputTokens - 1) / 1000,
    outputPerCard: service / cards,
    outputPerDie: service / s.tp,
    outputPerSecond: service,
    physicalCards: cards,
    elapsedMs: elapsedUs / 1000,
    scale,
    revision: profile.revision,
    status: "experimental" as const,
  };
}
