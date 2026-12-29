import * as THREE from 'three';
import {panelSide,populateRack,rackKey} from './assembly-layout.js';
import {createDeployMacroController} from './deploy-cluster.js';
import {createDeployHud} from './deploy-hud.js';
import {createDeployOverlay3D} from './deploy-overlay-3d.js';
import {
 computeDeployRankShard as computeDeployRankShardPure,
 computeRearCrossNodeExits as computeRearCrossNodeExitsPure,
 DEPLOY_MODEL_SPECS,
 parseDeployParam,
 resolveCustomSpecOverride as resolveCustomSpecOverridePure,
} from './deploy-protocol.js';
import {hardwareDiagram} from './explain.js';
import {
 ASCEND_KEYS,
 createHardwareSharedResources,
 DIE_FLOW_MODES,
 NVIDIA_KEYS,
} from './hardware-specs.js';
import {
 buildRackAccessories,
 canDisassemble,
 configure,
 createLevelBuilders,
 disposeGroup,
} from './level-builders.js';
import {describeModel,MODELS} from './model-catalog.js';
import {createHardwareStageRuntime} from './stage-runtime.js';

export function mountHardwareViewer(shadowRoot,rootEl,opts={},styleEl=null){
 const $=s=>rootEl.querySelector(s), $$=s=>[...rootEl.querySelectorAll(s)];
 const abortController=new AbortController();
 const {signal}=abortController;
 const SITE=true;
 const rawBaseUrl=typeof opts?.baseUrl==='string'&&opts.baseUrl.length>0?opts.baseUrl:'./';
 const baseUrl=rawBaseUrl.endsWith('/')?rawBaseUrl:`${rawBaseUrl}/`;
 const assetUrl=file=>`${baseUrl}experiences/whole/assets/${file}.glb`;
 const reduceMotion=Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

 let notifiedReady=false;
 const notifyReadyOnce=()=>{
  if(notifiedReady||ctx.viewerDisposed)return;
  notifiedReady=true;
  try{opts?.onReady?.();}catch{}
 };

 let entry=opts?.params instanceof URLSearchParams?opts.params:new URLSearchParams(opts?.params||'');
 let deploySession=parseDeployParam(entry.get('deploy'));
 let activeDeployPoolRole=deploySession?.mode==='pd'?(entry.get('pool')==='decode'?'decode':'prefill'):'single';

 function getActiveDeployPlan(){
  if(!deploySession)return null;
  if(deploySession.mode==='pd')return activeDeployPoolRole==='decode'?deploySession.decode:deploySession.prefill;
  return deploySession.pool;
 }

 const initialPlan=getActiveDeployPlan();
 const requestedVendor=entry.get('vendor')==='ascend'?'ascend':entry.get('vendor')==='nvidia'?'nvidia':(initialPlan||SITE?'ascend':'nvidia');
 const requestedModel=entry.get('model')||(initialPlan&&requestedVendor!=='nvidia'?initialPlan.targetModel:null);
 let lastAscendModel=ASCEND_KEYS.includes(requestedModel)?requestedModel:(initialPlan?initialPlan.targetModel:'atlas-800t-a2');
 let lastNvidiaModel=NVIDIA_KEYS.includes(requestedModel)?requestedModel:'dgx-h100';
 const initialModel=ASCEND_KEYS.includes(requestedModel)||NVIDIA_KEYS.includes(requestedModel)
  ?requestedModel
  :(requestedVendor==='nvidia'?lastNvidiaModel:lastAscendModel);

 function resolveInitialLevel(){
  const rawLvl=entry.get('level')?.trim();
  if(rawLvl==='pd-overview'&&deploySession?.mode==='pd')return 'pd-overview';
  if(rawLvl==='cluster'&&deploySession?.mode==='single'&&deploySession.pool.nodeCount>1)return 'cluster';
  if(entry.has('level')&&rawLvl!==''&&rawLvl!=='cluster'&&rawLvl!=='pd-overview'){
   const n=Number(rawLvl);
   return Number.isInteger(n)&&n>=0&&n<=4?n:0;
  }
  if(!entry.has('level')&&entry.get('view')==='npu')return 3;
  if(deploySession?.mode==='pd')return 'pd-overview';
  if(deploySession?.mode==='single'&&deploySession.pool.nodeCount>1)return 'cluster';
  return initialPlan?2:0;
 }
 const initialLevel=resolveInitialLevel();
 const reqFlow=entry.get('flow');

 let selectedDeployRank=null;
 const initialDeployNode=(()=>{
  if(!initialPlan)return 0;
  const rawRank=entry.get('rank');
  if(rawRank&&/^\d{1,4}$/.test(rawRank)&&Number(rawRank)<initialPlan.totalRanks){
   selectedDeployRank=Number(rawRank);
   return Math.floor(selectedDeployRank/initialPlan.ranksPerNode);
  }
  const n=Number(entry.get('node'));
  return Number.isInteger(n)&&n>=0&&n<initialPlan.nodeCount?n:0;
 })();

 const resources=createHardwareSharedResources(Boolean(opts.embedded));

 const cabinetRoot=new THREE.Group(),
  serverRoot=new THREE.Group(),
  guideRoot=new THREE.Group(),
  focusRoot=new THREE.Group(),
  overlayRoot=new THREE.Group(),
  dieFlowRoot=new THREE.Group();
 dieFlowRoot.position.set(0,.23,0);
 dieFlowRoot.visible=false;

 const ctx={
  shadowRoot,
  rootEl,
  opts,
  $,
  $$,
  signal,
  baseUrl,
  assetUrl,
  reduceMotion,
  resources,
  cabinetRoot,
  serverRoot,
  guideRoot,
  focusRoot,
  overlayRoot,
  dieFlowRoot,
  currentTheme:opts?.theme==='basalt'?'basalt':'porcelain',
  currentModel:initialModel,
  platform:MODELS[initialModel].vendor,
  level:initialLevel,
  isRearView:false,
  spread:initialPlan?.78:.65,
  templates:{},
  templateLru:[],
  activeLoadNeeded:new Set(),
  cabinet:null,
  server:null,
  focused:null,
  selection:null,
  parts:[],
  pickables:[],
  hoveredPart:null,
  animation:null,
  ready:false,
  viewerDisposed:false,
  doorOpen:false,
  doorAngle:0,
  doorMotion:null,
  cabinetDoor:null,
  showCallouts:true,
  activeCallouts:[],
  dieFlowMode:(initialLevel===4&&DIE_FLOW_MODES.includes(reqFlow))?reqFlow:'off',
  dieFlowPlaying:!reduceMotion,
  dieFlowPhase:reduceMotion?.52:0,
  dieFlowLastTs:0,
  dieFlowEntries:[],
  dieFlowSpec:null,
  macroAnimLastTs:0,
  deployColEntries:[],
  deployArcEntries:[],
  deployRearExits:[],
  activeDeployPartSet:new Set(),
  deployPickables:[],
  deploymentLayer:opts.embedded?'placement':'all',
  selectedDeployRank,
  selectedDeployNode:initialDeployNode,
  get deploySession(){return deploySession;},
  set deploySession(v){deploySession=v;},
  get activeDeployPoolRole(){return activeDeployPoolRole;},
  set activeDeployPoolRole(v){activeDeployPoolRole=v;},
  getActiveDeployPlan,
  isMacroLevel:()=>ctx.level==='cluster'||ctx.level==='pd-overview',
  currentSpec:()=>describeModel(ctx.currentModel,ctx.server.userData,getActiveDeployPlan()),
  isDeployOverlayActive:()=>{
   const plan=getActiveDeployPlan();
   return Boolean(plan&&ctx.level===2&&ctx.currentModel===plan.targetModel&&ctx.server);
  },
  resolveCustomSpecOverride:baseSpec=>resolveCustomSpecOverridePure(baseSpec,entry.get('customModel')),
  computeDeployRankShard:(plan,rankIdx,activeNodeIdx)=>computeDeployRankShardPure(plan,rankIdx,activeNodeIdx,entry.get('customModel')),
  computeRearCrossNodeExits:(plan,nodeIdx,session)=>computeRearCrossNodeExitsPure(plan,nodeIdx,session,entry.get('customModel')),
  notifyReadyOnce,
  isNotifiedReady:()=>notifiedReady,
  onStageRender:now=>draw(now),
  applySpread:()=>applySpread(),
  setLevel:n=>setLevel(n),
  loadModel:k=>loadModel(k),
  selectDeployNode:n=>selectDeployNode(n),
  selectDeployRank:(r,notify)=>selectDeployRank(r,notify),
  enterMacroOverview:()=>enterMacroOverview(),
  enterDeployClusterNode:n=>enterDeployClusterNode(n),
  enterDeployPoolSingleNode:(role,n)=>enterDeployPoolSingleNode(role,n),
  setDieFlowMode:m=>setDieFlowMode(m),
 };

 if(initialPlan){
  $('#spread').value='0.78';
  $('#amount').textContent='78%';
 }

 const runtime=createHardwareStageRuntime(ctx);
 ctx.runtime=runtime;
 runtime.scene.add(cabinetRoot,serverRoot,guideRoot,focusRoot,overlayRoot,dieFlowRoot);

 const builders=createLevelBuilders(ctx);
 ctx.builders=builders;
 const overlay=createDeployOverlay3D(ctx);
 ctx.overlay=overlay;
 const hud=createDeployHud(ctx);
 ctx.hud=hud;

 const deployMacro=createDeployMacroController({
  embedded:opts.embedded,
  scene:runtime.scene,
  camera:runtime.camera,
  MODELS,
  configure,
  disposeGroup:(g,force)=>disposeGroup(g,force,resources.proceduralTextures),
  onDrillNode:n=>enterDeployClusterNode(n),
  onDrillPool:role=>enterDeployPoolSingleNode(role,0),
  getStageEl:()=>$('#stage'),
  getBannerEl:()=>$('#deploy-banner'),
  getLabelsRoot:()=>$('#deploy-labels'),
  getLabelsTags:()=>$('#deploy-label-tags'),
  getLabelsLines:()=>$('#deploy-label-lines'),
 });
 ctx.deployMacro=deployMacro;

 let pendingRearView=entry.get('rear')==='1';
 let down=null,modelLoadSeq=0,hasLoadedOnce=false,loadingDelayTimer=0;
 let renderedGridPlatform=null,pendingNavigationParams=null;

 const modelGrid=$('#modelgrid');
 function renderModelGrid(vendorKey){
  if(renderedGridPlatform===vendorKey)return;
  renderedGridPlatform=vendorKey;
  modelGrid.replaceChildren();
  const keys=vendorKey==='nvidia'?NVIDIA_KEYS:ASCEND_KEYS;
  $('#modelpickerlabel').textContent=vendorKey==='nvidia'
   ?'NVIDIA 硬件谱系 · 选择机型对照形态与架构'
   :'昇腾硬件谱系 · 选择机型对照形态与架构';
  for(const keyName of keys){
   const m=MODELS[keyName];
   const btn=document.createElement('button');
   btn.type='button';
   btn.dataset.modelKey=keyName;
   btn.innerHTML=`<b>${m.short}</b><small>${m.tag}</small>`;
   btn.onclick=()=>{if(ctx.isMacroLevel())ctx.level=2;loadModel(keyName);};
   modelGrid.append(btn);
  }
 }
 renderModelGrid(ctx.platform);

 const doorButton=document.createElement('button');
 doorButton.id='door';
 doorButton.textContent='打开柜门';
 $('.viewtools').prepend(doorButton);
 doorButton.onclick=()=>{
  ctx.doorOpen=!ctx.doorOpen;
  ctx.doorMotion={from:ctx.doorAngle,start:performance.now()};
  runtime.invalidate(true);
  doorButton.textContent=ctx.doorOpen?'合上柜门':'打开柜门';
  doorButton.setAttribute('aria-expanded',String(ctx.doorOpen));
 };

 function clearHover(){
  if(ctx.hoveredPart){
   ctx.hoveredPart.traverse(o=>{
    if(o.isMesh&&o.userData.origEmissive!==undefined){
     const targetHex=o.userData.deployEmissive!==undefined?o.userData.deployEmissive:o.userData.origEmissive;
     o.material.emissive?.setHex(targetHex);
    }
   });
   ctx.hoveredPart=null;
  }
  runtime.renderer.domElement.style.cursor='';
  $('#hover-pill').hidden=true;
 }

 function setHover(part,clientX,clientY){
  if(ctx.hoveredPart!==part){
   clearHover();
   ctx.hoveredPart=part;
   if(part){
    part.traverse(o=>{
     if(o.isMesh&&o.material?.emissive){
      if(o.userData.origEmissive===undefined){
       o.material=o.material.clone();
       o.userData.origEmissive=o.material.emissive.getHex();
       o.userData.ownMat=true;
       o.userData.ownGeo=false;
      }
      o.material.emissive.setHex(0x1f362a);
     }
    });
    runtime.invalidate();
   }
  }
  const pill=$('#hover-pill');
  if(part){
   runtime.renderer.domElement.style.cursor='pointer';
   const rect=$('#stage').getBoundingClientRect();
   pill.textContent=`${part.userData.label} · 点击观察`;
   pill.style.left=`${clientX-rect.left}px`;
   pill.style.top=`${clientY-rect.top}px`;
   pill.hidden=false;
  }
 }

 async function enterMacroOverview(macroOpts){
  if(!deploySession)return;
  ctx.selectedDeployRank=null;
  if(deploySession.mode==='pd'){
   ctx.level='pd-overview';
   const keys=['cabinet',deploySession.prefill.targetModel,deploySession.decode.targetModel].filter(Boolean);
   ctx.activeLoadNeeded=new Set(keys);
   await Promise.all(keys.map(k=>runtime.loadTemplate(k)));
   if(ctx.viewerDisposed)return;
  }else if(deploySession.pool.nodeCount>1){
   ctx.level='cluster';
   const keys=['cabinet',deploySession.pool.targetModel].filter(Boolean);
   ctx.activeLoadNeeded=new Set(keys);
   await Promise.all(keys.map(k=>runtime.loadTemplate(k)));
   if(ctx.viewerDisposed)return;
  }else{
   ctx.level=2;
  }
  applyLevel();
  if(macroOpts?.rear){
   runtime.frame({view:'rear',immediate:true});
   runtime.invalidate();
  }
 }

 async function enterDeployClusterNode(nodeIdx){
  const plan=getActiveDeployPlan();
  if(!plan)return;
  const maxNode=Math.max(0,plan.nodeCount-1);
  ctx.selectedDeployNode=Math.max(0,Math.min(maxNode,Math.trunc(nodeIdx)||0));
  ctx.selectedDeployRank=null;
  if(opts.embedded){
   ctx.selectedDeployRank=ctx.selectedDeployNode*plan.ranksPerNode;
   opts.onRank?.(ctx.selectedDeployRank);
  }
  ctx.level=2;
  if(ctx.currentModel!==plan.targetModel){
   await loadModel(plan.targetModel);
  }else{
   overlay.buildDeployOverlay();
   applyLevel();
  }
 }

 async function enterDeployPoolSingleNode(role,nodeIdx=0){
  if(!deploySession||deploySession.mode!=='pd')return;
  activeDeployPoolRole=role==='decode'?'decode':'prefill';
  const plan=getActiveDeployPlan();
  const maxNode=Math.max(0,plan.nodeCount-1);
  ctx.selectedDeployNode=Math.max(0,Math.min(maxNode,Math.trunc(nodeIdx)||0));
  ctx.selectedDeployRank=null;
  if(opts.embedded){
   ctx.selectedDeployRank=ctx.selectedDeployNode*plan.ranksPerNode;
   opts.onPool?.(activeDeployPoolRole);
   opts.onRank?.(ctx.selectedDeployRank);
  }
  ctx.level=2;
  if(ctx.currentModel!==plan.targetModel){
   await loadModel(plan.targetModel);
  }else{
   overlay.buildDeployOverlay();
   applyLevel();
  }
 }

 function selectDeployNode(nextNode){
  const plan=getActiveDeployPlan();
  if(!plan)return;
  const maxNode=Math.max(0,plan.nodeCount-1);
  const clamped=Math.max(0,Math.min(maxNode,Math.trunc(nextNode)||0));
  const changed=ctx.selectedDeployNode!==clamped;
  ctx.selectedDeployNode=clamped;
  const nStart=ctx.selectedDeployNode*plan.ranksPerNode;
  const nEnd=Math.min(plan.totalRanks,nStart+plan.ranksPerNode);
  if(ctx.selectedDeployRank!==null&&(ctx.selectedDeployRank<nStart||ctx.selectedDeployRank>=nEnd)){
   ctx.selectedDeployRank=null;
  }
  if(ctx.level===2&&ctx.currentModel===plan.targetModel){
   overlay.buildDeployOverlay();
   overlay.updateDeployOverlayPositions();
  }else if(changed&&ctx.level==='cluster'){
   enterDeployClusterNode(clamped);
   return;
  }
  hud.updateDeployBanner();
  runtime.invalidateStageLayoutMetrics?.();
  builders.invalidateCalloutMetrics?.();
  deployMacro.invalidateLabelSizes?.();
  hud.updateDeployPanelSummary();
  hud.updateDeployShardCard();
  runtime.invalidate(true);
 }

 function selectDeployRank(nextRank,notify=true){
  const plan=getActiveDeployPlan();
  if(opts.embedded&&nextRank==null)return;
  if(!plan||nextRank===null||nextRank===undefined||nextRank<0||nextRank>=plan.totalRanks){
   ctx.selectedDeployRank=null;
  }else{
   ctx.selectedDeployRank=Math.trunc(nextRank);
   if(notify)opts.onRank?.(ctx.selectedDeployRank);
   const targetNode=Math.floor(ctx.selectedDeployRank/plan.ranksPerNode);
   const nodeChanged=targetNode!==ctx.selectedDeployNode;
   ctx.selectedDeployNode=targetNode;
   if(ctx.level!==2){
    ctx.level=2;
    if(ctx.currentModel!==plan.targetModel){
     loadModel(plan.targetModel);
     return;
    }
    overlay.buildDeployOverlay();
    applyLevel();
    overlay.syncDeploySelectionVisuals();
    hud.updateDeployBanner();
    hud.updateDeployPanelSummary();
    hud.updateDeployShardCard();
    runtime.invalidate(true);
    return;
   }
   if(nodeChanged&&ctx.currentModel===plan.targetModel){
    overlay.buildDeployOverlay();
    overlay.updateDeployOverlayPositions();
   }
  }
  overlay.syncDeploySelectionVisuals();
  hud.updateDeployBanner();
  runtime.invalidateStageLayoutMetrics?.();
  builders.invalidateCalloutMetrics?.();
  deployMacro.invalidateLabelSizes?.();
  hud.updateDeployPanelSummary();
  hud.updateDeployShardCard();
  runtime.invalidate();
 }

 function applySpread(){
  runtime.invalidate(true);
  if(!ctx.server)return;
  builders.positionServer(ctx.spread);
  builders.rebuildGuides();
  overlay.updateDeployOverlayPositions();
  if(ctx.focused&&(ctx.level===3||ctx.level===4))builders.positionFocus(ctx.spread);
 }

 function setSpread(val){
  ctx.spread=val;
  $('#spread').value=String(val);
  $('#amount').textContent=Math.round(val*100)+'%';
  applySpread();
 }

 function setDieFlowMode(mode){
  const next=DIE_FLOW_MODES.includes(mode)?mode:'off';
  ctx.dieFlowMode=next;
  ctx.dieFlowPhase=reduceMotion?.52:0;
  ctx.dieFlowLastTs=0;
  ctx.dieFlowPlaying=next!=='off'&&!reduceMotion;
  builders.rebuildDieFlow();
  hud.renderDieFlowUI();
  runtime.invalidate();
 }

 function updatePresets(){
  const host=$('#presets');
  host.replaceChildren();
  if($('#transport').hidden)return;
  const kind=ctx.selection?.userData.kind;
  const shared=ctx.selection?.userData.variant==='a3_dual';
  const items=ctx.level===2?[['收拢',0],['标准',.65],['全展开',1]]:
   shared?[['合拢',0],['开盖看晶粒',1]]:
   ['npu','gpu'].includes(kind)?[['合拢',0],['抬散热器',.55],['开盖看晶粒',1]]:
   [['复位',0],[kind==='cpu'?'抬起散热器':'分离部件',1]];
  for(const [lbl,val] of items){
   const b=document.createElement('button');
   b.type='button';
   b.textContent=lbl;
   b.onclick=()=>setSpread(val);
   host.append(b);
  }
 }

 function rebuild(){
  clearHover();
  deployMacro.clear();
  overlay.resetSyncedMaterials();
  const sharedTex=resources.proceduralTextures;
  disposeGroup(cabinetRoot,false,sharedTex);
  disposeGroup(serverRoot,false,sharedTex);
  disposeGroup(focusRoot,false,sharedTex);
  disposeGroup(overlayRoot,false,sharedTex);
  disposeGroup(dieFlowRoot,false,sharedTex);
  ctx.dieFlowEntries=[];
  ctx.dieFlowSpec=null;
  ctx.dieFlowPhase=reduceMotion?.52:0;
  ctx.dieFlowLastTs=0;
  ctx.dieFlowPlaying=ctx.dieFlowMode!=='off'&&!reduceMotion;
  overlay.clearDeployLabels();
  ctx.deployColEntries=[];ctx.deployArcEntries=[];ctx.deployRearExits=[];
  ctx.activeDeployPartSet=new Set();ctx.deployPickables=[];
  builders.hideGuides();
  ctx.cabinet=configure(ctx.templates[rackKey(ctx.currentModel)].clone(true),true);
  cabinetRoot.add(ctx.cabinet);
  ctx.cabinetDoor=null;
  ctx.cabinet.traverse(o=>{if(o.userData.kind==='door')ctx.cabinetDoor=o;});
  ctx.doorOpen=false;ctx.doorAngle=0;ctx.doorMotion=null;
  doorButton.textContent='打开柜门';
  doorButton.setAttribute('aria-expanded','false');

  ctx.server=configure(ctx.templates[ctx.currentModel].clone(true),true);
  ctx.server.position.y=.23;
  serverRoot.add(ctx.server);
  builders.collect();
  overlay.buildDeployOverlay();
  builders.defaultModule();
  applyLevel();
 }

 function applyLevel(){
  opts.onLevel?.(ctx.level);
  $('.panel').scrollTop=0;
  rootEl.scrollTop=0;
  clearHover();
  deployMacro.clearHover();
  if(ctx.level===4&&!['npu','gpu'].includes(ctx.selection?.userData.kind)){
   builders.defaultModule();
  }
  if(ctx.isMacroLevel()){
   cabinetRoot.visible=false;
   serverRoot.visible=false;
   guideRoot.visible=false;
   focusRoot.visible=false;
   overlayRoot.visible=false;
   dieFlowRoot.visible=false;
   doorButton.hidden=true;
   runtime.plinth.visible=false;
   overlay.syncDeployServerMaterials(false);
   const spec=deploySession?ctx.resolveCustomSpecOverride(DEPLOY_MODEL_SPECS[deploySession.modelKey]||DEPLOY_MODEL_SPECS['qwen3-8b']):null;
   if(ctx.level==='cluster'&&deploySession?.mode==='single'){
    deployMacro.buildCluster(deploySession.pool,ctx.templates,spec);
    deployMacro.tick(0,reduceMotion);
    ctx.macroAnimLastTs=0;
   }else if(ctx.level==='pd-overview'&&deploySession?.mode==='pd'){
    deployMacro.buildPdOverview(deploySession,ctx.templates,spec);
    deployMacro.tick(0,reduceMotion);
    ctx.macroAnimLastTs=0;
   }
   builders.buildDieCallouts();
   builders.rebuildDieFlow();
   updateUI();
   runtime.frame();
   deployMacro.projectLabels();
   return;
  }
  deployMacro.clear();
  if(!SITE)runtime.plinth.visible=true;
  if(ctx.level===0&&cabinetRoot.children.length===1){
   const model=ctx.templates[ctx.currentModel];
   const {group,positions}=populateRack(ctx.cabinet,model,MODELS[ctx.currentModel].slots);
   cabinetRoot.add(group,buildRackAccessories(ctx.cabinet,model,positions,resources));
  }
  cabinetRoot.visible=ctx.level===0;
  serverRoot.visible=ctx.level===1||ctx.level===2;
  guideRoot.visible=ctx.level===2&&!opts.embedded;
  focusRoot.visible=ctx.level===3||ctx.level===4;
  doorButton.hidden=ctx.level!==0;
  runtime.plinth.scale.setScalar(ctx.level===0?.7:ctx.level>=3?.22:1);
  if(ctx.level!==2)overlay.syncDeployServerMaterials(false);
  if(ctx.level===2&&ctx.isDeployOverlayActive())overlay.buildDeployOverlay();
  if((ctx.level===3||ctx.level===4)&&ctx.selection)builders.setFocus(ctx.selection);
  applySpread();
  builders.buildDieCallouts();
  builders.rebuildDieFlow();
  updateUI();
  runtime.frame();
 }

 function setLevel(n){
  if(n==='cluster'||n==='pd-overview'){
   ctx.level=n;
  }else{
   ctx.level=Math.max(0,Math.min(4,Number(n)||0));
  }
  applyLevel();
 }

 function updateDiagram(p){
  hardwareDiagram(
   $('#diagram'),
   {model:ctx.currentModel,level:ctx.isMacroLevel()?0:ctx.level,spec:p,selected:ctx.selection?.userData,
    plan:ctx.isMacroLevel()?getActiveDeployPlan():null},
   id=>{
    if(id.startsWith('level:')){
     const n=Number(id.split(':')[1]);
     if((n===3||n===4)&&!['npu','gpu'].includes(ctx.selection?.userData.kind))builders.defaultModule();
     setLevel(n);
     return;
    }
    if(id==='cooler'||id==='ihs'){
     setSpread(id==='cooler'?.55:1);return;
    }
    const [type,value]=id.split(':');
    if(type==='die'){
     if(!ctx.showCallouts){
      ctx.showCallouts=true;builders.buildDieCallouts();updateUI();
     }
     ctx.activeCallouts.forEach(({tag,dot,path},i)=>{
      const highlight=i===Number(value);
      tag.classList.toggle('is-selected',highlight);
      dot.setAttribute('r',highlight?'5.5':'3.2');
      path.setAttribute('stroke-width',highlight?'2.4':'1.4');
     });
     runtime.frame();return;
    }
    const kind=id==='board'?'board':value;
    const drawer=ctx.selection?.parent?.parent;
    const part=type==='drawer'?ctx.parts.find(o=>o.userData.drawer===value)
     :id==='board'&&ctx.selection?.parent?.userData.kind==='board'?ctx.selection.parent
     :kind==='cooling'&&drawer?.userData.drawer?drawer.children.find(o=>o.userData.kind===kind)
     :ctx.parts.find(o=>o.userData.kind===kind);
    if(part){ctx.selection=part;setLevel(3);}
   }
  );
 }

 function updateUI(){
  const p=ctx.currentSpec();
  const activePlan=getActiveDeployPlan();
  const macro=ctx.isMacroLevel();
  const numLvl=macro?0:ctx.level;
  ctx.platform=p.vendor;
  $$('[data-level]').forEach(b=>{
   const on=!macro&&+b.dataset.level===ctx.level;
   b.classList.toggle('active',on);
   b.setAttribute('aria-current',on?'step':'false');
  });
  $$('[data-vendor]').forEach(b=>{
   const on=b.dataset.vendor===ctx.platform;
   b.classList.toggle('active',on);
   b.setAttribute('aria-pressed',String(on));
  });
  renderModelGrid(ctx.platform);
  $('#modelpicker').hidden=false;
  $$('[data-model-key]').forEach(b=>{
   const on=b.dataset.modelKey===ctx.currentModel;
   b.classList.toggle('active',on);
   b.setAttribute('aria-pressed',String(on));
  });

  const partDetail=ctx.level===3&&ctx.selection&&!['npu','gpu'].includes(ctx.selection.userData.kind);
  $('#modulelabel').textContent=partDetail?'部件特写':p.moduleNav;
  $('#formfactor').textContent=ctx.level==='pd-overview'?'PD 分离双池全景':(ctx.level==='cluster'?'多机集群全景':p.badge);
  const source=$('#source');
  const boardSource=ctx.level>=3&&['npu','gpu'].includes(ctx.selection?.userData.kind)&&p.cardUrl;
  const dieSource=ctx.level===4&&p.chipUrl;
  const rackSource=ctx.level===0&&p.rackUrl;
  source.href=rackSource||boardSource||dieSource||ctx.server.userData.source;
  source.textContent=rackSource?'查看 48U 参考排位表 ↗':boardSource?'查看板卡规格 ↗':dieSource?'查看芯片架构 ↗':'查看厂商资料 ↗';
  $('#download').href=assetUrl(ctx.currentModel);
  $('#previous').disabled=!macro&&ctx.level===0;
  $('#next').disabled=!macro&&ctx.level===4;
  $('#next').textContent=ctx.level==='pd-overview'
   ?'钻入 P 池单机 →'
   :(ctx.level==='cluster'
    ?'钻入 Node #0 →'
    :[p.rackDesc?'抽出托盘 →':'抽出服务器 →','打开机箱 →','查看'+p.chip+' →',ctx.selection&&!['npu','gpu'].includes(ctx.selection.userData.kind)?'查看'+p.chip+' 封装 →':'透视封装晶粒 →','已至晶粒层'][numLvl]);

  $('#title').textContent=
   ctx.level==='pd-overview'?`${deploySession?.modelName||p.name} · PD 双池协同`:
   ctx.level==='cluster'?`${activePlan?.modelName||p.name} · ${activePlan?.nodeCount||2} 节点集群`:
   ctx.level===0?p.name:
   ctx.level===1?p.name:
   ctx.level===2?'整机内部结构':
   ctx.level===3?(ctx.selection?.userData.label||p.moduleNav):
   p.dieTitle;

  $('#description').textContent=ctx.level==='pd-overview'
   ?`左侧为 Prefill 池（kv_producer，${deploySession.prefill.cardId==='950pr-128g'?'950PR · analytical':MODELS[deploySession.prefill.targetModel]?.short||''}），右侧为 Decode 池（kv_consumer，${deploySession.decode.cardId==='950pr-128g'?'950PR · analytical':MODELS[deploySession.decode.targetModel]?.short||''}），中间经 ${deploySession.connector||'MooncakeConnectorV1'} RDMA 通道搬运 KV 块。点击任意一侧的机箱可查看节点内的模组与逻辑设备。`
   :(ctx.level==='cluster'
    ?`按当前部署方案展示 ${activePlan?.nodeCount||2} 台 ${p.short}。每个机箱前方的色条表示设备内存占用。点击机箱可查看该节点的 Rank 分布和逐卡预算。`
    :[
     p.rackDesc||`42U 通用教学机柜，按每 U 44.45 mm 的高度排放 ${p.slots} 台 ${p.u}U 节点。打开柜门可观察前面板，切到背面可查看供电和网络线束。`,
     p.serverDesc,
     ctx.isDeployOverlayActive()&&ctx.currentModel==='atlas-800i-a3'
      ?'为看清 16 个逻辑设备，图中将 A2、A1 两个 NPU 抽屉的模组分组摊开。每个模组对应两个逻辑 ID。点击部件列表中的抽屉，可查看上下相对的安装方式。'
      :ctx.isDeployOverlayActive()&&ctx.currentModel==='atlas-800-3000'
       ?'为对照 Rank，图中把四张 300I Duo 平铺在机箱上方。每张卡对应两个设备。单独查看转接框时可见两组上下叠放的板卡。'
       :ctx.isDeployOverlayActive()?'为看清 Rank 和显存柱，已将载板移到机箱上方。'+p.insideDesc:p.insideDesc,
     ctx.selection?.userData.description||p.insideDesc,
     p.dieDesc
    ][numLvl]);

  const connShortMap={MooncakeConnectorV1:'Mooncake V1',MooncakeLayerwiseConnector:'Mooncake LW',NixlConnector:'NIXL'};
  const factRows=(ctx.level==='pd-overview'&&deploySession?.mode==='pd'
   ?[
    ['P 池规格',`${deploySession.prefill.instanceCount}P · TP${deploySession.prefill.tp}`],
    ['D 池规格',`${deploySession.decode.instanceCount}D · TP${deploySession.decode.tp}`],
    ['连接器',connShortMap[deploySession.connector]||'Mooncake V1']
   ]
   :(ctx.level==='cluster'&&activePlan
    ?[
     ['集群节点',`${activePlan.nodeCount} 台整机`],
     ['逻辑 Ranks',`${activePlan.totalRanks} Ranks`],
     ['节点机型',`${p.short} (${p.u}U)`]
    ]
    :(ctx.level===0?p.rackFacts:p.serverFacts)));
  $('#facts').innerHTML=factRows.map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join('');

  $('#boundary').textContent=macro
   ?'节点按方案分组展示，内存色条和跨机连线表示部署预算与逻辑通信。端口分配和线缆路径需以现场配置为准。'
   :ctx.level===0
    ?p.rackDesc?'本例按 NVIDIA Mission Control 表 4 排列。其他 NVL72 机柜的高度和排位可能不同，线束与歧管按教学比例简化。'
     :'当前台数和理线方式用于比较设备尺度。可交付密度还取决于供电、散热与机房条件。'
    :p.boundary;

  $('#stagecode').textContent=ctx.level==='pd-overview'?'00 / PD DUAL-POOL':(ctx.level==='cluster'?'00 / CLUSTER':['01 / CABINET','02 / SERVER','03 / SUBASSEMBLIES','04 / MODULE','05 / SILICON'][numLvl]);
  $('#stepnote').textContent=ctx.level==='pd-overview'
   ?'点击左侧 P 池或右侧 D 池，查看对应的单机内部。'
   :(ctx.level==='cluster'
    ?'点击节点可查看机内分布，切换到“跨机互联”可观察通信路径。'
    :[
     '从一座机柜，走进计算发生的地方。',
     '观察前后面板与端口细节，再打开机箱上盖。',
     '调节展开距离，悬停或点击部件进入独立拆解。',
     ctx.selection?.userData.variant==='a3_dual'?'拖动滑杆抬起顶盖，共用冷板可在抽屉中查看。':
      ['gpu','npu'].includes(ctx.selection?.userData.kind)?'分段抬起散热器与顶盖，或继续进入封装晶粒透视。':'旋转观察部件，或从右侧列表切换到其他部件。',
     '观察计算区与内存区的关系，或播放下方的数据流示意。'
    ][numLvl]);

  const rv=$('#rearview');
  if(ctx.level==='cluster'){
   rv.hidden=false;rv.textContent='跨机互联';rv.setAttribute('aria-pressed',String(ctx.isRearView));rv.classList.toggle('active',ctx.isRearView);
  }else if(ctx.level==='pd-overview'){
   rv.hidden=false;rv.textContent='背面走廊';rv.setAttribute('aria-pressed',String(ctx.isRearView));rv.classList.toggle('active',ctx.isRearView);
  }else if(ctx.level===0){
   rv.hidden=false;rv.textContent='背面理线';rv.setAttribute('aria-pressed',String(ctx.isRearView));rv.classList.toggle('active',ctx.isRearView);
  }else if(ctx.level===1||ctx.level===2){
   rv.hidden=false;rv.textContent='机箱背面';rv.setAttribute('aria-pressed',String(ctx.isRearView));rv.classList.toggle('active',ctx.isRearView);
  }else if(ctx.level===3&&panelSide(ctx.selection)){
   rv.hidden=false;rv.textContent='部件内侧';rv.setAttribute('aria-pressed',String(ctx.isRearView));rv.classList.toggle('active',ctx.isRearView);
  }else if(ctx.level===4){
   rv.hidden=false;rv.textContent=ctx.showCallouts?'隐藏标注':'显示标注';rv.setAttribute('aria-pressed',String(ctx.showCallouts));rv.classList.toggle('active',ctx.showCallouts);
  }else{
   rv.hidden=true;rv.setAttribute('aria-pressed','false');rv.classList.remove('active');
  }

  $('#transport').hidden=ctx.level!==2&&!(ctx.level===3&&canDisassemble(ctx.selection));
  $('#spreadlabel').textContent=ctx.level===3?'拆解深度':'展开距离';
  updatePresets();

  $('#components').replaceChildren();
  if(!macro&&ctx.level>=2){
   const choices=ctx.parts.filter(o=>o.userData.label);
   for(const o of choices){
    const b=document.createElement('button');
    b.type='button';
    b.textContent=o.userData.label;
    b.classList.toggle('active',(ctx.level===3||ctx.level===4)&&o===ctx.selection);
    b.onclick=()=>{
     ctx.selection=o;
     setLevel(ctx.level===4&&['npu','gpu'].includes(o.userData.kind)?4:3);
    };
    $('#components').append(b);
   }
  }

  const wikiHost=$('#wikilinks');
  wikiHost.replaceChildren();
  for(const [slug,label] of p.wiki||[]){
   const a=document.createElement('a');
   a.href=`/#/wiki/${slug}`;
   a.textContent=`↗ ${label}`;
   a.onclick=e=>{
    e.preventDefault();
    if(typeof opts?.onNavigate==='function'){
     opts.onNavigate(`/wiki/${slug}`);
    }else{
     window.location.hash=`#/wiki/${slug}`;
    }
   };
   wikiHost.append(a);
  }

  $('#status').textContent=ctx.level==='pd-overview'
   ?`${deploySession?.modelName||p.name} · PD 双池全景`
   :(ctx.level==='cluster'
    ?`${activePlan?.modelName||p.name} · ${activePlan?.nodeCount||2} 机集群全景`
    :`${p.name} · ${['整柜','整机','内部','部件','晶粒'][numLvl]}`);
  rootEl.dataset.level=String(ctx.level);
  rootEl.dataset.platform=ctx.platform;
  rootEl.dataset.model=ctx.currentModel;
  hud.updateDeployBanner();
  runtime.invalidateStageLayoutMetrics?.();
  builders.invalidateCalloutMetrics?.();
  deployMacro.invalidateLabelSizes?.();
  hud.updateDeployPanelSummary();
  hud.updateDeployShardCard();
  hud.renderDieFlowUI();
  updateDiagram(p);
 }

 const dieFlowPlayBtn=$('#dieflowplay');
 if(dieFlowPlayBtn)dieFlowPlayBtn.onclick=()=>{
  if(ctx.dieFlowMode==='off')return;
  ctx.dieFlowPlaying=!ctx.dieFlowPlaying;
  if(ctx.dieFlowPlaying&&ctx.dieFlowPhase>=1)ctx.dieFlowPhase=0;
  ctx.dieFlowLastTs=0;
  hud.renderDieFlowUI();
  runtime.invalidate();
 };
 const dieFlowScrubEl=$('#dieflowscrub');
 if(dieFlowScrubEl)dieFlowScrubEl.oninput=e=>{
  if(ctx.dieFlowMode==='off')return;
  ctx.dieFlowPlaying=false;
  ctx.dieFlowLastTs=0;
  ctx.dieFlowPhase=Math.max(0,Math.min(1,Number(e.target.value)/100));
  const playBtn=$('#dieflowplay');
  if(playBtn)playBtn.textContent='播放';
  builders.updateDieFlowFrame(ctx.dieFlowPhase);
  runtime.invalidate();
 };

 $('#next').onclick=()=>{
  if(ctx.level==='pd-overview'){enterDeployPoolSingleNode('prefill',0);return;}
  if(ctx.level==='cluster'){enterDeployClusterNode(ctx.selectedDeployNode);return;}
  if(ctx.level===2)builders.defaultModule();
  if(ctx.level===3&&!['npu','gpu'].includes(ctx.selection?.userData.kind))builders.defaultModule();
  setLevel(Math.min(ctx.level+1,4));
 };
 $('#previous').onclick=()=>{
  if(ctx.isMacroLevel())return;
  if(ctx.level===2&&deploySession&&(deploySession.mode==='pd'||deploySession.pool.nodeCount>1)){
   enterMacroOverview();
   return;
  }
  setLevel(Math.max(ctx.level-1,0));
 };
 $$('[data-level]').forEach(b=>b.onclick=()=>{
  const targetLevel=+b.dataset.level;
  if((targetLevel===4||(targetLevel===3&&ctx.level!==3))&&!['npu','gpu'].includes(ctx.selection?.userData.kind))builders.defaultModule();
  setLevel(targetLevel);
 });
 $$('[data-vendor]').forEach(b=>b.onclick=()=>{
  const v=b.dataset.vendor;
  if(ctx.isMacroLevel())ctx.level=0;
  loadModel(v==='nvidia'?lastNvidiaModel:lastAscendModel);
 });
 $('#spread').oninput=e=>setSpread(+e.target.value);
 $('#reset').onclick=()=>runtime.frame();
 $('#top').onclick=()=>runtime.frame({view:'top',immediate:true});
 $('#rearview').onclick=()=>{
  if(ctx.level===4){
   ctx.showCallouts=!ctx.showCallouts;
   builders.buildDieCallouts();
   updateUI();
   runtime.invalidate();
   return;
  }
  if(ctx.level===3&&!panelSide(ctx.selection))return;
  runtime.frame({view:ctx.isRearView?'front':'rear'});
 };
 $('#rotate').onclick=()=>{
  runtime.controls.autoRotate=!runtime.controls.autoRotate;
  runtime.invalidate();
  $('#rotate').setAttribute('aria-pressed',String(runtime.controls.autoRotate));
 };

 const onPointerDown=e=>{down=[e.clientX,e.clientY];};
 const onPointerMove=e=>{
  if(ctx.viewerDisposed||!ctx.ready||down)return;
  if(ctx.isMacroLevel()){
   const hit=runtime.raycastMacroAt(e);
   const changed=deployMacro.setHoverEntry(hit);
   const pill=$('#hover-pill');
   if(hit){
    runtime.renderer.domElement.style.cursor='pointer';
    if(pill){
     const rect=$('#stage').getBoundingClientRect();
     pill.textContent=hit.hoverText;
     pill.style.left=`${e.clientX-rect.left}px`;
     pill.style.top=`${e.clientY-rect.top}px`;
     pill.hidden=false;
    }
   }else{
    runtime.renderer.domElement.style.cursor='';
    if(pill)pill.hidden=true;
   }
   if(changed)runtime.invalidate();
   return;
  }
  if(ctx.level!==2)return;
  const dr=runtime.raycastDeployRank(e);
  const activePlan=getActiveDeployPlan();
  if(dr){
   setHover(dr.part,e.clientX,e.clientY);
   const pill=$('#hover-pill');
   if(pill&&activePlan){
    const sub=activePlan.diesPerSlot>1?` · ${activePlan.dieWord} ${dr.deviceIndex}`:'';
    pill.textContent=`Rank ${dr.rank} (${dr.part?.userData.label||'NPU'}${sub}) · 点击查看单卡切分`;
    pill.hidden=false;
   }
   return;
  }
  setHover(runtime.raycastPart(e),e.clientX,e.clientY);
 };
 const onPointerLeave=()=>{clearHover();deployMacro.clearHover();};
 const onPointerUp=e=>{
  const start=down;
  down=null;
  if(ctx.viewerDisposed||!ctx.ready||!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>5)return;
  if(ctx.isMacroLevel()){
   const hit=runtime.raycastMacroAt(e);
   if(hit){
    if(hit.kind==='node')enterDeployClusterNode(hit.nodeIdx);
    else if(hit.kind==='pool')enterDeployPoolSingleNode(hit.poolRole,0);
   }
   return;
  }
  if(ctx.level!==2)return;
  const dr=runtime.raycastDeployRank(e);
  if(dr){
   selectDeployRank(ctx.selectedDeployRank===dr.rank?null:dr.rank);
   return;
  }
  const picked=runtime.raycastPart(e);
  if(picked){
   ctx.selection=picked;
   setLevel(3);
  }
 };
 runtime.renderer.domElement.addEventListener('pointerdown',onPointerDown,{signal});
 runtime.renderer.domElement.addEventListener('pointermove',onPointerMove,{signal});
 runtime.renderer.domElement.addEventListener('pointerleave',onPointerLeave,{signal});
 runtime.renderer.domElement.addEventListener('pointerup',onPointerUp,{signal});

 runtime.resize();
 runtime.camera.position.set(24.5,21.5,35.5);
 runtime.controls.target.set(0,9.2,0);

 const retryLoad=document.createElement('button');
 retryLoad.textContent='重试加载';
 retryLoad.hidden=true;
 $('#loading').append(retryLoad);

 ctx.isCurrentModelLoad=seq=>seq===modelLoadSeq;

 async function loadModel(nextKey){
  if(ctx.viewerDisposed||!MODELS[nextKey])return;
  const needed=new Set([rackKey(nextKey),nextKey]);
  if(deploySession?.mode==='pd'&&(ctx.level==='pd-overview'||entry.get('level')==='pd-overview')){
   if(MODELS[deploySession.prefill.targetModel])needed.add(deploySession.prefill.targetModel);
   if(MODELS[deploySession.decode.targetModel])needed.add(deploySession.decode.targetModel);
  }
  ctx.activeLoadNeeded=new Set(needed);
  const cached=[...needed].every(k=>Boolean(ctx.templates[k]));
  if(ctx.ready&&nextKey===ctx.currentModel&&cached)return;
  const request=++modelLoadSeq;
  runtime.cancelFirstFrame();
  const loadingEl=$('#loading');
  ctx.ready=false;
  if(loadingDelayTimer){clearTimeout(loadingDelayTimer);loadingDelayTimer=0;}
  if(!cached){
   const showLoading=()=>{
    if(ctx.viewerDisposed||request!==modelLoadSeq)return;
    loadingEl.dataset.mode=hasLoadedOnce?'switching':'initial';
    loadingEl.hidden=false;
    $('#loading b').textContent=hasLoadedOnce?'正在切换硬件':'正在载入硬件';
    $('#loading span').textContent=MODELS[nextKey].name;
    retryLoad.hidden=true;
   };
   if(hasLoadedOnce){
    loadingDelayTimer=setTimeout(()=>{loadingDelayTimer=0;showLoading();},90);
   }else{
    showLoading();
   }
  }
  try{
   if(!cached)await Promise.all([...needed].map(k=>runtime.loadTemplate(k)));
   if(ctx.viewerDisposed||request!==modelLoadSeq)return;
   if(loadingDelayTimer){clearTimeout(loadingDelayTimer);loadingDelayTimer=0;}
   for(const k of needed)runtime.touchTemplateLru(k);
   runtime.evictViewerTemplates(needed);
   ctx.currentModel=nextKey;
   if(MODELS[nextKey].vendor==='ascend')lastAscendModel=nextKey;
   else lastNvidiaModel=nextKey;
   ctx.platform=MODELS[nextKey].vendor;
   rebuild();
   const useRear=pendingRearView;
   pendingRearView=false;
   if(useRear&&(ctx.isMacroLevel()||ctx.level<=2)){
    runtime.frame({view:'rear',immediate:true});
   }
   ctx.ready=true;
   hasLoadedOnce=true;
   delete loadingEl.dataset.mode;
   loadingEl.hidden=true;
   if(pendingNavigationParams){
    const queued=pendingNavigationParams;
    pendingNavigationParams=null;
    syncNavigation(queued);
    if(request!==modelLoadSeq||!ctx.ready)return;
   }
   runtime.renderer.render(runtime.scene,runtime.camera);
   if(!opts.embedded)window.__wholeReady=true;
   runtime.afterFirstDraw(request);
  }catch(error){
   if(ctx.viewerDisposed||request!==modelLoadSeq)return;
   if(loadingDelayTimer){clearTimeout(loadingDelayTimer);loadingDelayTimer=0;}
   loadingEl.dataset.mode='error';
   loadingEl.hidden=false;
   $('#loading b').textContent='模型载入失败';
   $('#loading span').textContent=error.message;
   retryLoad.hidden=false;
   retryLoad.onclick=()=>loadModel(nextKey);
   ctx.ready=false;
   if(opts.embedded)opts.onModelError?.();
   else notifyReadyOnce();
   console.error(error);
  }
 }

 function draw(now){
  if(ctx.viewerDisposed)return false;
  const targetAngle=ctx.doorOpen?-Math.PI*.42:0;
  if(ctx.doorMotion){
   const t=Math.min((now-ctx.doorMotion.start)/650,1);
   ctx.doorAngle=THREE.MathUtils.lerp(ctx.doorMotion.from,targetAngle,1-(1-t)**3);
   if(t===1)ctx.doorMotion=null;
   runtime.renderer.shadowMap.needsUpdate=true;
  }else ctx.doorAngle=targetAngle;
  if(ctx.cabinetDoor)ctx.cabinetDoor.rotation.y=ctx.doorAngle;
  if(ctx.animation){
   const t=Math.min((performance.now()-ctx.animation.start)/820,1),s=t*t*(3-2*t);
   const {from,to,fromT,toT}=ctx.animation;
   const mix=k=>THREE.MathUtils.lerp(from[k],to[k],s);
   runtime.controls.target.lerpVectors(fromT,toT,s);
   runtime.camera.position.setFromSphericalCoords(mix('radius'),mix('phi'),mix('theta')).add(runtime.controls.target);
   if(t===1)ctx.animation=null;
  }
  const changed=runtime.controls.update();
  const flowActive=ctx.level===4&&ctx.dieFlowMode!=='off'&&ctx.dieFlowEntries.length>0;
  if(flowActive&&ctx.dieFlowPlaying&&!document.hidden){
   const dt=ctx.dieFlowLastTs?Math.min(80,Math.max(0,now-ctx.dieFlowLastTs)):0;
   ctx.dieFlowLastTs=now;
   ctx.dieFlowPhase=(ctx.dieFlowPhase+dt/6400)%1;
   builders.updateDieFlowFrame(ctx.dieFlowPhase);
  }else{
   ctx.dieFlowLastTs=0;
  }
  const macroAnimating=ctx.isMacroLevel()&&deployMacro.hasAnimation&&!reduceMotion&&!document.hidden;
  if(macroAnimating){
   const dtSec=ctx.macroAnimLastTs?Math.min(0.08,Math.max(0,(now-ctx.macroAnimLastTs)/1000)):0;
   ctx.macroAnimLastTs=now;
   deployMacro.tick(dtSec,false);
  }else{
   ctx.macroAnimLastTs=0;
  }
  if(ctx.level===4&&ctx.showCallouts)builders.projectCallouts();
  if(ctx.isMacroLevel())deployMacro.projectLabels();
  else if(ctx.level===2)overlay.projectDeployLabels();
  runtime.renderer.render(runtime.scene,runtime.camera);
  return Boolean(ctx.animation||ctx.doorMotion||runtime.controls.autoRotate||changed||macroAnimating||(flowActive&&ctx.dieFlowPlaying&&!document.hidden));
 }

 function setTheme(nextTheme){
  if(ctx.viewerDisposed)return;
  ctx.currentTheme=nextTheme==='basalt'?'basalt':'porcelain';
  const isBasalt=ctx.currentTheme==='basalt';
  const themeChanging=Boolean(rootEl.dataset.theme&&rootEl.dataset.theme!==ctx.currentTheme);
  if(themeChanging)rootEl.classList.add('is-theme-switching');
  rootEl.dataset.theme=ctx.currentTheme;
  rootEl.style.colorScheme=isBasalt?'dark':'light';
  if(themeChanging){
   const clearSwitch=()=>rootEl.classList.remove('is-theme-switching');
   if(typeof requestAnimationFrame==='function'){
    requestAnimationFrame(()=>requestAnimationFrame(clearSwitch));
   }else{
    setTimeout(clearSwitch,0);
   }
  }
  runtime.applyStageTheme(ctx.currentTheme);
  builders.updateDieCalloutTheme(ctx.currentTheme);
  resources.applyTheme(ctx.currentTheme);
  deployMacro.setTheme(ctx.currentTheme);
  runtime.invalidate(false);
 }
 setTheme(ctx.currentTheme);

 const syncFromHostTheme=()=>{
  const attr=typeof document!=='undefined'?document.documentElement?.dataset?.theme:undefined;
  if(attr==='basalt'||attr==='porcelain')setTheme(attr);
 };
 if(typeof window!=='undefined'&&typeof window.addEventListener==='function'){
  window.addEventListener('infer-theme-change',syncFromHostTheme,{signal});
 }
 let themeObserver=null;
 if(typeof MutationObserver==='function'&&typeof document!=='undefined'&&document.documentElement){
  themeObserver=new MutationObserver(syncFromHostTheme);
  themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
 }

 function onPageHide(e){if(!e.persisted)disposeViewer();}

 function disposeViewer(){
  if(ctx.viewerDisposed)return;
  ctx.viewerDisposed=true;
  ctx.ready=false;
  modelLoadSeq+=1;
  abortController.abort();
  themeObserver?.disconnect();
  themeObserver=null;
  if(loadingDelayTimer){clearTimeout(loadingDelayTimer);loadingDelayTimer=0;}
  deployMacro.dispose();
  const sharedTex=resources.proceduralTextures;
  disposeGroup(cabinetRoot,false,sharedTex);
  disposeGroup(serverRoot,false,sharedTex);
  disposeGroup(guideRoot,false,sharedTex);
  disposeGroup(focusRoot,false,sharedTex);
  disposeGroup(overlayRoot,false,sharedTex);
  disposeGroup(dieFlowRoot,false,sharedTex);
  builders.resetGuides();
  ctx.dieFlowEntries=[];
  ctx.dieFlowSpec=null;
  ctx.dieFlowPlaying=false;
  ctx.dieFlowLastTs=0;
  overlay.clearDeployLabels();
  overlay.removeDeployShardStyles();
  hud.dispose();
  ctx.selectedDeployRank=null;
  ctx.deployColEntries=[];ctx.deployArcEntries=[];ctx.deployRearExits=[];
  ctx.activeDeployPartSet=new Set();ctx.deployPickables=[];
  runtime.dispose();
  resources.dispose();
  styleEl?.remove();
  rootEl.remove();
  if(window.__viewer===viewerApi){
   window.__wholeReady=false;
   delete window.__viewer;
  }
 }
 window.addEventListener('pagehide',onPageHide,{signal});

 const viewerApi={
  dispose:disposeViewer,
  setTheme,
  get envRT(){return runtime.envRT;},
  get rendererMemory(){return runtime.renderer.info.memory;},
  get cameraPosition(){return runtime.camera.position.toArray();},
  get animationActive(){return Boolean(ctx.animation);},
  get dieFlowMode(){return ctx.dieFlowMode;},
  get dieFlowPhase(){return ctx.dieFlowPhase;},
  get dieFlowPlaying(){return ctx.dieFlowPlaying;},
  get level(){return ctx.level;},
  get selectedDeployNode(){return ctx.selectedDeployNode;},
  get activeDeployPoolRole(){return activeDeployPoolRole;},
  selectDeployNode,
  enterMacroOverview,
  enterDeployClusterNode,
  enterDeployPoolSingleNode,
  setDieFlow(mode,phase,playing){
   if(mode!==undefined&&DIE_FLOW_MODES.includes(mode)){ctx.dieFlowMode=mode;builders.rebuildDieFlow();}
   if(typeof playing==='boolean'){ctx.dieFlowPlaying=playing;ctx.dieFlowLastTs=0;}
   if(typeof phase==='number'&&Number.isFinite(phase)){ctx.dieFlowPhase=phase>=1?1:((phase%1)+1)%1;builders.updateDieFlowFrame(ctx.dieFlowPhase);}
   hud.renderDieFlowUI();
   runtime.renderer.render(runtime.scene,runtime.camera);
  }
 };

 function updateDeployment(params,rank){
  if(ctx.viewerDisposed)return false;
  const previous=entry;
  entry=params;
  const next=parseDeployParam(params.get('deploy'));
  if(!next){entry=previous;return false;}
  const role=next.mode==='pd'?(params.get('pool')==='decode'?'decode':'prefill'):'single';
  const changed=previous.get('deploy')!==params.get('deploy')||previous.get('customModel')!==params.get('customModel')||activeDeployPoolRole!==role;
  const previousNode=ctx.selectedDeployNode;
  const previousRank=ctx.selectedDeployRank;
  deploySession=next;
  activeDeployPoolRole=role;
  const plan=getActiveDeployPlan();
  ctx.selectedDeployRank=Math.max(0,Math.min(rank,plan.totalRanks-1));
  ctx.selectedDeployNode=Math.floor(ctx.selectedDeployRank/plan.ranksPerNode);
  if(!ctx.ready)return true;
  const macro=ctx.isMacroLevel();
  const missingPdTpl=
   next.mode==='pd'&&
   (macro||params.get('level')==='pd-overview')&&
   (!ctx.templates[next.prefill.targetModel]||!ctx.templates[next.decode.targetModel]);
  if(changed||previousNode!==ctx.selectedDeployNode||missingPdTpl){
   if(macro)ctx.level=next.mode==='pd'?'pd-overview':plan.nodeCount>1?'cluster':2;
   if(ctx.currentModel!==plan.targetModel||missingPdTpl)loadModel(plan.targetModel);
   else if(macro)applyLevel();
   else if(ctx.level===2){
    overlay.buildDeployOverlay();
    overlay.updateDeployOverlayPositions();
    updateUI();
    if(opts.embedded&&ctx.deploymentLayer!=='placement')runtime.frame({keepDirection:true});
   }else applyLevel();
  }else if(previousRank!==ctx.selectedDeployRank){
   hud.updateDeployBanner();
   hud.updateDeployPanelSummary();
   hud.updateDeployShardCard();
  }
  overlay.syncDeploySelectionVisuals();
  runtime.invalidate(true);
  return true;
 }

 function showLevel(next,levelOpts){
  if(!ctx.ready)return;
  if((next===3||next===4)&&ctx.selectedDeployRank!==null){
   ctx.selection=ctx.deployColEntries.find(c=>c.active&&c.rank===ctx.selectedDeployRank)?.part||ctx.selection;
  }
  if(next==='cluster'||next==='pd-overview')void enterMacroOverview(levelOpts);
  else setLevel(next);
 }

 function setDeploymentLayer(next){
  if(!opts.embedded||ctx.deploymentLayer===next||!['placement','memory','communication'].includes(next))return;
  ctx.deploymentLayer=next;
  rootEl.dataset.layer=next;
  if(!ctx.isDeployOverlayActive())return;
  for(const item of ctx.deployColEntries)item.colGroup.visible=next==='memory';
  overlay.updateDeployOverlayPositions();
  runtime.frame({keepDirection:true});
  runtime.invalidate();
 }

 function syncNavigation(params){
  if(ctx.viewerDisposed||!(params instanceof URLSearchParams))return false;
  const rawVendor=params.get('vendor');
  if((rawVendor==='ascend'||rawVendor==='nvidia')&&rawVendor!==ctx.platform){
   return false;
  }
  if(!ctx.ready){
   pendingNavigationParams=new URLSearchParams(params);
   return true;
  }
  const hasDeploy=Boolean(params.get('deploy'));
  if(hasDeploy){
   const rawRank=params.get('rank');
   const parsedRank=rawRank!==null&&/^\d+$/.test(rawRank)?Number(rawRank):(ctx.selectedDeployRank??0);
   if(!updateDeployment(new URLSearchParams(params),parsedRank)){
    return false;
   }
   if(!ctx.ready){
    pendingNavigationParams=new URLSearchParams(params);
    return true;
   }
   const rawNode=params.get('node');
   if(rawNode!==null&&/^\d+$/.test(rawNode)){
    const nodeIdx=Number(rawNode);
    if(nodeIdx!==ctx.selectedDeployNode)selectDeployNode(nodeIdx);
   }
  }else if(deploySession){
   return false;
  }else{
   const rawModel=params.get('model');
   if(rawModel&&MODELS[rawModel]&&rawModel!==ctx.currentModel){
    pendingNavigationParams=new URLSearchParams(params);
    loadModel(rawModel);
    return true;
   }
  }
  entry=new URLSearchParams(params);
  const rawLevel=params.get('level');
  const wantRearParam=params.get('rear')==='1';
  let enteredMacro=false;
  if(rawLevel==='cluster'||rawLevel==='pd-overview'){
   if(ctx.level!==rawLevel){
    enteredMacro=true;
    showLevel(rawLevel,{rear:wantRearParam});
   }
  }else if(rawLevel!==null&&/^[0-4]$/.test(rawLevel)){
   const nextLv=Number(rawLevel);
   if(ctx.level!==nextLv)showLevel(nextLv);
  }
  const wantRear=wantRearParam&&(ctx.isMacroLevel()||(typeof ctx.level==='number'&&ctx.level<=2));
  if(!enteredMacro&&wantRear!==ctx.isRearView){
   runtime.frame({view:wantRear?'rear':'front'});
  }
  if(ctx.level===4){
   const rawFlow=params.get('flow');
   const nextFlow=rawFlow&&DIE_FLOW_MODES.includes(rawFlow)?rawFlow:'off';
   if(nextFlow!==ctx.dieFlowMode)setDieFlowMode(nextFlow);
  }
  runtime.invalidate(true);
  return true;
 }

 loadModel(ctx.currentModel);
 if(!opts.embedded)window.__viewer=viewerApi;
 return {
  setTheme,
  dispose:disposeViewer,
  updateDeployment,
  syncNavigation,
  selectRank:rank=>selectDeployRank(rank,false),
  showLevel,
  setDeploymentLayer,
  resetView:()=>runtime.frame(),
  zoom:factor=>runtime.zoom(factor)
 };
}
