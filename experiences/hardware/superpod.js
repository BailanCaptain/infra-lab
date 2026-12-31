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
  const opaqueTargets = selected ? [...root.children] : null;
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

  // In single-cabinet mode, build thin face-mounted picking plates right at
  // the exposed front/rear mounting planes (checked against opaqueTargets for
  // physical cabinet occlusion) so oblique rays never parallax-shift into
  // adjacent 1OU blades or select hidden blades through solid cabinet walls.
  const slotEntries = [];
  const uniqueSlots = [];
  const slotBoxes = [];
  if (selected) {
    const seenSlots = new Set();
    for (const [deviceIndex, item] of devices.entries()) {
      for (const slot of item.slots) {
        const key = `${slot.part}:${slot.at}`;
        if (seenSlots.has(key)) continue;
        seenSlots.add(key);
        const cy = slotCenter(spec, slot);
        const h = slot.size * spec.pitch;
        const plateH = Math.max(12, h - 1.5);
        const w = slot.part === "lingqu" ? 482 : 534;
        const zFront = faceDepth(spec);
        const hasRearL1 = spec.key === "atlas-950" && selected.type === "compute";
        const zRear = hasRearL1
          ? zFront - envelopes[slot.part][2]
          : rearDepth(spec, selected.type, slot.part);
        const czFull = (zFront + zRear) / 2;
        const dzFull = Math.max(40, Math.abs(zFront - zRear));
        const entry = { deviceIndex, item, slot, cy, h, zFront, zRear, hasRearL1, center: [0, cy, czFull], size: [w + 8, h, dzFull] };
        uniqueSlots.push(entry);
        slotEntries.push(entry);
        slotBoxes.push([0, cy, zFront + 5, w, plateH, 10]);
        if (!hasRearL1) {
          slotEntries.push(entry);
          slotBoxes.push([0, cy, zRear - 5, w, plateH, 10]);
        }
      }
    }
  }
  const slotPickMesh = slotBoxes.length ? addInstancedBoxes(root, pickMat, slotBoxes, resources.unitBox) : null;
  if (slotPickMesh) slotPickMesh.name = "cabinet-slot-pick";

  let rearL1PickMesh = null;
  const rearL1Boxes = [];
  const rearL1Hover = [];
  if (selected && spec.key === "atlas-950" && selected.type === "compute") {
    const zBack = rearDepth(spec, "compute", "npu");
    for (const dx of [-135, -45, 45, 135]) {
      rearL1Boxes.push([dx, height / 2, zBack - 8, 78, 1018, 14]);
      rearL1Hover.push([dx, height / 2, zBack + 180, 86, 1024, 386]);
    }
    rearL1PickMesh = addInstancedBoxes(root, pickMat, rearL1Boxes, resources.unitBox);
    if (rearL1PickMesh) rearL1PickMesh.name = "cabinet-rear-l1-pick";
  }
  const pickTargets = selected ? [rearL1PickMesh, slotPickMesh].filter(Boolean) : [pickMesh];
  const label = (instanceId, title, sub, point, side) =>
    ({ anchor: root, object: pickMesh, instanceId, title, sub, point, side });

  return {
    key: spec.key, spec, root, selected, devices, targets: [pickMesh], pickTargets,
    opaqueTargets, opaqueOcclusionPadding: 0.26,
    blade:spec.key==="atlas-950" && selected?.type==="compute"?"npu":undefined,
    device: null,
    unmount(index, kind="npu") {
      const slot = devices[index].slots.find(s=>s.part==="node" || s.part===kind || selected.type==="fabric");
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
        const z = faceDepth(spec) + 18;
        const w = slot.part === "lingqu" ? 482 : 532;
        const h = slot.size * spec.pitch - 4;
        for (const side of [-1, 1]) {
          frames.push([side * w / 2, cy, z, 4.2, h, 3.2]);
          frames.push([0, cy + side * h / 2, z, w + 4.2, 3.6, 3.2]);
        }
      }
      addInstancedBoxes(highlights, resources.deployMats.weight, frames, resources.unitBox);
    },
    formatEntryPick(entry) {
      const { deviceIndex, item, slot, center, size } = entry;
      const blade = slot.part;
      const unitSlot = slotName(slot, spec.unit);
      if (blade === "io") {
        const groupStartIdx = Math.floor(deviceIndex / 4) * 4;
        const groupStart = groupStartIdx + 1;
        return {
          device: deviceIndex,
          groupStartIdx,
          blade: "io",
          extract: false,
          hoverText: `共享 IO 转换刀片 (${unitSlot}) · 逻辑节点 ${groupStart}–${groupStart + 3} 共用 · 点击定位`,
          hoverBox: { anchor: root, center, size },
        };
      }
      const name = item.label + (bladeType[blade] ? " · " + bladeType[blade] + " 刀片" : "") + ` (${unitSlot})`;
      return {
        device: deviceIndex,
        blade,
        extract: true,
        hoverText: name + " · 单击抽出拆解 →",
        hoverBox: { anchor: root, center, size },
      };
    },
    formatRearL1Pick(idx) {
      const [cx, cy, cz, sx, sy, sz] = rearL1Hover[idx];
      return {
        rearInterconnect: idx + 1,
        hoverText: `后插灵衢互联刀片 ${idx + 1} · 8 组 × 4 个灵衢光口（点击切回正面选计算刀片）`,
        hoverBox: { anchor: root, center: [cx, cy, cz], size: [sx, sy, sz] },
      };
    },
    pickOpaquePoint(worldPoint) {
      if (!selected || !worldPoint) return null;
      const p = root.worldToLocal(worldPoint.clone());
      if (Math.abs(p.x) > 270) return { blocked: true };
      if (rearL1PickMesh) {
        const zBack = rearDepth(spec, "compute", "npu");
        if (p.z <= zBack + 20) {
          const dxs = [-135, -45, 45, 135];
          const idx = dxs.findIndex(dx => Math.abs(p.x - dx) <= 42 && Math.abs(p.y - height / 2) <= 512);
          return idx >= 0 ? this.formatRearL1Pick(idx) : { blocked: true };
        }
      }
      for (const entry of uniqueSlots) {
        if (Math.abs(p.y - entry.cy) <= entry.h / 2) {
          const onFront = Math.abs(p.z - entry.zFront) <= 34;
          const onRear = !entry.hasRearL1 && Math.abs(p.z - entry.zRear) <= 34;
          if (onFront || onRear) return this.formatEntryPick(entry);
        }
      }
      return { blocked: true };
    },
    pick(hit) {
      if (!hit) return null;
      if (selected) {
        if (rearL1PickMesh && hit.object === rearL1PickMesh) {
          return this.formatRearL1Pick(hit.instanceId ?? 0);
        }
        const entry = hit.object === slotPickMesh ? slotEntries[hit.instanceId] : null;
        return entry ? this.formatEntryPick(entry) : null;
      }
      const rack = row[hit.instanceId];
      if (!rack) return null;
      return {
        rack,
        hoverText: rackName(spec,rack.type) + " " + serial(rack.index) + " · 单击放大单柜 →",
        hoverBox: { anchor: root, center: [rack.x, height / 2, 0], size: [width + 14, height + 14, depth + 14] },
      };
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
      if (this.device && (!rear || selected.type==="fabric")) {
        const { slots, label: name } = this.device;
        return slots.map(slot => {
          const side = slot.part === "npu" ? 1 : 0;
          const point = new THREE.Vector3(side ? 118 : -118, slotCenter(spec,slot),
            rear ? rearDepth(spec,selected.type,slot.part)-14 : faceDepth(spec)+14);
          const title = bladeType[slot.part] ? bladeType[slot.part] + " 刀片" : name;
          const shared = slot.part === "io" ? " · 供 4 个节点共用" : "";
          const pin=label(0, title, slotName(slot,spec.unit) + shared, point, side);
          if(slot.part!=="io")pin.jump={device:devices.indexOf(this.device),blade:slot.part};
          return pin;
        });
      }
      if (selected.type === "fabric") {
        if (spec.key === "atlas-800i-a3") return [
          pin("lingqu", 9, "LingQu 630 V1 × 14", rear ? "风扇与双电源" : "每台 48 个光口", 1, 97),
          rear ? pin("lingqu", 4, "管理板", "与电源分列两侧", 0, 188)
            : pin("guide", 4, "理线框 × 14", "每台上方预留 1U", 0),
        ];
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
          pin("npu", 4, "NPU 计算刀片 × 8", spec.componentModel==="ascend-950pr"?"单片 8 个模组位":"单片 8 颗 950DT", 0),
          pin("io", 0, "灵衢 IO 转换刀片 × 2", "13、27 OU", 1),
        ]),
      ];
    },
  };
}

export function renderSuperpod($, pod, focus) {
  const { spec, selected } = pod;
  const pr = spec.componentModel === "ascend-950pr";
  const { height, width, depth, units, unit, fabricName, wings, middle, chip } = spec;
  const a5 = spec.key === "atlas-950";
  const type = selected?.type ?? "row";
  const compute = type === "compute";
  const capacity = a5 ? "1,024" : "384";
  const total = wings * 2 + middle;
  const role = selected ? rackName(spec,type) + " " + serial(selected.index) : "整组机柜";
  const example = spec.key === "atlas-800i-a3";
  const name = a5 ? "Atlas 950" : example ? "800I A3" : "Atlas 900 A3";
  const title = selected ? name + " · " + role : spec.name;
  const cooling = a5 ? "计算柜和灵衢互联柜都采用液冷。" : "计算柜采用液冷，总线设备柜采用风冷。";
  const intro = pr ? "950PR 仅采用芯片参数，机柜和刀片沿用 Atlas 950 作示意。" : a5
    ? "每个计算柜有 8 块 NPU 计算刀片，每块搭载 8 颗 950DT。"
    : example ? "每柜示例安装 3 台 10U 服务器。" : "每个计算柜有 4 台 8U 计算节点，每台搭载 8 个昇腾 910 模组。";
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
    ["LingQu 630 V1", "14 × 2U"], ["理线框", example ? "14 × 1U" : "7 × 1U"], ["每台光口", "48 个"], ["整组总线设备", "56 台"],
  ]);
  $("#facts").innerHTML = rows.map(([k,v]) => "<div><small>" + k + "</small><b>" + v + "</b></div>").join("");
  $("#boundary").textContent = example
    ? "按 800I A3 白皮书图 2-1 的 7 平面组网，示例每平面在本柜放 2 台。42U 柜数、理线框及柜位仅作教学示意。"
    : "单柜高 × 宽 × 深为 " + [height, width, depth].join(" × ") + " mm。省略可选柜门。" +
      (a5 ? "950 白皮书表 4-6、5-15 与第 10、11 章。互联设备具体柜位、管线与接口间距为示意。"
      : "900 A3 白皮书图 4-2、5-2。选装 S5736-S48T4XC，管线为示意。");
  if (pr) $("#boundary").textContent += "此处不代表已发布的 950PR 整机配置。";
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
    { id: "row", code: "00", label: "超节点整组机柜", sub: total + " 柜 · " + capacity + " 颗" + chip, role: "paper" },
    { id: "compute", code: "01", label: "单座计算柜", sub: intro, role: "gold" },
    { id: "fabric", code: "01", label: fabricName, sub: interconnect, role: "sage" },
    {
      id: "level:1",
      code: "02",
      label: a5 ? "抽出 1 OU 计算刀片" : "抽出 8U 液冷计算节点",
      sub: a5 ? "可分别抽出配对的 NPU 刀片与鲲鹏 CPU 刀片" : "前部三排风扇与盘位，背面灵衢 PIC 总线板",
      role: "copper",
    },
    {
      id: "level:2",
      code: "03",
      label: "展开内部主板与液冷",
      sub: a5 ? "四组 2P 双模组与共用液冷散热器" : "A2、A1 两个 NPU 抽屉与下层 K 抽屉",
      role: "sage",
    },
    {
      id: "level:3",
      code: "04",
      label: "NPU 模组与冷板拆解",
      sub: pr ? "950PR 芯片示意 · 128 GB 高速内存" : a5 ? "单颗 950DT HiAM 模组 · 96 GB 高速内存" : "对置昇腾 910 模组与抽屉共用液冷板",
      role: "gold",
    },
    {
      id: "level:4",
      code: "05",
      label: "芯片封装与晶粒 (Die)",
      sub: a5 ? `2 颗计算晶粒 + 2 颗通信晶粒 + ${pr ? 8 : 4} 个内存模块` : "双逻辑设备计算区、HBM 与片上数据流",
      role: "violet",
    },
  ];
  const fabric = type === "fabric";
  const path = fabric ? [
    ...nodes.slice(0,3),
    { id:"level:1", code:"02", label:a5?"抽出 LingQu 550L Box":"抽出 LingQu 630 V1",
      sub:a5?"5OU · 背面 128 个 OSFP-RHS 光口":"2U · 正面 48 个 QSFP-DD 光口",role:"copper" },
    { id:"level:2", code:"03", label:"展开内部结构", sub:a5?"双互联芯片、冷板与风扇":"双交换芯片、散热器与双电源",role:"sage" },
  ] : nodes;
  drawDiagram($("#diagram"), {
    title: fabric?"从互联柜到交换芯片":"从超节点整列到晶粒 · 点击直达", nodes:path, selected: { id: type }, onPick: focus,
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
