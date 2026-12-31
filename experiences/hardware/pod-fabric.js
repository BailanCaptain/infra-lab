import * as THREE from "three";
import { addFabricPanels, envelopes, lingQuFace, linkFace } from "./cabinet-bank.js";
import { part, workshop } from "./pod-computer.js";

// 800I A3 user guide 09, figs. 1-6, 1-8 and 950 WP 01, §§11.2–11.6.
// The useful comparison here is how two chips feed the SAME optical
// connectors, and where their heat goes. The tray routing, board artwork,
// package dimensions and service travel are illustrative, not a teardown.
const sides = [-1, 1];
const offsets = (n, step) => Array.from({length:n}, (_, i) => (i - (n-1)/2)*step);
const dm = mm => mm / 100;

function enclosure(root, kit, [h, w, d]) {
  const { solid, boxes } = kit;
  const lid = part(root, "Fabric-cover", "lid", "上盖", "", [0,h-1.5,0], [0,h+42,0]);
  solid(lid, "skin", 0,0,0, w,3,d-20, 1.5);
  solid(root, "metal", 0,1.5,0, w,3,d-20, 1.5);
  for (const s of sides) {
    const x = s * (w/2-2);
    boxes(lid, "metal", [x,1.25,0, 3,.5,d-24]);
    // The side plates come away with the cover. Leave the folded lower
    // rails as a visual reference for the board in its installed position.
    boxes(lid, "skin", [x,3.5-h/2,0, 4,h-10,d-22]);
    boxes(root, "carbon", [x,5,0, 4,4,d-22]);
    for (const z of offsets(5, (d-74)/4)) {
      boxes(lid, "carbon", [x-9*s,1.2,z, 6,.6,6]);
      boxes(root, "metal", [x-7*s,5,z, 11,4,28]);
    }
    for (const z of offsets(12, 7)) {
      boxes(lid, "carbon", [x+2*s, -h*.43, z-d*.23, .5,h*.39,3]);
    }
    for (const z of offsets(6, 11)) {
      boxes(lid, "carbon", [s*w*.245, 1.5, z+d*.25, w*.36,.6,3]);
      boxes(lid, "metal", [s*w*.245, 1.7, z+d*.25-2, w*.36,.7,1]);
    }
    boxes(lid, "metal", [s*(w/2-20),1.5,0, 5,1,d-27]);
  }
}

// The lettering identifies the two teaching packages, not an OEM part number.
function markSwitchLid(lid, size, name, ink) {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "white";
  ctx.textAlign = "center";
  ctx.font = '600 80px Inter, sans-serif';
  ctx.fillText("LingQu", 256, 84);
  ctx.font = 'bold 116px "JetBrains Mono", monospace';
  ctx.fillText(name, 256, 222);

  const map = new THREE.CanvasTexture(canvas);
  map.anisotropy = 4;
  const geometry = new THREE.PlaneGeometry(size*.8,size*.4);
  // The focus clone borrows the geometry and texture from the assembly.
  geometry.addEventListener("dispose", () => map.dispose());
  const mark = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({
    color:ink, map, transparent:true, depthWrite:false, polygonOffset:true,
    polygonOffsetFactor:-1, polygonOffsetUnits:-1,
  }));
  mark.name = name + " / silkscreen";
  mark.userData = {ownGeo:true,ownMat:true};
  mark.rotation.x = -Math.PI/2;
  mark.position.y = dm(4);
  lid.add(mark);
}

function switchBoard(sections, kit, liquid) {
  const { board, cooling } = sections;
  const chips = sections.switch;
  const { solid, boxes } = kit;
  const span = liquid ? 705 : 334;
  const width = liquid ? 354 : 304;
  const halfPitch = liquid ? 88 : 72;
  const size = liquid ? 98 : 74;
  solid(board, "pcb", 0,0,0, width,4,span);
  for (const s of sides) {
    const x = s*halfPitch;
    // Copper lands, VRM banks, insulators and hold-downs stay on the PCB.
    boxes(board, "carbon", [x,4,0, size+5,4,size+5]);
    for (const dx of offsets(15, (size-5)/15)) {
      for (const end of sides) boxes(board, "contact", [x+dx,5.5,end*(size/2+2), 2.6,2,4]);
    }
    const edge = s*(width/2-13);
    for (const z of offsets(liquid ? 16 : 8, 36)) {
      boxes(board, "dark", [edge,6,z, 12,8,18]);
      boxes(board, "metal", [edge,11,z, 10,2,12]);
      boxes(board, "contact", [edge,4,z+13, 10,4,4]);
    }
    for (const z of offsets(5, (span-22)/4)) {
      const studX = s*(width/2-4);
      const post = board.position.y*100-6.5;
      boxes(board, "metal", [studX,0,z, 6,7,6]);
      boxes(sections.shell, "contact", [studX,3+post/2,z, 6,post,6]);
    }
    for (const dx of offsets(7, 15)) {
      const dz = liquid ? 1 : -1;
      boxes(board, "carbon", [x+dx,7,77*dz, 11,10,23]);
      boxes(board, "metal", [x+dx,13,77*dz, 9,2,19]);
      boxes(board, "contact", [x+dx,4,95*dz, 7,4,5]);
      if (liquid) {
        boxes(board, "dark", [x+dx,6,162, 10,8,20]);
        boxes(board, "copper", [x+dx,2.25,233, 2,.5,116]);
        boxes(board, "metal", [x+dx,9,310, 10,14,22]);
        boxes(board, "contact", [x+dx,2.25,-205, 1.3,.5,221]);
      }
    }
    boxes(board, "carbon", [x,6,liquid ? 335 : -148, 105,8,12]);
    for (const dx of offsets(14, 7)) {
      boxes(board, "contact", [x+dx,11,liquid ? 335 : -148, 4,2,8]);
    }

    // Y=0 is the underside of the substrate. The lid of each package
    // meets the underside of its cooler at Y=14, with no air gap.
    const base = solid(chips, "carbon", x,2,0, size,4,size);
    solid(chips, "pcb", x,5,0, size-5,2,size-5);
    const lid = solid(chips, "metal", x,10,0, size-18,8,size-18);
    const id = s < 0 ? "A" : "B";
    lid.name = "ASIC " + id;
    const edgeOffset = dm(size-18)*.3*s;
    lid.userData.switchPin = {
      point:[edgeOffset,dm(4),edgeOffset],
      title:liquid ? "灵衢互联芯片 "+id+" · 51.2 Tbit/s" : "交换芯片 "+id+" · 48 路 200G",
      sub:liquid ? "共享 128 × 800G OSFP-RHS" : "共享 48 × 400G QSFP-DD",
    };
    markSwitchLid(lid,dm(size-18),lid.name,base.material.color);
    for (const dir of sides) {
      for (const t of offsets(9, (size-18)/9)) {
        const rail = (size/2-5)*dir;
        boxes(chips, "contact", [x+rail,7,t, 3,2,4], [x+t,7,rail, 4,2,3]);
        boxes(chips, "carbon", [x+rail,8,t, 3,.8,2.2], [x+t,8,rail, 2.2,.8,3]);
      }
    }
    solid(cooling, liquid ? "copper" : "metal", x,3,0, size-16,6,size-16);
    solid(cooling, "metal", x,9,0, size+16,6,size+28);
    for (const dx of sides) for (const dz of sides) {
      boxes(cooling, "carbon", [x+dx*size/2,13,dz*(size/2+6), 7,7,7]);
    }
    if (liquid) {
      solid(cooling, "skin", x,18,0, 95,12,105);
      for (const t of offsets(6, 13)) boxes(cooling, "copper", [x+t,24,0, 5,2,91]);
    } else {
      // Fins run front-to-back, parallel to the four-fan air path.
      for (const t of offsets(22, 3.8)) boxes(cooling, "metal", [x+t,30,0, 1.6,36,87]);
      for (const dz of [-26,26]) boxes(cooling, "metal", [x,18,dz, 91,8,6]);
      boxes(cooling, "skin", [x+s*51,21,0, 3,42,117]);
    }
  }
}

function opticalBank(network, kit, liquid) {
  const { boxes } = kit;
  const { sockets } = liquid ? linkFace : lingQuFace();
  const side = liquid ? -1 : 1;
  // The 950 rear panel's local right points toward negative world X.
  // List contacts at the exposed end of the exact same sockets as the rack.
  network.userData.ports = sockets.map(([x,y]) => [side*dm(x),dm(y),liquid ? -.08 : .04]);
  const [w,h,length] = liquid ? [12,23,93] : [19,14,90];
  for (const [column,y] of sockets) {
    const x = side*column;
    boxes(network, "metal", [x,y,-side*(8+length/2), w,h,length]);
    boxes(network, "dark", [x,y,-side*(12+length), w-3,h-3,8]);
    boxes(network, "contact", [x,y,-side*(17+length), w-6,4,2]);
    for (const dz of [-17, 17]) {
      boxes(network, "carbon", [x,y+h/2,-side*(52+dz), w*.68,1,3]);
    }
  }
  if (liquid) {
    // Split the tail PCB at the cold fingers so the cage assembly can
    // withdraw while the plate is still rising. All 128 tails stay aligned.
    for (const [i,[x,y]] of sockets.entries()) {
      if (i%8===0) boxes(network, "pcb", [-x-2,0,113, 16,211,4]);
      boxes(network, "carbon", [-x,y,119, 12,18,8]);
      boxes(network, "contact", [-x,y,124, 6,10,2]);
    }
  } else {
    for (const x of offsets(4, 99)) {
      boxes(network, "pcb", [x,0,-110, 94,75,4]);
      for (const y of offsets(3, 24)) {
        boxes(network, "carbon", [x,y,-116, 65,13,8]);
        for (const dx of offsets(10,6)) boxes(network, "contact", [x+dx,y,-121, 3,7,2]);
      }
    }
  }
}

// Draw harnesses as grouped examples. Each chip fans out across all four
// cable guides. The number of visible ribbons does not encode a lane count.
function harness(bus, kit, liquid) {
  const { tube, boxes } = kit;
  const side = liquid ? -1 : 1;
  const z0 = liquid ? -84 : 66;
  const z1 = liquid ? -417.5 : 178;
  const span = Math.abs(z1-z0);
  for (const s of sides) {
    boxes(bus, "metal", [s*(liquid ? 142 : 125),8,(z0+z1)/2, 7,13,span]);
    boxes(bus, "carbon", [s*(liquid ? 88 : 72),9,z0, 113,18,15]);
    for (const dx of offsets(8,13)) {
      boxes(bus, "contact", [s*(liquid ? 88 : 72)+dx,19,z0, 8,3,13]);
    }
  }
  for (const [i,x] of offsets(4, liquid ? 84 : 99).entries()) {
    const endX = x + (liquid ? -29 : 0);
    const height = liquid ? 88 : 26;
    boxes(bus, "dark", [endX,height,z1-4*side, 67,height*1.8,8]);
    for (const s of sides) {
      const from = (liquid ? 88 : 72)*s+(i-1.5)*27;
      const to = endX+15*s;
      const y = height+s*(liquid ? 28 : 11);
      tube(bus, s<0 ? "copper" : "supply", liquid ? 5 : 3.5, [
        [from,17,z0], [from,24,z0+side*12],
        [from*.69+to*.31,y,z0+side*span*.35],
        [from*.25+to*.75,y,z0+side*span*.72], [to,y,z1-side*8],
      ]);
      boxes(bus, "metal", [to,y,z1-11*side, 19,15,10]);
    }
  }
}

// 950 WP 01 §11.4. Coolant reaches the two optical banks first, then the
// two main chips and finally the power brick. The OSFP-RHS cages stand
// on edge. Leave their opposite faces open to air from the fan wall.
function liquidLoop(cooling, kit) {
  const { boxes, tube, solid } = kit;
  const [supply, ret] = linkFace.water;
  for (const x of [supply,ret]) {
    boxes(cooling, "metal", [x,125,-527, 23,23,31]);
  }
  for (const x of [-105.5,62.5]) {
    boxes(cooling, "metal", [x,186,-476, 163,11,31]);
    boxes(cooling, "copper", [x,191,-476, 153,3,10]);
  }
  // A single cold finger touches each column of eight modules.
  for (const [i,[x]] of linkFace.sockets.entries()) {
    if (i%8===0) boxes(cooling, "copper", [-x+7.5,78,-488, 3,205,81]);
  }
  tube(cooling, "supply", 6, [
    [supply,125,-512],[supply,125,-488],[213,152,-476],[180,181,-476],[144,186,-476],
  ]);
  boxes(cooling, "supply", [-21.5,186,-476, 6,10,11]);
  tube(cooling, "supply", 6, [
    [-187,186,-476],[-214,183,-442],[-213,158,-380],[-170,89,-250],
    [-143,29,-115],[-88,18,-82],[-88,18,-52],
  ]);
  boxes(cooling, "metal", [0,18,0, 82,13,15]);
  tube(cooling, "copper", 6, [
    [88,18,52],[88,18,98],[60,21,122],[-172,21,122],[-228,14,100],[-228,14,73],
  ]);
  solid(cooling, "copper", -228,3,31, 51,6,84);
  solid(cooling, "metal", -228,13,31, 53,14,86);
  tube(cooling, "return", 6, [
    [-228,14,-12],[-228,14,-38],[-192,50,-32],[-181,57,123],[-169,52,175],
    [139,52,175],[199,53,137],[200,87,-281],[178,125,-458],[ret,125,-512],
  ]);
  for (const [x,y,z] of [[-88,18,-53],[88,18,53],[-228,14,-12],[-228,14,74]]) {
    boxes(cooling, "metal", [x,y,z, 17,17,15]);
  }
}

function serviceModules(sections, kit, liquid) {
  const { fans, management, power } = sections;
  const { solid, boxes } = kit;
  const side = liquid ? 1 : -1;
  const face = liquid ? linkFace.fans : lingQuFace().fans.map(x => [x,0]);
  const w = liquid ? 102 : 75;
  for (const [x,y] of face) {
    boxes(fans, "carbon", [x,y,-side*56, w,w,112]);
    boxes(fans, "dark", [x,y,-side*113, w-6,w-6,2]);
    for (const dx of offsets(10, w/11)) {
      boxes(fans, "skin", [x+dx,y,-side*115, 1.5,w-7,2]);
    }
    boxes(fans, "metal", [x,y,-side*117, w*.31,w*.31,3]);
    boxes(fans, "skin", [x,y+w/2,-side*55, w*.5,1,46]);
  }
  if (liquid) {
    // Pair of longitudinal air baffles. The intake is at +Z, not at
    // the OSFP end, and the rear DC contact feeds the internal brick.
    for (const x of [-164,164]) boxes(fans, "skin", [x,0,-168, 3,156,123]);
    boxes(power, "pcb", [0,11,0, 59,4,304]);
    for (const x of [-9,9]) {
      boxes(power, "copper", [x,167,-331, 6,19,401], [x,95,-131, 6,143,8]);
      boxes(power, "carbon", [x,167,-512, 10,28,46]);
    }
    solid(power, "carbon", 0,27.5,31, 51,29,84);
    for (const z of [-113,-81,-49,102,134]) {
      for (const x of [-13,13]) boxes(power, "metal", [x,22,z, 19,18,22]);
    }
  } else {
    // 800I A3 fig. 1-6. Two power modules stack on the same side.
    for (const cy of lingQuFace().power) {
      solid(power, "metal", 0,cy,98, 55,35,183);
      for (const dz of offsets(12, 10)) {
        boxes(power, "carbon", [0,cy+17.5,102+dz, 36,1,4]);
      }
      boxes(power, "pcb", [0,cy,198, 51,32,4]);
      boxes(power, "dark", [0,cy,192, 35,14,5]);
    }
    for (const x of [-10,10]) boxes(power, "copper", [x,0,205, 8,68,9]);
  }

  const h = liquid ? 146 : 70;
  // A vertical controller beside the fan modules. Keep the management
  // processor distinct from the forwarding ASICs on the large PCB.
  boxes(management, "pcb", [0,0,-side*113.5, 3,h,227]);
  boxes(management, "metal", [0,-h/2,-side*113.5, 31,3,227]);
  solid(management, "carbon", side*5,0,-side*118, 7,41,41);
  solid(management, "copper", side*10,0,-side*118, 3,36,36);
  for (const y of offsets(8, 4)) {
    boxes(management, "metal", [side*16,y,-side*118, 9,2,37]);
  }
  for (const z of [54,176]) {
    for (const y of offsets(5, 12)) {
      boxes(management, "carbon", [side*5,y,-side*z, 7,8,22]);
    }
  }
  for (const y of offsets(12, h/13)) {
    boxes(management, "contact", [side*2,y,-side*217, 1.5,3,16]);
  }
  if (!liquid) {
    boxes(management, "pcb", [-21,0,119, 2,53,122]);
    for (const z of [72,166]) boxes(management, "metal", [-12,0,z, 17,47,5]);
  }
}

export function buildPodFabric(spec, template, resources) {
  const liquid = spec.key === "atlas-950";
  const model = liquid ? "link" : "lingqu";
  const [height, width, depth] = envelopes[model];
  const root = new THREE.Group();
  root.name = liquid ? "LingQu-550L-Box" : "LingQu-630-V1";
  root.userData = {
    fabric:true, product:spec.key, bladeType:model, source:spec.paperCopy ?? spec.source,
    width:dm(width), height:dm(height), depth:dm(depth), rackUnits:liquid ? 5 : 2,
    portCount:liquid ? 128 : 48, fanCount:liquid ? 6 : 4, switchCount:2,
    ...(liquid ? {} : {powerCount:2}),
  };
  const kit = workshop(template, resources);
  const mid = height/2, front = depth/2;
  const boardY = liquid ? 22 : 10;
  const intake = liquid ? 1 : -1;
  const sections = {shell:root};
  const add = (kind, label, description, at, travel, anchor, sub, panelSide) => {
    sections[kind] = part(root, root.name+"-"+kind, kind, label, description, at, travel, {
      anchor:anchor.map(dm), sub, source:root.userData.source,
      ...(panelSide ? {exterior:true,panelSide} : {}),
    });
  };
  add("board", "业务交换板",
    "两颗交换芯片装在业务板上，旁边是供电器件和高速连接器。板形、器件位置与走线为示意。",
    [0,boardY,0], [0,45,0], liquid ? [131,16,310] : [139,12,-54], "芯片底座与供电器件");
  add("switch", liquid ? "双互联芯片" : "双交换芯片",
    liquid ? "每颗芯片提供 128 条 400G 链路，转发能力为 51.2 Tbit/s。两颗芯片各接到每一个 800G 光口。"
      : "每个光口各从两颗芯片接入一路 200G，合成 400G。48 个光口的单向标称速率合计 19.2 Tbit/s。",
    [0,boardY+6,0], [0,liquid ? 151 : 123,0], [liquid ? 88 : 72,14,0],
    liquid ? "各接 128 路 400G" : "各接 48 路 200G");
  add("cooling", liquid ? "冷板与液冷回路" : "散热器与导风板",
    liquid ? "从背面快接进水，先经过两组光模块冷板，再经过两组主芯片冷板和电源砖冷板，最后回水。光模块另一面靠风扇散热。管线位置为示意。"
      : "每颗交换芯片贴合一组散热器。图中用金属底座示意热量如何传到平行鳍片，导风板引导气流穿过鳍片。",
    [0,boardY+20,0], [0,liquid ? 321 : 261,0], liquid ? [-88,24,0] : [-72,48,0],
    liquid ? "光模块、芯片、电源砖" : "两组平行鳍片");
  add("bus", "高速连接与理线架",
    "两颗芯片分别接入同一组光口。图中用成束的飞线和导轨示意连接关系，线束条数和路径不代表实际布线。",
    [0,boardY+2,0], [0,liquid ? 115 : 88,0], liquid ? [-155,116,-409] : [-147,36,169],
    "双路汇入同一组光口");
  add("network", liquid ? "OSFP-RHS 光口笼组" : "QSFP-DD 光口与接口板",
    liquid ? "背面 16 列、8 行，共 128 个 800G 光口。端口自上而下、从左到右编号，每个端口同时接两颗互联芯片。"
      : "正面三排共 48 个 400G 光口。翻到内侧可看金属笼位、插接端和接口板。",
    [0,mid,-intake*front], [0,0,liquid ? -201 : 172], liquid ? [107.5,90.5,-8] : [-82.35,27.7,4],
    liquid ? "128 口 · 每口 2 × 400G" : "48 口 · 每口 2 × 200G", -intake);
  add("management", liquid ? "MPU310 独立主控" : "管理板与 CPU 扣卡",
    liquid ? "独立主控负责协议处理、路由运算、系统配置和运行监控。前面板提供 USB、ETH 管理口和 Console 口。"
      : "管理 CPU 经两路 PCIe x1 分别连接两颗交换芯片。管理板、CPU 底板和扣卡与风扇同侧安装。",
    liquid ? [-231,146,front] : [187.5,mid,-front], [liquid ? -181 : 152,liquid ? 52 : 0,intake*91],
    liquid ? [0,40,18] : [16.5,14,-12], "控制与监测", intake);
  add("fans", liquid ? "前置风扇墙" : "后置风扇墙",
    liquid ? "6 个风扇模块按 5+1 备份。空气从前部风扇侧进入，从后部光口侧排出，为光模块底面和其他器件散热。"
      : "4 个风扇模块沿机箱纵向送风。按装配配置，端口侧可进风或出风。",
    [0,mid,intake*front], [0,0,intake*(liquid ? 219 : 138)],
    liquid ? [108,54,16] : [-39.2,0,-16], liquid ? "6 个风扇 · 前进后出" : "4 个风扇 · 纵向风道", intake);
  add("power", liquid ? "直流供电与电源砖" : "双电源与转接板",
    liquid ? "机柜电源框经母排向设备供电。背面鸭嘴连接器接入 54 V 直流电，内部电源砖由冷板散热。"
      : "两个电源在后面板同一侧上下叠放，提供 1+1 冗余。电源通过转接板和铜排向设备供电。",
    liquid ? [-228,0,0] : [-187.5,mid,-front], [-185,liquid ? 20 : 0,-86],
    liquid ? [-7,167,-557] : [-15.5,16.8,-12], liquid ? "54 V 直流输入" : "上下叠放 · 1+1 冗余", -1);
  // On the bench the camera looks in from above, so pin the exposed
  // cage wall instead of trying to see through the optical cold fingers.
  if (liquid) {
    sections.network.userData.inside = [1.33,-.655,.68];
    sections.fans.userData.inside = [1.08,1.05,-.55];
    sections.cooling.userData.coupling = [dm(linkFace.water[0]),1.25,-dm(front+25)];
  } else {
    sections.power.userData.inside = [-.1,.30,2.06];
  }
  enclosure(root, kit, envelopes[model]);
  addFabricPanels(model, sections, resources);
  switchBoard(sections, kit, liquid);
  opticalBank(sections.network, kit, liquid);
  harness(sections.bus, kit, liquid);
  if (liquid) liquidLoop(sections.cooling, kit);
  serviceModules(sections, kit, liquid);
  kit.flush();
  return root;
}

// These anchors are local to the movable part, including the rear service
// faces. The viewer ray-tests them again after every camera or slider move.
export function fabricCallouts(parts, rear=false, exterior=false) {
  const pins = [];
  for (const part of parts) {
    const { anchor, inside, coupling, panelSide, label, sub } = part.userData;
    if (!anchor) continue;
    const quickConnect = exterior && rear && coupling;
    if (exterior && !quickConnect && panelSide !== (rear ? -1 : 1)) continue;
    const point = new THREE.Vector3(...(quickConnect || (!exterior && inside) || anchor));
    const dx = point.x + part.position.x - (exterior ? 0 : .68*(point.z+part.position.z));
    pins.push({
      anchor:part, point, jump:{part}, side:Number(rear ? dx < 0 : dx > 0),
      title:quickConnect ? "液冷快接" : label, sub:quickConnect ? "一对供回水口" : sub,
    });
  }
  return pins;
}

export function fabricSwitchCallouts(focus) {
  return focus.children.filter(o => o.userData.switchPin).map(anchor => {
    const { point, title, sub } = anchor.userData.switchPin;
    return {anchor, point:new THREE.Vector3(...point), title, sub};
  });
}
