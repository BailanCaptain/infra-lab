import type { RuntimeLoad } from "../../../../sim/pareto/a3/workbenchSnapshots";
import type { WorkbenchDeploymentReport } from "../../../../sim/pareto/a3/workbenchTrace";
import {
  buildParetoDataset,
  buildParetoSvgLayout,
  type ParetoDataset,
  type ParetoHardwareScale,
  type ParetoRawPointInput,
  type ParetoThroughputUnit,
} from "../paretoGeometry";
import type { ExportSweepDataset } from "./exportSweepData";
import { type PlateFrameContext, renderMonographPlateSvg } from "./monographPlateFrame";
import { escapeXml, formatNumber, LAYOUT_METRICS, safeCoord, truncateText } from "./monographTheme";

export interface ResolvedExportPareto {
  readonly dataset: ParetoDataset;
  readonly labelA: string;
  readonly labelB: string | null;
}

function isParetoDataset(value: unknown): value is ParetoDataset {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<ParetoDataset>;
  return typeof v.unit === "string" && Array.isArray(v.points) && Array.isArray(v.combinedFrontier);
}

function hardwareScaleOf(report: WorkbenchDeploymentReport): ParetoHardwareScale {
  return {
    chips: Math.max(1, report.hardware.totalPhysicalCards),
    dies: Math.max(1, report.hardware.totalRanks),
  };
}

function fmtSigned(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${Math.abs(v).toFixed(digits)}`;
}

export function resolveExportParetoDataset(
  report: WorkbenchDeploymentReport,
  load: RuntimeLoad,
  sweepDataset: ExportSweepDataset,
  options?: {
    readonly baselineReport?: WorkbenchDeploymentReport | null | undefined;
    readonly extras?: Readonly<Record<string, unknown>> | undefined;
  },
): ResolvedExportPareto {
  const extras = options?.extras;
  if (extras && isParetoDataset(extras.paretoDataset)) {
    return {
      dataset: extras.paretoDataset,
      labelA: sweepDataset.primary.label,
      labelB: sweepDataset.comparison?.label ?? null,
    };
  }

  const unit: ParetoThroughputUnit =
    extras?.paretoUnit === "die" || extras?.paretoUnit === "cluster" ? extras.paretoUnit : "chip";
  const sloTpotMs =
    typeof extras?.paretoSloTpotMs === "number"
      ? extras.paretoSloTpotMs
      : extras?.paretoSloTpotMs === null
        ? null
        : load.slo.tpotMs;

  const hasComp = Boolean(sweepDataset.comparison);
  const hwA =
    hasComp && options?.baselineReport ? hardwareScaleOf(options.baselineReport) : hardwareScaleOf(report);
  const hwB = hardwareScaleOf(report);
  const prefix = sweepDataset.axisKind === "closed" ? "C=" : "QPS=";

  const canBootA = hasComp && options?.baselineReport ? options.baselineReport.canBoot : report.canBoot;
  const canBootB = report.canBoot;
  const inputs: ParetoRawPointInput[] = [];
  for (const pt of sweepDataset.primary.points) {
    if (pt.tpotMs === null || pt.outputTokPerSec === null) continue;
    inputs.push({
      side: "A",
      slotValue: pt.x,
      slotLabel: `${prefix}${Number(pt.x.toFixed(2))}`,
      summary: {
        outputTokPerSec: pt.outputTokPerSec,
        tpotP95Ms: pt.tpotMs,
        ttftP95Ms: pt.ttftMs,
        goodputReqPerSec: pt.goodputReqPerSec,
      },
      hardware: hwA,
      selected: pt.x === sweepDataset.selectedX,
      canBoot: canBootA,
      ...(pt.sloMet !== undefined ? { sloMet: pt.sloMet } : {}),
    });
  }
  if (sweepDataset.comparison) {
    for (const pt of sweepDataset.comparison.points) {
      if (pt.tpotMs === null || pt.outputTokPerSec === null) continue;
      inputs.push({
        side: "B",
        slotValue: pt.x,
        slotLabel: `${prefix}${Number(pt.x.toFixed(2))}`,
        summary: {
          outputTokPerSec: pt.outputTokPerSec,
          tpotP95Ms: pt.tpotMs,
          ttftP95Ms: pt.ttftMs,
          goodputReqPerSec: pt.goodputReqPerSec,
        },
        hardware: hwB,
        selected: pt.x === sweepDataset.selectedX,
        canBoot: canBootB,
        ...(pt.sloMet !== undefined ? { sloMet: pt.sloMet } : {}),
      });
    }
  }

  // Align A & B selection on the same slot whenever possible (prefer selectedX, else highest shared slot)
  const slotsA = new Set(inputs.filter((i) => i.side === "A").map((i) => i.slotValue));
  const slotsB = new Set(inputs.filter((i) => i.side === "B").map((i) => i.slotValue));
  if (hasComp && slotsA.size > 0 && slotsB.size > 0) {
    const shared = [...slotsA].filter((s) => slotsB.has(s)).sort((a, b) => a - b);
    const anchorSlot = shared.includes(sweepDataset.selectedX)
      ? sweepDataset.selectedX
      : shared.length > 0
        ? shared[shared.length - 1]!
        : null;
    if (anchorSlot !== null) {
      for (let i = 0; i < inputs.length; i++) {
        inputs[i] = { ...inputs[i]!, selected: inputs[i]!.slotValue === anchorSlot };
      }
    }
  }
  const ensureSelected = (side: "A" | "B") => {
    const group = inputs.filter((i) => i.side === side);
    if (group.length > 0 && !group.some((i) => i.selected)) {
      const idx = inputs.lastIndexOf(group[group.length - 1]!);
      if (idx >= 0) inputs[idx] = { ...inputs[idx]!, selected: true };
    }
  };
  ensureSelected("A");
  if (hasComp) ensureSelected("B");

  return {
    dataset: buildParetoDataset({ inputs, unit, sloTpotMs }),
    labelA: sweepDataset.primary.label,
    labelB: sweepDataset.comparison?.label ?? null,
  };
}

export function serializeParetoFrontierSvg(
  ctx: PlateFrameContext,
  resolved: ResolvedExportPareto,
  sweepDataset: ExportSweepDataset,
): string {
  const p = ctx.palette;
  const { dataset, labelA, labelB } = resolved;
  const hasB = dataset.pointsB.length > 0;
  const innerW = LAYOUT_METRICS[ctx.layout].innerWidth;
  const hatchId = `pareto-infeasible-hatch-${ctx.theme}-${ctx.layout}`;

  const chartH = ctx.layout === "rfc-wide" ? 316 : 276;
  const layout = buildParetoSvgLayout(dataset, {
    width: innerW,
    height: chartH,
    padding: { top: 34, right: 24, bottom: 42, left: 62 },
  });

  const defsMarkup =
    `<pattern id="${hatchId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
    `<line x1="0" y1="0" x2="0" y2="8" stroke="${p.danger}" stroke-opacity="0.24" stroke-width="2" />` +
    `</pattern>`;

  const infeasibleSvg = layout.infeasibleRect
    ? `<rect x="${safeCoord(layout.infeasibleRect.x)}" y="${safeCoord(layout.infeasibleRect.y)}" width="${safeCoord(layout.infeasibleRect.width)}" height="${safeCoord(layout.infeasibleRect.height)}" fill="${p.dangerSoft}" fill-opacity="0.56" />` +
      `<rect x="${safeCoord(layout.infeasibleRect.x)}" y="${safeCoord(layout.infeasibleRect.y)}" width="${safeCoord(layout.infeasibleRect.width)}" height="${safeCoord(layout.infeasibleRect.height)}" fill="url(#${hatchId})" />` +
      (layout.infeasibleRect.width >= 88
        ? `<text x="${safeCoord(layout.infeasibleRect.x + 10)}" y="${safeCoord(layout.infeasibleRect.y + layout.infeasibleRect.height - 10)}" class="mono-eyebrow" fill="${p.dangerInk}">SLO 不达标区</text>`
        : "")
    : "";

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

  const tpotMetricLabel = sweepDataset.provenance === "analytical" ? "TPOT 估算" : "TPOT P95";
  const sloGateSvg =
    layout.sloGateX !== null && dataset.sloTpotMs !== null && dataset.sloGateInteractivity !== null
      ? `<line x1="${safeCoord(layout.sloGateX)}" y1="${safeCoord(layout.plot.y)}" x2="${safeCoord(layout.sloGateX)}" y2="${safeCoord(layout.plot.y + layout.plot.height)}" stroke="${p.accent}" stroke-width="1.6" stroke-dasharray="6 4" />` +
        `<text x="${safeCoord(layout.plot.x + layout.plot.width)}" y="20" text-anchor="end" class="mono-tick" fill="${p.dangerInk}">┆ TPOT SLO ≤ ${escapeXml(formatNumber(dataset.sloTpotMs, 0))} ms (≥ ${escapeXml(dataset.sloGateInteractivity.toFixed(1))} tok/s/u)</text>`
      : dataset.sloTpotMs !== null && dataset.sloTpotMs <= 0
        ? `<text x="${safeCoord(layout.plot.x + layout.plot.width)}" y="20" text-anchor="end" class="mono-tick" fill="${p.dangerInk}">┆ TPOT SLO ≤ 0 ms（全部点不达标）</text>`
        : `<text x="${safeCoord(layout.plot.x + layout.plot.width)}" y="20" text-anchor="end" class="mono-tick" fill="${p.inkFaint}">TPOT SLO 未设限</text>`;

  const hullsSvg = [
    hasB && layout.combinedFrontierPath
      ? `<path d="${layout.combinedFrontierPath}" fill="none" stroke="${p.inkFaint}" stroke-opacity="0.35" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" />`
      : "",
    layout.frontierPathA
      ? `<path d="${layout.frontierPathA}" fill="none" stroke="${p.seriesA}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />`
      : "",
    hasB && layout.frontierPathB
      ? `<path d="${layout.frontierPathB}" fill="none" stroke="${p.seriesB}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />`
      : "",
  ].join("");

  const vectorSvg =
    layout.vector && layout.vector.shaftPath
      ? `<g>` +
        `<path d="${layout.vector.shaftPath}" fill="none" stroke="${p.surface}" stroke-width="4.4" stroke-linecap="round" />` +
        `<path d="${layout.vector.shaftPath}" fill="none" stroke="${p.accent}" stroke-width="2.3" stroke-linecap="round" />` +
        (layout.vector.headPath ? `<path d="${layout.vector.headPath}" fill="${p.accent}" />` : "") +
        `</g>`
      : "";

  const pointsSvg = layout.points
    .map(({ point, x, y }) => {
      const col = point.side === "B" ? p.seriesB : p.seriesA;
      const isFrontier = hasB ? point.onCombinedFrontier : point.onSideFrontier;
      const r = point.selected ? 5.4 : isFrontier ? 4.4 : 3.4;
      const ring = point.selected
        ? `<circle cx="${safeCoord(x)}" cy="${safeCoord(y)}" r="${safeCoord(r + 3.4)}" fill="none" stroke="${p.accent}" stroke-width="1.6" />`
        : "";
      const dot = `<circle cx="${safeCoord(x)}" cy="${safeCoord(y)}" r="${safeCoord(r)}" fill="${point.feasible ? col : p.surface}" fill-opacity="${point.feasible ? (isFrontier || point.selected ? "1" : "0.74") : "0.95"}" stroke="${point.selected ? p.surface : col}" stroke-width="1.6"${point.feasible ? "" : ' stroke-dasharray="2.5 2"'} />`;
      const tag =
        hasB && point.selected
          ? `<text x="${safeCoord(point.side === "A" ? x - 11 : x + 11)}" y="${safeCoord(Math.max(layout.plot.y + 14, y - 9))}" text-anchor="${point.side === "A" ? "end" : "start"}" class="mono-val" fill="${col}">${point.side}</text>`
          : "";
      return `${ring}${dot}${tag}`;
    })
    .join("");

  const legendY = 12;
  const legendItems = [
    `<line x1="0" y1="${legendY}" x2="18" y2="${legendY}" stroke="${p.seriesA}" stroke-width="2.2" />`,
    `<circle cx="9" cy="${legendY}" r="3.2" fill="${p.seriesA}" />`,
    `<text x="24" y="${legendY + 4}" class="mono-tick" fill="${p.ink}">${escapeXml(truncateText(labelA, 28))}</text>`,
  ];
  if (hasB && labelB) {
    const bx = 260;
    legendItems.push(
      `<line x1="${bx}" y1="${legendY}" x2="${bx + 18}" y2="${legendY}" stroke="${p.seriesB}" stroke-width="2.4" />`,
      `<circle cx="${bx + 9}" cy="${legendY}" r="3.2" fill="${p.seriesB}" />`,
      `<text x="${bx + 24}" y="${legendY + 4}" class="mono-tick" fill="${p.ink}">${escapeXml(truncateText(labelB, 28))}</text>`,
    );
  }
  legendItems.push(
    `<text x="${innerW}" y="${legendY + 4}" text-anchor="end" class="mono-tick" fill="${p.inkMuted}">${escapeXml(`单位 ${dataset.unitSpec.shortLabel} · 可行点 A:${dataset.feasibleCountA}/${dataset.pointsA.length}${hasB ? ` · B:${dataset.feasibleCountB}/${dataset.pointsB.length}` : ""}`)}</text>`,
  );

  const chartTop = 28;
  const chartCard = [
    `<g transform="translate(0, ${chartTop})">`,
    `  <rect x="0" y="0" width="${safeCoord(innerW)}" height="${chartH}" rx="6" fill="${p.surfaceElevated}" stroke="${p.line}" stroke-width="1" />`,
    `  ${infeasibleSvg}`,
    `  ${gridSvg}`,
    `  <path d="M${safeCoord(layout.plot.x)} ${safeCoord(layout.plot.y)} V${safeCoord(layout.plot.y + layout.plot.height)} H${safeCoord(layout.plot.x + layout.plot.width)}" fill="none" stroke="${p.lineStrong}" stroke-width="1.1" />`,
    `  ${sloGateSvg}`,
    `  ${hullsSvg}`,
    `  ${vectorSvg}`,
    `  ${pointsSvg}`,
    `  <text x="${safeCoord(layout.plot.x + layout.plot.width / 2)}" y="${safeCoord(chartH - 8)}" text-anchor="middle" class="mono-tick" fill="${p.inkMuted}">交互速度 X = 1000 / ${tpotMetricLabel} (tok/s/user) →</text>`,
    `  <text x="${safeCoord(layout.plot.x)}" y="20" class="mono-tick" fill="${p.inkMuted}">↑ ${escapeXml(dataset.unitSpec.axisLabel)}</text>`,
    `</g>`,
  ].join("\n");

  const stripY = chartTop + chartH + 14;
  const stripH = 64;
  const disp = dataset.displacement;
  let summaryStrip = "";
  if (disp) {
    const toneBg =
      disp.verdict === "dominates" || disp.sloTransition === "entered-feasible"
        ? p.tokenSoft
        : disp.verdict === "regresses" || disp.sloTransition === "exited-feasible"
          ? p.dangerSoft
          : p.weightSoft;
    const toneInk =
      disp.verdict === "dominates" || disp.sloTransition === "entered-feasible"
        ? p.tokenInk
        : disp.verdict === "regresses" || disp.sloTransition === "exited-feasible"
          ? p.dangerInk
          : p.weightInk;
    const slotSpan =
      disp.from.slotLabel === disp.to.slotLabel
        ? disp.from.slotLabel
        : `${disp.from.slotLabel} → ${disp.to.slotLabel}`;
    summaryStrip =
      `<g transform="translate(0, ${stripY})">` +
      `<rect x="0" y="0" width="${safeCoord(innerW)}" height="${stripH}" rx="6" fill="${p.surfaceSunken}" stroke="${p.line}" stroke-width="1" />` +
      `<text x="16" y="22" class="mono-eyebrow" fill="${p.accent}">A → B DISPLACEMENT VECTOR (${escapeXml(slotSpan)})</text>` +
      `<text x="16" y="45" class="mono-val" fill="${p.ink}">Δ 交互 ${escapeXml(fmtSigned(disp.deltaInteractivity, 1))} tok/s/u${disp.deltaInteractivityPct !== null ? ` (${escapeXml(fmtSigned(disp.deltaInteractivityPct, 1))}%)` : ""}   ·   Δ 吞吐 ${escapeXml(fmtSigned(disp.deltaThroughput, 1))} ${escapeXml(dataset.unitSpec.shortLabel)}${disp.deltaThroughputPct !== null ? ` (${escapeXml(fmtSigned(disp.deltaThroughputPct, 1))}%)` : ""}   ·   Δ TPOT ${escapeXml(fmtSigned(disp.deltaTpotMs, 1))} ms</text>` +
      `<rect x="${safeCoord(innerW - 266)}" y="14" width="252" height="36" rx="5" fill="${toneBg}" stroke="${toneInk}" stroke-width="0.9" />` +
      `<text x="${safeCoord(innerW - 140)}" y="30" text-anchor="middle" class="mono-spec" fill="${toneInk}">${escapeXml(truncateText(disp.verdictLabel, 22))}</text>` +
      `<text x="${safeCoord(innerW - 140)}" y="45" text-anchor="middle" class="foot-note" fill="${toneInk}">${escapeXml(disp.sloLabel)}</text>` +
      `</g>`;
  } else {
    const feasiblePts = dataset.pointsA.filter((pt) => pt.feasible);
    const peakThru = feasiblePts.length > 0 ? Math.max(...feasiblePts.map((pt) => pt.throughput)) : null;
    const peakInter =
      feasiblePts.length > 0 ? Math.max(...feasiblePts.map((pt) => pt.interactivityTokPerSecUser)) : null;
    const cards = [
      { k: "SLO 可行点数", v: `${dataset.feasibleCountA} / ${dataset.pointsA.length}` },
      { k: "离散 Pareto 前沿", v: `${dataset.frontierA.length} 个非支配点` },
      { k: `峰值达标吞吐`, v: `${formatNumber(peakThru, 1)} ${dataset.unitSpec.shortLabel}` },
      { k: "最高交互速度", v: `${formatNumber(peakInter, 1)} tok/s/u` },
    ];
    const cw = (innerW - 24) / 4;
    summaryStrip =
      `<g transform="translate(0, ${stripY})">` +
      cards
        .map((c, idx) => {
          const cx = idx * (cw + 8);
          return (
            `<rect x="${safeCoord(cx)}" y="0" width="${safeCoord(cw)}" height="${stripH}" rx="6" fill="${p.surfaceSunken}" stroke="${p.line}" stroke-width="1" />` +
            `<text x="${safeCoord(cx + 12)}" y="22" class="mono-eyebrow" fill="${p.inkFaint}">${escapeXml(c.k)}</text>` +
            `<text x="${safeCoord(cx + 12)}" y="46" class="mono-val" fill="${p.ink}">${escapeXml(c.v)}</text>`
          );
        })
        .join("") +
      `</g>`;
  }

  return renderMonographPlateSvg(ctx, {
    plateTag: "PLATE 04 · PARETO",
    title: "SLO 约束离散 Pareto 前沿（交互速度 vs 归一化吞吐）",
    subtitle: `X = 1000 / ${tpotMetricLabel} (tok/s/user) · Y = ${dataset.unitSpec.axisLabel}${hasB ? " · 含 A → B 位移矢量" : ""}`,
    bodyWidth: innerW,
    bodyHeight: stripY + stripH + 6,
    defsMarkup,
    bodyMarkup: `<g>${legendItems.join("")}</g>\n${chartCard}\n${summaryStrip}`,
    provenanceOverride: sweepDataset.provenance,
    provenanceDetailOverride: sweepDataset.provenanceDetail,
    footnotes: [
      `离散上右包络严格在满足 TPOT SLO 的可行点集合上计算；空心虚线点位于左侧斜线不达标区，朱红箭头标注 A → B 位移矢量。`,
    ],
  });
}
