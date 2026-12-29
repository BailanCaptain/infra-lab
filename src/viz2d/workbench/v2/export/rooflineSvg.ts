import type { AscendCalcCardId } from "../../../../sim/modelspec/deployCards";
import {
  buildRooflineSvgLayout,
  ROOFLINE_BASIS_GLYPHS,
  ROOFLINE_BASIS_ORDER,
  type RooflineChannel,
  type RooflineDataset,
  rooflineGlyphPath,
} from "../rooflineGeometry";
import { type PlateFrameContext, renderMonographPlateSvg } from "./monographPlateFrame";
import {
  escapeXml,
  formatNumber,
  LAYOUT_METRICS,
  type MonographExportPalette,
  type ProvenanceKind,
  safeCoord,
  truncateText,
} from "./monographTheme";

const PHASE_TEXT = { prefill: "Prefill", decode: "Decode", mixed: "Mixed 混部" } as const;

function channelColor(channel: RooflineChannel, p: MonographExportPalette): string {
  if (channel === "attention") return p.kv;
  if (channel === "vector") return p.token;
  return p.weight;
}

function fmtBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(2)} MB`;
  if (bytes >= 1e3) return `${(bytes / 1e3).toFixed(1)} KB`;
  return `${Math.round(bytes)} B`;
}

function fmtMs(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  return ms < 0.1 ? `${ms.toFixed(3)} ms` : `${ms.toFixed(2)} ms`;
}

function renderHcclStrip(
  x: number,
  y: number,
  width: number,
  height: number,
  dataset: RooflineDataset,
  p: MonographExportPalette,
): string {
  const { ceiling, hcclBars } = dataset;
  const maxRows = Math.min(4, hcclBars.length);
  const shown = hcclBars.slice(0, maxRows);
  const hcclHeaderTitle =
    width >= 460 ? "HCCL 集合通信带宽带（物理独立于 HBM 屋顶轴）" : "HCCL 集合通信带宽带";
  const header =
    `<rect x="0" y="0" width="${safeCoord(width)}" height="${safeCoord(height)}" rx="6" fill="${p.surfaceElevated}" stroke="${p.line}" stroke-width="1" />` +
    `<rect x="0" y="0" width="${safeCoord(width)}" height="30" rx="6" fill="${p.commSoft}" />` +
    `<line x1="0" y1="30" x2="${safeCoord(width)}" y2="30" stroke="${p.line}" stroke-width="1" />` +
    `<text x="14" y="19.5" class="mono-eyebrow" fill="${p.commInk}">${hcclHeaderTitle}</text>` +
    `<text x="${safeCoord(width - 14)}" y="19.5" text-anchor="end" class="mono-tick" fill="${p.commInk}">${escapeXml(ceiling.interconnectLabel)}</text>`;

  if (shown.length === 0) {
    return [
      `<g transform="translate(${safeCoord(x)}, ${safeCoord(y)})">`,
      header,
      `<text x="14" y="56" class="plate-sub" fill="${p.inkMuted}">当前层无跨卡 HCCL 集合通信（TP=1 / 本地执行）。</text>`,
      `<text x="14" y="76" class="mono-tick" fill="${p.inkFaint}">当启用 TP &gt; 1 或 EP &gt; 1 时，AllReduce / AllToAll 带宽利用率将独立呈现于此带。</text>`,
      `</g>`,
    ].join("\n");
  }

  const rowH = Math.min(36, Math.floor((height - 46) / Math.max(1, shown.length)));
  const trackW = Math.max(80, width - 28);
  const rowsSvg = shown
    .map((bar, idx) => {
      const ry = 40 + idx * rowH;
      const pct = Math.max(0, Math.min(100, bar.utilizationPct));
      const fillW = Math.max(3, (trackW * pct) / 100);
      const domainTag = bar.domain.toUpperCase();
      return (
        `<g transform="translate(14, ${safeCoord(ry)})">` +
        `<rect x="0" y="0" width="32" height="15" rx="3" fill="${p.commSoft}" stroke="${p.comm}" stroke-width="0.8" />` +
        `<text x="16" y="11" text-anchor="middle" class="mono-eyebrow" fill="${p.commInk}">${escapeXml(domainTag)}</text>` +
        `<text x="38" y="11.5" class="mono-tick" fill="${p.ink}">${escapeXml(truncateText(bar.title, width > 420 ? 28 : 16))}</text>` +
        `<text x="${safeCoord(trackW)}" y="11.5" text-anchor="end" class="mono-tick" fill="${p.commInk}">${escapeXml(`${formatNumber(bar.effectiveBandwidthGBs, 1)} GB/s · ${fmtMs(bar.durationMs)} · ${pct.toFixed(0)}%`)}</text>` +
        `<rect x="0" y="18" width="${safeCoord(trackW)}" height="6" rx="3" fill="${p.surfaceSunken}" />` +
        `<rect x="0" y="18" width="${safeCoord(fillW)}" height="6" rx="3" fill="${p.comm}" />` +
        `<text x="${safeCoord(trackW)}" y="33" text-anchor="end" class="foot-note" fill="${p.inkFaint}">${escapeXml(`载荷 ${fmtBytesCompact(bar.payloadBytes)} · ${bar.participantRanks} Ranks`)}</text>` +
        `</g>`
      );
    })
    .join("\n");

  return `<g transform="translate(${safeCoord(x)}, ${safeCoord(y)})">\n${header}\n${rowsSvg}\n</g>`;
}

export function serializeRooflineSvg(
  ctx: PlateFrameContext,
  dataset: RooflineDataset,
  options?: {
    readonly referenceCardId?: AscendCalcCardId | null | undefined;
    readonly provenanceOverride?: ProvenanceKind | undefined;
    readonly provenanceDetailOverride?: string | undefined;
  },
): string {
  const p = ctx.palette;
  const innerW = LAYOUT_METRICS[ctx.layout].innerWidth;
  const wide = ctx.layout === "rfc-wide";
  const { ceiling } = dataset;

  const chartW = wide ? 664 : innerW;
  const chartH = wide ? 336 : 292;
  const sideW = wide ? innerW - chartW - 16 : innerW;
  const layout = buildRooflineSvgLayout(dataset, {
    width: chartW,
    height: chartH,
    padding: { top: 36, right: 22, bottom: 42, left: 56 },
    referenceCardId: options?.referenceCardId ?? null,
  });

  const gridSvg = [
    ...layout.yTicks.map(
      (t) =>
        `<line x1="${safeCoord(layout.plot.x)}" y1="${safeCoord(t.pos)}" x2="${safeCoord(layout.plot.x + layout.plot.width)}" y2="${safeCoord(t.pos)}" stroke="${p.grid}" stroke-width="1" />` +
        `<text x="${safeCoord(layout.plot.x - 8)}" y="${safeCoord(t.pos + 4)}" text-anchor="end" class="mono-tick" fill="${p.inkMuted}">${escapeXml(t.label)}</text>`,
    ),
    ...layout.xTicks.map(
      (t) =>
        `<line x1="${safeCoord(t.pos)}" y1="${safeCoord(layout.plot.y)}" x2="${safeCoord(t.pos)}" y2="${safeCoord(layout.plot.y + layout.plot.height)}" stroke="${p.grid}" stroke-width="1" />` +
        `<text x="${safeCoord(t.pos)}" y="${safeCoord(layout.plot.y + layout.plot.height + 16)}" text-anchor="middle" class="mono-tick" fill="${p.inkMuted}">${escapeXml(t.label)}</text>`,
    ),
  ].join("");

  const topOps = [...layout.points].sort((a, b) => b.point.durationMs - a.point.durationMs);
  const labeledOps = topOps.slice(0, 3);
  const labeledIds = new Set(labeledOps.map((pt) => pt.point.id));
  const placedLabels: { x: number; y: number; w: number; h: number }[] = [];
  const labelSvgParts: string[] = [];

  for (const pt of labeledOps) {
    const text = truncateText(pt.point.title, 14);
    const estW = Math.max(48, text.length * 8.5 + 8);
    const estH = 15;
    const candidates = [
      { lx: pt.x + pt.r + 7, ly: pt.y + 4, anchor: "start" as const },
      { lx: pt.x + pt.r + 7, ly: pt.y + 20, anchor: "start" as const },
      { lx: pt.x - pt.r - 7, ly: pt.y - 6, anchor: "end" as const },
      { lx: pt.x + pt.r + 7, ly: pt.y - 16, anchor: "start" as const },
      { lx: pt.x - pt.r - 7, ly: pt.y + 18, anchor: "end" as const },
    ];
    let chosen = candidates[0]!;
    for (const cand of candidates) {
      const boxX = cand.anchor === "end" ? cand.lx - estW : cand.lx;
      const boxY = cand.ly - 11;
      const inBounds =
        boxX >= layout.plot.x + 4 &&
        boxX + estW <= layout.plot.x + layout.plot.width - 4 &&
        boxY >= layout.plot.y + 16 &&
        boxY + estH <= layout.plot.y + layout.plot.height - 6;
      const collides = placedLabels.some(
        (b) =>
          !(boxX + estW + 4 < b.x || b.x + b.w + 4 < boxX || boxY + estH + 3 < b.y || b.y + b.h + 3 < boxY),
      );
      if (inBounds && !collides) {
        chosen = cand;
        break;
      }
    }
    const finalX =
      chosen.anchor === "end"
        ? Math.max(layout.plot.x + estW + 4, Math.min(layout.plot.x + layout.plot.width - 6, chosen.lx))
        : Math.max(layout.plot.x + 6, Math.min(layout.plot.x + layout.plot.width - estW - 4, chosen.lx));
    const finalY = Math.max(layout.plot.y + 26, Math.min(layout.plot.y + layout.plot.height - 8, chosen.ly));
    placedLabels.push({
      x: chosen.anchor === "end" ? finalX - estW : finalX,
      y: finalY - 11,
      w: estW,
      h: estH,
    });
    const dist = Math.hypot(finalX - pt.x, finalY - 4 - pt.y);
    const leader =
      dist > pt.r + 10
        ? `<line x1="${safeCoord(pt.x)}" y1="${safeCoord(pt.y)}" x2="${safeCoord(finalX + (chosen.anchor === "end" ? 3 : -3))}" y2="${safeCoord(finalY - 4)}" stroke="${p.lineStrong}" stroke-width="0.9" />`
        : "";
    labelSvgParts.push(
      `${leader}<text x="${safeCoord(finalX)}" y="${safeCoord(finalY)}" text-anchor="${chosen.anchor}" class="foot-note" fill="${p.ink}">${escapeXml(text)}</text>`,
    );
  }

  const pointsSvg =
    layout.points
      .map(({ point, glyphPath }) => {
        const col = channelColor(point.channel, p);
        const isTop = labeledIds.has(point.id);
        return `<path d="${glyphPath}" fill="${col}" fill-opacity="${isTop ? "0.95" : "0.78"}" stroke="${p.surface}" stroke-width="1.2" />`;
      })
      .join("") + labelSvgParts.join("");

  const ridgeRight = layout.ridgeX > layout.plot.x + layout.plot.width - 140;
  const ridgeAnchor = ridgeRight ? "end" : "start";
  const ridgeTxtX = ridgeRight ? layout.ridgeX - 6 : layout.ridgeX + 6;
  const topRoofY =
    layout.referenceRidgeY !== null ? Math.min(layout.ridgeY, layout.referenceRidgeY) : layout.ridgeY;
  const ceilLabelY = Math.max(layout.plot.y + 14, topRoofY - 7);

  const chartCard = [
    `<g>`,
    `  <rect x="0" y="0" width="${safeCoord(chartW)}" height="${safeCoord(chartH)}" rx="6" fill="${p.surfaceElevated}" stroke="${p.line}" stroke-width="1" />`,
    `  ${gridSvg}`,
    `  <path d="M${safeCoord(layout.plot.x)} ${safeCoord(layout.plot.y)} V${safeCoord(layout.plot.y + layout.plot.height)} H${safeCoord(layout.plot.x + layout.plot.width)}" fill="none" stroke="${p.lineStrong}" stroke-width="1.1" />`,
    `  <path d="${layout.ceilingAreaPath}" fill="${p.weightSoft}" fill-opacity="0.34" />`,
    layout.secondaryCeilingPath
      ? `  <path d="${layout.secondaryCeilingPath}" fill="none" stroke="${p.inkFaint}" stroke-width="1.3" stroke-dasharray="5 4" />`
      : "",
    layout.referenceCeilingPath
      ? `  <path d="${layout.referenceCeilingPath}" fill="none" stroke="${p.token}" stroke-width="1.5" stroke-dasharray="6 4" />`
      : "",
    `  <path d="${layout.ceilingPath}" fill="none" stroke="${p.ink}" stroke-width="2.2" stroke-linejoin="round" />`,
    `  <line x1="${safeCoord(layout.ridgeX)}" y1="${safeCoord(layout.ridgeY)}" x2="${safeCoord(layout.ridgeX)}" y2="${safeCoord(layout.plot.y + layout.plot.height)}" stroke="${p.weight}" stroke-width="1.2" stroke-dasharray="4 3" />`,
    `  <circle cx="${safeCoord(layout.ridgeX)}" cy="${safeCoord(layout.ridgeY)}" r="3.8" fill="${p.weight}" stroke="${p.surface}" stroke-width="1.3" />`,
    `  <text x="${safeCoord(layout.plot.x + 8)}" y="${safeCoord(layout.plot.y + 14)}" class="mono-tick" fill="${p.inkMuted}">HBM ${escapeXml(formatNumber(ceiling.hbmBandwidthGBs, 0))} GB/s</text>`,
    `  <text x="${safeCoord(layout.plot.x + layout.plot.width - 4)}" y="${safeCoord(ceilLabelY)}" text-anchor="end" class="mono-val" fill="${p.ink}">${escapeXml(`${ceiling.precisionLabel} ${formatNumber(ceiling.peakTflops, 0)} ${ceiling.computeUnitLabel}`)}</text>`,
    layout.referenceCeiling
      ? `  <text x="${safeCoord(layout.plot.x + layout.plot.width)}" y="20" text-anchor="end" class="mono-tick" fill="${p.tokenInk}">┄ 参考 ${escapeXml(`${layout.referenceCeiling.shortCardName} ${formatNumber(layout.referenceCeiling.peakTflops, 0)} ${layout.referenceCeiling.computeUnitLabel}`)}</text>`
      : "",
    `  <text x="${safeCoord(ridgeTxtX)}" y="${safeCoord(layout.plot.y + layout.plot.height - 8)}" text-anchor="${ridgeAnchor}" class="mono-tick" fill="${p.weightInk}">Ridge ${escapeXml(formatNumber(ceiling.ridgePointFlopPerByte, 1))} FLOP/B</text>`,
    `  <text x="${safeCoord(layout.plot.x + layout.plot.width / 2)}" y="${safeCoord(chartH - 8)}" text-anchor="middle" class="mono-tick" fill="${p.inkMuted}">算术强度 I = FLOPs / HBM Bytes (FLOP/B · log₁₀)</text>`,
    `  <text x="${safeCoord(layout.plot.x)}" y="20" class="mono-tick" fill="${p.inkMuted}">↑ ${escapeXml(ceiling.computeUnitLabel)} (log₁₀)</text>`,
    `  ${pointsSvg}`,
    `</g>`,
  ].join("\n");

  const legendY = chartH + 10;
  let lx = 8;
  const basisLegend = ROOFLINE_BASIS_ORDER.map((b) => {
    const spec = ROOFLINE_BASIS_GLYPHS[b];
    const gx = lx + 6;
    const item =
      `<path d="${rooflineGlyphPath(spec.glyph, gx, legendY + 13, 4.2)}" fill="${p.ink}" />` +
      `<text x="${safeCoord(gx + 10)}" y="${safeCoord(legendY + 17)}" class="mono-tick" fill="${p.inkMuted}">${escapeXml(`${spec.shortLabel} ${dataset.basisCounts[b]}`)}</text>`;
    lx += 68;
    return item;
  }).join("");
  const chLegend = [
    { label: "Cube", col: p.weight, x: chartW - 254 },
    { label: "Attention/KV", col: p.kv, x: chartW - 194 },
    { label: "Vector", col: p.token, x: chartW - 76 },
  ]
    .map(
      (c) =>
        `<rect x="${safeCoord(c.x)}" y="${safeCoord(legendY + 8)}" width="10" height="10" rx="2" fill="${c.col}" /><text x="${safeCoord(c.x + 14)}" y="${safeCoord(legendY + 17)}" class="mono-tick" fill="${p.inkMuted}">${c.label}</text>`,
    )
    .join("");
  const legendStrip = `<g><rect x="0" y="${safeCoord(legendY)}" width="${safeCoord(chartW)}" height="28" rx="5" fill="${p.surfaceSunken}" stroke="${p.line}" stroke-width="1" />${basisLegend}${chLegend}</g>`;

  const summaryH = 148;
  const hcclH = wide ? chartH + 38 - summaryH - 12 : 172;
  const sideX = wide ? chartW + 16 : 0;
  const summaryY = wide ? 0 : legendY + 40;
  const hcclY = summaryY + summaryH + 12;

  const kpis = [
    { k: "单层计算耗时", v: fmtMs(dataset.totalComputeMs), col: p.ink },
    { k: "HCCL 通信耗时", v: fmtMs(dataset.totalHcclMs), col: p.commInk },
    { k: "硬件脊点", v: `${formatNumber(ceiling.ridgePointFlopPerByte, 1)} F/B`, col: p.weightInk },
  ];
  const kpiW = (sideW - 28) / 3;
  const summaryRows = topOps
    .slice(0, 3)
    .map((pt, idx) => {
      const ry = 88 + idx * 18;
      return (
        `<text x="14" y="${ry}" class="mono-tick" fill="${p.ink}">${escapeXml(truncateText(pt.point.title, wide ? 18 : 28))}</text>` +
        `<text x="${safeCoord(sideW - 14)}" y="${ry}" text-anchor="end" class="mono-tick" fill="${p.inkMuted}">${escapeXml(`I=${formatNumber(pt.point.arithmeticIntensity, 1)} · ${pt.point.efficiencyPct.toFixed(0)}% · ${fmtMs(pt.point.durationMs)}`)}</text>`
      );
    })
    .join("");
  const summaryPanel = [
    `<g transform="translate(${safeCoord(sideX)}, ${safeCoord(summaryY)})">`,
    `  <rect x="0" y="0" width="${safeCoord(sideW)}" height="${summaryH}" rx="6" fill="${p.surfaceElevated}" stroke="${p.line}" stroke-width="1" />`,
    `  <text x="14" y="19" class="mono-eyebrow" fill="${p.inkFaint}">L${dataset.layerIndex} · ${escapeXml(PHASE_TEXT[dataset.phase])} · TOP-3 关键算子</text>`,
    ...kpis.map((kpi, idx) => {
      const kx = 14 + idx * kpiW;
      return `  <rect x="${safeCoord(kx)}" y="28" width="${safeCoord(kpiW - 6)}" height="40" rx="4" fill="${p.surfaceSunken}" /><text x="${safeCoord(kx + 8)}" y="42" class="foot-note" fill="${p.inkFaint}">${kpi.k}</text><text x="${safeCoord(kx + 8)}" y="60" class="mono-val" fill="${kpi.col}">${escapeXml(kpi.v)}</text>`;
    }),
    summaryRows,
    `</g>`,
  ].join("\n");

  const hcclPanel = renderHcclStrip(sideX, hcclY, sideW, hcclH, dataset, p);
  const bodyHeight = Math.max(legendY + 34, hcclY + hcclH + 6);

  return renderMonographPlateSvg(ctx, {
    plateTag: "PLATE 03 · ROOFLINE",
    title: `L${dataset.layerIndex} 算子 Roofline 散点带与独立 HCCL 带宽带`,
    subtitle: `${ceiling.shortCardName} · ${ceiling.precisionLabel}（HBM ${formatNumber(ceiling.hbmBandwidthGBs, 0)} GB/s · 脊点 ${formatNumber(ceiling.ridgePointFlopPerByte, 1)} FLOP/B）`,
    bodyWidth: innerW,
    bodyHeight,
    bodyMarkup: `${chartCard}\n${legendStrip}\n${summaryPanel}\n${hcclPanel}`,
    ...(options?.provenanceOverride ? { provenanceOverride: options.provenanceOverride } : {}),
    ...(options?.provenanceDetailOverride
      ? { provenanceDetailOverride: options.provenanceDetailOverride }
      : {}),
    footnotes: [
      `注：算子按 costBasis 区分几何形状（● 实测 / ◆ 插值 / ▲ 代理 / ■ 解析估算）；HCCL 集合通信严格独立绘制于右侧通信带，不与 HBM 屋顶轴混算。${ceiling.microblockNote ? ` · ${ceiling.microblockNote}` : ""}`,
    ],
  });
}
