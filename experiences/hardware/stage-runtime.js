import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {createMonographStage} from '../../src/app/three/createMonographStage.ts';
import {createConfiguredGLTFLoader} from '../../src/app/three/gltfLoader.ts';
import {panelSide,rackKey} from './assembly-layout.js';
import {boardPose,detailDistance} from './board-camera.js';
import {enhanceTemplateMaterials,getDieFlowSpec} from './hardware-specs.js';
import {disposeGroup} from './level-builders.js';

function createContactAoTexture(hexColor){
 const size=256;
 const canvas=document.createElement('canvas');
 canvas.width=size;
 canvas.height=size;
 const ctx=canvas.getContext('2d');
 if(ctx){
  const clean=String(hexColor||'#181b20').replace('#','');
  const num=Number.parseInt(clean,16)||0x181b20;
  const r=(num>>16)&255,g=(num>>8)&255,b=num&255;
  const rgba=a=>`rgba(${r},${g},${b},${a})`;
  ctx.clearRect(0,0,size,size);
  const grad=ctx.createRadialGradient(size*.5,size*.5,size*.06,size*.5,size*.5,size*.48);
  grad.addColorStop(0,rgba(.86));
  grad.addColorStop(.45,rgba(.36));
  grad.addColorStop(.78,rgba(.09));
  grad.addColorStop(1,rgba(0));
  ctx.fillStyle=grad;
  ctx.fillRect(0,0,size,size);
 }
 const tex=new THREE.CanvasTexture(canvas);
 tex.needsUpdate=true;
 return tex;
}

export function createHardwareStageRuntime(ctx){
 const embedded=Boolean(ctx.opts.embedded);
 const stageEl=ctx.$('#stage');
 let frameWait=0,frameFence=null;

 function cancelFirstFrame(){
  if(frameWait)cancelAnimationFrame(frameWait);
  frameWait=0;
  if(frameFence){
   const gl=stage.renderer.getContext();
   if(!gl.isContextLost())gl.deleteSync(frameFence);
   frameFence=null;
  }
 }

 const stage=createMonographStage({
  container:stageEl,
  prependCanvas:true,
  theme:ctx.currentTheme,
  profile:embedded?'hardware-embedded':'hardware',
  alpha:embedded,
  antialias:true,
  fog:{near:46,far:120},
  minDpr:embedded?1.35:1,
  maxDpr:2,
  pmremSigma:0.04,
  shadowMap:embedded
   ?{enabled:false,autoUpdate:false,type:THREE.PCFShadowMap,mapSize:1536,normalBias:.007,bias:-.00015,radius:2.4}
   :{enabled:false,autoUpdate:false},
  onRender:now=>ctx.onStageRender(now),
  onPause:()=>{ctx.dieFlowLastTs=0;ctx.macroAnimLastTs=0;},
  onContextLost:()=>{
   cancelFirstFrame();
   if(embedded&&!ctx.viewerDisposed)ctx.opts.onModelError?.();
  }
 });

 const {renderer,scene}=stage;
 const key=stage.lights.key;
 const camera=new THREE.PerspectiveCamera(34,1,.08,190);
 const controls=new OrbitControls(camera,renderer.domElement);
 controls.enableDamping=true;
 controls.dampingFactor=0.075;
 controls.maxPolarAngle=Math.PI*.485;
 controls.minDistance=.85;
 controls.maxDistance=72;
 controls.autoRotateSpeed=.45;

 const contactAoCache={};
 function getContactAoTexture(theme){
  const k=theme==='basalt'?'basalt':'porcelain';
  if(!contactAoCache[k]){
   contactAoCache[k]=createContactAoTexture(k==='basalt'?'#05070b':'#181b20');
  }
  return contactAoCache[k];
 }
 let contactAoTex=getContactAoTexture(ctx.currentTheme);
 const groundMat=new THREE.MeshBasicMaterial({
  map:contactAoTex,
  transparent:true,
  opacity:ctx.currentTheme==='basalt'?.34:.18,
  depthWrite:false
 });
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(18,16),groundMat);
 ground.rotation.x=-Math.PI/2;
 ground.position.set(0,-.145,0);
 ground.renderOrder=-1;
 scene.add(ground);

 const plinth=new THREE.Mesh(
  new THREE.CylinderGeometry(7.4,7.6,.3,64),
  new THREE.MeshStandardMaterial({color:'#e5e3d4',roughness:.85})
 );
 plinth.position.y=.01;
 plinth.receiveShadow=true;
 plinth.castShadow=true;
 plinth.visible=false;
 scene.add(plinth);

 function afterFirstDraw(loadSeq){
  if(!embedded){ctx.notifyReadyOnce();return;}
  if(ctx.isNotifiedReady())return;
  if(loadSeq!==undefined&&typeof ctx.isCurrentModelLoad==='function'&&!ctx.isCurrentModelLoad(loadSeq))return;
  cancelFirstFrame();
  const gl=renderer.getContext();
  frameFence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  gl.flush();
  const poll=()=>{
   frameWait=0;
   if(ctx.viewerDisposed)return;
   if(loadSeq!==undefined&&typeof ctx.isCurrentModelLoad==='function'&&!ctx.isCurrentModelLoad(loadSeq)){
    cancelFirstFrame();
    return;
   }
   if(gl.isContextLost()){
    cancelFirstFrame();
    ctx.opts.onModelError?.();
    return;
   }
   const result=frameFence?gl.clientWaitSync(frameFence,0,0):gl.WAIT_FAILED;
   if(result===gl.WAIT_FAILED){
    cancelFirstFrame();
    ctx.opts.onModelError?.();
    return;
   }
   if(result===gl.TIMEOUT_EXPIRED){
    frameWait=requestAnimationFrame(poll);
    return;
   }
   cancelFirstFrame();
   if(loadSeq!==undefined&&typeof ctx.isCurrentModelLoad==='function'&&!ctx.isCurrentModelLoad(loadSeq))return;
   ctx.notifyReadyOnce();
  };
  frameWait=requestAnimationFrame(poll);
 }

 function overlayBoard(){
  if(ctx.level!==2||!ctx.isDeployOverlayActive())return null;
  return ctx.currentModel==='atlas-800i-a3'?ctx.server:ctx.parts.find(o=>o.userData.kind==='board');
 }

 function visibleBounds(object){
  object.updateWorldMatrix(true,true);
  const box=new THREE.Box3(),sub=new THREE.Box3();
  object.traverseVisible(o=>{
   if(!o.isMesh)return;
   if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();
   box.union(sub.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
  });
  return box;
 }

 function isolateBoard(){
  if(!embedded||!ctx.isDeployOverlayActive())return;
  const parents=new Set();
  for(const board of ctx.parts.filter(o=>o.userData.kind==='board')){
   for(let part=board.parent;part&&part!==ctx.server.parent;part=part.parent)parents.add(part);
  }
  for(const parent of parents){
   for(const child of parent.children){
    if(child.userData.kind!=='board'&&!parents.has(child))child.visible=false;
   }
  }
 }

 function syncContactAo(){
  const isBasalt=ctx.currentTheme==='basalt';
  const baseOp=isBasalt?.34:.18;
  if(embedded&&ctx.level===2&&ctx.isDeployOverlayActive()){
   const board=overlayBoard();
   if(board){
    const box=visibleBounds(board);
    const size=box.getSize(new THREE.Vector3());
    box.getCenter(ground.position);
    ground.position.y=box.min.y-.045;
    ground.scale.set(size.x/10,size.z/9,1);
    groundMat.opacity=isBasalt?.75:.46;
    return;
   }
  }
  if(ctx.isMacroLevel()){
   ground.scale.set(2.4,2.0,1);
   ground.position.set(0,-.16,0);
   groundMat.opacity=baseOp*.75;
  }else if(ctx.level===0){
   ground.scale.set(1.18,1.04,1);
   ground.position.set(0,-.145,0);
   groundMat.opacity=baseOp;
  }else if(ctx.level<=2){
   ground.scale.set(.94,.82,1);
   ground.position.set(0,-.145,0);
   groundMat.opacity=baseOp;
  }else{
   ground.scale.set(.36,.32,1);
   ground.position.set(0,-.08,0);
   groundMat.opacity=baseOp*.88;
  }
 }

 function updateShadowFrustum(target){
  const span=ctx.isMacroLevel()?(ctx.deployMacro?.cameraPose?.shadowSpan||22):([19,6.8,8.5,2.1,1.15][ctx.level]||8);
  if(embedded){
   renderer.shadowMap.enabled=key.castShadow=ctx.level===2&&ctx.isDeployOverlayActive();
   if(key.castShadow){
    const c=key.shadow.camera;
    c.left=c.bottom=-3.8;
    c.right=c.top=3.8;
    c.near=4;c.far=25;
    c.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate=true;
   }
  }
  key.target.position.copy(target);
  key.target.updateMatrixWorld();
  key.position.set(target.x-span*.55,target.y+span*1.35,target.z+span*.82);
  syncContactAo();
 }

 let cachedStageMetrics=null;

 function invalidateStageLayoutMetrics(){
  cachedStageMetrics=null;
 }

 function hudHeight(){
  if(embedded)return 0;
  const hud=ctx.$('.hw-top-hud'),banner=ctx.$('#deploy-banner');
  const bottom=Math.max(hud.offsetTop+hud.offsetHeight,banner.hidden?0:banner.offsetTop+banner.offsetHeight);
  return Math.max(0,bottom-stageEl.offsetTop);
 }

 function getStageLayoutMetrics(){
  if(cachedStageMetrics)return cachedStageMetrics;
  const rect=stageEl.getBoundingClientRect();
  cachedStageMetrics={
   w:rect.width||1,
   h:rect.height||1,
   hud:hudHeight()
  };
  return cachedStageMetrics;
 }

 function sampleRange(measure){
  const pose=ctx.level===2?ctx.builders.positionServer:ctx.builders.positionFocus;
  try{
   pose(0);measure();
   pose(1);measure();
  }finally{
   pose(ctx.spread);
   (ctx.level===2?ctx.server:ctx.focused).updateWorldMatrix(true,true);
  }
 }

 function cameraPose(view,keepDirection){
  const w=stageEl.clientWidth,h=stageEl.clientHeight;
  const rear=view==='rear',top=view==='top';
  if(ctx.isMacroLevel()){
   const macro=ctx.deployMacro.cameraPose;
   if(!macro)return null;
   const target=rear?macro.rearTarget:macro.target;
   const pos=top?target.clone().add(new THREE.Vector3(0,macro.topDist||36,.08)):rear?macro.rearPos:macro.pos;
   const direction=pos.clone().sub(target);
   const margin=embedded?18:hudHeight()+18;
   const fitted=boardPose(ctx.deployMacro.root,[],null,w,h,direction,34,{
    top:Math.min(h*.38,margin),bottom:Math.min(h*.08,36),side:Math.min(w*.13,110)
   });
   return {...(fitted||{target,pos}),near:macro.near||.6,far:macro.far||165};
  }
  const board=overlayBoard();
  const embeddedBoard=embedded&&board;
  const slim=ctx.server.userData.rackUnits<=2;
  const panel=ctx.level===3?panelSide(ctx.selection)*(rear?-1:1):0;
  const direction=keepDirection?camera.position.clone().sub(controls.target)
   :top?new THREE.Vector3(0,1,.001)
   :embeddedBoard?new THREE.Vector3(.32,ctx.currentModel==='atlas-800-3000'?.98:.82,1)
   :board?new THREE.Vector3(...(rear?[-.36,.83,-1]:[.36,1.08,1]))
   :ctx.level===0?new THREE.Vector3(...(rear?[-.45,.174,-1]:[.68,.32,1]))
   :ctx.level===1?new THREE.Vector3(...(rear?[-.43,slim?.20:.27,-1]:[.55,slim?.26:.34,1]))
   :ctx.level===2?new THREE.Vector3(...(rear?[-.60,.72,-1]:[.68,.81,1]))
   :panel?new THREE.Vector3(.46*panel,.37,panel)
   :ctx.level===3?new THREE.Vector3(.72,.79,1)
   :new THREE.Vector3(.72,1.08,1.22);
  if(ctx.level===4){
   const pci=ctx.currentModel==='atlas-800-3000'||ctx.currentModel==='h100-nvl-pcie';
   const sxm=ctx.currentModel==='dgx-h100'||ctx.currentModel==='dgx-b200';
   const target=new THREE.Vector3(0,.33,pci?-.08:sxm?.04:-.02);
   const pins=ctx.currentSpec().dieCallouts.map(item=>item.pos);
   for(const {from,to} of getDieFlowSpec(ctx.currentModel,'interconnect',ctx.currentSpec().memory).tracks)pins.push(from,to);
   const distance=Math.max(
    (pci?2.58:sxm?2.28:1.95)*Math.max(1,1.08*h/Math.max(1,w)),
    detailDistance(pins,direction,target.clone().sub(ctx.dieFlowRoot.position),w,h,hudHeight(),34)
   );
   return {target,pos:target.clone().add(direction.setLength(distance)),near:.05,far:18};
  }
  const subject=embeddedBoard||[ctx.cabinetRoot,ctx.server,ctx.server,ctx.focused][ctx.level];
  if(!subject)return null;
  const margin=Math.min(h*.113,ctx.level===1?87:ctx.level===3?75:62);
  const options=embeddedBoard?{}:{
   side:w*(ctx.level===1?.113:.075),
   top:Math.min(h*.38,hudHeight()+margin*.43),
   bottom:margin,
   sample:ctx.level===2||ctx.level===3?sampleRange:null
  };
  const fov=embeddedBoard?14:34;
  const pose=boardPose(subject,board?ctx.deployColEntries:[],ctx.deploymentLayer,w,h,direction,fov,options);
  if(!pose)return null;
  return {...pose,fov,near:ctx.level===0?.55:ctx.level===3?.065:.23,far:ctx.level===0?155:96};
 }

 let cameraView='front';
 function frame({view='front',keepDirection=false,immediate=false}={}){
  if(!ctx.server)return;
  const pose=cameraPose(view,keepDirection);
  if(!pose)return;
  cameraView=view;
  ctx.isRearView=view==='rear';
  if(ctx.isMacroLevel()||ctx.level<=2||(ctx.level===3&&panelSide(ctx.selection))){
   const rv=ctx.$('#rearview');
   rv.setAttribute('aria-pressed',String(ctx.isRearView));
   rv.classList.toggle('active',ctx.isRearView);
  }
  const {pos,target,near,far,fov=34}=pose;
  camera.near=near;
  camera.far=far;
  camera.fov=fov;
  camera.updateProjectionMatrix();
  updateShadowFrustum(target);
  if(immediate||ctx.reduceMotion){
   ctx.animation=null;
   camera.position.copy(pos);
   controls.target.copy(target);
   controls.update();
  }else{
   const from=new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
   const to=new THREE.Spherical().setFromVector3(pos.clone().sub(target));
   to.theta=from.theta+Math.atan2(Math.sin(to.theta-from.theta),Math.cos(to.theta-from.theta));
   ctx.animation={from,to,fromT:controls.target.clone(),toT:target,start:performance.now()};
  }
  invalidate(true);
 }

 function invalidate(shadows=false){
  if(ctx.viewerDisposed)return;
  stage.invalidate(shadows);
 }

 const onControlsChange=()=>invalidate();
 const onControlsStart=()=>{ctx.animation=null;};
 controls.addEventListener('change',onControlsChange);
 controls.addEventListener('start',onControlsStart);

 const ray=new THREE.Raycaster();
 function visibleMesh(o){
  for(let n=o;n;n=n.parent)if(!n.visible)return false;
  return true;
 }
 function raycastPart(e){
  const rect=renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(
   new THREE.Vector2(
    ((e.clientX-rect.left)/rect.width)*2-1,
    -((e.clientY-rect.top)/rect.height)*2+1
   ),
   camera
  );
  for(const hit of ray.intersectObjects(ctx.pickables,false)){
   if(!visibleMesh(hit.object))continue;
   let o=hit.object;
   while(o&&!o.userData.kind)o=o.parent;
   while(o&&['cooler','ihs','memory'].includes(o.userData.kind))o=o.parent;
   if(o&&ctx.parts.includes(o))return o;
  }
  return null;
 }
 function raycastDeployRank(e){
  if(!ctx.isDeployOverlayActive())return null;
  const rect=renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(
   new THREE.Vector2(
    ((e.clientX-rect.left)/rect.width)*2-1,
    -((e.clientY-rect.top)/rect.height)*2+1
   ),
   camera
  );
  if(ctx.deployPickables.length&&(ctx.deploymentLayer==='memory'||ctx.deploymentLayer==='all')){
   const colHits=ray.intersectObjects(ctx.deployPickables,false);
   if(colHits.length){
    const r=colHits[0].object.userData.deployRank;
    if(Number.isInteger(r)){
     const col=ctx.deployColEntries.find(c=>c.active&&c.rank===r);
     return col??null;
    }
   }
  }
  for(const hit of ray.intersectObjects(ctx.pickables,false)){
   if(!visibleMesh(hit.object))continue;
   let o=hit.object;
   while(o&&!o.userData.kind)o=o.parent;
   while(o&&['cooler','ihs','memory'].includes(o.userData.kind))o=o.parent;
   if(o&&ctx.activeDeployPartSet.has(o)){
    const cols=ctx.deployColEntries.filter(c=>c.active&&c.part===o);
    if(!cols.length)return null;
    if(cols.length===1)return cols[0];
    const lp=o.worldToLocal(hit.point.clone());
    const die=cols[0].isPcie?(lp.z<-.05?0:1):(lp.x<0?0:1);
    return cols.find(c=>c.deviceIndex===die)||cols[0];
   }
  }
  return null;
 }
 function raycastMacroAt(e){
  const rect=renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(
   new THREE.Vector2(
    ((e.clientX-rect.left)/rect.width)*2-1,
    -((e.clientY-rect.top)/rect.height)*2+1
   ),
   camera
  );
  return ctx.deployMacro.raycastMacro(ray);
 }

 function resize(){
  if(ctx.viewerDisposed||!stageEl)return;
  invalidateStageLayoutMetrics();
  const box=stageEl.getBoundingClientRect();
  const w=Math.max(1,box.width),h=Math.max(1,box.height);
  cachedStageMetrics={w,h,hud:hudHeight()};
  const reframing=ctx.parts.length>0&&Math.abs(camera.aspect-w/h)>.002;
  stage.syncSize();
  camera.aspect=w/h;
  camera.updateProjectionMatrix();
  ctx.builders.invalidateCalloutMetrics?.();
  ctx.deployMacro.invalidateLabelSizes?.();
  if(reframing)frame({view:cameraView,keepDirection:!ctx.animation,immediate:true});
  ctx.builders.projectCallouts();
  if(ctx.isMacroLevel())ctx.deployMacro.projectLabels();
  else ctx.overlay.projectDeployLabels();
  invalidate();
 }
 let stageResizeObserver=new ResizeObserver(resize);
 stageResizeObserver.observe(stageEl);
 window.addEventListener('resize',resize,{signal:ctx.signal});

 const maxTemplates=(typeof navigator!=='undefined'&&typeof navigator.deviceMemory==='number'&&navigator.deviceMemory<=4)?4:10;
 const gltfHandle=createConfiguredGLTFLoader({baseUrl:ctx.baseUrl});
 const pendingTemplates=new Map();

 function touchTemplateLru(keyName){
  const idx=ctx.templateLru.indexOf(keyName);
  if(idx!==-1)ctx.templateLru.splice(idx,1);
  ctx.templateLru.push(keyName);
 }

 function evictViewerTemplates(pinnedKeys){
  let keys=Object.keys(ctx.templates);
  if(keys.length<=maxTemplates)return;
  for(let i=0;i<ctx.templateLru.length&&keys.length>maxTemplates;){
   const k=ctx.templateLru[i];
   if(k==='cabinet'||pinnedKeys.has(k)||pendingTemplates.has(k)||!ctx.templates[k]){
    i+=1;
    continue;
   }
   ctx.templateLru.splice(i,1);
   const victim=ctx.templates[k];
   delete ctx.templates[k];
   disposeGroup(victim,true,ctx.resources.proceduralTextures);
   keys=Object.keys(ctx.templates);
  }
 }

 function loadTemplate(keyName){
  if(ctx.viewerDisposed)return Promise.resolve(null);
  if(ctx.templates[keyName]){
   touchTemplateLru(keyName);
   return Promise.resolve(ctx.templates[keyName]);
  }
  if(!pendingTemplates.has(keyName)){
   const file=keyName==='cabinet'?'cabinet-42u':keyName;
   pendingTemplates.set(
    keyName,
    gltfHandle.loadAsync(ctx.assetUrl(file)).then(gltf=>{
     const mesh=gltf.scene.children[0];
     pendingTemplates.delete(keyName);
     if(ctx.viewerDisposed){
      disposeGroup(mesh,true,ctx.resources.proceduralTextures);
      return null;
     }
     enhanceTemplateMaterials(mesh,ctx.resources.surfaceTex);
     ctx.templates[keyName]=mesh;
     touchTemplateLru(keyName);
     const keep=new Set([keyName,ctx.currentModel,rackKey(ctx.currentModel),...ctx.activeLoadNeeded].filter(Boolean));
     evictViewerTemplates(keep);
     return ctx.templates[keyName];
    }).catch(error=>{
     pendingTemplates.delete(keyName);
     throw error;
    })
   );
  }
  return pendingTemplates.get(keyName);
 }

 function applyStageTheme(theme){
  stage.setTheme(theme);
  contactAoTex=getContactAoTexture(theme);
  groundMat.map=contactAoTex;
  groundMat.needsUpdate=true;
  syncContactAo();
 }

 function zoom(factor){
  const offset=camera.position.clone().sub(controls.target);
  offset.setLength(THREE.MathUtils.clamp(offset.length()/factor,controls.minDistance,controls.maxDistance));
  ctx.animation=null;
  camera.position.copy(controls.target).add(offset);
  controls.update();
  invalidate();
 }

 function dispose(){
  cancelFirstFrame();
  stageResizeObserver?.disconnect();
  stageResizeObserver=null;
  controls.removeEventListener('change',onControlsChange);
  controls.removeEventListener('start',onControlsStart);
  controls.dispose();
  for(const tpl of Object.values(ctx.templates))disposeGroup(tpl,true,ctx.resources.proceduralTextures);
  ctx.templates={};
  ctx.templateLru.length=0;
  pendingTemplates.clear();
  gltfHandle.release();
  for(const tex of Object.values(contactAoCache))tex?.dispose?.();
  ground.geometry?.dispose();
  ground.material?.dispose();
  plinth.geometry?.dispose();
  plinth.material?.dispose();
  stage.dispose({forceContextLoss:true});
 }

 return {
  stage,
  renderer,
  scene,
  camera,
  controls,
  plinth,
  get envRT(){return stage.envTarget;},
  invalidate,
  afterFirstDraw,
  cancelFirstFrame,
  overlayBoard,
  visibleBounds,
  isolateBoard,
  syncContactAo,
  updateShadowFrustum,
  hudHeight,
  getStageLayoutMetrics,
  invalidateStageLayoutMetrics,
  frame,
  resize,
  zoom,
  raycastPart,
  raycastDeployRank,
  raycastMacroAt,
  touchTemplateLru,
  evictViewerTemplates,
  loadTemplate,
  applyStageTheme,
  dispose
 };
}
