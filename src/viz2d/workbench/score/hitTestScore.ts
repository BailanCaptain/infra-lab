import type { InstanceId, LaneKey, RequestId } from "../../../sim/pareto/a3/workbenchContracts";
import type { TimeRange } from "../../../sim/pareto/a3/workbenchV25Contracts";
import type {
  CssRect,
  ScoreLayoutGeometryV25,
  ScoreLayoutRowV25,
  ScoreLayoutSegmentV25,
  ScoreRulerItlGapV25,
} from "./layoutScore";

/* ==========================================================================
   V25 Stage 02 Deterministic Hit-Testing (§1.2, §1.3, §6.1)
   Reverse-maps CSS-px coordinates against the single layoutScore geometry.
   Zero React / DOM dependencies.
   ========================================================================== */

export type ScoreHitTargetV25 =
  | {
      readonly kind: "subpixel-diamond";
      readonly rowId: string;
      readonly primary: ScoreLayoutSegmentV25;
      /** All overlapping sub-pixel candidates sorted ascending by startMs (§1.2). */
      readonly candidates: readonly ScoreLayoutSegmentV25[];
      readonly zoomRangeMs: TimeRange;
    }
  | {
      readonly kind: "itl-gap";
      readonly gap: ScoreRulerItlGapV25;
    }
  | {
      readonly kind: "segment";
      readonly rowId: string;
      readonly segment: ScoreLayoutSegmentV25;
      readonly reqId: RequestId | null;
      readonly lane: LaneKey | null;
      readonly stepIndex: number | null;
    }
  | {
      readonly kind: "anchor-slots";
      readonly rowId: string;
      readonly instanceId: InstanceId;
    }
  | {
      readonly kind: "anchor-kv";
      readonly rowId: string;
      readonly instanceId: InstanceId;
    }
  | {
      readonly kind: "anchor-instance";
      readonly rowId: string;
      readonly instanceId: InstanceId;
    }
  | {
      readonly kind: "queue-row";
      readonly rowId: string;
      readonly queueKind: "ingress" | "handoff";
    }
  | {
      readonly kind: "time-track";
      readonly rowId: string | null;
      readonly timeMs: number;
    };

function rectContains(r: CssRect, x: number, y: number): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}

function hitAnchor(row: ScoreLayoutRowV25, x: number, y: number): ScoreHitTargetV25 | null {
  if (!rectContains(row.anchorRect, x, y)) return null;

  if (row.kind === "ingressQueue") {
    return Object.freeze({ kind: "queue-row", rowId: row.rowId, queueKind: "ingress" });
  }
  if (row.kind === "handoff") {
    return Object.freeze({ kind: "queue-row", rowId: row.rowId, queueKind: "handoff" });
  }

  if (row.instanceId && row.anchorSubRects) {
    const sub = row.anchorSubRects;
    if (rectContains(sub.seqBox, x, y) || rectContains(sub.slotBarRect, x, y)) {
      return Object.freeze({ kind: "anchor-slots", rowId: row.rowId, instanceId: row.instanceId });
    }
    if (rectContains(sub.kvTextBox, x, y) || rectContains(sub.kvBarRect, x, y)) {
      return Object.freeze({ kind: "anchor-kv", rowId: row.rowId, instanceId: row.instanceId });
    }
    return Object.freeze({ kind: "anchor-instance", rowId: row.rowId, instanceId: row.instanceId });
  }

  return null;
}

function isSegmentRevealedAtClock(seg: ScoreLayoutSegmentV25, clockMs: number): boolean {
  if (seg.kind === "output-token" || seg.kind === "control-event") {
    return seg.startMs <= clockMs + 1e-6;
  }
  if (seg.kind === "transfer-payload" && (!seg.isSubPixel || !seg.diamondCenter)) {
    return seg.startMs <= clockMs + 1e-6;
  }
  return true;
}

/**
 * Deterministic reverse lookup against `ScoreLayoutGeometryV25` using content-relative CSS px `(x, y)`.
 *
 * Priority order:
 * 1. Sub-pixel `< 1.5px` diamond `24×24px` transparent hitboxes (collecting all overlapping candidates in time order)
 * 2. RequestLifecycleRuler ITL interval gaps (click to inspect co-batch step & open LayerLens)
 * 3. Timeline segments (compute bars, kv-hold bands, transfer payloads, waits, outputs)
 * 4. Left hardware anchor interactive zones (slots, KV bar, machine identity, queue rows)
 * 5. Time track scrub coordinate (`timeScale.tAt(x)`)
 */
export function hitTestScore(layout: ScoreLayoutGeometryV25, x: number, y: number): ScoreHitTargetV25 | null {
  if (x < 0 || x > layout.width || y < 0 || y > layout.contentHeight) {
    return null;
  }

  // 1. Sub-pixel diamond hitboxes (check across rows, collect overlapping candidates sorted by startMs)
  const diamondHits: ScoreLayoutSegmentV25[] = [];
  for (const row of layout.rows) {
    for (const seg of row.segments) {
      if (
        seg.isSubPixel &&
        isSegmentRevealedAtClock(seg, layout.clockMs) &&
        rectContains(seg.hitRect, x, y)
      ) {
        diamondHits.push(seg);
      }
    }
  }
  if (diamondHits.length > 0) {
    // Prefer transfer-payload first if coincident at same timestamp, otherwise chronological startMs
    diamondHits.sort(
      (a, b) =>
        a.startMs - b.startMs ||
        (a.kind === "transfer-payload" ? 0 : 1) - (b.kind === "transfer-payload" ? 0 : 1) ||
        a.eventId.localeCompare(b.eventId),
    );
    const primary = diamondHits[0]!;
    const fallbackRange: TimeRange = [primary.startMs, primary.endMs] as const;
    return Object.freeze({
      kind: "subpixel-diamond",
      rowId: primary.rowId,
      primary,
      candidates: Object.freeze(diamondHits),
      zoomRangeMs: primary.zoomRangeMs ?? fallbackRange,
    });
  }

  // 2. Request ruler ITL gaps (reverse order to match paint order)
  if (rectContains(layout.ruler.rect, x, y)) {
    for (let i = layout.ruler.itlGaps.length - 1; i >= 0; i--) {
      const gap = layout.ruler.itlGaps[i]!;
      if (rectContains(gap.hitRect, x, y)) {
        return Object.freeze({ kind: "itl-gap", gap });
      }
    }
  }

  // 3. Row-scoped anchor & segment checks
  let matchedRow: ScoreLayoutRowV25 | null = null;
  for (const row of layout.rows) {
    if (y >= row.y0 && y <= row.y1) {
      matchedRow = row;
      break;
    }
  }

  if (matchedRow) {
    const anchorHit = hitAnchor(matchedRow, x, y);
    if (anchorHit) return anchorHit;

    // Non-sub-pixel timeline segments (reverse iteration so top-painted segment wins)
    for (let i = matchedRow.segments.length - 1; i >= 0; i--) {
      const seg = matchedRow.segments[i]!;
      if (
        !seg.isSubPixel &&
        isSegmentRevealedAtClock(seg, layout.clockMs) &&
        rectContains(seg.hitRect, x, y)
      ) {
        return Object.freeze({
          kind: "segment",
          rowId: matchedRow.rowId,
          segment: seg,
          reqId: seg.reqId,
          lane: seg.lane,
          stepIndex: seg.stepIndex,
        });
      }
    }
  }

  // 4. Time track fallback for scrub / click-to-seek
  if (x >= layout.timeScale.timeStartX && x <= layout.timeScale.timeStartX + layout.timeScale.timeWidth) {
    return Object.freeze({
      kind: "time-track",
      rowId: matchedRow?.rowId ?? null,
      timeMs: layout.timeScale.tAt(x),
    });
  }

  return null;
}
