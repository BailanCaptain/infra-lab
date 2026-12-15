// A deterministic teaching trace. Both the diagrams and the measurement table
// use the same client clock (ms). There is no wall-clock timer or inference API.
export const WINDOW_MS = 2000;
export const SLO_MS = 500;
export const CLIENT_LIMIT = 4;
export const INPUT = [..."窗外的春天像什么"];
export const OUTPUT = [..."像一幅画"];
const arrivals = [0, 200, 400, 600, 900, 1450];
const gaps = [80, 160, 120];

function request(i, sent, start, prefill = 240) {
  const first = start + prefill;
  const tokens = [first];
  for (const gap of gaps) tokens.push(tokens.at(-1) + gap);
  const end = tokens.at(-1);
  const ttft = first - sent;
  return {
    id: "ABCDEF"[i],
    sent,
    start,
    first,
    tokens,
    gaps,
    end,
    ttft,
    prefill,
    wait: start - sent,
    e2e: end - sent,
    tpot: (end - first) / (tokens.length - 1),
  };
}

// Identical work on two execution slots. Timed arrivals leave some client
// slots idle. Closed-loop clients refill their slots on completion.
function simulate(closed) {
  const clients = Array(CLIENT_LIMIT).fill(0);
  const servers = [0, 0];
  return arrivals.map((arrival, i) => {
    const sent = Math.max(closed ? 0 : arrival, clients[0]);
    const item = request(i, sent, Math.max(sent, servers[0]));
    for (const next of [clients, servers]) {
      next[0] = item.end;
      next.sort((a, b) => a - b);
    }
    return item;
  });
}

export function concurrencyAt(rows, time) {
  let running = 0,
    waiting = 0;
  for (const row of rows) {
    if (time < row.sent || time >= row.end) continue;
    if (time < row.start) waiting++;
    else running++;
  }
  return { running, waiting, inflight: running + waiting };
}

function measure(closed) {
  const rows = simulate(closed);
  const done = rows.filter((r) => r.end <= WINDOW_MS);
  const met = done.filter((r) => r.ttft <= SLO_MS);
  const latencies = done.map((r) => r.ttft).sort((a, b) => a - b);
  const rank = (p) => latencies[Math.ceil(p * latencies.length) - 1];
  const seconds = WINDOW_MS / 1000;
  const sum = rows.reduce((n, r) => n + Math.min(WINDOW_MS, r.end) - r.sent, 0);
  const peak = Math.max(...rows.map((r) => concurrencyAt(rows, r.sent).inflight));
  return {
    closed,
    rows,
    done,
    met,
    peak,
    average: sum / WINDOW_MS,
    p50: rank(0.5),
    p95: rank(0.95),
    seconds,
    issued: rows.length / seconds,
    qps: done.length / seconds,
    outputRate: (done.length * OUTPUT.length) / seconds,
    totalRate: (done.length * (INPUT.length + OUTPUT.length)) / seconds,
    goodput: met.length / seconds,
  };
}

export const TIMED = measure(false);
export const CLOSED = measure(true);
// Isolate a prefix-cache hit for C, leaving A and B unchanged. Halving the
// prefill time here is a chosen example, not a prediction for real hardware.
export const CACHED = request(2, TIMED.rows[2].sent, TIMED.rows[2].start, 120);

function memoryBudget(weights) {
  const budget = 24,
    other = 4,
    perRequest = 4,
    bandwidth = 600,
    computeMs = 12;
  const kv = budget - other - weights;
  const transferMs = (weights / bandwidth) * 1000;
  return {
    budget,
    weights,
    other,
    kv,
    perRequest,
    capacity: Math.floor(kv / perRequest),
    bandwidth,
    transferMs,
    computeMs,
    lowerBoundMs: Math.max(transferMs, computeMs),
  };
}
export const MEMORY = [memoryBudget(12), memoryBudget(6)];
