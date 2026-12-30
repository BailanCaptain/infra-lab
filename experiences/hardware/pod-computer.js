import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { addComputePanel, envelopes, liquidCouplings, liquidDrawers, liquidPorts, phoenixOffsets } from "./cabinet-bank.js";
import { addDisposableMesh, addInstancedBoxes } from "./level-builders.js";

// Installed equipment uses mm, just as in cabinet-bank. Convert once at the
// mesh boundary. The original GLB boards, IHS, dies and pin groups stay at
// scale 1, with intact material and geometry references.
const dm = n => n / 100;
const sides = [-1, 1];
const offsets = (n, step) => Array.from({length:n}, (_, i) => (i - (n-1)/2)*step);
const childOf = (root, kind) => root.children.find(n => n.userData.kind === kind);

export function part(parent, name, kind, label, description, at, travel, data) {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(...at.map(dm));
  group.userData = {kind, label, description, travel:travel?.map(dm), ...data};
  parent.add(group);
  return group;
}

// Each movable part owns its own instance batches. Small components such
// as fasteners and combs do not turn into thousands of separate draw calls.
export function workshop(template, resources) {
  const finishes = new Map();
  const pieces = new Map();
  template.traverse(o => {
    if (o.isMesh) finishes.set(o.material.name.split(" / ")[0], o.material);
    if (o.userData.kind) pieces.set(o.name, o);
  });
  const material = {
    metal: finishes.get("Silver"), carbon: finishes.get("Charcoal"),
    pcb: finishes.get("PCB"), contact: finishes.get("Contacts"),
    copper: finishes.get("Copper"), skin: finishes.get("Lid"),
    dark: finishes.get("Recess"), supply: finishes.get("Coolant"),
    return: finishes.get("Atlas") || finishes.get("Copper"),
  };
  const batches = new Map();
  function boxes(parent, finish, ...rows) {
    if (!batches.has(parent)) batches.set(parent,new Map());
    const jobs = batches.get(parent);
    if (!jobs.has(finish)) jobs.set(finish,[]);
    jobs.get(finish).push(...rows.map(r => r.map(dm)));
  }
  function solid(parent, finish, x, y, z, w, h, d, r = 2) {
    const geom = new RoundedBoxGeometry(dm(w),dm(h),dm(d),1,dm(r));
    return addDisposableMesh(parent,geom,material[finish],[x,y,z].map(dm));
  }
  function tube(parent, finish, radius, path) {
    const curve = new THREE.CatmullRomCurve3(path.map(xyz => new THREE.Vector3(...xyz.map(dm))));
    return addDisposableMesh(parent,new THREE.TubeGeometry(curve,28,dm(radius),8,false),material[finish]);
  }
  function flush() {
    for (const [parent,jobs] of batches) for (const [finish,rows] of jobs) {
      const mesh = addInstancedBoxes(parent,material[finish],rows,resources.unitBox,true);
      mesh.name = parent.name + " / " + finish;
    }
  }
  return { pieces, resources, boxes, solid, tube, flush };
}

// Module coordinates here describe the installation, not npu-smi order.
// 900 A3 WP 07 fig. 6-40, table 6-12. The front is the fan side. The
// connectors face the rear bus boards, the reverse of the 10U 800I.
function addA3Modules(drawer, id, kit) {
  const { pieces, boxes, solid, tube } = kit;
  const board = part(drawer,id+"-set","board",id+" · 四个 NPU 模组",
    "奇数槽在上层，偶数槽在下层。上下两片模组的封装盖朝向中间的冷板。",
    [0,0,32]);
  const donor = pieces.get("A3_"+id);
  const cooling = childOf(donor,"cooling");
  const {plateSize,plateCenters} = cooling.userData;
  const plate = part(drawer,id+"-loop","cooling",id+" · 共用液冷板",
    "上下两个模组共用一块冷板，供水管和回水管通向机框背面的液冷接口。",
    [0,0,32], [0,35,0], {plateSize:[...plateSize],plateCenters:plateCenters.map(([x,y,z])=>[-x,y,z])});
  for (const original of childOf(donor,"board").children.filter(o=>o.userData.kind==="npu")) {
    const module = original.clone(true);
    const {acu,slot} = original.userData;
    module.name = "A3-ACU"+acu;
    module.position.x = -original.position.x;
    module.position.y -= cooling.position.y;
    module.rotateY(Math.PI);
    Object.assign(module.userData,{
      source:drawer.parent.userData.source,
      sharedCooling:true, module:acu,
      travel:[0,slot%2 ? .70 : 0,0],
      description:id+" 抽屉 Slot "+slot+"，ACU"+acu+" 对应逻辑 ID "+(acu*2-2)+"、"+(acu*2-1)+"。封装盖朝向共用冷板。",
    });
    board.add(module);
  }
  // Two exposed copper contact surfaces in a frame. No 800I LAAC
  // radiator, pump or reservoir is fitted to a facility water loop.
  for (const [px] of plate.userData.plateCenters) {
    const x = px*100;
    solid(plate,"copper",x,0,0,...plateSize.map(v=>100*v));
    for (const side of sides) {
      boxes(plate,"metal",[x+side*48,0,0,8,13,119]);
      boxes(plate,"contact",[x+side*48,0,side*51,5,16,5]);
    }
  }
  for (const side of sides) {
    const z = 64*side;
    solid(plate,"metal",0,0,z,341,14,18);
    boxes(plate,"copper",[0,7.2,z,310,1,4]);
  }
  // WP figs. 6-10 and 6-42/43. Supply and return on *each* row.
  // Anchor the two loops to the same couplings as the outside panel.
  const center = liquidDrawers.find(d=>d.id===id).center;
  for (const [i,row] of liquidCouplings[id].entries()) {
    const y = row-center;
    for(const [flow,x] of Object.entries(liquidPorts)) {
      const sign=flow==="supply"?1:-1;
      const z=sign*64;
      const lane=x+(i?7:-7);
      const level=i?-9:9;
      tube(plate,flow,4.5,[
        [162,0,z],[178,level,z],[lane,level,z-18],[lane,level,z-50],
        [lane,level,-262],[x,y,-363],[x,y,-446],
      ]);
      boxes(plate,"metal",[x,y,-454,22,22,16]);
    }
  }
  for (const side of sides) {
    const tray = part(drawer,id+"-tray-"+side,"bus",id+" · "+(side>0?"上":"下")+"层线缆托架",
      "模组两侧的板间连接器通过托架接入机框后方的总线板。",
      [0,side*35,32], [0,side>0?96:-2,0]);
    for (const x of [-98.8,98.8]) {
      for (const sign of sides) {
        boxes(tray,"metal",[x+sign*52,0,-65,10,6,284]);
        for (const z of offsets(6,19.2)) boxes(tray,"carbon",[x+sign*45,0,z,8,6,13]);
      }
      boxes(tray,"metal",[x,0,79,114,7,8]);
    }
    boxes(tray,"metal",[0,0,-209,352,8,35]);
    for (const x of offsets(4,79)) {
      boxes(tray,"dark",[x,0,-229,54,9,21]);
      boxes(tray,"contact",[x,0,-240,41,4,3]);
    }
  }
}

function addA3Host(drawer, kit) {
  const { pieces, boxes, solid, tube } = kit;
  // WP figs. 6-3, 6-14, 6-24 and table 6-13. Reuse both boards, CPUs
  // and populated DIMMs. Replace only the air coolers with liquid blocks.
  for (const [i,source] of pieces.get("A3_K").children.filter(o=>o.userData.kind==="host").entries()) {
    const host = source.clone(true);
    host.position.set(0,i===0?.012:-.804,-.34);
    host.userData.travel = [0,i===0?.90:.04,0];
    host.userData.source = drawer.parent.userData.source;
    host.userData.description = "两颗鲲鹏 920，32 个内存槽。按本版白皮书每块基础板安装 16 根内存。";
    drawer.add(host);
    for (const cpu of host.children.filter(o=>o.userData.kind==="cpu")) {
      cpu.userData.description = "鲲鹏 920 集成在基础板上，检修时按整块基础板更换。上方的液冷块把热量传给冷却液。";
      cpu.userData.source = drawer.parent.userData.source;
      cpu.userData.travel = [0,0,0];
      const cooler = childOf(cpu,"cooler");
      cooler.clear();
      Object.assign(cooler.userData, {label:"CPU 液冷块",description:cpu.userData.description,source:drawer.parent.userData.source});
      cooler.position.y = .168;
      solid(cooler,"copper",0,4,0,60,8,66);
      solid(cooler,"metal",0,11,0,67,9,72);
      for (const x of offsets(6,9)) boxes(cooler,"copper",[x,16,0,4,2,58]);
    }
    const center = liquidDrawers.find(d=>d.id==="K").center;
    const y = liquidCouplings.K[i]-center-host.position.y*100;
    for (const [flow,x] of Object.entries(liquidPorts)) {
      const sign=flow==="supply"?1:-1;
      const z = sign*49+8;
      tube(host,flow,3.8,[
        [-98,32,8+sign*34],[-98,42,z],[-52,45,z],[98,45,z],[173,45,z],[x,42,z-28],
        [x,42,-182],[x,y,-314],[x,y,-380],
      ]);
      boxes(host,"metal",[x,y,-388,22,22,16]);
      tube(host,flow,3.8,[[98,32,8+sign*34],[98,39,8+sign*42],[98,45,z]]);
    }
    for (const x of offsets(4,79)) boxes(host,"carbon",[x,13,-191,62,16,21]);
  }
  // WP §6.4.6, fig. 6-23. Two stacked power boards on each side of
  // the midplane, and a separate 600 W module at the disk backplane.
  const power = part(drawer,"K-power","power","K · 供电组件",
    "PSU1–3 为三块 1420 W 液冷电源，PSU4 为 3200 W 缓启板。风冷的 600 W PSU5 为硬盘背板供电。",
    [0,0,0],[-85,0,0]);
  for (const [i,y] of [39,5,-47,-74].entries()) {
    const bank=part(power,"PSU"+(i+1),"power",i===3?"PSU4 · 缓启板":"PSU"+(i+1)+" · 1420 W 液冷电源",
      ["为风扇背板和 BMC 扩展板供电。","为上层 CPU 基础板供电。","为下层 CPU 基础板供电。","输出接 Busbar 铜排。"][i],
      [-220,y,-320],[0,25-i*15,0]);
    boxes(bank,"pcb",[0,0,0,60,3,198]);
    boxes(bank,"metal",[0,-4,0,61,4,199]);
    for (const x of [-17,17]) {
      boxes(bank,"copper",[x,5,0,12,6,144]);
      for (const z of offsets(5,29)) boxes(bank,"carbon",[x,9,z,19,7,16]);
    }
    if (i<3) solid(bank,"copper",0,15,0,50,5,158);
    boxes(bank,"dark",[0,6,-98,38,16,22]);
  }
  const aux=part(power,"PSU5","power","PSU5 · 600 W 风冷电源",
    "由 PSU1 输入，为硬盘背板供电。",[4,29,247],[0,32,-10]);
  boxes(aux,"pcb",[0,0,0,182,3,38]);
  for (const x of offsets(7,24)) boxes(aux,"metal",[x,12,0,16,22,27]);
  const fans = part(drawer,"K-internal-fans","fans","K · 内置风扇 ×8",
    "CPU 抽屉内另设一组 4056 风扇，图示编号 31–38。正面的三排 8080 风扇另计。",
    [0,36,194],[0,38,66]);
  boxes(fans,"pcb",[0,-20,0,364,3,56]);
  for (const x of offsets(8,43)) {
    boxes(fans,"carbon",[x,0,0,40,40,56]);
    for (const sign of sides) {
      boxes(fans,"dark",[x,0,sign*29,34,34,2]);
      for (const dx of offsets(6,5)) boxes(fans,"metal",[x+dx,0,sign*31,1,33,1]);
    }
  }
  const storage = part(drawer,"K-drives","drives","K · 前置硬盘 ×10",
    "前置 8 个 NVMe 和 2 个 SATA 盘位。右侧为两组 PCIe 转接模组。",
    [-121,44,350],[0,0,128]);
  for (const x of offsets(10,17)) {
    boxes(storage,"metal",[x,0,0,15,71,144]);
    boxes(storage,"carbon",[x,0,67,13,65,13]);
  }
  const riser = part(drawer,"K-io","io","K · 两组 Riser",
    "图示选用 Riser 卡 2-2。面板有六个开口，实际支持槽 1、2、3、5、6。", [0,42,344],[110,10,64]);
  for(const [x,w] of [[24,105],[156,66]]) {
    boxes(riser,"metal",[x,0,-65,w,72,4],[x,0,68,w,72,4],[x,-36,1,w,3,131]);
    boxes(riser,"pcb",[x,0,-61,w-6,65,2]);
    for(const y of (x===24?[-23,2,27]:[2,27]))boxes(riser,"dark",[x,y,-55,w-16,6,10]);
  }
}

// +Z is the service face. The first two drawers expose their paired ACUs
// as they separate. The K drawer travels towards the viewer, below both.
function liquidNode(root,kit) {
  const { boxes,solid,resources } = kit;
  const [height,width,depth] = envelopes.node;
  const front = depth/2;
  const cover = part(root,"A3-cover","lid","机框上盖","", [0,0,0]);
  solid(cover,"skin",0,height-1,0,width,2,depth);
  for (const sign of sides) {
    boxes(cover,"metal",[sign*264.5,height/2,-4,4,height-6,876]);
    for (const y of [44,222,310]) {
      boxes(cover,"carbon",[sign*267,y,-142,1,21,87]);
      boxes(cover,"skin",[sign*267.5,y-8,-142,1,6,82]);
    }
  }
  const travel = {A2:[-265,474,54],A1:[484,225,136],K:[-264,0,548]};
  for (const {id,center,height:h} of liquidDrawers) {
    const cpu = id==="K";
    const drawer = part(root,"A3-"+id,"drawer",id+(cpu?" · CPU 抽屉":" · NPU 抽屉"),
      cpu ? "下层 K 抽屉内有两块 CPU 基础板、4 颗鲲鹏 920，还有内置风扇、前置硬盘和转接模组。"
        : (id==="A2"?"上":"中")+"层 "+id+" 抽屉有四个 NPU 模组。上下相对的两个模组共用一块冷板，前置风扇为其他器件送风。",
      [0,height/2+center,0],travel[id],{drawer:id});
    const panel = part(drawer,id+"-front","fans",id+" · 前置风扇 ×5",
      "该排有五个 8080 风扇。"+(cpu?"上半部为盘位、转接模组与管理口。":"侧面扳手用于抽出这一层。"),
      [0,0,front],[0,0,85]);
    addComputePanel(panel,resources,id);
    for (const x of offsets(5,82)) boxes(panel,"carbon",[x,cpu?-43:0,-48,80,80,62]);
    boxes(drawer,"metal",[0,2-h/2,47,519,3,753]);
    for (const sign of sides) {
      boxes(drawer,"metal",[sign*257,0,12,5,h-7,835]);
      boxes(drawer,"dark",[sign*260,0,-37,2,12,565]);
    }
    if(cpu) addA3Host(drawer,kit);
    else {
      const psu=id==="A2"?"PSU6":"PSU7";
      const control=part(drawer,psu,"management",id+" · 低速管理板",
        psu+" 为 900 W 电源模块。低速管理板负责模组和风扇背板供电。",[0,0,321],[0,27,12]);
      boxes(control,"pcb",[0,0,0,411,53,4],[0,6,-60,401,4,51]);
      for (const x of offsets(5,82)) {
        boxes(control,"dark",[x,2,5,27,12,7],[x,11,-60,52,7,23]);
        boxes(control,"contact",[x,7,-33,47,2,8]);
      }
      boxes(drawer,"carbon",[-220,0,-323,44,23,196]);
      for(const dx of [-9,9])boxes(drawer,"copper",[-220+dx,0,-423,7,14,14]);
      addA3Modules(drawer,id,kit);
    }
  }
  const rear = part(root,"A3-PIC","network","后置总线板与液冷接口",
    "从背面看，四列总线板从左到右依次对应 PIC1/2、3/4、5/6、7/8。右上方 PIC8 为参数面，其余七组为灵衢。",
    [0,height/2,-front],[0,0,-156],{exterior:true});
  addComputePanel(rear,resources,"rear");
  for (const x of offsets(4,79)) {
    solid(rear,"metal",x,0,111,74,342,179);
    boxes(rear,"carbon",[x,0,199,66,331,6]);
    for (const y of [-123,-62,10,78,103,163]) {
      boxes(rear,"dark",[x,y,207,52,12,16]);
      boxes(rear,"contact",[x,y,216,45,5,3]);
    }
    boxes(rear,"skin",[x,0,113,70,346,84]);
  }
}

// The 950 cabinet mates with the blade at four Phoenix connectors. Its
// power tongue extends another 185 mm *beside* the rear interconnects.
function bladeBack(root,kit) {
  const {boxes,resources} = kit;
  const tray = part(root,"Blade-tray","bus","高速线缆托架",
    "四个 Phoenix 接头与柜内互联刀片盲插。SHLM 连接管理链路。由背面看，右侧延伸的供电接头接到机柜母排。",
    [0,22,-390],[0,0,-90],{exterior:true,panelSide:-1,ports:phoenixOffsets.map(x=>[dm(x),0,0])});
  boxes(tray,"carbon",[0,-8,38,420,23,48]);
  addComputePanel(tray,resources,"mates");
  // Separate management, coolant and power from the data connector planes.
  const manifold = part(root,"Blade-manifold","manifold","供回水歧管",
    "一对供回水接头连到机柜歧管，内部接"+(root.userData.bladeType==="cpu"?"一套液冷散热器。":"四组液冷散热器。")+"管路路径按示意绘制。",
    [0,22,-390],[98,0,0]);
  addComputePanel(manifold,resources,"water");
  for (const [i,x] of [215,246].entries())boxes(manifold,i?"return":"supply",[x,0,338,12,15,554]);
}

function bladeFront(root,kit) {
  const {boxes,solid,resources} = kit;
  const service = part(root,"DT-front","io","前面板与管理接口",
    "UBM 和 BMC 各有一个串口，BMC 另有一个 Mini RJ45 直连管理口。两侧为拆装机构。",
    [0,23.25,390],[0,0,88],{exterior:true});
  addComputePanel(service,resources,"npu");
  const fans = part(root,"DT-fans","fans","辅助风扇 ×2",
    "两只 4056 风扇经风扇板供电和调速，为管理板辅助散热。",[0,0,0],[-62,23,31]);
  boxes(fans,"pcb",[-172,22,292,109,35,3]);
  for (const x of [-197,-151]) {
    solid(fans,"carbon",x,23,333,40,40,56);
    for(const sign of sides){
      boxes(fans,"dark",[x,23,333+sign*28,35,35,2]);
      for(const dx of offsets(8,4))boxes(fans,"metal",[x+dx,23,333+sign*30,1,35,1]);
    }
  }
  const mgmt = part(root,"DT-management","management","BMC / UBM 管理板",
    "一块管理板上有 BMC 和 UBM 两颗管理芯片，负责带外管理与监测。",
    [53,10,298],[57,58,34]);
  solid(mgmt,"pcb",0,0,0,319,3.2,130);
  for (const x of [-65,35]) {
    boxes(mgmt,"carbon",[x,6,0,36,8,36]);
    solid(mgmt,"metal",x,12,0,28,6,29);
    for (const z of [-33,33]) for(const u of offsets(8,8)) {
      boxes(mgmt,"contact",[x+u,3,z,4,3,7]);
    }
    for (const dx of [-41,41]) boxes(mgmt,"dark",[x+dx,5,0,12,6,22]);
  }
  for (const x of [-132,-112,-85]) boxes(mgmt,"metal",[x,9,60,13,13,28]);
  for(const x of offsets(4,58)) boxes(mgmt,"dark",[x,5,-59,37,7,12]);
  boxes(mgmt,"carbon",[109,6,0,36,9,71]);
  for (const x of offsets(8,4)) boxes(mgmt,"metal",[x+109,14,0,2,13,70]);
}

function bladeShell(root,kit) {
  const {boxes,solid}=kit;
  const [height,width,depth] = envelopes.npu;
  const cover = part(root,"DT-cover","lid","机箱上盖","",[0,0,0]);
  solid(cover,"skin",0,height-1,0,width,2,depth,1);
  for (const x of [-257,257]) {
    boxes(cover,"metal",[x,44,0,9,1,depth-12]);
    boxes(root,"metal",[x,22,0,5,41,depth-11]);
    boxes(cover,"carbon",[x,45.5,-334,5,2,92]);
  }
  bladeBack(root,kit);
}

// 950 SuperPoD WP 01, chapter 7. CPU0 and CPU1 are the channel
// identifiers in table 7-8. Spacing and left/right order are illustrative.
// Reuse the original processor package meshes only, not the four-socket
// carrier, DDR4 inventory or air coolers from the teaching host.
function cpuBlade(root,kit) {
  const {pieces,boxes,solid,tube,resources}=kit;
  const deck=part(root,"Kunpeng-board","host","双路 CPU 基础板",
    "两颗鲲鹏 950 各提供 12 条内存通道，每通道一个 DIMM 插槽。刀片内没有 NPU。",[0,6,-104],[0,28,-12]);
  solid(deck,"pcb",-14,0,0,442,4,337);
  for(const z of [-160,160]) boxes(deck,"contact",[-14,2,z,430,1,2]);
  const cold=part(deck,"Kunpeng-thermal","cooling","共用液冷散热器",
    "一套液冷散热器同时冷却两个处理器、内存和电源板。六个风扇为其他部件辅助散热。",[0,0,0],[0,165,0]);
  const cpuModels=[...pieces.values()].filter(o=>o.userData.kind==="cpu");
  for (const [i,x] of [-123,95].entries()) {
    const cpu=cpuModels[i].clone(true);
    cpu.remove(childOf(cpu,"cooler"));
    cpu.position.set(dm(x),dm(2),dm(25));
    cpu.name="Kunpeng950-CPU"+i;
    Object.assign(cpu.userData,{
      module:i+1, label:"CPU"+i+" · 鲲鹏 950",
      description:"每颗鲲鹏 950 配有 12 条内存通道。图中展示处理器的封装外观，已移开上方的共用液冷散热器。",
      source:root.userData.source,travel:[0,0,0]
    });
    deck.add(cpu);
    solid(cold,"copper",x,19.6,25,58,4,60);
    solid(cold,"metal",x,27,25,70,11,74);
    for(const z of offsets(6,10))boxes(cold,"copper",[x,33,25+z,59,2,4]);
    const bank=part(deck,"Kunpeng-DDR-"+i,"dimm","CPU"+i+" · 12 条内存",
      "满配示例。每个通道安装一根 RDIMM，单根最大支持 96 GB。",[x,0,25],[0,32,0]);
    for(const side of sides){
      for(const dx of offsets(6,10)){
        const cx=side*73+dx;
        boxes(bank,"carbon",[cx,4,0,7,4,139]);
        boxes(bank,"pcb",[cx,18,0,2,28,131]);
        for(const z of offsets(8,15)) boxes(bank,"dark",[cx+1.9,18,z,2,15,11]);
        for(const dz of [-64,64]) boxes(bank,"metal",[cx,8,dz,6,8,5]);
        boxes(cold,"copper",[x+cx,33.5,25,4,3,134]);
      }
      solid(cold,"metal",x+73*side,35,25,59,4,138,1);
      boxes(cold,"metal",[x+side*40,30,25,10,6,35]);
    }
  }
  const power=part(deck,"Kunpeng-power","power","CPU 刀片电源板",
    "电源板与处理器、内存一起由液冷散热器冷却。",[-14,0,-106],[0,41,-12]);
  boxes(power,"pcb",[0,6,0,377,3,68]);
  for(const x of offsets(12,30)){
    boxes(power,"carbon",[x,12,0,23,9,33]);
    boxes(power,"copper",[x,17,0,18,2,25]);
  }
  solid(cold,"metal",-14,21,-106,378,6,62);
  for(const [i,x] of [215,246].entries()){
    const z=i?-106:106;
    solid(cold,"metal",-14,i?25:30,z,417,9,13);
    for (const dx of [-123,95]) boxes(cold,"copper",[dx,28,i?-27:86,18,6,i?168:43]);
    tube(cold,i?"return":"supply",4,[[184,27,z],[196,27,z],[x,26,z-6],[x,16,z-25]]);
  }
  const fans=part(root,"CPU-fans","fans","辅助风扇 ×6",
    "六个 4056 风扇为刀片的其他部件提供辅助风冷。",[0,23,133],[0,52,18]);
  for(const x of offsets(6,43)) {
    solid(fans,"carbon",x,0,0,40,40,56);
    for(const s of sides){
      boxes(fans,"dark",[x,0,s*28,35,35,2]);
      for (const dx of offsets(7,5)) boxes(fans,"metal",[x+dx,0,s*30,1,34,1]);
    }
  }
  const front=part(root,"CPU-front","io","CPU 刀片前面板",
    "示例为四个 2.5 英寸盘位、两组 Riser，共四个 PCIe 5.0 x16 槽位。两端为管理、显示和拆装接口。",
    [0,23.25,390],[0,0,95],{exterior:true});
  addComputePanel(front,resources,"cpu");
  const storage=part(root,"CPU-disks","drives","四个 2.5 英寸盘位",
    "采用四块 NVMe 的示例配置，另有两块 NVMe 和两块 SATA 的组合。",[0,23,313],[0,18,46]);
  for(const x of [-38,38])for(const y of [-10,10]) {
    solid(storage,"metal",x,y,0,72,16,114);
    boxes(storage,"carbon",[x,y,54,61,12,7]);
  }
  boxes(storage,"pcb",[0,0,-60,158,39,3]);
  for(const [i,x] of [-145,145].entries()){
    const riser=part(root,"CPU-riser-"+i,"io","Riser 模组 "+(i+1),
      "每组最多支持两张全高半长 PCIe 5.0 x16 标卡。",[x,23,280],[Math.sign(x)*87,30,25]);
    boxes(riser,"metal",[0,-18,0,124,2,179],[0,0,-83,123,36,4]);
    boxes(riser,"pcb",[0,0,-80,119,34,3]);
    for(const y of [-10,10]) boxes(riser,"dark",[0,y,-74,91,8,9]);
    for(const z of [-5,85])boxes(riser,"metal",[0,0,z,122,34,3]);
  }
  const bmc=part(root,"CPU-management","management","BMC 管理板",
    "BMC 管理板与接口转接板负责管理和状态监测。",[-171,9,129],[-49,60,0]);
  boxes(bmc,"pcb",[0,0,0,108,3,99],[341,0,0,96,3,92]);
  solid(bmc,"carbon",0,6,0,36,9,36);
  for(const x of offsets(6,14))boxes(bmc,"dark",[x,6,37,10,9,14],[x+341,6,33,11,9,13]);
}

// WP 01 §§8.1–8.3.3: four 2P units and a single liquid cooler per
// two 950DTs. The exact drawing of fig. 8-11 was unavailable. Grouping,
// board XY positions and tube routes below are a teaching arrangement.
function npuBlade(root,kit) {
  const {pieces,boxes,solid,tube} = kit;
  // Structural rail, front service area and the two high-speed paths.
  boxes(root,"metal",[0,19,-45,409,11,15],[0,19,210,411,14,11]);
  boxes(root,"dark",[0,9,-67,485,7,521]);
  for (const x of offsets(8,51)) {
    for(const dx of offsets(5,8))boxes(root,"contact",[x+dx,13,-103,4,3,442]);
  }
  bladeFront(root,kit);
  const sku=root.userData.sku;
  const modules = [...pieces.values()].filter(o=>o.userData.variant===sku.toLowerCase());
  for (let i=0;i<4;i++) {
    const x = i%2===0?-122:88;
    const z = i<2?-171:84;
    const first = 2*i+1;
    const pair = part(root,"2P-"+(i+1),"board","2P 组 "+(i+1)+" · NPU"+first+" / "+(first+1),
      "两个模组各含一颗 "+sku+"，拆开后可以看到一块液冷散热器的两个接触面。组内排位为示意。",
      [x,14,z], [i%2?41:-41,i<2?74:44,i<2?-28:19], {pair:i+1});
    for (const [j,dx] of [-50,50].entries()) {
      const number = first+j, slot=number-1;
      const unit = modules[slot].clone(true);
      // Retain the DT PCB, package, IHS and real per-module silkscreen.
      // The demonstration server's tall individual air cooler cannot fit a
      // 46.5 mm blade and must not come along in either focus or die views.
      unit.remove(childOf(unit,"cooler"));
      unit.position.set(dm(dx),0,0);
      unit.name = sku.slice(3)+"-NPU"+number;
      Object.assign(unit.userData,{
        module:number, slot, sharedCooling:true, travel:[0,.32,0],
        label:"NPU"+number+" · "+sku,
        description:"NPU"+number+" 对应本刀片的 Slot ID "+slot+"。每个模组集成一颗 "+sku+"，两个模组共用一个液冷散热器。",
      });
      pair.add(unit);
    }
    const cold = part(pair,"DT-plate-"+(i+1),"cooler","2P 共用液冷板",
      "一块液冷散热器覆盖两颗 "+sku+"。", [0,17.1,0],[0,126,0]);
    for (const dx of [-50,50]) {
      solid(cold,"copper",dx,1.5,-2,61,3,68,1);
      solid(cold,"skin",dx,7,0,87,6,127);
      for(const sign of sides) {
        boxes(cold,"metal",[dx+sign*39,8,0,6,6,125]);
        for (const q of sides) boxes(cold,"carbon",[dx+sign*39,11,q*55,5,2,5]);
      }
    }
    solid(cold,"metal",0,5,0,191,4,137);
    for (const sign of sides) {
      boxes(cold,"copper",[0,10,sign*39,133,2,5]);
      boxes(cold,"metal",[0,7,sign*57,22,6,10]);
      const branchZ = z+sign*(i%2?84:105);
      const endX = sign<0?215:246;
      const flow=sign<0?"supply":"return";
      boxes(cold,"metal",[0,7,sign*67,11,10,8]);
      tube(root,flow,3.4,[
        [x,38,z+sign*68],[x,37,branchZ-sign*8],[x+13,36,branchZ],
        [x+38,34,branchZ],[endX-18,34,branchZ],[endX,27,branchZ],
      ]);
      boxes(root,"metal",[x,38,z+sign*74,10,9,9]);
    }
  }
}

export function buildPodComputer(spec, template, resources, bladeType="npu") {
  const blade = spec.key === "atlas-950";
  const cpu = blade && bladeType==="cpu";
  const [height,width,depth] = blade ? envelopes.npu : envelopes.node;
  const root = new THREE.Group();
  root.name = spec.key + (blade?"-"+bladeType+"-blade":"-compute-node");
  root.userData = {
    source:spec.source, product:spec.key, height:dm(height), width:dm(width), depth:dm(depth),
    acceleratorCount:cpu?0:8,
    ...(blade ? {rackUnits:1,powerDepth:9.65,bladeType,fanCount:cpu?6:2,
      ...(cpu?{cpuCount:2,dimmCount:24,dimmSlots:24,driveCount:4}:{})} :
      {rackUnits:8,cpuCount:4,dimmCount:32,dimmSlots:64,fanCount:23,driveCount:10,visibleDevices:16}),
  };
  const kit = workshop(template,resources);
  kit.solid(root,"metal",0,1.25,0,width,2.5,depth);
  if (blade) {
    bladeShell(root,kit);
    if(cpu)cpuBlade(root,kit);
    else {
      root.userData.sku=spec.componentModel==="ascend-950pr"?"950PR":"950DT";
      npuBlade(root,kit);
    }
  } else liquidNode(root,kit);
  kit.flush();
  return root;
}
