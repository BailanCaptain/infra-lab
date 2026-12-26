import type { ArcadeLevelId } from "../../sim/town/arcade";
import { courtName } from "./courts";

export interface ArcadeLevelMeta {
  readonly id: ArcadeLevelId;
  readonly code: string;
  readonly title: string;
  readonly subtitle: string;
  readonly primaryCourt: number;
  readonly linkedCourts: readonly number[];
  readonly verbBadge: string;
  readonly rules: readonly [string, string, string];
  readonly quickHowTo: string;
  readonly hotkeysHint: string;
  readonly crisisLabel: string;
  readonly starCriteria: readonly [string, string, string];
  readonly vllmIntuitionSummary: string;
  readonly wikiSlug: string;
}

export const ARCADE_LEVELS: readonly ArcadeLevelMeta[] = [
  {
    id: 1,
    code: "G1 · 显存抢占",
    title: "PagedAttention 显存调度与抢占实战",
    subtitle: "6×4 分页池动态生长 + 4 格 CPU Swap + 连续分配 OOM 对比",
    primaryCourt: 18,
    linkedCourts: [18, 19],
    verbBadge: "入池接单 · [S]换出短序列破死锁 · [W]换回续跑",
    rules: [
      "1. 入池请求每 2 秒自动解码 +1 物理页，盲目全接会触发 24/24 显存死锁 OOM！",
      "2. 显存吃紧时选中短序列按 [S] Swap-Out 换出至 4 格 CPU，放行 5/6 快完工序列释放整批页。",
      "3. 腾出空页后按 [W] Swap-In 换回续跑；CPU 满时按 [X] 重算抢占保命，对比顶部连续基线 OOM。",
    ],
    quickHowTo:
      "PagedAttention 用非连续页表消除外部碎片，但并发解码动态增长仍会打满显存池！精准掌握 Swap-Out / Swap-In / Recompute 抢占节奏才能零 OOM 通关。",
    hotkeysHint: "Space 接单入池 · 点选序列 · S 换出CPU · W 换回HBM · X 重算抢占 · R 秒重开",
    crisisLabel: "KV 死锁警报",
    starCriteria: [
      "★☆☆ 成功完工 10 路动态解码请求，集群未 OOM 熔断",
      "★★☆ 剩余 ≥ 2♥ 且有效运用抢占化解满池危机",
      "★★★ 满血 3♥ + 高连击零丢单零死锁（完美调度大师）",
    ],
    vllmIntuitionSummary:
      "直觉复盘：传统连续显存 50% 就因碎片 OOM；PagedAttention 实现零碎片非连续分页，但解码阶段 KV 动态增长仍需 Scheduler 配合 Preemption（CPU Swap / Recompute）打破死锁！",
    wikiSlug: "paged-attention",
  },
  {
    id: 2,
    code: "G2 · 预算调速",
    title: "Chunked Prefill 预算调速阀 · TTFT vs TPOT 双红线",
    subtitle: "实时换挡 256/512/1024/2048 Token 预算，踩稳 50ms 延迟与 MFU 钢丝",
    primaryCourt: 20,
    linkedCourts: [17, 20],
    verbBadge: "[1..4] 切预算档位 · [Space] 紧急准入闸 · 点木筏优先切片",
    rules: [
      "1. 解码多时开高档 (1024/2048) 会把单步延迟拉爆 >50ms 红线，直接拖垮 TPOT 扣心！",
      "2. W2 遇 4K RAG 潮若死守 256 档，MFU 暴跌且木筏 TTFT 爆红超时！必须果断升档。",
      "3. W3 解码洪峰突发时立刻降档 + 按 [Space] 拉紧急准入闸，点击危险木筏优先切片！",
    ],
    quickHowTo:
      "告别无脑狂按！通过 max_num_batched_tokens 四档预算阀实时权衡首字延迟 TTFT、吐字间隔 TPOT (<50ms) 与 NPU 算力利用率 MFU。",
    hotkeysHint: "1/2/3/4 切 256/512/1024/2048 预算 · Space 紧急准入闸 · 点击木筏优先 · R 重开",
    crisisLabel: "TPOT 50ms 红线",
    starCriteria: [
      "★☆☆ 跨三波潮汐完成 12 路 Prefill 交付，未触发致命红线",
      "★★☆ 剩余 ≥ 2♥，极少触发 TPOT 抖动或 TTFT 超时",
      "★★★ 满血 3♥ + 高 MFU 丝滑切挡连击（TTFT/TPOT 双赢！）",
    ],
    vllmIntuitionSummary:
      "直觉复盘：Chunked Prefill 的核心权衡就是单步 Token 预算——预算太大把并发 Decode 的 TPOT 拉爆 50ms，预算太小又让长 Prompt 算力利用率暴跌、TTFT 超时，必须随负载动态调优！",
    wikiSlug: "chunked-prefill",
  },
  {
    id: 3,
    code: "G3 · 缓存架构",
    title: "RadixAttention 前缀缓存架构师 · 4 槽 Pin 锁与冷热淘汰",
    subtitle: "盯紧 5 路预告条：Pin 锁热前缀、旁路闲聊噪点、75%+ 命中率守住研磨炉",
    primaryCourt: 21,
    linkedCourts: [21, 18],
    verbBadge: "[Space] 命中直通 · [A] 入槽缓存 · [B] 旁路闲聊 · [1..4] Pin 锁",
    rules: [
      "1. 盯紧顶部 5 路预告！已命中槽位立刻按 [Space] 极速直通，立省 90% Prefill 算力。",
      "2. 一次性【随机闲聊】必须按 [B] 旁路！若误按 [A] 入槽会冲刷 LRU 挤掉高频热前缀！",
      "3. 热门前缀入槽后按 [1..4] 挂 🔒 Pin 锁 (限 2 槽) 免疫淘汰，冷槽可手动驱逐，守住研磨炉 <100%！",
    ],
    quickHowTo:
      "像真正的缓存架构师一样阅读未来 5 路请求分布：给高频 System Prompt 上 Pin 锁、拒绝缓存一次性噪点，冲刺 75%+ 前缀命中率！",
    hotkeysHint: "Space 命中直通 · A 写入缓存 · B 旁路闲聊 · 1..4 切换 Pin 锁 · Shift+1..4 驱逐 · R 重开",
    crisisLabel: "研磨炉过热度",
    starCriteria: [
      "★☆☆ 处理 16 路请求且 Prefill 研磨炉未烧穿",
      "★★☆ 剩余 ≥ 2♥，有效拦截闲聊噪点污染",
      "★★★ 满血 3♥ + 热前缀命中率 ≥ 70%（省下 25K+ Token 重算！）",
    ],
    vllmIntuitionSummary:
      "直觉复盘：RadixAttention / Automatic Prefix Caching 的杀手是“一次性长尾噪点冲刷 LRU 缓存”；识别高频公共前缀并合理防驱逐，才能把 Prefill 算力省到极致！",
    wikiSlug: "prefix-caching",
  },
  {
    id: 4,
    code: "G4 · 集群配比",
    title: "P/D 分离集群总控 · xPyD 算力配比与 RDMA 背压调度",
    subtitle: "动态重构 4 台 NPU 节点 (P↔D 1.8s 排空)，跨三波潮汐化解 RoCE 4/4 背压",
    primaryCourt: 35,
    linkedCourts: [35, 18],
    verbBadge: "[1..4] 翻转节点 P↔D · [Space] RDMA 优先清道",
    rules: [
      "1. W1 长文 RAG 潮 Prefill 极重，保持 3P:1D 高效消化上游队列。",
      "2. W2 切入深度 CoT 潮（短输入+超长解码），死守 3P:1D 会瞬间灌满 4/4 RDMA 总线触发背压锁死！",
      "3. 果断按 [1..4] 把 P 节点经 1.8s 排空转为 D (1P:3D / 2P:2D)，关键时刻按 [Space] 清道加速！",
    ],
    quickHowTo:
      "真实 xPyD 分离集群没有一成不变的配比！看懂 RAG 与 CoT 的计算/解码耗时比，提前排空切节点并盯紧中央 RoCE RDMA KV 总线背压。",
    hotkeysHint: "点击节点或 1..4 翻转 P↔D (1.8s排空) · Space RDMA 极速清道 · R 秒重开",
    crisisLabel: "RDMA 背压锁死",
    starCriteria: [
      "★☆☆ 跨 RAG / CoT / 混合三波潮汐端到端交付 18 路请求",
      "★★☆ 剩余 ≥ 2♥，及时化解 RDMA 4/4 背压危机",
      "★★★ 满血 3♥ + 提前精准变阵 xPyD 零背压溢流！",
    ],
    vllmIntuitionSummary:
      "直觉复盘：P/D 分离的精髓不仅是物理隔离，更是按业务负载（RAG 重 Prefill vs CoT 重 Decode）动态匹配 xPyD 实例配比，避免 D 节点成为瓶颈导致 KV Transfer 队列背压锁死全集群！",
    wikiSlug: "pd-disaggregation",
  },
  {
    id: 5,
    code: "G5 · 八卡探针",
    title: "八卡分布式排障神探 · HCCL 环网探针溯源与复明处方",
    subtitle: "8 卡双环 × 3 宗真实线上案卷：4 枚探针二分溯源 + 4 选 1 工程处方",
    primaryCourt: 40,
    linkedCourts: [40, 37, 38],
    verbBadge: "[1..8] 释放 4 枚探针溯源 · [A/B/C/D] 下达精准工程处方",
    rules: [
      "1. 8 张卡同时闪红报警！但 7 张卡都是 +1800ms 受害等待卡，别被 EI0006 假象迷惑。",
      "2. 点击灯塔 (或按 1..8) 释放 4 枚探针：顺着探针反馈的顺/逆时针等待箭头快速锁定 0ms 真凶！",
      "3. 读懂真凶的 HBM / 主频 / RoCE 丢包指标，从 A/B/C/D 中开出唯一治本处方（别盲目调大 Timeout）！",
    ],
    quickHowTo:
      "连破三宗真实昇腾集群生产故障：ACLGraph 录图峰值 OOM、单卡 680MHz 高温降频慢卡、跨机柜 RoCE 光模块丢包风暴！用 4 枚探针做真正的 SRE 根因定位。",
    hotkeysHint: "点击灯塔或 1..8 探针溯源 · A/B/C/D 下达工程处方 · R 秒重开",
    crisisLabel: "HCCL 看门狗",
    starCriteria: [
      "★☆☆ 倒计时内连续破获全部 3 宗 8 卡集群生产故障",
      "★★☆ 剩余 ≥ 2♥（极少误抓受害卡或误开盲目超时处方）",
      "★★★ 满血 3♥ 零误判极速二分溯源 + 精准处方 8 卡复明！",
    ],
    vllmIntuitionSummary:
      "直觉复盘：多卡故障排障黄金法则——先看最早 0ms 设备首错与环网等待链定位根因卡，再按硬件指标区分显存 OOM / 温度降频 / RoCE 光口丢包对症下药，切忌盲目调大 HCCL_EXEC_TIMEOUT！",
    wikiSlug: "troubleshooting",
  },
] as const;

export function arcadeLevelMeta(id: ArcadeLevelId): ArcadeLevelMeta {
  return ARCADE_LEVELS[id - 1]!;
}

export function arcadeCourtNames(id: ArcadeLevelId): string {
  return arcadeLevelMeta(id)
    .linkedCourts.map((n) => `#${n} ${courtName(n)}`)
    .join(" → ");
}
