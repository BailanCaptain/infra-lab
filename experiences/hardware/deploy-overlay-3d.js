import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {deploymentBands,evaluateStageOomState,getStageBarForPpStage} from './deploy-cluster.js';
import {computeDeployArcsForNode} from './deploy-protocol.js';
import {
 applyArchitecturalClay,
 getMemoryKindForModel,
 resolveDeviceAnchor,
 resolveDeviceCapacityGiB,
 restoreArchitecturalClay,
} from './device-anchors.js';
import {NS} from './hardware-specs.js';
import {TUBE_RADIAL,TUBE_SEGS,disposeGroup,updateTubeGeoInPlace} from './level-builders.js';

const DEPLOY_SHARD_CSS=`
.deploy-rank-rail{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);max-width:calc(100% - 24px);display:inline-flex;align-items:center;flex-wrap:nowrap;overflow-x:auto;justify-content:flex-start;gap:3px;padding:4px 7px;border-radius:7px;background:color-mix(in srgb,var(--bg-elevated,#FFFFFF) 94%,transparent);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));backdrop-filter:blur(12px);pointer-events:auto;z-index:5;box-shadow:0 4px 16px rgba(17,19,21,.08)}
.hw-root[data-embedded] .deploy-rank-rail{bottom:6px;padding:3px 6px;gap:3px;border-radius:6px}
.deploy-rank-rail-label{font:600 12px/1.3 var(--mono,"JetBrains Mono",monospace);color:var(--ink-secondary,#4E555E);padding-right:5px;margin-right:2px;border-right:1px solid var(--hairline-strong,rgba(17,19,21,.16));white-space:nowrap;flex:none}
.hw-root[data-embedded] .deploy-rank-rail-label{display:none}
.deploy-rank-tag{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:3px;min-height:24px;padding:2px 6px;border-radius:4px;background:var(--bg-recess,#EFECE6);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));color:var(--ink-primary,#111315);font:600 12px/1.25 var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums;white-space:nowrap;flex:none;pointer-events:auto;cursor:pointer;transition:border-color 120ms ease,background 120ms ease,color 120ms ease}
.deploy-rank-tag:hover{border-color:var(--ink-primary,#111315);background:var(--bg-elevated,#FFFFFF)}
.deploy-rank-tag.is-selected{background:var(--tab-active-bg,#141619)!important;border-color:var(--tab-active-border,#141619)!important;color:var(--tab-active-ink,#FCFBF9)!important;z-index:4}
.deploy-rank-tag.is-warn{border-color:#8A5608;border-bottom-width:2px}
.deploy-rank-tag.is-oom{border-color:#C92A2A;background:#FCECEC;color:#991B1B}
.deploy-rank-tag:focus-visible{outline:1.5px solid var(--ink-primary,#111315);outline-offset:2px}
.deploy-engraved-badge{position:absolute;transform:translate(-50%,-50%);padding:1px 5px;border-radius:3px;background:color-mix(in srgb,var(--bg-canvas,#F7F6F2) 82%,transparent);border:1px solid color-mix(in srgb,var(--ink-primary,#111315) 22%,transparent);color:var(--ink-primary,#111315);font:600 12px/1.25 var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none}
.deploy-engraved-badge.is-selected{background:var(--ink-primary,#111315);color:var(--ink-inverse,#FCFBF9);border-color:var(--ink-primary,#111315)}
.deploy-active-callout{position:absolute;display:flex;flex-direction:column;gap:2px;padding:3px 2px 3px 8px;border-left:2px solid var(--ink-primary,#111315);background:color-mix(in srgb,var(--bg-canvas,#F7F6F2) 86%,transparent);backdrop-filter:blur(6px);color:var(--ink-primary,#111315);font:500 12px/1.35 var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums;white-space:nowrap;transform:translate(0,-50%);pointer-events:none;z-index:6}
.deploy-active-callout.is-left{padding:3px 8px 3px 2px;border-left:0;border-right:2px solid var(--ink-primary,#111315);text-align:right;transform:translate(-100%,-50%)}
.deploy-active-callout.is-oom{border-color:#C92A2A}
.deploy-active-callout b{font-weight:700;font-size:12px;color:var(--ink-primary,#111315)}
.deploy-active-callout span{font-size:12px;color:var(--ink-secondary,#4E555E)}
.deploy-roce-tag{position:absolute;padding:3px 8px;border-radius:4px;background:color-mix(in srgb,var(--bg-elevated,#FFFFFF) 94%,transparent);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));border-left:2.5px solid var(--ink-secondary,#4E555E);color:var(--ink-primary,#111315);font:600 12px/1.35 var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums;white-space:nowrap;transform:translate(-50%,-100%);pointer-events:none}
.deploy-roce-tag.is-tp{border-left-color:var(--ch-tp,#3658D8)}
.deploy-roce-tag.is-pp{border-left-color:var(--ch-pp,#C07A10)}
.deploy-roce-tag.is-dp{border-left-color:var(--ch-dp,#0B877D)}
.deploy-roce-tag.is-ep,.deploy-roce-tag.is-pd{border-left-color:var(--ch-comm,#8036A7)}
.deploy-roce-tag.is-pcp{border-left-color:var(--ch-cp,#0D7A8C)}
.deploy-roce-tag.is-oom{border-color:#C92A2A;border-left-width:3px;color:#991B1B;background:#FCECEC}
.deploy-macro-tag{position:absolute;display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:6px;background:color-mix(in srgb,var(--bg-elevated,#FFFFFF) 95%,transparent);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));color:var(--ink-primary,#111315);font:500 12px/1.35 var(--journey-font-sans);white-space:nowrap;transform:translate(-50%,-100%);box-shadow:0 3px 12px rgba(17,19,21,.07);pointer-events:auto;cursor:pointer;transition:border-color .14s,transform .14s,box-shadow .14s}
.deploy-macro-tag:hover,.deploy-macro-tag.is-hover{border-color:var(--ink-primary,#111315);transform:translate(-50%,-105%);box-shadow:0 5px 16px rgba(17,19,21,.13);z-index:5}
.deploy-macro-tag b{font-weight:700;font-size:12.5px;color:var(--ink-primary,#111315)}
.deploy-macro-tag span{color:var(--ink-secondary,#4E555E);font-size:12px}
.deploy-macro-tag small{font-family:var(--mono,"JetBrains Mono",monospace);font-size:12px;color:var(--ink-secondary,#4E555E);font-weight:500;font-variant-numeric:tabular-nums}
.deploy-macro-tag.is-oom{border-color:#C92A2A;background:#FCECEC}
.deploy-macro-tag.is-oom small{color:#991B1B}
.deploy-macro-tag.is-warn{border-color:#8A5608;background:#FDF4E3}
.deploy-macro-tag.is-pool-card{flex-direction:column;align-items:flex-start;gap:2px;width:max-content;max-width:min(320px,46vw);white-space:nowrap;padding:6px 11px}
.macro-pool-line{display:inline-flex;align-items:center;gap:6px}
.deploy-macro-tag.is-pool-prefill{border-left:2.5px solid #0B877D}
.deploy-macro-tag.is-pool-decode{border-left:2.5px solid #3658D8}
.macro-dot{display:inline-block;width:6px;height:6px;border-radius:50%;flex:none}
.macro-dot.is-ok{background:#0B877D}
.macro-dot.is-warn{background:#C07A10}
.macro-dot.is-oom{background:#C92A2A}
.deploy-macro-badge{position:absolute;display:flex;flex-direction:column;gap:2px;padding:5px 9px;border-radius:6px;background:color-mix(in srgb,var(--bg-elevated,#FFFFFF) 94%,transparent);border:1px solid var(--hairline-strong,rgba(17,19,21,.15));color:var(--ink-primary,#111315);font:500 12px/1.35 var(--journey-font-sans);white-space:nowrap;transform:translate(-50%,-100%);box-shadow:0 2px 10px rgba(17,19,21,.06);pointer-events:none}
.deploy-macro-badge b{font-weight:700;font-size:12px;color:var(--ink-primary,#111315)}
.deploy-macro-badge span{color:var(--ink-secondary,#4E555E);font-family:var(--mono,"JetBrains Mono",monospace);font-size:12px;font-variant-numeric:tabular-nums}
.deploy-macro-badge.is-oom{border-color:#C92A2A;background:#FCECEC}
.deploy-macro-corridor{position:absolute;display:flex;flex-direction:column;align-items:center;text-align:center;gap:3px;max-width:min(320px,82vw);padding:7px 12px;border-radius:8px;background:color-mix(in srgb,var(--bg-elevated,#FFFFFF) 96%,transparent);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));border-top:2.5px solid var(--ch-comm,#8036A7);color:var(--ink-primary,#111315);font:500 12px/1.38 var(--journey-font-sans);white-space:normal;transform:translate(-50%,-100%);box-shadow:0 4px 16px rgba(17,19,21,.08);pointer-events:none}
.deploy-macro-corridor b{font-weight:700;font-size:12.5px;color:var(--ink-primary,#111315)}
.deploy-macro-corridor span{font-size:12px;color:var(--ink-secondary,#4E555E)}
.deploy-macro-corridor small{font-family:var(--mono,"JetBrains Mono",monospace);font-size:12px;color:var(--ink-primary,#111315);font-variant-numeric:tabular-nums}
.deploy-macro-corridor.is-blocked{background:#FCECEC;border-color:#C92A2A;border-top-width:3px;color:#991B1B;box-shadow:0 4px 16px rgba(201,42,42,.14)}
.deploy-macro-corridor.is-blocked b,.deploy-macro-corridor.is-blocked span{color:#991B1B}
.deploy-crumb-btn{padding:3px 9px;border-radius:4px;font:600 12px/1.35 var(--journey-font-sans);background:var(--bg-recess,#EFECE6);color:var(--ink-secondary,#4E555E);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));cursor:pointer;white-space:nowrap;transition:border-color .14s,background .14s,color .14s}
.deploy-crumb-btn:hover:not(.is-active){border-color:var(--ink-primary,#111315);color:var(--ink-primary,#111315);background:var(--bg-elevated,#FFFFFF)}
.deploy-crumb-btn.is-active{background:var(--tab-active-bg,#111315);color:var(--tab-active-ink,#FCFBF9);border-color:var(--tab-active-border,#111315)}
.deploy-node-switcher{display:inline-flex;align-items:center;gap:4px;flex:none}
.deploy-node-pill{padding:3px 8px;border-radius:4px;font:600 12px/1.35 var(--mono,"JetBrains Mono",monospace);background:var(--bg-recess,#EFECE6);color:var(--ink-secondary,#4E555E);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));cursor:pointer;white-space:nowrap}
.deploy-node-pill:hover{border-color:var(--ink-primary,#111315);color:var(--ink-primary,#111315)}
.deploy-node-pill.is-active{background:var(--tab-active-bg,#111315);color:var(--tab-active-ink,#FCFBF9);border-color:var(--tab-active-border,#111315)}
.deploy-node-select{padding:3px 7px;border-radius:4px;font:600 12px/1.35 var(--mono,"JetBrains Mono",monospace);background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.18))}
#deploy-panel-summary{order:-1;margin:0 0 10px;padding:10px 11px;border-radius:8px;background:var(--bg-canvas,#F7F6F2);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));color:var(--ink-primary,#111315)}
#deploy-panel-summary[hidden]{display:none!important}
.deploy-panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.deploy-panel-head b{font:600 13px/1.35 var(--journey-font-sans);color:var(--ink-primary,#111315)}
.deploy-panel-badge{display:inline-flex;align-items:center;padding:2px 7px;border-radius:4px;font-family:var(--mono,"JetBrains Mono",monospace);font-size:12px;font-weight:600;background:#E6F5F3;color:#07635B;border:1px solid rgba(11,135,125,.32);white-space:nowrap}
.deploy-panel-badge.is-warn{background:#FDF4E3;color:#8A5608;border-color:rgba(138,86,8,.38)}
.deploy-panel-badge.is-oom{background:#FCECEC;color:#991B1B;border-color:rgba(201,42,42,.42)}
.deploy-panel-alerts{display:flex;flex-direction:column;gap:4px;margin-bottom:8px}
.deploy-panel-alert{padding:5px 8px;border-radius:4px;font-size:12px;line-height:1.45;background:#FDF4E3;color:#8A5608;border:1px solid rgba(138,86,8,.35)}
.deploy-panel-alert.is-oom{background:#FCECEC;color:#991B1B;border-color:rgba(201,42,42,.4)}
.deploy-panel-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
.deploy-panel-stat{padding:6px 8px;border-radius:4px;background:var(--bg-sheet,#FCFBF9);border:1px solid var(--hairline,rgba(17,19,21,.09));min-width:0}
.deploy-panel-stat.is-full{grid-column:1/-1}
.deploy-panel-stat small{display:block;font-size:12px;color:var(--ink-secondary,#4E555E);margin-bottom:2px}
.deploy-panel-stat strong{display:block;font:600 12.5px/1.35 var(--mono,"JetBrains Mono",monospace);color:var(--ink-primary,#111315);font-variant-numeric:tabular-nums;word-break:break-word}
.deploy-panel-ranks{margin-top:8px;padding-top:8px;border-top:1px solid var(--hairline,rgba(17,19,21,.09))}
.deploy-rank-bar{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:5px}
.deploy-rank-bar-label{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;color:var(--ink-secondary,#4E555E);font-weight:600}
.deploy-rank-pill{padding:3px 7px;border-radius:4px;font:600 12px/1.35 var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums;background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));cursor:pointer}
.deploy-rank-pill:hover{border-color:var(--ink-primary,#111315);color:var(--ink-primary,#111315);background:var(--bg-elevated,#FFF)}
.deploy-rank-pill.is-active{background:var(--tab-active-bg,#141619);color:var(--tab-active-ink,#FCFBF9);border-color:var(--tab-active-border,#141619);box-shadow:var(--tab-active-shadow,none)}
.deploy-legend{display:flex;flex-wrap:wrap;align-items:center;gap:5px 10px;margin-top:8px;padding-top:8px;border-top:1px solid var(--hairline,rgba(17,19,21,.09));font-size:12px;color:var(--ink-secondary,#4E555E)}
.deploy-swatch{display:inline-flex;align-items:center;gap:5px}
.deploy-swatch i{display:inline-block;width:9px;height:9px;border-radius:2px;flex:none}
.deploy-swatch i.is-u{background:transparent;border:1.5px dashed var(--ink-secondary,#4E555E)}
.deploy-swatch i.is-arc{height:2px;width:13px;border-radius:1px}
#deploy-shard-card{order:-2;margin:0 0 10px;padding:10px 11px;border-radius:8px;background:var(--bg-elevated,#FFF);border:1px solid var(--hairline-strong,rgba(17,19,21,.18));border-left:3px solid var(--ink-primary,#111315);color:var(--ink-primary,#111315)}
#deploy-shard-card[hidden]{display:none!important}
.deploy-shard-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.deploy-shard-head b{font:600 13px/1.35 var(--journey-font-sans);color:var(--ink-primary,#111315)}
.deploy-shard-close{padding:3px 8px;border-radius:4px;font-size:12px;font-weight:600;background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16))}
.deploy-shard-close:hover{border-color:var(--ink-primary,#111315);background:var(--bg-elevated,#FFF)}
.deploy-shard-badges{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px}
.deploy-shard-badge{display:inline-block;padding:2px 7px;border-radius:4px;font:600 12px/1.35 var(--mono,"JetBrains Mono",monospace);background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16))}
.deploy-shard-badge.is-slot{background:#E6F5F3;color:#07635B;border-color:rgba(11,135,125,.32);font-family:var(--journey-font-sans)}
.deploy-shard-badge.is-warn{background:#FDF4E3;color:#8A5608;border-color:rgba(138,86,8,.38);font-family:var(--journey-font-sans)}
.deploy-anatomy-box{margin:0 0 8px;padding:7px 9px;border-radius:6px;background:var(--bg-sheet,#FCFBF9);border:1px solid var(--hairline,rgba(17,19,21,.09))}
.deploy-anatomy-head{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;font-size:12px;color:var(--ink-secondary,#4E555E)}
.deploy-anatomy-head b{color:var(--ink-primary,#111315);font-size:12px}
.deploy-anatomy-bar{display:flex;height:8px;border-radius:2px;overflow:hidden;background:var(--bg-recess,#EFECE6);gap:1px}
.deploy-anatomy-seg{height:100%;min-width:2px}
.deploy-anatomy-legend{display:flex;flex-wrap:wrap;gap:4px 9px;margin-top:6px;font-size:12px;color:var(--ink-secondary,#4E555E);font-family:var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums}
.deploy-anatomy-item{display:inline-flex;align-items:center;gap:4px}
.deploy-anatomy-item i{display:inline-block;width:7px;height:7px;border-radius:1.5px;flex:none}
.deploy-shard-rows{display:grid;gap:5px}
.deploy-shard-row{padding:6px 8px;border-radius:4px;background:var(--bg-sheet,#FCFBF9);border:1px solid var(--hairline,rgba(17,19,21,.09));border-left:2.5px solid #C07A10}
.deploy-shard-row.is-kv{border-left-color:#3658D8}
.deploy-shard-row.is-moe{border-left-color:#0B877D}
.deploy-shard-row.is-comm{border-left-color:#8036A7}
.deploy-shard-row small{display:block;font-size:12px;font-weight:600;color:var(--ink-secondary,#4E555E);margin-bottom:2px}
.deploy-shard-row span{display:block;font-size:12.5px;line-height:1.48;color:var(--ink-primary,#111315)}
.deploy-shard-foot{margin-top:8px;padding-top:7px;border-top:1px solid var(--hairline,rgba(17,19,21,.09));display:flex;flex-direction:column;gap:6px}
.deploy-shard-foot small{font-size:12px;line-height:1.45;color:var(--ink-secondary,#4E555E)}
.deploy-shard-teardown{align-self:flex-start;padding:4px 10px;border-radius:4px;font-size:12px;font-weight:600;background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16))}
.deploy-shard-teardown:hover{border-color:var(--ink-primary,#111315);background:var(--bg-elevated,#FFF)}
.hw-root[data-theme="basalt"] .deploy-crumb-btn{background:#161A23;border-color:rgba(255,255,255,.14);color:#939BA8}
.hw-root[data-theme="basalt"] .deploy-crumb-btn:hover:not(.is-active){background:#1C212C;border-color:#394254;color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-crumb-btn.is-active,.hw-root[data-theme="basalt"] .deploy-node-pill.is-active{background:#252C3A;border-color:rgba(255,255,255,.16);color:#F0EEE8;box-shadow:inset 0 1px 0 rgba(255,255,255,.10),0 1px 3px rgba(0,0,0,.3)}
.hw-root[data-theme="basalt"] .deploy-node-pill,.hw-root[data-theme="basalt"] .deploy-node-select{background:#161A23;border-color:rgba(255,255,255,.16);color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-rank-rail{background:rgba(22,26,35,.92);border-color:rgba(255,255,255,.14);box-shadow:0 4px 18px rgba(0,0,0,.32)}
.hw-root[data-theme="basalt"] .deploy-rank-tag{background:#161A23;border-color:rgba(255,255,255,.14);color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-rank-tag:hover{background:#222836;border-color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-rank-tag.is-warn{border-color:#F0B24A}
.hw-root[data-theme="basalt"] .deploy-active-callout{background:rgba(15,17,23,.86);border-color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-active-callout.is-oom{border-color:#FF5C5C}
.hw-root[data-theme="basalt"] .deploy-panel-badge,.hw-root[data-theme="basalt"] .deploy-shard-badge.is-slot{background:#102B29;border-color:rgba(56,214,196,.38);color:#38D6C4}
.hw-root[data-theme="basalt"] .deploy-panel-badge.is-warn,.hw-root[data-theme="basalt"] .deploy-panel-alert,.hw-root[data-theme="basalt"] .deploy-shard-badge.is-warn,.hw-root[data-theme="basalt"] .deploy-capsule-status.is-warn{background:#2D2312;border-color:rgba(240,178,74,.42);color:#F0B24A}
.hw-root[data-theme="basalt"] .deploy-panel-badge.is-oom,.hw-root[data-theme="basalt"] .deploy-panel-alert.is-oom,.hw-root[data-theme="basalt"] .deploy-capsule-status.is-oom,.hw-root[data-theme="basalt"] .deploy-rank-tag.is-oom,.hw-root[data-theme="basalt"] .deploy-roce-tag.is-oom,.hw-root[data-theme="basalt"] .deploy-macro-tag.is-oom,.hw-root[data-theme="basalt"] .deploy-macro-badge.is-oom,.hw-root[data-theme="basalt"] .deploy-macro-corridor.is-blocked{background:#331616;border-color:rgba(255,92,92,.5);color:#FF7B7B}
.hw-root[data-theme="basalt"] .deploy-macro-corridor.is-blocked b,.hw-root[data-theme="basalt"] .deploy-macro-corridor.is-blocked span{color:#FF8E8E}
.hw-root[data-theme="basalt"] .deploy-macro-tag,.hw-root[data-theme="basalt"] .deploy-macro-badge,.hw-root[data-theme="basalt"] .deploy-roce-tag,.hw-root[data-theme="basalt"] .deploy-macro-corridor{background:rgba(22,26,35,.95);border-color:rgba(255,255,255,.16);color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-macro-tag b,.hw-root[data-theme="basalt"] .deploy-macro-badge b,.hw-root[data-theme="basalt"] .deploy-macro-corridor b,.hw-root[data-theme="basalt"] .deploy-macro-corridor small{color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-macro-tag span,.hw-root[data-theme="basalt"] .deploy-macro-badge span,.hw-root[data-theme="basalt"] .deploy-macro-corridor span,.hw-root[data-theme="basalt"] .deploy-macro-tag small{color:#9AA3B2}
.hw-root[data-theme="basalt"] .deploy-macro-tag.is-warn{background:#2D2312;border-color:#F0B24A}
.hw-root[data-theme="basalt"] .deploy-macro-corridor{border-top-color:var(--ch-comm,#CC7AFF)}
`;

function ensureCloneMat(mesh){
 if(!mesh.userData.deployMatCloned&&mesh.material){
  if(!mesh.userData.ownMat){
   mesh.material=mesh.material.clone();
   mesh.userData.ownMat=true;
  }
  mesh.userData.deployMatCloned=true;
  mesh.userData.ownGeo=false;
  if(mesh.userData.origEmissive===undefined&&mesh.material.emissive){
   mesh.userData.origEmissive=mesh.material.emissive.getHex();
  }
  if(mesh.material.color)mesh.userData.origBaseColor=mesh.material.color.getHex();
  mesh.userData.origOpacity=mesh.material.opacity;
  mesh.userData.origTransparent=mesh.material.transparent;
  mesh.userData.origDepthWrite=mesh.material.depthWrite;
 }
}

function computePartLocalTopY(part){
 part.updateMatrixWorld(true);
 const inv=part.matrixWorld.clone().invert(),box=new THREE.Box3(),sub=new THREE.Box3();
 part.traverse(m=>{
  if(!m.isMesh||!m.geometry)return;
  if(!m.geometry.boundingBox)m.geometry.computeBoundingBox();
  sub.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld).applyMatrix4(inv);
  box.union(sub);
 });
 return Number.isFinite(box.max.y)?box.max.y:.62;
}

function addOverlayMesh(parent,geo,mat,x,y,z){
 const m=new THREE.Mesh(geo,mat);
 m.position.set(x,y,z);
 m.castShadow=false;m.receiveShadow=false;
 m.userData.ownGeo=true;m.userData.ownMat=false;
 parent.add(m);
 return m;
}

function addOverlayEdges(parent,w,h,d,mat,yc,dashed){
 const b=new THREE.BoxGeometry(w,h,d),eg=new THREE.EdgesGeometry(b);
 b.dispose();
 const ls=new THREE.LineSegments(eg,mat);
 ls.position.y=yc;ls.frustumCulled=false;
 ls.userData.ownGeo=true;ls.userData.ownMat=false;
 if(dashed)ls.computeLineDistances();
 parent.add(ls);
 return ls;
}

export function createDeployOverlay3D(ctx){
 const idleTintPorcelain=new THREE.Color('#D8D4CC');
 const idleTintBasalt=new THREE.Color('#181D27');
 const rankPorts=new Map();
 let deployShardStyleEl=null;
 let hasSyncedDeployMats=false;
 let hoveredRailRank=null;
 let activeCalloutEl=null;
 let activeLeaderPath=null;
 let activeLeaderDot=null;
 let lastCalloutHtml='';
 let cachedCalloutW=210;
 let cachedCalloutH=40;

 function ensureDeployShardStyles(){
  if(deployShardStyleEl?.isConnected)return;
  const st=document.createElement('style');
  st.id='deploy-shard-style';
  st.textContent=DEPLOY_SHARD_CSS;
  deployShardStyleEl=st;
  ctx.shadowRoot.append(st);
 }

 function removeDeployShardStyles(){
  deployShardStyleEl?.remove();
  deployShardStyleEl=null;
 }

 function clearDeployLabels(){
  const host=ctx.$('#deploy-labels'),tags=ctx.$('#deploy-label-tags'),lines=ctx.$('#deploy-label-lines');
  if(tags)tags.replaceChildren();
  if(lines)lines.replaceChildren();
  if(host)host.hidden=true;
  activeCalloutEl=null;
  activeLeaderPath=null;
  activeLeaderDot=null;
  hoveredRailRank=null;
  lastCalloutHtml='';
  cachedCalloutW=210;
  cachedCalloutH=40;
 }

 function syncDeployServerMaterials(active){
  ctx.runtime?.syncDeployStageProfile?.();
  if(!ctx.server)return;
  if(!active&&!hasSyncedDeployMats)return;
  if(active){
   hasSyncedDeployMats=true;
   // Clone-before-remap Architectural Clay (Porcelain) / Anodized Basalt (Night) ONLY in deploy mode
   applyArchitecturalClay(ctx.server,ctx.currentTheme);
  }else{
   restoreArchitecturalClay(ctx.server);
   return;
  }
  const idleTint=ctx.currentTheme==='basalt'?idleTintBasalt:idleTintPorcelain;
  for(const part of ctx.parts){
   const kind=part.userData.kind;
   if(kind==='cooling'){
    part.traverse(m=>{
     if(!m.isMesh||!m.material)return;
     ensureCloneMat(m);
     m.material.transparent=true;
     m.material.opacity=.18;
     m.material.depthWrite=false;
    });
   }else if(kind==='npu'){
    const slotActive=ctx.activeDeployPartSet.has(part);
    const focusRank=hoveredRailRank??ctx.selectedDeployRank;
    const selCol=focusRank!==null?ctx.deployColEntries.find(c=>c.active&&c.rank===focusRank):null;
    const slotSelected=Boolean(selCol&&selCol.part===part);
    part.traverse(m=>{
     if(!m.isMesh||!m.material)return;
     ensureCloneMat(m);
     if(m.material.color){
      if(!slotActive)m.material.color.lerp(idleTint,ctx.opts.embedded?.26:.42);
      else if(!ctx.opts.embedded&&focusRank!==null&&!slotSelected)m.material.color.lerp(idleTint,.16);
     }
     m.userData.deployEmissive=ctx.opts.embedded
      ?(slotSelected?0x261508:0)
      :(slotSelected?(ctx.currentTheme==='basalt'?0x1d2d44:0x1a2638):0x000000);
     if(ctx.hoveredPart!==part)m.material.emissive?.setHex(m.userData.deployEmissive);
    });
   }
  }
 }

 function syncDeploySelectionVisuals(){
  const deployMats=ctx.resources.deployMats;
  const focusRank=hoveredRailRank??ctx.selectedDeployRank;
  for(const item of ctx.deployColEntries){
   if(!item.active)continue;
   const isSel=ctx.selectedDeployRank===item.rank;
   const isFocused=focusRank===item.rank;
   if(isSel&&ctx.level===2)ctx.selection=item.part;
   if(item.selHalo)item.selHalo.visible=isFocused;
   if(item.pedestalMesh)item.pedestalMesh.material=isFocused?deployMats.pedestalSelected:deployMats.pedestal;
   if(item.tagEl){
    item.tagEl.classList.toggle('is-selected',isSel);
    item.tagEl.setAttribute('aria-pressed',String(isSel));
   }
   if(item.engravedEl){
    item.engravedEl.classList.toggle('is-selected',isFocused);
   }
  }
  syncDeployServerMaterials(ctx.isDeployOverlayActive());
  projectDeployLabels();
 }

 function buildDeployOverlay(){
  disposeGroup(ctx.overlayRoot,false,ctx.resources.proceduralTextures);
  clearDeployLabels();
  ctx.deployColEntries=[];ctx.deployArcEntries=[];ctx.deployRearExits=[];
  ctx.activeDeployPartSet=new Set();ctx.deployPickables=[];
  const plan=ctx.getActiveDeployPlan();
  if(!plan||ctx.currentModel!==plan.targetModel||!ctx.server)return;
  ensureDeployShardStyles();
  const deployMats=ctx.resources.deployMats;
  const safeNode=Math.max(0,Math.min(plan.nodeCount-1,ctx.selectedDeployNode));
  if(safeNode!==ctx.selectedDeployNode)ctx.selectedDeployNode=safeNode;
  const nodeStart=safeNode*plan.ranksPerNode;
  const nodeEnd=Math.min(plan.totalRanks,nodeStart+plan.ranksPerNode);
  const nodeLocalRanks=Math.max(0,nodeEnd-nodeStart);
  const npuParts=ctx.parts.filter(o=>o.userData.kind==='npu').map(o=>{
   const m=o.name.match(/(?:npu|card)(\d+)$/i);
   return {part:o,idx:o.userData.slot!=null&&o.parent.userData.pair?o.userData.slot:m?Number(m[1]):999};
  }).sort((a,b)=>a.idx-b.idx);
  const labelsHost=ctx.$('#deploy-label-tags')||ctx.$('#deploy-labels'),linesSvg=ctx.$('#deploy-label-lines');
  const memKind=getMemoryKindForModel(ctx.currentModel);
  const resolvedCapGiB=resolveDeviceCapacityGiB(plan);
  const railEl=document.createElement('div');
  railEl.className='deploy-rank-rail';
  railEl.dataset.testid='deploy-rank-rail';
  railEl.setAttribute('role','toolbar');
  railEl.setAttribute('aria-label','Rank 槽位选择轨');
  const railLabel=document.createElement('span');
  railLabel.className='deploy-rank-rail-label';
  railLabel.textContent=`${memKind} · ${resolvedCapGiB}G`;
  railEl.append(railLabel);
  if(labelsHost)labelsHost.append(railEl);

  activeCalloutEl=document.createElement('div');
  activeCalloutEl.className='deploy-active-callout';
  activeCalloutEl.dataset.testid='deploy-active-callout';
  activeCalloutEl.style.display='none';
  if(labelsHost)labelsHost.append(activeCalloutEl);
  if(linesSvg){
   activeLeaderPath=document.createElementNS(NS,'path');
   activeLeaderPath.setAttribute('fill','none');
   activeLeaderPath.setAttribute('stroke-width','1.25');
   activeLeaderDot=document.createElementNS(NS,'circle');
   activeLeaderDot.setAttribute('r','3');
   activeLeaderDot.style.display='none';
   linesSvg.append(activeLeaderPath,activeLeaderDot);
  }

  const innerGroup=plan.tp*plan.pcp,repStride=innerGroup*plan.pp;
  const devToLocal=new Map();
  if(Array.isArray(plan.visibleDevices)&&plan.visibleDevices.length>=nodeLocalRanks){
   for(let r=0;r<nodeLocalRanks;r++)devToLocal.set(plan.visibleDevices[r],r);
  }
  const railButtons=[];
  for(let slot=0;slot<plan.physicalSlots;slot++){
   const entryItem=npuParts[slot];
   if(!entryItem)continue;
   const part=entryItem.part,topY=computePartLocalTopY(part);
   let slotHasActive=false;
   for(let d=0;d<plan.diesPerSlot;d++){
    const physUnit=slot*plan.diesPerSlot+d;
    if(devToLocal.size>0?devToLocal.has(physUnit):physUnit<nodeLocalRanks)slotHasActive=true;
   }
   if(slotHasActive)ctx.activeDeployPartSet.add(part);
   for(let d=0;d<plan.diesPerSlot;d++){
    const physUnit=slot*plan.diesPerSlot+d;
    const mappedLocal=devToLocal.size>0?devToLocal.get(physUnit):undefined;
    const active=devToLocal.size>0?mappedLocal!==undefined:physUnit<nodeLocalRanks;
    const localR=mappedLocal??physUnit;
    const rank=nodeStart+localR;
    if(!active&&!slotHasActive)continue;
    const ihs=part.children.find(o=>o.userData.kind==='ihs');
    const anchor=resolveDeviceAnchor(ctx.currentModel,slot,d,topY,{embedded:ctx.opts.embedded,ihs:ihs?.position});
    const isPcie=anchor.isPcie;
    const [lx,ly,lz]=anchor.allocationSurface.center;
    const colW=anchor.allocationSurface.footprintW;
    const colD=anchor.allocationSurface.footprintD;
    const fullH=anchor.allocationSurface.maxSlabH;
    const colGroup=new THREE.Group();
    colGroup.visible=ctx.deploymentLayer==='memory'||ctx.deploymentLayer==='all';
    ctx.overlayRoot.add(colGroup);
    if(!active){
     addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.016,.014,colD+.016),deployMats.pedestalIdle,0,.007,0);
     addOverlayEdges(colGroup,colW,Math.max(.024,.18*fullH),colD,deployMats.outerFrame,.016+.09*fullH,false);
     ctx.deployColEntries.push({rank,active:false,part,slot,deviceIndex:d,isPcie,anchor,localAnchor:new THREE.Vector3(lx,ly,lz),colGroup,portDot:null,tagEl:null,engravedEl:null,capTopY:.08});
     continue;
    }
    const ppStage=Math.floor((rank%repStride)/innerGroup);
    const stageBar=getStageBarForPpStage(plan,ppStage);
    const st=evaluateStageOomState(plan,stageBar);
    const {C,u,budgetGiB,usedGiB,physOverflow,isOom,isWarn}=st;
    const pedPad=Math.min(.022,Math.min(colW,colD)*.08);
    const pedestalMesh=addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+pedPad,.016,colD+pedPad),deployMats.pedestal,0,.008,0);
    const portDot=new THREE.Mesh(ctx.resources.deployPortGeo,(plan.tp>1||plan.pcp>1)?deployMats.tpPort:deployMats.uCollar);
    portDot.scale.setScalar(.72);
    portDot.position.set(...anchor.communicationPort);
    portDot.userData.ownGeo=false;portDot.userData.ownMat=false;
    portDot.visible=!ctx.opts.embedded;
    colGroup.add(portDot);
    const yBase=.020;
    let curGiB=0;
    for(const [gib,mat] of deploymentBands(st,deployMats,ctx.opts.embedded)){
     const lo=Math.min(curGiB,C),hi=Math.min(curGiB+gib,C);
     curGiB+=gib;
     if(hi-lo>.004*C){
      const h=((hi-lo)/C)*fullH,visH=Math.max(.004,h-Math.min(.0025,h*.08));
      const bevelR=Math.min(.007,visH*.28,colW*.06,colD*.06);
      const body=bevelR>.0018
       ?new RoundedBoxGeometry(colW,visH,colD,1,bevelR)
       :new THREE.BoxGeometry(colW,visH,colD);
      const block=addOverlayMesh(colGroup,body,mat,0,yBase+(lo/C)*fullH+h*.5,0);
      if(ctx.opts.embedded)block.castShadow=true;
     }
    }
    if(!ctx.opts.embedded)addOverlayEdges(colGroup,colW+.006,fullH,colD+.006,deployMats.outerFrame,yBase+fullH*.5,false);
    const selHalo=addOverlayEdges(colGroup,colW+.028,fullH+.026,colD+.028,deployMats.selectedFrame,yBase+fullH*.5,false);
    selHalo.visible=ctx.selectedDeployRank===rank;
    if(ctx.selectedDeployRank===rank)pedestalMesh.material=deployMats.pedestalSelected;
    colGroup.traverse(m=>{if(m.isMesh){m.userData.deployRank=rank;ctx.deployPickables.push(m);}});
    // Etched true-proportion reserve (1-u) collar at exact geometric B/H
    if(!ctx.opts.embedded)addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.012,.0055,colD+.012),deployMats.uCollar,0,yBase+u*fullH,0);
    const remH=Math.max(.006,(1-u)*fullH);
    if(!ctx.opts.embedded||isOom)addOverlayEdges(colGroup,colW+.010,remH,colD+.010,isOom?deployMats.oomFrame:deployMats.uFrame,yBase+u*fullH+remH*.5,!isOom);
    let capTopY=yBase+fullH+.014;
    if(physOverflow){
     const oomRatio=(usedGiB-C)/C;
     const oomH=Math.min(.42*fullH,Math.max(.024,oomRatio*fullH));
     addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.014,oomH,colD+.014),deployMats.oom,0,yBase+fullH+.006+oomH*.5,0);
     capTopY=yBase+fullH+.014+oomH;
    }else if(isOom){
     const overLo=budgetGiB,overHi=Math.min(C,Math.max(usedGiB,budgetGiB+.045*C));
     const overH=Math.max(.012,((overHi-overLo)/C)*fullH);
     addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.010,overH,colD+.010),deployMats.oom,0,yBase+(overLo/C)*fullH+overH*.5,0);
    }
    // Bottom Keyboard Rank Rail chip (preserves deploy-stage-tag-${rank}, aria-label, aria-pressed, Enter/Space)
    const tag=document.createElement('div');
    tag.className='deploy-rank-tag'+(isOom?' is-oom':isWarn?' is-warn':'')+(ctx.selectedDeployRank===rank?' is-selected':'');
    tag.dataset.rank=String(rank);
    tag.dataset.testid=`deploy-stage-tag-${rank}`;
    tag.setAttribute('role','button');
    tag.setAttribute('aria-label',`R${rank} · 卡 ${slot}${plan.diesPerSlot>1?' / '+(isPcie?'Chip':'Die')+' '+d:''}`);
    const preKvRt=Math.max(0,st.rtGiB-st.postKvGiB);
    tag.title=`Rank ${rank} · 卡 ${slot}${plan.diesPerSlot>1?' / '+(isPcie?'Chip':'Die')+' '+d:''} · ${C} GiB ${memKind}\n权重 ${st.wGiB.toFixed(2)} · 运行时 ${preKvRt.toFixed(2)} · KV ${st.kvGiB.toFixed(2)} · 预留 ${(C-budgetGiB).toFixed(2)} GiB`;
    if(isOom)tag.title+='\n超出预算，柱高仅作示意';
    else if(isWarn)tag.title+='\n容量告警，检查显存预算与请求长度';
    tag.setAttribute('aria-description',tag.title);
    tag.tabIndex=0;
    tag.setAttribute('aria-pressed',String(ctx.selectedDeployRank===rank));
    const ppTag=plan.pp>1?`·P${ppStage}`:'';
    const tagCompact=`R${rank}${ppTag}${isOom?'!':''}`;
    tag.textContent=tagCompact;
    tag.onclick=ev=>{ev.stopPropagation();ctx.selectDeployRank(ctx.selectedDeployRank===rank?null:rank);};
    tag.onmouseenter=()=>{hoveredRailRank=rank;syncDeploySelectionVisuals();ctx.runtime.invalidate();};
    tag.onmouseleave=()=>{if(hoveredRailRank===rank){hoveredRailRank=null;syncDeploySelectionVisuals();ctx.runtime.invalidate();}};
    tag.onfocus=()=>{hoveredRailRank=rank;syncDeploySelectionVisuals();ctx.runtime.invalidate();};
    tag.onblur=()=>{if(hoveredRailRank===rank){hoveredRailRank=null;syncDeploySelectionVisuals();ctx.runtime.invalidate();}};
    tag.onkeydown=ev=>{
     if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();ctx.selectDeployRank(ctx.selectedDeployRank===rank?null:rank);}
     else if(ev.key==='ArrowRight'||ev.key==='ArrowLeft'){
      ev.preventDefault();
      const idx=railButtons.indexOf(tag);
      if(idx!==-1&&railButtons.length>1){
       const nextIdx=(idx+(ev.key==='ArrowRight'?1:-1)+railButtons.length)%railButtons.length;
       railButtons[nextIdx]?.focus();
      }
     }
    };
    railButtons.push({rank,el:tag});

    // Optional engraved plate badge shown ONLY when zoomed in (projected plate width >= 38 CSS px)
    const engravedEl=document.createElement('div');
    engravedEl.className='deploy-engraved-badge'+(ctx.selectedDeployRank===rank?' is-selected':'');
    engravedEl.textContent=`R${rank}`;
    engravedEl.style.display='none';
    if(labelsHost)labelsHost.append(engravedEl);

    const calloutHead=`R${rank}${plan.diesPerSlot>1?` · ${isPcie?'Chip':'Die'} ${d}`:''}${plan.pp>1?` · PP${ppStage}`:''} · ${C} GiB ${memKind}`;
    const calloutSub=`权重 ${st.wGiB.toFixed(1)}G · 运行 ${preKvRt.toFixed(1)}G · KV ${st.kvGiB.toFixed(1)}G${isOom?' · OOM':''}`;
    ctx.deployColEntries.push({
     rank,active:true,part,slot,deviceIndex:d,isPcie,anchor,colW,colD,isOom,
     localAnchor:new THREE.Vector3(lx,ly,lz),
     colGroup,pedestalMesh,selHalo,portDot,tagEl:tag,engravedEl,
     calloutHead,calloutSub,capTopY
    });
   }
  }
  railButtons.sort((a,b)=>a.rank-b.rank);
  const orderedButtons=railButtons.map(b=>b.el);
  railButtons.length=0;
  for(const btn of orderedButtons){
   railButtons.push(btn);
   railEl.append(btn);
  }
  if(!orderedButtons.length)railEl.style.display='none';
  const dummyCurve=new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0),new THREE.Vector3(0,.2,0),new THREE.Vector3(.2,0,0)]);
  const addArc=(fromRank,toRank,kind)=>{
   const radius=ctx.opts.embedded?.010:kind==='tp'?.014:(kind==='pcp'?.013:(kind==='dp'?.010:.012));
   const mat=kind==='tp'?deployMats.tpArc:(kind==='pcp'?deployMats.cpArc:(kind==='pp'?deployMats.ppArc:(kind==='ep'?deployMats.epArc:deployMats.dpArc)));
   const geo=new THREE.TubeGeometry(dummyCurve,TUBE_SEGS,radius,TUBE_RADIAL,false);
   const mesh=new THREE.Mesh(geo,mat);
   mesh.frustumCulled=false;mesh.castShadow=false;mesh.receiveShadow=false;
   mesh.userData.ownGeo=true;mesh.userData.ownMat=false;
   ctx.overlayRoot.add(mesh);
   ctx.deployArcEntries.push({fromRank,toRank,kind,radius,mesh});
  };
  for(const arc of computeDeployArcsForNode(plan,nodeStart,nodeEnd)){
   addArc(arc.fromRank,arc.toRank,arc.kind);
  }
  ctx.opts.onGroups?.([...new Set(ctx.deployArcEntries.map(arc=>arc.kind))]);
  const rearExits=ctx.opts.embedded?[]:ctx.computeRearCrossNodeExits(plan,safeNode,ctx.deploySession);
  if(rearExits.length){
   const netPart=ctx.parts.find(o=>o.userData.kind==='network'||o.userData.schematicExit||
    (o.userData.kind==='bus'&&o.userData.ports?.length))||ctx.server;
   const nCount=rearExits.length;
   rearExits.forEach((ex,idx)=>{
    const mat=ex.kind==='oom'?deployMats.oom:(ex.kind==='pp'?deployMats.ppArc:(ex.kind==='ep'||ex.kind==='pd'?deployMats.epArc:(ex.kind==='dp'?deployMats.dpArc:(ex.kind==='pcp'?deployMats.cpArc:deployMats.tpArc))));
    const exitGroup=new THREE.Group();
    const stubGeo=new THREE.CylinderGeometry(.024,.024,.88,8);
    stubGeo.rotateX(Math.PI/2);
    addOverlayMesh(exitGroup,stubGeo,mat,0,0,-.46);
    const coneGeo=new THREE.ConeGeometry(.062,.19,10);
    coneGeo.rotateX(ex.dir==='in'?Math.PI/2:-Math.PI/2);
    addOverlayMesh(exitGroup,coneGeo,mat,0,0,ex.dir==='in'?-.06:-.94);
    const dot=new THREE.Mesh(ctx.resources.deployPortGeo,mat);
    dot.userData.ownGeo=false;dot.userData.ownMat=false;
    exitGroup.add(dot);
    ctx.overlayRoot.add(exitGroup);
    let tagEl=null,tickEl=null;
    if(labelsHost){
     tagEl=document.createElement('div');
     tagEl.className=`deploy-roce-tag is-${ex.kind}`;
     tagEl.dataset.testid=`deploy-roce-exit-${idx}`;
     tagEl.textContent=netPart.name==='Blade-tray'?ex.label.replace('RoCE','Phoenix ·'):ex.label;
     labelsHost.append(tagEl);
     if(linesSvg){
      tickEl=document.createElementNS(NS,'path');
      tickEl.setAttribute('fill','none');
      const exitStroke=ex.kind==='oom'?'#C92A2A':(ex.kind==='pp'?'#C07A10':(ex.kind==='ep'||ex.kind==='pd'?'#8F3AB8':(ex.kind==='dp'?'#0B877D':(ex.kind==='pcp'?'#0D7A8C':'#3658D8'))));
      tickEl.setAttribute('stroke',exitStroke);
      tickEl.setAttribute('stroke-width','1.2');
      tickEl.setAttribute('stroke-dasharray','3 2');
      linesSvg.append(tickEl);
     }
    }
    const pins=netPart.userData.ports;
    const pin=pins?pins[Math.round((pins.length-1)*(idx+1)/(nCount+1))]:netPart.userData.schematicExit;
    if(!pin)return;
    const local=new THREE.Vector3(...pin);
    if(pin[2]>0)exitGroup.rotation.y=Math.PI;
    if(!pins)local.x+=(idx-(nCount-1)*.5)*.56;
    ctx.deployRearExits.push({ex,netPart,local,exitGroup,tagEl,tickEl,anchorWorld:new THREE.Vector3()});
   });
  }
 }

 function updateDeployOverlayPositions(){
  const active=ctx.isDeployOverlayActive();
  ctx.overlayRoot.visible=active;
  syncDeployServerMaterials(active);
  if(!active){
   const host=ctx.$('#deploy-labels');
   if(host)host.hidden=true;
   return;
  }
  ctx.$('#deploy-labels').hidden=false;
  ctx.server.updateMatrixWorld(true);
  rankPorts.clear();
  for(const item of ctx.deployColEntries){
   const portWorld=item.localAnchor.clone().applyMatrix4(item.part.matrixWorld);
   item.colGroup.position.copy(portWorld);
   if(item.active&&item.portDot){
    item.colGroup.updateMatrixWorld(true);
    const pPos=new THREE.Vector3().setFromMatrixPosition(item.portDot.matrixWorld);
    rankPorts.set(item.rank,{pos:pPos,slot:item.slot,isPcie:item.isPcie});
   }
  }
  for(const arc of ctx.deployArcEntries){
   const a=rankPorts.get(arc.fromRank),b=rankPorts.get(arc.toRank);
   if(!a||!b||ctx.deploymentLayer==='memory'||ctx.deploymentLayer==='placement'){arc.mesh.visible=false;continue;}
   arc.mesh.visible=true;
   const pA=a.pos,pB=b.pos,hd=Math.hypot(pB.x-pA.x,pB.z-pA.z);
   const midX=(pA.x+pB.x)*.5,midZ=(pA.z+pB.z)*.5;
   const lift=(arc.kind==='tp'?.13:(arc.kind==='pcp'?.19:.24))+hd*.065;
   const bowZ=!a.isPcie&&Math.abs(pA.z-pB.z)<.3?(a.slot<4?.14:.16):0;
   const bowX=a.isPcie&&Math.abs(pA.x-pB.x)<.2?(pA.x<0?-.14:.14):0;
   const cMid=new THREE.Vector3(midX+bowX,Math.max(pA.y,pB.y)+lift,midZ+bowZ);
   const curve=new THREE.CatmullRomCurve3([pA,cMid,pB]);
   updateTubeGeoInPlace(arc.mesh.geometry,curve,arc.radius);
  }
  for(const rx of ctx.deployRearExits){
   rx.exitGroup.position.copy(rx.local).applyMatrix4(rx.netPart.matrixWorld);
   rx.anchorWorld.set(0,.20,-.92).applyQuaternion(rx.exitGroup.quaternion).add(rx.exitGroup.position);
  }
  projectDeployLabels();
 }

 function measureProjectedPlateWidth(item,w,h){
  const cam=ctx.runtime.camera;
  const center=item.colGroup.position.clone();
  center.y+=item.capTopY;
  const right=new THREE.Vector3(1,0,0).applyQuaternion(cam.quaternion).multiplyScalar((item.colW||.32)*.5);
  const pL=center.clone().sub(right).project(cam);
  const pR=center.clone().add(right).project(cam);
  return Math.hypot((pR.x-pL.x)*.5*w,(pR.y-pL.y)*.5*h);
 }

 function projectDeployLabels(){
  if(!ctx.isDeployOverlayActive()||(!ctx.deployColEntries.length&&!ctx.deployRearExits.length))return;
  const rect=ctx.$('#stage').getBoundingClientRect();
  const w=rect.width||1,h=rect.height||1;
  const linesSvg=ctx.$('#deploy-label-lines');
  if(linesSvg)linesSvg.setAttribute('viewBox',`0 0 ${w} ${h}`);
  const cam=ctx.runtime.camera;
  const isBasalt=ctx.currentTheme==='basalt';
  const railEl=ctx.$('.deploy-rank-rail');
  const railTop=railEl&&railEl.style.display!=='none'?(railEl.getBoundingClientRect().top-rect.top):h;
  const maxContentY=Math.max(80,railTop-14);

  const bannerEl=ctx.$('#deploy-banner');
  let bLeft=-1,bRight=-1,bSafeBase=16;
  if(bannerEl&&!bannerEl.hidden){
   const br=bannerEl.getBoundingClientRect();
   const relBottom=br.bottom-rect.top,relTop=br.top-rect.top;
   if(relBottom>4&&relTop<h*.45){
    bLeft=br.left-rect.left;
    bRight=br.right-rect.left;
    bSafeBase=Math.min(h*.44,relBottom+12);
   }
  }
  const minTopFor=(x,hw,tagH)=>((bRight>bLeft&&x+hw+4>bLeft&&x-hw-4<bRight)?bSafeBase:16)+tagH;

  // Read any uncached RoCE tag widths BEFORE mutating DOM styles in this frame (eliminating forced reflows).
  for(const rx of ctx.deployRearExits){
   if(rx.tagEl&&rx.cachedHalfW===undefined){
    const measured=rx.tagEl.offsetWidth;
    if(measured>0)rx.cachedHalfW=Math.max(54,measured*.5);
   }
  }

  // Adaptive projected-width engraved badges (shown ONLY on close-up when plate >= 38 CSS px)
  for(const item of ctx.deployColEntries){
   if(!item.active||!item.engravedEl)continue;
   const world=item.colGroup.position.clone();
   const plain=ctx.opts.embedded&&ctx.deploymentLayer!=='memory';
   world.y+=plain?.02:item.capTopY;
   const ndc=world.clone().project(cam);
   const platePx=measureProjectedPlateWidth(item,w,h);
   const showEngraved=!ctx.opts.embedded&&platePx>=38&&ndc.z>=-1&&ndc.z<=1&&Math.abs(ndc.x)<=1&&Math.abs(ndc.y)<=1;
   if(!showEngraved){
    item.engravedEl.style.display='none';
    continue;
   }
   const ax=(ndc.x*.5+.5)*w,ay=(-ndc.y*.5+.5)*h;
   item.engravedEl.style.display='';
   item.engravedEl.style.left=`${ax.toFixed(1)}px`;
   item.engravedEl.style.top=`${ay.toFixed(1)}px`;
  }

  // At most ONE unboxed Monograph hairline callout leader for the currently hovered or selected rank
  const focusRank=hoveredRailRank??ctx.selectedDeployRank;
  const focusItem=focusRank!==null?ctx.deployColEntries.find(c=>c.active&&c.rank===focusRank):null;
  if(activeCalloutEl&&activeLeaderPath&&activeLeaderDot){
   if(!focusItem||ctx.opts.embedded){
    activeCalloutEl.style.display='none';
    activeLeaderPath.setAttribute('d','');
    activeLeaderDot.style.display='none';
   }else{
    const world=focusItem.colGroup.position.clone();
    world.y+=focusItem.capTopY;
    const ndc=world.project(cam);
    if(ndc.z>1||ndc.z<-1){
     activeCalloutEl.style.display='none';
     activeLeaderPath.setAttribute('d','');
     activeLeaderDot.style.display='none';
    }else{
     const ax=(ndc.x*.5+.5)*w,ay=(-ndc.y*.5+.5)*h;
     const nextHtml=`<b>${focusItem.calloutHead}</b><span>${focusItem.calloutSub}</span>`;
     const htmlChanged=nextHtml!==lastCalloutHtml;
     if(htmlChanged){
      activeCalloutEl.innerHTML=nextHtml;
      lastCalloutHtml=nextHtml;
     }
     activeCalloutEl.classList.toggle('is-oom',Boolean(focusItem.isOom));
     const wasHidden=activeCalloutEl.style.display==='none';
     if(wasHidden)activeCalloutEl.style.display='';
     if(htmlChanged||wasHidden){
      cachedCalloutW=activeCalloutEl.offsetWidth||210;
      cachedCalloutH=activeCalloutEl.offsetHeight||40;
     }
     const cw=cachedCalloutW;
     const ch=cachedCalloutH;
     const placeLeft=ax>w*.56&&(ax-cw-44)>14;
     activeCalloutEl.classList.toggle('is-left',placeLeft);
     const elbowX=placeLeft?Math.max(cw+16,ax-42):Math.min(w-cw-16,ax+42);
     const rawTy=ay-34;
     const ty=THREE.MathUtils.clamp(rawTy,minTopFor(placeLeft?elbowX-cw*.5:elbowX+cw*.5,cw*.5,ch*.5),maxContentY-ch*.5);
     activeCalloutEl.style.left=`${elbowX.toFixed(1)}px`;
     activeCalloutEl.style.top=`${ty.toFixed(1)}px`;
     const stroke=focusItem.isOom?(isBasalt?'#FF5C5C':'#C92A2A'):(isBasalt?'#E6E8EC':'#111315');
     activeLeaderPath.setAttribute('stroke',stroke);
     const midX=placeLeft?elbowX+14:elbowX-14;
     activeLeaderPath.setAttribute('d',`M${ax.toFixed(1)},${ay.toFixed(1)} L${midX.toFixed(1)},${ty.toFixed(1)} L${elbowX.toFixed(1)},${ty.toFixed(1)}`);
     activeLeaderDot.setAttribute('cx',ax.toFixed(1));
     activeLeaderDot.setAttribute('cy',ay.toFixed(1));
     activeLeaderDot.setAttribute('fill',stroke);
     activeLeaderDot.style.display='';
    }
   }
  }

  // Restrained rear/cross-node RoCE exit tags (positioned cleanly without crowding board)
  const vis=[];
  for(const rx of ctx.deployRearExits){
   if(!rx.tagEl)continue;
   if(ctx.opts.embedded){
    rx.tagEl.style.display='none';
    if(rx.tickEl)rx.tickEl.setAttribute('d','');
    continue;
   }
   const ndc=rx.anchorWorld.clone().project(cam);
   if(ndc.z>1){
    rx.tagEl.style.display='none';
    if(rx.tickEl)rx.tickEl.setAttribute('d','');
    continue;
   }
   rx.tagEl.style.display='';
   const ax=(ndc.x*.5+.5)*w,ay=(-ndc.y*.5+.5)*h;
   if(rx.cachedHalfW===undefined){
    const measured=rx.tagEl.offsetWidth;
    if(measured>0)rx.cachedHalfW=Math.max(54,measured*.5);
   }
   const halfW=rx.cachedHalfW??65;
   const sideShift=ax<w*.5?-Math.min(72,halfW*.55):Math.min(72,halfW*.55);
   vis.push({item:{rank:0,tagEl:rx.tagEl,tickEl:rx.tickEl},ax,ay,tx:ax+sideShift,ty:Math.min(maxContentY-4,ay-14),halfW});
  }
  const tagH=28;
  for(const v of vis){
   const mTop=minTopFor(v.tx,v.halfW,tagH);
   if(v.ty<mTop)v.ty=mTop;
  }
  for(let pass=0;pass<10;pass++){
   for(let i=0;i<vis.length;i++){
    for(let j=i+1;j<vis.length;j++){
     const a=vis[i],b=vis[j];
     const minX=a.halfW+b.halfW+6,dx=b.tx-a.tx,dy=b.ty-a.ty;
     if(Math.abs(dx)<minX&&Math.abs(dy)<tagH){
      const pushY=(tagH-Math.abs(dy))*.55+2;
      if(a.ty<=b.ty){a.ty-=pushY*.45;b.ty+=pushY*.55;}
      else{b.ty-=pushY*.45;a.ty+=pushY*.55;}
     }
    }
   }
  }
  for(const v of vis){
   const cx=THREE.MathUtils.clamp(v.tx,v.halfW+10,Math.max(v.halfW+10,w-v.halfW-10));
   const cy=THREE.MathUtils.clamp(v.ty,minTopFor(cx,v.halfW,tagH),maxContentY);
   v.item.tagEl.style.left=`${cx.toFixed(1)}px`;
   v.item.tagEl.style.top=`${cy.toFixed(1)}px`;
   if(v.item.tickEl){
    if(Math.hypot(cx-v.ax,cy-v.ay)>8){
     v.item.tickEl.setAttribute('d',`M${v.ax.toFixed(1)},${v.ay.toFixed(1)} L${cx.toFixed(1)},${(cy-10).toFixed(1)}`);
    }else v.item.tickEl.setAttribute('d','');
   }
  }
 }

 return {
  ensureDeployShardStyles,
  removeDeployShardStyles,
  clearDeployLabels,
  syncDeployServerMaterials,
  syncDeploySelectionVisuals,
  buildDeployOverlay,
  updateDeployOverlayPositions,
  projectDeployLabels,
  resetSyncedMaterials(){hasSyncedDeployMats=false;}
 };
}
