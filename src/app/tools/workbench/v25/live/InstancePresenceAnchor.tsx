import {
  formatGatewayPolicyLabelV25,
  LIVE_SCORE_COPY_V25,
  MOONCAKE_EVENT_LABELS_V25,
} from "../../../../../content/workbench/v25";
import type { PdGatewayPolicy } from "../../../../../sim/pareto/a3/pdEvents";
import type { InstanceId, RequestId } from "../../../../../sim/pareto/a3/workbenchContracts";
import type { ScoreRowV25, ScoreSnapshotV25 } from "../../../../../sim/pareto/a3/workbenchV25Contracts";
import { formatReqLabelV25 } from "../../../../../sim/pareto/a3/workbenchV25Selectors";
import type { ScoreLayoutGeometryV25, ScoreLayoutRowV25 } from "../../../../../viz2d/workbench/score";

export interface InstancePresenceAnchorProps {
  readonly layout: ScoreLayoutGeometryV25;
  readonly snapshot: ScoreSnapshotV25;
  readonly pinnedReqId: RequestId | null;
  readonly gatewayPolicy?: PdGatewayPolicy | "legacy-greedy" | null;
  readonly onToggleGatewayPolicy?: ((next: PdGatewayPolicy) => void) | undefined;
  readonly onFocusInstance: (instanceId: InstanceId) => void;
  readonly onOpenSlotLeases: (instanceId: InstanceId) => void;
  readonly onOpenPhysicalBlocks: (instanceId: InstanceId) => void;
  readonly onOpenQueueSearch: (queueKind: "ingress" | "handoff") => void;
  readonly onPinRequest: (reqId: RequestId) => void;
}

function renderMachineAnchor(
  layoutRow: ScoreLayoutRowV25,
  snapRow: ScoreRowV25,
  props: InstancePresenceAnchorProps,
) {
  const sub = layoutRow.anchorSubRects;
  const instanceId = snapRow.instanceId;
  if (!sub || !instanceId) return null;

  const kv = snapRow.kv;
  const usedSeqs = snapRow.usedSeqs ?? 0;
  const maxSeqs = snapRow.maxSeqs ?? 0;
  const seqFull = maxSeqs > 0 && usedSeqs >= maxSeqs;
  const seqPct = maxSeqs > 0 ? Math.min(100, (usedSeqs / maxSeqs) * 100) : 0;

  const totalBlocks = kv?.totalBlocks ?? 0;
  const usedBlocks = kv?.usedBlocks ?? 0;
  const kvPct = totalBlocks > 0 ? Math.round((usedBlocks / totalBlocks) * 100) : 0;
  const kvLabel =
    kv &&
    kv.focusedLaneIndex !== null &&
    kv.focusedLaneUsedBlocks !== null &&
    kv.focusedLaneTotalBlocks !== null
      ? `L${kv.focusedLaneIndex} ${kv.focusedLaneUsedBlocks}/${kv.focusedLaneTotalBlocks}`
      : sub.showExactKvFraction
        ? `${usedBlocks}/${totalBlocks}`
        : `${kvPct}%`;

  const activePct =
    kv && kv.breakdownCollected && totalBlocks > 0 ? ((kv.activeBlocks ?? 0) / totalBlocks) * 100 : 0;
  const heldPct =
    kv && kv.breakdownCollected && totalBlocks > 0 ? ((kv.heldBlocks ?? 0) / totalBlocks) * 100 : 0;
  const recvPct =
    kv && kv.breakdownCollected && totalBlocks > 0 ? ((kv.receivingBlocks ?? 0) / totalBlocks) * 100 : 0;
  const resPct =
    kv && kv.breakdownCollected && totalBlocks > 0 ? ((kv.growthReservedBlocks ?? 0) / totalBlocks) * 100 : 0;
  const monoUsedPct = kv && !kv.breakdownCollected && totalBlocks > 0 ? (usedBlocks / totalBlocks) * 100 : 0;
  const tightestPct =
    kv && kv.tightestLaneUsedBlocks !== null && kv.tightestLaneTotalBlocks
      ? Math.min(100, (kv.tightestLaneUsedBlocks / kv.tightestLaneTotalBlocks) * 100)
      : null;

  const relX = (absX: number) => absX - sub.outer.x;
  const relY = (absY: number) => absY - sub.outer.y;

  const isWaitingTarget =
    !snapRow.isFocusedRow &&
    props.pinnedReqId !== null &&
    props.snapshot.activeHandoff?.reqId === props.pinnedReqId &&
    props.snapshot.activeHandoff.targetInstanceId === instanceId;

  return (
    <div
      key={layoutRow.rowId}
      className="wb25-anchor-row"
      data-row-id={layoutRow.rowId}
      data-instance-id={instanceId}
      data-focused={snapRow.isFocusedRow ? "true" : "false"}
      data-waiting-target={isWaitingTarget ? "true" : "false"}
      style={{
        left: `${sub.outer.x}px`,
        top: `${sub.outer.y}px`,
        width: `${sub.outer.width}px`,
        height: `${sub.outer.height}px`,
      }}
    >
      {/* 2px open bracket on left of machine code (§1.2) */}
      <span
        className="wb25-anchor-bracket"
        aria-hidden="true"
        style={{
          top: `${relY(sub.codeBox.y)}px`,
          height: `${sub.slotBarRect.y + sub.slotBarRect.height - sub.codeBox.y}px`,
        }}
      />

      {/* x=[0, 44): Machine code (P01 / D01 / A01) */}
      <button
        type="button"
        className="wb25-anchor-cell-btn wb25-anchor-code wb25-mono"
        aria-label={`聚焦实例 ${snapRow.label}`}
        onClick={() => props.onFocusInstance(instanceId)}
        style={{
          left: `${relX(sub.codeBox.x)}px`,
          top: `${relY(sub.codeBox.y)}px`,
          width: `${sub.codeBox.width}px`,
          height: `${sub.codeBox.height}px`,
        }}
      >
        {snapRow.label}
      </button>

      {/* x=[48, 128+): Hardware协同组 address (卡0–7 or 卡2·D1) */}
      <button
        type="button"
        className="wb25-anchor-cell-btn wb25-anchor-hw wb25-mono"
        aria-label={`${snapRow.label} 协同硬件 ${snapRow.hardwareAddressLabel ?? ""}`}
        onClick={() => props.onFocusInstance(instanceId)}
        style={{
          left: `${relX(sub.hwBox.x)}px`,
          top: `${relY(sub.hwBox.y)}px`,
          width: `${sub.hwBox.width}px`,
          height: `${sub.hwBox.height}px`,
        }}
      >
        {snapRow.hardwareAddressLabel ?? "卡0–7"}
      </button>

      {/* Solid ownership underline ONLY when currently owning/reserved; dashed hint when waiting target (P1-07) */}
      {snapRow.isFocusedRow && (
        <span
          aria-hidden="true"
          data-ownership-underline={instanceId}
          style={{
            position: "absolute",
            left: `${relX(sub.ownershipUnderlineRect.x)}px`,
            top: `${relY(sub.ownershipUnderlineRect.y)}px`,
            width: `${sub.ownershipUnderlineRect.width}px`,
            height: `${sub.ownershipUnderlineRect.height}px`,
            backgroundColor: "var(--color-ink, #111315)",
          }}
        />
      )}
      {isWaitingTarget && (
        <span
          aria-hidden="true"
          data-waiting-target-underline={instanceId}
          style={{
            position: "absolute",
            left: `${relX(sub.ownershipUnderlineRect.x)}px`,
            top: `${relY(sub.ownershipUnderlineRect.y)}px`,
            width: `${sub.ownershipUnderlineRect.width}px`,
            height: 0,
            borderTop: "1px dashed var(--color-line-strong, #c9c6be)",
          }}
        />
      )}

      {/* x=[132, 188): Sequence slots 4/4 (click to inspect active slot leases) */}
      <button
        type="button"
        className="wb25-anchor-cell-btn wb25-anchor-seq wb25-mono"
        data-full={seqFull ? "true" : "false"}
        aria-label={`${snapRow.label} 序列槽 ${usedSeqs}/${maxSeqs}，点击查看持槽租约`}
        onClick={() => props.onOpenSlotLeases(instanceId)}
        style={{
          left: `${relX(sub.seqBox.x)}px`,
          top: `${relY(sub.seqBox.y)}px`,
          width: `${sub.seqBox.width}px`,
          height: `${sub.seqBox.height}px`,
        }}
      >
        {`${usedSeqs}/${maxSeqs}`}
      </button>

      {/* x=[192, 240): Execution state label */}
      <span
        className="wb25-anchor-cell-btn wb25-anchor-state"
        data-state={snapRow.state ?? "idle"}
        style={{
          left: `${relX(sub.stateBox.x)}px`,
          top: `${relY(sub.stateBox.y)}px`,
          width: `${sub.stateBox.width}px`,
          height: `${sub.stateBox.height}px`,
          cursor: "default",
        }}
      >
        {snapRow.stateLabel ?? "空闲"}
      </span>

      {/* x=[244, anchorWidth): KV percentage or exact 67/448 (click to inspect physical block ranges on demand) */}
      <button
        type="button"
        className="wb25-anchor-cell-btn wb25-anchor-kv-text wb25-mono"
        aria-label={`${snapRow.label} KV 占用 ${usedBlocks}/${totalBlocks} 块，点击查看物理块区间`}
        title={
          kv?.breakdownCollected
            ? `KV ${usedBlocks}/${totalBlocks} 块（在算 ${kv.activeBlocks} · 押留 ${kv.heldBlocks} · 接收 ${kv.receivingBlocks} · 预留 ${kv.growthReservedBlocks}）`
            : `KV ${usedBlocks}/${totalBlocks} 块（子段${LIVE_SCORE_COPY_V25.uncollectedKvLabel}）`
        }
        onClick={() => props.onOpenPhysicalBlocks(instanceId)}
        style={{
          left: `${relX(sub.kvTextBox.x)}px`,
          top: `${relY(sub.kvTextBox.y)}px`,
          width: `${sub.kvTextBox.width}px`,
          height: `${sub.kvTextBox.height}px`,
        }}
      >
        {kvLabel}
      </button>

      {/* y=[34, 38): 56px slot level thin bar */}
      <button
        type="button"
        className="wb25-anchor-bar-track"
        aria-label={`${snapRow.label} 槽水位 ${usedSeqs}/${maxSeqs}`}
        onClick={() => props.onOpenSlotLeases(instanceId)}
        style={{
          left: `${relX(sub.slotBarRect.x)}px`,
          top: `${relY(sub.slotBarRect.y)}px`,
          width: `${sub.slotBarRect.width}px`,
          height: `${sub.slotBarRect.height}px`,
          padding: 0,
          border: 0,
        }}
      >
        <span
          style={{
            display: "block",
            width: `${seqPct}%`,
            height: "100%",
            backgroundColor: seqFull ? "var(--color-danger, #c92a2a)" : "var(--color-control, #4e555e)",
          }}
        />
      </button>

      {/* y=[34, 38): 96px+ continuous proportional KV band (ZERO mosaic squares!) */}
      <button
        type="button"
        className="wb25-anchor-bar-track"
        data-kv-bar={instanceId}
        aria-label={`${snapRow.label} 连续 KV 占用带 ${usedBlocks}/${totalBlocks}`}
        onClick={() => props.onOpenPhysicalBlocks(instanceId)}
        style={{
          left: `${relX(sub.kvBarRect.x)}px`,
          top: `${relY(sub.kvBarRect.y)}px`,
          width: `${sub.kvBarRect.width}px`,
          height: `${sub.kvBarRect.height}px`,
          display: "flex",
          padding: 0,
          border: 0,
        }}
      >
        {kv?.breakdownCollected ? (
          <>
            {activePct > 0 && (
              <span
                data-kv-seg="active"
                style={{
                  display: "block",
                  width: `${activePct}%`,
                  height: "100%",
                  backgroundColor: "var(--color-kv, #3658d8)",
                }}
              />
            )}
            {heldPct > 0 && (
              <span
                data-kv-seg="held"
                className="wb25-anchor-kv-held"
                style={{ display: "block", width: `${heldPct}%`, height: "100%" }}
              />
            )}
            {recvPct > 0 && (
              <span
                data-kv-seg="receiving"
                className="wb25-anchor-kv-receiving"
                style={{ display: "block", width: `${recvPct}%`, height: "100%" }}
              />
            )}
            {resPct > 0 && (
              <span
                data-kv-seg="reserved"
                style={{
                  display: "block",
                  width: `${resPct}%`,
                  height: "100%",
                  backgroundColor: "var(--color-kv-soft, #ebeef9)",
                  borderRight: "1px solid var(--color-kv, #3658d8)",
                }}
              />
            )}
          </>
        ) : (
          monoUsedPct > 0 && (
            <span
              data-kv-seg="uncollected-total"
              style={{
                display: "block",
                width: `${monoUsedPct}%`,
                height: "100%",
                backgroundColor: "var(--color-control, #4e555e)",
              }}
            />
          )
        )}
        {tightestPct !== null && tightestPct > 0 && (
          <span
            aria-hidden="true"
            title={`最紧 DP lane: ${kv?.tightestLaneUsedBlocks}/${kv?.tightestLaneTotalBlocks}`}
            style={{
              position: "absolute",
              left: `${tightestPct}%`,
              top: 0,
              bottom: 0,
              width: "1px",
              backgroundColor: "var(--color-ink, #111315)",
            }}
          />
        )}
      </button>
    </div>
  );
}

export function InstancePresenceAnchor(props: InstancePresenceAnchorProps) {
  const { layout, snapshot, pinnedReqId } = props;
  const rowSnapById = new Map(snapshot.rows.map((r) => [r.rowId, r]));
  const ingressQ = snapshot.queues.find((q) => q.kind === "ingress") ?? null;
  const handoffQ = snapshot.queues.find((q) => q.kind === "handoff") ?? null;

  return (
    <div className="wb25-anchor-layer" data-testid="v25-instance-anchor-layer">
      {layout.rows.map((layoutRow) => {
        if (layoutRow.kind === "requestRuler") return null;

        if (layoutRow.isCompressedSummary) {
          return (
            <div
              key={layoutRow.rowId}
              className="wb25-queue-anchor wb25-compressed-pool-row"
              data-row-id={layoutRow.rowId}
              data-compressed-summary="true"
              style={{
                left: `${layoutRow.anchorRect.x}px`,
                top: `${layoutRow.anchorRect.y}px`,
                width: `${layoutRow.anchorRect.width}px`,
                height: `${layoutRow.anchorRect.height}px`,
              }}
            >
              <span className="wb25-mono" style={{ color: "var(--color-ink-muted, #4e555e)" }}>
                {layoutRow.label}
              </span>
            </div>
          );
        }

        const snapRow = rowSnapById.get(layoutRow.rowId);
        if (!snapRow) return null;

        if (
          layoutRow.kind === "prefillInstance" ||
          layoutRow.kind === "decodeInstance" ||
          layoutRow.kind === "mixedInstance"
        ) {
          return renderMachineAnchor(layoutRow, snapRow, props);
        }

        if (layoutRow.kind === "ingressQueue") {
          return (
            <div
              key={layoutRow.rowId}
              className="wb25-queue-anchor"
              data-row-id={layoutRow.rowId}
              style={{
                left: `${layoutRow.anchorRect.x}px`,
                top: `${layoutRow.anchorRect.y}px`,
                width: `${layoutRow.anchorRect.width}px`,
                height: `${layoutRow.anchorRect.height}px`,
              }}
            >
              <span className="wb25-anchor-state" style={{ fontWeight: 600 }}>
                {layoutRow.label}
              </span>
              <div className="wb25-queue-chips">
                {ingressQ && ingressQ.headReqId !== null ? (
                  <>
                    <button
                      type="button"
                      className="wb25-req-chip wb25-mono"
                      data-pinned={pinnedReqId === ingressQ.headReqId ? "true" : "false"}
                      onClick={() => props.onPinRequest(ingressQ.headReqId!)}
                    >
                      {formatReqLabelV25(ingressQ.headReqId)}
                    </button>
                    {ingressQ.nextReqId !== null && (
                      <button
                        type="button"
                        className="wb25-req-chip wb25-mono"
                        data-pinned={pinnedReqId === ingressQ.nextReqId ? "true" : "false"}
                        onClick={() => props.onPinRequest(ingressQ.nextReqId!)}
                      >
                        {formatReqLabelV25(ingressQ.nextReqId)}
                      </button>
                    )}
                    {ingressQ.remainingCount > 0 && (
                      <button
                        type="button"
                        className="wb25-req-chip wb25-mono"
                        aria-label={`查看全部 ${ingressQ.totalCount} 条入口排队请求`}
                        onClick={() => props.onOpenQueueSearch("ingress")}
                      >
                        {`+${ingressQ.remainingCount}`}
                      </button>
                    )}
                  </>
                ) : (
                  <span className="wb25-mono" style={{ color: "var(--color-ink-faint, #848c96)" }}>
                    0
                  </span>
                )}
              </div>
            </div>
          );
        }

        if (layoutRow.kind === "handoff") {
          const currentPolicy = props.gatewayPolicy;
          const nextPolicy: PdGatewayPolicy =
            currentPolicy === "motor-kv-aware" ? "round-robin-proxy" : "motor-kv-aware";
          const activeHandoff = snapshot.activeHandoff;
          return (
            <div
              key={layoutRow.rowId}
              className="wb25-queue-anchor"
              data-row-id={layoutRow.rowId}
              style={{
                left: `${layoutRow.anchorRect.x}px`,
                top: `${layoutRow.anchorRect.y}px`,
                width: `${layoutRow.anchorRect.width}px`,
                height: `${layoutRow.anchorRect.height}px`,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                <span style={{ fontWeight: 700, whiteSpace: "nowrap" }}>交接</span>
                {props.onToggleGatewayPolicy ? (
                  <button
                    type="button"
                    className="wb25-gateway-select-btn"
                    data-testid="v25-gateway-policy-toggle"
                    title="一键切换网关路由策略：轮询 Proxy / KV 感知均衡（教学模型）"
                    aria-label={`切换网关路由策略，当前 ${formatGatewayPolicyLabelV25(currentPolicy)}`}
                    onClick={() => props.onToggleGatewayPolicy?.(nextPolicy)}
                  >
                    <span>{formatGatewayPolicyLabelV25(currentPolicy)}</span>
                    <span aria-hidden="true">▾</span>
                  </button>
                ) : (
                  currentPolicy && (
                    <span style={{ color: "var(--color-ink-muted, #4e555e)", whiteSpace: "nowrap" }}>
                      {`${formatGatewayPolicyLabelV25(currentPolicy)} ▾`}
                    </span>
                  )
                )}
              </div>
              <div
                className="wb25-queue-chips"
                title={
                  activeHandoff
                    ? `${MOONCAKE_EVENT_LABELS_V25.read} · ${MOONCAKE_EVENT_LABELS_V25.payload} · ${MOONCAKE_EVENT_LABELS_V25.ack}`
                    : undefined
                }
              >
                {handoffQ && handoffQ.headReqId !== null ? (
                  <>
                    <button
                      type="button"
                      className="wb25-req-chip wb25-mono"
                      data-pinned={pinnedReqId === handoffQ.headReqId ? "true" : "false"}
                      onClick={() => props.onPinRequest(handoffQ.headReqId!)}
                    >
                      {formatReqLabelV25(handoffQ.headReqId)}
                    </button>
                    {handoffQ.remainingCount + (handoffQ.nextReqId !== null ? 1 : 0) > 0 && (
                      <button
                        type="button"
                        className="wb25-req-chip wb25-mono"
                        data-testid="v25-handoff-queue-more"
                        aria-label={`查看全部 ${handoffQ.totalCount} 条交接等待请求`}
                        onClick={() => props.onOpenQueueSearch("handoff")}
                      >
                        {`+${handoffQ.totalCount - 1}`}
                      </button>
                    )}
                  </>
                ) : (
                  <span className="wb25-mono" style={{ color: "var(--color-ink-faint, #848c96)" }}>
                    0
                  </span>
                )}
              </div>
            </div>
          );
        }

        if (layoutRow.kind === "outputStream") {
          return (
            <div
              key={layoutRow.rowId}
              className="wb25-queue-anchor"
              data-row-id={layoutRow.rowId}
              style={{
                left: `${layoutRow.anchorRect.x}px`,
                top: `${layoutRow.anchorRect.y}px`,
                width: `${layoutRow.anchorRect.width}px`,
                height: `${layoutRow.anchorRect.height}px`,
              }}
            >
              <span style={{ fontWeight: 600 }}>{layoutRow.label}</span>
              <span className="wb25-mono" style={{ color: "var(--color-token-ink, #07635b)" }}>
                {`${snapshot.metricsSoFar.completedCount}/${snapshot.metricsSoFar.totalRequests} 完成`}
              </span>
            </div>
          );
        }

        return null;
      })}
    </div>
  );
}
