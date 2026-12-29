import type { ReactNode } from "react";
import type { FormulaRulerMode } from "../../content/wiki/toolFence";
import { fmtBytes, packedScaleBytes } from "../../sim/modelspec/analyze";
import { bottleneckStageLayers } from "../../sim/modelspec/deploy/decodeKvTraffic";
import {
  type AscendCalcCardId,
  type DeployPlanReport,
  GIB,
  getPerRankKvHeadLayout,
  KIB,
  MIB,
} from "../../sim/modelspec/deployCalculator";
import { executionCounts } from "../../sim/modelspec/executionSchedule";
import { globalKvLayout } from "../../sim/modelspec/pdPayload";
import { kvDtypeBytes } from "../../sim/modelspec/precisions";
import type { AttentionSpec, MlpSpec, ModelSpec } from "../../sim/modelspec/types";
import { selectMoeCommMethod } from "../../sim/rules/moeComm";
import {
  RULER_TP_OPTIONS,
  type RulerMaxModelLen,
  type RulerTpSize,
  type RulerWeightPrecision,
  type TargetMachineState,
} from "./targetMachineStore";

export function formatFormulaRulerTitle(rawTitle: string | undefined): string {
  const cleaned = (rawTitle ?? "").replace(/^随文活体算例标尺(?:\s*[·•\-—:：]\s*)?/, "").trim();
  return cleaned ? `动手代入算一算 · ${cleaned}` : "动手代入算一算";
}

function fmtGiB(bytes: number): string {
  return `${(bytes / GIB).toFixed(2)} GiB`;
}

function fmtKiB(bytes: number): string {
  return `${(bytes / KIB).toFixed(2)} KiB`;
}

function getPrimaryAttn(spec: ModelSpec): AttentionSpec {
  const full = spec.layers.find((l) => l.attention.kind !== "linear_kda");
  return (full ?? spec.layers[0])!.attention;
}

function findFirstMoe(
  spec: ModelSpec,
): { moe: Extract<MlpSpec, { kind: "moe" }>; layers: number; moeSteps: number } | null {
  let moe: Extract<MlpSpec, { kind: "moe" }> | null = null;
  let layers = 0;
  for (const l of spec.layers) {
    if (l.mlp.kind === "moe") {
      layers += 1;
      if (!moe) moe = l.mlp;
    }
  }
  if (!moe) return null;
  return { moe, layers, moeSteps: executionCounts(spec).moeSteps };
}

export function resolveKvSharedSavingLabel(spec: ModelSpec, dcpSize = 1): string {
  const hasDcp = dcpSize > 1;
  const hasSharedKv = spec.layers.some(
    (l) => l.attention.kvSharedFrom !== undefined || l.attention.isKvSource !== undefined,
  );
  const hasReusedIndexer = spec.layers.some((l) => l.attention.reusedIndexFrom !== undefined);
  const hasPartialIndexer =
    spec.layers.some((l) => l.attention.kind === "dsa") &&
    spec.layers.some((l) => l.attention.kind !== "dsa" && l.attention.kind !== "linear_kda");
  if (hasDcp && (hasSharedKv || hasReusedIndexer)) return "DCP 切分与共享复用";
  if (hasDcp) return "DCP 序列切分";
  if (hasSharedKv && hasReusedIndexer) return "共享 KV/索引复用";
  if (hasSharedKv) return "跨层 KV 复用";
  if (hasPartialIndexer && !hasReusedIndexer) return "部分层无索引器";
  return "共享索引复用";
}

export interface CedOrV4LatentSummary {
  readonly kind: "ced" | "v4";
  readonly sourceLayerCount: number;
  readonly equivalentMhaPerLayerBytes: number;
  readonly equivalentMhaWholeBytes: number;
  readonly currentWholeBytes: number;
  readonly compressionRatio: number;
}

export function resolveCedOrV4LatentSummary(plan: DeployPlanReport): CedOrV4LatentSummary | null {
  if (plan.wave4Arch.hasMla) return null;
  const { spec, card, inputSummary, fourQuestions } = plan;
  const attn = getPrimaryAttn(spec);
  const hasCed = spec.layers.some((l) => l.attention.isKvSource !== undefined);
  if (!hasCed && !attn.v41 && !attn.v4) return null;

  const fullLayers = spec.layers.filter((l) => l.attention.kind !== "linear_kda").length;
  const kvElemBytes = kvDtypeBytes(inputSummary.kvCacheDtype, false);
  const equivalentMhaPerLayerBytes = 2 * attn.numHeads * attn.headDim * kvElemBytes;
  const equivalentMhaWholeBytes = fullLayers * equivalentMhaPerLayerBytes;

  if (hasCed || attn.v41) {
    const usesA5 = card.family === "A5";
    const sources = spec.layers.filter((l) => l.attention.isKvSource === true);
    const sample = (sources[0] ?? spec.layers[0])!.attention;
    const kvWidth = sample.kvHeadDim ?? sample.kvLoraRank ?? sample.headDim;
    const mlaStateBytes = usesA5 ? Math.floor(kvWidth / 2) + Math.floor(kvWidth / 16) * 2 : kvWidth * 2;
    const idxDim = sample.indexHeadDim ?? 128;
    const idxStateBytes = usesA5 ? Math.floor(idxDim / 2) + Math.floor(idxDim / 32) : idxDim + 2;
    const logicalWholeBytes =
      sources.length > 0
        ? Math.round(
            sources.reduce(
              (acc, src) =>
                acc + (mlaStateBytes + idxStateBytes) / Math.max(1, src.attention.kvCompressRatio ?? 1),
              0,
            ),
          )
        : fourQuestions.q2Capacity.kvBytesPerTokenPerRank * Math.max(1, inputSummary.dcpSize);
    return {
      kind: "ced",
      sourceLayerCount: sources.length,
      equivalentMhaPerLayerBytes,
      equivalentMhaWholeBytes,
      currentWholeBytes: logicalWholeBytes,
      compressionRatio: logicalWholeBytes > 0 ? equivalentMhaWholeBytes / logicalWholeBytes : 1,
    };
  }

  const logicalV4Whole = globalKvLayout(plan, kvElemBytes).kvBytesPerTokenGlobal;
  const v4WholeBytes = Math.max(
    1,
    logicalV4Whole > 0
      ? logicalV4Whole
      : fourQuestions.q2Capacity.kvBytesPerTokenPerRank * Math.max(1, inputSummary.dcpSize),
  );
  return {
    kind: "v4",
    sourceLayerCount: fullLayers,
    equivalentMhaPerLayerBytes,
    equivalentMhaWholeBytes,
    currentWholeBytes: v4WholeBytes,
    compressionRatio: equivalentMhaWholeBytes / v4WholeBytes,
  };
}

function PillGroup<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (next: T) => void;
}) {
  return (
    <div className="fr-control-group">
      <span className="fr-control-label">{label}</span>
      <fieldset className="wt-segmented fr-seg-fieldset" aria-label={label}>
        {options.map((opt) => (
          <button
            key={String(opt.value)}
            type="button"
            className={`wt-seg-btn${value === opt.value ? " is-active" : ""}`}
            style={{ fontVariantNumeric: "tabular-nums" }}
            aria-pressed={value === opt.value}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </fieldset>
    </div>
  );
}

export interface FormulaPrimaryControlsProps {
  mode: FormulaRulerMode;
  activePresetId: string | null;
  state: TargetMachineState;
  onSelectPreset: (id: string) => void;
  onSelectTp: (tp: RulerTpSize) => void;
  onSelectMaxLen: (len: RulerMaxModelLen) => void;
  onSelectPrecision: (prec: RulerWeightPrecision) => void;
  onSelectCard: (cardId: AscendCalcCardId) => void;
  onSelectU: (u: number) => void;
}

const TP_PILLS = RULER_TP_OPTIONS.map((tp) => ({ value: tp, label: `TP=${tp}` }));
const EP_PILLS = RULER_TP_OPTIONS.map((tp) => ({ value: tp, label: `${tp}卡` }));
const LEN_PILLS: readonly { value: RulerMaxModelLen; label: string }[] = [
  { value: 4096, label: "4K" },
  { value: 32768, label: "32K" },
  { value: 131072, label: "128K" },
];
const U_PILLS: readonly { value: number; label: string }[] = [
  { value: 0.85, label: "0.85" },
  { value: 0.9, label: "0.90 推荐" },
  { value: 0.92, label: "0.92 默认" },
  { value: 0.95, label: "0.95" },
];
const CARD_PILLS: readonly { value: AscendCalcCardId; label: string }[] = [
  { value: "a2-32g", label: "A2 32G" },
  { value: "a2-64g", label: "A2 64G" },
  { value: "a3-die64g", label: "A3 64G" },
  { value: "950dt-128g", label: "950DT 144G" },
  { value: "950pr-128g", label: "950PR 128G" },
];

export function FormulaPrimaryControls({
  mode,
  activePresetId,
  state,
  onSelectPreset,
  onSelectTp,
  onSelectMaxLen,
  onSelectPrecision,
  onSelectCard,
  onSelectU,
}: FormulaPrimaryControlsProps) {
  return (
    <div className="fr-primary-bar" data-testid="formula-ruler-primary-controls">
      {mode === "kv-token-bytes" && (
        <>
          <PillGroup
            label="模型"
            value={activePresetId}
            options={[
              { value: "qwen3-8b", label: "Qwen3-8B" },
              { value: "qwen3-30b-a3b", label: "Qwen3-30B-A3B" },
              { value: "deepseek-v3-mla", label: "DeepSeek-V3" },
            ]}
            onChange={onSelectPreset}
          />
          <PillGroup label="上下文" value={state.maxModelLen} options={LEN_PILLS} onChange={onSelectMaxLen} />
          <PillGroup label="并行" value={state.tpSize} options={TP_PILLS} onChange={onSelectTp} />
        </>
      )}

      {mode === "gqa-ratio" && (
        <>
          <PillGroup
            label="对比模型"
            value={activePresetId}
            options={[
              { value: "qwen3-8b", label: "Qwen3-8B (32Q:8KV)" },
              { value: "qwen3-30b-a3b", label: "Qwen3-30B-A3B (32Q:4KV)" },
            ]}
            onChange={onSelectPreset}
          />
          <PillGroup
            label="张量并行（试拉到超 KV 头数）"
            value={state.tpSize}
            options={TP_PILLS}
            onChange={onSelectTp}
          />
        </>
      )}

      {mode === "mla-compression" && (
        <>
          <PillGroup
            label="切换对照"
            value={activePresetId}
            options={[
              { value: "qwen3-8b", label: "Qwen3-8B (GQA)" },
              { value: "deepseek-v3-mla", label: "DeepSeek-V3 (MLA)" },
            ]}
            onChange={onSelectPreset}
          />
          <PillGroup
            label="张量并行（观察切头 vs 复制）"
            value={state.tpSize}
            options={TP_PILLS}
            onChange={onSelectTp}
          />
        </>
      )}

      {mode === "tp-shard-comm" && (
        <>
          <PillGroup label="张量并行" value={state.tpSize} options={TP_PILLS} onChange={onSelectTp} />
          <PillGroup
            label="权重精度"
            value={state.weightPrecision}
            options={[
              { value: "bf16", label: "BF16" },
              { value: "w8a8", label: "W8A8" },
            ]}
            onChange={onSelectPrecision}
          />
          <PillGroup
            label="模型"
            value={activePresetId}
            options={[
              { value: "qwen3-8b", label: "Qwen3-8B" },
              { value: "qwen3-30b-a3b", label: "Qwen3-30B-A3B" },
            ]}
            onChange={onSelectPreset}
          />
        </>
      )}

      {mode === "moe-ep-dispatch" && (
        <>
          <PillGroup label="卡数 / EP" value={state.tpSize} options={EP_PILLS} onChange={onSelectTp} />
          <PillGroup
            label="MoE 模型"
            value={activePresetId}
            options={[
              { value: "qwen3-30b-a3b", label: "Qwen3-30B-A3B" },
              { value: "deepseek-v3-mla", label: "DeepSeek-V3" },
            ]}
            onChange={onSelectPreset}
          />
          <PillGroup
            label="昇腾卡型"
            value={state.cardId}
            options={[
              { value: "a2-64g", label: "A2" },
              { value: "a3-die64g", label: "A3" },
              { value: "950dt-128g", label: "950DT" },
              { value: "950pr-128g", label: "950PR" },
            ]}
            onChange={onSelectCard}
          />
        </>
      )}

      {mode === "cold-start-budget" && (
        <>
          <PillGroup label="昇腾卡型" value={state.cardId} options={CARD_PILLS} onChange={onSelectCard} />
          <PillGroup
            label="显存比例 u"
            value={state.gpuMemoryUtilization}
            options={U_PILLS}
            onChange={onSelectU}
          />
          <PillGroup label="TP" value={state.tpSize} options={TP_PILLS} onChange={onSelectTp} />
        </>
      )}
    </div>
  );
}

function Tok({ tone = "kv", children }: { tone?: "kv" | "weight" | "comm" | "accent"; children: ReactNode }) {
  return (
    <span className={`fr-tok is-${tone}`} style={{ fontVariantNumeric: "tabular-nums" }}>
      {children}
    </span>
  );
}

export function FormulaEquationStrip({ mode, plan }: { mode: FormulaRulerMode; plan: DeployPlanReport }) {
  const { spec, inputSummary, fourQuestions, wave4Arch, stages, roofline } = plan;
  const q2 = fourQuestions.q2Capacity;
  const attn = getPrimaryAttn(spec);
  const tp = inputSummary.tpSize;
  const kvElemBytes = kvDtypeBytes(inputSummary.kvCacheDtype, plan.wave4Arch.hasMla);
  const layers = inputSummary.localLayersPerRank;
  const stageExec = executionCounts(spec, bottleneckStageLayers(plan));
  const stepCount = stageExec.steps;
  const isLooped = stepCount > layers;

  let equation: ReactNode;
  let takeaway: string;

  if (mode === "kv-token-bytes") {
    const localFullAttnLayers = wave4Arch.kda
      ? wave4Arch.kda.localFullAttnLayerCount
      : attn.kind === "linear_kda"
        ? 0
        : layers;
    const localLinearLayers = wave4Arch.kda ? wave4Arch.kda.localLinearLayerCount : 0;
    const isPureLinear = localFullAttnLayers === 0;
    const isHybridLinear = localLinearLayers > 0 && localFullAttnLayers > 0;
    const csa2 = wave4Arch.csa2?.indexerBytesPerTokenPerLayer ?? 0;
    const perLayer = isPureLinear
      ? 0
      : wave4Arch.mla
        ? wave4Arch.mla.latentBytesPerTokenPerLayer + csa2
        : 2 * getPerRankKvHeadLayout(attn, tp).localKvDim * kvElemBytes + csa2;
    const extraSlotBytes = isPureLinear
      ? 0
      : Math.round(q2.kvBytesPerTokenPerRank - perLayer * localFullAttnLayers);
    const sharedSavingLabel = resolveKvSharedSavingLabel(spec, inputSummary.dcpSize);
    const extraSlotExpr =
      extraSlotBytes > 0
        ? ` + ${extraSlotBytes.toLocaleString("en-US")} B 共享/草拟槽`
        : extraSlotBytes < 0
          ? ` − ${Math.abs(extraSlotBytes).toLocaleString("en-US")} B ${sharedSavingLabel}`
          : "";
    const mlaScaleBytes = wave4Arch.mla ? packedScaleBytes(attn, kvElemBytes, inputSummary.kvCacheDtype) : 0;
    const mlaPerLayerExpr = wave4Arch.mla
      ? kvElemBytes < 2
        ? `d_c=${wave4Arch.mla.kvLoraRank}×${kvElemBytes}B + d_R=${wave4Arch.mla.qkRopeHeadDim}×2B${mlaScaleBytes > 0 ? ` + 缩放 ${mlaScaleBytes}B` : ""}`
        : `(${wave4Arch.mla.kvLoraRank}+${wave4Arch.mla.qkRopeHeadDim})×${kvElemBytes}B`
      : "";
    equation = isPureLinear ? (
      <>
        <span>纯线性 KDA 分页 KV = </span>
        <Tok tone="kv">0 B/tok</Tok>
        <span className="fr-op">｜</span>
        <span>{localLinearLayers || layers}线性层固定状态 = </span>
        <Tok tone="weight">{fmtBytes(q2.perSeqFixedLinearStateBytes)} / 并发</Tok>
      </>
    ) : wave4Arch.mla ? (
      <>
        <span>单层 1 token = </span>
        <Tok tone="kv">
          {mlaPerLayerExpr}
          {csa2 > 0 ? `+${csa2}B` : ""}
        </Tok>
        <span className="fr-op"> = </span>
        <strong className="fr-eq-result">{perLayer.toLocaleString("en-US")} B</strong>
        <span className="fr-op">
          {" "}
          × {isHybridLinear ? `${localFullAttnLayers}全注意层` : `${localFullAttnLayers}层`}
          {extraSlotExpr} ={" "}
        </span>
        <Tok tone="accent">{fmtKiB(q2.kvBytesPerTokenPerRank)}/tok</Tok>
        {isHybridLinear && (
          <>
            <span className="fr-op">｜</span>
            <span>{localLinearLayers}线性层固定状态 = </span>
            <Tok tone="comm">{fmtBytes(q2.perSeqFixedLinearStateBytes)}/并发</Tok>
          </>
        )}
        <span className="fr-op"> → </span>
        <Tok tone="weight">{(q2.kvBytesPerBlock / MIB).toFixed(3)} MiB/块</Tok>
      </>
    ) : (
      <>
        <span>单层 1 token = </span>
        <Tok tone="kv">
          2(K,V) × {inputSummary.localKvHeadsPerRank}头 × {attn.headDim}维 × {kvElemBytes}B
          {csa2 > 0 ? ` + ${csa2}B` : ""}
        </Tok>
        <span className="fr-op"> = </span>
        <strong className="fr-eq-result">{perLayer.toLocaleString("en-US")} B</strong>
        <span className="fr-op">
          {" "}
          × {isHybridLinear ? `${localFullAttnLayers}全注意层` : `${localFullAttnLayers}层`}
          {extraSlotExpr} ={" "}
        </span>
        <Tok tone="accent">{fmtKiB(q2.kvBytesPerTokenPerRank)}/tok</Tok>
        {isHybridLinear && (
          <>
            <span className="fr-op">｜</span>
            <span>{localLinearLayers}线性层固定状态 = </span>
            <Tok tone="comm">{fmtBytes(q2.perSeqFixedLinearStateBytes)}/并发</Tok>
          </>
        )}
        <span className="fr-op"> → </span>
        <Tok tone="weight">{(q2.kvBytesPerBlock / MIB).toFixed(3)} MiB/块</Tok>
      </>
    );
    const linearExhausted =
      q2.kvPoolPointBytes > 0 &&
      q2.totalFixedLinearStateBytes > 0 &&
      q2.kvBytesPerBlock > 0 &&
      q2.usableBlocksPoint === 0;
    takeaway = linearExhausted
      ? `总 KV 池 ${fmtGiB(q2.kvPoolPointBytes)} 已被 KDA 固定线性状态占满（剩余分页 0 块）；需调小并发上限或扩卡。`
      : q2.kvPoolPointBytes > 0
        ? `当前 ${plan.card.shortName}（TP=${tp}、u=${inputSummary.gpuMemoryUtilization.toFixed(2)}）剩余 KV 池 ${fmtGiB(q2.kvPoolPointBytes)}，每卡约可装 ${q2.totalKvTokenSlotsPoint.toLocaleString("en-US")} token（${Math.round(inputSummary.maxModelLen / 1024)}K 满长并发约 ${q2.maxConcurrencyPoint.toFixed(1)} 条）。`
        : `当前 ${plan.card.shortName}（TP=${tp}）权重与开销已占满预算，没有剩余 KV 池；试着调大 TP、切 W8A8 或换大显存卡。`;
  } else if (mode === "gqa-ratio") {
    const cedOrV4 = resolveCedOrV4LatentSummary(plan);
    const isSharedLatent = wave4Arch.hasMla || Boolean(cedOrV4);
    const nQ = attn.numHeads;
    const nKv = isSharedLatent ? 1 : attn.numKvHeads;
    const fullLayers = spec.layers.filter((l) => l.attention.kind !== "linear_kda").length;
    const ratio = wave4Arch.hasMla
      ? wave4Arch.mla!.compressionRatio
      : cedOrV4
        ? cedOrV4.compressionRatio
        : nKv > 0
          ? nQ / nKv
          : 1;
    const replicated = !isSharedLatent && fullLayers > 0 && tp > nKv;
    const replicas = replicated ? Math.ceil(tp / nKv) : 1;
    const qDivisible = nQ % tp === 0;
    const kvDivisible = replicated ? tp % nKv === 0 : nKv % tp === 0;
    const headsIndivisible = !isSharedLatent && fullLayers > 0 && (!qDivisible || !kvDivisible);
    equation =
      fullLayers === 0 ? (
        <>
          <span>纯线性 KDA = </span>
          <Tok tone="kv">0 层分页 KV</Tok>
          <span className="fr-op"> ｜ </span>
          <span>线性状态池 = </span>
          <Tok tone="weight">{fmtGiB(q2.totalFixedLinearStateBytes)}</Tok>
        </>
      ) : wave4Arch.hasMla && wave4Arch.mla ? (
        <>
          <span>MLA 字节压缩比 = </span>
          <Tok tone="weight">
            {wave4Arch.mla.equivalentMhaBytesPerTokenPerLayer.toLocaleString("en-US")} B
          </Tok>
          <span className="fr-op"> ÷ </span>
          <Tok tone="kv">{wave4Arch.mla.latentBytesPerTokenPerLayer.toLocaleString("en-US")} B</Tok>
          <span className="fr-op"> = </span>
          <strong className="fr-eq-result">{ratio.toFixed(1)}×</strong>
          <span className="fr-op"> ｜ </span>
          <span>TP={tp} 每卡缓存 = </span>
          <Tok tone={tp > 1 ? "comm" : "accent"}>
            {tp > 1 ? `潜向量整份复制（跨 ${tp} 卡）` : "潜向量整份复制（纯 TP 不切分）"}
          </Tok>
        </>
      ) : cedOrV4 ? (
        <>
          <span>{cedOrV4.kind === "ced" ? "CED 共享潜向量压缩比" : "压缩潜向量压缩比"} = </span>
          <Tok tone="weight">{fmtKiB(cedOrV4.equivalentMhaWholeBytes)}</Tok>
          <span className="fr-op"> ÷ </span>
          <Tok tone="kv">{fmtKiB(cedOrV4.currentWholeBytes)}</Tok>
          <span className="fr-op"> = </span>
          <strong className="fr-eq-result">{ratio.toFixed(1)}×</strong>
          <span className="fr-op"> ｜ </span>
          <span>TP={tp} 每卡缓存 = </span>
          <Tok tone={tp > 1 ? "comm" : "accent"}>
            {tp > 1 ? `潜向量整份复制（跨 ${tp} 卡）` : "潜向量整份复制（纯 TP 不切分）"}
          </Tok>
        </>
      ) : (
        <>
          <span>压缩比 = </span>
          <Tok tone="weight">{nQ} Q头</Tok>
          <span className="fr-op"> ÷ </span>
          <Tok tone="kv">{nKv} KV头</Tok>
          <span className="fr-op"> = </span>
          <strong className="fr-eq-result">{ratio.toFixed(1)}×</strong>
          <span className="fr-op"> ｜ </span>
          <span>TP={tp} 每卡 KV 头 = </span>
          <Tok tone={headsIndivisible || replicated ? "comm" : "accent"}>
            {headsIndivisible
              ? `整除阻塞（TP=${tp} 无法均衡切分）`
              : `${inputSummary.localKvHeadsPerRank} 头${replicated ? `（跨 ${replicas} 卡复制）` : "（均分）"}`}
          </Tok>
        </>
      );
    takeaway =
      fullLayers === 0
        ? `该模型全部为线性 KDA 注意力层，不按 token 增长分页 KV，改为按并发数固定预留线性状态。`
        : wave4Arch.hasMla && wave4Arch.mla
          ? `MLA 通过压缩潜向量把单层 KV 从同头宽 MHA 的 ${wave4Arch.mla.equivalentMhaBytesPerTokenPerLayer.toLocaleString("en-US")} B 降到 ${wave4Arch.mla.latentBytesPerTokenPerLayer.toLocaleString("en-US")} B（${ratio.toFixed(1)}×）；但共享潜向量不按 KV 头切分，纯 TP=${tp} 时每张卡均潜向量整份复制。`
          : cedOrV4
            ? `跨层共享压缩潜向量把全模长历史 KV 压至 ${fmtKiB(cedOrV4.currentWholeBytes)}/tok（较同头宽 MHA 压缩 ${ratio.toFixed(1)}×，物理块池折合 ${fmtKiB(q2.kvBytesPerTokenPerRank)}/tok）；单路潜向量不按 KV 头切分，纯 TP=${tp} 时跨卡整份复制。`
            : headsIndivisible
              ? `当前 TP=${tp} 不能整除头数（${nQ}Q : ${nKv}KV），无法直接启动，请调整 TP。`
              : replicated
                ? `TP=${tp} 已超过模型的 ${nKv} 个 KV 头，每张卡保底留 1 个完整 KV 头（每头被复制 ${replicas} 份），再加卡也不会减少单卡 KV 显存。`
                : `相比同头宽 MHA，当前把单 token KV 压缩了 ${ratio.toFixed(1)}×；在 TP ≤ ${nKv} 之前，KV 头都能均分到各卡。`;
  } else if (mode === "mla-compression") {
    const mla = wave4Arch.mla;
    const mlaScaleBytes = mla ? packedScaleBytes(attn, kvElemBytes, inputSummary.kvCacheDtype) : 0;
    equation = mla ? (
      <>
        <span>MLA 单层 = </span>
        <Tok tone="kv">
          {kvElemBytes < 2
            ? `d_c=${mla.kvLoraRank}×${kvElemBytes}B + d_R=${mla.qkRopeHeadDim}×2B${mlaScaleBytes > 0 ? ` + 缩放 ${mlaScaleBytes}B` : ""}`
            : `(d_c=${mla.kvLoraRank} + d_R=${mla.qkRopeHeadDim}) × 2B`}
        </Tok>
        <span className="fr-op"> = </span>
        <strong className="fr-eq-result">{mla.latentBytesPerTokenPerLayer.toLocaleString("en-US")} B</strong>
        <span className="fr-op">
          {" "}
          vs MHA {mla.equivalentMhaBytesPerTokenPerLayer.toLocaleString("en-US")} B →{" "}
        </span>
        <Tok tone="accent">压缩 {mla.compressionRatio.toFixed(2)}×</Tok>
      </>
    ) : (
      <>
        <span>
          当前 {spec.name} (TP={tp}) ={" "}
        </span>
        <Tok tone="kv">{fmtKiB(q2.kvBytesPerTokenPerRank)}/tok</Tok>
        <span className="fr-op"> ｜ </span>
        <span>DeepSeek-V3 MLA 单层 = </span>
        <Tok tone="accent">(512+64)×2B = 1,152 B</Tok>
      </>
    );
    takeaway = mla
      ? `MLA 把每层每 token 压缩到 ${mla.latentBytesPerTokenPerLayer.toLocaleString("en-US")} B（较 128 头 MHA 省 ${((1 - 1 / mla.compressionRatio) * 100).toFixed(1)}%）；但注意纯 TP=${tp} 时共享潜向量整份复制，不随 TP 变薄。`
      : `把 TP 从 1 切到 8 看看区别：GQA 会随 TP 把每卡 KV 头越切越薄，而 MLA 潜向量在纯 TP 下需整份复制。点上方「DeepSeek-V3 (MLA)」可直接实算。`;
  } else if (mode === "tp-shard-comm") {
    const arPerStep = tp > 1 ? 2 : 0;
    const arTotal = arPerStep * stepCount;
    const ringHops = tp > 1 ? 2 * (tp - 1) : 0;
    const totalRingHops = arTotal * ringHops;
    const ringFactor = tp > 1 ? (2 * (tp - 1)) / tp : 0;
    const decBytes = roofline.decodeBatchSize * spec.hidden * 2;
    const decOutBytes = Math.round(decBytes * ringFactor);
    const stepUnit = isLooped ? "步" : "层";
    const stepSpanLabel = isLooped ? `${stepCount} 步（${layers} 物理层循环）` : `${layers} 层`;
    equation = (
      <>
        <span>单卡权重 = </span>
        <Tok tone="weight">{fmtGiB(stages[2].pointEstimateBytes)}</Tok>
        <span className="fr-op"> (TP={tp}) ｜ </span>
        <span>逻辑同步 = </span>
        <Tok tone="comm">
          {arPerStep} 次/{stepUnit} × {stepSpanLabel} = {arTotal} 次/步{tp > 1 ? "（TP≥2 恒定）" : ""}
        </Tok>
        {tp > 1 && (
          <>
            <span className="fr-op"> · </span>
            <Tok tone="accent">
              Ring {ringHops} 跳/次（单卡实发 {fmtBytes(decOutBytes)} · {ringFactor.toFixed(2)}×）
            </Tok>
          </>
        )}
      </>
    );
    takeaway =
      tp === 1
        ? `单卡（TP=1）零跨卡通信，但全部 ${fmtGiB(stages[2].pointEstimateBytes)} 权重压在 1 张卡上；点上方「TP=2 / 4 / 8」立刻看到权重按卡摊薄、同时引入每${stepUnit} 2 次逻辑 All-Reduce（全步 ${2 * stepCount} 次）与随 TP 增长的 Ring 跳步/总线流量。`
        : `切到 TP=${tp} 后单卡权重降到 ${fmtGiB(stages[2].pointEstimateBytes)}；逻辑 All-Reduce 调用次数在 TP≥2 时恒为 ${arTotal} 次/步，但标准 Ring 每次需串行走 ${ringHops} 跳（全步 ${totalRingHops.toLocaleString("en-US")} 跳）、单卡实发 ${ringFactor.toFixed(2)}× 逻辑载荷。`;
  } else if (mode === "moe-ep-dispatch") {
    const moeInfo = findFirstMoe(spec);
    const numExperts = moeInfo?.moe.numExperts ?? 128;
    const topK = moeInfo?.moe.topK ?? 8;
    const moeLayers = moeInfo?.layers ?? 0;
    const moeSteps = moeInfo?.moeSteps ?? moeLayers;
    const isLoopedMoe = moeSteps > moeLayers;
    const localExperts = Math.ceil(numExperts / tp);
    const comm = selectMoeCommMethod(
      {
        hardwareFamily: plan.card.family,
        tpSize: tp,
        ppSize: 1,
        dpSize: 1,
        pcpSize: 1,
        isMoe: true,
        enableExpertParallel: true,
        numExperts,
        numExpertsPerTok: topK,
        maxNumBatchedTokens: inputSummary.maxNumBatchedTokens,
        maxNumSeqs: inputSummary.maxNumSeqs,
      },
      plan.version,
    );
    equation = (
      <>
        <span>每卡完整专家 = </span>
        <Tok tone="weight">{numExperts} 专家</Tok>
        <span className="fr-op"> ÷ </span>
        <Tok tone="accent">EP={tp}</Tok>
        <span className="fr-op"> = </span>
        <strong className="fr-eq-result">{localExperts} 个/卡</strong>
        <span className="fr-op"> ｜ </span>
        <span>每 token 激活 </span>
        <Tok tone="kv">
          top-{topK}（{((topK / numExperts) * 100).toFixed(1)}%）
        </Tok>
        {isLoopedMoe && (
          <>
            <span className="fr-op"> · </span>
            <Tok tone="accent">{moeSteps} 步 MoE</Tok>
          </>
        )}
        <span className="fr-op"> · </span>
        <Tok tone="comm">{tp <= 1 ? "单卡零派发" : (comm.method ?? "ALLTOALL")}</Tok>
      </>
    );
    takeaway =
      tp <= 1
        ? `单卡无需跨卡派发${isLoopedMoe ? `（循环调度每步共执行 ${moeSteps} 次 MoE 层，${moeLayers} 物理层）` : ""}；把卡数切到 2 / 4 / 8，对照「EP 开启（整份放专家）」与「EP 关闭（所有专家切成窄条）」以及 ${plan.card.family} 芯片的通信选路变化。`
        : `EP=${tp} 时每张卡完整放 ${localExperts} 个专家（不把每个专家的 FFN 切碎），当前 ${plan.card.shortName} 自动选路为 ${comm.method ?? "ALLTOALL"}${isLoopedMoe ? `（全步执行 ${moeSteps} 次 MoE 派发，${moeLayers} 物理层循环）` : ""}。`;
  } else {
    const wBytes = stages[2].pointEstimateBytes;
    const overhead = stages[3].pointEstimateBytes + stages[4].pointEstimateBytes;
    equation = (
      <>
        <span>显存预算 = </span>
        <Tok tone="kv">
          {fmtGiB(plan.totalHbmBytes)} × {inputSummary.gpuMemoryUtilization.toFixed(2)} ={" "}
          {fmtGiB(plan.requestedBytes)}
        </Tok>
        <span className="fr-op"> − </span>
        <Tok tone="weight">权重 {fmtGiB(wBytes)}</Tok>
        <span className="fr-op"> − </span>
        <Tok tone="comm">激活/系统 {fmtGiB(overhead)}</Tok>
        <span className="fr-op"> = </span>
        <strong className="fr-eq-result">
          KV 池 {q2.kvPoolPointBytes > 0 ? fmtGiB(q2.kvPoolPointBytes) : "0.00 GiB (超支)"}
        </strong>
      </>
    );
    takeaway =
      q2.kvPoolPointBytes > 0
        ? `把 u 调高能多挤出 KV 池，但预算外留给 ACLGraph 录图的 1−u 余量（当前 ${fmtGiB(plan.unbudgetedHeadroomBytes)}）会同步变薄，建议优先守在 u=0.90。`
        : `当前预算 ${fmtGiB(plan.requestedBytes)} 放不下权重加系统开销，请尝试调大 TP、换大显存卡或切换 W8A8 量化。`;
  }

  return (
    <div className="fr-stage-card">
      <div
        className="fr-equation"
        data-testid="formula-ruler-equation"
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {equation}
      </div>
      <p
        className="fr-takeaway"
        data-testid="formula-ruler-takeaway"
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {takeaway}
      </p>
    </div>
  );
}
