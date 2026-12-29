import type { PdReservationFact } from "@/sim/pareto/a3/workbenchContracts";
import type { RuntimeLane } from "@/sim/pareto/a3/workbenchRuntime";
import { classifyPdHandoffWaitAt, type WorkbenchPlayableSource } from "@/sim/pareto/a3/workbenchV2Query";
import { FlowWires } from "./FlowWires";
import {
  InspectButton,
  ids,
  LayerProgress,
  num,
  RequestChooser,
  RequestStream,
  type SceneProps,
  TokenFlow,
  tag,
} from "./RuntimeDetails";

function Water({ lane, highlight }: { lane: RuntimeLane; highlight?: boolean }) {
  const { usedBlocks: used, totalBlocks: total, role } = lane.resource;
  const pct = (used / Math.max(total, 1)) * 100;
  return (
    <div
      className="wb2-water"
      data-causal-match={highlight ? "true" : undefined}
      title={`对称 Paged KV · ${used} / ${total} 块`}
    >
      <span>{role === "decode" ? "KV 占用" : "KV 水位"}</span>
      <i>
        <b style={{ width: `${pct}%` }} />
      </i>
      <span>
        {role === "decode"
          ? `${num(used)}/${num(total)} 块 (${Math.round(pct)}%)`
          : `${Math.round(pct)}% (${num(used)}/${num(total)})`}
      </span>
    </div>
  );
}

interface HandoffStateInfo {
  readonly state: "传输中" | "等 RDMA 链路" | "等 D 显存" | "等 D 空槽";
  readonly waitKind: "link-busy" | "d-kv" | "d-admission" | null;
  readonly subLabel: string | null;
  readonly gateLabel: string | null;
  readonly dockLabel: string;
}

function classifyHandoffState(
  src: WorkbenchPlayableSource,
  r: PdReservationFact,
  t: number,
): HandoffStateInfo {
  if (r.transferStartMs === null || r.transferStartMs > t) {
    const waitSpan = classifyPdHandoffWaitAt(src, r.reqId, t);
    if (waitSpan?.kind === "link-busy") {
      return {
        state: "等 RDMA 链路",
        waitKind: "link-busy",
        subLabel: "等链路释放",
        gateLabel: "链路占用",
        dockLabel: "等链路",
      };
    }
    if (waitSpan?.reasons.includes("kv") && !waitSpan.reasons.includes("sequence")) {
      return {
        state: "等 D 显存",
        waitKind: "d-kv",
        subLabel: "等 D 释块",
        gateLabel: "显存待释",
        dockLabel: "等 D 显存",
      };
    }
    return {
      state: "等 D 空槽",
      waitKind: "d-admission",
      subLabel: "堵在闸前",
      gateLabel: "满槽阻断",
      dockLabel: "等 D 槽",
    };
  }
  return {
    state: "传输中",
    waitKind: null,
    subLabel: null,
    gateLabel: null,
    dockLabel: "传输中",
  };
}

function transferLabel(src: WorkbenchPlayableSource, r: PdReservationFact, t: number) {
  return classifyHandoffState(src, r, t).state;
}
const keyOf = (l: RuntimeLane) => `${l.name}-${l.ld.lane.laneIndex}`;
function titleOf(l: RuntimeLane, props: SceneProps) {
  const cards = props.replay.src.deployment.rankBindings.filter((r) => r.instanceId === l.name);
  return (
    l.name +
    (props.fact.lanes.filter((i) => i.name === l.name).length > 1 ? ` · DP${l.ld.lane.laneIndex}` : "") +
    "（" +
    new Set(cards.map((r) => `${r.physicalHostId}:${r.cardIndex}`)).size +
    " 卡）"
  );
}

function Prefill(props: SceneProps & { lane: RuntimeLane }) {
  const { lane, inspect, replay, fact, trace } = props;
  const { step, waiting, running, handoffs } = lane;
  const selected =
    trace?.reservation?.sourceLane.instanceId === lane.name &&
    trace.reservation.sourceLane.laneIndex === lane.ld.lane.laneIndex;
  const queue =
    trace?.parts
      .filter((s) => s.kind === "ingress-waiting" || s.kind === "local-reserved")
      .reduce((s, p) => s + p.ms, 0) ?? 0;
  const wait = trace?.parts.filter((s) => s.kind === "waiting-handoff" || s.kind === "link-wait") ?? [];
  const run = trace?.parts.filter((s) => s.kind === "prefill").reduce((s, p) => s + p.ms, 0) ?? 0;
  const cards = [
    ...new Set(
      replay.src.deployment.rankBindings
        .filter((r) => r.instanceId === lane.name)
        .map((r) => `${r.physicalHostId}:${r.cardIndex}`),
    ),
  ];
  const hasWaitingHandoff = handoffs.some((h) => transferLabel(replay.src, h, fact.t) !== "传输中");
  const fullBatch = !!step && step.scheduledTokens >= lane.ld.tokenBudget;
  return (
    <article className="wb2-node wb2-prefill" data-node={keyOf(lane)} data-focus={selected}>
      <header>
        <div className="wb2-tray-head">
          <h3>Prefill {titleOf(lane, props)}</h3>
          <LayerProgress playing={props.playing} replay={replay} lane={lane} t={fact.t} pill />
        </div>
        <InspectButton lane={lane} inspect={inspect} />
      </header>
      <div className="wb2-prefill-body">
        <div className="wb2-tray-queue">
          {selected ? (
            <b
              className="wb3-stage"
              data-hot={["ingress-waiting", "local-reserved"].includes(trace.worst?.kind ?? "")}
            >
              ③ 排队 {queue.toFixed(1)} ms
            </b>
          ) : (
            <div className="wb2-bay-label">
              <span>左入口排队</span>
              <b>{waiting.length}</b>
            </div>
          )}
          <div className="wb2-q-pills" title={ids(waiting, 100)}>
            {waiting.length ? (
              <>
                {waiting.slice(0, 3).map((r) => (
                  <span key={r.id} className="wb2-q-pill">
                    {tag(r.id)}
                  </span>
                ))}
                {waiting.length > 3 && <span className="wb2-q-more">+{waiting.length - 3}</span>}
              </>
            ) : (
              <span className="wb2-bay-empty">队列空闲</span>
            )}
          </div>
          <span className="wb2-bay-meta">
            {waiting.length ? (running.length ? "等当前批释放" : "排队等下批") : "空闲可直入"}
          </span>
        </div>
        <div
          className="wb2-chip-bezel"
          data-causal-match={
            props.causalSegment === "weight" || props.causalSegment === "activation" ? "true" : undefined
          }
        >
          {selected ? (
            <b className="wb3-stage">④ 预填 {run.toFixed(1)} ms</b>
          ) : (
            <div className="wb2-chip-caption">
              <span title={ids(running, 100)}>
                {step ? (
                  <>
                    协同计算{" "}
                    <b className="wb2-batch-hi">
                      [{ids(running, 2)} · {num(step.scheduledTokens)} tok{fullBatch ? " 满批" : ""}]
                    </b>
                  </>
                ) : (
                  "空闲 · 等待请求入批"
                )}
              </span>
            </div>
          )}
          <div className="wb2-cards" data-active={!!step}>
            {cards.map((card, i) => (
              <div className="wb2-npu-chip" key={card}>
                <i>C{i}</i>
              </div>
            ))}
            {step && (
              <span className="wb2-scan-band" style={{ top: `${14 + lane.pct * 64}%` }} aria-hidden="true" />
            )}
          </div>
          <Water lane={lane} highlight={props.causalSegment === "kv" || props.causalSegment === "reserve"} />
        </div>
        <div className="wb2-tray-dock" data-blocked={hasWaitingHandoff}>
          {selected ? (
            <b className="wb3-stage" data-hot={wait.some((s) => trace.worst === s)}>
              ⑤ 交接等待
              <br />
              {wait.reduce((s, p) => s + p.ms, 0).toFixed(1)} ms
            </b>
          ) : (
            <div className="wb2-bay-label">
              <span>{hasWaitingHandoff ? "交接暂留" : "右出口交接"}</span>
              <b>{handoffs.length}</b>
            </div>
          )}
          {selected ? null : handoffs.length ? (
            <div className="wb2-dock-list">
              {handoffs.slice(0, 2).map((h) => {
                const info = classifyHandoffState(replay.src, h, fact.t);
                return (
                  <small key={h.reqId} className="wb2-dock-item" data-wait={info.waitKind !== null}>
                    {tag(h.reqId)} {info.dockLabel}
                  </small>
                );
              })}
            </div>
          ) : (
            <small className="wb2-dock-empty">
              无待交接
              {lane.lastDelivered ? (
                <>
                  <br />
                  已交 {tag(lane.lastDelivered.reqId)}
                </>
              ) : null}
            </small>
          )}
        </div>
      </div>
    </article>
  );
}

function Handoff({
  src,
  lane,
  t,
  pick,
  trace,
}: {
  src: WorkbenchPlayableSource;
  lane: RuntimeLane;
  t: number;
  pick: SceneProps["pick"];
  trace: SceneProps["trace"];
}) {
  const span = trace?.reservation;
  if (
    span &&
    trace &&
    span.sourceLane.instanceId === lane.name &&
    span.sourceLane.laneIndex === lane.ld.lane.laneIndex
  ) {
    const target = span.targetLane;
    const stage =
      span.transferEndMs !== null && t >= span.transferEndMs
        ? "历史"
        : span.transferStartMs !== null && t >= span.transferStartMs
          ? "传输中"
          : "后续";
    return (
      <div className="wb2-bridge" data-link={keyOf(lane)} data-focus="true">
        <button
          className="wb2-node"
          type="button"
          data-to={target ? `${target.instanceId}-${target.laneIndex}` : undefined}
          onClick={() => pick(span.reqId)}
        >
          <b>
            ⑥ {lane.name} → {target?.instanceId ?? "—"} · {tag(span.reqId)}
          </b>
          <span>
            {stage} · {span.payloadTargetBlocks ?? span.sourceBlocks} 块 ·{" "}
            {((span.transferEndMs ?? 0) - (span.transferStartMs ?? 0)).toFixed(2)} ms
          </span>
        </button>
      </div>
    );
  }
  const { handoffs, lastDelivered } = lane;
  const items = handoffs.length ? handoffs : lastDelivered ? [lastDelivered] : [];
  return (
    <div className="wb2-bridge" data-link={keyOf(lane)}>
      {items.slice(0, 2).map((r) => {
        const done = r.transferEndMs !== null && r.transferEndMs <= t;
        const info = done ? null : classifyHandoffState(src, r, t);
        const state = done ? "已入 D 池" : info!.state;
        const active = !done && info!.waitKind === null;
        const target =
          r.targetLane && r.targetReserveMs !== null && r.targetReserveMs <= t ? r.targetLane : null;
        return (
          <button
            type="button"
            key={r.reqId}
            className="wb2-node"
            data-history={done}
            data-wait={!done && !active}
            data-wait-kind={!done && !active ? (info!.waitKind ?? undefined) : undefined}
            data-active={active}
            data-to={target ? `${target.instanceId}-${target.laneIndex}` : undefined}
            onClick={() => pick(r.reqId)}
          >
            {done ? (
              <span className="wb2-rdma-done">
                <b>
                  {tag(r.reqId)} {target ? `→ ${target.instanceId}` : ""} 已入 D 池
                </b>
                <small>已完成 · 不重复计数</small>
              </span>
            ) : active ? (
              <span className="wb2-rdma-flow">
                <span className="wb2-rdma-head">
                  <b>{target ? `→ Decode ${target.instanceId}` : "RDMA 管道"}</b>
                  <em>● 畅通</em>
                </span>
                <span className="wb2-rdma-track">
                  <span className="wb2-rdma-pill">
                    {tag(r.reqId)} · {num(r.payloadTargetBlocks ?? r.sourceBlocks)} 块 ·{" "}
                    {((r.transferEndMs ?? t) - r.transferStartMs!).toFixed(1)} ms
                  </span>
                </span>
                <span className="wb2-rdma-foot">
                  <span>零拷贝直写显存</span>
                  <b>传输中</b>
                </span>
              </span>
            ) : (
              <span className="wb2-rdma-jam">
                <span className="wb2-rdma-jam-info">
                  <b>{tag(r.reqId)} KV 包</b>
                  <span>
                    {num(r.sourceBlocks)} 块 · {info!.subLabel}
                  </span>
                  <small>{state}（P 侧暂留 KV）</small>
                </span>
                <span className="wb2-rdma-gate" aria-hidden="true">
                  <span>{info!.gateLabel}</span>
                </span>
              </span>
            )}
          </button>
        );
      })}
      {items.length > 2 && <small className="wb2-bridge-more">另有 {items.length - 2} 条待交接</small>}
      {!items.length && <small className="wb2-bridge-more">等待 Prefill 完成</small>}
    </div>
  );
}

function Decode(props: SceneProps & { lane: RuntimeLane }) {
  const { lane, inspect, replay, trace, fact } = props;
  const target = trace?.reservation?.targetLane;
  const selected = !!trace && target?.instanceId === lane.name && target.laneIndex === lane.ld.lane.laneIndex;
  const { resource, step, running } = lane;
  const active = new Set(running.map((r) => r.id));
  const full = running.length >= resource.maxSeqs;
  const receivingLeases = resource.activeSlotLeases.filter((l) => !active.has(l.reqId));
  const delta =
    step && step.members.some((m) => m.phase === "decode") ? step.frameEndMs - step.startMs : null;
  const cards = [
    ...new Set(
      replay.src.deployment.rankBindings
        .filter((r) => r.instanceId === lane.name)
        .map((r) => `${r.physicalHostId}:${r.cardIndex}`),
    ),
  ];
  return (
    <article className="wb2-node wb2-decode" data-node={keyOf(lane)} data-focus={selected} data-full={full}>
      <header>
        <div className="wb2-tray-head">
          <h3>
            {selected ? "⑦ " : ""}Decode {titleOf(lane, props)}
          </h3>
          <span
            className="wb2-slot-badge"
            data-state={full ? "full" : receivingLeases.length ? "receiving" : "open"}
          >
            {full
              ? `${running.length}/${resource.maxSeqs} 满载 · 无空位接入`
              : receivingLeases.length
                ? `${running.length}/${resource.maxSeqs} 在跑 · 正接 ${tag(receivingLeases[0]!.reqId)}`
                : `${running.length}/${resource.maxSeqs} 在跑 · 余 ${resource.maxSeqs - running.length} 空位`}
          </span>
        </div>
        <InspectButton lane={lane} inspect={inspect} />
      </header>
      <div className="wb2-decode-body">
        <div>
          <div
            className="wb2-seats"
            data-full={full}
            data-owners={resource.activeSlotLeases.map((s) => `${s.slotIndex}=${s.reqId}`).join(",")}
          >
            {Array.from({ length: resource.maxSeqs }, (_, index) => index).map((i) => {
              const item = resource.activeSlotLeases.find((l) => l.slotIndex === i);
              const state = item ? (active.has(item.reqId) ? "active" : "reserved") : "empty";
              return (
                <i
                  key={i}
                  data-state={state}
                  title={item ? tag(item.reqId) : "空槽"}
                  data-selected={!!item && item.reqId === trace?.request.id}
                >
                  {state === "reserved" && item ? tag(item.reqId) : null}
                </i>
              );
            })}
          </div>
          <div className="wb2-chip-pulse">
            <div className="wb2-mini-chips" aria-hidden="true">
              {cards.map((card) => (
                <span key={card} data-active={!!step} />
              ))}
            </div>
            <span className="wb2-pulse-text">
              {delta !== null ? (
                <>
                  每 <b>{delta.toFixed(1)} ms</b> 齐吐 1 词
                </>
              ) : (
                `${cards.length} 卡待命`
              )}
            </span>
            <LayerProgress playing={props.playing} replay={replay} lane={lane} t={fact.t} compact />
          </div>
          <Water lane={lane} highlight={props.causalSegment === "kv" || props.causalSegment === "reserve"} />
        </div>
        {selected ? (
          <div className="wb3-stage wb3-output" data-hot={trace.worst?.kind === "decode-reserved"}>
            <TokenFlow lane={lane} t={fact.t} playing={props.playing} request={trace.request} />
            <b>{trace.request.outputTokens} tok · 全程</b>
            <span>{trace.tpot === null ? "单词" : `${trace.tpot.toFixed(2)} ms/tok`}</span>
            <small>
              等调度 {(trace.parts.find((s) => s.kind === "decode-reserved")?.ms ?? 0).toFixed(1)} ms
            </small>
          </div>
        ) : (
          <TokenFlow lane={lane} t={fact.t} playing={props.playing} />
        )}
      </div>
    </article>
  );
}

export function PdFlow(props: SceneProps) {
  const { fact, replay, trace } = props;
  const pre = fact.lanes.filter((l) => l.ld.role === "prefill"),
    dec = fact.lanes.filter((l) => l.ld.role === "decode");
  const gatewayPolicy = replay.src.deployment.effectiveConfig.pdGatewayPolicy;
  const motor = gatewayPolicy === "motor-kv-aware";
  const roundRobin = gatewayPolicy === "round-robin-proxy";
  const allHandoffs = pre.flatMap((l) => l.handoffs);
  const jamCount = allHandoffs.filter((h) => transferLabel(replay.src, h, fact.t) !== "传输中").length;
  const activeCount = allHandoffs.length - jamCount;
  const decSeats = dec[0]?.resource.maxSeqs ?? 10;
  const signature = pre
    .map((l) =>
      [
        l.handoffs.map((r) => `${r.reqId}:${r.targetReserveMs !== null && r.targetReserveMs <= fact.t}`),
        l.lastDelivered?.reqId,
      ].join(),
    )
    .join("|");
  const prefillRole = replay.src.deployment.roles.find((r) => r.role === "prefill");
  const decodePlanSummary = replay.src.deployment.decodePlan?.inputSummary;
  const pCardsPerHost = Math.max(
    1,
    Math.round((prefillRole?.cardsPerInstance ?? 8) / Math.max(1, prefillRole?.nodesPerInstance ?? 1)),
  );
  return (
    <div className="wb2-pd-flow" data-testid="wb2-pd-flow">
      <FlowWires
        redrawKey={`${signature}:${props.focus}:${trace ? `${fact.arrived}:${fact.completed}` : ""}`}
      />
      <h3 className="wb2-col-head">
        <span>
          <i className="wb2-step-num">1</i>请求进入 &amp; 智能选路
        </span>
        <small>{fact.count} 在途</small>
      </h3>
      <h3 className="wb2-col-head">
        <span>
          <i className="wb2-step-num">2</i>Prefill 预填实例池 · {new Set(pre.map((l) => l.name)).size} 台
        </span>
        <small>俯视 {pCardsPerHost} 卡托盘 · 算完预填即移交 KV</small>
      </h3>
      <h3 className="wb2-col-head">
        <span>
          <i className="wb2-step-num">3</i>Mooncake RDMA
        </span>
        <small data-warn={jamCount > 0}>
          {jamCount > 0
            ? `${jamCount} 堵车 · ${activeCount} 传输`
            : activeCount > 0
              ? `${activeCount} 传输中`
              : "通道空闲"}
        </small>
      </h3>
      <h3 className="wb2-col-head">
        <span>
          <i className="wb2-step-num">4</i>Decode 解码实例池 · {new Set(dec.map((l) => l.name)).size} 台
        </span>
        <small>{decSeats} 席位槽 + 流式吐词</small>
      </h3>
      <div className="wb2-intake">
        <RequestStream {...props} />
        <div className="wb2-node wb2-proxy">
          <h3>
            Proxy /<br />
            {motor ? "MindIE Motor" : roundRobin ? "轮询网关" : "兼容贪心"}
          </h3>
          {trace ? (
            <b className="wb3-stage">② 选路 {trace.request.assignedInstanceId}</b>
          ) : (
            <span className="wb2-proxy-policy">
              {motor
                ? "按准入、队列轻重与 KV 水位智能分流"
                : roundRobin
                  ? "Round Robin · 轮询依次分发至各 P 实例"
                  : "缺省兼容贪心 · 按空闲/容量即时分发至各 P 实例"}
            </span>
          )}
          {pre.map((l) => (
            <div key={keyOf(l)}>
              <span>→ {l.name}</span>
              <b>
                排队 {l.waiting.length} · 运行 {l.running.length}
              </b>
            </div>
          ))}
        </div>
        <small title="点击请求聚焦路径">
          到达 {fact.arrived} · 完成 {fact.completed} · <RequestChooser {...props} />
        </small>
      </div>
      <div className="wb2-stack">
        {pre.map((l) => (
          <Prefill key={keyOf(l)} lane={l} {...props} />
        ))}
      </div>
      <div className="wb2-stack">
        {pre.map((l) => (
          <Handoff key={keyOf(l)} src={replay.src} lane={l} t={fact.t} pick={props.pick} trace={trace} />
        ))}
      </div>
      <div className="wb2-stack wb2-d-pool">
        {dec.map((l) => (
          <Decode key={keyOf(l)} lane={l} {...props} />
        ))}
        {dec.length >= 2 && (
          <span className="wb2-roce">
            ↕ RoCE · 跨机 KV 交接　|　D 池独立{" "}
            {decodePlanSummary?.enableEp
              ? `EP${decodePlanSummary.epWorldSize}`
              : `TP${decodePlanSummary?.tpSize ?? 1}`}{" "}
            ↕
          </span>
        )}
      </div>
    </div>
  );
}
