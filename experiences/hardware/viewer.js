import * as THREE from 'three';
import {A3_EXAMPLE,SUPERPODS,cabinetRow,podLocation,rackDevices} from './superpod-catalog.js';
import {buildSuperpod,locateDevice,renderSuperpod} from './superpod.js';
import {beginExtraction} from './pod-extraction.js';
import {buildPodComputer} from './pod-computer.js';
import {buildPodFabric} from './pod-fabric.js';
import {describePodComputer,detailDestination,moduleId,podComputerDiagram,renderCabinetControls,showReferences,updateChipPath,updateExtraction} from './pod-inspector.js';
import {A3_FABRIC,buildA3Cabinet,buildA3Supernode} from './a3-supernode.js';
import {panelSide,populateRack,rackKey} from './assembly-layout.js';
import {createDeployMacroController} from './deploy-cluster.js';
import {deploymentBlade,nodeForBlade,rankForModule} from './deploy-blade.js';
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
import {describeModel,is950Model,MODELS,viewerDeployment} from './model-catalog.js';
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
 // Compatibility assets remain addressable by old URLs and serialized plans,
 // but do not become choices in the new three-generation catalogue.
 let lastAscendModel=ASCEND_KEYS.includes(requestedModel)?requestedModel:'atlas-800t-a2';
 let lastNvidiaModel=NVIDIA_KEYS.includes(requestedModel)?requestedModel:'dgx-h100';
 const initialModel=Object.hasOwn(MODELS,requestedModel)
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
  bladeEntry:false,
  get fabric(){return (ctx.drill?.selected??ctx.pod?.selected)?.type==='fabric';},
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
  rackSlots:[],
  dieRegions:[],
  selectedDieIndex:null,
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
  isUnassignedBlade:()=>Boolean(bladePlan()&&!ctx.isMacroLevel()&&currentBladeNode()!==ctx.selectedDeployNode),
  isMacroLevel:()=>ctx.level==='cluster'||ctx.level==='pd-overview',
  currentSpec:()=>ctx.drill?describePodComputer(ctx.drill,ctx.server.userData,getActiveDeployPlan()):describeModel(ctx.currentModel,ctx.server.userData,getActiveDeployPlan()),
  isDeployOverlayActive:()=>{
   const plan=getActiveDeployPlan();
   return Boolean(plan&&ctx.level===2&&ctx.currentModel===plan.targetModel&&ctx.server&&!ctx.cpuBlade&&!ctx.fabric&&!ctx.isUnassignedBlade());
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
  selectDieRegion:idx=>selectDieRegion(idx),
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
  if(jump.toDie){
   setLevel(4);
  }else if(jump.extractServer){
   setLevel(1);
  }else if(jump.part){
   ctx.selection=jump.part;
   setLevel(3);
  }else if(jump.pair!==undefined)choosePair(jump.pair);
  else if(jump.device!==undefined&&ctx.pod){
   selectRackDevice(jump.device,false,jump.blade);
   extractDevice(1,undefined,jump.blade);
  }
 });
 let localMotion=null;
 ctx.builders=builders;
 const overlay=createDeployOverlay3D(ctx);
 ctx.overlay=overlay;
 const hud=createDeployHud(ctx);
 ctx.hud=hud;

 const deployMacro=createDeployMacroController({
  resources,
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

 const MODEL_GEN_TAGS={
  'atlas-800t-a2':'910B',
  'atlas-800i-a3':'910C',
  'ascend-950dt':'950DT',
  'dgx-h100':'Hopper',
  'h100-nvl-pcie':'PCIe',
  'dgx-b200':'Blackwell',
  'gb200-nvl72':'NVL72',
 };
 const modelGrid=$('#modelgrid');
 function renderModelGrid(vendorKey){
  if(renderedGridPlatform===vendorKey)return;
  renderedGridPlatform=vendorKey;
  modelGrid.replaceChildren();
  const keys=vendorKey==='nvidia'?NVIDIA_KEYS:ASCEND_KEYS;
  $('#modelpickerlabel').textContent=vendorKey==='nvidia'
   ?'NVIDIA 单机与机柜节点 · 点击切换机型'
   :'单机与芯片节点 · 点击切换形态与代际';
  for(const keyName of keys){
   const m=MODELS[keyName];
   const gen=MODEL_GEN_TAGS[keyName];
   const btn=document.createElement('button');
   btn.type='button';
   btn.dataset.modelKey=keyName;
   btn.innerHTML=gen
    ?`<div class="model-card-head"><b>${m.short}</b><span class="model-gen-pill">${gen}</span></div><small>${m.tag}</small>`
    :`<b>${m.short}</b><small>${m.tag}</small>`;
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

 let lastHoverPillText='';
 let lastHoverPillHalf=96;
 function showHoverPill(text,clientX,clientY){
  const pill=$('#hover-pill');
  if(!text){
   pill.hidden=true;
   runtime.renderer.domElement.style.cursor='';
   return;
  }
  runtime.renderer.domElement.style.cursor='pointer';
  const rect=$('#stage').getBoundingClientRect();
  if(text!==lastHoverPillText){
   lastHoverPillText=text;
   const sep=text.indexOf(' · ');
   if(sep>0){
    const main=document.createElement('span');
    main.textContent=text.slice(0,sep);
    const sub=document.createElement('span');
    sub.className='hover-pill-sub';
    sub.textContent=text.slice(sep);
    pill.replaceChildren(main,sub);
   }else{
    pill.textContent=text;
   }
   pill.hidden=false;
   lastHoverPillHalf=Math.min(220,Math.max(84,(pill.offsetWidth||168)/2+12));
  }else if(pill.hidden){
   pill.hidden=false;
  }
  const half=lastHoverPillHalf;
  const x=Math.max(half,Math.min(Math.max(half,rect.width-half),clientX-rect.left));
  const y=Math.max(46,clientY-rect.top);
  pill.style.left=`${x}px`;
  pill.style.top=`${y}px`;
 }

 function clearHover(){
  let changed=runtime.clearHoverBox();
  if(ctx.hoveredPart){
   ctx.hoveredPart.traverse(o=>{
    if(o.isMesh&&o.userData.origEmissive!==undefined){
     const targetHex=o.userData.deployEmissive!==undefined?o.userData.deployEmissive:o.userData.origEmissive;
     o.material.emissive?.setHex(targetHex);
    }
   });
   ctx.hoveredPart=null;
   changed=true;
  }
  runtime.renderer.domElement.style.cursor='';
  $('#hover-pill').hidden=true;
  if(changed)runtime.invalidate(false);
 }

 function setHover(part,clientX,clientY,customLabel=null,boxSpec=null){
  let changed=false;
  if(ctx.hoveredPart!==part){
   if(ctx.hoveredPart){
    ctx.hoveredPart.traverse(o=>{
     if(o.isMesh&&o.userData.origEmissive!==undefined){
      const targetHex=o.userData.deployEmissive!==undefined?o.userData.deployEmissive:o.userData.origEmissive;
      o.material.emissive?.setHex(targetHex);
     }
    });
    changed=true;
   }
   ctx.hoveredPart=part;
   if(part&&part!==ctx.server){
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
    changed=true;
   }
  }
  const outlineSpec=boxSpec??(part?.userData?.localProxyBox?{anchor:part,box:part.userData.localProxyBox}:null);
  if(runtime.setHoverBox(outlineSpec))changed=true;
  if(part||outlineSpec){
   showHoverPill(customLabel||(part?`${part.userData.label} · 单击拆解观察`:''),clientX,clientY);
  }else{
   showHoverPill(null,0,0);
  }
  if(changed)runtime.invalidate(false);
 }

 function selectDieRegion(index,reframe=false){
  if(ctx.level!==4)return;
  if(!ctx.showCallouts){
   ctx.showCallouts=true;
   builders.buildDieCallouts();
   updateUI();
  }
  const valid=Number.isInteger(index)&&index>=0&&index<ctx.activeCallouts.length?index:null;
  ctx.selectedDieIndex=valid;
  ctx.activeCallouts.forEach(({tag,dot,path},i)=>{
   const highlight=i===valid;
   tag.classList.toggle('is-selected',highlight);
   tag.setAttribute('aria-pressed',String(highlight));
   dot.setAttribute('r',highlight?'5.8':'3.6');
   path.setAttribute('stroke-width',highlight?'2.4':'1.4');
  });
  for(const row of $$('#diagram [data-diagram-id^="die:"]')){
   const on=valid!==null&&row.dataset.diagramId===`die:${valid}`;
   row.classList.toggle('is-selected',on);
   if(on)row.setAttribute('aria-current','step');
   else row.removeAttribute('aria-current');
  }
  if(reframe)runtime.frame();
  else runtime.invalidate(false);
 }

 let macroLoadSeq=0;
 let replayingPendingNav=false;
 async function enterMacroOverview(macroOpts){
  if(!deploySession||ctx.viewerDisposed)return;
  const plan=getActiveDeployPlan();
  const targetModel=plan?.targetModel&&MODELS[plan.targetModel]?plan.targetModel:ctx.currentModel;
  const needRebuildHost=ctx.currentModel!==targetModel||!ctx.server||ctx.cpuBlade;
  const nextLevel=deploySession.mode==='pd'
   ?'pd-overview'
   :(deploySession.pool.nodeCount>1?'cluster':2);
  const keys=new Set(is950Model(targetModel)?[targetModel]:[rackKey(targetModel),targetModel]);
  if(deploySession.mode==='pd'){
   if(deploySession.prefill.targetModel)keys.add(deploySession.prefill.targetModel);
   if(deploySession.decode.targetModel)keys.add(deploySession.decode.targetModel);
  }else if(deploySession.pool.targetModel){
   keys.add(deploySession.pool.targetModel);
  }
  const reqSeq=modelLoadSeq;
  const reqMacroSeq=++macroLoadSeq;
  ctx.activeLoadNeeded=new Set(keys);
  try{
   await Promise.all([...keys].map(k=>runtime.loadTemplate(k)));
  }catch(err){
   console.error(err);
   return;
  }
  if(ctx.viewerDisposed||reqSeq!==modelLoadSeq||reqMacroSeq!==macroLoadSeq)return;
  ctx.selectedDeployRank=null;
  ctx.currentModel=targetModel;
  ctx.platform=MODELS[targetModel].vendor;
  if(ctx.platform==='ascend')lastAscendModel=targetModel;
  else lastNvidiaModel=targetModel;
  ctx.level=nextLevel;
  if(needRebuildHost)rebuild();
  else applyLevel();
  if(macroOpts?.rear){
   runtime.frame({view:'rear',immediate:true});
   runtime.invalidate();
  }
 }

 function bladePlan(){
  const plan=getActiveDeployPlan();
  return is950Model(ctx.currentModel)&&plan?.targetModel===ctx.currentModel?plan:null;
 }
 function currentBladeNode(){
  const plan=bladePlan();
  const source=ctx.drill??ctx.pod;
  if(!plan||source?.selected?.type!=='compute')return null;
  const index=ctx.drill?source.index:source.devices.indexOf(source.device);
  return nodeForBlade(plan,ctx.selectedDeployNode,source.selected.index,index,source.blade);
 }
 function writeBladeRank(){
  if(!bladePlan()||opts.embedded)return;
  const node=currentBladeNode();
  syncHardwarePosition({rank:node===null?null:ctx.selectedDeployRank,node,level:ctx.level,
   pool:deploySession.mode==='pd'?activeDeployPoolRole:null});
 }
 function syncBladeOwner(fromMenu=false){
  const plan=bladePlan();
  if(!plan||ctx.isMacroLevel())return;
  const node=currentBladeNode();
  const previous=ctx.selectedDeployRank;
  if(node===null){
   ctx.selectedDeployRank=null;
  }else if(node!==ctx.selectedDeployNode){
   ctx.selectedDeployNode=node;
   const module=ctx.drill?.module??ctx.pod?.module??1;
   ctx.selectedDeployRank=previous===null?null:rankForModule(plan,node,module);
  }else if(!fromMenu||!ctx.ready||previous!==null||entry.has('node'))return;
  if(ctx.selectedDeployRank!==null&&previous!==ctx.selectedDeployRank)opts.onRank?.(ctx.selectedDeployRank);
  writeBladeRank();
 }
 function selectBladeModule(){
  const plan=bladePlan();
  if(!plan||!ctx.drill||ctx.selection?.userData.kind!=='npu')return;
  const node=currentBladeNode();
  if(node===null)return;
  const module=moduleId(ctx.selection);
  ctx.drill.module=module;
  const rank=rankForModule(plan,node,module);
  if(rank===ctx.selectedDeployRank)return;
  ctx.selectedDeployRank=rank;
  if(rank!==null)opts.onRank?.(rank);
  writeBladeRank();
 }
 function deploymentBladeLocation(){
  const plan=bladePlan();
  return plan?deploymentBlade(plan,ctx.selectedDeployNode,ctx.selectedDeployRank):null;
 }
 function syncDeploymentBlade(){
  const location=deploymentBladeLocation();
  if(!location)return;
  if(ctx.cpuBlade){
   mountComputer({...ctx.drill,...location,level:ctx.level});
  }else if(ctx.drill){
   Object.assign(ctx.drill,location);
   ctx.activeAcu=ctx.selection=ctx.parts.find(o=>moduleId(o)===location.module);
  }else if(ctx.pod?.selected){
   openPod('atlas-950',location.selected,{rack:location.selected.index,index:location.index,blade:'npu',module:location.module});
  }
 }
 async function showDeployedNode(plan){
  ctx.level=2;
  if(ctx.currentModel!==plan.targetModel||!ctx.server||ctx.cpuBlade)await loadModel(plan.targetModel);
  else{
   syncDeploymentBlade();
   applyLevel();
  }
  if(ctx.isDeployOverlayActive()){
   overlay.syncDeploySelectionVisuals();
   writeBladeRank();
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
  await showDeployedNode(plan);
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
  await showDeployedNode(plan);
 }

 function selectDeployNode(nextNode,notify=true){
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
  if(bladePlan()&&!ctx.isMacroLevel()){
   const refocus=ctx.drill&&!ctx.cpuBlade;
   syncDeploymentBlade();
   if(refocus)applyLevel();
   if(notify)writeBladeRank();
   return;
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
   const nodeChanged=targetNode!==ctx.selectedDeployNode||ctx.isUnassignedBlade();
   ctx.selectedDeployNode=targetNode;
   if(ctx.level!==2||ctx.cpuBlade||ctx.currentModel!==plan.targetModel){
    void showDeployedNode(plan);
    return;
   }
   syncDeploymentBlade();
   if(nodeChanged){
    overlay.buildDeployOverlay();
    overlay.updateDeployOverlayPositions();
   }
  }
  writeBladeRank();
  overlay.syncDeploySelectionVisuals();
  if(bladePlan()&&ctx.drill){
   updateChipPath(ctx,podBack);
   $('#drill-path').hidden=true;
  }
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
  if(!ctx.server){overlay.updateDeployOverlayPositions();return;}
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
  localMotion=null;
  clearHover();
  if(deploySession)overlay.syncDeployServerMaterials(false);
  serverRoot.remove(ctx.server);
  disposeGroup(focusRoot);
  disposeGroup(ctx.server);
  ctx.focused=null;
  ctx.plate=null;
  ctx.drill=null;
  ctx.server=host;
  if(deploySession&&!host)overlay.buildDeployOverlay();
  ctx.selection=selection;
  ctx.activeAcu=active;
  ctx.spread=spread;
  if(host){
   host.visible=true;
   builders.collect();
  }else{
   ctx.parts=[];
   ctx.pickables=[];
   ctx.level=0;
  }
  focusLabels.reset();
 }
 function mountComputer(drill){
  const build=drill.selected.type==='fabric'?buildPodFabric:buildPodComputer;
  const computer=build(drill.spec,ctx.templates[drill.spec.componentModel],resources,drill.blade);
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
  ctx.level=ctx.cpuBlade?Math.min(drill.level,3):drill.level;
  syncBladeOwner();
  ctx.spread=deploySession?.78:.65;
  builders.collect();
  if(ctx.fabric)ctx.selection=ctx.parts.find(o=>o.userData.kind==='switch');
  else{
   ctx.selection=ctx.parts.find(o=>moduleId(o)===drill.module);
   builders.defaultModule();
   ctx.activeAcu=ctx.selection;
  }
  applyLevel();
 }
 function extractDevice(level=1,module,explicitBlade){
  const pod=ctx.pod;
  if(!pod||!ctx.ready)return;
  if(pod.selected?.type==='fabric'){
   const index=Math.max(0,pod.devices.indexOf(pod.device));
   const device=pod.devices[index];
   const drill={spec:pod.spec,selected:pod.selected,index,device,blade:device.slots[0].part,
    level:Math.min(level,2),node:pod.node,plane:pod.plane};
   loadModel(ctx.currentModel,pod.key,drill);
   return;
  }
  if(!pod.spec){
   if((level===3||level===4)&&!['npu','gpu'].includes(ctx.selection?.userData.kind))builders.defaultModule();
   setLevel(level);
   return;
  }
  const mem=pod.resume??podMemory[pod.key];
  const isCompute=pod.selected?.type==='compute';
  const rackIdx=isCompute?pod.selected.index:(mem?.rack??0);
  const computeDevices=isCompute?pod.devices:rackDevices(pod.spec,'compute');
  const liveIdx=isCompute?pod.devices.indexOf(pod.device):-1;
  const memMatchesRack=Boolean(mem&&mem.rack===rackIdx&&mem.index>=0&&mem.index<computeDevices.length);
  const index=isCompute
   ?(liveIdx>=0?liveIdx:0)
   :(memMatchesRack?mem.index:0);
  const bladeDefault=isCompute
   ?(pod.blade??(memMatchesRack?mem.blade:undefined)??'npu')
   :(mem?.blade??'npu');
  let resolvedBlade=pod.key==='atlas-950'?(explicitBlade??bladeDefault):undefined;
  if(resolvedBlade==='io')resolvedBlade='npu';
  if((level===4||(level===3&&!explicitBlade))&&resolvedBlade==='cpu')resolvedBlade='npu';
  const rememberedModule=isCompute
   ?(liveIdx>=0?(pod.blade===resolvedBlade?pod.module:undefined)??(memMatchesRack&&mem.index===liveIdx&&mem.blade===resolvedBlade?mem.module:undefined):1)
   :(memMatchesRack&&mem.blade===resolvedBlade?mem.module:undefined);
  const chip=module??rememberedModule??1;
  const selected={type:'compute',index:rackIdx};
  podMemory[pod.key]={rack:rackIdx,index,blade:resolvedBlade,module:chip};
  const drill={spec:pod.spec,blade:resolvedBlade,selected,device:computeDevices[index],index,level,module:chip};
  loadModel(ctx.currentModel,pod.key,drill);
 }
 function backToRack(row=false){
  if(ctx.drill){
   const {spec,selected,index,blade}=ctx.drill;
   if(ctx.fabric){
    const {node,plane}=ctx.drill;
    openPod(spec.key,row?null:selected,{node,plane,fabricIndex:index});
    return;
   }
   const module=moduleId(ctx.plate?.source||ctx.activeAcu);
   const saved={rack:selected.index,index,blade,module};
   podMemory[spec.key]=saved;
   openPod(spec.key,row?null:selected,saved);
  }else if(podBack){
   const selected=row?null:{type:'compute',index:Math.floor(podBack.node/3)};
   openPod(exampleKey,selected);
  }
 }

 let podBack=null;
 let lastAscendPod='atlas-900-a3';
 const podMemory={};
 const exampleKey='atlas-800i-a3';
 const exampleRoute='atlas-800i-a3-384';
 function resolveDefaultAscendPodKey(){
  if(ctx.pod?.key)return ctx.pod.key;
  if(ctx.drill?.spec?.key)return ctx.drill.spec.key;
  if(podBack||ctx.currentModel===exampleKey)return exampleKey;
  return null;
 }
 function cancelPendingModelLoad(){
  ++modelLoadSeq;
  pendingNavigationParams=null;
  pendingRearView=false;
  ctx.activeLoadNeeded.clear();
  if(loadingDelayTimer){clearTimeout(loadingDelayTimer);loadingDelayTimer=0;}
  const loadingEl=$('#loading');
  if(hasLoadedOnce){
   ctx.ready=true;
   delete loadingEl.dataset.mode;
   loadingEl.hidden=true;
  }
 }
 function activatePodProduct(key){
  if((!hasLoadedOnce&&!ctx.ready)||opts.embedded||deploySession||ctx.viewerDisposed)return;
  lastAscendPod=key;
  ctx.bladeEntry=false;
  const route=key===exampleKey?exampleRoute:key;
  openPod(key,null,podMemory[key]??null);
  navigateModel(route,0);
 }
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
  for(const k of ['rack','rackView','device','module','plane','blade','processor']){
   if(!merged.has(k)&&own.has(k))merged.set(k,own.get(k));
  }
  return merged;
 }

 // The router passes a sanitized subset. Preserve the original deployment,
 // workbench return link and any other URL fields when changing a local pick.
 function syncHardwarePosition(fields){
  if(opts.embedded||!window.location.hash.startsWith('#/hardware?'))return;
  const params=new URLSearchParams(window.location.hash.split('?')[1]);
  if((params.has('model')&&params.get('model')!==entry.get('model'))||params.has('deploy')!==entry.has('deploy'))return;
  const before=params.toString();
  entry=new URLSearchParams(entry);
  if(fields.level!==4)fields.flow=null;
  if(fields.level>2)fields.rear=null;
  for(const [key,value] of Object.entries(fields)){
   for(const target of [params,entry]){
    if(value==null)target.delete(key);
    else target.set(key,String(value));
   }
  }
  if(params.toString()===before)return;
  // User picks must reach the router too. Otherwise replaying the exact
  // pre-pick link is treated as a no-op by the host's search-param memo.
  if(deploySession&&opts.onNavigate){
   outgoingRoute=new URLSearchParams(entry);
   opts.onNavigate('/hardware?'+params);
  }else window.history.replaceState(window.history.state,'','#/hardware?'+params);
 }

 function normalizeCpuLevel(location){
  if(location?.blade!=='cpu'||entry.get('level')!=='4')return;
  ctx.level=location.level;
  ctx.dieFlowMode='off';
  syncHardwarePosition({level:location.level});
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

 function openPod(key,selected=null,position=null,fromLoadModel=false){
  if(ctx.viewerDisposed||(deploySession||opts.embedded)&&!(ctx.bladeEntry&&selected?.type==='compute'))return;
  // Scale changes keep the standalone blade variant. Only explicitly
  // opening a product switches from the PR demonstration to the DT pod.
  if(key!=='atlas-950')ctx.bladeEntry=false;
  ++macroLoadSeq;
  lastAscendPod=key;
  releaseComputer();
  if(key===exampleKey&&ctx.server?.userData.hostKey!==exampleKey){
   ctx.level=0;
   loadModel(exampleKey,exampleKey);
   return;
  }
  if(!fromLoadModel&&!replayingPendingNav&&hasLoadedOnce)cancelPendingModelLoad();
  const previous=position??(ctx.pod?.key===exampleKey?{node:ctx.pod.node,plane:ctx.pod.plane}:(key===exampleKey?podBack:podMemory[key]??null));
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
   const spec=ctx.bladeEntry?bladeSpec():SUPERPODS[key];
   ctx.pod=buildSuperpod(spec,resources,selected);
   // A fabric position has no compute cabinet, even on the way back to the row.
   ctx.pod.resume=Number.isInteger(position?.rack)?position:podMemory[key]??null;
  }
  for(const child of cabinetRoot.children)child.visible=false;
  cabinetRoot.add(ctx.pod.root);
  applyLevel();
  const res=ctx.pod.resume;
  if(selected?.type==='fabric'&&position?.fabricIndex!=null)selectRackDevice(position.fabricIndex);
  if(res&&Number.isInteger(res.index)&&res.index>=0&&selected?.type==='compute'&&selected.index===res.rack&&position){
   selectRackDevice(res.index,true,res.blade);
   ctx.pod.module=res.module;
  }else if(bladePlan())syncBladeOwner();
 }

 function focusRack(type,index){
  const pod=ctx.pod;
  if(!pod)return;
  if(pod.key===exampleKey){
   const rack=index??(type==='compute'?Math.floor(pod.node/3):0);
   openPod(exampleKey,type==='row'?null:{type,index:rack});
   return;
  }
  // Retain only identifiers across scene disposal. Explicit cabinet picks
  // take precedence, even when the selected cabinet is the first one.
  const devIdx=pod.devices.indexOf(pod.device);
  const resume=pod.spec&&pod.selected?.type==='compute'
   ? {rack:pod.selected.index,index:devIdx,blade:pod.blade??'npu',module:devIdx>=0?(pod.module??1):1}
   : (pod.resume??podMemory[pod.key]);
  if(Number.isInteger(resume?.rack))podMemory[pod.key]=resume;
  const rack=index??(type==='compute'?resume?.rack:0)??0;
  openPod(pod.key,type==='row'?null:{type,index:rack},resume&&type==='compute'&&rack===resume.rack&&resume.index>=0?resume:null);
 }
 function exampleCabinet(){
  focusRack('compute',Math.floor(ctx.pod.node/3));
 }

 function selectRackDevice(index,fromMenu=false,blade="npu"){
  if(!ctx.pod?.selected)return;
  if(ctx.pod.spec){
   if(ctx.pod.key!=='atlas-950'||ctx.pod.selected.type!=='compute')blade=undefined;
   ctx.pod.lastDeviceIndex=index>=0?index:-1;
   if(index<0){
    ctx.pod.module=1;
    if(ctx.pod.selected.type==='compute'){
     const cleared={rack:ctx.pod.selected.index,index:-1,blade:blade??'npu',module:1};
     ctx.pod.resume=cleared;
     podMemory[ctx.pod.key]=cleared;
    }
   }else if(ctx.pod.devices.indexOf(ctx.pod.device)!==index||ctx.pod.blade!==blade){
    ctx.pod.module=1;
   }
   ctx.pod.blade=blade;
   locateDevice($,ctx.pod,index);
   updateExtraction($,ctx.pod);
   if(bladePlan()){
    syncBladeOwner(fromMenu);
    $('#previous').textContent='返回部署';
    hud.updateDeployBanner();
    hud.updateDeployPanelSummary();
    hud.updateDeployShardCard();
   }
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
  if(deploySession){showDeployedNode(getActiveDeployPlan());return;}
  if(ctx.pod.selected){focusRack('row');return;}
  const goBack=podFromRoute(entry.get('model'));
  if(!ctx.server){chooseModel(ctx.currentModel);return;}
  cancelPendingModelLoad();
  closePod();
  applyLevel();
  if(goBack)navigateModel(ctx.currentModel,0);
 }

 function togglePod(){
  if(ctx.pod)exitPod();
  else if(canShowPod()&&ctx.ready)openPod(exampleKey);
 }

 let outgoingRoute=null;
 function navigateModel(model,level){
  if(!opts.onNavigate||opts.embedded||deploySession)return;
  const params=new URLSearchParams({vendor:MODELS[model]?.vendor||'ascend',model,level:String(level)});
  outgoingRoute=params;
  entry=params;
  opts.onNavigate('/hardware?'+params);
 }

 function chooseModel(model){
  ++macroLoadSeq;
  if(is950Model(model)){
   if(getActiveDeployPlan()?.cardId==='950pr-128g')model='ascend-950pr';
   ctx.level=deploySession?2:0;
   navigateModel(model,0);
   loadModel(model);
   return;
  }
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
  const podSpec=SUPERPODS[key]??(key==='atlas-800i-a3'?A3_EXAMPLE:null);
  const glyph=button.querySelector('.pod-glyph');
  if(podSpec&&glyph){
   for(const {type} of cabinetRow(podSpec)){
    const bar=document.createElement('i');
    bar.className=type;
    glyph.append(bar);
   }
  }
  button.onclick=()=>activatePodProduct(key);
 }
 $('#scale-row-btn').onclick=()=>{
  if(!ctx.ready)return;
  if(deploySession){
   if(deploySession.mode==='pd'||deploySession.pool.nodeCount>1)enterMacroOverview();
   return;
  }
  if(ctx.drill||podBack){
   backToRack(true);
   return;
  }
  if(ctx.pod){
   if(ctx.pod.selected)focusRack('row');
   return;
  }
  if(ctx.platform==='ascend'){
   const targetPod=resolveDefaultAscendPodKey();
   if(targetPod)activatePodProduct(targetPod);
  }
 };
 $('#drill-blade-toggle').onclick=()=>{
  if(!ctx.ready||ctx.fabric||ctx.drill?.spec?.key!=='atlas-950')return;
  const nextBlade=ctx.cpuBlade?'npu':'cpu';
  const nextLevel=nextBlade==='cpu'&&ctx.level===4?3:Math.max(1,ctx.level);
  const drill={...ctx.drill,blade:nextBlade,level:nextLevel,module:1};
  podMemory['atlas-950']={rack:drill.selected.index,index:drill.index,blade:nextBlade,module:1};
  mountComputer(drill);
 };
 $('#hud-face-btn').onclick=()=>$('#rearview').click();
 for(const button of $$('[data-rack-view]'))button.onclick=()=>focusRack(button.dataset.rackView);
 $('#pod-cabinet').onclick=exampleCabinet;
 $('#drill-row').onclick=()=>backToRack(true);
 $('#drill-cabinet').onclick=()=>backToRack();
 $('#drill-device').onclick=()=>setLevel(1);
 $('#drill-module').onchange=e=>{
  if(ctx.fabric&&!e.target.value){setLevel(2);return;}
  const target=ctx.parts.find(o=>ctx.fabric?o.name===e.target.value:moduleId(o)===Number(e.target.value));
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

 function bladeSpec(){
  const pod=SUPERPODS['atlas-950'];
  return ctx.currentModel==='ascend-950pr'?{...pod,componentModel:ctx.currentModel,chip:'昇腾 950PR（示意）'}:pod;
 }

 function rebuild(location=null){
  const requested=ctx.level;
  releaseComputer();
  ctx.level=requested;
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
  ctx.rackSlots=[];ctx.dieRegions=[];ctx.selectedDieIndex=null;
  builders.hideGuides();
  ctx.server=ctx.cabinet=ctx.selection=ctx.focused=null;
  ctx.parts=[];ctx.pickables=[];
  ctx.cabinetDoor=null;
  ctx.bladeEntry=is950Model(ctx.currentModel);
  if(ctx.bladeEntry){
   location??=deploymentBladeLocation();
   const spec=bladeSpec();
   const selected=location?.selected??{type:'compute',index:0};
   const index=location?.index??0;
   if(ctx.level===0){
    openPod(spec.key,selected,location&&{rack:selected.index,index,blade:location.blade,module:location.module},true);
   }else{
    mountComputer({spec,selected,index,device:rackDevices(spec,'compute')[index],
     level:ctx.level,blade:location?.blade??'npu',module:location?.module??1});
   }
   return;
  }
  ctx.cabinet=configure(ctx.templates[rackKey(ctx.currentModel)].clone(true),true);
  cabinetRoot.add(ctx.cabinet);
  ctx.cabinet.traverse(o=>{if(o.userData.kind==='door')ctx.cabinetDoor=o;});
  ctx.doorOpen=false;ctx.doorAngle=0;ctx.doorMotion=null;
  doorButton.textContent='打开柜门';
  doorButton.setAttribute('aria-expanded','false');

  ctx.server=configure(ctx.templates[ctx.currentModel].clone(true),true);
  ctx.server.userData.hostKey=ctx.currentModel;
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
  if(ctx.pod&&ctx.level!==0){
   if(!deploySession&&!ctx.pod.spec)podBack={node:ctx.pod.node,plane:ctx.pod.plane,selected:ctx.pod.selected};
   if(!reduceMotion&&ctx.level===1&&ctx.pod.selected){
    const index=Math.max(0,ctx.drill?.index??ctx.pod.devices.indexOf(ctx.pod.device));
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
   const specMeta=MODELS[ctx.currentModel];
   const {group,positions}=populateRack(ctx.cabinet,model,specMeta.slots);
   cabinetRoot.add(group,buildRackAccessories(ctx.cabinet,model,positions,resources));
   const mw=(model.userData.width||4.8)+.10,mh=model.userData.height||1.75,md=(model.userData.depth||8)+.14;
   const computeUnits=ctx.cabinet.userData.computeUnits;
   const unitWord=ctx.currentModel==='gb200-nvl72'?'计算托盘':'整机节点';
   ctx.rackSlots=positions.map((pos,idx)=>{
    const startU=computeUnits?computeUnits[idx]:idx*(model.userData.rackUnits||4)+1;
    const endU=startU+(model.userData.rackUnits||4)-1;
    const uTag=startU===endU?`${startU}U`:`${startU}–${endU}U`;
    return {
     index:idx,
     extract:true,
     hoverText:`${specMeta.short} · ${unitWord} #${idx+1} (${uTag}) · 单击抽出整机 →`,
     box:new THREE.Box3(
      new THREE.Vector3(pos.x-mw/2,pos.y-.02,pos.z-md/2),
      new THREE.Vector3(pos.x+mw/2,pos.y+mh+.02,pos.z+md/2)
     )
    };
   });
   if(ctx.currentModel==='gb200-nvl72'&&positions.length>=9){
    const swMinY=positions[7].y+mh+0.025;
    const swMaxY=positions[8].y-0.025;
    ctx.rackSlots.push({
     index:-1,
     extract:false,
     infoNote:'19–27U 为 9 台 NVLink 交换托盘，组成 72 GPU 全互联域；单击上/下排 1U 计算托盘可抽出拆解。',
     hoverText:'NVLink 交换托盘 ×9 (19–27U) · 机柜级 72 GPU 互联域',
     box:new THREE.Box3(new THREE.Vector3(-mw/2,swMinY,-md/2),new THREE.Vector3(mw/2,swMaxY,md/2))
    });
   }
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
  ++macroLoadSeq;
  if(ctx.fabric&&n===4)return;
  if(ctx.pod?.spec&&n>0){extractDevice(n);return;}
  if(ctx.cpuBlade&&n===4)n=3;
  if(n===0&&(ctx.drill||podBack)){backToRack();return;}
  if(n==='cluster'||n==='pd-overview'){
   ctx.level=n;
  }else{
   ctx.level=Math.max(0,Math.min(4,Number(n)||0));
  }
  if(ctx.level===3||ctx.level===4)selectBladeModule();
  applyLevel();
 }

 function updateDiagram(p){
  const onPick=id=>{
    if(id==='fabric'){focusRack('fabric');return;}
    if(id==='row'){
     if(ctx.pod?.selected)focusRack('row');
     else if(ctx.drill||podBack)backToRack(true);
     return;
    }
    if(id.startsWith('pod:')){
     activatePodProduct(id.slice(4));
     return;
    }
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
     if(ctx.pod){
      extractDevice(n);
      return;
     }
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
     selectDieRegion(Number(value),true);
     return;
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
  if(ctx.drill&&!ctx.isMacroLevel()&&ctx.level!==4){
   podComputerDiagram($('#diagram'),ctx,onPick);
   return;
  }
  hardwareDiagram($('#diagram'),
   {model:ctx.currentModel,level:ctx.isMacroLevel()?0:ctx.level,spec:p,selected:ctx.selection?.userData,
    plate:ctx.plate,pod:ctx.pod,offerPod:canShowPod(),plan:getActiveDeployPlan()},
   onPick);

 }

 function syncTopFaceBtn(){
  const rvEl=$('#rearview'),hf=$('#hud-face-btn');
  if(!hf||!rvEl)return;
  hf.hidden=(rvEl.hidden&&ctx.level!==4)||Boolean(opts.embedded);
  if(!hf.hidden){
   const system=ctx.pod?.spec;
   if(!system&&!ctx.pod&&ctx.level===4){
    hf.textContent=ctx.showCallouts?'标注 · 显示':'标注 · 隐藏';
   }else if(!system&&!ctx.pod&&ctx.plate){
    hf.textContent='视角 · 正视';
   }else if(!system&&!ctx.pod&&ctx.level===3&&panelSide(ctx.selection)){
    hf.textContent=ctx.isRearView?'视角 · 内侧':'视角 · 外侧';
   }else{
    hf.textContent=ctx.isRearView?'视角 · 背面':'视角 · 正面';
   }
   const pressed=rvEl.getAttribute('aria-pressed');
   if(pressed!==null)hf.setAttribute('aria-pressed',pressed);
   else hf.removeAttribute('aria-pressed');
   hf.classList.toggle('active',rvEl.classList.contains('active'));
  }
 }
 ctx.syncTopFaceBtn=syncTopFaceBtn;

 function updateUI(){
  const p=ctx.pod?.spec?null:ctx.currentSpec();
  const activePlan=getActiveDeployPlan();
  const macro=ctx.isMacroLevel();
  const numLvl=macro?0:ctx.level;
  const system=ctx.pod?.spec;
  const currentPod=macro?null:ctx.pod?.key??ctx.drill?.spec.key??(podBack&&exampleKey);
  const single=ctx.bladeEntry;
  showReferences($,system,0);
  $('#drill-path').hidden=true;
  $('button[data-level="4"]').hidden=ctx.cpuBlade||ctx.fabric;
  $('button[data-level="4"]').disabled=ctx.cpuBlade||ctx.fabric;
  $('button[data-level="3"]').hidden=ctx.fabric&&ctx.level!==3;
  if(ctx.drill?.blade)rootEl.dataset.blade=ctx.drill.blade;
  else delete rootEl.dataset.blade;
  ctx.platform=system?'ascend':p.vendor;
  $('#pod-picker').hidden=ctx.platform!=='ascend'||!!deploySession||!!opts.embedded;
  $('#level-dock').hidden=false;
  const hasDeployMacro=Boolean(deploySession&&(deploySession.mode==='pd'||deploySession.pool.nodeCount>1));
  const nativePodKey=!deploySession?resolveDefaultAscendPodKey():null;
  const showMacroScaleBtn=!opts.embedded&&(hasDeployMacro||Boolean(nativePodKey));
  const scaleRowBtn=$('#scale-row-btn');
  const isPodRow=Boolean(ctx.pod&&!ctx.pod.selected&&!deploySession);
  const isMacroActive=macro||isPodRow;
  scaleRowBtn.hidden=!showMacroScaleBtn;
  $('#macroscale-label').textContent=deploySession
   ?(deploySession.mode==='pd'?'双池全景':'集群全景')
   :(nativePodKey==='atlas-800i-a3'?'384超节点':'超节点整列');
  scaleRowBtn.classList.toggle('active',isMacroActive);
  scaleRowBtn.setAttribute('aria-current',isMacroActive?'step':'false');

  const rackScope=$('#rack-scope');
  rackScope.hidden=!ctx.pod?.selected||!!deploySession||!!opts.embedded;
  $('#rack-fabric-name').textContent=system?system.fabricName:'总线设备柜';

  $('#rack-controls').hidden=!ctx.pod?.selected;
  if(ctx.pod?.selected)renderCabinetControls($,ctx.pod);
  const is950Scope=currentPod==='atlas-950'||(macro&&is950Model(ctx.currentModel));
  const is900Scope=currentPod==='atlas-900-a3';
  const is800PodScope=currentPod==='atlas-800i-a3';
  const rackTag=is950Scope?'44OU':is900Scope?'47U':ctx.currentModel==='gb200-nvl72'?'48U':'42U';
  const cabText=ctx.fabric?`${rackTag} ${(system??ctx.drill.spec).fabricName}`
   :currentPod||is950Scope?`${rackTag} 计算柜`:`${rackTag} 整座机柜`;
  $('#cabinetlabel').textContent=cabText;
  $('#serverlabel').textContent=ctx.fabric?(is950Scope?'5OU 互联设备':'2U 总线设备'):is950Scope?'1OU 计算刀片':is900Scope?'8U 计算节点':is800PodScope?'10U 整机':'抽出整机';
  $('#boardlabel').textContent=ctx.fabric?'内部结构':is950Scope||is900Scope?'主板与液冷':'展开内部';
  if(system)$('#modulelabel').textContent='NPU 模组';

  $('#pod-front').hidden=!ctx.pod;
  $('#pod-exit').hidden=!!deploySession||!ctx.pod||(!ctx.server&&!ctx.pod.selected);
  $('#pod-exit').textContent=ctx.pod?.selected?'返回整排':system?'返回单机拆解视图':'返回单柜';
  $('#pod-controls').hidden=!ctx.pod||Boolean(system||ctx.pod.selected);
  for(const b of $$('[data-rack-view]')){
   const on=b.dataset.rackView===(ctx.pod?.selected?.type??'row');
   b.classList.toggle('active',on);
   b.setAttribute('aria-pressed',String(on));
  }
  for(const b of $$('[data-pod-key]')){
   const on=!single&&b.dataset.podKey===currentPod;
   b.classList.toggle('active',on);
   b.setAttribute('aria-pressed',String(on));
  }
  $$('[data-level]').forEach(b=>{
   const lv=+b.dataset.level;
   const on=!isMacroActive&&(lv===0?ctx.level===0&&(!ctx.pod||Boolean(ctx.pod.selected)):lv===ctx.level);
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
   const on=single?b.dataset.modelKey==='ascend-950dt':!currentPod&&b.dataset.modelKey===ctx.currentModel;
   if(b.dataset.modelKey==='ascend-950dt'){
    b.querySelector('.model-gen-pill').textContent=on&&ctx.currentModel==='ascend-950pr'?'950PR':'950DT';
   }
   b.classList.toggle('active',on);
   b.setAttribute('aria-pressed',String(on));
  });

  rootEl.dataset.level=String(ctx.level);
  rootEl.dataset.scale=isPodRow?'row':String(ctx.level);
  rootEl.dataset.platform=ctx.platform;
  rootEl.dataset.model=single?ctx.currentModel:system?.key??ctx.drill?.spec.key??ctx.currentModel;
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
   renderSuperpod($,ctx.pod,targetId=>{
    if(typeof targetId==='string'&&targetId.startsWith('level:')){
     extractDevice(Number(targetId.split(':')[1]));
    }else{
     if(deploySession)extractDevice(2);
     else focusRack(targetId);
    }
   });
   const sysRv=$('#rearview');
   sysRv.setAttribute('aria-pressed',String(ctx.isRearView));
   sysRv.classList.toggle('active',ctx.isRearView);
   updateExtraction($,ctx.pod);
   if(deploySession){
    $('#previous').textContent='返回部署';
    hud.updateDeployBanner();
    hud.updateDeployPanelSummary();
    hud.updateDeployShardCard();
   }
   syncTopFaceBtn();
   runtime.invalidateStageLayoutMetrics?.();
   return;
  }
  if(ctx.drill||podBack||ctx.pod?.selected)rootEl.dataset.rackView=ctx.fabric?'fabric':'compute';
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
  if(is950Scope||ctx.fabric)$('#download').removeAttribute('href');
  else $('#download').href=assetUrl(ctx.currentModel);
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
   ?`左侧为 Prefill 池（kv_producer，${deploySession.prefill.cardId==='950pr-128g'?'950PR · 芯片示意':MODELS[deploySession.prefill.targetModel]?.short||''}），右侧为 Decode 池（kv_consumer，${deploySession.decode.cardId==='950pr-128g'?'950PR · 芯片示意':MODELS[deploySession.decode.targetModel]?.short||''}），中间经 ${deploySession.connector||'MooncakeConnectorV1'} RDMA 通道搬运 KV 块。点击任意一侧的计算节点可查看模组与逻辑设备。`
   :(ctx.level==='cluster'
    ?`按当前部署方案展示 ${activePlan?.nodeCount||2} 个 ${p.short} 节点。${is950Scope?'44OU 计算柜与刀片位置用于示意部署映射。':''}节点前方的色条表示设备内存占用。点击节点可查看 Rank 分布和逐卡预算。`
    :[
     p.rackDesc||`42U 通用教学机柜，按每 U 44.45 mm 的高度排放 ${p.slots} 台 ${p.u}U 节点。打开柜门可观察前面板，切到背面可查看供电和网络线束。`,
     p.serverDesc,
     ctx.isDeployOverlayActive()&&ctx.currentModel==='atlas-800i-a3'
      ?'为看清 16 个逻辑设备，图中将 A2、A1 两个 NPU 抽屉的模组分组摊开。每个模组对应两个逻辑 ID。点击部件列表中的抽屉，可查看上下相对的安装方式。'
      :ctx.isDeployOverlayActive()&&ctx.currentModel==='atlas-800-3000'
       ?'为对照 Rank，图中把四张 300I Duo 平铺在机箱上方。每张卡对应两个设备。单独查看转接框时可见两组上下叠放的板卡。'
       :ctx.isDeployOverlayActive()?(single?'移开共用冷板，Rank 柱对准各模组的封装。':'为看清 Rank 和显存柱，已将载板移到机箱上方。')+p.insideDesc:p.insideDesc,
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
     ['集群节点',`${activePlan.nodeCount} ${is950Scope?'个逻辑节点':'台整机'}`],
     ['逻辑 Ranks',`${activePlan.totalRanks} Ranks`],
     ['节点机型',`${p.short} (${p.u}${is950Scope?'OU':'U'})`]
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
   rv.setAttribute('aria-pressed',String(ctx.isRearView));
   rv.classList.toggle('active',ctx.isRearView);
   $('#stagecode').textContent='00 / A3 · 384';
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
   rv.hidden=!opts.embedded;rv.textContent=ctx.showCallouts?'隐藏标注':'显示标注';rv.setAttribute('aria-pressed',String(ctx.showCallouts));rv.classList.toggle('active',ctx.showCallouts);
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
  if(ctx.drill&&!macro)showReferences($,ctx.drill.spec,ctx.cpuBlade?1:ctx.level,ctx.templates[ctx.drill.spec.componentModel].userData.source,ctx.fabric);
  if(!macro)updateChipPath(ctx,podBack);
  if(deploySession)$('#drill-path').hidden=true;
  const bladeToggle=$('#drill-blade-toggle');
  if(bladeToggle){
   const canSwitchBlade=!ctx.fabric&&ctx.drill?.spec?.key==='atlas-950'&&ctx.level>=1;
   bladeToggle.hidden=!canSwitchBlade;
   if(canSwitchBlade){
    bladeToggle.textContent=ctx.cpuBlade?'切至 NPU 刀片':'切至 CPU 刀片';
   }
  }
  syncTopFaceBtn();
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
   if(ctx.pod.selected)extractDevice();
   else focusRack('compute');
   return;
  }
  if(ctx.fabric&&ctx.level===2){
   ctx.selection=ctx.parts.find(o=>o.userData.kind==='switch');
   setLevel(3);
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
   if(deploySession)exitPod();
   else focusRack(ctx.pod.selected?'row':'fabric');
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
  if(!ctx.ready)return;
  const targetLevel=+b.dataset.level;
  if(ctx.pod){
   if(targetLevel===0){
    if(!ctx.pod.selected){
     if(ctx.pod.spec)focusRack('compute');
     else exampleCabinet();
    }
    return;
   }
   extractDevice(targetLevel);
   return;
  }
  if((targetLevel===4||(targetLevel===3&&ctx.level!==3))&&!['npu','gpu'].includes(ctx.selection?.userData.kind))builders.defaultModule();
  showLevel(targetLevel);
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
  if(ctx.pod?.spec&&ctx.pod.device&&!ctx.fabric)selectRackDevice(-1);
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

 const onPointerDown=e=>{
  if(!e.isPrimary||e.button!==0)return;
  down=[e.clientX,e.clientY,e.pointerId];
 };
 const onPointerCancel=()=>{down=null;clearHover();deployMacro.clearHover();};
 const onPointerMove=e=>{
  if(ctx.viewerDisposed||!ctx.ready||down)return;
  if(ctx.pod){
   const pick=runtime.raycastPod(e);
   const changed=runtime.setHoverBox(pick?.hoverBox??null);
   showHoverPill(pick?.hoverText??null,e.clientX,e.clientY);
   if(changed)runtime.invalidate(false);
   return;
  }
  if(ctx.isMacroLevel()){
   const hit=runtime.raycastMacroAt(e);
   const changed=deployMacro.setHoverEntry(hit);
   showHoverPill(hit?.hoverText??null,e.clientX,e.clientY);
   if(changed)runtime.invalidate(false);
   return;
  }
  if(ctx.level===0){
   const slot=runtime.raycastRackSlot(e);
   const changed=runtime.setHoverBox(slot?{anchor:cabinetRoot,box:slot.box}:null);
   showHoverPill(slot?.hoverText??null,e.clientX,e.clientY);
   if(changed)runtime.invalidate(false);
   return;
  }
  if(ctx.level===1){
   const part=runtime.raycastPart(e,true);
   if(part&&part!==ctx.server){
    setHover(part,e.clientX,e.clientY,`${part.userData.label} · 单击展开机箱内部 →`);
   }else if(part===ctx.server){
    setHover(
     ctx.server,
     e.clientX,
     e.clientY,
     `${ctx.currentSpec().short} · 单击打开机箱查看内部 →`,
     {anchor:ctx.server,box:ctx.server.userData.localProxyBox}
    );
   }else{
    clearHover();
   }
   return;
  }
  if(ctx.level===3){
   const hit=runtime.raycastFocus(e);
   if(ctx.plate){
    const pick=ctx.plate.pick(hit);
    if(pick){
     const memberObj=pick.source?ctx.plate.selected.members.find(m=>m.source===pick.source)?.module:null;
     const changed=runtime.setHoverBox(memberObj?.userData?.localProxyBox?{anchor:memberObj,box:memberObj.userData.localProxyBox}:{anchor:ctx.focused,box:ctx.focused.userData.localProxyBox});
     const lbl=pick.source?`ACU${pick.source.userData.acu} · 单击查看该模组 →`:'共用冷板 · 单击切换此对模组';
     showHoverPill(lbl,e.clientX,e.clientY);
     if(changed)runtime.invalidate(false);
    }else{
     clearHover();
    }
    return;
   }
   const child=focusChild(hit);
   if(child){
    const focusObj=ctx.focused.getObjectByName(child.name)||ctx.focused;
    const changed=runtime.setHoverBox(focusObj.userData?.localProxyBox?{anchor:focusObj,box:focusObj.userData.localProxyBox}:null);
    showHoverPill(`${child.userData.label} · 单击聚焦观察 →`,e.clientX,e.clientY);
    if(changed)runtime.invalidate(false);
   }else if(hit&&['npu','gpu'].includes(ctx.selection?.userData.kind)&&!ctx.cpuBlade){
    const changed=runtime.setHoverBox({anchor:ctx.focused,box:ctx.focused.userData.localProxyBox});
    showHoverPill(`${ctx.selection.userData.label} · 单击透视封装晶粒 (Die) →`,e.clientX,e.clientY);
    if(changed)runtime.invalidate(false);
   }else if(hit&&detailDestination(ctx)?.part){
    const dest=detailDestination(ctx);
    const changed=runtime.setHoverBox({anchor:ctx.focused,box:ctx.focused.userData.localProxyBox});
    showHoverPill(`单击查看 ${dest.label} →`,e.clientX,e.clientY);
    if(changed)runtime.invalidate(false);
   }else{
    clearHover();
   }
   return;
  }
  if(ctx.level===4){
   const reg=runtime.raycastDieRegion(e);
   const changed=runtime.setHoverBox(reg?{anchor:ctx.focused,box:reg.box}:null);
   showHoverPill(reg?`${reg.item.title} · 单击高亮定位`:null,e.clientX,e.clientY);
   if(changed)runtime.invalidate(false);
   return;
  }
  if(ctx.level!==2)return;
  const dr=runtime.raycastDeployRank(e);
  const activePlan=getActiveDeployPlan();
  if(dr){
   const sub=activePlan?.diesPerSlot>1?` · ${activePlan.dieWord} ${dr.deviceIndex}`:'';
   setHover(dr.part,e.clientX,e.clientY,`Rank ${dr.rank} (${dr.part?.userData.label||'NPU'}${sub}) · 点击查看单卡切分`);
   return;
  }
  const part=runtime.raycastPart(e,false);
  if(part)setHover(part,e.clientX,e.clientY);
  else clearHover();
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
  if(start&&e.pointerId!==start[2])return;
  down=null;
  if(ctx.viewerDisposed||!ctx.ready||!start||e.button!==0||Math.hypot(e.clientX-start[0],e.clientY-start[1])>6)return;
  if(ctx.pod){
   const pick=runtime.raycastPod(e);
   if(!pick)return;
   if(pick.rack){
    focusRack(pick.rack.type,pick.rack.index);
    if(pick.device!==undefined)selectRackDevice(pick.device);
   }
   else if(pick.cabinetIndex!==undefined)focusRack('compute',pick.cabinetIndex);
   else if(pick.rearInterconnect)runtime.frame({view:'front'});
   else if(pick.device!==undefined){
    if(pick.blade==='io'){
     const curIdx=ctx.pod.devices.indexOf(ctx.pod.device);
     const startIdx=pick.groupStartIdx??pick.device;
     const keepBlade=ctx.pod.blade||'npu';
     if(bladePlan()){
      selectRackDevice(curIdx>=startIdx&&curIdx<startIdx+4?curIdx:startIdx,false,'io');
      $('#stepnote').textContent=`共享 IO 转换刀片 · 供节点 ${startIdx+1}–${startIdx+4} 共用，不承载 Rank。`;
     }else if(curIdx>=startIdx&&curIdx<startIdx+4){
      $('#stepnote').textContent=`共享 IO 转换刀片 · 当前所选逻辑节点 ${curIdx+1} 与节点 ${startIdx+1}–${startIdx+4} 共用此刀片。`;
      runtime.invalidate(false);
     }else{
      selectRackDevice(startIdx,false,keepBlade);
     }
    }else{
     const blade=pick.blade==='cpu'?'cpu':'npu';
     if(pick.extract){
      selectRackDevice(pick.device,false,blade);
      extractDevice(1,undefined,blade);
     }else{
      const same=ctx.pod.devices[pick.device]===ctx.pod.device;
      selectRackDevice(same?-1:pick.device,false,blade);
     }
    }
   }
   else if(pick.node===ctx.pod.node)setLevel(1);
   else if(pick)selectPod(pick);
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
  if(ctx.level===0){
   const slot=runtime.raycastRackSlot(e);
   if(slot?.extract)setLevel(1);
   else if(slot?.infoNote)$('#stepnote').textContent=slot.infoNote;
   return;
  }
  if(ctx.level===1){
   const hit=runtime.raycastPart(e,true);
   if(hit)setLevel(2);
   return;
  }
  if(ctx.level===3){
   const hit=runtime.raycastFocus(e);
   if(ctx.plate){
    const pick=ctx.plate.pick(hit);
    if(pick){
     if(pick.source&&ctx.plate.selected===ctx.plate.pairs[pick.index]){
      ctx.selection=pick.source;
      setLevel(3);
     }else{
      choosePair(pick.index,pick.source);
     }
    }
   }else{
    const part=focusChild(hit);
    if(part){
     ctx.selection=part;
     setLevel(3);
    }else if(hit&&['npu','gpu'].includes(ctx.selection?.userData.kind)&&!ctx.cpuBlade){
     setLevel(4);
    }else if(hit&&detailDestination(ctx)?.part){
     ctx.selection=detailDestination(ctx).part;
     setLevel(3);
    }
   }
   return;
  }
  if(ctx.level===4){
   const reg=runtime.raycastDieRegion(e);
   if(reg)selectDieRegion(reg.index,false);
   return;
  }
  if(ctx.level!==2)return;
  const dr=runtime.raycastDeployRank(e);
  if(dr){
   selectDeployRank(ctx.selectedDeployRank===dr.rank?null:dr.rank);
   return;
  }
  const picked=runtime.raycastPart(e,false);
  if(picked){
   ctx.selection=picked;
   setLevel(3);
  }
 };
 runtime.renderer.domElement.addEventListener('pointerdown',onPointerDown,{signal});
 runtime.renderer.domElement.addEventListener('pointermove',onPointerMove,{signal});
 runtime.renderer.domElement.addEventListener('pointerleave',onPointerLeave,{signal});
 runtime.renderer.domElement.addEventListener('pointercancel',onPointerCancel,{signal});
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
  normalizeCpuLevel(location);
  const drill=location?.level&&(key!==exampleKey||location.selected.type==='fabric')?location:null;
  const next=key===exampleKey?key:ctx.currentModel;
  return loadModel(next,key,drill,location);
 }

 function restorePodLocation(location){
  const {selected,level,index,module,plane,blade,spec}=location;
  if(selected.type==='fabric'){
   openPod(spec.key,selected,{fabricIndex:index,plane,node:19},true);
  }else if(spec.key===exampleKey){
   const previous={selected,node:selected.index*spec.compute.length+index,plane};
   if(!level){openPod(exampleKey,selected,previous,true);return;}
   podBack=previous;
   ctx.activeAcu=ctx.selection=ctx.parts.find(o=>moduleId(o)===module);
   setLevel(level);
  }else{
   openPod(spec.key,selected,null,true);
   selectRackDevice(index,false,blade);
   ctx.pod.module=module;
  }
 }

 async function loadModel(nextKey,podKey=null,drill=null,location=null){
  if(ctx.viewerDisposed||!MODELS[nextKey])return;
  // Product rows are self-contained. Load original component geometry
  // only when a real compute device is extracted.
  const rackProduct=Boolean(SUPERPODS[podKey]);
  const single=!podKey&&is950Model(nextKey);
  const needed=new Set(podKey===exampleKey?[exampleKey,'cabinet']:drill?[drill.spec.componentModel]:rackProduct?[]:
   single?[nextKey]:[rackKey(nextKey),nextKey]);
  if(deploySession?.mode==='pd'&&(ctx.level==='pd-overview'||entry.get('level')==='pd-overview')){
   if(MODELS[deploySession.prefill.targetModel])needed.add(deploySession.prefill.targetModel);
   if(MODELS[deploySession.decode.targetModel])needed.add(deploySession.decode.targetModel);
  }
  ctx.activeLoadNeeded=new Set(needed);
  const cached=[...needed].every(k=>Boolean(ctx.templates[k]));
  if(ctx.ready&&ctx.server&&nextKey===ctx.currentModel&&cached&&!rackProduct&&!location&&!drill&&!ctx.drill&&!ctx.pod)return;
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
   if(is950Model(nextKey))lastAscendModel='ascend-950dt';
   else if(ASCEND_KEYS.includes(nextKey))lastAscendModel=nextKey;
   else if(NVIDIA_KEYS.includes(nextKey))lastNvidiaModel=nextKey;
   ctx.platform=MODELS[nextKey].vendor;
   if(location){
    // A cabinet link belongs to the SuperPoD even when the preceding
    // standalone PR view used the same physical blade.
    ctx.bladeEntry=false;
    closePod();
    podBack=null;
    ctx.level=0;
    const flow=entry.get('flow');
    ctx.dieFlowMode=location.level===4&&DIE_FLOW_MODES.includes(flow)?flow:'off';
   }
   if(single){
    const params=withPodLocation(entry);
    const at=!deploySession&&is950Model(params.get('model'))&&params.get('rackView')!=='fabric'?
     podLocation('atlas-950',params):null;
    normalizeCpuLevel(at);
    rebuild(at);
   }
   else if(drill){
    const host=ctx.drill?ctx.drill.restore.host:ctx.server;
    if(podKey===exampleKey&&host?.userData.hostKey!==nextKey)rebuild();
    mountComputer(drill);
   }
   else{
    if(!rackProduct)rebuild();
    if(location)restorePodLocation(location);
    else if(podKey)openPod(podKey,null,null,true);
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
    replayingPendingNav=true;
    try{
     syncNavigation(queued);
    }finally{
     replayingPendingNav=false;
    }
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
  if(pull&&pull!==ctx.animation?.pull)finishExtraction();
  if(ctx.level===4&&ctx.showCallouts)builders.projectCallouts();
  if(ctx.level===2||ctx.level===3||ctx.pod||(ctx.fabric&&ctx.level===1&&!pull))focusLabels.project();
  if(ctx.isMacroLevel())deployMacro.projectLabels();
  else if(ctx.level===2)overlay.projectDeployLabels();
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
  const moveBlade=bladePlan()&&(previousRank!==ctx.selectedDeployRank||ctx.isUnassignedBlade());
  if(changed||previousNode!==ctx.selectedDeployNode||missingPdTpl||moveBlade){
   if(ctx.drill)syncDeploymentBlade();
   if(macro)ctx.level=next.mode==='pd'?'pd-overview':plan.nodeCount>1?'cluster':2;
   if(ctx.currentModel!==plan.targetModel||missingPdTpl||!ctx.server)loadModel(plan.targetModel);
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
  // The router echoes our own model change in a later React effect. The
  // viewer may already be several levels deeper by then. Consume only the
  // matching echo, leaving Back/Forward and external locations actionable.
  if(outgoingRoute){
   const sent=outgoingRoute;
   outgoingRoute=null;
   const received=withPodLocation(params);
   if([...sent].every(([k,v])=>received.get(k)===v)&&
      [...received.keys()].every(k=>k==='site'||sent.has(k))){
    entry=new URLSearchParams(params);
    return true;
   }
  }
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
   if(rawRank===null&&rawNode!==null&&/^\d+$/.test(rawNode)){
    const nodeIdx=Number(rawNode);
    if(nodeIdx!==ctx.selectedDeployNode)selectDeployNode(nodeIdx,false);
   }
  }else if(deploySession){
   return false;
  }else{
   const requested=params.get('model');
   const rawModel=Object.hasOwn(MODELS,requested)||podFromRoute(requested)?requested:
    params.get('vendor')==='nvidia'?lastNvidiaModel:'atlas-800t-a2';
   if(is950Model(rawModel)){
    params=withPodLocation(params);
    if(ctx.currentModel!==rawModel||!ctx.bladeEntry||entry.toString()!==params.toString()){
     entry=new URLSearchParams(params);
     ctx.level=resolveInitialLevel();
     pendingRearView=params.get('rear')==='1';
     ctx.dieFlowMode=ctx.level===4&&DIE_FLOW_MODES.includes(params.get('flow'))?params.get('flow'):'off';
     loadModel(rawModel);
    }
    return true;
   }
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
    const wantPodRear=params.get('rear')==='1';
    if(ctx.bladeEntry||(ctx.pod?.key??ctx.drill?.spec.key??(podBack&&exampleKey))!==podKey||(wasLocated&&changed)){
     pendingRearView=wantPodRear;
     ctx.bladeEntry=false;
     openPod(podKey);
    }
    if(wantPodRear&&ctx.ready){
     pendingRearView=false;
     runtime.frame({view:'rear'});
    }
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
