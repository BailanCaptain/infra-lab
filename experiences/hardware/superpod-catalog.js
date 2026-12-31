// Rack positions are measured upwards from the lowest mounting slot, starting
// at 1. Dimensions are in mm. Keep 19-inch U and OpenU distinct.
// Full reference list, editions and limitations: docs/hardware-models.md.
const slots = (part, size, ...starts) => starts.map(at => ({ part, at, size }));
const sorted = (...sections) => sections.flat().sort((a, b) => a.at - b.at);

export const SUPERPODS = {
  // Atlas 900 A3 SuperPoD WP 07, figs. 1-1, 4-1, 4-2 and 5-2 (the
  // variant with 1U cable managers and both optional GE switches).
  "atlas-900-a3": {
    key: "atlas-900-a3", componentModel: "atlas-800i-a3", name: "Atlas 900 A3 SuperPoD", chip: "昇腾 910",
    width: 600, height: 2250, depth: 1150, units: 47, pitch: 44.45, unit: "U",
    wings: 6, middle: 4, fabricName: "总线设备柜",
    source: "https://e.huawei.com/cn/documents/products/computing/c6e81925d3cf4673a44a687d03a0d6d7",
    sourceLabel: "900 A3 白皮书 · 图 1-1、4-2、5-2",
    productUrl: "https://e.huawei.com/cn/products/computing/ascend/atlas-900-a3-superpod",
    compute: sorted(
      slots("blank", 1, 1, 2, 3, 4, 13, 14, 32, 41),
      slots("node", 8, 5, 15, 23, 33),
      slots("ge", 1, 31),
      slots("power", 3, 42, 45),
    ),
    fabric: sorted(
      slots("blank", 1, 1, 2, 4, 5, 6, 7, 8, 9),
      slots("ge", 1, 3),
      slots("lingqu", 2, 10, 13, 15, 18, 20, 23, 25, 28, 30, 33, 35, 38, 40, 43),
      slots("guide", 1, 12, 17, 22, 27, 32, 37, 42),
      slots("power", 3, 45),
    ),
  },
  // Atlas 950 SuperPoD 1024 configuration. WP 01, tables 4-6, 4-7 and
  // 5-15. Blank / management trim and rear features are illustrative.
  "atlas-950": {
    key: "atlas-950", componentModel: "ascend-950dt", name: "Atlas 950 SuperPoD", chip: "昇腾 950DT",
    width: 600, height: 2250, depth: 1400, units: 44, pitch: 48, unit: "OU",
    wings: 8, middle: 4, fabricName: "灵衢互联柜",
    source: "https://www.hiascend.com/hardware/cluster?tag=900ai",
    sourceLabel: "昇腾官网 · Atlas 950 液冷超节点",
    bladeUrl: "https://www.hiascend.com/activities/dynamic-news/20260918-2",
    paperCopy: "https://www.scribd.com/document/1094064499/Atlas-950-SuperPoD-%E8%B6%85%E8%8A%82%E7%82%B9-%E6%8A%80%E6%9C%AF%E7%99%BD%E7%9A%AE%E4%B9%A6-1-pdf",
    compute: sorted(
      slots("blank", 2, 1, 3, 5, 7, 9, 11, 32, 34, 37),
      slots("management", 1, 36),
      slots("io", 1, 13, 27),
      slots("cpu", 1, 14, 15, 16, 17, 28, 29, 30, 31),
      slots("npu", 1, 18, 19, 20, 21, 23, 24, 25, 26),
      slots("guide", 1, 22),
      slots("power", 2, 39, 41, 43),
    ),
    fabric: sorted(
      slots("blank", 5, 1, 6, 31, 36),
      slots("link", 5, 11, 16, 21, 26),
      slots("blank", 2, 41),
      slots("power", 2, 43),
    ),
  },
};

// Atlas 800I A3 WP 07 fig. 2-1 describes a network, not an installation.
// Use the same 3 × 10U density as our standalone 42U teaching cabinet.
// Reserve a 1U cable space above each 2U LingQu 630 V1 chassis.
export const A3_EXAMPLE = {
  key: "atlas-800i-a3", name: "Atlas 800I A3 超节点",
  componentModel: "atlas-800i-a3", chip: "昇腾 910C",
  source: "https://e.huawei.com/cn/documents/products/computing/5f99170196404c5f90a7d0638c613652",
  sourceLabel: "800I A3 白皮书 · 图 1-3、2-1、4-2",
  productUrl: "https://e.huawei.com/cn/products/computing/ascend/atlas-800i-a3",
  // Cabinet pitch leaves clearance beside the 626 mm roof of cabinet-42u.glb.
  // A3 rows read their actual mount heights and front plane from that GLB.
  width: 640, height: 2000, depth: 1120, units: 42, pitch: 44.45, unit: "U",
  wings: 8, middle: 4, fabricName: "总线设备柜",
  compute: slots("server", 10, 1, 11, 21),
  fabric: sorted(
    slots("lingqu", 2, 1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34, 37, 40),
    slots("guide", 1, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42),
  ),
};

export function cabinetRow({ wings, middle, width }) {
  const total = wings * 2 + middle;
  return Array.from({ length: total }, (_, i) => {
    const bus = i >= wings && i < wings + middle;
    const index = bus ? i - wings : i < wings ? i : i - middle;
    return {
      type: bus ? "fabric" : "compute", index,
      x: (i - (total - 1) / 2) * width,
    };
  });
}

export function slotCenter(spec, { at, size }) {
  const base = spec.slotBase ?? (spec.height - spec.units * spec.pitch) / 2;
  return base + (at - 1 + size / 2) * spec.pitch;
}

// The second half of the 950 cabinet reverses the relative order of the
// CPU and NPU banks. Map by table 4-6, never by the closest physical slot.
export function rackDevices(spec, type) {
  const parts = part => spec[type].filter(s => s.part === part);
  if (type === "compute" && spec.key === "atlas-950") {
    const cpu = parts("cpu"), io = parts("io");
    return parts("npu").map((slot, i) => ({
      label: "逻辑节点 " + (i+1),
      slots: [cpu[i], slot, io[Math.floor(i / 4)]],
    }));
  }
  const compute = type === "compute";
  const name = compute ? "计算节点" : spec.key === "atlas-950" ? "灵衢互联设备" : "LingQu 630 V1";
  const kind = compute ? "node" : spec.key === "atlas-950" ? "link" : "lingqu";
  return parts(kind).map((slot, i) => ({ label: name + " " + (i + 1), slots: [slot] }));
}

// Hardware-only review links use one-based cabinet, device and module
// numbers, exactly as displayed. The two CPU labels retain the paper's
// zero-based numbering. Invalid inputs never index beyond the real rack.
export function podLocation(key, params) {
  const spec = SUPERPODS[key] ?? A3_EXAMPLE;
  const number = (field, max, fallback = 1) => {
    const n = Number(params.get(field));
    return Number.isInteger(n) && n >= 1 && n <= max ? n : fallback;
  };
  const fabric = params.get("rackView") === "fabric";
  const blade = fabric ? (key === "atlas-950" ? "link" : "lingqu")
    : key === "atlas-950" ? (params.get("blade") === "cpu" ? "cpu" : "npu") : undefined;
  const level = Math.min(number("level", 4, 0), fabric ? 2 : blade === "cpu" ? 3 : 4);
  if (!fabric && !level && !params.has("rack")) return null;
  const selected = {type:fabric?"fabric":"compute", index:number("rack", fabric ? spec.middle : spec.wings*2)-1};
  const devices = spec === A3_EXAMPLE && !fabric ? spec.compute : rackDevices(spec,selected.type);
  const index = number("device",devices.length)-1;
  const module = blade === "cpu" ? (params.get("processor")==="1"?2:1) : number("module",8);
  return {spec,selected,device:devices[index],index,level,module,blade,plane:number("plane",7)-1};
}
