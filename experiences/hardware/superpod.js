import * as THREE from "three";
import { buildBank, envelopes, faceDepth, rearDepth } from "./cabinet-bank.js";
import { drawDiagram } from "./diagram-kit.js";
import { addInstancedBoxes, disposeGroup } from "./level-builders.js";
import { rackDevices, slotCenter } from "./superpod-catalog.js";

const rackName = (spec, type) => type === "compute" ? "计算柜" : spec.fabricName;
const serial = n => String(n + 1).padStart(2, "0");
const bladeType = { cpu: "CPU", npu: "NPU", io: "共享 IO" };
const slotName = ({ at, size }, unit) => (size > 1 ? at + "–" + (at + size - 1) : at) + " " + unit;

export function buildSuperpod(spec, resources, selected = null) {
  const { root, row, releaseTray } = buildBank(spec, resources, selected);
  const { width, height, depth, wings, middle } = spec;
  root.scale.setScalar(selected ? .007 : .002);
  const devices = selected ? rackDevices(spec, selected.type) : [];
  const highlights = new THREE.Group();
  root.add(highlights);
  // A single picking volume per cabinet keeps vents and recessed panels
  // selectable without raycasting thousands of tiny ports.
  const pickMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const pickMesh = addInstancedBoxes(root, pickMat,
    row.map(r => [r.x, height / 2, 0, width, height, depth]), resources.unitBox);
  pickMesh.userData.ownMat = true;
  pickMesh.name = "cabinet-pick";
  const label = (instanceId, title, sub, point, side) =>
    ({ anchor: root, object: pickMesh, instanceId, title, sub, point, side });

  return {
    key: spec.key, spec, root, selected, devices, targets: [pickMesh],
    blade:spec.key==="atlas-950" && selected?.type==="compute"?"npu":undefined,
    device: null,
    unmount(index, kind="npu") {
      const slot = devices[index].slots.find(s=>s.part==="node" || s.part===kind);
      releaseTray(slot);
      highlights.visible=false;
      const [height,,depth] = envelopes[slot.part];
      return {
        origin: new THREE.Vector3(0,slotCenter(spec,slot)-height/2,faceDepth(spec)-depth/2).multiplyScalar(.01),
        scale: root.scale.x*100,
      };
    },
    selectDevice(index) {
      disposeGroup(highlights);
      this.device = devices[index] ?? null;
      if (!this.device) return;
      const frames = [];
      for (const slot of this.device.slots) {
        const cy = slotCenter(spec, slot);
        const z = faceDepth(spec) + 32;
        const w = slot.part === "lingqu" ? 481 : 531;
        const h = slot.size * spec.pitch - 5;
        for (const side of [-1, 1]) {
          frames.push([side * w / 2, cy, z, 8, h, 5]);
          frames.push([0, cy + side * h / 2, z, w + 8, 5, 5]);
        }
      }
      addInstancedBoxes(highlights, resources.deployMats.weight, frames, resources.unitBox);
    },
    pick(hit) {
      if (!hit) return null;
      if (selected) {
        if (hit.face.normal.z !== 1) return null;
        const point = root.worldToLocal(hit.point.clone());
        if (Math.abs(point.x) > 268) return null;
        const device = devices.findIndex(({ slots }) => slots.some(slot =>
          slot.part !== "io" && Math.abs(slotCenter(spec,slot) - point.y) < spec.pitch * slot.size / 2
        ));
        if (device === -1) return null;
        const item = devices[device];
        const blade = item.slots.find(slot=>Math.abs(slotCenter(spec,slot)-point.y)<slot.size*spec.pitch/2).part;
        const name = item.label+(bladeType[blade]?" · "+bladeType[blade]+" 刀片":"");
        return {device, blade, hoverText:name+(item===this.device?selected.type==="compute"?" · 抽出":" · 取消定位":" · 定位")};
      }
      const rack = row[hit.instanceId];
      return { rack, hoverText: rackName(spec,rack.type) + " " + serial(rack.index) + " · 查看单柜" };
    },
    annotations(rear) {
      const z = (rear ? -1 : 1) * depth / 2;
      if (!selected) {
        return [[0, wings], [wings, middle], [wings + middle, wings]].map(([first, count]) => {
          const index = first + Math.floor(count / 2);
          const { type, x } = row[index];
          const item = label(index, rackName(spec, type) + " × " + count, "",
            new THREE.Vector3(x - width * .46, height, z));
          item.crown = type;
          return item;
        });
      }
      const parts = spec[selected.type];
      const pin = (name, nth, title, sub, side, x = 177, dy = 0) => {
        const slot = parts.filter(p => p.part === name)[nth];
        const dx = (side ? 1 : -1) * (rear ? -1 : 1);
        const panel = rear ? rearDepth(spec, selected.type, name) - 14 : faceDepth(spec) + 14;
        const point = new THREE.Vector3(dx * x, slotCenter(spec,slot) + dy, panel);
        return label(0, title, sub, point, side);
      };
      const a5 = spec.key === "atlas-950";
      if (this.device && !rear) {
        const { slots, label: name } = this.device;
        return slots.map(slot => {
          const side = slot.part === "npu" ? 1 : 0;
          const point = new THREE.Vector3(side ? 118 : -118, slotCenter(spec,slot), faceDepth(spec) + 14);
          const title = bladeType[slot.part] ? bladeType[slot.part] + " 刀片" : name;
          const shared = slot.part === "io" ? " · 供 4 个节点共用" : "";
          const pin=label(0, title, slotName(slot,spec.unit) + shared, point, side);
          if(selected.type==="compute"&&slot.part!=="io")pin.jump={device:devices.indexOf(this.device),blade:slot.part};
          return pin;
        });
      }
      if (selected.type === "fabric") {
        return a5 ? [
          pin("power", 0, "电源框", "6 个电源模块", 0),
          pin("link", 2, "灵衢互联设备 × 4", rear ? "共 512 个光口" : "每台 6 个风扇", 1, 107, 53),
          rear ? pin("link", 0, "液冷快接", "每台 1 对供回水口", 0, 229, 48)
            : pin("blank", 1, "假面板", "封闭空余槽位", 0),
        ] : [
          pin("power", 0, "电源框", "12 个电源模块", 0),
          pin("lingqu", 9, "LingQu 630 V1 × 14", rear ? "每台 4 个风扇" : "每台 48 个光口", 1, 97),
          ...(rear ? [] : [
            pin("guide", 1, "理线框 × 7", "每个占 1U", 0),
            pin("ge", 0, "GE 交换机", "3U · 可选", 1),
          ]),
        ];
      }
      if (!a5) return [
        pin("power", 1, "主电源框与扩展框", "共 24 个电源模块", 0),
        ...(rear ? [
          pin("node", 2, "参数面 · PIC8", "右上方 8 个光口", 1, 141.5, 84),
          pin("node", 2, "灵衢 · PIC1–7", "每节点 7 × 8 个光口", 1, 62.5, -84),
          pin("node", 0, "液冷接口", "6 对供回水口", 0, 242, 65),
        ] : [
          pin("node", 3, "8U 计算节点 × 4", "单节点 8 个模组", 1),
          pin("ge", 0, "GE 交换机", "31U · 可选", 0),
          pin("node", 0, "前置风扇", "每节点 3 排 × 5 个", 1, 164, 44),
        ]),
      ];
      return [
        pin("power", 1, "电源框 × 3", "共 18 个电源模块", 0),
        ...(rear ? [pin("npu", 4, "灵衢互联刀片 × 4", "后插 · 每片 2 个平面", 1, 135)] : [
          pin("cpu", 5, "CPU 计算刀片 × 8", "单片 2 颗鲲鹏 950", 1),
          pin("npu", 4, "NPU 计算刀片 × 8", "单片 8 颗 950DT", 0),
          pin("io", 0, "灵衢 IO 转换刀片 × 2", "13、27 OU", 1),
        ]),
      ];
    },
  };
}

export function renderSuperpod($, pod, focus) {
  const { spec, selected } = pod;
  const { height, width, depth, units, unit, fabricName, wings, middle, chip } = spec;
  const a5 = spec.key === "atlas-950";
  const type = selected?.type ?? "row";
  const compute = type === "compute";
  const capacity = a5 ? "1,024" : "384";
  const total = wings * 2 + middle;
  const role = selected ? rackName(spec,type) + " " + serial(selected.index) : "整组机柜";
  const name = a5 ? "Atlas 950" : "Atlas 900 A3";
  const title = selected ? name + " · " + role : spec.name;
  const cooling = a5 ? "计算柜和灵衢互联柜都采用液冷。" : "计算柜采用液冷，总线设备柜采用风冷。";
  const intro = a5
    ? "每个计算柜有 8 块 NPU 计算刀片，每块搭载 8 颗 950DT。"
    : "每个计算柜有 4 台 8U 计算节点，每台搭载 8 个昇腾 910 模组。";
  const interconnect = a5
    ? "每个灵衢互联柜有 4 台互联设备，连接各计算柜背面的灵衢互联刀片。"
    : "每个总线设备柜配置 14 台 LingQu 630 V1。图中采用 1U 理线框配置。";
  $("#title").textContent = title;
  $("#formfactor").textContent = selected ? units + unit + " · " + (a5 || compute ? "液冷" : "风冷") : capacity + " 卡 · " + total + " 柜";
  $("#description").textContent = !selected
    ? "中间 " + middle + " 个" + fabricName + "连接两侧各 " + wings + " 个计算柜。" + cooling
    : compute ? intro + (a5 ? "可分别抽出同一逻辑节点的 CPU 刀片和 NPU 刀片。" : "正面是风扇和硬盘，灵衢光口位于背面。") : interconnect;
  const rows = !selected ? [
    ["计算柜", 2 * wings + " × " + units + unit], [fabricName, middle + " × " + units + unit],
    [chip, capacity + " 颗"], ["单柜算力芯片", a5 ? "8 × 8 = 64" : "4 × 8 = 32"],
  ] : compute ? (a5 ? [
    ["CPU 刀片", "8 × 2 颗"], ["NPU 刀片", "8 × 8 颗"], ["IO 转换刀片", "2 块"], ["后插互联刀片", "4 块"],
  ] : [
    ["计算节点", "4 × 8U"], ["NPU 模组", "32 个"], ["起始柜位", "5 / 15 / 23 / 33 U"], ["电源模块", "24 个"],
  ]) : (a5 ? [
    ["灵衢互联设备", "4 台"], ["800G 光口", "512 个"], ["电源模块", "6 个"], ["整组互联设备", "16 台"],
  ] : [
    ["LingQu 630 V1", "14 × 2U"], ["理线框", "7 × 1U"], ["每台光口", "48 个"], ["整组总线设备", "56 台"],
  ]);
  $("#facts").innerHTML = rows.map(([k,v]) => "<div><small>" + k + "</small><b>" + v + "</b></div>").join("");
  $("#boundary").textContent = "单柜高 × 宽 × 深为 " + [height, width, depth].join(" × ") +
    " mm。图中省略可选柜门。" + (a5 ? "刀片位置按 950 白皮书表 4-6。整排位置和接口间距为示意，背面省略管线和供电母排。"
      : "柜位按 900 A3 白皮书图 4-2、5-2，选装 GE 交换机，管路和线缆省略。");
  $("#source").href = spec.source;
  $("#source").textContent = spec.sourceLabel + " ↗";
  const suffix = pod.resume ? " " + serial(pod.resume.rack) : "";
  $("#next").textContent = !selected ? "查看计算柜" + suffix + " →" : "返回整排";
  $("#previous").textContent = type === "fabric" ? "查看计算柜" : "查看" + fabricName;
  $("#stagecode").textContent = name + " / " + role;
  $("#stepnote").textContent = selected ? "点击柜面或用「柜内定位」查看设备。" : "点击任一机柜，放大查看柜内结构。";
  $("#status").textContent = title;
  $("#rack-fabric-name").textContent = fabricName;
  $("#rearview").hidden = false;
  $("#rearview").textContent = "背面";
  $("#wikilinks").replaceChildren();
  const nodes = [
    { id: "row", label: "整组机柜", sub: total + " 柜 · " + capacity + " 颗" + chip, role: "paper" },
    { id: "compute", label: "计算柜", sub: intro, role: "gold" },
    { id: "fabric", label: fabricName, sub: interconnect, role: "sage" },
  ];
  drawDiagram($("#diagram"), {
    title: "从整排到单柜", nodes, selected: { id: type }, onPick: focus,
  });
}

export function locateDevice($, pod, index) {
  pod.selectDevice(index);
  $("#rack-device").value = String(index);
  if (!pod.device) {
    $("#stepnote").textContent = "点击柜面或用「柜内定位」查看设备。";
    return;
  }
  const text = pod.device.slots.map(slot =>
    ((bladeType[slot.part] || "") + " " + slotName(slot, pod.spec.unit)).trim()
  );
  $("#stepnote").textContent = text.join(" · ");
}
