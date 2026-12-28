import { addresses } from "../../../sim/town/demonstration";
import type { StepStageScript } from "./types";

/**
 * 第五幕 · 西岸晶格中枢（#20 / #21）分支对照演出剧本（`prefix` 前缀共享 & `long` 长短混排）
 *
 * 与主线八幕零切镜主动画（`ACT_FLAGSHIPS`）配合：
 * 仅保留活跃的 `prefix` / `long` 两路分支演出；原先不可达的 `phase 0` / `phase 2` 已由 `ACT_FLAGSHIPS[5]` 承接。
 */
export const ACT5_BRANCH_SCRIPTS: Readonly<Record<"prefix" | "long", StepStageScript>> = {
  prefix: {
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

  long: {
    act: 5,
    phase: 3,
    durationSec: 7.6,
    spotlight: { chapters: [20], radiusMetres: 6.2 },
    beats: [
      {
        kind: "conflict",
        range: [0, 0.36],
        chip: "巨筏涌入",
        story: "8K 长提示词整船涌进水轮，若不限预算会整步拖死同批老用户解码；先看短请求基线仅 19 ms！",
        kpi: { label: "短请求基线", value: "19 ms 稳步吐字 (目标 25 ms)", tone: "neutral" },
        cameraTargets: [
          { kind: "court", chapter: 20 },
          { kind: "actor", actorId: "barge-L" },
          { kind: "actor", actorId: "skiff-C" },
        ],
      },
      {
        kind: "trigger",
        range: [0.36, 0.68],
        chip: "分片混排",
        story:
          "切为 256 词薄片与解码同批混跑：虽免于整船 8K 长时间卡死，本教学样本第 6 间隔仍抬升至 80 ms (+61 ms)！",
        kpi: { label: "混入 256 词片", value: "ITL 19 ms → 80 ms (+61 ms)", tone: "danger" },
        cameraTargets: [
          { kind: "court", chapter: 20 },
          { kind: "artisan", role: "operator" },
        ],
        hitStopAt: 0.36,
      },
      {
        kind: "resolve",
        range: [0.68, 1],
        chip: "预算权衡",
        story: "分块越小越能压低解码抖动，代价是长请求首词 TTFT 延后；彻底隔绝干扰还需第七幕 PD 分离！",
        kpi: { label: "长短混排权衡", value: "压抖动 vs 延 TTFT · 严苛上 PD", tone: "action" },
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
        text: "8K 长输入进闸 · 基线 19 ms",
        tone: "neutral",
        visibleRange: [0.05, 0.35],
        priority: 3,
      },
      {
        id: "p3-slice-cut",
        anchor: { kind: "actor", actorId: "barge-L", offsetY: 0.42 },
        text: "⚡ 切 256 词片混排 · 仍 +61 ms",
        tone: "danger",
        visibleRange: [0.36, 0.68],
        priority: 3,
      },
      {
        id: "p3-c-spike",
        anchor: { kind: "actor", actorId: "comb-meter", offsetY: 0.35 },
        text: "⚠️ 第 6 间隔 80 ms (超 25 ms 线)",
        tone: "danger",
        visibleRange: [0.36, 0.68],
        priority: 2,
      },
      {
        id: "p3-smooth-ok",
        anchor: { kind: "actor", actorId: "skiff-C", offsetY: 0.42 },
        text: "调小预算控抖动 · 严苛隔离看 PD",
        tone: "action",
        visibleRange: [0.68, 1],
        priority: 3,
      },
    ],
    artisans: [
      { role: "operator", pose: "alarm", range: [0, 0.36], bubbleText: "! 8K 长筏涌进水轮" },
      { role: "operator", pose: "action", range: [0.36, 0.68], bubbleText: "⚡ 256词混排仍跳80ms" },
      { role: "operator", pose: "celebrate", range: [0.68, 1], bubbleText: "权衡预算或进PD分离" },
    ],
    archetype: {
      kind: "chunked-prefill",
      longTokens: 8192,
      chunkSize: 256,
      baselineItlMs: 19,
      spikeItlMs: 80,
    },
  },
} as const;
