import { paintWorkshop, PIXEL } from "./workshop-art.js";

export function registerCampusMap(PJ, host) {
  var WORLD_W = 1800;
  var WORLD_H = 1120;
  var HERO_RADIUS = 10;

  // 建筑剖面微缩模型紧致包围盒（用于居中展示框与平面导览精准投影）
  var DIORAMA_BOUNDS = {
    minX: 235,
    maxX: 1655,
    minY: -63,
    maxY: 1010,
    width: 1420,
    height: 1073,
    centerX: 945,
    centerY: 473.5
  };

  var ORIGIN_X = 920;
  var ORIGIN_Y = 290;
  var U_SPAN = 660;
  var V_SPAN = 570;
  var UPPER_Z = 148;

  var FONT_SANS = '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
  var FONT_MONO = '"JetBrains Mono", "Consolas", monospace';

  function lowerPt(u, v, z) {
    return {
      x: ORIGIN_X + (u * U_SPAN - v * V_SPAN),
      y: ORIGIN_Y + (u * U_SPAN + v * V_SPAN) * 0.5 - (z || 0)
    };
  }

  function upperPt(u, v, z) {
    return lowerPt(u, v, UPPER_Z + (z || 0));
  }

  function stairCenterPt(s) {
    // s: 0 (上层楼梯口) -> 1 (下层楼梯底)
    var v = 0.42 + s * 0.42;
    var z = UPPER_Z * (1 - s);
    return lowerPt(0.065, v, z);
  }

  // --------------------------------------------------------------------------
  // 双主题光学调色板（严格对齐 docs/DESIGN.md Porcelain 日间 / Basalt 夜间）
  // --------------------------------------------------------------------------
  var THEMES = {
    porcelain: {
      name: "porcelain",
      fallbackBg: "#F3F1EB",
      studioCenter: "#fffcf5",
      studioEdge: "#f7efe3",
      studioDot: "rgba(17, 19, 21, 0.055)",
      studioGuide: "rgba(17, 19, 21, 0.08)",
      dropShadowOuter: "rgba(17, 19, 21, 0.055)",
      dropShadowInner: "rgba(17, 19, 21, 0.12)",
      plinthSkirtL: "#AEA698",
      plinthSkirtR: "#9A9284",
      extBase: "#EAE6DD",
      extGrid: "rgba(110, 102, 90, 0.14)",
      extRoad: "#D5D0C5",
      extRoadDash: "rgba(255, 255, 255, 0.55)",
      extCurb: "#BDB6A8",
      wallTop: "#F2EDE3",
      wallL: "#DCD4C6",
      wallR: "#CFC6B6",
      wallInnerL: "#EAE4D8",
      wallInnerR: "#DFD8CA",
      floorLower: "#F4F0E7",
      floorLowerGrid: "rgba(145, 136, 122, 0.24)",
      floorCleanroom: "#27303D",
      floorCleanroomGrid: "rgba(92, 130, 178, 0.24)",
      woodTop: "#D9B07C",
      woodAlt: "#CFA36C",
      woodLine: "rgba(128, 86, 44, 0.30)",
      woodEdge: "#AE7F4C",
      woodUnder: "#8C633A",
      stairTop: "#E8DFCE",
      stairRiser: "#C4B9A6",
      stairGlow: "rgba(11, 135, 125, 0.55)",
      glassFill: "rgba(145, 212, 224, 0.26)",
      glassWallFill: "rgba(168, 222, 232, 0.22)",
      glassStroke: "#5C98A4",
      railTop: "#B88446",
      railPost: "#6E5A46",
      metalTop: "#CFD6DF",
      metalL: "#9AA5B4",
      metalR: "#7B8696",
      rackTop: "#3A4454",
      rackL: "#272F3C",
      rackR: "#1C222C",
      tealLight: "#49A89E",
      tealFrame: "#2B7A72",
      tealDark: "#1D5953",
      brassTop: "#E3B86A",
      brassL: "#BA8E40",
      brassR: "#8F6A2B",
      outline: "#343B46",
      shadowAlpha: 0.15,
      planterRim: "#DED6C8",
      moss: "#5B8E52",
      trunk: "#6F4E37",
      leafDark: "#4B7F45",
      leafMid: "#679F58",
      leafLight: "#89BE6F",
      leafHi: "#A6D686",
      leafStroke: "#396135",
      ink: "#111315",
      inkMuted: "#4E555E",
      pillBg: "rgba(252, 251, 249, 0.96)",
      pillBorder: "#CBC5B8",
      pillShadow: "rgba(17, 19, 21, 0.12)",
      minimapBg: "#F3F1EB",
      minimapBorder: "#DFDCD4",
      sem: {
        token: "#0B877D",
        weight: "#C07A10",
        kv: "#3658D8",
        hccl: "#8F3AB8",
        alert: "#E04F26"
      },
      semGlow: {
        token: "#2AD4C5",
        weight: "#F6B846",
        kv: "#6E8EFF",
        hccl: "#C975F5",
        alert: "#FF7852"
      }
    },
    basalt: {
      name: "basalt",
      fallbackBg: "#11151E",
      studioCenter: "#181E2B",
      studioEdge: "#0D1017",
      studioDot: "rgba(230, 232, 236, 0.055)",
      studioGuide: "rgba(230, 232, 236, 0.08)",
      dropShadowOuter: "rgba(0, 0, 0, 0.34)",
      dropShadowInner: "rgba(0, 0, 0, 0.56)",
      plinthSkirtL: "#141A24",
      plinthSkirtR: "#0D1119",
      extBase: "#141822",
      extGrid: "rgba(86, 106, 136, 0.16)",
      extRoad: "#171D28",
      extRoadDash: "rgba(154, 174, 204, 0.25)",
      extCurb: "#252F40",
      wallTop: "#2A3344",
      wallL: "#1D2432",
      wallR: "#151B26",
      wallInnerL: "#212938",
      wallInnerR: "#181F2B",
      floorLower: "#1B212D",
      floorLowerGrid: "rgba(104, 126, 160, 0.18)",
      floorCleanroom: "#111722",
      floorCleanroomGrid: "rgba(114, 147, 255, 0.22)",
      woodTop: "#5C432D",
      woodAlt: "#513A26",
      woodLine: "rgba(24, 15, 8, 0.45)",
      woodEdge: "#3E2C1C",
      woodUnder: "#281C12",
      stairTop: "#283244",
      stairRiser: "#1A212E",
      stairGlow: "rgba(56, 214, 196, 0.72)",
      glassFill: "rgba(88, 194, 214, 0.20)",
      glassWallFill: "rgba(92, 184, 218, 0.16)",
      glassStroke: "#46899D",
      railTop: "#B6864C",
      railPost: "#5D697E",
      metalTop: "#5D6A80",
      metalL: "#414C5E",
      metalR: "#2E3746",
      rackTop: "#2C3546",
      rackL: "#1D2430",
      rackR: "#141923",
      tealLight: "#3AB2A4",
      tealFrame: "#216A63",
      tealDark: "#154641",
      brassTop: "#D2A354",
      brassL: "#9E7634",
      brassR: "#735422",
      outline: "#0A0D12",
      shadowAlpha: 0.34,
      planterRim: "#3C4658",
      moss: "#2E5736",
      trunk: "#4C3525",
      leafDark: "#24492D",
      leafMid: "#35683D",
      leafLight: "#4B864F",
      leafHi: "#64A362",
      leafStroke: "#183320",
      ink: "#E6E8EC",
      inkMuted: "#939CA9",
      pillBg: "rgba(22, 26, 35, 0.96)",
      pillBorder: "#364154",
      pillShadow: "rgba(0, 0, 0, 0.50)",
      minimapBg: "#11151E",
      minimapBorder: "#273040",
      sem: {
        token: "#38D6C4",
        weight: "#F0B24A",
        kv: "#7293FF",
        hccl: "#CC7AFF",
        alert: "#FF6842"
      },
      semGlow: {
        token: "#7BF5E8",
        weight: "#FFD47F",
        kv: "#A8BEFF",
        hccl: "#E4A8FF",
        alert: "#FF9B7E"
      }
    }
  };

  function getPalette(theme) {
    return (theme === "basalt" || theme === "dark") ? THEMES.basalt : THEMES.porcelain;
  }

  // --------------------------------------------------------------------------
  // 精确标定八大工位与硬件坐标（全部由 lowerPt / upperPt 数学导出，零错位！）
  // --------------------------------------------------------------------------
  var SPAWN_PT = upperPt(0.88, 0.32);
  var SPAWN_POINT = { x: Math.round(SPAWN_PT.x), y: Math.round(SPAWN_PT.y), floor: "upper" };

  function makeZone(act, id, actLabel, name, shortName, subtitle, docCount, semantic, floor, machPt, watchPt, labelDy, labelDx) {
    var dy = typeof labelDy === "number" ? labelDy : 72;
    var dx = typeof labelDx === "number" ? labelDx : 0;
    return {
      act: act,
      id: id,
      actLabel: actLabel,
      name: name,
      shortName: shortName,
      subtitle: subtitle,
      docCount: docCount,
      semantic: semantic,
      floor: floor,
      x: Math.round(machPt.x),
      y: Math.round(machPt.y),
      labelX: Math.round(machPt.x + dx),
      labelY: Math.round(machPt.y - dy),
      labelBelow: dy < 0,
      watchX: Math.round(watchPt.x),
      watchY: Math.round(watchPt.y)
    };
  }

  var ZONES = [
    makeZone(1, "tokenizer-embedding", "第一幕", "分词与嵌入工坊", "分词与嵌入",
      "二层东翼 · UTF-8 / BPE 激光切分传送带与 [151,936×d] 词表矩阵库",
      4, "token", "upper", upperPt(0.80, 0.16), upperPt(0.78, 0.31), 143, 0),
    makeZone(2, "attention-moe", "第二幕", "注意力与 MoE 路由阵列", "注意力与 MoE",
      "二层中翼 · RoPE 相位盘、32Q:4KV 光学核与 8 专家刀片服务器弧",
      6, "hccl", "upper", upperPt(0.49, 0.17), upperPt(0.49, 0.32), 146, 0),
    makeZone(3, "lm-head-sampling", "第三幕", "词表投影与采样观测台", "投影与采样",
      "二层西翼 · lm_head Logits 频谱柱与 Top-k / Top-p 核采样穹顶",
      2, "token", "upper", upperPt(0.18, 0.17), upperPt(0.19, 0.32), 140, 0),
    makeZone(4, "prefill-sse-station", "第四幕", "双阶段对话与流式网关驿站", "首词与流式",
      "一层西楼梯底 · Prefill 并行矩阵轨 / Decode 单流轨与 TTFT·TPOT 监测",
      4, "token", "lower", lowerPt(0.14, 0.87), lowerPt(0.22, 0.77), 103, -22),
    makeZone(5, "paged-attention-plaza", "第五幕", "PagedAttention HBM 物理块池", "分页 KV 块池",
      "一层中庭 · 6 座 HBM3E 128-Token 晶匣阵列与 Block Table 交叉开关",
      6, "kv", "lower", lowerPt(0.46, 0.67), lowerPt(0.47, 0.51), 143, 0),
    makeZone(6, "ascend-davinci-core", "第六幕", "昇腾达芬奇 AI Core 芯片熔炉", "达芬奇 AI Core",
      "一层东翼 · 开盖硅晶圆 16×16×16 Cube 黄金矩阵核与 Vector / UB 流水线",
      7, "weight", "lower", lowerPt(0.87, 0.54), lowerPt(0.75, 0.58), 110, 30),
    makeZone(7, "hccl-ring-roundabout", "第七幕", "PD 分离与三级 Prefix Cache 超算机房", "PD 分离超算",
      "一层东南洁净机房 · Global Proxy · 液冷 P/D 机柜 · UCM 缓存与 RDMA 光纤桥",
      6, "hccl", "lower", lowerPt(0.90, 0.80), lowerPt(0.76, 0.81), -108, 16),
    makeZone(8, "coldstart-troubleshoot-hq", "第八幕", "冷启动显存塔与排障 NOC 指挥中心", "显存塔与 NOC",
      "一层南翼主控席 · 60.96 GiB 显存账本立柱、mspti 泳道台与 Rank 心跳墙",
      5, "alert", "lower", lowerPt(0.55, 0.94), lowerPt(0.54, 0.84), -76, -34)
  ];

  // 各类静态/动态硬件点位（集中定义，同时用于绘制与碰撞盒生成，杜绝错位）
  var PROPS_LAYOUT = {
    chiller: lowerPt(-0.095, 0.85),
    atriumTree: lowerPt(0.18, 0.56),
    hbmBanks: [
      { pt: lowerPt(0.34, 0.58), idx: 0 },
      { pt: lowerPt(0.34, 0.65), idx: 1 },
      { pt: lowerPt(0.34, 0.72), idx: 2 },
      { pt: lowerPt(0.58, 0.58), idx: 3 },
      { pt: lowerPt(0.58, 0.65), idx: 4 },
      { pt: lowerPt(0.58, 0.72), idx: 5 }
    ],
    blockTable: lowerPt(0.46, 0.65),
    davinci: lowerPt(0.87, 0.54),
    globalProxy: lowerPt(0.79, 0.72),
    prefillRack: lowerPt(0.89, 0.74),
    ucmTower: lowerPt(0.92, 0.84),
    decodeRack: lowerPt(0.84, 0.93),
    vramTower: lowerPt(0.41, 0.93),
    nocConsole: lowerPt(0.55, 0.94),
    rankBoard: lowerPt(0.65, 0.94)
  };

  // --------------------------------------------------------------------------
  // 顺行寻路拓扑图（1 -> 2 -> 3 -> 西侧12级阶梯 -> 4 -> 5 -> 6 -> 7 -> 8）
  // --------------------------------------------------------------------------
  function makeNode(id, pt, floor) {
    return { id: id, x: Math.round(pt.x), y: Math.round(pt.y), floor: floor };
  }

  var ROAD_NODES = [
    makeNode("u_entry",    upperPt(0.88, 0.32), "upper"),
    makeNode("u_act1",     upperPt(0.78, 0.31), "upper"),
    makeNode("u_e_mid",    upperPt(0.64, 0.32), "upper"),
    makeNode("u_act2",     upperPt(0.49, 0.32), "upper"),
    makeNode("u_w_mid",    upperPt(0.34, 0.32), "upper"),
    makeNode("u_act3",     upperPt(0.19, 0.32), "upper"),
    makeNode("stair_turn", upperPt(0.065, 0.34), "upper"),

    makeNode("stair_top",  stairCenterPt(0.00), "upper"),
    makeNode("stair_m1",   stairCenterPt(0.34), "stairs"),
    makeNode("stair_m2",   stairCenterPt(0.68), "stairs"),
    makeNode("stair_bot",  stairCenterPt(1.00), "lower"),

    makeNode("l_stair_out", lowerPt(0.12, 0.80), "lower"),
    makeNode("l_act4",      lowerPt(0.22, 0.77), "lower"),
    makeNode("l_nw_aisle",  lowerPt(0.30, 0.49), "lower"),
    makeNode("l_w_aisle",   lowerPt(0.26, 0.67), "lower"),
    makeNode("l_act5",      lowerPt(0.47, 0.51), "lower"),
    makeNode("l_ne_aisle",  lowerPt(0.66, 0.50), "lower"),
    makeNode("l_act6",      lowerPt(0.75, 0.58), "lower"),
    makeNode("l_e_aisle_n", lowerPt(0.65, 0.64), "lower"),
    makeNode("l_e_aisle_s", lowerPt(0.64, 0.79), "lower"),
    makeNode("l_door",      lowerPt(0.70, 0.79), "lower"),
    makeNode("l_act7",      lowerPt(0.76, 0.81), "lower"),
    makeNode("l_act8",      lowerPt(0.54, 0.84), "lower"),
    makeNode("l_sw_aisle",  lowerPt(0.38, 0.83), "lower")
  ];

  var ROAD_EDGES = [
    { from: "u_entry",     to: "u_act1",      w: 36 },
    { from: "u_act1",      to: "u_e_mid",     w: 36 },
    { from: "u_e_mid",     to: "u_act2",      w: 38 },
    { from: "u_act2",      to: "u_w_mid",     w: 38 },
    { from: "u_w_mid",     to: "u_act3",      w: 36 },
    { from: "u_act3",      to: "stair_turn",  w: 34 },
    { from: "stair_turn",  to: "stair_top",   w: 28, floor: "upper" },
    { from: "stair_top",   to: "stair_m1",    w: 22, floor: "stairs" },
    { from: "stair_m1",    to: "stair_m2",    w: 22, floor: "stairs" },
    { from: "stair_m2",    to: "stair_bot",   w: 22, floor: "stairs" },
    { from: "stair_bot",   to: "l_stair_out", w: 36, floor: "lower" },
    { from: "l_stair_out", to: "l_act4",      w: 42 },
    { from: "l_act4",      to: "l_w_aisle",   w: 44 },
    { from: "l_w_aisle",   to: "l_nw_aisle",  w: 42 },
    { from: "l_nw_aisle",  to: "l_act5",      w: 44 },
    { from: "l_act5",      to: "l_ne_aisle",  w: 44 },
    { from: "l_ne_aisle",  to: "l_act6",      w: 40 },
    { from: "l_act6",      to: "l_e_aisle_n", w: 36 },
    { from: "l_e_aisle_n", to: "l_e_aisle_s", w: 34 },
    { from: "l_e_aisle_s", to: "l_door",      w: 32 },
    { from: "l_door",      to: "l_act7",      w: 34 },
    { from: "l_e_aisle_s", to: "l_act8",      w: 38 },
    { from: "l_act8",      to: "l_sw_aisle",  w: 44 },
    { from: "l_sw_aisle",  to: "l_act4",      w: 44 }
  ];

  var NODE_MAP = {};
  var ADJ = {};
  var ROADS = [];
  (function initGraph() {
    for (var i = 0; i < ROAD_NODES.length; i++) {
      NODE_MAP[ROAD_NODES[i].id] = ROAD_NODES[i];
      ADJ[ROAD_NODES[i].id] = [];
    }
    for (var j = 0; j < ROAD_EDGES.length; j++) {
      var e = ROAD_EDGES[j];
      var a = NODE_MAP[e.from];
      var b = NODE_MAP[e.to];
      var d = Math.hypot(b.x - a.x, b.y - a.y);
      ADJ[e.from].push({ to: e.to, cost: d });
      ADJ[e.to].push({ to: e.from, cost: d });
      ROADS.push({
        from: e.from,
        to: e.to,
        floor: e.floor || (a.floor === b.floor ? a.floor : (a.floor === "stairs" || b.floor === "stairs" ? "stairs" : a.floor)),
        x1: a.x, y1: a.y, x2: b.x, y2: b.y, width: e.w || 38
      });
    }
  })();

  // 语义光流路径（沿建筑地槽与楼梯光带柔和流动）
  function buildFlowPts(ids) {
    return ids.map(function (id) { return [NODE_MAP[id].x, NODE_MAP[id].y]; });
  }

  var DATA_FLOWS = [
    { semantic: "token",  speed: 52, spacing: 78, pts: buildFlowPts(["u_act1", "u_e_mid", "u_act2", "u_w_mid", "u_act3", "stair_turn"]) },
    { semantic: "token",  speed: 46, spacing: 68, pts: buildFlowPts(["stair_top", "stair_m1", "stair_m2", "stair_bot", "l_stair_out", "l_act4"]) },
    { semantic: "kv",     speed: 48, spacing: 72, pts: buildFlowPts(["l_act4", "l_w_aisle", "l_nw_aisle", "l_act5", "l_ne_aisle", "l_act6"]) },
    { semantic: "hccl",   speed: 50, spacing: 62, pts: buildFlowPts(["l_act6", "l_e_aisle_n", "l_e_aisle_s", "l_door", "l_act7"]) },
    { semantic: "alert",  speed: 44, spacing: 66, pts: buildFlowPts(["l_act7", "l_door", "l_e_aisle_s", "l_act8", "l_sw_aisle", "l_act4"]) }
  ];

  (function precomputeFlowLengths() {
    for (var i = 0; i < DATA_FLOWS.length; i++) {
      var fl = DATA_FLOWS[i];
      var segs = [];
      var total = 0;
      for (var k = 0; k < fl.pts.length - 1; k++) {
        var ax = fl.pts[k][0], ay = fl.pts[k][1];
        var bx = fl.pts[k + 1][0], by = fl.pts[k + 1][1];
        var len = Math.hypot(bx - ax, by - ay);
        segs.push({ ax: ax, ay: ay, bx: bx, by: by, len: len, start: total });
        total += len;
      }
      fl.segs = segs;
      fl.totalLen = total;
    }
  })();

  // 实体设备碰撞盒（全部由 ZONES / PROPS_LAYOUT 自动派生，保证 8 大工位零穿模）
  function boxAt(pt, rx, ry) {
    return { x0: pt.x - rx, y0: pt.y - ry, x1: pt.x + rx, y1: pt.y + ry };
  }

  var SOLID_COLLIDERS = [
    boxAt(ZONES[0], 44, 18),
    boxAt(ZONES[1], 36, 18),
    boxAt(ZONES[2], 32, 16),
    boxAt(ZONES[3], 34, 14),
    boxAt(PROPS_LAYOUT.atriumTree, 36, 18),
    boxAt(PROPS_LAYOUT.blockTable, 38, 18),
    boxAt(PROPS_LAYOUT.davinci, 54, 26),
    boxAt(PROPS_LAYOUT.globalProxy, 16, 10),
    boxAt(PROPS_LAYOUT.prefillRack, 34, 16),
    boxAt(PROPS_LAYOUT.ucmTower, 28, 14),
    boxAt(PROPS_LAYOUT.decodeRack, 34, 16),
    boxAt(PROPS_LAYOUT.vramTower, 22, 12),
    boxAt(PROPS_LAYOUT.nocConsole, 44, 18),
    boxAt(PROPS_LAYOUT.rankBoard, 26, 12)
  ];
  for (var hb = 0; hb < PROPS_LAYOUT.hbmBanks.length; hb++) {
    SOLID_COLLIDERS.push(boxAt(PROPS_LAYOUT.hbmBanks[hb].pt, 30, 14));
  }

  // Act 7 洁净机房三段实体玻璃隔断墙（与渲染坐标严格共享，仅保留 u=0.70, v=0.73..0.85 双开门通道）
  var GLASS_WALL_COLLIDERS = [
    { a: lowerPt(0.70, 0.68), b: lowerPt(1.00, 0.68) },
    { a: lowerPt(0.70, 0.68), b: lowerPt(0.70, 0.73) },
    { a: lowerPt(0.70, 0.85), b: lowerPt(0.70, 1.00) }
  ];

  function isActCleared(setObj, act) {
    if (!setObj) return false;
    if (typeof setObj.has === "function") return setObj.has(act);
    if (Array.isArray(setObj)) return setObj.indexOf(act) >= 0;
    return !!setObj[act];
  }

  function ptSegDistSq(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1;
    var dy = y2 - y1;
    var l2 = dx * dx + dy * dy;
    if (l2 === 0) return (px - x1) * (px - x1) + (py - y1) * (py - y1);
    var t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
    var cx = x1 + t * dx;
    var cy = y1 + t * dy;
    return (px - cx) * (px - cx) + (py - cy) * (py - cy);
  }

  function isWalkablePoint(x, y, radius) {
    var rad = typeof radius === "number" ? radius : HERO_RADIUS;
    if (x < 340 || x > WORLD_W - 180 || y < 180 || y > WORLD_H - 120) return false;

    var onCorridor = false;
    for (var i = 0; i < ROADS.length; i++) {
      var r = ROADS[i];
      var hw = (r.width || 38) * 0.72;
      if (ptSegDistSq(x, y, r.x1, r.y1, r.x2, r.y2) <= hw * hw) {
        onCorridor = true;
        break;
      }
    }
    if (!onCorridor) return false;

    for (var j = 0; j < SOLID_COLLIDERS.length; j++) {
      var c = SOLID_COLLIDERS[j];
      if (x + rad > c.x0 && x - rad < c.x1 && y + rad * 0.45 > c.y0 && y - rad * 0.45 < c.y1) {
        return false;
      }
    }

    // Act 7 洁净机房实体玻璃隔断墙碰撞检测（严禁穿墙，仅可经双开门通道进入）
    var wallClear = rad + 3;
    var wallClearSq = wallClear * wallClear;
    for (var w = 0; w < GLASS_WALL_COLLIDERS.length; w++) {
      var gw = GLASS_WALL_COLLIDERS[w];
      if (ptSegDistSq(x, y, gw.a.x, gw.a.y, gw.b.x, gw.b.y) < wallClearSq) {
        return false;
      }
    }
    return true;
  }

  function getFloorAtPoint(x, y) {
    var bestD = Infinity;
    var bestFloor = "lower";
    for (var i = 0; i < ROADS.length; i++) {
      var r = ROADS[i];
      var d = ptSegDistSq(x, y, r.x1, r.y1, r.x2, r.y2);
      if (d < bestD - 1e-4 || (Math.abs(d - bestD) <= 1e-4 && bestFloor === "stairs" && r.floor !== "stairs")) {
        bestD = d;
        bestFloor = r.floor;
      }
    }
    return bestFloor;
  }

  function clampWalkable(curX, curY, nextX, nextY) {
    if (isWalkablePoint(nextX, nextY)) return { x: nextX, y: nextY };
    if (isWalkablePoint(nextX, curY)) return { x: nextX, y: curY };
    if (isWalkablePoint(curX, nextY)) return { x: curX, y: nextY };

    // 2:1 等距走廊与斜向阶梯丝滑贴边滑行（将玩家输入投影到最近路段的切线方向）
    var dx = nextX - curX;
    var dy = nextY - curY;
    var bestR = null;
    var bestD = Infinity;
    for (var i = 0; i < ROADS.length; i++) {
      var r = ROADS[i];
      var d = ptSegDistSq(curX, curY, r.x1, r.y1, r.x2, r.y2);
      if (d < bestD) { bestD = d; bestR = r; }
    }
    if (bestR) {
      var rx = bestR.x2 - bestR.x1;
      var ry = bestR.y2 - bestR.y1;
      var rlen = Math.hypot(rx, ry);
      if (rlen > 0.001) {
        var tx = rx / rlen;
        var ty = ry / rlen;
        var proj = dx * tx + dy * ty;
        if (Math.abs(proj) > 0.05) {
          var sx = curX + tx * proj;
          var sy = curY + ty * proj;
          if (isWalkablePoint(sx, sy)) return { x: sx, y: sy };
          // 若仍靠近边线，向路段中心线柔和收敛 15%
          var tClamped = Math.max(0, Math.min(1, ((curX - bestR.x1) * rx + (curY - bestR.y1) * ry) / (rlen * rlen)));
          var cx = bestR.x1 + tClamped * rx;
          var cy = bestR.y1 + tClamped * ry;
          var nx = sx + (cx - sx) * 0.18;
          var ny = sy + (cy - sy) * 0.18;
          if (isWalkablePoint(nx, ny)) return { x: nx, y: ny };
        }
      }
    }
    return { x: curX, y: curY };
  }

  function getNearestNode(x, y) {
    var best = null;
    var bestD = Infinity;
    for (var i = 0; i < ROAD_NODES.length; i++) {
      var d = Math.hypot(ROAD_NODES[i].x - x, ROAD_NODES[i].y - y);
      if (d < bestD) { bestD = d; best = ROAD_NODES[i]; }
    }
    return best;
  }

  function hasClearLine(x1, y1, x2, y2) {
    var dist = Math.hypot(x2 - x1, y2 - y1);
    if (dist > 170) return false;
    var steps = Math.max(4, Math.ceil(dist / 10));
    for (var i = 1; i < steps; i++) {
      var r = i / steps;
      if (!isWalkablePoint(x1 + (x2 - x1) * r, y1 + (y2 - y1) * r, 8)) return false;
    }
    return true;
  }

  function findPath(startX, startY, endX, endY) {
    var sNode = getNearestNode(startX, startY);
    var eNode = getNearestNode(endX, endY);
    if (!sNode || !eNode) return [{ x: endX, y: endY }];
    if (sNode.floor === eNode.floor && hasClearLine(startX, startY, endX, endY) && isWalkablePoint(endX, endY)) {
      return [{ x: endX, y: endY }];
    }

    var dist = {};
    var prev = {};
    var vis = {};
    var i;
    for (i = 0; i < ROAD_NODES.length; i++) dist[ROAD_NODES[i].id] = Infinity;
    dist[sNode.id] = 0;

    for (var it = 0; it < ROAD_NODES.length; it++) {
      var u = null;
      var best = Infinity;
      for (i = 0; i < ROAD_NODES.length; i++) {
        var id = ROAD_NODES[i].id;
        if (!vis[id] && dist[id] < best) { best = dist[id]; u = id; }
      }
      if (!u || u === eNode.id) break;
      vis[u] = true;
      var edges = ADJ[u] || [];
      for (var ei = 0; ei < edges.length; ei++) {
        var nd = dist[u] + edges[ei].cost;
        if (nd < dist[edges[ei].to]) {
          dist[edges[ei].to] = nd;
          prev[edges[ei].to] = u;
        }
      }
    }

    var chain = [];
    var cur = eNode.id;
    while (cur) {
      chain.unshift({ x: NODE_MAP[cur].x, y: NODE_MAP[cur].y });
      if (cur === sNode.id) break;
      cur = prev[cur];
    }
    if (isWalkablePoint(endX, endY)) {
      var last = chain[chain.length - 1];
      if (!last || Math.hypot(last.x - endX, last.y - endY) > 6) {
        chain.push({ x: endX, y: endY });
      }
    }
    if (chain.length > 1 && Math.hypot(chain[0].x - startX, chain[0].y - startY) < 12) {
      chain.shift();
    }
    return chain;
  }

  function getZoneByAct(act) {
    for (var i = 0; i < ZONES.length; i++) if (ZONES[i].act === act) return ZONES[i];
    return ZONES[0];
  }

  function getNearestZone(x, y) {
    var best = null;
    var bestD = Infinity;
    for (var i = 0; i < ZONES.length; i++) {
      var z = ZONES[i];
      var d = Math.min(Math.hypot(z.x - x, z.y - y), Math.hypot(z.watchX - x, z.watchY - y));
      if (d < bestD) { bestD = d; best = z; }
    }
    return best;
  }

  // --------------------------------------------------------------------------
  // 静态建筑剖面微缩模型一次性离屏烘焙（透明背景，运行时叠加于高透气专著展台底面）
  // --------------------------------------------------------------------------
  var STATIC_GROUND_CACHE = {};
  var STUDIO_DOT_PATTERNS = {};

  function getStudioDotPattern(ctx, theme) {
    var key = (theme === "basalt" || theme === "dark") ? "basalt" : "porcelain";
    if (STUDIO_DOT_PATTERNS[key]) return STUDIO_DOT_PATTERNS[key];
    if (typeof document === "undefined") return null;
    var P = getPalette(key);
    var tile = document.createElement("canvas");
    tile.width = 28;
    tile.height = 28;
    var tctx = tile.getContext("2d");
    tctx.fillStyle = P.studioDot;
    tctx.beginPath();
    tctx.arc(14, 14, 1.05, 0, Math.PI * 2);
    tctx.fill();
    STUDIO_DOT_PATTERNS[key] = ctx.createPattern(tile, "repeat");
    return STUDIO_DOT_PATTERNS[key];
  }

  function fillPoly(ctx, pts, fill, stroke, lw) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }

  // The roof extends above world y=0. Keep a margin in the scenery cache.
  const roofMargin = PIXEL * 20;
  function buildStaticGroundCache(theme) {
    var key = (theme === "basalt" || theme === "dark") ? "basalt" : "porcelain";
    if (STATIC_GROUND_CACHE[key]) return STATIC_GROUND_CACHE[key];
    if (typeof document === "undefined") return null;

    var off = document.createElement("canvas");
    off.width = Math.ceil(WORLD_W / PIXEL);
    off.height = Math.ceil((WORLD_H + roofMargin) / PIXEL);
    var ctx = off.getContext("2d");
    var P = getPalette(key);
    var Props = PJ && PJ.CampusProps;

    ctx.translate(0, roofMargin / PIXEL);
    var tree = paintWorkshop(ctx, host, P, lowerPt(0, 0), U_SPAN, V_SPAN, UPPER_Z);
    ctx.scale(1 / PIXEL, 1 / PIXEL);

    // 5. 一层暗埋地板发光数据总线槽（连接 Act 4 -> 5 -> 6 -> 7 -> 8）
    function drawFloorBus(nodeIds, col) {
      ctx.save();
      ctx.strokeStyle = col;
      ctx.globalAlpha = key === "basalt" ? 0.34 : 0.24;
      ctx.lineWidth = 4.5;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (var ni = 0; ni < nodeIds.length; ni++) {
        var nd = NODE_MAP[nodeIds[ni]];
        if (ni === 0) ctx.moveTo(nd.x, nd.y);
        else ctx.lineTo(nd.x, nd.y);
      }
      ctx.stroke();
      ctx.restore();
    }
    drawFloorBus(["l_stair_out", "l_act4", "l_w_aisle", "l_nw_aisle", "l_act5"], P.sem.token);
    drawFloorBus(["l_act5", "l_ne_aisle", "l_act6"], P.sem.kv);
    drawFloorBus(["l_act6", "l_e_aisle_n", "l_e_aisle_s", "l_door", "l_act7"], P.sem.hccl);
    drawFloorBus(["l_e_aisle_s", "l_act8", "l_sw_aisle", "l_act4"], P.sem.alert);

    // Block Table 至 6 座 HBM3E 物理块机架的地板星型页表总线
    ctx.save();
    ctx.strokeStyle = P.sem.kv;
    ctx.globalAlpha = key === "basalt" ? 0.45 : 0.30;
    ctx.lineWidth = 2.0;
    for (var hi = 0; hi < PROPS_LAYOUT.hbmBanks.length; hi++) {
      var hp = PROPS_LAYOUT.hbmBanks[hi].pt;
      ctx.beginPath();
      ctx.moveTo(PROPS_LAYOUT.blockTable.x, PROPS_LAYOUT.blockTable.y);
      ctx.lineTo(hp.x, hp.y);
      ctx.stroke();
    }
    ctx.restore();

    // 紧贴建筑底座悬挑翼的液冷 CDU 与 HVDC 供电模块（取代散乱的不可走外部道路与灌木）
    var cduPos = PROPS_LAYOUT.chiller;
    var hvdcPos = lowerPt(1.095, 0.76);
    ctx.strokeStyle = P.tealFrame;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(cduPos.x + 14, cduPos.y - 4);
    ctx.lineTo(lowerPt(-0.01, 0.85).x, lowerPt(-0.01, 0.85).y - 4);
    ctx.stroke();
    ctx.strokeStyle = P.brassL;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(hvdcPos.x - 14, hvdcPos.y - 4);
    ctx.lineTo(lowerPt(1.01, 0.76).x, lowerPt(1.01, 0.76).y - 4);
    ctx.stroke();

    if (Props) {
      Props.drawExteriorHvdcSkid(ctx, hvdcPos.x, hvdcPos.y, P);
    }

    STATIC_GROUND_CACHE[key] = { ground: off, tree };
    return STATIC_GROUND_CACHE[key];
  }

  // --------------------------------------------------------------------------
  // 前景透明玻璃栏杆、楼梯前扶手与 Act 7 洁净机房玻璃隔断（参与真实深度遮挡！）
  // --------------------------------------------------------------------------
  function drawUpperBalustrade(ctx, P) {
    // 沿二层挑台前缘 v = 0.42, u: 0.11..0.98（u: 0.02..0.11 为西侧主楼梯开口！）
    var pA = upperPt(0.11, 0.42);
    var pB = upperPt(0.98, 0.42);
    var railH = 30;

    ctx.save();
    // 半透明玻璃护栏面
    fillPoly(ctx, [
      { x: pA.x, y: pA.y - railH },
      { x: pB.x, y: pB.y - railH },
      { x: pB.x, y: pB.y },
      { x: pA.x, y: pA.y }
    ], P.glassFill, P.glassStroke, 1.2);

    // 立柱
    var posts = 8;
    ctx.strokeStyle = P.railPost;
    ctx.lineWidth = 5;
    for (var i = 0; i <= posts; i++) {
      var r = i / posts;
      var px = pA.x + (pB.x - pA.x) * r;
      var py = pA.y + (pB.y - pA.y) * r;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px, py - railH - 2);
      ctx.stroke();
      ctx.fillStyle = P.woodTop;
      ctx.fillRect(px - 2, py - railH, 2, railH);
      ctx.fillStyle = P.tealDark;
      ctx.fillRect(px - 4, py - 5, 9, 7);
    }

    // 顶部暖木/黄铜扶手横梁
    ctx.strokeStyle = P.outline;
    ctx.lineWidth = 8;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y - railH);
    ctx.lineTo(pB.x, pB.y - railH);
    ctx.stroke();

    ctx.strokeStyle = P.railTop;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y - railH);
    ctx.lineTo(pB.x, pB.y - railH);
    ctx.stroke();
    ctx.restore();
  }

  function drawStairFrontHandrail(ctx, P) {
    // 沿楼梯前侧 u = 0.11, v: 0.42 -> 0.84, z: UPPER_Z -> 0
    var topB = lowerPt(0.11, 0.42, UPPER_Z);
    var botB = lowerPt(0.11, 0.84, 0);
    var h = 30;

    ctx.save();
    fillPoly(ctx, [
      { x: topB.x, y: topB.y - h },
      { x: botB.x, y: botB.y - h },
      { x: botB.x, y: botB.y },
      { x: topB.x, y: topB.y }
    ], P.glassFill, P.glassStroke, 1.1);

    ctx.strokeStyle = P.railPost;
    ctx.lineWidth = 5;
    for (var i = 0; i <= 4; i++) {
      var r = i / 4;
      var px = topB.x + (botB.x - topB.x) * r;
      var py = topB.y + (botB.y - topB.y) * r;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px, py - h);
      ctx.stroke();
    }

    ctx.strokeStyle = P.outline;
    ctx.lineWidth = 5.0;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(topB.x, topB.y - h);
    ctx.lineTo(botB.x, botB.y - h);
    ctx.stroke();

    ctx.strokeStyle = P.railTop;
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(topB.x, topB.y - h);
    ctx.lineTo(botB.x, botB.y - h);
    ctx.stroke();
    ctx.restore();
  }

  function drawGlassPartitionSegment(ctx, a, b, h, P) {
    ctx.save();
    fillPoly(ctx, [
      { x: a.x, y: a.y - h },
      { x: b.x, y: b.y - h },
      { x: b.x, y: b.y },
      { x: a.x, y: a.y }
    ], P.glassWallFill, P.glassStroke, 1.4);
    ctx.strokeStyle = P.metalTop;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y - h);
    ctx.lineTo(b.x, b.y - h);
    ctx.stroke();
    ctx.restore();
  }

  // 嵌地式 2:1 等距菱形工位感应垫（贴合地砖透视，绝不浮空穿栏杆！）
  function drawInlaidStationPad(ctx, z, P, t, isVisited, isHover, isActive) {
    var semCol = P.sem[z.semantic] || P.sem.token;
    var activeCol = isActive ? P.sem.alert : (isHover ? P.semGlow[z.semantic] : semCol);
    var pulse = 0.5 + 0.5 * Math.sin(t * 3.0);
    var rx = isActive ? 28 + pulse * 3 : (isHover ? 27 : 23);
    var ry = rx * 0.5;
    var cx = z.watchX;
    var cy = z.watchY;

    ctx.save();
    // 2:1 等距菱形嵌地感应板
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry);
    ctx.lineTo(cx + rx, cy);
    ctx.lineTo(cx, cy + ry);
    ctx.lineTo(cx - rx, cy);
    ctx.closePath();

    ctx.fillStyle = activeCol;
    ctx.globalAlpha = isActive ? (0.20 + pulse * 0.08) : (isHover ? 0.16 : 0.08);
    ctx.fill();

    ctx.strokeStyle = activeCol;
    ctx.globalAlpha = isActive ? 0.85 : (isHover ? 0.78 : (isVisited ? 0.46 : 0.36));
    ctx.lineWidth = isActive || isHover ? 2.0 : 1.3;
    ctx.stroke();

    // 中心细微定标菱点
    ctx.fillStyle = activeCol;
    ctx.globalAlpha = isActive ? 0.90 : 0.55;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 3.5);
    ctx.lineTo(cx + 7, cy);
    ctx.lineTo(cx, cy + 3.5);
    ctx.lineTo(cx - 7, cy);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 单帧世界地面渲染（通透专著绘图纸展台底面 + 透明离屏剖面模型 + 语义光流 + 嵌地感应垫）
  // --------------------------------------------------------------------------
  function drawWorldGround(ctx, cam, theme, t, clearedSet, hoverAct, targetAct) {
    var P = getPalette(theme);
    var cached = buildStaticGroundCache(theme);
    var scale = cam.scale || 1;
    var vw = cam.w || 1200;
    var vh = cam.h || 760;

    // 1. 视口级高透气 Silicon Monograph 建筑展台背景（任意缩放/平移均无缝隙、零压迫感）
    var bgGrad = ctx.createRadialGradient(
      vw * 0.50, vh * 0.48, Math.min(vw, vh) * 0.06,
      vw * 0.50, vh * 0.50, Math.max(vw, vh) * 0.72
    );
    bgGrad.addColorStop(0, P.studioCenter);
    bgGrad.addColorStop(1, P.studioEdge);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, vw, vh);

    // 极细腻建筑制图点阵（28px 周期，近乎耳语般的专著仪盘质感）
    var dotPattern = getStudioDotPattern(ctx, theme);
    if (dotPattern) {
      ctx.fillStyle = dotPattern;
      ctx.fillRect(0, 0, vw, vh);
    }

    ctx.save();
    ctx.translate(Math.round(cam.offsetX || 0), Math.round(cam.offsetY || 0));
    ctx.scale(scale, scale);

    if (cached) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(cached.ground, 0, -roofMargin, cached.ground.width * PIXEL, cached.ground.height * PIXEL);
    }

    // 1. 细腻的语义光流脉冲（沿真实建筑地槽流动）
    var i, k, fl, pos, seg, u, px, py;
    for (i = 0; i < DATA_FLOWS.length; i++) {
      fl = DATA_FLOWS[i];
      var col = P.semGlow[fl.semantic] || P.sem.token;
      var offset = (t * fl.speed) % fl.spacing;
      ctx.fillStyle = col;
      for (pos = offset; pos < fl.totalLen; pos += fl.spacing) {
        for (k = 0; k < fl.segs.length; k++) {
          seg = fl.segs[k];
          if (pos <= seg.start + seg.len) {
            u = seg.len > 0 ? (pos - seg.start) / seg.len : 0;
            px = seg.ax + (seg.bx - seg.ax) * u;
            py = seg.ay + (seg.by - seg.ay) * u;
            ctx.globalAlpha = 0.22;
            ctx.beginPath();
            ctx.arc(px, py, 4.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 0.72;
            ctx.beginPath();
            ctx.arc(px, py, 1.8, 0, Math.PI * 2);
            ctx.fill();
            break;
          }
        }
      }
    }
    ctx.globalAlpha = 1;

    // 2. 八大工位嵌地菱形感应垫（完全贴合地板平面，零越界零穿模）
    for (i = 0; i < ZONES.length; i++) {
      var z = ZONES[i];
      drawInlaidStationPad(
        ctx, z, P, t,
        isActCleared(clearedSet, z.act),
        hoverAct === z.act,
        targetAct === z.act
      );
    }

    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 真实三层深度 Y-Sort 渲染（二层工坊 -> 二层玻璃栏杆 -> 楼梯前扶手 -> 一层动态 Y-Sort）
  // --------------------------------------------------------------------------
  // Small LEDs need a finer grid than the architecture. Rasterize the
  // depth-sorted objects together, keeping text at native screen resolution.
  var objectCtx;
  function drawWorldPropsAndBuildings(screen, cam, theme, t, stateInfo, drawHeroFn) {
    if (!objectCtx) {
      var objects = document.createElement("canvas");
      objects.width = WORLD_W;
      objects.height = WORLD_H;
      objectCtx = objects.getContext("2d");
      objectCtx.imageSmoothingEnabled = false;
    }
    var P = getPalette(theme);
    var Props = PJ && PJ.CampusProps;
    var scale = cam.scale || 1;
    var clearedSet = stateInfo && stateInfo.clearedActsSet;
    var hoverAct = stateInfo && stateInfo.hoverAct;
    var targetAct = stateInfo.targetAct;
    var heroPos = stateInfo && stateInfo.heroPos;
    var heroFloor = heroPos ? getFloorAtPoint(heroPos.x, heroPos.y) : "upper";

    var ctx = objectCtx;
    ctx.clearRect(0, 0, WORLD_W, WORLD_H);

    // === PASS 1: 二层木质挑台工位设备 (Act 1, Act 2, Act 3) ===
    if (Props) {
      Props.drawExteriorCduChiller(ctx, PROPS_LAYOUT.chiller.x, PROPS_LAYOUT.chiller.y, P, t);
      for (const zone of ZONES) {
        if (zone.floor !== "upper") continue;
        Props.drawMonitor(ctx, zone.x, zone.y, P, t, zone.act, zone.act === targetAct || zone.act === hoverAct);
      }
      Props.drawAct3LogitsObservatory(ctx, ZONES[2].x, ZONES[2].y, P, t);
      Props.drawAct2MoeExpertBlades(ctx, ZONES[1].x, ZONES[1].y, P, t);
      Props.drawAct2AttentionCore(ctx, ZONES[1].x, ZONES[1].y, P, t);
      Props.drawAct1TokenizerFoundry(ctx, ZONES[0].x, ZONES[0].y, P, t);
    }

    // 主角位于二层时，在设备之前、玻璃护栏之后渲染 -> 真实站立在二层地板内，绝不浮在栏杆上！
    if (heroFloor === "upper" && typeof drawHeroFn === "function") {
      drawHeroFn(ctx);
    }

    // === PASS 2: 二层玻璃与黄铜挑台护栏 ===
    drawUpperBalustrade(ctx, P);

    // 主角位于西侧楼梯时，在踏步之上、前玻璃扶手之后渲染 -> 真实沿楼梯下行！
    if (heroFloor === "stairs" && typeof drawHeroFn === "function") {
      drawHeroFn(ctx);
    }

    // 西侧楼梯前玻璃扶手
    drawStairFrontHandrail(ctx, P);

    // === PASS 3: 一层全实体实时 Y-Sort 渲染队列 ===
    var lowerItems = [];
    if (Props) {
      lowerItems.push({
        sortY: PROPS_LAYOUT.atriumTree.y,
        draw: function () { Props.drawAtriumTreePlanter(ctx, PROPS_LAYOUT.atriumTree.x, PROPS_LAYOUT.atriumTree.y, P, STATIC_GROUND_CACHE[theme].tree); }
      });
      lowerItems.push({
        sortY: ZONES[3].y,
        draw: function () { Props.drawAct4StreamingGateway(ctx, ZONES[3].x, ZONES[3].y, P, t); }
      });
      for (var hb = 0; hb < PROPS_LAYOUT.hbmBanks.length; hb++) {
        (function (bank) {
          lowerItems.push({
            sortY: bank.pt.y,
            draw: function () { Props.drawHbmKvBankStatic(ctx, bank.pt.x, bank.pt.y, bank.idx, P, t); }
          });
        })(PROPS_LAYOUT.hbmBanks[hb]);
      }
      lowerItems.push({
        sortY: PROPS_LAYOUT.blockTable.y,
        draw: function () { Props.drawAct5BlockTableSwitch(ctx, PROPS_LAYOUT.blockTable.x, PROPS_LAYOUT.blockTable.y, P, t); }
      });
      lowerItems.push({
        sortY: PROPS_LAYOUT.davinci.y,
        draw: function () { Props.drawAct6DaVinciCoreLab(ctx, PROPS_LAYOUT.davinci.x, PROPS_LAYOUT.davinci.y, P, t); }
      });

      // Act 7 洁净机房透明玻璃隔断（带敞开双门通道 u=0.70, v=0.73..0.85）
      var gwBackA = lowerPt(0.70, 0.68), gwBackB = lowerPt(1.00, 0.68);
      lowerItems.push({
        sortY: (gwBackA.y + gwBackB.y) * 0.5,
        draw: function () { drawGlassPartitionSegment(ctx, gwBackA, gwBackB, 56, P); }
      });
      var gwDoorTopA = lowerPt(0.70, 0.68), gwDoorTopB = lowerPt(0.70, 0.73);
      lowerItems.push({
        sortY: (gwDoorTopA.y + gwDoorTopB.y) * 0.5,
        draw: function () { drawGlassPartitionSegment(ctx, gwDoorTopA, gwDoorTopB, 56, P); }
      });
      var gwDoorBotA = lowerPt(0.70, 0.85), gwDoorBotB = lowerPt(0.70, 1.00);
      lowerItems.push({
        sortY: (gwDoorBotA.y + gwDoorBotB.y) * 0.5,
        draw: function () { drawGlassPartitionSegment(ctx, gwDoorBotA, gwDoorBotB, 56, P); }
      });

      lowerItems.push({
        sortY: PROPS_LAYOUT.globalProxy.y,
        draw: function () { Props.drawGlobalProxyPillar(ctx, PROPS_LAYOUT.globalProxy.x, PROPS_LAYOUT.globalProxy.y, P, t); }
      });
      lowerItems.push({
        sortY: PROPS_LAYOUT.prefillRack.y,
        draw: function () { Props.drawPdLiquidRack(ctx, PROPS_LAYOUT.prefillRack.x, PROPS_LAYOUT.prefillRack.y, "prefill", P, t); }
      });
      lowerItems.push({
        sortY: PROPS_LAYOUT.ucmTower.y,
        draw: function () { Props.drawUcmStorageTower(ctx, PROPS_LAYOUT.ucmTower.x, PROPS_LAYOUT.ucmTower.y, P, t); }
      });
      lowerItems.push({
        sortY: PROPS_LAYOUT.decodeRack.y,
        draw: function () { Props.drawPdLiquidRack(ctx, PROPS_LAYOUT.decodeRack.x, PROPS_LAYOUT.decodeRack.y, "decode", P, t); }
      });
      lowerItems.push({
        sortY: PROPS_LAYOUT.vramTower.y,
        draw: function () { Props.drawAct8VramTower(ctx, PROPS_LAYOUT.vramTower.x, PROPS_LAYOUT.vramTower.y, P, t); }
      });
      lowerItems.push({
        sortY: PROPS_LAYOUT.nocConsole.y,
        draw: function () { Props.drawAct8NocConsole(ctx, PROPS_LAYOUT.nocConsole.x, PROPS_LAYOUT.nocConsole.y, P, t); }
      });
      lowerItems.push({
        sortY: PROPS_LAYOUT.rankBoard.y,
        draw: function () { Props.drawAct8RankMatrixBoard(ctx, PROPS_LAYOUT.rankBoard.x, PROPS_LAYOUT.rankBoard.y, P, t); }
      });
    }

    if (heroFloor === "lower" && typeof drawHeroFn === "function" && heroPos) {
      lowerItems.push({
        sortY: heroPos.y,
        draw: function () { drawHeroFn(ctx); }
      });
    }

    lowerItems.sort(function (a, b) { return a.sortY - b.sortY; });
    for (var li = 0; li < lowerItems.length; li++) {
      lowerItems[li].draw();
    }

    // 架空明黄色 RoCEv2 RDMA 光纤桥（凌空跨越 P -> UCM -> D 机柜顶部）
    if (Props) {
      Props.drawRdmaOverheadTray(ctx, PROPS_LAYOUT.prefillRack, PROPS_LAYOUT.ucmTower, PROPS_LAYOUT.decodeRack, P, t);
    }

    // Dust catches the window light above the balcony and the pendant lights below.
    ctx.save();
    ctx.fillStyle = P.name === "basalt" ? P.semGlow.weight : P.pillBg;
    for (let i = 0; i < 38; i++) {
      const age = (t * 0.18 + i * 0.618) % 1;
      const p = upperPt(0.06 + ((i * 0.37) % 0.9), i % 3 ? 0.21 : 0.46);
      const x = Math.round((p.x + Math.sin(3 * age + i) * 12) / 2) * 2;
      const y = Math.round((p.y + (i % 3 ? -10 : 124) - age * 80) / 2) * 2;
      ctx.globalAlpha = 0.75 * Math.sin(age * Math.PI);
      ctx.fillRect(x, y, 3, 3);
    }
    ctx.restore();

    screen.save();
    screen.imageSmoothingEnabled = false;
    screen.drawImage(objectCtx.canvas, Math.round(cam.offsetX), Math.round(cam.offsetY), WORLD_W * scale, WORLD_H * scale);
    screen.restore();

    if (!cam.monitorOpen) drawMapLabels(screen, cam, P, clearedSet, hoverAct, targetAct);
  }

  function drawMapLabels(ctx, cam, P, clearedSet, hoverAct, targetAct) {
    var unit = cam.labelScale;
    var width = cam.w / unit, height = cam.h / unit;
    var scale = cam.scale / unit;
    var ox = cam.offsetX / unit, oy = cam.offsetY / unit;
    // Keep navigation legible independently of camera scale.
    ctx.save();
    ctx.scale(unit, unit);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    var labelInk = P.name === "basalt" ? P.ink : P.pillBg;
    for (var z of ZONES) {
      var highlight = hoverAct === z.act || targetAct === z.act;
      var number = String(z.act).padStart(2, "0");
      var name = highlight ? number + "  " + z.shortName : number;
      ctx.font = "700 " + (highlight ? "14px " + FONT_SANS : "15px " + FONT_MONO);
      var r = highlight ? Math.ceil(ctx.measureText(name).width / 2) + 10 : 18;
      var x = Math.round(ox + z.labelX * scale);
      var y = Math.round(oy + z.labelY * scale);
      if (x < 0 || x > width || y < 0 || y > height) continue;
      x = Math.max(r + 2, Math.min(width - r - 2, x));
      y = Math.max(14, Math.min(height - 15, y));
      const active = highlight || isActCleared(clearedSet, z.act);
      const tip = z.labelBelow ? -1 : 1;
      ctx.fillStyle = labelInk;
      ctx.beginPath();
      ctx.roundRect(x - r, y - 14, r * 2, 28, 6);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 8, y + tip * 13);
      ctx.lineTo(x + 8, y + tip * 13);
      ctx.lineTo(x, y + tip * 22);
      ctx.fill();
      ctx.fillStyle = active ? P.tealDark : P.rackR;
      ctx.beginPath();
      ctx.roundRect(x - r + 2, y - 12, r * 2 - 4, 24, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 6, y + tip * 11);
      ctx.lineTo(x + 6, y + tip * 11);
      ctx.lineTo(x, y + tip * 18);
      ctx.fill();
      ctx.fillStyle = labelInk;
      ctx.fillText(name, x, y + 1);
    }
    if (hoverAct === 8) {
      ctx.font = "700 13px " + FONT_MONO;
      const x = Math.round(ox + PROPS_LAYOUT.vramTower.x * scale);
      const y = Math.round(oy + (PROPS_LAYOUT.vramTower.y - 96) * scale);
      ctx.fillStyle = P.rackR;
      ctx.fillRect(x - 42, y - 11, 84, 22);
      ctx.fillStyle = labelInk;
      ctx.fillText("60.96 GiB", x, y);
    }
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 建筑平面导览蓝图（专供左侧导览栏停靠卡片，紧致等距投影 DIORAMA_BOUNDS）
  // --------------------------------------------------------------------------
  function getMinimapTransform(mapX, mapY, mapW, mapH) {
    var padX = 8;
    var padY = 6;
    var innerW = Math.max(10, mapW - padX * 2);
    var innerH = Math.max(10, mapH - padY * 2);
    var b = DIORAMA_BOUNDS;
    var s = Math.min(innerW / b.width, innerH / b.height);
    var ox = mapX + padX + (innerW - b.width * s) * 0.5 - b.minX * s;
    var oy = mapY + padY + (innerH - b.height * s) * 0.5 - b.minY * s;
    return { s: s, ox: ox, oy: oy };
  }

  function minimapPointToWorld(localX, localY, mapW, mapH) {
    var tr = getMinimapTransform(0, 0, mapW, mapH);
    return {
      x: (localX - tr.ox) / tr.s,
      y: (localY - tr.oy) / tr.s
    };
  }

  function drawMinimap(ctx, mx, my, mw, mh, hero, activeAct, clearedSet, theme, standalone) {
    var P = getPalette(theme);
    var mapX = standalone ? mx : mx + 7;
    var mapY = standalone ? my : my + 22;
    var mapW = standalone ? mw : mw - 14;
    var mapH = standalone ? mh : mh - 29;

    ctx.save();
    if (!standalone) {
      ctx.fillStyle = P.minimapBg;
      ctx.strokeStyle = P.minimapBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(mx, my, mw, mh, 8);
      else ctx.rect(mx, my, mw, mh);
      ctx.fill();
      ctx.stroke();

      ctx.font = "700 10.5px " + FONT_SANS;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = P.inkMuted;
      ctx.fillText("硅基工坊 · 1→8 顺行导览", mx + 10, my + 12);
    }

    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(mapX, mapY, mapW, mapH, 6);
    else ctx.rect(mapX, mapY, mapW, mapH);
    ctx.clip();

    ctx.fillStyle = P.minimapBg;
    ctx.fillRect(mapX, mapY, mapW, mapH);

    var tr = getMinimapTransform(mapX, mapY, mapW, mapH);
    function mp(pt) { return { x: tr.ox + pt.x * tr.s, y: tr.oy + pt.y * tr.s }; }

    // 一层、西侧阶梯与二层建筑菱形简图（精准反映可走剖面空间）
    fillPoly(ctx, [mp(lowerPt(0, 0)), mp(lowerPt(1, 0)), mp(lowerPt(1, 1)), mp(lowerPt(0, 1))], P.floorLower, P.outline, 0.9);
    fillPoly(ctx, [mp(lowerPt(0.70, 0.68)), mp(lowerPt(1, 0.68)), mp(lowerPt(1, 1)), mp(lowerPt(0.70, 1))], P.floorCleanroom, P.glassStroke, 0.8);
    fillPoly(ctx, [
      mp(lowerPt(0.02, 0.42, UPPER_Z)),
      mp(lowerPt(0.11, 0.42, UPPER_Z)),
      mp(lowerPt(0.11, 0.84, 0)),
      mp(lowerPt(0.02, 0.84, 0))
    ], P.stairTop, P.outline, 0.8);
    fillPoly(ctx, [mp(upperPt(0.02, 0.02)), mp(upperPt(0.98, 0.02)), mp(upperPt(0.98, 0.42)), mp(upperPt(0.02, 0.42))], P.woodTop, P.outline, 0.9);

    // 1->8 顺序巡礼路径连线
    ctx.strokeStyle = theme === "basalt" ? "rgba(255,255,255,0.40)" : "rgba(17,19,21,0.32)";
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    for (var i = 0; i < ZONES.length; i++) {
      var zx = tr.ox + ZONES[i].watchX * tr.s;
      var zy = tr.oy + ZONES[i].watchY * tr.s;
      if (i === 0) ctx.moveTo(zx, zy);
      else ctx.lineTo(zx, zy);
    }
    ctx.stroke();

    // 8 幕节点
    for (var j = 0; j < ZONES.length; j++) {
      var z = ZONES[j];
      var px = tr.ox + z.watchX * tr.s;
      var py = tr.oy + z.watchY * tr.s;
      var isAct = z.act === activeAct;
      ctx.fillStyle = isAct ? P.sem.alert : (isActCleared(clearedSet, z.act) ? P.sem.token : P.sem[z.semantic]);
      ctx.beginPath();
      ctx.arc(px, py, isAct ? 4.2 : 2.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    // 主角实时位置点
    var hx = tr.ox + hero.x * tr.s;
    var hy = tr.oy + hero.y * tr.s;
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(hx, hy, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = P.sem.alert;
    ctx.beginPath();
    ctx.arc(hx, hy, 2.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    ctx.restore();
  }

  
  // 复用场景设备的局部坐标和材质。各工位的中心偏移及取景宽度包含投影留白。
  function drawStationIcon(canvas, act, theme) {
    const props = PJ.CampusProps;
    const p = getPalette(theme);
    const ctx = canvas.getContext("2d");
    const [x, y, span] = [
      [4, -26, 156], [0, -36, 188], [2, -24, 112], [-4, -21, 150],
      [1, -24, 98], [2, -24, 164], [2, -28, 142], [2, -15, 120]
    ][act - 1];
    const scale = canvas.width / span;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.scale(scale, scale);
    ctx.translate(-x, -y);
    const t = 0.7;
    switch (act) {
      case 1: props.drawAct1TokenizerFoundry(ctx, 0, 0, p, t); break;
      case 2:
        props.drawAct2MoeExpertBlades(ctx, 0, 0, p, t);
        props.drawAct2AttentionCore(ctx, 0, 0, p, t);
        break;
      case 3: props.drawAct3LogitsObservatory(ctx, 0, 0, p, t); break;
      case 4: props.drawAct4StreamingGateway(ctx, 0, 0, p, t); break;
      case 5: props.drawHbmKvBankStatic(ctx, 0, 0, 2, p, t); break;
      case 6: props.drawAct6DaVinciCoreLab(ctx, 0, 0, p, t); break;
      case 7:
        props.drawPdLiquidRack(ctx, -28, -14, "prefill", p, t);
        props.drawPdLiquidRack(ctx, 28, 14, "decode", p, t);
        break;
      case 8: props.drawAct8NocConsole(ctx, 0, 0, p, t); break;
    }
    ctx.restore();
  }

  PJ.CampusMap = {
    drawStationIcon,
    WORLD_W: WORLD_W,
    WORLD_H: WORLD_H,
    DIORAMA_BOUNDS: DIORAMA_BOUNDS,
    SPAWN_POINT: SPAWN_POINT,
    ZONES: ZONES,
    ROAD_NODES: ROAD_NODES,
    ROADS: ROADS,
    SOLID_COLLIDERS: SOLID_COLLIDERS,
    lowerPt: lowerPt,
    upperPt: upperPt,
    getFloorAtPoint: getFloorAtPoint,
    getZoneByAct: getZoneByAct,
    getNearestZone: getNearestZone,
    findPath: findPath,
    clampWalkable: clampWalkable,
    isWalkablePoint: isWalkablePoint,
    drawWorldGround: drawWorldGround,
    drawWorldPropsAndBuildings: drawWorldPropsAndBuildings,
    drawMinimap: drawMinimap,
    minimapPointToWorld: minimapPointToWorld
  };
}
