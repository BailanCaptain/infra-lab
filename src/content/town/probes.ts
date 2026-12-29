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
import { signs, siteOf } from "./catalogue";
import { actAt, chapterAt, chapterStep } from "./course";
import { courtName } from "./courts";
import { readings } from "./readings";

const anchorReadings: Readonly<Record<string, readonly [string, string]>> = {
  "layer-execution-and-kv-ownership": [
    "三轴解耦",
    "拆清物理权重层、前向执行步与独立 KV 所有权，核对循环层、CED 与定长递推态。",
  ],
  "v034-release-baseline": ["版本迁移", "对照 v0.34.0 与 main 的参数和执行路径，核验旧启动命令。"],
  "ascend-warmup-config-67c96ed9ab5c": ["启动预热", "在 NPU Worker 接收请求前配置预热任务。"],
  "ascend-compilation-config-96a1ca690f23": ["图编译", "集中配置昇腾图编译与 FX 算子融合。"],
  "xlite-graph-config-cd5386561912": ["Xlite 图执行", "配置 Xlite 图执行路径，先核对硬件与 Worker 支持。"],
  "mc2-comm-alg-c644846386be": ["MC2 通信算法", "为专家分发与回收选择全连接或分层通信算法。"],
  "enable-prefill-mc2-82966213202e": ["预填充 MC2", "按批次词元预算预留 MC2 缓冲区，扩大预填充可用范围。"],
  "enable-shared-expert-dp-e8a35741ca23": ["共享专家副本", "开启 EP 且 TP > 1 时，可按 DP 复制共享专家。"],
  "kv-trace-7927dd9521ca": ["KV 追踪", "记录 KV 缓存诊断信息，仅 v0.34.0 支持该配置。"],
  "sparse-kv-offload-config-81220056e53e": [
    "稀疏 KV 卸载",
    "把稀疏注意力的 KV 数据卸载到主机内存，减轻显存压力。",
  ],
  "runtime-config-path-e23e596c2a2e": [
    "运行时配置路径",
    "指定 Runtime Guard 读取的配置文件，热重载需另行开启。",
  ],
  "rl-config-53bb8010d58c": ["强化学习推理", "配置强化学习推理模式与训推一致性选项。"],
};

const lights = { outside: "窗外", waiting: "排队", running: "执行中", met: "已达标", late: "超时完成" };
const workers = ["刻工", "天文学者", "水位琴实验员", "司钟员", "锻工", "摆渡船夫", "水位工程师", "守望员"];

export function inspectReading(
  hit: Probe,
  time: number,
  scene?: Study,
  page?: { readonly title?: string; readonly summary?: string } | null,
) {
  if (hit.kind === "anchor") {
    const site = siteOf(hit);
    const reading = anchorReadings[site.id];
    const paramName =
      site.kind === "param_valve" ? site.id.replace(/-[a-f0-9]{12}$/, "").replaceAll("-", "_") : null;
    const label = reading?.[0] ?? page?.title ?? paramName ?? site.id;
    const fact =
      reading?.[1] ??
      page?.summary ??
      (paramName
        ? `参数阀 ${paramName}（隶属 #${site.chapter} ${courtName(site.chapter)}，见藏书亭正文）`
        : `${signs[site.kind]} ${site.id}（隶属 #${site.chapter} ${courtName(site.chapter)}）`);
    return {
      label,
      fact,
      source: site.id,
      formula: fact,
      value: paramName ?? (site.kind === "archive_board" ? "实测档案基线" : "v0.34.0 → main"),
    };
  }
  const { chapter: n, index: i } = hit;
  const chapter = chapterAt(n);
  const active = scene?.act === chapter.act ? scene : undefined;
  const activeStepMatchesChapter =
    active !== undefined &&
    !active.lesson &&
    (actAt(chapter.act).steps[active.phase]?.chapters.includes(n) ?? false);
  const activeLessonMatchesChapter = active?.lesson !== undefined && active.chapter === n;
  const phase = activeStepMatchesChapter ? active.phase : chapterStep(n);
  const s: Study = {
    act: chapter.act,
    chapter: n,
    phase,
    progress:
      activeStepMatchesChapter || activeLessonMatchesChapter
        ? active.progress
        : districtPhase(chapter.act, time),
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
    const r = reservoir(active);
    return {
      ...basic,
      label: `Rank ${i} · ${status}`,
      value: `录图需要 ${r.graph[i]} GiB · 余 ${r.margin.toFixed(2)} GiB`,
      formula:
        "录图可用余量 = F − u × T（净卡 F = T = 60.96 GiB 假设下即 60.96 × (1 − u)）。本幕用 EI0002 说明等待首错死卡引发的次生超时。",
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
    return {
      ...basic,
      label: `外接池 ${i + 1} · P#${id}`,
      value: "待接通 · 扩展显存槽",
      formula: "当基础 16 格晶格池满载时，可通过扩容物理块槽位缓解抢占压力。",
    };
  }
  if (hit.kind === "crystal") {
    const id = blockAt[i]!;
    const refs = pageRefs(active, id);
    return {
      ...basic,
      label: `沉降晶格 · P#${id}`,
      value: `${refs ? "已分配" : "空闲"} · ref = ${refs}`,
      fact: "4×4 实景池展示 20 槽教学账本的前 16 个物理帧（末段 4 空槽在池外）；每块存 128 词 KV，最后一块可未写满。",
      formula:
        "logical = ⌊position / block_size⌋　offset = position mod block_size　physical = block_table[logical]。公共前缀块 ref = 2，归零后才可回收。",
    };
  }
  if (hit.kind === "boat") {
    const lane = Math.floor(i / 3);
    const { cargo, id } = boat(lane, i % 3, time, scene);
    const label = `${lane ? "东闸" : "西闸"} · 请求 ${id || `筏 ${(i % 3) + 1}`}`;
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
      value: `闸门开度 ${Math.round(100 * gateLift(i, time, active))}%`,
      fact: [
        "已接纳的请求参与当前迭代。",
        "预算或容量不足时，请求在这里等待。",
        "容量不足触发抢占释放物理块；v0.34.0 默认路径一旦本步发生抢占，按重算恢复且当步跳过接纳新 Waiting 请求。",
      ][i]!,
      formula:
        "scheduled_tokens ≤ token_budget，running ≤ max_num_seqs。本步无抢占时余量再纳 Waiting，抢占数以调度事件为准。",
    };
  if (n === 19) {
    return {
      ...basic,
      value: "L#0 → P#4 · L#1 → P#1",
      formula: "A = [4, 1, 3]，B = [4, 1, 5]。前两块各 128 个词元，独立后缀分别为 96 和 64 个词元。",
    };
  }
  if (n === 21) {
    return {
      ...basic,
      value: `256 tokens · ref = ${active?.phase === 1 ? referenceCount(active) : 2}`,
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
        formula: `ITL = t${i + 2} − t${i + 1}。超过短请求基线峰值 ${m.limit} ms 后柱头转为橙色。`,
      };
    }
    return { ...basic, value: "256 / 步 · ITL 19 → 80 ms" };
  }
  if (n === 37) {
    const r = reservoir(active);
    return {
      ...basic,
      value: `${r.visible} GiB · u = ${r.utilization} · 余 ${r.margin.toFixed(2)} GiB`,
      formula: `KV = 60.96 × u − 5.2 − 28 − 13.4 = ${r.kv.toFixed(2)} GiB。石层由下到上是运行时、权重、激活；录图可用余量 = F − u × T（净卡 F = T = 60.96 GiB 下为 60.96 × (1 − u)）。`,
    };
  }
  return basic;
}
