import type { GameId, Report, Tick } from "../../sim/town/replay";

export const challenges = [
  {
    id: 1,
    title: "晚高峰洪峰保卫战",
    tag: "步预算",
    chapter: 17,
    phase: 2,
    downstream: 22,
    goal: "把短请求最大词间隔压到 12 ms 以内，同时让长请求在 65 ms 内吐出首词。",
    path: [17, 20, 22],
  },
  {
    id: 2,
    title: "十六格晶格池抢占与 +2 外接池博弈",
    tag: "物理页",
    chapter: 18,
    phase: 0,
    downstream: 22,
    goal: "用尽可能少的外接池槽，让两个请求在三步内都生成完毕，且不发生抢占。",
    path: [18, 19, 22],
  },
  {
    id: 3,
    title: "多写一个词，反而少算 127 个词",
    tag: "前缀",
    chapter: 21,
    phase: 1,
    downstream: 18,
    goal: "在四块物理页内同时接纳两路请求，共享两个完整块，让每路只重算一词。",
    path: [21, 19, 18],
  },
  {
    id: 4,
    title: "东岸堵船，西岸憋池",
    tag: "PD 背压",
    chapter: 35,
    phase: 5,
    downstream: 18,
    goal: "只调 D 码头数量，把三条船累计等待 D 预留的时间压到 4 ms 以内。",
    path: [35, 18],
  },
  {
    id: 5,
    title: "萤火夜四座灯塔，谁最先熄灭",
    tag: "首错",
    chapter: 40,
    phase: 1,
    downstream: 37,
    goal: "对齐四卡报错时间，找出首错卡与故障阶段。保留四卡和录图，调节水闸后重启。",
    path: [40, 37, 38],
  },
] as const;
export function challenge(id: GameId) {
  return challenges[id - 1]!;
}
export const faults = [
  ["A", "集合通信链路超时"],
  ["B", "录图期显存不足"],
  ["C", "加载模型时权重溢出"],
  ["D", "流水切分导致缓存不足"],
] as const;
export const gameSeconds = 8;

// The shortest PD transfer occupies only part of a second on the playback
// clock. Resolve stop points from this run, before converting to screen time.
export function keyMoments({ id, trace, itl, passed }: Report) {
  const end = trace.at(-1)!.end;
  const moments: { site: number; label: string; time: number }[] = [];
  function at(site: number, label: string, stamp: number) {
    moments.push({ site, label, time: (stamp / end) * gameSeconds });
  }
  function during(site: number, label: string, match: (tick: Tick) => boolean) {
    const i = trace.findIndex(match);
    if (i < 0) return;
    at(site, label, ((trace[i - 1]?.end ?? 0) + trace[i]!.end) / 2);
  }
  switch (id) {
    case 1: {
      if (!itl) break;
      const i = itl.intervals.indexOf(Math.max(...itl.intervals));
      const emitted = itl.intervals.slice(0, i + 1).reduce((t, d) => t + d, itl.start);
      at(20, "回看最长出词间隔", emitted);
      break;
    }
    case 2:
      if (passed) during(18, "回看两路同时扩容", (t) => t.pages?.length === 18);
      else during(18, "回看首次抢占", (t) => !!t.evicted);
      break;
    case 3:
      during(
        18,
        "回看第二路入池判定",
        (t) => t.tables?.[0]?.owner === "A" && (t.running === 2 || t.waiting === 1),
      );
      break;
    case 4:
      during(35, "回看码头等待", (t) => !!t.waiting);
      during(35, "回看首船渡溪", (t) => !!t.shipment);
      break;
    case 5:
      during(40, "回看首错熄灯", (t) => t.outage !== undefined);
      if (passed) at(40, "检查重启结果", end);
  }
  return moments;
}
