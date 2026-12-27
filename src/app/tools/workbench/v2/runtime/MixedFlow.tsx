import { Cpu } from "lucide-react";
import { durationOf, type RuntimeLane } from "@/sim/pareto/a3/workbenchRuntime";
import {
  batchRulerGeometry,
  STEP_TRACK_HEIGHT,
  stepRulerGeometry,
  TOKEN_TRACK_HEIGHT,
} from "@/viz2d/workbench/v2/batchRulerGeometry";
import {
  InspectButton,
  ids,
  LayerProgress,
  num,
  RequestChooser,
  RequestStream,
  type SceneProps,
  tag,
} from "./RuntimeDetails";

const pct = (v: number) => `${v * 100}%`;
function BatchBudget({ lane, highlight }: { lane: RuntimeLane; highlight?: boolean }) {
  const { step } = lane;
  const total = step?.scheduledTokens ?? 0;
  const budget = step?.tokenBudget ?? lane.ld.tokenBudget;
  const decoding = step?.members.filter((m) => m.phase === "decode") ?? [];
  const chunks = step?.members.filter((m) => m.phase !== "decode") ?? [];
  const decode = decoding.reduce((n, m) => n + m.scheduledPositions, 0);
  const prefill = chunks.reduce((n, m) => n + m.scheduledPositions, 0);
  const g = batchRulerGeometry(budget, decode, prefill);
  const first = chunks[0];
  return (
    <section className="wb2-budget-panel" data-causal-match={highlight ? "true" : undefined}>
      <h3>
        本步混合批次与 Token 预算尺（{num(total)} / {num(budget)} tok）
      </h3>
      <div className="wb2-micro">
        <span>
          <Cpu size={17} /> {decoding.length} 条 Decode · {num(decode)} tok
        </span>
        <span>
          <i className="wb2-chunk" />
          {first
            ? tag(first.reqId) +
              (chunks.length > 1 ? ` 等 ${chunks.length} 条` : "") +
              (first.phase === "rebuild" ? " 重算" : " Prefill") +
              " Chunk"
            : "无预填分块"}{" "}
          · {num(prefill)} tok
        </span>
      </div>
      <div
        className="wb2-batch-rule"
        data-testid="wb2-batch-ruler"
        data-decode={decode}
        data-prefill={prefill}
        data-budget={budget}
        style={{ height: TOKEN_TRACK_HEIGHT }}
      >
        <i data-part="decode" style={{ width: pct(g.split) }} />
        <i className="wb2-chunk" data-part="prefill" style={{ width: pct(g.prefill) }} />
        {decode > 0 && <i className="wb2-external" style={{ left: pct(g.split) }} />}
      </div>
      <div className="wb2-budget-labels">
        <span>
          0　 {num(decode)} ({(g.split * 100).toFixed(1)}%)
        </span>
        <span>
          {num(total)} tok ({(g.used * 100).toFixed(1)}%)
        </span>
      </div>
    </section>
  );
}

function StepStretch({ lane, highlight }: { lane: RuntimeLane; highlight?: boolean }) {
  const { step, previous } = lane;
  const prev = previous ? durationOf(previous) : null,
    current = step ? durationOf(step) : 0;
  const g = stepRulerGeometry(prev, current);
  const mixed =
    step?.members.some((m) => m.phase === "decode") && step.members.some((m) => m.phase !== "decode");
  const pure = previous?.members.every((m) => m.phase === "decode");
  const delta = g.delta === null ? "" : ` (${g.delta >= 0 ? "+" : ""}${g.delta.toFixed(1)} ms)`;
  return (
    <section
      className="wb2-stretch"
      data-testid="wb2-stretch"
      data-domain={g.domain}
      data-causal-match={highlight ? "true" : undefined}
    >
      <h3>
        单步耗时拉伸对照尺 <small>（同批 ITL 毛刺成因）</small>
      </h3>
      <div className="wb2-stretch-grid">
        <div />
        <div className="wb2-step-ticks">
          {g.ticks.map((n, i) => (
            <span key={n} style={{ left: pct(i / 5) }}>
              {num(n)}
              {i === 5 ? " ms" : ""}
            </span>
          ))}
        </div>
        {[previous, step].map((s, i) => {
          const duration = i ? current : prev;
          const hasPrefill = s?.members.some((m) => m.phase !== "decode");
          return (
            <div className="wb2-step-row" key={i === 0 ? "previous" : "current"}>
              <span>
                {i ? "当前" : "上一拍"}{" "}
                {s
                  ? `Step #${s.stepIndex}（${hasPrefill ? (s.members.some((m) => m.phase === "decode") ? "混批" : "预填") : "纯 Decode"}）`
                  : "—"}
              </span>
              <div
                className="wb2-step-rail"
                data-testid="wb2-step-rail"
                style={{ height: STEP_TRACK_HEIGHT }}
              >
                <i style={{ width: pct(i ? g.current - g.extra : g.previous) }} />
                {i === 1 && g.extra > 0 && (
                  <i className="wb2-stretch-extra" style={{ width: pct(g.extra) }} />
                )}
                <b style={{ left: pct(i ? g.current : g.previous) }}>
                  {duration === null ? "—" : `${duration.toFixed(1)} ms`}
                  {i === 1 && step && delta}
                </b>
              </div>
            </div>
          );
        })}
      </div>
      <p>
        {mixed && pure && g.extra > 0
          ? `同批 Decode 等待分块计算完成，步间隔拉长至 ${current.toFixed(1)} ms`
          : !step
            ? "当前无计算批次"
            : mixed
              ? "混批共用一次同步，斜线表示相对上一拍的增量。"
              : "按两拍实际时长比较，空闲间隔不计入单步。"}
      </p>
    </section>
  );
}

function Preemption({
  lane,
  seek,
  pending,
  trace,
  highlight,
}: {
  trace: SceneProps["trace"];
  lane: RuntimeLane;
  seek: SceneProps["seek"];
  pending: number[];
  highlight?: boolean;
}) {
  const p = lane.preemption;
  const e = p?.event;
  const active = e && pending.includes(e.evictedReqId);
  const rows = e
    ? [
        `剩余 ${lane.resource.totalBlocks - e.laneUsedBefore} 块 · ${tag(e.triggerReqId)} 需增 ${e.neededBlocks - e.triggerPriorBlocks} 块`,
        `挂起 ${tag(e.evictedReqId)} · 回退 KV`,
        `释放 ${num(e.evictedBlocks)} 块给调度器`,
        active
          ? "已回队列 · 等待重算"
          : p.timeMs > lane.resource.timeMs
            ? "回队列后重算 KV"
            : "已恢复 · 重算 KV 后继续",
      ]
    : ["KV 不足时触发", "选择队尾请求回退", "释放已分配的 KV 块", "回到等待队列重算"];
  return (
    <article
      className="wb2-node wb2-preempt"
      data-testid="wb2-preemption"
      data-passive={!!trace && !p}
      data-causal-match={highlight ? "true" : undefined}
    >
      <h3>{trace && p ? "④ " : ""}Preempted · 抢占释放链</h3>
      {p ? (
        <button className="wb2-jump" type="button" onClick={() => seek(p.timeMs)}>
          {active ? "当前" : p.timeMs > lane.resource.timeMs ? "后续" : "历史"} · Step #{p.stepIndex} ·
          回看抢占 ↗
        </button>
      ) : (
        <small>{trace ? `${tag(trace.request.id)} 全程未被抢占` : "尚未触发 · 调度规则"}</small>
      )}
      <ol>
        {rows.map((row, i) => (
          <li key={row}>
            {["①", "②", "③", "④"][i]}　{row}
          </li>
        ))}
      </ol>
    </article>
  );
}

function Pulse({ lane, trace }: { lane: RuntimeLane; trace: SceneProps["trace"] }) {
  const a = lane.previous ? durationOf(lane.previous) : 0,
    b = lane.step ? durationOf(lane.step) : 0;
  const extra = Math.max(0, b - a);
  const gap = extra > 0 && a > 0 ? Math.min(65, (100 * extra) / (6 * a + b)) : 0;
  return (
    <article className="wb2-node wb2-pulse">
      <h3>{trace ? (trace.request.preemptions ? "⑤ " : "④ ") : ""}输出 Token 流</h3>
      <div>{a > 0 ? `上一拍 ${a.toFixed(1)} ms` : "无上一拍"}</div>
      <div className="wb2-pulse-line" data-extended={gap > 0}>
        <span>
          {[0, 1, 2, 3].map((i) => (
            <i key={i} />
          ))}
        </span>
        <i className="wb2-stretch-extra" style={{ width: `${gap}%` }} />
        <span>
          {[4, 5, 6].map((i) => (
            <i key={i} />
          ))}
        </span>
        {lane.step && <b style={{ left: pct(lane.pct) }} />}
      </div>
      <b>
        {lane.step ? `本步间隔 ${b.toFixed(1)} ms${gap ? ` (+${extra.toFixed(1)} ms)` : ""}` : "等待调度"}
      </b>
    </article>
  );
}
export function MixedFlow(props: SceneProps) {
  const { fact, replay, seek, inspect, trace } = props;
  const lane = fact.lanes[0]!;
  const selectedPreempt = trace
    ? replay.src.preemptions.find((e) => e.event.evictedReqId === trace.request.id)
    : undefined;
  const firstWait = trace?.parts
    .filter((p) => p.kind === "ingress-waiting" || p.kind === "local-reserved")
    .reduce((sum, p) => sum + p.ms, 0);
  const { resource, step } = lane;
  const { population: g } = fact;
  const { effectiveConfig: c, hardware } = replay.src.deployment;
  const ratio = resource.usedBlocks / Math.max(1, resource.totalBlocks);
  return (
    <div className="wb2-mixed-flow" data-testid="wb2-mixed-flow">
      <div className="wb2-mixed-left">
        <article className="wb2-node">
          <header>
            <h3>请求到达流（{fact.count} 在途）</h3>
            <RequestChooser {...props} />
          </header>
          <RequestStream {...props} />
          <span>
            {g.waiting.length} + {g.running.length} + {g.preempted.length} = {fact.count} 在途请求
          </span>
        </article>
        <article className="wb2-node wb2-queue">
          <h3>{trace ? "② " : ""}vLLM 统一调度队列</h3>
          <span>
            单机 TP{c.tpSize}
            {c.enableEp ? ` · EP${replay.src.deployment.primaryPlan.inputSummary.epWorldSize}` : ""}
          </span>
          <div
            className={trace ? "wb3-stage" : undefined}
            data-hot={!!trace && ["ingress-waiting", "local-reserved"].includes(trace.worst?.kind ?? "")}
          >
            <b>Waiting 排队 · {g.waiting.length} 条</b>
            <span>
              {trace
                ? `${tag(trace.request.id)} 首词前排队 ${firstWait?.toFixed(1)} ms`
                : `${ids(g.waiting, 4)}　等待预算与 KV`}
            </span>
          </div>
          <div>
            <b>Running 混批 · {g.running.length} 条</b>
            <span>{ids(g.running, 4)}</span>
          </div>
          <div
            className="wb2-held"
            data-active={!!g.preempted.length}
            data-hot={trace?.worst?.kind === "preempted"}
          >
            <b>Preempted 挂起 · {g.preempted.length} 条</b>
            <span>{g.preempted.length ? `${ids(g.preempted)} · 待重算` : "当前无挂起请求"}</span>
          </div>
        </article>
      </div>
      <article className="wb2-node wb2-engine">
        <header>
          <h3>
            {trace ? "③ " : ""}
            {c.instanceCount > 1
              ? `多实例混部执行引擎 · ${c.instanceCount} 实例`
              : "单机混部执行引擎 · Node 0"}{" "}
            <small>
              （{hardware.totalPhysicalCards} 卡 {hardware.totalRanks} Die
              {c.dpSize > 1 ? ` · DP${c.dpSize}` : ""} · Step #{step?.stepIndex ?? "—"}）
            </small>
          </h3>
          <InspectButton lane={lane} inspect={inspect} />
        </header>
        <BatchBudget lane={lane} highlight={props.causalSegment === "activation"} />
        <StepStretch
          lane={lane}
          highlight={props.causalSegment === "weight" || props.causalSegment === "activation"}
        />
        <LayerProgress playing={props.playing} replay={replay} lane={lane} t={fact.t} wide />
        <section
          className="wb2-die-section"
          data-causal-match={props.causalSegment === "kv" ? "true" : undefined}
        >
          <b>
            {hardware.totalRanks} Die 对称 Paged KV 细槽尺（{num(resource.usedBlocks)} /{" "}
            {num(resource.totalBlocks)} 块 · {(100 * ratio).toFixed(1)}%）
          </b>
          <div className="wb2-die-tracks">
            {replay.src.deployment.rankBindings.map((rank) => (
              <span key={`${rank.instanceId}:${rank.rank}`} data-die={rank.rank}>
                {c.instanceCount > 1 ? `${rank.instanceId}·D${rank.rank}` : `D${rank.rank}`}
                <i>
                  <b style={{ width: pct(ratio) }} />
                </i>
              </span>
            ))}
          </div>
        </section>
      </article>
      <div className="wb2-mixed-right">
        <Preemption
          lane={trace ? { ...lane, preemption: selectedPreempt } : lane}
          seek={seek}
          pending={g.preempted.map((r) => r.id)}
          trace={trace}
          highlight={props.causalSegment === "kv" || props.causalSegment === "reserve"}
        />
        <Pulse lane={lane} trace={trace} />
      </div>
    </div>
  );
}
