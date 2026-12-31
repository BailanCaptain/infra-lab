import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {createMonographStage} from '../../src/app/three/createMonographStage.ts';
import {createConfiguredGLTFLoader} from '../../src/app/three/gltfLoader.ts';
import {panelSide,rackKey} from './assembly-layout.js';
import {boardPose,detailDistance} from './board-camera.js';
import {createChamferedPlinth,pickDeviceIndexOnPart,updateChamferedPlinthTheme} from './device-anchors.js';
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
   :{enabled:false,autoUpdate:false,type:THREE.PCFShadowMap,mapSize:1536,normalBias:.012,bias:-.0002,radius:2.2},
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

 const groundUmbraMat=new THREE.MeshBasicMaterial({
  map:contactAoTex,
  transparent:true,
  opacity:ctx.currentTheme==='basalt'?.52:.32,
  depthWrite:false
 });
 const groundUmbra=new THREE.Mesh(new THREE.PlaneGeometry(1,1),groundUmbraMat);
 groundUmbra.rotation.x=-Math.PI/2;
 groundUmbra.visible=false;
 groundUmbra.renderOrder=0;
 scene.add(groundUmbra);

 const deployPlinthRoot=new THREE.Group();
 deployPlinthRoot.name='deploy-architectural-plinth';
 deployPlinthRoot.visible=false;
 scene.add(deployPlinthRoot);
 let deployPlinthKey='';
 let deployPlinthMesh=null;

 function ensureDeployPlinth(width,depth,height=0.24){
  const key=`${width.toFixed(2)}x${depth.toFixed(2)}x${height.toFixed(2)}`;
  if(deployPlinthKey===key&&deployPlinthMesh)return deployPlinthMesh;
  disposeGroup(deployPlinthRoot,false,ctx.resources.proceduralTextures);
  deployPlinthMesh=createChamferedPlinth(width,depth,height,ctx.currentTheme);
  deployPlinthRoot.add(deployPlinthMesh);
  deployPlinthKey=key;
  return deployPlinthMesh;
 }

 function syncDeployStageProfile(){
  if(embedded)return;
  const deployActive=ctx.isDeployOverlayActive()||ctx.isMacroLevel();
  const targetProfile=deployActive?'hardware-deploy':'hardware';
  if(stage.getProfile()!==targetProfile){
   stage.setProfile(targetProfile);
  }
 }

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
  return ctx.currentModel==='atlas-800i-a3'||ctx.server.userData.bladeType==='npu'
   ?ctx.server:ctx.parts.find(o=>o.userData.kind==='board');
 }

 function visibleBounds(object){
  object.updateWorldMatrix(true,true);
  const box=new THREE.Box3(),sub=new THREE.Box3();
  object.traverseVisible(o=>{
   if(!o.isMesh)return;
   const bounds=o.isInstancedMesh?o:o.geometry;
   if(!bounds.boundingBox)bounds.computeBoundingBox();
   box.union(sub.copy(bounds.boundingBox).applyMatrix4(o.matrixWorld));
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
  syncDeployStageProfile();
  const isBasalt=ctx.currentTheme==='basalt';
  const baseOp=isBasalt?.34:.18;
  if(embedded&&ctx.level===2&&ctx.isDeployOverlayActive()){
   deployPlinthRoot.visible=false;
   groundUmbra.visible=false;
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
  if(!embedded&&ctx.level===2&&ctx.isDeployOverlayActive()&&ctx.server){
   const chassisW=Math.max(4.9,(ctx.server.userData.width||4.85));
   const chassisD=Math.max(7.6,(ctx.server.userData.depth||8.4));
   const plinthW=chassisW+2.1;
   const plinthD=chassisD+1.9;
   const plinthH=0.24;
   const deckTopY=(ctx.server.position.y||0.23)-0.004;
   ensureDeployPlinth(plinthW,plinthD,plinthH);
   updateChamferedPlinthTheme(deployPlinthMesh,ctx.currentTheme);
   deployPlinthRoot.position.set(0,deckTopY,0);
   deployPlinthRoot.visible=true;

   // Inner tight umbra shadow on plinth top directly under chassis footprint
   groundUmbra.position.set(0,deckTopY+0.005,0);
   groundUmbra.scale.set(chassisW*1.26,chassisD*1.18,1);
   groundUmbraMat.opacity=isBasalt?.54:.34;
   groundUmbra.visible=true;

   // Outer ambient grounding halo beneath chamfered plinth base
   ground.position.set(0,deckTopY-plinthH-0.008,0);
   ground.scale.set((plinthW*1.42)/18,(plinthD*1.36)/16,1);
   groundMat.opacity=isBasalt?.44:.24;
   return;
  }
  deployPlinthRoot.visible=false;
  groundUmbra.visible=false;
  if(ctx.pod){
   const single=Boolean(ctx.pod.selected);
   ground.scale.set(single?.65:2.12,single?1.12:.56,1);
   ground.position.set(0,-.05,0);
   groundMat.opacity=isBasalt?.41:.23;
   groundUmbra.visible=true;
   groundUmbra.position.set(0,-.015,0);
   groundUmbra.scale.set(single?6.8:ctx.pod.key==='atlas-900-a3'?28:35,single?13:3.9,1);
   groundUmbraMat.opacity=isBasalt?.6:.34;
  }else if(ctx.isMacroLevel()){
   ground.scale.set(2.4,2.0,1);
   ground.position.set(0,-.16,0);
   groundMat.opacity=isBasalt?.34:.16;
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
  const span=ctx.isMacroLevel()?(ctx.deployMacro?.cameraPose?.shadowSpan||22):([19,6.8,7.4,2.1,1.15][ctx.level]||8);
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
  }else{
   const tier=stage.getTier();
   const useDeployShadow=(tier==='L0'||tier==='L1')&&ctx.level===2&&ctx.isDeployOverlayActive();
   renderer.shadowMap.enabled=key.castShadow=useDeployShadow;
   if(useDeployShadow){
    renderer.shadowMap.type=THREE.PCFShadowMap;
    const c=key.shadow.camera;
    const half=Math.max(6.2,span*0.95);
    c.left=c.bottom=-half;
    c.right=c.top=half;
    c.near=2;c.far=36;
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

 function syncDeployBannerOffset(){
  if(embedded)return;
  const hud=ctx.$('.hw-top-hud'),banner=ctx.$('#deploy-banner');
  if(!hud||!banner||banner.hidden)return;
  const nextTop=`${hud.offsetTop+hud.offsetHeight+8}px`;
  if(banner.style.top!==nextTop)banner.style.top=nextTop;
 }

 function invalidateStageLayoutMetrics(){
  cachedStageMetrics=null;
  syncDeployBannerOffset();
 }

 function hudHeight(){
  if(embedded)return 0;
  const hud=ctx.$('.hw-top-hud'),banner=ctx.$('#deploy-banner');
  const hudBottom=hud.offsetTop+hud.offsetHeight;
  const bannerBottom=banner.hidden?0:Math.max(banner.offsetTop,hudBottom+8)+banner.offsetHeight;
  return Math.max(0,Math.max(hudBottom,bannerBottom)-stageEl.offsetTop);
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
   pose(0,true);measure();
   pose(1,true);measure();
  }finally{
   pose(ctx.level===3?ctx.localSpread:ctx.spread);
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
  const slim=ctx.server?.userData.rackUnits<=2;
  const panel=ctx.level===3?panelSide(ctx.selection)*(rear?-1:1):0;
  const direction=keepDirection?camera.position.clone().sub(controls.target)
   :top?new THREE.Vector3(0,1,.001)
   :embeddedBoard?new THREE.Vector3(.32,ctx.currentModel==='atlas-800-3000'?.98:.82,1)
   :board?new THREE.Vector3(...(rear?[-.38,.78,-1]:[.42,.88,1]))
   :ctx.pod?new THREE.Vector3(...(view==='straight'?[0,.012,1]:rear?[-.08,.045,-1]:
     ctx.pod.selected?[.26,.135,1]:ctx.pod.spec?[-.55,.26,1]:[-.37,.255,1]))
   :ctx.level===0?new THREE.Vector3(...(rear?[-.45,.174,-1]:[.68,.32,1]))
   :ctx.level===1?new THREE.Vector3(...(rear?[-.43,slim?.20:.27,-1]:[.55,slim?.26:.34,1]))
   :ctx.level===2?new THREE.Vector3(...(rear?[-.60,.72,-1]:[.68,.81,1]))
   :ctx.plate?new THREE.Vector3(...(view==='straight'?[0,.05,1]:[.34,.48,1]))
   :panel?new THREE.Vector3(.46*panel,.37,panel)
   :ctx.level===3?new THREE.Vector3(.72,.79,1)
   :new THREE.Vector3(.72,1.08,1.22);
  if(ctx.level===4){
   const pci=ctx.componentKey==='atlas-800-3000'||ctx.componentKey==='h100-nvl-pcie';
   const sxm=ctx.componentKey==='dgx-h100'||ctx.componentKey==='dgx-b200';
   const target=new THREE.Vector3(0,.33,pci?-.08:sxm?.04:-.02);
   const pins=ctx.currentSpec().dieCallouts.map(item=>item.pos);
   for(const {from,to} of getDieFlowSpec(ctx.componentKey,'interconnect',ctx.currentSpec().memory).tracks)pins.push(from,to);
   const distance=Math.max(
    (pci?2.58:sxm?2.28:1.95)*Math.max(1,1.08*h/Math.max(1,w)),
    detailDistance(pins,direction,target.clone().sub(ctx.dieFlowRoot.position),w,h,hudHeight(),34)
   );
   return {target,pos:target.clone().add(direction.setLength(distance)),near:.05,far:18};
  }
  const subject=ctx.pod?.root||embeddedBoard||[ctx.cabinetRoot,ctx.server,ctx.server,ctx.focused][ctx.level];
  if(!subject)return null;
  const margin=Math.min(h*.113,ctx.level===1?87:ctx.level===3?75:62);
  const deployFullBoard=Boolean(board&&!embedded);
  const options=ctx.pod?{
   fitCorners:true,
   side:w*(ctx.pod.selected?.2:.065),
   top:Math.min(h*.36,hudHeight()+(ctx.pod.selected?24:66)),
   bottom:Math.min(h*.1,48),
  }:ctx.plate?{
   side:Math.min(w*.18,116),
   top:Math.min(h*.42,hudHeight()+65),
   bottom:Math.min(h*.065,35),
   sample:sampleRange
  }:embeddedBoard?{}:deployFullBoard?{
   side:w*.055,
   top:Math.min(h*.28,hudHeight()+24),
   bottom:Math.min(h*.14,74),
   reservePinPx:18,
   sample:sampleRange
  }:{
   side:w*(ctx.level===1?.113:.075),
   top:Math.min(h*.38,hudHeight()+margin*.43),
   bottom:margin,
   sample:ctx.level===2||ctx.level===3?sampleRange:null
  };
  const fov=ctx.pod?26:embeddedBoard?14:34;
  const pose=boardPose(subject,board?ctx.deployColEntries:[],ctx.deploymentLayer,w,h,direction,fov,options);
  if(!pose)return null;
  return {...pose,fov,near:ctx.level===0?.55:ctx.level===3?.065:.23,far:ctx.level===0?155:96};
 }

 let cameraView='front';
 let activePoseFar=96;
 function syncCameraFar(){
  const dist=camera.position.distanceTo(controls.target);
  const minFar=Math.max(activePoseFar,dist+28,ctx.pod?controls.maxDistance+40:0);
  if(Math.abs(camera.far-minFar)>0.5){
   camera.far=minFar;
   camera.updateProjectionMatrix();
  }
 }
 function frame({view='front',keepDirection=false,immediate=false}={}){
  if(!ctx.server&&!ctx.pod)return;
  const pose=cameraPose(view,keepDirection);
  if(!pose)return;
  cameraView=view;
  ctx.isRearView=view==='rear';
  if(ctx.isMacroLevel()||ctx.level<=2||(ctx.level===3&&panelSide(ctx.selection))){
   const rv=ctx.$('#rearview');
   rv.setAttribute('aria-pressed',String(ctx.isRearView));
   rv.classList.toggle('active',ctx.isRearView);
  }
  ctx.syncTopFaceBtn?.();
  const {pos,target,near,far,fov=34}=pose;
  activePoseFar=far;
  controls.maxDistance=ctx.pod?Math.max(72,pos.distanceTo(target)*1.6):72;
  camera.near=near;
  camera.fov=fov;
  updateShadowFrustum(target);
  if(immediate||ctx.reduceMotion){
   ctx.animation=null;
   camera.position.copy(pos);
   controls.target.copy(target);
   controls.update();
   syncCameraFar();
   camera.updateProjectionMatrix();
   camera.updateMatrixWorld(true);
  }else{
   const startDist=camera.position.distanceTo(controls.target);
   const endDist=pos.distanceTo(target);
   camera.far=Math.max(far,startDist+28,endDist+28,ctx.pod?controls.maxDistance+40:0);
   camera.updateProjectionMatrix();
   const from=new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
   const to=new THREE.Spherical().setFromVector3(pos.clone().sub(target));
   to.theta=from.theta+Math.atan2(Math.sin(to.theta-from.theta),Math.cos(to.theta-from.theta));
   ctx.animation={from,to,fromT:controls.target.clone(),toT:target,start:performance.now()};
  }
  invalidate(true);
 }

 // Showing the path bar changes the space available for the device.
 // Refit the end pose without cutting the rack-to-device motion short.
 function refit(){
  const previous=ctx.animation;
  frame({view:cameraView,keepDirection:!previous,immediate:!previous?.pull});
  if(previous?.pull&&ctx.animation){
   previous.to=ctx.animation.to;
   previous.toT=ctx.animation.toT;
   ctx.animation=previous;
  }
 }

 function invalidate(shadows=false){
  if(ctx.viewerDisposed)return;
  stage.invalidate(shadows);
 }

 const onControlsChange=()=>{syncCameraFar();invalidate();};
 const onControlsStart=()=>{ctx.animation=null;};
 controls.addEventListener('change',onControlsChange);
 controls.addEventListener('start',onControlsStart);

 const ray=new THREE.Raycaster();
 const _localRay=new THREE.Ray();
 const _invMat=new THREE.Matrix4();
 const _hitPt=new THREE.Vector3();
 const _worldPt=new THREE.Vector3();
 const _boxCenter=new THREE.Vector3();
 const _boxSize=new THREE.Vector3();

 // Silicon Monograph Architectural 8-Corner Reticle (24 crisp corner-bracket segments)
 // + subtle base datum plinth hairline (4 segments), zero opaque/fog fill volume.
 // Vertices are written in true local physical dimensions (sx, sy, sz) so thin 1OU
 // blades and tall 44OU cabinets both display balanced, distortion-free L-brackets.
 const hoverReticlePositions=new Float32Array(8*3*2*3);
 const hoverReticleGeo=new THREE.BufferGeometry();
 hoverReticleGeo.setAttribute('position',new THREE.BufferAttribute(hoverReticlePositions,3));
 const hoverReticleLines=new THREE.LineSegments(hoverReticleGeo,ctx.resources.hoverLineMat);
 hoverReticleLines.renderOrder=8;
 hoverReticleLines.frustumCulled=false;

 const hoverPlinthPositions=new Float32Array(4*2*3);
 const hoverPlinthGeo=new THREE.BufferGeometry();
 hoverPlinthGeo.setAttribute('position',new THREE.BufferAttribute(hoverPlinthPositions,3));
 const hoverPlinthLines=new THREE.LineSegments(hoverPlinthGeo,ctx.resources.hoverPlinthMat);
 hoverPlinthLines.renderOrder=7;
 hoverPlinthLines.frustumCulled=false;

 const hoverBoxGroup=new THREE.Group();
 hoverBoxGroup.name='monograph-hover-reticle';
 hoverBoxGroup.visible=false;
 hoverBoxGroup.matrixAutoUpdate=false;
 hoverBoxGroup.add(hoverPlinthLines,hoverReticleLines);
 scene.add(hoverBoxGroup);
 let lastHoverKey='';
 const _hoverPos=new THREE.Vector3();
 const _hoverQuat=new THREE.Quaternion();
 const _hoverUnitScale=new THREE.Vector3(1,1,1);

 function writeReticleGeometry(sx,sy,sz){
  const minDim=Math.min(sx,sy,sz);
  const pad=minDim*.014;
  const hx=sx/2+pad,hy=sy/2+pad,hz=sz/2+pad;
  // Balanced physical arm lengths: equal 3-axis arms on regular boxes,
  // graceful caliper arms on ultra-thin 1OU blades so brackets never crush or vanish.
  const baseArm=minDim*.25;
  const ax=Math.min(sx*.26,Math.max(baseArm,Math.min(sx*.14,minDim*1.85)));
  const ay=Math.min(sy*.36,Math.max(baseArm,sy*.26));
  const az=Math.min(sz*.26,Math.max(baseArm,Math.min(sz*.14,minDim*1.85)));
  let o=0;
  const seg=(x0,y0,z0,x1,y1,z1)=>{
   hoverReticlePositions[o++]=x0;hoverReticlePositions[o++]=y0;hoverReticlePositions[o++]=z0;
   hoverReticlePositions[o++]=x1;hoverReticlePositions[o++]=y1;hoverReticlePositions[o++]=z1;
  };
  for(const dx of [-1,1]){
   for(const dy of [-1,1]){
    for(const dz of [-1,1]){
     const x=dx*hx,y=dy*hy,z=dz*hz;
     seg(x,y,z,x-dx*ax,y,z);
     seg(x,y,z,x,y-dy*ay,z);
     seg(x,y,z,x,y,z-dz*az);
    }
   }
  }
  hoverReticleGeo.attributes.position.needsUpdate=true;
  hoverReticleGeo.computeBoundingSphere();

  let p=0;
  const pSeg=(x0,z0,x1,z1)=>{
   hoverPlinthPositions[p++]=x0;hoverPlinthPositions[p++]=-hy;hoverPlinthPositions[p++]=z0;
   hoverPlinthPositions[p++]=x1;hoverPlinthPositions[p++]=-hy;hoverPlinthPositions[p++]=z1;
  };
  pSeg(-hx,-hz,hx,-hz);
  pSeg(hx,-hz,hx,hz);
  pSeg(hx,hz,-hx,hz);
  pSeg(-hx,hz,-hx,-hz);
  hoverPlinthGeo.attributes.position.needsUpdate=true;
  hoverPlinthGeo.computeBoundingSphere();
 }

 function setHoverBox(spec){
  if(!spec){
   return clearHoverBox();
  }
  const anchor=spec.anchor;
  let cx=0,cy=0,cz=0,sx=1,sy=1,sz=1;
  if(spec.box){
   spec.box.getCenter(_boxCenter);
   spec.box.getSize(_boxSize);
   cx=_boxCenter.x;cy=_boxCenter.y;cz=_boxCenter.z;
   sx=Math.max(.02,_boxSize.x);sy=Math.max(.02,_boxSize.y);sz=Math.max(.02,_boxSize.z);
  }else if(spec.center&&spec.size){
   [cx,cy,cz]=spec.center;
   [sx,sy,sz]=spec.size;
  }else{
   return clearHoverBox();
  }
  anchor?.updateWorldMatrix?.(true,false);
  const key=`${anchor?.uuid||'w'}:${cx.toFixed(3)},${cy.toFixed(3)},${cz.toFixed(3)}:${sx.toFixed(3)},${sy.toFixed(3)},${sz.toFixed(3)}`;
  const changed=!hoverBoxGroup.visible||key!==lastHoverKey;
  if(changed){
   writeReticleGeometry(sx,sy,sz);
  }
  lastHoverKey=key;
  hoverBoxGroup.visible=true;
  _hoverPos.set(cx,cy,cz);
  hoverBoxGroup.matrix.compose(_hoverPos,_hoverQuat,_hoverUnitScale);
  if(anchor)hoverBoxGroup.matrix.premultiply(anchor.matrixWorld);
  hoverBoxGroup.matrixWorld.copy(hoverBoxGroup.matrix);
  hoverBoxGroup.matrixWorldNeedsUpdate=false;
  return changed;
 }

 function clearHoverBox(){
  if(!hoverBoxGroup.visible)return false;
  hoverBoxGroup.visible=false;
  lastHoverKey='';
  return true;
 }

 function visibleMesh(o){
  for(let n=o;n;n=n.parent)if(!n.visible)return false;
  return true;
 }
 function pointerRay(e){
  const rect=renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(
   new THREE.Vector2(
    ((e.clientX-rect.left)/rect.width)*2-1,
    -((e.clientY-rect.top)/rect.height)*2+1
   ),
   camera
  );
  return rect;
 }
 function raycastLocalBoxes(anchor,entries){
  if(!anchor||!entries?.length)return null;
  anchor.updateWorldMatrix(true,false);
  _invMat.copy(anchor.matrixWorld).invert();
  _localRay.copy(ray.ray).applyMatrix4(_invMat);
  let best=null,bestDist=Infinity;
  for(const entry of entries){
   if(!entry.box)continue;
   if(_localRay.intersectBox(entry.box,_hitPt)){
    _worldPt.copy(_hitPt).applyMatrix4(anchor.matrixWorld);
    const d=_worldPt.distanceToSquared(ray.ray.origin);
    if(d<bestDist){bestDist=d;best=entry;}
   }
  }
  return best;
 }
 function raycastFocus(e){
  if(!ctx.focused)return null;
  pointerRay(e);
  const exact=ray.intersectObject(ctx.focused,true).find(hit=>hit.object.isMesh&&visibleMesh(hit.object));
  if(exact)return exact;
  ctx.focused.updateWorldMatrix(true,true);
  let bestObj=null,bestDist=Infinity;
  const bestPt=new THREE.Vector3();
  ctx.focused.traverse(o=>{
   if((ctx.plate&&o===ctx.focused)||!o.userData?.localProxyBox||!visibleMesh(o))return;
   _invMat.copy(o.matrixWorld).invert();
   _localRay.copy(ray.ray).applyMatrix4(_invMat);
   if(_localRay.intersectBox(o.userData.localProxyBox,_hitPt)){
    _worldPt.copy(_hitPt).applyMatrix4(o.matrixWorld);
    const d=_worldPt.distanceToSquared(ray.ray.origin);
    if(d<bestDist){bestDist=d;bestObj=o;bestPt.copy(_worldPt);}
   }
  });
  return bestObj?{object:bestObj,point:bestPt,proxy:true}:null;
 }
 function raycastPod(e){
  pointerRay(e);
  const targets=ctx.pod.pickTargets??ctx.pod.targets;
  const primaryHits=ray.intersectObjects(targets,false);
  const firstPrimary=primaryHits[0];
  let maxPickDist=Infinity;
  let blockedPrimary=false;
  if(ctx.pod.opaqueTargets?.length){
   const firstOpaque=ray.intersectObjects(ctx.pod.opaqueTargets,false)[0];
   if(firstOpaque&&(!firstPrimary||firstOpaque.distance<=firstPrimary.distance+0.02)){
    const direct=ctx.pod.pickOpaquePoint?.(firstOpaque.point);
    if(direct?.blocked)blockedPrimary=true;
    else if(direct)return direct;
    maxPickDist=firstOpaque.distance+(ctx.pod.opaqueOcclusionPadding??0.26);
   }
  }
  if(!blockedPrimary){
   for(const hit of primaryHits){
    if(hit.distance>maxPickDist)break;
    const picked=ctx.pod.pick(hit);
    if(picked)return picked;
   }
  }
  if(ctx.pod.fallbackPickTargets?.length&&(!blockedPrimary||ctx.pod.allowFallbackBehindOpaque)){
   for(const hit of ray.intersectObjects(ctx.pod.fallbackPickTargets,false)){
    if(!ctx.pod.allowFallbackBehindOpaque&&hit.distance>maxPickDist)break;
    const picked=ctx.pod.pick(hit);
    if(picked)return picked;
   }
  }
  return null;
 }
 function raycastRackSlot(e){
  if(!ctx.cabinetRoot?.visible||!ctx.rackSlots?.length)return null;
  pointerRay(e);
  ctx.cabinetRoot.updateWorldMatrix(true,false);
  _invMat.copy(ctx.cabinetRoot.matrixWorld).invert();
  _localRay.copy(ray.ray).applyMatrix4(_invMat);
  let best=null,bestDistSq=Infinity;
  for(const entry of ctx.rackSlots){
   if(!entry.box)continue;
   if(_localRay.intersectBox(entry.box,_hitPt)){
    _worldPt.copy(_hitPt).applyMatrix4(ctx.cabinetRoot.matrixWorld);
    const dSq=_worldPt.distanceToSquared(ray.ray.origin);
    if(dSq<bestDistSq){bestDistSq=dSq;best=entry;}
   }
  }
  if(!best)return null;
  if(ctx.cabinet){
   const slotDist=Math.sqrt(bestDistSq);
   const slotBase=ctx.cabinet.userData?.slotBase??0.55;
   const slotTop=slotBase+(ctx.cabinet.userData?.units??42)*(ctx.cabinet.userData?.pitch??0.4445);
   const shellHits=ray.intersectObject(ctx.cabinet,true);
   for(const hit of shellHits){
    if(hit.distance>=slotDist-0.02)break;
    if(!hit.object.isMesh||!visibleMesh(hit.object))continue;
    let inDoor=false;
    for(let n=hit.object;n&&n!==ctx.cabinet;n=n.parent){
     if(n.userData?.kind==='door'){inDoor=true;break;}
    }
    if(inDoor)continue;
    const lp=ctx.cabinet.worldToLocal(_worldPt.copy(hit.point));
    if(Math.abs(lp.x)>=2.68||lp.y<=slotBase||lp.y>=slotTop)return null;
   }
  }
  return best;
 }
 function raycastDieRegion(e){
  if(ctx.level!==4||!ctx.focused||!ctx.dieRegions?.length)return null;
  const rect=pointerRay(e);
  const lx=e.clientX-rect.left,ly=e.clientY-rect.top;
  let nearestDot=null,bestDotPx=20*20;
  for(const region of ctx.dieRegions){
   const d2=(region.sx-lx)**2+(region.sy-ly)**2;
   if(d2<bestDotPx){bestDotPx=d2;nearestDot=region;}
  }
  if(nearestDot)return nearestDot;
  const byBox=raycastLocalBoxes(ctx.focused,ctx.dieRegions);
  if(byBox)return byBox;
  let nearest=null,bestPx=30*30;
  for(const region of ctx.dieRegions){
   const d2=(region.sx-lx)**2+(region.sy-ly)**2;
   if(d2<bestPx){bestPx=d2;nearest=region;}
  }
  return nearest;
 }
 function raycastPart(e,allowServerFallback=false){
  pointerRay(e);
  const rawHits=ray.intersectObjects(ctx.pickables,false);
  if(allowServerFallback&&ctx.level===1){
   for(const hit of rawHits){
    if(visibleMesh(hit.object))return ctx.server;
   }
   if(ctx.server?.userData?.localProxyBox&&visibleMesh(ctx.server)){
    ctx.server.updateWorldMatrix(true,false);
    _invMat.copy(ctx.server.matrixWorld).invert();
    _localRay.copy(ray.ray).applyMatrix4(_invMat);
    if(_localRay.intersectBox(ctx.server.userData.localProxyBox,_hitPt))return ctx.server;
   }
   return null;
  }
  let nearestOpaqueDist=Infinity;
  let blockedByNonPart=false;
  for(const hit of rawHits){
   if(!visibleMesh(hit.object))continue;
   if(hit.distance<nearestOpaqueDist)nearestOpaqueDist=hit.distance;
   let o=hit.object;
   while(o&&!o.userData.kind)o=o.parent;
   while(o&&['cooler','ihs','memory'].includes(o.userData.kind))o=o.parent;
   if(o&&ctx.parts.includes(o))return o;
   const mat=hit.object.material;
   const isTranslucent=mat?.transparent&&typeof mat.opacity==='number'&&mat.opacity<0.5;
   if(!isTranslucent){
    blockedByNonPart=true;
    break;
   }
  }
  if(!blockedByNonPart&&ctx.server&&ctx.parts.length){
   ctx.server.updateWorldMatrix(true,true);
   let bestPart=null,bestDist=Infinity;
   const maxProxyDist=Number.isFinite(nearestOpaqueDist)?(nearestOpaqueDist+0.18)**2:Infinity;
   for(const part of ctx.parts){
    const box=part.userData?.localProxyBox;
    if(!box||!visibleMesh(part))continue;
    _invMat.copy(part.matrixWorld).invert();
    _localRay.copy(ray.ray).applyMatrix4(_invMat);
    if(_localRay.intersectBox(box,_hitPt)){
     _worldPt.copy(_hitPt).applyMatrix4(part.matrixWorld);
     const d2=_worldPt.distanceToSquared(ray.ray.origin);
     if(d2<bestDist&&d2<=maxProxyDist){
      bestDist=d2;
      bestPart=part;
     }
    }
   }
   if(bestPart)return bestPart;
  }
  if(allowServerFallback&&ctx.server?.userData?.localProxyBox&&visibleMesh(ctx.server)){
   ctx.server.updateWorldMatrix(true,false);
   _invMat.copy(ctx.server.matrixWorld).invert();
   _localRay.copy(ray.ray).applyMatrix4(_invMat);
   if(_localRay.intersectBox(ctx.server.userData.localProxyBox,_hitPt))return ctx.server;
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
    const die=pickDeviceIndexOnPart(ctx.currentModel,lp,cols.length);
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

 let lastHudH=0;
 function resize(){
  if(ctx.viewerDisposed||!stageEl)return;
  invalidateStageLayoutMetrics();
  const box=stageEl.getBoundingClientRect();
  const w=Math.max(1,box.width),h=Math.max(1,box.height);
  const curHudH=hudHeight();
  cachedStageMetrics={w,h,hud:curHudH};
  const hudChanged=Math.abs(curHudH-lastHudH)>=2;
  lastHudH=curHudH;
  const reframing=(ctx.parts.length>0||ctx.pod)&&(Math.abs(camera.aspect-w/h)>.002||hudChanged);
  stage.syncSize();
  camera.aspect=w/h;
  camera.updateProjectionMatrix();
  ctx.builders.invalidateCalloutMetrics?.();
  ctx.deployMacro.invalidateLabelSizes?.();
  if(reframing)refit();
  ctx.builders.projectCallouts();
  if(ctx.isMacroLevel())ctx.deployMacro.projectLabels();
  else ctx.overlay.projectDeployLabels();
  invalidate();
 }
 let stageResizeObserver=new ResizeObserver(resize);
 stageResizeObserver.observe(stageEl);
 let hudResizeObserver=null;
 if(!embedded&&typeof ResizeObserver==='function'){
  hudResizeObserver=new ResizeObserver(()=>{
   if(ctx.viewerDisposed)return;
   requestAnimationFrame(()=>{
    if(ctx.viewerDisposed)return;
    syncDeployBannerOffset();
   });
   const nextHudH=hudHeight();
   if(Math.abs(nextHudH-lastHudH)>=2){
    lastHudH=nextHudH;
    invalidateStageLayoutMetrics();
    if(ctx.parts.length>0||ctx.isMacroLevel()||ctx.pod)refit();
    if(ctx.isMacroLevel())ctx.deployMacro.projectLabels();
    else ctx.overlay.projectDeployLabels();
   }
  });
  const topHudEl=ctx.$('.hw-top-hud');
  const deployBannerEl=ctx.$('#deploy-banner');
  if(topHudEl)hudResizeObserver.observe(topHudEl);
  if(deployBannerEl)hudResizeObserver.observe(deployBannerEl);
 }
 if(!embedded&&typeof document!=='undefined'&&document.fonts?.ready){
  document.fonts.ready.then(()=>{
   if(!ctx.viewerDisposed)resize();
  }).catch(()=>{});
 }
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
     const keep=new Set([
      keyName,
      ctx.currentModel,
      rackKey(ctx.currentModel),
      ctx.drill?.spec?.componentModel,
      ...ctx.activeLoadNeeded
     ].filter(Boolean));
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
  groundUmbraMat.map=contactAoTex;
  groundUmbraMat.needsUpdate=true;
  if(deployPlinthMesh)updateChamferedPlinthTheme(deployPlinthMesh,theme);
  if(ctx.overlay&&ctx.isDeployOverlayActive()){
   ctx.overlay.syncDeployServerMaterials(true);
  }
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
  hudResizeObserver?.disconnect();
  hudResizeObserver=null;
  controls.removeEventListener('change',onControlsChange);
  controls.removeEventListener('start',onControlsStart);
  controls.dispose();
  for(const tpl of Object.values(ctx.templates))disposeGroup(tpl,true,ctx.resources.proceduralTextures);
  ctx.templates={};
  ctx.templateLru.length=0;
  pendingTemplates.clear();
  gltfHandle.release();
  disposeGroup(deployPlinthRoot,false,ctx.resources.proceduralTextures);
  deployPlinthMesh=null;
  deployPlinthKey='';
  for(const tex of Object.values(contactAoCache))tex?.dispose?.();
  ground.geometry?.dispose();
  ground.material?.dispose();
  groundUmbra.geometry?.dispose();
  groundUmbra.material?.dispose();
  hoverReticleGeo.dispose();
  hoverPlinthGeo.dispose();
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
  syncDeployStageProfile,
  updateShadowFrustum,
  hudHeight,
  getStageLayoutMetrics,
  invalidateStageLayoutMetrics,
  frame,
  resize,
  zoom,
  setHoverBox,
  clearHoverBox,
  raycastPart,
  raycastRackSlot,
  raycastDieRegion,
  raycastFocus,
  raycastPod,
  raycastDeployRank,
  raycastMacroAt,
  touchTemplateLru,
  evictViewerTemplates,
  loadTemplate,
  applyStageTheme,
  dispose
 };
}
