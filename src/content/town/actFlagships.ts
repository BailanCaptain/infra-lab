import { ids, tokens } from "../../sim/town/chain";
import { arrivals } from "../../sim/town/demonstration";
import type { ActId } from "../../sim/town/districts";
import { ACT_CENTERPIECE_CHAPTERS, actBeatSplit, actDurationSec } from "./course";
import type { StepStageScript } from "./stageScripts/types";

const lockedCourt = (act: ActId) => [{ kind: "court" as const, chapter: ACT_CENTERPIECE_CHAPTERS[act] }];
const [B3_1, B3_2] = actBeatSplit(1);
const [B4_1, B4_2] = actBeatSplit(4);
const [B6_1, B6_2] = actBeatSplit(7);

export const ACT_FLAGSHIPS_1_TO_4: Readonly<Record<1 | 2 | 3 | 4, StepStageScript>> = {
  1: {
    act: 1,
    phase: 0,
    durationSec: actDurationSec(1),
    spotlight: { chapters: [2], radiusMetres: 6.4 },
    beats: [
      {
        kind: "conflict",
        range: [0, B3_1],
        chip: "整句卡梁",
        story: "原木整句「我喜欢猫」直接送向矩阵织梁，因缺少数值维度无法与权重相乘！",
        kpi: { label: "活字水车", value: "UTF-8 原串无法直接乘 W", tone: "danger" },
        cameraTargets: lockedCourt(1),
      },
      {
        kind: "trigger",
        range: [B3_1, B3_2],
        chip: "切词分光",
        story: "木水车按字节级 BPE 刻出 #1516·#9942·#4081 三枚词牌，过三棱镜折射出稠密向量光轨！",
        kpi: { label: "分词与查表", value: "3 枚 #ID → [3 × 4096] 嵌入", tone: "action" },
        cameraTargets: lockedCourt(1),
      },
      {
        kind: "resolve",
        range: [B3_2, 1],
        chip: "批量织阵",
        story: "三行输入向量并排穿过同一座黄铜权重织梁 Y = XW，一次前向批量织出全部输出行！",
        kpi: { label: "批量线性变换", value: "共享 W · 3 行并行点积", tone: "success" },
        cameraTargets: lockedCourt(1),
      },
    ],
    badges: [
      {
        id: "act1-b1",
        anchor: { kind: "court", chapter: 2, offsetY: 0.76 },
        text: "✕ 整句「我喜欢猫」无法乘 W",
        tone: "danger",
        visibleRange: [0.03, 0.32],
        priority: 3,
      },
      {
        id: "act1-b2",
        anchor: { kind: "court", chapter: 2, offsetY: 0.8 },
        text: "⚡ BPE 切词：#1516 · #9942 · #4081",
        tone: "action",
        visibleRange: [1 / 3, 0.65],
        priority: 3,
      },
      {
        id: "act1-b3",
        anchor: { kind: "court", chapter: 2, offsetY: 0.8 },
        text: "✓ 三棱查表 → Y = XW 批量点积",
        tone: "success",
        visibleRange: [2 / 3, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "carver", pose: "alarm", range: [0, 1 / 3], bubbleText: "! 原句无法查表" },
      { role: "carver", pose: "action", range: [1 / 3, 2 / 3], bubbleText: "⚡ 水轮切词分光!" },
      { role: "carver", pose: "celebrate", range: [2 / 3, 1], bubbleText: "✓ 矩阵织梁成型!" },
    ],
    archetype: {
      kind: "token-forge",
      chapter: 2,
      rawText: tokens.join(""),
      pieces: tokens.map((text, idx) => ({ text, id: ids[idx] ?? idx })),
    },
  },
  2: {
    act: 2,
    phase: 0,
    durationSec: actDurationSec(2),
    spotlight: { chapters: [5], radiusMetres: 6.6 },
    beats: [
      {
        kind: "conflict",
        range: [0, B3_1],
        chip: "因果遮挡",
        story:
          "承接首幕「我喜欢猫」扩为四位置「我／喜欢／小／猫」落入静水镜池，未来方位落下因果木挡板（−∞），漫散光束难辨重点！",
        kpi: { label: "聚光镜台", value: "四位置样本 · 未来词 −∞", tone: "danger" },
        cameraTargets: lockedCourt(2),
      },
      {
        kind: "trigger",
        range: [B3_1, B3_2],
        chip: "旋镜聚光",
        story:
          "岸边铜镜按 RoPE 相对角 Δ = n − m 偏转，GQA 四头共井（32Q:8KV）将每词 KV 缓存字节数压缩 75%，聚焦历史 V！",
        kpi: { label: "RoPE + GQA", value: "32Q 共享 8KV (单词 KV 字节省 75%)", tone: "kv" },
        cameraTargets: lockedCourt(2),
      },
      {
        kind: "resolve",
        range: [B3_2, 1],
        chip: "双门合流",
        story:
          "教学稀疏层激活流入八口转盘（6 候选专家 + 入口/合流 2 辅助口，独立于稠密 Qwen3-8B），仅拨开 E2(0.61) 与 E5(0.39) 汇回残差！",
        kpi: { label: "MoE 稀疏路由", value: "6 专家选 Top-2 · 0.61·E2 + 0.39·E5", tone: "success" },
        cameraTargets: lockedCourt(2),
      },
    ],
    badges: [
      {
        id: "act2-b1",
        anchor: { kind: "court", chapter: 5, offsetY: 0.76 },
        text: "⚠️ 因果挡板遮蔽未来词 (−∞)",
        tone: "danger",
        visibleRange: [0.03, 0.32],
        priority: 3,
      },
      {
        id: "act2-b2",
        anchor: { kind: "court", chapter: 5, offsetY: 0.8 },
        text: "⚡ RoPE Δ=n−m · GQA 单词 KV 省 75%",
        tone: "kv",
        visibleRange: [1 / 3, 0.65],
        priority: 3,
      },
      {
        id: "act2-b3",
        anchor: { kind: "court", chapter: 5, offsetY: 0.8 },
        text: "✓ 6 专家选 E2(0.61)+E5(0.39) 合流",
        tone: "success",
        visibleRange: [2 / 3, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "optician", pose: "alarm", range: [0, 1 / 3], bubbleText: "! 先落因果木挡板" },
      { role: "optician", pose: "action", range: [1 / 3, 2 / 3], bubbleText: "⚡ 旋镜聚焦历史V!" },
      { role: "optician", pose: "celebrate", range: [2 / 3, 1], bubbleText: "✓ 双专家汇回残差!" },
    ],
    archetype: { kind: "generic-court", primaryChapter: 5, tokens: ["我", "喜欢", "小", "猫"] },
  },
  3: {
    act: 3,
    phase: 0,
    durationSec: actDurationSec(3),
    spotlight: { chapters: [12], radiusMetres: 6.2 },
    beats: [
      {
        kind: "conflict",
        range: [0, B3_1],
        chip: "末行切片",
        story:
          "若把整段提示词每一行都投影 151,936 词表会白费数倍算力——铜闸只切取末行 [1 × 4096] 注满水位琴！",
        kpi: { label: "词表水位琴", value: "仅取末行 → 151,936 候选分", tone: "weight" },
        cameraTargets: lockedCourt(3),
      },
      {
        kind: "trigger",
        range: [B3_1, B3_2],
        chip: "温控塑形",
        story:
          "拧动黄铜温控阀将 T 从 0.20 连续调至 1.30，除以 T 重塑 Softmax 水柱高低：低温尖锐保确定，高温平坦增多样！",
        kpi: { label: "温度缩放 T", value: "T: 0.20 → 1.30 · P(。) 94.3% → 39.2%", tone: "action" },
        cameraTargets: lockedCourt(3),
      },
      {
        kind: "resolve",
        range: [B3_2, 1],
        chip: "截尾落词",
        story:
          "回到基准 T = 1.0，Top-p = 0.90 核截断仅保留前 3 根水柱（累计 90.45%），重归一化后抽中普通标点「。」(#1773，非 EOS=151645，故第四幕可继续续写「你呢？」)！",
        kpi: { label: "Top-p 核采样", value: "Top-p 0.90 留 90.45% → 抽中「。」#1773", tone: "success" },
        cameraTargets: lockedCourt(3),
      },
    ],
    badges: [
      {
        id: "act3-b1",
        anchor: { kind: "court", chapter: 12, offsetY: 0.78 },
        text: "⚡ 切片末行 [1×4096] 投影词表",
        tone: "weight",
        visibleRange: [0.03, 0.32],
        priority: 3,
      },
      {
        id: "act3-b2",
        anchor: { kind: "court", chapter: 12, offsetY: 0.8 },
        text: "⚡ 温控 T: 0.20→1.30 重塑 Softmax",
        tone: "action",
        visibleRange: [1 / 3, 0.65],
        priority: 3,
      },
      {
        id: "act3-b3",
        anchor: { kind: "court", chapter: 12, offsetY: 0.8 },
        text: "✓ Top-p=0.90 留 3 管 →「。」#1773",
        tone: "success",
        visibleRange: [2 / 3, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "sampler", pose: "alarm", range: [0, 1 / 3], bubbleText: "! 只取末行省算力" },
      { role: "sampler", pose: "action", range: [1 / 3, 2 / 3], bubbleText: "⚡ 拧阀调温看分布!" },
      { role: "sampler", pose: "celebrate", range: [2 / 3, 1], bubbleText: "✓ 截尾抽中首词句号!" },
    ],
    archetype: { kind: "generic-court", primaryChapter: 12, tokens: ["。#1773", "！", "呀"] },
  },
  4: {
    act: 4,
    phase: 0,
    durationSec: actDurationSec(4),
    spotlight: { chapters: [13], radiusMetres: 6.5 },
    beats: [
      {
        kind: "conflict",
        range: [0, B4_1],
        chip: "复读堵闸",
        story: "若不留存历史 KV，每续写一词都要把 4→5→6→7 词长筏从头塞进船闸重算 22 个位置！",
        kpi: { label: "无缓存痛点", value: "反复重算前文 22 次投影", tone: "danger" },
        cameraTargets: lockedCourt(4),
      },
      {
        kind: "trigger",
        range: [B4_1, B4_2],
        chip: "首词蓄渠",
        story: "4 词长筏一次并行过闸把 K₀…₃、V₀…₃ 存入岸边记忆蓄渠，敲响首词铜钟吐出「。」！",
        kpi: { label: "Prefill 蓄存", value: "并行写 4 格 KV · 产出首词", tone: "kv" },
        cameraTargets: lockedCourt(4),
      },
      {
        kind: "resolve",
        range: [B4_2, 1],
        chip: "快舟流式",
        story: "单词快舟每步只补 1 格新 KV（144 KiB/词，总算 7 次），增量反分词化作 SSE 水灯顺流直达屏幕！",
        kpi: { label: "Decode 流式", value: "22 → 7 次投影 · SSE 吐出「。你呢？」", tone: "success" },
        cameraTargets: lockedCourt(4),
      },
    ],
    badges: [
      {
        id: "act4-b1",
        anchor: { kind: "court", chapter: 13, offsetY: 0.76 },
        text: "✕ 无缓存每步重算整船前文 (22次)",
        tone: "danger",
        visibleRange: [0.03, 0.24],
        priority: 3,
      },
      {
        id: "act4-b2",
        anchor: { kind: "court", chapter: 13, offsetY: 0.8 },
        text: "⚡ 长筏并进蓄 KV · 敲响首词铜钟",
        tone: "kv",
        visibleRange: [0.25, 0.74],
        priority: 3,
      },
      {
        id: "act4-b3",
        anchor: { kind: "court", chapter: 13, offsetY: 0.8 },
        text: "✓ 快舟单步补 144KiB · SSE 流式送达",
        tone: "success",
        visibleRange: [0.75, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "timekeeper", pose: "alarm", range: [0, 0.25], bubbleText: "! 重算前文太堵闸" },
      { role: "timekeeper", pose: "action", range: [0.25, 0.75], bubbleText: "⚡ 蓄好KV敲首响钟!" },
      { role: "timekeeper", pose: "celebrate", range: [0.75, 1], bubbleText: "✓ 快舟流式连吐字!" },
    ],
    archetype: { kind: "generic-court", primaryChapter: 13, tokens: ["。", "你呢", "？"] },
  },
};

export const ACT_FLAGSHIPS_5_TO_8: Readonly<Record<5 | 6 | 7 | 8, StepStageScript>> = {
  5: {
    act: 5,
    phase: 0,
    durationSec: actDurationSec(5),
    spotlight: { chapters: [18], radiusMetres: 6.8 },
    beats: [
      {
        kind: "conflict",
        range: [0, B4_1],
        chip: "连续撞墙",
        story:
          "20 槽教学账本（4×4 实景池展示前 16 个物理帧，末 4 空槽在池外）已占 6 槽，余 14 空槽隔成 5·5·4 三段，7 格连体长筏撞沿卡死！",
        kpi: { label: "外部碎片", value: "20 槽账本空 14 (5·5·4) 塞不下连 7", tone: "danger" },
        cameraTargets: lockedCourt(5),
      },
      {
        kind: "trigger",
        range: [B4_1, B4_2],
        chip: "拆块分页",
        story: "晶格学者解开连体锁扣拆成 7 艘单页小舟，由块表蓝线跳接落入池内前 16 帧中的非连续物理晶格！",
        kpi: { label: "按需分页", value: "拆成 7 块物理页 · 块表跳接寻址", tone: "action" },
        cameraTargets: lockedCourt(5),
      },
      {
        kind: "resolve",
        range: [B4_2, 1],
        chip: "零外碎共享",
        story:
          "20 槽账本在用 6+7=13/20（余 7 空槽含池内 3 帧+池外 4 槽，外部碎片归零），公共前缀两块升起 ref = 2 共享金环！",
        kpi: { label: "分页与共享", value: "账本 13/20 (池内 13/16) · 前缀 ref=2", tone: "success" },
        cameraTargets: lockedCourt(5),
      },
    ],
    badges: [
      {
        id: "act5-b1",
        anchor: { kind: "actor", actorId: "raft-C", offsetY: 0.42 },
        text: "✕ 空段 5·5·4 · 连体 7 格撞墙!",
        tone: "danger",
        visibleRange: [0.03, 0.24],
        priority: 3,
      },
      {
        id: "act5-b2",
        anchor: { kind: "actor", actorId: "raft-C", offsetY: 0.44 },
        text: "⚡ 解扣拆 7 页舟 · 块表蓝线入槽",
        tone: "action",
        visibleRange: [0.25, 0.74],
        priority: 3,
      },
      {
        id: "act5-b3",
        anchor: { kind: "court", chapter: 18, offsetY: 1.05 },
        text: "✓ 13/20 在用 (余7空槽) · 0 外部碎片 · ref=2",
        tone: "success",
        visibleRange: [0.75, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "researcher", pose: "alarm", range: [0, 0.25], bubbleText: "! 空14格却卡死" },
      { role: "researcher", pose: "action", range: [0.25, 0.75], bubbleText: "⚡ 拆单页散装入池!" },
      { role: "patcher", pose: "action", range: [0.3, 0.75], bubbleText: "⚡ 块表牵引落位" },
      { role: "researcher", pose: "celebrate", range: [0.75, 1], bubbleText: "✓ 零外碎·前缀共享!" },
    ],
    archetype: {
      kind: "paged-allocation",
      contiguousRuns: [5, 5, 4],
      requestBlocks: 7,
      physicalTargets: arrivals,
    },
  },
  6: {
    act: 6,
    phase: 0,
    durationSec: actDurationSec(6),
    spotlight: { chapters: [28], radiusMetres: 6.4 },
    beats: [
      {
        kind: "conflict",
        range: [0, B4_1],
        chip: "串行空等",
        story: "单缓冲串行执行时，MTE 轨道吊斗搬料期间 Cube 方阵铜水锤只能悬停干等，三块耗尽 18 拍！",
        kpi: { label: "分离核空等", value: "单缓冲串行 · 18 时间单位", tone: "danger" },
        cameraTargets: lockedCourt(6),
      },
      {
        kind: "trigger",
        range: [B4_1, B4_2],
        chip: "乒乓重叠",
        story: "百炼锻工合上 L1 乒乓双缓冲离合器：铜水锤冲压 Tile A 的同一拍，吊斗已在头顶并行预取 Tile B！",
        kpi: { label: "MTE 双缓冲", value: "搬入 B ∥ Cube 锻造 A ∥ 写回", tone: "action" },
        cameraTargets: lockedCourt(6),
      },
      {
        kind: "resolve",
        range: [B4_2, 1],
        chip: "流水满拍",
        story:
          "双缓冲将三块流水压至 12 拍（理想 1.5× 重叠）；另 910B3（v0.30.0 历史实测）W8A8 量化 GEMM 快 1.312×，计入 Vector 归一化与动态量化后整段为 1.095×！",
        kpi: { label: "重叠与阿姆达尔", value: "双缓冲 18→12 拍 (1.5×) · W8A8 全段 1.10×", tone: "success" },
        cameraTargets: lockedCourt(6),
      },
    ],
    badges: [
      {
        id: "act6-b1",
        anchor: { kind: "court", chapter: 28, offsetY: 0.78 },
        text: "✕ 单缓冲串行：铜锤停机等 MTE 吊斗 (18拍)",
        tone: "danger",
        visibleRange: [0.03, 0.24],
        priority: 3,
      },
      {
        id: "act6-b2",
        anchor: { kind: "court", chapter: 28, offsetY: 0.8 },
        text: "⚡ L1 乒乓双缓冲：锻造 A ∥ 预取 B",
        tone: "action",
        visibleRange: [0.25, 0.74],
        priority: 3,
      },
      {
        id: "act6-b3",
        anchor: { kind: "court", chapter: 28, offsetY: 0.8 },
        text: "✓ 双缓冲 18→12 拍 (1.5×) · W8A8 全段 1.10×",
        tone: "success",
        visibleRange: [0.75, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "forgesmith", pose: "alarm", range: [0, 0.25], bubbleText: "! 铜锤空等吊斗料" },
      { role: "forgesmith", pose: "action", range: [0.25, 0.75], bubbleText: "⚡ 开启乒乓双缓冲!" },
      { role: "forgesmith", pose: "celebrate", range: [0.75, 1], bubbleText: "✓ 搬算重叠不空转!" },
    ],
    archetype: { kind: "generic-court", primaryChapter: 28, tokens: ["Tile A", "Tile B", "1.31×"] },
  },
  7: {
    act: 7,
    phase: 0,
    durationSec: actDurationSec(7),
    spotlight: { chapters: [30], radiusMetres: 6.8 },
    beats: [
      {
        kind: "conflict",
        range: [0, B6_1],
        chip: "单岛拥堵",
        story: "大模型与高并发挤在同一渡口，长提示词预填充与逐词解码争抢算力，跨卡分片各自为战！",
        kpi: { label: "多卡与混部痛点", value: "局部残片未归约 · 长输入堵码头", tone: "danger" },
        cameraTargets: lockedCourt(7),
      },
      {
        kind: "trigger",
        range: [B6_1, B6_2],
        chip: "环流摆渡",
        story:
          "四架木水轮沿环形水渠同步归约（All-Reduce）；跨溪摆渡船经 MooncakeConnectorV1 由 D 岸主动拉取 P 岸暂留 KV 货箱！",
        kpi: { label: "集合通信 + PD", value: "四轮环形归约 ∥ MooncakeV1 D-Pull", tone: "kv" },
        cameraTargets: lockedCourt(7),
      },
      {
        kind: "resolve",
        range: [B6_2, 1],
        chip: "群岛协奏",
        story:
          "MooncakeV1 中 D 岸完成读取尝试后通知 P 岸回收源块，而 D 岸仅在传输成功时放行（纯注意力下重算末 1 词才就绪首词；或用 Layerwise 逐层推送）！",
        kpi: { label: "多卡协同收益", value: "读毕通知 P 释块 · D 校验成功重算末词", tone: "success" },
        cameraTargets: lockedCourt(7),
      },
    ],
    badges: [
      {
        id: "act7-b1",
        anchor: { kind: "court", chapter: 30, offsetY: 0.78 },
        text: "✕ 混部争抢码头 · 局部结果待归约",
        tone: "danger",
        visibleRange: [0.03, 0.32],
        priority: 3,
      },
      {
        id: "act7-b2",
        anchor: { kind: "court", chapter: 30, offsetY: 0.8 },
        text: "⚡ 四轮环流 All-Reduce ∥ 摆渡运 KV",
        tone: "kv",
        visibleRange: [1 / 3, 0.65],
        priority: 3,
      },
      {
        id: "act7-b3",
        anchor: { kind: "court", chapter: 30, offsetY: 0.8 },
        text: "✓ 拉取完成释源块 · 末词重算就绪",
        tone: "success",
        visibleRange: [2 / 3, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "ferryman", pose: "alarm", range: [0, 1 / 3], bubbleText: "! 西岸混部堵船啦" },
      { role: "ferryman", pose: "action", range: [1 / 3, 2 / 3], bubbleText: "⚡ 四轮归约·渡溪运KV!" },
      { role: "ferryman", pose: "celebrate", range: [2 / 3, 1], bubbleText: "✓ 两岸解耦真顺畅!" },
    ],
    archetype: { kind: "generic-court", primaryChapter: 30, tokens: ["[8,6]", "KV箱", "ACK✓"] },
  },
  8: {
    act: 8,
    phase: 0,
    durationSec: actDurationSec(8),
    spotlight: { chapters: [37], radiusMetres: 6.8 },
    beats: [
      {
        kind: "conflict",
        range: [0, B4_1],
        chip: "漫堤熄灯",
        story:
          "录图余量 = F − u×T：净卡 F=T=60.96 GiB 按 u=0.92 蓄 KV 后仅余 4.88 GiB，Rank 3 录图索要 6 GiB 漫堤 OOM，连累 R0–2 报 EI0002！",
        kpi: { label: "录图越界首错", value: "F−uT=4.88 < R3 6.0 GiB · 次生超时", tone: "danger" },
        cameraTargets: lockedCourt(8),
      },
      {
        kind: "trigger",
        range: [B4_1, B4_2],
        chip: "逆流排雷",
        story:
          "守望员对齐四卡时钟越过 EI0002 迷雾锁定 Rank 3 首错，港务官在净卡 F=T=60.96 GiB 下将 u 调至 0.85 留出 9.14 GiB 录图余量！",
        kpi: { label: "首错溯源 + 调阀", value: "锁定 R3 OOM · u: 0.92→0.85 (余 9.14GiB)", tone: "action" },
        cameraTargets: lockedCourt(8),
      },
      {
        kind: "resolve",
        range: [B4_2, 1],
        chip: "四塔齐明",
        story:
          "四座防波石灯塔全部点亮探照光束，2s 教学压测窗样本（配合开环 burstiness=1.0 泊松发压口径）达标吞吐 Goodput 为 2.0 req/s！",
        kpi: { label: "复航样本压测", value: "4/4 灯塔就绪 · 样本 Goodput 2.0 req/s", tone: "success" },
        cameraTargets: lockedCourt(8),
      },
    ],
    badges: [
      {
        id: "act8-b1",
        anchor: { kind: "court", chapter: 37, offsetY: 0.78 },
        text: "✕ F−uT=4.88GiB · R3 录图 OOM 熄灯!",
        tone: "danger",
        visibleRange: [0.03, 0.24],
        priority: 3,
      },
      {
        id: "act8-b2",
        anchor: { kind: "court", chapter: 37, offsetY: 0.8 },
        text: "⚡ 溯源 R3 首错 · 调 u=0.85 (余 9.14GiB)",
        tone: "action",
        visibleRange: [0.25, 0.74],
        priority: 3,
      },
      {
        id: "act8-b3",
        anchor: { kind: "court", chapter: 37, offsetY: 0.8 },
        text: "✓ 4/4 灯塔齐亮 · 2s 样本 Goodput 2.0 req/s",
        tone: "success",
        visibleRange: [0.75, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "watchkeeper", pose: "alarm", range: [0, 0.25], bubbleText: "! 别被EI0002骗了" },
      { role: "harbormaster", pose: "action", range: [0.25, 0.75], bubbleText: "⚡ 降u=0.85保录图!" },
      { role: "watchkeeper", pose: "celebrate", range: [0.75, 1], bubbleText: "✓ 四塔齐亮达标!" },
    ],
    archetype: { kind: "generic-court", primaryChapter: 37, tokens: ["R0✓", "R1✓", "R2✓", "R3✓"] },
  },
};

export const ACT_FLAGSHIPS: Readonly<Record<ActId, StepStageScript>> = {
  ...ACT_FLAGSHIPS_1_TO_4,
  ...ACT_FLAGSHIPS_5_TO_8,
};

export function resolveActFlagshipScript(act: number): StepStageScript {
  const safeAct = Math.max(1, Math.min(8, Math.trunc(act))) as ActId;
  return ACT_FLAGSHIPS[safeAct];
}

export function allFlagshipStageScripts(): readonly StepStageScript[] {
  return ([1, 2, 3, 4, 5, 6, 7, 8] as const).map((act) => ACT_FLAGSHIPS[act]);
}
