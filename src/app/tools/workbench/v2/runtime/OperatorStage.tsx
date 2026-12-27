import "../../../../../design/workbench-v2-operators.css";
import { ArrowLeft, ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { attentionName } from "@/sim/modelspec/graph";
import type { CompiledStepClock } from "@/sim/pareto/a3/stepLayerClock";
import { type OperatorFacts, operatorFacts } from "@/sim/pareto/a3/workbenchOperatorFacts";
import type { RuntimeFactSnapshot, RuntimeLane } from "@/sim/pareto/a3/workbenchRuntime";
import { barrierLabels } from "@/viz2d/workbench/v2/barrierGeometry";
import { HBM_CAUSAL_SEGMENT_META, HBM_CAUSAL_SEGMENTS, type HbmCausalSegment } from "../deploy/causalHover";
import { MatrixLesson } from "./MatrixLesson";
import { BarrierChart, LayerCost, ResourceTable } from "./OperatorTimings";
import { num, tag } from "./RuntimeDetails";
import { type ReplaySource, useLayerClock } from "./useRuntimeSweep";

interface Props {
  replay: ReplaySource;
  fact: RuntimeFactSnapshot;
  index: number;
  transportPlaying?: boolean;
  causalSegment?: HbmCausalSegment | null | undefined;
  onCausalSegmentChange?: ((seg: HbmCausalSegment | null) => void) | undefined;
  choose: (n: number) => void;
  back: () => void;
}

interface OperatorFrame {
  readonly ledgerKey: string;
  readonly flatLaneIndex: number;
  readonly lane: RuntimeLane;
  readonly stepIndex: number;
  readonly clock: CompiledStepClock;
}
const roleName = { prefill: "Prefill", decode: "Decode", mixed: "混部" };
const expert = (n: number) => String(n).padStart(3, "0");
const ms = (n: number) => (n < 0.1 ? n.toFixed(3) : n.toFixed(2));
const cardLabel = (l: RuntimeLane) => `${roleName[l.ld.role]} ${l.name}`;
const nameFor = (lane: RuntimeLane, fact: RuntimeFactSnapshot) =>
  cardLabel(lane) +
  (fact.lanes.filter((l) => l.name === lane.name).length > 1 ? ` · DP${lane.ld.lane.laneIndex}` : "");

export function OperatorStage({
  replay,
  fact,
  index,
  transportPlaying = false,
  causalSegment = null,
  onCausalSegmentChange,
  choose,
  back,
}: Props) {
  const lane = fact.lanes[index]!;
  const step = lane.step;
  const clock = useLayerClock(replay, lane, { active: true, playing: transportPlaying });
  const heldFrameRef = useRef<OperatorFrame | null>(null);
  if (
    heldFrameRef.current &&
    (heldFrameRef.current.ledgerKey !== replay.ledgerKey ||
      heldFrameRef.current.flatLaneIndex !== lane.ld.flatLaneIndex)
  ) {
    heldFrameRef.current = null;
  }
  if (clock && step) {
    heldFrameRef.current = {
      ledgerKey: replay.ledgerKey,
      flatLaneIndex: lane.ld.flatLaneIndex,
      lane,
      stepIndex: step.stepIndex,
      clock,
    };
  }
  const activeFrame: OperatorFrame | null =
    clock && step
      ? {
          ledgerKey: replay.ledgerKey,
          flatLaneIndex: lane.ld.flatLaneIndex,
          lane,
          stepIndex: step.stepIndex,
          clock,
        }
      : step || transportPlaying
        ? heldFrameRef.current
        : null;
  const isUpdatingFrame = Boolean(step && (!clock || activeFrame?.stepIndex !== step.stepIndex));
  const displayLane = activeFrame?.lane ?? lane;
  const displayStep = displayLane.step;
  const { spec } = replay.src.deployment.model;
  const initial = Math.min(spec.numLayers - 1, 34);
  const [layer, setLayer] = useState(initial);
  const [op, setOp] = useState(2);
  const [playing, play] = useState(false);
  const [expanded, expand] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    function closeLesson(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      play(false);
      expand(false);
    }
    document.addEventListener("keydown", closeLesson, true);
    return () => document.removeEventListener("keydown", closeLesson, true);
  }, [expanded]);
  const [pinned, pin] = useState<number | null>(null);
  const [hover, over] = useState<number | null>(null);
  const slice = activeFrame?.clock.layers[layer];
  const model = spec.layers[layer]!;
  const att = attentionName(model.attention);
  const moe = model.mlp.kind === "moe";
  const ops = moe
    ? [`① ${att} 注意力`, "② TP 归约", "③ Router + Dispatch", "④ MoE FFN", "⑤ Combine"]
    : [`① ${att} 注意力`, "② TP 归约", "③ Dense FFN"];
  const lastLayer = spec.layers[spec.numLayers - 1];
  const lastLayerKind = lastLayer?.mlp.kind === "moe" ? "MoE" : "Dense";
  const current = Math.min(op, ops.length - 1);
  const f = useMemo(
    () => (slice && activeFrame && displayStep ? operatorFacts(replay.src, displayLane, slice) : null),
    [replay, activeFrame, displayLane, displayStep, slice],
  );
  const focus = hover ?? pinned ?? f?.slow.index ?? 0;
  function pickLayer(i: number) {
    play(false);
    setLayer(i);
    setOp(spec.layers[i]?.mlp.kind === "moe" ? 2 : 0);
    pin(null);
    over(null);
  }
  function pickOp(i: number, open = false) {
    play(false);
    setOp(i);
    expand(open);
  }
  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => {
      if (document.hidden) {
        play(false);
        return;
      }
      if (current === ops.length - 1) play(false);
      else setOp(current + 1);
    }, 1300);
    return () => clearTimeout(id);
  }, [playing, current, ops.length]);
  const selectedRole = replay.src.deployment.roles.find((r) => r.role === displayLane.ld.role)!;
  const ids = displayStep?.members.map((m) => tag(m.reqId)) ?? [];
  return (
    <dialog
      open
      className="wb4-stage"
      aria-label="卡内层计算"
      data-testid="wb4-stage"
      data-expanded={expanded}
      data-layer={layer}
      data-op={current}
      data-lane={lane.name}
    >
      <div className="wb4-instances">
        <button type="button" className="wb2-plain" onClick={back}>
          <ArrowLeft size={16} />
          返回总览
        </button>
        {fact.lanes.map((l, i) => (
          <button
            type="button"
            data-testid={`wb4-lane-${l.name}`}
            key={l.ld.flatLaneIndex}
            className="wb2-plain"
            aria-pressed={index === i}
            onClick={() => {
              choose(i);
              over(null);
              pin(null);
              play(false);
            }}
          >
            {nameFor(l, fact)}
            {index === i && (
              <small>
                TP{selectedRole.tpSize} · EP
                {selectedRole.enableEp ? selectedRole.plan.inputSummary.epWorldSize : 1}
              </small>
            )}
          </button>
        ))}
        <span className="wb4-batch" title={ids.join(" ")}>
          <i />
          {displayStep ? (
            <>
              <b>Step #{displayStep.stepIndex}</b> {ids.slice(0, 3).join(" ")}
              {ids.length > 3 ? " …" : ""} · {num(displayStep.scheduledTokens)} tok · 单 Die KV{" "}
              {num(displayLane.resource.usedBlocks)}/{num(displayLane.resource.totalBlocks)} 块
              {isUpdatingFrame && <em className="wb4-sync-chip">同步中</em>}
            </>
          ) : (
            "当前实例空闲"
          )}
        </span>
        {onCausalSegmentChange && (
          <fieldset className="wb4-causal-strip" data-testid="wb4-causal-strip" aria-label="HBM 因果关联高亮">
            {HBM_CAUSAL_SEGMENTS.map((seg) => (
              <button
                key={seg}
                type="button"
                aria-pressed={causalSegment === seg}
                onClick={() => onCausalSegmentChange(causalSegment === seg ? null : seg)}
                title={HBM_CAUSAL_SEGMENT_META[seg].runtimeLink}
              >
                {HBM_CAUSAL_SEGMENT_META[seg].shortLabel}
              </button>
            ))}
          </fieldset>
        )}
      </div>
      <div className="wb4-sequence">
        <b>{spec.numLayers} 层执行轴</b>
        <button type="button" onClick={() => pickLayer(0)}>
          Embedding
        </button>
        →
        <button type="button" disabled={!layer} aria-label="上一层" onClick={() => pickLayer(layer - 1)}>
          <ChevronLeft size={14} />
        </button>
        <select aria-label="选择模型层" value={layer} onChange={(e) => pickLayer(Number(e.target.value))}>
          {spec.layers.map((l, i) => (
            <option key={l.index} value={i}>
              L{i} · {attentionName(l.attention)} · {l.mlp.kind === "moe" ? "MoE" : "Dense"}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={layer === spec.numLayers - 1}
          aria-label="下一层"
          onClick={() => pickLayer(layer + 1)}
        >
          <ChevronRight size={14} />
        </button>
        →{" "}
        <button
          type="button"
          aria-pressed={layer === spec.numLayers - 1}
          title={`主干末层 L${spec.numLayers - 1}（${lastLayerKind}）`}
          onClick={() => pickLayer(spec.numLayers - 1)}
        >
          L{spec.numLayers - 1} 末层 {lastLayerKind}
        </button>
        {spec.numMtpLayers > 0 && (
          <>
            →
            <em className="wb4-axis-tail" title={`多词预测层（×${spec.numMtpLayers}，位于主干层之后）`}>
              L{spec.numLayers} MTP
            </em>
          </>
        )}
        →
        <em className="wb4-axis-tail" title="词表输出头（位于主干末层之后）">
          LM Head
        </em>
        <span className="wb4-seq-sep" />
        <button
          type="button"
          aria-label={playing ? "暂停算子" : "播放算子"}
          onClick={() => {
            if (current === ops.length - 1) setOp(0);
            expand(false);
            play(!playing);
          }}
        >
          {playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <button type="button" onClick={() => pickOp(Math.max(0, current - 1))} disabled={current === 0}>
          ◂ 上一算子
        </button>
        {ops.map((o, i) => (
          <button
            type="button"
            key={o}
            data-kind={(moe ? [1, 2, 4] : [1]).includes(i) ? "comm" : "compute"}
            aria-pressed={current === i}
            onClick={() => pickOp(i, !expanded || current !== i)}
          >
            {o}
            {expanded && i === current ? " ▴" : ""}
          </button>
        ))}
        <button
          type="button"
          onClick={() => pickOp(Math.min(ops.length - 1, current + 1))}
          disabled={current === ops.length - 1}
        >
          下一算子 ▸
        </button>
        <button
          type="button"
          aria-label="复位算子"
          onClick={() => {
            pickLayer(initial);
            expand(false);
          }}
        >
          <RotateCcw size={15} />
        </button>
      </div>
      {f ? (
        <>
          <div className="wb4-center">
            <div
              className="wb2-node wb4-bands"
              data-testid="wb4-bands"
              style={{ "--wb4-count": f.cards.length } as React.CSSProperties}
            >
              <h3>
                {cardLabel(lane)} · L{layer} {moe ? "MoE" : "Dense"} 层　
                {expanded ? "卡内正交矩阵计算与跨卡归约" : "卡内模型结构计算与跨卡通信矩阵"}{" "}
                <small>
                  Card 0–{f.cards.length - 1} · {f.cards[0]?.ranks.length} Die / 卡
                  {step ? ` · 步 #${step.stepIndex} · ${num(step.scheduledTokens)} tok` : ""}
                </small>
              </h3>
              <GuideBanner f={f} layer={layer} />
              <div className="wb4-row wb4-head-row">
                <div className="wb4-rail-head">计算步骤与含义（每步只印 1 次）</div>
                <div className="wb4-cols wb4-heads">
                  {f.cards.map((c) => {
                    const isSlow = !!f.route && c === f.slow;
                    return (
                      <button
                        key={c.index}
                        type="button"
                        data-card={c.index}
                        data-slow={isSlow}
                        aria-pressed={focus === c.index}
                        onClick={() => pin(pinned === c.index ? null : c.index)}
                        onMouseEnter={() => over(c.index)}
                        onMouseLeave={() => over(null)}
                      >
                        <span className="wb4-card-name">
                          <b>Card {c.card}</b>
                          {isSlow && <em className="wb4-slow-pill">慢卡</em>}
                        </span>
                        <small>
                          {c.ranks.map((r) => `D${r.binding.dieIndex}→R${r.binding.rank}`).join(" · ")}
                        </small>
                      </button>
                    );
                  })}
                </div>
              </div>
              {expanded ? (
                <div className="wb4-row wb4-lesson-row" data-active={current === 0 || current === 1}>
                  <div className="wb4-rail-cell">
                    <div className="wb4-rail-top">
                      <span className="wb4-rail-title">
                        <i className="wb4-step-num">1</i>正交矩阵归约
                      </span>
                      <span className="wb4-rail-time">{ms(f.totals.attention + f.totals.reduce)} ms</span>
                    </div>
                    <p className="wb4-rail-desc">
                      {f.plan.attentionName} O_proj 行切分乘加与 TP{f.role.tpSize} AllReduce 求和同步
                    </p>
                    <button type="button" className="wb4-rail-btn" onClick={() => expand(false)}>
                      收起矩阵视图 ▴
                    </button>
                  </div>
                  <MatrixLesson facts={f} op={ops[current]!} collapse={() => expand(false)} />
                </div>
              ) : (
                <Attention
                  facts={f}
                  lane={displayLane}
                  active={current}
                  causalSegment={causalSegment}
                  open={() => pickOp(0, true)}
                  openReduce={() => pickOp(1, true)}
                />
              )}
              {f.route ? (
                <ExpertBands
                  f={f}
                  active={current}
                  focus={focus}
                  causalSegment={causalSegment}
                  nextLayer={
                    layer + 1 < spec.numLayers
                      ? `L${layer + 1} ${spec.layers[layer + 1]!.mlp.kind === "moe" ? "MoE" : "Dense"} 层`
                      : spec.numMtpLayers > 0
                        ? `L${spec.numLayers} MTP / LM Head`
                        : "LM Head"
                  }
                  open={(i) => pickOp(i, !expanded || current !== i)}
                  hover={over}
                  pin={(i) => pin(i === pinned ? null : i)}
                />
              ) : (
                <div
                  className="wb4-row wb4-dense"
                  data-active={current === 2}
                  data-causal-match={causalSegment === "weight" ? "true" : undefined}
                >
                  <div className="wb4-rail-cell">
                    <div className="wb4-rail-top">
                      <span className="wb4-rail-title">
                        <i className="wb4-step-num">3</i>Dense FFN 前馈
                      </span>
                      <span className="wb4-rail-time">{ms(f.totals.ffn)} ms</span>
                    </div>
                    <p className="wb4-rail-desc">各卡对称执行 SwiGLU 前馈计算，无 Top-k 跨卡专家分派</p>
                    <button type="button" className="wb4-rail-btn" onClick={() => pickOp(2, !expanded)}>
                      {expanded ? "收起矩阵 ▴" : "查看矩阵 ▾"}
                    </button>
                  </div>
                  <div className="wb4-dense-right">
                    <div className="wb4-cols wb4-dense-cols">
                      {f.cards.map((c) => (
                        <div key={c.index}>
                          上投影 × 门控
                          <br />↓ SwiGLU
                          <br />
                          下投影
                        </div>
                      ))}
                    </div>
                    <div className="wb4-bus">
                      Dense 层各卡共用前馈权重，无跨卡路由倾斜 → 汇合残差进入{" "}
                      {layer + 1 < spec.numLayers
                        ? `L${layer + 1} ${spec.layers[layer + 1]!.mlp.kind === "moe" ? "MoE" : "Dense"}`
                        : spec.numMtpLayers > 0
                          ? `L${spec.numLayers} MTP / LM Head`
                          : "LM Head"}
                    </div>
                  </div>
                </div>
              )}
            </div>
            {!expanded && (
              <Interconnect
                replay={replay}
                fact={fact}
                selected={lane}
                choose={(i) => {
                  choose(i);
                  pin(null);
                }}
              />
            )}
          </div>
          <div className="wb4-bottom">
            <LayerCost facts={f} />
            {expanded ? <BarrierChart facts={f} /> : <ResourceTable facts={f} />}
          </div>
        </>
      ) : (
        <p className="wb2-pending">
          {step ? "正在展开本步算子时钟…" : "此时没有运行批次。可切换实例，或用顶栏单步推进。"}
        </p>
      )}
    </dialog>
  );
}

function GuideBanner({ f, layer }: { f: OperatorFacts; layer: number }) {
  const maxWaitNs = Math.max(0, ...f.cards.map((c) => f.slow.computeNs - c.computeNs));
  const maxWaitMs = ms(maxWaitNs / 1e6);
  if (!f.route) {
    return (
      <div className="wb4-guide">
        <span>
          <b>
            一图看懂 {f.cards.length} 卡如何合力算完第 {layer} 层（Dense 层 · {ms(f.criticalMs)} ms）：
          </b>
          先按 TP{f.role.tpSize} 平分注意力并做 HCCS 求和同步 → 再在各卡对称执行 Dense FFN
          前馈计算，无跨卡专家分派倾斜。
        </span>
      </div>
    );
  }
  return (
    <div className="wb4-guide">
      <span>
        <b>
          一图看懂 {f.cards.length} 卡如何合力算完第 {layer} 层（MoE 层 · {ms(f.criticalMs)} ms）：
        </b>
        先平分注意力并求和同步 → 再按词跨卡发给对应专家 →{" "}
        <em className="wb4-guide-em">
          Card {f.slow.card} 分到热点专家最多成为慢卡，其余 {f.cards.length - 1} 卡在同步线前空等最高{" "}
          {maxWaitMs} ms。
        </em>
      </span>
      <span
        className="wb4-sim-badge"
        title="热点专家分布采用固定种子教学模拟，用于展示负载不均与同步等待机制，非真机路由日志"
      >
        确定性专家热度教学推演
      </span>
    </div>
  );
}

function Attention({
  facts: f,
  lane,
  active,
  causalSegment = null,
  open,
  openReduce,
}: {
  facts: OperatorFacts;
  lane: RuntimeLane;
  active: number;
  causalSegment?: HbmCausalSegment | null;
  open: () => void;
  openReduce: () => void;
}) {
  const { totals, role, plan } = f;
  const comm = f.split.find((x) => x.key === "reduce")!.ops;
  const collective = [
    ...new Set(
      comm.map((o) => (o.commPrimitive === "allReduce" ? "AllReduce" : (o.commPrimitive ?? o.title))),
    ),
  ].join(" + ");
  const usedRatio = lane.resource.usedBlocks / Math.max(1, lane.resource.totalBlocks);
  const extraUsed = Math.round(usedRatio * 5);
  const leadReq = f.step.members[0] ? tag(f.step.members[0].reqId) : null;
  return (
    <>
      <div
        className="wb4-row wb4-attention"
        data-active={active === 0}
        data-causal-match={causalSegment === "kv" || causalSegment === "weight" ? "true" : undefined}
      >
        <div className="wb4-rail-cell">
          <div className="wb4-rail-top">
            <span className="wb4-rail-title">
              <i className="wb4-step-num">1</i>注意力并行
            </span>
            <span className="wb4-rail-time">{ms(totals.attention)} ms</span>
          </div>
          <p className="wb4-rail-desc">
            {(() => {
              const attnSpec = role.plan.spec.layers.find(
                (l) => l.attention.kind !== "linear_kda",
              )?.attention;
              const qPerRank = attnSpec
                ? Math.max(1, Math.floor(attnSpec.numHeads / Math.max(1, role.tpSize)))
                : null;
              const kvReplicated =
                attnSpec &&
                attnSpec.kind !== "mla" &&
                attnSpec.kind !== "dsa" &&
                role.tpSize > attnSpec.numKvHeads;
              return `${plan.attentionName} TP${role.tpSize} · ${
                qPerRank !== null
                  ? `每芯算 ${qPerRank} Q 头`
                  : `每卡分摊 ${f.cards[0]?.ranks.length}/${role.tpSize}`
              }${kvReplicated ? `（TP>${attnSpec.numKvHeads} KV 头复制）` : "并读写本地 KV"}`;
            })()}
          </p>
          <button type="button" className="wb4-rail-btn" data-testid="wb4-open-matrix" onClick={open}>
            展开微矩阵乘加 ▾
          </button>
        </div>
        <div className="wb4-cols wb4-attn-cols">
          {f.cards.map((c) => {
            const isSlow = !!f.route && c === f.slow;
            return (
              <div key={c.index} className="wb4-kv-cell" data-slow={isSlow}>
                <div className="wb4-kv" title={`本批写入块 ${f.written.slice(0, 16).join(" · ")}`}>
                  <div>
                    {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => {
                      if (i < 7) {
                        const id = f.pages[i];
                        return (
                          <i
                            key={i}
                            data-new={id !== undefined && f.written.includes(id)}
                            data-used={id !== undefined}
                            title={id === undefined ? "空槽" : `物理块 ${id}`}
                          />
                        );
                      }
                      const used = i - 7 < extraUsed;
                      return (
                        <i key={i} data-new={false} data-used={used} title={used ? "已占用 KV 块" : "空槽"} />
                      );
                    })}
                  </div>
                </div>
                <div className="wb4-kv-foot">
                  <span>
                    {lane.resource.usedBlocks}/{lane.resource.totalBlocks}
                  </span>
                  {leadReq && <em className="wb4-new-tag">新 {leadReq}</em>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div
        className="wb4-row wb4-reduce-row"
        data-active={active === 1}
        data-causal-match={causalSegment === "activation" ? "true" : undefined}
      >
        <div className="wb4-rail-cell wb4-rail-compact">
          <div className="wb4-rail-top">
            <span className="wb4-rail-title">
              <i className="wb4-step-num">2</i>注意力归约
            </span>
            <span className="wb4-rail-time">{ms(totals.reduce)} ms</span>
          </div>
        </div>
        <button type="button" className="wb4-bus" onClick={openReduce}>
          ⇄ HCCS TP {collective || "AllReduce"} · {f.cards.length} 卡局部注意力结果逐元素求和同步 ·{" "}
          {ms(totals.reduce)} ms ⇄
        </button>
      </div>
    </>
  );
}

function ExpertBands({
  f,
  active,
  focus,
  causalSegment = null,
  nextLayer,
  open,
  hover,
  pin,
}: {
  f: OperatorFacts;
  active: number;
  focus: number;
  causalSegment?: HbmCausalSegment | null;
  nextLayer: string;
  open: (i: number) => void;
  hover: (i: number | null) => void;
  pin: (i: number) => void;
}) {
  const { cards, route: d, totals: t } = f;
  if (!d) return null;
  const timing = cards.map((c) => barrierLabels(c.computeNs, f.slow.computeNs));
  const groups = cards.map((c) => {
    const bins = Math.max(1, Math.ceil(c.experts.length / 8));
    return Array.from({ length: Math.ceil(c.experts.length / bins) }, (_, i) => {
      const values = c.experts.slice(i * bins, (i + 1) * bins);
      return {
        start: values[0]!.id,
        end: values.at(-1)!.id,
        count: values.reduce((n, e) => n + e.count, 0),
        hot: !!f.peakExpert && values.includes(f.peakExpert),
      };
    });
  });
  const peak = Math.max(1, ...groups.flatMap((g) => g.map((b) => b.count)));
  const card = cards[focus] ?? f.slow;
  const target = ((card.index + 0.5) * 100) / cards.length;
  const flows = card.from;
  const max = Math.max(1, ...flows);
  const meanTotal = d.total / Math.max(1, cards.length);
  const diffPct = meanTotal > 0 ? Math.round(((card.total - meanTotal) / meanTotal) * 100) : 0;
  return (
    <>
      <div
        className="wb4-row wb4-dispatch"
        data-active={active === 2}
        data-causal-match={causalSegment === "activation" ? "true" : undefined}
        data-testid="wb4-dispatch"
        data-focus={card.index}
        data-tokens={d.tokens}
        data-topk={d.k}
        data-total={d.total}
      >
        <div className="wb4-rail-cell">
          <div className="wb4-rail-top">
            <span className="wb4-rail-title">
              <i className="wb4-step-num">3</i>门控路由分发
            </span>
            <span className="wb4-rail-time">{ms(t.router + t.dispatch)} ms</span>
          </div>
          <p className="wb4-rail-desc">
            Top-{d.k} Router ({ms(t.router)} ms) + {f.ep > 1 ? "All-to-All" : "本地"} 分发 ({ms(t.dispatch)}{" "}
            ms)
          </p>
        </div>
        <div className="wb4-dispatch-box">
          <div className="wb4-cols wb4-routers">
            {cards.map((c) => (
              <button
                key={c.index}
                type="button"
                data-focus={c === card}
                onMouseEnter={() => hover(c.index)}
                onMouseLeave={() => hover(null)}
                onClick={() => pin(c.index)}
              >
                Router C{c.card}
              </button>
            ))}
          </div>
          <svg className="wb4-fan" aria-hidden="true" viewBox="0 0 100 36" preserveAspectRatio="none">
            {flows.map((v, i) =>
              v > 0 ? (
                <path
                  key={cards[i]!.index}
                  data-count={v}
                  d={`M${((i + 0.5) * 100) / cards.length} 0 C${((i + 0.5) * 100) / cards.length} 20 ${target} 16 ${target} 34`}
                  fill="none"
                  stroke="var(--wb-comm)"
                  strokeOpacity={0.5 + (0.45 * v) / max}
                  strokeWidth={1.15 + (0.95 * v) / max}
                  vectorEffect="non-scaling-stroke"
                />
              ) : null,
            )}
            <circle cx={target} cy="34" r="1.6" fill="var(--wb-comm)" />
          </svg>
          <div className="wb4-dispatch-summary">
            <span>
              {num(d.tokens)} tok × Top-{d.k} = {num(d.total)} 次分派 →{" "}
              <b>
                Card {card.card} 涌入 {num(card.total)} 次 ({diffPct >= 0 ? `+${diffPct}%` : `${diffPct}%`})
              </b>
            </span>
          </div>
        </div>
      </div>
      <div
        className="wb4-row wb4-experts"
        data-active={active === 3}
        data-causal-match={causalSegment === "weight" ? "true" : undefined}
      >
        <div className="wb4-rail-cell wb4-rail-hot">
          <div className="wb4-rail-top">
            <span className="wb4-rail-title">
              <i className="wb4-step-num" data-tone="hot">
                4
              </i>
              MoE 计算同步
            </span>
            <span className="wb4-rail-time" data-tone="hot">
              {ms(t.ffn)} ms
            </span>
          </div>
          <p className="wb4-rail-desc">
            {f.ep > 1 ? `EP${f.ep}` : "TP 切分"}
            {f.shared > 0 ? ` + ${f.shared} 共享专家` : ""} · 慢卡决定全层同步耗时
          </p>
          <div className="wb4-rail-legend">
            <span>
              <i data-swatch="compute" />
              专家计算
            </span>
            <span>
              <i data-swatch="wait" />
              空等慢卡
            </span>
          </div>
        </div>
        <div className="wb4-moe-arena">
          <div className="wb4-barrier-line" aria-hidden="true" />
          <div className="wb4-barrier-pill" aria-hidden="true">
            FFN Barrier 同步线 · {ms(t.ffn)} ms
          </div>
          <div className="wb4-cols wb4-histograms">
            {cards.map((c) => {
              const isSlow = c === f.slow;
              const ratio = f.slow.computeNs > 0 ? c.computeNs / f.slow.computeNs : 1;
              const calcPct = isSlow ? 100 : Math.max(18, Math.min(96, Math.round(ratio * 100)));
              const waitPct = 100 - calcPct;
              return (
                <button
                  type="button"
                  key={c.index}
                  data-testid={`wb4-card-${c.index}`}
                  data-total={c.total}
                  data-selected={c === card}
                  data-slow={isSlow}
                  onMouseEnter={() => hover(c.index)}
                  onMouseLeave={() => hover(null)}
                  onFocus={() => hover(c.index)}
                  onBlur={() => hover(null)}
                  onClick={() => pin(c.index)}
                >
                  <b className="wb4-exp-range">
                    {c.experts.length
                      ? `E${expert(c.experts[0]!.id)}–${expert(c.experts.at(-1)!.id)}`
                      : "无路由专家"}
                  </b>
                  <span className="wb4-bar-arena">
                    {waitPct > 0 && (
                      <span className="wb4-wait-zone" style={{ height: `${waitPct}%` }}>
                        等慢卡 {timing[c.index]!.wait}ms
                      </span>
                    )}
                    <span className="wb4-compute-zone" style={{ height: `${calcPct}%` }}>
                      {isSlow && f.peakExpert && (
                        <span className="wb4-hot-tag">
                          热点 E{expert(f.peakExpert.id)} · {num(f.peakExpert.count)} 次
                        </span>
                      )}
                      <span className="wb4-hist">
                        {groups[c.index]!.map((e) => (
                          <i
                            key={e.start}
                            title={`E${expert(e.start)}–${expert(e.end)} · ${e.count} 次`}
                            data-count={e.count}
                            style={{ height: `${Math.max(12, Math.round((100 * e.count) / peak))}%` }}
                            data-hotspot={e.hot}
                          />
                        ))}
                      </span>
                    </span>
                  </span>
                  <strong>{num(c.total)} 次</strong>
                  <small>
                    {isSlow ? `满载 ${timing[c.index]!.compute} ms` : `算 ${timing[c.index]!.compute} ms`}
                  </small>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="wb4-row wb4-combine-row" data-active={active === 4}>
        <div className="wb4-rail-cell wb4-rail-compact">
          <div className="wb4-rail-top">
            <span className="wb4-rail-title">
              <i className="wb4-step-num">5</i>结果回传
            </span>
            <span className="wb4-rail-time">{ms(t.combine)} ms</span>
          </div>
        </div>
        <button type="button" className="wb4-bus wb4-combine" onClick={() => open(4)}>
          {f.ep > 1 ? "HCCS All-to-All Combine" : "本地 Combine"} 归约输出 · 汇合残差 → 进入 {nextLayer} ·{" "}
          {ms(t.combine)} ms
        </button>
      </div>
    </>
  );
}

function Interconnect({
  replay,
  fact,
  selected,
  choose,
}: {
  replay: ReplaySource;
  fact: RuntimeFactSnapshot;
  selected: RuntimeLane;
  choose: (i: number) => void;
}) {
  const pd = fact.topology === "pd";
  const hosts = pd ? fact.lanes.filter((l) => l.ld.role === "decode") : [selected];
  const lastLayer = replay.src.deployment.model.spec.numLayers - 1;
  const activeReq = selected.step?.members[0] ? tag(selected.step.members[0].reqId) : null;
  return (
    <aside className="wb2-node wb4-network">
      <h3>{pd ? "跨机互联预览" : "机内互联预览"}</h3>
      <p>{pd ? "P → D · Mooncake RDMA" : "共用 KV · 单机混部"}</p>
      <div>
        {hosts.map((l) => {
          const bindings = replay.src.deployment.rankBindings.filter((b) => b.instanceId === l.name);
          const uniquePhysicalCards = [...new Set(bindings.map((b) => `${b.physicalHostId}:${b.cardIndex}`))];
          const previewCardNums = [...new Set(bindings.map((b) => b.cardIndex))];
          const full = l.running.length >= l.resource.maxSeqs;
          return (
            <button
              key={l.ld.flatLaneIndex}
              type="button"
              data-full={full}
              onClick={() => choose(l.ld.flatLaneIndex)}
              aria-pressed={l === selected}
            >
              <span className="wb4-peer-head">
                <b>{cardLabel(l)}</b>
                <em className="wb4-peer-badge" data-full={full}>
                  {full
                    ? `${l.running.length}/${l.resource.maxSeqs} 满槽阻塞`
                    : `${l.running.length}/${l.resource.maxSeqs} 接收中`}
                </em>
              </span>
              <span>
                {uniquePhysicalCards.length} 卡 · {bindings.length} Die ·{" "}
                {l.resource.usedSeqs > l.running.length
                  ? `${l.running.length} 在跑 + ${l.resource.usedSeqs - l.running.length} 预留槽`
                  : `${l.running.length} 个在用槽位`}
              </span>
              <div>
                {previewCardNums.map((n) => (
                  <i key={n}>{n}</i>
                ))}
              </div>
              <span className="wb4-bus">机内 HCCS</span>
            </button>
          );
        })}
      </div>
      <p>
        {pd ? (
          <>
            RoCE 用于跨池 KV 交接。独立 D 实例各自执行 EP，不跨机归约。
            {activeReq && selected.ld.role === "prefill"
              ? ` 当前 ${selected.name} 算完 L${lastLayer} 后将把 ${activeReq} 的 KV 块移交至空余 D 槽。`
              : ""}
          </>
        ) : (
          "同一实例完成预填与解码，无跨机 KV 交接。"
        )}
      </p>
    </aside>
  );
}
