import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { locateStepOperationAt } from "@/sim/pareto/a3/stepLayerClock";
import type { RequestLifecycleV2 } from "@/sim/pareto/a3/workbenchContracts";
import type { RequestMetrics } from "@/sim/pareto/a3/workbenchRequestMetrics";
import type { RuntimeFactSnapshot, RuntimeLane } from "@/sim/pareto/a3/workbenchRuntime";
import type { HbmCausalSegment } from "../deploy/causalHover";
import { type ReplaySource, useLayerClock } from "./useRuntimeSweep";

export interface SceneProps {
  replay: ReplaySource;
  fact: RuntimeFactSnapshot;
  focus: number | null;
  trace: RequestMetrics | null;
  playing: boolean;
  causalSegment?: HbmCausalSegment | null;
  pick: (id: number) => void;
  inspect: (lane: RuntimeLane) => void;
  seek: (time: number) => void;
}
export const num = (n: number) => n.toLocaleString("en-US");
export const tag = (id: number) => `#${String(id + 1).padStart(2, "0")}`;
export const tokShort = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${n}t`);
export function ids(rs: readonly RequestLifecycleV2[], max = 2) {
  return rs.length
    ? rs
        .slice(0, max)
        .map((r) => tag(r.id))
        .join(" ") + (rs.length > max ? " …" : "")
    : "—";
}
export function RequestStream({
  fact,
  focus,
  pick,
  replay,
}: Pick<SceneProps, "fact" | "focus" | "pick" | "replay">) {
  const mixed = fact.topology === "mixed";
  const limit = mixed ? 7 : 6;
  const list = [...fact.inFlight].sort((a, b) => a.arrivalMs - b.arrivalMs || a.id - b.id);
  const subset = list.slice(-limit);
  const pinned = replay.src.requests.find((r) => r.id === focus);
  if (pinned && !subset.includes(pinned)) {
    if (subset.length === limit) subset.shift();
    subset.unshift(pinned);
  }
  const maxInput = Math.max(1, ...subset.map((r) => r.inputTokens));
  return (
    <div className="wb2-requests" data-testid="wb2-requests">
      {subset.map((r, i) => (
        <button
          type="button"
          key={r.id}
          aria-pressed={focus === r.id}
          data-gap={i > 0 && r.id !== subset[i - 1]!.id + 1}
          data-arriving={fact.t - r.arrivalMs < 160}
          onClick={() => pick(r.id)}
          title={`${tag(r.id)} · ${(r.arrivalMs / 1000).toFixed(3)}s 到达 · 输入 ${r.inputTokens} tok / 输出 ${r.outputTokens} tok`}
        >
          {mixed ? (
            <>
              {focus === r.id ? "① " : ""}
              {tag(r.id)}
            </>
          ) : (
            <>
              <span className="wb2-req-top">
                <b>
                  {focus === r.id ? "① " : ""}
                  {tag(r.id)}
                </b>
                {focus !== r.id && <small>{tokShort(r.inputTokens)}</small>}
              </span>
              <span className="wb2-req-bar" aria-hidden="true">
                <i style={{ width: `${Math.max(18, Math.round((r.inputTokens / maxInput) * 100))}%` }} />
              </span>
            </>
          )}
        </button>
      ))}
      {!list.length && !pinned && <small>当前空闲</small>}
    </div>
  );
}

export function RequestChooser({ replay, pick, focus }: Pick<SceneProps, "replay" | "pick" | "focus">) {
  return (
    <select
      className="wb3-choose"
      aria-label="追踪任意请求"
      value={focus ?? ""}
      onChange={(e) => pick(Number(e.target.value))}
    >
      <option disabled value="">
        追踪请求
      </option>
      {replay.src.requests.map((r) => (
        <option key={r.id} value={r.id}>
          {tag(r.id)}
          {focus === r.id ? "" : ` · ${r.inputTokens} → ${r.outputTokens} tok`}
        </option>
      ))}
    </select>
  );
}
export function LayerProgress({
  replay,
  lane,
  t,
  playing,
  wide = false,
  pill = false,
  compact = false,
}: {
  replay: ReplaySource;
  lane: RuntimeLane;
  t: number;
  playing: boolean;
  wide?: boolean;
  pill?: boolean;
  compact?: boolean;
}) {
  const clock = useLayerClock(replay, lane, { active: !playing, playing: false });
  const n = replay.src.deployment.model.spec.numLayers;
  const current =
    !playing && clock && lane.step && clock.operations.length
      ? locateStepOperationAt(clock, t - lane.step.startMs).layer
      : null;
  const label = !lane.step
    ? "空闲"
    : current
      ? `L${current.layerIndex}/${n}${!compact && replay.src.deployment.model.spec.layers[current.layerIndex]?.mlp.kind === "moe" ? " MoE" : ""}`
      : `本步 ${Math.round(lane.pct * 100)}%`;
  // A decode step can finish in a few frames. Sample only the text during
  // playback, keeping the rail, pauses and single steps on the actual clock.
  const latest = useRef(label);
  const [displayed, display] = useState(label);
  useEffect(() => {
    latest.current = label;
  }, [label]);
  useEffect(() => {
    if (!playing) return;
    display(latest.current);
    const timer = setInterval(() => display(latest.current), 160);
    return () => clearInterval(timer);
  }, [playing]);
  const shown = playing ? displayed : label;
  return (
    <div className="wb2-progress" data-wide={wide} data-pill={pill}>
      <span>
        {wide ? "层进度 " : pill ? (lane.step ? "扫过 " : "") : compact ? "" : "当前 "}
        {shown}
      </span>
      {wide && <small>L0</small>}
      <i>
        <b style={{ width: `${lane.pct * 100}%` }} />
      </i>
      {wide && <small>L{n - 1}</small>}
    </div>
  );
}

export function InspectButton({ inspect, lane }: Pick<SceneProps, "inspect"> & { lane: RuntimeLane }) {
  return (
    <button type="button" className="wb2-plain" onClick={() => inspect(lane)}>
      <Search size={13} /> 卡内层计算
    </button>
  );
}

/** Show only already-emitted tokens. Their travel follows the replay clock. */
export function TokenFlow({
  lane,
  t,
  playing,
  request,
}: {
  lane: RuntimeLane;
  t: number;
  playing: boolean;
  request?: RequestLifecycleV2;
}) {
  return (
    <div className="wb2-token-flow">
      {!request && (
        <div className="wb2-token-head">
          <b>输出 Token 流</b>
          {lane.running.length > 0 && <span>持续吐词</span>}
        </div>
      )}
      {(request ? [request] : lane.running.slice(0, 3)).map((r) => {
        const emitted = request ? r.writeTimestampsMs : r.writeTimestampsMs.filter((v) => v <= t);
        const tokens = emitted.slice(-6);
        const cadence = tokens.length > 1 ? (tokens.at(-1)! - tokens[0]!) / (tokens.length - 1) : 1;
        return (
          <svg
            viewBox="0 0 142 17"
            key={r.id}
            role="img"
            aria-label={`${tag(r.id)} 已输出 ${emitted.length} 词`}
          >
            <path d="M5 8 H136 l-4 -3 M136 8 l-4 3" />
            {[0, 1, 2, 3, 4, 5].slice(0, tokens.length).map((i) => (
              <circle
                key={i}
                data-lead={i === tokens.length - 1}
                cx={
                  6 +
                  (!request && playing && tokens.length === 6
                    ? ((5 - i + t / 290) % 6) * 21
                    : Math.min(
                        125,
                        (((request ? tokens.at(-1)! : t) - tokens[i]!) / Math.max(1, cadence)) * 21,
                      ))
                }
                cy="8"
                r="3.7"
              />
            ))}
          </svg>
        );
      })}
      {!request && !lane.running.length && <small>等待解码</small>}
      {!request && lane.running.length > 0 && <small className="wb2-token-foot">→ 推流给客户端</small>}
    </div>
  );
}
