import * as THREE from 'three';
import {SUPERPODS,cabinetRow,podLocation} from './superpod-catalog.js';
import {buildSuperpod,locateDevice,renderSuperpod} from './superpod.js';
import {beginExtraction} from './pod-extraction.js';
import {buildPodComputer} from './pod-computer.js';
import {describePodComputer,detailDestination,moduleId,podComputerDiagram,renderCabinetControls,showReferences,updateChipPath,updateExtraction} from './pod-inspector.js';
import {A3_FABRIC,buildA3Cabinet,buildA3Supernode} from './a3-supernode.js';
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
import {describeModel,MODELS,viewerDeployment} from './model-catalog.js';
import {createFocusLabels} from './part-focus.js';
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
 let deploySession=viewerDeployment(parseDeployParam(entry.get('deploy')));
 let activeDeployPoolRole=deploySession?.mode==='pd'?(entry.get('pool')==='decode'?'decode':'prefill'):'single';

 function getActiveDeployPlan(){
  if(!deploySession)return null;
  if(deploySession.mode==='pd')return activeDeployPoolRole==='decode'?deploySession.decode:deploySession.prefill;
  return deploySession.pool;
 }

 const initialPlan=getActiveDeployPlan();
 const requestedVendor=entry.get('vendor')==='ascend'?'ascend':entry.get('vendor')==='nvidia'?'nvidia':(initialPlan||SITE?'ascend':'nvidia');
 const requestedModel=entry.get('model')==='ascend-950dt'&&initialPlan?.cardId==='950pr-128g'
  ?initialPlan.targetModel
  :!initialPlan&&!opts.embedded&&entry.get('model')==='atlas-800i-a3-384'?'atlas-800i-a3'
  :!initialPlan&&!opts.embedded&&entry.get('model')==='atlas-950'?'ascend-950dt'
  :entry.get('model')||(initialPlan&&requestedVendor!=='nvidia'?initialPlan.targetModel:null);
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
  localSpread:.65,
  plate:null,
  pod:null,
  drill:null,
  get cpuBlade(){return ctx.drill?.blade==='cpu';},
  get viewingExampleServer(){return Boolean(podBack);},
  get componentKey(){return ctx.drill?.spec.componentModel??ctx.currentModel;},
  activeAcu:null,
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
  currentSpec:()=>ctx.drill?describePodComputer(ctx.drill,ctx.server.userData):describeModel(ctx.currentModel,ctx.server.userData,getActiveDeployPlan()),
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
 const focusLabels=createFocusLabels(ctx,jump=>{
  if(!ctx.ready||!jump)return;
  if(jump.part){
   ctx.selection=jump.part;
   setLevel(3);
  }else if(jump.pair!==undefined)choosePair(jump.pair);
  else if(jump.device!==undefined&&ctx.pod){
   selectRackDevice(jump.device,false,jump.blade);
   extractDevice();
  }
 });
 let localMotion=null;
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
   btn.onclick=()=>chooseModel(keyName);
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
       o.userData.ownGeo??=false;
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
  if(ctx.level===1||ctx.level===2)builders.positionServer(ctx.spread);
  builders.rebuildGuides();
  overlay.updateDeployOverlayPositions();
  if(ctx.focused&&(ctx.level===3||ctx.level===4))builders.positionFocus(ctx.localSpread);
 }

 function syncSpread(){
  const val=ctx.level===3?ctx.localSpread:ctx.spread;
  $('#spread').value=String(val);
  $('#amount').textContent=Math.round(val*100)+'%';
 }

 function setSpread(val,animate=false){
  localMotion=null;
  if(ctx.level===3){
   if(animate&&!reduceMotion&&Math.abs(val-ctx.localSpread)>.02){
    localMotion={start:performance.now(),from:ctx.localSpread,to:val};
    runtime.invalidate();
    return;
   }
   ctx.localSpread=val;
  }else ctx.spread=val;
  syncSpread();
  applySpread();
 }

 function choosePair(index,source){
  if(!ctx.plate)return;
  localMotion=null;
  ctx.plate.choose(index,source);
  ctx.activeAcu=ctx.plate.source;
  if(index>=0&&ctx.localSpread<.08)ctx.localSpread=.85;
  applySpread();
  updateUI();
  focusLabels.reset();
 }

 function updatePlateSwitch(){
  const el=$('#local-switch');
  el.hidden=!ctx.plate;
  if(!ctx.plate){
   el.replaceChildren();
   return;
  }
  const {pairs,selected,onlyPlate}=ctx.plate;
  if(!el.children.length){
   for(const [i,name] of ['仅冷板',...pairs.map(pair=>pair.title)].entries()){
    const button=document.createElement('button');
    button.type='button';
    button.textContent=name;
    button.onclick=()=>choosePair(i-1);
    el.append(button);
   }
  }
  const chosen=onlyPlate?0:pairs.indexOf(selected)+1;
  [...el.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===chosen)));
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
  const shared=ctx.selection?.userData.variant==='a3_dual'||ctx.selection?.userData.sharedCooling;
  const items=ctx.level===2?[['收拢',0],['标准',.65],['全展开',1]]:
   ctx.plate?[['合拢',0],['拆开',1]]:
   shared?[['合拢',0],['开盖看晶粒',1]]:
   ['npu','gpu'].includes(kind)?[['合拢',0],['抬散热器',.55],['开盖看晶粒',1]]:
   [['复位',0],[kind==='cpu'?'抬起散热器':'分离部件',1]];
  for(const [lbl,val] of items){
   const b=document.createElement('button');
   b.type='button';
   b.textContent=lbl;
   b.onclick=()=>setSpread(val,true);
   host.append(b);
  }
  if(ctx.level===3&&shared&&ctx.selection.parent.userData.pair){
   const b=document.createElement('button');
   b.type='button';
   b.textContent='共用冷板';
   b.onclick=()=>{ctx.selection=ctx.selection.parent;setLevel(3);};
   host.append(b);
  }else if(ctx.level===3&&(shared||['A1','A2'].includes(ctx.selection.userData.drawer))){
   const drawer=shared?ctx.selection.parent.parent:ctx.selection;
   const cooling=drawer.children.find(o=>o.userData.kind==='cooling');
   if(cooling){
    const b=document.createElement('button');
    b.type='button';
    b.textContent='共用冷板';
    b.onclick=()=>{ctx.selection=cooling;setLevel(3);};
    host.append(b);
   }
  }
 }

 // Only a drill owns a temporary liquid-cooled node. Keep the original
 // single-server assembly and its selection intact while visiting another
 // product. Template geometry is shared and is released by the LRU.
 function releaseComputer(){
  if(!ctx.drill)return;
  const {host,selection,active,spread}=ctx.drill.restore;
  clearHover();
  serverRoot.remove(ctx.server);
  disposeGroup(focusRoot);
  disposeGroup(ctx.server);
  ctx.focused=null;
  ctx.plate=null;
  ctx.drill=null;
  ctx.server=host;
  ctx.selection=selection;
  ctx.activeAcu=active;
  ctx.spread=spread;
  if(host){
   host.visible=true;
   builders.collect();
  }else{
   ctx.parts=[];
   ctx.pickables=[];
  }
 }
 function mountComputer(drill){
  const computer=buildPodComputer(drill.spec,ctx.templates[drill.spec.componentModel],resources,drill.blade);
  clearHover();
  releaseComputer();
  drill.restore={host:ctx.server,selection:ctx.selection,active:ctx.activeAcu,spread:ctx.spread};
  if(ctx.server)ctx.server.visible=false;
  ctx.drill=drill;
  ctx.activeAcu=null;
  ctx.selection=null;
  ctx.server=configure(computer,true);
  ctx.server.position.y=.23;
  serverRoot.add(ctx.server);
  ctx.level=drill.level;
  ctx.spread=.65;
  builders.collect();
  ctx.selection=ctx.parts.find(o=>moduleId(o)===drill.module);
  builders.defaultModule();
  ctx.activeAcu=ctx.selection;
  applyLevel();
 }
 function extractDevice(level=1,module,blade=ctx.pod?.blade){
  const pod=ctx.pod;
  if(!pod?.selected||pod.selected.type!=='compute'||!ctx.ready)return;
  if(!pod.spec){setLevel(level);return;}
  const index=Math.max(0,pod.devices.indexOf(pod.device));
  const chip=module??(pod.blade===blade?pod.module:undefined)??1;
  const drill={spec:pod.spec,blade,selected:pod.selected,device:pod.devices[index],index,level,module:chip};
  loadModel(ctx.currentModel,pod.key,drill);
 }
 function backToRack(row=false){
  if(ctx.drill){
   const {spec,selected,index,blade}=ctx.drill;
   const module=moduleId(ctx.plate?.source||ctx.activeAcu);
   openPod(spec.key,row?null:selected,{rack:selected.index,index,blade,module});
  }else if(podBack){
   const selected=row?null:{type:'compute',index:Math.floor(podBack.node/3)};
   openPod(exampleKey,selected);
  }
 }

 let podBack=null;
 const exampleKey='atlas-800i-a3';
 const exampleRoute='atlas-800i-a3-384';
 function podFromRoute(raw){
  if(opts.embedded||deploySession)return null;
  return raw===exampleRoute?exampleKey:Object.hasOwn(SUPERPODS,raw)?raw:null;
 }

 // The shared frame passes only common model/level/flow options.
 // Read the hardware page's own position fields only for this exact
 // supernode, never for embedded or deployment viewers.
 function withPodLocation(params){
  if(!window.location.hash.startsWith('#/hardware?'))return params;
  const own=new URLSearchParams(window.location.hash.split('?')[1]);
  if(own.get('model')!==params.get('model')||own.has('deploy'))return params;
  const merged=new URLSearchParams(params);
  for(const k of ['rack','device','module','plane','blade','processor']){
   if(!merged.has(k)&&own.has(k))merged.set(k,own.get(k));
  }
  return merged;
 }

 function canShowPod(){
  return ctx.level===0&&ctx.currentModel===exampleKey&&!opts.embedded&&!deploySession;
 }

 function closePod(keepRack=false){
  if(!ctx.pod)return;
  cabinetRoot.remove(ctx.pod.root);
  if(!keepRack)disposeGroup(ctx.pod.root);
  ctx.pod=null;
  for(const child of cabinetRoot.children)child.visible=true;
 }

 function syncPodControls(){
  const node=ctx.pod.node+1, plane=ctx.pod.plane+1;
  const rack=Math.ceil(node/3), unit=(node-1)%3*10+1;
  $('#pod-node').value=String(node-1);
  $('#pod-plane').value=String(plane-1);
  $('#next').textContent='查看第 '+node+' 台服务器 →';
  if(ctx.pod.selected){
   $('#title').textContent='800I A3 · 计算柜 '+String(rack).padStart(2,'0');
   $('#formfactor').textContent='42U · 第 '+node+' 台';
   $('#description').textContent='本柜有三台 10U 服务器。第 '+node+' 台位于 '+unit+'–'+(unit+9)+' U，返回整排可继续查看第 '+plane+' 个平面的连线。';
   $('#previous').textContent='返回整排';
   $('#rack-device').value=String((node-1)%3);
   $('#stagecode').textContent='800I A3 / '+rack+' 柜';
   $('#stepnote').textContent='服务器 '+node+' · '+unit+'–'+(unit+9)+' U';
  }else{
   $('#description').textContent='两侧共 48 台 10U 服务器，中间是 56 台灵衢设备。选中第 '+rack+' 柜的第 '+node+' 台服务器，橙框标出第 '+plane+' 个平面的 8 台设备。';
   $('#pod-cabinet').textContent='查看第 '+rack+' 柜';
  }
  runtime.invalidate();
 }

 function selectPod({node=ctx.pod.node,plane=ctx.pod.plane}){
  ctx.pod.select(node,plane);
  syncPodControls();
 }

 function openPod(key,selected=null,position=null){
  if(opts.embedded||deploySession||ctx.viewerDisposed)return;
  releaseComputer();
  if(key===exampleKey&&(!ctx.server||ctx.currentModel!==exampleKey)){
   loadModel(exampleKey,exampleKey);
   return;
  }
  const previous=position??(ctx.pod?.key===exampleKey?{node:ctx.pod.node,plane:ctx.pod.plane}:podBack);
  closePod();
  ctx.level=0;
  if(key===exampleKey){
   for(const [id,count] of [['#pod-node',A3_FABRIC.servers],['#pod-plane',A3_FABRIC.planes]]){
    const select=$(id);
    if(!select.options.length){
     for(let i=0;i<count;i++)select.add(new Option(String(i+1),String(i)));
    }
   }
   const build=selected?buildA3Cabinet:buildA3Supernode;
   ctx.pod=build(ctx.templates[exampleKey],ctx.templates.cabinet,resources,previous,selected);
  }else{
   ctx.pod=buildSuperpod(SUPERPODS[key],resources,selected);
   ctx.pod.resume=position;
  }
  for(const child of cabinetRoot.children)child.visible=false;
  cabinetRoot.add(ctx.pod.root);
  applyLevel();
  if(ctx.pod.resume&&selected?.type==='compute'&&selected.index===position.rack){
   selectRackDevice(position.index,true,position.blade);
   ctx.pod.module=position.module;
  }
 }

 function focusRack(type,index){
  const pod=ctx.pod;
  if(!pod)return;
  // Retain only identifiers across scene disposal. Explicit cabinet picks
  // take precedence, even when the selected cabinet is the first one.
  const resume=pod.spec&&pod.selected?.type==='compute'
   ? {rack:pod.selected.index,index:pod.devices.indexOf(pod.device),blade:pod.blade,module:pod.module}
   : pod.resume;
  const rack=index??(type==='compute'?resume?.rack:0)??0;
  openPod(pod.key,type==='row'?null:{type,index:rack},resume);
 }
 function exampleCabinet(){
  focusRack('compute',Math.floor(ctx.pod.node/3));
 }

 function selectRackDevice(index,fromMenu=false,blade="npu"){
  if(!ctx.pod?.selected)return;
  if(ctx.pod.spec){
   if(ctx.pod.key!=='atlas-950'||ctx.pod.selected.type!=='compute')blade=undefined;
   if(ctx.pod.devices.indexOf(ctx.pod.device)!==index||ctx.pod.blade!==blade)ctx.pod.module=1;
   ctx.pod.blade=blade;
   locateDevice($,ctx.pod,index);
   updateExtraction($,ctx.pod);
  }else{
   ctx.pod.selectDevice(index);
   syncPodControls();
  }
  clearHover();
  focusLabels.reset();
  if(fromMenu&&index>=0)runtime.frame({view:'straight'});
  else runtime.invalidate();
 }

 function exitPod(){
  if(!ctx.pod)return;
  if(ctx.pod.selected){focusRack('row');return;}
  const goBack=podFromRoute(entry.get('model'));
  if(!ctx.server){chooseModel(ctx.currentModel);return;}
  closePod();
  applyLevel();
  if(goBack)navigateModel(ctx.currentModel,0);
 }

 function togglePod(){
  if(ctx.pod)exitPod();
  else if(canShowPod()&&ctx.ready)openPod(exampleKey);
 }

 function navigateModel(model,level){
  if(!opts.onNavigate||opts.embedded||deploySession)return;
  const params=new URLSearchParams({vendor:MODELS[model]?.vendor||'ascend',model,level:String(level)});
  opts.onNavigate('/hardware?'+params);
 }

 function chooseModel(model){
  if(ctx.isMacroLevel())ctx.level=2;
  if(ctx.pod||ctx.drill||podBack||podFromRoute(entry.get('model'))){
   releaseComputer();
   podBack=null;
   ctx.level=0;
   if(ctx.ready&&ctx.server&&model===ctx.currentModel){
    closePod();
    applyLevel();
   }
   navigateModel(model,0);
  }
  loadModel(model);
 }

 for(const button of $$('[data-pod-key]')){
  const key=button.dataset.podKey;
  if(SUPERPODS[key]){
   const glyph=button.querySelector('.pod-glyph');
   for(const {type} of cabinetRow(SUPERPODS[key])){
    const bar=document.createElement('i');
    bar.className=type;
    glyph.append(bar);
   }
  }
  button.onclick=()=>{
   if(!ctx.ready||opts.embedded||deploySession)return;
   const route=key===exampleKey?exampleRoute:key;
   openPod(key);
   navigateModel(route,0);
  };
 }
 for(const button of $$('[data-rack-view]'))button.onclick=()=>focusRack(button.dataset.rackView);
 $('#pod-cabinet').onclick=exampleCabinet;
 $('#drill-row').onclick=()=>backToRack(true);
 $('#drill-cabinet').onclick=()=>backToRack();
 $('#drill-device').onclick=()=>setLevel(1);
 $('#drill-module').onchange=e=>{
  const target=ctx.parts.find(o=>moduleId(o)===Number(e.target.value));
  if(!target)return;
  ctx.selection=target;
  setLevel(ctx.level===4?4:3);
 };
 $('#rack-index').onchange=e=>focusRack(ctx.pod.selected.type,Number(e.target.value)-1);
 $('#rack-drill').onclick=()=>extractDevice();
 $('#rack-blade').onchange=e=>selectRackDevice(Math.max(0,ctx.pod.devices.indexOf(ctx.pod.device)),true,e.target.value);
 $('#pod-front').onclick=()=>runtime.frame({view:'straight'});
 $('#rack-device').onchange=e=>selectRackDevice(Number(e.target.value),true);
 $('#pod-exit').onclick=exitPod;
 $('#pod-node').onchange=e=>selectPod({node:Number(e.target.value)});
 $('#pod-plane').onchange=e=>selectPod({plane:Number(e.target.value)});

 function rebuild(){
  releaseComputer();
  podBack=null;
  closePod();
  ctx.plate=null;
  ctx.activeAcu=null;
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

 let pull=null;
 function finishExtraction(){
  if(!pull)return;
  pull.dispose();
  pull=null;
  runtime.renderer.shadowMap.needsUpdate=true;
 }
 function applyLevel(){
  finishExtraction();
  if(ctx.level===0||deploySession)podBack=null;
  if(ctx.pod&&(ctx.level!==0||deploySession)){
   if(!deploySession&&!ctx.pod.spec)podBack={node:ctx.pod.node,plane:ctx.pod.plane,selected:ctx.pod.selected};
   if(!reduceMotion&&ctx.level===1&&!deploySession&&ctx.pod.selected?.type==='compute'){
    const index=ctx.drill?.index??ctx.pod.devices.indexOf(ctx.pod.device);
    pull=beginExtraction(ctx.pod,index,ctx.server,runtime.camera.fov);
   }
   closePod(Boolean(pull));
   if(podBack&&!ctx.activeAcu)ctx.activeAcu=ctx.parts.find(o=>o.userData.acu===1);
  }
  opts.onLevel?.(ctx.level);
  $('.panel').scrollTop=0;
  rootEl.scrollTop=0;
  clearHover();
  deployMacro.clearHover();
  if(ctx.level===4&&!['npu','gpu'].includes(ctx.selection?.userData.kind)){
   builders.defaultModule();
  }
  localMotion=null;
  ctx.plate=null;
  $('#local-switch').replaceChildren();
  if(ctx.isMacroLevel())focusLabels.reset();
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
  if(!SITE)runtime.plinth.visible=!ctx.pod;
  if(!ctx.pod&&ctx.level===0&&cabinetRoot.children.length===1){
   const model=ctx.templates[ctx.currentModel];
   const {group,positions}=populateRack(ctx.cabinet,model,MODELS[ctx.currentModel].slots);
   cabinetRoot.add(group,buildRackAccessories(ctx.cabinet,model,positions,resources));
  }
  cabinetRoot.visible=ctx.level===0;
  serverRoot.visible=ctx.level===1||ctx.level===2;
  guideRoot.visible=ctx.level===2&&!opts.embedded;
  focusRoot.visible=ctx.level===3||ctx.level===4;
  doorButton.hidden=ctx.level!==0||Boolean(ctx.pod);
  runtime.plinth.scale.setScalar(ctx.level===0?.7:ctx.level>=3?.22:1);
  if(ctx.level!==2)overlay.syncDeployServerMaterials(false);
  if(ctx.level===2&&ctx.isDeployOverlayActive())overlay.buildDeployOverlay();
  if((ctx.level===3||ctx.level===4)&&ctx.selection){
   if(ctx.drill||podBack){
    const parent=ctx.selection.userData.kind==='cooling'?ctx.selection.parent:ctx.selection;
    const local=ctx.parts.filter(o=>moduleId(o)&&(o.parent===parent||o.parent.parent===parent));
    if(local.length&&!local.includes(ctx.activeAcu))ctx.activeAcu=local[0];
   }
   ctx.localSpread=.65;
   builders.setFocus(ctx.selection);
   if(ctx.plate)ctx.activeAcu=ctx.plate.source;
  }
  applySpread();
  builders.buildDieCallouts();
  builders.rebuildDieFlow();
  updateUI();
  focusLabels.reset();
  runtime.frame();
  if(pull&&ctx.animation)ctx.animation.pull=pull;
 }

 function setLevel(n){
  if(ctx.cpuBlade&&n===4)n=3;
  if(n===0&&(ctx.drill||podBack)){backToRack();return;}
  if(n==='cluster'||n==='pd-overview'){
   ctx.level=n;
  }else{
   ctx.level=Math.max(0,Math.min(4,Number(n)||0));
  }
  applyLevel();
 }

 function updateDiagram(p){
  const onPick=id=>{
    if(id==='scope'){
     if(ctx.pod&&!ctx.pod.selected)exampleCabinet();
     else togglePod();
     return;
    }
    if(id.startsWith('part:')){
     const part=ctx.parts.find(o=>o.name===id.slice(5));
     if(part){ctx.selection=part;setLevel(3);}
     return;
    }
    if(id.startsWith('level:')){
     const n=Number(id.split(':')[1]);
     if((n===3||n===4)&&!['npu','gpu'].includes(ctx.selection?.userData.kind))builders.defaultModule();
     setLevel(n);
     return;
    }
    if(id==='cooler'||id==='ihs'){
     setSpread(id==='cooler'?.55:1,true);return;
    }
    const [type,value]=id.split(':');
    if(type==='member'&&ctx.plate){
     ctx.selection=ctx.plate.selected.members[Number(value)].source;
     setLevel(3);
     return;
    }
    if(type==='pair'&&ctx.plate){
     choosePair(Number(value));
     return;
    }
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
    const drawer=ctx.selection?.userData.drawer?ctx.selection:ctx.selection?.parent?.userData.drawer?ctx.selection.parent:ctx.selection?.parent?.parent;
    const part=type==='riser'?ctx.parts.find(o=>o.name==='A3_Riser_'+value)
     :type==='drawer'?ctx.parts.find(o=>o.userData.drawer===value)
     :id==='board'&&ctx.selection?.parent?.userData.kind==='board'?ctx.selection.parent
     :kind==='cooling'&&drawer?.userData.drawer?drawer.children.find(o=>o.userData.kind===kind)
     :ctx.parts.find(o=>o.userData.kind===kind);
    if(part){ctx.selection=part;setLevel(3);}
  };
  if(ctx.drill&&ctx.level!==4){
   podComputerDiagram($('#diagram'),ctx,onPick);
   return;
  }
  hardwareDiagram($('#diagram'),
   {model:ctx.currentModel,level:ctx.isMacroLevel()?0:ctx.level,spec:p,selected:ctx.selection?.userData,
    plate:ctx.plate,pod:ctx.pod,offerPod:canShowPod(),plan:ctx.isMacroLevel()?getActiveDeployPlan():null},
   onPick);

 }

 function updateUI(){
  const p=ctx.pod?.spec?null:ctx.currentSpec();
  const activePlan=getActiveDeployPlan();
  const macro=ctx.isMacroLevel();
  const numLvl=macro?0:ctx.level;
  const system=ctx.pod?.spec;
  const currentPod=ctx.pod?.key??ctx.drill?.spec.key??(podBack&&exampleKey);
  showReferences($,system,0);
  $('#drill-path').hidden=true;
  $('button[data-level="4"]').hidden=ctx.cpuBlade;
  if(ctx.drill?.blade)rootEl.dataset.blade=ctx.drill.blade;
  else delete rootEl.dataset.blade;
  ctx.platform=system?'ascend':p.vendor;
  $('#pod-picker').hidden=ctx.platform!=='ascend'||!!deploySession||!!opts.embedded;
  $('#level-dock').hidden=Boolean(system);
  $('#rack-dock').hidden=!system;
  $('#rack-controls').hidden=!ctx.pod?.selected;
  if(ctx.pod?.selected)renderCabinetControls($,ctx.pod);
  $('button[data-level="0"] b').textContent=ctx.pod&&!system&&!ctx.pod.selected?'384 组网':currentPod?'计算柜':'整座机柜';
  $('button[data-level="1"] b').textContent=ctx.drill?ctx.drill.spec.key==='atlas-950'?'抽出刀片':'抽出节点':'抽出整机';
  $('#pod-front').hidden=!ctx.pod;
  $('#pod-exit').hidden=!ctx.pod||(!ctx.server&&!ctx.pod.selected);
  $('#pod-exit').textContent=ctx.pod?.selected?'返回整排':system?'回到 '+MODELS[ctx.currentModel].short:'返回单柜';
  $('#pod-controls').hidden=!ctx.pod||Boolean(system||ctx.pod.selected);
  for(const b of $$('[data-rack-view]')){
   const on=b.dataset.rackView===(ctx.pod?.selected?.type??'row');
   b.classList.toggle('active',on);
   b.setAttribute('aria-pressed',String(on));
  }
  for(const b of $$('[data-pod-key]')){
   const on=b.dataset.podKey===currentPod;
   b.classList.toggle('active',on);
   b.setAttribute('aria-pressed',String(on));
  }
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
   const on=!currentPod&&b.dataset.modelKey===ctx.currentModel;
   b.classList.toggle('active',on);
   b.setAttribute('aria-pressed',String(on));
  });

  rootEl.dataset.level=String(ctx.level);
  rootEl.dataset.platform=ctx.platform;
  rootEl.dataset.model=system?.key??ctx.drill?.spec.key??ctx.currentModel;
  if(currentPod)rootEl.dataset.pod=currentPod;
  else delete rootEl.dataset.pod;
  if(system){
   rootEl.dataset.rackView=ctx.pod.selected?.type||'row';
   $('#download').removeAttribute('href');
   $('#transport').hidden=true;
   $('#local-switch').hidden=true;
   $('#components').replaceChildren();
   $('#next').disabled=false;
   $('#previous').disabled=false;
   hud.renderDieFlowUI();
   delete rootEl.dataset.module;
   renderSuperpod($,ctx.pod,focusRack);
   updateExtraction($,ctx.pod);
   runtime.invalidateStageLayoutMetrics?.();
   return;
  }
  if(ctx.drill||podBack||ctx.pod?.selected)rootEl.dataset.rackView='compute';
  else delete rootEl.dataset.rackView;

  const partDetail=ctx.level===3&&ctx.selection&&!['npu','gpu'].includes(ctx.selection.userData.kind)&&!ctx.cpuBlade;
  $('#modulelabel').textContent=partDetail?'部件特写':p.moduleNav;
  $('#formfactor').textContent=ctx.level==='pd-overview'?'PD 分离双池全景':(ctx.level==='cluster'?'多机集群全景':p.badge);
  const source=$('#source');
  const boardSource=ctx.level>=3&&['npu','gpu'].includes(ctx.selection?.userData.kind)&&p.cardUrl;
  const dieSource=ctx.level===4&&p.chipUrl;
  const rackSource=ctx.level===0&&p.rackUrl;
  source.href=rackSource||boardSource||dieSource||p.whitepaper||ctx.server.userData.source;
  source.textContent=rackSource?'查看 48U 参考排位表 ↗':boardSource?'查看板卡白皮书 ↗':dieSource?'查看芯片架构 ↗':p.whitepaper?'查看本机型白皮书 ↗':'查看厂商资料 ↗';
  $('#download').href=assetUrl(ctx.currentModel);
  $('#previous').disabled=!macro&&ctx.level===0&&!ctx.pod;
  $('#previous').textContent=ctx.level===1&&podBack?podBack.selected?'放回计算柜':'返回超节点':'返回';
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
  if(ctx.pod){
   $('#formfactor').textContent='光互联 · 示例排柜';
   $('#title').textContent='Atlas 800I A3 超节点';
   source.textContent='查看 800I A3 白皮书 · 图 2-1 ↗';
  }else if(podBack){
   $('#formfactor').textContent=`384 超节点 · 第 ${podBack.node+1} 台`;
  }
  if(ctx.plate){
   const [upper,lower]=ctx.plate.selected.members.map(m=>m.source.userData);
   $('#description').textContent=ctx.plate.onlyPlate
    ?ctx.selection.userData.description
    :`${ctx.plate.drawer} 抽屉，ACU${upper.acu}（槽 ${upper.slot}）在上，ACU${lower.acu}（槽 ${lower.slot}）在下，共用中间的冷板。另一对保持合拢。已隐去机框与托架。`;
   $('#next').textContent=`查看 ACU${ctx.plate.source.userData.acu} 封装 →`;
  }

  const connShortMap={MooncakeConnectorV1:'Mooncake V1',MooncakeLayerwiseConnector:'Mooncake LW',NixlConnector:'NIXL'};
  const factRows=ctx.pod?.selected?[
   ['本柜服务器','3 × 10U'],
   ['本柜 NPU 模组','3 × 8 = 24'],
   ['每台服务器','56 个灵衢光口'],
   ['独立参数面','8 个 RoCE 口']
  ]:ctx.pod?[
   ['NPU 模组','48 × 8 = 384'],
   ['LingQu 630 V1','7 × 8 = 56 台'],
   ['每台服务器','56 个灵衢光口'],
   ['独立参数面','8 个 RoCE 口']
  ]:(ctx.level==='pd-overview'&&deploySession?.mode==='pd'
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

  $('#boundary').textContent=ctx.pod
   ?'白皮书图 2-1 给出组网关系。这里用 16 个 42U 计算柜和 4 个 42U 总线设备柜讲解，柜数、端口配对和线缆路径均为示例。'
   :macro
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
  if(ctx.pod){
   rv.hidden=!ctx.pod.selected;
   rv.textContent='背面';
   $('#stagecode').textContent='01 / A3 · 384';
   $('#stepnote').textContent='8 路光纤示意 · 再点服务器看整机。';
   syncPodControls();
  }else if(ctx.plate){
   rv.hidden=false;rv.textContent='正视';rv.removeAttribute('aria-pressed');rv.classList.remove('active');
   $('#stepnote').textContent='点选冷板或模组，观察对应的一对 ACU。';
  }else if(ctx.level==='cluster'){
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

  updatePlateSwitch();
  $('#transport').hidden=ctx.level!==2&&!(ctx.level===3&&canDisassemble(ctx.selection)&&!ctx.plate?.onlyPlate);
  $('#spreadlabel').textContent=ctx.level===3?'拆解深度':'展开距离';
  syncSpread();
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

  $('#status').textContent=ctx.pod?'Atlas 800I A3 · 384 超节点':ctx.level==='pd-overview'
   ?`${deploySession?.modelName||p.name} · PD 双池全景`
   :(ctx.level==='cluster'
    ?`${activePlan?.modelName||p.name} · ${activePlan?.nodeCount||2} 机集群全景`
    :`${p.name} · ${['整柜','整机','内部','部件','晶粒'][numLvl]}`);
  if(ctx.drill)showReferences($,ctx.drill.spec,ctx.cpuBlade?1:ctx.level,ctx.templates[ctx.drill.spec.componentModel].userData.source);
  updateChipPath(ctx,podBack);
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
  if(ctx.pod?.spec){
   if(ctx.pod.selected?.type==='compute')extractDevice();
   else focusRack(ctx.pod.selected?'row':'compute');
   return;
  }
  if(ctx.level==='pd-overview'){enterDeployPoolSingleNode('prefill',0);return;}
  if(ctx.level==='cluster'){enterDeployClusterNode(ctx.selectedDeployNode);return;}
  const detail=detailDestination(ctx);
  if(detail){
   if(detail.part)ctx.selection=detail.part;
   setLevel(detail.part?3:2);
   return;
  }
  if(ctx.cpuBlade&&ctx.level===3&&ctx.selection?.userData.kind==='cpu'){
   backToRack();
   return;
  }
  if(ctx.level===2){
   if(podBack&&ctx.activeAcu)ctx.selection=ctx.activeAcu;
   builders.defaultModule();
  }
  if(ctx.level===3&&!['npu','gpu'].includes(ctx.selection?.userData.kind)){
   builders.defaultModule();
  }
  setLevel(Math.min(ctx.level+1,4));
 };
 $('#previous').onclick=()=>{
  if(ctx.pod?.spec){
   if(ctx.pod.selected?.type==='compute')focusRack('row');
   else focusRack(ctx.pod.selected?'compute':'fabric');
   return;
  }
  if(ctx.pod){togglePod();return;}
  if(ctx.level===1&&podBack){
   backToRack(!podBack.selected);
   return;
  }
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
  if((ctx.pod||ctx.drill||podBack)&&v===ctx.platform)return;
  chooseModel(v==='nvidia'?lastNvidiaModel:lastAscendModel);
 });
 $('#spread').oninput=e=>setSpread(+e.target.value);
 $('#reset').onclick=()=>runtime.frame();
 $('#top').onclick=()=>runtime.frame({view:'top',immediate:true});
 $('#rearview').onclick=()=>{
  if(ctx.pod?.spec&&ctx.pod.device)selectRackDevice(-1);
  if(ctx.plate){runtime.frame({view:'straight'});return;}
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
  if(ctx.pod){
   const pick=runtime.raycastPod(e);
   runtime.renderer.domElement.style.cursor=pick?'pointer':'';
   const pill=$('#hover-pill');
   pill.hidden=!pick?.hoverText;
   if(pick?.hoverText){
    const rect=$('#stage').getBoundingClientRect();
    pill.textContent=pick.hoverText;
    pill.style.left=(e.clientX-rect.left)+'px';
    pill.style.top=(e.clientY-rect.top)+'px';
   }
   return;
  }
  if(ctx.level===3){
   const hit=runtime.raycastFocus(e);
   const clickable=ctx.plate?ctx.plate.pick(hit):focusChild(hit);
   runtime.renderer.domElement.style.cursor=clickable?'pointer':'';
   return;
  }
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
 function focusChild(hit){
  let node=hit?.object;
  while(node&&node!==ctx.focused){
   const part=node.userData.kind&&ctx.parts.find(o=>o.name===node.name);
   if(part)return part;
   node=node.parent;
  }
  return null;
 }
 const onPointerUp=e=>{
  const start=down;
  down=null;
  if(ctx.viewerDisposed||!ctx.ready||!start||Math.hypot(e.clientX-start[0],e.clientY-start[1])>5)return;
  if(ctx.pod){
   const pick=runtime.raycastPod(e);
   if(!pick)return;
   if(pick.rack)focusRack(pick.rack.type,pick.rack.index);
   else if(pick.device!==undefined){
    const same=ctx.pod.devices[pick.device]===ctx.pod.device;
    const blade=pick.blade==='cpu'?'cpu':'npu';
    if(same&&ctx.pod.selected.type==='compute')extractDevice(1,undefined,blade);
    else selectRackDevice(same?-1:pick.device,false,blade);
   }
   else if(pick.node===ctx.pod.node)setLevel(1);
   else if(pick)selectPod(pick);
   return;
  }
  if(ctx.level===3){
   const hit=runtime.raycastFocus(e);
   if(ctx.plate){
    const pick=ctx.plate.pick(hit);
    if(pick)choosePair(pick.index,pick.source);
   }else{
    const part=focusChild(hit);
    if(part){ctx.selection=part;setLevel(3);}
   }
   return;
  }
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

 function loadPodLocation(key,params){
  const location=podLocation(key,params);
  const drill=location?.level&&key!==exampleKey?location:null;
  const next=key===exampleKey?key:ctx.currentModel;
  return loadModel(next,key,drill,location);
 }

 function restorePodLocation(location){
  const {selected,level,index,module,plane,blade,spec}=location;
  if(spec.key===exampleKey){
   const previous={selected,node:selected.index*spec.compute.length+index,plane};
   if(!level){openPod(exampleKey,selected,previous);return;}
   podBack=previous;
   ctx.activeAcu=ctx.selection=ctx.parts.find(o=>moduleId(o)===module);
   setLevel(level);
  }else{
   openPod(spec.key,selected);
   selectRackDevice(index,false,blade);
   ctx.pod.module=module;
  }
 }

 async function loadModel(nextKey,podKey=null,drill=null,location=null){
  if(ctx.viewerDisposed||!MODELS[nextKey])return;
  // Product rows are self-contained. Load original component geometry
  // only when a real compute device is extracted.
  const rackProduct=Boolean(SUPERPODS[podKey]);
  const needed=new Set(drill?[drill.spec.componentModel]:rackProduct?[]:[rackKey(nextKey),nextKey]);
  if(deploySession?.mode==='pd'&&(ctx.level==='pd-overview'||entry.get('level')==='pd-overview')){
   if(MODELS[deploySession.prefill.targetModel])needed.add(deploySession.prefill.targetModel);
   if(MODELS[deploySession.decode.targetModel])needed.add(deploySession.decode.targetModel);
  }
  ctx.activeLoadNeeded=new Set(needed);
  const cached=[...needed].every(k=>Boolean(ctx.templates[k]));
  if(ctx.ready&&ctx.server&&nextKey===ctx.currentModel&&cached&&!rackProduct&&!location)return;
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
    $('#loading span').textContent=drill?.spec.name??MODELS[nextKey].name;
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
   if(location){
    closePod();
    podBack=null;
    ctx.level=0;
    const flow=entry.get('flow');
    ctx.dieFlowMode=location.level===4&&DIE_FLOW_MODES.includes(flow)?flow:'off';
   }
   if(drill)mountComputer(drill);
   else{
    if(!rackProduct)rebuild();
    if(location)restorePodLocation(location);
    else if(podKey)openPod(podKey);
   }
   if(location||(rackProduct&&!drill))runtime.frame({immediate:true});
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
   if(ctx.animation?.pull){
    draw(performance.now());
    if(ctx.animation)ctx.animation.start=performance.now();
   }else runtime.renderer.render(runtime.scene,runtime.camera);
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
   retryLoad.onclick=()=>loadModel(nextKey,podKey,drill,location);
   ctx.ready=false;
   if(opts.embedded)opts.onModelError?.();
   else notifyReadyOnce();
   console.error(error);
  }
 }

 function draw(now){
  if(ctx.viewerDisposed)return false;
  if(localMotion){
   const t=THREE.MathUtils.clamp((now-localMotion.start)/460,0,1);
   ctx.localSpread=THREE.MathUtils.lerp(localMotion.from,localMotion.to,t*t*(3-2*t));
   if(t===1)localMotion=null;
   builders.positionFocus(ctx.localSpread);
   syncSpread();
   runtime.renderer.shadowMap.needsUpdate=true;
  }
  const targetAngle=ctx.doorOpen?-Math.PI*.42:0;
  if(ctx.doorMotion){
   const t=Math.min((now-ctx.doorMotion.start)/650,1);
   ctx.doorAngle=THREE.MathUtils.lerp(ctx.doorMotion.from,targetAngle,1-(1-t)**3);
   if(t===1)ctx.doorMotion=null;
   runtime.renderer.shadowMap.needsUpdate=true;
  }else ctx.doorAngle=targetAngle;
  if(ctx.cabinetDoor)ctx.cabinetDoor.rotation.y=ctx.doorAngle;
  let time=1;
  if(ctx.animation){
   const t=Math.min((performance.now()-ctx.animation.start)/(ctx.animation.pull?1180:820),1),s=t*t*(3-2*t);
   time=t;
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
  if(ctx.level===2||ctx.level===3||ctx.pod)focusLabels.project();
  if(ctx.isMacroLevel())deployMacro.projectLabels();
  else if(ctx.level===2)overlay.projectDeployLabels();
  if(pull&&pull!==ctx.animation?.pull)finishExtraction();
  if(pull)pull.render(serverRoot,runtime,time);
  else runtime.renderer.render(runtime.scene,runtime.camera);
  return Boolean(ctx.animation||localMotion||ctx.doorMotion||runtime.controls.autoRotate||changed||macroAnimating||(flowActive&&ctx.dieFlowPlaying&&!document.hidden));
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
  finishExtraction();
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
  const next=viewerDeployment(parseDeployParam(params.get('deploy')));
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
   const podKey=podFromRoute(rawModel);
   if(podKey){
    params=withPodLocation(params);
    const changed=entry.toString()!==params.toString();
    const wasLocated=entry.has('rack')||Number(entry.get('level'))>0;
    entry=new URLSearchParams(params);
    if(changed&&podLocation(podKey,params)){
     pendingRearView=params.get('rear')==='1';
     loadPodLocation(podKey,params);
     return true;
    }
    if((ctx.pod?.key??ctx.drill?.spec.key??(podBack&&exampleKey))!==podKey||(wasLocated&&changed))openPod(podKey);
    if(params.get('rear')==='1'&&ctx.ready)runtime.frame({view:'rear'});
    return true;
   }
   if(ctx.drill){
    releaseComputer();
    ctx.level=0;
    if(!ctx.server){
     pendingNavigationParams=new URLSearchParams(params);
     loadModel(MODELS[rawModel]?rawModel:ctx.currentModel);
     return true;
    }
    applyLevel();
   }
   if(podBack){
    podBack=null;
    ctx.level=0;
    applyLevel();
   }
   if(ctx.pod&&!ctx.server){
    pendingNavigationParams=new URLSearchParams(params);
    loadModel(MODELS[rawModel]?rawModel:ctx.currentModel);
    return true;
   }
   if(ctx.pod){
    closePod();
    applyLevel();
   }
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

 const initialPod=podFromRoute(entry.get('model'));
 if(initialPod){
  entry=withPodLocation(entry);
  loadPodLocation(initialPod,entry);
 }
 else loadModel(ctx.currentModel);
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
