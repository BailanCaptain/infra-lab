import * as THREE from 'three';
import {MODELS} from './model-catalog.js';
import {buildPlateFocus, isPairedCooling, updateGuideDistances} from './part-focus.js';
import {DEPLOY_CHASSIS_CLEARANCE_Y,deployTravelScale,rackLeads,unfoldDrawers,unfoldRisers} from './assembly-layout.js';
import {
 DIE_FLOW_COLORS,
 DIE_STAGE_WINDOWS,
 GUIDE_KINDS,
 NS,
 getDieCalloutColors,
 getDieFlowSpec
} from './hardware-specs.js';

export const TUBE_SEGS=22;
export const TUBE_RADIAL=6;

export function configure(o,castMajorOnly=false){
 o.traverse(n=>{
  if(n.isMesh){
   n.receiveShadow=true;
   if(castMajorOnly&&n.geometry){
    if(!n.geometry.boundingBox)n.geometry.computeBoundingBox();
    const bb=n.geometry.boundingBox;
    const sx=bb.max.x-bb.min.x,sy=bb.max.y-bb.min.y,sz=bb.max.z-bb.min.z;
    n.castShadow=Math.max(sx,sy,sz)>0.14&&Math.min(sx,sy,sz)>0.014;
   }else{
    n.castShadow=true;
   }
   if(n.material)n.material.side=THREE.DoubleSide;
  }
  if(n.userData.kind){
   n.userData.home=n.position.clone();
   n.userData.homeQuaternion=n.quaternion.toArray();
  }
 });
 return o;
}

export function disposeGroup(g,forceAll=false,sharedTextures=[]){
 const seenGeo=new Set(),seenMat=new Set(),sharedTex=new Set(sharedTextures);
 g.traverse(o=>{
  if((forceAll||o.userData?.ownGeo)&&o.geometry&&!seenGeo.has(o.geometry)){
   seenGeo.add(o.geometry);
   o.geometry.dispose();
  }
  if(forceAll||o.userData?.ownMat){
   const mats=Array.isArray(o.material)?o.material:[o.material];
   for(const m of mats){
    if(!m||seenMat.has(m))continue;
    seenMat.add(m);
    if(forceAll){
     for(const k of ['map','bumpMap','roughnessMap','metalnessMap','normalMap','emissiveMap']){
      if(m[k]&&!sharedTex.has(m[k]))m[k].dispose?.();
     }
    }
    m.dispose();
   }
  }
  if(o.isInstancedMesh)o.dispose?.();
 });
 g.clear();
}

export function updateTubeGeoInPlace(geom,curve,radius){
 const tubePt=new THREE.Vector3();
 const frames=curve.computeFrenetFrames(TUBE_SEGS,false);
 const posAttr=geom.getAttribute('position'),normAttr=geom.getAttribute('normal');
 const pa=posAttr.array,na=normAttr.array;
 let idx=0;
 for(let i=0;i<=TUBE_SEGS;i++){
  curve.getPointAt(i/TUBE_SEGS,tubePt);
  const N=frames.normals[i],B=frames.binormals[i];
  for(let j=0;j<=TUBE_RADIAL;j++){
   const v=(j/TUBE_RADIAL)*Math.PI*2,cv=-Math.cos(v),sv=Math.sin(v);
   const nx=cv*N.x+sv*B.x,ny=cv*N.y+sv*B.y,nz=cv*N.z+sv*B.z;
   const len=Math.hypot(nx,ny,nz)||1,ux=nx/len,uy=ny/len,uz=nz/len;
   na[idx]=ux;na[idx+1]=uy;na[idx+2]=uz;
   pa[idx]=tubePt.x+radius*ux;pa[idx+1]=tubePt.y+radius*uy;pa[idx+2]=tubePt.z+radius*uz;
   idx+=3;
  }
 }
 posAttr.needsUpdate=true;
 normAttr.needsUpdate=true;
 geom.computeBoundingSphere();
}

export function addInstancedBoxes(parent,mat,specs,unitBox,castShadow=false){
 if(!specs.length)return;
 const tmpM4=new THREE.Matrix4(),tmpPos=new THREE.Vector3(),tmpQuat=new THREE.Quaternion(),tmpScl=new THREE.Vector3();
 const im=new THREE.InstancedMesh(unitBox,mat,specs.length);
 im.castShadow=castShadow;
 im.receiveShadow=true;
 for(let i=0;i<specs.length;i++){
  const [px,py,pz,sx,sy,sz]=specs[i];
  tmpPos.set(px,py,pz);
  tmpScl.set(sx,sy,sz);
  tmpM4.compose(tmpPos,tmpQuat,tmpScl);
  im.setMatrixAt(i,tmpM4);
 }
 im.instanceMatrix.needsUpdate=true;
 im.userData.ownGeo=false;
 im.userData.ownMat=false;
 parent.add(im);
 return im;
}

export function addDisposableMesh(parent,geom,mat,pos,rot){
 const m=new THREE.Mesh(geom,mat);
 if(pos)m.position.set(...pos);
 if(rot)m.rotation.set(...rot);
 m.castShadow=true;
 m.receiveShadow=true;
 m.userData.ownGeo=true;
 m.userData.ownMat=false;
 parent.add(m);
 return m;
}

export function rackFillers(rack,model,count){
 const {slotBase,pitch,mountZ}=rack.userData;
 const fillers=[];
 for(let unit=count*model.userData.rackUnits;unit<39;unit++){
  fillers.push([0,slotBase+(unit+.5)*pitch,mountZ-.024,4.79,pitch-.032,.048]);
 }
 return fillers;
}

export function buildRackAccessories(rack,model,positions,resources){
 const acc=new THREE.Group();
 const {slotBase,pitch,mountZ,computeUnits,trunkX}=rack.userData;
 // The 48U asset includes the rear blind mates, manifolds and power shelves.
 if(computeUnits)return acc;
 addInstancedBoxes(acc,resources.rackMats.dark,rackFillers(rack,model,positions.length),resources.unitBox,true);
 const leads=rackLeads(rack,model,positions);
 for(const {index,points,power,sign} of leads){
  const curve=new THREE.CatmullRomCurve3(points);
  const mat=power?resources.rackMats.dark:sign<0?resources.rackMats.copper:resources.rackMats.slate;
  const lead=addDisposableMesh(acc,new THREE.TubeGeometry(curve,16,power?.027:.022,7,false),mat);
  lead.userData.rackDevice=index;
 }
 if(leads.some(lead=>!lead.power&&lead.points[0].z>0)){
  for(const sign of [-1,1]){
   addInstancedBoxes(acc,sign<0?resources.rackMats.copper:resources.rackMats.slate,
    [[sign*trunkX,slotBase+20*pitch,mountZ+.28,.075,40*pitch,.075]],resources.unitBox);
  }
 }
 return acc;
}

export function restorePart(o){
 const u=o.userData;
 o.visible=true;
 if(!u.home)return;
 o.position.copy(u.home);
 o.quaternion.fromArray(u.homeQuaternion);
}

export function offsetPart(o,ratio){
 const move=o.userData.travel;
 if(!move)return;
 // A stacked PCIe card comes out of the side socket before rising. The
 // NVLink bridge slides farther in the same phase to clear both tabs.
 const unplug=o.userData.releaseFirst;
 o.position.x+=move[0]*(unplug?Math.min(1,ratio/.2):ratio);
 o.position.y+=move[1]*(unplug?Math.max(0,(ratio-.2)/.8):ratio);
 o.position.z+=move[2]*ratio;
}

export function canDisassemble(part){
 if(!part)return false;
 if(isPairedCooling(part))return true;
 if(['gpu','npu'].includes(part.userData.kind))return true;
 return part.children.some(o=>o.userData.kind==='cooler'||o.userData.travel?.some(Boolean));
}

export function createLevelBuilders(ctx){
 const tmpM4=new THREE.Matrix4(),tmpQuat=new THREE.Quaternion(),tmpScl=new THREE.Vector3(1,1,1);
 let guideDotsMesh=null,guideLinesObj=null;

 function computeLocalPartBox(part,pad=0.048){
  part.updateWorldMatrix(true,true);
  const inv=part.matrixWorld.clone().invert();
  const box=new THREE.Box3(),sub=new THREE.Box3(),mat=new THREE.Matrix4();
  let hasMesh=false;
  part.traverse(o=>{
   if(!o.isMesh||!o.geometry)return;
   for(let n=o;n&&n!==part;n=n.parent){if(!n.visible)return;}
   if(!o.geometry.boundingBox)o.geometry.computeBoundingBox();
   mat.multiplyMatrices(inv,o.matrixWorld);
   if(o.isInstancedMesh){
    const im=new THREE.Matrix4(),cm=new THREE.Matrix4();
    for(let i=0;i<o.count;i++){
     o.getMatrixAt(i,im);
     cm.multiplyMatrices(mat,im);
     box.union(sub.copy(o.geometry.boundingBox).applyMatrix4(cm));
     hasMesh=true;
    }
   }else{
    box.union(sub.copy(o.geometry.boundingBox).applyMatrix4(mat));
    hasMesh=true;
   }
  });
  return hasMesh?box.expandByScalar(pad):null;
 }

 function collect(){
  ctx.parts=[];
  ctx.server.traverse(o=>{
   if(o.userData.kind&&!['cooler','ihs','lid','memory'].includes(o.userData.kind)){
    o.userData.localProxyBox=computeLocalPartBox(o,0.048);
    ctx.parts.push(o);
   }
  });
  ctx.server.userData.localProxyBox=computeLocalPartBox(ctx.server,0.06);
  ctx.pickables=[];
  ctx.server.traverse(o=>{if(o.isMesh)ctx.pickables.push(o);});
 }

 function defaultModule(){
  if(ctx.fabric)return;
  if(ctx.plate&&isPairedCooling(ctx.selection)){
   ctx.selection=ctx.plate.source;
   return;
  }
  const kind=ctx.cpuBlade?"cpu":MODELS[ctx.componentKey??ctx.currentModel].chip.toLowerCase();
  const modules=ctx.parts.filter(o=>o.userData.kind===kind);
  const ranked=ctx.deployColEntries.find(c=>c.active&&c.rank===ctx.selectedDeployRank)?.part;
  if(ctx.drill){
   if(ctx.level===2&&modules.includes(ranked)){ctx.selection=ranked;return;}
   if(modules.includes(ctx.selection))return;
   const local=modules.filter(o=>o.parent===ctx.selection||o.parent.parent===ctx.selection);
   const pool=local.length?local:modules;
   ctx.selection=pool.includes(ctx.activeAcu)?ctx.activeAcu:pool[0];
   return;
  }
  let drawer=ctx.level===3?ctx.selection:null;
  while(drawer&&!drawer.userData.drawer)drawer=drawer.parent;
  const local=drawer?modules.filter(o=>o.parent.parent===drawer):[];
  if(local.length)ctx.selection=local.includes(ranked)?ranked:local[0];
  else ctx.selection=ranked||(modules.includes(ctx.selection)?ctx.selection:modules[0])||ctx.parts[0];
 }

 // Spread the 10U server's two NPU drawers to either side of the
 // optical backplane. Keep the middle CPU drawer visible from above.
 const exampleTravel={A2:[0,4.9,-1.1],A1:[5.7,1.3,.1],K:[-6.6,1.2,.75]};
 function refreshServerProxyBoxes(){
  if(!ctx.server)return;
  for(const part of ctx.parts)part.userData.localProxyBox=computeLocalPartBox(part,0.048);
  ctx.server.userData.localProxyBox=computeLocalPartBox(ctx.server,0.06);
 }
 function positionServer(ratio,sampleAll=false){
  const exploded=ctx.level===2&&!ctx.opts.embedded;
  const deployCompact=exploded&&ctx.isDeployOverlayActive();
  const blade=ctx.server.userData.bladeType==='npu';
  const mounted=blade&&ctx.isDeployOverlayActive();
  ctx.server.traverse(o=>{
   restorePart(o);
   // Lift the four shared plates out of the deployment view. Keep all
   // eight packages on their actual board and never lift pair 1 alone.
   if(blade&&o.userData.kind==='cooler')o.visible=!mounted;
   if(exploded){
    const delta=ctx.viewingExampleServer&&exampleTravel[o.userData.drawer];
    if(ctx.fabric){
     const lid=o.userData.kind==='lid';
     offsetPart(o,THREE.MathUtils.smoothstep(ratio,lid?0:.15,lid?.35:1));
    }else if(mounted){
     if(o.userData.pair)offsetPart(o,ratio);
    }else if(delta){
     o.position.x+=delta[0]*ratio;
     o.position.y+=delta[1]*ratio;
     o.position.z+=delta[2]*ratio;
    }else if(deployCompact&&o.userData.travel){
     const [sx,sy,sz]=deployTravelScale(ctx.currentModel,o);
     o.position.x+=o.userData.travel[0]*ratio*sx;
     o.position.y+=o.userData.travel[1]*ratio*sy;
     o.position.z+=o.userData.travel[2]*ratio*sz;
    }else{
     offsetPart(o,ratio);
    }
   }
   if(o.userData.kind==='lid')o.visible=ctx.level!==2||Boolean(ctx.fabric&&ratio<.35);
  });
  ctx.runtime.isolateBoard();
  if(ctx.isDeployOverlayActive()&&!blade){
   if(ctx.currentModel==='atlas-800i-a3'){
    unfoldDrawers(ctx.server,ctx.opts.embedded,ratio);
   }else{
    const board=ctx.runtime.overlayBoard();
    if(ctx.currentModel==='atlas-800-3000')unfoldRisers(board);
    if(!ctx.opts.embedded&&board){
     const baseClear=ctx.currentModel==='atlas-800-3000'?0.28:0.34;
     const maxClear=ctx.currentModel==='atlas-800-3000'?1.4:DEPLOY_CHASSIS_CLEARANCE_Y;
     board.position.y=ctx.server.userData.height+baseClear+ratio*(maxClear-baseClear);
    }
   }
  }
  if(!sampleAll)refreshServerProxyBoxes();
 }

 function positionFocus(ratio,sampleAll=false){
  if(ctx.plate){
   ctx.plate.position(ratio,sampleAll);
   if(!sampleAll){
    for(const pair of ctx.plate.pairs){
     for(const m of pair.members)m.module.userData.localProxyBox=computeLocalPartBox(m.module,0.036);
    }
    ctx.focused.userData.localProxyBox=computeLocalPartBox(ctx.focused,0.055);
   }
   return;
  }
  const focused=ctx.focused;
  if(!focused)return;
  const accel=['npu','gpu'].includes(focused.userData.kind);
  const shared=focused.userData.sharedCooling||focused.userData.variant==='a3_dual';
  focused.traverse(o=>{
   if(o===focused)return;
   restorePart(o);
   const kind=o.userData.kind;
   if(!accel){
    if(focused.userData.kind==='cpu'&&kind==='cooler')o.position.y+=ratio*.48;
    else offsetPart(o,ratio);
   }else if(kind==='cooler'||kind==='ihs'){
    o.visible=ctx.level!==4;
    if(ctx.level===3){
     if(kind==='cooler')o.position.y+=Math.min(1,ratio/.55)*.92;
     else o.position.y+=(shared?ratio:Math.max(0,(ratio-.55)/.45))*.42;
    }
   }
  });
  if(!sampleAll)focused.userData.localProxyBox=computeLocalPartBox(focused,0.055);
 }

 function hideGuides(){
  if(guideDotsMesh)guideDotsMesh.visible=false;
  if(guideLinesObj)guideLinesObj.visible=false;
 }

 function rebuildGuides(){
  if(ctx.level!==2||ctx.spread<.04||!ctx.server||ctx.isDeployOverlayActive()){
   hideGuides();
   return;
  }
  if(!guideDotsMesh){
   guideDotsMesh=new THREE.InstancedMesh(ctx.resources.guideDotGeo,ctx.resources.guideDotMat,24);
   guideDotsMesh.castShadow=false;
   guideDotsMesh.receiveShadow=false;
   ctx.guideRoot.add(guideDotsMesh);
   const g=new THREE.BufferGeometry();
   g.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(24*6),3));
   guideLinesObj=new THREE.LineSegments(g,ctx.resources.guideLineMat);
   guideLinesObj.frustumCulled=false;
   ctx.guideRoot.add(guideLinesObj);
  }
  ctx.server.updateMatrixWorld(true);
  const posAttr=guideLinesObj.geometry.getAttribute('position');
  const arr=posAttr.array;
  let count=0;
  for(const part of ctx.parts){
   if(!GUIDE_KINDS.has(part.userData.kind)||count>=24)continue;
   const u=part.userData,h=u.home;
   if(!h||!u.travel)continue;
   const parentWorld=part.parent.matrixWorld;
   const pHome=h.clone().applyMatrix4(parentWorld);
   const pCur=part.position.clone().applyMatrix4(parentWorld);
   if(pHome.distanceTo(pCur)<.08)continue;
   const base=count*6;
   arr[base]=pHome.x;arr[base+1]=pHome.y;arr[base+2]=pHome.z;
   arr[base+3]=pCur.x;arr[base+4]=pCur.y;arr[base+5]=pCur.z;
   tmpM4.compose(pHome,tmpQuat,tmpScl);
   guideDotsMesh.setMatrixAt(count,tmpM4);
   count++;
  }
  guideDotsMesh.count=count;
  guideDotsMesh.visible=count>0;
  guideLinesObj.visible=count>0;
  if(count>0){
   guideDotsMesh.instanceMatrix.needsUpdate=true;
   posAttr.needsUpdate=true;
   guideLinesObj.geometry.setDrawRange(0,count*2);
   updateGuideDistances(guideLinesObj.geometry,count);
  }
 }

 function setFocus(part){
  ctx.selection=part;
  disposeGroup(ctx.focusRoot,false,ctx.resources.proceduralTextures);
  ctx.focused=part.clone(true);
  ctx.focused.traverse(restorePart);
  if(part.userData.variant==='a3_dual'||part.userData.module)ctx.activeAcu=part;
  if(ctx.level===3&&isPairedCooling(part)){
   ctx.plate=buildPlateFocus(part,ctx.focused,ctx.activeAcu,restorePart,ctx.resources.guideLineMat);
   ctx.localSpread=.85;
  }
  ctx.focused.position.set(0,ctx.plate?1.46:.23,0);
  ctx.focused.quaternion.identity();
  configure(ctx.focused,true);
  ctx.focusRoot.add(ctx.focused);
  ctx.focused.traverse(o=>{
   if(o.isMesh){
    o.userData.ownGeo=false;
    if(o.userData.ownMat){
     o.material=o.material.clone();
     if(o.userData.origEmissive!==undefined)o.material.emissive?.setHex(o.userData.origEmissive);
    }
   }
  });
  ctx.focused.userData.localProxyBox=computeLocalPartBox(ctx.focused,0.055);
  ctx.focused.traverse(o=>{
   if(o!==ctx.focused&&o.userData.kind&&!['cooler','ihs','lid','memory'].includes(o.userData.kind)){
    o.userData.localProxyBox=computeLocalPartBox(o,0.048);
   }
  });
 }

 let calloutEpoch=0;
 let lastCalloutProjKey='';
 let lastCalloutViewBox='';
 const _calloutVec=new THREE.Vector3();

 function invalidateCalloutMetrics(){
  calloutEpoch+=1;
  lastCalloutProjKey='';
  for(const c of ctx.activeCallouts){
   c.halfW=-1;
   c.halfH=-1;
  }
 }

 if(typeof document!=='undefined'&&document.fonts?.ready){
  document.fonts.ready.then(()=>{
   if(!ctx.viewerDisposed)invalidateCalloutMetrics();
  });
 }

 function buildDieCallouts(){
  const tagsHost=ctx.$('#callout-tags');
  const linesSvg=ctx.$('#callout-lines');
  tagsHost.replaceChildren();
  linesSvg.replaceChildren();
  ctx.activeCallouts=[];
  ctx.dieRegions=[];
  calloutEpoch+=1;
  lastCalloutProjKey='';
  if(ctx.level!==4||!ctx.showCallouts||!ctx.focused){
   ctx.$('#callouts').hidden=true;
   return;
  }
  ctx.$('#callouts').hidden=false;
  const cc=getDieCalloutColors(ctx.currentTheme);
  const calloutList=ctx.currentSpec().dieCallouts;
  for(const [idx,item] of calloutList.entries()){
   const tag=document.createElement('button');
   tag.type='button';
   tag.className='callout-tag';
   tag.dataset.dieIndex=String(idx);
   tag.innerHTML=`<b>${item.title}</b><small>${item.sub}</small>`;
   tag.onclick=()=>ctx.selectDieRegion?.(idx);
   tagsHost.append(tag);
   const path=document.createElementNS(NS,'path');
   path.setAttribute('fill','none');
   path.setAttribute('stroke',cc.line);
   path.setAttribute('stroke-width','1.4');
   path.setAttribute('stroke-dasharray','3 2.5');
   const dot=document.createElementNS(NS,'circle');
   dot.setAttribute('r','3.6');
   dot.setAttribute('fill',cc.dotFill);
   dot.setAttribute('stroke',cc.dotStroke);
   dot.setAttribute('stroke-width','1.2');
   linesSvg.append(path,dot);
   const center=new THREE.Vector3(item.pos[0],item.pos[1],item.pos[2]);
   let minNeighbor=Infinity;
   for(let j=0;j<calloutList.length;j++){
    if(j===idx)continue;
    const other=calloutList[j].pos;
    const d=Math.hypot(item.pos[0]-other[0],item.pos[2]-other[2]);
    if(d>1e-4&&d<minNeighbor)minNeighbor=d;
   }
   const halfSpan=Number.isFinite(minNeighbor)?Math.max(0.036,Math.min(0.14,minNeighbor*0.33)):0.12;
   const size=new THREE.Vector3(halfSpan*2,0.08,halfSpan*2);
   ctx.dieRegions.push({
    index:idx,
    item,
    center,
    size,
    box:new THREE.Box3().setFromCenterAndSize(center,size),
    sx:0,
    sy:0
   });
   ctx.activeCallouts.push({item,tag,path,dot,halfW:-1,halfH:-1,contentKey:`${item.title}\0${item.sub}`});
  }
  projectCallouts();
 }

 function projectCallouts(){
  if(ctx.level!==4||!ctx.showCallouts||!ctx.activeCallouts.length||!ctx.focused)return;
  // Step 1 & 2 (Invalidate + Batched Read Phase BEFORE any DOM writes)
  const stageMetrics=ctx.runtime.getStageLayoutMetrics?.();
  const rect=stageMetrics?null:ctx.$('#stage').getBoundingClientRect();
  const w=(stageMetrics?stageMetrics.w:rect.width)||1;
  const h=(stageMetrics?stageMetrics.h:rect.height)||1;
  const hud=stageMetrics?stageMetrics.hud:ctx.runtime.hudHeight();
  const cam=ctx.runtime.camera;
  const dpr=typeof window!=='undefined'?(window.devicePixelRatio||1):1;
  const projKey=`${calloutEpoch}:${Math.round(w)}x${Math.round(h)}@${dpr}:${Math.round(hud)}:${cam.position.x.toFixed(4)},${cam.position.y.toFixed(4)},${cam.position.z.toFixed(4)}:${cam.quaternion.x.toFixed(4)},${cam.quaternion.y.toFixed(4)},${cam.quaternion.z.toFixed(4)},${cam.quaternion.w.toFixed(4)}:${cam.fov.toFixed(2)}:${cam.aspect.toFixed(4)}`;
  if(projKey===lastCalloutProjKey)return;
  lastCalloutProjKey=projKey;

  for(const c of ctx.activeCallouts){
   const key=c.tag.textContent??'';
   if(c.halfW<=0||c.halfH<=0||c.contentKey!==key){
    c.halfW=c.tag.offsetWidth/2;
    c.halfH=c.tag.offsetHeight/2;
    c.contentKey=key;
   }
  }

  // Step 3 (Pure JS 3D Projection & 2D Collision Solve)
  cam.updateMatrixWorld();
  ctx.focused.updateMatrixWorld(true);
  const positions=ctx.activeCallouts.map((c,idx)=>{
   _calloutVec.set(c.item.pos[0],c.item.pos[1],c.item.pos[2]).applyMatrix4(ctx.focused.matrixWorld).project(cam);
   const sx=(_calloutVec.x*.5+.5)*w;
   const sy=(-_calloutVec.y*.5+.5)*h;
   if(ctx.dieRegions[idx]){
    ctx.dieRegions[idx].sx=sx;
    ctx.dieRegions[idx].sy=sy;
   }
   return {
    item:c.item,
    tag:c.tag,
    path:c.path,
    dot:c.dot,
    sx,
    sy,
    halfW:c.halfW,
    halfH:c.halfH,
   };
  });
  const solved=[];
  for(const {item,tag,path,dot,sx,sy,halfW,halfH} of positions){
   const [dx,dy]=item.side;
   const tx=THREE.MathUtils.clamp(w*(.5+dx*.32),halfW+7,w-halfW-7);
   const center=(h+hud)/2;
   const low=(dy<0?hud:center)+halfH+6,high=(dy<0?center:h)-halfH-6;
   const preferred=THREE.MathUtils.clamp(h*(.5+dy*.295),low,high);
   const blockers=positions.filter(p=>Math.abs(tx-p.sx)<halfW+9);
   const gap=halfH+10;
   const clear=y=>blockers.every(p=>Math.abs(y-p.sy)>=gap-.01);
   let ty=preferred;
   if(!clear(ty)){
    const alternate=blockers.flatMap(p=>[p.sy-gap,p.sy+gap])
     .filter(y=>y>=low&&y<=high&&clear(y))
     .sort((a,b)=>Math.abs(a-preferred)-Math.abs(b-preferred));
    ty=alternate[0]??preferred;
   }
   const elbowX=tx-dx*(halfW+9);
   solved.push({tag,path,dot,sx,sy,tx,ty,elbowX});
  }

  // Step 4 (Batched DOM Write Phase)
  const linesSvg=ctx.$('#callout-lines');
  const nextVb=`0 0 ${w} ${h}`;
  if(nextVb!==lastCalloutViewBox){
   linesSvg.setAttribute('viewBox',nextVb);
   lastCalloutViewBox=nextVb;
  }
  for(const {tag,path,dot,sx,sy,tx,ty,elbowX} of solved){
   tag.style.left=`${tx}px`;
   tag.style.top=`${ty}px`;
   path.setAttribute('d',`M${sx.toFixed(1)},${sy.toFixed(1)} L${elbowX.toFixed(1)},${ty.toFixed(1)} L${tx.toFixed(1)},${ty.toFixed(1)}`);
   dot.setAttribute('cx',sx.toFixed(1));
   dot.setAttribute('cy',sy.toFixed(1));
  }
 }

 function updateDieCalloutTheme(theme){
  const cc=getDieCalloutColors(theme);
  for(const c of ctx.activeCallouts){
   c.path.setAttribute('stroke',cc.line);
   c.dot.setAttribute('fill',cc.dotFill);
   c.dot.setAttribute('stroke',cc.dotStroke);
  }
 }

 function rebuildDieFlow(){
  disposeGroup(ctx.dieFlowRoot,false,ctx.resources.proceduralTextures);
  ctx.dieFlowEntries=[];
  ctx.dieFlowSpec=null;
  ctx.dieFlowLastTs=0;
  if(ctx.level!==4||ctx.dieFlowMode==='off'||!ctx.focused){
   ctx.dieFlowRoot.visible=false;
   return;
  }
  ctx.dieFlowSpec=getDieFlowSpec(ctx.componentKey,ctx.dieFlowMode,ctx.currentSpec().memory);
  if(!ctx.dieFlowSpec){
   ctx.dieFlowRoot.visible=false;
   return;
  }
  ctx.dieFlowRoot.visible=true;
  for(const tr of ctx.dieFlowSpec.tracks){
   const p0=new THREE.Vector3(...tr.from),p2=new THREE.Vector3(...tr.to);
   const mid=p0.clone().lerp(p2,.5);
   mid.y=Math.max(p0.y,p2.y)+tr.arch;
   const curve=new THREE.CatmullRomCurve3([p0,mid,p2]);
   const color=DIE_FLOW_COLORS[tr.kind]||0x286151;
   const tubeGeo=new THREE.TubeGeometry(curve,18,.0046,8,false);
   const tubeMat=new THREE.MeshBasicMaterial({color,transparent:true,opacity:.26,depthWrite:false});
   const tube=new THREE.Mesh(tubeGeo,tubeMat);
   tube.userData.ownGeo=true;
   tube.userData.ownMat=true;
   tube.renderOrder=4;
   ctx.dieFlowRoot.add(tube);

   const ringMat=new THREE.MeshBasicMaterial({color,transparent:true,opacity:.22,side:THREE.DoubleSide,depthWrite:false});
   const dstRing=new THREE.Mesh(ctx.resources.dieFlowRingGeo,ringMat);
   dstRing.position.set(p2.x,p2.y+.0035,p2.z);
   dstRing.userData.ownGeo=false;
   dstRing.userData.ownMat=true;
   dstRing.renderOrder=5;
   ctx.dieFlowRoot.add(dstRing);

   const pkts=[];
   const nPkt=Math.max(1,tr.count||1);
   for(let k=0;k<nPkt;k++){
    const pktMat=new THREE.MeshBasicMaterial({color,transparent:true,opacity:0,depthWrite:false});
    const pkt=new THREE.Mesh(ctx.resources.dieFlowPktGeo,pktMat);
    pkt.visible=false;
    pkt.userData.ownGeo=false;
    pkt.userData.ownMat=true;
    pkt.renderOrder=6;
    ctx.dieFlowRoot.add(pkt);
    pkts.push({mesh:pkt,mat:pktMat,offset:nPkt>1?k*.24:0});
   }
   ctx.dieFlowEntries.push({tr,curve,tubeMat,dstRing,ringMat,pkts});
  }
  updateDieFlowFrame(ctx.dieFlowPhase);
  if(ctx.dieFlowPlaying)ctx.runtime.invalidate();
 }

 function updateDieFlowFrame(phase){
  if(!ctx.dieFlowSpec||!ctx.dieFlowEntries.length)return;
  const p=phase>=1?1:((phase%1)+1)%1;
  const activeStage=p<.34?0:(p<.68?1:2);
  for(const item of ctx.dieFlowEntries){
   const st=item.tr.stage;
   const [w0,w1]=DIE_STAGE_WINDOWS[st]||[0,1];
   const isActive=st===activeStage;
   const isDone=st<activeStage;
   const local=THREE.MathUtils.clamp((p-w0)/Math.max(.001,w1-w0),0,1);
   item.tubeMat.opacity=isActive?.88:(isDone?.42:.20);
   const preRing=p>=Math.max(0,w0-.05)&&p<=w1;
   const ringPulse=isActive?(1+.32*Math.sin(local*Math.PI)):(isDone?1.08:.92);
   item.dstRing.scale.setScalar(ringPulse);
   item.ringMat.opacity=preRing?(.40+.48*Math.sin(Math.min(1,local)*Math.PI)):(isDone?.38:.14);
   for(const pk of item.pkts){
    const u=(local-pk.offset)/Math.max(.001,1-pk.offset);
    if(isActive&&u>=0&&u<=1){
     const eased=u*u*(3-2*u);
     item.curve.getPointAt(eased,pk.mesh.position);
     const fade=Math.min(1,u*5)*Math.min(1,(1-u)*5);
     pk.mat.opacity=.95*fade;
     pk.mesh.scale.setScalar(.82+.32*fade);
     pk.mesh.visible=true;
    }else{
     pk.mesh.visible=false;
    }
   }
  }
  const stageEl=ctx.$('#dieflowstage');
  if(stageEl)stageEl.textContent=ctx.dieFlowSpec.stages[activeStage]||'';
  const scrubEl=ctx.$('#dieflowscrub');
  const pct=Math.round(p*100);
  if(scrubEl&&ctx.shadowRoot.activeElement!==scrubEl)scrubEl.value=String(pct);
  const pctEl=ctx.$('#dieflowpct');
  if(pctEl)pctEl.textContent=`${pct}%`;
 }

 return {
  collect,
  defaultModule,
  positionServer,
  positionFocus,
  hideGuides,
  rebuildGuides,
  setFocus,
  buildDieCallouts,
  projectCallouts,
  invalidateCalloutMetrics,
  updateDieCalloutTheme,
  rebuildDieFlow,
  updateDieFlowFrame,
  resetGuides(){
   guideDotsMesh=null;
   guideLinesObj=null;
  }
 };
}
