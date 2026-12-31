import {MODELS} from './model-catalog.js';
import {describePdConnector,evaluateStageOomState,resolveLimitingStageStats} from './deploy-cluster.js';
import {DEPLOY_MODEL_SPECS,DEPLOY_OOM_LABELS} from './deploy-protocol.js';
import {getMemoryKindForModel,resolveDeviceCapacityGiB} from './device-anchors.js';
import {DIE_FLOW_CSS,DIE_FLOW_LABELS,WEIGHT_ANATOMY_BUCKETS} from './hardware-specs.js';

export function evaluateDeployPlanHealth(plan){
 const {C,usedGiB:used,physOverflow:physOver,isOom}=evaluateStageOomState(plan);
 const headroom=Math.max(0,C-used);
 const explicitHeadroomRisk=(plan.oomStatus==='headroom_risk'||Boolean(plan.headroomRisk))&&!plan.headroomOverflow&&plan.oomStatus!=='headroom_overflow';
 const hardBudgetOom=['weights_exceed_budget','weights_plus_activation_exceed_budget','non_kv_exceeds_budget','headroom_overflow'].includes(plan.oomStatus);
 const hasAdmissionOrTightWarn=['insufficient_for_single_max_len_seq','tight_budget_oom_risk'].includes(plan.oomStatus);
 const hasHeadroomRisk=!isOom&&explicitHeadroomRisk;
 const oomLabel=hardBudgetOom?DEPLOY_OOM_LABELS[plan.oomStatus]:(plan.headroomOverflow||physOver?DEPLOY_OOM_LABELS.headroom_overflow:'超出 u 预算上限');
 const alerts=[];
 if(plan.q1Blocked)alerts.push({text:'配置阻断：存在硬件/精度/拓扑不兼容项',isOom:true});
 if(isOom)alerts.push({text:`OOM 超支：${oomLabel}`,isOom:true});
 if(hasAdmissionOrTightWarn)alerts.push({text:`容量/准入告警：${DEPLOY_OOM_LABELS[plan.oomStatus]}`,isOom:false});
 if(hasHeadroomRisk)alerts.push({text:`录图告警：${DEPLOY_OOM_LABELS.headroom_risk}`,isOom:false});
 return {used,headroom,physOver,isOom,hasAdmissionOrTightWarn,hasHeadroomRisk,isWarn:!isOom&&(hasAdmissionOrTightWarn||hasHeadroomRisk),oomLabel,alerts};
}

export function formatDeployTopoCompact(plan){
 const parts=[`TP${plan.tp}`];
 if(plan.pp>1)parts.push(`PP${plan.pp}`);
 if(plan.dp>1)parts.push(`DP${plan.dp}`);
 if(plan.pcp>1)parts.push(`PCP${plan.pcp}`);
 if(plan.dcp>1)parts.push(`DCP${plan.dcp}`);
 if(plan.ep)parts.push('EP');
 return parts.join('·');
}

export function buildDeployLegendEl(items){
 const legend=document.createElement('div');
 legend.className='deploy-legend';
 for(const [col,lbl,shape] of items){
  const sw=document.createElement('span');sw.className='deploy-swatch';
  const ic=document.createElement('i');
  if(shape==='u')ic.className='is-u';
  else if(shape==='arc'){ic.className='is-arc';ic.style.background=col;}
  else ic.style.background=col;
  sw.append(ic,document.createTextNode(lbl));
  legend.append(sw);
 }
 return legend;
}

export function buildWeightAnatomyEl(anatomy,stageW){
 if(!anatomy)return null;
 const nonZero=WEIGHT_ANATOMY_BUCKETS.map(([k,lbl,col])=>({k,lbl,col,val:anatomy[k]||0})).filter(x=>x.val>0.0005);
 const sum=nonZero.reduce((acc,x)=>acc+x.val,0);
 if(!nonZero.length||sum<=0)return null;
 const box=document.createElement('div');
 box.className='deploy-anatomy-box';
 box.dataset.testid='deploy-weight-anatomy';
 const hd=document.createElement('div');
 hd.className='deploy-anatomy-head';
 hd.innerHTML=`<b>单卡权重解剖 (GiB)</b><span>合计 ${(stageW??sum).toFixed(2)} GiB</span>`;
 const bar=document.createElement('div');
 bar.className='deploy-anatomy-bar';
 const leg=document.createElement('div');
 leg.className='deploy-anatomy-legend';
 for(const item of nonZero){
  const pct=Math.max(1,(item.val/sum)*100);
  const seg=document.createElement('span');
  seg.className='deploy-anatomy-seg';
  seg.style.width=`${pct.toFixed(2)}%`;
  seg.style.background=item.col;
  seg.title=`${item.lbl}: ${item.val.toFixed(3)} GiB`;
  bar.append(seg);
  const li=document.createElement('span');
  li.className='deploy-anatomy-item';
  li.innerHTML=`<i style="background:${item.col}"></i>${item.lbl} ${item.val.toFixed(2)}G`;
  leg.append(li);
 }
 box.append(hd,bar,leg);
 return box;
}

export function createDeployHud(ctx){
 function buildDeployNodeSwitcher(plan,safeNode){
  if(!plan||plan.nodeCount<=1)return null;
  const nSwitch=document.createElement('span');
  nSwitch.className='deploy-node-switcher';
  nSwitch.dataset.testid='deploy-node-selector';
  if(plan.nodeCount<=4){
   for(let n=0;n<plan.nodeCount;n++){
    const nb=document.createElement('button');
    nb.type='button';
    const isActive=!ctx.isMacroLevel()&&!ctx.isUnassignedBlade()&&safeNode===n;
    nb.className='deploy-node-pill'+(isActive?' is-active':'');
    nb.dataset.testid=`deploy-node-pill-${n}`;
    nb.dataset.node=String(n);
    nb.setAttribute('aria-pressed',String(isActive));
    nb.textContent=`Node #${n}`;
    nb.onclick=()=>ctx.level==='cluster'?ctx.enterDeployClusterNode(n):ctx.selectDeployNode(n);
    nSwitch.append(nb);
   }
  }else{
   const sel=document.createElement('select');
   sel.className='deploy-node-select';
   sel.dataset.testid='deploy-node-select';
   sel.setAttribute('aria-label','选择节点查看对应 Ranks');
   if(ctx.isUnassignedBlade())sel.add(new Option('选择部署节点','',true,true));
   for(let n=0;n<plan.nodeCount;n++){
    const opt=document.createElement('option');
    opt.value=String(n);
    opt.textContent=`Node #${n} (R${n*plan.ranksPerNode}–R${Math.min(plan.totalRanks,(n+1)*plan.ranksPerNode)-1})`;
    if(n===safeNode&&!ctx.isUnassignedBlade())opt.selected=true;
    sel.append(opt);
   }
   sel.onchange=()=>ctx.level==='cluster'?ctx.enterDeployClusterNode(Number(sel.value)):ctx.selectDeployNode(Number(sel.value));
   nSwitch.append(sel);
  }
  return nSwitch;
 }

 function updateDeployBanner(){
  if(ctx.opts.embedded)return;
  const banner=ctx.$('#deploy-banner');
  if(!banner)return;
  const plan=ctx.getActiveDeployPlan();
  if(!ctx.deploySession||!plan){
   banner.hidden=true;
   delete ctx.rootEl.dataset.deploy;
   return;
  }
  ctx.rootEl.dataset.deploy='true';
  banner.hidden=false;
  banner.replaceChildren();
  ctx.overlay.ensureDeployShardStyles();
  const makeSep=()=>{const s=document.createElement('span');s.className='deploy-capsule-sep';s.setAttribute('aria-hidden','true');return s;};
  const makeCrumb=(label,active,testId,onClick)=>{
   const b=document.createElement('button');
   b.type='button';
   b.className='deploy-crumb-btn'+(active?' is-active':'');
   b.dataset.testid=testId;
   b.setAttribute('aria-pressed',String(active));
   b.textContent=label;
   b.onclick=onClick;
   return b;
  };
  const makeBadge=(label,testId)=>{
   const s=document.createElement('span');
   s.className='deploy-capsule-badge';
   if(testId)s.dataset.testid=testId;
   s.textContent=label;
   return s;
  };
  const makeStatus=(label,isOom)=>{
   const s=document.createElement('span');
   s.className='deploy-capsule-status '+(isOom?'is-oom':'is-warn');
   s.textContent=label;
   return s;
  };

  const skuLabel=pool=>pool.cardId==='950pr-128g'?'950PR · 芯片示意':MODELS[pool.targetModel]?.short||pool.cardId;
  const left=document.createElement('nav');
  left.className='deploy-capsule-group';
  left.dataset.testid='deploy-breadcrumbs';
  left.setAttribute('aria-label','3D 集群与双池导航');
  const mid=document.createElement('div');
  mid.className='deploy-capsule-group is-summary';
  const right=document.createElement('div');
  right.className='deploy-capsule-group is-actions';

  if(ctx.level==='pd-overview'&&ctx.deploySession.mode==='pd'){
   const pPool=ctx.deploySession.prefill,dPool=ctx.deploySession.decode;
   const pShort=skuLabel(pPool);
   const dShort=skuLabel(dPool);
   const connShort={MooncakeConnectorV1:'Mooncake V1',MooncakeLayerwiseConnector:'Mooncake LW',NixlConnector:'NIXL'}[ctx.deploySession.connector]||'Mooncake V1';
   const pHealth=evaluateDeployPlanHealth(pPool),dHealth=evaluateDeployPlanHealth(dPool);
   left.append(makeBadge('PD 双池全景','crumb-pd-overview'));
   const sum=document.createElement('span');
   sum.className='deploy-capsule-summary';
   const pTopo=formatDeployTopoCompact(pPool);
   const dTopo=formatDeployTopoCompact(dPool);
   sum.textContent=`${ctx.deploySession.modelName} · ${pPool.instanceCount}P(${pShort} ${pTopo}) ⇄ ${dPool.instanceCount}D(${dShort} ${dTopo}) · ${connShort}`;
   mid.append(sum);
   if(ctx.deploySession.pdCrossBlocked)mid.append(makeStatus('跨池阻断',true));
   else if(pHealth.isOom||dHealth.isOom||pPool.q1Blocked||dPool.q1Blocked)mid.append(makeStatus('OOM/阻断',true));
   else if(pHealth.isWarn||dHealth.isWarn)mid.append(makeStatus('告警',false));
   right.append(
    makeCrumb('P 池单机',false,'crumb-pd-prefill',()=>ctx.enterDeployPoolSingleNode('prefill',0)),
    makeCrumb('D 池单机',false,'crumb-pd-decode',()=>ctx.enterDeployPoolSingleNode('decode',0))
   );
   banner.append(left,makeSep(),mid,makeSep(),right);
   return;
  }

  if(ctx.level!=='cluster'&&ctx.currentModel!==plan.targetModel){
   left.append(makeBadge('硬件对比'));
   const sum=document.createElement('span');
   sum.className='deploy-capsule-summary';
   sum.textContent=`${plan.modelName} · 当前浏览 ${MODELS[ctx.currentModel].short}（已隐藏显存柱）`;
   mid.append(sum);
   const btn=document.createElement('button');
   btn.type='button';btn.className='deploy-action-btn';btn.dataset.testid='deploy-restore-model';
   btn.textContent=`切回 ${skuLabel(plan)}`;
   btn.onclick=async()=>{
    if(ctx.level!==2)ctx.level=2;
    await ctx.loadModel(plan.targetModel);
   };
   right.append(btn);
   banner.append(left,makeSep(),mid,makeSep(),right);
   return;
  }

  const safeNode=Math.max(0,Math.min(plan.nodeCount-1,ctx.selectedDeployNode));
  if(safeNode!==ctx.selectedDeployNode)ctx.selectedDeployNode=safeNode;
  const nStart=safeNode*plan.ranksPerNode;
  const nEnd=Math.min(plan.totalRanks,nStart+plan.ranksPerNode);
  const health=evaluateDeployPlanHealth(plan);
  const topoCompact=formatDeployTopoCompact(plan);

  if(ctx.level==='cluster'){
   left.append(makeBadge(`集群全景 (${plan.nodeCount}机)`,'crumb-cluster-overview'));
   const sum=document.createElement('span');
   sum.className='deploy-capsule-summary';
   sum.textContent=`${plan.modelName} · ${topoCompact} · ${plan.totalRanks}R (${skuLabel(plan)})`;
   mid.append(sum);
  }else{
   if(ctx.deploySession.mode==='pd'){
    left.append(
     makeCrumb('← PD 全景',false,'crumb-pd-overview',()=>ctx.enterMacroOverview()),
     makeCrumb('P 池',ctx.activeDeployPoolRole==='prefill','crumb-pd-prefill',()=>ctx.enterDeployPoolSingleNode('prefill',0)),
     makeCrumb('D 池',ctx.activeDeployPoolRole==='decode','crumb-pd-decode',()=>ctx.enterDeployPoolSingleNode('decode',0))
    );
   }else if(plan.nodeCount>1){
    left.append(makeCrumb('← 集群全景',false,'crumb-cluster-overview',()=>ctx.enterMacroOverview()));
   }else{
    left.append(makeBadge('单机透视'));
   }
   const sum=document.createElement('span');
   sum.className='deploy-capsule-summary';
   const rankRange=ctx.isUnassignedBlade()?'当前未选中部署刀片':plan.nodeCount>1?`R${nStart}–R${nEnd-1}/${plan.totalRanks}R`:`${plan.totalRanks}/${plan.ranksPerNode}R · ${skuLabel(plan)}`;
   sum.textContent=`${plan.modelName} · ${topoCompact} · ${rankRange}`;
   mid.append(sum);
  }

  if(plan.cardId==='950pr-128g')left.prepend(makeBadge('950PR · 128 GB · 刀片示意','deploy-pr-analytical'));
  if(plan.q1Blocked)mid.append(makeStatus('配置阻断',true));
  else if(health.isOom)mid.append(makeStatus('OOM',true));
  else if(health.isWarn)mid.append(makeStatus('告警',false));

  const nodeSwitch=buildDeployNodeSwitcher(plan,safeNode);
  if(nodeSwitch)right.append(nodeSwitch);
  if(ctx.isUnassignedBlade()){
   right.append(makeCrumb('返回部署节点',false,'deploy-restore-node',()=>ctx.enterDeployClusterNode(safeNode)));
  }else if(ctx.level!==2&&ctx.level!=='cluster'){
   const lBtn=document.createElement('button');
   lBtn.type='button';lBtn.className='deploy-action-btn';
   lBtn.textContent='展开显存柱 →';
   lBtn.onclick=()=>ctx.setLevel(2);
   right.append(lBtn);
  }

  if(right.childElementCount>0){
   banner.append(left,makeSep(),mid,makeSep(),right);
  }else{
   banner.append(left,makeSep(),mid);
  }
 }

 function updateDeployPanelSummary(){
  if(ctx.opts.embedded)return;
  const panelEl=ctx.$('.panel');
  if(!panelEl)return;
  let box=ctx.$('#deploy-panel-summary');
  const plan=ctx.getActiveDeployPlan();
  if(!ctx.deploySession||!plan){
   if(box){box.hidden=true;box.replaceChildren();}
   return;
  }
  ctx.overlay.ensureDeployShardStyles();
  if(!box){
   box=document.createElement('section');
   box.id='deploy-panel-summary';
   box.dataset.testid='deploy-panel-summary';
   box.setAttribute('aria-label','部署方案显存与图例总账');
   const shardCard=ctx.$('#deploy-shard-card');
   if(shardCard&&shardCard.parentElement===panelEl)shardCard.after(box);
   else panelEl.prepend(box);
  }
  box.hidden=false;
  box.replaceChildren();
  const makeStat=(label,value,full=false)=>{
   const d=document.createElement('div');
   d.className='deploy-panel-stat'+(full?' is-full':'');
   const sm=document.createElement('small');sm.textContent=label;
   const st=document.createElement('strong');st.textContent=value;
   d.append(sm,st);
   return d;
  };
  const appendAlerts=alerts=>{
   if(!alerts.length)return;
   const wrap=document.createElement('div');
   wrap.className='deploy-panel-alerts';
   for(const a of alerts){
    const item=document.createElement('div');
    item.className='deploy-panel-alert'+(a.isOom?' is-oom':'');
    item.textContent=a.text;
    wrap.append(item);
   }
   box.append(wrap);
  };

  if(ctx.level==='pd-overview'&&ctx.deploySession.mode==='pd'){
   const pPool=ctx.deploySession.prefill,dPool=ctx.deploySession.decode;
   const spec=ctx.resolveCustomSpecOverride(DEPLOY_MODEL_SPECS[ctx.deploySession.modelKey]||DEPLOY_MODEL_SPECS['qwen3-8b']);
   const conn=describePdConnector(ctx.deploySession.connector,ctx.deploySession.pdCrossBlocked,pPool,dPool,spec,ctx.deploySession.kvHeadMergeRatio);
   const pHealth=evaluateDeployPlanHealth(pPool),dHealth=evaluateDeployPlanHealth(dPool);
   const head=document.createElement('div');head.className='deploy-panel-head';
   const ttl=document.createElement('b');ttl.textContent='PD 异构双池显存总账';
   const badge=document.createElement('span');
   const blockedOrOom=ctx.deploySession.pdCrossBlocked||pHealth.isOom||dHealth.isOom||pPool.q1Blocked||dPool.q1Blocked;
   const anyWarn=!blockedOrOom&&(pHealth.isWarn||dHealth.isWarn);
   badge.className='deploy-panel-badge'+(blockedOrOom?' is-oom':(anyWarn?' is-warn':''));
   badge.textContent=ctx.deploySession.pdCrossBlocked?'跨池阻断':(blockedOrOom?'OOM/阻断':(anyWarn?'容量告警':'可启动'));
   head.append(ttl,badge);
   box.append(head);

   const pdAlerts=[];
   if(ctx.deploySession.pdCrossBlocked)pdAlerts.push({text:`跨池阻断：${conn.blockReason}`,isOom:true});
   for(const a of pHealth.alerts)pdAlerts.push({text:`[P 池] ${a.text}`,isOom:a.isOom});
   for(const a of dHealth.alerts)pdAlerts.push({text:`[D 池] ${a.text}`,isOom:a.isOom});
   appendAlerts(pdAlerts);

   const grid=document.createElement('div');grid.className='deploy-panel-grid';
   const pMem=getMemoryKindForModel(pPool.targetModel);
   const dMem=getMemoryKindForModel(dPool.targetModel);
   const pCap=resolveDeviceCapacityGiB(pPool);
   const dCap=resolveDeviceCapacityGiB(dPool);
   const pLim=resolveLimitingStageStats(pPool);
   const dLim=resolveLimitingStageStats(dPool);
   const pPpTag=pLim.hasMultiplePp?` · PP${pLim.limitingStageIdx} 瓶颈`:'';
   const dPpTag=dLim.hasMultiplePp?` · PP${dLim.limitingStageIdx} 瓶颈`:'';
   grid.append(
    makeStat(`P 池单 Rank ${pMem} (${pCap}G, u=${pPool.u.toFixed(2)}${pPpTag})`,`权重 ${pLim.wGiB.toFixed(1)}G · KV ${pLim.kvGiB.toFixed(1)}G · 运行 ${pLim.rtGiB.toFixed(1)}G`,true),
    makeStat(`D 池单 Rank ${dMem} (${dCap}G, u=${dPool.u.toFixed(2)}${dPpTag})`,`权重 ${dLim.wGiB.toFixed(1)}G · KV ${dLim.kvGiB.toFixed(1)}G · 运行 ${dLim.rtGiB.toFixed(1)}G`,true),
    makeStat('KV 通道映射',conn.tpMap,true),
    makeStat('传输方向',conn.isPush?'P 逐层推送 → D 预分配':'D 主动 RDMA 拉取',!(Number.isFinite(ctx.deploySession.singleReqTransferMiB)&&ctx.deploySession.singleReqTransferMiB>0))
   );
   if(Number.isFinite(ctx.deploySession.singleReqTransferMiB)&&ctx.deploySession.singleReqTransferMiB>0){
    grid.append(makeStat('单请求 KV 传输',`${ctx.deploySession.singleReqTransferMiB.toFixed(1)} MiB/req`));
   }
   box.append(grid);
   box.append(buildDeployLegendEl([
    ['var(--ch-weight,#D48814)','权重','box'],
    ['var(--ch-runtime,#596270)','运行态/图/HCCL','box'],
    ['var(--ch-kv,#3658D8)','KV Cache','box'],
    [ctx.deploySession.pdCrossBlocked?'var(--ch-fault,#C92A2A)':'var(--ch-comm,#8036A7)',ctx.deploySession.pdCrossBlocked?'RDMA 阻断通道':'RDMA KV 走廊（点击左右池钻入）','arc']
   ]));
   return;
  }

  if(ctx.level!=='cluster'&&ctx.currentModel!==plan.targetModel){
   const targetInfo=MODELS[plan.targetModel];
   const head=document.createElement('div');head.className='deploy-panel-head';
   const ttl=document.createElement('b');ttl.textContent='部署显存透视已暂停';
   const badge=document.createElement('span');badge.className='deploy-panel-badge is-warn';badge.textContent='硬件对比中';
   head.append(ttl,badge);
   box.append(head);
   appendAlerts([{text:`当前浏览 ${MODELS[ctx.currentModel].name}；原部署方案针对 ${targetInfo.name}，点顶部胶囊可一键切回。`,isOom:false}]);
   return;
  }

  if(ctx.isUnassignedBlade()){
   box.append(makeStat('当前未选中部署刀片','请选择已部署的 NPU 刀片查看 Rank 分布。',true));
   return;
  }
  const safeNode=Math.max(0,Math.min(plan.nodeCount-1,ctx.selectedDeployNode));
  const nStart=safeNode*plan.ranksPerNode;
  const nEnd=Math.min(plan.totalRanks,nStart+plan.ranksPerNode);
  const health=evaluateDeployPlanHealth(plan);

  const head=document.createElement('div');head.className='deploy-panel-head';
  const ttl=document.createElement('b');
  ttl.textContent=ctx.level==='cluster'
   ?'多机集群显存总账'
   :(ctx.deploySession.mode==='pd'?(ctx.activeDeployPoolRole==='decode'?'Decode 池单机显存总账':'Prefill 池单机显存总账'):'单卡显存与并行总账');
  const badge=document.createElement('span');
  badge.className='deploy-panel-badge'+(health.isOom||plan.q1Blocked?' is-oom':(health.isWarn?' is-warn':''));
  badge.textContent=plan.q1Blocked?'配置阻断':(health.isOom?'OOM 超支':(health.isWarn?'容量告警':'装得下'));
  head.append(ttl,badge);
  box.append(head);
  appendAlerts(health.alerts);

  const grid=document.createElement('div');grid.className='deploy-panel-grid';
  const memKind=getMemoryKindForModel(plan.targetModel);
  const resolvedCap=resolveDeviceCapacityGiB(plan);
  const dualTxt=plan.diesPerSlot>1?` · 单槽双${plan.dieWord}`:'';
  const mapText=plan.totalRanks>plan.ranksPerNode
   ?(ctx.level==='cluster'?`${plan.nodeCount} 个节点 · 共 ${plan.totalRanks} Ranks`:`Node #${safeNode} · R${nStart}–R${nEnd-1} / ${plan.totalRanks}R`)
   :`${plan.totalRanks}/${plan.ranksPerNode}R · 激活 ${plan.activePhysicalSlots}/${plan.physicalSlots} 槽${dualTxt}`;
  grid.append(
   makeStat(plan.targetModel==='ascend-950dt'?'单 Rank 显存预算':plan.totalDeviceGiB!==undefined?`单 Rank 可见 ${memKind}`:`单 Rank ${memKind}`,`${resolvedCap} GiB (u=${plan.u.toFixed(2)})`),
   makeStat('常驻权重',`${plan.weightGiB.toFixed(2)} GiB`),
   makeStat('可用 KV Cache',`${plan.kvGiB.toFixed(2)} GiB`),
   makeStat('运行态/图/HCCL',`${plan.runtimeGiB.toFixed(2)} GiB${plan.postKvGiB===undefined?'':`（含录图和裕度 ${plan.postKvGiB.toFixed(2)} GiB）`}`),
   makeStat('物理余量',`${health.headroom.toFixed(2)} GiB`),
   makeStat('卡槽与 Rank 映射',mapText)
  );
  box.append(grid);

  if(ctx.level!=='cluster'){
   const ranksWrap=document.createElement('div');
   ranksWrap.className='deploy-panel-ranks';
   ranksWrap.dataset.testid='deploy-rank-selector';
   const rLabel=document.createElement('div');
   rLabel.className='deploy-rank-bar-label';
   const hintTxt=ctx.selectedDeployRank===null?'点选 Rank 查看切分卡':`已展开 Rank ${ctx.selectedDeployRank}`;
   rLabel.innerHTML=`<span>单卡切分透视 (Node #${safeNode})</span><span>${hintTxt}</span>`;
   const rBar=document.createElement('div');
   rBar.className='deploy-rank-bar';
   const useShortPill=(nEnd-nStart)>8||plan.nodeCount>1;
   for(let r=nStart;r<nEnd;r++){
    const rb=document.createElement('button');
    rb.type='button';
    rb.className='deploy-rank-pill'+(ctx.selectedDeployRank===r?' is-active':'');
    rb.dataset.testid=`deploy-rank-pill-${r}`;
    rb.dataset.rank=String(r);
    rb.setAttribute('aria-label',`Rank ${r}`);
    rb.setAttribute('aria-pressed',String(ctx.selectedDeployRank===r));
    rb.textContent=useShortPill?`R${r}`:`Rank ${r}`;
    rb.onclick=()=>ctx.selectDeployRank(ctx.selectedDeployRank===r?null:r);
    rBar.append(rb);
   }
   ranksWrap.append(rLabel,rBar);
   box.append(ranksWrap);
  }

  const items=[['var(--ch-weight,#D48814)','权重','box'],['var(--ch-runtime,#596270)','运行态/录图/HCCL','box'],['var(--ch-kv,#3658D8)','KV Cache','box'],['','1−u 预留虚框','u']];
  if(ctx.level==='cluster'){
   const cSpec=ctx.resolveCustomSpecOverride(DEPLOY_MODEL_SPECS[plan.modelKey]||DEPLOY_MODEL_SPECS['qwen3-8b']);
   const isMoeFlatDp=Boolean(cSpec.moe&&plan.dp>1&&!plan.ep);
   if(plan.tp>1&&plan.tp>plan.ranksPerNode)items.push(['var(--ch-tp,#3658D8)','跨机 TP 通信','arc']);
   if(plan.pcp>1&&plan.tp*plan.pcp>plan.ranksPerNode)items.push(['var(--ch-cp,#0D7A8C)','跨机 PCP 上下文','arc']);
   if(plan.pp>1)items.push(['var(--ch-pp,#C07A10)','跨机 PP 流水线','arc']);
   if(plan.ep||isMoeFlatDp)items.push(['var(--ch-ep,#8F3AB8)',isMoeFlatDp?'跨机 MoE DP 通信':'跨机 EP All-to-All','arc']);
   if(plan.dp>1&&!plan.ep&&!isMoeFlatDp)items.push(['var(--ch-dp,#0B877D)','跨机 DP 组','arc']);
  }else{
   if(plan.tp>1)items.push(['var(--ch-tp,#3658D8)','TP 组内通信','arc']);
   if(plan.pcp>1)items.push(['var(--ch-cp,#0D7A8C)','PCP 上下文组通信','arc']);
   if(plan.pp>1)items.push(['var(--ch-pp,#C07A10)','PP 流水段通信','arc']);
   if(plan.dp>1&&plan.ep)items.push(['var(--ch-ep,#8F3AB8)','EP 专家路由通信','arc']);
   if(plan.dp>1&&!plan.ep)items.push(['var(--ch-dp,#0B877D)','DP 副本分组','arc']);
   if(plan.pp>1)items.push(['var(--ch-weight,#C07A10)',plan.ppStageBars?.length?'按各 PP 段显存估算':'PP>1 柱高=瓶颈段峰值','box']);
  }
  if(health.isOom)items.push(['var(--ch-fault,#C92A2A)',health.physOver?'超出物理显存 OOM':'越过 u 预算上限警示','box']);
  box.append(buildDeployLegendEl(items));
 }

 function updateDeployShardCard(){
  if(ctx.opts.embedded)return;
  const panelEl=ctx.$('.panel');
  if(!panelEl)return;
  let card=ctx.$('#deploy-shard-card');
  const plan=ctx.getActiveDeployPlan();
  if(!ctx.isDeployOverlayActive()||ctx.selectedDeployRank===null){
   if(card){card.hidden=true;card.replaceChildren();}
   return;
  }
  ctx.overlay.ensureDeployShardStyles();
  if(!card){
   card=document.createElement('section');
   card.id='deploy-shard-card';
   card.dataset.testid='deploy-rank-shard-card';
   card.setAttribute('aria-label','单卡权重与缓存切分卡');
   panelEl.prepend(card);
  }
  const info=ctx.computeDeployRankShard(plan,ctx.selectedDeployRank,ctx.selectedDeployNode);
  card.hidden=false;
  card.replaceChildren();
  const head=document.createElement('div');head.className='deploy-shard-head';
  const title=document.createElement('b');title.textContent=`单卡权重与缓存切分卡 · Rank ${info.rank}`;
  const closeBtn=document.createElement('button');
  closeBtn.type='button';closeBtn.className='deploy-shard-close';closeBtn.dataset.testid='deploy-shard-close';
  closeBtn.textContent='收起 ×';
  closeBtn.onclick=()=>ctx.selectDeployRank(null);
  head.append(title,closeBtn);

  const badges=document.createElement('div');badges.className='deploy-shard-badges';
  const bGroup=document.createElement('span');bGroup.className='deploy-shard-badge';bGroup.textContent=info.groupBadge;
  const bSlot=document.createElement('span');bSlot.className='deploy-shard-badge is-slot';bSlot.textContent=info.slotLabel;
  badges.append(bGroup,bSlot);
  if(info.kvWarnBadge){
   const bKv=document.createElement('span');bKv.className='deploy-shard-badge is-warn';bKv.textContent=info.kvWarnBadge;
   badges.append(bKv);
  }
  if(info.multiNodeNote){
   const bNode=document.createElement('span');bNode.className='deploy-shard-badge is-warn';bNode.textContent=info.multiNodeNote;
   badges.append(bNode);
  }

  const anatomyEl=buildWeightAnatomyEl(info.anatomy,info.stageBar?info.stageBar.wGiB:plan.weightGiB);

  const rows=document.createElement('div');rows.className='deploy-shard-rows';
  const addRow=(cls,lbl,val)=>{
   const row=document.createElement('div');row.className='deploy-shard-row'+(cls?' '+cls:'');
   const sm=document.createElement('small');sm.textContent=lbl;
   const sp=document.createElement('span');sp.textContent=val;
   row.append(sm,sp);rows.append(row);
  };
  addRow('','PP 流水层区间',info.ppText);
  addRow('is-kv','TP 矩阵切分与 KV 头归属',`${info.tpText}；${info.kvText}`);
  addRow('is-moe','MoE 专家 / FFN 驻留',info.moeText);
  addRow('is-comm','组内与跨段通信角色',info.commText);

  const foot=document.createElement('div');foot.className='deploy-shard-foot';
  if(info.ppBudgetNote){
   const ppNote=document.createElement('small');ppNote.textContent=info.ppBudgetNote;
   foot.append(ppNote);
  }
  const note=document.createElement('small');note.textContent=info.boundaryNote;
  foot.append(note);
  if(info.isLocal){
   const tdBtn=document.createElement('button');
   tdBtn.type='button';tdBtn.className='deploy-shard-teardown';
   tdBtn.textContent='独立拆解此物理模组 →';
   tdBtn.onclick=()=>{
    const col=ctx.deployColEntries.find(c=>c.active&&c.rank===info.rank);
    if(col?.part){ctx.selection=col.part;ctx.setLevel(3);}
   };
   foot.append(tdBtn);
  }
  if(anatomyEl)card.append(head,badges,anatomyEl,rows,foot);
  else card.append(head,badges,rows,foot);
  panelEl.scrollTop=0;
 }

 function renderDieFlowUI(){
  const bar=ctx.$('#dieflowbar');
  if(!bar)return;
  const show=ctx.level===4;
  bar.hidden=!show;
  if(!show)return;
  const is950=ctx.componentKey==='ascend-950dt'||ctx.componentKey==='ascend-950pr';
  const modeDefs=[
   ['off','静态结构'],
   ['decode','Decode 读权重'],
   ['l2',is950?'L2 复用 + CV 直通':'L2 缓存复用'],
   ['interconnect','跨晶粒 / 互联']
  ];
  const host=ctx.$('#dieflowmodes');
  host.replaceChildren();
  for(const [id,lbl] of modeDefs){
   const b=document.createElement('button');
   b.type='button';
   b.textContent=lbl;
   b.dataset.flowMode=id;
   const on=ctx.dieFlowMode===id;
   b.classList.toggle('active',on);
   b.setAttribute('aria-pressed',String(on));
   b.onclick=()=>ctx.setDieFlowMode(id);
   host.append(b);
  }
  const active=ctx.dieFlowMode!=='off';
  ctx.$('#dieflowctrl').hidden=!active;
  ctx.$('#dieflowmeta').hidden=!active;
  const playBtn=ctx.$('#dieflowplay');
  if(playBtn)playBtn.textContent=ctx.dieFlowPlaying?'暂停':'播放';
  const legHost=ctx.$('#dieflowlegend');
  if(legHost){
   legHost.replaceChildren();
   if(active&&ctx.dieFlowSpec){
    for(const k of ctx.dieFlowSpec.legend){
     const sp=document.createElement('span');
     sp.className='die-flow-dot';
     sp.innerHTML=`<i style="background:${DIE_FLOW_CSS[k]}"></i>${DIE_FLOW_LABELS[k]}`;
     legHost.append(sp);
    }
   }
  }
  if(active)ctx.builders.updateDieFlowFrame(ctx.dieFlowPhase);
 }

 function dispose(){
  ctx.$('#deploy-shard-card')?.remove();
  ctx.$('#deploy-panel-summary')?.remove();
 }

 return {
  buildDeployNodeSwitcher,
  updateDeployBanner,
  updateDeployPanelSummary,
  updateDeployShardCard,
  renderDieFlowUI,
  dispose
 };
}
