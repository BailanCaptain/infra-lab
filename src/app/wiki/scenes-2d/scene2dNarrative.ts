import { formatMathNumber } from "../scene-engine/monographTokens";
import { INFERENCE_LESSONS, inferenceFrame, inferenceTeaching, pdStageStatus } from "../scene-inference";
import { OFFLOAD_LESSON, offloadStageDetail, offloadState } from "../scene-optimization";
import {
  CP_TOKENS,
  cpReadFrame,
  dcpMergeFrame,
  MECHANISM_GUIDES,
  MECHANISM_READING_KEYS,
  mechanismCue,
  mechanismFrame,
  mechanismTeaching,
} from "../scene-parallel-mechanisms";
import {
  computeAttentionDcpModel,
  computePcpCausalModel,
  formatExactMassOrZ,
  type PcpSplitMode,
} from "./scene2dMath";
import type { PdArchMode, Scene2DLabState } from "./scene2dState";

/** Effective offload state supporting interactive completion-notification barrier hold across all phases (R2-P1-1). */
export function effectiveOffloadState(progress: number, holdBarrier = false) {
  const base = offloadState(progress);
  if (!holdBarrier) return { ...base, barrierHeld: false };
  return {
    ...base,
    hostReady: false,
    allocated: false,
    loaded: [false, false] as [boolean, boolean],
    ready: false,
    resumed: false,
    barrierHeld: true,
  };
}

/** Effective CP per-card read frame supporting dynamic q0 (DCP) and pcpMode (PCP). */
export function computeDynamicCpReadFrame(
  kind: number,
  progress: number,
  card: 0 | 1,
  opts: { readonly q0?: number; readonly pcpMode?: PcpSplitMode },
) {
  const base = cpReadFrame(kind, progress, card);
  if (kind === 3) {
    const model = computeAttentionDcpModel(opts.q0 ?? 2);
    const cardModel = model.cards[card]!;
    const rowMass = model.masses[cardModel.indices[0]!]!;
    const sum = (indices: readonly number[]) =>
      indices.reduce(
        (acc, p) => ({
          u: acc.u + rowMass * model.values[p]![0]!,
          z: acc.z + rowMass,
        }),
        { u: 0, z: 0 },
      );
    const read = base.positions.slice(0, base.consumed);
    const total = sum(read);
    const before = sum(base.positions.slice(0, base.index));
    const current = { u: total.u - before.u, z: total.z - before.z };
    const value = model.values[base.position]![0]!;
    return {
      ...base,
      total,
      before,
      current,
      output: total.z ? total.u / total.z : null,
      weight: rowMass,
      value,
      product: rowMass * value,
      fullChannels: total.z
        ? [0, 1, 2, 3].map((c) => read.reduce((s, p) => s + rowMass * model.values[p]![c]!, 0) / total.z)
        : null,
    };
  }
  // kind === 2 (PCP): focus last owned query of each card ([7, 5] in paired; [3, 7] in contiguous!)
  if ((opts.pcpMode ?? "paired") === "paired") {
    return { ...base, fullChannels: null as number[] | null };
  }
  const pcp = computePcpCausalModel("contiguous", 7);
  const query = pcp.cardRows[card]!.at(-1)!;
  const positions = Array.from({ length: 8 }, (_, i) => i);
  const valid = positions.filter((p) => p <= query);
  const running = base.phase === 2;
  const rawLocal = mechanismFrame(2, progress).local;
  const work = running
    ? Math.max(0, Math.min(1, (rawLocal - 0.08) / 0.78)) * valid.length
    : base.phase > 2
      ? valid.length
      : 0;
  const index = Math.min(valid.length - 1, Math.floor(work));
  const item = work - index;
  const scored = running && item >= 0.12;
  const weighted = running && item >= 0.4;
  const consumed = Math.min(valid.length, index + (item >= 0.75 ? 1 : 0));
  const position = valid[index]!;
  const read = valid.slice(0, consumed);
  const sum = (indices: readonly number[]) =>
    indices.reduce((s, p) => ({ u: s.u + (2 * p + 1), z: s.z + 1 }), { u: 0, z: 0 });
  const total = sum(read);
  const before = sum(valid.slice(0, index));
  const current = { u: total.u - before.u, z: total.z - before.z };
  const value = 2 * position + 1;
  return {
    ...base,
    query,
    positions,
    masked: positions.filter((p) => p > query),
    position,
    index,
    item,
    scored,
    weighted,
    consumed,
    read,
    running,
    complete: consumed === valid.length,
    total,
    before,
    current,
    pending: running && consumed <= index,
    output: total.z ? total.u / total.z : null,
    weight: 1,
    value,
    product: value,
    fullChannels: null as number[] | null,
  };
}

/** Live reactive cue for parallel-mechanism 2D scenes (SP, PCP, DCP) obeying active labState (P1-02, P1-03). */
export function compute2DMechanismCue(kind: number, progress: number, lab: Scene2DLabState) {
  const base = mechanismCue(kind, progress);
  if (kind === 2 && lab.pcpMode === "contiguous") {
    const f = mechanismFrame(2, progress);
    const pcp = computePcpCausalModel("contiguous", lab.pcpInspectedRow);
    const slot = Math.min(3, Math.max(0, Math.floor(f.local * 4)));
    if (f.phase === 0) {
      return {
        ...base,
        title: "连续前后对半切：卡 0 算 10 对，卡 1 算 26 对",
        detail:
          "将位置 0..3 分给卡 0、4..7 分给卡 1：位置越靠后可见历史越长，导致卡 1 承担 5+6+7+8 = 26 对合法 Q–K 组合，而卡 0 仅 10 对。",
      };
    }
    if (f.phase === 1) {
      return {
        ...base,
        title: "按连续半段落卡：Q0..Q3 归卡 0，Q4..Q7 归卡 1",
        detail:
          "各卡由本地输入生成 Q/K/V，再经 All-Gather 临时补齐远端 K/V。此时 Q7 位于卡 1，仍完整读取 p0..p7 的因果历史。",
      };
    }
    if (f.phase === 2) {
      const a = pcp.cardRows[0]![slot]!;
      const b = pcp.cardRows[1]![slot]!;
      return {
        ...base,
        title: `卡0 算位置${a}（${a + 1}对）；卡1 算位置${b}（${b + 1}对）`,
        detail: `连续切分下卡 1 每行读取的历史都比卡 0 长（本步 ${b + 1} 对 vs ${a + 1} 对），但每个位置的因果可见范围与输出数值均不改变。`,
      };
    }
    return {
      ...base,
      title: "每个位置的输出，留在负责这个位置的卡",
      detail: "连续切分下卡 0 保留 o0..o3，卡 1 保留 o4..o7，继续本层后续投影与 MLP。",
    };
  }
  if (kind === 3 && lab.attnQ0 !== 2) {
    const f = mechanismFrame(3, progress);
    const model = computeAttentionDcpModel(lab.attnQ0);
    const [c0, c1] = model.cards;
    const z0 = formatExactMassOrZ(c0.normalizerZ);
    const z1 = formatExactMassOrZ(c1.normalizerZ);
    const zTot = formatExactMassOrZ(model.totalMass);
    const outStr = `[${model.mergedOutput.map(formatMathNumber).join(", ")}]`;
    if (f.phase === 1) {
      return {
        ...base,
        title: `查询 Q₇=[${formatMathNumber(lab.attnQ0)},0,0,0]：两卡各读 4 个奇偶历史位置`,
        detail:
          f.local < 0.85
            ? "每张卡先累加本地加权内容 Uᵣ 与权重份额 Zᵣ；局部均值 Oᵣ = Uᵣ ÷ Zᵣ 读完前不提前写出。"
            : `卡0 局部 O₀=[10,30,5,15]（Z₀=${z0}），卡1 局部 O₁=[30,10,15,5]（Z₁=${z1}）：局部均值随 q 改变保持恒定！`,
      };
    }
    if (f.phase === 2) {
      return {
        ...base,
        title: `跨卡交换局部 O 与 LSE（ln(${z0})、ln(${z1})），本卡算 Z = exp(LSE)`,
        detail: `KV 缓存留在原卡；接收卡还原 Z₀=${z0}、Z₁=${z1}（总和 ${zTot}），得到合并份额 ${c0.mergeShareText} 与 ${c1.mergeShareText}。`,
      };
    }
    if (f.phase === 3) {
      const merge = dcpMergeFrame(progress);
      return {
        ...base,
        title: merge.complete
          ? `按全局份额合并完成：O = ${outStr}`
          : merge.weighted
            ? `两份局部答案已乘 ${c0.mergeShareText} 与 ${c1.mergeShareText}，准备同列相加`
            : `份额 ${z0} : ${z1} → ${c0.mergeShareText} 与 ${c1.mergeShareText}，待落稳加权`,
        detail: merge.complete
          ? `两块历史按 ${c0.mergeShareText}、${c1.mergeShareText} 合并得 ${outStr}（与单卡八位置整表结果严格一致）。`
          : `卡0贡献 [${c0.weightedContribution.map(formatMathNumber).join(", ")}]，卡1贡献 [${c1.weightedContribution.map(formatMathNumber).join(", ")}]。`,
      };
    }
  }
  return base;
}

const typographicMinus = (s: string) => s.replace(/-(?=\d|\.|∞)/g, "\u2212");

export function compute2DMechanismTeaching(kind: number, progress: number, lab: Scene2DLabState) {
  const base = mechanismTeaching(kind, progress);
  if (kind === 2 && lab.pcpMode === "contiguous") {
    const f = mechanismFrame(2, progress);
    const eq = [
      "连续对半切：卡0 领 [0..3] · 卡1 领 [4..7]",
      "卡0：q0,q1,q2,q3\n卡1：q4,q5,q6,q7",
      "卡0：1+2+3+4 = 10 对\n卡1：5+6+7+8 = 26 对",
      "卡0：o0,o1,o2,o3\n卡1：o4,o5,o6,o7",
    ][f.phase]!;
    const detail = [
      "一句话示意分为 8 个 token，每行保留 4 个隐藏通道。连续前后对半切把位置 0..3 分给卡 0、4..7 分给卡 1，用来对照未经头尾配对时的因果计算量差异。",
      "各卡只为本地负责的连续半段生成 Q（卡 0 为 q0..q3，卡 1 为 q4..q7），同位置投影出的 K/V 经 All-Gather 临时补齐，使长历史查询 q4..q7 仍可读取前半段键值。",
      "追踪两卡末尾查询 Q3（卡 0，4 对）与 Q7（卡 1，8 对）：Qq=[1,q+1,0,0]、Kp=[0,0,p,1]，合法评分皆为 0、权重为 1；连续切分下两卡总合法对数为 10 : 26（对照头尾配对可配平为 18 : 18）。",
      "各位置输出数值与头尾配对完全一致，按当前分配卡 0 保有 o0..o3、卡 1 保有 o4..o7，继续本层后续投影与 MLP。",
    ][f.phase]!;
    return { ...base, equation: typographicMinus(eq), detail: typographicMinus(detail) };
  }
  if (kind === 3) {
    const f = mechanismFrame(3, progress);
    const model = computeAttentionDcpModel(lab.attnQ0);
    const [c0, c1] = model.cards;
    const z0 = formatExactMassOrZ(c0.normalizerZ);
    const z1 = formatExactMassOrZ(c1.normalizerZ);
    const zTot = formatExactMassOrZ(model.totalMass);
    const qTxt = formatMathNumber(lab.attnQ0);
    const outTxt = model.mergedOutput.map(formatMathNumber).join(",");
    const read0 = computeDynamicCpReadFrame(3, progress, 0, { q0: lab.attnQ0 });
    const read1 = computeDynamicCpReadFrame(3, progress, 1, { q0: lab.attnQ0 });
    const bothReadDone = f.phase >= 2 || (f.phase === 1 && read0.complete && read1.complete);
    const merge = dcpMergeFrame(progress);
    const eq = [
      `K [8,4] 与 V [8,4] → 每卡各 [4,4]\n偶数行归卡0，奇数行归卡1；查询 Q₇ = [${qTxt}, 0, 0, 0]`,
      bothReadDone
        ? `卡0：O₀ = [10,30,5,15]，LSE₀ = ln(${z0})（Z₀ = ${z0}）\n卡1：O₁ = [30,10,15,5]，LSE₁ = ln(${z1})（Z₁ = ${z1}）`
        : `查询 Q₇ = [${qTxt}, 0, 0, 0] 正在分卡读取历史（卡0 ${read0.consumed}/4 行，卡1 ${read1.consumed}/4 行）\n待 4 行读满后定稿局部均值 Oᵣ 与对数统计 LSEᵣ`,
      `跨卡传 O + LSE（ln(${z0}), ln(${z1})）\n本地算 Z = exp(LSE) = ${z0}, ${z1}；KV 留在原卡`,
      merge.complete
        ? `α₀=${c0.mergeShareText}，α₁=${c1.mergeShareText}\n${c0.mergeShareText}×[10,30,5,15] + ${c1.mergeShareText}×[30,10,15,5]\n= [${outTxt}]`
        : `α₀=${c0.mergeShareText}，α₁=${c1.mergeShareText}（总份额 Z = ${zTot}，待落稳加权写入）`,
    ][f.phase]!;
    const detail = [
      `先看完整逻辑位置的 K 和 V，再看同编号的两行成对分存所属卡（卡 0 存偶行 0,2,4,6，卡 1 存奇行 1,3,5,7）。当前查询 Q₇ = [${qTxt}, 0, 0, 0] 读取位置 0..7，后续只跨卡交换局部统计，KV 缓存留在原卡。`,
      bothReadDone
        ? `相同的查询 Q₇ = [${qTxt}, 0, 0, 0] 在两卡读完各自 4 行历史：卡 0 得局部均值 O₀ = [10,30,5,15]（LSE₀ = ln(${z0})，Z₀ = ${z0}），卡 1 得 O₁ = [30,10,15,5]（LSE₁ = ln(${z1})，Z₁ = ${z1}）。局部 O 已按本卡历史归一化，不能直接相加或等权平均。`
        : `相同的查询 Q₇ = [${qTxt}, 0, 0, 0] 正在两卡逐行匹配本地历史（卡 0 已累入 ${read0.consumed}/4 行，卡 1 已累入 ${read1.consumed}/4 行），先分别累加加权内容 Uᵣ 与权重份额 Zᵣ；读满 4 行前尚未产出最终局部 Oᵣ 与 LSEᵣ。`,
      `同查询的局部 O 与对数统计 LSE（ln(${z0})、ln(${z1})）跨卡送达后，接收卡在本地计算 Z = exp(LSE) = ${z0}、${z1}（总和 Z = ${zTot}），由此还原合并份额 ${c0.mergeShareText} 与 ${c1.mergeShareText}。`,
      merge.complete
        ? `两份局部统计合成全局总份额 Z = ${zTot}，四通道共用合并权重 ${c0.mergeShareText} 与 ${c1.mergeShareText}，按同列相加得到 [${outTxt}]（与单卡八位置整表结果严格一致）。Z 是独立归一化统计，不并入输出通道。`
        : `两份局部统计合成全局总份额 Z = ${zTot}，四通道共用合并权重 ${c0.mergeShareText} 与 ${c1.mergeShareText}。待两份局部 O 落稳、乘上各自份额并同列相加后，才写入最终合并向量。`,
    ][f.phase]!;
    return { ...base, equation: typographicMinus(eq), detail: typographicMinus(detail) };
  }
  return { ...base, equation: typographicMinus(base.equation), detail: typographicMinus(base.detail) };
}

export function compute2DMechanismReference(kind: number, progress: number, lab: Scene2DLabState) {
  let guide = MECHANISM_GUIDES[kind]!;
  let readingKey = MECHANISM_READING_KEYS[kind]!;
  if (kind === 2 && lab.pcpMode === "contiguous") {
    guide = {
      ...guide,
      outcome:
        "连续对半切反例下两卡合法查询–键对数为 10 : 26（切换至头尾对称配对可配平为 18 : 18）；无论怎样切分，每个位置可见的因果历史与输出数值均不缩水。",
    };
  } else if (kind === 3) {
    const f = mechanismFrame(3, progress);
    const model = computeAttentionDcpModel(lab.attnQ0);
    const [c0, c1] = model.cards;
    const z0 = formatExactMassOrZ(c0.normalizerZ);
    const z1 = formatExactMassOrZ(c1.normalizerZ);
    const qTxt = formatMathNumber(lab.attnQ0);
    const read0 = computeDynamicCpReadFrame(3, progress, 0, { q0: lab.attnQ0 });
    const read1 = computeDynamicCpReadFrame(3, progress, 1, { q0: lab.attnQ0 });
    const bothReadDone = f.phase >= 2 || (f.phase === 1 && read0.complete && read1.complete);
    readingKey = bothReadDone
      ? {
          ...readingKey,
          sample: typographicMinus(`O₀ = [10,30,5,15] · LSE₀ = ln(${z0})（Z₀ = ${z0}）`),
          meaning: typographicMinus(
            `卡0局部输出为 [10,30,5,15]，卡1局部输出为 [30,10,15,5]；跨卡传递 LSE₀ = ln(${z0})、LSE₁ = ln(${z1})，接收卡由 Zᵣ = exp(LSEᵣ) 还原份额 ${c0.mergeShareText} 与 ${c1.mergeShareText}。`,
          ),
        }
      : {
          ...readingKey,
          sample: typographicMinus(`查询 Q₇ = [${qTxt}, 0, 0, 0] · 逐卡累加 Uᵣ 与 Zᵣ`),
          meaning:
            "每张卡先对本地 4 个奇偶历史位置累加加权内容和 Uᵣ 与权重份额 Zᵣ；读满 4 行后才由 Oᵣ = Uᵣ ÷ Zᵣ 与 LSEᵣ = ln(Zᵣ) 定稿局部结果。",
        };
  }
  return { guide, readingKey };
}

export function compute2DInferenceTeaching(
  kind: number,
  progress: number,
  opts: {
    readonly q0?: number;
    readonly pdArchMode?: PdArchMode;
    readonly offloadHoldBarrier?: boolean;
  },
) {
  if (kind === 6) {
    const eff = effectiveOffloadState(progress, opts.offloadHoldBarrier);
    if (eff.barrierHeld) {
      const savedCount = eff.saved.filter(Boolean).length;
      const title =
        eff.phase <= 2
          ? "整段完成通知已暂扣 · 主机段待登记"
          : eff.phase === 3
            ? "整段完成通知已暂扣 · 本地页回收中"
            : "整段完成通知已暂扣 · 主机段未登记，B 暂不能命中";
      const phase3PoolText = eff.reclaimed
        ? "原显存页 2、7 已由请求 A 归还并被请求 C 覆盖"
        : eff.released
          ? "请求 A 已归还显存页 2、7，请求 C 正在覆写"
          : "请求 A 正在归还显存页 2、7 的引用";
      const detail =
        eff.phase <= 2
          ? `字节正经 D2H 流写入主机槽（已达 ${savedCount}/2 页），但整段完成通知被暂扣：主机管理器尚未登记块哈希，前缀段不可被查找复用。`
          : eff.phase === 3
            ? `${phase3PoolText}；主机槽 0、1 虽已收齐 2/2 页字节，因整段完成通知仍被暂扣而未登记块哈希。`
            : "整段保存完成通知持续暂扣中：主机段未登记块哈希，故请求 B 无法命中主机前缀，不会分配新页 9、10，也不会启动 H2D 回装或续算 p4（点击放行通知后立即恢复）！";
      return {
        title,
        detail,
        equation: "",
        tensors: [],
      };
    }
    return {
      title: OFFLOAD_LESSON.stages[eff.phase]!,
      detail: offloadStageDetail(progress),
      equation: "",
      tensors: [],
    };
  }
  if (kind === 2 && opts.pdArchMode === "hybrid") {
    const f = inferenceFrame(2, progress);
    const pd = pdStageStatus(progress);
    const hybridStages = [
      "P 算至 p2 押状态",
      "D 分目的块与状态槽",
      "拉取第一块 KV",
      "拉取 p2 KV 与 S₃",
      "确认通知释放源端",
      "D 借 S₃ 单次算 p3",
    ] as const;
    const hybridDetails = [
      "含定长递推状态的混合模型（N>1）无法从 S₄ 倒退回 S₃：P 故意停在 p3 更新之前，只算 p0–p2 并押住有效 KV 与递推状态 S₃。",
      pd.allocated
        ? "D 已在本地池分好块 3、5 与递推状态接收槽，请求置为 WAITING_FOR_REMOTE_KVS 挂起等待拉取。"
        : "D 正在本地池申请目的块 3、5 与递推状态接收槽，备齐后将请求置为 WAITING_FOR_REMOTE_KVS 挂起等待拉取。",
      "D 主动直读 P#7 → D#3，复制位置 p0、p1 的有效 KV。",
      "D 拉取 P#12 → D#5（位置 p2 的有效 KV）并同步接收定长递推状态 S₃；位置 p3 在 P 端未执行。",
      "D 发回传输完成通知（无论读成败均须通知以防 P 永久押块）；P 收齐通知后释放源块与状态缓冲。",
      pd.resumed
        ? "D 已在 S₃ 上完成单次 p3 状态更新（S₃ → S₄，零重复更新）并采样首 token，随后继续正常 decode。"
        : pd.recomputing
          ? "D 已上核：直接以 p3 输入在 S₃ 上执行一次状态更新 S₃ → S₄ 并求首 token logits（无需回退重算）。"
          : "有效 KV(p0..p2) 与递推状态 S₃ 均已到位，D 将请求重新放入就绪队列等待调度。",
    ];
    void CP_TOKENS;
    void INFERENCE_LESSONS;
    return { title: hybridStages[f.phase]!, detail: hybridDetails[f.phase]!, equation: "", tensors: [] };
  }
  if (kind === 0 && (opts.q0 ?? 2) !== 2) {
    const base = inferenceTeaching(0, progress);
    const f = inferenceFrame(0, progress);
    const model = computeAttentionDcpModel(opts.q0 ?? 2);
    const mEven = formatExactMassOrZ(model.masses[0]!);
    const mOdd = formatExactMassOrZ(model.masses[1]!);
    const zTot = formatExactMassOrZ(model.totalMass);
    if (f.phase === 1) {
      return {
        ...base,
        detail: `Q₇=[${formatMathNumber(opts.q0 ?? 2)},0,0,0] 与每行 K 点积再除以 √4=2，取自然指数得非负原始份数：偶数行 ${mEven}，奇数行 ${mOdd}。`,
      };
    }
    if (f.phase === 2) {
      return {
        ...base,
        detail: `八行原始份数合计 Z = ${zTot}。逐行除以 Z 后，偶数行各占 ${model.weightTexts[0]}，奇数行各占 ${model.weightTexts[1]}，八项之和严格为 1。`,
      };
    }
    if (f.phase === 3) {
      const row = Math.min(7, Math.floor(f.local * 8));
      const settledRows = row + Number(f.local * 8 - row >= 0.78);
      return {
        ...base,
        detail:
          settledRows < 8
            ? `每条 V 乘当前占比后按通道累加（已汇入 ${settledRows}/8 行），八行全部落稳后定稿。`
            : `八行加权求和完成，合成四通道上下文向量 [${model.mergedOutput.map(formatMathNumber).join(", ")}]。`,
      };
    }
  }
  return inferenceTeaching(kind, progress);
}
