import { describeModel } from "./model-catalog.js";
import { drawDiagram } from "./diagram-kit.js";

const two = n => String(n+1).padStart(2,"0");
export const moduleId = o => o?.userData.module ?? o?.userData.acu;
const chipName = o => o.userData.acu ? "ACU"+o.userData.acu : "NPU"+moduleId(o);

// Inherit only the processor description and its actual package anchors.
// In particular, never propagate the reference host's 4U / 10U inventory.
export function describePodComputer(drill, inventory, plan) {
  const {spec,device} = drill;
  const dt = spec.key==="atlas-950";
  if (drill.selected.type==="fabric") return describeFabric(spec);
  const pr = spec.componentModel==="ascend-950pr";
  const sku = pr ? "950PR" : "950DT";
  const [a,b,io] = device.slots;
  const logic = dt ? "逻辑节点 "+(drill.index+1)+" 由 "+a.at+" OU 的 CPU 刀片与 "+b.at+" OU 的 NPU 刀片配对，共享 "+io.at+" OU 的 IO 转换刀片。" : "";
  if(drill.blade==="cpu")return {
    vendor:"ascend", chip:"CPU", moduleNav:"鲲鹏 950", short:"Atlas 950",
    name:"Atlas 950 · CPU 计算刀片", badge:"1 OU · 鲲鹏 950",
    serverDesc:logic+"当前抽出 CPU 刀片。",
    insideDesc:"一套液冷散热器覆盖两颗鲲鹏 950、内存和电源板。每颗处理器有 12 条内存通道。前部有四个硬盘位和两组 Riser。",
    serverFacts:[["CPU 刀片",a.at+" OU · 1 OU 高"],["鲲鹏 950","2 颗"],["内存槽","2 × 12 = 24"],["辅助散热","6 个 4056 风扇"]],
    boundary:"950 超节点白皮书第 7 章，表 7-8、7-11、7-12。按 24 根内存与 4 块 NVMe 展示。处理器封装外观、安装顺序和管线为示意。",
    whitepaper:spec.bladeUrl, wiki:[],
  };
  const chip = describeModel(spec.componentModel,inventory,plan);
  // The 1,024-device product page specifies 96 GB. The processor
  // architecture paper also permits 144 GB on a different configuration.
  const dieCallouts = chip.dieCallouts.map((item,index) => {
    if (dt && !pr && index===2) return {...item,sub:"96 GB · 最高 4 TB/s"};
    if (!dt && index===3) return {...item,sub:"两侧板间连接器经托架接入后置总线板"};
    return item;
  });
  return {
    vendor:"ascend", chip:"NPU", moduleNav:"NPU 模组",
    short:dt?"Atlas 950":"Atlas 900 A3",
    name:dt?"Atlas 950 · NPU 计算刀片":"Atlas 900 A3 · 计算节点",
    badge:dt?"1 OU · "+sku:"8U · 液冷",
    sku, u:inventory.rackUnits,
    serverDesc:dt
      ? logic+"当前抽出 NPU 刀片。"
      : "前面板有三排风扇、十个硬盘位和两组 Riser。转到背面，可见四列总线板、六对供回水口和四个电源接口。",
    insideDesc:dt
      ? "刀片上有四组双模组，每组共用一块液冷板。前部的管理板由两只风扇辅助散热。" +
        (pr ? "以 950PR 芯片参数演示，沿用 Atlas 950 的刀片和机柜示意。" : "组内排位为示意，点选一组可看冷板。")
      : "自上而下依次是 A2、A1 两个 NPU 抽屉和 K 抽屉。每个 NPU 抽屉有四个模组，安装在两块冷板的上下两侧。",
    serverFacts:dt ? [
      ["NPU 刀片",b.at+" OU · 1 OU 高"],["昇腾 "+sku,"4 组 × 2 颗"],
      ["到 Phoenix","780 mm"],["到供电接头","965 mm"],
    ] : [
      ["单节点","8 个 NPU 模组"],["鲲鹏 920","4 颗"],
      ["后置光口","56 灵衢 + 8 参数面"],["风扇","前置 15 + 内置 8"],
    ],
    boundary:dt
      ? (pr ? "950PR 仅用于芯片级示意，8 个高速内存模块，128 GB / 119.21 GiB。机柜和刀片沿用 Atlas 950，不代表已发布的 PR 整机配置。"
        : "950 白皮书第 8 章给出 1 OU 刀片、4 组双模组液冷和接口规格。组内编号的空间顺序、管线、接口间距及拆解行程为示意。"+
          (plan ? "官网液冷配置为每颗 96 GB。Rank 柱按传入方案的显存预算计算。" : ""))
      : "900 A3 白皮书第 07 版图 6-2、6-39、6-40 和表 6-12。按本版配置展示 32 根内存。管路、紧固件、拆解行程与封装分区为示意。",
    memory:dt?chip.memory:undefined,
    dieTitle:dt?"昇腾 "+sku+" · UMA 封装":"昇腾 910 · 双设备模组",
    dieShort:chip.dieShort,
    dieDesc:dt?chip.dieDesc:"每个模组向系统提供两个逻辑设备。图中分开标记两个计算区与显存区，逻辑编号不能用来推算实际晶粒的形状和尺寸。",
    dieCallouts, whitepaper:spec.source, wiki:chip.wiki,
  };
}

function describeFabric(spec) {
  const liquid = spec.key==="atlas-950";
  return {
    vendor:"ascend", chip:"交换芯片", moduleNav:"部件特写",
    short:liquid?"LingQu 550L Box":"LingQu 630 V1",
    name:liquid?"LingQu 550L Box · 灵衢互联设备":"LingQu 630 V1 · 灵衢总线设备",
    badge:liquid?"5OU · 风液混合":"2U · 风冷",
    serverDesc:liquid
      ?"前面板左侧是独立主控，中间两排共 6 个风扇，右侧是电源键。转到背面，128 个光口位于液冷快接与直流供电接口之间。"
      :"正面有 3 排共 48 个 QSFP-DD 光口。转到背面，4 个风扇排成一列，管理板和上下叠放的双电源分列两侧。",
    insideDesc:liquid
      ?"每个 800G 光口各从两颗互联芯片引出一路 400G。冷却液依次流过光模块、主芯片和电源砖的冷板。风从前面板吹向光口。"
      :"两颗交换芯片各向全部 48 个端口提供一路 200G。管理 CPU 负责控制与监测。交换芯片上方的散热器与风扇组成风冷通道。",
    serverFacts:liquid ? [
      ["高 × 宽 × 深","238 × 530 × 1,085 mm"],["OSFP-RHS","16 × 8 = 128 口"],
      ["互联芯片","2 × 51.2 Tbit/s"],["风扇备份","5 + 1"],
    ] : [
      ["高 × 宽 × 深","88.1 × 442 × 600 mm"],["QSFP-DD","48 × 400G"],
      ["每口双芯","2 × 200G"],["风扇 / 电源","3 + 1 / 1 + 1"],
    ],
    boundary:(liquid
      ?"950 白皮书第 01 版图 11-3、11-9、11-14，表 11-10、11-11。柜级电源框经母排供电。"
      :"900 A3 白皮书第 07 版图 7-6、7-7，表 7-11。800I A3 用户指南图 1-6、1-8。")+
      "封装丝印与基板细节、板上坐标、散热组件外形、走线与拆解行程为教学示意。"+
      (liquid ? "" : "风冷底座的具体材质未经原厂材料表核实。"),
    whitepaper:spec.source, wiki:[],
  };
}

export function showReferences($,spec,level,packageUrl,fabric=false) {
  const alt=$("#source-alt");
  alt.hidden=!spec;
  if (!spec) return;
  const dt = spec.key==="atlas-950";
  if (level>0) {
    const main=$("#source");
    if (fabric) {
      main.href=spec.source;
      main.textContent=spec.sourceLabel+" ↗";
    } else if (dt && level>=3) {
      main.href=packageUrl;
      main.textContent="昇腾 950 NPU 架构白皮书 ↗";
    } else if(dt) {
      main.href=spec.bladeUrl;
      main.textContent="昇腾官网 · 950 计算刀片与冷板 ↗";
    } else {
      main.href=spec.source;
      main.textContent="900 A3 白皮书 · 第 6 章计算节点 ↗";
    }
  }
  alt.href=dt ? spec.paperCopy : spec.productUrl;
  alt.textContent=dt?"950 超节点白皮书 · 公开副本 ↗":"华为官网 · "+(spec.key==="atlas-800i-a3"?"800I":"900")+" A3 整机规格 ↗";
}

export function renderCabinetControls($,pod) {
  const compute = pod.selected.type==="compute";
  const count = !pod.spec?16:compute?pod.spec.wings*2:pod.spec.middle;
  const racks=$("#rack-index");
  racks.replaceChildren(...Array.from({length:count},(_,i)=>new Option(two(i),String(i+1))));
  racks.value=String(pod.selected.index+1);
  const picker=$("#rack-device");
  picker.replaceChildren();
  if(pod.spec)picker.add(new Option("全部设备","-1"));
  for(const [i,device] of pod.devices.entries())picker.add(new Option(device.label,String(i)));
  picker.value=String(pod.devices.indexOf(pod.device));
  $("#rack-drill").hidden=false;
  $("#rack-blade").hidden=!compute||pod.key!=="atlas-950";
  updateExtraction($,pod);
}

export function updateExtraction($,pod) {
  if(!pod.selected)return;
  if(pod.selected.type==="fabric"){
    $("#rack-drill").textContent=$("#next").textContent="抽出设备 →";
    $("#previous").textContent="返回整排";
    if(!pod.device)$("#stepnote").textContent="点击交换设备直接抽出，或按柜位选择。";
    return;
  }
  const i=Math.max(0,pod.devices.indexOf(pod.device));
  const dt=pod.key==="atlas-950";
  const cpu=pod.blade==="cpu";
  if(dt)$("#rack-blade").value=pod.blade;
  $("#rack-drill").textContent= !pod.spec?"抽出服务器 →":dt?"抽出 →":"抽出节点 →";
  if (pod.spec) {
    $("#next").textContent=dt?"抽出 "+pod.devices[i].slots[cpu?0:1].at+" OU "+(cpu?"CPU":"NPU")+" →":"抽出节点 "+(i+1)+" →";
    $("#previous").textContent="返回整排";
    if(!pod.device)$("#stepnote").textContent="点击柜面定位，或直接抽出第一"+(dt?"块 NPU 刀片。":"台计算节点。");
  }
}

// Only descend into an actual child of the selected assembly. In
// particular, a CPU drawer or a fan can never own an accelerator.
export function detailDestination(ctx) {
  if (!(ctx.drill||ctx.viewingExampleServer) || ctx.level!==3 || ctx.plate || !ctx.selection || moduleId(ctx.selection)) return null;
  const under=ctx.selection;
  const inside=o=>{
    for(let p=o.parent;p;p=p.parent)if(p===under)return true;
    return false;
  };
  const local=ctx.parts.filter(o=>moduleId(o)&&inside(o));
  const processor=ctx.parts.filter(o=>o.userData.kind==="cpu"&&inside(o))
    .sort((a,b)=>a.userData.label.localeCompare(b.userData.label))[0];
  const part=local.includes(ctx.activeAcu)?ctx.activeAcu:local[0]??processor;
  return {part, label:part?(part.userData.kind==="cpu"?part.userData.label:chipName(part)):null};
}

export function updateChipPath(ctx,back) {
  const {$,drill,level,rootEl}=ctx;
  const trail=$("#drill-path");
  const active=!!(drill||back) && level>=1;
  trail.hidden=!active;
  if(!active) {
    delete rootEl.dataset.module;
    return;
  }
  const dt=drill?.spec.key==="atlas-950";
  const spec=ctx.currentSpec();
  const rack=drill?.selected.index??Math.floor(back.node/3);
  const n=drill?.index??back.node;
  const cpu=ctx.cpuBlade;
  if (ctx.fabric) {
    const slot = drill.device.slots[0];
    const unit = slot.at+"–"+(slot.at+slot.size-1)+" "+drill.spec.unit;
    const part = level===3 ? ctx.selection.userData.label : level===2 ? "内部结构" : "整机";
    $("#drill-row").textContent=drill.spec.name;
    $("#drill-cabinet").textContent=drill.spec.fabricName+" "+two(rack);
    $("#drill-device").textContent="设备 "+(n+1)+" · "+unit;
    const select=$("#drill-module");
    select.setAttribute("aria-label","查看交换设备部件");
    select.replaceChildren(new Option("内部结构",""),...ctx.parts.map(o=>new Option(o.userData.label,o.name)));
    select.value=level===3?ctx.selection.name:"";
    $("#download").removeAttribute("href");
    $("#status").textContent=drill.spec.fabricName+" "+two(rack)+" · "+spec.short+" · "+part;
    $("#stagecode").textContent=spec.short+" / "+unit;
    if(level===2) $("#title").textContent=spec.short+" · 内部结构";
    $("#previous").textContent=level===1?"放回"+drill.spec.fabricName:"返回";
    $("#next").textContent=level===1?"展开内部 →":level===2?"查看交换芯片 →":"返回内部";
    $("#stepnote").textContent=level===1?"切换正背面查看端口，点击机身展开内部。":level===2?"拖动滑块移开上盖，点选部件查看特写。":"旋转观察，或选择其他部件。";
    return;
  }
  const slot=drill?.device.slots[dt&&!cpu?1:0];
  const start=slot?.at??(n%3)*10+1, size=slot?.size??10;
  const unit=dt?start+" OU":start+"–"+(start+size-1)+" U";
  const label=(dt?"逻辑节点 ":drill?"节点 ":"服务器 ")+(n+1);
  const modules=ctx.parts.filter(o=>o.userData.kind===(cpu?"cpu":"npu")).sort((a,b)=>moduleId(a)-moduleId(b));
  const current=ctx.plate?.source || (ctx.selection?.userData.kind==="npu" ? ctx.selection : ctx.activeAcu) || modules[0];
  const {acu,slot:position}=current.userData;
  const name=cpu?"CPU"+(moduleId(current)-1):chipName(current);
  const id=dt?"Slot ID "+position:"逻辑 ID "+(acu*2-2)+"、"+(acu*2-1);
  const location=cpu?name+" · 鲲鹏 950":dt?name+" · "+id:current.parent.parent.userData.drawer+" · "+name+" · 槽 "+position;
  $("#drill-row").textContent=spec.short+" 超节点";
  $("#drill-cabinet").textContent="计算柜 "+two(rack);
  $("#drill-device").textContent=label+" · "+unit;
  const select=$("#drill-module");
  select.setAttribute("aria-label",cpu?"选择当前刀片的处理器":"选择当前设备的 NPU 模组");
  select.replaceChildren(...modules.map(o=>{
    if(cpu)return new Option(o.userData.label,String(moduleId(o)));
    const text=dt ? chipName(o)+" · Slot ID "+o.userData.slot
      : o.parent.parent.userData.drawer+" · "+chipName(o)+" · 槽 "+o.userData.slot;
    return new Option(text,String(moduleId(o)));
  }));
  select.value=String(moduleId(current));
  rootEl.dataset.module=select.value;
  const detail=level===3 && !ctx.plate && !modules.includes(ctx.selection);
  const more=detailDestination(ctx);
  const independent=detail&&(!more?.part || !moduleId(more.part));
  const role=detail?ctx.selection.userData.label:name;
  if(independent){
    const part=new Option(role,"",true,true);
    part.disabled=true;
    select.add(part,0);
    select.value="";
    delete rootEl.dataset.module;
  }
  $("#stagecode").textContent=level>=3&&detail?role:spec.short+" / "+(level>=3?role:label);
  $("#status").textContent=spec.short+" · "+two(rack)+" 柜 · "+label+" · "+(detail?role:location);
  if (drill) {
    $("#download").removeAttribute("href");
    $("#formfactor").textContent=level>=3&&!detail?location:spec.badge+" · "+unit;
    if(level===1) {
      $("#next").textContent=cpu?"展开 CPU 刀片 →":dt?"展开 NPU 刀片 →":"展开三个抽屉 →";
      $("#previous").textContent="放回计算柜";
      $("#stepnote").textContent=dt?"转到背面看盲插接口，或打开刀片。":"转到背面看总线板，或展开三个抽屉。";
    } else if(level===2) {
      $("#title").textContent=cpu?"鲲鹏 950 · 双路基础板":dt?spec.sku+" · 四组双模组":"900 A3 · 三个抽屉";
    }
    if(level<3)$("#rearview").textContent=dt?"刀片背面":"节点背面";
  }
  if(level===2) $("#next").textContent="查看 "+name+" →";
  if(more){
    $("#next").textContent=more.part?"查看 "+more.label+" →":"返回内部";
    return;
  }
  if(cpu) {
    if(level===3)$("#next").textContent="放回计算柜 →";
    return;
  }
  if(level===3 && ctx.selection?.userData.sharedCooling) {
    $("#stepnote").textContent="抬起封装盖，或返回共用冷板查看两个模组。";
  }
  if(level===4 || (level===3 && ctx.selection?.userData.kind==="npu")){
    const pr = spec.sku==="950PR";
    const extra=dt?[[spec.sku,"2 AI + 2 IO Die"],["高速内存",pr?"8 个模块":"4 个模块"],["本配置单芯片",spec.memory],["带宽上限",pr?"1.6 TB/s":"4 TB/s"]]
      :[["当前模组",name],["系统编号",id],["安装面",position%2?"上层":"下层"],["同一冷板","ACU"+(acu%2?acu+1:acu-1)]];
    $("#facts").innerHTML=extra.map(([k,v])=>"<div><small>"+k+"</small><b>"+v+"</b></div>").join("");
    if(level===4) {
      $("#title").textContent=name+" · "+spec.dieTitle;
      $("#description").textContent=location+"，"+(dt?"":id+"。")+spec.dieDesc;
      if(dt) $("#boundary").textContent="封装组成取自《昇腾 950 NPU 架构白皮书》图 3-1 与表 3-1。"+(pr?spec.boundary:"官网液冷版每颗 950DT 配置 96 GB。")+"晶粒位置和数据流为示意。";
    }
  }
}

// Use the actual part IDs for all jumps. A panel in a rack computer must
// never resolve to a component in the reference host.
export function podComputerDiagram(host,ctx,onPick) {
  const {drill,selection,plate,level}=ctx;
  const dt=drill.spec.key==="atlas-950";
  const selected=selection.userData;
  const nodes=[];
  const add=(id,label,sub,role="paper")=>nodes.push({id,label,sub,role});
  const link=(o,sub,role)=>add("part:"+o.name,o.userData.label,sub,role);
  let title="从计算柜到芯片";
  if (ctx.fabric) {
    title="交换设备 · 点击查看";
    add("level:0","放回"+drill.spec.fabricName,"返回当前柜位");
    add("level:1",ctx.currentSpec().short,dt?"风扇侧进风 · 光口侧出风":"端口与风扇分居前后面板");
    add("level:2","展开内部结构","移开上盖，观察数据与散热路径","sage");
    for (const o of ctx.parts) link(o,"",o.userData.kind==="switch"?"gold":"paper");
  } else if (ctx.cpuBlade) {
    title="双路鲲鹏与配对的 NPU 刀片";
    const [a,b]=drill.device.slots;
    add("level:0","放回原计算柜",a.at+" OU 的 CPU 刀片配对 "+b.at+" OU 的 NPU 刀片");
    add("level:2","展开 CPU 刀片","双路处理器与 24 个内存槽","sage");
    for (const o of ctx.parts.filter(n=>n.userData.kind==="cpu")) link(o,"12 条内存通道","gold");
    add("kind:cooling","共用液冷散热器","同时为处理器、内存和电源板散热","copper");
  } else if (level===1) {
    add("level:0","放回原计算柜","恢复柜号与所选设备");
    add("level:2",dt?"打开 NPU 计算刀片":"展开计算节点",dt?"四组 2P 模组与管理板":"A2、A1、K 三个抽屉","gold");
    add("level:3","NPU 模组","选定目标，单独抬起封装盖","sage");
    add("level:4","芯片封装",ctx.currentSpec().dieShort,"violet");
  } else if (plate) {
    title=plate.drawer+" 抽屉 · 共用冷板";
    if (plate.onlyPlate) plate.pairs.forEach((p,i)=>add("pair:"+i,p.title,"查看这一对模组","gold"));
    else {
      plate.selected.members.forEach(({source},i)=>link(source,"Slot "+source.userData.slot+" · 单独开盖",i?"sage":"gold"));
      add("pair:-1","仅看液冷组件","冷板与供回水管路","copper");
    }
    add("drawer:"+plate.drawer,"查看整个抽屉","检查模组安装位置");
  } else if(level===3 && selected.kind==="npu") {
    title="从模组到晶粒";
    if(dt)link(selection.parent,"查看与它共用液冷板的另一颗 "+ctx.currentSpec().sku,"copper");
    else add("kind:cooling","抽屉共用冷板","查看上下相对的两个模组","copper");
    add("ihs","抬起封装盖","在基板上查看计算区与内存");
    add("level:4","透视封装",ctx.currentSpec().dieShort,"gold");
    add("level:2",dt?"放回刀片":"放回抽屉","查看全部八个模组");
  } else if(dt) {
    if(level===3 && selected.pair) {
      title="同一液冷板下的两颗 "+ctx.currentSpec().sku;
      for (const o of selection.children.filter(o=>o.userData.kind==="npu")) link(o,"Slot ID "+o.userData.slot+" · 进入模组","gold");
      add("level:2","放回刀片","查看四组 2P 模组");
    } else {
      title="NPU 计算刀片 · 查看部件";
      for(const pair of ctx.parts.filter(o=>o.userData.pair))link(pair,"拆开共用液冷板","gold");
      add("kind:management","管理板","BMC 与 UBM","sage");
      add("kind:bus","高速线缆托架","4 个 Phoenix 和 1 个 SHLM 接口");
    }
  } else {
    title="计算节点 · 查看部件";
    if(level===3 && (selected.drawer==="A1" || selected.drawer==="A2" || selected.kind==="board"))
      add("kind:cooling","拆解共用冷板","选择任一组对置模组","copper");
    add("drawer:A2","上层 · A2 抽屉","ACU1、2、5、6","gold");
    add("drawer:A1","中层 · A1 抽屉","ACU3、4、7、8","gold");
    add("drawer:K","下层 · K 抽屉","两块 CPU 基础板与内置风扇");
    add("kind:network","后置总线板","PIC1–7 灵衢，PIC8 参数面","sage");
  }
  drawDiagram(host,{title,nodes,selected:{id:level===3?"part:"+selection.name:"level:"+level},onPick});
}
