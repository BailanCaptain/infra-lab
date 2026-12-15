import { ease, mix, ramp } from "./workshop-drawing.js";
import { TIMED, CACHED, INPUT, OUTPUT, MEMORY } from "./workshop-sample.js";

function prompt(d, count, cached = 0) {
  for (let i = 0; i < INPUT.length; i++) {
    const x = 46 + 43 * (i % 4),
      y = 82 + 45 * Math.floor(i / 4);
    d.chip(INPUT[i], x, y, 34, 32, i < cached ? "kv" : "token", i < count);
  }
  d.badge(cached ? "前 4 个词元命中缓存" : "8 个输入词元", 110, 183, cached ? "kv" : "token");
}

function queue(d, p, alt) {
  const P = d.P,
    row = alt ? CACHED : TIMED.rows[2];
  const elapsed = ramp(p, 0.05, 0.8) * row.ttft;
  const wait = Math.min(row.wait, elapsed);
  const started = elapsed >= row.wait;
  const got = elapsed >= row.ttft;
  d.frame(10, 200, "客户端 · 请求 C", P.token, "示例");
  prompt(d, Math.floor(8 * ramp(p, 0, 0.19)), alt ? 4 : 0);
  d.frame(245, 293, "调度队列", P.comm, "两个运行位");
  d.frame(572, 278, "首词时钟", P.weight, "客户端");
  d.wire(210, 104, 245, 104, P.token, ramp(p, 0.09, 0.22));
  d.wire(538, 104, 572, 104, P.token, ramp(p, 0.7, 0.82));
  d.text("等待", 296, 60, 11, P.muted);
  d.text("运行", 470, 60, 11, P.muted);
  d.box(262, 81, 68, 67, P.sunken, P.lineStrong, 6);
  d.wire(330, 97, 427, 93, P.comm, wait / row.wait);
  d.chip(started ? "" : "A", 471, 93, 80, 34, "weight", !started);
  const next = TIMED.rows[3];
  const now = row.sent + elapsed;
  const replaced = now >= next.start;
  d.chip(replaced ? "" : "B", 471, 138, 80, 34, "weight", !replaced);
  if (now >= next.sent) {
    const v = ease(now, next.start, next.start + 36);
    d.chip(next.id, mix(296, 471, v), mix(128, 138, v), 45, 27, "weight");
  }
  const u = ease(elapsed, row.wait, row.wait + 75);
  d.chip("C", mix(296, 471, u), 97 - 4 * u, 45, 27, "token");
  d.badge(started ? "A 完成，C 接替 A" : "两个位置都在忙", 392, 190, started ? "token" : "comm");
  for (const [i, label, time, col] of [
    [0, "发送", row.sent, "token"],
    [1, "开算", row.start, "comm"],
    [2, "首词", row.first, "weight"],
  ]) {
    const x = 608 + i * 103,
      seen = row.sent + elapsed >= time;
    d.text(label, x, 63, 11, seen ? P.ink : P.muted);
    d.num(time, x, 112, 12, seen ? P[col + "Ink"] : P.muted);
    if (i < 2) d.line(x, 88, x + 103, 88, P.lineStrong, 1.5);
    d.dot(x, 88, 4.5, seen ? P[col] : P.lineStrong);
  }
  const head = started ? 711 + 103 * ((elapsed - row.wait) / row.prefill) : 608 + 103 * (wait / row.wait);
  d.line(608, 88, Math.min(711, head), 88, P.comm, 2.3);
  if (started) d.line(711, 88, head, 88, P.weight, 2.3);
  d.dot(head, 88, 6, d.tint(P.token, 0.25));
  d.dot(head, 88, 3, P.token);
  d.text("排队 " + row.wait + " ms  +  预填充 " + row.prefill + " ms", 711, 156, 11, P.ink2);
  d.badge("TTFT  " + Math.round(elapsed) + " ms", 711, 192, got ? "token" : "weight", 12);
}

function prefill(d, p, alt) {
  const P = d.P,
    row = alt ? CACHED : TIMED.rows[2],
    cached = alt ? 4 : 0;
  d.frame(10, 200, "输入序列", P.token, "请求 C");
  prompt(d, 8, cached);
  d.frame(253, 292, "并行预填充", P.weight, "Prefill");
  d.frame(590, 260, "留给下一轮", P.kv, "KV 缓存");
  for (const [i, label] of ["位置", "Q", "K", "V"].entries()) d.text(label, 281 + i * 79, 52, 10, P.muted);
  const u = ramp(p, 0.1, 0.76);
  for (let i = 0; i < 8; i++) {
    const y = 70 + i * 19;
    const progress = ramp(u, 0.025 * i, 0.75 + 0.025 * i);
    const reused = i < cached;
    const cx = 281;
    d.text(INPUT[i], cx, y, 11, reused ? P.kvInk : P.ink);
    for (let k = 0; k < 3; k++) {
      const x = 334 + k * 79,
        color = k === 0 ? P.token : P.kv;
      if (reused && k === 0) {
        d.text("跳过", x + 23, y, 10, P.kvInk);
        continue;
      }
      for (let j = 0; j < 5; j++) {
        const a = reused ? 1 : ramp(progress, 0.08 * j, 0.08 * j + 0.35);
        const strength = 0.38 + 0.095 * ((i * 5 + k * 2 + j * 3) % 6);
        d.box(x + j * 10, y - 6, 8, 12, d.tint(color, 0.06 + a * strength), d.tint(color, 0.28), 1.4);
      }
    }
    if (!reused) d.wire(210, y, 253, y, P.token, ramp(p, 0.01 + i * 0.012, 0.23 + i * 0.012));
    d.wire(545, y, 590, y, P.kv, reused ? 1 : ramp(progress, 0.58, 0.94));
    d.box(609, y - 6, 70, 12, P.sunken, P.line, 2);
    d.box(
      609,
      y - 6,
      70 * (reused ? 1 : ramp(progress, 0.6, 1)),
      12,
      d.tint(P.kv, reused ? 0.45 : 0.86),
      null,
      2,
    );
  }
  d.text("下一词", 768, 69, 11, P.muted);
  d.wire(689, 118, 728, 118, P.weight, ramp(p, 0.66, 0.82));
  d.chip(p >= 0.76 ? OUTPUT[0] : "…", 774, 118, 66, 55, "token", p >= 0.76);
  d.badge(row.prefill + " ms", 774, 185, "weight");
}

function decode(d, p, alt) {
  const P = d.P,
    row = alt ? CACHED : TIMED.rows[2];
  const elapsed = (row.end - row.first) * ramp(p, 0.06, 0.86);
  const now = row.first + elapsed;
  const made = row.tokens.filter((x) => x <= now).length;
  const step = Math.min(2, made - 1),
    u = ramp(now, row.tokens[step], row.tokens[step + 1]);
  d.frame(10, 249, "可复用的历史", P.kv, "KV 缓存");
  d.frame(305, 213, "单步解码", P.weight, "Decode");
  d.frame(566, 284, "逐词返回", P.token, "请求 C");
  for (let i = 0; i < 11; i++) {
    const x = 37 + (i % 4) * 53,
      y = 69 + Math.floor(i / 4) * 43;
    const added = i < 8 + step || (i === 8 + step && u > 0.48);
    d.chip(INPUT[i] || OUTPUT[i - 8], x + 14, y, 43, 32, "kv", added);
  }
  d.text("本轮只送入一个新词元", 135, 199, 11, P.muted);
  d.wire(259, 116, 305, 116, P.kv, u);
  d.chip(OUTPUT[step], 410, 68, 41, 30, "token");
  d.wire(410, 86, 410, 101, P.weight, ramp(u, 0, 0.35));
  d.bank(361, 112, 7, 3, 15, Math.round(21 * ramp(u, 0.18, 0.75)), "weight");
  d.badge("第 " + (step + 1) + " 轮", 410, 191, "weight");
  d.wire(518, 116, 566, 116, P.token, ramp(u, 0.4, 0.97));
  for (let i = 0; i < 4; i++) {
    const x = 614 + i * 63,
      ready = i < made;
    d.chip(ready ? OUTPUT[i] : "", x, 102, 48, 46, "token", ready);
    d.num(row.tokens[i], x, 149, 11, ready ? P.tokenInk : P.muted);
  }
  d.text("客户端收到时刻 · ms", 708, 59, 10, P.muted);
  d.badge(made === 4 ? "末词已到" : "已收到 " + made + " / 4", 708, 190);
}
export const requestScenes = [queue, prefill, decode];

// Two chunks, one representative element in each. Every rank owns one
// reduction in round one and shares that result in round two.
function collective(phase) {
  return (d, p, alt) => {
    const P = d.P,
      rate = alt ? 100 : 200,
      ms = (25 * 8) / rate;
    const advance = ramp(p, 0.09, alt ? 0.81 : 0.45);
    const sending = phase > 0,
      done = advance >= 1;
    const f = ease(p, 0.15, 0.75);
    const left = phase === 1 ? 2 : 8,
      right = phase === 1 ? 5 : 6;
    d.frame(10, 224, "设备 A", P.token, "Rank 0");
    d.frame(257, 346, sending ? "双向链路" : "分成两个等长片段", P.comm, rate + " Gbit/s");
    d.frame(626, 224, "设备 B", P.kv, "Rank 1");
    for (const side of [0, 1]) {
      const center = 122 + 616 * side;
      const key = side ? "kv" : "token";
      for (let part = 0; part < 2; part++) {
        const x = center + (part ? 45 : -45);
        const owned = side === part;
        const value = side ? [5, 4][part] : [3, 2][part];
        const sum = part ? 6 : 8;
        const ready = phase === 2 ? owned || done : phase === 1 && owned && done;
        const leaving = (phase === 2 && !owned && !done) || (phase === 1 && !owned && advance > 0.4);
        d.text("分片 " + (part + 1), x, 59, 11, P.muted);
        d.chip(
          leaving ? "" : ready ? String(sum) : String(value),
          x,
          94,
          73,
          41,
          ready ? "weight" : key,
          !leaving,
        );
        d.bank(x - 28, 131, 5, 2, 12, leaving ? 0 : Math.round(10 * (phase ? 1 : f)), ready ? "weight" : key);
      }
      const math = side ? "2 + 4 = 6" : "3 + 5 = 8";
      const label =
        phase === 0
          ? "局部结果"
          : phase === 1
            ? done
              ? math
              : "等待对端分片"
            : done
              ? "总和  [ 8, 6 ]"
              : "交换已求和的分片";
      d.badge(label, center, 191, phase && done ? "weight" : key);
    }
    if (!sending) {
      for (let i = 0; i < 2; i++) {
        const y = 81 + i * 66,
          part = i + 1;
        d.text("分片 " + part, 285, y, 10, P.muted);
        d.chip(i ? "2" : "3", 344, y, 42, 35, "token");
        d.text("+", 381, y, 15, P.muted);
        d.chip(i ? "4" : "5", 420, y, 42, 35, "kv");
        d.wire(449, y, 490, y, P.comm, f);
        d.chip(f >= 0.85 ? (i ? "6" : "8") : "?", 525, y, 44, 35, "weight", f >= 0.85);
      }
      d.text("每格展示该分片中的一个元素", 430, 197, 10, P.muted);
      return;
    }
    for (let i = 0; i < 2; i++) {
      const y = i ? 149 : 83,
        x0 = i ? 628 : 232,
        x1 = i ? 232 : 628,
        key = i ? "kv" : "token";
      const color = P[key];
      const x = mix(x0, x1, advance);
      d.text(i ? "B → A" : "A → B", 319, y - 20, 11, P[key + "Ink"]);
      d.line(363, y - 20, 558, y - 20, P.lineStrong);
      d.line(363, y - 20, 363 + 195 * advance, y - 20, color, 1.7);
      d.wire(x0, y, x1, y, color, advance);
      for (let k = 0; k < 7; k++) {
        const u = ramp(advance * 1.3 - k * 0.05);
        d.box(mix(x0, x1, u) - 3, y + 9, 6, 5, d.tint(color, 0.8), null, 1);
      }
      if (!done) d.chip(String(i ? right : left), x, y, 29, 24, phase === 2 ? "weight" : key);
      else d.badge(i ? "B 的分片已到 A" : "A 的分片已到 B", 430, y, key, 10);
    }
    d.badge("单向 25 MB  ·  每轮至少 " + ms + " ms", 430, 195, "comm");
  };
}
export const networkScenes = [0, 1, 2].map(collective);

function budget(d, p, alt) {
  const P = d.P,
    mem = MEMORY[+alt];
  const used = mem.weights + mem.other;
  d.frame(10, 226, "显存预算", P.weight, "示例");
  d.frame(274, 319, "卡上高带宽内存", P.kv, "HBM");
  d.frame(631, 219, "留给 KV 的空间", P.token);
  const items = [
    ["可用预算", mem.budget, "kv"],
    ["模型权重", mem.weights, "weight"],
    ["其他占用", mem.other, "comm"],
  ];
  for (const [i, [label, amount, key]] of items.entries()) {
    const y = 72 + i * 55;
    d.text(label, 27, y, 11, P.ink, "left");
    d.num((i ? "− " : "") + amount + " GiB", 216, y, 12, P[key + "Ink"], "right");
    if (i < 2) d.line(26, y + 27, 217, y + 27, P.line);
    d.wire(236, y, 274, y, P[key], ramp(p, 0.01 + i * 0.22, 0.23 + i * 0.22));
  }
  const filled = ramp(p, 0.09, 0.79) * mem.budget;
  for (let i = 0; i < mem.budget; i++) {
    const key = i < mem.weights ? "weight" : i < used ? "comm" : "token";
    const x = 295 + (i % 8) * 35,
      y = 56 + Math.floor(i / 8) * 40;
    const u = ramp(filled, i, i + 1);
    d.box(x, y, 30, 32, P.sunken, P.lineStrong, 4);
    d.box(x, y + 32 * (1 - u), 30, 32 * u, d.tint(P[key], 0.73), null, 4);
    if (u > 0.7) d.line(x + 5, y + 5, x + 25, y + 5, P[key + "Soft"], 1.5);
  }
  d.text("每格 1 GiB", 432, 197, 11, P.muted);
  d.wire(593, 118, 631, 118, P.token, ramp(p, 0.66, 0.82));
  d.text("可分配的 KV 缓存", 740, 66, 11, P.muted);
  // The cells animate allocation. The budget is already known on the first frame.
  d.num(mem.kv + " GiB", 740, 113, 25, P.tokenInk);
  d.line(652, 151, 830, 151, P.line);
  d.num("24 − " + mem.weights + " − 4 = " + mem.kv, 740, 185, 12);
}

function kvSpace(d, p, alt) {
  const P = d.P,
    m = MEMORY[+alt];
  d.frame(10, 204, "长请求", P.token, "各占 " + m.perRequest + " GiB");
  d.frame(270, 324, "KV 缓存池", P.kv, m.kv + " GiB");
  d.frame(650, 200, "最多同时容纳", P.weight, "示例");
  let count = 0;
  for (let i = 0; i < 4; i++) {
    const y = 64 + i * 43,
      id = "ABCD"[i],
      fits = i < m.capacity;
    const u = ramp(p, 0.04 + i * 0.18, 0.2 + i * 0.18);
    if (u === 1 && fits) count++;
    d.chip(id, 52, y, 40, 29, "token", u > 0);
    for (let j = 0; j < 4; j++)
      d.box(93 + j * 24, y - 10, 20, 20, u ? P.kvSoft : P.sunken, u ? P.kv : P.lineStrong, 3);
    d.wire(214, y, 270, y, fits ? P.kv : P.accent, u);
    const free = Math.max(0, Math.min(m.perRequest, m.kv - i * m.perRequest));
    for (let k = 0; k < 4; k++) {
      const x = 292 + k * 49;
      if (k < free) {
        d.box(x, y - 14, 44, 28, P.sunken, P.lineStrong, 4);
        if (fits) {
          d.box(x, y - 14, 44 * ramp(u * 4, k, k + 1), 28, P.kvSoft, P.kv, 4);
          if (u === 1) d.num(id + (k + 1), x + 22, y, 11, P.kvInk);
        }
      } else d.line(x, y, x + 42, y, P.lineStrong);
    }
    d.text(u < 1 ? "" : fits ? "已分配" : "需等待", 542, y, 11, fits ? P.tokenInk : P.accent);
  }
  d.num(count + " / 4", 750, 86, 23, P.tokenInk);
  d.text("只按 KV 容量估算", 750, 123, 11, P.muted);
  d.badge("剩余 " + (m.kv - count * m.perRequest) + " GiB", 750, 177, "kv");
}

function bandwidth(d, p, alt) {
  const P = d.P,
    m = MEMORY[+alt];
  d.frame(10, 210, "数据源 · HBM", P.kv, m.weights + " GiB");
  d.frame(240, 380, "有效读带宽", P.comm, m.bandwidth + " GiB/s");
  d.frame(640, 210, "计算单元", P.weight, "只读一次");
  const ms = 20 * ramp(p, 0.06, 0.88),
    u = Math.min(1, ms / m.transferMs);
  const units = u * m.weights;
  const received = Math.floor(units);
  d.bank(52, 73, 4, 3, 32, m.weights, "kv");
  d.badge("已读 " + received + " / " + m.weights + " GiB", 115, 194, "kv");
  for (let i = 0; i < 3; i++) {
    const y = 73 + i * 37;
    d.wire(220, y, 640, y, P.comm, u);
  }
  for (let i = 0; i < m.weights; i++) {
    const x = ramp(units, Math.max(0, i - 1.6), i + 1);
    if (x > 0 && x < 1) d.chip(String(i + 1), mix(225, 634, x), 73 + (i % 3) * 37, 28, 23, "kv");
  }
  d.line(263, 182, 597, 182, P.lineStrong, 2);
  d.line(263, 182, 263 + 334 * (Math.min(ms, m.transferMs) / 20), 182, P.comm, 3);
  for (let i = 0; i <= 4; i++) {
    d.line(263 + i * 83.5, 178, 263 + i * 83.5, 186, P.muted);
    d.num(i * 5 + " ms", 263 + i * 83.5, 201, 10, P.muted);
  }
  d.bank(682, 61, 4, 3, 32, received, "weight");
  d.text("搬运至少需要", 745, 181, 10, P.muted);
  d.num(m.transferMs + " ms", 745, 201, 15, P.weightInk);
}

function bottleneck(d, p, alt) {
  const P = d.P,
    m = MEMORY[+alt],
    slow = m.transferMs > m.computeMs;
  const now = 21 * ramp(p, 0.06, 0.81);
  d.frame(10, 585, "单步耗时下界", P.kv, "理想重叠 · ms");
  d.frame(616, 234, "限制因素", P.token, "示例");
  const left = 113,
    scale = 21;
  for (const [i, [label, duration, key]] of [
    ["搬运", m.transferMs, "kv"],
    ["计算", m.computeMs, "weight"],
  ].entries()) {
    const y = 82 + i * 62;
    d.text(label, 60, y, 12, P[key + "Ink"]);
    d.box(left, y - 16, 20 * scale, 32, P.sunken, P.line, 4);
    d.box(left, y - 16, Math.min(now, duration) * scale, 32, d.tint(P[key], 0.62), P[key], 4);
    d.num(duration + " ms", 574, y, 11, P[key + "Ink"], "right");
  }
  for (let i = 0; i <= 5; i++) {
    d.line(left + i * 4 * scale, 175, left + i * 4 * scale, 181, P.lineStrong);
    d.num(i * 4, left + i * 4 * scale, 199, 10, P.muted);
  }
  const cursor = left + Math.min(now, m.lowerBoundMs) * scale;
  d.line(cursor, 53, cursor, 173, P.token, 1.8);
  d.dot(cursor, 52, 3, P.token);
  d.badge(slow ? "受带宽限制" : "受算力限制", 733, 71, slow ? "kv" : "weight", 12);
  d.num("max(" + m.transferMs + ", " + m.computeMs + ")", 733, 123, 14);
  d.text("至少 " + m.lowerBoundMs + " ms", 733, 176, 16, P.tokenInk);
}
export const hardwareScenes = [budget, kvSpace, bandwidth, bottleneck];
