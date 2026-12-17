import { ease, mix, ramp } from "./workshop-drawing.js";

const fmt = (n) => Number(n.toFixed(2));

function latencyBars(d, p, s) {
  const P = d.P;
  const cursor = Math.round(s.baseline * ramp(p, 0.025, 0.83));
  d.head(12, 559, "同一条请求 · 客户端计时", `${cursor} ms`);
  d.body(12, 44, 559, 139);
  const origin = 102,
    width = 450,
    x = (t) => origin + (t / s.baseline) * width;
  for (let i = 0; i <= 4; i++) {
    const a = x((i * s.baseline) / 4);
    d.line(a, 67, a, 169, P.line);
    d.num(fmt((i * s.baseline) / 4), a, 57, 9.5, P.muted);
  }
  for (const [i, end] of [s.baseline, s.ttft].entries()) {
    const y = 86 + 54 * i;
    d.text(i ? "当前" : "未命中", 55, y, 11.7, i ? P.tokenInk : P.ink);
    for (const [a, b, k] of [
      [0, s.wait, "weight"],
      [s.wait, end, "token"],
    ]) {
      if (a === b) continue;
      const w = x(b) - x(a),
        t = ramp(cursor, a, b);
      d.box(x(a), y - 15, w, 30, P[`${k}Soft`], P[k]);
      d.box(x(a), y + 10, w * t, 5, P[k]);
      if (w > 38) d.num(b - a, (x(a) + x(b)) / 2, y - 1, 12, P[`${k}Ink`]);
    }
    d.line(x(end), y - 18, x(end), y + 18, P.tokenInk, 1.5);
    if (cursor >= end) d.dot(x(end), y, 4.3, P.token, P.lid, 1.5);
  }
  d.line(x(cursor), 68, x(cursor), 168, P.ink2);
  d.box(x(cursor) - 3, 65, 6, 5, P.ink2);
  d.arrow(582, 111, 619, 111, P.token);
  d.head(626, 212, "首个有效片段", "TTFT");
  d.body(626, 44, 212, 139);
  d.box(641, 58, 182, 61, P.deep, P.joint);
  d.box(645, 62, 174, 53, P.tokenSoft);
  d.num(`${s.ttft} ms`, 732, 88, 22, P.tokenInk);
  d.dot(650, 137, 4, P.weight);
  d.dot(650, 160, 4, P.token);
  d.label("排队", 679, 137);
  d.label("预填充", 684, 160);
  d.num(`${s.wait} ms`, 817, 137, 11.6, P.weightInk, "right");
  d.num(`${s.prefill} ms`, 817, 160, 11.6, P.tokenInk, "right");
  d.strip(12, 203, 828, `排队 ${s.wait} ms　＋　预填充 ${s.prefill} ms　＝　首词时延 ${s.ttft} ms`);
}

function reuse(d, p, s) {
  const P = d.P,
    n = s.input;
  d.head(12, 365, "输入位置", `${n} 个词元`);
  d.body(12, 45, 365, 130);
  const cols = Math.min(n, 16),
    rows = Math.ceil(n / cols);
  const cw = 341 / cols,
    ch = Math.min(51, 110 / rows);
  for (let i = 0; i < n; i++) {
    const x = 24 + ((i % cols) + 0.5) * cw,
      y = 110 + (Math.floor(i / cols) - (rows - 1) / 2) * ch;
    const key = i < s.cached ? "kv" : "weight";
    const amt = ease(p, (i / n) * 0.34, (i / n) * 0.34 + 0.28);
    d.token(i + 1, x, y, Math.min(62, cw - 3), ch - 5, key);
    d.line(x - cw * 0.27, y + ch * 0.31, x + cw * (amt - 0.5) * 0.54, y + ch * 0.31, P[key], 1.75);
  }
  d.label("按提示词顺序排列", 194);
  for (let i = 0; i < 2; i++) {
    const key = i ? "weight" : "kv",
      y = 72 + i * 75;
    const count = i ? n - s.cached : s.cached;
    const u = count ? ramp(p, 0.15 + i * 0.14, 0.58 + i * 0.22) : 0;
    d.arrow(387, y, 449, y, P[key]);
    if (u > 0 && u < 1) d.ticket(i ? "P" : "K", mix(395, 438, u), y, key, 35, 23);
    d.body(456, y - 28, 213, 56);
    d.text(i ? "本轮计算" : "复用前缀", 470, y - 9, 11.7, P[`${key}Ink`], "left");
    d.num(`${count} / ${n}`, 657, y - 8, 12.3, P[`${key}Ink`], "right");
    d.meter(470, y + 7, 188, 9, (u * count) / n, key, Math.min(n, 32));
    d.line(677, y, 694, y, P[key]);
    d.line(694, y, 694, 110, P[key]);
  }
  d.head(456, 213, "沿用已有 KV", `${s.hit} %`, P.kvInk);
  d.arrow(694, 110, 726, 110, P.token);
  d.head(732, 107, "省下时间");
  d.body(732, 45, 107, 130);
  d.reel(785, 82, 22, p * 0.7);
  d.num(`${s.saved} ms`, 785, 131, 13.6, P.tokenInk);
  d.label(`少算 ${s.cached} 位`, 785, 157);
  d.strip(
    12,
    205,
    828,
    `每个新位置按 30 ms 估算　　　　(${n} − ${s.cached}) × 30 ms　＝　${s.prefill} ms`,
    "kv",
  );
}

function savings(d, p, s) {
  const P = d.P;
  d.head(12, 511, s.hit ? "命中率相同，排队越久，首词时延降幅越小" : "没有命中前缀，三种排队时长都没有收益");
  d.body(12, 46, 511, 139);
  const high = Math.max(600, 2 * s.wait),
    span = s.cold + high;
  const waits = s.wait ? [0, s.wait, high] : [0, high / 2, high];
  for (const [i, wait] of waits.entries()) {
    const y = 74 + 41 * i,
      u = ease(p, i * 0.09, 0.59 + i * 0.09);
    const x = (t) => 125 + (t * 300) / span;
    d.text(
      `${(wait === s.wait ? "当前 " : "排队 ") + wait} ms`,
      25,
      y,
      10.5,
      wait === s.wait ? P.tokenInk : P.muted,
      "left",
    );
    d.box(125, y - 10, x(wait) - 125, 20, P.weightSoft, P.weight);
    d.box(x(wait), y - 10, x(wait + s.prefill) - x(wait), 20, P.tokenSoft, P.token);
    const left = x(wait + s.prefill);
    d.box(left, y - 10, x(wait + s.cold) - left, 20, P.kvSoft, P.kv);
    d.line(125, y + 12, 125 + u * (x(wait + s.cold) - 125), y + 12, P.ink2, 1);
    d.num(`${fmt((100 * s.saved) / (s.cold + wait))}%`, 508, y, 11.5, P.kvInk, "right");
  }
  d.head(563, 276, "当前耗时降幅", `排队 ${s.wait} ms`);
  d.body(563, 46, 276, 139);
  for (const [i, value] of [s.hit, s.reduction].entries()) {
    const y = 68 + 66 * i,
      k = i ? "token" : "kv";
    d.text(i ? "首词时延" : "预填充时间", 580, y, 11, P.ink2, "left");
    d.num(`${fmt(value)}%`, 820, y, 15, P[`${k}Ink`], "right");
    d.meter(581, y + 15, 240, 14, (ease(p, 0.08, 0.72) * value) / 100, k, 36);
  }
  d.strip(
    12,
    205,
    828,
    `排队时间不变　　　省下 ${s.saved} ms　÷　原时延 ${s.baseline} ms　＝　缩短 ${fmt(s.reduction)}%`,
    "kv",
  );
}
export const requestScenes = [latencyBars, reuse, savings];

function collective(phase) {
  return (d, p, s) => {
    const P = d.P,
      n = s.ranks;
    const round = phase === 0 ? 0 : (phase - 1) * (n - 1) + ramp(p, 0.025, 0.83) * (n - 1);
    const index = Math.floor(round),
      u = round - index;
    const grid = s.frames[index];
    const y0 = 59,
      dy = 128 / n,
      dx = 346 / n;
    d.head(
      12,
      451,
      phase === 0 ? "每张卡的输入分片" : phase === 1 ? "分片归约 · Reduce-Scatter" : "收齐结果 · All-Gather",
      `${n} ranks`,
      P.commInk,
    );
    d.body(12, 37, 451, 156);
    for (let j = 0; j < n; j++) d.num(`S${j}`, 92 + (j + 0.5) * dx, 49, 9.7, P.muted);
    for (let i = 0; i < n; i++) {
      const y = y0 + (i + 0.5) * dy;
      d.num(`R${i}`, 36, y, 11.5, P.ink2, "left");
      for (let j = 0; j < n; j++) {
        const value = grid[i][j];
        const x = 92 + (j + 0.5) * dx;
        const reduced = index > 0 && s.sends[index - 1][(i + n - 1) % n] === j;
        const key = phase === 0 ? "weight" : index >= n - 1 ? "token" : reduced ? "kv" : "weight";
        const w = dx - 4,
          h = Math.min(dy - 2.7, 44);
        d.box(
          x - w / 2,
          y - h / 2,
          w,
          h,
          value == null ? P.off : P[`${key}Soft`],
          value == null ? P.line : P[key],
        );
        if (value != null) d.num(value, x, y + 0.5, Math.min(15, h * 0.79), P[`${key}Ink`]);
        else d.dot(x, y, 1.3, P.joint);
      }
    }
    d.head(
      507,
      332,
      phase ? "单向环 · 同时发送" : "每卡消息",
      phase
        ? `第 ${Math.min(n - 1, Math.floor(round - (phase - 1) * (n - 1)) + 1)} / ${n - 1} 轮`
        : `${s.payload} MB`,
      P.commInk,
    );
    d.body(507, 37, 332, 156);
    if (!phase) {
      const width = 300 / n;
      d.tape(522, 70, 300, 74, p * 24);
      for (let j = 0; j < n; j++) {
        const opened = ease(p, 0.05, 0.57);
        const x = 522 + j * width;
        d.box(x + 2 * opened, 85, width - 4 * opened, 44, P.weightSoft, P.weight);
        d.num(`S${j}`, x + width / 2, 107, 13, P.weightInk);
      }
      d.label(`一片 ${fmt(s.chunk)} MB　·　左图各取一个代表值`, 673, 166);
      d.strip(
        12,
        205,
        828,
        `每卡 ${s.payload} MB　÷　${n} 张卡　＝　每片 ${fmt(s.chunk)} MB　　　　单向有效带宽 ${s.rate} Gbit/s`,
        "comm",
      );
      return;
    }
    const done = round === phase * (n - 1);
    for (let r = 0; r < n; r++) {
      const dest = (r + 1) % n,
        y = 51 + (r + 0.5) * (130 / n);
      const j = s.sends[done ? index - 1 : index][r];
      d.num(`R${r}`, 541, y, 11, P.ink);
      d.arrow(569, y, 776, y, P.comm);
      d.num(`R${dest}`, 800, y, 11, P.ink);
      const pass = done ? 1 : ease(u, 0.04, 0.92);
      const x = mix(594, 749, pass);
      d.box(x - 23, y - 6.5, 46, 13, P.commSoft, P.comm);
      d.num(`S${j}`, x, y, 10, P.commInk);
    }
    d.strip(
      12,
      205,
      828,
      phase === 1
        ? `${n - 1} 轮归约　　　每轮 ${fmt(s.chunk)} MB × 8 ÷ ${s.rate} Gbit/s　＝　${s.roundMs} ms`
        : `每卡共发送 ${fmt(s.volume)} MB　　　${s.rounds} 轮 × ${s.roundMs} ms　≈　${s.totalMs} ms`,
      "comm",
    );
  };
}
export const networkScenes = [0, 1, 2].map(collective);

function chip(d, x, y, w, h, key, fraction) {
  const P = d.P;
  d.box(x, y, w, h, P.surface, P.joint);
  if (!fraction) return;
  d.box(x + 1, y + h - 1 - (h - 2) * fraction, w - 2, (h - 2) * fraction, P[`${key}Soft`], P[key]);
  if (fraction >= 0.98) {
    d.box(x + 4, y + 4, w - 8, h - 11, P[key], null, 0.9);
    for (let i = 0; i < 4; i++)
      d.box(x + 4 + (i * (w - 9)) / 4, y + h - 5, (w - 14) / 4, 2.5, P.copper, null, 0);
  }
}

function budget(d, p, m) {
  const P = d.P;
  d.head(12, 200, "单卡预算", `${m.budget} GiB`);
  d.body(12, 49, 200, 125);
  const rows = [
    ["权重", m.weights, "weight"],
    ["其他开销", m.other, "comm"],
    ["KV 缓存", m.kv, "kv"],
  ];
  rows.forEach(([name, amount, key], i) => {
    const y = 60 + 35 * i;
    d.box(23, y, 178, 32, P.surface, P.line);
    d.box(30, y + 8, 4, 16, P[key]);
    d.text(name, 42, y + 16, 10.7, P.ink2, "left");
    d.num(`${amount} GiB`, 191, y + 16, 12, P[`${key}Ink`], "right");
  });
  d.label(`${m.size} GiB × ${m.bits} / 16`, 112);
  d.arrow(225, 111, 255, 111);
  d.head(263, 325, "高带宽内存", "HBM", P.kvInk);
  d.body(263, 49, 325, 125);
  const amount = ramp(p, 0.045, 0.79) * m.budget;
  for (let i = 0; i < m.budget; i++) {
    const key = i < m.weights ? "weight" : i < m.weights + m.other ? "comm" : "kv";
    chip(d, 276 + (i % 8) * 37.8, 59 + Math.floor(i / 8) * 36, 32, 32, key, ramp(amount, i, i + 1));
  }
  d.label("每格 1 GiB", 426);
  d.arrow(603, 111, 644, 111, m.deficit ? P.accent : P.kv);
  d.head(650, 190, m.deficit ? "超出预算" : "留给 KV 的空间");
  d.body(650, 49, 190, 125);
  d.box(663, 64, 164, 66, P.deep, P.joint);
  d.box(668, 69, 154, 56, m.deficit ? P.accentSoft : P.kvSoft);
  d.num(`${m.deficit || m.kv} GiB`, 745, 98, 20, m.deficit ? P.accent : P.kvInk);
  d.meter(669, 144, 153, 13, m.kv / m.budget, "kv", 24);
  d.label(m.kv ? "可分配容量" : "无法接入请求", 745);
  d.strip(
    12,
    205,
    828,
    m.deficit
      ? `权重与其他开销共 ${m.weights + m.other} GiB　　　超过预算 ${m.deficit} GiB，请减小模型或降低权重位数`
      : `预算 ${m.budget} GiB　−　权重 ${m.weights} GiB　−　其他开销 ${m.other} GiB　＝　${m.kv} GiB`,
    m.kv ? "kv" : "accent",
  );
}

function capacity(d, p, m) {
  const P = d.P;
  const target = Math.min(m.capacity + 1, 20),
    travel = ease(p, 0.04, 0.83) * target;
  const count = Math.min(m.capacity, Math.floor(travel));
  d.head(12, 181, "每条请求", `${m.perRequest} GiB`);
  d.body(12, 48, 181, 127);
  d.text(`${m.context} 个位置`, 102, 74, 13, P.kvInk);
  d.label("× 256 KiB / 位置", 102, 99);
  d.tape(24, 118, 156, 43, travel * 11);
  d.num(`KV  ${m.perRequest} GiB`, 102, 140, 12.3, P.kvInk);
  d.arrow(202, 111, 264, 111, P.kv);
  const t = travel % 1;
  if (t && count < m.capacity) d.ticket(String(count + 1), mix(215, 260, t), 111, "kv", 30, 22);
  d.head(273, 313, "可用缓存池", `${m.kv} GiB`, P.kvInk);
  d.body(273, 48, 313, 127);
  const cols = 10;
  for (let i = 0; i < 20; i++) {
    const x = 285 + (i % cols) * 29.1,
      y = 58 + Math.floor(i / cols) * 53;
    const used = i < count * m.perRequest;
    d.box(
      x,
      y,
      25,
      46,
      i >= m.kv ? P.off : used ? P.kvSoft : P.surface,
      i >= m.kv ? P.line : used ? P.kv : P.joint,
    );
    if (used) d.num(Math.floor(i / m.perRequest) + 1, x + 12.5, y + 23, 12, P.kvInk);
    else if (i >= m.kv) d.line(x + 6, y + 39, x + 19, y + 7, P.lineStrong);
    else d.dot(x + 12.5, y + 23, 1.8, P.joint);
  }
  d.label("每格 1 GiB　·　数字为请求编号", 430);
  d.arrow(599, 111, 638, 111);
  d.head(645, 195, "已分配", `${count} 条`);
  d.body(645, 48, 195, 127);
  d.label("仅按容量计算", 742, 69);
  d.text(`上限 ${m.capacity} 条`, 742, 107, 18, m.capacity ? P.tokenInk : P.accent);
  d.num(`余 ${m.kv - count * m.perRequest} GiB`, 742, 150, 12, P.kvInk);
  d.strip(
    12,
    205,
    828,
    m.deficit
      ? "模型已超出预算，需先减少权重占用"
      : `每条独占 ${m.perRequest} GiB　　　　${m.kv} ÷ ${m.perRequest} 向下取整　　　　最多容纳 ${m.capacity} 条`,
    "kv",
  );
}

function bandwidth(d, p, m) {
  const P = d.P,
    fraction = ramp(p, 0.045, 0.84);
  const amount = m.weights * fraction;
  d.head(12, 176, "来源 · HBM", `${m.weights} GiB`, P.kvInk);
  d.head(664, 176, "累计读取", `${fmt(amount)} GiB`, P.weightInk);
  for (const x of [12, 664]) {
    d.body(x, 49, 176, 125);
    const cols = m.weights > 12 ? 6 : 4,
      rows = Math.ceil(m.weights / cols);
    const w = 155 / cols,
      h = Math.min(36, 109 / rows);
    for (let i = 0; i < m.weights; i++) {
      chip(
        d,
        x + 12 + (i % cols) * w,
        113 - (rows * h) / 2 + Math.floor(i / cols) * h,
        w - 4,
        h - 3,
        x === 12 ? "kv" : "weight",
        x === 12 ? 1 : ramp(amount, i, i + 1),
      );
    }
    d.label(x === 12 ? "每格 1 GiB" : "累计流量", x + 88);
  }
  d.head(232, 385, "有效读带宽", `${m.bandwidth} GiB/s`, P.commInk);
  d.tape(232, 48, 385, 108, fraction * 178);
  for (let i = 0; i < 3; i++) d.arrow(209, 76 + 30 * i, 656, 76 + 30 * i, P.joint);
  for (let i = Math.floor(amount); i < Math.min(m.weights, amount + 1.85); i++) {
    const flight = ramp(amount, Math.max(0, i - 1.85), i + 1);
    const x = mix(216, 646, flight),
      y = 76 + (i % 3) * 30;
    d.box(x - 19, y - 11, 38, 22, P.kvSoft, P.kv);
    d.num("1 GiB", x, y, 9.5, P.kvInk);
  }
  d.line(232, 178, 617, 178, P.line, 3);
  d.line(232, 178, 232 + 385 * fraction, 178, P.comm, 3);
  for (let i = 0; i <= 4; i++) {
    const x = 232 + i * 96.25;
    d.line(x, 174, x, 182, P.joint);
    d.num(`${fmt((m.transferMs * i) / 4)} ms`, x, 192, 9.3, P.muted);
  }
  d.dot(232 + 385 * fraction, 178, 3.6, P.surface, P.comm, 1.5);
  d.strip(
    12,
    207,
    828,
    `读一遍权重的理想耗时　　　${m.weights} GiB ÷ ${m.bandwidth} GiB/s　≈　${fmt(m.transferMs)} ms`,
    "comm",
  );
}

function bottleneck(d, p, m) {
  const P = d.P,
    now = ramp(p, 0.04, 0.85) * m.lowerBoundMs;
  const memory = m.transferMs > m.computeMs,
    key = memory ? "kv" : "weight";
  const scale = Math.max(20, m.lowerBoundMs);
  d.head(12, 554, "搬运与计算完全重叠", `${fmt(now)} ms`, P[`${key}Ink`]);
  d.body(12, 46, 554, 136);
  const tx = (t) => 101 + (370 * t) / scale;
  for (let j = 0; j <= 5; j++) {
    const x = tx((j * scale) / 5);
    d.line(x, 56, x, 172, P.line);
    d.num(`${fmt((j * scale) / 5)} ms`, x, 193, 9.7, P.muted);
  }
  for (const [i, duration] of [m.transferMs, m.computeMs].entries()) {
    const y = i ? 141 : 86,
      k = i ? "weight" : "kv";
    d.text(i ? "计算" : "搬运", 53, y, 12, P[`${k}Ink`]);
    d.box(tx(0), y - 16, tx(duration) - tx(0), 32, P[`${k}Soft`], P.joint);
    d.box(tx(0), y - 13, tx(Math.min(duration, now)) - tx(0), 26, P[k]);
    for (let j = 1; j < 20 && (j * scale) / 20 < duration; j++)
      d.line(tx((j * scale) / 20), y - 13, tx((j * scale) / 20), y + 13, P.surface, 1.2);
    d.num(`${fmt(duration)} ms`, 554, y, 11.5, P[`${k}Ink`], "right");
  }
  d.line(tx(now), 55, tx(now), 173, P.accent, 1.7);
  d.arrow(580, 111, 617, 111);
  d.head(624, 217, m.capacity ? "单步耗时下界" : "仅作理论估算");
  d.body(624, 46, 217, 136);
  d.label("取两者的较大值", 733, 72);
  d.box(639, 89, 187, 49, P[`${key}Soft`], P[key]);
  d.num(`${fmt(m.lowerBoundMs)} ms`, 733, 114, 20, P[`${key}Ink`]);
  d.text(
    m.computeMs === m.transferMs ? "搬运与计算相等" : memory ? "受带宽限制" : "受计算限制",
    733,
    159,
    11.6,
    P[`${key}Ink`],
  );
  d.strip(
    12,
    207,
    828,
    `搬运 ${fmt(m.transferMs)} ms　　　计算 ${m.computeMs} ms　　　　理想下界 ${fmt(m.lowerBoundMs)} ms`,
    key,
  );
}
export const hardwareScenes = [budget, capacity, bandwidth, bottleneck];
