import type { DeployPlanReport } from "../../modelspec/deployCalculator";
import { isNativeFloat } from "../../modelspec/precisions";
import { isV034OrMain } from "../../rules/types";

import { priceLayers } from "./layerPricing";
export type Stack = Pick<
  DeployPlanReport,
  | "quantPrecisionMap"
  | "spec"
  | "inputSummary"
  | "card"
  | "weightAnatomy"
  | "placement"
  | "graphCapture"
  | "version"
>;

export interface Execution {
  /** Omit kernel proxies only for ablation, never to claim higher coverage. */
  useProxies?: boolean;
  /** Admit new jobs one submitted batch behind client feedback. */
  prequeue?: boolean;
  /** Shape sensitivity for MRv2 without timing data for graph launch overhead. */
  graphPadding?: boolean;
  /** Default true. False admits a prompt as soon as the first chunk fits. */
  reserveFullInput?: boolean;
  /** Qwen3.5 MoE sequence parallelism, as in the #22911 comparison. */
  flashComm1?: boolean;
  /** Separate sensitivity cases for the unmeasured fused dispatch/FFN/combine. */
  fusedMc2?: "serial" | "overlap";
}

const reflectApply = Reflect.apply;
const reflectOwnKeys = Reflect.ownKeys;
const getOwnPropDesc = Object.getOwnPropertyDescriptor;
const objectIs = Object.is;
const objectFreeze = Object.freeze;
const objectCreate = Object.create;
const arrayIsArray = Array.isArray;

const executionKeys = objectFreeze([
  "useProxies",
  "prequeue",
  "graphPadding",
  "reserveFullInput",
  "flashComm1",
  "fusedMc2",
] as const);
const executionKeySet = new Set<string>(executionKeys);
const executionSnapshots = new WeakSet<object>();
const emptyExecution: Execution = objectFreeze({});
executionSnapshots.add(emptyExecution);

type ExecKey = (typeof executionKeys)[number];
type ScannedExecProp =
  | { key: ExecKey; kind: "data"; value: unknown }
  | { key: ExecKey; kind: "accessor"; get: (() => unknown) | undefined };

function trySnapshotExecution(raw?: Execution): Execution | null {
  if (raw === undefined) return emptyExecution;
  if (typeof raw !== "object" || raw === null || arrayIsArray(raw)) return null;
  if (executionSnapshots.has(raw)) return raw;
  const ownKeys = reflectOwnKeys(raw);
  const props: ScannedExecProp[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < ownKeys.length; i++) {
    const k = ownKeys[i];
    if (typeof k !== "string" || !executionKeySet.has(k)) return null;
    const desc = getOwnPropDesc(raw, k);
    if (!desc || !desc.enumerable) return null;
    seen.add(k);
    const key = k as ExecKey;
    props.push(
      "value" in desc ? { key, kind: "data", value: desc.value } : { key, kind: "accessor", get: desc.get },
    );
  }
  const omitted: string[] = [];
  for (let i = 0; i < executionKeys.length; i++) {
    const k = executionKeys[i]!;
    if (!seen.has(k)) {
      if (k in raw) return null;
      omitted.push(k);
    }
  }
  const values: Record<string, unknown> = objectCreate(null);
  for (const p of props) {
    values[p.key] = p.kind === "data" ? p.value : p.get ? reflectApply(p.get, raw, []) : undefined;
  }
  if (reflectOwnKeys(raw).length !== props.length) return null;
  for (const p of props) {
    const d = getOwnPropDesc(raw, p.key);
    if (!d || !d.enumerable) return null;
    if (p.kind === "data") {
      if (!("value" in d) || !objectIs(d.value, p.value)) return null;
    } else if (!("get" in d) || !objectIs(d.get, p.get)) {
      return null;
    }
  }
  for (const k of omitted) {
    if (k in raw) return null;
  }
  const { useProxies, prequeue, graphPadding, reserveFullInput, flashComm1, fusedMc2 } = values;
  if (
    (useProxies !== undefined && typeof useProxies !== "boolean") ||
    (prequeue !== undefined && typeof prequeue !== "boolean") ||
    (graphPadding !== undefined && typeof graphPadding !== "boolean") ||
    (reserveFullInput !== undefined && typeof reserveFullInput !== "boolean") ||
    (flashComm1 !== undefined && typeof flashComm1 !== "boolean") ||
    (fusedMc2 !== undefined && fusedMc2 !== "serial" && fusedMc2 !== "overlap")
  ) {
    return null;
  }
  const snap: Execution = objectFreeze({
    ...(useProxies !== undefined ? { useProxies } : {}),
    ...(prequeue !== undefined ? { prequeue } : {}),
    ...(graphPadding !== undefined ? { graphPadding } : {}),
    ...(reserveFullInput !== undefined ? { reserveFullInput } : {}),
    ...(flashComm1 !== undefined ? { flashComm1 } : {}),
    ...(fusedMc2 !== undefined ? { fusedMc2 } : {}),
  });
  executionSnapshots.add(snap);
  return snap;
}

export function snapshotExecution(raw?: Execution): Execution {
  const snap = trySnapshotExecution(raw);
  if (!snap) throw Error("未知执行路径");
  return snap;
}

export function isDefaultExecution(raw?: Execution): boolean {
  const exec = trySnapshotExecution(raw);
  if (!exec) return false;
  return (
    (exec.useProxies ?? true) === true &&
    !exec.prequeue &&
    !exec.graphPadding &&
    (exec.reserveFullInput ?? true) === true &&
    !exec.flashComm1 &&
    exec.fusedMc2 === undefined
  );
}

export function sameExecution(a?: Execution, b?: Execution): boolean {
  const sa = snapshotExecution(a);
  const sb = snapshotExecution(b);
  return (
    (sa.useProxies ?? true) === (sb.useProxies ?? true) &&
    Boolean(sa.prequeue) === Boolean(sb.prequeue) &&
    Boolean(sa.graphPadding) === Boolean(sb.graphPadding) &&
    (sa.reserveFullInput ?? true) === (sb.reserveFullInput ?? true) &&
    Boolean(sa.flashComm1) === Boolean(sb.flashComm1) &&
    sa.fusedMc2 === sb.fusedMc2
  );
}

export function describeExecution(raw: Execution) {
  const mode = snapshotExecution(raw);
  return [
    ...(mode.reserveFullInput === false ? ["仅检查当前分块"] : []),
    ...(mode.graphPadding ? ["按录图补齐"] : []),
    mode.prequeue ? "提前提交一批" : "同步反馈",
    ...(mode.flashComm1 ? ["FlashComm1"] : []),
    ...(mode.fusedMc2 ? [mode.fusedMc2 === "serial" ? "融合 MC2 分项相加" : "融合 MC2 完全重叠"] : []),
    ...(mode.useProxies === false ? ["禁用相近算子"] : []),
  ].join(" · ");
}

export function unsupportedExecution(
  { spec, inputSummary: x, version, graphCapture }: Stack,
  raw: Execution,
) {
  const mode = trySnapshotExecution(raw);
  if (!mode) return "未知执行路径";
  if (
    mode.graphPadding &&
    (!isV034OrMain(version) ||
      !x.useV2ModelRunner ||
      x.numSpecTokens ||
      graphCapture.error ||
      !graphCapture.sharedTokenLimit)
  )
    return "按录图补齐需要 v0.34.0 或 main 的 MRv2、有明确录图档位且未启用投机解码";
  if (!(mode.flashComm1 || mode.fusedMc2)) return;
  if (
    !x.enableEp ||
    x.tpSize < 2 ||
    spec.modelType !== "qwen3_5_moe_text" ||
    spec.layers.some((l) => l.mlp.kind !== "moe")
  )
    return "此执行路径仅对照 Qwen3.5 MoE、TP > 1 且启用 EP";
  if (x.enableSharedExpertDp) return "该对照要求共享专家权重按 TP 分片";
  if (mode.fusedMc2 && x.weightPrecision !== "w4a8") return "融合 MC2 仅对照当前有公开配置的 W4A8 路径";
}

export type ClockBlockerCategory =
  | "hardware"
  | "topology"
  | "parallelism"
  | "speculation"
  | "precision"
  | "architecture"
  | "quant_map"
  | "shared_expert_dp";

export type ClockMissingMechanismId =
  | "engram_offload"
  | "ple_ngram"
  | "v4_compressed_kv"
  | "v41_ced_shared_kv"
  | "lowrank_hyper_connection"
  | "v4_stream_mixer"
  | "ihc_stream_mixer"
  | "compressed_sparse_index"
  | "qsa_compressed_index"
  | "msa_block_sparse"
  | "cross_layer_attn_residual"
  | "looped_execution_schedule";

export interface ClockMissingMechanism {
  id: ClockMissingMechanismId;
  label: string;
  detail: string;
}

export type ClockQuickFixKind =
  | "switch_a3"
  | "single_node_w4a8"
  | "disable_speculation"
  | "switch_precision_w8a8"
  | "switch_precision_bf16"
  | "disable_shared_expert_dp"
  | "clear_pp_cp";

export interface ClockQuickFix {
  kind: ClockQuickFixKind;
  label: string;
  description: string;
}

export interface ClockRulerRecommendation {
  id: string;
  name: string;
  reason: string;
}

export interface ClockSupportDiagnosis {
  /** Exact legacy message returned by `unsupportedClock(stack)`. */
  summary: string;
  category: ClockBlockerCategory;
  /** Model-specific explanation pinpointing the actual blocking mechanism or setting. */
  headline: string;
  missingMechanisms: readonly ClockMissingMechanism[];
  coveredBackbone: readonly string[];
  quickFixes: readonly ClockQuickFix[];
  rulerModels: readonly ClockRulerRecommendation[];
}

function collectMissingMechanisms(spec: Stack["spec"]): ClockMissingMechanism[] {
  const missing: ClockMissingMechanism[] = [];
  if (spec.engram?.enabled) {
    const layers = spec.engram.layerIds?.map((id) => `L${id}`).join("、");
    if (spec.engram.kind === "ple") {
      missing.push({
        id: "ple_ngram",
        label: "逐层 N-gram 条件嵌入（PLE）",
        detail: `${layers ? `${layers} 层` : "嵌入层"}按 token 查表 N-gram 素数哈希大表，并含 ple.key_proj / value_proj 线性投影与短卷积，暂缺搬运与算子耗时曲线。`,
      });
    } else {
      missing.push({
        id: "engram_offload",
        label: "条件记忆嵌入搬运（Engram）",
        detail: `${layers ? `${layers} 层` : "指定层"}含超大条件记忆表（默认 Host DRAM 卸载），前向涉及 H2D 搬运、ETP/EDP 通信与 engram.wkv 门控融合，暂未建入算子账本。`,
      });
    }
  }
  const v4Layers = spec.layers.filter((l) => l.attention.v4);
  if (v4Layers.length) {
    const c4 = v4Layers.filter((l) => l.attention.v4?.ratio === 4).length;
    const c128 = v4Layers.filter((l) => l.attention.v4?.ratio === 128).length;
    missing.push({
      id: "v4_compressed_kv",
      label: "逐层压缩 KV 与分组输出（DeepSeek-V4）",
      detail: `含 ${c4} 层 CSA 4:1 与 ${c128} 层 HCA 128:1 压缩器（compressor.wkv/wgate）+ 滑窗双路注意力及分组 wo_a/wo_b，暂缺执行与块演化模型。`,
    });
    const streams = v4Layers.find((l) => (l.attention.v4?.streams ?? 1) > 1)?.attention.v4?.streams;
    if (streams && streams > 1) {
      missing.push({
        id: "v4_stream_mixer",
        label: `${streams} 流残差混合（Sinkhorn mHC）`,
        detail: `V4 架构的 ${streams} 路多流残差混合器尚未挂接进当前单步算子账本（GLM-5.3-Flash 的标准 mHC 已通过 HcPre/HcPost 代理覆盖）。`,
      });
    }
  }
  const v41Layers = spec.layers.filter((l) => l.attention.v41);
  if (v41Layers.length) {
    const kvSources = v41Layers.filter((l) => l.attention.isKvSource).length;
    const kvReusers = v41Layers.filter(
      (l) => !l.attention.isKvSource && l.attention.kvSourceLayer !== undefined,
    ).length;
    const localSwa = v41Layers.filter(
      (l) => !l.attention.isKvSource && l.attention.kvSourceLayer === undefined,
    ).length;
    const idxSources = v41Layers.filter((l) => l.attention.v41?.indexLayer === l.index).length;
    const parts = [
      `${kvSources} 层为 KV 源层（产出长历史压缩 KV，其中 ${idxSources} 层独立索引）`,
      ...(kvReusers > 0 ? [`${kvReusers} 层跨层复用`] : []),
      ...(localSwa > 0 ? [`${localSwa} 层为纯本地滑窗`] : []),
    ];
    missing.push({
      id: "v41_ced_shared_kv",
      label: "跨层共享压缩 KV（CED / YOCO）",
      detail: `全模型 ${parts.join("、")}，并带分组 wo_a/wo_b，暂未建入算子账本。`,
    });
    const streams = v41Layers.find((l) => (l.attention.v41?.streams ?? 1) > 1)?.attention.v41?.streams;
    if (streams && streams > 1) {
      missing.push({
        id: "v4_stream_mixer",
        label: `${streams} 流残差混合（Sinkhorn mHC）`,
        detail: `V4.1 架构的 ${streams} 路多流残差混合器尚未挂接进当前单步算子账本（GLM-5.3-Flash 已通过 HcPre/HcPost 代理覆盖）。`,
      });
    }
  }
  const hc = spec.layers.find((l) => l.hyperConnection)?.hyperConnection;
  if (hc) {
    missing.push({
      id: "lowrank_hyper_connection",
      label: "低秩门控多流超连接（Hyper-Connection）",
      detail: `每层 attn/ffn 均含 ${hc.streams} 流、低秩 rank=${hc.rank} 的 mH×(2r+m) 门控残差投影与流混合，暂缺实测/标定曲线。`,
    });
  }
  const qsa = spec.layers.find((l) => l.attention.qsa)?.attention.qsa;
  if (qsa) {
    missing.push({
      id: "qsa_compressed_index",
      label: "压缩稀疏注意力索引（QSA）",
      detail: `含 ${qsa.ratio}:1 压缩索引器与 Top-${qsa.budget} 稀疏筛选，暂缺索引打分与稀疏读取成本模型。`,
    });
  }
  const msa = spec.layers.find((l) => l.attention.msa)?.attention.msa;
  if (msa) {
    missing.push({
      id: "msa_block_sparse",
      label: "块级稀疏注意力索引（MSA）",
      detail: `含块大小 ${msa.block}、Top-${msa.topK} 块的块级稀疏索引与检索，暂缺 A3 执行耗时曲线。`,
    });
  }
  const attnRes = spec.layers.find((l) => l.attentionResidual)?.attentionResidual;
  if (attnRes) {
    missing.push({
      id: "cross_layer_attn_residual",
      label: "跨层注意力残差（Attention Residual）",
      detail: `每 ${attnRes.blockSize} 层执行跨层注意力残差聚合，暂缺对应访存与计算耗时模型。`,
    });
  }
  const ihcStreams = spec.layers.find((l) => l.ihcStreams)?.ihcStreams;
  if (ihcStreams) {
    missing.push({
      id: "ihc_stream_mixer",
      label: `${ihcStreams} 流残差超连接（IHC）`,
      detail: `每层 attn/ffn 含 ${ihcStreams} 路 IHC 残差混合投影及输出归并头，暂缺对应 A3 算子耗时曲线。`,
    });
  }
  const compIdx = spec.layers.find((l) => l.attention.compressedIndexer)?.attention.compressedIndexer;
  if (compIdx) {
    missing.push({
      id: "compressed_sparse_index",
      label: `压缩稀疏索引器（${compIdx.ratio}:1）`,
      detail: `含 ${compIdx.heads} 头、${compIdx.ratio}:1 池化压缩索引器（Top-${compIdx.topK}），暂缺 A3 算子耗时曲线。`,
    });
  }
  if (spec.executionSchedule && spec.executionSchedule.cycles > 1) {
    const es = spec.executionSchedule;
    missing.push({
      id: "looped_execution_schedule",
      label: `循环层执行调度（${es.totalSteps} 步）`,
      detail: `物理 ${spec.numLayers} 层按 ${es.prelude}+${es.loopLayers}×${es.cycles}+${es.coda}=${es.totalSteps} 步循环执行${es.swaWindow ? `（含 loop_swa_window=${es.swaWindow}）` : ""}，当前逐层时间轴按物理层展开，暂缺循环回跳与滑窗复用耗时模型。`,
    });
  }
  return missing;
}

function collectCoveredBackbone(stack: Stack): string[] {
  const { spec, inputSummary: x, placement } = stack;
  const items: string[] = [];
  const linearLayers = spec.layers.filter((l) => l.attention.kind === "linear_kda");
  if (linearLayers.length) {
    const variant = linearLayers[0]?.attention.linearVariant === "gdn" ? "GDN" : "KDA";
    items.push(`${linearLayers.length} 层 ${variant} 线性注意力与短卷积（Recurrent/Chunk + Conv1d）`);
  }
  const fullGqa = spec.layers.filter((l) => l.attention.kind === "gqa").length;
  const fullMla = spec.layers.filter((l) => l.attention.kind === "mla" || l.attention.kind === "dsa").length;
  if (fullGqa) items.push(`${fullGqa} 层 GQA 注意力与 QKV/O 投影`);
  else if (fullMla && !spec.layers.some((l) => l.attention.v4 || l.attention.v41))
    items.push(`${fullMla} 层 MLA/DSA 潜向量投影与稀疏注意力`);
  const precisionCovered =
    ["bf16", "w8a8", "w8a8_dynamic", "w4a8"].includes(x.weightPrecision) &&
    x.activationDtype !== "float16" &&
    !isNativeFloat(x.kvCacheDtype);
  const precisionTag = precisionCovered ? `（${x.weightPrecision.toUpperCase()}）` : "";
  const moeLayer = spec.layers.find((l) => l.mlp.kind === "moe");
  if (moeLayer && moeLayer.mlp.kind === "moe") {
    items.push(`MoE ${moeLayer.mlp.numExperts} 选 ${moeLayer.mlp.topK} 路由与 GroupedMatmul${precisionTag}`);
  } else {
    items.push(`稠密 SwiGLU FFN 与 RMSNorm${precisionTag}`);
  }
  const world = x.tpSize * x.dpSize;
  const commCovered =
    placement.nodes === 1 &&
    x.ppSize === 1 &&
    x.pcpSize === 1 &&
    x.dcpSize === 1 &&
    !(x.enableSharedExpertDp && x.dpSize > 1) &&
    [1, 2, 4, 8, 16].includes(x.tpSize) &&
    [1, 2, 4, 8, 16].includes(world);
  if (commCovered && world > 1) {
    items.push(
      x.enableEp
        ? `单机 ${world} Die HCCL 集合通信（AllReduce / MC2 / AllToAll）`
        : `单机 TP=${x.tpSize} HCCL AllReduce`,
    );
  }
  return items;
}

function recommendRulers(spec: Stack["spec"]): ClockRulerRecommendation[] {
  const isMoe = spec.layers.some((l) => l.mlp.kind === "moe");
  if (!isMoe) {
    return [
      { id: "qwen3-8b", name: "Qwen3-8B", reason: "教学标尺稠密 GQA · 单卡秒出全套算子账本" },
      { id: "qwen3-32b", name: "Qwen3-32B", reason: "主流 32B 稠密 GQA · 含单 Rank 实测轨迹" },
      { id: "qwen3-0.6b", name: "Qwen3-0.6B", reason: "轻量稠密 GQA · 单卡 OOM 临界与 310P 基线" },
    ];
  }
  const hasMlaOrV4 = spec.layers.some(
    (l) => l.attention.kind === "mla" || l.attention.kind === "dsa" || l.attention.v4 || l.attention.v41,
  );
  if (hasMlaOrV4) {
    return [
      {
        id: "glm-5-3-flash",
        name: "GLM-5.3-Flash",
        reason: "KDA + MLA + DSA + 4 路 mHC · 含 HcPre/HcPost 代理与 A3 实测对照",
      },
      {
        id: "qwen3.5-397b-a17b",
        name: "Qwen3.5-397B-A17B",
        reason: "工作台默认标尺 · GDN + GQA + 512E MoE · 含 #22911 A3 实测对照",
      },
      {
        id: "deepseek-v3.2",
        name: "DeepSeek-V3.2",
        reason: "671B MLA + DSA 稀疏索引 · 单机 W8A8 TP16 可直接回放",
      },
    ];
  }
  return [
    {
      id: "qwen3.5-397b-a17b",
      name: "Qwen3.5-397B-A17B",
      reason: "工作台默认标尺 · GDN + GQA + 512E MoE · 含 #22911 A3 实测对照",
    },
    {
      id: "glm-5-3-flash",
      name: "GLM-5.3-Flash",
      reason: "KDA + MLA + DSA + 4 路 mHC · 含 A3 实测对照",
    },
    {
      id: "qwen3-30b-a3b",
      name: "Qwen3-30B-A3B",
      reason: "教学标尺 MoE · 单机轻量快速体验算子流水线",
    },
  ];
}

export function diagnoseClockSupport(stack: Stack): ClockSupportDiagnosis | null {
  const { spec, card, inputSummary: x, weightAnatomy, placement, quantPrecisionMap } = stack;
  const coveredBackbone = collectCoveredBackbone(stack);
  const rulerModels = recommendRulers(spec);
  const archMissing = collectMissingMechanisms(spec);

  if (card.id !== "a3-die64g") {
    return {
      summary: "算子库对应 Atlas A3 单 Die 64 GiB",
      category: "hardware",
      headline: `当前硬件为 ${card.shortName}，算子微基准库仅标定 Atlas A3 单 Die 64 GiB`,
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes:
        archMissing.length === 0
          ? [
              {
                kind: "switch_a3",
                label: "切换至 Atlas A3 试算",
                description: "将目标硬件改为 Atlas A3（64 GiB/Die）即可启用算子回放。",
              },
            ]
          : [],
      rulerModels,
    };
  }
  if (placement.nodes !== 1 || x.tpSize * x.dpSize > 16) {
    const world = x.tpSize * x.dpSize * x.ppSize * x.pcpSize;
    const totalWeightGiB = (weightAnatomy.totalPointBytes * world) / 2 ** 30;
    const scaleToW4 = x.weightPrecision === "bf16" ? 0.25 : x.weightPrecision === "w4a8" ? 1 : 0.5;
    const estPerDieW4GiB = (totalWeightGiB * scaleToW4) / 16;
    const canFitSingleNodeW4 =
      archMissing.length === 0 && x.weightPrecision !== "w4a8" && estPerDieW4GiB <= 46;
    return {
      summary: "缺少同拓扑的跨机通信曲线",
      category: "topology",
      headline: `当前单副本占用 ${placement.nodes} 台节点（${world} Die），A3 算子回放仅支持单台 16 Die 内拓扑`,
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes: canFitSingleNodeW4
        ? [
            {
              kind: "single_node_w4a8",
              label: "切为 W4A8 · 单机 16 Die",
              description: "改用 W4A8 并收缩为 TP=16、DP=1（1 台 A3）后即可单机回放。",
            },
          ]
        : [],
      rulerModels,
    };
  }
  if (x.ppSize !== 1 || x.pcpSize !== 1 || x.dcpSize !== 1) {
    const active = [
      ...(x.ppSize !== 1 ? [`PP=${x.ppSize}`] : []),
      ...(x.pcpSize !== 1 ? [`PCP=${x.pcpSize}`] : []),
      ...(x.dcpSize !== 1 ? [`DCP=${x.dcpSize}`] : []),
    ].join(" / ");
    return {
      summary: "未建模 PP、PCP 或 DCP 的调度",
      category: "parallelism",
      headline: `当前开启了 ${active}，算子回放暂仅覆盖 PP=1、PCP=1、DCP=1 的单机调度`,
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes:
        archMissing.length === 0
          ? [
              {
                kind: "clear_pp_cp",
                label: "重置为 PP=1 / PCP=1 / DCP=1",
                description: "清除流水线与上下文并行后即可在单机 A3 试算。",
              },
            ]
          : [],
      rulerModels,
    };
  }
  if (x.numSpecTokens || weightAnatomy.specDraftBytes) {
    return {
      summary: "缺少当前草稿模型的逐步接受长度",
      category: "speculation",
      headline: "当前启用了投机解码草稿，算子回放缺少各并发下的逐步接受率曲线",
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes:
        archMissing.length === 0
          ? [
              {
                kind: "disable_speculation",
                label: "关闭投机解码试算",
                description: "临时关闭草稿解码，先查看主干模型在 A3 上的基线算子回放。",
              },
            ]
          : [],
      rulerModels,
    };
  }
  if (weightAnatomy.mixedPrecisionDetail && !quantPrecisionMap) {
    return {
      summary: "缺少本次部署使用的模块精度映射",
      category: "quant_map",
      headline: "当前部署包含混合精度重算但缺少逐模块精度映射表",
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes: [],
      rulerModels,
    };
  }
  if (![1, 2, 4, 8, 16].includes(x.tpSize) || ![1, 2, 4, 8, 16].includes(x.tpSize * x.dpSize)) {
    return {
      summary: "缺少该通信组大小的实测曲线",
      category: "topology",
      headline: `当前通信组 TP=${x.tpSize}、TP×DP=${x.tpSize * x.dpSize} 非 2 的幂，缺少对应 HCCL 实测曲线`,
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes: [],
      rulerModels,
    };
  }
  if (
    !["bf16", "w8a8", "w8a8_dynamic", "w4a8"].includes(x.weightPrecision) ||
    x.activationDtype === "float16" ||
    isNativeFloat(x.kvCacheDtype)
  ) {
    const isMoe = spec.layers.some((l) => l.mlp.kind === "moe");
    return {
      summary: "算子库限 BF16 激活、BF16 或 INT8 KV，权重支持 BF16、W8A8 与 W4A8",
      category: "precision",
      headline:
        "当前权重/激活/KV 精度超出 A3 算子库覆盖范围（需 BF16 激活、BF16/INT8 KV 及 BF16/W8A8/W4A8 权重）",
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes:
        archMissing.length === 0
          ? [
              isMoe
                ? {
                    kind: "switch_precision_w8a8",
                    label: "切至 W8A8 + BF16 激活",
                    description: "恢复到 A3 算子库完整支持的 W8A8 动态量化路径。",
                  }
                : {
                    kind: "switch_precision_bf16",
                    label: "切至 BF16 权重与激活",
                    description: "恢复到 A3 算子库完整支持的 BF16 路径。",
                  },
            ]
          : [],
      rulerModels,
    };
  }
  if (
    spec.engram?.enabled ||
    spec.layers.some((l) => l.attention.v4 || l.attention.v41 || l.hyperConnection || l.ihcStreams)
  ) {
    const names = archMissing.map((m) => m.label).join("、");
    return {
      summary: "尚未覆盖条件嵌入搬运、压缩 KV 和多流残差",
      category: "architecture",
      headline: `当前模型包含「${names}」，相关子层尚未纳入 A3 算子耗时模型`,
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes: [],
      rulerModels,
    };
  }
  if (
    spec.layers.some(
      (l) => l.attention.qsa || l.attention.msa || l.attention.compressedIndexer || l.attentionResidual,
    ) ||
    (spec.executionSchedule && spec.executionSchedule.cycles > 1)
  ) {
    const names = archMissing.map((m) => m.label).join("、");
    return {
      summary: "缺少当前稀疏索引或跨层残差的执行成本",
      category: "architecture",
      headline: `当前模型包含「${names}」，暂缺对应 A3 算子执行成本曲线`,
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes: [],
      rulerModels,
    };
  }
  if (quantPrecisionMap) {
    try {
      priceLayers(stack);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "无法映射模块精度";
      return {
        summary: msg,
        category: "quant_map",
        headline: msg,
        missingMechanisms: archMissing,
        coveredBackbone,
        quickFixes: [],
        rulerModels,
      };
    }
  }
  if (x.enableSharedExpertDp && x.dpSize > 1) {
    return {
      summary: "尚未覆盖共享专家 DP 的跨组调度",
      category: "shared_expert_dp",
      headline: "当前开启了共享专家 DP（DP > 1），算子回放暂未覆盖该跨组调度路径",
      missingMechanisms: archMissing,
      coveredBackbone,
      quickFixes: [
        {
          kind: "disable_shared_expert_dp",
          label: "关闭共享专家 DP",
          description: "改为按 TP 切分共享专家权重即可继续回放。",
        },
      ],
      rulerModels,
    };
  }
  return null;
}

export function unsupportedClock(stack: Stack) {
  return diagnoseClockSupport(stack)?.summary;
}
