import type { TelemetryAdapterMetadata, TelemetrySplitStats } from "@/sim/pareto/a3/telemetryAdapters";

function formatStatMs(stat: TelemetrySplitStats | null | undefined): string {
  if (!stat) return "—";
  const parts: string[] = [];
  if (stat.avg !== null) parts.push(`Avg ${stat.avg.toFixed(1)} ms`);
  if (stat.p50 !== null) parts.push(`P50 ${stat.p50.toFixed(1)}`);
  if (stat.p99 !== null) parts.push(`P99 ${stat.p99.toFixed(1)}`);
  return parts.length > 0 ? parts.join(" · ") : "—";
}

function resolveConsistentSplitBar(
  queueWaitMs: TelemetrySplitStats | null,
  prefillExecMs: TelemetrySplitStats | null,
  decodeExecMs: TelemetrySplitStats | null,
): {
  readonly queue: number;
  readonly prefill: number;
  readonly decode: number;
  readonly statLabel: string;
} | null {
  const present = [queueWaitMs, prefillExecMs, decodeExecMs].filter(
    (s): s is TelemetrySplitStats => s !== null,
  );
  if (present.length < 2) return null;

  const allHaveAvg = present.every((s) => s.avg !== null && Number.isFinite(s.avg));
  const allHaveP50 = !allHaveAvg && present.every((s) => s.p50 !== null && Number.isFinite(s.p50));
  if (!allHaveAvg && !allHaveP50) return null;

  const pick = (s: TelemetrySplitStats | null): number =>
    s ? Math.max(0, (allHaveAvg ? s.avg : s.p50) ?? 0) : 0;
  const queue = pick(queueWaitMs);
  const prefill = pick(prefillExecMs);
  const decode = pick(decodeExecMs);
  if (queue + prefill + decode <= 0) return null;

  return { queue, prefill, decode, statLabel: allHaveAvg ? "Avg" : "P50" };
}

function formatBoundaryLabel(boundary: string): string {
  if (boundary === "server") return "引擎侧 (server)";
  if (boundary === "mixed") return "客户端 TTFT + 引擎侧执行 (mixed)";
  if (boundary === "client") return "客户端 (client)";
  return boundary;
}

export function TelemetrySplitStrip({
  meta,
  boundary,
}: {
  readonly meta: TelemetryAdapterMetadata | null | undefined;
  readonly boundary?: "client" | "server" | "mixed" | string;
}) {
  if (!meta) return null;
  const split = meta.latencySplit ?? null;
  const bar = split
    ? resolveConsistentSplitBar(split.queueWaitMs, split.prefillExecMs, split.decodeExecMs)
    : null;
  const totalVal = bar ? bar.queue + bar.prefill + bar.decode : 0;
  const qPct = bar && totalVal > 0 ? (bar.queue / totalVal) * 100 : 0;
  const pPct = bar && totalVal > 0 ? (bar.prefill / totalVal) * 100 : 0;
  const dPct = bar && totalVal > 0 ? Math.max(0, 100 - qPct - pPct) : 0;

  return (
    <div className="wb5-telemetry-bar" data-testid="wb5-telemetry-meta">
      <div className="wb5-telemetry-meta">
        <span className="wb5-format-badge" data-testid="wb5-telemetry-format-badge">
          来源格式 · {meta.formatLabel}
        </span>
        {meta.prometheusSnapshotMode && (
          <span className="wb5-format-badge">
            {meta.prometheusSnapshotMode === "diff" ? "Before + After 窗口差分" : "单快照累计"}
          </span>
        )}
        {boundary && <span className="wb5-format-badge">测量边界 · {formatBoundaryLabel(boundary)}</span>}
        {meta.model && <span>模型 {meta.model}</span>}
        {meta.backend && <span>后端 {meta.backend}</span>}
      </div>

      {split && (
        <div data-testid="wb5-latency-split">
          {bar && (
            <div
              className="wb5-split-track"
              role="img"
              aria-label={`排队等待与设备执行耗时拆分（同口径 ${bar.statLabel}）`}
            >
              {qPct > 0 && <span className="wb5-split-queue" style={{ width: `${qPct.toFixed(1)}%` }} />}
              {pPct > 0 && <span className="wb5-split-prefill" style={{ width: `${pPct.toFixed(1)}%` }} />}
              {dPct > 0 && <span className="wb5-split-decode" style={{ width: `${dPct.toFixed(1)}%` }} />}
            </div>
          )}
          <div className="wb5-split-legend">
            {split.queueWaitMs && (
              <span>
                <i className="wb5-split-dot is-queue" aria-hidden="true" />
                排队等待：{formatStatMs(split.queueWaitMs)}
              </span>
            )}
            {split.prefillExecMs && (
              <span>
                <i className="wb5-split-dot is-prefill" aria-hidden="true" />
                设备 Prefill：{formatStatMs(split.prefillExecMs)}
              </span>
            )}
            {split.decodeExecMs && (
              <span>
                <i className="wb5-split-dot is-decode" aria-hidden="true" />
                设备 Decode：{formatStatMs(split.decodeExecMs)}
              </span>
            )}
            {split.clientTtftMs !== null && <span>客户端 TTFT：{split.clientTtftMs.toFixed(1)} ms</span>}
            {split.engineTtftMs !== null && <span>引擎侧 TTFT：{split.engineTtftMs.toFixed(1)} ms</span>}
          </div>
          {split.boundaryNote && <small>{split.boundaryNote}</small>}
        </div>
      )}

      {meta.prometheusCounterResets && meta.prometheusCounterResets.length > 0 && (
        <small role="status">已剔除计数器回绕/重启指标：{meta.prometheusCounterResets.join("、")}</small>
      )}
    </div>
  );
}
