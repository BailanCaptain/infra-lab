import type { LayerGraph, Operator } from "../../sim/modelspec/graph";
import { operatorGroup } from "./layerIdentity";

const colors = {
  board: "var(--dim)",
  idle: "var(--muted)",
  attention: "var(--mx-state-out, var(--color-kv))",
  expert: "var(--mx-state-in, var(--color-token))",
  shared: "var(--mx-state-in, var(--color-token-ink))",
  amber: "var(--color-weight)",
  linear: "var(--mx-state-active, var(--color-ink-muted))",
};
export const tone = (op: Operator) => colors[operatorGroup(op)];

export interface PositionedOp {
  op: Operator;
  index: number;
  x: number;
  y: number;
  panel: number;
  width: number;
  height: number;
}
export type Point = readonly [number, number];

export interface HeaderBox {
  panel: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function estimateTextWidth(text: string, cjkPx: number, asciiPx: number) {
  let w = 0;
  for (const ch of text) {
    w += ch.charCodeAt(0) > 0x7f ? cjkPx : asciiPx;
  }
  return w;
}

function estimateShapeWidth(text: string) {
  let w = 0;
  for (const ch of text) {
    // Monospace math symbols like × (U+00D7) and ≤ (U+2264) occupy 1 mono cell; CJK ideographs occupy ~12.6px
    w += ch.charCodeAt(0) >= 0x2e80 ? 12.6 : 7.6;
  }
  return w;
}

export function panelHeaderBoxes(
  graph: LayerGraph,
  panels: ReadonlyArray<{ x: number; y: number; width: number; height: number }>,
  rightReserves?: readonly [number, number],
): HeaderBox[] {
  const isMoe = graph.ops.some((op) => op.kind === "router");
  return panels.map((p, i) => {
    const panelLeft = p.x - p.width / 2;
    const panelRight = p.x + p.width / 2;
    const title = i === 0 ? "注意力与状态" : "前馈与残差";
    const sub = i === 0 ? graph.attention : isMoe ? "MoE · 路由与残差" : "Dense · 前馈与残差";
    const textW = 14 + 8 + estimateTextWidth(title, 14, 8.5) + 8 + 9 + estimateTextWidth(sub, 13, 7.8) + 8;
    const rightReserve = Math.max(4, rightReserves?.[i] ?? 4);
    return {
      panel: i,
      x0: panelLeft + 12,
      y0: p.y + 8,
      x1: Math.max(panelLeft + 44, Math.min(panelRight - rightReserve, panelLeft + 16 + textW)),
      y1: p.y + 37,
    };
  });
}

interface IndexedRowEntry {
  op: Operator;
  globalIdx: number;
  row: number;
  slot: number;
  rowLen: number;
}

function buildPanelRows(ops: readonly Operator[], allOps: readonly Operator[]) {
  const rowOf = new Map<string, number>();
  const rows: Operator[][] = [];
  for (const op of ops) {
    let row = Math.max(-1, ...op.inputs.map((id) => rowOf.get(id) ?? -1)) + 1;
    while (rows[row]?.length === 2) row++;
    if (!rows[row]) rows[row] = [];
    rows[row]!.push(op);
    rowOf.set(op.id, row);
  }
  const entries: IndexedRowEntry[] = rows.flatMap((r, rowIdx) =>
    r.map((op, slot) => ({
      op,
      globalIdx: allOps.indexOf(op),
      row: rowIdx,
      slot,
      rowLen: r.length,
    })),
  );
  return { rows, entries };
}

interface SkipSpec {
  edgeKey: string;
  gutterGroup: 0 | 1;
  side: -1 | 1;
  minRow: number;
  maxRow: number;
  span: number;
  lane: number;
}

type Face = "top" | "bottom" | "left" | "right";

/**
 * Dynamic non-overlapping skip-lane layout (V2 Architectural Bus Routing):
 * - Stacked threshold: width < 700
 * - Desktop: centered corridor (>= 64px, 12px lane pitch, >= 20px node buffer), 56px nodes, 16px sibling gap
 * - Mobile stacked: 20px outer margin, 10px lane pitch, 14px node clearance (adaptive fallback >= 12px if ultra-dense)
 * - Short dependencies ride inner lanes, long residuals ride outer lanes, with non-crossing port ordering
 * - headerBoxes feed pre-routing obstacle checks; < 14px single-port horizontal jogs snap straight.
 */
export function layerLayout(graph: LayerGraph, width = 824) {
  const rawSplit = graph.ops.findIndex((op) => op.id.endsWith(".post_attention_layernorm"));
  const boundary = rawSplit > 0 ? rawSplit : Math.ceil(graph.ops.length / 2);
  const g0 = buildPanelRows(graph.ops.slice(0, boundary), graph.ops);
  const g1 = buildPanelRows(graph.ops.slice(boundary), graph.ops);
  const groups = [g0, g1] as const;

  const stacked = width < 700;
  const column = stacked ? width : width / 2;
  const lanePitch = stacked ? (width < 300 ? 8 : 10) : 12;
  const siblingGap = stacked ? 12 : 16;
  const baseBoxHeight = stacked ? 52 : 56;
  const rowNetGap = 30;
  const headerTop = 58;
  const bottomPad = 24;

  // Map every operator ID to its panel + topological row + stacked global row + horizontal slot
  const metaById = new Map<string, IndexedRowEntry & { panel: 0 | 1; globalRow: number }>();
  groups.forEach((g, pIdx) => {
    const panel = pIdx as 0 | 1;
    const rowBase = panel === 1 ? g0.rows.length : 0;
    for (const e of g.entries) {
      metaById.set(e.op.id, { ...e, panel, globalRow: rowBase + e.row });
    }
  });

  // 1. Identify skip routes & planar center-spine pass-throughs BEFORE sizing nodes
  const skipSpecs: SkipSpec[] = [];
  const skipMap = new Map<string, SkipSpec>();
  const spineEdges = new Set<string>();
  const spineIntervals: [Array<[number, number]>, Array<[number, number]>] = [[], []];
  let crossBridgeCount = 0;

  for (const dstMeta of metaById.values()) {
    dstMeta.op.inputs.forEach((srcId, inputIdx) => {
      const srcMeta = metaById.get(srcId);
      if (!srcMeta) return;
      const cross = dstMeta.panel !== srcMeta.panel;
      const edgeKey = `${srcId}->${dstMeta.op.id}#${inputIdx}`;
      if (cross && !stacked) {
        crossBridgeCount++;
        return;
      }
      // In stacked mode, ALL cross-panel edges route via the right outer skip-gutter
      // so no wire ever cuts through panel 2's left-aligned header text exclusion zone.
      const rowDelta = stacked ? dstMeta.globalRow - srcMeta.globalRow : dstMeta.row - srcMeta.row;
      if (!cross && rowDelta > 1 && dstMeta.rowLen === 1) {
        const panelRows = groups[dstMeta.panel]!.rows;
        let allMidDual = true;
        for (let r = srcMeta.row + 1; r < dstMeta.row; r++) {
          if (panelRows[r]?.length !== 2) {
            allMidDual = false;
            break;
          }
        }
        const used = spineIntervals[dstMeta.panel]!;
        const free = used.every(([lo, hi]) => dstMeta.row <= lo || srcMeta.row >= hi);
        if (allMidDual && free) {
          used.push([srcMeta.row, dstMeta.row]);
          spineEdges.add(edgeKey);
          return;
        }
      }
      if (cross || rowDelta > 1) {
        const gutterGroup: 0 | 1 = stacked ? 0 : dstMeta.panel;
        const srcOffset = srcMeta.rowLen === 2 ? (srcMeta.slot === 0 ? -1 : 1) : 0;
        const dstOffset = dstMeta.rowLen === 2 ? (dstMeta.slot === 0 ? -1 : 1) : 0;
        const side: -1 | 1 =
          stacked && cross
            ? 1
            : srcOffset !== 0
              ? (srcOffset as -1 | 1)
              : dstOffset !== 0
                ? (dstOffset as -1 | 1)
                : inputIdx % 2 === 0
                  ? -1
                  : 1;
        const minRow = stacked
          ? Math.min(srcMeta.globalRow, dstMeta.globalRow)
          : Math.min(srcMeta.row, dstMeta.row);
        const maxRow = stacked
          ? Math.max(srcMeta.globalRow, dstMeta.globalRow)
          : Math.max(srcMeta.row, dstMeta.row);
        const spec: SkipSpec = {
          edgeKey,
          gutterGroup,
          side,
          minRow,
          maxRow,
          span: maxRow - minRow,
          lane: 0,
        };
        skipSpecs.push(spec);
        skipMap.set(edgeKey, spec);
      }
    });
  }

  // 2. Greedy interval-packing per (gutterGroup, side): short deps inner (lane 0), long residuals outer
  const laneCounts: [Record<-1 | 1, number>, Record<-1 | 1, number>] = [
    { [-1]: 0, [1]: 0 },
    { [-1]: 0, [1]: 0 },
  ];
  for (const groupIdx of [0, 1] as const) {
    for (const side of [-1, 1] as const) {
      const bucket = skipSpecs
        .filter((s) => s.gutterGroup === groupIdx && s.side === side)
        .sort((a, b) => a.span - b.span || a.minRow - b.minRow);
      const intervalsPerLane: Array<Array<[number, number]>> = [];
      for (const item of bucket) {
        let chosen = intervalsPerLane.findIndex((ranges) =>
          ranges.every(([lo, hi]) => item.maxRow < lo || item.minRow > hi),
        );
        if (chosen < 0) {
          chosen = intervalsPerLane.length;
          intervalsPerLane.push([]);
        }
        intervalsPerLane[chosen]!.push([item.minRow, item.maxRow]);
        item.lane = chosen;
      }
      laneCounts[groupIdx]![side] = intervalsPerLane.length;
    }
  }
  if (stacked) {
    laneCounts[1] = { ...laneCounts[0] };
  }

  // 3. Reserve outer gutters & centered cross-panel corridor BEFORE sizing node widths
  let outerMargin = width < 300 ? 12 : 20;
  let nodeClearance = stacked ? 14 : 16;
  if (stacked) {
    const rawL =
      laneCounts[0][-1] > 0 ? outerMargin + (laneCounts[0][-1] - 1) * lanePitch + nodeClearance : outerMargin;
    const rawR =
      laneCounts[0][1] > 0 ? outerMargin + (laneCounts[0][1] - 1) * lanePitch + nodeClearance : outerMargin;
    if (width - rawL - rawR < 156) {
      nodeClearance = 10;
      outerMargin = Math.max(12, Math.floor((width - 156 - (rawL + rawR - outerMargin * 2 - 8)) / 2));
    }
  }
  const corridorWidth =
    !stacked && crossBridgeCount > 0 ? Math.max(64, (crossBridgeCount - 1) * lanePitch + 40) : 0;
  const crossHalfReserve = !stacked && crossBridgeCount > 0 ? Math.ceil(corridorWidth / 2) : 8;
  const seamOffset = (panel: 0 | 1, side: -1 | 1) => {
    const isInnerSeam = !stacked && ((panel === 0 && side === 1) || (panel === 1 && side === -1));
    return isInnerSeam ? crossHalfReserve : outerMargin;
  };
  const panelGutter = (panel: 0 | 1, side: -1 | 1) => {
    const count = laneCounts[panel]![side];
    const pad = seamOffset(panel, side);
    if (count > 0) return pad + (count - 1) * lanePitch + nodeClearance;
    const isInnerSeam = !stacked && ((panel === 0 && side === 1) || (panel === 1 && side === -1));
    return isInnerSeam ? pad : Math.max(pad, 14);
  };

  // Pre-compute horizontal panel geometry so narrow multi-line rows grow BEFORE port & wire placement
  const panelHoriz = ([0, 1] as const).map((panelIdx) => {
    const leftPad = panelGutter(panelIdx, -1);
    const rightPad = panelGutter(panelIdx, 1);
    const panelLeft = stacked ? 0 : column * panelIdx;
    const usableW = Math.max(72, column - leftPad - rightPad);
    const innerCenter = panelLeft + leftPad + usableW / 2;
    const twoBoxW = Math.max(32, Math.min(186, Math.floor((usableW - siblingGap) / 2)));
    const oneBoxW = Math.min(218, Math.min(usableW, twoBoxW + 34));
    return { leftPad, rightPad, panelLeft, usableW, innerCenter, twoBoxW, oneBoxW };
  });

  // Compute dynamic row heights (>= baseBoxHeight; expands for ports or narrow multi-line name/shape wrapping so engineering data never clips)
  const rowHeightFor = (op: Operator, boxW: number) => {
    const portH = op.inputs.length * 14 + 16;
    const chromeW = boxW < 126 ? 32 : boxW < 168 ? 41 : 54;
    const availW = Math.max(40, boxW - chromeW);
    const nameW = estimateTextWidth(op.name, boxW < 126 ? 12.6 : 13.4, boxW < 126 ? 7.4 : 7.8);
    const shapeW = estimateShapeWidth(op.output);
    const nameLines = Math.max(1, Math.ceil((nameW + 6) / availW));
    const shapeLines = Math.max(1, Math.ceil((shapeW + 6) / availW));
    const extraLines = nameLines - 1 + (shapeLines - 1);
    const wrapH = baseBoxHeight + extraLines * 16;
    return Math.max(baseBoxHeight, portH, wrapH);
  };
  const panelRowHeights = groups.map((g, pIdx) => {
    const { twoBoxW, oneBoxW } = panelHoriz[pIdx]!;
    return g.rows.map((r) => {
      const boxW = r.length === 2 ? twoBoxW : oneBoxW;
      return Math.max(baseBoxHeight, ...r.map((op) => rowHeightFor(op, boxW)));
    });
  });
  const panelContentHeight = (heights: readonly number[]) =>
    heights.length === 0
      ? headerTop + baseBoxHeight + bottomPad
      : headerTop +
        heights.reduce((acc, h) => acc + h, 0) +
        Math.max(0, heights.length - 1) * rowNetGap +
        bottomPad;

  const rawH0 = panelContentHeight(panelRowHeights[0]!);
  const rawH1 = panelContentHeight(panelRowHeights[1]!);
  const sharedDesktopH = Math.max(rawH0, rawH1);

  const panels = ([0, 1] as const).map((i) => {
    const y = i === 1 && stacked ? rawH0 : 0;
    const height = stacked ? (i === 0 ? rawH0 : rawH1) : sharedDesktopH;
    const x = column * (stacked ? 0.5 : 0.5 + i);
    return { x, y, width: column, height };
  });
  // Reserve actual right-side vertical bus corridor from headerBoxes so vertical lanes never touch headers down to 240px
  const rightHeaderReserve = (panelIdx: 0 | 1) => {
    const count = laneCounts[stacked ? 0 : panelIdx]![1];
    if (count <= 0) return 4;
    const pad = seamOffset(stacked ? 0 : panelIdx, 1);
    return pad + (count - 1) * lanePitch + 6;
  };
  const headerBoxes = panelHeaderBoxes(graph, panels, [rightHeaderReserve(0), rightHeaderReserve(1)]);

  // 4. Position nodes inside remaining gutter-safe panel bounds
  const nodes: PositionedOp[] = ([0, 1] as const).flatMap((panelIdx) => {
    const p = panels[panelIdx]!;
    const g = groups[panelIdx]!;
    const rHeights = panelRowHeights[panelIdx]!;
    const { innerCenter, twoBoxW, oneBoxW } = panelHoriz[panelIdx]!;

    const extraTotal = p.height - (stacked ? (panelIdx === 0 ? rawH0 : rawH1) : panelContentHeight(rHeights));
    const extraStep = g.rows.length > 1 ? Math.max(0, extraTotal) / (g.rows.length - 1) : 0;

    let cursorY = p.y + headerTop;
    return g.rows.flatMap((row, rIdx) => {
      const h = rHeights[rIdx]!;
      const cy = cursorY + h / 2;
      cursorY += h + rowNetGap + extraStep;
      const w = row.length === 2 ? twoBoxW : oneBoxW;
      return row.map(
        (op, slot): PositionedOp => ({
          op,
          index: graph.ops.indexOf(op),
          panel: panelIdx,
          x: innerCenter + (slot - (row.length - 1) / 2) * (twoBoxW + siblingGap),
          y: cy,
          width: w,
          height: h,
        }),
      );
    });
  });

  // 5. Two-pass per-face port allocation + obstacle-free architectural bus routing
  const nodeById = new Map(nodes.map((n) => [n.op.id, n]));
  const verticalPortOrder = (node: PositionedOp, otherY: number, channelX: number) => {
    const dist = Math.abs(channelX - node.x);
    if (otherY < node.y - 1) return -1e6 + dist;
    if (otherY > node.y + 1) return 1e6 - dist;
    return 0;
  };
  let crossCursor = 0;

  interface PlannedEdge {
    key: string;
    src: PositionedOp;
    dst: PositionedOp;
    inputIdx: number;
    kind: "direct" | "channel" | "spine";
    channelX: number;
    srcFace: Face;
    dstFace: Face;
    srcOrder: number;
    dstOrder: number;
    isSkip: boolean;
  }

  const planned: PlannedEdge[] = nodes.flatMap((dst) =>
    dst.op.inputs.map((id, inputIdx): PlannedEdge => {
      const src = nodeById.get(id)!;
      const srcMeta = metaById.get(id)!;
      const dstMeta = metaById.get(dst.op.id)!;
      const cross = dst.panel !== src.panel;
      const edgeKey = `${id}->${dst.op.id}#${inputIdx}`;
      const skip = skipMap.get(edgeKey);

      if (spineEdges.has(edgeKey)) {
        const cx = panelHoriz[src.panel]!.innerCenter;
        const dstBias = srcMeta.rowLen === 2 ? (srcMeta.slot === 0 ? -1 : 1) : 1;
        return {
          key: edgeKey,
          src,
          dst,
          inputIdx,
          kind: "spine",
          channelX: cx,
          srcFace: "bottom",
          dstFace: "top",
          srcOrder: cx,
          dstOrder: cx + dstBias,
          isSkip: false,
        };
      }

      if (cross && !stacked) {
        const laneOffset = (crossCursor - (Math.max(1, crossBridgeCount) - 1) / 2) * lanePitch;
        crossCursor++;
        const channelX = Math.max(outerMargin, Math.min(width - outerMargin, column + laneOffset));
        const srcBlocked = srcMeta.rowLen === 2 && srcMeta.slot === 0;
        const dstBlocked = dstMeta.rowLen === 2 && dstMeta.slot === 1;
        return {
          key: edgeKey,
          src,
          dst,
          inputIdx,
          kind: "channel",
          channelX,
          srcFace: srcBlocked ? "bottom" : "right",
          dstFace: dstBlocked ? "top" : "left",
          srcOrder: srcBlocked ? channelX : verticalPortOrder(src, dst.y, channelX),
          dstOrder: dstBlocked ? channelX : verticalPortOrder(dst, src.y, channelX),
          isSkip: true,
        };
      }

      if (skip) {
        const { side, lane } = skip;
        const pIdx: 0 | 1 = stacked ? 0 : skip.gutterGroup;
        const refPanel = panels[dst.panel]!;
        const panelLeft = refPanel.x - refPanel.width / 2;
        const panelRight = refPanel.x + refPanel.width / 2;
        const pad = seamOffset(pIdx, side);
        const count = laneCounts[pIdx]![side];
        const rawCx =
          side === -1
            ? panelLeft + pad + Math.max(0, count - 1 - lane) * lanePitch
            : panelRight - pad - Math.max(0, count - 1 - lane) * lanePitch;
        const channelX = Math.max(outerMargin, Math.min(width - outerMargin, rawCx));
        const srcBlocked =
          srcMeta.rowLen === 2 && ((srcMeta.slot === 0 && side === 1) || (srcMeta.slot === 1 && side === -1));
        const dstBlocked =
          dstMeta.rowLen === 2 && ((dstMeta.slot === 0 && side === 1) || (dstMeta.slot === 1 && side === -1));
        const sideFace: Face = side === -1 ? "left" : "right";
        return {
          key: edgeKey,
          src,
          dst,
          inputIdx,
          kind: "channel",
          channelX,
          srcFace: srcBlocked ? "bottom" : sideFace,
          dstFace: dstBlocked ? "top" : sideFace,
          srcOrder: srcBlocked ? channelX : verticalPortOrder(src, dst.y, channelX),
          dstOrder: dstBlocked ? channelX : verticalPortOrder(dst, src.y, channelX),
          isSkip: true,
        };
      }

      return {
        key: edgeKey,
        src,
        dst,
        inputIdx,
        kind: "direct",
        channelX: 0,
        srcFace: "bottom",
        dstFace: "top",
        srcOrder: dst.x + inputIdx * 0.1,
        dstOrder: src.x + inputIdx * 0.1,
        isSkip: false,
      };
    }),
  );

  // Distribute strictly disjoint port coordinates on every (nodeId, face)
  const portRequests = new Map<
    string,
    Array<{ slotId: string; order: number; node: PositionedOp; face: Face }>
  >();
  const pushPort = (node: PositionedOp, face: Face, slotId: string, order: number) => {
    const k = `${node.op.id}:${face}`;
    const list = portRequests.get(k) ?? [];
    list.push({ slotId, order, node, face });
    portRequests.set(k, list);
  };
  for (const e of planned) {
    pushPort(e.src, e.srcFace, `${e.key}:src`, e.srcOrder);
    pushPort(e.dst, e.dstFace, `${e.key}:dst`, e.dstOrder);
  }

  const resolvedPorts = new Map<string, Point>();
  for (const list of portRequests.values()) {
    list.sort((a, b) => a.order - b.order || a.slotId.localeCompare(b.slotId));
    const total = list.length;
    list.forEach((req, idx) => {
      const { node, face } = req;
      const offsetIdx = idx - (total - 1) / 2;
      if (face === "top" || face === "bottom") {
        const maxHalf = Math.max(4, Math.min(node.width * 0.36, node.width / 2 - 6));
        const step = total > 1 ? Math.min(14, (maxHalf * 2) / (total - 1)) : 0;
        const px = node.x + offsetIdx * step;
        const py = face === "top" ? node.y - node.height / 2 : node.y + node.height / 2;
        resolvedPorts.set(req.slotId, [px, py]);
      } else {
        const maxHalf = Math.max(4, Math.min(node.height * 0.36, node.height / 2 - 7));
        const step = total > 1 ? Math.min(12, (maxHalf * 2) / (total - 1)) : 0;
        const px = face === "left" ? node.x - node.width / 2 : node.x + node.width / 2;
        const py = node.y + offsetIdx * step;
        resolvedPorts.set(req.slotId, [px, py]);
      }
    });
  }

  // Eliminate micro-jogs on facing cross-panel horizontal edges & nearly-aligned direct vertical edges
  for (const e of planned) {
    const [sx, sy] = resolvedPorts.get(`${e.key}:src`)!;
    const [dx, dy] = resolvedPorts.get(`${e.key}:dst`)!;
    const srcCount = portRequests.get(`${e.src.op.id}:${e.srcFace}`)?.length ?? 0;
    const dstCount = portRequests.get(`${e.dst.op.id}:${e.dstFace}`)?.length ?? 0;
    if (e.kind === "channel" && e.srcFace === "right" && e.dstFace === "left" && Math.abs(sy - dy) <= 14) {
      const dstMinY = e.dst.y - e.dst.height / 2 + 7;
      const dstMaxY = e.dst.y + e.dst.height / 2 - 7;
      const srcMinY = e.src.y - e.src.height / 2 + 7;
      const srcMaxY = e.src.y + e.src.height / 2 - 7;
      if (dstCount === 1 && sy >= dstMinY && sy <= dstMaxY) {
        resolvedPorts.set(`${e.key}:dst`, [dx, sy]);
      } else if (srcCount === 1 && dy >= srcMinY && dy <= srcMaxY) {
        resolvedPorts.set(`${e.key}:src`, [sx, dy]);
      }
    } else if (e.kind === "direct" && Math.abs(sx - dx) > 0 && Math.abs(sx - dx) <= 8) {
      if (dstCount === 1 && Math.abs(sx - e.dst.x) <= e.dst.width / 2 - 6) {
        resolvedPorts.set(`${e.key}:dst`, [sx, dy]);
      } else if (srcCount === 1 && Math.abs(dx - e.src.x) <= e.src.width / 2 - 6) {
        resolvedPorts.set(`${e.key}:src`, [dx, sy]);
      }
    }
  }

  const clearHeaderY = (x0: number, x1: number, y: number) => {
    const lo = Math.min(x0, x1) - 2;
    const hi = Math.max(x0, x1) + 2;
    let out = y;
    for (const box of headerBoxes) {
      if (hi > box.x0 && lo < box.x1 && out >= box.y0 - 2.5 && out <= box.y1 + 2.5) {
        out = box.y1 + 4;
      }
    }
    return out;
  };

  const cleanPolyline = (raw: readonly Point[]): Point[] => {
    const dedup: Point[] = [];
    for (const p of raw) {
      const prev = dedup.at(-1);
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= 0.5) dedup.push(p);
    }
    if (dedup.length <= 2) return dedup;
    const out: Point[] = [dedup[0]!];
    for (let i = 1; i < dedup.length - 1; i++) {
      const a = out.at(-1)!;
      const b = dedup[i]!;
      const c = dedup[i + 1]!;
      const sameX = Math.abs(a[0] - b[0]) < 0.5 && Math.abs(b[0] - c[0]) < 0.5;
      const sameY = Math.abs(a[1] - b[1]) < 0.5 && Math.abs(b[1] - c[1]) < 0.5;
      if (!sameX && !sameY) out.push(b);
    }
    out.push(dedup.at(-1)!);
    return out;
  };

  const gapSlots = new Map<string, number>();
  const nextGapOffset = (corridorKey: string) => {
    const n = gapSlots.get(corridorKey) ?? 0;
    gapSlots.set(corridorKey, n + 1);
    return 8 + (n % 3) * 4;
  };

  const links = planned.map((e) => {
    const [sx, sy] = resolvedPorts.get(`${e.key}:src`)!;
    const [dx, dy] = resolvedPorts.get(`${e.key}:dst`)!;
    let points: Point[];

    if (e.kind === "direct") {
      const gapSpan = Math.max(12, dy - sy);
      const midY = clearHeaderY(sx, dx, sy + gapSpan * 0.5);
      points =
        Math.abs(sx - dx) < 0.5
          ? [
              [sx, sy],
              [dx, dy],
            ]
          : [
              [sx, sy],
              [sx, midY],
              [dx, midY],
              [dx, dy],
            ];
    } else if (e.kind === "spine") {
      const cx = e.channelX;
      const startPts: Point[] =
        Math.abs(sx - cx) < 0.5
          ? [[sx, sy]]
          : [
              [sx, sy],
              [sx, sy + 12],
              [cx, sy + 12],
            ];
      const gy = clearHeaderY(cx, dx, dy - Math.min(15, rowNetGap * 0.5));
      const endPts: Point[] =
        Math.abs(dx - cx) < 0.5
          ? [[dx, dy]]
          : [
              [cx, gy],
              [dx, gy],
              [dx, dy],
            ];
      points = [...startPts, ...endPts];
    } else if (
      e.srcFace === "right" &&
      e.dstFace === "left" &&
      Math.abs(sy - dy) < 0.5 &&
      e.src.panel !== e.dst.panel &&
      !stacked
    ) {
      points = [
        [sx, sy],
        [dx, dy],
      ];
    } else {
      const cx = e.channelX;
      const startPts: Point[] =
        e.srcFace === "bottom"
          ? (() => {
              const gy = clearHeaderY(sx, cx, sy + nextGapOffset(`below:${e.src.panel}:${Math.round(sy)}`));
              return [
                [sx, sy],
                [sx, gy],
                [cx, gy],
              ];
            })()
          : [
              [sx, sy],
              [cx, sy],
            ];
      const endPts: Point[] =
        e.dstFace === "top"
          ? (() => {
              const gy = clearHeaderY(cx, dx, dy - nextGapOffset(`above:${e.dst.panel}:${Math.round(dy)}`));
              return [
                [cx, gy],
                [dx, gy],
                [dx, dy],
              ];
            })()
          : [
              [cx, dy],
              [dx, dy],
            ];
      points = [...startPts, ...endPts];
    }

    return { src: e.src, dst: e.dst, points: cleanPolyline(points), isSkip: e.isSkip };
  });

  const last = panels[1]!;
  const crossings = findOrthogonalCrossings(links);
  return { nodes, links, width, height: last.y + last.height, panels, headerBoxes, stacked, crossings };
}

export interface WireCrossing {
  horizontalLink: number;
  verticalLink: number;
  x: number;
  y: number;
}

export function findOrthogonalCrossings(links: ReadonlyArray<{ points: readonly Point[] }>): WireCrossing[] {
  const crossings: WireCrossing[] = [];
  for (let i = 0; i < links.length; i++) {
    const ptsA = links[i]!.points;
    for (let j = i + 1; j < links.length; j++) {
      const ptsB = links[j]!.points;
      for (let a = 1; a < ptsA.length; a++) {
        const a0 = ptsA[a - 1]!,
          a1 = ptsA[a]!;
        const aHoriz = Math.abs(a0[1] - a1[1]) < 0.5;
        const aVert = Math.abs(a0[0] - a1[0]) < 0.5;
        if (!aHoriz && !aVert) continue;
        for (let b = 1; b < ptsB.length; b++) {
          const b0 = ptsB[b - 1]!,
            b1 = ptsB[b]!;
          const bHoriz = Math.abs(b0[1] - b1[1]) < 0.5;
          const bVert = Math.abs(b0[0] - b1[0]) < 0.5;
          if (aHoriz && bVert) {
            const hx0 = Math.min(a0[0], a1[0]),
              hx1 = Math.max(a0[0], a1[0]);
            const vy0 = Math.min(b0[1], b1[1]),
              vy1 = Math.max(b0[1], b1[1]);
            const x = b0[0],
              y = a0[1];
            if (x > hx0 + 1 && x < hx1 - 1 && y > vy0 + 1 && y < vy1 - 1) {
              crossings.push({ horizontalLink: i, verticalLink: j, x, y });
            }
          } else if (aVert && bHoriz) {
            const hx0 = Math.min(b0[0], b1[0]),
              hx1 = Math.max(b0[0], b1[0]);
            const vy0 = Math.min(a0[1], a1[1]),
              vy1 = Math.max(a0[1], a1[1]);
            const x = a0[0],
              y = b0[1];
            if (x > hx0 + 1 && x < hx1 - 1 && y > vy0 + 1 && y < vy1 - 1) {
              crossings.push({ horizontalLink: j, verticalLink: i, x, y });
            }
          }
        }
      }
    }
  }
  return crossings;
}

export function roundedRoute(points: readonly Point[], radius = 6, minEndStraight = 8) {
  const start = points[0]!;
  let path = `M${start[0]},${start[1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!,
      b = points[i]!,
      c = points[i + 1]!;
    const before = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const after = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (!before || !after) {
      path += ` L${b[0]},${b[1]}`;
      continue;
    }
    const maxAfter = i === points.length - 2 ? Math.max(0, after - minEndStraight) : after / 2;
    const d = Math.min(radius, before / 2, after / 2, maxAfter);
    if (d <= 0.25) {
      path += ` L${b[0]},${b[1]}`;
      continue;
    }
    const xy = (other: Point, f: number) =>
      [b[0] + (other[0] - b[0]) * f, b[1] + (other[1] - b[1]) * f].join(",");
    path += ` L${xy(a, d / before)} Q${b[0]},${b[1]} ${xy(c, d / after)}`;
  }
  return `${path} L${points.at(-1)!.join(",")}`;
}
