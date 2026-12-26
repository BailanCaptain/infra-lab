import { blockAt, pageRefs, referenceCount, type Study, turnoverAt } from "../../sim/town/demonstration";
import {
  bottleneckAt,
  darkTower,
  districtPhase,
  expertFlow,
  expertWeights,
  intervalMeter,
  pressureAt,
  reservoir,
} from "../../sim/town/equipment";
import { WINDOW_MS } from "../../sim/town/samples";
import { boat, gateLift } from "../../viz2d/town/mechanisms";
import type { Probe } from "../../viz2d/town/probe";
import { actAt, chapterAt, chapterStep } from "./course";
import { courtName } from "./courts";
import { readings } from "./readings";

const lights = { outside: "窗外", waiting: "排队", running: "执行中", met: "已达标", late: "超时完成" };
const workers = ["刻工", "天文学者", "水位琴实验员", "司钟员", "锻工", "摆渡船夫", "水位工程师", "守望员"];
export function firstError(logs: readonly string[] | undefined, rank: number) {
  return logs?.filter((line) => line.includes(`[Rank ${rank}]`) && line.includes(" ERROR ")).sort()[0];
}

export function errorStamp(line: string) {
  return `${line.slice(11, 23)} · ${line.includes("EI0006") ? "EI0006" : "NPU OOM"}`;
}
export function inspectReading(hit: Probe, time: number, scene?: Study, logs?: readonly string[]) {
  const { chapter: n, index: i } = hit;
  const chapter = chapterAt(n);
  const active = scene?.act === chapter.act ? scene : undefined;
  const phase = active?.chapter === n && !active.lesson && !active.game ? active.phase : chapterStep(n);
  const s: Study = {
    act: chapter.act,
    chapter: n,
    phase,
    progress: active?.progress ?? districtPhase(chapter.act, time),
  };
  const step = actAt(chapter.act).steps[phase]!;
  const basic = {
    label: courtName(n),
    fact: chapter.oneLineInsight,
    formula: step.subtitle,
    source: chapter.id,
    value: readings(s)
      .at(-1)!
      .values.join(" · ")
      .replace(/-(?=\d)/g, "−"),
  };
  const game = scene?.game;
  const tick = game?.tick;
  if (hit.kind === "attendant")
    return { ...basic, label: `${workers[i]} · ${basic.label}`, value: chapter.shortTitle ?? chapter.title };
  if (hit.kind === "expert") {
    const weight = expertWeights[i];
    const { route, fire, merge } = expertFlow(s.progress);
    const state =
      route === 0
        ? "待路由"
        : !weight
          ? "旁路未启动"
          : merge === 1
            ? "已合并"
            : merge > 0
              ? "合并输出"
              : fire > 0
                ? "处理词元"
                : "已选中";
    return {
      ...basic,
      label: `专家 E${i + 1} · ${state}`,
      value: weight ? `选中 · 输出权重 ${weight}` : "未入选 · 本次不计算",
      fact: "这个词元送往 E2 和 E5。两路各自处理完整输入，回流时再加权。",
      formula: "Y = 残差 + 0.61 × E2(X) + 0.39 × E5(X)。八个接口中另有一个入口和一个合流口。",
    };
  }
  if (hit.kind === "mill") {
    const { elapsed, ready } = bottleneckAt(s.progress);
    const ms = i === 0 ? 1 : 4;
    const state = ready[i] ? "完成" : elapsed >= 2 ? "等计算" : elapsed >= ms ? "等访存" : "搬运与计算";
    return {
      ...basic,
      label: `${ms * 100} GFLOP · ${state}`,
      value: `访存 2 ms · 计算 ${ms} ms`,
      fact: `两路货箱均搬 1 GB。铜轮前的刻度每格代表计算 1 ms。这一路的下界由${i ? "算力" : "带宽"}决定。`,
      formula: `1 GB ÷ 500 GB/s = 2 ms。${ms * 100} GFLOP ÷ 100 TFLOP/s = ${ms} ms。完全重叠仍需 ${Math.max(2, ms)} ms。`,
    };
  }
  if (hit.kind === "tower") {
    const status = darkTower(active, i) ? "熄灭" : "亮灯";
    const label = `Rank ${i} · ${status}`;
    if (game?.id === 5) {
      const line = firstError(logs, i);
      return {
        ...basic,
        label,
        value: line ? errorStamp(line) : tick!.label,
        fact: "核对每张卡在原始启动中的第一条异常，以设备时间戳为准。",
        formula: line ?? step.subtitle,
      };
    }
    const r = reservoir(active);
    return {
      ...basic,
      label,
      value: `录图需要 ${r.graph[i]} GiB · 余 ${r.margin.toFixed(2)} GiB`,
      formula:
        "录图能否完成取决于所需空间是否超出 60.96 × (1 − u)。本幕用 EI0002 说明执行超时，排障关卡另用 EI0006 建链超时日志。",
    };
  }
  if (hit.kind === "buoy") {
    const m = pressureAt(active, s.progress, i);
    if (m) {
      const { row } = m;
      const stamp = s.progress * WINDOW_MS;
      const state = stamp < row.sent && stamp < WINDOW_MS ? "待发" : lights[m.state];
      return {
        ...basic,
        label: `航标 ${row.id} · ${state}`,
        value: stamp >= row.first ? `首词 ${row.ttft} ms` : `等待首词 · ${Math.round(m.ttft)} ms`,
        fact: `发送 ${row.sent} ms，首词 ${row.first} ms，完成 ${row.end} ms。`,
        formula: "TTFT = 首词时刻 − 实际发出时刻。末词不晚于 2000 ms 且首词时延至多 500 ms 才算达标。",
      };
    }
  }
  if (hit.kind === "side") {
    const id = 16 + i;
    const owner = tick?.tables?.find((t) => t.pages.includes(id))?.owner;
    return {
      ...basic,
      label: `外接池 ${i + 1} · P#${id}`,
      value:
        game?.id !== 2 || game.settings.extra <= i ? "未接通" : owner ? `请求 ${owner} · 已分配` : "空闲",
      formula: "两路各自占满 8 个块。两路下一次都要写入第 1025 个位置，每路都需要一个新块。",
    };
  }
  if (hit.kind === "crystal") {
    const id = blockAt[i]!;
    const refs = pageRefs(active, id);
    const owners = tick?.tables
      ?.filter((t) => t.pages.includes(id))
      .map((t) => t.owner)
      .join("、");
    return {
      ...basic,
      label: `沉降晶格 · P#${id}`,
      value: `${owners || (refs ? "已分配" : "空闲")} · ref = ${refs}`,
      fact:
        game?.id === 4
          ? "P 端的物理块必须等到 D 端拉取确认后才归还。本关每块 2 词。"
          : "块地址由块表提供。每块容纳 128 个词元的 KV，最后一块可以没有写满。",
      formula:
        "logical = ⌊position / block_size⌋　offset = position mod block_size　physical = block_table[logical]。计数归零后才可回收此块。",
    };
  }
  if (hit.kind === "boat") {
    const lane = Math.floor(i / 3);
    const { cargo, id } = boat(lane, i % 3, time, scene);
    const label = `${lane ? "东闸" : "西闸"} · 请求 ${id || `筏 ${(i % 3) + 1}`}`;
    const job = tick?.iteration?.jobs[lane];
    if (job && game) {
      const step = tick!.iteration!;
      const phase =
        game.now >= tick!.end
          ? "完成"
          : {
              prefill: "填入",
              decode: "生成",
              rebuild: "抢占后重算",
              waiting: "排队",
              pending: "待到达",
              complete: "完成",
            }[job.phase];
      return {
        ...basic,
        label,
        value: `${phase} · 本步 ${job.rows} 词`,
        fact: "两闸各跟踪一条请求。按已计算的位置推进，末词不再送回模型。",
        formula: `第 ${step.index + 1} 步，共 ${tick!.rows} 词。用时 2 + ${tick!.rows} ÷ 32 = ${(tick!.end - step.start).toFixed(2)} ms。`,
      };
    }
    const owner = turnoverAt(s.progress);
    const stage = !id
      ? "独立进闸"
      : id === "B" && owner !== "B"
        ? "离闸"
        : id === "C"
          ? "继续解码"
          : id === "D"
            ? owner === "D"
              ? "补位运行"
              : "等待预算"
            : "运行中";
    return {
      ...basic,
      label,
      value: `${cargo} 箱 · ${stage}`,
      fact: "箱数表示请求长度差异。每一步都能补位，长请求不必等同批的短请求一起结束。",
      formula: "接纳 D 需同时满足剩余词元预算、最大并发和空闲块数。教学样本在 B 归还独占块后满足这三项。",
    };
  }
  if (hit.kind === "gate")
    return {
      ...basic,
      label: ["主闸 · Running", "候闸 · Waiting", "回流 · Preempt"][i]!,
      value: `闸门开度 ${Math.round(100 * gateLift(i, time, active))}%${tick ? ` · ${[tick.running, tick.waiting, tick.evicted][i] ?? 0} 路` : ""}`,
      fact: [
        "已接纳的请求参与当前迭代。",
        "预算或容量不足时，请求在这里等待。",
        "容量不足可能触发抢占。释放物理块后，后续需要重算。",
      ][i]!,
      formula:
        "scheduled_tokens ≤ token_budget，running ≤ max_num_seqs。闸门开度表示放行节奏，抢占数以调度事件为准。",
    };
  if (n === 19) {
    if (game?.id === 2 && tick?.tables)
      return {
        ...basic,
        value: tick.tables
          .map(
            (t) =>
              `${t.owner} · ${t.pages
                .slice(7)
                .map((id) => `P${id}`)
                .join(" → ")}`,
          )
          .join("　"),
        formula:
          "每路上端接第 9 个逻辑块，下端接第 8 个逻辑块。P16、P17 在外接池。抢占时归还被抢请求的整张表，另一张表地址不变。",
      };
    if (tick?.tables)
      return {
        ...basic,
        value: tick.tables.map((t) => `${t.owner} → [${t.pages.join(", ")}]`).join(" · "),
        formula: "同一物理地址在多张表中出现时，计入实际池容量一次。",
      };
    return {
      ...basic,
      value: "L#0 → P#4 · L#1 → P#1",
      formula: "A = [4, 1, 3]，B = [4, 1, 5]。前两块各 128 个词元，独立后缀分别为 96 和 64 个词元。",
    };
  }
  if (n === 21) {
    const count = game?.id === 3 ? Math.floor((game.settings.tokens - 1) / 128) * 128 : 256;
    return {
      ...basic,
      value: `${game?.id === 3 && !game.settings.share ? 0 : count} tokens · ref = ${active?.phase === 1 ? referenceCount(active) : 2}`,
    };
  }
  if (n === 20) {
    const m = intervalMeter(active);
    if (m && hit.kind === "interval") {
      const ms = m.levels[i]!;
      const state = i < m.done ? "已完成" : ms > 0 ? "计时中" : "等待";
      return {
        ...basic,
        label: `水轮台 · 第 ${i + 1} 间隔`,
        value: `${state} · ${Number(ms.toFixed(2))} ms`,
        fact: "从左向右，每根铜针记录前后两个词的发出时间差，第一根在发出首词时开始计时。",
        formula: `ITL = t${i + 2} − t${i + 1}。超过${game ? "关卡上限" : "短请求基线峰值"} ${m.limit} ms 后柱头转为橙色。`,
      };
    }
    return {
      ...basic,
      value: game?.id === 1 ? `${tick?.rows} / ${game.settings.budget} 词` : "256 / 步 · ITL 19 → 80 ms",
    };
  }
  if (n === 35 && game?.id === 4)
    return {
      ...basic,
      value: `${tick!.label} · P 保留 ${tick!.sourceHeld} 块`,
      formula: "每条请求在 P 端暂占 4 ÷ 2 = 2 块。D 端预留成功才开始拉取，确认后 P 端释放。",
    };
  if (n === 37) {
    const r = reservoir(active);
    return {
      ...basic,
      value: `${r.visible} GiB · u = ${r.utilization} · 余 ${r.margin.toFixed(2)} GiB`,
      formula: `KV = 60.96 × u − 5.2 − 28 − 13.4 = ${r.kv.toFixed(2)} GiB。石层由下到上是运行时、权重、激活。浮标上方保留 60.96 × (1 − u) 用于录图。`,
    };
  }
  return basic;
}
