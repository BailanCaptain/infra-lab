import { mountHardwareViewer } from './viewer.js';

const HARDWARE_STUDIO_CSS = `
:host{display:block;width:100%;height:100%;position:relative;overflow:hidden;font-family:var(--font-sans,var(--journey-font-sans,"IBM Plex Sans","Noto Sans SC",system-ui,sans-serif))}
*,*::before,*::after{box-sizing:border-box}
button,input,select{font:inherit;color:inherit}
button{cursor:pointer;border:0;background:transparent}
button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible{outline:1.5px solid var(--signal);outline-offset:2px}
button:disabled{opacity:.36;cursor:default}

.hw-root{
  --bg-canvas:#F7F6F2;--bg-sheet:#FCFBF9;--bg-recess:#EFECE6;--bg-elevated:#FFFFFF;
  --hairline:rgba(17,19,21,.09);--hairline-strong:rgba(17,19,21,.18);
  --ink-primary:#111315;--ink-secondary:#4E555E;--ink-tertiary:#848C96;--ink-inverse:#FCFBF9;
  --btn-primary-bg:#141619;--btn-primary-hover:#262A30;--btn-primary-ink:#FCFBF9;--btn-primary-border:#141619;--btn-primary-shadow:0 1px 2px rgba(17,19,21,.14);
  --tab-active-bg:#141619;--tab-active-ink:#FCFBF9;--tab-active-border:#141619;--tab-active-shadow:0 1px 2px rgba(17,19,21,.12);
  --signal:#E04F26;--ch-token:#0B877D;--ch-weight:#C07A10;--ch-kv:#3658D8;--ch-comm:#8F3AB8;--ch-fault:#C92A2A;
  --mono:var(--font-mono,var(--journey-font-mono,"IBM Plex Mono","Noto Sans SC",ui-monospace,monospace));
  position:relative;width:100%;height:100%;margin:0;overflow:hidden;
  display:grid;grid-template-columns:minmax(0,1fr) 328px;grid-template-rows:minmax(0,1fr);
  background:var(--bg-canvas);color:var(--ink-primary);color-scheme:light
}
.hw-root.is-panel-collapsed{grid-template-columns:minmax(0,1fr) 0}
.hw-root[data-theme="basalt"]{
  --bg-canvas:#0F1117;--bg-sheet:#161A23;--bg-recess:#0B0D11;--bg-elevated:#1C212C;
  --hairline:rgba(255,255,255,.085);--hairline-strong:rgba(255,255,255,.16);
  --ink-primary:#E6E8EC;--ink-secondary:#939BA8;--ink-tertiary:#666F7D;--ink-inverse:#0F1117;
  --btn-primary-bg:#DDDAD1;--btn-primary-hover:#E8E5DC;--btn-primary-ink:#111318;--btn-primary-border:rgba(255,255,255,.35);--btn-primary-shadow:inset 0 1px 0 rgba(255,255,255,.5),0 4px 14px rgba(0,0,0,.38);
  --tab-active-bg:#252C3A;--tab-active-ink:#F0EEE8;--tab-active-border:rgba(255,255,255,.16);--tab-active-shadow:inset 0 1px 0 rgba(255,255,255,.10),0 1px 3px rgba(0,0,0,.3);
  --signal:#FF6842;--ch-token:#38D6C4;--ch-weight:#F0B24A;--ch-kv:#7293FF;--ch-comm:#CC7AFF;--ch-fault:#FF5C5C;
  color-scheme:dark
}

.hw-stage-col{position:relative;grid-column:1;grid-row:1;min-width:0;min-height:0;width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden;background:var(--bg-canvas)}
#stage,header,.dock,.viewtools,.transport,.actions,.component-list,.model-picker{-webkit-user-select:none;user-select:none}
#stage{position:relative;flex:1 1 0;min-height:0;width:100%;overflow:hidden;background:var(--bg-canvas)}
#stage canvas{display:block;width:100%;height:100%;touch-action:none}
.footer{display:none!important}

/* Level 4 Callouts & Hover Plate */
#callouts,#deploy-labels{position:absolute;inset:0;pointer-events:none;z-index:4;overflow:hidden}
#callouts[hidden],#hover-pill[hidden],#deploy-labels[hidden],#deploy-banner[hidden]{display:none!important}
#callout-lines,#deploy-label-lines{position:absolute;inset:0;width:100%;height:100%}
.callout-tag{position:absolute;width:max-content;max-width:min(210px,calc(50% - 16px));padding:6px 9px;border-radius:4px;background:color-mix(in srgb,var(--bg-elevated) 92%,transparent);backdrop-filter:blur(10px);border:1px solid var(--hairline-strong);transform:translate(-50%,-50%)}
.callout-tag.is-selected{border-color:var(--signal);box-shadow:0 0 0 2px color-mix(in srgb,var(--signal) 25%,transparent)}
.callout-tag b{display:block;font-size:12px;font-weight:600;color:var(--ink-primary);line-height:1.35;margin-bottom:2px}
.callout-tag small{display:block;font-size:12px;color:var(--ink-secondary);line-height:1.4}
#hover-pill{position:absolute;padding:4px 8px;border-radius:4px;background:var(--bg-elevated);border:1px solid var(--hairline-strong);color:var(--ink-primary);font:500 11px var(--mono);font-variant-numeric:tabular-nums;font-variant-ligatures:none;white-space:nowrap;pointer-events:none;transform:translate(-50%,-135%);z-index:6}

/* Top Floating 36px Level & Vendor HUD */
.hw-top-hud{position:absolute;top:12px;left:14px;max-width:calc(100% - 28px);min-height:36px;padding:4px 6px;display:flex;align-items:center;flex-wrap:wrap;gap:6px;background:color-mix(in srgb,var(--bg-elevated) 90%,transparent);backdrop-filter:blur(12px);border:1px solid var(--hairline-strong);border-radius:8px;z-index:12}
.dock{display:inline-flex;align-items:center;gap:2px;flex-wrap:wrap}
.dock button{height:26px;padding:0 9px;border-radius:4px;display:inline-flex;align-items:center;gap:5px;color:var(--ink-secondary);font-size:12px;font-weight:500;white-space:nowrap;transition:background 120ms ease,color 120ms ease}
.dock button span{font-family:var(--mono);font-size:10px;font-variant-numeric:tabular-nums;color:var(--ink-tertiary)}
.dock button b{font-weight:500}
.dock button:hover{color:var(--ink-primary);background:var(--bg-recess)}
.dock button.active{background:var(--tab-active-bg);color:var(--tab-active-ink);border:1px solid var(--tab-active-border);box-shadow:var(--tab-active-shadow)}
.dock button.active span,.dock button.active b{color:var(--tab-active-ink);font-weight:600}
.hud-sep{width:1px;height:18px;background:var(--hairline-strong);flex:none}
.vendors{display:inline-flex;align-items:center;gap:2px}
.vendors button{height:26px;padding:0 8px;border-radius:4px;border:1px solid transparent;font-family:var(--mono);font-size:12px;font-variant-ligatures:none;color:var(--ink-secondary);white-space:nowrap;transition:border-color 120ms ease,color 120ms ease,background 120ms ease}
.vendors button:hover{color:var(--ink-primary);background:var(--bg-recess)}
.vendors button.active{background:var(--bg-recess);border-color:var(--signal);color:var(--ink-primary);font-weight:600}
.hw-reopen-spec{position:absolute;top:12px;right:14px;height:36px;padding:0 10px;border-radius:8px;border:1px solid var(--hairline-strong);background:color-mix(in srgb,var(--bg-elevated) 92%,transparent);backdrop-filter:blur(12px);color:var(--ink-primary);font:600 10.5px var(--mono);letter-spacing:.04em;z-index:12;display:none}
.hw-root.is-panel-collapsed .hw-reopen-spec{display:inline-flex;align-items:center}

/* Right 328px Collapsible SPEC & HIERARCHY INSPECTOR */
.hw-inspector{grid-column:2;grid-row:1;min-width:0;min-height:0;height:100%;display:flex;flex-direction:column;background:var(--bg-sheet);border-left:1px solid var(--hairline-strong);overflow:hidden;z-index:10}
.hw-root.is-panel-collapsed .hw-inspector{border-left:0}
.hw-inspector-hdr{flex:none;height:36px;padding:0 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;border-bottom:1px solid var(--hairline);font:500 10px var(--mono);letter-spacing:.08em;color:var(--ink-secondary)}
.hw-collapse-btn{padding:2px 7px;border-radius:4px;border:1px solid var(--hairline-strong);background:var(--bg-recess);color:var(--ink-primary);font:500 10px var(--mono)}
.hw-collapse-btn:hover{border-color:var(--ink-secondary);background:var(--bg-elevated)}
.panel{flex:1;min-height:0;overflow-y:auto;padding:12px 14px 28px;display:flex;flex-direction:column;gap:10px}
.panel::-webkit-scrollbar{width:5px;height:5px}
.panel::-webkit-scrollbar-track{background:transparent}
.panel::-webkit-scrollbar-thumb{background:var(--hairline-strong);border-radius:3px}
.panel::-webkit-scrollbar-thumb:hover{background:var(--ink-tertiary)}
@supports not selector(::-webkit-scrollbar){.panel{scrollbar-width:thin;scrollbar-color:var(--hairline-strong) transparent}}
.panel>*{flex-shrink:0}

.model-picker{order:0;padding-bottom:10px;border-bottom:1px solid var(--hairline)}
.model-picker[hidden]{display:none}
.model-picker-label{display:block;font:500 10px var(--mono);color:var(--ink-tertiary);margin-bottom:6px;letter-spacing:.03em}
.model-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
.model-grid button{text-align:left;padding:7px 8px;border-radius:4px;border:1px solid var(--hairline-strong);background:var(--bg-recess);transition:border-color 120ms ease,background 120ms ease}
.model-grid button:hover:not(.active){border-color:var(--ink-secondary);background:var(--bg-elevated)}
.model-grid button.active{border-color:var(--signal);background:var(--bg-elevated)}
.model-grid button b{display:block;font-size:11.5px;font-weight:600;color:var(--ink-primary);line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.model-grid button.active b{color:var(--signal)}
.model-grid button small{display:block;font-size:10px;color:var(--ink-tertiary);margin-top:2px;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

.eyebrow{order:1;font:500 10px var(--mono);letter-spacing:.06em;color:var(--ink-tertiary);display:flex;align-items:center;justify-content:space-between;gap:8px}
.eyebrow span.badge{padding:1px 6px;border-radius:4px;background:var(--bg-recess);border:1px solid var(--hairline-strong);color:var(--ink-secondary);font-size:10px}
.panel h2{order:2;font-size:16.5px;font-weight:650;line-height:1.32;margin:0;color:var(--ink-primary)}
#description{order:3;font-size:12.2px;line-height:1.62;color:var(--ink-secondary);margin:0}
.facts{order:4;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 6px;border-top:1px solid var(--hairline);padding-top:10px}
.facts div{min-width:0}
.facts small{display:block;font-size:10px;color:var(--ink-tertiary);margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.facts b{display:block;font:600 12px/1.35 var(--mono);font-variant-numeric:tabular-nums;font-variant-ligatures:none;color:var(--ink-primary)}
.actions{order:5;display:flex;gap:6px}
.actions button{height:30px;padding:0 10px;font-size:11.8px;font-weight:500;border-radius:4px;border:1px solid var(--hairline-strong);background:var(--bg-recess);color:var(--ink-primary);flex:1;transition:border-color 120ms ease,background 120ms ease}
.actions button:hover:not(:disabled){border-color:var(--ink-secondary);background:var(--bg-elevated)}
.actions button.primary{background:var(--btn-primary-bg);color:var(--btn-primary-ink);border-color:var(--btn-primary-border);box-shadow:var(--btn-primary-shadow);font-weight:600}
.actions button.primary:hover:not(:disabled){background:var(--btn-primary-hover);border-color:var(--btn-primary-border);color:var(--btn-primary-ink)}

.component-list{order:6;display:flex;flex-wrap:wrap;gap:4px}
.component-list:empty{display:none}
.component-list button{font-size:12px;padding:4px 8px;border-radius:4px;background:var(--bg-recess);border:1px solid var(--hairline-strong);color:var(--ink-secondary);transition:border-color 120ms ease,color 120ms ease,background 120ms ease}
.component-list button:hover:not(.active){border-color:var(--ink-secondary);color:var(--ink-primary);background:var(--bg-elevated)}
.component-list button.active{border-color:var(--signal);color:var(--signal);background:var(--bg-elevated);font-weight:600}

/* Architectural Hierarchy Stepper (1px blueprint cells + 5px semantic optical dot) */
#diagram{order:7;padding:10px 0 6px;border-top:1px solid var(--hairline);border-bottom:1px solid var(--hairline)}
.diagram-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;font:500 10px var(--mono);letter-spacing:.05em;color:var(--ink-secondary);margin-bottom:8px}
.diagram-count{padding:1px 5px;border-radius:3px;background:var(--bg-recess);border:1px solid var(--hairline);color:var(--ink-tertiary);font-size:9.5px}
.arch-stepper{display:flex;flex-direction:column;gap:4px}
.arch-step-row{--dot:var(--ink-tertiary);width:100%;display:grid;grid-template-columns:6px 20px 1fr auto;align-items:center;gap:7px;padding:6px 8px;border-radius:4px;border:1px solid var(--hairline-strong);background:var(--bg-canvas);text-align:left;transition:border-color 120ms ease,background 120ms ease,box-shadow 120ms ease}
.arch-step-row::before{content:"";width:5px;height:5px;border-radius:50%;background:var(--dot);opacity:.88;justify-self:center}
.arch-step-row[data-channel="token"]{--dot:var(--ch-token)}
.arch-step-row[data-channel="weight"]{--dot:var(--ch-weight)}
.arch-step-row[data-channel="kv"]{--dot:var(--ch-kv)}
.arch-step-row[data-channel="comm"]{--dot:var(--ch-comm)}
.arch-step-row[data-channel="neutral"]{--dot:var(--ink-tertiary)}
.arch-step-row:hover{background:var(--bg-elevated);border-color:var(--ink-secondary)}
.arch-step-row.is-selected{border-color:var(--signal);background:var(--bg-elevated);box-shadow:0 0 0 1px color-mix(in srgb,var(--signal) 28%,transparent)}
.arch-step-row.is-selected::before{background:var(--signal);opacity:1}
.arch-step-idx{font:500 10px var(--mono);font-variant-numeric:tabular-nums;color:var(--ink-tertiary)}
.arch-step-row.is-selected .arch-step-idx{color:var(--signal);font-weight:700}
.arch-step-body{min-width:0;display:flex;flex-direction:column;gap:1px}
.arch-step-title{font-size:12px;font-weight:600;color:var(--ink-primary);line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.arch-step-row.is-selected .arch-step-title{color:var(--signal)}
.arch-step-sub{font:400 12px/1.4 var(--mono);color:var(--ink-secondary);overflow-wrap:anywhere}
.arch-step-arrow{font:500 10px var(--mono);color:var(--ink-tertiary)}
.arch-step-row.is-selected .arch-step-arrow{color:var(--signal)}
.panel .diagram-note{font-size:12px;line-height:1.5;color:var(--ink-secondary);margin:7px 0 0}

.panel .boundary{order:8;font-size:12px;line-height:1.55;color:var(--ink-secondary);padding:7px 9px;background:var(--bg-recess);border:1px solid var(--hairline);border-radius:4px;margin:0}
.wiki-links{order:9;display:flex;flex-wrap:wrap;gap:5px}
.wiki-links:empty{display:none}
.wiki-links a{display:inline-flex;align-items:center;gap:3px;padding:3px 7px;border-radius:4px;background:var(--bg-recess);border:1px solid var(--hairline-strong);color:var(--ink-secondary);font-size:12px;text-decoration:none;transition:border-color 120ms ease,color 120ms ease,background 120ms ease}
.wiki-links a:hover{border-color:var(--ink-primary);color:var(--ink-primary);background:var(--bg-elevated)}
.panel a.source-link{order:10;align-self:flex-start;font:500 12px var(--mono);color:var(--ink-secondary);text-decoration:none;border-bottom:1px solid var(--hairline-strong)}
.panel a.source-link:hover{color:var(--ink-primary);border-bottom-color:var(--ink-primary)}

/* Bottom Machined Cinema Bar (docked strictly below #stage in flex column) */
.hw-cinema-bar{position:relative;flex:none;margin:0 14px 12px;min-height:46px;padding:6px 12px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;background:color-mix(in srgb,var(--bg-elevated) 92%,transparent);backdrop-filter:blur(14px);border:1px solid var(--hairline-strong);border-radius:10px;z-index:12}
.hw-stage-readout{display:flex;align-items:center;gap:10px;min-width:0;flex:1 1 200px}
.stage-label{font:700 10.5px var(--mono);font-variant-numeric:tabular-nums;font-variant-ligatures:none;color:var(--signal);letter-spacing:.06em;white-space:nowrap;flex:none}
.step-note{font-size:11.8px;color:var(--ink-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:opacity 140ms ease}
.hw-root:has(.loading[data-mode="switching"]:not([hidden])) .step-note{opacity:.35}
.hw-root[data-deploy="true"] .step-note{display:none}

.transport{display:inline-flex;align-items:center;flex-wrap:wrap;gap:7px;font-size:12px;color:var(--ink-secondary)}
.transport[hidden],.die-flow-bar[hidden],.die-flow-ctrl[hidden],.die-flow-meta[hidden]{display:none!important}
.transport label{font:500 10.5px var(--mono);color:var(--ink-tertiary)}
.transport output,.die-flow-ctrl output{min-width:34px;text-align:right;font:500 12px var(--mono);font-variant-numeric:tabular-nums;color:var(--ink-primary)}
.spread-presets,.die-flow-modes{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px}
.die-flow-bar{display:flex;flex-direction:column;gap:5px;flex:1 1 320px;min-width:0;font-size:12px}
.die-flow-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.die-flow-ctrl{display:inline-flex;align-items:center;gap:6px;padding-left:8px;border-left:1px solid var(--hairline-strong)}
.die-flow-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding-top:4px;border-top:1px solid var(--hairline);font-size:12px;color:var(--ink-secondary)}
.die-flow-stage{font-weight:600;color:var(--ink-primary)}
.die-flow-legend{display:inline-flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:12px}
.die-flow-dot{display:inline-flex;align-items:center;gap:4px}
.die-flow-dot i{display:inline-block;width:7px;height:7px;border-radius:50%;flex:none}
.die-flow-note{font:500 12px var(--mono);padding:1px 6px;border-radius:4px;background:var(--bg-recess);border:1px solid var(--hairline)}

.spread-presets button,.die-flow-modes button,.die-flow-ctrl button,.viewtools button{height:26px;padding:0 8px;border-radius:4px;border:1px solid var(--hairline-strong);background:var(--bg-recess);color:var(--ink-secondary);font-size:12px;font-weight:500;white-space:nowrap;transition:border-color 120ms ease,color 120ms ease,background 120ms ease}
.spread-presets button:hover,.die-flow-modes button:hover:not(.active),.die-flow-ctrl button:hover,.viewtools button:hover{border-color:var(--ink-secondary);color:var(--ink-primary);background:var(--bg-elevated)}
.die-flow-modes button.active,.viewtools button[aria-pressed="true"]{background:var(--tab-active-bg);color:var(--tab-active-ink);border-color:var(--tab-active-border);box-shadow:var(--tab-active-shadow);font-weight:600}
input[type="range"]{-webkit-appearance:none;appearance:none;width:112px;height:4px;background:var(--bg-recess);border:1px solid var(--hairline-strong);border-radius:2px;outline:none}
input[type="range"]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:9px;height:16px;border-radius:2px;background:var(--bg-elevated);border:1.5px solid var(--signal);cursor:ew-resize}
.viewtools{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px;flex:none}

/* Deploy Banner & Rank Tags */
#deploy-banner{position:absolute;top:56px;left:14px;z-index:11;display:inline-flex;align-items:center;flex-wrap:wrap;gap:8px;max-width:calc(100% - 28px);min-height:36px;padding:5px 10px;border-radius:8px;background:color-mix(in srgb,var(--bg-elevated) 94%,transparent);border:1px solid var(--hairline-strong);backdrop-filter:blur(10px);color:var(--ink-primary);font-size:11.5px;line-height:1.35;pointer-events:auto}
.deploy-capsule-group{display:inline-flex;align-items:center;gap:5px;min-width:0}
.deploy-capsule-group.is-summary{flex:1 1 auto;overflow:hidden}
.deploy-capsule-group.is-actions{flex:none}
.deploy-capsule-sep{width:1px;height:15px;background:var(--hairline-strong);flex:none}
.deploy-capsule-badge{display:inline-flex;align-items:center;padding:2px 7px;border-radius:4px;font:600 10.5px var(--mono);background:var(--tab-active-bg);border:1px solid var(--tab-active-border);color:var(--tab-active-ink);box-shadow:var(--tab-active-shadow);white-space:nowrap}
.deploy-capsule-summary{font:600 11px var(--mono);color:var(--ink-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}
.deploy-capsule-status{display:inline-flex;align-items:center;padding:1.5px 6px;border-radius:4px;font:600 10.5px var(--mono);white-space:nowrap;flex:none}
.deploy-capsule-status.is-oom{background:#FCECEC;color:#C92A2A;border:1px solid rgba(201,42,42,.42)}
.deploy-capsule-status.is-warn{background:#FDF4E3;color:#C07A10;border:1px solid rgba(192,122,16,.4)}
.deploy-action-btn{padding:3px 8px;border-radius:4px;background:var(--btn-primary-bg);color:var(--btn-primary-ink);box-shadow:var(--btn-primary-shadow);font-size:11px;font-weight:600;border:1px solid var(--btn-primary-border);cursor:pointer;white-space:nowrap}
.deploy-action-btn:hover{opacity:.88}
.deploy-rank-tag{position:absolute;padding:2px 6px;border-radius:4px;background:color-mix(in srgb,var(--bg-elevated) 94%,transparent);border:1px solid var(--hairline-strong);color:var(--ink-primary);font:600 10.5px/1.3 var(--mono);font-variant-numeric:tabular-nums;white-space:nowrap;transform:translate(-50%,-100%);box-shadow:0 2px 8px rgba(17,19,21,.1)}
.deploy-rank-tag[data-side]{min-width:0;padding-inline:0;text-align:center}
.deploy-rank-tag[data-side="left"]{border-radius:4px 0 0 4px}
.deploy-rank-tag[data-side="right"]{border-radius:0 4px 4px 0;border-left-width:0}
.deploy-rank-tag.is-warn{border-color:var(--ch-weight);border-bottom-width:2px}
.deploy-rank-tag.is-oom{border-color:var(--ch-fault);background:#FCECEC;color:#C92A2A}
.hw-root[data-theme="basalt"] .deploy-rank-tag.is-oom{background:#331616;color:#FF5C5C}

/* Loading Veil */
.loading{position:absolute;inset:0;display:grid;place-content:center;background:color-mix(in srgb,var(--bg-canvas) 88%,transparent);backdrop-filter:blur(6px);z-index:18;gap:8px;text-align:center}
.loading[hidden]{display:none!important}
.loading b{font-size:15px;font-weight:600;color:var(--ink-primary)}
.loading span{font:500 11.5px var(--mono);color:var(--ink-secondary)}
.loading button{justify-self:center;padding:6px 14px;border-radius:4px;border:1px solid var(--btn-primary-border);background:var(--btn-primary-bg);color:var(--btn-primary-ink);box-shadow:var(--btn-primary-shadow);font-size:12px;font-weight:600}
.loading[data-mode="switching"]:not([hidden]){inset:auto;top:56px;left:50%;transform:translateX(-50%);display:inline-flex;align-items:center;gap:8px;padding:5px 12px;border-radius:6px;border:1px solid var(--hairline-strong);background:color-mix(in srgb,var(--bg-elevated) 96%,transparent);box-shadow:0 6px 20px rgba(17,19,21,.12);pointer-events:none}
.loading[data-mode="switching"]:not([hidden])::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--signal);flex:none;animation:hw-switch-pulse 1s ease-in-out infinite}
.loading[data-mode="switching"]:not([hidden]) b{font-size:11.5px;color:var(--ink-primary)}
.loading[data-mode="switching"]:not([hidden]) span{font-size:11px;color:var(--ink-secondary)}
@keyframes hw-switch-pulse{0%,100%{opacity:.35;transform:scale(.85)}50%{opacity:1;transform:scale(1.1)}}
@media (prefers-reduced-motion:reduce){.loading[data-mode="switching"]:not([hidden])::before{animation:none}}

@media (min-width:1720px){
  .hw-root:not(.is-panel-collapsed){grid-template-columns:minmax(0,1fr) 400px}
  .hw-top-hud{top:16px;left:18px;max-width:calc(100% - 36px);min-height:42px;padding:5px 8px;gap:8px}
  .dock button{height:30px;padding:0 11px;font-size:13.5px;gap:6px}
  .dock button span{font-size:11.5px}
  .hud-sep{height:22px}
  .vendors button{height:30px;padding:0 10px;font-size:13px}
  .hw-reopen-spec{top:16px;right:18px;height:42px;padding:0 12px;font-size:12px}
  .callout-tag{max-width:260px;padding:8px 11px}
  .callout-tag b{font-size:13.5px}
  .callout-tag small{font-size:12px}
  #hover-pill{font-size:12.5px;padding:5px 10px}
  .hw-inspector-hdr{height:42px;padding:0 16px;font-size:11.5px}
  .hw-collapse-btn{padding:3px 9px;font-size:11.5px}
  .panel{padding:16px 18px 34px;gap:13px}
  .model-picker-label{font-size:11.5px;margin-bottom:8px}
  .model-grid{gap:7px}
  .model-grid button{padding:9px 10px}
  .model-grid button b{font-size:13.2px}
  .model-grid button small{font-size:11.5px}
  .eyebrow,.eyebrow span.badge{font-size:11.5px}
  .panel h2{font-size:19px}
  #description{font-size:14.2px;line-height:1.66}
  .facts{gap:10px 8px;padding-top:12px}
  .facts small{font-size:12px}
  .facts b{font-size:14px}
  .actions{gap:8px}
  .actions button{height:34px;padding:0 12px;font-size:13.2px}
  .component-list{gap:6px}
  .component-list button{font-size:12.5px;padding:5px 10px}
  .diagram-heading{font-size:11.5px;margin-bottom:9px}
  .diagram-count{font-size:11px;padding:1.5px 6px}
  .arch-stepper{gap:5px}
  .arch-step-row{grid-template-columns:7px 26px 1fr auto;gap:8px;padding:8px 10px}
  .arch-step-idx{font-size:11.5px}
  .arch-step-title{font-size:13.2px}
  .arch-step-sub{font-size:12px}
  .arch-step-arrow{font-size:11.5px}
  .panel .diagram-note{font-size:12.2px}
  .panel .boundary{font-size:12.6px;line-height:1.58;padding:9px 11px}
  .wiki-links{gap:6px}
  .wiki-links a{font-size:12.5px;padding:4px 9px}
  .panel a.source-link{font-size:12px}
  .hw-cinema-bar{margin:0 18px 16px;min-height:52px;padding:8px 16px;gap:10px 14px}
  .stage-label{font-size:12px}
  .step-note{font-size:13.5px}
  .transport,.die-flow-bar,.die-flow-meta{font-size:12.5px}
  .transport label,.transport output,.die-flow-ctrl output{font-size:12.2px}
  .spread-presets button,.die-flow-modes button,.die-flow-ctrl button,.viewtools button{height:30px;padding:0 10px;font-size:12.5px}
  input[type="range"]{width:136px}
  #deploy-banner{top:66px;left:18px;max-width:calc(100% - 36px);min-height:42px;padding:6px 12px;font-size:13px}
  .deploy-capsule-badge,.deploy-capsule-summary,.deploy-capsule-status,.deploy-action-btn,.deploy-rank-tag{font-size:12px}
}
@media (min-width:2200px){
  .hw-root:not(.is-panel-collapsed){grid-template-columns:minmax(0,1fr) 456px}
  .hw-top-hud{top:18px;left:22px;max-width:calc(100% - 44px);min-height:46px;padding:6px 9px;gap:10px}
  .dock button{height:34px;padding:0 13px;font-size:14.5px}
  .dock button span{font-size:12.2px}
  .vendors button{height:34px;padding:0 12px;font-size:14px}
  .hw-reopen-spec{top:18px;right:22px;height:46px;padding:0 14px;font-size:13px}
  .callout-tag{max-width:300px;padding:9px 13px}
  .callout-tag b{font-size:14.5px}
  .callout-tag small{font-size:13px}
  #hover-pill{font-size:13.5px}
  .hw-inspector-hdr{height:46px;padding:0 20px;font-size:12.2px}
  .hw-collapse-btn{padding:4px 10px;font-size:12px}
  .panel{padding:18px 22px 40px;gap:15px}
  .model-picker-label{font-size:12.2px}
  .model-grid button{padding:10px 12px}
  .model-grid button b{font-size:14.2px}
  .model-grid button small{font-size:12.4px}
  .eyebrow,.eyebrow span.badge{font-size:12.2px}
  .panel h2{font-size:21px}
  #description{font-size:15.5px;line-height:1.68}
  .facts small{font-size:13px}
  .facts b{font-size:15.5px}
  .actions button{height:38px;font-size:14.2px}
  .component-list button{font-size:13.5px;padding:6px 11px}
  .diagram-heading{font-size:12.2px}
  .diagram-count{font-size:11.8px}
  .arch-step-row{grid-template-columns:7px 28px 1fr auto;padding:9px 12px}
  .arch-step-idx{font-size:12.2px}
  .arch-step-title{font-size:14.2px}
  .arch-step-sub{font-size:12.4px}
  .arch-step-arrow{font-size:12.2px}
  .panel .diagram-note{font-size:13.2px}
  .panel .boundary{font-size:13.5px;padding:10px 12px}
  .wiki-links a{font-size:13.5px;padding:5px 10px}
  .panel a.source-link{font-size:13px}
  .hw-cinema-bar{margin:0 22px 18px;min-height:58px;padding:9px 18px}
  .stage-label{font-size:13px}
  .step-note{font-size:14.5px}
  .transport,.die-flow-bar,.die-flow-meta{font-size:13.5px}
  .transport label,.transport output,.die-flow-ctrl output{font-size:13px}
  .die-flow-legend,.die-flow-note{font-size:12.6px}
  .spread-presets button,.die-flow-modes button,.die-flow-ctrl button,.viewtools button{height:34px;padding:0 12px;font-size:13.5px}
  input[type="range"]{width:156px}
  #deploy-banner{top:74px;left:22px;max-width:calc(100% - 44px);min-height:46px;font-size:14px}
  .deploy-capsule-badge,.deploy-capsule-summary,.deploy-capsule-status,.deploy-action-btn,.deploy-rank-tag{font-size:13px}
}
@media (max-width:1020px){
  /* Wrapped controls and the plan are siblings of the canvas. Reserve
     their real height instead of covering the assembly and its labels. */
  .hw-top-hud,#deploy-banner{position:relative;inset:auto;align-self:flex-start;flex:none;max-width:calc(100% - 16px);margin:8px 8px 0}
  .hw-top-hud{order:-2}
  #deploy-banner{order:-1}
  .die-flow-ctrl{padding-left:0;border-left:0}
  .callout-tag{max-width:min(150px,calc(50% - 14px));padding:4px 7px}
  .callout-tag small{display:none}
}
@media (max-width:850px){
  .hw-root{display:flex;flex-direction:column;overflow-y:auto}
  .hw-stage-col{flex:none;height:auto}
  .hw-root:not([data-embedded]) #stage{flex:none;height:clamp(310px,43svh,500px)}
  .hw-cinema-bar{margin:0 8px 8px;padding:6px 8px;gap:6px}
  .hw-stage-readout{display:none}
  .hw-inspector{flex:none;width:100%;height:auto;border-left:0;border-top:1px solid var(--hairline-strong)}
  .hw-collapse-btn,.hw-reopen-spec{display:none!important}
  .panel{overflow-y:visible;padding:14px 14px 28px}
}
@media (max-width:540px){
  .dock button{padding:0 5px}
  .dock button span,.hud-sep{display:none}
  .die-flow-modes button{padding:0 6px}
}
`;

const HARDWARE_TEMPLATE_HTML = `
<div class="hw-stage-col">
  <div id="stage" aria-label="可旋转的硬件三维场景">
    <div id="callouts" hidden><svg id="callout-lines" aria-hidden="true"></svg><div id="callout-tags"></div></div>
    <div id="deploy-labels" hidden><svg id="deploy-label-lines" aria-hidden="true"></svg><div id="deploy-label-tags"></div></div>
    <div id="hover-pill" hidden></div>
  </div>

  <header class="hw-top-hud">
    <nav class="dock" aria-label="观察层级">
      <button type="button" data-level="0" class="active"><span>01</span><b>整座机柜</b></button>
      <button type="button" data-level="1"><span>02</span><b>抽出整机</b></button>
      <button type="button" data-level="2"><span>03</span><b>展开内部</b></button>
      <button type="button" data-level="3"><span>04</span><b id="modulelabel">NPU 模组</b></button>
      <button type="button" data-level="4"><span>05</span><b>封装晶粒</b></button>
    </nav>
    <span class="hud-sep" aria-hidden="true"></span>
    <div class="vendors" role="group" aria-label="硬件平台">
      <button type="button" data-vendor="nvidia" aria-pressed="false">NVIDIA</button>
      <button type="button" data-vendor="ascend" class="active" aria-pressed="true">华为 ASCEND</button>
    </div>
  </header>

  <button type="button" class="hw-reopen-spec" id="hw-reopen-spec" aria-label="展开硬件规格面板">◂ SPEC</button>
  <div id="deploy-banner" role="region" aria-label="部署方案 3D 显存与并行透视" hidden></div>

  <div class="hw-cinema-bar">
    <div class="hw-stage-readout">
      <div class="stage-label" id="stagecode">01 / CABINET</div>
      <div class="step-note" id="stepnote">从一座机柜，走进计算发生的地方。</div>
    </div>

    <div class="transport" id="transport" hidden>
      <label for="spread" id="spreadlabel">展开距离</label>
      <input id="spread" type="range" min="0" max="1" step=".01" value=".65">
      <output id="amount">65%</output>
      <div class="spread-presets" id="presets"></div>
    </div>

    <div class="die-flow-bar" id="dieflowbar" role="region" aria-label="封装晶粒空间数据流示意" hidden>
      <div class="die-flow-row">
        <div class="die-flow-modes" id="dieflowmodes" role="group" aria-label="晶粒搬运路径"></div>
        <div class="die-flow-ctrl" id="dieflowctrl" hidden>
          <button type="button" id="dieflowplay">暂停</button>
          <input id="dieflowscrub" type="range" min="0" max="100" step="1" value="0" aria-label="数据流阶段进度">
          <output id="dieflowpct" for="dieflowscrub">0%</output>
        </div>
      </div>
      <div class="die-flow-meta" id="dieflowmeta" hidden>
        <span class="die-flow-stage" id="dieflowstage"></span>
        <span class="die-flow-legend" id="dieflowlegend"></span>
        <span class="die-flow-note">空间路径示意 · 非硬件实测 Trace</span>
      </div>
    </div>

    <div class="viewtools">
      <button type="button" id="reset">复位视角</button>
      <button type="button" id="top">俯视</button>
      <button type="button" id="rearview">背面细节</button>
      <button type="button" id="rotate" aria-pressed="false">自动环绕</button>
    </div>
  </div>

  <footer class="footer"><span id="status">正在准备模型</span><div><a id="download" href="#" download>GLB 模型</a></div></footer>
  <div class="loading" id="loading"><b>正在布置展场</b><span>载入三维硬件教学模型…</span></div>
</div>

<aside class="hw-inspector" aria-label="硬件规格与层级检视">
  <div class="hw-inspector-hdr">
    <span>SPEC &amp; HIERARCHY INSPECTOR</span>
    <button type="button" class="hw-collapse-btn" id="hw-collapse-spec" aria-expanded="true">收起 ▸</button>
  </div>
  <div class="panel">
    <div class="model-picker" id="modelpicker" role="group" aria-label="硬件机型选择">
      <span class="model-picker-label" id="modelpickerlabel">昇腾硬件谱系 · 选择机型对照形态与架构</span>
      <div class="model-grid" id="modelgrid"></div>
    </div>
    <div class="eyebrow"><span id="eyebrow">当前观察</span><span class="badge" id="formfactor">4U 整机</span></div>
    <h2 id="title">华为 Atlas 800T A2</h2>
    <div id="diagram"></div>
    <p id="description"></p>
    <div class="facts" id="facts"></div>
    <div class="actions">
      <button type="button" class="primary" id="next">抽出服务器 →</button>
      <button type="button" id="previous">返回</button>
    </div>
    <div class="component-list" id="components" aria-label="部件选择"></div>
    <p class="boundary" id="boundary"></p>
    <div class="wiki-links" id="wikilinks" aria-label="关联知识库章节"></div>
    <a class="source-link" id="source" href="#" target="_blank" rel="noreferrer">查看厂商资料 ↗</a>
  </div>
</aside>
`;

export async function mountHardwareExperience(host, opts) {
  const shadowRoot = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  shadowRoot.replaceChildren();

  const styleEl = document.createElement('style');
  styleEl.id = 'hw-core-style';
  styleEl.textContent = HARDWARE_STUDIO_CSS;

  const rootEl = document.createElement('div');
  rootEl.className = 'hw-root';
  rootEl.dataset.site = 'true';
  if (opts.embedded) {
    rootEl.dataset.embedded = 'true';
    styleEl.textContent += `
      .hw-root[data-embedded] { display:block; overflow:hidden; }
      .hw-root[data-embedded] .hw-stage-col { height:100%; min-height:0; }
      .hw-root[data-embedded] :is(.hw-inspector,.hw-top-hud,.hw-cinema-bar,#deploy-banner,.hw-reopen-spec) { display:none!important; }
      .hw-root[data-embedded],.hw-root[data-embedded] #stage,.hw-root[data-embedded] .hw-stage-col { background:transparent; }
      .hw-root[data-embedded] .deploy-rank-tag {
        height:22px; min-width:27px; padding:0 6px; box-sizing:border-box;
        font:600 11px/20px var(--mono); text-align:center; letter-spacing:-.03em;
        background:var(--bg-elevated); color:var(--ink-primary);
        border-radius:4px; border:1px solid var(--hairline-strong);
        box-shadow:0 2px 5px #15120c16, 0 1px 1px #15120c0d;
      }
      .hw-root[data-embedded] .deploy-rank-tag[data-side] {
        min-width:0; padding:0;
      }
      .hw-root[data-embedded] .deploy-rank-tag[data-side="left"] { border-radius:4px 0 0 4px; }
      .hw-root[data-embedded] .deploy-rank-tag[data-side="right"] { border-radius:0 4px 4px 0; border-left-width:0; }
      .hw-root[data-embedded] .deploy-rank-tag:hover {
        transform:translate(-50%,-100%); background:var(--bg-recess); color:var(--ink-primary);
      }
      .hw-root[data-embedded] .deploy-rank-tag.is-selected {
        background:var(--ink-primary)!important; color:var(--ink-inverse)!important;
        border-color:var(--ink-primary)!important; box-shadow:0 2px 5px #15120c24;
      }
      .hw-root[data-embedded] .deploy-rank-tag.is-oom { background:#a82924!important; color:#fff!important; border-color:#ed9881!important; }
      .hw-root[data-embedded] .deploy-rank-tag.is-oom.is-selected { outline:2px solid var(--ink-primary); z-index:5; }
      .hw-root[data-embedded] .deploy-rank-tag:focus-visible { outline:2px solid var(--signal); outline-offset:2px; z-index:6; }
      .hw-root[data-embedded] #deploy-label-lines path {
        stroke: #394c67; stroke-width: 1.15; stroke-dasharray: none;
        filter: drop-shadow(0 1px 1px #fff);
      }
      .hw-root[data-embedded][data-theme="basalt"] #deploy-label-lines path { stroke:#e8eeff; filter:drop-shadow(0 1px 2px #18253e); }
      .hw-root[data-embedded] .deploy-macro-tag { font-size:10.5px; padding:4px 6px; white-space:nowrap; }
      .hw-root[data-embedded] .deploy-macro-tag small,
      .hw-root[data-embedded] .deploy-macro-tag:not(.is-pool-card) span { display:none; }
    `;
  }
  rootEl.dataset.theme = opts?.theme === 'basalt' ? 'basalt' : 'porcelain';
  rootEl.innerHTML = HARDWARE_TEMPLATE_HTML;

  shadowRoot.append(styleEl, rootEl);

  const collapseBtn = rootEl.querySelector('#hw-collapse-spec');
  const reopenBtn = rootEl.querySelector('#hw-reopen-spec');
  const setCollapsed = (collapsed) => {
    rootEl.classList.toggle('is-panel-collapsed', collapsed);
    collapseBtn?.setAttribute('aria-expanded', String(!collapsed));
  };
  collapseBtn?.addEventListener('click', () => setCollapsed(true));
  reopenBtn?.addEventListener('click', () => setCollapsed(false));

  return mountHardwareViewer(shadowRoot, rootEl, opts, styleEl);
}
