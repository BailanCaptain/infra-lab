import type { FaultTimelineEvent, LogAnalysisReport } from "../../../sim/troubleshoot/logAnalyzer";

export type OscilloscopeZoom = 1 | 2 | 4;

export const OSCILLOSCOPE_ZOOMS: readonly OscilloscopeZoom[] = [1, 2, 4];

export function formatDeltaMs(deltaMs: number): string {
  const abs = Math.abs(deltaMs);
  const sign = deltaMs >= 0 ? "+" : "-";
  if (abs < 1000) return `${sign}${Math.round(abs)} ms`;
  if (abs < 60_000) return `${sign}${(abs / 1000).toFixed(2)} s`;
  return `${sign}${(abs / 60_000).toFixed(1)} min`;
}

export interface OscLaneLayout {
  readonly rank: number;
  readonly row: number;
  readonly y: number;
  readonly height: number;
  readonly subRowCount: number;
  readonly isPrimaryRank: boolean;
}

export interface OscSpanLayout {
  readonly event: FaultTimelineEvent;
  readonly row: number;
  readonly subRow: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly cy: number;
  readonly isRoot: boolean;
}

export interface OscDeltaTagLayout {
  readonly event: FaultTimelineEvent;
  readonly row: number;
  readonly x1: number;
  readonly x2: number;
  readonly y: number;
  readonly text: string;
}

export interface OscilloscopeLayout {
  readonly events: readonly FaultTimelineEvent[];
  readonly ranks: readonly number[];
  readonly rootEvent: FaultTimelineEvent;
  readonly cascadeEvents: readonly FaultTimelineEvent[];
  readonly useRealTime: boolean;
  readonly minT: number;
  readonly maxT: number;
  readonly spanT: number;
  readonly labelW: number;
  readonly plotW: number;
  readonly rightPad: number;
  readonly totalW: number;
  readonly headerH: number;
  readonly plotBottom: number;
  readonly totalH: number;
  readonly lanes: readonly OscLaneLayout[];
  readonly spanLayoutById: ReadonlyMap<string, OscSpanLayout>;
  readonly rootLayout: OscSpanLayout;
  readonly deltaTags: readonly OscDeltaTagLayout[];
}

const SPAN_H = 22;
const SUB_ROW_PITCH = 27;
const LANE_PAD_Y = 7;
const MIN_SPAN_GAP_PX = 8;

export function computeOscilloscopeLayout(
  report: LogAnalysisReport,
  zoom: OscilloscopeZoom = 1,
): OscilloscopeLayout | null {
  const raw = report.firstFaultVerdict.timelineEvents ?? [];
  const events = raw.filter((ev) => ev.rank !== null);
  if (events.length === 0) return null;

  const rankSet = new Set<number>(report.detectedRanks);
  for (const ev of events) {
    if (ev.rank !== null) rankSet.add(ev.rank);
  }
  const ranks = [...rankSet].sort((a, b) => a - b);
  if (ranks.length === 0) return null;

  const validTimes = events
    .map((ev) => ev.timestampMs)
    .filter((t): t is number => typeof t === "number" && Number.isFinite(t));
  const useRealTime = validTimes.length >= 2;
  const minT = useRealTime ? Math.min(...validTimes) : Math.min(...events.map((ev) => ev.lineNumber));
  const maxT = useRealTime ? Math.max(...validTimes) : Math.max(...events.map((ev) => ev.lineNumber));
  const spanT = Math.max(1, maxT - minT);

  const labelW = 86;
  const basePlotW = 500;
  const plotW = basePlotW * zoom;
  const rightPad = 84;
  const totalW = labelW + plotW + rightPad;
  const headerH = 24;

  const posPctOf = (ev: FaultTimelineEvent): number => {
    if (useRealTime && ev.timestampMs !== null) {
      return 4 + ((ev.timestampMs - minT) / spanT) * 76;
    }
    return 4 + ((ev.lineNumber - minT) / spanT) * 76;
  };
  const xOfPct = (pct: number) => labelW + (pct / 100) * plotW;

  const rootEvent =
    events.find((ev) => ev.kind === "root-cause" && ev.rank === report.firstFaultVerdict.rank) ??
    events.find((ev) => ev.kind === "root-cause") ??
    events[0]!;
  const cascadeEvents = events.filter(
    (ev) => ev.id !== rootEvent.id && (ev.kind === "confirmed-cascade" || ev.kind === "unattributed-cascade"),
  );

  // Bucket events per rank & pack overlapping same-lane spans into clean vertical sub-rows (0px overlap)
  const eventsByRank = new Map<
    number,
    Array<{ ev: FaultTimelineEvent; x: number; w: number; isRoot: boolean }>
  >();
  for (const r of ranks) eventsByRank.set(r, []);

  for (const ev of events) {
    const r = ev.rank!;
    const sx = xOfPct(posPctOf(ev));
    const isRoot = ev.id === rootEvent.id || ev.kind === "root-cause";
    const displayTag = `L${ev.lineNumber} ${ev.signalTag.slice(0, 14)}`;
    const spanW = Math.max(88, Math.min(168, Math.ceil(displayTag.length * 6.9 + (isRoot ? 26 : 18))));
    const clampedX = Math.max(labelW + 4, Math.min(labelW + plotW - spanW - 4, sx));
    eventsByRank.get(r)?.push({ ev, x: clampedX, w: spanW, isRoot });
  }

  const lanes: OscLaneLayout[] = [];
  const spanLayoutById = new Map<string, OscSpanLayout>();
  let cursorY = headerH;

  ranks.forEach((rank, row) => {
    const laneItems = [...(eventsByRank.get(rank) ?? [])].sort(
      (a, b) => a.x - b.x || a.ev.lineNumber - b.ev.lineNumber,
    );
    const subRowEnds: number[] = [];
    const placed: Array<{ item: (typeof laneItems)[number]; subRow: number }> = [];

    for (const item of laneItems) {
      let targetSubRow = subRowEnds.findIndex((endX) => item.x >= endX + MIN_SPAN_GAP_PX);
      if (targetSubRow === -1) {
        targetSubRow = subRowEnds.length;
        subRowEnds.push(item.x + item.w);
      } else {
        subRowEnds[targetSubRow] = item.x + item.w;
      }
      placed.push({ item, subRow: targetSubRow });
    }

    const subRowCount = Math.max(1, subRowEnds.length);
    const laneHeight = Math.max(38, subRowCount * SUB_ROW_PITCH + LANE_PAD_Y * 2 - 4);
    const laneY = cursorY;
    lanes.push({
      rank,
      row,
      y: laneY,
      height: laneHeight,
      subRowCount,
      isPrimaryRank: rank === rootEvent.rank,
    });

    for (const { item, subRow } of placed) {
      const spanY = laneY + LANE_PAD_Y + subRow * SUB_ROW_PITCH;
      spanLayoutById.set(item.ev.id, {
        event: item.ev,
        row,
        subRow,
        x: item.x,
        y: spanY,
        w: item.w,
        h: SPAN_H,
        cy: spanY + SPAN_H * 0.5,
        isRoot: item.isRoot,
      });
    }

    cursorY += laneHeight + 2;
  });

  const plotBottom = cursorY + 2;
  const totalH = plotBottom + 8;
  const rootLayout = spanLayoutById.get(rootEvent.id)!;

  // One clean lane-aligned delta tag per cascade rank in dedicated right margin
  const deltaTags: OscDeltaTagLayout[] = [];
  const deltaRowSeen = new Set<number>();
  for (const ce of cascadeEvents) {
    const ceLayout = spanLayoutById.get(ce.id);
    if (!ceLayout || deltaRowSeen.has(ceLayout.row)) continue;
    deltaRowSeen.add(ceLayout.row);
    const deltaText =
      useRealTime && rootEvent.timestampMs !== null && ce.timestampMs !== null
        ? formatDeltaMs(ce.timestampMs - rootEvent.timestampMs)
        : `L${rootEvent.lineNumber}→L${ce.lineNumber}`;
    deltaTags.push({
      event: ce,
      row: ceLayout.row,
      x1: ceLayout.x + ceLayout.w + 2,
      x2: labelW + plotW + 5,
      y: ceLayout.cy,
      text: deltaText,
    });
  }

  return {
    events,
    ranks,
    rootEvent,
    cascadeEvents,
    useRealTime,
    minT,
    maxT,
    spanT,
    labelW,
    plotW,
    rightPad,
    totalW,
    headerH,
    plotBottom,
    totalH,
    lanes,
    spanLayoutById,
    rootLayout,
    deltaTags,
  };
}
