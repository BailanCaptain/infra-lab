import { Drawing } from "./workshop-drawing.js";
import { requestScenes, networkScenes, hardwareScenes } from "./workshop-devices.js";
import { benchmarkScenes } from "./workshop-benchmark.js";
import { CLOSED, TIMED, WINDOW_MS } from "./workshop-sample.js";

// Only the short captions appear on the player. Worked examples and the
// corresponding knowledge-base pages live in its existing details drawer.
export const LESSONS = {
  request: {
    title: "一条请求怎样生成回答",
    compare: "复用前缀",
    toggleLabel: "对比前四个词元的 KV 已经缓存时的首词时延",
    scenes: requestScenes,
    phases: [
      {
        label: "排队",
        title: "发出去后为什么还要等？",
        caption: "示例中两个执行位都在忙。请求 C 等到 A 完成才开始计算。",
        alternate: "命中前缀省下了部分预填充时间，前面的 200 毫秒排队仍在。",
        subtitle:
          "跟踪性能机柜里同一条请求 C。它在第 400 毫秒发出，等 A 结束，到第 600 毫秒才开始计算。示例忽略网络与分词开销，每个位置一次处理一条请求。",
        practice:
          "对照服务端运行数和等待数，再看客户端的首词时延。两者要取同一段时间，才能判断首词慢是否和排队有关。",
      },
      {
        label: "预填充",
        title: "提示词算完时，模型得到了什么？",
        caption: "模型读入提示词并保存键和值，最后用末位的输出分布选出首个词元。",
        alternate: "前四个位置复用缓存的键和值，后四个位置计算时仍会读取这些键和值。",
        subtitle:
          "为了看清每一步，本例把每个汉字当成一个词元，切分仅作示意。预填充阶段并行处理输入，生成后续需要的 KV，最后一个输入位置的结果用于预测第一个输出词元。",
        practice:
          "对比时假设前 4 个词元恰好占满一个教学用小块，预填充从 240 毫秒缩短到 120 毫秒。实际复用受块长、命中位置和模型结构影响，不能按命中字数直接推算提速。",
      },
      {
        label: "逐词生成",
        title: "下一个词元从哪里来？",
        caption: "每轮把刚生成的词元送回模型，复用历史 KV，继续预测下一个。",
        alternate: "缓存让首词更早到达。这里保持后续三次生成的间隔不变。",
        subtitle:
          "示例使用普通单词元解码。首词“像”由预填充产生，随后三次解码依次得到“一”“幅”“画”。每次前向只给新送入的词元补上 KV。",
        practice:
          "接收流式回复时记下每个有效片段到达的时刻。一个片段可能携带多个词元，只有逐词事件可得时才能直接量逐词间隔。",
      },
    ],
    links: [
      ["request-overview", "从输入到首词"],
      ["request-journey", "追踪一次聊天请求"],
      ["prefix-caching", "前缀怎样复用"],
      ["request-call-chain", "沿代码走完七站"],
    ],
  },
  network: {
    title: "两张卡怎样合并计算结果",
    compare: "带宽减半",
    toggleLabel: "对比单向带宽从 200 降至 100 Gbit/s 的传输时间",
    scenes: networkScenes,
    phases: [
      {
        label: "局部结果",
        title: "两张卡各算一部分，最后谁要拿到结果？",
        caption: "两张卡都要完整总和。先把各自的局部结果分成两个等长片段。",
        alternate: "换到较慢的链路后，数据量和求和目标都保持不变。",
        subtitle:
          "这里演示两张卡上的求和 All-Reduce。每片只展示一个代表元素。设备 A 持有 [3, 2]，设备 B 持有 [5, 4]。目标是让两张卡都得到 [8, 6]。",
        practice:
          "先确认参与通信的设备、数据类型和每卡消息字节数。对比时把通信组和拓扑固定，才能单独观察带宽的影响。",
      },
      {
        label: "交换求和",
        title: "第一轮怎样分摊求和？",
        caption: "A 收到 5 后算出 8，B 收到 2 后算出 6。每张卡先持有一半总和。",
        alternate: "单向带宽减半，每个方向发送 25 MB 的理想耗时从 1 增至 2 毫秒。",
        subtitle:
          "第一轮是 Reduce-Scatter。A 把第二片交给 B，B 把第一片交给 A。两边同时在本地对应位置做逐元素加法。",
        practice:
          "这里用十进制 MB。每片 25 MB 等于 200 Mbit。按单方向有效带宽 200 Gbit/s 计算，纯传输至少需要 1 毫秒。假定双向同时传输，忽略启动、拥塞和计算开销。",
      },
      {
        label: "同步结果",
        title: "为什么还要再传一次？",
        caption: "交换已经求好的两片结果，A 和 B 都按原顺序拿到完整总和。",
        alternate: "两轮纯传输的理想下界从 2 增至 4 毫秒，最终的答案不变。",
        subtitle:
          "第二轮是 All-Gather。A 发出第一片的和，B 发出第二片的和，收到后按分片编号拼回完整向量。这一轮无需再相加。",
        practice:
          "同一组设备上做多轮通信微基准，固定每卡字节数后看完成时间分布。跨机要核对网卡、交换网络和实际路径，区分链路带宽与集合通信报告给出的算法带宽。",
      },
    ],
    links: [
      ["collective-communication", "看懂集合通信"],
      ["cann-hccl", "从 HCCL 到物理链路"],
      ["cluster-infrastructure-and-storage", "走进机柜和交换网络"],
    ],
  },
  hardware: {
    title: "显存能装多少，带宽能搬多快",
    compare: "权重减半",
    toggleLabel: "只把示例权重从 12 GiB 减到 6 GiB，其余开销不变",
    scenes: hardwareScenes,
    phases: [
      {
        label: "显存分配",
        title: "显存还剩多少留给 KV？",
        caption: "从 24 GiB 预算中扣掉权重和其他开销，剩下 8 GiB 留给 KV。",
        alternate: "权重从 12 减到 6 GiB，其他开销不变，可分给 KV 的空间增至 14 GiB。",
        subtitle:
          "这个例子使用带高带宽内存（HBM）的加速卡。示例把模型权重、运行时和临时工作区等开销分别记账。这里的 24 GiB 已经是预算，主机内存另算。",
        practice:
          "先记录单卡可用预算，再从启动日志核对权重、试跑峰值、运行时与图捕获等分项，最后对照 KV 池容量。采样时写下进程、卡号和时间点。",
      },
      {
        label: "KV 容量",
        title: "空余显存能多接几条长请求？",
        caption: "本例每条请求独占 4 GiB 的 KV，8 GiB 可以同时容纳两条。",
        alternate: "14 GiB 可以放下三条，剩余 2 GiB 仍放不下第四条。",
        subtitle:
          "这里假设请求等长、没有共享前缀，按给定上下文长度估算每条需要的 KV 空间。实际按块分配，序列增长时还会继续占用新块。",
        practice:
          "固定输入和输出长度，记录最忙时段的 KV 使用率、等待请求与抢占。再把上下文加长，检查是否先碰到显存容量上限。实际并发还受调度预算和流量影响。",
      },
      {
        label: "HBM 带宽",
        title: "电路每秒能从显存读多少数据？",
        caption: "按 600 GiB/s 的有效带宽读 12 GiB 数据，光搬运就需要 20 毫秒。",
        alternate: "在相同带宽下只读 6 GiB，理想搬运时间缩至 10 毫秒。",
        subtitle:
          "容量按字节计，带宽按每秒能搬的字节计。示例假设一步完整读一次权重，忽略缓存命中和其他流量。右侧格子表示累计读取量。实际会分块处理，无需片上同时装下全部权重。",
        practice:
          "用超过缓存容量的工作集做预热和多轮重复读，等设备完成后取有效字节数除以设备耗时。区分 GB/s 与 GiB/s，并用性能分析器核对实际 HBM 流量。",
      },
      {
        label: "瓶颈",
        title: "少搬一半数据，为什么没有快一倍？",
        caption: "假设计算和搬运能完全重叠，较慢的搬运决定了 20 毫秒的下界。",
        alternate: "搬运只需 10 毫秒时，计算仍需 12 毫秒，继续加带宽的收益有限。",
        subtitle:
          "这一步比较理想耗时下界，取搬运与计算时间中的较大值。部分重叠、同步等待、通信和调度都可能增加实际耗时。",
        practice:
          "对比时只改一个条件。这里把计算固定在 12 毫秒以隔离搬运影响。真实量化还可能改变算子路径和反量化开销，最终要在相同负载下重新测量。",
      },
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
    compare: "闭环并发",
    toggleLabel: "在定时发压和上限为 4 的闭环补发之间切换",
    scenes: benchmarkScenes,
    phases: [
      {
        label: "发压方式",
        title: "先定好要测的负载",
        caption: "预热后再计时。定时发出六条请求，前一条还没结束也能继续发。",
        alternate: "闭环先发四条，谁先完成就补一个空位，发完六条后停止补发。",
        subtitle:
          "教学样本固定为 8 个输入词元、4 个输出词元、2 个执行位和 2 秒统计窗。定时模式按给定时刻发出，客户端上限 4 在这组到达间隔下没有拦住发送。闭环模式则让未完成的请求占住客户端位置。",
        practice:
          "固定模型、版本、输入输出长度、采样与缓存条件。用 vllm bench serve 先预热，再分两组测试。闭环示例把 --request-rate 设为 inf，保证请求充足，再用 --max-concurrency 逐档提高在途上限。开环用 --request-rate 调整到达速率，避免过低的并发上限挡住发包。保留计划发送与实际发送两份时间。",
      },
      {
        label: "实际并发",
        title: "设了并发 4，实际上有几条在跑？",
        caption: "第 500 毫秒有 3 条在途，2 条运行，1 条排队。设定上限是 4。",
        alternate: "第 500 毫秒在途达到 4 条，其中 2 条在运行，另 2 条还在排队。",
        subtitle:
          "把观察时刻放在实际发送与请求完成之间，就能数出当时的客户端在途请求。图里忽略网络且所有请求都被接收，才可以把它拆成运行和排队。在真实服务里，两侧统计边界可能不同。",
        practice:
          "把每条请求落在窗口内的在途时长相加，再除以窗口时长，得到时间平均并发。对照服务端 /metrics 的 vllm:num_requests_running 和 vllm:num_requests_waiting。稳态且计量边界一致时，可用平均到达率乘平均停留时间交叉核对。",
      },
      {
        label: "首词 TTFT",
        title: "客户端的首词时延从哪里起算？",
        caption: "C 在 400 毫秒发出，840 毫秒收到首词，TTFT 为 440 毫秒。",
        alternate: "C 提前到 0 毫秒发出，但仍要等到 840 毫秒才收到首词。",
        subtitle:
          "本例的客户端 TTFT 从实际发出请求算到首个有效输出片段到达。这个示例假设每个有效片段含一个词元，首词出现在第一帧有效内容里。服务端时钟、HTTP 首字节和首个可见字符各有不同的停表点。",
        practice:
          "打开流式输出，记录单调时钟。统一客户端版本及空首包处理，排除代理攒包。对照服务端首词时延时，先确认双方的计时边界，别直接把差值都归到计算上。",
      },
      {
        label: "逐词间隔",
        title: "看平均速度还是看某次停顿？",
        caption: "三次词间间隔为 80、160 和 120 毫秒，TPOT 为 120 毫秒。",
        alternate: "闭环下 C 的排队更久，端到端时延变长，首词后的生成节奏没变。",
        subtitle:
          "本例一个输出事件对应一个词元，ITL 是相邻两次到达的间隔。请求级 TPOT 等于（末词时刻 − 首词时刻）÷（输出词元数 − 1）。E2E 从实际发出开始，本例把最后一个输出词元到达当作完成。",
        practice:
          "保存每个有效流式片段的到达时刻和最终输出词元数。一个包合并了多个词元时，只能直接量包间隔。只有一个输出词元时，普通 TPOT 没有可用间隔。",
      },
      {
        label: "吞吐 QPS",
        title: "每秒来了几条，完成几条，生成多少词元？",
        caption: "2 秒发出 6 条，完成 5 条。完成 QPS 为 2.5，输出吞吐为每秒 10 个词元。",
        alternate: "同样发出 6 条，闭环这次全部完成。完成 QPS 为 3，输出吞吐为每秒 12 个词元。",
        subtitle:
          "分别用窗口内发送数、成功完成数除以秒数，得到发送速率与完成 QPS。本例的输出吞吐只统计窗内成功完成请求的输出，统计总词元吞吐时再加上这些请求的输入。跨窗请求仍保留在明细里。",
        practice:
          "报告写清统计窗、是否排空尾部、成功与失败数、未完成数和词元统计范围。线上到达速率、压测计划速率、实际发送速率和完成 QPS 分开记录。",
      },
      {
        label: "达标吞吐",
        title: "完成得多，交付得就一定好吗？",
        caption: "首词目标为 500 毫秒。5 条完成，4 条达标，有效吞吐为每秒 2 条。",
        alternate: "闭环有 6 条完成，只有 2 条首词达标，有效吞吐降到每秒 1 条。",
        subtitle:
          "Goodput 只数成功且满足全部约定目标的请求。这里仅设首词时延不超过 500 毫秒。本例只计窗内完成的成功请求，按从小到大排列，取 ceil(p × 样本数) 对应的名次。实际工具可能使用插值。小样本用来演算，不能代表生产长尾。",
        practice:
          "每个负载档位重复采样，报告 P50、P95、P99、超时和失败数。固定延迟与成功率目标后再比较 Goodput。正式压测和性能剖析分开跑。下方知识库附 v0.30.0 测量口径与完整命令。",
      },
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
  append(table, "caption", "教学样本 · " + (sample.closed ? "闭环补发" : "定时发送") + " · 单位 ms");
  const header = append(append(table, "thead"), "tr");
  for (const cell of ["请求", "发出", "开算", "首词", "末词", "TTFT"]) append(header, "th", cell);
  const body = append(table, "tbody");
  for (const row of sample.rows) {
    const tr = append(body, "tr");
    if (row.id === "C") tr.dataset.focus = "";
    append(tr, "th", row.id);
    for (const value of [row.sent, row.start, row.first, row.end, row.ttft]) append(tr, "td", String(value));
  }
  const tail = sample.rows.filter((r) => r.end > WINDOW_MS).map((r) => r.id);
  append(
    parent,
    "p",
    "窗口为 0 至 " +
      WINDOW_MS +
      " 毫秒。" +
      (tail.length ? tail.join("、") + " 的末词在窗口结束后到达。" : "六条请求都在窗口内完成。"),
  );
}

export function createLessons(kit) {
  const drawing = new Drawing(kit);
  const films = {};
  for (const [id, lesson] of Object.entries(LESSONS)) {
    films[id] = {
      ...lesson,
      render(ctx, box, index, p, _time, theme, palette, alt) {
        drawing.render(ctx, box, theme, palette, lesson.scenes[index], p, alt);
      },
      detail(parent, index, alt) {
        parent.replaceChildren();
        append(parent, "h3", id === "benchmark" ? "实机怎么测" : "动手验证");
        append(parent, "p", lesson.phases[index].practice);
        if (id === "benchmark") traceTable(parent, alt ? CLOSED : TIMED);
        const nav = append(parent, "nav");
        nav.className = "lesson-links";
        nav.setAttribute("aria-label", "延伸阅读");
        for (const [page, title] of lesson.links) {
          const link = append(nav, "a", title + " ↗");
          link.href = "#/wiki/" + page;
          link.target = "_blank";
          link.rel = "noopener";
        }
      },
    };
  }
  return films;
}
