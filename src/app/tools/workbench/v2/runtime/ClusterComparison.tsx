import { ArrowRight, Cable, Cpu, ListOrdered, Network, Send, Server, Timer } from "lucide-react";
import { useMemo } from "react";
import {
  type ABComparisonSnapshot,
  bottleneckClock,
  type Divergence,
  type Pair,
  waitingForDecode as queueAt,
} from "@/sim/pareto/a3/workbenchComparison";
import {
  type RequestMetrics,
  type RequestSegment,
  requestMetrics,
} from "@/sim/pareto/a3/workbenchRequestMetrics";
import { type RuntimeLane, representativeClock, runtimeFacts } from "@/sim/pareto/a3/workbenchRuntime";
import { classifyPdHandoffWaitAt } from "@/sim/pareto/a3/workbenchV2Query";
import { FlowWires } from "./FlowWires";
import { RequestComparisonTracks, useBaseline } from "./RequestTrace";
import { num, tag } from "./RuntimeDetails";
import type { ReplaySource } from "./useRuntimeSweep";

const sec = (ms: number) => `${+(ms / 1000).toFixed(2)}s`;

function Slots({ lane, single }: { lane: RuntimeLane; single: boolean }) {
  const { resource: r } = lane;
  const used = new Set(r.activeSlotLeases.map((s) => s.slotIndex));
  const count = used.size || lane.running.length;
  const full = count >= r.maxSeqs;
  const n = Math.min(64, r.maxSeqs);
  return (
    <div className="wb5-slots" data-full={full} data-count={count} data-capacity={r.maxSeqs}>
      <div>
        <b>
          {lane.name}
          {r.lane.laneIndex > 0 ? ` · L${r.lane.laneIndex}` : ""}　{count}/{r.maxSeqs} 槽
        </b>
        {full && <span>● 满槽</span>}
      </div>
      <div
        className="wb5-cells"
        data-dense={n > 32}
        style={{ gridTemplateColumns: `repeat(${Math.min(n, single && n <= 16 ? 8 : 16)},1fr)` }}
        title={n < r.maxSeqs ? "仅展示前 64 个槽位" : undefined}
      >
        {Array.from({ length: n }, (_, i) => i).map((i) => (
          <i key={i} data-filled={used.size ? used.has(i) : i < count} />
        ))}
      </div>
    </div>
  );
}
function Snapshot({
  side,
  run,
  name,
  t,
  budget,
}: {
  side: "A" | "B";
  run: ReplaySource;
  name: string;
  t: number;
  budget: boolean;
}) {
  const src = run.src;
  const fact = runtimeFacts(src, t);
  const pd = src.topology === "pd";
  const from = fact.lanes.filter((l) => l.ld.role !== "decode");
  const to = pd ? fact.lanes.filter((l) => l.ld.role === "decode") : from;
  const waiting = queueAt(src, t);
  const linkWaitCount = pd
    ? waiting.filter((p) => classifyPdHandoffWaitAt(src, p.reqId, t)?.kind === "link-busy").length
    : 0;
  const dBlockCount = waiting.length - linkWaitCount;
  const average = waiting.reduce((s, p) => s + t - p.prefillEndMs, 0) / Math.max(1, waiting.length);
  const active = from.flatMap((l) => l.step?.members.filter((m) => m.phase !== "decode") ?? []);
  const member = active[0];
  const remaining =
    member?.phase === "prefill"
      ? Math.max(0, src.requests[member.reqId]!.inputTokens - member.processedAfter)
      : null;
  const busy = to.some((l) => l.resource.activeSlotLeases.length >= l.resource.maxSeqs);
  const d = src.deployment;
  const showTokens = budget || !pd;
  const tokens = from.reduce((s, l) => s + (l.step?.scheduledTokens ?? 0), 0);
  return (
    <section data-side={side} className="wb5-snapshot" data-testid={`wb5-topology-${side}`} data-clock={t}>
      <h3>
        {side === "A" ? "基准 A" : "实验 B"}（{name}）
        <span>
          {d.hardware.totalNodes} 台 · {d.hardware.totalPhysicalCards} 卡 ·{" "}
          {pd ? `${d.effectiveConfig.prefillInstances}P + ${d.effectiveConfig.decodeInstances}D` : "混部"}
        </span>
      </h3>
      <div className="wb5-map">
        <FlowWires comparison key={`${from.length}-${to.length}`} />
        <div className="wb5-nodes">
          {from.slice(0, 5).map((l, i) => (
            <b key={l.ld.flatLaneIndex}>
              {l.name}
              {i === 4 && from.length > 5 ? ` +${from.length - 5}` : ""}
              <small>{l.step ? `${num(l.step.scheduledTokens)} tok` : "空闲"}</small>
              {showTokens && l.step && (
                <i className="wb5-chunks" title={`批预算 ${num(l.step.tokenBudget)} tok`}>
                  <i
                    style={{
                      width: `${100 * Math.min(1, l.step.scheduledTokens / Math.max(1, l.step.tokenBudget))}%`,
                    }}
                  />
                </i>
              )}
            </b>
          ))}
        </div>
        <div
          className="wb5-gate"
          data-pressure={waiting.length > 0 || (!pd && fact.population.preempted.length > 0)}
        >
          {showTokens ? (
            <>
              <strong>
                {member
                  ? `${tag(member.reqId)} · ${num(member.scheduledPositions)} tok`
                  : tokens
                    ? "Decode"
                    : "等待下一批"}
              </strong>
              <span>
                {pd ? "P 池" : "混批"} · 本步 {num(tokens)} tok
              </span>
              {remaining != null && (
                <small>{remaining ? `下批继续 · 余 ${num(remaining)} tok` : "本批完成预填"}</small>
              )}
            </>
          ) : (
            <>
              <strong>
                {waiting.length ? (dBlockCount > 0 ? "待交接 KV 积压" : "RDMA 链路排队") : "Mooncake KV 交接"}
              </strong>
              <span>
                {waiting.length
                  ? dBlockCount > 0 && linkWaitCount > 0
                    ? `${dBlockCount} 等 D 准入 · ${linkWaitCount} 等链路`
                    : dBlockCount > 0
                      ? `${dBlockCount} 条等 D 准入 · 均等 ${sec(average)}`
                      : `${linkWaitCount} 条等链路 · 均等 ${sec(average)}`
                  : `等槽 0 条 · 在途 ${fact.population.handoff.length} 条`}
              </span>
            </>
          )}
        </div>
        <div className="wb5-dest">
          {to.slice(0, 4).map((l) => (
            <Slots lane={l} single={to.length === 1} key={l.ld.flatLaneIndex} />
          ))}
        </div>
      </div>
      <footer>
        <span>
          排队 {fact.population.waiting.length} ·{" "}
          {pd
            ? `预填 ${fact.population.prefill.length} · 交接 ${fact.population.handoff.length}`
            : `混批 ${fact.population.running.length} · 挂起 ${fact.population.preempted.length}`}
        </span>
        <b>
          {pd ? (busy ? "Decode 满槽" : "Decode 可接入") : "统一调度"} · {to.length} 路 · 累计抢占{" "}
          {src.preemptions.filter((p) => p.timeMs <= t).length} 次
        </b>
      </footer>
    </section>
  );
}
function detail(d: Divergence["a"]) {
  if (!d) return "未调度";
  return `${d.lane} ${d.tokens === null ? d.action : `${num(d.tokens)} tok`} @ ${sec(d.at)}`;
}

function explain({ a, b, id }: Divergence) {
  if (
    a?.action === "prefill" &&
    b?.action === "prefill" &&
    a.lane === b.lane &&
    a.tokens !== b.tokens &&
    Math.abs(a.at - b.at) < 1e-6
  ) {
    const chunk = (d: NonNullable<Divergence["a"]>) =>
      `${num(d.tokens!)} tok${d.remaining ? `（余 ${num(d.remaining)} tok）` : "（预填完成）"}`;
    return `${tag(id)} · ${a.lane} 预填分块　A ${chunk(a)} → B ${chunk(b)}`;
  }
  return `${tag(id)}　A ${detail(a)}　→　B ${detail(b)}`;
}

interface SnapshotProps {
  a: ReplaySource;
  b: ReplaySource;
  snap: ABComparisonSnapshot;
  nameA: string;
  nameB: string;
  variable: string;
  frame: number | null;
  seek: (v: number) => void;
  clock: number | null;
}
export function ClusterComparison({ a, b, snap, nameA, nameB, variable, frame, seek, clock }: SnapshotProps) {
  const { first } = snap;
  const end = Math.max(a.src.playbackEndMs, b.src.playbackEndMs);
  const initial = useMemo(
    () =>
      clock ?? (variable === "ratio" ? bottleneckClock(a.src, b.src) : null) ?? representativeClock(a.src),
    [a, b, clock, variable],
  );
  const t = frame ?? Math.min(end, Math.max(initial, first?.at ?? 0));
  const at = first?.at;
  const pct = (v: number) => `${(100 * v) / Math.max(end, 1)}%`;
  return (
    <div className="wb5-cluster">
      <div className="wb5-topologies">
        <Snapshot side="A" run={a} name={nameA} t={t} budget={variable === "budget"} />
        <Snapshot side="B" run={b} name={nameB} t={t} budget={variable === "budget"} />
      </div>
      <div className="wb5-diverge" data-testid="wb5-divergence" data-at={at} data-clock={t}>
        <div>
          <b>首次运行分歧</b>
          <span>{at == null ? "决策一致" : sec(at)}</span>
          {at !== 0 && "0s"}
          <label>
            <input
              type="range"
              aria-label="A/B 同步时钟"
              min={0}
              max={end}
              step="any"
              value={t}
              onChange={(e) => seek(+e.target.value)}
            />
            {at != null && <i style={{ left: pct(at) }} />}
          </label>
          当前 {sec(t)}
        </div>
        <div>
          <span>{first ? explain(first) : "两侧共同请求未发现调度分歧"}</span>
          <button
            className="wb2-plain"
            type="button"
            disabled={!first}
            onClick={() => first && seek(first.at)}
          >
            点击回放分歧帧
          </button>
        </div>
      </div>
    </div>
  );
}

type Phase = RequestSegment["kind"];
function TracePipeline({
  metrics,
  source,
  side,
  slow,
  delta,
}: {
  metrics: RequestMetrics;
  source: ReplaySource;
  side: "A" | "B";
  slow: Phase | undefined;
  delta: number;
}) {
  const { request: r, ttft, parts } = metrics;
  const c = source.src.deployment.effectiveConfig;
  const pd = c.topology === "pd";
  const p = r.assignedInstanceId,
    d = r.decodeInstanceId ?? p;
  const ms = (v: number) =>
    `${v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ms`;
  const time = (...kinds: Phase[]) => parts.reduce((sum, t) => sum + (kinds.includes(t.kind) ? t.ms : 0), 0);
  const nodes: { icon: typeof Cpu; name: string; kinds: Phase[]; detail?: string }[] = [
    {
      icon: Send,
      name: `${side === "A" ? "基准 A" : "实验 B"} · ${tag(r.id)}`,
      kinds: [],
      detail: `${num(r.inputTokens)} tok`,
    },
    {
      icon: Network,
      name: pd
        ? c.pdGatewayPolicy === "motor-kv-aware"
          ? "Motor 选路"
          : c.pdGatewayPolicy === "round-robin-proxy"
            ? "Proxy 轮询"
            : "兼容贪心选路"
        : "vLLM 入口",
      kinds: ["gateway", "ingress-waiting", "other"],
    },
    { icon: ListOrdered, name: `${p} · 等批预算`, kinds: ["local-reserved", "preempted"] },
    { icon: Cpu, name: `${p} · 预填`, kinds: ["prefill", "rebuild", "waiting-peer"] },
    { icon: Cable, name: pd ? "Mooncake RDMA" : "本机交接", kinds: ["transferring", "link-wait"] },
    { icon: Server, name: `${d} · 解码`, kinds: ["waiting-handoff", "decode-reserved", "decode"] },
    { icon: Timer, name: "首词 TTFT", kinds: [], detail: ms(ttft) },
  ];
  return (
    <div data-trace-side={side} data-ttft={ttft}>
      {nodes.map(({ name, icon: Icon, kinds, detail }, i) => {
        const active = side === "B" && slow !== undefined && kinds.includes(slow) && delta > 0;
        const values = kinds.filter((k) => time(k) > 0);
        return (
          <div
            key={name}
            className="wb5-station"
            data-slow={active}
            data-phase={active ? slow : undefined}
            data-duration={time(...kinds)}
            data-delta={active ? delta : undefined}
          >
            {i > 0 && <ArrowRight size={16} className="wb5-connector" aria-hidden />}
            <b>
              <Icon size={15} aria-hidden />
              {name}
            </b>
            <strong>{detail ?? ms(time(...kinds))}</strong>
            {active && (
              <em>
                +{ms(delta)} · {parts.find((t) => t.kind === slow)?.label}
              </em>
            )}
            {(values.length > 1 ||
              (values.length === 1 && values[0] !== kinds[0] && values[0] !== "decode")) && (
              <small>
                {values.map((k) => (
                  <span key={k}>
                    {parts.find((t) => t.kind === k)?.label} {ms(time(k))}
                  </span>
                ))}
              </small>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function PairedTrace({
  a,
  b,
  pair,
  back,
}: {
  a: ReplaySource;
  b: ReplaySource;
  pair: Pair;
  back: () => void;
}) {
  const left = useMemo(() => requestMetrics(a.src, pair.a), [a, pair]);
  const right = useMemo(() => requestMetrics(b.src, pair.b), [b, pair]);
  const ref = useBaseline(a, left);
  const groups = [...new Set([...left.parts, ...right.parts].map((p) => p.kind))]
    .map((kind) => {
      const total = (m: typeof left) => m.parts.filter((s) => s.kind === kind).reduce((t, s) => t + s.ms, 0);
      return {
        kind,
        label: [...left.parts, ...right.parts].find((s) => s.kind === kind)!.label,
        a: total(left),
        b: total(right),
      };
    })
    .sort((x, y) => y.b - y.a - (x.b - x.a));
  return (
    <section className="wb5-trace" data-testid="wb5-trace" data-key={pair.sourceKey}>
      <div className="wb3-strip">
        <b>
          ◎ 当前追踪请求 {tag(pair.a.id)} · 输入 {num(pair.a.inputTokens)} tok / 输出{" "}
          {num(pair.a.outputTokens)} tok
        </b>
        <span>首词增加 {pair.delta.toFixed(1)} ms</span>
        <button type="button" className="wb2-plain" onClick={back}>
          退出双轨追踪
        </button>
      </div>
      <div className="wb5-trace-path">
        <TracePipeline metrics={left} source={a} side="A" slow={undefined} delta={0} />
        <TracePipeline
          metrics={right}
          source={b}
          side="B"
          slow={groups[0]?.kind}
          delta={groups[0] ? groups[0].b - groups[0].a : 0}
        />
      </div>
      <div className="wb5-trace-body">
        <div>
          <h3>{tag(pair.a.id)} 分段耗时甘特尺 × AISBench 指标口径映射</h3>
          <RequestComparisonTracks
            reference={ref && typeof ref !== "string" ? { label: "C=1 空载基准", metrics: ref } : null}
            comparison={{ metrics: left, label: "基准 A" }}
            active={{ metrics: right, label: "实验 B" }}
            pending={typeof ref === "string" ? ref : "计算空载基准…"}
          />
        </div>
        <aside>
          <h3>首词长尾分解 · B − A</h3>
          {groups.map((g) => (
            <p key={g.kind}>
              <span>{g.label}</span>
              <b data-worse={g.b > g.a}>
                {g.b > g.a ? "+" : ""}
                {(g.b - g.a).toFixed(1)} ms
              </b>
            </p>
          ))}
          <p>
            端到端 E2EL
            <b>
              {(left.e2e / 1000).toFixed(2)} → {(right.e2e / 1000).toFixed(2)} s
            </b>
          </p>
          {groups[0] && (
            <div>
              最大增量来自{groups[0].label}，增加 {(groups[0].b - groups[0].a).toFixed(1)}{" "}
              ms。各轨使用同一请求发送时刻作为零点。
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
