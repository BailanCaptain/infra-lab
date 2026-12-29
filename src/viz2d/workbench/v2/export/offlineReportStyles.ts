import { MONOGRAPH_MONO_FONT, MONOGRAPH_PALETTES, MONOGRAPH_SANS_FONT } from "./monographTheme";

/**
 * 100% self-contained inline CSS for the Single-File Offline HTML Engineering Review Report.
 * ZERO external CDN fonts, stylesheets, or network references.
 * Includes full Porcelain & Basalt palettes + print-ready @media print pagination rules.
 */
export function buildOfflineReportCss(): string {
  const day = MONOGRAPH_PALETTES.porcelain;
  const night = MONOGRAPH_PALETTES.basalt;
  return `
:root {
  color-scheme: light;
  --bg-canvas: ${day.canvas};
  --bg-surface: ${day.surface};
  --bg-elevated: ${day.surfaceElevated};
  --bg-sunken: ${day.surfaceSunken};
  --line: ${day.line};
  --line-strong: ${day.lineStrong};
  --ink: ${day.ink};
  --ink-2: ${day.ink2};
  --ink-muted: ${day.inkMuted};
  --ink-faint: ${day.inkFaint};
  --accent: ${day.accent};
  --accent-soft: ${day.accentSoft};
  --token: ${day.token};
  --token-ink: ${day.tokenInk};
  --token-soft: ${day.tokenSoft};
  --weight: ${day.weight};
  --weight-ink: ${day.weightInk};
  --weight-soft: ${day.weightSoft};
  --kv: ${day.kv};
  --kv-ink: ${day.kvInk};
  --kv-soft: ${day.kvSoft};
  --comm: ${day.comm};
  --comm-ink: ${day.commInk};
  --comm-soft: ${day.commSoft};
  --danger: ${day.danger};
  --danger-ink: ${day.dangerInk};
  --danger-soft: ${day.dangerSoft};
}
html[data-theme="basalt"] {
  color-scheme: dark;
  --bg-canvas: ${night.canvas};
  --bg-surface: ${night.surface};
  --bg-elevated: ${night.surfaceElevated};
  --bg-sunken: ${night.surfaceSunken};
  --line: ${night.line};
  --line-strong: ${night.lineStrong};
  --ink: ${night.ink};
  --ink-2: ${night.ink2};
  --ink-muted: ${night.inkMuted};
  --ink-faint: ${night.inkFaint};
  --accent: ${night.accent};
  --accent-soft: ${night.accentSoft};
  --token: ${night.token};
  --token-ink: ${night.tokenInk};
  --token-soft: ${night.tokenSoft};
  --weight: ${night.weight};
  --weight-ink: ${night.weightInk};
  --weight-soft: ${night.weightSoft};
  --kv: ${night.kv};
  --kv-ink: ${night.kvInk};
  --kv-soft: ${night.kvSoft};
  --comm: ${night.comm};
  --comm-ink: ${night.commInk};
  --comm-soft: ${night.commSoft};
  --danger: ${night.danger};
  --danger-ink: ${night.dangerInk};
  --danger-soft: ${night.dangerSoft};
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg-canvas); color: var(--ink); font-family: ${MONOGRAPH_SANS_FONT}; font-size: 14px; line-height: 1.6; -webkit-font-smoothing: antialiased; }
.mono, code, pre, td.num, th.num { font-family: ${MONOGRAPH_MONO_FONT}; font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1, "liga" 0; }
.dossier { max-width: 1180px; margin: 28px auto 48px; padding: 0 24px; }
.sheet { background: var(--bg-surface); border: 1px solid var(--line); border-radius: 12px; padding: 32px 36px; box-shadow: 0 2px 14px rgba(17,19,21,0.05); }
.masthead { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; padding-bottom: 22px; border-bottom: 1px solid var(--line); }
.eyebrow { display: inline-flex; align-items: center; gap: 8px; font-size: 11px; font-weight: 600; letter-spacing: 0.11em; text-transform: uppercase; color: var(--ink-faint); }
.eyebrow-dot { width: 8px; height: 8px; border-radius: 2px; background: var(--accent); display: inline-block; }
.masthead h1 { margin: 10px 0 6px; font-size: 26px; font-weight: 800; letter-spacing: -0.03em; line-height: 1.25; }
.masthead-sub { margin: 0; color: var(--ink-muted); font-size: 13.5px; }
.toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 4px; font-size: 11px; font-weight: 600; letter-spacing: 0.05em; border: 1px solid var(--line); background: var(--bg-sunken); color: var(--ink-2); white-space: nowrap; }
.pill.is-measured { background: var(--comm-soft); border-color: var(--comm); color: var(--comm-ink); }
.pill.is-simulated { background: var(--token-soft); border-color: var(--token); color: var(--token-ink); }
.pill.is-analytical { background: var(--weight-soft); border-color: var(--weight); color: var(--weight-ink); }
.pill.is-pass { background: var(--token-soft); border-color: var(--token); color: var(--token-ink); }
.pill.is-fail { background: var(--danger-soft); border-color: var(--danger); color: var(--danger-ink); }
.pill.is-warn { background: var(--weight-soft); border-color: var(--weight); color: var(--weight-ink); }
.action-btn { appearance: none; cursor: pointer; padding: 5px 11px; border-radius: 6px; border: 1px solid var(--line-strong); background: var(--bg-elevated); color: var(--ink); font: 500 12px/1.4 ${MONOGRAPH_SANS_FONT}; }
.action-btn:hover { background: var(--bg-sunken); }
.kpi-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px; margin: 22px 0 28px; }
.kpi-card { background: var(--bg-elevated); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; }
.kpi-label { font-size: 10.5px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-faint); }
.kpi-value { margin-top: 6px; font-size: 17px; font-weight: 700; color: var(--ink); line-height: 1.25; }
.kpi-sub { margin-top: 4px; font-size: 11.5px; color: var(--ink-muted); }
section.block { margin-top: 30px; break-inside: avoid-page; }
.block-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--line); }
.block-head h2 { margin: 0; font-size: 16px; font-weight: 750; letter-spacing: -0.015em; }
.block-head span { font-size: 12px; color: var(--ink-faint); }
table { width: 100%; border-collapse: collapse; font-size: 13px; background: var(--bg-elevated); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
thead th { text-align: left; padding: 9px 12px; background: var(--bg-sunken); color: var(--ink-muted); font-size: 11.5px; font-weight: 650; border-bottom: 1px solid var(--line); }
tbody td { padding: 8px 12px; border-bottom: 1px solid var(--line); vertical-align: top; }
tbody tr:last-child td { border-bottom: 0; }
th.num, td.num { text-align: right; white-space: nowrap; }
tr.is-diff td { background: var(--kv-soft); }
tr.is-diff td.diff-val { font-weight: 700; color: var(--kv-ink); }
.figure-stack { display: grid; gap: 18px; }
.figure-card { border: 1px solid var(--line); border-radius: 10px; padding: 12px; background: var(--bg-sunken); break-inside: avoid; }
.figure-card svg { display: block; width: 100%; height: auto; border-radius: 6px; }
.findings-list { display: grid; gap: 10px; }
.finding { padding: 12px 14px; border-radius: 8px; border: 1px solid var(--line); border-left: 4px solid var(--ink-muted); background: var(--bg-elevated); }
.finding.is-error { border-left-color: var(--danger); background: var(--danger-soft); }
.finding.is-warning { border-left-color: var(--weight); background: var(--weight-soft); }
.finding.is-info { border-left-color: var(--kv); background: var(--kv-soft); }
.finding-head { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13.5px; }
.finding p { margin: 5px 0 0; font-size: 13px; color: var(--ink-2); }
.advice-box { margin-top: 12px; padding: 13px 16px; border-radius: 8px; border: 1px solid var(--token); background: var(--token-soft); color: var(--token-ink); }
details.snapshot-box { margin-top: 16px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg-elevated); padding: 10px 14px; }
details.snapshot-box summary { cursor: pointer; font-weight: 600; font-size: 13px; color: var(--ink-2); }
details.snapshot-box pre { margin: 12px 0 0; padding: 12px; border-radius: 6px; background: var(--bg-sunken); overflow-x: auto; font-size: 11.5px; line-height: 1.5; max-height: 360px; }
.colophon { margin-top: 32px; padding-top: 14px; border-top: 1px solid var(--line); display: flex; justify-content: space-between; gap: 16px; font-size: 12px; color: var(--ink-faint); }
@media (max-width: 1100px) { .kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media print {
  @page { size: A4 landscape; margin: 10mm; }
  html, html[data-theme="basalt"] {
    color-scheme: light !important;
    --bg-canvas: #ffffff !important;
    --bg-surface: #ffffff !important;
    --bg-elevated: #ffffff !important;
    --bg-sunken: #f5f4f0 !important;
    --line: #d4d1ca !important;
    --ink: #111315 !important;
    --ink-2: #2c3137 !important;
    --ink-muted: #4e555e !important;
    --ink-faint: #6b7280 !important;
  }
  body { background: #ffffff !important; font-size: 12px; }
  .dossier { margin: 0; padding: 0; max-width: none; }
  .sheet { border: 0; box-shadow: none; padding: 0; }
  .no-print { display: none !important; }
  .figure-card, section.block, table { break-inside: avoid; }
}
`.trim();
}
