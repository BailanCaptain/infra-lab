import { useMemo, useState } from "react";
import { formatDurationSmartV25, LIVE_SCORE_COPY_V25 } from "../../../../../content/workbench/v25";
import type { InstanceId, RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { WorkbenchPlayableSource } from "../../../../../sim/pareto/a3/workbenchV2Query";
import type { ScoreSnapshotV25 } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import {
  formatReqLabelV25,
  queryPhysicalBlockDetailsAt,
} from "../../../../../sim/pareto/a3/workbenchV25Selectors";

export type ScoreDetailPopoverStateV25 =
  | { readonly kind: "queue"; readonly queueKind: "ingress" | "handoff" }
  | { readonly kind: "slots"; readonly instanceId: InstanceId }
  | { readonly kind: "kv-blocks"; readonly instanceId: InstanceId };

export interface ScoreDetailPopoverProps {
  readonly source: WorkbenchPlayableSource;
  readonly snapshot: ScoreSnapshotV25;
  readonly detail: ScoreDetailPopoverStateV25;
  readonly onPinRequest: (reqId: RequestId) => void;
  readonly onClose: () => void;
}

export function ScoreDetailPopover(props: ScoreDetailPopoverProps) {
  const { source, snapshot, detail, onPinRequest, onClose } = props;
  const [searchText, setSearchText] = useState("");

  // On-demand physical block address lookup — ONLY invoked when popover kind === "kv-blocks"! (§6.1)
  const physicalBlockGrids = useMemo(() => {
    if (detail.kind !== "kv-blocks") return null;
    return queryPhysicalBlockDetailsAt(source, snapshot.clockMs, detail.instanceId);
  }, [source, snapshot.clockMs, detail]);

  if (detail.kind === "queue") {
    const queue = snapshot.queues.find((q) => q.kind === detail.queueKind);
    const ids = queue?.allReqIds ?? [];
    const needle = searchText.trim().toLowerCase().replace(/^#/, "");
    const filtered = needle
      ? ids.filter((id) => {
          const label = formatReqLabelV25(id).toLowerCase();
          return label.includes(needle) || String(id + 1).includes(needle);
        })
      : ids;

    return (
      <aside
        className="wb25-detail-popover"
        data-testid="v25-detail-popover-queue"
        role="dialog"
        aria-label={detail.queueKind === "handoff" ? "交接队列完整列表" : "入口队列完整列表"}
      >
        <div className="wb25-detail-header">
          <h3 className="wb25-detail-title">
            {detail.queueKind === "handoff"
              ? `交接等待队列（共 ${ids.length} 条）`
              : `入口排队队列（共 ${ids.length} 条）`}
          </h3>
          <button type="button" className="wb25-live-btn" onClick={onClose}>
            关闭
          </button>
        </div>

        <input
          type="search"
          className="wb25-detail-input wb25-mono"
          placeholder={LIVE_SCORE_COPY_V25.queueSearchPlaceholder}
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
        />

        <ul className="wb25-detail-list">
          {filtered.map((reqId, idx) => (
            <li key={reqId} className="wb25-detail-item">
              <span className="wb25-mono">
                {`${idx === 0 && !needle ? "队首 " : `#${idx + 1}位 `}${formatReqLabelV25(reqId)}`}
              </span>
              <button
                type="button"
                className="wb25-req-chip"
                onClick={() => {
                  onPinRequest(reqId);
                  onClose();
                }}
              >
                钉住追踪
              </button>
            </li>
          ))}
          {filtered.length === 0 && (
            <li className="wb25-detail-item" style={{ color: "var(--color-ink-muted, #4e555e)" }}>
              无匹配请求
            </li>
          )}
        </ul>
      </aside>
    );
  }

  if (detail.kind === "slots") {
    const leases = snapshot.slotLeases.filter((l) => l.lane.instanceId === detail.instanceId);
    const nextRel = snapshot.activeHandoff?.nextReleaserReqId ?? null;
    const nextRelMs = snapshot.activeHandoff?.nextReleaserMs ?? null;

    return (
      <aside
        className="wb25-detail-popover"
        data-testid="v25-detail-popover-slots"
        role="dialog"
        aria-label={`${detail.instanceId} 序列槽租约`}
      >
        <div className="wb25-detail-header">
          <h3 className="wb25-detail-title">
            {`${detail.instanceId} ${LIVE_SCORE_COPY_V25.slotLeasesTitle}（${leases.length}）`}
          </h3>
          <button type="button" className="wb25-live-btn" onClick={onClose}>
            关闭
          </button>
        </div>

        {nextRel !== null && nextRelMs !== null && (
          <div
            className="wb25-mono"
            style={{ marginBottom: "10px", color: "var(--color-ink-muted, #4e555e)" }}
          >
            {`最早释放：${formatReqLabelV25(nextRel)} @ ${formatDurationSmartV25(nextRelMs)}`}
          </div>
        )}

        <ul className="wb25-detail-list">
          {leases.map((lease) => (
            <li key={lease.leaseId} className="wb25-detail-item">
              <span className="wb25-mono">
                {`槽 ${lease.slotIndex} · ${formatReqLabelV25(lease.reqId)} (${lease.state})`}
              </span>
              <button
                type="button"
                className="wb25-req-chip wb25-mono"
                onClick={() => {
                  onPinRequest(lease.reqId);
                  onClose();
                }}
              >
                {`至 ${formatDurationSmartV25(lease.endMs)}`}
              </button>
            </li>
          ))}
          {leases.length === 0 && (
            <li className="wb25-detail-item" style={{ color: "var(--color-ink-muted, #4e555e)" }}>
              当前时刻无活跃槽租约
            </li>
          )}
        </ul>
      </aside>
    );
  }

  // detail.kind === "kv-blocks" (on-demand physical KV block span address lookup)
  return (
    <aside
      className="wb25-detail-popover"
      data-testid="v25-detail-popover-kv"
      role="dialog"
      aria-label={`${detail.instanceId} 物理块区间`}
    >
      <div className="wb25-detail-header">
        <h3 className="wb25-detail-title">
          {`${detail.instanceId} ${LIVE_SCORE_COPY_V25.physicalBlocksButtonLabel}`}
        </h3>
        <button type="button" className="wb25-live-btn" onClick={onClose}>
          关闭
        </button>
      </div>

      {physicalBlockGrids?.map((grid) => (
        <div key={`${grid.instanceId}#${grid.laneIndex}`} style={{ marginBottom: "10px" }}>
          <div className="wb25-mono" style={{ marginBottom: "6px", fontWeight: 600 }}>
            {`L${grid.laneIndex} · 总占 ${grid.usedBlocks}/${grid.capacityBlocks}（在算 ${grid.computingBlocks} · 押留 ${grid.heldBlocks} · 接收 ${grid.receivingBlocks} · 预留 ${grid.reservedBlocks}）`}
          </div>
          <ul className="wb25-detail-list">
            {grid.requestSpans.map((sp) => {
              const first = sp.blockIds[0];
              const last = sp.blockIds[sp.blockIds.length - 1];
              const rangeLabel =
                first !== undefined && last !== undefined
                  ? first === last
                    ? `[${first}]`
                    : `[${first}..${last}]`
                  : "[]";
              return (
                <li key={`${sp.reqId}:${sp.state}:${sp.generation}`} className="wb25-detail-item">
                  <span className="wb25-mono">
                    {`${formatReqLabelV25(sp.reqId)} · ${sp.state} · ${sp.blockCount} 块 ${rangeLabel}`}
                  </span>
                  <button
                    type="button"
                    className="wb25-req-chip"
                    onClick={() => {
                      onPinRequest(sp.reqId);
                      onClose();
                    }}
                  >
                    追踪
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </aside>
  );
}
