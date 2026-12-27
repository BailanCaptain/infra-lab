import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {deploymentBands,evaluateStageOomState,getStageBarForPpStage} from './deploy-cluster.js';
import {computeDeployArcsForNode} from './deploy-protocol.js';
import {NS} from './hardware-specs.js';
import {TUBE_RADIAL,TUBE_SEGS,disposeGroup,updateTubeGeoInPlace} from './level-builders.js';

const DEPLOY_SHARD_CSS=`
.deploy-rank-tag{pointer-events:auto;cursor:pointer}
.deploy-rank-tag:hover{border-color:var(--ink-primary,#111315);transform:translate(-50%,-105%)}
.deploy-rank-tag.is-selected{background:var(--tab-active-bg,#141619)!important;border-color:var(--tab-active-border,#141619)!important;color:var(--tab-active-ink,#FCFBF9)!important;z-index:4;box-shadow:0 4px 12px rgba(17,19,21,.22)}
.deploy-roce-tag{position:absolute;padding:2px 7px;border-radius:4px;background:rgba(252,251,249,.95);border:1px dashed rgba(17,19,21,.28);color:#111315;font:600 10.5px/1.35 var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums;white-space:nowrap;transform:translate(-50%,-100%);box-shadow:0 2px 8px rgba(17,19,21,.08);pointer-events:none}
.deploy-roce-tag.is-tp{border-color:var(--ch-tp,#3658D8);color:#243FA6;background:#EBEEF9}
.deploy-roce-tag.is-pp{border-color:var(--ch-pp,#C07A10);color:#8E5808;background:#FDF4E3}
.deploy-roce-tag.is-dp{border-color:var(--ch-dp,#0B877D);color:#07635B;background:#E6F5F3}
.deploy-roce-tag.is-ep,.deploy-roce-tag.is-pd{border-color:var(--ch-ep,#8F3AB8);color:#6A278C;background:#F5ECFA}
.deploy-roce-tag.is-pcp{border-color:var(--ch-cp,#0D7A8C);color:#085966;background:#E4F4F7}
.deploy-roce-tag.is-oom{border-color:#C92A2A;color:#991B1B;background:#FCECEC;border-style:solid}
.deploy-macro-tag{position:absolute;display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:6px;background:rgba(252,251,249,.96);border:1px solid rgba(17,19,21,.18);color:#111315;font:500 11px/1.35 var(--journey-font-sans);white-space:nowrap;transform:translate(-50%,-100%);box-shadow:0 4px 14px rgba(17,19,21,.09);pointer-events:auto;cursor:pointer;transition:border-color .14s,transform .14s,box-shadow .14s}
.deploy-macro-tag:hover,.deploy-macro-tag.is-hover{border-color:var(--ink-primary,#111315);transform:translate(-50%,-106%);box-shadow:0 6px 18px rgba(17,19,21,.16);z-index:5}
.deploy-macro-tag b{font-weight:700;color:#111315}
.deploy-macro-tag span{color:#4E555E}
.deploy-macro-tag small{font-family:var(--mono,"JetBrains Mono",monospace);font-size:10.5px;color:#0B877D;font-weight:600;font-variant-numeric:tabular-nums}
.deploy-macro-tag.is-oom{border-color:#C92A2A;background:#FCECEC}
.deploy-macro-tag.is-oom small{color:#C92A2A}
.deploy-macro-tag.is-warn{border-color:#C07A10;background:#FDF4E3}
.deploy-macro-tag.is-pool-card{flex-direction:column;align-items:flex-start;gap:2px;max-width:min(215px,44vw);white-space:normal;padding:5px 9px}
.macro-pool-line{display:inline-flex;align-items:center;gap:5px}
.deploy-macro-tag.is-pool-prefill{border-left:3px solid #0B877D}
.deploy-macro-tag.is-pool-decode{border-left:3px solid #3658D8}
.macro-dot{display:inline-block;width:6px;height:6px;border-radius:50%;flex:none}
.macro-dot.is-ok{background:#0B877D}
.macro-dot.is-warn{background:#C07A10}
.macro-dot.is-oom{background:#C92A2A}
.deploy-macro-badge{position:absolute;display:flex;flex-direction:column;gap:1px;padding:4px 8px;border-radius:6px;background:rgba(252,251,249,.95);border:1px solid rgba(17,19,21,.16);color:#111315;font:500 10.5px/1.35 var(--journey-font-sans);white-space:nowrap;transform:translate(-50%,-100%);box-shadow:0 3px 10px rgba(17,19,21,.08);pointer-events:none}
.deploy-macro-badge b{font-weight:700;font-size:11px;color:#111315}
.deploy-macro-badge span{color:#4E555E;font-family:var(--mono,"JetBrains Mono",monospace);font-size:10px;font-variant-numeric:tabular-nums}
.deploy-macro-badge.is-oom{border-color:#C92A2A;background:#FCECEC}
.deploy-macro-corridor{position:absolute;display:flex;flex-direction:column;align-items:center;text-align:center;gap:2px;max-width:min(286px,82vw);padding:5px 11px;border-radius:8px;background:#F5ECFA;border:1.5px solid var(--ch-comm,#8F3AB8);color:#6A278C;font:500 11px/1.35 var(--journey-font-sans);white-space:normal;transform:translate(-50%,-100%);box-shadow:0 6px 18px rgba(143,58,184,.14);pointer-events:none}
.deploy-macro-corridor b{font-weight:700;font-size:11.5px}
.deploy-macro-corridor small{font-family:var(--mono,"JetBrains Mono",monospace);font-size:10.5px;color:#111315}
.deploy-macro-corridor.is-blocked{background:#FCECEC;border-color:#C92A2A;color:#991B1B;box-shadow:0 6px 18px rgba(201,42,42,.18)}
.deploy-crumb-btn{padding:2px 8px;border-radius:4px;font:600 11px/1.4 var(--journey-font-sans);background:var(--bg-recess,#EFECE6);color:var(--ink-secondary,#4E555E);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));cursor:pointer;white-space:nowrap;transition:border-color .14s,background .14s,color .14s}
.deploy-crumb-btn:hover:not(.is-active){border-color:var(--ink-primary,#111315);color:var(--ink-primary,#111315);background:var(--bg-elevated,#FFFFFF)}
.deploy-crumb-btn.is-active{background:var(--tab-active-bg,#111315);color:var(--tab-active-ink,#FCFBF9);border-color:var(--tab-active-border,#111315)}
.deploy-node-switcher{display:inline-flex;align-items:center;gap:4px;flex:none}
.deploy-node-pill{padding:2px 7px;border-radius:4px;font:600 11px/1.4 var(--mono,"JetBrains Mono",monospace);background:#EFECE6;color:#4E555E;border:1px solid rgba(17,19,21,.16);cursor:pointer;white-space:nowrap}
.deploy-node-pill:hover{border-color:#111315;color:#111315}
.deploy-node-pill.is-active{background:#111315;color:#FCFBF9;border-color:#111315}
.deploy-node-select{padding:2px 6px;border-radius:4px;font:600 11px/1.4 var(--mono,"JetBrains Mono",monospace);background:#EFECE6;color:#111315;border:1px solid rgba(17,19,21,.18)}
#deploy-panel-summary{order:-1;margin:0 0 10px;padding:10px 11px;border-radius:8px;background:var(--bg-canvas,#F7F6F2);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));color:var(--ink-primary,#111315)}
#deploy-panel-summary[hidden]{display:none!important}
.deploy-panel-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.deploy-panel-head b{font:600 12.5px/1.35 var(--journey-font-sans);color:var(--ink-primary,#111315)}
.deploy-panel-badge{display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;font-family:var(--mono,"JetBrains Mono",monospace);font-size:10.5px;font-weight:600;background:#E6F5F3;color:#0B877D;border:1px solid rgba(11,135,125,.32);white-space:nowrap}
.deploy-panel-badge.is-warn{background:#FDF4E3;color:#C07A10;border-color:rgba(192,122,16,.38)}
.deploy-panel-badge.is-oom{background:#FCECEC;color:#C92A2A;border-color:rgba(201,42,42,.42)}
.deploy-panel-alerts{display:flex;flex-direction:column;gap:4px;margin-bottom:8px}
.deploy-panel-alert{padding:5px 8px;border-radius:4px;font-size:11px;line-height:1.45;background:#FDF4E3;color:#8A5608;border:1px solid rgba(192,122,16,.35)}
.deploy-panel-alert.is-oom{background:#FCECEC;color:#991B1B;border-color:rgba(201,42,42,.4)}
.deploy-panel-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
.deploy-panel-stat{padding:6px 8px;border-radius:4px;background:var(--bg-sheet,#FCFBF9);border:1px solid var(--hairline,rgba(17,19,21,.09));min-width:0}
.deploy-panel-stat.is-full{grid-column:1/-1}
.deploy-panel-stat small{display:block;font-size:10px;color:var(--ink-tertiary,#848C96);margin-bottom:2px}
.deploy-panel-stat strong{display:block;font:600 12px/1.35 var(--mono,"JetBrains Mono",monospace);color:var(--ink-primary,#111315);font-variant-numeric:tabular-nums;word-break:break-word}
.deploy-panel-ranks{margin-top:8px;padding-top:8px;border-top:1px solid var(--hairline,rgba(17,19,21,.09))}
.deploy-rank-bar{display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:5px}
.deploy-rank-bar-label{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:10.5px;color:var(--ink-tertiary,#848C96);font-weight:600}
.deploy-rank-pill{padding:2px 6px;border-radius:4px;font:600 10.5px/1.4 var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums;background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16));cursor:pointer}
.deploy-rank-pill:hover{border-color:var(--ink-primary,#111315);color:var(--ink-primary,#111315);background:var(--bg-elevated,#FFF)}
.deploy-rank-pill.is-active{background:var(--tab-active-bg,#141619);color:var(--tab-active-ink,#FCFBF9);border-color:var(--tab-active-border,#141619);box-shadow:var(--tab-active-shadow,none)}
.deploy-legend{display:flex;flex-wrap:wrap;align-items:center;gap:5px 10px;margin-top:8px;padding-top:8px;border-top:1px solid var(--hairline,rgba(17,19,21,.09));font-size:10.5px;color:var(--ink-secondary,#4E555E)}
.deploy-swatch{display:inline-flex;align-items:center;gap:4px}
.deploy-swatch i{display:inline-block;width:8px;height:8px;border-radius:2px;flex:none}
.deploy-swatch i.is-u{background:transparent;border:1.5px dashed var(--ink-tertiary,#848C96)}
.deploy-swatch i.is-arc{height:2px;width:12px;border-radius:1px}
#deploy-shard-card{order:-2;margin:0 0 10px;padding:10px 11px;border-radius:8px;background:var(--bg-elevated,#FFF);border:1px solid var(--hairline-strong,rgba(17,19,21,.18));border-left:3px solid var(--ink-primary,#111315);color:var(--ink-primary,#111315)}
#deploy-shard-card[hidden]{display:none!important}
.deploy-shard-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.deploy-shard-head b{font:600 12.5px/1.35 var(--journey-font-sans);color:var(--ink-primary,#111315)}
.deploy-shard-close{padding:2px 7px;border-radius:4px;font-size:10.5px;font-weight:600;background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16))}
.deploy-shard-close:hover{border-color:var(--ink-primary,#111315);background:var(--bg-elevated,#FFF)}
.deploy-shard-badges{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px}
.deploy-shard-badge{display:inline-block;padding:1.5px 6px;border-radius:4px;font:600 10.5px/1.35 var(--mono,"JetBrains Mono",monospace);background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16))}
.deploy-shard-badge.is-slot{background:#E6F5F3;color:#0B877D;border-color:rgba(11,135,125,.32);font-family:var(--journey-font-sans)}
.deploy-shard-badge.is-warn{background:#FDF4E3;color:#C07A10;border-color:rgba(192,122,16,.38);font-family:var(--journey-font-sans)}
.deploy-anatomy-box{margin:0 0 8px;padding:7px 9px;border-radius:6px;background:var(--bg-sheet,#FCFBF9);border:1px solid var(--hairline,rgba(17,19,21,.09))}
.deploy-anatomy-head{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;font-size:10.5px;color:var(--ink-secondary,#4E555E)}
.deploy-anatomy-head b{color:var(--ink-primary,#111315);font-size:11px}
.deploy-anatomy-bar{display:flex;height:8px;border-radius:2px;overflow:hidden;background:var(--bg-recess,#EFECE6);gap:1px}
.deploy-anatomy-seg{height:100%;min-width:2px}
.deploy-anatomy-legend{display:flex;flex-wrap:wrap;gap:4px 9px;margin-top:6px;font-size:10px;color:var(--ink-secondary,#4E555E);font-family:var(--mono,"JetBrains Mono",monospace);font-variant-numeric:tabular-nums}
.deploy-anatomy-item{display:inline-flex;align-items:center;gap:4px}
.deploy-anatomy-item i{display:inline-block;width:7px;height:7px;border-radius:1.5px;flex:none}
.deploy-shard-rows{display:grid;gap:5px}
.deploy-shard-row{padding:6px 8px;border-radius:4px;background:var(--bg-sheet,#FCFBF9);border:1px solid var(--hairline,rgba(17,19,21,.09));border-left:2.5px solid #C07A10}
.deploy-shard-row.is-kv{border-left-color:#3658D8}
.deploy-shard-row.is-moe{border-left-color:#0B877D}
.deploy-shard-row.is-comm{border-left-color:#8F3AB8}
.deploy-shard-row small{display:block;font-size:11px;font-weight:600;color:var(--ink-tertiary,#848C96);margin-bottom:2px}
.deploy-shard-row span{display:block;font-size:12px;line-height:1.48;color:var(--ink-primary,#111315)}
.deploy-shard-foot{margin-top:8px;padding-top:7px;border-top:1px solid var(--hairline,rgba(17,19,21,.09));display:flex;flex-direction:column;gap:6px}
.deploy-shard-foot small{font-size:10.5px;line-height:1.45;color:var(--ink-tertiary,#848C96)}
.deploy-shard-teardown{align-self:flex-start;padding:4px 9px;border-radius:4px;font-size:11px;font-weight:600;background:var(--bg-recess,#EFECE6);color:var(--ink-primary,#111315);border:1px solid var(--hairline-strong,rgba(17,19,21,.16))}
.deploy-shard-teardown:hover{border-color:var(--ink-primary,#111315);background:var(--bg-elevated,#FFF)}
.hw-root[data-theme="basalt"] .deploy-crumb-btn{background:#161A23;border-color:rgba(255,255,255,.14);color:#939BA8}
.hw-root[data-theme="basalt"] .deploy-crumb-btn:hover:not(.is-active){background:#1C212C;border-color:#394254;color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-crumb-btn.is-active,.hw-root[data-theme="basalt"] .deploy-node-pill.is-active{background:#252C3A;border-color:rgba(255,255,255,.16);color:#F0EEE8;box-shadow:inset 0 1px 0 rgba(255,255,255,.10),0 1px 3px rgba(0,0,0,.3)}
.hw-root[data-theme="basalt"] .deploy-node-pill,.hw-root[data-theme="basalt"] .deploy-node-select{background:#161A23;border-color:rgba(255,255,255,.16);color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-panel-badge,.hw-root[data-theme="basalt"] .deploy-shard-badge.is-slot{background:#102B29;border-color:rgba(56,214,196,.38);color:#38D6C4}
.hw-root[data-theme="basalt"] .deploy-panel-badge.is-warn,.hw-root[data-theme="basalt"] .deploy-panel-alert,.hw-root[data-theme="basalt"] .deploy-shard-badge.is-warn,.hw-root[data-theme="basalt"] .deploy-capsule-status.is-warn{background:#2D2312;border-color:rgba(240,178,74,.42);color:#F0B24A}
.hw-root[data-theme="basalt"] .deploy-panel-badge.is-oom,.hw-root[data-theme="basalt"] .deploy-panel-alert.is-oom,.hw-root[data-theme="basalt"] .deploy-capsule-status.is-oom,.hw-root[data-theme="basalt"] .deploy-rank-tag.is-oom,.hw-root[data-theme="basalt"] .deploy-roce-tag.is-oom,.hw-root[data-theme="basalt"] .deploy-macro-tag.is-oom,.hw-root[data-theme="basalt"] .deploy-macro-badge.is-oom,.hw-root[data-theme="basalt"] .deploy-macro-corridor.is-blocked{background:#331616;border-color:rgba(255,92,92,.5);color:#FF5C5C}
.hw-root[data-theme="basalt"] .deploy-macro-tag,.hw-root[data-theme="basalt"] .deploy-macro-badge,.hw-root[data-theme="basalt"] .deploy-roce-tag{background:rgba(22,26,35,.95);border-color:rgba(255,255,255,.16);color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-macro-tag b,.hw-root[data-theme="basalt"] .deploy-macro-badge b,.hw-root[data-theme="basalt"] .deploy-macro-corridor small{color:#E6E8EC}
.hw-root[data-theme="basalt"] .deploy-macro-tag span,.hw-root[data-theme="basalt"] .deploy-macro-badge span{color:#939BA8}
.hw-root[data-theme="basalt"] .deploy-macro-tag small{color:#38D6C4}
.hw-root[data-theme="basalt"] .deploy-macro-tag.is-warn{background:#2D2312;border-color:#F0B24A}
.hw-root[data-theme="basalt"] .deploy-macro-corridor{background:#2A1836;border-color:var(--ch-comm,#CC7AFF);color:#E1ACFF}
.hw-root[data-theme="basalt"] .deploy-roce-tag.is-tp{background:#161E38;border-color:var(--ch-tp,#7293FF);color:#A3B8FF}
.hw-root[data-theme="basalt"] .deploy-roce-tag.is-pp{background:#2D2312;border-color:var(--ch-pp,#F0B24A);color:#F8CE82}
.hw-root[data-theme="basalt"] .deploy-roce-tag.is-dp{background:#102B29;border-color:var(--ch-dp,#38D6C4);color:#7CE8DC}
.hw-root[data-theme="basalt"] .deploy-roce-tag.is-ep,.hw-root[data-theme="basalt"] .deploy-roce-tag.is-pd{background:#2A1836;border-color:var(--ch-ep,#CC7AFF);color:#E1ACFF}
.hw-root[data-theme="basalt"] .deploy-roce-tag.is-pcp{background:#10282E;border-color:var(--ch-cp,#38C9DB);color:#7EE4F0}
`;

function ensureCloneMat(mesh){
 if(!mesh.userData.deployMatCloned&&mesh.material){
  mesh.material=mesh.material.clone();
  mesh.userData.deployMatCloned=true;
  mesh.userData.ownMat=true;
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
 const idleTint=new THREE.Color('#cfd3cb');
 const rankPorts=new Map();
 let deployShardStyleEl=null;
 let hasSyncedDeployMats=false;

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
 }

 function syncDeployServerMaterials(active){
  if(!ctx.server)return;
  if(!active&&!hasSyncedDeployMats)return;
  if(active)hasSyncedDeployMats=true;
  for(const part of ctx.parts){
   const kind=part.userData.kind;
   if(kind==='cooling'){
    part.traverse(m=>{
     if(!m.isMesh||!m.material)return;
     ensureCloneMat(m);
     if(active){
      m.material.transparent=true;
      m.material.opacity=.24;
      m.material.depthWrite=false;
     }else{
      m.material.transparent=m.userData.origTransparent;
      m.material.opacity=m.userData.origOpacity;
      m.material.depthWrite=m.userData.origDepthWrite;
     }
    });
   }else if(kind==='npu'){
    const slotActive=ctx.activeDeployPartSet.has(part);
    const selCol=ctx.selectedDeployRank!==null?ctx.deployColEntries.find(c=>c.active&&c.rank===ctx.selectedDeployRank):null;
    const slotSelected=Boolean(selCol&&selCol.part===part);
    part.traverse(m=>{
     if(!m.isMesh||!m.material)return;
     ensureCloneMat(m);
     if(active){
      if(m.material.color&&m.userData.origBaseColor!==undefined){
       m.material.color.setHex(m.userData.origBaseColor);
       if(!slotActive)m.material.color.lerp(idleTint,ctx.opts.embedded?.26:.44);
       else if(!ctx.opts.embedded&&ctx.selectedDeployRank!==null&&!slotSelected)m.material.color.lerp(idleTint,.18);
      }
      m.userData.deployEmissive=ctx.opts.embedded?(slotSelected?0x351204:0):(slotSelected?0x4b1d0b:(slotActive?0x221606:0x000000));
      if(ctx.hoveredPart!==part)m.material.emissive?.setHex(m.userData.deployEmissive);
     }else{
      if(m.material.color&&m.userData.origBaseColor!==undefined)m.material.color.setHex(m.userData.origBaseColor);
      m.userData.deployEmissive=undefined;
      if(ctx.hoveredPart!==part&&m.userData.origEmissive!==undefined)m.material.emissive?.setHex(m.userData.origEmissive);
     }
    });
   }
  }
 }

 function syncDeploySelectionVisuals(){
  const deployMats=ctx.resources.deployMats;
  for(const item of ctx.deployColEntries){
   if(!item.active)continue;
   const isSel=ctx.selectedDeployRank===item.rank;
   if(isSel&&ctx.level===2)ctx.selection=item.part;
   if(item.selHalo)item.selHalo.visible=isSel;
   if(item.pedestalMesh)item.pedestalMesh.material=isSel?deployMats.pedestalSelected:deployMats.pedestal;
   if(item.tagEl){
    item.tagEl.classList.toggle('is-selected',isSel);
    item.tagEl.setAttribute('aria-pressed',String(isSel));
   }
  }
  syncDeployServerMaterials(ctx.isDeployOverlayActive());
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
   return {part:o,idx:m?Number(m[1]):999};
  }).sort((a,b)=>a.idx-b.idx);
  const labelsHost=ctx.$('#deploy-label-tags')||ctx.$('#deploy-labels'),linesSvg=ctx.$('#deploy-label-lines');
  const innerGroup=plan.tp*plan.pcp,repStride=innerGroup*plan.pp;
  const devToLocal=new Map();
  if(Array.isArray(plan.visibleDevices)&&plan.visibleDevices.length>=nodeLocalRanks){
   for(let r=0;r<nodeLocalRanks;r++)devToLocal.set(plan.visibleDevices[r],r);
  }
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
    const isPcie=plan.partPrefix==='card',isDualNpu=plan.diesPerSlot===2&&!isPcie;
    const lx=isDualNpu?(d===0?-.19:.19):(isPcie?.06:0),lz=isPcie?(d===0?-.48:.36):.02;
    const colW=isDualNpu?(ctx.opts.embedded?.302:.23):(isPcie?.25:ctx.opts.embedded?.48:.34);
    const colD=isDualNpu?(ctx.opts.embedded?.354:.27):(isPcie?.30:ctx.opts.embedded?.42:.34);
    const fullH=isPcie?.88:(isDualNpu?.92:.96);
    const colGroup=new THREE.Group();
    colGroup.visible=ctx.deploymentLayer==='memory'||ctx.deploymentLayer==='all';
    ctx.overlayRoot.add(colGroup);
    if(!active){
     addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.04,.024,colD+.04),deployMats.pedestalIdle,0,.012,0);
     addOverlayEdges(colGroup,colW,.20*fullH,colD,deployMats.outerFrame,.03+.10*fullH,false);
     ctx.deployColEntries.push({rank,active:false,part,slot,isPcie,localAnchor:new THREE.Vector3(lx,topY+.045,lz),colGroup,portDot:null,tagEl:null,capTopY:.25});
     continue;
    }
    const ppStage=Math.floor((rank%repStride)/innerGroup);
    const stageBar=getStageBarForPpStage(plan,ppStage);
    const st=evaluateStageOomState(plan,stageBar);
    const {C,u,budgetGiB,usedGiB,physOverflow,isOom,isWarn}=st;
    const pedestalMesh=addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.06,.032,colD+.06),deployMats.pedestal,0,.016,0);
    const portDot=new THREE.Mesh(ctx.resources.deployPortGeo,(plan.tp>1||plan.pcp>1)?deployMats.tpPort:deployMats.uCollar);
    portDot.position.set(0,.034,isPcie?0:(slot<4?.14:-.14));
    portDot.userData.ownGeo=false;portDot.userData.ownMat=false;
    portDot.visible=!ctx.opts.embedded;
    colGroup.add(portDot);
    const yBase=.040;
    let curGiB=0;
    for(const [gib,mat] of deploymentBands(st,deployMats,ctx.opts.embedded)){
     const lo=Math.min(curGiB,C),hi=Math.min(curGiB+gib,C);
     curGiB+=gib;
     if(hi-lo>.004*C){
      const h=((hi-lo)/C)*fullH,visH=h-Math.min(.004,h*.1);
      const body=ctx.opts.embedded
       ?new RoundedBoxGeometry(colW,visH,colD,1,Math.min(.012,visH/4))
       :new THREE.BoxGeometry(colW,visH,colD);
      const block=addOverlayMesh(colGroup,body,mat,0,yBase+(lo/C)*fullH+h*.5,0);
      if(ctx.opts.embedded)block.castShadow=true;
     }
    }
    if(!ctx.opts.embedded)addOverlayEdges(colGroup,colW+.012,fullH,colD+.012,deployMats.outerFrame,yBase+fullH*.5,false);
    const selHalo=addOverlayEdges(colGroup,colW+.054,fullH+.052,colD+.054,deployMats.selectedFrame,yBase+fullH*.5,false);
    selHalo.visible=ctx.selectedDeployRank===rank;
    if(ctx.selectedDeployRank===rank)pedestalMesh.material=deployMats.pedestalSelected;
    colGroup.traverse(m=>{if(m.isMesh){m.userData.deployRank=rank;ctx.deployPickables.push(m);}});
    if(!ctx.opts.embedded)addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.028,.014,colD+.028),deployMats.uCollar,0,yBase+u*fullH,0);
    const remH=Math.max(.024,(1-u)*fullH);
    if(!ctx.opts.embedded||isOom)addOverlayEdges(colGroup,colW+.020,remH,colD+.020,isOom?deployMats.oomFrame:deployMats.uFrame,yBase+u*fullH+remH*.5,!isOom);
    let capTopY=yBase+fullH+.03;
    if(physOverflow){
     const oomRatio=(usedGiB-C)/C;
     const oomH=Math.min(.48*fullH,Math.max(.045*fullH,oomRatio*fullH));
     addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.024,oomH,colD+.024),deployMats.oom,0,yBase+fullH+.010+oomH*.5,0);
     capTopY=yBase+fullH+.024+oomH;
    }else if(isOom){
     const overLo=budgetGiB,overHi=Math.min(C,Math.max(usedGiB,budgetGiB+.045*C));
     const overH=Math.max(.022,((overHi-overLo)/C)*fullH);
     addOverlayMesh(colGroup,new THREE.BoxGeometry(colW+.016,overH,colD+.016),deployMats.oom,0,yBase+(overLo/C)*fullH+overH*.5,0);
    }
    const tag=document.createElement('div');
    tag.className='deploy-rank-tag'+(isOom?' is-oom':isWarn?' is-warn':'')+(ctx.selectedDeployRank===rank?' is-selected':'');
    tag.dataset.rank=String(rank);
    tag.dataset.testid=`deploy-stage-tag-${rank}`;
    tag.setAttribute('role','button');
    tag.setAttribute('aria-label',`R${rank} · 卡 ${slot}${plan.diesPerSlot>1?' / '+(isPcie?'Chip':'Die')+' '+d:''}`);
    tag.title=`Rank ${rank} · 卡 ${slot} · ${C} GiB\n权重 ${st.wGiB.toFixed(2)} · 运行时 ${(st.rtGiB-st.postKvGiB).toFixed(2)} · KV ${st.kvGiB.toFixed(2)} · 预留 ${(C-budgetGiB).toFixed(2)} GiB`;
    if(isOom)tag.title+='\n超出预算，柱高仅作示意';
    else if(isWarn)tag.title+='\n容量告警，检查显存预算与请求长度';
    tag.setAttribute('aria-description',tag.title);
    tag.tabIndex=0;
    tag.setAttribute('aria-pressed',String(ctx.selectedDeployRank===rank));
    const dieTag=plan.diesPerSlot>1?(isPcie?`·C${d}`:`·D${d}`):'';
    const ppTag=plan.pp>1?`·P${ppStage}`:'';
    const tagFull=`R${rank}${dieTag}${ppTag}${isOom?' !':''}`;
    const tagCompact=`R${rank}${isOom?'!':''}`;
    tag.textContent=tagFull;
    tag.onclick=ev=>{ev.stopPropagation();ctx.selectDeployRank(ctx.selectedDeployRank===rank?null:rank);};
    tag.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();ctx.selectDeployRank(ctx.selectedDeployRank===rank?null:rank);}};
    labelsHost.append(tag);
    let tickEl=null;
    if(linesSvg){
     tickEl=document.createElementNS(NS,'path');
     tickEl.setAttribute('fill','none');
     tickEl.setAttribute('stroke','#7b6a55');
     tickEl.setAttribute('stroke-width','1.2');
     tickEl.setAttribute('stroke-dasharray','2.5 2');
     linesSvg.append(tickEl);
    }
    ctx.deployColEntries.push({rank,active:true,part,slot,deviceIndex:d,isPcie,localAnchor:new THREE.Vector3(lx,topY+.045,lz),colGroup,pedestalMesh,selHalo,portDot,tagEl:tag,tickEl,tagFull,tagCompact,capTopY});
   }
  }
  const dummyCurve=new THREE.CatmullRomCurve3([new THREE.Vector3(0,0,0),new THREE.Vector3(0,.2,0),new THREE.Vector3(.2,0,0)]);
  const addArc=(fromRank,toRank,kind)=>{
   const radius=ctx.opts.embedded?.012:kind==='tp'?.022:(kind==='pcp'?.019:(kind==='dp'?.015:.017));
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
   const netPart=ctx.parts.find(o=>o.userData.kind==='network')||ctx.server;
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
     tagEl.textContent=ex.label;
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
   const lift=(arc.kind==='tp'?.20:(arc.kind==='pcp'?.29:.38))+hd*.11;
   const bowZ=!a.isPcie&&Math.abs(pA.z-pB.z)<.3?(a.slot<4?.22:.24):0;
   const bowX=a.isPcie&&Math.abs(pA.x-pB.x)<.2?(pA.x<0?-.18:.18):0;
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

 function pairBoardLabels(pins,width){
  const grouped=new Map();
  for(const pin of pins){
   if(pin.item.isPcie)continue;
   const key=pin.item.part;
   if(!grouped.has(key))grouped.set(key,[]);
   grouped.get(key).push(pin);
  }
  for(const group of grouped.values()){
   if(group.length!==2)continue;
   const [left,right]=group.sort((a,b)=>a.ax-b.ax);
   const x=(left.ax+right.ax)/2;
   const y=(left.ay+right.ay)/2;
   const compact=width<550||(!ctx.opts.embedded&&width<1100);
   const parts=group.map((pin,i)=>{
    const txt=compact&&i===1?pin.item.tagCompact.slice(1):pin.item.tagCompact;
    const w=Math.max(compact?22:29,Math.ceil(txt.length*(compact?6:7)+(compact?7:12)));
    const tag=pin.item.tagEl;
    if(tag.textContent!==txt)tag.textContent=txt;
    tag.dataset.side=i===0?'left':'right';
    tag.style.width=w+'px';
    if(pin.item.tickEl)pin.item.tickEl.setAttribute('d','');
    return {pin,w};
   });
   const halfW=(parts[0].w+parts[1].w)/2;
   const columns=ctx.deploymentLayer==='memory'||ctx.deploymentLayer==='all';
   const lift=columns?9:ctx.deploymentLayer==='communication'?36:21;
   pins.splice(pins.indexOf(right),1);
   pins.splice(pins.indexOf(left),1,{item:left.item,ax:x,ay:y,tx:x,ty:(columns?Math.min(left.ay,right.ay):y)-lift,halfW,parts});
  }
 }

 function projectDeployLabels(){
  if(!ctx.isDeployOverlayActive()||(!ctx.deployColEntries.length&&!ctx.deployRearExits.length))return;
  const rect=ctx.$('#stage').getBoundingClientRect();
  const w=rect.width||1,h=rect.height||1,compact=ctx.opts.embedded||w<540;
  const linesSvg=ctx.$('#deploy-label-lines');
  if(linesSvg)linesSvg.setAttribute('viewBox',`0 0 ${w} ${h}`);
  const vis=[];
  for(const item of ctx.deployColEntries){
   if(!item.active||!item.tagEl)continue;
   const world=item.colGroup.position.clone();
   const plain=ctx.opts.embedded&&ctx.deploymentLayer!=='memory';
   world.y+=plain?.02:item.capTopY;
   const ndc=world.project(ctx.runtime.camera);
   if(ndc.z>1||(ctx.opts.embedded&&(ndc.z<-1||Math.abs(ndc.x)>1.03||Math.abs(ndc.y)>1.08))){
    item.tagEl.style.display='none';
    if(item.tickEl)item.tickEl.setAttribute('d','');
    continue;
   }
   const txt=compact?item.tagCompact:item.tagFull;
   if(item.tagEl.dataset.side){delete item.tagEl.dataset.side;item.tagEl.style.width='';}
   if(item.tagEl.textContent!==txt)item.tagEl.textContent=txt;
   item.tagEl.style.display='';
   const ax=(ndc.x*.5+.5)*w,ay=(-ndc.y*.5+.5)*h;
   const halfW=ctx.opts.embedded?Math.max(13,txt.length*3.55+6):Math.max(18,txt.length*4.3+(compact?6:10));
   const lift=ctx.opts.embedded?(plain?(ctx.deploymentLayer==='communication'?38:24):8):(item.rank%2===0?14:3);
   vis.push({item,ax,ay,tx:ax,ty:ay-lift,halfW});
  }
  if(ctx.currentModel==='atlas-800i-a3')pairBoardLabels(vis,w);
  for(const rx of ctx.deployRearExits){
   if(!rx.tagEl)continue;
   if(ctx.opts.embedded){
    rx.tagEl.style.display='none';
    if(rx.tickEl)rx.tickEl.setAttribute('d','');
    continue;
   }
   const ndc=rx.anchorWorld.clone().project(ctx.runtime.camera);
   if(ndc.z>1){
    rx.tagEl.style.display='none';
    if(rx.tickEl)rx.tickEl.setAttribute('d','');
    continue;
   }
   rx.tagEl.style.display='';
   const ax=(ndc.x*.5+.5)*w,ay=(-ndc.y*.5+.5)*h;
   const halfW=Math.max(46,(rx.tagEl.offsetWidth||110)*.5);
   vis.push({item:{rank:0,tagEl:rx.tagEl,tickEl:rx.tickEl},ax,ay,tx:ax,ty:ay-10,halfW});
  }
  const tagH=ctx.opts.embedded?23:compact?19:24;
  const bannerEl=ctx.$('#deploy-banner');
  let bLeft=-1,bRight=-1,bSafeBase=12;
  if(bannerEl&&!bannerEl.hidden){
   const br=bannerEl.getBoundingClientRect();
   const relBottom=br.bottom-rect.top,relTop=br.top-rect.top;
   if(relBottom>4&&relTop<h*.45){
    bLeft=br.left-rect.left;
    bRight=br.right-rect.left;
    bSafeBase=Math.min(h*.44,relBottom+10);
   }
  }
  const minTopFor=(x,hw)=>((bRight>bLeft&&x+hw+4>bLeft&&x-hw-4<bRight)?bSafeBase:12)+tagH;
  for(const v of vis){
   const mTop=minTopFor(v.tx,v.halfW);
   if(v.ty<mTop)v.ty=mTop+(v.item.rank%2)*12;
  }
  vis.sort((a,b)=>a.ay-b.ay||a.ax-b.ax);
  for(let pass=0;pass<16;pass++){
   for(let i=0;i<vis.length;i++){
    for(let j=i+1;j<vis.length;j++){
     const a=vis[i],b=vis[j];
     const minX=a.halfW+b.halfW+5,dx=b.tx-a.tx,dy=b.ty-a.ty;
     if(Math.abs(dx)<minX&&Math.abs(dy)<tagH){
      const ma0=minTopFor(a.tx,a.halfW),pinnedTop=a.ty<=ma0+3||b.ty<=minTopFor(b.tx,b.halfW)+3;
      const pushY=(tagH-Math.abs(dy))*(pinnedTop?.68:.55)+1.2;
      if(a.ty<=b.ty){if(!pinnedTop)a.ty-=pushY*.55;b.ty+=pushY*(pinnedTop?.95:.45);}
      else{if(!pinnedTop)b.ty-=pushY*.55;a.ty+=pushY*(pinnedTop?.95:.45);}
      const sign=dx>=0?1:-1,pushX=Math.min(8,(minX-Math.abs(dx))*.36+2.6);
      a.tx-=sign*pushX;b.tx+=sign*pushX;
      const ma=minTopFor(a.tx,a.halfW),mb=minTopFor(b.tx,b.halfW);
      if(a.ty<ma){const d=ma-a.ty;a.ty=ma;b.ty=Math.max(b.ty,ma+Math.min(tagH,d*.85));}
      if(b.ty<mb)b.ty=mb;
     }
    }
   }
  }
  for(const v of vis){
   const cx=THREE.MathUtils.clamp(v.tx,v.halfW+6,w-v.halfW-6);
   const cy=THREE.MathUtils.clamp(v.ty,minTopFor(cx,v.halfW),h-10);
   if(v.parts){
    for(const [i,{pin,w:tagWidth}] of v.parts.entries()){
     const tx=cx+(i===0?-1:1)*(v.halfW-tagWidth*.5);
     pin.item.tagEl.style.left=tx.toFixed(1)+'px';
     pin.item.tagEl.style.top=cy.toFixed(1)+'px';
     if(!pin.item.tickEl)continue;
     const columns=ctx.deploymentLayer==='memory'||ctx.deploymentLayer==='all';
     const anchor=columns?pin:v;
     const x=columns?tx:cx;
     if(columns||i===0)pin.item.tickEl.setAttribute('d',`M${anchor.ax.toFixed(1)},${anchor.ay.toFixed(1)} L${x.toFixed(1)},${(cy+1).toFixed(1)}`);
    }
    continue;
   }
   v.item.tagEl.style.left=`${cx.toFixed(1)}px`;
   v.item.tagEl.style.top=`${cy.toFixed(1)}px`;
   if(v.item.tickEl){
    if(Math.hypot(cx-v.ax,cy-v.ay)>6){
     v.item.tickEl.setAttribute('d',`M${v.ax.toFixed(1)},${v.ay.toFixed(1)} L${cx.toFixed(1)},${(cy+1).toFixed(1)}`);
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
