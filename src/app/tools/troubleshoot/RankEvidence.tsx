import { useMemo } from "react";
import type { LogAnalysisReport } from "../../../sim/troubleshoot/logAnalyzer";
import { deriveHardwareFaultFrame } from "../troubleshootHardwareModel";
import { useSharedWorkbenchEnv } from "../workbenchContext";

export interface RankTarget {
  onLocateRank?: ((n: number) => void) | undefined;
  rankCount?: number | undefined;
  rankDevices?: readonly number[] | undefined;
}
export function RankEvidence({
  report,
  selected,
  onEvidence,
  onLocateRank,
  rankCount,
  rankDevices,
}: RankTarget & {
  report: LogAnalysisReport;
  selected: number | null;
  onEvidence: (rank: number, line: number | null) => void;
}) {
  const { cardId } = useSharedWorkbenchEnv();
  const frame = useMemo(
    () => deriveHardwareFaultFrame(report, cardId, Number.MAX_SAFE_INTEGER),
    [report, cardId],
  );
  const verdict = report.firstFaultVerdict;
  const rank = selected ?? verdict.rank;
  const unit = frame.rankUnits.find((u) => rank !== null && u.logicalRank === rank);
  const confirmed = frame.mappingMode === "single-node-mapped";
  const conflict = rank !== null && confirmed && unit && unit.rank !== (rankDevices?.[rank] ?? rank);
  const valid = rank !== null && rank >= 0 && rank < (rankCount ?? 0) && report.detectedRanks.includes(rank);
  const canLocate =
    valid &&
    unit &&
    !conflict &&
    verdict.rankSource !== "worker-dp-pp" &&
    frame.mappingMode !== "logical-only";
  return (
    <div
      className="wt-rank-evidence"
      data-hardware-model={frame.spec.hardwareModel}
      data-mapping={frame.mappingMode}
    >
      <strong>日志中的 Rank</strong>
      {report.detectedRanks.map((r) => {
        const entry = frame.rankUnits.find((u) => u.logicalRank === r);
        const line =
          entry?.evidenceLineNumber ??
          verdict.timelineEvents?.find((ev) => ev.rank === r)?.lineNumber ??
          null;
        return (
          <button
            key={r}
            type="button"
            data-testid={"log-rank-" + r}
            className="wt-preset-btn"
            data-state={entry?.state}
            aria-pressed={rank === r}
            onClick={() => onEvidence(r, line)}
          >
            R{r}
            {line !== null && <span>· L{line}</span>}
          </button>
        );
      })}
      {onLocateRank && canLocate && (
        <button
          type="button"
          className="wt-preset-btn"
          data-testid="log-show-hardware"
          onClick={() => onLocateRank(rank)}
        >
          在当前部署中查看 R{rank} →
        </button>
      )}
      {unit && (
        <p data-state={unit.state}>
          <b>{confirmed ? unit.label : "R" + rank}</b>　{unit.statusLabel}
          {unit.ifaceOrPort && " · " + unit.ifaceOrPort}
        </p>
      )}
      <small>
        {frame.mappingMode === "logical-only"
          ? "无法确定物理卡位。请分开不同节点和实例的日志，并补充全局 Rank 与可见设备顺序。"
          : confirmed
            ? frame.mappingNote
            : "日志未声明可见设备顺序。硬件页仅显示当前方案中的位置。"}
      </small>
      {conflict && (
        <small role="alert">
          日志中的 R{rank} 对应设备 {unit.rank}，与当前方案不符。请先核对 ASCEND_RT_VISIBLE_DEVICES。
        </small>
      )}
      {onLocateRank && rank !== null && !valid && <small>R{rank} 超出当前实例范围，请核对部署参数。</small>}
    </div>
  );
}
