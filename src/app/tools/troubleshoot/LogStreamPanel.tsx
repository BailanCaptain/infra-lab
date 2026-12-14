import { useEffect, useMemo, useRef, useState } from "react";
import type { LogAnalysisReport } from "../../../sim/troubleshoot/logAnalyzer";

export function NativeLogStreamViewer({
  rawInput,
  report,
  highlightedLineNumber,
  onSelectLine,
}: {
  rawInput: string;
  report: LogAnalysisReport;
  highlightedLineNumber: number | null;
  onSelectLine: (lineNumber: number, rank: number | null) => void;
}) {
  const listRef = useRef<HTMLOListElement | null>(null);
  const [showAllLines, setShowAllLines] = useState(false);
  const [rankFilter, setRankFilter] = useState<string>("ALL");

  const lines = useMemo(() => (rawInput ? rawInput.split(/\r?\n/) : []), [rawInput]);

  const metaByLine = useMemo(() => {
    const map = new Map<number, { role: "root" | "cascade"; rank: number | null }>();
    for (const ev of report.firstFaultVerdict.primaryEvidenceLines) {
      map.set(ev.lineNumber, {
        role: ev.kind === "root-cause" ? "root" : "cascade",
        rank: ev.rank,
      });
    }
    for (const ev of report.firstFaultVerdict.timelineEvents ?? []) {
      if (!map.has(ev.lineNumber)) {
        map.set(ev.lineNumber, {
          role: ev.kind === "root-cause" ? "root" : "cascade",
          rank: ev.rank,
        });
      }
    }
    return map;
  }, [report.firstFaultVerdict.primaryEvidenceLines, report.firstFaultVerdict.timelineEvents]);

  const filterRanks = useMemo(() => report.detectedRanks.slice(0, 6), [report.detectedRanks]);

  useEffect(() => {
    if (rankFilter !== "ALL" && rankFilter !== "FAULT") {
      const rNum = Number(rankFilter.slice(1));
      if (!filterRanks.includes(rNum)) setRankFilter("ALL");
    }
  }, [filterRanks, rankFilter]);

  useEffect(() => {
    if (highlightedLineNumber === null || !listRef.current) return;
    if (typeof listRef.current.querySelector !== "function") return;
    const row = listRef.current.querySelector<HTMLElement>(`[data-log-line="${highlightedLineNumber}"]`);
    if (row && typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ behavior: "auto", block: "center" });
    }
  }, [highlightedLineNumber]);

  if (lines.length === 0) return null;

  const isLarge = lines.length > 400 && !showAllLines;
  const baseIndices = isLarge
    ? (() => {
        const set = new Set<number>();
        for (let i = 0; i < Math.min(40, lines.length); i += 1) set.add(i);
        for (let i = Math.max(0, lines.length - 40); i < lines.length; i += 1) set.add(i);
        for (const ln of metaByLine.keys()) {
          for (let d = -6; d <= 6; d += 1) {
            const idx = ln - 1 + d;
            if (idx >= 0 && idx < lines.length) set.add(idx);
          }
        }
        if (highlightedLineNumber !== null) {
          for (let d = -6; d <= 6; d += 1) {
            const idx = highlightedLineNumber - 1 + d;
            if (idx >= 0 && idx < lines.length) set.add(idx);
          }
        }
        return [...set].sort((a, b) => a - b);
      })()
    : lines.map((_, idx) => idx);

  const visibleIndices = baseIndices.filter((idx) => {
    if (rankFilter === "ALL") return true;
    const lineNo = idx + 1;
    const meta = metaByLine.get(lineNo);
    if (rankFilter === "FAULT") {
      return meta !== undefined || highlightedLineNumber === lineNo;
    }
    const targetRank = Number(rankFilter.slice(1));
    if (meta?.rank === targetRank) return true;
    const rawLine = lines[idx] ?? "";
    return new RegExp(`(?:\\[Rank\\s*${targetRank}\\b|\\brank\\s*[:=]?\\s*${targetRank}\\b)`, "i").test(
      rawLine,
    );
  });

  return (
    <section className="wt-ts-log-stream-card" data-testid="troubleshoot-log-stream-card">
      <div className="wt-ts-pane-header wt-ts-stream-head">
        <div className="wt-ts-stream-head-left">
          <span className="wt-ts-pane-title">LOG STREAM · {lines.length}L</span>
          {highlightedLineNumber !== null && (
            <span className="wt-ts-parse-pill is-accent" data-testid="log-stream-active-pill">
              L{highlightedLineNumber}
            </span>
          )}
        </div>
        <div className="wt-ts-stream-filters" role="toolbar" aria-label="按 Rank 筛选日志流">
          <button
            type="button"
            className={`wt-ts-stream-filter-btn${rankFilter === "ALL" ? " is-active" : ""}`}
            onClick={() => setRankFilter("ALL")}
          >
            ALL
          </button>
          <button
            type="button"
            className={`wt-ts-stream-filter-btn${rankFilter === "FAULT" ? " is-active" : ""}`}
            onClick={() => setRankFilter("FAULT")}
          >
            FAULT
          </button>
          {filterRanks.map((r) => (
            <button
              key={`rf-${r}`}
              type="button"
              className={`wt-ts-stream-filter-btn${rankFilter === `R${r}` ? " is-active" : ""}`}
              onClick={() => setRankFilter(`R${r}`)}
            >
              R{r}
            </button>
          ))}
          {isLarge && (
            <button type="button" className="wt-ts-stream-filter-btn" onClick={() => setShowAllLines(true)}>
              全部
            </button>
          )}
        </div>
      </div>
      <ol ref={listRef} className="wt-ts-log-stream" data-testid="troubleshoot-log-stream">
        {visibleIndices.map((idx) => {
          const lineNo = idx + 1;
          const meta = metaByLine.get(lineNo);
          const role = meta?.role;
          const isActive = highlightedLineNumber === lineNo;
          return (
            <li
              key={`log-L${lineNo}`}
              data-testid={`log-line-${lineNo}`}
              data-log-line={lineNo}
              data-active={isActive ? "true" : "false"}
              className={`wt-ts-log-line${role === "root" ? " is-root" : role === "cascade" ? " is-cascade" : ""}${isActive ? " is-active-line" : ""}`}
            >
              <button
                type="button"
                className="wt-ts-log-ln"
                aria-label={`定位到第 ${lineNo} 行`}
                onClick={() => onSelectLine(lineNo, meta?.rank ?? null)}
              >
                {lineNo}
              </button>
              <span className="wt-ts-log-text">{lines[idx] || " "}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
