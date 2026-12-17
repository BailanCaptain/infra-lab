import { benchmarkScenes } from "./workshop-benchmark.js";
import { hardwareScenes, networkScenes, requestScenes } from "./workshop-devices.js";
import { Drawing } from "./workshop-drawing.js";
import { defaults, latency, measure, memoryBudget, ring, WINDOW_MS } from "./workshop-sample.js";

const fmt = (n) => Number(n.toFixed(2));
const range = (key, label, unit, min, max, step = 1) => ({ key, label, unit, min, max, step });
const choice = (key, label, unit, values) => ({ ...range(key, label, unit, 0, values.length - 1), values });
const inputSize = range("input", "输入长度", "词元", 4, 64, 4);
const phase = (label, title, caption, subtitle, practice) => ({ label, title, caption, subtitle, practice });

// Each control, instrument, caption and trace table reads the same snapshot.
export const LESSONS = {
  request: {
    title: "复用前缀，首词能快多少",
    calculate: latency,
    controls: [
      range("wait", "排队时间", "ms", 0, 800, 20),
      inputSize,
      range("hit", "前缀命中", "%", 0, 75, 25),
    ],
    preset: { key: "hit", target: 0, other: 50, label: "关闭复用", opposite: "复用一半" },
    metric: (s) => ["首词 TTFT", s.ttft, "ms"],
    scenes: requestScenes,
    phases: [
      phase(
        "等待拆分",
        "等到首词的时间都花在计算上吗？",
        (s) => `排队 ${s.wait} 毫秒，预填充 ${s.prefill} 毫秒，首词共等了 ${s.ttft} 毫秒。`,
        "从客户端实际发出请求起算，到收到第一个有效输出片段为止。本例只保留排队和预填充两项，省略网络、分词与封装时间。上排始终使用相同长度、无复用的输入。",
        "拖动排队时间。两条时间线会同步变长，缓存省下的绝对时间保持不变。实机要同步记录请求时间和服务端等待队列。",
      ),
      phase(
        "复用前缀",
        "缓存命中了哪些输入位置？",
        (s) =>
          s.hit
            ? `前 ${s.cached} 个位置直接复用 KV，后 ${s.input - s.cached} 个位置仍需计算。`
            : "没有命中前缀。提高命中率，观察还要计算多少位置。",
        "蓝色是可以复用的连续前缀，橙色是仍需处理的位置。这里用每个新位置 30 毫秒的线性算例，假设命中部分已按块对齐，忽略查找和传输。真实预填充可并行，复用比例不能直接换算为加速比。",
        "保持排队时间不变，改变输入长度。对照命中前后的首词时延。真实后缀还要读取已有 KV。",
      ),
      phase(
        "实际收益",
        "预填充时间减半，首词会早一半吗？",
        (s) => `省下 ${s.saved} 毫秒。预填充缩短 ${s.hit}%，首词时延缩短 ${fmt(s.reduction)}%。`,
        "用省下的预填充时间除以未命中时的首词总时延。橙色是排队，绿色是剩余预填充，蓝色是省下的时间。比较三行时只有排队时长变化。",
        "先把命中率设为 50%，再把排队时间从 0 拉到 800 毫秒。若长队列占据了大部分时间，需要排查调度与负载。",
      ),
    ],
    links: [
      ["request-overview", "从输入到首词"],
      ["request-journey", "追踪一次聊天请求"],
      ["prefix-caching", "前缀怎样复用"],
      ["request-call-chain", "沿代码走完七站"],
    ],
  },
  network: {
    title: "多卡求和，传输要多久",
    calculate: ring,
    controls: [
      choice("ranks", "参与卡数", "张", [2, 4, 8]),
      range("payload", "每卡消息", "MB", 10, 200, 10),
      choice("rate", "单向带宽", "Gbit/s", [25, 50, 100, 200, 400, 800]),
    ],
    preset: {
      key: "rate",
      target: (v) => Math.max(25, v / 2),
      other: 200,
      label: "带宽减半",
      opposite: "切到 200 Gbit/s",
    },
    metric: (s) => ["传输下界", s.totalMs, "ms"],
    scenes: networkScenes,
    phases: [
      phase(
        "等分消息",
        "环形求和时，每轮要发多大的分片？",
        (s) =>
          `${s.ranks} 张卡把各自的 ${s.payload} MB 等分，每片 ${fmt(s.chunk)} MB，传一片需 ${s.roundMs} 毫秒。`,
        "用环形 All-Reduce 做逐元素求和。R 是参与者编号，S 是分片编号。每格只展示该分片的一个代表值，同一列才能相加。MB 和 Gbit 均采用十进制。",
        "先固定消息大小和单向有效带宽，只改变卡数。观察分片变小后，通信轮数怎样变化。",
      ),
      phase(
        "分片归约",
        "为什么每张卡只保留一片总和？",
        (s) => `相邻卡同时传输，经过 ${s.ranks - 1} 轮，每张卡各得一片总和。每轮耗时 ${s.roundMs} 毫秒。`,
        "每轮从上一张卡收到部分和，加上本卡的对应分片，再传给下一张卡。图中仅显示继续参与归约的值。单轮理想耗时等于每片 MB 数乘 8 再除以单向 Gbit/s，单位为毫秒。",
        "两卡默认样本中，R0 算 3 + 5，R1 算 2 + 4。四卡和八卡也沿同一逻辑环接力，不代表真实链路拓扑。",
      ),
      phase(
        "收齐分片",
        "每卡为什么还需要再传一轮或多轮？",
        (s) => `${s.rounds} 轮合计，每卡发送 ${fmt(s.volume)} MB，理想传输时间约 ${s.totalMs} 毫秒。`,
        "各卡传递已求和的片段，收到后保留并继续转发，不再相加。共需 2 × (卡数 − 1) 轮。这里只计数据传输，假设各链路并行，不含启动延迟、排队、同步和计算。",
        "改变带宽，再核对每卡的最终一行。时间变化，求和结果保持不变。实机要固定消息大小、数据类型、通信组和拓扑。",
      ),
    ],
    links: [
      ["collective-communication", "看懂集合通信"],
      ["cann-hccl", "从 HCCL 到物理链路"],
      ["cluster-infrastructure-and-storage", "走进机柜和交换网络"],
    ],
  },
  hardware: {
    title: "显存能装多少，带宽能搬多快",
    calculate: memoryBudget,
    controls: [
      range("size", "16 位权重", "GiB", 4, 32, 4),
      choice("bits", "存储精度", "位", [4, 8, 16]),
      choice("context", "每条上下文", "词元", [4096, 8192, 16384, 32768, 65536]),
      range("bandwidth", "读带宽", "GiB/s", 200, 1600, 100),
    ],
    preset: { key: "bits", target: 8, other: 16, label: "切到 8 位", opposite: "切到 16 位" },
    metric: (s) => (s.deficit ? ["超出预算", s.deficit, "GiB"] : ["KV 容量", s.capacity, "条"]),
    scenes: hardwareScenes,
    phases: [
      phase(
        "显存分配",
        "压缩权重后，多少空间能用作 KV？",
        (s) =>
          s.deficit
            ? `权重和其他开销已超过预算 ${s.deficit} GiB。试试降低存储精度。`
            : `权重占 ${s.weights} GiB，其他开销占 4 GiB，剩余 ${s.kv} GiB 留给 KV。`,
        "第一项用半精度权重体积表示模型大小。单卡预算 24 GiB，权重按位数等比例缩放，忽略量化元数据、对齐和临时解包。其他开销固定 4 GiB。超出预算时不再分配 KV。",
        "试试将 16 位权重拉到 24 GiB，再切成 8 位。实机请以启动日志中的权重、试跑峰值、图内存和 KV 块数为准。",
      ),
      phase(
        "KV 容量",
        "上下文加长后还能同时放下几条？",
        (s) => `每条独占 ${s.perRequest} GiB 的 KV，单看容量最多容纳 ${s.capacity} 条完整上下文。`,
        "固定 KV 布局，每个位置用 32 层 × 16 个 KV 头 × 128 维 × K、V 两份 × 2 字节，即 256 KiB。每条按输入与已生成位置之和计，不共享前缀，忽略块尾空位。改变权重位宽不改变 KV 精度。",
        "上下文长度翻倍后观察剩余空间。这个上限只按容量估计，实际在途和运行请求数还受调度、共享、抢占和负载影响。",
      ),
      phase(
        "HBM 带宽",
        "带宽翻倍，读同一份权重需要多久？",
        (s) =>
          `${s.deficit ? "单算传输，按 " : "按 "}${s.bandwidth} GiB/s 完整读一次 ${s.weights} GiB 权重，理想耗时约 ${fmt(s.transferMs)} 毫秒。`,
        "本页单独估算搬运，即使模型超出单卡预算，也可计算传输这批数据的时间。假设完整读一次权重，忽略缓存命中和其他流量。累计读取量不等于同时驻留的片上容量。",
        "保持权重大小不变，调节带宽。实机用超过缓存容量的工作集预热，等待设备完成，再用有效字节除以耗时，区分 GB/s 与 GiB/s。",
      ),
      phase(
        "瓶颈",
        "搬得更快，单步还能快多少？",
        (s) =>
          s.capacity === 0
            ? "当前配置放不下一条完整请求。这里仅估算等量数据的搬运和计算时间。"
            : `计算固定 12 毫秒，搬运约 ${fmt(s.transferMs)} 毫秒。完全重叠时下界约 ${fmt(s.lowerBoundMs)} 毫秒。`,
        "这里单独隔离带宽的作用，将计算时间固定为 12 毫秒，理想重叠下取搬运与计算的较大值。实际量化会改变计算路径，通信、同步、反量化和部分重叠都会影响耗时。",
        "用默认 12 GiB 权重，把带宽从 600 提到 1200 GiB/s。搬运时间减半后，瓶颈移到计算上。",
      ),
    ],
    links: [
      ["hardware-devices", "芯片、板卡与整机"],
      ["device-memory", "主机内存与设备显存"],
      ["kv-cache-memory-profiling", "核对 KV 显存预算"],
      ["memory-hierarchy-and-data-movement", "存储层级和数据搬运"],
      ["roofline-and-metrics", "判断算力和带宽瓶颈"],
    ],
  },
  benchmark: {
    title: "怎样测一次流式推理",
    calculate: measure,
    controls: [
      range("limit", "并发上限", "条", 1, 8),
      range("rate", "计划速率", "请求/秒", 2, 6),
      inputSize,
      range("output", "输出长度", "词元", 2, 16),
    ],
    preset: { key: "closed", target: true, label: "闭环补发" },
    metric: (s) => ["达标吞吐", s.goodput, "req/s"],
    scenes: benchmarkScenes,
    phases: [
      phase(
        "发压方式",
        "计划发出的请求都能按时发出吗？",
        (s) =>
          `${s.closed ? "闭环补发" : "定时发送"}，在途上限 ${s.limit} 条。两秒内实际发出 ${s.sent.length} 条，发出速率 ${s.issued} 条/秒。`,
        "预热后跟踪有限的一批请求。定时模式按给定平均速率缩放一组有突发的到达时刻，在途已满就推迟发送。闭环模式保持请求总数不变，有空位立即补发。两种模式都用两个执行位，按先到先服务，不做连续批处理。",
        "实际压测固定模型、输入和输出长度、缓存条件及流式选项。分别记录计划到达、实际发出、执行和完成时刻，再比较同一时间窗。",
      ),
      phase(
        "实际并发",
        "在途上限和实际运行数相差多少？",
        (s) =>
          `第 500 毫秒，在途 ${s.at500.inflight} 条，其中运行 ${s.at500.running} 条、排队 ${s.at500.waiting} 条。`,
        "在途从实际发出开始，到完成为止。执行前等待的请求也在途。峰值取统计窗内的最大值，平均值按各请求在窗内占用的时长求和再除以窗长。仍在客户端等待发送的请求不计入在途。",
        "将并发上限从 1 拉到 8，观察两个执行位与队列。生产服务的等待和运行数要按相同采样时钟对齐。",
      ),
      phase(
        "首词 TTFT",
        "客户端的首词时延从哪里起算？",
        (s) =>
          `C 在 ${s.rows[2].sent} 毫秒发出，${s.rows[2].first} 毫秒收到首词，TTFT 为 ${s.rows[2].ttft} 毫秒。`,
        "跟踪同一批的第三条请求 C，单条跟踪覆盖它的完整时间线。客户端 TTFT 从实际发出算到首个有效输出片段。教学负载把每个输入位置的预填充耗时设为 30 毫秒，忽略网络和分词。",
        "打开流式返回，记录客户端单调时钟，排除空首包和代理攒包。服务端 TTFT、首字节和第一个可见字符的停表点各有不同。",
      ),
      phase(
        "逐词间隔",
        "平均速度能反映最慢的那次停顿吗？",
        (s) =>
          `请求 C 的 TPOT 为 ${fmt(s.rows[2].tpot)} 毫秒，最长一次间隔为 ${Math.max(...s.rows[2].gaps)} 毫秒。`,
        "示例假设每个有效片段恰好携带一个词元，逐词间隔依次循环 80、160、120 毫秒。请求级 TPOT 等于末词与首词时刻之差除以输出词元数减一，本例以末词到达作为完成。",
        "输出长度设为 4，对比平均值和最长一次的间隔。若一个片段包含多个词元，片段间隔不能直接当成每个词元的间隔。",
      ),
      phase(
        "吞吐 QPS",
        "发出速率和完成速率相同吗？",
        (s) =>
          `两秒内完成 ${s.done.length} 条，完成 QPS 为 ${s.qps}，对应输出吞吐为 ${s.outputRate} 词元/秒。`,
        "本例所有请求最终成功。实际发出时刻小于 2000 毫秒的计入发送数，末词不晚于 2000 毫秒的计入完成数。只汇总窗内完成请求对应的输入和输出词元。换用按到达事件计数的工具时，需要统一口径。",
        "把输出长度调大，观察跨窗请求。压测时事先约定失败、取消、重试和跨窗规则，单独报告错误率。",
      ),
      phase(
        "达标吞吐",
        "完成得多，达标的也一定更多吗？",
        (s) =>
          s.done.length === 0
            ? "两秒内没有请求完成。缩短输入或输出，再观察完成数和达标吞吐。"
            : `首词目标 500 毫秒。${s.done.length} 条完成，${s.met.length} 条达标，有效吞吐为每秒 ${s.goodput} 条。`,
        "Goodput 只数完成且满足全部目标的请求。本例仅要求首词时延不超过 500 毫秒。对窗内完成样本升序排列，分位数取向上取整的名次，空样本不报分位数。小样本仅用于演算。",
        "复位后切换闭环，比较完成与达标两项。实测还要考虑逐词时延等服务目标，并在稳定负载下采集足够多的样本。",
      ),
    ],
    links: [
      ["inference-benchmarking", "推理测量与指标口径"],
      ["aisbench-and-evalscope", "三种压测工具与命令示例"],
      ["inference-capacity-and-reliability", "在途并发与容量规划"],
      ["continuous-batching", "请求怎样进入运行批次"],
      ["streaming-output", "流式片段怎样到达客户端"],
    ],
  },
};

function append(parent, tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

function traceTable(parent, sample) {
  const table = append(parent, "table");
  table.className = "lesson-table";
  append(table, "caption", `教学样本 · ${sample.closed ? "闭环补发" : "定时发送"} · 单位 ms`);
  const header = append(append(table, "thead"), "tr");
  for (const cell of ["请求", "发出", "开算", "首词", "末词", "TTFT"]) append(header, "th", cell);
  const body = append(table, "tbody");
  for (const row of sample.rows) {
    const tr = append(body, "tr");
    if (row.id === "C") tr.dataset.focus = "";
    append(tr, "th", row.id);
    for (const value of [row.sent, row.start, row.first, row.end, row.ttft]) append(tr, "td", value);
  }
  const tail = sample.rows.filter((r) => r.end > WINDOW_MS).map((r) => r.id);
  append(
    parent,
    "p",
    `窗口为 0 至 ${WINDOW_MS} 毫秒。${tail.length ? `${tail.join("、")} 的末词在窗口结束后到达。` : "全部请求都在窗口内完成。"}`,
  );
}

function slider(parent, field, change) {
  const label = append(parent, "label");
  const name = append(label, "span", field.label);
  const value = append(label, "output");
  const input = append(label, "input");
  input.type = "range";
  input.name = field.key;
  input.min = field.min;
  input.max = field.max;
  input.step = field.step;
  input.addEventListener("input", () =>
    change(field.key, field.values?.[input.valueAsNumber] ?? input.valueAsNumber),
  );
  return (settings) => {
    const n = settings[field.key];
    const batch = settings.closed && field.key === "rate";
    name.textContent = batch ? "样本总量" : field.label;
    value.textContent = batch
      ? `${(n * WINDOW_MS) / 1000} 条`
      : n + (field.unit === "%" ? "" : " ") + field.unit;
    input.setAttribute("aria-label", name.textContent);
    input.setAttribute("aria-valuetext", value.textContent);
    const position = field.values ? field.values.indexOf(n) : n;
    input.value = position;
    input.style.setProperty("--fill", `${(100 * (position - field.min)) / (field.max - field.min)}%`);
  };
}

export function createLessons() {
  const drawing = new Drawing(),
    films = {};
  for (const [id, lesson] of Object.entries(LESSONS)) {
    let settings = { ...defaults[id] },
      sample,
      previous;
    const { preset } = lesson;
    const target = () =>
      typeof preset.target === "function" ? preset.target(settings[preset.key]) : preset.target;
    films[id] = {
      ...lesson,
      mount(parent, onChange) {
        parent.replaceChildren();
        function change(key, value) {
          if (key === preset.key) previous = undefined;
          settings[key] = value;
          refresh();
        }
        const update = lesson.controls.map((field) => slider(parent, field, change));
        const readout = append(parent, "div");
        readout.className = "lab-result";
        const label = append(readout, "span");
        const output = append(readout, "output");
        const reset = append(parent, "button", "复位");
        reset.type = "button";
        reset.title = "恢复这台设备的默认参数";
        reset.addEventListener("click", () => {
          previous = undefined;
          settings = { ...defaults[id] };
          refresh();
        });
        function refresh() {
          sample = lesson.calculate(settings);
          for (const apply of update) apply(settings);
          const [metric, value, unit] = lesson.metric(sample);
          const active = previous !== undefined;
          const baseline = active
            ? lesson.metric(lesson.calculate({ ...settings, [preset.key]: previous }))
            : null;
          label.textContent = metric;
          const before = baseline?.[0] === metric ? `${baseline[1]} → ` : "";
          output.textContent = `${before + value} ${unit}`;
          readout.classList.toggle("warning", Boolean(sample.deficit));
          const action = target() === settings[preset.key] ? preset.opposite : preset.label;
          onChange(active ? "还原对比" : `对比 · ${action}`, active);
        }
        refresh();
        return function compare() {
          const key = preset.key,
            before = settings[key];
          if (previous !== undefined) {
            settings[key] = previous;
            previous = undefined;
          } else {
            previous = before;
            settings[key] = target() === before ? preset.other : target();
          }
          refresh();
        };
      },
      caption(index) {
        return lesson.phases[index].caption(sample);
      },
      render(ctx, box, index, p, _time, theme, palette) {
        drawing.render(ctx, box, theme, palette, lesson.scenes[index], p, sample);
      },
      detail(parent, index) {
        parent.replaceChildren();
        append(parent, "h3", id === "benchmark" ? "实机怎么测" : "动手验证");
        append(parent, "p", lesson.phases[index].practice);
        if (id === "benchmark") traceTable(parent, sample);
        const nav = append(parent, "nav");
        nav.className = "lesson-links";
        nav.setAttribute("aria-label", "延伸阅读");
        for (const [page, title] of lesson.links) {
          const link = append(nav, "a", `${title} ↗`);
          link.href = `#/wiki/${page}`;
          link.target = "_blank";
          link.rel = "noopener";
        }
      },
    };
  }
  return films;
}
