import { Link } from "react-router";
import { CacheReadout } from "./CacheReadout";
import { OffloadReadout } from "./OptimizationReadout";
import { formatMathNumber } from "./scene-engine/monographPalette";
import {
  ATTENTION_GROUPS,
  inferenceFrame,
  inferenceLesson,
  numberText,
  pdStageStatus,
} from "./scene-inference";
import { CP_TOKENS } from "./scene-parallel-mechanisms";
import { computeAttentionDcpModel, formatExactMassOrZ } from "./scenes-2d/scene2dMath";
import { compute2DInferenceTeaching } from "./scenes-2d/scene2dNarrative";
import type { PdArchMode } from "./scenes-2d/scene2dState";

const PD_HYBRID_STAGES = [
  "P 算至 p2 押状态",
  "D 分目的块与状态槽",
  "拉取第一块 KV",
  "拉取 p2 KV 与 S₃",
  "确认通知释放源端",
  "D 借 S₃ 单次算 p3",
] as const;

export function InferenceReadout({
  kind,
  progress,
  onSeek,
  q0 = 2,
  pdArchMode = "attention",
  offloadHoldBarrier = false,
}: {
  kind: number;
  progress: number;
  onSeek: (progress: number) => void;
  q0?: number | undefined;
  pdArchMode?: PdArchMode | undefined;
  offloadHoldBarrier?: boolean | undefined;
}) {
  if (kind === 6)
    return <OffloadReadout progress={progress} onSeek={onSeek} holdBarrier={offloadHoldBarrier} />;
  if (kind === 1) return <CacheReadout progress={progress} onSeek={onSeek} />;
  const lesson = inferenceLesson(kind),
    f = inferenceFrame(kind, progress),
    teaching = compute2DInferenceTeaching(kind, progress, { q0, pdArchMode, offloadHoldBarrier }),
    attnModel = kind === 0 ? computeAttentionDcpModel(q0) : null,
    stages = kind === 2 && pdArchMode === "hybrid" ? PD_HYBRID_STAGES : lesson.stages;
  const row = Math.min(7, Math.floor(f.local * 8));
  return (
    <aside
      className="wiki-inference-readout"
      aria-label={`${lesson.label} 当前讲解`}
      style={{ fontVariantNumeric: "tabular-nums" }}
    >
      <nav className="wiki-inference-chapters" aria-label={`${lesson.label} 图解阶段`}>
        {stages.map((name, i) => (
          <button
            type="button"
            key={name}
            aria-pressed={i === f.phase}
            onClick={() => onSeek((i + 0.001) / stages.length)}
          >
            <span>{String(i + 1).padStart(2, "0")}</span>
            {name}
          </button>
        ))}
      </nav>
      <div className="wiki-inference-current">
        <span className="wiki-inference-eyebrow">
          {String(f.phase + 1).padStart(2, "0")} / {String(lesson.stages.length).padStart(2, "0")} · 正在发生
        </span>
        <h4>{teaching.title}</h4>
        <p>{teaching.detail}</p>
      </div>
      {kind === 0 && (
        <>
          {f.phase < 2 ? (
            <div className="wiki-inference-ledger">
              <strong>{f.phase === 0 ? "先分清三个对象" : `位置 ${row} · 匹配怎样变成份数`}</strong>
              {f.phase === 0 ? (
                <dl>
                  <div>
                    <dt>Q</dt>
                    <dd>当前位置拿什么去找</dd>
                  </div>
                  <div>
                    <dt>K</dt>
                    <dd>每个历史位置怎样被匹配</dd>
                  </div>
                  <div>
                    <dt>V</dt>
                    <dd>匹配后取回的内容向量</dd>
                  </div>
                </dl>
              ) : (
                <>
                  <p className="wiki-inference-number">
                    exp({formatMathNumber(+attnModel!.scores[row]!.toFixed(2))}) ≈{" "}
                    {formatExactMassOrZ(attnModel!.masses[row]!)}
                  </p>
                  <p>
                    先算 Q·K/√4（当前 Q₇=[{formatMathNumber(q0)}, 0, 0, 0]）。图中 K 显示两位小数，计算使用
                    ln(0.5)、ln(1.5) 的精确值。
                  </p>
                </>
              )}
            </div>
          ) : f.phase < 4 ? (
            <div className="wiki-inference-ledger">
              <strong>八行如何分这 1 份上下文</strong>
              <div
                className="wiki-inference-share"
                role="img"
                aria-label={
                  q0 === 2
                    ? "八个位置交替占十六分之一和十六分之三"
                    : `八个位置交替占 ${attnModel!.weightTexts[0]} 和 ${attnModel!.weightTexts[1]}`
                }
              >
                {attnModel!.masses.map((mass, i) => (
                  <span key={CP_TOKENS[i]} style={{ flex: mass }} data-tone={i % 2 ? "gold" : "blue"}>
                    {i}
                  </span>
                ))}
              </div>
              <p>
                编号是历史位置。偶数行各占 {attnModel!.weightTexts[0]}，奇数行各占 {attnModel!.weightTexts[1]}
                。
              </p>
              {f.phase === 3 && (
                <>
                  <strong>
                    {f.local * 8 - row >= 0.2
                      ? `当前加入位置 ${row} 的四通道贡献`
                      : `正在读取位置 ${row} 的 V 与本行占比`}
                  </strong>
                  {f.local * 8 - row >= 0.2 && (
                    <p className="wiki-inference-vector">
                      [
                      {attnModel!.rowContributions[row]!.map((x) => formatMathNumber(+x.toFixed(2))).join(
                        ", ",
                      )}
                      ]
                    </p>
                  )}
                  {row === 7 && f.local * 8 - row >= 0.78 && (
                    <p className="wiki-inference-vector">
                      完整八行结果：[{attnModel!.mergedOutput.map(formatMathNumber).join(", ")}]
                    </p>
                  )}
                  <p>每列只和同列相加，四个通道不会混在一起。</p>
                </>
              )}
            </div>
          ) : (
            <div className="wiki-inference-ledger">
              <strong>在线合并：带局部总份数 Zᵢ 加权</strong>
              {ATTENTION_GROUPS.map((indices, i) => {
                const card = attnModel!.cards[i as 0 | 1]!;
                const zTxt = formatExactMassOrZ(card.normalizerZ);
                return (
                  <div className="wiki-inference-part" key={indices.join(",")}>
                    <span>
                      卡 {i} · 位置 {indices.join("、")}
                      {f.phase > 4 || f.settled ? `（Z${i ? "₁" : "₀"} = ${zTxt}）` : ""}
                    </span>
                    {f.phase > 4 || f.settled ? (
                      <>
                        <b>
                          {numberText(card.unnormalizedU[0]!)} ÷ {zTxt} = {numberText(card.localOutput[0]!)}
                        </b>
                        <small>
                          局部四通道 O{i ? "₁" : "₀"} = [{card.localOutput.map(numberText).join(", ")}]
                        </small>
                      </>
                    ) : (
                      <small>正在归属本卡历史位置，落稳后计算局部平均与总份数…</small>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <p className="wiki-inference-outcome">
            输出 O 是数字向量，继续进入输出投影、残差和后续层，最终影响下一个 token。
          </p>
          <details>
            <summary>图中的数与真实实现</summary>
            <p>
              “内容和”是未归一化的加权向量，“总份数”是归一化分母。二者不是额外的模型参数。内核会做数值稳定处理；跨卡常交换局部
              O 与 LSE，再计算各块比例，不一定传图中的原始总和。
            </p>
            <Link to="/wiki/context-parallel#为什么取回的内容还要除以权重总和">看正文中的公式与实现对应</Link>
          </details>
        </>
      )}
      {kind === 2 &&
        (() => {
          const pd = pdStageStatus(progress);
          const isHybrid = pdArchMode === "hybrid";
          return (
            <div className="wiki-inference-ledger">
              <strong>{isHybrid ? "混合递推状态交接账" : "这条请求的交接账"}</strong>
              <dl>
                <div>
                  <dt>{isHybrid ? "D 块与状态槽" : "D 目的块"}</dt>
                  <dd>
                    {pd.allocated
                      ? isHybrid
                        ? "3、5 + S₃ 槽已分配"
                        : "3、5 已分配"
                      : f.phase === 1
                        ? "正在申请 3、5…"
                        : "等待分配"}
                  </dd>
                </div>
                <div>
                  <dt>{isHybrid ? "已收到载荷" : "已收到"}</dt>
                  <dd>
                    {isHybrid
                      ? pd.received[1]
                        ? "p0–p2 KV + S₃"
                        : pd.received[0]
                          ? "1 / 2 段（p0–p1 KV）"
                          : "0 / 2 段"
                      : `${pd.received.filter(Boolean).length} / 2 块`}
                  </dd>
                </div>
                <div>
                  <dt>P 源块</dt>
                  <dd>{pd.released ? "已归还" : "仍持有"}</dd>
                </div>
                <div>
                  <dt>D 本请求</dt>
                  <dd>
                    {pd.resumed
                      ? isHybrid
                        ? "p3 单次更新得 S₄ · 继续 decode"
                        : "p3 重算完成 · 继续 decode"
                      : pd.recomputing
                        ? isHybrid
                          ? "基于 S₃ 单次更新 p3（零重复更新）"
                          : "正在重算末位 p3"
                        : pd.queued
                          ? isHybrid
                            ? "KV+S₃ 就绪 · 重新入队待调度"
                            : "历史就绪 · 重新入队待调度"
                          : "尚未恢复计算"}
                  </dd>
                </div>
              </dl>
              <p className="wiki-inference-outcome">
                {isHybrid
                  ? "S₄ 不可倒退回 S₃，故 P 停在 p3 更新前；完成通知仅管释放源端，读成功才允许 D 续算。"
                  : "请求结束 ≠ 块已释放。目的块已分配 ≠ 历史已到达；传输失败也发完成通知防 P 永久押块。"}
              </p>
              <p>
                {isHybrid
                  ? "混合路径由 P 交出 p0–p2 的有效 KV 与递推状态 S₃，D 端只对 p3 执行一次 S₃ → S₄ 更新并采样首词。"
                  : "每行对应一个位置，前两格是 K 的两个通道，后两格是 V 的两个通道。钴蓝传数据，青玉传完成信号；两边仍可执行其他请求。"}
              </p>
            </div>
          );
        })()}
    </aside>
  );
}
