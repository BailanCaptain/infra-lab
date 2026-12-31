import * as THREE from 'three';
import {NVL_CONTACTS,PCIE_CONTACT} from './model-catalog.js';

export const NS='http://www.w3.org/2000/svg';

export const ASCEND_KEYS=['atlas-800t-a2','atlas-800i-a3','ascend-950dt'];
export const NVIDIA_KEYS=['dgx-h100','dgx-b200','gb200-nvl72','h100-nvl-pcie'];

export const DIE_FLOW_MODES=['off','decode','l2','interconnect'];
export const DIE_FLOW_COLORS={weight:0xc78300,kv:0x4c65b6,act:0x087f73,comm:0x9a4b86};
export const DIE_FLOW_CSS={weight:'#c78300',kv:'#4c65b6',act:'#087f73',comm:'#9a4b86'};
export const DIE_FLOW_LABELS={weight:'权重',kv:'KV 状态',act:'激活 / 核内计算',comm:'片间 / 互联'};
export const DIE_STAGE_WINDOWS=[[0,.34],[.34,.68],[.68,1.0]];

export const GUIDE_KINDS=new Set([
 'drawer','intake','io','riser','host','board','cooling','nvswitch','bridge','fans','drives','network','psu','bus'
]);

export const WEIGHT_ANATOMY_BUCKETS=[
 ['attn','Attention','#0B877D'],
 ['dense','稠密 FFN','#4a7c6f'],
 ['routed','路由专家','#c78300'],
 ['eplb','EPLB 冗余','#d95f02'],
 ['shared','共享专家','#8c6d1f'],
 ['embed','词表/LM Head','#4c65b6'],
 ['norm','Norm/Router','#7a8580'],
 ['scale','量化 Scale','#9a4b86'],
 ['nz','NZ 对齐','#b54237'],
 ['engram','Engram HBM','#5b75a6']
];

export function getDieCalloutColors(theme){
 return theme==='basalt'
  ?{line:'#c4a482',dotFill:'#f07148',dotStroke:'#12151d'}
  :{line:'#7b5b3e',dotFill:'#a9553e',dotStroke:'#faf7ef'};
}

export function createSurfaceTextures(){
 const textures=[];
 const make=(size,drawFn,repX=1,repY=1)=>{
  const c=document.createElement('canvas');
  c.width=c.height=size;
  const ctx=c.getContext('2d');
  if(!ctx)return null;
  drawFn(ctx,size);
  const tex=new THREE.CanvasTexture(c);
  tex.wrapS=tex.wrapT=THREE.RepeatWrapping;
  tex.repeat.set(repX,repY);
  tex.needsUpdate=true;
  textures.push(tex);
  return tex;
 };
 const pcbBump=make(256,(ctx,s)=>{
  ctx.fillStyle='#787878';ctx.fillRect(0,0,s,s);
  ctx.strokeStyle='#b4b4b4';ctx.lineWidth=1.5;
  for(let i=8;i<s;i+=12){
   ctx.beginPath();ctx.moveTo(0,i);ctx.lineTo(s*0.42,i);ctx.lineTo(s*0.52,i+6);ctx.lineTo(s,i+6);ctx.stroke();
  }
  ctx.strokeStyle='#989898';ctx.lineWidth=1;
  for(let x=14;x<s;x+=24){
   ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,s);ctx.stroke();
  }
  ctx.fillStyle='#d4d4d4';
  for(let y=12;y<s;y+=24)for(let x=14;x<s;x+=24){
   ctx.beginPath();ctx.arc(x,y,2.2,0,Math.PI*2);ctx.fill();
  }
 },2.2,2.2);
 const brushed=make(256,(ctx,s)=>{
  ctx.fillStyle='#808080';ctx.fillRect(0,0,s,s);
  for(let y=0;y<s;y+=2){
   const v=116+((y*37)%28);
   ctx.fillStyle=`rgb(${v},${v},${v})`;
   ctx.fillRect(0,y,s,1.5);
  }
 },1.8,1.8);
 const silicon=make(256,(ctx,s)=>{
  ctx.fillStyle='#7a7a7a';ctx.fillRect(0,0,s,s);
  ctx.strokeStyle='#adadad';ctx.lineWidth=1;
  for(let i=0;i<s;i+=16){
   ctx.beginPath();ctx.moveTo(i,0);ctx.lineTo(i,s);ctx.stroke();
   ctx.beginPath();ctx.moveTo(0,i);ctx.lineTo(s,i);ctx.stroke();
  }
  ctx.fillStyle='#909090';
  for(let y=4;y<s;y+=16)for(let x=4;x<s;x+=16)ctx.fillRect(x,y,8,8);
 },3.2,3.2);
 const powder=make(128,(ctx,s)=>{
  ctx.fillStyle='#808080';ctx.fillRect(0,0,s,s);
  for(let y=0;y<s;y+=2)for(let x=0;x<s;x+=2){
   const v=120+(((x*19+y*31)^((x+y)*7))&15);
   ctx.fillStyle=`rgb(${v},${v},${v})`;
   ctx.fillRect(x,y,2,2);
  }
 },3.0,3.0);
 return {pcbBump,brushed,silicon,powder,textures};
}

export function ensureBoxUVs(geom){
 if(!geom||geom.attributes.uv||!geom.attributes.position||!geom.attributes.normal)return;
 const pos=geom.attributes.position,nrm=geom.attributes.normal;
 const uv=new Float32Array(pos.count*2);
 for(let i=0;i<pos.count;i++){
  const x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i);
  const ax=Math.abs(nrm.getX(i)),ay=Math.abs(nrm.getY(i)),az=Math.abs(nrm.getZ(i));
  if(ay>=ax&&ay>=az){uv[i*2]=x;uv[i*2+1]=z;}
  else if(ax>=az){uv[i*2]=z;uv[i*2+1]=y;}
  else{uv[i*2]=x;uv[i*2+1]=y;}
 }
 geom.setAttribute('uv',new THREE.BufferAttribute(uv,2));
}

export function enhanceTemplateMaterials(rootObj,surfaceTex){
 const seenMats=new Set();
 rootObj.traverse(o=>{
  if(!o.isMesh)return;
  ensureBoxUVs(o.geometry);
  const mats=Array.isArray(o.material)?o.material:[o.material];
  for(const m of mats){
   if(!m||seenMats.has(m)||!m.isMeshStandardMaterial)continue;
   seenMats.add(m);
   const n=(m.name||'').toLowerCase();
   if(n.includes('pcb')&&surfaceTex.pcbBump){
    m.bumpMap=surfaceTex.pcbBump;m.bumpScale=0.008;
   }else if((n.includes('silver')||n.includes('copper')||n.includes('contacts'))&&surfaceTex.brushed){
    m.bumpMap=surfaceTex.brushed;m.bumpScale=0.004;
   }else if(n.includes('silicon')&&surfaceTex.silicon){
    m.bumpMap=surfaceTex.silicon;m.bumpScale=0.005;
   }else if((n.includes('lid')||n.includes('charcoal'))&&surfaceTex.powder){
    m.bumpMap=surfaceTex.powder;m.bumpScale=0.003;
   }
   m.needsUpdate=true;
  }
 });
}

export function createHardwareSharedResources(embedded){
 const unitBox=new THREE.BoxGeometry(1,1,1);
 const guideDotGeo=new THREE.SphereGeometry(.038,8,8);
 const guideDotMat=new THREE.MeshBasicMaterial({color:'#8b6a47'});
 const guideLineMat=new THREE.LineDashedMaterial({color:'#6c7f72',dashSize:.14,gapSize:.10,transparent:true,opacity:.68});
 const deployPortGeo=new THREE.SphereGeometry(.034,10,10);
 const dieFlowPktGeo=new THREE.SphereGeometry(.0115,10,8);
 const dieFlowRingGeo=new THREE.RingGeometry(.014,.023,20);
 dieFlowRingGeo.rotateX(-Math.PI/2);

 const rackMats={
  steel:new THREE.MeshStandardMaterial({color:'#c1c9c7',roughness:.58,metalness:.26}),
  dark:new THREE.MeshStandardMaterial({color:'#1c2622',roughness:.62,metalness:.16}),
  copper:new THREE.MeshStandardMaterial({color:'#9b573b',roughness:.42,metalness:.52}),
  slate:new THREE.MeshStandardMaterial({color:'#416876',roughness:.48,metalness:.25})
 };

 const surfaceTex=createSurfaceTextures();

 // Unified Monograph PBR material bank shared by SuperPoD 47U / 44OU cabinets,
 // LingQu bus racks, and extracted liquid nodes/blades — calibrated 1:1 in
 // linear RGB, roughness, metalness, and bump maps to tools/hardware-glb/glb_core.py.
 const makeCabMat=(rgbLinear,roughness,metalness,bump=null,bumpScale=0,emissive=0x000000,emissiveIntensity=0)=>{
  const m=new THREE.MeshStandardMaterial({
   roughness,
   metalness,
   emissive,
   emissiveIntensity,
   side:THREE.DoubleSide
  });
  m.color.setRGB(rgbLinear[0],rgbLinear[1],rgbLinear[2],THREE.LinearSRGBColorSpace);
  if(bump&&surfaceTex[bump]){
   m.bumpMap=surfaceTex[bump];
   m.bumpScale=bumpScale;
  }
  return m;
 };
 const cabinetMats={
  void:makeCabMat([0.016,0.024,0.022],.72,.08),
  body:makeCabMat([0.036,0.050,0.045],.62,.15,'powder',.003),
  plate:makeCabMat([0.2307,0.3005,0.2664],.62,.14,'powder',.003),
  edge:makeCabMat([0.036,0.050,0.045],.62,.15,'powder',.003),
  rim:makeCabMat([0.505,0.528,0.488],.46,.38,'brushed',.004),
  alloy:makeCabMat([0.505,0.528,0.488],.46,.38,'brushed',.004),
  nickel:makeCabMat([0.505,0.528,0.488],.46,.38,'brushed',.004),
  grip:makeCabMat([0.4125,0.0723,0.0482],.56,.14),
  copper:makeCabMat([0.495,0.212,0.116],.35,.58,'brushed',.004),
  supply:makeCabMat([0.132,0.262,0.312],.46,.22),
  return:makeCabMat([0.4125,0.0723,0.0482],.56,.14),
  latch:makeCabMat([0.1981,0.2874,0.0844],.58,.14,null,0,0x1f3620,.36),
  link:makeCabMat([0.0545,0.1590,0.1170],.58,.12,null,0,0x0b877d,.56),
  ferrule:makeCabMat([0.465,0.320,0.125],.38,.54,'brushed',.004)
 };

 const hoverLineMat=new THREE.LineBasicMaterial({color:'#111315',transparent:true,opacity:.92,depthWrite:false});
 const hoverPlinthMat=new THREE.LineBasicMaterial({color:'#4E555E',transparent:true,opacity:.38,depthWrite:false});

 const deployMats={
  reserve:new THREE.MeshStandardMaterial({color:'#c8c4bc',roughness:.62,metalness:.06}),
  weight:new THREE.MeshStandardMaterial({color:'#D48814',roughness:.50,metalness:.08}),
  kv:new THREE.MeshStandardMaterial({color:'#3658D8',roughness:.48,metalness:.08}),
  runtime:new THREE.MeshStandardMaterial({color:'#596270',roughness:.56,metalness:.06}),
  oom:new THREE.MeshStandardMaterial({color:'#C92A2A',roughness:.42,metalness:.08,emissive:'#3d100c'}),
  pedestal:new THREE.MeshStandardMaterial({color:'#EAE7DF',roughness:.76,metalness:.06}),
  pedestalSelected:new THREE.MeshStandardMaterial({color:'#D6DFEC',roughness:.52,metalness:.10,emissive:'#142033'}),
  pedestalIdle:new THREE.MeshStandardMaterial({color:'#DBD8D0',roughness:.84,metalness:.04,transparent:true,opacity:.78}),
  uCollar:new THREE.MeshStandardMaterial({color:'#111315',roughness:.60,metalness:.14}),
  outerFrame:new THREE.LineBasicMaterial({color:'#7A828C',transparent:true,opacity:.36}),
  selectedFrame:new THREE.LineBasicMaterial({color:'#111315',transparent:true,opacity:1}),
  uFrame:new THREE.LineDashedMaterial({color:'#4E555E',dashSize:.035,gapSize:.028,transparent:true,opacity:.86}),
  oomFrame:new THREE.LineBasicMaterial({color:'#C92A2A',transparent:true,opacity:.96}),
  tpArc:new THREE.MeshStandardMaterial({color:'#3658D8',roughness:.40,metalness:.14,emissive:'#101d4d'}),
  ppArc:new THREE.MeshStandardMaterial({color:'#C07A10',roughness:.42,metalness:.12,emissive:'#332004'}),
  dpArc:new THREE.MeshStandardMaterial({color:'#0B877D',roughness:.40,metalness:.12,emissive:'#042c28'}),
  epArc:new THREE.MeshStandardMaterial({color:'#8036A7',roughness:.42,metalness:.12,emissive:'#240d30'}),
  fabricArc:new THREE.MeshStandardMaterial({color:'#8F3AB8',roughness:.34,metalness:.20,emissive:'#2B103B'}),
  fabricPort:new THREE.MeshBasicMaterial({color:'#9C46C7'}),
  cpArc:new THREE.MeshStandardMaterial({color:'#0D7A8C',roughness:.40,metalness:.12,emissive:'#05262c'}),
  tpPort:new THREE.MeshBasicMaterial({color:'#3658D8'})
 };

 return {
  unitBox,
  guideDotGeo,
  guideDotMat,
  guideLineMat,
  deployPortGeo,
  dieFlowPktGeo,
  dieFlowRingGeo,
  rackMats,
  cabinetMats,
  hoverLineMat,
  hoverPlinthMat,
  deployMats,
  surfaceTex,
  proceduralTextures:surfaceTex.textures,
  applyTheme(theme){
   const isBasalt=theme==='basalt';
   hoverLineMat.color.set(isBasalt?'#F0F3F8':'#111315');
   hoverLineMat.opacity=isBasalt?.94:.92;
   hoverPlinthMat.color.set(isBasalt?'#8E99A8':'#4E555E');
   hoverPlinthMat.opacity=isBasalt?.40:.38;
   deployMats.weight.color.set(isBasalt?'#F0A93B':'#D48814');
   deployMats.runtime.color.set(isBasalt?'#8E99AB':'#596270');
   deployMats.kv.color.set(isBasalt?'#6C9BFF':'#3658D8');
   deployMats.reserve.color.set(isBasalt?'#353E4F':'#C8C4BC');
   deployMats.oom.color.set(isBasalt?'#F05252':'#C92A2A');
   deployMats.pedestal.color.set(isBasalt?'#252D3B':'#EAE7DF');
   deployMats.pedestalIdle.color.set(isBasalt?'#222936':'#DBD8D0');
   deployMats.uCollar.color.set(isBasalt?'#E6E8EC':'#111315');
   deployMats.uFrame.color.set(isBasalt?'#939BA8':'#4E555E');
   deployMats.outerFrame.color.set(isBasalt?'#666F7D':'#7A828C');
   deployMats.selectedFrame.color.set(isBasalt?'#E6E8EC':'#111315');
   deployMats.pedestalSelected.color.set(isBasalt?'#2D3B52':'#D6DFEC');
   deployMats.tpArc.color.set(isBasalt?'#6C9BFF':'#3658D8');
   deployMats.tpPort.color.set(isBasalt?'#6C9BFF':'#3658D8');
   deployMats.ppArc.color.set(isBasalt?'#F0A93B':'#C07A10');
   deployMats.dpArc.color.set(isBasalt?'#38D6C4':'#0B877D');
   deployMats.epArc.color.set(isBasalt?'#BA7CE8':'#8036A7');
   deployMats.fabricArc.color.set(isBasalt?'#C48DF2':'#8F3AB8');
   deployMats.fabricArc.emissive.set(isBasalt?'#411B61':'#2B103B');
   deployMats.fabricPort.color.set(isBasalt?'#DFB8FF':'#9C46C7');
   deployMats.cpArc.color.set(isBasalt?'#38C9DB':'#0D7A8C');
  },
  dispose(){
   unitBox.dispose();
   guideDotGeo.dispose();
   guideDotMat.dispose();
   guideLineMat.dispose();
   deployPortGeo.dispose();
   dieFlowPktGeo.dispose();
   dieFlowRingGeo.dispose();
   for(const mat of Object.values(rackMats))mat.dispose();
   for(const mat of Object.values(cabinetMats))mat.dispose();
   hoverLineMat.dispose();
   hoverPlinthMat.dispose();
   for(const mat of Object.values(deployMats))mat.dispose();
   for(const tex of surfaceTex.textures)tex.dispose();
   surfaceTex.textures.length=0;
  }
 };
}

export function getDieFlowSpec(modelKey,mode,memoryLabel=''){
 if(mode==='off')return null;
 const pz=modelKey==='h100-nvl-pcie'?-.10:-.02;
 const yS=modelKey==='atlas-800-3000'?.092:(modelKey==='h100-nvl-pcie'?.115:.127);
 const yM=modelKey==='atlas-800-3000'?.075:(modelKey==='h100-nvl-pcie'?.114:.126);
 const yE=.132;
 const yR=.110;
 const seg=(from,to,kind,stage,arch=.022,count=2)=>({from,to,kind,stage,arch,count});
 const legendOf=tracks=>[...new Set(tracks.map(t=>t.kind))];

 if(modelKey==='ascend-950dt'||modelKey==='ascend-950pr'){
  const offsets=modelKey==='ascend-950pr'?[-.123,-.041,.041,.123]:[-.082,.082];
  const hbms=offsets.flatMap(dz=>[[-.168,yM,pz+dz],[.168,yM,pz+dz]]);
  const dies=[[0,yS,pz-.082],[0,yS,pz+.082]];
  const cores=[[-.072,yS,pz-.082],[.072,yS,pz-.082],[-.072,yS,pz+.082],[.072,yS,pz+.082]];
  const ios=[[0,yM,pz-.205],[0,yM,pz+.205]];
  if(mode==='decode'){
   const tracks=[
    ...hbms.map((point,i)=>seg(point,dies[Number(point[2]>pz)],i===hbms.length-1?'kv':'weight',0,.020)),
    seg(dies[0],cores[0],'act',1,.016),seg(dies[0],cores[1],'act',1,.016),
    seg(dies[1],cores[2],'act',1,.016),seg(dies[1],cores[3],'act',1,.016),
    seg(cores[1],dies[0],'act',2,.018,1),seg(cores[3],hbms.at(-1),'kv',2,.018,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    `① ${hbms.length} 个高速内存模块（${memoryLabel}）向计算区提供权重和历史 KV`,
    '② 两颗 AI Die 采用 CV 融合（1 Cube + 2 Vector，L0C→UB 片上直通）执行矩阵与向量运算',
    '③ 示例将本步中间结果经片上通路汇聚，并将新增 KV 写回高速内存'
   ]};
  }
  if(mode==='l2'){
   const tracks=[
    seg(dies[0],cores[0],'weight',0,.016),seg(dies[0],cores[1],'weight',0,.016),
    seg(dies[1],cores[2],'weight',0,.016),seg(dies[1],cores[3],'weight',0,.016),
    seg(cores[0],cores[1],'act',1,.024,2),seg(cores[2],cores[3],'act',1,.024,2),
    seg(dies[0],dies[1],'kv',2,.022,2),seg(hbms[0],dies[0],'weight',2,.016,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 热点数据命中整片共享 128 MB L2，计算单元可直接复用',
    '② 核内 L0C→UB 直通与缓冲可让部分中间结果留在片上，减少访存',
    '③ 未命中的数据块仍需从高速内存读取'
   ]};
  }
  const tracks=[
   seg(dies[0],ios[0],'comm',0,.022),seg(dies[1],ios[1],'comm',0,.022),
   seg(dies[0],dies[1],'comm',0,.024,2),
   seg(ios[1],[-.255,yE,.62],'comm',1,.034),seg(ios[1],[.255,yE,.62],'comm',1,.034),
   seg(ios[0],[-.22,yR,-.62],'comm',2,.028,1),seg(ios[0],[.22,yR,-.62],'comm',2,.028,1)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① 两颗 AI Die 将待发送的分片交给通信晶粒',
   '② 芯片提供 18 个可复用 UB 端口，双向峰值为 2016 GB/s',
   '③ 部分端口可复用为 UBoE 或 PCIe，外部接线取决于系统设计'
  ]};
 }

 if(modelKey==='atlas-800t-a2'){
  const hbms=[[-.155,yM,pz-.082],[.155,yM,pz-.082],[-.155,yM,pz+.082],[.155,yM,pz+.082]];
  const l2=[[0,yS,pz-.06],[0,yS,pz+.06]];
  const cores=[[-.068,yS,pz-.07],[.068,yS,pz-.07],[-.068,yS,pz+.07],[.068,yS,pz+.07]];
  if(mode==='decode'){
   const tracks=[
    seg(hbms[0],l2[0],'weight',0,.020),seg(hbms[1],l2[0],'weight',0,.020),
    seg(hbms[2],l2[1],'weight',0,.020),seg(hbms[3],l2[1],'kv',0,.020),
    seg(l2[0],cores[0],'act',1,.015),seg(l2[0],cores[1],'act',1,.015),
    seg(l2[1],cores[2],'act',1,.015),seg(l2[1],cores[3],'act',1,.015),
    seg(cores[3],hbms[3],'kv',2,.024,1),seg(cores[0],l2[0],'act',2,.018,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    `① 从 HBM（${memoryLabel}）读取本层权重与历史 KV，图中省略部分片内搬运`,
    '② 数据分块进入核内缓冲，Cube 与 Vector 分别执行矩阵和向量运算',
    '③ 计算单元通过全局内存交换中间结果，并写入新增 KV'
   ]};
  }
  if(mode==='l2'){
   const tracks=[
    seg(l2[0],cores[0],'weight',0,.016),seg(l2[0],cores[1],'weight',0,.016),
    seg(l2[1],cores[2],'weight',0,.016),seg(l2[1],cores[3],'weight',0,.016),
    seg(cores[0],l2[0],'act',1,.018),seg(cores[3],l2[1],'act',1,.018),
    seg(l2[0],l2[1],'kv',2,.018,2),seg(hbms[0],l2[0],'weight',2,.016,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 假设一部分权重和公共前缀 KV 命中片上 L2',
    '② 多个计算核可复用已缓存的数据块，减少重复读取',
    '③ 需要的数据未命中时，再从 HBM 读取'
   ]};
  }
  const tracks=[
   seg(l2[1],[-.255,yE,.62],'comm',1,.036),seg(l2[1],[.255,yE,.62],'comm',1,.036),
   seg(cores[2],l2[1],'act',0,.016),seg(cores[3],l2[1],'act',0,.016),
   seg([.255,yE,.62],l2[1],'comm',2,.038,2)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① 各计算核先准备本卡的部分结果',
   '② 8 个模组通过 HCCS 交换分片，每个模组连接 7 个邻居',
   '③ 本例演示归约结果回到本卡，供后续计算使用'
  ]};
 }

 if(modelKey==='atlas-800i-a3'||modelKey==='dgx-b200'||modelKey==='gb200-nvl72'){
  const isA3=modelKey==='atlas-800i-a3';
  const isGb=modelKey==='gb200-nvl72';
  const hx=isA3?.168:.172;
  const hzs=isA3?[-.173,-.071,.031,.133]:[-.176,-.072,.032,.136];
  const d0=[0,yS,isA3?pz-.105:pz-.108],d1=[0,yS,isA3?pz+.105:pz+.108],br=[0,yS+.002,pz];
  const connL=isGb?[-.22,yR,-.62]:isA3?[-.48,.003,-.288]:[-.255,yE,.795];
  const connR=isGb?[.22,yR,-.62]:isA3?[.48,.003,.288]:[.255,yE,.795];
  if(mode==='decode'){
   const tracks=[
    seg([-hx,yM,hzs[0]],d0,'weight',0,.020),seg([-hx,yM,hzs[1]],d0,'kv',0,.020),
    seg([hx,yM,hzs[0]],d0,'weight',0,.020),seg([hx,yM,hzs[1]],d0,'weight',0,.020),
    seg([-hx,yM,hzs[2]],d1,'weight',0,.020),seg([-hx,yM,hzs[3]],d1,'weight',0,.020),
    seg([hx,yM,hzs[2]],d1,'weight',0,.020),seg([hx,yM,hzs[3]],d1,'kv',0,.020),
    seg(d0,[-.068,yS,d0[2]],'act',1,.016),seg(d0,[.068,yS,d0[2]],'act',1,.016),
    seg(d1,[-.068,yS,d1[2]],'act',1,.016),seg(d1,[.068,yS,d1[2]],'act',1,.016),
    ...isA3?[]:[seg(d0,d1,'comm',2,.022,1)],
    seg(d0,[-hx,yM,hzs[1]],'kv',2,.020,1),seg(d1,[hx,yM,hzs[3]],'kv',2,.020,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    isA3?'① 单模组 128 GB，最高 3.2 TB/s。两个逻辑设备分别读取权重与 KV':isGb?'① 从 Blackwell GPU 的 HBM3e 读取权重和历史 KV':'① 从单 GPU 的 180 GB HBM3e 读取权重和历史 KV',
    isA3?'② 两个逻辑设备分别处理分配给自己的分片':'② 两颗晶粒协同执行本步的矩阵与注意力计算',
    isA3?'③ 将本步新增的 KV 写入对应设备的显存区':'③ 两颗晶粒可通过片间互联交换数据，并将新增 KV 写回显存'
   ]};
  }
  if(mode==='l2'){
   if(isA3){
    const tracks=[
     seg(d0,[-.070,yS,d0[2]],'weight',0,.016),seg(d0,[.070,yS,d0[2]],'weight',0,.016),
     seg(d1,[-.070,yS,d1[2]],'weight',0,.016),seg(d1,[.070,yS,d1[2]],'weight',0,.016),
     seg([-.070,yS,d0[2]],d0,'act',1,.018),seg([.070,yS,d0[2]],d0,'act',1,.018),
     seg([-.070,yS,d1[2]],d1,'act',1,.018),seg([.070,yS,d1[2]],d1,'act',1,.018),
     seg([-hx,yM,hzs[0]],d0,'weight',2,.016,1),seg([hx,yM,hzs[3]],d1,'weight',2,.016,1)
    ];
    return {tracks,legend:legendOf(tracks),stages:[
     '① 在两个逻辑设备上分别示意 L2 命中时的读取',
     '② 重复使用同一数据块时，可减少本地显存访问',
     '③ 未命中的数据需再从对应设备的显存读取'
    ]};
   }
   const tracks=[
    seg(d0,[-.070,yS,d0[2]],'weight',0,.016),seg(d0,[.070,yS,d0[2]],'weight',0,.016),
    seg(d1,[-.070,yS,d1[2]],'weight',0,.016),seg(d1,[.070,yS,d1[2]],'weight',0,.016),
    seg(d0,d1,'comm',1,.024,2),
    seg(d1,d0,'act',2,.024,1),seg([-hx,yM,hzs[0]],d0,'weight',2,.016,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 计算单元可复用命中 L2 的权重与中间结果',
    '② 两颗晶粒通过带宽达 10 TB/s 的片间互联交换数据',
    '③ 如果数据未命中片上缓存，仍需读取 HBM3e'
   ]};
  }
  const tracks=[
   seg(d0,isA3?[-.075,yS,d0[2]]:br,'comm',0,.018,2),seg(d1,isA3?[.075,yS,d1[2]]:br,'comm',0,.018,2),
   seg(isGb||isA3?d0:d1,connL,'comm',1,.036,2),seg(isGb?d0:d1,connR,'comm',1,.036,2),
   ...(isGb?[seg(d1,[0,yE,.62],'kv',2,.032,2)]:isA3?[seg(connL,d0,'comm',2,.038,2),seg(connR,d1,'comm',2,.038,2)]:[seg(connR,d1,'comm',2,.038,2)])
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   isA3?'① 两个逻辑设备分别准备需要交换的分片':'① 两颗计算晶粒经封装内的片间互联交换数据',
   isA3?'② 模组通过板间连接器接入前部总线板，每模组支持 7 路灵衢（UB）和 1 路 RoCE':isGb?'② 托盘背部接入 9 个 NVLink 交换托盘组成的 72 GPU 互联域':'② NVLink 5 通过 SXM 载板接入 2 颗 NVSwitch',
   isGb?'③ 同组 GPU 还可经 NVLink-C2C 与 Grace CPU 交换数据':'③ 其他设备传回的结果供本地下一轮计算使用'
  ]};
 }

 if(modelKey==='atlas-800-3000'){
  const d0=[.06,yS,-.48],d1=[.06,yS,.36],br=[-.22,.090,-.06],pcie=PCIE_CONTACT;
  if(mode==='decode'){
   const tracks=[
    seg([-.18,yM,-.57],d0,'weight',0,.018),seg([.30,yM,-.39],d0,'kv',0,.018),
    seg([-.18,yM,.27],d1,'weight',0,.018),seg([.30,yM,.45],d1,'kv',0,.018),
    seg(d0,[.06,yS+.012,-.42],'act',1,.015),seg(d1,[.06,yS+.012,.42],'act',1,.015),
    seg(d0,[.30,yM,-.57],'kv',2,.018,1),seg(d1,[.30,yM,.27],'kv',2,.018,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    `① 从板载 LPDDR4X（整卡 ${memoryLabel}）读取权重与历史 KV`,
    '② 两个可见设备分别执行分配到的推理任务',
    '③ 本例将本步新增的 KV 写回对应的板载内存区'
   ]};
  }
  if(mode==='l2'){
   const tracks=[
    seg([.02,yS,-.52],[.10,yS,-.44],'weight',0,.016),seg([.02,yS,.32],[.10,yS,.40],'weight',0,.016),
    seg([.10,yS,-.44],[.02,yS,-.44],'act',1,.018),seg([.10,yS,.40],[.02,yS,.40],'act',1,.018),
    seg([-.18,yM,-.39],d0,'weight',2,.016,1),seg([-.18,yM,.45],d1,'weight',2,.016,1)
   ];
   return {tracks,legend:legendOf(tracks),stages:[
    '① 两颗推理芯片分别从片上缓存读取热点数据',
    '② 计算单元复用已读入的数据，减少对板载内存的重复访问',
    '③ 缓存未命中时，再从 LPDDR4X 读取'
   ]};
  }
  const tracks=[
   seg(pcie,br,'comm',0,.024,2),
   seg(br,d0,'comm',1,.028,2),seg(br,d1,'comm',1,.028,2),
   seg(d0,br,'comm',2,.024,1),seg(d1,br,'comm',2,.024,1),seg(br,pcie,'comm',2,.024,1)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① 来自主机的数据通过 PCIe 4.0 ×16 进入板卡',
   '② 按目标设备把数据送至芯片 0 或芯片 1，板内走线为示意',
   '③ 处理结果可沿 PCIe 路径返回主机'
  ]};
 }

 const isNvl=modelKey==='h100-nvl-pcie';
 // SXM5 groups its five active stacks into the two illustrated banks.
 // Only the separate NVL board has six individually drawn regions.
 const hbms=isNvl
  ?[-.155,.155].flatMap(x=>[-.11,0,.11].map(dz=>[x,yM,pz+dz]))
  :[[-.165,yM,pz],[.165,yM,pz]];
 const l2=[[0,yS,pz-.06],[0,yS,pz+.06]];
 const gpcs=[[-.068,yS,pz-.08],[.068,yS,pz-.08],[-.068,yS,pz+.08],[.068,yS,pz+.08]];
 if(mode==='decode'){
  const tracks=[
   ...hbms.map((point,i)=>{
    const kv=isNvl?i%3===2:i===1;
    return seg(point,l2[Number(kv||i===4)],kv?'kv':'weight',0,.020);
   }),
   seg(l2[0],gpcs[0],'act',1,.015),seg(l2[0],gpcs[1],'act',1,.015),
   seg(l2[1],gpcs[2],'act',1,.015),seg(l2[1],gpcs[3],'act',1,.015),
   seg(gpcs[2],hbms[isNvl?2:0],'kv',2,.022,1)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   isNvl?'① 单卡 94 GB HBM3，权重和历史 KV 由显存读入片上缓存':'① 80 GB HBM3 的 5 个有效堆栈按两侧合并示意，读入权重和历史 KV',
   '② SM 分块读取数据，使用共享内存和 Tensor Core 进行计算',
   '③ 将当前步的新增 KV 写回显存'
  ]};
 }
 if(mode==='l2'){
  const tracks=[
   seg(l2[0],gpcs[0],'weight',0,.016),seg(l2[0],gpcs[1],'weight',0,.016),
   seg(l2[1],gpcs[2],'weight',0,.016),seg(l2[1],gpcs[3],'weight',0,.016),
   seg(gpcs[0],l2[0],'act',1,.018),seg(gpcs[3],l2[1],'act',1,.018),
   seg(l2[0],l2[1],'kv',2,.018,2),seg(hbms[0],l2[0],'weight',2,.016,1)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① 多个计算单元复用已命中 L2 的权重和 KV 块',
   '② SM 可在共享内存中复用分块，减少重复访存',
   '③ 未命中的块再从 HBM3 读取'
  ]};
 }
 if(isNvl){
  const tracks=[
   seg(PCIE_CONTACT,l2[1],'weight',0,.032,2),
   seg(l2[0],NVL_CONTACTS[0],'comm',1,.034,2),
   seg(l2[0],NVL_CONTACTS[1],'comm',1,.032,2),
   seg(l2[1],NVL_CONTACTS[2],'comm',1,.034,2),
   seg(NVL_CONTACTS[1],l2[0],'comm',2,.036,2)
  ];
  return {tracks,legend:legendOf(tracks),stages:[
   '① 主机通过 PCIe 5.0 ×16 传入模型数据',
   '② 两张相邻卡经 3 只桥通信，每只跨两个槽位，合计双向 600 GB/s',
   '③ 对端的结果经 NVLink 桥回到本卡，显存仍按单卡分别预算'
  ]};
 }
 const tracks=[
  seg(l2[1],[-.255,yE,.795],'comm',1,.038,2),seg(l2[1],[.255,yE,.795],'comm',1,.038,2),
  seg(gpcs[2],l2[1],'act',0,.016),seg(gpcs[3],l2[1],'act',0,.016),
  seg([.255,yE,.795],l2[1],'comm',2,.040,2)
 ];
 return {tracks,legend:legendOf(tracks),stages:[
  '① 计算单元准备要发送的数据分片',
  '② 经 SXM5 接入托盘上的 4 颗 NVSwitch，参与机内集合通信',
  '③ 将归约结果传回本地 GPU，供下一层计算使用'
 ]};
}
