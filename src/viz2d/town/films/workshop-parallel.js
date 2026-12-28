import { ease, makeFilm, mix, ramp } from "./workshop-drawing.js";

// A moving contact follows the same wire at any playback speed, including seek.
function wire(d, x, y, a, b, u, key) {
  const P = d.P;
  d.arrow(x, y, a, b, P.joint);
  if (u > 0) {
    d.line(x, y, mix(x, a, u), mix(y, b, u), P[key], 1.8);
    if (u < 1) d.dot(mix(x, a, u), mix(y, b, u), 4, P[key], P.surface, 1.2);
  }
}

// Each operation starts with the same two vectors. Keep all the results in
// view once they arrive so even a short phase can be read at its end.
const primitives = [
  ["All-Reduce", "各卡得到总和", "8   6", "8   6"],
  ["All-Gather", "按卡号拼接", "3  2  5  4", "3  2  5  4"],
  ["Reduce-Scatter", "求和后分片", "8", "6"],
  ["All-to-All", "按目的卡交换", "3   5", "2   4"],
];
function collective(d, p) {
  const P = d.P;
  d.head(12, 147, "两张卡的输入");
  d.body(12, 45, 147, 136);
  for (let i = 0; i < 2; i++) {
    const y = 79 + 66 * i;
    d.num(`R${i}`, 39, y, 12, P.ink);
    d.token(i ? 5 : 3, 79, y, 33, 32, i ? "comm" : "kv");
    d.token(i ? 4 : 2, 122, y, 33, 32, i ? "comm" : "kv");
  }
  d.head(238, 229, "选一种通信方式");
  d.head(553, 287, "R0 得到", "R1 得到", P.ink);
  d.body(221, 33, 267, 156);
  d.body(538, 33, 302, 156);
  for (let i = 0; i < 4; i++) {
    const [name, action, r0, r1] = primitives[i];
    const y = 55 + i * 37,
      u = ease(p, 0.02 + 0.17 * i, 0.32 + 0.17 * i);
    wire(d, 173, 111, 212, y, ramp(u, 0, 0.48), "comm");
    d.box(231, y - 15, 247, 30, u > 0.45 ? P.commSoft : P.surface, u > 0.45 ? P.comm : P.line);
    d.num(name, 242, y, 11.3, P.commInk, "left");
    d.text(action, 469, y, 11, P.ink, "right");
    wire(d, 500, y, 531, y, ramp(u, 0.48, 1), "token");
    d.token(r0, 614, y, 128, 28, "token", u === 1);
    d.token(r1, 764, y, 128, 28, "token", u === 1);
  }
  d.strip(
    12,
    206,
    828,
    "四行分别从同样的数据出发　　　要把两张卡的局部贡献相加，再让两边都拿到总和，选 All-Reduce",
    "comm",
  );
}

function tensor(d, p) {
  const P = d.P,
    t = ramp(p, 0, 0.92);
  d.head(12, 117, "相同的输入");
  d.body(12, 72, 117, 78);
  d.token("1", 48, 111, 36, 41);
  d.token("2", 93, 111, 36, 41);
  d.head(198, 336, "第一层按列切", "第二层按行切", P.weightInk);
  d.head(621, 219, "归约 · 两卡各得一份");
  for (let i = 0; i < 2; i++) {
    const y = 73 + i * 80,
      key = i ? "comm" : "kv";
    wire(d, 142, 111, 191, y, ease(t, 0.02, 0.22), key);
    d.body(198, y - 32, 336, 62);
    d.num(`R${i}`, 222, y, 11.8, P[`${key}Ink`]);
    const col = 1 + i,
      hidden = col + 2,
      row = 2 + i,
      part = hidden * row;
    d.token(col, 265, y - 13, 31, 21, key);
    d.token(1, 265, y + 12, 31, 21, key);
    wire(d, 291, y, 328, y, ease(t, 0.2, 0.36), key);
    d.token(hidden, 354, y, 38, 34, key, t >= 0.36);
    d.num("×", 390, y, 14, P.ink);
    d.token(row, 416, y, 34, 30, "weight");
    d.num("=", 451, y, 14, P.ink);
    d.token(part, 492, y, 51, 34, key, t >= 0.6);
    wire(d, 548, y, 611, 111, ease(t, 0.6, 0.78), key);
  }
  d.body(621, 44, 219, 137);
  d.text("All-Reduce", 731, 65, 12.3, P.ink);
  d.num(t >= 0.78 ? "6 + 12 = 18" : "…", 731, 99, 18, P.tokenInk);
  for (let i = 0; i < 2; i++) {
    const x = 681 + i * 99;
    d.num(`R${i}`, x - 26, 144, 11.2, P.ink2);
    d.token(18, x + 12, 144, 43, 31, "token", t >= 0.93);
  }
  d.strip(12, 205, 828, "隐藏向量 [ 3 , 4 ] 分散在两张卡上　　　下一层就地相乘，只在末尾合并局部结果");
}

function pipeline(d, p) {
  const P = d.P,
    time = 4 * ramp(p, 0.04, 0.91);
  d.head(12, 828, "同一模型切成两段 · 三个微批依次经过", "PP = 2");
  d.body(12, 42, 828, 139);
  for (let j = 0; j < 2; j++) {
    const y = 81 + j * 60;
    d.num(`R${j}`, 46, y, 12.4, P.ink2);
    d.text(j ? "第 17–32 层" : "第 1–16 层", 114, y, 12, P.ink);
    for (let i = 0; i < 4; i++) {
      const x = 184 + i * 160,
        index = i - j,
        key = ["token", "weight", "comm"][index];
      d.box(x, y - 20, 151, 40, P.off, P.line);
      if (!key) {
        d.label("空闲", x + 76, y, P.muted);
        continue;
      }
      const u = ramp(time, i, i + 1);
      d.box(x, y - 20, 151 * u, 40, P[`${key}Soft`], u ? P[key] : null);
      if (u > 0) d.ticket("ABC"[index], x + 27 + 94 * u, y, key, 42, 28);
      if (!j) wire(d, x + 143, y + 20, x + 166, y + 40, ramp(time, i + 0.89, i + 1), key);
    }
  }
  const x = 184 + 160 * time;
  d.line(x, 50, x, 171, P.accent, 1.5);
  d.dot(x, 50, 3.6, P.accent);
  d.strip(
    12,
    205,
    828,
    "每拍一段　　　第二拍，后半段接手 A 的激活，前半段同时算 B　　　首尾两处空闲占总卡时的 ¼",
    "comm",
  );
}

function replicas(d, p) {
  const P = d.P,
    t = ramp(p, 0.02, 0.96);
  d.head(12, 225, "收到四条独立请求");
  d.head(392, 448, "两套完整模型 · 各有调度队列", "DP = 2");
  d.body(12, 52, 213, 119);
  d.tape(25, 74, 187, 72, t * 45);
  for (let i = 0; i < 2; i++) {
    const y = 73 + i * 79;
    d.body(392, y - 32, 448, 61);
    d.num(`R${i}`, 420, y, 12.3, P.ink2);
    d.box(453, y - 20, 130, 40, P.surface, P.line);
    d.arrow(591, y, 618, y, P.joint);
    for (let j = 0; j < 8; j++) d.box(628 + j * 8, y - 17, 6, 34, j % 2 ? P.kv : P.kvSoft, P.kv);
    d.text("全部层", 723, y, 11.7, P.kvInk);
    d.token(`KV ${i}`, 794, y, 60, 32, "weight");
    d.arrow(237, 110, 380, y, P.joint);
  }
  for (let i = 3; i >= 0; i--) {
    const u = ease(t, i * 0.2, i * 0.2 + 0.35);
    const x = mix(187 - i * 45, i < 2 ? 550 : 488, u),
      y = mix(110, 73 + (i % 2) * 79, u);
    d.ticket("ABCD"[i], x, y, i % 2 ? "comm" : "token", 41, 26);
  }
  d.strip(12, 205, 828, "稠密模型示例　　　A、C 交给副本 0　　　B、D 交给副本 1　　　每条请求只进入一套副本");
}

function experts(d, p) {
  const P = d.P;
  d.head(12, 184, "一个词元", "Top-2");
  d.body(12, 46, 184, 134);
  d.ticket("x", 57, 111, "token", 54, 34);
  d.text("路由权重", 137, 66, 11.6, P.ink);
  d.head(303, 252, "四个专家分放两卡");
  d.head(667, 173, "按权重合并");
  d.body(667, 46, 173, 134);
  for (let i = 0; i < 2; i++) {
    const y = 74 + i * 76,
      key = i ? "comm" : "kv";
    d.token(i ? "0.25" : "0.75", 137, 93 + i * 43, 78, 29, key);
    wire(d, 208, 93 + i * 43, 295, y, ease(p, 0.05, 0.33), key);
    d.body(303, y - 30, 252, 58);
    d.num(`R${i}`, 326, y, 12, P.ink2);
    d.box(353, y - 14.5, 50, 29, P.surface, P.line);
    d.num(`E${2 * i}`, 378, y, 12, P.muted);
    d.token(`E${2 * i + 1}`, 446, y, 50, 29, key);
    d.meter(424, y + 18, 47, 4, ramp(p, 0.33, 0.57), key, 6);
    d.num(p > 0.57 ? (i ? "8" : "4") : "…", 517, y, 14, P[`${key}Ink`]);
    wire(d, 569, y, 660, 111, ease(p, 0.57, 0.81), key);
  }
  d.num(p >= 0.81 ? "0.75 × 4" : "…", 754, 73, 13.5, P.kvInk);
  d.num(p >= 0.81 ? "+ 0.25 × 8" : "…", 747, 102, 13.5, P.commInk);
  d.line(690, 121, 817, 121, P.joint);
  d.num(p >= 0.88 ? "5" : "…", 754, 148, 20, P.tokenInk);
  d.strip(
    12,
    205,
    828,
    "一个词元选中 E1、E3　　　把激活分发给两位专家，再收回结果　　　这里只展开向量中的一个分量",
    "comm",
  );
}

function handoff(d, p) {
  const P = d.P;
  const reserved = p >= 0.24,
    ready = p >= 0.66,
    released = p >= 0.82;
  d.head(12, 265, "实例 P · 预填充", "源块", P.weightInk);
  d.head(338, 184, "跨实例连接器");
  d.head(575, 265, "实例 D · 解码", "本地块");
  for (let i = 0; i < 2; i++) {
    const x = i ? 575 : 12;
    d.body(x, 42, 265, 141);
    d.ticket("L", x + 41, 71, i ? "token" : "weight", 41, 25);
    d.text(
      i
        ? p > 0.87
          ? "使用本地 KV"
          : ready
            ? "已收齐，等待调度"
            : reserved
              ? "已预留本地块"
              : "等待块号"
        : released
          ? "已归还源块"
          : "保留源块，等待读取",
      x + 164,
      71,
      11.8,
      P.ink,
    );
    for (let j = 0; j < 3; j++) {
      const bx = x + 48 + j * 84;
      const allocated = i ? reserved : !released;
      const filled = i ? ready : !released && p >= j * 0.07;
      d.box(bx - 33, 96, 66, 49, allocated ? P.kvSoft : P.surface, allocated ? P.kv : P.line);
      d.num(`#${(i ? [17, 4, 9] : [3, 8, 1])[j]}`, bx, 108, 11.4, allocated ? P.kvInk : P.muted);
      if (filled) d.token(`KV ${j + 1}`, bx, 130, 53, 21, "kv");
      else d.label(allocated ? "已预留" : "空闲", bx, 130);
    }
    const status = i
      ? p > 0.87
        ? "开始续写"
        : ready
          ? "数据就绪"
          : reserved
            ? "等待 KV"
            : "分配目标块"
      : released
        ? "可接入新请求"
        : p > 0.2
          ? "等待完成通知"
          : "写入 KV";
    d.text(status, x + 132, 164, 11.5, i ? P.tokenInk : P.weightInk);
  }
  d.label("D 发起读取", 426, 53, P.commInk);
  wire(d, 564, 68, 292, 68, ease(p, 0.24, 0.35), "comm");
  d.arrow(292, 119, 564, 119, P.kv);
  for (let i = 0; i < 3; i++) {
    const u = ease(p, 0.35 + 0.035 * i, 0.59 + 0.035 * i);
    if (u > 0 && u < 1) d.token(`KV ${i + 1}`, mix(308, 538, u), 119 + (i - 1) * 24, 53, 21, "kv");
  }
  if (ready) d.text("3 / 3  已接收", 428, 104, 12, P.kvInk);
  wire(d, 564, 153, 292, 153, ease(p, 0.66, 0.82), "token");
  d.label("完成通知", 426, 171, P.tokenInk);
  d.strip(
    12,
    205,
    828,
    "第四幕在同一实例中复用缓存　　　这里要把 L 的缓存交给另一个实例　　　隔离干扰的代价是传输与排队",
    "kv",
  );
}

export const parallel = makeFilm([
  {
    label: "集合通信",
    title: "卡与卡之间，到底传什么？",
    caption: "两张卡各有两个数。选不同的通信方式，最后每张卡拿到的内容也不同。",
    subtitle:
      "四个独立例子都从 [3, 2] 和 [5, 4] 开始。求和归约得到 [8, 6]，可以复制给所有卡，也可以每卡留一段。收集按卡号拼接两份输入，互换则把每份输入的第一项送到 R0，第二项送到 R1。这里只画结果语义，具体传输算法另看配套「网络传输」专题实验。",
    draw: collective,
  },
  {
    label: "TP",
    title: "同一层太大，矩阵怎么拆？",
    caption: "先按列切，下一层顺着同一维度按行切。两张卡分别算出 6 和 12，相加得到 18。",
    subtitle:
      "取行向量 [1, 2]，第一层的两列分别为 [1, 1] 和 [2, 1]，乘出 3 和 4。第二层按行取系数 2 和 3，局部结果相加。这里省去偏置和非线性。批量小时，归约耗时可能抵消计算收益。",
    draw: tensor,
  },
  {
    label: "PP",
    title: "整层分给不同卡，空闲出现在何时？",
    caption: "前一段算完 A，把它的激活交给下一段，自己接着算 B。首尾各空一拍。",
    subtitle:
      "两段各 16 层，三个微批，每段等时，忽略传输和反馈。四拍共八份卡时，六份忙，两份空。增加微批数可以摊薄填充和排空开销，实际还要看分段是否均衡。",
    draw: pipeline,
  },
  {
    label: "DP",
    title: "整套模型放得下，请求太多怎么办？",
    caption: "复制两套相同的模型，把不同请求分给不同副本。每套副本单独管理自己的 KV。",
    subtitle:
      "这里用稠密模型，按到达顺序轮流分配。增加副本可以承接更多请求，单条请求仍在自己的副本中计算。若 MoE 的专家通信跨越多个副本，空闲副本有时也要配合执行集合通信。",
    draw: replicas,
  },
  {
    label: "EP",
    title: "每条请求只进一个副本，词元也只去一张卡吗？",
    caption: "这个词元选中分布在两张卡上的 E1 和 E3。两份结果回来后，按路由权重合成 5。",
    subtitle:
      "在 MoE 层，路由器选中专家后，分发的是词元的激活。示意两个专家的输出在同一维分别为 4、8，权重归一化为 0.75、0.25。专家数量均匀也可能有热点，最忙的卡会拖慢这一轮。",
    draw: experts,
  },
  {
    label: "PD 分离",
    title: "长输入拖慢同批解码，能把两段工作分开吗？",
    caption: "回到第五幕的长请求 L。预填充和解码各用一个实例，解码端得先拿到 L 的历史 KV。",
    subtitle:
      "以 MooncakeConnectorV1 成功拉取为例。P 暂留源块，D 先分配本地块，再批量拉取。完成通知让 P 归还源块，D 还要等调度。这里只展示 KV 交接。拆分可能减轻长输入干扰，固定总卡数后，还要把网络和两端排队计入复测。",
    draw: handoff,
  },
]);
