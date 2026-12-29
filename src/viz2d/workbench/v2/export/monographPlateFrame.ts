import type { Measurement } from "../../../../sim/pareto/a3/aisBenchReconcile";
import type { WorkbenchDeploymentReport } from "../../../../sim/pareto/a3/workbenchTrace";
import {
  type ChartExportLayout,
  type ChartExportTheme,
  escapeXml,
  LAYOUT_METRICS,
  MONOGRAPH_MONO_FONT,
  MONOGRAPH_SANS_FONT,
  type MonographExportPalette,
  type ProvenanceKind,
  safeCoord,
  truncateText,
} from "./monographTheme";

export interface MonographProvenanceMeta {
  readonly modelName: string;
  readonly hardwareLabel: string;
  readonly topologyLabel: string;
  readonly versionLabel: string;
  readonly precisionLabel: string;
  readonly provenance: ProvenanceKind;
  readonly provenanceDetail: string;
  readonly timestampIso: string;
  readonly sourceRef: string;
}

export interface MonographPlateSpec {
  readonly plateTag: string;
  readonly title: string;
  readonly subtitle: string;
  readonly bodyWidth: number;
  readonly bodyHeight: number;
  readonly defsMarkup?: string;
  readonly bodyMarkup: string;
  readonly footnotes?: readonly string[];
  readonly provenanceOverride?: ProvenanceKind;
  readonly provenanceDetailOverride?: string;
}

export interface PlateFrameContext {
  readonly theme: ChartExportTheme;
  readonly layout: ChartExportLayout;
  readonly palette: MonographExportPalette;
  readonly provenance: MonographProvenanceMeta;
}

function formatParallelTuple(r: {
  readonly tpSize: number;
  readonly dpSize: number;
  readonly ppSize: number;
  readonly enableEp: boolean;
  readonly plan?: {
    readonly isMoe: boolean;
    readonly inputSummary: {
      readonly pcpSize: number;
      readonly dcpSize: number;
      readonly epWorldSize: number;
    };
  };
}): string {
  const s = r.plan?.inputSummary;
  const parts = [`TP${r.tpSize}`];
  if (r.dpSize > 1) parts.push(`DP${r.dpSize}`);
  if (r.ppSize > 1) parts.push(`PP${r.ppSize}`);
  if (s && s.pcpSize > 1) parts.push(`PCP${s.pcpSize}`);
  if (s && s.dcpSize > 1) parts.push(`DCP${s.dcpSize}`);
  if (r.enableEp && (r.plan ? r.plan.isMoe : true)) {
    parts.push(`EP${s?.epWorldSize ?? r.tpSize * r.dpSize}`);
  }
  return parts.join("·");
}

function formatWeightPrecisionShort(raw: string): string {
  const upper = raw.toUpperCase();
  if (upper === "W8A8_DYNAMIC") return "W8A8-Dyn";
  if (upper === "W8A8") return "W8A8(静)";
  if (upper === "FP8_BLOCK") return "FP8";
  if (upper === "W8A8SC_310P") return "W8A8SC";
  return upper;
}

export function formatTopologyBadge(report: WorkbenchDeploymentReport): string {
  const c = report.effectiveConfig;
  if (c.topology === "pd") {
    const pRole = report.roles.find((r) => r.role === "prefill");
    const dRole = report.roles.find((r) => r.role === "decode");
    const pPar = pRole ? formatParallelTuple(pRole) : `TP${c.tpSize}`;
    const dPar = dRole ? formatParallelTuple(dRole) : `TP${c.decodeTpSize ?? c.tpSize}`;
    return `${c.prefillInstances}P${c.decodeInstances}D · P:${pPar} / D:${dPar}`;
  }
  const mRole = report.roles[0];
  const par = mRole ? formatParallelTuple(mRole) : `TP${c.tpSize}`;
  return `${c.instanceCount}× Colocated · ${par}`;
}

export function formatVersionBadge(version: string): string {
  if (version === "main") return "vllm-ascend main";
  const cleaned = version.replace(/^releases\//, "");
  return `vllm-ascend ${cleaned}`;
}

export function buildProvenanceMeta(
  report: WorkbenchDeploymentReport,
  options?: {
    readonly measurement?: Measurement | null;
    readonly provenance?: ProvenanceKind;
    readonly provenanceDetail?: string;
    readonly timestampIso?: string;
  },
): MonographProvenanceMeta {
  const c = report.effectiveConfig;
  const pCard = report.primaryPlan.card;
  const dCard = report.decodePlan?.card ?? null;
  const isHeteroCard = Boolean(c.topology === "pd" && dCard && dCard.id !== pCard.id);
  const hwName = report.hardware.cardName.split(" (")[0] ?? report.hardware.cardName;
  const hardwareLabel = isHeteroCard
    ? `P:${pCard.shortName} / D:${dCard!.shortName} · ${report.hardware.totalNodes}N/${report.hardware.totalPhysicalCards}C`
    : `${hwName} · ${report.hardware.totalNodes}N/${report.hardware.totalPhysicalCards}C (${report.hardware.hbmGiB.toFixed(1)} GiB)`;
  const provenance: ProvenanceKind = options?.provenance ?? "analytical";
  const provenanceDetail =
    options?.provenanceDetail ??
    (provenance === "measured"
      ? `实测对账 · ${options?.measurement?.name ?? "Uploaded Telemetry"}`
      : provenance === "simulated"
        ? "A3 离散事件调度与算子时钟推演（非真机采集）"
        : "物理显存与 Roofline 解析模型估算（analytical · 非真机实测）");
  const pPrecRaw = report.primaryPlan.inputSummary.weightPrecision;
  const dPrecRaw = report.decodePlan?.inputSummary.weightPrecision;
  const pPrec = formatWeightPrecisionShort(pPrecRaw);
  const dPrec = dPrecRaw ? formatWeightPrecisionShort(dPrecRaw) : undefined;
  const isHeteroPrec = Boolean(c.topology === "pd" && dPrecRaw && dPrecRaw !== pPrecRaw);
  const precisionLabel = isHeteroPrec
    ? `P:${pPrec}/D:${dPrec} · KV:${c.kvCacheDtype.toUpperCase()}`
    : `${pPrec} / KV:${c.kvCacheDtype.toUpperCase()}`;

  return {
    modelName: report.model.displayName,
    hardwareLabel,
    topologyLabel: formatTopologyBadge(report),
    versionLabel: formatVersionBadge(c.version),
    precisionLabel,
    provenance,
    provenanceDetail,
    timestampIso: options?.timestampIso ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    sourceRef: "infra-lab · Silicon Monograph",
  };
}

function provenanceBadgeStyle(kind: ProvenanceKind, p: MonographExportPalette) {
  switch (kind) {
    case "measured":
      return { fill: p.commSoft, stroke: p.comm, ink: p.commInk, text: "MEASURED · 真机实测" };
    case "simulated":
      return { fill: p.tokenSoft, stroke: p.token, ink: p.tokenInk, text: "SIMULATED · 算子推演" };
    case "analytical":
      return { fill: p.weightSoft, stroke: p.weight, ink: p.weightInk, text: "ANALYTICAL · 物理分析" };
  }
}

/**
 * Wrap any chart body SVG fragment inside the publication-grade Silicon Monograph
 * standalone vector plate with 100% resolved hex styles and provenance header/footer.
 */
export function renderMonographPlateSvg(ctx: PlateFrameContext, spec: MonographPlateSpec): string {
  const p = ctx.palette;
  const metrics = LAYOUT_METRICS[ctx.layout];
  const W = metrics.width;
  const padX = metrics.padX;
  const innerW = metrics.innerWidth;
  const headerTop = 28;
  const specBarY = 104;
  const specBarH = 48;
  const bodyTop = specBarY + specBarH + 22;
  const footnotes = spec.footnotes?.filter((line) => line.trim().length > 0) ?? [];
  const footerTop = bodyTop + Math.max(40, spec.bodyHeight) + 22;
  const footnoteH = footnotes.length * 16;
  const footerH = 40 + footnoteH;
  const H = Math.ceil(footerTop + footerH + 16);

  const provKind = spec.provenanceOverride ?? ctx.provenance.provenance;
  const provDetail = spec.provenanceDetailOverride ?? ctx.provenance.provenanceDetail;
  const badge = provenanceBadgeStyle(provKind, p);
  const badgeW = 166;
  const badgeX = W - padX - badgeW;

  const wide = ctx.layout === "rfc-wide";
  const colFracs = [0.17, 0.25, 0.28, 0.3] as const;
  const metaCols = [
    { k: "MODEL", v: truncateText(ctx.provenance.modelName, wide ? 24 : 16) },
    { k: "HARDWARE", v: truncateText(ctx.provenance.hardwareLabel, wide ? 36 : 24) },
    { k: "TOPOLOGY", v: truncateText(ctx.provenance.topologyLabel, wide ? 44 : 28) },
    {
      k: "RUNTIME / PRECISION",
      v: truncateText(`${ctx.provenance.versionLabel} · ${ctx.provenance.precisionLabel}`, wide ? 44 : 30),
    },
  ] as const;

  let accX = padX;
  const metaColsSvg = metaCols
    .map((col, idx) => {
      const cx = accX;
      accX += innerW * colFracs[idx]!;
      const divider =
        idx > 0
          ? `<line x1="${safeCoord(cx)}" y1="${specBarY + 8}" x2="${safeCoord(cx)}" y2="${specBarY + specBarH - 8}" stroke="${p.line}" stroke-width="1" />`
          : "";
      return `${divider}<text x="${safeCoord(cx + 12)}" y="${specBarY + 18}" class="mono-eyebrow" fill="${p.inkFaint}">${escapeXml(col.k)}</text><text x="${safeCoord(cx + 12)}" y="${specBarY + 37}" class="mono-spec" fill="${p.ink}">${escapeXml(col.v)}</text>`;
    })
    .join("");

  const footnotesSvg = footnotes
    .map(
      (line, idx) =>
        `<text x="${padX}" y="${safeCoord(footerTop + 18 + idx * 16)}" class="foot-note" fill="${p.inkMuted}">${escapeXml(line)}</text>`,
    )
    .join("");

  const colophonY = footerTop + 22 + footnoteH;
  const defs = spec.defsMarkup ? `<defs>${spec.defsMarkup}</defs>` : "";

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${escapeXml(spec.title)}">`,
    `<title>${escapeXml(spec.title)} — ${escapeXml(ctx.provenance.modelName)}</title>`,
    `<style>`,
    `  text { font-family: ${MONOGRAPH_SANS_FONT}; font-variant-numeric: tabular-nums; }`,
    `  .mono-eyebrow { font-family: ${MONOGRAPH_MONO_FONT}; font-size: 12px; font-weight: 600; letter-spacing: 0.05em; }`,
    `  .mono-spec { font-family: ${MONOGRAPH_MONO_FONT}; font-size: 12px; font-weight: 600; }`,
    `  .mono-val { font-family: ${MONOGRAPH_MONO_FONT}; font-size: 12px; font-weight: 600; }`,
    `  .mono-tick { font-family: ${MONOGRAPH_MONO_FONT}; font-size: 12px; font-weight: 500; }`,
    `  .plate-title { font-size: 20px; font-weight: 750; letter-spacing: -0.025em; }`,
    `  .plate-sub { font-size: 12.5px; font-weight: 450; }`,
    `  .foot-note { font-size: 12px; font-weight: 450; }`,
    `</style>`,
    defs,
    `<rect x="0" y="0" width="${W}" height="${H}" fill="${p.canvas}" />`,
    `<rect x="12" y="12" width="${W - 24}" height="${H - 24}" rx="8" fill="${p.surface}" stroke="${p.line}" stroke-width="1" />`,
    `<rect x="${padX}" y="${headerTop}" width="8" height="8" rx="1.5" fill="${p.accent}" />`,
    `<text x="${padX + 16}" y="${headerTop + 8}" class="mono-eyebrow" fill="${p.inkFaint}">INFRA-LAB · SILICON MONOGRAPH · ${escapeXml(spec.plateTag)}</text>`,
    `<g transform="translate(${safeCoord(badgeX)}, ${headerTop - 6})">`,
    `  <rect x="0" y="0" width="${badgeW}" height="22" rx="4" fill="${badge.fill}" stroke="${badge.stroke}" stroke-width="1" />`,
    `  <circle cx="12" cy="11" r="3.2" fill="${badge.stroke}" />`,
    `  <text x="22" y="14.8" class="mono-eyebrow" fill="${badge.ink}">${escapeXml(badge.text)}</text>`,
    `</g>`,
    `<text x="${padX}" y="${headerTop + 38}" class="plate-title" fill="${p.ink}">${escapeXml(spec.title)}</text>`,
    `<text x="${padX}" y="${headerTop + 58}" class="plate-sub" fill="${p.inkMuted}">${escapeXml(spec.subtitle)}</text>`,
    `<rect x="${padX}" y="${specBarY}" width="${innerW}" height="${specBarH}" rx="6" fill="${p.surfaceSunken}" stroke="${p.line}" stroke-width="1" />`,
    metaColsSvg,
    `<g transform="translate(${padX}, ${bodyTop})">`,
    spec.bodyMarkup,
    `</g>`,
    `<line x1="${padX}" y1="${safeCoord(footerTop)}" x2="${W - padX}" y2="${safeCoord(footerTop)}" stroke="${p.line}" stroke-width="1" />`,
    footnotesSvg,
    `<text x="${padX}" y="${safeCoord(colophonY)}" class="mono-tick" fill="${p.inkMuted}">${escapeXml(provDetail)} · ${escapeXml(ctx.provenance.sourceRef)}</text>`,
    `<text x="${W - padX}" y="${safeCoord(colophonY)}" text-anchor="end" class="mono-tick" fill="${p.inkFaint}">${escapeXml(ctx.provenance.timestampIso)} · Standalone SVG</text>`,
    `</svg>`,
  ].join("\n");
}
