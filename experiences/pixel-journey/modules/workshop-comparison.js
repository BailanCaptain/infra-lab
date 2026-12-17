import {
  candidates,
  generatedTokens,
  logits,
  mixedIntervals,
  processedTokens,
  retry,
  shortIntervals,
  softmax,
  startup,
} from "./cinema-examples.js";
import { Drawing } from "./workshop-drawing.js";

// A comparison is a still on the same screen. The running film's time,
// current chapter and paused state stay untouched while the two cases are up.
const drawing = new Drawing();

function embedding(d, b) {
  const P = d.P;
  for (const [i, word] of ["我", "喜欢", "猫"].entries()) {
    const y = 77 + i * 37,
      keep = b && i < 2;
    d.token(word, 58, y, 72, 28, keep ? "kv" : "token");
    d.arrow(107, y, 153, y, keep ? P.kv : P.token);
    if (keep) {
      d.box(168, y - 13, 210, 26, P.kvSoft, P.kv);
      d.text("复用历史 KV", 273, y, 11.5, P.kvInk);
    } else {
      for (let j = 0; j < 6; j++) {
        const x = 168 + j * 36;
        d.box(x, y - 13, 30, 26, P.tokenSoft, P.token);
        d.num(`d${j + 1}`, x + 15, y, 10.3, P.tokenInk);
      }
    }
  }
  return b ? "本轮查表　1 行 × 6 维" : "本轮查表　3 行 × 6 维";
}

function grouping(d, b) {
  const P = d.P;
  for (let i = 0; i < 8; i++) {
    const x = 43 + i * 46,
      end = b ? (i < 4 ? 112 : 296) : x;
    d.token(`Q${i}`, x, 76, 36, 27);
    d.line(x, 90, end, 125, P.joint);
    if (!b || i % 4 === 3) {
      d.token(`K${b ? i >> 2 : i}`, end, 135, 36, 21, "kv");
      d.token(`V${b ? i >> 2 : i}`, end, 158, 36, 21, "kv");
    }
  }
  return b ? "2 组 KV 头　·　缓存量为左侧的 ¼" : "8 组 KV 头　·　每个查询头独占一组";
}

function temperature(d, b) {
  const P = d.P,
    prob = softmax(logits, b ? 1.3 : 0.2);
  for (const [i, value] of prob.entries()) {
    const x = 42 + i * 46,
      h = value * 75,
      k = i === 0 ? "token" : "weight";
    d.box(x - 15, 147 - Math.max(0.8, h), 30, Math.max(0.8, h), P[k], null, 1);
    d.num(value < 0.001 ? "<0.1%" : `${(value * 100).toFixed(1)}%`, x, 138 - h, 9.8, P[`${k}Ink`]);
    d.text(candidates[i].word, x, 163, 13, P.ink);
  }
  d.line(18, 148, 390, 148);
  return `句号的概率　${(prob[0] * 100).toFixed(2)}%`;
}

function cache(d, b) {
  for (let i = 0; i < 4; i++) {
    const y = 72 + i * 28;
    d.label(`第 ${i + 1} 步`, 48, y);
    for (let j = 0; j < 4 + i; j++) {
      const previous = b && i > 0 && j < 3 + i;
      d.token(processedTokens[j], 103 + j * 40, y, 35, 22, previous ? "kv" : "weight");
    }
    d.num(`+${b && i > 0 ? 1 : 4 + i}`, 380, y, 11.2, d.P.weightInk);
  }
  return b ? "蓝色复用　·　新算 4 + 1 + 1 + 1 = 7 个位置" : "橙色重算　·　共算 4 + 5 + 6 + 7 = 22 个位置";
}

function interference(d, b) {
  const P = d.P,
    values = b ? mixedIntervals : shortIntervals;
  const y = (v) => 165 - v * 1.12;
  for (const v of [80, 25, 0]) {
    d.num(`${v} ms`, 60, y(v), 10, v === 25 ? P.weightInk : P.muted, "right");
    d.line(69, y(v), 385, y(v), v === 25 ? P.weight : P.line);
  }
  const series = values.map((v, i) => [75 + 30 * i, y(v)]);
  d.path(series, b ? P.accent : P.token, 2);
  for (const [i, [x, v]] of series.entries()) d.dot(x, v, 2.5, i === 5 && b ? P.accent : P.token);
  d.text(`${values[5]} ms`, 225, b ? 61 : 114, 12.3, b ? P.accent : P.tokenInk);
  return b ? "本例长输入混入，超过 25 ms 目标" : "本例补进短请求，仍在目标以内";
}

function pipeline(d, b) {
  const P = d.P,
    units = [3, 2, 1],
    pitch = b ? 3 : 6;
  let start = 0;
  for (const [i, label] of ["搬入", "计算", "写回"].entries()) {
    const y = 74 + i * 31;
    d.text(label, 44, y, 11, P.ink2);
    d.box(71, y - 12, 312, 24, P.off);
    for (let j = 0; j < 3; j++) {
      const x = 72 + (start + j * pitch) * 17.2,
        w = units[i] * 17.2 - 1.4;
      const key = ["kv", "weight", "token"][i];
      d.box(x, y - 11, w, 22, P[`${key}Soft`], P[key]);
      d.num("ABC"[j], x + w * 0.5, y, 11, P[`${key}Ink`]);
    }
    start += units[i];
  }
  for (let n = 0; n <= 18; n += 3) d.num(n, 72 + n * 17.2, 163, 10, P.muted);
  return `处理三个块　·　${b ? "12" : "18"} 个时间单位`;
}

function separation(d, b) {
  const P = d.P;
  for (const [i, title] of ["长请求 L", "短请求 C"].entries()) {
    const y = 83 + i * 58;
    d.text(title, 54, y, 11.6, P.ink);
    d.ticket(i ? "C" : "L", 122, y, i ? "token" : "weight", 42, 27);
    d.arrow(151, y, 180, y);
  }
  if (b) {
    d.token("P 实例 · 预填充", 274, 82, 156, 32, "weight");
    d.token("D 实例 · 解码", 274, 144, 156, 32);
    d.arrow(293, 99, 293, 126, P.kv);
    d.text("传 L 的 KV", 305, 112, 10, P.kvInk, "left");
  } else {
    d.box(192, 63, 184, 100, P.surface, P.joint);
    d.text("同一实例", 284, 83, 13, P.ink);
    d.token("预填充", 284, 111, 154, 22, "weight");
    d.token("解码", 284, 139, 154, 22);
  }
  return b ? "隔离两类计算　·　需交接缓存" : "共享调度和缓存　·　可能互相干扰";
}

function allocation(d, b) {
  const P = d.P,
    s = b ? retry : startup;
  d.label("预算外余量", 65, 72);
  d.num(`${s.margin.toFixed(2)} GiB`, 383, 72, 13, P.kvInk, "right");
  for (let i = 0; i < 4; i++) {
    const x = 29 + 91 * i,
      k = s.fits[i] ? "token" : "accent";
    d.box(x, 89, 79, 69, P[`${k}Soft`], P[k]);
    d.num(`R${i}`, x + 39, 104, 10.8, P.ink2);
    d.num(`${s.graph[i]} GiB`, x + 39, 124, 12.5, P.ink);
    d.text(s.fits[i] ? "可录图" : "不足", x + 39, 145, 10.3, P[`${k}Ink`] || P[k]);
  }
  return `每卡 KV 池　${s.kv.toFixed(2)} GiB`;
}

// The parallelism chapter covers several independent choices. Compare the
// two relevant partitions on the current step, keeping rank colors stable.
function splitResult(d, b) {
  const P = d.P;
  for (let i = 0; i < 2; i++) {
    const y = 84 + 59 * i;
    const key = i ? "comm" : "kv";
    d.num(`R${i}`, 43, y, 12, P[`${key}Ink`]);
    d.token(i ? 5 : 3, 89, y, 38, 32, key);
    d.token(i ? 4 : 2, 134, y, 38, 32, key);
    d.line(163, y, 201, 113, P.joint);
    d.arrow(215, 113, 249, y, P.token);
    for (let j = 0; j < 2; j++) {
      const keep = !b || i === j;
      d.token(j ? 6 : 8, 287 + j * 61, y, 52, 32, "token", keep);
    }
  }
  d.dot(207, 113, 13, P.surface, P.joint);
  d.num("+", 207, 112, 15, P.ink);
  return b ? "每卡留一半　·　后续可按分片计算" : "两张卡都拿到完整结果 [8, 6]";
}

function layerSplit(d, b) {
  const P = d.P;
  for (let j = 0; j < 4; j++) {
    const x = 62 + j * 94;
    d.text(`第 ${j + 1} 层`, x, 72, 10.8, P.muted);
    for (let y = 0; y < 4; y++)
      for (let c = 0; c < 4; c++) {
        const key = (b ? j : c) < 2 ? "kv" : "comm";
        d.box(x - 31 + c * 16, 86 + y * 13, 14, 11, P[`${key}Soft`], P[key], 0.75);
      }
    if (j < 3) d.arrow(x + 34, 111, x + 58, 111, b && j === 1 ? P.token : P.lineStrong, b && j === 1 ? 2 : 1);
  }
  for (let i = 0; i < 2; i++) {
    const key = i ? "comm" : "kv";
    d.token(`R${i}`, 91 + i * 186, 160, 37, 20, key);
    d.text(
      b ? (i ? "第 3、4 层" : "第 1、2 层") : i ? "右半列" : "左半列",
      150 + i * 186,
      160,
      10.3,
      P[`${key}Ink`],
    );
  }
  return b ? "分段放层　·　段与段之间传激活" : "每层切矩阵　·　层内需要通信";
}

function routing(d, b) {
  const P = d.P;
  for (let i = 0; i < 2; i++) {
    const y = 86 + i * 56,
      key = i ? "comm" : "kv";
    if (!b || !i) d.ticket(b ? "x" : i ? "B" : "A", 48, b ? 114 : y, "token", 47, 30);
    d.arrow(84, b ? 114 : y, 158, y, P[key]);
    d.num(`R${i}`, 183, y, 11.5, P[`${key}Ink`]);
    d.token(b ? (i ? "E3" : "E1") : "完整模型", 267, y, 99, 32, key);
    if (b) d.arrow(322, y, 367, 114, P[key]);
    else d.token(i ? "B" : "A", 366, y, 32, 29, "token");
  }
  if (b) d.num("Σ", 380, 114, 17, P.tokenInk);
  return b ? "一个词元分发给两个专家，再加权合并" : "两条请求各进一个副本，分别返回";
}

const reduction = {
  name: "结果分片",
  title: "相加以后，每张卡都需要全部结果吗？",
  cases: ["All-Reduce", "Reduce-Scatter"],
  draw: splitResult,
  caption: "左边每张卡拿到两个数。右边得到同样的和，每张卡只留自己负责的那一份。",
  subtitle: "两边输入与求和方式相同。若后续计算需要完整结果，分片后仍需 All-Gather。图中连线只表达数据依赖。",
};
const partition = {
  name: "TP 和 PP",
  title: "同样四层模型，两张卡的分界线画在哪里？",
  cases: ["TP · 每层一起算", "PP · 每卡接一段"],
  draw: layerSplit,
  caption: "看两种颜色的分界线。TP 在矩阵里切，PP 在层与层之间切。",
  subtitle:
    "每个方阵代表一层中的主要矩阵，TP 仅画列切片示例。PP 将连续层分给不同阶段。真实部署也可以让一个阶段内部继续使用 TP。",
};
const distribution = {
  name: "DP 和 EP",
  title: "分给多张卡的，是不同请求还是同一个词元？",
  cases: ["DP · 分请求", "EP · 分专家"],
  draw: routing,
  caption: "左边两条请求分别使用完整副本。右边一个词元选中两个专家，结果还要合回去。",
  subtitle:
    "左侧以稠密模型的数据并行为例。右侧单看 MoE 的一层，两个专家分居两张卡。真实部署中 DP 与 EP 可以组合。",
};
const delivery = {
  name: "推送粒度",
  title: "四个词元分几次送到客户端？",
  cases: ["逐个推送", "合并中间两项"],
  draw(d, b) {
    const xs = [58, 155, 252, 349],
      words = generatedTokens,
      P = d.P;
    for (const [i, x] of xs.entries()) {
      const joined = b && (i === 1 || i === 2);
      d.token(words[i], x, 81, 61, 32);
      d.arrow(x, 103, joined ? 203 : x, 127, P.joint);
      if (!joined || i === 2)
        d.token(joined ? "你呢" : words[i], joined ? 203 : x, 149, joined ? 144 : 67, 31, "comm");
    }
    return b ? "3 个正文片段　·　第二段包含两个词元" : "4 个正文片段　·　每段一个词元";
  },
  caption: "两边最终的回答完全相同。只数收到的片段，就可能少算生成的词元数。",
  subtitle:
    "图中只统计有正文的 SSE 事件。流式传输允许合并多个输出，事件间隔和逐词间隔需要区分。停止信号、角色与用量信息也可能单独成帧。",
};

const comparisons = {
  1: {
    name: "查表行数",
    title: "同一句话，需要重新查几行？",
    cases: ["首次读入三个位置", "前两处已有 KV"],
    draw: embedding,
    caption: "左侧一次输入三个词元。右侧已有两个位置的缓存，这一步只查「猫」的一行。",
    subtitle:
      "两边共用一张嵌入表，d1 至 d6 表示六个示意通道。右侧按常规单请求解码，之前的位置已处理，无需重做嵌入和前向。",
  },
  2: {
    name: "KV 头数",
    title: "查询头数相同，缓存能少多少？",
    cases: ["MHA · 每头独立", "GQA · 四头共享"],
    draw: grouping,
    caption: "同样 8 个查询头，四个一组共享键和值，KV 头数从 8 减到 2。",
    subtitle: "固定层数、头维、序列长度与数据类型，只比较各层 K、V 元素总量，不含分片复制和块对齐。",
  },
  3: {
    name: "采样温度",
    title: "同一组分数，温度改变了什么？",
    cases: ["低温　T = 0.2", "高温　T = 1.3"],
    draw: temperature,
    caption: "温度升高，最高分的句号仍排第一，其他候选词被抽到的机会变大。",
    subtitle: "用同一组词表分数分别除以温度，再做 Softmax。这里展示截断前的完整分布，百分比经四舍五入。",
  },
  4: {
    name: "缓存复用",
    title: "生成四个词元，多少个位置要重新算？",
    cases: ["每步重算全部前文", "保留历史 KV"],
    draw: cache,
    caption: "同样生成「。你呢？」，复用 KV 后新算的位置从 22 个降到 7 个。",
    subtitle:
      "输入 4 个位置。生成首词后还需 3 步，最后的问号尚未送回模型。这只统计参与新投影的位置，不能直接换算成延迟加速比。",
  },
  5: {
    name: "长短输入",
    title: "同批解码的输出间隔会怎样变化？",
    cases: ["补进短请求", "混入长提示词分块"],
    draw: interference,
    caption: "同样的解码请求，在这个教学样本里遇到长输入后，两次输出之间多等了 61 毫秒。",
    subtitle:
      "横向为同一条请求连续输出的间隔序号，纵向为 ITL。两条示意轨迹只有第六个间隔不同。真实影响取决于调度预算、硬件和批次。",
  },
  6: {
    name: "双缓冲",
    title: "每块的工作量相同，怎样减少空等？",
    cases: ["逐块串行", "双缓冲重叠"],
    draw: pipeline,
    caption: "B 块搬入时，A 块已经能计算。三个块的总用时从 18 个单位减到 12 个。",
    subtitle:
      "此处另取易手算的时序，搬入、计算、写回各用 3、2、1 个时间单位。假设三类资源独立且切换无额外成本。",
  },
  7: {
    name: "部署方式",
    title: "长输入和解码要不要分开跑？",
    cases: ["同实例混部", "P/D 独立部署"],
    draw: separation,
    caption: "分开调度可以减轻长输入对解码的干扰，代价是多一次 KV 交接和独立排队。",
    subtitle:
      "示意长请求 L 刚进入预填充，短请求 C 已在解码。比较时应固定总卡数、请求分布与延迟目标，计入连接器传输和两端等待。",
  },
  8: {
    name: "启动预算",
    title: "给录图留空间，KV 池会损失多少？",
    cases: ["预算占比　0.92", "预算占比　0.85"],
    draw: allocation,
    caption: "本例降低预算后，四张卡都能录图，但每卡 KV 空间也少了约 4.27 GiB。",
    subtitle:
      "按每卡可见 60.96 GiB 计算。权重、激活和其他内存固定，录图从预算外分配。结果仅适用于此教学样本，恢复后仍需复测并发。",
  },
};

const parallelChoices = [reduction, partition, partition, distribution, distribution, comparisons[7]];
export function comparisonFor(act, index) {
  if (act === 7) return parallelChoices[index];
  if (act === 4 && index >= 2) return delivery;
  return comparisons[act];
}

export function drawComparison(ctx, box, theme, palette, act, index) {
  const item = comparisonFor(act, index);
  drawing.render(ctx, box, theme, palette, (d) => {
    const P = d.P;
    for (let i = 0; i < 2; i++) {
      ctx.save();
      ctx.translate(i ? 439 : 10, 0);
      const key = i ? "token" : "weight";
      d.body(0, 13, 407, 209, P.surface);
      d.token(i ? "B" : "A", 30, 35, 27, 24, key);
      d.text(item.cases[i], 55, 35, 13, P.ink, "left", 700);
      d.line(12, 54, 395, 54, P.line);
      const result = item.draw(d, Boolean(i));
      d.strip(14, 184, 379, result, key, 11.5);
      ctx.restore();
    }
  });
}
