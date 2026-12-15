import { mix, ramp } from "./workshop-drawing.js";
import {
  TIMED,
  CLOSED,
  CLIENT_LIMIT,
  INPUT,
  OUTPUT,
  WINDOW_MS,
  SLO_MS,
  concurrencyAt,
} from "./workshop-sample.js";

// Every screen reads the same six rows. The playhead stretches a selected
// interval for inspection; the displayed times always stay in trace units.
function pressure(d, p, alt) {
  const P = d.P,
    sample = alt ? CLOSED : TIMED;
  d.frame(10, 202, "固定条件", P.token, "教学样本");
  d.frame(232, 370, alt ? "闭环 · 完成后补发" : "定时 · 按计划发送", P.comm, "6 条请求");
  d.frame(622, 228, "客户端", P.kv, "在途上限 4");
  const warm = ramp(p, 0.01, 0.16);
  d.text("预热 10 次", 111, 67, 12);
  for (let i = 0; i < 10; i++)
    d.box(34 + 15.6 * i, 85, 12, 18, i < warm * 10 ? P.token : P.sunken, P.lineStrong, 2);
  d.text("预热不计入统计", 111, 126, 10, P.muted);
  d.line(30, 147, 194, 147, P.line);
  d.badge("输入 " + INPUT.length + "  ·  输出 " + OUTPUT.length, 111, 181, "token");
  const time = WINDOW_MS * ramp(p, 0.18, 0.9);
  const sent = sample.rows.filter((r) => p >= 0.18 && r.sent <= time).length;
  const x = (ms) => 300 + (ms / WINDOW_MS) * 276;
  for (let i = 0; i < 6; i++) {
    const row = sample.rows[i],
      y = 55 + i * 24,
      ready = i < sent;
    d.num(row.id, 261, y, 12, ready ? P.commInk : P.muted);
    d.line(x(0), y, x(WINDOW_MS), y, P.line);
    d.dot(x(row.sent), y, 4.5, ready ? P.comm : P.lineStrong);
    const left = x(row.sent) < 480;
    d.num(
      row.sent + " ms",
      x(row.sent) + (left ? 11 : -11),
      y,
      10,
      ready ? P.commInk : P.muted,
      left ? "left" : "right",
    );
  }
  d.line(x(time), 39, x(time), 187, P.comm, 1.6);
  d.num("0", x(0), 204, 10, P.muted);
  d.num("1000", x(1000), 204, 10, P.muted);
  d.num("2000", x(2000), 204, 10, P.muted);
  d.text("已发出", 736, 63, 11, P.muted);
  for (let i = 0; i < 6; i++) d.chip(sample.rows[i].id, 655 + i * 32, 93, 26, 29, "token", i < sent);
  d.text("仍在等回复", 736, 139, 11, P.muted);
  const active = sample.rows.filter((r) => p >= 0.18 && r.sent <= time && r.end > time);
  for (let i = 0; i < CLIENT_LIMIT; i++)
    d.chip(active[i]?.id || "·", 670 + i * 44, 177, 36, 32, "kv", !!active[i]);
}

function inflight(d, p, alt) {
  const P = d.P,
    sample = alt ? CLOSED : TIMED;
  const now = Math.round(500 * ramp(p, 0.04, 0.58));
  const stats = concurrencyAt(sample.rows, now);
  const x = (ms) => 63 + Math.min(ms, WINDOW_MS) * 0.221;
  d.frame(10, 520, "请求时间轴", P.comm, "客户端 · 2 s 样本");
  d.frame(546, 304, "实际并发", P.token, "教学样本");
  for (const [i, name, key] of [
    [0, "排队", "weight"],
    [1, "运行", "token"],
  ]) {
    d.box(349 + i * 78, 46, 17, 9, P[key], null, 2);
    d.text(name, 373 + i * 78, 51, 10, P.muted, "left");
  }
  d.badge(now + " ms", x(now), 50, "comm", 10);
  for (let i = 0; i < 6; i++) {
    const r = sample.rows[i],
      y = 73 + i * 22;
    const active = now >= r.sent && now < r.end;
    d.num(r.id, 37, y, 11, active ? P.ink : P.muted);
    d.line(63, y, 505, y, P.line);
    for (const [a, b, key] of [
      [r.sent, r.start, "weight"],
      [r.start, r.end, "token"],
    ]) {
      if (b <= a) continue;
      d.box(x(a), y - 7, x(b) - x(a), 14, d.tint(P[key], 0.14), d.tint(P[key], 0.38), 3);
      d.box(x(a), y - 7, x(Math.min(now, b)) - x(a), 14, d.tint(P[key], 0.87), null, 3);
    }
    if (active) d.dot(x(now), y, 4, P[r.start > now ? "weight" : "token"]);
  }
  d.line(x(now), 61, x(now), 193, P.comm, 1.5);
  for (let i = 0; i < 5; i++) d.num(i * 500, x(i * 500), 207, 10, P.muted);
  d.text("上限 " + CLIENT_LIMIT + " 条", 602, 59, 11, P.muted);
  for (let i = 0; i < 4; i++) {
    const r = sample.rows.filter((r) => now >= r.sent && now < r.end)[i];
    d.chip(r?.id || "空", 670 + i * 43, 59, 35, 27, r?.start > now ? "weight" : "token", !!r);
  }
  for (const [i, [n, label, key]] of [
    [stats.running, "运行", "token"],
    [stats.waiting, "排队", "weight"],
    [stats.inflight, "在途", "comm"],
  ].entries()) {
    const cx = 602 + 96 * i;
    d.num(n, cx, 113, 23, P[key + "Ink"]);
    d.text(label, cx, 143, 11, P.muted);
    if (i < 2) d.text(i ? "=" : "+", cx + 48, 113, 16, P.muted);
  }
  d.line(565, 166, 830, 166, P.line);
  d.badge("全窗峰值 " + sample.peak + "  ·  平均 " + sample.average.toFixed(2), 698, 194, "kv");
}

function firstToken(d, p, alt) {
  const P = d.P,
    row = (alt ? CLOSED : TIMED).rows[2];
  const now = mix(row.sent, row.first, ramp(p, 0.04, 0.76));
  const x = (ms) => 60 + (458 * (ms - row.sent)) / row.e2e;
  d.frame(10, 552, "请求 C · 从发送到首词", P.token, "客户端 · ms");
  d.frame(580, 270, "首词时延", P.weight, "TTFT");
  const mid = x(row.start),
    last = x(row.first);
  for (const [a, b, key, label] of [
    [60, mid, "weight", "等待"],
    [mid, last, "kv", "预填充"],
    [last, 518, "token", "后续输出"],
  ]) {
    d.box(a, 102, b - a - 1.5, 26, d.tint(P[key], 0.15), P[key], 3);
    d.box(a, 102, Math.min(b, x(now)) - a, 26, d.tint(P[key], 0.78), null, 3);
    d.text(label, (a + b) / 2, 154, 11, P[key + "Ink"]);
  }
  for (const [ms, label] of [
    [row.sent, "发出"],
    [row.start, "开算"],
    [row.first, "首词"],
    [row.end, "末词"],
  ]) {
    const xx = x(ms),
      seen = ms <= now;
    d.text(label, xx, 56, 11, seen ? P.ink : P.muted);
    d.num(ms, xx, 78, 12, seen ? P.ink : P.muted);
    d.line(xx, 91, xx, 134, P.lineStrong);
  }
  d.dot(x(now), 115, 7, d.tint(P.ink, 0.19));
  d.dot(x(now), 115, 3.8, P.ink);
  d.line(60, 178, 60, 188, P.weight, 1.5);
  d.line(60, 188, last, 188, P.weight, 1.5);
  d.line(last, 178, last, 188, P.weight, 1.5);
  d.num("TTFT", (60 + last) / 2, 204, 10.5, P.weightInk);
  d.text("首词收到 − 实际发送", 715, 67, 12, P.muted);
  d.num(Math.round(now - row.sent) + " ms", 715, 113, 26, P.weightInk);
  d.num(row.first + " − " + row.sent + " = " + row.ttft, 715, 154, 12);
  d.badge("其中排队 " + row.wait + " ms", 715, 193, "weight");
}

function intervals(d, p, alt) {
  const P = d.P,
    row = (alt ? CLOSED : TIMED).rows[2];
  const now = mix(row.first, row.end, ramp(p, 0.06, 0.82));
  const x = (ms) => 61 + (ms - row.first) * 1.27;
  d.frame(10, 550, "请求 C · 相邻词元间隔", P.comm, "ITL · 每包 1 个词元");
  d.frame(578, 272, "首词后的平均用时", P.kv, "TPOT");
  for (let k = 0; k < 4; k++) {
    const ms = row.tokens[k],
      cx = x(ms),
      ready = now >= ms;
    d.chip(ready ? OUTPUT[k] : "", cx, 75, 44, 37, "token", ready);
    d.line(cx, 97, cx, 123, P.lineStrong);
    d.num(ms, cx, 141, 11, ready ? P.tokenInk : P.muted);
    if (k === 3) continue;
    const xx = x(row.tokens[k + 1]),
      key = k === 1 ? "comm" : "kv";
    d.line(cx, 114, xx, 114, P.lineStrong);
    d.box(cx, 108, Math.min(xx, x(now)) - cx, 12, P[key], null, 3);
    d.num(row.gaps[k] + " ms", (cx + xx) / 2, 84, 11, P[key + "Ink"]);
  }
  d.dot(x(now), 114, 4, P.ink);
  d.badge("4 个输出词元，共 3 个间隔", 285, 190, "comm");
  d.num(row.tpot + " ms", 714, 82, 25, P.kvInk);
  d.num("(" + row.end + " − " + row.first + ") ÷ 3", 714, 119, 12);
  d.line(597, 147, 830, 147, P.line);
  d.text("整条请求 E2E", 714, 170, 10.5, P.muted);
  d.num(row.e2e + " ms", 714, 198, 16, P.ink);
}

function throughput(d, p, alt) {
  const P = d.P,
    sample = alt ? CLOSED : TIMED;
  const clock = WINDOW_MS * ramp(p, 0.01, 0.81);
  const sent = sample.rows.filter((r) => r.sent <= clock).length;
  const completed = sample.rows.filter((r) => r.end <= clock).length;
  d.frame(10, 440, "2 秒统计窗", P.token, Math.round(clock) + " / " + WINDOW_MS + " ms");
  d.frame(470, 380, "按窗内成功完成计数", P.kv, "教学样本");
  for (const [i, r] of sample.rows.entries()) {
    const y = 55 + i * 28,
      ready = clock >= r.sent,
      done = clock >= r.end;
    d.num(r.id, 37, y, 12, ready ? P.ink : P.muted);
    d.line(63, y, 243, y, P.lineStrong, 1.3);
    if (ready) {
      const x = mix(64, 242, ramp(clock, r.sent, r.end));
      d.line(63, y, x, y, P.token, 2);
      d.dot(x, y, 4, P.token);
    }
    for (let j = 0; j < 4; j++) {
      const on = clock >= r.tokens[j];
      d.box(269 + 20 * j, y - 8, 16, 16, on ? P.kv : P.sunken, on ? P.kv : P.lineStrong, 3);
    }
    d.text(
      done ? "已完成" : ready ? "在途" : "待发",
      397,
      y,
      11,
      done ? P.tokenInk : ready ? P.weightInk : P.muted,
    );
  }
  const counts = [
    ["发送速率", sent, "请求/s", "comm"],
    ["完成 QPS", completed, "请求/s", "token"],
    ["输出吞吐", completed * OUTPUT.length, "词元/s", "kv"],
    ["输入 + 输出", completed * (INPUT.length + OUTPUT.length), "词元/s", "weight"],
  ];
  for (const [i, [label, n, unit, key]] of counts.entries()) {
    const y = 66 + 40 * i;
    if (i) d.line(485, y - 20, 835, y - 20, P.line);
    d.text(label, 491, y, 11.5, P.ink, "left");
    d.num(n + " ÷ " + sample.seconds, 664, y, 11, P.muted, "right");
    d.text("=", 687, y, 12, P.muted);
    d.num((n / sample.seconds).toFixed(1), 767, y, 16, P[key + "Ink"], "right");
    d.text(unit, 830, y, 10.5, P.muted, "right");
  }
}

function goodput(d, p, alt) {
  const P = d.P,
    sample = alt ? CLOSED : TIMED;
  const scale = 0.405;
  const limitX = 57 + SLO_MS * scale;
  d.frame(10, 508, "首词达标检查", P.token, "TTFT ≤ " + SLO_MS + " ms");
  d.frame(537, 313, "达标吞吐", P.token, "Goodput");
  const present = ramp(p, 0.05, 0.74);
  let good = 0;
  for (const [i, row] of sample.rows.entries()) {
    const y = 54 + i * 25,
      done = row.end <= WINDOW_MS;
    d.num(row.id, 33, y, 11, P.ink2);
    if (!done) {
      d.text("窗口结束时仍在途", 61, y, 10, P.muted, "left");
      continue;
    }
    const ok = row.ttft <= SLO_MS,
      col = ok ? P.token : P.accent;
    const w = row.ttft * scale;
    const u = ramp(present, 0.08 * i, 0.55 + 0.08 * i);
    d.box(57, y - 7, w, 14, d.tint(col, 0.1), null, 3);
    d.box(57, y - 7, w * u, 14, d.tint(col, 0.84), null, 3);
    if (u >= 1) {
      if (ok) good++;
      d.num(row.ttft, 441, y, 11, ok ? P.tokenInk : P.accent, "right");
      d.text(ok ? "达标" : "超标", 468, y, 10.5, ok ? P.tokenInk : P.accent);
    }
  }
  d.line(limitX, 39, limitX, 191, P.ink, 1.3);
  d.text(SLO_MS + " ms", limitX, 205, 10.5, P.ink);
  d.text("成功 " + sample.done.length + " 条，达标 " + good + " 条", 693, 65, 12);
  d.num((good / sample.seconds).toFixed(1) + " req/s", 693, 104, 22, P.tokenInk);
  d.num(good + " ÷ " + sample.seconds + " s", 693, 138, 11, P.muted);
  d.line(557, 157, 828, 157, P.line);
  for (const [i, [label, value]] of [
    ["P50", sample.p50],
    ["P95", sample.p95],
  ].entries()) {
    const x = 618 + i * 154;
    d.text(label, x, 176, 10.5, P.muted);
    d.num(value + " ms", x, 201, 13, P.kvInk);
  }
}
export const benchmarkScenes = [pressure, inflight, firstToken, intervals, throughput, goodput];
