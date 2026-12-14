import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LogAnalysisReport } from "../../../sim/troubleshoot/logAnalyzer";

/** 2B tier: keep full native DOM (preserving native Ctrl+F) up to 2,500 lines; virtualize beyond. */
export const VIRTUALIZE_THRESHOLD = 2500;
const OVERSCAN = 10;
const DEFAULT_VIEWPORT_HEIGHT = 420;
const ESTIMATED_BASE_ROW_HEIGHT = 23;
const ESTIMATED_WRAP_LINE_HEIGHT = 17;
const ESTIMATED_CHARS_PER_LINE = 96;

const RANK_FILTER_RE_CACHE = new Map<number, RegExp>();

export function getRankFilterRegex(rank: number): RegExp {
  let re = RANK_FILTER_RE_CACHE.get(rank);
  if (!re) {
    re = new RegExp(`(?:\\[Rank\\s*${rank}\\b|\\brank\\s*[:=]?\\s*${rank}\\b)`, "i");
    RANK_FILTER_RE_CACHE.set(rank, re);
  }
  return re;
}

export function estimateLogRowHeight(line: string): number {
  return (
    ESTIMATED_BASE_ROW_HEIGHT +
    Math.floor(line.length / ESTIMATED_CHARS_PER_LINE) * ESTIMATED_WRAP_LINE_HEIGHT
  );
}

export function binarySearchIndex(sorted: readonly number[], target: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const val = sorted[mid]!;
    if (val === target) return mid;
    if (val < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

function findOffsetPosition(offsets: Float64Array, targetY: number): number {
  const count = offsets.length - 1;
  if (count <= 0) return 0;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid + 1]! <= targetY) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function NativeLogStreamViewer({
  rawInput,
  report,
  highlightedLineNumber,
  onSelectLine,
  defaultShowAllLines = false,
}: {
  rawInput: string;
  report: LogAnalysisReport;
  highlightedLineNumber: number | null;
  onSelectLine: (lineNumber: number, rank: number | null) => void;
  defaultShowAllLines?: boolean | undefined;
}) {
  const listRef = useRef<HTMLOListElement | null>(null);
  const [showAllLines, setShowAllLines] = useState(defaultShowAllLines);
  const [rankFilter, setRankFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [forceFullDom, setForceFullDom] = useState<boolean>(false);
  const [scrollTop, setScrollTop] = useState<number>(0);
  const [viewportHeight, setViewportHeight] = useState<number>(DEFAULT_VIEWPORT_HEIGHT);
  const [measureVersion, setMeasureVersion] = useState<number>(0);

  const measuredHeightsRef = useRef<Map<number, number>>(new Map());
  const observedNodesRef = useRef<Map<HTMLLIElement, number>>(new Map());
  const lineNodeMapRef = useRef<Map<number, HTMLLIElement>>(new Map());
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const measureRafRef = useRef<number | null>(null);
  const prevHighlightRef = useRef<number | null>(highlightedLineNumber);
  const scrollDrivenRef = useRef<boolean>(false);
  const programmaticScrollRef = useRef<number | null>(null);

  const lines = useMemo(() => (rawInput ? rawInput.split(/\r?\n/) : []), [rawInput]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: rawInput change resets row height cache, search filter & virtualization scroll state
  useEffect(() => {
    measuredHeightsRef.current.clear();
    setForceFullDom(false);
    setSearchQuery("");
    setScrollTop(0);
    setMeasureVersion((v) => v + 1);
  }, [rawInput]);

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

  const isLarge = lines.length > 400 && !showAllLines;
  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Layer 1: stable base indices independent of highlightedLineNumber
  const baseIndices = useMemo(() => {
    if (lines.length === 0) return [] as number[];
    if (!isLarge) {
      const all = new Array<number>(lines.length);
      for (let i = 0; i < lines.length; i += 1) all[i] = i;
      return all;
    }
    const set = new Set<number>();
    for (let i = 0; i < Math.min(40, lines.length); i += 1) set.add(i);
    for (let i = Math.max(0, lines.length - 40); i < lines.length; i += 1) set.add(i);
    for (const ln of metaByLine.keys()) {
      for (let d = -6; d <= 6; d += 1) {
        const idx = ln - 1 + d;
        if (idx >= 0 && idx < lines.length) set.add(idx);
      }
    }
    return [...set].sort((a, b) => a - b);
  }, [lines.length, isLarge, metaByLine]);

  // Layer 2: rank + keyword filter using cached RegExp (zero per-row RegExp compilation)
  const filteredBaseIndices = useMemo(() => {
    const rankRe =
      rankFilter !== "ALL" && rankFilter !== "FAULT" ? getRankFilterRegex(Number(rankFilter.slice(1))) : null;
    const targetRank = rankRe ? Number(rankFilter.slice(1)) : null;
    if (rankFilter === "ALL" && !normalizedQuery) return baseIndices;

    const out: number[] = [];
    for (let i = 0; i < baseIndices.length; i += 1) {
      const idx = baseIndices[i]!;
      const rawLine = lines[idx] ?? "";
      if (normalizedQuery && !rawLine.toLowerCase().includes(normalizedQuery)) continue;
      if (rankFilter === "ALL") {
        out.push(idx);
        continue;
      }
      const lineNo = idx + 1;
      const meta = metaByLine.get(lineNo);
      if (rankFilter === "FAULT") {
        if (meta !== undefined) out.push(idx);
        continue;
      }
      if (meta?.rank === targetRank || (rankRe && rankRe.test(rawLine))) {
        out.push(idx);
      }
    }
    return out;
  }, [baseIndices, lines, metaByLine, rankFilter, normalizedQuery]);

  // Layer 3: O(1) merge of highlightedLineNumber neighborhood without re-scanning all lines
  const visibleIndices = useMemo(() => {
    if (highlightedLineNumber === null) return filteredBaseIndices;
    const targetIdx = highlightedLineNumber - 1;
    if (targetIdx < 0 || targetIdx >= lines.length) return filteredBaseIndices;
    if (!isLarge && rankFilter !== "FAULT") return filteredBaseIndices;

    const extras: number[] = [];
    const rankRe =
      rankFilter !== "ALL" && rankFilter !== "FAULT" ? getRankFilterRegex(Number(rankFilter.slice(1))) : null;
    const targetRank = rankRe ? Number(rankFilter.slice(1)) : null;

    if (isLarge) {
      for (let d = -6; d <= 6; d += 1) {
        const idx = targetIdx + d;
        if (idx < 0 || idx >= lines.length) continue;
        const rawLine = lines[idx] ?? "";
        if (normalizedQuery && !rawLine.toLowerCase().includes(normalizedQuery)) continue;
        const lineNo = idx + 1;
        const meta = metaByLine.get(lineNo);
        if (rankFilter === "ALL") {
          extras.push(idx);
        } else if (rankFilter === "FAULT") {
          if (meta !== undefined || lineNo === highlightedLineNumber) extras.push(idx);
        } else if (meta?.rank === targetRank || (rankRe && rankRe.test(rawLine))) {
          extras.push(idx);
        }
      }
    } else if (rankFilter === "FAULT") {
      const rawLine = lines[targetIdx] ?? "";
      if (!normalizedQuery || rawLine.toLowerCase().includes(normalizedQuery)) {
        extras.push(targetIdx);
      }
    }

    if (extras.length === 0) return filteredBaseIndices;
    const missing = extras.filter((idx) => binarySearchIndex(filteredBaseIndices, idx) < 0);
    if (missing.length === 0) return filteredBaseIndices;
    return [...filteredBaseIndices, ...missing].sort((a, b) => a - b);
  }, [filteredBaseIndices, highlightedLineNumber, isLarge, lines, metaByLine, rankFilter, normalizedQuery]);

  const qualifiesForVirtualization =
    (lines.length > VIRTUALIZE_THRESHOLD && showAllLines) || visibleIndices.length > VIRTUALIZE_THRESHOLD;
  const shouldVirtualize = visibleIndices.length > VIRTUALIZE_THRESHOLD && !forceFullDom;

  // Prefix sums for variable-height virtualized list
  // biome-ignore lint/correctness/useExhaustiveDependencies: measureVersion invalidates prefix sums when ResizeObserver updates measuredHeightsRef
  const offsets = useMemo(() => {
    if (!shouldVirtualize) return null;
    const count = visibleIndices.length;
    const arr = new Float64Array(count + 1);
    const measured = measuredHeightsRef.current;
    let acc = 0;
    for (let i = 0; i < count; i += 1) {
      arr[i] = acc;
      const lineIdx = visibleIndices[i]!;
      acc += measured.get(lineIdx) ?? estimateLogRowHeight(lines[lineIdx] ?? "");
    }
    arr[count] = acc;
    return arr;
  }, [shouldVirtualize, visibleIndices, lines, measureVersion]);

  useEffect(() => {
    if (!shouldVirtualize || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      const measured = measuredHeightsRef.current;
      for (const entry of entries) {
        const node = entry.target as HTMLLIElement;
        const lineIdx = observedNodesRef.current.get(node);
        if (lineIdx === undefined) continue;
        const nextH = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
        if (nextH > 0) {
          const prevH = measured.get(lineIdx);
          if (prevH === undefined || Math.abs(prevH - nextH) >= 1) {
            measured.set(lineIdx, nextH);
            changed = true;
          }
        }
      }
      if (changed && measureRafRef.current === null) {
        const schedule =
          typeof requestAnimationFrame === "function"
            ? requestAnimationFrame
            : (cb: () => void) => setTimeout(cb, 0) as unknown as number;
        measureRafRef.current = schedule(() => {
          measureRafRef.current = null;
          setMeasureVersion((v) => v + 1);
        });
      }
    });
    resizeObserverRef.current = observer;
    for (const node of observedNodesRef.current.keys()) {
      observer.observe(node);
    }
    return () => {
      observer.disconnect();
      resizeObserverRef.current = null;
      if (measureRafRef.current !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(measureRafRef.current);
        measureRafRef.current = null;
      }
    };
  }, [shouldVirtualize]);

  const bindRowRef = useCallback((lineIdx: number, node: HTMLLIElement | null) => {
    const nodeToIdx = observedNodesRef.current;
    const idxToNode = lineNodeMapRef.current;
    const prev = idxToNode.get(lineIdx);
    if (prev && prev !== node) {
      resizeObserverRef.current?.unobserve(prev);
      nodeToIdx.delete(prev);
      idxToNode.delete(lineIdx);
    }
    if (node) {
      nodeToIdx.set(node, lineIdx);
      idxToNode.set(lineIdx, node);
      resizeObserverRef.current?.observe(node);
    }
  }, []);

  // Compute rendered slice [startPos, endPos) synchronously so highlightedLineNumber is mounted on the same commit
  const { startPos, endPos, topPad, bottomPad, highlightTargetPos } = useMemo(() => {
    if (!shouldVirtualize || !offsets) {
      return {
        startPos: 0,
        endPos: visibleIndices.length,
        topPad: 0,
        bottomPad: 0,
        highlightTargetPos: -1,
      };
    }
    const count = visibleIndices.length;
    const totalHeight = offsets[count] ?? 0;
    const hPos =
      highlightedLineNumber !== null ? binarySearchIndex(visibleIndices, highlightedLineNumber - 1) : -1;

    const highlightChanged = prevHighlightRef.current !== highlightedLineNumber;
    const anchorToHighlight = hPos >= 0 && (!scrollDrivenRef.current || highlightChanged);

    let sPos: number;
    let ePos: number;
    if (anchorToHighlight) {
      const targetTop = Math.max(0, offsets[hPos]! - viewportHeight / 2);
      sPos = Math.max(0, findOffsetPosition(offsets, targetTop) - OVERSCAN);
      ePos = Math.min(count, findOffsetPosition(offsets, targetTop + viewportHeight) + OVERSCAN + 1);
      if (hPos < sPos) sPos = Math.max(0, hPos - OVERSCAN);
      if (hPos >= ePos) ePos = Math.min(count, hPos + OVERSCAN + 1);
    } else {
      sPos = Math.max(0, findOffsetPosition(offsets, scrollTop) - OVERSCAN);
      ePos = Math.min(count, findOffsetPosition(offsets, scrollTop + viewportHeight) + OVERSCAN + 1);
    }
    const tPad = offsets[sPos] ?? 0;
    const bPad = Math.max(0, totalHeight - (offsets[ePos] ?? totalHeight));
    return {
      startPos: sPos,
      endPos: ePos,
      topPad: tPad,
      bottomPad: bPad,
      highlightTargetPos: hPos,
    };
  }, [shouldVirtualize, offsets, visibleIndices, highlightedLineNumber, scrollTop, viewportHeight]);

  useEffect(() => {
    if (prevHighlightRef.current !== highlightedLineNumber) {
      prevHighlightRef.current = highlightedLineNumber;
      if (highlightedLineNumber !== null) {
        scrollDrivenRef.current = false;
      }
    }
  }, [highlightedLineNumber]);

  useEffect(() => {
    if (highlightedLineNumber === null || !listRef.current) return;
    if (scrollDrivenRef.current) return;
    if (shouldVirtualize && offsets && highlightTargetPos >= 0) {
      const targetY = Math.max(0, offsets[highlightTargetPos]! - viewportHeight / 2);
      programmaticScrollRef.current = targetY;
      listRef.current.scrollTop = targetY;
      setScrollTop(targetY);
      return;
    }
    if (typeof listRef.current.querySelector !== "function") return;
    const row = listRef.current.querySelector<HTMLElement>(`[data-log-line="${highlightedLineNumber}"]`);
    if (row && typeof row.scrollIntoView === "function") {
      row.scrollIntoView({ behavior: "auto", block: "center" });
    }
  }, [highlightedLineNumber, shouldVirtualize, offsets, highlightTargetPos, viewportHeight]);

  if (lines.length === 0) return null;

  const renderedIndices = shouldVirtualize ? visibleIndices.slice(startPos, endPos) : visibleIndices;

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    const match = /^l?(\d+)$/i.exec(searchQuery.trim());
    if (!match) return;
    const lineNum = Number(match[1]);
    if (Number.isSafeInteger(lineNum) && lineNum >= 1 && lineNum <= lines.length) {
      event.preventDefault();
      if (isLarge) setShowAllLines(true);
      if (rankFilter !== "ALL" && binarySearchIndex(visibleIndices, lineNum - 1) < 0) {
        setRankFilter("ALL");
      }
      setSearchQuery("");
      onSelectLine(lineNum, metaByLine.get(lineNum)?.rank ?? null);
    }
  };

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
            <button
              type="button"
              className="wt-ts-stream-filter-btn"
              data-testid="log-stream-show-all"
              onClick={() => setShowAllLines(true)}
            >
              全部
            </button>
          )}
        </div>
      </div>
      {(qualifiesForVirtualization || searchQuery.trim().length > 0) && (
        <div
          className="wt-ts-pane-header wt-ts-stream-head"
          data-testid="log-stream-virtual-bar"
          style={{ gap: 8, paddingTop: 4, paddingBottom: 4 }}
        >
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            data-testid="log-stream-search-input"
            aria-label="日志流内即时过滤或跳行"
            placeholder="过滤关键词，或输入行号回车跳行（如 L1200）"
            style={{ flex: "1 1 200px", minWidth: 0, fontSize: 12, padding: "2px 8px" }}
          />
          <button
            type="button"
            className="wt-ts-stream-filter-btn"
            data-testid="log-stream-full-dom-toggle"
            onClick={() => setForceFullDom((v) => !v)}
          >
            {forceFullDom ? "恢复虚拟滚动" : "切换全量 DOM（启用 Ctrl+F）"}
          </button>
        </div>
      )}
      <ol
        ref={listRef}
        className="wt-ts-log-stream"
        data-testid="troubleshoot-log-stream"
        data-virtualized={shouldVirtualize ? "true" : "false"}
        onScroll={(e) => {
          if (!shouldVirtualize) return;
          const el = e.currentTarget;
          const expected = programmaticScrollRef.current;
          programmaticScrollRef.current = null;
          if (expected === null || Math.abs(el.scrollTop - expected) > 2) {
            scrollDrivenRef.current = true;
          }
          setScrollTop(el.scrollTop);
          if (el.clientHeight > 0 && el.clientHeight !== viewportHeight) {
            setViewportHeight(el.clientHeight);
          }
        }}
      >
        {shouldVirtualize && topPad > 0 && (
          <li
            key="log-vpad-top"
            role="presentation"
            aria-hidden="true"
            style={{ height: topPad, padding: 0, border: 0, minHeight: 0 }}
          />
        )}
        {renderedIndices.map((idx) => {
          const lineNo = idx + 1;
          const meta = metaByLine.get(lineNo);
          const role = meta?.role;
          const isActive = highlightedLineNumber === lineNo;
          return (
            <li
              key={`log-L${lineNo}`}
              ref={shouldVirtualize ? (node) => bindRowRef(idx, node) : undefined}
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
        {shouldVirtualize && bottomPad > 0 && (
          <li
            key="log-vpad-bottom"
            role="presentation"
            aria-hidden="true"
            style={{ height: bottomPad, padding: 0, border: 0, minHeight: 0 }}
          />
        )}
      </ol>
    </section>
  );
}
