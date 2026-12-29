import type { RuntimeLoad } from "../../../../sim/pareto/a3/workbenchSnapshots";
import { chartScale, chartValueSlots, metricPath } from "../performanceGeometry";
import type { ExportSweepDataset, ExportSweepSeries } from "./exportSweepData";
import { type PlateFrameContext, renderMonographPlateSvg } from "./monographPlateFrame";
import {
  escapeXml,
  formatNumber,
  LAYOUT_METRICS,
  type MonographExportPalette,
  safeCoord,
} from "./monographTheme";

interface CurveLine {
  readonly side: "A" | "B";
  readonly values: readonly (number | null)[];
  readonly color: string;
  readonly dashed?: boolean;
  readonly dotted?: boolean;
  readonly secondary?: boolean;
}

interface PanelInput {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly title: string;
  readonly unit: string;
  readonly secondaryUnit?: string;
  readonly slots: readonly number[];
  readonly selectedX: number;
  readonly lines: readonly CurveLine[];
  readonly sloMs?: number | null;
  readonly measuredPoint?: { readonly x: number; readonly y: number; readonly label: string } | null;
  readonly palette: MonographExportPalette;
}

function renderCurvePanel(input: PanelInput): string {
  const {
    x,
    y,
    width,
    height,
    title,
    unit,
    secondaryUnit,
    slots,
    selectedX,
    lines,
    sloMs,
    measuredPoint,
    palette: p,
  } = input;
  const dual = Boolean(secondaryUnit && lines.some((l) => l.secondary));
  const padL = 56;
  const padR = dual ? 54 : 18;
  const padT = 34;
  const padB = 30;
  const plotW = Math.max(80, width - padL - padR);
  const plotH = Math.max(70, height - padT - padB);

  const primaryVals: (number | null)[] = lines.filter((l) => !l.secondary).flatMap((l) => [...l.values]);
  if (sloMs != null && Number.isFinite(sloMs)) primaryVals.push(sloMs * 1.15);
  if (measuredPoint && Number.isFinite(measuredPoint.y)) primaryVals.push(measuredPoint.y);
  const secondaryVals: (number | null)[] = lines.filter((l) => l.secondary).flatMap((l) => [...l.values]);

  const primaryScale = chartScale(primaryVals, plotH, 4);
  const secondaryScale = dual ? chartScale(secondaryVals, plotH, 4) : null;
  const slotted = chartValueSlots(slots, Math.max(1, plotW - 24));
  const xs = slotted.xs.map((v) => v + 12);
  const selIdx = slots.indexOf(selectedX);
  const cursorX = selIdx >= 0 ? xs[selIdx]! : (xs[xs.length - 1] ?? plotW / 2);

  const gridSvg = primaryScale.ticks
    .map((tick) => {
      const ty = primaryScale.y(tick);
      return (
        `<line x1="0" y1="${safeCoord(ty)}" x2="${safeCoord(plotW)}" y2="${safeCoord(ty)}" stroke="${p.grid}" stroke-width="1" />` +
        `<text x="-8" y="${safeCoord(ty + 4)}" text-anchor="end" class="mono-tick" fill="${p.inkMuted}">${escapeXml(formatNumber(tick, tick < 10 ? 1 : 0))}</text>`
      );
    })
    .join("");

  const rightTicksSvg = secondaryScale
    ? secondaryScale.ticks
        .map((tick) => {
          const ty = secondaryScale.y(tick);
          return `<text x="${safeCoord(plotW + 8)}" y="${safeCoord(ty + 4)}" class="mono-tick" fill="${p.inkFaint}">${escapeXml(formatNumber(tick, tick < 10 ? 2 : 0))}</text>`;
        })
        .join("")
    : "";

  const sloY = sloMs != null && Number.isFinite(sloMs) ? primaryScale.y(sloMs) : null;
  const sloBandSvg =
    sloY !== null
      ? `<rect x="0" y="0" width="${safeCoord(plotW)}" height="${safeCoord(Math.max(0, Math.min(plotH, sloY)))}" fill="${p.accentSoft}" fill-opacity="0.42" />`
      : "";
  const sloLineAndBadgeSvg =
    sloY !== null
      ? `<line x1="0" y1="${safeCoord(sloY)}" x2="${safeCoord(plotW)}" y2="${safeCoord(sloY)}" stroke="${p.accent}" stroke-width="1.4" stroke-dasharray="6 4" />` +
        `<rect x="${safeCoord(plotW - 98)}" y="${safeCoord(Math.max(2, sloY - 19))}" width="94" height="17" rx="3" fill="${p.accentSoft}" stroke="${p.accent}" stroke-width="0.9" />` +
        `<text x="${safeCoord(plotW - 51)}" y="${safeCoord(Math.max(13.5, sloY - 7.5))}" text-anchor="middle" class="mono-eyebrow" fill="${p.accent}">SLO ${escapeXml(formatNumber(sloMs, 0))} ${escapeXml(unit)}</text>`
      : "";

  const seriesSvg = lines
    .map((line) => {
      const scale = line.secondary && secondaryScale ? secondaryScale : primaryScale;
      const d = metricPath(xs, line.values, scale.y);
      const dash = line.dashed ? ' stroke-dasharray="6 4"' : line.dotted ? ' stroke-dasharray="2 3"' : "";
      const sw = line.dashed || line.dotted ? "1.6" : line.side === "B" ? "2.4" : "2.1";
      const dots = line.values
        .map((val, idx) => {
          if (val === null || !Number.isFinite(val)) return "";
          const cx = xs[idx]!;
          const cy = scale.y(val);
          const isCur = idx === selIdx;
          const r = isCur ? 4.4 : line.dotted ? 2.0 : 3.0;
          return `<circle cx="${safeCoord(cx)}" cy="${safeCoord(cy)}" r="${r}" fill="${isCur ? line.color : p.surface}" stroke="${line.color}" stroke-width="1.6" />`;
        })
        .join("");
      const pathTag = d
        ? `<path d="${d}" fill="none" stroke="${line.color}" stroke-width="${sw}"${dash} stroke-linejoin="round" stroke-linecap="round" />`
        : "";
      return `<g>${pathTag}${dots}</g>`;
    })
    .join("");

  const curCalloutParts: string[] = [];
  if (selIdx >= 0) {
    let offsetIdx = 0;
    for (const line of lines) {
      if (line.dotted || line.secondary) continue;
      const val = line.values[selIdx];
      if (val == null || !Number.isFinite(val)) continue;
      const pillW = 86;
      const px = Math.max(4, Math.min(plotW - pillW - 4, cursorX + (offsetIdx === 0 ? 8 : -pillW - 8)));
      const py = Math.max(4, Math.min(plotH - 22, primaryScale.y(val) - 22 + offsetIdx * 20));
      curCalloutParts.push(
        `<rect x="${safeCoord(px)}" y="${safeCoord(py)}" width="${pillW}" height="18" rx="3" fill="${p.surfaceElevated}" stroke="${line.color}" stroke-width="1" />` +
          `<text x="${safeCoord(px + pillW / 2)}" y="${safeCoord(py + 12.5)}" text-anchor="middle" class="mono-tick" fill="${line.color}">${escapeXml(`${lines.some((l) => l.side === "B") ? `${line.side}: ` : ""}${formatNumber(val, 1)}`)}</text>`,
      );
      offsetIdx++;
    }
  }

  let measuredSvg = "";
  if (
    measuredPoint &&
    Number.isFinite(measuredPoint.y) &&
    Number.isFinite(measuredPoint.x) &&
    slots.length > 0
  ) {
    const exactIdx = slots.findIndex((s) => Math.abs(s - measuredPoint.x) < 1e-6);
    let mx: number | null = null;
    if (exactIdx >= 0) {
      mx = xs[exactIdx]!;
    } else if (
      slots.length >= 2 &&
      measuredPoint.x >= slots[0]! &&
      measuredPoint.x <= slots[slots.length - 1]!
    ) {
      for (let i = 0; i < slots.length - 1; i++) {
        const s0 = slots[i]!;
        const s1 = slots[i + 1]!;
        if (measuredPoint.x >= s0 && measuredPoint.x <= s1 && s1 > s0) {
          const frac =
            slotted.scale === "log2" && s0 > 0 && s1 > 0
              ? (Math.log2(measuredPoint.x) - Math.log2(s0)) / (Math.log2(s1) - Math.log2(s0))
              : (measuredPoint.x - s0) / (s1 - s0);
          mx = xs[i]! + frac * (xs[i + 1]! - xs[i]!);
          break;
        }
      }
    }
    if (mx !== null) {
      const my = primaryScale.y(measuredPoint.y);
      const textRight = mx < plotW - 92;
      measuredSvg =
        `<polygon points="${safeCoord(mx)},${safeCoord(my - 6)} ${safeCoord(mx + 6)},${safeCoord(my)} ${safeCoord(mx)},${safeCoord(my + 6)} ${safeCoord(mx - 6)},${safeCoord(my)}" fill="${p.comm}" stroke="${p.surface}" stroke-width="1.5" />` +
        `<text x="${safeCoord(textRight ? mx + 10 : mx - 10)}" y="${safeCoord(my + 4)}" text-anchor="${textRight ? "start" : "end"}" class="mono-tick" fill="${p.commInk}">实测 ${escapeXml(formatNumber(measuredPoint.y, 1))}</text>`;
    }
  }

  const xTicksSvg = xs
    .map((tx, idx) => {
      const slot = slots[idx]!;
      const isSel = idx === selIdx;
      return `<text x="${safeCoord(tx)}" y="${safeCoord(plotH + 18)}" text-anchor="middle" class="mono-tick" font-weight="${isSel ? "700" : "500"}" fill="${isSel ? p.ink : p.inkFaint}">${escapeXml(String(Number(slot.toFixed(2))))}</text>`;
    })
    .join("");

  return [
    `<g transform="translate(${safeCoord(x)}, ${safeCoord(y)})">`,
    `  <rect x="0" y="0" width="${safeCoord(width)}" height="${safeCoord(height)}" rx="6" fill="${p.surfaceElevated}" stroke="${p.line}" stroke-width="1" />`,
    `  <text x="14" y="21" class="mono-spec" fill="${p.ink}">${escapeXml(title)}</text>`,
    `  <text x="${safeCoord(width - 14)}" y="21" text-anchor="end" class="mono-eyebrow" fill="${p.inkFaint}">${escapeXml(secondaryUnit ? `${unit} / ${secondaryUnit}` : unit)}</text>`,
    `  <g transform="translate(${padL}, ${padT})">`,
    sloBandSvg,
    gridSvg,
    rightTicksSvg,
    `    <path d="M0 0 V${safeCoord(plotH)} H${safeCoord(plotW)}${dual ? ` V0` : ""}" fill="none" stroke="${p.lineStrong}" stroke-width="1" />`,
    `    <line x1="${safeCoord(cursorX)}" y1="0" x2="${safeCoord(cursorX)}" y2="${safeCoord(plotH)}" stroke="${p.inkMuted}" stroke-width="1" stroke-dasharray="2 3" />`,
    sloLineAndBadgeSvg,
    seriesSvg,
    measuredSvg,
    curCalloutParts.join(""),
    xTicksSvg,
    `  </g>`,
    `</g>`,
  ].join("\n");
}

function alignSeriesToSlots(
  slots: readonly number[],
  series: ExportSweepSeries,
  pick: (pt: ExportSweepSeries["points"][number]) => number | null,
): (number | null)[] {
  const byX = new Map<number, ExportSweepSeries["points"][number]>();
  for (const pt of series.points) {
    byX.set(pt.x, pt);
  }
  return slots.map((x) => {
    const match = byX.get(x);
    return match ? pick(match) : null;
  });
}

function buildLines(
  slots: readonly number[],
  primary: ExportSweepSeries,
  comparison: ExportSweepSeries | null | undefined,
  p: MonographExportPalette,
  pickPrimary: (pt: ExportSweepSeries["points"][number]) => number | null,
  pickSecondary?: (pt: ExportSweepSeries["points"][number]) => number | null,
  secondaryStyle: "dashed" | "dotted" = "dashed",
): CurveLine[] {
  const out: CurveLine[] = [
    { side: "A", values: alignSeriesToSlots(slots, primary, pickPrimary), color: p.seriesA },
  ];
  if (comparison) {
    out.push({ side: "B", values: alignSeriesToSlots(slots, comparison, pickPrimary), color: p.seriesB });
  }
  if (pickSecondary) {
    const aSec = alignSeriesToSlots(slots, primary, pickSecondary);
    if (aSec.some((v) => v !== null)) {
      out.push({
        side: "A",
        values: aSec,
        color: p.seriesA,
        dashed: secondaryStyle === "dashed",
        dotted: secondaryStyle === "dotted",
        secondary: secondaryStyle === "dashed",
      });
    }
    if (comparison) {
      const bSec = alignSeriesToSlots(slots, comparison, pickSecondary);
      if (bSec.some((v) => v !== null)) {
        out.push({
          side: "B",
          values: bSec,
          color: p.seriesB,
          dashed: secondaryStyle === "dashed",
          dotted: secondaryStyle === "dotted",
          secondary: secondaryStyle === "dashed",
        });
      }
    }
  }
  return out;
}

export function serializePerformanceCurvesSvg(
  ctx: PlateFrameContext,
  dataset: ExportSweepDataset,
  load: RuntimeLoad,
): string {
  const p = ctx.palette;
  const innerW = LAYOUT_METRICS[ctx.layout].innerWidth;
  const wide = ctx.layout === "rfc-wide";
  const hasGoodput = dataset.primary.points.some((pt) => pt.goodputReqPerSec !== null);
  const scaleTag = chartValueSlots(dataset.slots, 100).scale === "log2" ? "log₂ 横轴" : "线性横轴";

  const legendY = 14;
  const legendItems: string[] = [
    `<line x1="0" y1="${legendY}" x2="18" y2="${legendY}" stroke="${p.seriesA}" stroke-width="2.2" />`,
    `<circle cx="9" cy="${legendY}" r="3" fill="${p.surface}" stroke="${p.seriesA}" stroke-width="1.5" />`,
    `<text x="24" y="${legendY + 4}" class="mono-tick" fill="${p.ink}">${escapeXml(dataset.primary.label)}</text>`,
  ];
  let lx = 26 + dataset.primary.label.length * 8 + 24;
  if (dataset.comparison) {
    legendItems.push(
      `<line x1="${lx}" y1="${legendY}" x2="${lx + 18}" y2="${legendY}" stroke="${p.seriesB}" stroke-width="2.2" />`,
      `<circle cx="${lx + 9}" cy="${legendY}" r="3" fill="${p.surface}" stroke="${p.seriesB}" stroke-width="1.5" />`,
      `<text x="${lx + 24}" y="${legendY + 4}" class="mono-tick" fill="${p.ink}">${escapeXml(dataset.comparison.label)}</text>`,
    );
    lx += 26 + dataset.comparison.label.length * 8 + 24;
  }
  legendItems.push(
    `<text x="${innerW}" y="${legendY + 4}" text-anchor="end" class="mono-tick" fill="${p.inkMuted}">${escapeXml(`${dataset.axisLabel} · 当前点 ${dataset.selectedX} · ${scaleTag}`)}</text>`,
  );

  const topPanelH = 196;
  const topPanelY = 32;
  const panel1 = renderCurvePanel({
    x: 0,
    y: topPanelY,
    width: innerW,
    height: topPanelH,
    title: hasGoodput
      ? "输出吞吐（左轴）与 SLO Goodput（右轴虚线）"
      : "集群输出吞吐（左轴）与单卡吞吐（右轴虚线）",
    unit: "tok/s",
    secondaryUnit: hasGoodput ? "req/s" : "tok/s/Card",
    slots: dataset.slots,
    selectedX: dataset.selectedX,
    lines: buildLines(
      dataset.slots,
      dataset.primary,
      dataset.comparison,
      p,
      (pt) => pt.outputTokPerSec,
      (pt) => (hasGoodput ? pt.goodputReqPerSec : pt.throughputPerCardTokPerSec),
      "dashed",
    ),
    measuredPoint:
      dataset.measured?.outputTokPerSec != null
        ? { x: dataset.measured.x, y: dataset.measured.outputTokPerSec, label: dataset.measured.label }
        : null,
    palette: p,
  });

  const row2Y = topPanelY + topPanelH + 16;
  const halfW = (innerW - 16) / 2;
  const subH = 186;
  const ttftTitle = dataset.provenance === "simulated" ? "TTFT P95 首字时延" : "TTFT 解析估算首字时延";
  const tpotTitle = dataset.provenance === "simulated" ? "TPOT / ITL P95 逐字时延" : "TPOT 解析估算逐字时延";

  const panel2 = renderCurvePanel({
    x: 0,
    y: row2Y,
    width: wide ? halfW : innerW,
    height: subH,
    title: ttftTitle,
    unit: "ms",
    slots: dataset.slots,
    selectedX: dataset.selectedX,
    lines: buildLines(dataset.slots, dataset.primary, dataset.comparison, p, (pt) => pt.ttftMs),
    sloMs: load.slo.ttftMs,
    measuredPoint:
      dataset.measured?.ttftMs != null
        ? { x: dataset.measured.x, y: dataset.measured.ttftMs, label: dataset.measured.label }
        : null,
    palette: p,
  });

  const panel3 = renderCurvePanel({
    x: wide ? halfW + 16 : 0,
    y: wide ? row2Y : row2Y + subH + 16,
    width: wide ? halfW : innerW,
    height: subH,
    title: tpotTitle,
    unit: "ms",
    slots: dataset.slots,
    selectedX: dataset.selectedX,
    lines: buildLines(
      dataset.slots,
      dataset.primary,
      dataset.comparison,
      p,
      (pt) => pt.tpotMs,
      (pt) => pt.itlMs,
      "dotted",
    ),
    sloMs: load.slo.tpotMs,
    measuredPoint:
      dataset.measured?.tpotMs != null
        ? { x: dataset.measured.x, y: dataset.measured.tpotMs, label: dataset.measured.label }
        : null,
    palette: p,
  });

  const bodyHeight = (wide ? row2Y + subH : row2Y + subH * 2 + 16) + 6;
  return renderMonographPlateSvg(ctx, {
    plateTag: "PLATE 02 · PERF",
    title: "吞吐与尾时延负载扫描曲线（含 SLO 门槛线）",
    subtitle: "多负载点输出吞吐、TTFT 与 TPOT 变化趋势及服务等级边界校验",
    bodyWidth: innerW,
    bodyHeight,
    bodyMarkup: `<g>${legendItems.join("")}</g>\n${panel1}\n${panel2}\n${panel3}`,
    provenanceOverride: dataset.provenance,
    provenanceDetailOverride: dataset.provenanceDetail,
    footnotes: [
      `SLO 门限：TTFT <= ${load.slo.ttftMs != null ? `${load.slo.ttftMs} ms` : "未设限"} · TPOT <= ${load.slo.tpotMs != null ? `${load.slo.tpotMs} ms/tok` : "未设限"}；虚线为右轴辅指标，朱红虚线为 SLO 门槛。`,
    ],
  });
}
