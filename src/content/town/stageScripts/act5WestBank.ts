import { addresses, arrivals } from "../../../sim/town/demonstration";
import type { StepStageScript } from "./types";

/**
 * 第五幕 · 西岸六院（#17 ~ #22）三幕戏剧化像素演出剧本（Vertical Slice 首发样板）
 *
 * 每一教学步均严格包含：
 *   ① 痛点阻塞态 (conflict) -> ② 机关破局态 (trigger) -> ③ 顺畅收益态 (resolve)
 *   且任意时刻世界内同屏可见直觉微标牌 <= 3 枚。
 */
export const act5WestBankScripts: readonly [
  StepStageScript,
  StepStageScript,
  StepStageScript,
  StepStageScript,
] = [
  // Step 1 (phase 0): #18 沉降晶格池 · PagedAttention
  {
    act: 5,
    phase: 0,
    durationSec: 7.2,
    spotlight: { chapters: [18, 19], radiusMetres: 6.4 },
    beats: [
      {
        kind: "conflict",
        range: [0, 0.35],
        chip: "连续撞墙",
        story: "池里明明还有 14 格空位，但被隔成 5、5、4 三段，7 格连体长筏撞墙卡死！",
        kpi: { label: "连续分配", value: "空 14 格却塞不下 7 格", tone: "danger" },
        cameraTargets: [
          { kind: "court", chapter: 18 },
          { kind: "actor", actorId: "raft-C" },
          { kind: "artisan", role: "researcher" },
        ],
      },
      {
        kind: "trigger",
        range: [0.35, 0.68],
        chip: "拆块分页",
        story: "工匠解开连体铁链，把长筏拆成 7 艘单格小舟，由块表引线牵进零散空槽！",
        kpi: { label: "按需分页", value: "拆成 7 块单格物理页", tone: "action" },
        cameraTargets: [
          { kind: "court", chapter: 18 },
          { kind: "court", chapter: 19 },
        ],
        hitStopAt: 0.35,
      },
      {
        kind: "resolve",
        range: [0.68, 1],
        chip: "散装满载",
        story: "物理位置不必挨着，块表账本记住顺序，零散空位全部满载利用！",
        kpi: { label: "外部碎片浪费", value: "14 格 → 0 格", tone: "success" },
        cameraTargets: [
          { kind: "court", chapter: 18 },
          { kind: "court", chapter: 19 },
        ],
      },
    ],
    badges: [
      {
        id: "p0-gap-hint",
        anchor: { kind: "actor", actorId: "pool-gap", offsetY: 0.45 },
        text: "空段仅 5·5·4 格",
        tone: "neutral",
        visibleRange: [0, 0.34],
        priority: 1,
      },
      {
        id: "p0-raft-stall",
        anchor: { kind: "actor", actorId: "raft-C", offsetY: 0.42 },
        text: "✕ 连体 7 格撞墙卡死!",
        tone: "danger",
        visibleRange: [0.06, 0.34],
        priority: 3,
      },
      {
        id: "p0-unlatch",
        anchor: { kind: "actor", actorId: "raft-C", offsetY: 0.44 },
        text: "⚡ 解扣拆成 7 艘页舟",
        tone: "action",
        visibleRange: [0.35, 0.67],
        priority: 3,
      },
      {
        id: "p0-loom-map",
        anchor: { kind: "court", chapter: 19, offsetY: 0.65 },
        text: "块表引线 → 散装寻址",
        tone: "kv",
        visibleRange: [0.4, 1],
        priority: 2,
      },
      {
        id: "p0-pool-ok",
        anchor: { kind: "court", chapter: 18, offsetY: 1.05 },
        text: "✓ 7 块散装入池 · 0 浪费",
        tone: "success",
        visibleRange: [0.68, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "researcher", pose: "alarm", range: [0, 0.35], bubbleText: "! 空14格却卡死" },
      { role: "researcher", pose: "action", range: [0.35, 0.68], bubbleText: "⚡ 切成单格页!" },
      { role: "patcher", pose: "action", range: [0.38, 0.72], bubbleText: "⚡ 块表牵引落位" },
      { role: "researcher", pose: "celebrate", range: [0.68, 1], bubbleText: "✓ 散装拼齐7格!" },
    ],
    archetype: {
      kind: "paged-allocation",
      contiguousRuns: [5, 5, 4],
      requestBlocks: 7,
      physicalTargets: arrivals,
    },
  },

  // Step 2 (phase 1): #19 块表引线工坊 & #21 前缀留印莲池 · Block Table & Prefix Caching
  {
    act: 5,
    phase: 1,
    durationSec: 7.0,
    spotlight: { chapters: [21, 19, 18], radiusMetres: 7.2 },
    beats: [
      {
        kind: "conflict",
        range: [0, 0.32],
        chip: "重复重算",
        story: "请求 B 与 A 开头有完全相同的 256 个词，难道又要从头重算、再占两格吗？",
        kpi: { label: "无复用痛点", value: "重复算 256 词 · 双倍占块", tone: "danger" },
        cameraTargets: [
          { kind: "court", chapter: 21 },
          { kind: "actor", actorId: "boat-B" },
        ],
      },
      {
        kind: "trigger",
        range: [0.32, 0.68],
        chip: "莲池盖印",
        story: "莲池铜印认出相同前缀指纹！B 的块表直接共扣已有物理块，升起双金环！",
        kpi: { label: "前缀命中", value: "引用计数 1 → 2 零拷贝", tone: "kv" },
        cameraTargets: [
          { kind: "court", chapter: 21 },
          { kind: "artisan", role: "scholar_notes" },
        ],
        hitStopAt: 0.32,
      },
      {
        kind: "resolve",
        range: [0.68, 1],
        chip: "零拷共享",
        story: "公共开头一字不重算，请求 B 只为自己的新后缀单独添 1 块新晶格！",
        kpi: { label: "节省开销", value: "免算 256 词 · 省 2 块显存", tone: "success" },
        cameraTargets: [
          { kind: "court", chapter: 21 },
          { kind: "actor", actorId: "boat-B" },
        ],
      },
    ],
    badges: [
      {
        id: "p1-recomp-warn",
        anchor: { kind: "actor", actorId: "boat-B", offsetY: 0.38 },
        text: "✕ 开头相同 · 重算太慢!",
        tone: "danger",
        visibleRange: [0.05, 0.31],
        priority: 3,
      },
      {
        id: "p1-seal-hit",
        anchor: { kind: "actor", actorId: "lotus-seal", offsetY: 0.42 },
        text: "⚡ 指纹命中 · 双环 ref=2",
        tone: "kv",
        visibleRange: [0.32, 0.85],
        priority: 3,
      },
      {
        id: "p1-suffix-only",
        anchor: { kind: "actor", actorId: "boat-B", offsetY: 0.42 },
        text: "✓ 只算新后缀 64 词",
        tone: "success",
        visibleRange: [0.68, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "scholar_notes", pose: "alarm", range: [0, 0.32], bubbleText: "! 相同开头别重算" },
      { role: "scholar_notes", pose: "action", range: [0.32, 0.68], bubbleText: "⚡ 盖印共享前缀!" },
      { role: "scholar_notes", pose: "celebrate", range: [0.68, 1], bubbleText: "✓ 零拷贝省2块!" },
    ],
    archetype: {
      kind: "prefix-sharing",
      sharedBlocks: [addresses[0], addresses[1]],
      suffixBlocks: [addresses[2], addresses[3]],
      prefixLabel: "「公共提示词」256词",
      suffixLabels: ["A后缀 · 96词", "B后缀 · 64词"],
    },
  },

  // Step 3 (phase 2): #17 连续排班船闸 & #22 调度分水总闸 · Continuous Batching
  {
    act: 5,
    phase: 2,
    durationSec: 7.4,
    spotlight: { chapters: [17, 22], radiusMetres: 6.8 },
    beats: [
      {
        kind: "conflict",
        range: [0, 0.33],
        chip: "静态占坑",
        story: "短请求 B 早就写完句号了，旧式静态闸门却不放行，门外新船 D 只能干等！",
        kpi: { label: "静态批痛点", value: "B 完工占坑 · D 门外干等", tone: "danger" },
        cameraTargets: [
          { kind: "court", chapter: 17 },
          { kind: "actor", actorId: "boat-B" },
          { kind: "actor", actorId: "boat-D" },
        ],
      },
      {
        kind: "trigger",
        range: [0.33, 0.67],
        chip: "退旧补新",
        story: "单步钟声一响，B 立刻出闸归还物理块，调度总闸亮绿灯放 D 当场补位！",
        kpi: { label: "步级换血", value: "B 退闸还块 → D 即刻接棒", tone: "action" },
        cameraTargets: [
          { kind: "court", chapter: 17 },
          { kind: "artisan", role: "lockkeeper" },
        ],
        hitStopAt: 0.33,
      },
      {
        kind: "resolve",
        range: [0.67, 1],
        chip: "无缝续写",
        story: "D 顺畅汇入运行水道，隔壁老用户 C 全程不中断，连吐两盏词元水灯！",
        kpi: { label: "连续批收益", value: "船闸零空转 · 解码不中断", tone: "success" },
        cameraTargets: [
          { kind: "court", chapter: 17 },
          { kind: "actor", actorId: "boat-C" },
        ],
      },
    ],
    badges: [
      {
        id: "p2-b-hold",
        anchor: { kind: "actor", actorId: "boat-B", offsetY: 0.38 },
        text: "✕ B 已写完却占着坑",
        tone: "danger",
        visibleRange: [0.05, 0.32],
        priority: 3,
      },
      {
        id: "p2-d-wait",
        anchor: { kind: "actor", actorId: "boat-D", offsetY: 0.38 },
        text: "候闸 D 干等冒烟",
        tone: "danger",
        visibleRange: [0.08, 0.32],
        priority: 2,
      },
      {
        id: "p2-swap",
        anchor: { kind: "actor", actorId: "boat-D", offsetY: 0.42 },
        text: "⚡ B 还 P#10 → D 立刻补位",
        tone: "action",
        visibleRange: [0.33, 0.68],
        priority: 3,
      },
      {
        id: "p2-c-flow",
        anchor: { kind: "actor", actorId: "boat-C", offsetY: 0.42 },
        text: "✓ C 连吐 y₁→y₂ 零打断",
        tone: "token",
        visibleRange: [0.62, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "lockkeeper", pose: "alarm", range: [0, 0.33], bubbleText: "! B写完别占坑" },
      { role: "lockkeeper", pose: "action", range: [0.33, 0.67], bubbleText: "⚡ 步级退旧补新!" },
      { role: "scheduler", pose: "action", range: [0.35, 0.7], bubbleText: "⚡ 预算够·放D进!" },
      { role: "lockkeeper", pose: "celebrate", range: [0.67, 1], bubbleText: "✓ 满闸顺畅运行!" },
    ],
    archetype: {
      kind: "continuous-batch",
      exitingId: "B",
      enteringId: "D",
      steadyId: "C",
      freedBlock: 10,
    },
  },

  // Step 4 (phase 3): #20 分块水车台 · Chunked Prefill
  {
    act: 5,
    phase: 3,
    durationSec: 7.6,
    spotlight: { chapters: [20], radiusMetres: 6.2 },
    beats: [
      {
        kind: "conflict",
        range: [0, 0.36],
        chip: "巨筏卡轮",
        story: "8K 超长提示词巨筏整船挤进水轮，把正在蹦字的老用户 C 卡了整整 80 毫秒！",
        kpi: { label: "长输入阻塞", value: "吐字间隔 19ms 飙至 80ms!", tone: "danger" },
        cameraTargets: [
          { kind: "court", chapter: 20 },
          { kind: "actor", actorId: "barge-L" },
          { kind: "actor", actorId: "skiff-C" },
        ],
      },
      {
        kind: "trigger",
        range: [0.36, 0.68],
        chip: "按步切片",
        story: "操作员拉下分块水闸，把 8K 巨筏切成 256 词薄木片，每步只混一片过轮！",
        kpi: { label: "分块预填充", value: "单步限额 256 词薄片", tone: "action" },
        cameraTargets: [
          { kind: "court", chapter: 20 },
          { kind: "artisan", role: "operator" },
        ],
        hitStopAt: 0.36,
      },
      {
        kind: "resolve",
        range: [0.68, 1],
        chip: "长短混跑",
        story: "水轮恢复轻快转速！老用户丝滑蹦字不卡顿，长请求也分几步稳稳算完首词！",
        kpi: { label: "老用户间隔", value: "80ms → 19ms 恢复丝滑", tone: "success" },
        cameraTargets: [
          { kind: "court", chapter: 20 },
          { kind: "actor", actorId: "comb-meter" },
        ],
      },
    ],
    badges: [
      {
        id: "p3-jam-alert",
        anchor: { kind: "actor", actorId: "barge-L", offsetY: 0.42 },
        text: "✕ 8K 巨筏独占水轮!",
        tone: "danger",
        visibleRange: [0.05, 0.35],
        priority: 3,
      },
      {
        id: "p3-c-spike",
        anchor: { kind: "actor", actorId: "comb-meter", offsetY: 0.35 },
        text: "⚠️ 老用户卡顿 +61ms!",
        tone: "danger",
        visibleRange: [0.12, 0.35],
        priority: 2,
      },
      {
        id: "p3-slice-cut",
        anchor: { kind: "actor", actorId: "barge-L", offsetY: 0.42 },
        text: "⚡ 切成 256 词薄片混排",
        tone: "action",
        visibleRange: [0.36, 0.68],
        priority: 3,
      },
      {
        id: "p3-smooth-ok",
        anchor: { kind: "actor", actorId: "skiff-C", offsetY: 0.42 },
        text: "✓ 19ms 丝滑蹦字不卡顿",
        tone: "success",
        visibleRange: [0.68, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "operator", pose: "alarm", range: [0, 0.36], bubbleText: "! 8K巨筏卡死水轮" },
      { role: "operator", pose: "action", range: [0.36, 0.68], bubbleText: "⚡ 每步只切256词!" },
      { role: "operator", pose: "celebrate", range: [0.68, 1], bubbleText: "✓ 长短混跑真丝滑" },
    ],
    archetype: {
      kind: "chunked-prefill",
      longTokens: 8192,
      chunkSize: 256,
      baselineItlMs: 19,
      spikeItlMs: 80,
    },
  },
] as const;
