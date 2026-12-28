// One deterministic classroom clock in milliseconds. Recompute on input,
// never during a canvas frame. A slot models a full request without batching.
export const WINDOW_MS = 2000;
export const SLO_MS = 500;
const arrivals = [0, 200, 400, 600, 900, 1450];
const gaps = [80, 160, 120];
const tokenMs = 30;

export const defaults = {
  request: { wait: 200, input: 8, hit: 50 },
  network: { ranks: 2, payload: 50, rate: 200 },
  hardware: { size: 12, bits: 16, context: 16384, bandwidth: 600 },
  benchmark: { limit: 4, rate: 3, input: 8, output: 4, closed: false },
};

export type Inputs = typeof defaults;
export type LessonTrace =
  | { key: "request"; sample: ReturnType<typeof latency> }
  | { key: "network"; sample: ReturnType<typeof ring> }
  | { key: "hardware"; sample: ReturnType<typeof memoryBudget> }
  | { key: "benchmark"; sample: ReturnType<typeof measure> };
export function latency({ wait, input, hit }: Inputs["request"]) {
  const cached = (input * hit) / 100;
  const cold = input * tokenMs;
  const prefill = (input - cached) * tokenMs;
  const ttft = wait + prefill;
  const baseline = wait + cold;
  return {
    wait,
    input,
    hit,
    cached,
    cold,
    prefill,
    ttft,
    baseline,
    saved: cold - prefill,
    reduction: baseline > 0 ? (100 * (cold - prefill)) / baseline : 0,
  };
}

// One representative integer per equal shard. In ring step k, rank r pulls
// the previous rank's partial shard. Read a snapshot before committing a round.
export function ring({ ranks, payload, rate }: Inputs["network"]) {
  const chunk = payload / ranks;
  const roundMs = (chunk * 8) / rate;
  const n = ranks - 1;
  const rounds = 2 * n;
  const volume = rounds * chunk;
  const grid = Array.from({ length: ranks }, (_, r) =>
    Array.from({ length: ranks }, (_, j) => 3 + r * 2 - (j % 2) + 2 * Math.floor(j / 2)),
  );
  const frames: (number | null)[][][] = [grid];
  const sends = [];
  for (let step = 0; step < rounds; step++) {
    const prev = frames.at(-1)!;
    const next = prev.map((row) => row.slice());
    // Start one shard behind the rank. At step n the complete local
    // shard is next to send. Keep the dividend positive when wrapping.
    const shards = Array.from({ length: ranks }, (_, r) => (r + n + ranks - step) % ranks);
    sends.push(shards);
    for (let r = 0; r < ranks; r++) {
      const dest = (r + 1) % ranks;
      const j = shards[r]!;
      if (step < n) {
        next[dest]![j] = next[dest]![j]! + prev[r]![j]!;
        next[r]![j] = null;
      } else {
        next[dest]![j] = prev[r]![j]!;
      }
    }
    frames.push(next);
  }
  return {
    ranks,
    payload,
    rate,
    chunk,
    roundMs,
    frames,
    sends,
    rounds,
    totalMs: (volume * 8) / rate,
    volume,
  };
}

// A hypothetical dense model. Keep the KV layout independent of weight
// quantization. All capacities here are binary GiB, not decimal GB.
export function memoryBudget({ size, bits, context, bandwidth }: Inputs["hardware"]) {
  const budget = 24,
    other = 4,
    computeMs = 12;
  const weights = (size * bits) / 16;
  const used = weights + other;
  const deficit = Math.max(used - budget, 0);
  const kv = Math.max(budget - used, 0);
  const perRequest = context / 4096; // 32 layers × 16 heads × 128 × K,V × 2 bytes
  const transferMs = (weights * 1000) / bandwidth;
  return {
    size,
    bits,
    context,
    bandwidth,
    budget,
    weights,
    other,
    kv,
    deficit,
    perRequest,
    capacity: Math.floor(kv / perRequest),
    transferMs,
    computeMs,
    lowerBoundMs: Math.max(transferMs, computeMs),
  };
}

export function concurrencyAt(rows: readonly { sent: number; start: number; end: number }[], time: number) {
  let running = 0,
    waiting = 0;
  for (const row of rows) {
    if (time < row.sent || time >= row.end) continue;
    if (time < row.start) waiting++;
    else running++;
  }
  return { running, waiting, inflight: running + waiting };
}

export function measure({ limit, rate, input, output, closed }: Inputs["benchmark"]) {
  const safeLimit = Math.max(1, Math.trunc(limit));
  const safeRate = Math.max(0, rate);
  const safeInput = Math.max(0, input);
  const safeOutput = Math.max(1, Math.trunc(output));
  const seconds = WINDOW_MS / 1000;
  const clients = new Array<number>(safeLimit).fill(0);
  const servers: [number, number] = [0, 0];
  const rows = [];
  const intervals = Array.from({ length: safeOutput - 1 }, (_, j) => gaps[j % gaps.length]!);
  const prefill = safeInput * tokenMs;
  const planned = Math.floor(safeRate * seconds);
  // Both modes submit the same finite batch. Replay the burst pattern at
  // the requested rate. A full client window delays actual transmission.
  for (let i = 0; i < planned; i++) {
    const target = Math.floor(i / arrivals.length) * WINDOW_MS + arrivals[i % arrivals.length]!;
    const arrival = closed ? 0 : Math.round((target * arrivals.length) / Math.max(1, planned));
    const sent = Math.max(arrival, clients[0]!);
    const slot = servers[0] <= servers[1] ? 0 : 1;
    const start = Math.max(sent, servers[slot]);
    const first = start + prefill;
    const tokens = [first];
    for (const gap of intervals) tokens.push(tokens.at(-1)! + gap);
    const end = tokens.at(-1)!;
    clients[0] = servers[slot] = end;
    clients.sort((a, b) => a - b);
    rows.push({
      id: i < 26 ? String.fromCharCode(65 + i) : `R${i + 1}`,
      slot,
      sent,
      start,
      first,
      end,
      tokens,
      wait: start - sent,
      prefill,
      gaps: intervals,
      ttft: first - sent,
      tpot: safeOutput > 1 ? (end - first) / (safeOutput - 1) : 0,
      e2e: end - sent,
    });
  }
  const sent = rows.filter((r) => r.sent < WINDOW_MS);
  const done = sent.filter((r) => r.end <= WINDOW_MS);
  const sorted = [...done].sort((a, b) => a.ttft - b.ttft);
  const met = sorted.filter((r) => r.ttft <= SLO_MS);
  const rank = (p: number) => sorted[Math.ceil(p * sorted.length) - 1]?.ttft ?? null;
  const area = sent.reduce((sum, r) => sum + Math.min(WINDOW_MS, r.end) - r.sent, 0);
  const peak = sent.length > 0 ? Math.max(...sent.map((r) => concurrencyAt(sent, r.sent).inflight)) : 0;
  const at500 = concurrencyAt(sent, 500);
  const qps = done.length / seconds;
  return {
    closed,
    limit: safeLimit,
    rate: safeRate,
    input: safeInput,
    output: safeOutput,
    rows,
    sent,
    done,
    sorted,
    met,
    peak,
    at500,
    average: area / WINDOW_MS,
    p50: rank(0.5),
    p95: rank(0.95),
    seconds,
    issued: sent.length / seconds,
    qps,
    outputRate: qps * safeOutput,
    totalRate: qps * (safeInput + safeOutput),
    goodput: met.length / seconds,
  };
}
