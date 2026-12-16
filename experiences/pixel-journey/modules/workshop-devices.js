import { dispatch } from "./workshop-benchmark.js";
import { ease, mix, ramp } from "./workshop-drawing.js";
import { CACHED, INPUT, MEMORY, OUTPUT, TIMED } from "./workshop-sample.js";

const request = (alt) => (alt ? CACHED : TIMED.rows[2]);
function prefill(d, p, alt) {
  const P = d.P,
    row = request(alt),
    skip = alt ? 4 : 0;
  const n = INPUT.length,
    pass = ramp(p, 0.055, alt ? 0.4 : 0.745),
    ms = Math.floor(row.prefill * pass);
  d.head(12, 183, "提示词", n + " 个词元");
  d.body(12, 49, 183, 125);
  for (let i = 0; i < n; i++) {
    const x = 38 + (i % 4) * 43,
      y = 85 + Math.floor(i / 4) * 53;
    d.token(INPUT[i], x, y, 35, 35, i < skip ? "kv" : "token");
  }
  d.label(alt ? "前 4 个词元命中缓存" : "全部参与计算", 103, 191, alt ? P.kvInk : P.muted);
  d.arrow(206, 111, 246, 111, P.token);
  d.head(252, 346, "并行预填充", ms + " / " + row.prefill + " ms", P.weightInk);
  d.body(252, 49, 346, 125);
  // Process one column per input position. Aligned K and V contacts settle
  // together. A hit restores both contacts before the new computation begins.
  for (let j = 0; j < 2; j++) d.num(j ? "V" : "K", 270, 111 + 39 * j, 13, P.kvInk);
  for (let i = 0; i < n; i++) {
    const x = 298 + i * 40,
      cached = i < skip,
      a = cached ? 1 : ease(pass, 0.1, 0.84);
    d.text(INPUT[i], x, 68, 12.4, cached ? P.kvInk : P.ink);
    d.line(x, 80, x, 90, P.lineStrong);
    d.dot(x, 80 + a * 10, 2, cached ? P.kv : P.token);
    for (let j = 0; j < 2; j++) {
      const y = 111 + j * 39;
      d.box(x - 15, y - 14, 30, 28, P.surface, P.lineStrong);
      if (a > 0) {
        d.box(x - 13, y + 12 - a * 24, 26, a * 24, cached ? P.kvSoft : P.tokenSoft, cached ? P.kv : P.token);
        for (let k = 0; k < 3; k++) {
          const w = 7 + ((i * 11 + j * 5 + k * 4) % 13);
          if (a >= (k + 1) * 0.28) d.box(x - 10, y + 5 - k * 6, w, 2.6, cached ? P.kvInk : P.token, null, 0);
        }
      }
    }
  }
  d.label(alt ? "复用前四列 KV　·　计算后四列" : "每个位置保存一组键和值", 423);
  const fire = ease(pass, 0.72, 1);
  d.arrow(610, 111, 666, 111, fire ? P.token : P.joint);
  d.text("末位", 638, 94, 10.3, P.muted);
  d.dot(mix(610, 666, fire), 111, 3.2, fire ? P.tokenInk : P.joint);
  d.head(671, 168, "首词", row.first + " ms");
  d.body(671, 49, 168, 125);
  d.tape(683, 66, 144, 90, fire * 58);
  d.token(OUTPUT[0], 755, 111, 59, 45, "token", pass === 1);
  d.label(pass === 1 ? "已选出首词" : "等待末位分布", 755);
  d.strip(
    12,
    205,
    827,
    "排队 " + row.wait + " ms　　 ＋ 　　预填充 " + row.prefill + " ms　　 ＝ 　　TTFT " + row.ttft + " ms",
  );
}
function decode(d, p, alt) {
  const P = d.P,
    row = request(alt);
  const now = Math.floor(mix(row.first, row.end, ramp(p, 0.055, 0.875)));
  const made = row.tokens.filter((t) => t <= now).length;
  const step = Math.min(2, made - 1),
    u = ramp(now, row.tokens[step], row.tokens[step + 1]);
  const saved = INPUT.length + step + (u >= 0.52 ? 1 : 0);
  d.head(12, 241, "历史 KV", saved + " 个位置", P.kvInk);
  d.body(12, 48, 241, 128);
  const history = [...INPUT, ...OUTPUT];
  for (let i = 0; i < 12; i++) {
    const a = i < saved,
      key = i < INPUT.length ? "kv" : "token";
    const x = 22 + (i % 4) * 56,
      y = 57 + Math.floor(i / 4) * 38;
    d.box(x, y, 52, 33, a ? P[key + "Soft"] : P.surface, a ? P[key] : P.line);
    if (!a) {
      d.dot(x + 26, y + 16, 1.4, P.line);
      continue;
    }
    d.text(history[i], x + 12, y + 17, 12.5, P[key + "Ink"]);
    for (let j = 0; j < 2; j++) {
      d.num(j ? "V" : "K", x + 26, y + 10 + j * 13, 8.6, P[key + "Ink"]);
      d.meter(x + 33, y + 7 + j * 13, 16, 6, 0.8, key, 3);
    }
  }
  d.label("只给本轮输入补上 KV", 132);
  d.arrow(265, 110, 309, 110, P.kv);
  d.head(315, 192, "单步解码", "第 " + (step + 1) + " 轮", P.weightInk);
  d.body(315, 48, 192, 128);
  d.tape(326, 72, 169, 74, u * 60);
  d.token(OUTPUT[step], 356, 109, 36, 32);
  d.arrow(383, 109, 440, 109, P.weight);
  d.dot(mix(383, 440, ease(u, 0.2, 0.96)), 109, 4, P.weightInk);
  d.token(OUTPUT[step + 1], 465, 109, 36, 32, "token", u >= 1);
  d.label("送回", 356, 60);
  d.label("预测", 465, 60);
  d.meter(337, 156, 149, 6, u, "weight", 17);
  d.label("本轮输入「" + OUTPUT[step] + "」", 411);
  d.arrow(519, 111, 565, 111, u > 0.72 ? P.token : P.joint);
  d.head(571, 269, "逐词返回", now + " ms");
  d.receipt(571, 49, 269, 125, OUTPUT, made, (now - row.first) / 330, "请求 C 的回执");
  for (let i = 0; i < 4; i++)
    d.num(
      i < made ? row.tokens[i] : "–",
      592 + (i + 0.5) * 56.75,
      191,
      10.2,
      i < made ? P.tokenInk : P.muted,
    );
  const x = 592 + (step + 0.5) * 56.75,
    q = ease(u, 0, 0.47);
  if (made < 4) {
    d.path(
      [
        [x, 199],
        [x, 216],
        [356, 216],
        [356, 200],
      ],
      P.joint,
      0.95,
    );
    d.path(
      [
        [352, 205],
        [356, 200],
        [360, 205],
      ],
      P.joint,
    );
    d.dot(mix(x, 356, q), 216, 3.1, P.token);
    d.text("最新词元回到输入端", 134, 215, 10.9, P.tokenInk);
  } else d.strip(12, 205, 828, "收到四个词元　　　　末词「画」尚未送回模型，缓存中还没有它的 KV");
}

export const requestScenes = [(d, p, a) => dispatch(d, p, a, "request"), prefill, decode];

function device(d, x, side, phase, done, u) {
  const P = d.P,
    letter = side ? "B" : "A",
    key = side ? "kv" : "token";
  d.head(x, 198, "设备 " + letter, "Rank " + side, P[key + "Ink"]);
  d.body(x, 48, 198, 129);
  for (let i = 0; i < 2; i++) {
    const home = i === side,
      sum = i ? 6 : 8;
    const val = side ? [5, 4][i] : [3, 2][i];
    const ready = (phase === 2 && (home || done)) || (phase === 1 && home && done);
    const sent = !home && ((phase === 2 && !done) || (phase === 1 && u > 0.06));
    const col = ready ? "weight" : key;
    const cx = x + 99 + (i ? 1 : -1) * (phase === 0 ? mix(39, 46, u) : 46);
    d.label("分片 " + (i + 1), cx, 65);
    d.box(cx - 37, 82, 74, 78, P.surface, P.joint, 2);
    d.token(String(ready ? sum : val), cx, 106, 61, 33, col, !sent);
    if (!sent) {
      for (let j = 0; j < 2; j++) d.meter(cx - 30, 133 + j * 9, 62, 6, phase === 0 ? u : 1, col, 6);
    }
  }
  const explanation =
    phase === 0
      ? "局部结果"
      : phase === 1
        ? done
          ? side
            ? "2 + 4 = 6"
            : "3 + 5 = 8"
          : "交换对应分片"
        : done
          ? "完整结果　[8, 6]"
          : "保留已求和的分片";
  d.text(explanation, x + 99, 193, 11, done ? P.weightInk : P.ink2);
}
function collective(phase) {
  return (d, p, alt) => {
    const P = d.P,
      rate = alt ? 100 : 200,
      ms = (25 * 8) / rate;
    const u = phase ? ramp(p, 0.095, alt ? 0.805 : 0.45) : ease(p, 0.085, 0.71),
      done = u === 1;
    device(d, 12, 0, phase, done, u);
    device(d, 642, 1, phase, done, u);
    if (phase === 0) {
      d.head(255, 346, "等长分片", "50 MB / 卡", P.commInk);
      d.tape(255, 61, 346, 105, 32 * u);
      for (let i = 0; i < 2; i++) {
        const x = 428 + (i ? 1 : -1) * (74 + 8 * u);
        d.box(x - 72, 81, 144, 63, P.surface, P.joint);
        d.num("25 MB", x, 103, 15, i ? P.kvInk : P.tokenInk);
        d.meter(x - 56, 121, 114, 10, 1, i ? "kv" : "token", 10);
      }
      d.line(428, 54, 428, 54 + 118 * u, P.accent, 1.3);
      d.box(424, 52 + 118 * u, 8, 6, P.accent);
      d.label("每片只展示一个代表元素", 428);
    } else {
      d.head(251, 350, phase === 1 ? "交换求和" : "交换已求和的分片", rate + " Gbit/s", P.commInk);
      const left = phase === 1 ? 2 : 8,
        right = phase === 1 ? 5 : 6;
      for (let j = 0; j < 2; j++) {
        const y = 79 + 68 * j,
          a = j ? 596 : 258,
          b = j ? 258 : 596,
          key = j ? "kv" : "token";
        d.tape(248, y - 26, 360, 52, (j ? -1 : 1) * u * 95 + 120);
        d.arrow(a, y, b, y, P[key]);
        if (done) {
          d.box(364, y - 13, 127, 26, P.surface, P[key]);
          d.text(j ? "B 的分片到达 A" : "A 的分片到达 B", 428, y + 0.5, 10.8, P[key + "Ink"]);
        } else {
          const pos = mix(a, b, u);
          d.ticket(String(j ? right : left), pos, y, phase === 2 ? "weight" : key, 43, 26);
        }
        d.num(j ? "B" : "A", 233, y, 11.5, P[key + "Ink"]);
        d.num(j ? "A" : "B", 625, y, 11.5, P[key + "Ink"]);
      }
      d.label("单向 25 MB　·　每轮至少 " + ms + " ms", 428, 193);
    }
    const footer =
      phase === 0
        ? "目标　[3, 2] ＋ [5, 4] ＝ [8, 6]　　　　单向有效带宽 " + rate + " Gbit/s"
        : phase === 1
          ? "Reduce-Scatter　　　200 Mbit ÷ " + rate + " Gbit/s　＝　" + ms + " ms"
          : "All-Gather　　　两轮理想传输下界　" + ms + " ms × 2　＝　" + 2 * ms + " ms";
    d.strip(12, 206, 828, footer, "comm");
  };
}
export const networkScenes = [0, 1, 2].map(collective);

function memoryCell(d, x, y, w, h, key, fill = 1, text = "") {
  const P = d.P;
  d.box(x, y, w, h, P.surface, P.joint, 1.2);
  if (fill <= 0) return;
  d.box(x + 1, y + h - 1 - (h - 2) * fill, w - 2, (h - 2) * fill, P[key + "Soft"], P[key], 1.2);
  if (fill < 0.95) return;
  if (text) d.num(text, x + w * 0.5, y + h * 0.5, 10.4, P[key + "Ink"]);
  else {
    d.box(x + 5, y + 5, w - 10, h - 13, P[key], null, 0.9);
    for (let i = 0; i < 4; i++)
      d.box(x + 5 + (i * (w - 11)) / 4, y + h - 6, (w - 16) / 4, 3, P.copper, null, 0);
  }
}

function budget(d, p, alt) {
  const P = d.P,
    m = MEMORY[Number(alt)],
    used = m.weights + m.other;
  d.head(12, 190, "显存预算", m.budget + " GiB");
  d.body(12, 49, 190, 125);
  const rows = [
    ["权重", m.weights, "weight"],
    ["其他开销", m.other, "comm"],
    ["KV 缓存", m.kv, "kv"],
  ];
  rows.forEach(([name, amount, key], i) => {
    const y = 60 + 35 * i;
    d.box(23, y, 168, 32, P.surface, P.line);
    d.box(30, y + 8, 4, 16, P[key]);
    d.text(name, 42, y + 16, 10.7, P.ink2, "left");
    d.num(amount + " GiB", 181, y + 16, 12, P[key + "Ink"], "right");
  });
  d.label("单卡示例", 107);
  d.arrow(214, 112, 254, 112);
  d.head(260, 331, "卡上高带宽内存", "HBM", P.kvInk);
  d.body(260, 49, 331, 125);
  const amount = ramp(p, 0.065, 0.806) * m.budget;
  for (let i = 0; i < m.budget; i++) {
    const key = i < m.weights ? "weight" : i < used ? "comm" : "kv";
    const x = 274 + (i % 8) * 38.7,
      y = 59 + Math.floor(i / 8) * 36;
    memoryCell(d, x, y, 33, 32, key, ramp(amount, i, i + 1));
  }
  d.label("每格 1 GiB", 425);
  d.arrow(604, 112, 644, 112, P.kv);
  d.head(650, 190, "留给 KV 的空间");
  d.body(650, 49, 190, 125);
  d.box(663, 64, 164, 66, P.deep, P.joint);
  d.box(668, 69, 154, 56, P.kvSoft);
  d.num(amount >= used ? m.kv + " GiB" : "…", 745, 98, 20, P.kvInk);
  d.meter(669, 144, 153, 13, m.kv / m.budget, "kv", 24);
  d.label("可分配容量", 745);
  d.strip(
    12,
    205,
    828,
    m.budget + " GiB　−　权重 " + m.weights + " GiB　−　其他开销 " + m.other + " GiB　＝　" + m.kv + " GiB",
    "kv",
  );
}

function capacity(d, p, alt) {
  const P = d.P,
    m = MEMORY[Number(alt)];
  d.head(12, 164, "长请求", m.perRequest + " GiB / 条");
  d.body(12, 46, 164, 142);
  d.head(254, 342, "KV 缓存池", m.kv + " GiB", P.kvInk);
  d.body(254, 46, 342, 142);
  let count = 0;
  for (let i = 0; i < 4; i++) {
    const id = "ABCD"[i],
      y = 68 + 33 * i;
    const t = ease(p, 0.04 + i * 0.19, 0.2 + i * 0.19);
    const room = Math.max(0, Math.min(m.perRequest, m.kv - i * m.perRequest));
    const fits = room === m.perRequest,
      settled = t === 1;
    if (settled && fits) count++;
    d.box(21, y - 14, 146, 28, P.surface, P.line);
    d.dot(34, y, 3, settled ? (fits ? P.token : P.accent) : P.line);
    d.text(
      id + " · " + (settled ? (fits ? "已分配" : "需等待") : "申请中"),
      43,
      y + 0.3,
      10.3,
      settled ? (fits ? P.tokenInk : P.accent) : P.muted,
      "left",
    );
    d.arrow(188, y, 246, y, fits ? P.kv : P.joint);
    for (let j = 0; j < 4; j++) {
      const x = 345 + j * 59;
      if (j < room) memoryCell(d, x, y - 12, 51, 24, "kv", fits ? ramp(t, 0.6, 0.95) : 0, id + (j + 1));
      else {
        d.box(x, y - 12, 51, 24, P.off, P.line);
        for (let k = 0; k < 5; k++) d.line(x + 5 + k * 8, y + 7, x + 14 + k * 8, y - 7, P.lineStrong, 0.8);
      }
    }
    d.ticket(id, mix(137, fits ? 302 : 215, t), y, fits ? "token" : settled ? "weight" : "off", 43, 24);
  }
  d.head(650, 190, "同时容纳", count + " / 4");
  d.body(650, 46, 190, 142);
  for (let i = 0; i < 4; i++) d.token("ABCD"[i], 687 + i * 39, 87, 32, 42, "token", i < count);
  d.line(662, 121, 828, 121);
  d.label("剩余空间", 689, 151);
  d.num(m.kv - count * m.perRequest + " GiB", 819, 151, 13.3, P.kvInk, "right");
  d.strip(
    12,
    205,
    828,
    "只按 KV 容量估算　　　　每条需要 " + m.perRequest + " GiB　　　　最多容纳 " + m.capacity + " 条长请求",
    "kv",
  );
}
function bandwidth(d, p, alt) {
  const P = d.P,
    m = MEMORY[Number(alt)];
  const ms = Math.min(m.transferMs, 20 * ramp(p, 0.05, 0.87)),
    fraction = ms / m.transferMs;
  const units = m.weights * fraction,
    read = Math.floor(units);
  d.head(12, 176, "来源 · HBM", m.weights + " GiB", P.kvInk);
  d.body(12, 49, 176, 125);
  d.head(665, 176, "累计读取", read + " GiB", P.weightInk);
  d.body(665, 49, 176, 125);
  for (let i = 0; i < 12; i++) {
    const x = 26 + (i % 4) * 38.6,
      y = 59 + Math.floor(i / 4) * 36;
    memoryCell(d, x, y, 33, 32, "kv", i < m.weights ? 1 : 0);
    memoryCell(d, x + 653, y, 33, 32, "weight", i < read ? 1 : 0);
  }
  d.label("每格 1 GiB", 100);
  d.label("已读 " + read + " / " + m.weights + " GiB", 753, 191, P.weightInk);
  d.head(232, 385, "有效读带宽", m.bandwidth + " GiB/s", P.commInk);
  d.tape(232, 48, 385, 108, ms * 9.6);
  for (let i = 0; i < 3; i++) {
    const y = 76 + 30 * i;
    d.arrow(209, y, 656, y, P.joint);
  }
  for (let i = 0; i < m.weights; i++) {
    const flight = ramp(units, Math.max(0, i - 1.85), i + 1);
    if (flight === 0 || flight === 1) continue;
    const x = mix(216, 646, flight),
      y = 76 + (i % 3) * 30;
    d.box(x - 19, y - 11, 38, 22, P.kvSoft, P.kv, 1.1, 1.2);
    d.num("1 GiB", x, y, 9.5, P.kvInk);
  }
  d.line(232, 178, 617, 178, P.line, 3);
  d.line(232, 178, 232 + (385 * ms) / 20, 178, P.comm, 3);
  for (let i = 0; i <= 4; i++) {
    const x = 232 + i * 96.25;
    d.line(x, 174, x, 182, P.joint);
    d.num(5 * i + " ms", x, 192, 9.3, P.muted);
  }
  d.dot(232 + (385 * ms) / 20, 178, 3.6, P.surface, P.comm, 1.5);
  d.strip(
    12,
    208,
    829,
    "完整读取一次权重　　　" + m.weights + " GiB　÷　" + m.bandwidth + " GiB/s　＝　" + m.transferMs + " ms",
    "comm",
  );
}
function bottleneck(d, p, alt) {
  const P = d.P,
    m = MEMORY[Number(alt)],
    now = 20 * ramp(p, 0.06, 0.86),
    t = Math.min(now, m.lowerBoundMs);
  const memory = m.transferMs > m.computeMs,
    key = memory ? "kv" : "weight";
  d.head(12, 554, "搬运与计算完全重叠", t.toFixed(1) + " ms", P[key + "Ink"]);
  d.body(12, 46, 554, 136);
  const tx = (ms) => 101 + ms * 18.35;
  for (let j = 0; j <= 5; j++) {
    let x = tx(j * 4);
    d.line(x, 56, x, 172, P.line, 0.9);
    d.num(j * 4 + " ms", x, 193, 9.7, P.muted);
  }
  for (let i = 0; i < 2; i++) {
    const duration = i ? m.computeMs : m.transferMs,
      y = i ? 141 : 86,
      k = i ? "weight" : "kv";
    d.text(i ? "计算" : "搬运", 53, y, 12, P[k + "Ink"]);
    d.box(tx(0), y - 16, tx(duration) - tx(0), 32, P.surface, P.joint);
    for (let j = 0; j < duration; j++) {
      const amt = ramp(now, j, j + 1);
      d.box(tx(j) + 2, y - 13, 14.5, 26, P[k + "Soft"], P.line);
      if (amt > 0) d.box(tx(j) + 2, y - 13, 14.5 * amt, 26, P[k]);
    }
    d.num(duration + " ms", 549, y, 12, P[k + "Ink"], "right");
  }
  d.line(tx(t), 55, tx(t), 173, P.accent, 1.7);
  d.box(tx(t) - 3, 51, 6, 5, P.accent);
  d.arrow(580, 111, 617, 111);
  d.head(624, 217, "单步耗时下界");
  d.body(624, 46, 217, 136);
  d.label("取两者的较大值", 733, 72);
  d.box(639, 89, 187, 49, P[key + "Soft"], P[key]);
  d.num(m.lowerBoundMs + " ms", 733, 114, 20, P[key + "Ink"]);
  d.text(memory ? "受带宽限制" : "受计算限制", 733, 159, 11.6, P[key + "Ink"]);
  d.strip(
    12,
    207,
    829,
    "搬运 " + m.transferMs + " ms　　　计算 " + m.computeMs + " ms　　　　理想下界 " + m.lowerBoundMs + " ms",
    key,
  );
}
export const hardwareScenes = [budget, capacity, bandwidth, bottleneck];
