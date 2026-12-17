import { ease, mix, ramp } from "./workshop-drawing.js";
import { concurrencyAt, SLO_MS, WINDOW_MS } from "./workshop-sample.js";

const fmt = (n) => Number(n.toFixed(2));
const focus = (sample) => sample.rows[2];

// These traces share one clock, including work that crosses the end of
// the window. Keep the wall-clock labels independent of the playhead.
function timeline(d, s, now, end, title, highlight = false) {
  const P = d.P,
    x = (t) => 65 + 443 * Math.min(1, t / end);
  d.head(12, 524, title, `${now} ms`, P.commInk);
  d.body(12, 42, 524, 147);
  const h = 126 / s.rows.length;
  for (let i = 0; i <= 4; i++) {
    const a = x((i * end) / 4);
    d.line(a, 50, a, 181, P.line);
    d.num(fmt((i * end) / 4), a, 198, 9.2, P.muted);
  }
  for (const [i, r] of s.rows.entries()) {
    const y = 52 + (i + 0.5) * h;
    const featured = highlight && r === focus(s);
    if (featured) d.box(20, y - h * 0.5, 507, h, P.kvSoft);
    d.num(r.id, 35, y, Math.min(11, h * 0.85), featured ? P.kvInk : P.ink);
    if (r.sent >= end) {
      d.line(499, y - 2, 505, y, P.muted);
      d.line(499, y + 2, 505, y, P.muted);
      continue;
    }
    const height = Math.min(11, h * 0.64);
    d.box(x(r.sent), y - height / 2, x(r.end) - x(r.sent), height, P.off);
    for (const [a, b, k] of [
      [r.sent, r.start, "weight"],
      [r.start, r.end, "token"],
    ]) {
      const w = x(Math.min(now, b)) - x(a);
      if (w > 0) d.box(x(a), y - height / 2, w, height, P[k]);
    }
    d.dot(x(r.sent), y, 2.2, r.sent <= now ? P.ink2 : P.lineStrong);
    if (r.end <= now && r.end <= end) d.dot(x(r.end), y, 2.8, P.tokenSoft, P.tokenInk, 1.3);
    if (r.end > end) d.arrow(506, y, 520, y, P.weightInk);
  }
  d.line(x(now), 48, x(now), 182, P.accent, 1.35);
  d.box(x(now) - 3, 47, 6, 4, P.accent);
}

function counters(d, entries) {
  const P = d.P;
  d.body(577, 42, 264, 147);
  for (const [i, [name, value, key]] of entries.entries()) {
    const y = 54 + 44 * i;
    d.box(588, y, 242, 36, P[`${key}Soft`], P[key]);
    d.text(name, 600, y + 18, 11, P.ink2, "left");
    d.num(value, 818, y + 18, 14, P[`${key}Ink`] || P[key], "right");
  }
}

function load(d, p, s) {
  const P = d.P,
    now = Math.round(WINDOW_MS * ramp(p, 0.03, 0.86));
  timeline(d, s, now, WINDOW_MS, s.closed ? "闭环补发 · 客户端" : "定时发送 · 客户端");
  const active = s.sent.filter((r) => r.sent <= now && r.end > now);
  const issued = s.sent.filter((r) => r.sent <= now).length;
  d.head(577, 264, "在途上限", `${s.limit} 条`);
  d.body(577, 42, 264, 147);
  for (let i = 0; i < s.limit; i++) {
    const columns = Math.min(4, s.limit),
      w = 236 / columns,
      x = 590 + ((i % columns) + 0.5) * w;
    const y = 100 + (Math.floor(i / 4) - (s.limit > 4 ? 0.5 : 0)) * 56;
    const row = active[i];
    const key = row && row.start > now ? "weight" : "token";
    d.box(x - w * 0.44, y - 22, w * 0.88, 44, P.surface, P.joint);
    if (row) d.ticket(row.id, x, y, key, Math.min(45, w * 0.72), 30);
    else d.dot(x, y, 2.6, P.line);
  }
  d.label(`已发 ${issued} 条　·　在途 ${active.length} 条`, 708, 166);
  d.strip(
    12,
    207,
    828,
    `两秒采样　　　每条输入 ${s.input} 个词元　·　输出 ${s.output} 个词元　　　橙色排队　绿色执行`,
  );
}

function concurrency(d, p, s) {
  const P = d.P,
    now = Math.round(500 * ramp(p, 0, 0.35) + 1500 * ramp(p, 0.68, 0.94));
  const live = concurrencyAt(s.sent, now);
  timeline(d, s, now, WINDOW_MS, "在途请求 · 橙色排队，绿色执行", true);
  d.head(577, 264, "执行位", "2 slots", P.tokenInk);
  d.body(577, 42, 264, 147);
  for (let j = 0; j < 2; j++) {
    const y = 55 + j * 42;
    const row = s.sent.find((r) => r.slot === j && r.start <= now && now < r.end);
    d.box(589, y, 239, 37, P.surface, P.line);
    d.num(j + 1, 604, y + 18, 11, P.muted);
    if (row) {
      d.ticket(row.id, 638, y + 18, "token", 41, 26);
      d.label(now < row.first ? "预填充" : "解码", 698, y + 18, P.tokenInk);
      d.meter(729, y + 14, 87, 9, ramp(now, row.start, row.end), "token", 10);
    } else d.label("空闲", 710, y + 18);
  }
  const queue = s.sent.filter((r) => r.sent <= now && r.start > now);
  d.label("等待", 608, 159);
  if (!queue.length) d.label("无排队", 719, 159);
  for (const [i, r] of queue.entries()) d.token(r.id, 645 + i * 30, 159, 25, 25, "weight");
  d.strip(
    12,
    207,
    828,
    `在途 ${live.inflight}　＝　运行 ${live.running}　＋　排队 ${live.waiting}　　　　　窗口峰值 ${s.peak}　　　　　平均在途 ${fmt(s.average)}`,
  );
}

function firstToken(d, p, s) {
  const P = d.P,
    r = focus(s),
    now = Math.floor(mix(r.sent, r.first, ramp(p, 0.025, 0.85)));
  d.head(12, 527, "请求 C · 从实际发出到收到首个有效片段", `${now} ms`);
  d.body(12, 44, 527, 144);
  const x = (t) => 62 + ((t - r.sent) / r.ttft) * 425;
  for (const [a, b, key, v] of [
    [r.sent, r.start, "weight", "排队"],
    [r.start, r.first, "token", "预填充"],
  ]) {
    if (a === b) continue;
    const w = x(b) - x(a);
    d.box(x(a), 90, w, 42, P[`${key}Soft`], P[key]);
    d.box(x(a), 125, w * ramp(now, a, b), 7, P[key]);
    if (w > 60) d.text(v, (x(a) + x(b)) / 2, 107, 11, P[`${key}Ink`]);
  }
  for (const [t, txt] of [
    [r.sent, "发出"],
    [r.first, "首词"],
  ]) {
    d.text(txt, x(t), 65, 11, P.ink);
    d.num(`${t} ms`, x(t), 153, 11, P.ink2);
  }
  d.line(x(now), 82, x(now), 139, P.ink, 1.6);
  d.dot(x(now), 81, 3.5, P.token, P.joint);
  d.label(`开始计算　${r.start} ms`, 278, 172);
  d.arrow(549, 112, 570, 112, P.token);
  d.head(577, 264, "首词时延", `${r.ttft} ms`);
  counters(d, [
    ["排队耗时", `${r.wait} ms`, "weight"],
    ["预填充", `${r.prefill} ms`, "token"],
    ["当前计时", `${now - r.sent} ms`, "kv"],
  ]);
  d.strip(
    12,
    207,
    828,
    `请求 C　　　${r.first} ms　−　${r.sent} ms　＝　${r.ttft} ms　　　　单条跟踪不受窗口截断`,
    "kv",
  );
}

function gaps(d, p, s) {
  const r = focus(s),
    P = d.P,
    now = Math.round(mix(r.first, r.end, ramp(p, 0.015, 0.82)));
  const dx = (t) => 50 + (448 * (t - r.first)) / (r.end - r.first);
  const peak = Math.max(...r.gaps);
  d.head(12, 524, "请求 C · 相邻输出间隔", `${now} ms`);
  d.body(12, 43, 524, 146);
  for (const [i, t] of r.tokens.entries()) {
    const x = dx(t),
      reached = t <= now;
    if (i > 0) {
      const prev = dx(r.tokens[i - 1]),
        gap = r.gaps[i - 1],
        k = gap === peak ? "weight" : "token";
      const h = gap * 0.43;
      d.box(prev + 1, 150 - h, x - prev - 2, h, P[`${k}Soft`], P[k]);
      d.box(prev + 1, 150 - h, (x - prev - 2) * ramp(now, r.tokens[i - 1], t), h, P[k]);
      d.num(gap, (x + prev) / 2, 138 - h, s.output > 8 ? 9.3 : 11, P[`${k}Ink`]);
    }
    d.dot(x, 154, 2.65, reached ? P.ink : P.line);
  }
  d.line(dx(now), 57, dx(now), 157, P.accent);
  d.label("首词", 51, 173);
  d.label("末词", 496, 173);
  d.label(`最长间隔 ${peak} ms`, 276, 173, P.weightInk);
  d.head(577, 264, "收到的词元", `${r.tokens.filter((t) => t <= now).length} / ${s.output}`);
  counters(d, [
    ["首词时延", `${r.ttft} ms`, "kv"],
    ["平均 TPOT", `${fmt(r.tpot)} ms`, "token"],
    ["端到端", `${r.e2e} ms`, "weight"],
  ]);
  d.strip(
    12,
    207,
    828,
    `(${r.end} − ${r.first}) ms　÷　${s.output - 1} 个间隔　≈　${fmt(r.tpot)} ms　　　${s.output > 2 ? "平均值可能掩盖停顿" : "两个输出词元只有一次间隔"}`,
  );
}

function throughput(d, p, s) {
  const now = Math.round(WINDOW_MS * ramp(p, 0.02, 0.74));
  const finished = s.done.filter((r) => r.end <= now).length;
  timeline(d, s, now, WINDOW_MS, "两秒统计窗 · 圆点完成，箭头跨窗");
  d.head(577, 264, "窗内完成", `${finished} / ${s.sent.length}`);
  counters(d, [
    ["发出速率", `${s.issued} req/s`, "kv"],
    ["完成 QPS", `${s.qps} req/s`, "token"],
    ["输出吞吐", `${s.outputRate} tok/s`, "weight"],
  ]);
  d.strip(
    12,
    207,
    828,
    `窗内完成 ${s.done.length} 条　÷　2 s　＝　${s.qps} QPS　　　　计入对应的输入和输出共 ${s.totalRate} 词元/秒`,
  );
}

function goodput(d, p, s) {
  const P = d.P;
  const rows = s.sorted;
  const max = Math.max(SLO_MS * 1.3, (rows.at(-1)?.ttft || 0) * 1.08);
  const x = (t) => 59 + (t / max) * 355;
  const progress = ramp(p, 0.02, 0.81) * rows.length;
  d.head(12, 524, "窗内完成 · 按首词时延排序", `目标 ≤ ${SLO_MS} ms`, P.weightInk);
  d.body(12, 43, 524, 145);
  const dy = 123 / Math.max(1, rows.length);
  if (!rows.length) d.label("窗内无完成请求，无法计算分位数", 278, 117);
  for (const [i, r] of rows.entries()) {
    const y = 54 + (i + 0.5) * dy,
      h = Math.min(15, dy * 0.67);
    const t = ease(progress, i, i + 0.85);
    const pass = r.ttft <= SLO_MS;
    d.num(r.id, 35, y, 10, P.ink2);
    d.box(59, y - h / 2, x(r.ttft) - 59, h, P.off);
    d.box(59, y - h / 2, x(r.ttft * t) - 59, h, pass ? P.token : P.accent);
    d.num(`${r.ttft} ms`, 472, y, Math.min(11, dy * 0.85), pass ? P.tokenInk : P.accent);
  }
  if (rows.length) d.line(x(SLO_MS), 49, x(SLO_MS), 181, P.weightInk, 1.3);
  d.head(577, 264, "达标请求", rows.length ? `${s.met.length} / ${rows.length}` : "无样本");
  counters(d, [
    ["P50", s.p50 == null ? "—" : `${s.p50} ms`, "kv"],
    ["P95", s.p95 == null ? "—" : `${s.p95} ms`, "weight"],
    ["达标吞吐", `${s.goodput} req/s`, "token"],
  ]);
  d.strip(
    12,
    207,
    828,
    `每秒完成 ${s.qps} 条　　　　其中 ${s.goodput} 条满足首词目标　　　　超时 ${s.done.length - s.met.length} 条 / 2 秒`,
  );
}
export const benchmarkScenes = [load, concurrency, firstToken, gaps, throughput, goodput];
