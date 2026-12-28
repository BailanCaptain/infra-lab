import {
  generatedIds,
  processedTokens as history,
  promptTokens as input,
  mixedIntervals,
  generatedTokens as output,
  retry,
  shortIntervals,
} from "./cinema-examples.js";
import { ease, makeFilm, mix, ramp } from "./workshop-drawing.js";
import { defaults, measure, SLO_MS, WINDOW_MS } from "./workshop-sample.js";

// Start at the exact prediction made in Act III. One machine keeps its
// contacts in place while the new input and the receipt advance together.
function engine(d, p, decode) {
  const P = d.P;
  const clock = decode ? 3 * ramp(p, 0.015, 0.9) : 0;
  const step = Math.min(2, Math.floor(clock)),
    u = decode ? clock - step : ramp(p, 0.025, 0.87);
  const printed = decode ? 1 + Math.floor(clock) : Number(u > 0.86);
  const written = decode ? 4 + step + Number(u >= 0.57) : Math.floor(4 * ramp(u, 0.22, 0.67));
  d.head(
    12,
    587,
    decode ? "同一实例 · Decode" : "同一实例 · Prefill",
    decode ? "送回 1 个词元" : "一次读入 4 个位置",
  );
  d.body(12, 45, 587, 136);
  d.tape(24, 57, 280, 59, u * 36);
  if (!decode) {
    for (let i = 0; i < 4; i++) d.token(input[i], 59 + i * 70, 86, 60, 32);
  } else {
    d.text("上一步的输出", 85, 86, 11, P.ink2);
    d.arrow(137, 86, 265, 86, P.token);
    d.token(output[step], mix(155, 270, ease(u, 0, 0.31)), 86, 42, 32);
  }
  d.arrow(315, 87, 353, 87, P.weight);
  d.box(358, 55, 225, 62, P.surface, P.joint);
  d.text("前向", 388, 75, 11, P.ink);
  d.text("计算", 388, 95, 11, P.ink);
  for (let i = 0; i < 4; i++) {
    const on = !decode || i === 3;
    d.meter(413, 64 + 13 * i, 110, 8, on ? ramp(u, 0.08, 0.62) : 0, "weight", 10);
  }
  d.arrow(529, 103, 550, 103, P.weight);
  d.label("末位", 559, 74, P.weightInk);
  d.dot(562, 103, 5, u > 0.62 ? P.weight : P.line, P.joint);
  d.text("历史 KV", 60, 147, 11.5, P.kvInk);
  for (let i = 0; i < history.length; i++) {
    const x = 132 + i * 69;
    d.box(x - 31, 124, 62, 46, i < written ? P.kvSoft : P.surface, i < written ? P.kv : P.line);
    if (i < written) {
      d.text(history[i], x, 137, 11.6, P.kvInk);
      d.num(`K${i + 1} V${i + 1}`, x, 156, 10.7, P.kvInk);
    } else d.dot(x, 147, 1.5, P.joint);
  }
  d.head(650, 191, "已选出的词元", `${printed} / 4`);
  const pulse = ease(u, 0.62, 0.94);
  d.arrow(608, 106, 644, 106, P.token);
  if (pulse > 0 && pulse < 1) d.dot(mix(608, 644, pulse), 106, 3.6, P.tokenInk);
  d.receipt(650, 46, 191, 133, output, printed, decode ? clock + 1 : u, decode ? "继续预测" : "第三幕的结果");
  d.strip(
    12,
    204,
    829,
    decode
      ? `已处理 ${written} 个位置　　　${printed === 4 ? "最后的问号还没送回，缓存里没有它的 KV" : `输入「${output[step]}」后，预测「${output[step + 1]}」`}`
      : "末位「猫」的隐藏向量　→　词表打分　→　采样「。」　　　第一步已经得到首个输出词元",
  );
}

function firstResponse(d, p) {
  const P = d.P;
  const time = Math.round(380 * ramp(p, 0.025, 0.82));
  d.head(12, 828, "一次流式请求 · 客户端时钟", `${time} ms`);
  d.body(12, 46, 828, 129);
  const marks = [
    [50, "发出", 0, "comm"],
    [210, "响应首字节", 60, "comm"],
    [446, "收到有效片段", 280, "token"],
    [686, "首个字符上屏", 320, "kv"],
  ];
  const durations = [0, 60, 280, 320, 380];
  for (let i = 0; i < 4; i++) {
    const [x, name, ms, key] = marks[i];
    const on = time >= ms;
    const cx = x + 52;
    d.token(name, cx, 78, 137, 30, key);
    if (i < 3) {
      const next = marks[i + 1][0] + 52;
      d.line(cx, 110, next, 110, P.line, 3);
      d.line(cx, 110, mix(cx, next, ramp(time, durations[i], durations[i + 1])), 110, P[key], 3);
    }
    d.dot(cx, 110, 5.6, on ? P[key] : P.lid, P[key]);
    d.num(["START", "TTFB", "TTFT", "TTFC"][i], cx, 133, 11.5, P[`${key}Ink`]);
    d.num(`${ms} ms`, cx, 154, 13.5, on ? P.ink : P.muted);
  }
  d.strip(
    12,
    203,
    828,
    "同一起点　　　　首个响应字节 60 ms　　　　首个有效片段 280 ms　　　　首个字符可见 320 ms",
    "comm",
  );
}

function stream(d, p) {
  const P = d.P,
    now = ramp(p, 0.035, 0.85);
  const groups = [
    ["。", 0, 1],
    ["你呢", 1, 3],
    ["？", 3, 4],
  ];
  const completed = now >= 1 ? 3 : Math.floor(now * 3);
  d.head(12, 205, "示例编号", "4 tokens");
  d.body(12, 46, 205, 136);
  for (let i = 0; i < 4; i++) {
    const y = 66 + i * 32;
    d.num(`#${generatedIds[i]}`, 59, y, 11.6, P.ink);
    d.arrow(88, y, 133, y, P.token);
    d.token(output[i], 168, y, 57, 25);
  }
  d.head(308, 244, "增量反分词", "3 SSE");
  d.body(308, 46, 244, 136);
  for (let j = 0; j < 3; j++) {
    const [letters, start, end] = groups[j];
    const y = 69 + j * 45,
      travel = ease(now * 3 - j, 0, 0.51);
    for (let i = start; i < end; i++) {
      const from = 66 + i * 32;
      d.line(225, from, 300, y, P.joint);
      if (travel > 0 && travel < 1) d.dot(mix(225, 300, travel), mix(from, y, travel), 3.5, P.token);
    }
    d.text(`片段 ${j + 1}`, 357, y, 11.2, P.ink2);
    d.token(letters, 474, y, 113, 32, "comm", travel > 0.7);
    const t = ease(now * 3 - j, 0.5, 0.99);
    d.line(563, y, 628, 113, P.joint);
    if (t > 0 && t < 1) d.dot(mix(563, 628, t), mix(y, 113, t), 4, P.comm);
  }
  d.head(636, 205, "客户端", "请求 A");
  d.receipt(636, 47, 205, 133, output, [0, 1, 3, 4][completed], now * 2, "流式显示");
  d.strip(12, 204, 829, "4 个输出词元　→　3 个有效片段　　　　这一条请求还在输出，下一条已经到达");
}

export const conversation = makeFilm([
  {
    label: "首词",
    title: "第三幕选出的句号，就是首个输出",
    caption: "读完「我喜欢小猫」，末位的分布选出「。」。这一步就是预填充。",
    subtitle:
      "沿用第三幕的一次采样。这里没有复用前缀，提示词一次处理完。四个已知位置可以并行参与前向，逐层写入 KV。最后一个输入位置的分布用于预测首个输出词元。画面用单层槽位代表各层的键和值。",
    draw: (d, p) => engine(d, p, false),
  },
  {
    label: "复用 KV",
    title: "同一个实例怎样接着往下写？",
    caption: "把句号送回同一个模型。每次只补一个位置的 KV，再选出下一个词元。",
    subtitle:
      "常规单词元解码中，刚采样的输出要等它作为输入时才会写入 KV。生成「。你呢？」后已处理七个位置。以 Qwen3-8B 的 BF16 KV 为例，36 层 × 8 个 KV 头 × 128 维 × 2 份 × 2 字节 = 144 KiB / 位置，4096 个位置占 576 MiB，不含分块余量与多卡复制。",
    draw: (d, p) => engine(d, p, true),
  },
  {
    label: "首响",
    title: "模型选出首词和用户看到首字是同一刻吗？",
    caption: "收到第一个响应字节时，正文可能还没到。有效片段到达后，客户端还需要显示它。",
    subtitle:
      "横向按事件顺序排列，间距不代表耗时。教学时间从客户端实际发出请求算起。TTFB 取首个响应字节，TTFT 取首个有效输出片段，TTFC 在此指首个可见正文字符上屏。客户端计时与服务端指标有不同边界。",
    draw: firstResponse,
  },
  {
    label: "流式返回",
    title: "一个词元一定对应一个流式片段吗？",
    caption: "这次「你」和「呢」一起送达。如果另一个人也发来请求，机器怎么分配空间？",
    subtitle:
      "词元编号仅为示意。按顺序回看一次客户端接收过程。输出处理器增量反分词，必要时等待完整字节或暂存可能匹配停止串的尾部。一个 SSE 事件可以包含多个词元，也可以没有正文。",
    draw: stream,
  },
]);

export function batch(d, p, long) {
  const P = d.P;
  // Replay the same vacant slot with only the arriving workload changed.
  const incoming = long ? "L" : "D";
  const t = ease(p, 0.25, 0.54),
    exit = ease(p, 0.05, 0.26),
    admitted = t === 1;
  d.head(12, 173, "下一条", long ? "8K 输入" : "短请求", P.weightInk);
  d.body(12, 47, 173, 135);
  d.tape(25, 65, 147, 67, 80 * t);
  d.label(long ? "这一步只算 256 个位置" : "预算足够，可以加入", 98, 155);
  d.head(254, 294, "同一批次", "4 slots");
  d.body(254, 47, 294, 135);
  for (const [i, id] of ["A", "B", "C", "F"].entries()) {
    const y = 67 + i * 31;
    d.box(263, y - 13, 275, 27, P.surface, P.line);
    d.num(i + 1, 278, y, 10, P.muted);
    if (i !== 1) d.ticket(id, 313, y, "token", 36, 22);
    const active = i !== 1 || admitted;
    d.text(
      i !== 1 ? "解码" : admitted ? (long ? "分块预填充" : "新请求") : exit < 1 ? "完成" : "已释放",
      378,
      y,
      10.6,
      i === 1 ? P.weightInk : P.tokenInk,
    );
    d.meter(
      431,
      y - 3,
      96,
      7,
      active ? (i === 1 ? ramp(p, 0.54, 0.87) : ramp(p, 0.01, long ? 0.95 : 0.68)) : 0,
      i === 1 ? "weight" : "token",
      10,
    );
  }
  if (exit < 1) d.ticket("B", 313 + 210 * exit, 98 - 45 * Math.sin(exit * Math.PI), "off", 36, 22);
  d.arrow(196, 98, 246, 98, P.weight);
  d.ticket(incoming, mix(98, 313, t), 98, "weight", mix(56, 36, t), mix(37, 22, t));
  d.arrow(561, 112, 600, 112, P.token);
  d.head(607, 233, "C 的逐词间隔", "ITL");
  d.body(607, 47, 233, 135);
  const samples = long ? mixedIntervals : shortIntervals;
  const x = (i) => 627 + i * 19,
    y = (v) => 153 - v;
  const progress = ramp(p, 0.08, 0.92) * 10,
    cursor = Math.floor(progress);
  d.line(x(0), y(25), x(10), y(25), P.weight);
  d.num("25 ms", x(10), y(25) - 9, 9.8, P.weightInk, "right");
  for (let i = 0; i < 10 && i < progress; i++) {
    const u = ramp(progress, i, i + 1);
    d.line(
      x(i),
      y(samples[i]),
      x(i + u),
      y(mix(samples[i], samples[i + 1], u)),
      long && [4, 5].includes(i) ? P.accent : P.token,
      2,
    );
  }
  d.dot(
    x(progress),
    y(mix(samples[cursor], samples[Math.min(10, cursor + 1)], progress - cursor)),
    3,
    P.tokenInk,
  );
  d.num(admitted ? `${samples[5]} ms` : "…", 725, long ? 60 : 97, 12.5, long ? P.accent : P.tokenInk);
  d.strip(
    12,
    205,
    828,
    long
      ? "同批的 C 还在解码　　　　这一步加入 256 个输入位置，输出间隔由 19 增至 80 ms"
      : "B 结束，释放独占缓存块　　　　调度器有预算，接入 D　　　　A、C、F 继续生成",
    long ? "weight" : "token",
  );
}

// Two idealized workloads move the same 1 GB at 500 GB/s. Varying the
// arithmetic at 100 TFLOP/s changes which lower bound is tighter.
export function bottleneckIntro(d, p) {
  const P = d.P,
    t = ramp(p, 0.03, 0.87) * 4;
  for (let i = 0; i < 2; i++) {
    const x = i ? 448 : 12,
      work = i ? 4 : 1,
      total = Math.max(2, work),
      key = i ? "weight" : "kv";
    d.head(
      x,
      392,
      i ? "高复用 · 多个位置" : "低复用 · 少量位置",
      i ? "400 FLOP/B" : "100 FLOP/B",
      P[`${key}Ink`],
    );
    d.body(x, 44, 392, 136);
    for (let j = 0; j < 2; j++) {
      const y = 76 + j * 42,
        duration = j ? work : 2,
        color = j ? "weight" : "kv";
      d.text(j ? "计算" : "访存", x + 33, y, 11, P[`${color}Ink`]);
      d.num(j ? `${work * 100} GFLOP` : "1 GB", x + 110, y, j ? 9.8 : 11.5, P.ink, "right");
      d.box(x + 118, y - 13, 202, 26, P.off, P.line);
      d.box(x + 118, y - 13, Math.min(t, duration) * 50, 26, P[`${color}Soft`], P[color]);
      for (let k = 1; k < 4; k++) d.line(x + 118 + 50 * k, y - 12, x + 118 + 50 * k, y + 12, P.joint, 0.6);
      d.num(`${duration} ms`, x + 354, y, 11.8, P.ink);
    }
    d.text(`${i ? "算力" : "带宽"}给出的下界更高`, x + 119, 156, 12, P[`${key}Ink`]);
    d.num(`≥ ${total} ms`, x + 306, 156, 14, P[`${key}Ink`]);
  }
  d.strip(
    12,
    204,
    828,
    "教学假设　　　　带宽 500 GB/s　　　　算力 100 TFLOP/s　　　　即使能完全重叠，也得等较慢的一项",
  );
}

// The final scene replays the lab's unmodified reference trace. Experiment
// settings stay private to the lab and cannot rewrite the film's narrative.
const trace = measure(defaults.benchmark);
export function verification(d, p) {
  const P = d.P,
    now = ramp(p, 0.03, 0.89) * WINDOW_MS;
  d.head(12, 210, "重启后", "4 / 4");
  d.body(12, 43, 210, 137);
  for (let i = 0; i < 4; i++) {
    const y = 71 + 28 * i;
    d.num(`R${i}`, 42, y, 11.5, P.ink2);
    d.meter(65, y - 5, 80, 10, retry.fits[i] ? 1 : 0, "token", 6);
    d.text("就绪", 179, y, 11.5, P.tokenInk);
  }
  d.head(263, 329, "回放六条请求", `${Math.round(now)} ms`);
  d.body(263, 43, 329, 137);
  let done = 0,
    ok = 0;
  for (let i = 0; i < trace.rows.length; i++) {
    const row = trace.rows[i],
      y = 61 + i * 20;
    const finished = now >= row.end;
    const pass = row.ttft <= SLO_MS;
    const x = (ms) => 302 + (186 * ms) / WINDOW_MS;
    d.num(row.id, 285, y, 10.6, P.ink);
    d.line(302, y, x(WINDOW_MS), y, P.line, 1.9);
    if (now >= row.sent) {
      d.line(x(row.sent), y, x(Math.min(row.first, now)), y, P.kv, 6);
      if (now >= row.first) d.line(x(row.first), y, x(Math.min(row.end, now)), y, P.token, 6);
    }
    if (finished) {
      done++;
      if (pass) ok++;
    }
    d.num(
      finished ? `${row.ttft} ms` : now >= row.sent ? "…" : "—",
      573,
      y,
      10.7,
      finished ? (pass ? P.tokenInk : P.accent) : P.muted,
      "right",
    );
  }
  d.head(637, 201, "只看窗内完成", "2 s");
  d.body(637, 43, 201, 137);
  for (let i = 0; i < 2; i++) {
    const y = 83 + i * 59,
      count = i ? ok : done;
    d.text(i ? "首词达标" : "已完成", 688, y - 10, 11, P.ink2);
    d.num(`${count} 条`, 688, y + 10, 12, P.ink);
    d.token(`${(count / trace.seconds).toFixed(1)}/s`, 783, y, 83, 37, i ? "token" : "kv", now === WINDOW_MS);
  }
  d.strip(
    12,
    204,
    826,
    `首词上限 ${SLO_MS} ms　　　E 首词超标，F 跨窗　　　同一组样本可在配套「流式压测」专题实验改变负载后复测`,
    "token",
  );
}
