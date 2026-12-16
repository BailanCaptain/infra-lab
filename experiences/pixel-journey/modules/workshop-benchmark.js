import { ease, mix, ramp } from "./workshop-drawing.js";
import {
  TIMED,
  CLOSED,
  CACHED,
  CLIENT_LIMIT,
  INPUT,
  OUTPUT,
  WINDOW_MS,
  SLO_MS,
  concurrencyAt,
} from "./workshop-sample.js";

const activeAt = (rows, now) => rows.filter((row) => row.sent <= now && row.end > now);
const countAt = (row, now) => row.tokens.filter((at) => at <= now).length;
const selected = (row) => row?.id === "C";

// Four physical client sockets. Running and waiting are measured on the same
// instant as the counter above the sockets, including a completion/admission tie.
function client(d, x, y, w, rows, now) {
  const P = d.P,
    live = activeAt(rows, now);
  d.head(x, w, "客户端在途", live.length + " / " + CLIENT_LIMIT);
  d.body(x, y, w, 125);
  for (let i = 0; i < CLIENT_LIMIT; i++) {
    const v = y + 20 + i * 27.5,
      row = live[i],
      focus = selected(row),
      waiting = row && row.start > now;
    d.box(x + 8, v - 11, w - 16, 22, focus ? P.tokenSoft : P.surface, focus ? P.token : P.line, 1.5);
    d.dot(x + 18, v, 2.75, !row ? P.line : waiting ? P.weight : P.token);
    d.num(row?.id || "–", x + 35, v + 0.5, 12.5, focus ? P.tokenInk : row ? P.ink : P.muted);
    d.text(
      row ? (waiting ? "等待" : "执行") : "空位",
      x + w * 0.59,
      v + 0.3,
      10.1,
      focus ? P.tokenInk : row ? P.ink2 : P.muted,
    );
    if (focus) d.meter(x + w - 28, v - 4, 14, 8, 1, "token", 3);
    else for (const off of [-1.6, 1.6]) d.line(x + w - 29, v + off, x + w - 17, v + off, P.line, 0.85);
  }
}

function pressure(d, p, alt) {
  const P = d.P,
    sample = alt ? CLOSED : TIMED;
  const warm = Math.floor(10 * ramp(p, 0.015, 0.16));
  const now = p < 0.18 ? -1 : Math.floor(WINDOW_MS * ramp(p, 0.18, 0.88));
  const issued = sample.rows.filter((r) => r.sent <= now).length;
  d.head(12, 167, "预热", warm + " / 10");
  d.body(12, 49, 167, 125);
  d.reel(35, 71, 12, warm / 7);
  d.reel(65, 71, 12, warm / 7);
  d.text("教学样本", 133, 71, 10.8, P.ink2);
  d.line(21, 91, 170, 91);
  d.meter(25, 104, 143, 19, warm / 10, "token", 10);
  d.label(warm < 10 ? "正在预热" : "预热完成", 95, 147, warm < 10 ? P.muted : P.tokenInk);
  d.label("预热不计入统计", 96);
  d.arrow(191, 111, 223, 111);
  d.head(228, 395, alt ? "闭环补发" : "定时发送", issued + " / " + sample.rows.length);
  d.tape(229, 45, 396, 134, issued * 7);
  const tx = (ms) => 269 + (ms / WINDOW_MS) * 335;
  const head = tx(Math.max(0, now));
  for (let i = 0; i <= 4; i++) {
    const x = tx(i * 500);
    d.line(x, 60, x, 165, P.line, 0.75);
    d.num(i * 500, x, 190, 9.5, P.muted);
  }
  for (let i = 0; i < sample.rows.length; i++) {
    const r = sample.rows[i],
      y = 67 + i * 17.7,
      x = tx(r.sent),
      lit = r.sent <= now;
    d.num(r.id, 246, y, 10.4, lit ? P.tokenInk : P.muted);
    d.line(tx(0), y, tx(WINDOW_MS), y, P.line, 0.8);
    if (lit) d.line(x, y, tx(Math.min(r.end, now)), y, P.token, 2.8);
    d.dot(x, y, 3.1, lit ? P.token : P.surface, P.joint);
    const left = x < 328;
    // Reserve a paper window for the stamp instead of drawing over its ink.
    const textWidth = String(r.sent).length * 5.55 + 18;
    d.box(left ? x + 6 : x - textWidth - 6, y - 6, textWidth, 12, P.tape, null, 0);
    d.num(r.sent + " ms", x + (left ? 8 : -8), y, 9.1, lit ? P.ink : P.muted, left ? "left" : "right");
  }
  if (now >= 0) {
    d.line(head, 55, head, 168, P.accent + "70", 1.15);
    d.box(head - 2.5, 53, 5, 5, P.accent, null, 0);
  }
  d.arrow(632, 111, 678, 111);
  client(d, 684, 49, 158, sample.rows, now);
  d.label("在途上限 " + CLIENT_LIMIT + " 条", 762);
  d.strip(
    12,
    205,
    830,
    "每条输入 " +
      INPUT.length +
      " 个词元　·　输出 " +
      OUTPUT.length +
      " 个词元　　　　统计窗 " +
      sample.seconds +
      " 秒　　　　客户端时间 " +
      Math.max(0, now) +
      " ms",
  );
}

// Pause at the dispatch boundary for the hand-off. The sample clock has
// no discontinuity at that pause. Only animation time is stretched.
function clockFor(p, row, holdAt500) {
  if (holdAt500) return Math.floor(500 * ramp(p, 0, 0.63));
  if (p < 0.45) return Math.floor(mix(row.sent, row.start, ramp(p, 0.12, 0.45)));
  return Math.floor(mix(row.start, row.first, ramp(p, 0.56, 0.81)));
}

// This mechanism is shared with the introductory request terminal. Only that
// terminal's alternate run reuses C's cached prefix.
export function dispatch(d, p, alt, mode) {
  const P = d.P,
    live = mode === "concurrency",
    cached = mode === "request" && alt;
  const sample = mode !== "request" && alt ? CLOSED : TIMED;
  const rows = cached ? sample.rows.map((r) => (selected(r) ? CACHED : r)) : sample.rows;
  const focus = rows[2],
    now = clockFor(p, focus, live);
  const { running, waiting, inflight } = concurrencyAt(rows, now);
  const jobs = activeAt(rows, now),
    queue = jobs.filter((r) => r.start > now);
  const slots = [null, null];
  for (const row of jobs.filter((r) => r.start <= now)) {
    const i = rows.indexOf(row) % 2;
    slots[slots[i] ? 1 - i : i] = row;
  }
  const left = 12,
    top = 49,
    server = 374,
    width = 197;
  const first = now >= focus.first,
    progress = ramp(now, focus.sent, focus.first);
  const arrival = live ? ease(now, focus.sent, focus.sent + 90) : ease(p, 0.012, 0.12);
  const handoff = live ? 0 : ease(p, 0.45, 0.56);
  const cVisible = now >= focus.sent;
  client(d, left, top, 128, rows, now);
  d.label("上限 " + CLIENT_LIMIT + " 条", 76);
  d.arrow(150, 111, 173, 111);
  d.head(180, 140, "等待区", waiting + " 条", waiting ? P.weightInk : P.muted);
  d.tape(179, 81, 142, 60, 31 * (arrival + handoff));
  d.path([
    [327, 111],
    [344, 111],
    [344, 82],
    [369, 82],
  ]);
  d.path([
    [344, 111],
    [344, 141],
    [369, 141],
  ]);
  d.dot(344, 111, 2.35, P.joint);
  if (waiting && cVisible && now < focus.start) {
    const y = mix(111, 82, ease(now, focus.start - 96, focus.start));
    d.box(328, y - 10, 5, 20, P.weight, P.weightInk);
    d.line(325, y - 3, 336, y - 3, P.weightInk);
    d.line(325, y + 3, 336, y + 3, P.weightInk);
  }
  if (!waiting && (!cVisible || handoff >= 0.8)) d.text("空闲", 250, 111, 11, P.muted);
  for (let j = 0; j < queue.length; j++) {
    const row = queue[j];
    if (selected(row)) continue;
    // Both refill tickets move on the same belt. Keep their pitch fixed
    // when E and F arrive together, including while seeking backwards.
    const t = now === focus.start && !live ? handoff : now < focus.start ? arrival : 1;
    const x = mix(150, 283, t) - j * 65;
    d.c.save();
    d.c.beginPath();
    d.c.rect(178, 86, 145, 50);
    d.c.clip();
    d.ticket(row.id, x, 111, "weight", 54, 32);
    d.c.restore();
  }
  d.label(
    !cVisible
      ? "等待 C 发出"
      : now < focus.start
        ? "C 已等 " + (now - focus.sent) + " ms"
        : waiting
          ? queue.map((r) => r.id).join("、") + " 正在等位"
          : "等待区为空",
    251,
    191,
    waiting ? P.weightInk : P.muted,
  );
  d.head(server, width, "执行位", running + " / 2");
  d.body(server, top, width, 125);
  for (let i = 0; i < 2; i++) {
    const row = slots[i],
      y = 82 + i * 59,
      act = selected(row);
    d.box(
      server + 8,
      y - 25,
      width - 16,
      50,
      act ? P.tokenSoft : P.surface,
      act ? P.token : P.joint,
      2,
      act ? 1.2 : 0.85,
    );
    d.num(i + 1, server + 18, y, 10.7, act ? P.tokenInk : P.muted);
    d.line(server + 99, y - 20, server + 99, y + 20, P.line, 0.85);
    if (!row) {
      d.label("空位", server + 144, y);
      continue;
    }
    if (!act) d.ticket(row.id, server + 61, y, "off", 56, 32);
    const decoding = now >= row.first;
    d.text(decoding ? "逐词生成" : "预填充", server + 144, y - 8, 10.3, act ? P.tokenInk : P.ink2);
    d.meter(
      server + 113,
      y + 5,
      65,
      7,
      decoding ? ramp(now, row.first, row.end) : ramp(now, row.start, row.first),
      act ? "token" : "muted",
      10,
    );
  }
  d.label("已完成 " + rows.filter((r) => r.end <= now).length + " 条", 472);
  d.arrow(583, 111, 621, 111, first ? P.token : P.joint);
  d.head(629, 211, "客户端时间", now + " ms", first ? P.tokenInk : P.commInk);
  d.receipt(629, top, 211, 125, OUTPUT, countAt(focus, now), progress, "请求 C 的回执");
  if (cVisible) {
    const x = handoff > 0 ? mix(283, 435, handoff) : mix(173, 283, arrival);
    const y = mix(111, 82, handoff);
    d.ticket("C", x, y, "token", 59, 35, -0.12 * Math.sin(Math.PI * handoff));
  }
  if (live) {
    d.label("客户端在途 " + inflight + " 条", 735, 191, P.tokenInk);
    d.strip(
      12,
      205,
      830,
      "在途 " +
        inflight +
        "　=　运行 " +
        running +
        "　+　排队 " +
        waiting +
        "　　　　　窗口峰值 " +
        sample.peak +
        "　　　　　时间平均并发 " +
        sample.average,
    );
  } else {
    const elapsed = now - focus.sent;
    d.num(
      first ? "TTFT  " + focus.ttft + " ms" : "计时  " + elapsed + " ms",
      735,
      192,
      13.6,
      first ? P.tokenInk : P.commInk,
    );
    d.text("C 发出", 12, 215, 10.5, P.ink, "left");
    d.num(focus.sent + " ms", 102, 215, 10.5, P.weightInk, "right");
    d.ruler(116, 215, 390, elapsed, focus.ttft, focus.wait);
    d.num(focus.start, 116 + (390 * focus.wait) / focus.ttft, 227, 8.9, P.muted);
    d.num(now + " ms", 517, 215, 10.5, P.tokenInk, "left");
    d.text(
      "排队 " + Math.min(focus.wait, elapsed) + " ms + 预填充 " + Math.max(0, now - focus.start) + " ms",
      735,
      215,
      10.4,
      P.ink2,
    );
  }
}

// The distances on the strip are proportional to the observed ITLs.
// The two other clocks are deliberately pinned to send and first arrival.
function gaps(d, p, alt) {
  const P = d.P,
    r = (alt ? CLOSED : TIMED).rows[2];
  const now = Math.floor(mix(r.first, r.end, ramp(p, 0.06, 0.79)));
  const n = countAt(r, now),
    pos = (at) => 54 + ((at - r.first) / (r.end - r.first)) * 445;
  d.head(12, 527, "请求 C · 输出事件", now + " ms");
  d.tape(13, 49, 527, 120, (now - r.first) * 0.3);
  for (let j = 0; j < r.tokens.length; j++) {
    const at = r.tokens[j],
      x = pos(at),
      arrived = j < n;
    d.num(at, x, 78, 10.4, arrived ? P.ink : P.muted);
    d.token(OUTPUT[j], x, 108, 42, 36, "token", arrived);
    d.line(x, 134, x, 148, P.joint);
    if (!j) continue;
    const prev = pos(r.tokens[j - 1]),
      b = (x + prev) * 0.5;
    const color = arrived ? (r.gaps[j - 1] === Math.max(...r.gaps) ? P.weightInk : P.tokenInk) : P.muted;
    d.line(prev + 1, 141, b - 24, 141, color);
    d.line(b + 24, 141, x - 1, 141, color);
    d.num(arrived ? r.gaps[j - 1] + " ms" : "…", b, 141, 10.3, color);
  }
  const head = pos(now);
  d.line(head, 60, head, 68, P.accent, 1.6);
  d.box(head - 4, 58, 8, 5, P.accent);
  d.line(head, 151, head, 160, P.accent, 1.6);
  d.label("首词", 54, 188);
  d.label("末词", 499, 188);
  d.arrow(551, 109, 594, 109);
  d.head(602, 238, "流式回执", n + " / " + OUTPUT.length);
  d.receipt(602, 49, 238, 125, OUTPUT, n, (now - r.first) / (r.end - r.first), "按收到的顺序");
  d.label((now < r.end ? "已用　" : "E2E　") + (now - r.sent) + " ms", 721, 191, P.ink2);
  d.strip(
    12,
    205,
    829,
    n === r.tokens.length
      ? "TPOT　(" +
          r.end +
          " − " +
          r.first +
          ") ÷ " +
          (r.tokens.length - 1) +
          "　=　" +
          r.tpot +
          " ms　　　　最长间隔　" +
          Math.max(...r.gaps) +
          " ms"
      : "首词时延　" + r.ttft + " ms　　　　已测量 " + (n - 1) + " 个逐词间隔",
  );
}

function counter(d, x, y, w, name, value, key = "token", unit = "") {
  const P = d.P;
  d.box(x, y, w, 30, P.surface, P.line);
  d.text(name, x + 9, y + 15.5, 10.4, P.muted, "left");
  d.num(value, x + w - (unit ? 41 : 11), y + 16, 13, P[key + "Ink"] || P.ink, "right");
  if (unit) d.text(unit, x + w - 7, y + 16, 9.4, P.muted, "right");
}
function throughput(d, p, alt) {
  const P = d.P,
    s = alt ? CLOSED : TIMED;
  const now = Math.round(WINDOW_MS * ramp(p, 0, 0.74)),
    finished = now === WINDOW_MS;
  const issued = s.rows.filter((r) => r.sent <= now).length,
    done = s.rows.filter((r) => r.end <= now).length;
  d.head(12, 510, "两秒统计窗", now + " / " + WINDOW_MS + " ms");
  d.body(12, 45, 510, 143);
  const tx = (t) => 58 + (413 * t) / WINDOW_MS;
  for (let j = 0; j <= 4; j++) {
    const x = tx(j * 500);
    d.line(x, 52, x, 179, P.line, 0.85);
    d.num(j * 500, x, 198, 9.4, P.muted);
  }
  for (let j = 0; j < 6; j++) {
    const r = s.rows[j],
      y = 60 + 22 * j,
      a = tx(r.sent),
      b = tx(r.end);
    const present = r.sent <= now,
      complete = r.end <= now,
      tail = r.end > WINDOW_MS;
    d.num(r.id, 35, y, 11.6, complete ? P.tokenInk : P.muted);
    d.line(a, y, b, y, P.line, 7);
    if (present) {
      const end = Math.min(now, r.end);
      d.line(a, y, tx(end), y, complete ? P.token : P.weight, 6.8);
      d.dot(a, y, 3.9, P.surface, complete ? P.token : P.weight, 1.65);
      for (const t of r.tokens) if (t <= now) d.line(tx(t), y - 2.6, tx(t), y + 2.6, P.surface, 1.1);
    }
    d.dot(b, y, 3.7, complete ? P.tokenInk : P.surface, tail ? P.accent : P.joint);
    d.text(
      complete ? "完成" : present ? (finished && tail ? "跨窗" : "在途") : "",
      500,
      y,
      9.4,
      complete ? P.tokenInk : tail ? P.accent : P.muted,
    );
  }
  d.line(tx(now), 51, tx(now), 180, P.accent, 1.2);
  d.line(tx(WINDOW_MS), 51, tx(WINDOW_MS), 180, P.joint, 1);
  d.arrow(535, 116, 572, 116);
  d.head(578, 261, "计数器", finished ? "2 s" : now + " ms");
  d.body(578, 45, 261, 143);
  counter(d, 589, 56, 239, "发送请求", issued, "kv", "条");
  counter(d, 589, 91, 239, "窗内完成", done, "token", "条");
  counter(d, 589, 126, 239, "完成请求的输出", done * OUTPUT.length, "token", "词元");
  d.label(finished ? "统计结束" : "计时中", 709, 171);
  d.strip(
    12,
    208,
    827,
    finished
      ? "发送 " +
          s.issued +
          " 条/秒　　　完成 QPS " +
          s.qps +
          "　　　输出 " +
          s.outputRate +
          " 词元/秒　　　输入和输出 " +
          s.totalRate +
          " 词元/秒"
      : "统计窗内成功完成的请求和对应词元，窗口结束后统一除以 2 秒",
  );
}

function goodput(d, p, alt) {
  const P = d.P,
    s = alt ? CLOSED : TIMED;
  const sorted = [...s.done].sort((a, b) => a.ttft - b.ttft);
  const progress = ramp(p, 0.02, 0.76) * sorted.length;
  const known = sorted.slice(0, Math.floor(progress));
  const met = known.filter((r) => r.ttft <= SLO_MS);
  const x = (v) => 64 + (319 * v) / 900,
    limit = x(SLO_MS);
  d.head(12, 467, "首词时延 · 从快到慢", "目标 ≤ " + SLO_MS + " ms", P.weightInk);
  d.body(12, 47, 467, 140);
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i],
      y = 62 + 21.6 * i,
      good = r.ttft <= SLO_MS;
    const u = ease(progress, i, i + 0.91),
      tone = good ? P.token : P.accent;
    d.num(r.id, 37, y, 11.4, P.ink2);
    d.line(x(0), y, x(900), y, P.line, 1.1);
    if (u > 0) {
      const a = x(r.ttft * u);
      d.box(x(0), y - 5, a - x(0), 10, tone, null, 1.1);
      if (u >= 1) {
        d.num(r.ttft, 416, y, 10.3, good ? P.tokenInk : P.accent, "right");
        d.text(good ? "达标" : "超标", 456, y, 9.4, good ? P.tokenInk : P.accent);
      }
    }
  }
  d.line(limit, 53, limit, 180, P.weightInk, 1.3);
  d.box(limit - 3, 51, 6, 4, P.weight);
  d.arrow(494, 114, 545, 114);
  d.head(551, 287, "窗内达标", met.length + " / " + sorted.length);
  d.body(551, 47, 287, 140);
  d.tape(564, 62, 260, 61, progress * 12);
  for (let i = 0; i < met.length; i++) {
    const x = 790 - i * 60;
    d.ticket(met[i].id, x, 92, "token", 52, 30);
  }
  if (!met.length) d.label("等待核对", 694, 92);
  d.line(564, 138, 823, 138, P.joint);
  d.text("Goodput", 568, 160, 12.5, P.ink2, "left");
  d.num(known.length === sorted.length ? s.goodput + " req/s" : "…", 817, 160, 16, P.tokenInk, "right");
  d.strip(
    12,
    204,
    826,
    "窗内完成 " +
      s.done.length +
      " 条　　　　P50　" +
      s.p50 +
      " ms　　　　P95　" +
      s.p95 +
      " ms　　　　" +
      (known.length === sorted.length ? s.met.length + " 条达标 ÷ " + s.seconds + " 秒" : "正在检查首词时延"),
  );
}
export const benchmarkScenes = [
  pressure,
  (d, p, a) => dispatch(d, p, a, "concurrency"),
  (d, p, a) => dispatch(d, p, a, "ttft"),
  gaps,
  throughput,
  goodput,
];
