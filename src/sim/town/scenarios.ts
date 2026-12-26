import { batchRows, type Job } from "../pareto/a3/events";
import { simulatePull } from "../pareto/a3/pdEvents";
import { addresses } from "./demonstration";
import { type MixedLaneStepSnapshot, simulateMixedTrace } from "./mixedTrace";
import type { Reading, Report, Settings, Tick, Voyage } from "./replay";
import { TeachingBlockPool } from "./teachingBlockPool";

const read = (name: string, value: number, unit: string, ok?: boolean): Reading => ({
  name,
  value,
  unit,
  ...(ok === undefined ? {} : { ok }),
});
const limits = { dp: 1, cards: 1, maxSeqs: 2, maxLength: 2048, blockSize: 128, blocks: 32, budget: 2048 };
const flood: Job[] = [
  { arrivalMs: 0, input: 64, output: 16 },
  { arrivalMs: 4, input: 1536, output: 2 },
];
const twins: Job[] = [0, 0].map((arrivalMs) => ({ arrivalMs, input: 1024, output: 3 }));
const owner = (id: number) => String.fromCharCode(65 + id);

// Replay the scheduler's precise reserve/evict order. With one spare page,
// A extends first and B then evicts itself. Without it, B must be evicted
// before A grows. The number in use is identical, but the addresses differ.
function assignPages(pool: TeachingBlockPool, lane: MixedLaneStepSnapshot) {
  const pending = new Set(lane.preemptions);
  const evict = (e: MixedLaneStepSnapshot["preemptions"][number]) => {
    const who = owner(e.evictedReqId);
    if (pool.occupied !== e.laneUsedBefore || pool.table(who).length !== e.evictedBlocks)
      throw Error("抢占前的物理页数与调度记录不符");
    pool.release(who);
    pending.delete(e);
  };
  for (const item of lane.active) {
    for (const e of pending) if (e.triggerReqId === item.id) evict(e);
    if (!pool.reserve(owner(item.id), item.blocks)) throw Error("调度分配超过池容量");
  }
  for (const e of pending) evict(e);
  const tables = lane.active.map(({ id }) => ({ owner: owner(id), pages: pool.table(owner(id)) }));
  const pages = pool
    .snapshot()
    .filter((p) => p.refs > 0)
    .map((p) => p.id);
  if (pages.length !== lane.usedBlocks) throw Error("池中实占与调度记录不符");
  // The snapshot spans the whole step. Only the following boundary sees
  // the pages returned by requests that emitted their last token here.
  for (const item of lane.active) if (item.freedBlocks) pool.release(owner(item.id));
  return { tables, pages };
}
function mixed(budget: number, blocks: number, jobs: Job[], trace: Tick[]) {
  const pool = new TeachingBlockPool(blocks, limits.blockSize);
  const itl = { start: 0, limit: maxItl, intervals: [] as number[] };
  const result = simulateMixedTrace(
    { ...limits, blocks, budget },
    jobs,
    (b) => ({ ms: 2 + batchRows(b) / 32 }),
    {
      onTokenEmit: (id, time, prev) => {
        if (id !== 0) return;
        if (prev === null) itl.start = time;
        else itl.intervals.push(time - prev);
      },
      onStepTrace: ({ startMs, endMs, lanes }) => {
        const lane = lanes[0]!;
        const evicted = lane.evicted.length;
        const label = lane.active
          .map(
            (a) =>
              `${a.id ? "B" : "A"} ${a.phase === "rebuild" ? "重算" : a.phase === "decode" ? "生成" : "填入"} ${a.tokens}`,
          )
          .join(" · ");
        const queued = lane.allWaitingIds ?? lane.waiting;
        const vessels = jobs.map((job, id): Voyage => {
          const work = job.input + job.output - 1;
          const item = lane.active.find((a) => a.id === id);
          if (item) return { work, phase: item.phase, computed: item.prefix, rows: item.tokens };
          // Future arrivals are absent from both lane lists. They have no
          // vessel or allocated pages at this admission boundary.
          const phase = startMs < job.arrivalMs ? "pending" : queued.includes(id) ? "waiting" : "complete";
          return { work, phase, computed: phase === "complete" ? work : 0, rows: 0 };
        });
        trace.push({
          end: endMs,
          rows: lane.scheduledTokens,
          iteration: { start: startMs, index: trace.length, jobs: vessels },
          label: evicted ? `抢占 ${lane.evicted.map((n) => (n ? "B" : "A")).join("、")} · ${label}` : label,
          ...assignPages(pool, lane),
          running: lane.active.length,
          waiting: lane.waiting.length,
          evicted,
        });
      },
    },
  );
  return {
    result,
    itl,
    longest: Math.max(0, ...itl.intervals),
    ttft: result.requests[1]!.ttftMs,
    tpot: result.requests[0]!.tpotMs!,
  };
}
const maxItl = 12,
  maxFirst = 65;
export function floodBudgets() {
  const choices = [];
  for (let budget = 64; budget <= 1536; budget += 32) {
    const { longest, ttft } = mixed(budget, 32, flood, []);
    if (longest <= maxItl && ttft <= maxFirst) choices.push(budget);
  }
  return choices;
}
function rush({ budget }: Settings): Report {
  const trace: Tick[] = [];
  const { itl, longest, ttft, tpot } = mixed(budget, 32, flood, trace);
  return {
    id: 1,
    itl,
    passed: longest <= maxItl && ttft <= maxFirst,
    trace,
    readings: [
      read("短请求最大 ITL", longest, "ms", longest <= maxItl),
      read("长请求 TTFT", ttft, "ms", ttft <= maxFirst),
      read("短请求 TPOT", tpot, "ms"),
    ],
    evidence: [
      "在水轮台看 A 的相邻出词间隔。第一根从首词发出开始计时，超过 12 ms 的柱头变成橙色。",
      "A 在 0 ms 到达，输入 64 词，输出 16 词。B 在 4 ms 到达，输入 1536 词，输出 2 词。",
      "32 块 × 128 词。每步用时 2 + batchRows / 32 ms。缩小预算能缩短 A 的单次停顿，B 的首词却要多等几步。",
    ],
  };
}
function spill({ extra }: Settings): Report {
  const trace: Tick[] = [];
  const { result } = mixed(2048, 16 + extra, twins, trace);
  return {
    id: 2,
    passed: result.preemptions === 0 && result.steps === 3,
    trace,
    readings: [
      read("抢占", result.preemptions, "次", result.preemptions === 0),
      read("两路完成", result.steps, "步", result.steps === 3),
      read("同时占用峰值", result.peakBlocks, "块"),
    ],
    evidence: [
      "两路同时到达，各输入 1024 词、输出 3 词，步预算 2048。首步各占 8 块。",
      "把首词送回模型后，两路都跨过第 1024 个位置。只给一路扩容，另一路仍要让出 8 块并重算。",
    ],
  };
}
export function prefixRun(tokens: 256 | 257, share: boolean) {
  // Same namespace and 256-token warm prefix. Neither private suffix is
  // published before the other request has been admitted.
  const data = Array.from({ length: 256 }, (_, i) => i);
  const pool = new TeachingBlockPool(4);
  const trace: Tick[] = [];
  const mark = (label: string, waiting = 0) => {
    const live = pool.snapshot().filter((p) => p.refs > 0);
    const counts = live.map((p) => p.refs);
    const tables = ["seed", "A", "B"]
      .map((owner) => ({ owner, pages: pool.table(owner).map((id) => addresses[id]!) }))
      .filter((t) => t.pages.length > 0);
    trace.push({
      label,
      end: trace.length + 1,
      pages: live.map((p) => addresses[p.id]!),
      pageRefs: counts,
      tables,
      refs: Math.max(0, ...counts),
      running: tables.length,
      waiting,
    });
  };
  const namespace = "同模型 · 同分词器";
  pool.admit("seed", data, namespace);
  pool.commit("seed");
  mark("预热两个完整块");
  pool.release("seed");
  const a = pool.admit("A", tokens === 257 ? [...data, 601] : data, namespace, share)!;
  mark("A 查表并保留末词计算");
  const b = pool.admit("B", tokens === 257 ? [...data, 817] : data, namespace, share);
  mark(b ? "B 同时入池" : "容量不足，B 等待", b ? 0 : 1);
  const physical = pool.occupied;
  const shared = b ? a.blocks.filter((id) => b.blocks.includes(id)).length : 0;
  pool.commit("A");
  pool.release("A");
  if (!b) pool.admit("B", tokens === 257 ? [...data, 817] : data, namespace, share);
  mark("A 归还，B 独立完成");
  pool.commit("B");
  pool.release("B");
  return { trace, physical, a, b, shared };
}
function prefix({ tokens, share }: Settings): Report {
  const { trace, physical, a, b, shared } = prefixRun(tokens, share);
  // Vary the prompt by one position, holding the cache policy fixed.
  const saved = prefixRun(256, share).a.prefill - a.prefill;
  const fmt = (ids: number[]) => ids.map((i) => `P${addresses[i]}`).join(" → ");
  return {
    id: 3,
    passed: !!b && shared === 2 && saved === 127 && physical <= 4,
    trace,
    readings: [
      read("命中", a.cached, "词", shared === 2),
      read("每路重算", a.prefill, "词", a.prefill === 1),
      read("并发实占", physical, "块", !!b),
      read(saved < 0 ? "相对 256 词多算" : "相对 256 词节省", Math.abs(saved), "词"),
    ],
    evidence: [
      "同一模型已预热 256 词。每块 128 词，两路在私有尾词上分叉。至少保留最后一个位置产生 logits。",
      share
        ? "最多命中 ⌊(N − 1) / 128⌋ × 128。只有已写完的整块能共享。"
        : "关闭共享时，每路都要从头计算。256 词占两块，257 词占三块。",
      `A · ${fmt(a.blocks)}`,
      `B · ${b ? fmt(b.blocks) : "排队，待 A 归还"}`,
      `两表共用 ${shared} 块。页表可以重复引用，容量只收一次。`,
    ],
  };
}
function transfer({ docks }: Settings): Report {
  const base = { dp: 1, cards: 1, maxSeqs: 1, maxLength: 32, budget: 4, blockSize: 2, blocks: 8 };
  const arrivals = Array.from({ length: 3 }, () => ({
    arrivalMs: 0,
    input: 4,
    output: 3,
    prefillTokens: 4,
    payloadBytes: 2 ** 20,
  }));
  const r = simulatePull(arrivals, {
    prefill: { instances: 1, clock: () => ({ ms: 2 }), limits: { ...base, blocks: 2 } },
    decode: { instances: docks, clock: () => ({ ms: 3 }), limits: base },
    clientConcurrency: 4,
    payloadGiBps: 1000 / 1024,
  });
  const times = Array.from(
    new Set(r.requests.flatMap((j) => [j.startMs, j.pEndMs, j.networkStartMs, j.networkEndMs, j.endMs])),
  ).sort((a, b) => a - b);
  const trace = times.slice(1).map((end, i): Tick => {
    const t = times[i]!;
    const held = r.requests.filter((j) => j.startMs <= t && t < j.networkEndMs);
    const moving = held.find((j) => j.networkStartMs <= t);
    const waiting = held.filter((j) => j.pEndMs <= t && t < j.networkStartMs).length;
    const running = r.requests.filter((j) => j.networkEndMs <= t && t < j.endMs).length;
    const label = moving
      ? `搬运 #${moving.id + 1}`
      : waiting
        ? "等待 D 预留"
        : held.length
          ? "P 计算中"
          : "D 生成中";
    return {
      end,
      label,
      waiting,
      running,
      sourceHeld: held.length * 2,
      ...(moving ? { shipment: [moving.networkStartMs, moving.networkEndMs] } : {}),
    };
  });
  return {
    id: 4,
    passed: r.dBlockedMs <= 4,
    trace,
    readings: [
      read("D 阻塞", r.dBlockedMs, "ms", r.dBlockedMs <= 4),
      read("P 末船入场", r.requests[2]!.startMs, "ms"),
      read("全部完成", r.elapsedMs, "ms"),
    ],
    evidence: [
      "三路同时到达，每路 4 → 3 词。P 每步 2 ms，D 每步 3 ms。1 MiB 经串行链路搬运 1 ms。",
      "D 预留成功才拉取，收到确认才释放 P 的两块。D 变慢会连带卡住下一条 P 请求。",
      ...r.requests.map(
        (j) => `船 ${j.id + 1} · P 完成 ${j.pEndMs} → 拉取 ${j.networkStartMs} → 确认 ${j.networkEndMs} ms`,
      ),
    ],
  };
}
export async function simulateGame(settings: Settings): Promise<Report> {
  switch (settings.id) {
    case 1:
      return rush(settings);
    case 2:
      return spill(settings);
    case 3:
      return prefix(settings);
    case 4:
      return transfer(settings);
    case 5:
      return (await import("./firstFault")).investigate(settings);
  }
}
