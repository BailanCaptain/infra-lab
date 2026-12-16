import { beginStage, instrument, fontCn, fontMono } from "./cinema-art.js";
import {
  attentionScores,
  attentionWeights,
  candidates as ACT3_CANDS,
  keptMass,
  logits as ACT3_TEMP_LOGITS,
  nucleus,
  softmax as computeTempSoftmax,
  topP,
} from "./cinema-examples.js";

export function registerSkyCinema1To4(PJ) {

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, u) {
    return a + (b - a) * u;
  }

  function subP(p, a, b) {
    if (b <= a) return p >= b ? 1 : 0;
    return clamp((p - a) / (b - a), 0, 1);
  }

  function easeOutCubic(u) {
    var x = 1 - clamp(u, 0, 1);
    return 1 - x * x * x;
  }

  function easeOutQuart(u) {
    var x = 1 - clamp(u, 0, 1);
    return 1 - x * x * x * x;
  }

  function easeInOutCubic(u) {
    var x = clamp(u, 0, 1);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  function easeOutBack(u) {
    var x = clamp(u, 0, 1);
    var c1 = 1.5;
    var c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }

  function hexToRgb(hex) {
    if (!hex || typeof hex !== "string") return [128, 128, 128];
    var h = hex.replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) return [128, 128, 128];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgba(hex, alpha) {
    if (!hex || typeof hex !== "string") return "rgba(128,128,128," + clamp(alpha, 0, 1).toFixed(3) + ")";
    if (hex.indexOf("rgba") === 0 || hex.indexOf("rgb") === 0) return hex;
    var rgb = hexToRgb(hex);
    return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + clamp(alpha, 0, 1).toFixed(3) + ")";
  }

  function mixHex(hexA, hexB, u) {
    var a = hexToRgb(hexA);
    var b = hexToRgb(hexB);
    var k = clamp(u, 0, 1);
    var r = Math.round(lerp(a[0], b[0], k));
    var g = Math.round(lerp(a[1], b[1], k));
    var bl = Math.round(lerp(a[2], b[2], k));
    // rgba() expects hex. An rgb() string would make the tinted badge as
    // opaque as its text and erase the temperature label.
    return "#" + ((r << 16) | (g << 8) | bl).toString(16).padStart(6, "0");
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    var rad = Math.max(0, Math.min(r || 0, 2.5, Math.min(w, h) * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    if (rad > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    if (rad > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    if (rad > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    if (rad > 0) ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function drawPill(ctx, cx, cy, text, P, opts) {
    opts = opts || {};
    var isMono = !!opts.mono;
    var fSize = opts.size || 10.5;
    var padX = opts.padX !== undefined ? opts.padX : 8;
    var h = opts.h || 20;
    var align = opts.align || "center";

    ctx.save();
    ctx.font = isMono ? fontMono(fSize, opts.weight || 700) : fontCn(fSize, opts.weight || 700);
    var tw = ctx.measureText(text).width;
    var w = opts.w || Math.ceil(tw + padX * 2);
    var x = align === "left" ? cx : align === "right" ? cx - w : cx - w * 0.5;
    var y = cy - h * 0.5;

    roundRectPath(ctx, x, y, w, h, opts.radius !== undefined ? opts.radius : 2.2);
    ctx.fillStyle = opts.fill || rgba(P.sunken, 0.9);
    ctx.fill();

    if (opts.stroke !== false) {
      ctx.strokeStyle = opts.stroke || P.lineStrong;
      ctx.lineWidth = opts.lineWidth || 1;
      ctx.stroke();
    }

    ctx.fillStyle = opts.color || P.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + w * 0.5, cy + 0.5);
    ctx.restore();
    return { x: x, y: y, w: w, h: h };
  }

  function drawMatrixBrackets(ctx, x, y, w, h, color, lw) {
    var hook = 6;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw || 1.8;
    ctx.lineCap = "square";
    ctx.beginPath();
    ctx.moveTo(x + hook, y); ctx.lineTo(x, y); ctx.lineTo(x, y + h); ctx.lineTo(x + hook, y + h);
    ctx.moveTo(x + w - hook, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - hook, y + h);
    ctx.stroke();
    ctx.restore();
  }

  function drawPadlock(ctx, cx, cy, size, color, locked) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1.3, size * 0.16);
    var bw = size * 0.82;
    var bh = size * 0.62;
    // Shackle arch
    ctx.beginPath();
    var shackleLift = locked === false ? -size * 0.14 : 0;
    ctx.arc(cx, cy - bh * 0.32 + shackleLift, bw * 0.3, Math.PI, 0);
    ctx.stroke();
    // Lock body
    roundRectPath(ctx, cx - bw * 0.5, cy - bh * 0.28, bw, bh, 2);
    ctx.fill();
    // Keyhole dot
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(cx, cy + bh * 0.02, Math.max(1.1, size * 0.1), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawGear(ctx, cx, cy, outerR, teeth, rot, color, innerFill) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    var innerR = outerR * 0.72;
    var step = (Math.PI * 2) / teeth;
    ctx.beginPath();
    for (var i = 0; i < teeth; i++) {
      var a0 = i * step;
      var a1 = a0 + step * 0.22;
      var a2 = a0 + step * 0.5;
      var a3 = a0 + step * 0.72;
      if (i === 0) ctx.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      else ctx.lineTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
      ctx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
      ctx.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
      ctx.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, outerR * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = innerFill;
    ctx.fill();
    ctx.restore();
  }

  function drawPhaseDial(ctx, cx, cy, r, angle, color, P, opts) {
    opts = opts || {};
    ctx.save();
    // Ring
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = opts.bg || rgba(P.sunken, 0.9);
    ctx.fill();
    ctx.strokeStyle = opts.ringColor || rgba(color, 0.65);
    ctx.lineWidth = opts.ringWidth || 1.3;
    ctx.stroke();

    // 8 fine dial ticks
    ctx.strokeStyle = rgba(P.muted, 0.45);
    ctx.lineWidth = 0.8;
    for (var i = 0; i < 8; i++) {
      var a = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 3.5), cy + Math.sin(a) * (r - 3.5));
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.stroke();
    }

    // Optional reference angle ghost
    if (typeof opts.refAngle === "number") {
      ctx.strokeStyle = rgba(P.accent, 0.35);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(opts.refAngle) * (r - 3), cy + Math.sin(opts.refAngle) * (r - 3));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Pointer hand
    var tx = cx + Math.cos(angle) * (r - 3.5);
    var ty = cy + Math.sin(angle) * (r - 3.5);
    ctx.strokeStyle = color;
    ctx.lineWidth = opts.needleWidth || 2.2;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(tx, ty);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(tx, ty, 2.4, 0, Math.PI * 2);
    ctx.fill();

    // Pivot
    ctx.fillStyle = P.elevated;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawGauge(ctx, cx, cy, r, frac, color, label, pctText, P) {
    var f = clamp(frac, 0, 1);
    var startA = Math.PI * 0.8;
    var endA = Math.PI * 2.2;
    var sweepA = endA - startA;
    var valA = startA + sweepA * f;

    ctx.save();
    // Track arc
    ctx.beginPath();
    ctx.arc(cx, cy, r, startA, endA);
    ctx.strokeStyle = rgba(P.lineStrong, 0.55);
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.stroke();

    // Active value arc
    if (f > 0.01) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, startA, valA);
      ctx.strokeStyle = color;
      ctx.lineWidth = 5;
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Needle
    var nx = cx + Math.cos(valA) * (r - 4);
    var ny = cy + Math.sin(valA) * (r - 4);
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(nx, ny);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Value text
    ctx.font = fontMono(11, 800);
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(pctText, cx, cy + r * 0.52);

    // Label below
    ctx.font = fontCn(9.5, 700);
    ctx.fillStyle = P.muted;
    ctx.fillText(label, cx, cy + r + 10);
    ctx.restore();
  }

  function drawLaserBeam(ctx, x1, y1, x2, y2, color, width, pulse) {
    ctx.save();
    // Outer glow
    ctx.strokeStyle = rgba(color, 0.25);
    ctx.lineWidth = width + 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Core beam
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Bright center core
    ctx.strokeStyle = "rgba(255,255,255,0.65)";
    ctx.lineWidth = Math.max(0.8, width * 0.35);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    if (pulse !== undefined && pulse !== null) {
      var u = ((pulse % 1) + 1) % 1;
      var px = lerp(x1, x2, u);
      var py = lerp(y1, y2, u);
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      ctx.arc(px, py, Math.max(2.2, width * 0.75), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawQuadBezierFlow(ctx, x0, y0, cx, cy, x1, y1, color, width, t, speed) {
    ctx.save();
    // Halo
    ctx.strokeStyle = rgba(color, 0.22);
    ctx.lineWidth = width + 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();

    // Main translucent conduit
    ctx.strokeStyle = rgba(color, 0.78);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();

    // Animated fluid droplets along curve
    var count = width > 9 ? 4 : 2;
    for (var i = 0; i < count; i++) {
      var u = ((t * (speed || 0.75) + i / count) % 1 + 1) % 1;
      var inv = 1 - u;
      var px = inv * inv * x0 + 2 * inv * u * cx + u * u * x1;
      var py = inv * inv * y0 + 2 * inv * u * cy + u * u * y1;
      ctx.fillStyle = "rgba(255,255,255,0.88)";
      ctx.beginPath();
      ctx.arc(px, py, clamp(width * 0.28, 1.5, 4.2), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ========================================================================
     ACT 1: 《文本分词、词表查表与线性层 GEMM》
     ======================================================================== */
  var ACT1_PHASES = [
    {
      title: "BPE 分词与 Token ID 映射",
      label: "分词",
      caption: "示例词表把「喜」和「欢」合成一个词元，再查出对应编号。",
      subtitle: "这里演示字节级 BPE。把 UTF-8 字节按训练好的合并规则逐步合并。切分和编号均为教学示例，实际结果取决于分词器。编号的大小或倍数不表示语义关系。",
    },
    {
      title: "Embedding 词表查表 [V × d]",
      label: "查表",
      caption: "按词元编号取出向量，再按原句顺序逐行排成输入矩阵。",
      alternate: "常规解码时，一条请求每步只用新词元查一行，前面的位置已有 KV 缓存。",
      subtitle: "以 Qwen3-8B 的嵌入表尺寸 151936 × 4096 为例。画面用 6 维示意向量展示 3 个位置怎样按行取值。对比模式中，单条请求普通解码每步只输入 1 个新词元。",
    },
    {
      title: "线性层批量矩阵乘 (GEMM)",
      label: "矩阵乘法",
      caption: "输入矩阵的一行与权重矩阵的一列做点积，得到输出中的一个数。",
      subtitle: "输入激活 X [S × d_in] 的行向量对齐权重矩阵 W [d_in × d_out] 的列执行点积累加，批量映射为输出激活 Y [S × d_out]",
    },
  ];

  var ACT1_X = [
    [0.6, -0.3, 0.8, 0.2, -0.5, 0.4],
    [0.9, 0.5, -0.2, 0.7, 0.3, -0.6],
    [-0.4, 0.8, 0.5, -0.3, 0.9, 0.2],
  ];
  var ACT1_W = [
    [0.5, -0.2, 0.7, 0.1],
    [-0.3, 0.8, 0.2, 0.6],
    [0.6, 0.1, -0.4, 0.5],
    [0.2, 0.7, 0.3, -0.3],
    [-0.5, 0.4, 0.8, 0.2],
    [0.4, -0.6, 0.2, 0.7],
  ];
  var ACT1_Y = (function () {
    var out = [];
    for (var r = 0; r < 3; r++) {
      var row = [];
      for (var c = 0; c < 4; c++) {
        var s = 0;
        for (var k = 0; k < 6; k++) s += ACT1_X[r][k] * ACT1_W[k][c];
        row.push(Number(s.toFixed(2)));
      }
      out.push(row);
    }
    return out;
  })();

  function renderAct1(ctx, stageBox, phaseIdx, p, t, theme, pal, experimentAlt) {
    var P = beginStage(ctx, stageBox, theme, pal);
    p = clamp(Number.isFinite(p) ? p : 0, 0, 1);
    t = Number.isFinite(t) ? t : 0;
    phaseIdx = clamp(phaseIdx | 0, 0, 2);
    var alt = !!experimentAlt;
    if (phaseIdx === 0) drawAct1Phase0(ctx, P, p, t, alt);
    else if (phaseIdx === 1) drawAct1Phase1(ctx, P, p, t, alt);
    else drawAct1Phase2(ctx, P, p, t, alt);
    ctx.restore();
  }

  // Act 1 · Phase 0: BPE 分词与 Token ID 映射
  function drawAct1Phase0(ctx, P, p, t, alt) {
    // Timeline: UTF-8 split (0..0.28), BPE merge (0.28..0.64), discrete Token IDs & index constraint (0.58..1.0)
    var splitU = easeOutCubic(subP(p, 0.04, 0.28));
    var mergeU = easeInOutCubic(subP(p, 0.26, 0.62));
    var slashU = alt ? 1 : easeOutCubic(subP(p, 0.58, 0.80));

    // 1. Left Card: 4 Input Characters "我 喜 欢 猫"
    instrument(ctx, 12, 12, 134, 212, P, {
      header: "输入文本",
      accent: P.ink,
    });

    var srcChars = [
      { ch: "我", y: 60, merge: false },
      { ch: "喜", y: 105, merge: true },
      { ch: "欢", y: 147, merge: true },
      { ch: "猫", y: 194, merge: false },
    ];
    for (var ci = 0; ci < 4; ci++) {
      var sc = srcChars[ci];
      var pushX = lerp(0, 6, splitU);
      var chY = sc.y;
      if (sc.merge) {
        chY = lerp(sc.y, 126 + (ci === 1 ? -17 : 17), mergeU * 0.45);
      }
      roundRectPath(ctx, 32 + pushX, chY - 17, 94, 34, 7);
      ctx.fillStyle = sc.merge ? rgba(P.tokenSoft, 0.92) : rgba(P.elevated, 0.92);
      ctx.fill();
      ctx.strokeStyle = sc.merge ? P.token : P.lineStrong;
      ctx.lineWidth = sc.merge ? 1.5 : 1.1;
      ctx.stroke();

      ctx.font = fontCn(20, 800);
      ctx.fillStyle = sc.merge ? P.tokenInk : P.ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(sc.ch, 79 + pushX, chY + 1);
    }

    // 2. Center Chamber: UTF-8 Byte Sequence -> BPE Merge Rules -> Discrete Token IDs
    instrument(ctx, 160, 12, 464, 212, P, {
      header: "UTF-8 字节 → BPE 按规则合并",
      headerRight: "Token ID",
      headerRightMono: true,
      accent: P.token,
    });

    var lanes = [
      {
        word: "「我」",
        id: "#1516",
        y: 66,
        groups: [{ bytes: ["E6", "88", "91"], startY: 66 }],
      },
      {
        word: "「喜欢」",
        id: "#9942",
        y: 126,
        isHeroMerge: true,
        groups: [
          { bytes: ["E5", "96", "9C"], startY: 104 },
          { bytes: ["E6", "AC", "A2"], startY: 148 },
        ],
      },
      {
        word: "「猫」",
        id: "#4081",
        y: 188,
        groups: [{ bytes: ["E7", "8C", "AB"], startY: 188 }],
      },
    ];

    for (var li = 0; li < lanes.length; li++) {
      var lane = lanes[li];
      // Empty readers and perforated feed strips stay in place while the
      // bytes enter. The two parts of 喜欢 share a single token socket.
      ctx.save();
      const centerY = lane.y;
      roundRectPath(ctx, 417, centerY - 19, 196, 39, 2);
      ctx.fillStyle = P.sunken;
      ctx.fill();
      ctx.strokeStyle = P.line;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = P.lineStrong;
      ctx.fillRect(423, centerY - 10, 3, 20);
      ctx.fillStyle = P.line;
      for (var hole = 0; hole < 5; hole++) ctx.fillRect(566 + hole * 8, centerY - 4, 4, 8);
      for (const group of lane.groups) {
        const feedY = lerp(group.startY, centerY, mergeU);
        ctx.strokeStyle = P.tapeEdge;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([3, 5]);
        ctx.lineDashOffset = -Math.round(splitU * 48 + mergeU * 24);
        ctx.beginPath();
        ctx.moveTo(172, feedY - 14);
        ctx.lineTo(374, feedY - 14);
        ctx.moveTo(172, feedY + 14);
        ctx.lineTo(374, feedY + 14);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = P.line;
        ctx.beginPath();
        ctx.moveTo(172, feedY);
        ctx.lineTo(374, feedY);
        ctx.lineTo(397, centerY);
        ctx.lineTo(416, centerY);
        ctx.stroke();
      }
      ctx.fillStyle = mergeU > 0.65 ? P.token : P.copper;
      ctx.fillRect(395, centerY - 3, 5, 6);
      ctx.restore();
      var flatBytes = [];
      for (var gi = 0; gi < lane.groups.length; gi++) {
        var grp = lane.groups[gi];
        for (var bi = 0; bi < grp.bytes.length; bi++) {
          flatBytes.push({
            hex: grp.bytes[bi],
            groupIdx: gi,
            localIdx: bi,
            startY: grp.startY,
          });
        }
      }

      var n = flatBytes.length;
      var chipW = n === 6 ? 27 : 32;
      var chipH = 22;
      var mergedGap = 2;
      var mergedTotalW = n * chipW + (n - 1) * mergedGap;
      var mergedStartX = 278 - mergedTotalW * 0.5;

      // Pair-merge convergence curves for high-frequency pair "喜" + "欢"
      if (lane.isHeroMerge && mergeU > 0.05 && mergeU < 0.92) {
        var arcAlpha = Math.sin(clamp((mergeU - 0.05) / 0.87, 0, 1) * Math.PI);
        ctx.save();
        ctx.strokeStyle = rgba(P.token, 0.72 * arcAlpha);
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        var spreadY = lerp(22, 2, mergeU);
        ctx.beginPath();
        ctx.moveTo(230, lane.y - spreadY);
        ctx.quadraticCurveTo(278, lane.y, 326, lane.y + spreadY);
        ctx.moveTo(230, lane.y + spreadY);
        ctx.quadraticCurveTo(278, lane.y, 326, lane.y - spreadY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // UTF-8 hex byte chips merging along BPE rules
      var byteAlpha = 1 - subP(p, 0.64, 0.76) * 0.12;
      for (var fi = 0; fi < n; fi++) {
        var fb = flatBytes[fi];
        var spreadStartX = n === 6
          ? (fb.groupIdx === 0 ? 176 + fb.localIdx * 38 : 268 + fb.localIdx * 38)
          : 186 + fb.localIdx * 54;
        var originX = lerp(168 + fb.localIdx * (chipW + 2), spreadStartX, splitU);
        var targetX = mergedStartX + fi * (chipW + mergedGap);
        var curX = lerp(originX, targetX, mergeU);
        var curY = lerp(fb.startY, lane.y, mergeU);

        ctx.save();
        ctx.globalAlpha = clamp(splitU * 1.4, 0, 1) * byteAlpha;
        roundRectPath(ctx, curX, curY - chipH * 0.5, chipW, chipH, 4);
        ctx.fillStyle = mergeU > 0.65 ? P.tokenSoft : rgba(P.elevated, 0.92);
        ctx.fill();
        ctx.strokeStyle = mergeU > 0.65 ? P.token : P.lineStrong;
        ctx.lineWidth = mergeU > 0.65 ? 1.4 : 1;
        ctx.stroke();

        ctx.font = fontMono(9.5, 700);
        ctx.fillStyle = mergeU > 0.65 ? P.tokenInk : P.ink2;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(fb.hex, curX + chipW * 0.5, curY + 0.5);
        ctx.restore();
      }

      // Merge confirmation pulse ring
      var impactU = subP(p, 0.52, 0.78);
      if (impactU > 0 && impactU < 1) {
        var ringAlpha = (1 - impactU) * (lane.isHeroMerge ? 0.95 : 0.6);
        var ringR = lerp(8, lane.isHeroMerge ? 52 : 34, easeOutCubic(impactU));
        ctx.save();
        ctx.strokeStyle = rgba(P.token, ringAlpha);
        ctx.lineWidth = lane.isHeroMerge ? 3 : 2;
        ctx.beginPath();
        ctx.arc(278, lane.y, ringR, 0, Math.PI * 2);
        ctx.stroke();
        var sparkCount = lane.isHeroMerge ? 8 : 5;
        for (var sp = 0; sp < sparkCount; sp++) {
          var sa = (sp * Math.PI * 2) / sparkCount + t * 0.4;
          var sr = ringR * 0.82;
          ctx.fillStyle = rgba(P.token, ringAlpha);
          ctx.beginPath();
          ctx.arc(278 + Math.cos(sa) * sr, lane.y + Math.sin(sa) * sr * 0.45, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Mapping ray from merged byte sequence -> discrete Token ID
      if (mergeU > 0.65) {
        drawLaserBeam(ctx, mergedStartX + mergedTotalW + 6, lane.y, 412, lane.y, P.token, 1.8, t * 0.9 + li * 0.27);
      }

      // Token Block on right half of center card
      var enter = easeOutBack(subP(p, 0.56 + li * 0.025, 0.82 + li * 0.025));
      if (enter > 0.01) {
        var bx = 418 + lerp(9, 0, clamp(enter, 0, 1));
        var by = lane.y - 18;
        var bw = 194;
        var bh = 36;
        ctx.save();
        ctx.globalAlpha = clamp(enter, 0, 1);

        roundRectPath(ctx, bx, by + 4, bw, bh, 7);
        ctx.fillStyle = rgba(P.token, 0.35);
        ctx.fill();

        roundRectPath(ctx, bx, by, bw, bh, 7);
        ctx.fillStyle = P.tokenSoft;
        ctx.fill();
        ctx.strokeStyle = P.token;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        roundRectPath(ctx, bx + 3, by + 3, 5, bh - 6, 2.5);
        ctx.fillStyle = P.token;
        ctx.fill();

        ctx.font = fontCn(14, 800);
        ctx.fillStyle = P.ink;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(lane.word, bx + 15, lane.y + 0.5);

        drawPill(ctx, bx + bw - 10, lane.y, lane.id, P, {
          align: "right",
          mono: true,
          size: 11.5,
          h: 22,
          padX: 8,
          fill: P.elevated,
          stroke: P.token,
          color: P.tokenInk,
        });
        ctx.restore();
      }
    }

    // Doubling an index does not double its meaning.
    instrument(ctx, 638, 12, 210, 212, P, {
      header: "教学词表 · 编号示例",
      accent: P.accent,
      stroke: alt ? P.accent : rgba(P.accent, 0.55),
      lineWidth: alt ? 2 : 1,
    });

    var idBadges = ["#1516", "#9942", "#4081"];
    for (var pi = 0; pi < 3; pi++) {
      drawPill(ctx, 676 + pi * 67, 54, idBadges[pi], P, {
        mono: true,
        size: 9.5,
        h: 20,
        padX: 6,
        fill: rgba(P.tokenSoft, 0.85),
        stroke: rgba(P.token, 0.6),
        color: P.tokenInk,
      });
    }

    // Center equation stage box
    roundRectPath(ctx, 652, 78, 182, 72, 8);
    ctx.fillStyle = rgba(P.accentSoft, 0.72);
    ctx.fill();
    ctx.strokeStyle = rgba(P.accent, 0.65);
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.font = fontMono(16, 800);
    ctx.fillStyle = P.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ID × 2", 743, 102);

    ctx.font = fontMono(16.5, 800);
    ctx.fillStyle = P.accent;
    ctx.fillText("语义也 × 2 ?", 743, 128);

    // Diagonal invalidation slash across arithmetic assumption
    if (slashU > 0.02) {
      ctx.save();
      var sx1 = 666;
      var sy1 = 144;
      var sx2 = lerp(666, 822, slashU);
      var sy2 = lerp(144, 84, slashU);
      ctx.strokeStyle = rgba(P.accent, 0.28);
      ctx.lineWidth = 10;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(sx1, sy1);
      ctx.lineTo(sx2, sy2);
      ctx.stroke();

      ctx.strokeStyle = P.accent;
      ctx.lineWidth = 3.8;
      ctx.beginPath();
      ctx.moveTo(sx1, sy1);
      ctx.lineTo(sx2, sy2);
      ctx.stroke();
      ctx.restore();
    }

    // Strict engineering explanation
    ctx.font = fontCn(10, 700);
    ctx.fillStyle = P.ink2;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Token ID 为离散词表索引", 743, 169);

    drawPill(ctx, 743, 196, "编号大小不代表语义强弱", P, {
      size: 10.5,
      h: 25,
      padX: 10,
      fill: P.accent,
      stroke: false,
      color: P.onSignal,
    });
  }

  // Act 1 · Phase 1: Embedding 词表查表 [V × d]
  function drawAct1Phase1(ctx, P, p, t, alt) {
    // 1. Left Column: Discrete Token IDs
    instrument(ctx, 12, 12, 136, 212, P, {
      header: "Token ID 序列",
      accent: P.token,
    });

    var keys = [
      { word: "「我」", id: "#1516", y: 74, rowSlot: 0, targetRow: 0 },
      { word: "「喜欢」", id: "#9942", y: 128, rowSlot: 2, targetRow: 1 },
      { word: "「猫」", id: "#4081", y: 182, rowSlot: 1, targetRow: 2 },
    ];
    var rowSlotYs = keys.map(function (k) { return k.y; });
    var rowSlotIds = ["#1516", "#4081", "#9942"];
    var rowDataMap = [0, 2, 1]; // slot -> ACT1_X row
    var cellPalette = [P.token, P.kv, P.weight, P.comm, P.accent, P.ice];

    for (var i = 0; i < 3; i++) {
      var k = keys[i];
      var isDecodeRow = alt && i === 2;
      var dimAlt = alt && i !== 2;
      var fireU = alt ? (isDecodeRow ? 1 : 0) : easeOutCubic(subP(p, i * 0.16, i * 0.16 + 0.24));

      ctx.save();
      if (dimAlt) ctx.globalAlpha = 0.34;
      roundRectPath(ctx, 22, k.y - 17, 116, 34, 7);
      ctx.fillStyle = fireU > 0.1 ? (isDecodeRow ? P.accentSoft : P.tokenSoft) : rgba(P.sunken, 0.85);
      ctx.fill();
      ctx.strokeStyle = fireU > 0.1 ? (isDecodeRow ? P.accent : P.token) : P.lineStrong;
      ctx.lineWidth = isDecodeRow ? 2 : 1.5;
      ctx.stroke();

      ctx.font = fontCn(12, 800);
      ctx.fillStyle = P.ink;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(k.word, 30, k.y + 0.5);

      ctx.font = fontMono(10.5, 700);
      ctx.fillStyle = isDecodeRow ? P.accent : P.tokenInk;
      ctx.textAlign = "right";
      ctx.fillText(k.id, 130, k.y + 0.5);
      ctx.restore();
    }

    // 2. Center 3D Matrix Block: W_embed [151936 × 4096]
    var cabX = 204;
    var cabY = 22;
    var cabW = 206;
    var cabH = 198;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cabX, cabY);
    ctx.lineTo(cabX + 14, cabY - 10);
    ctx.lineTo(cabX + cabW + 14, cabY - 10);
    ctx.lineTo(cabX + cabW, cabY);
    ctx.closePath();
    ctx.fillStyle = rgba(P.weight, P.isDark ? 0.28 : 0.22);
    ctx.fill();
    ctx.strokeStyle = rgba(P.weight, 0.7);
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cabX + cabW, cabY);
    ctx.lineTo(cabX + cabW + 14, cabY - 10);
    ctx.lineTo(cabX + cabW + 14, cabY + cabH - 10);
    ctx.lineTo(cabX + cabW, cabY + cabH);
    ctx.closePath();
    ctx.fillStyle = rgba(P.weight, P.isDark ? 0.18 : 0.14);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    instrument(ctx, cabX, cabY, cabW, cabH, P, {
      header: "W_embed",
      headerRight: "[151936 × 4096]",
      headerRightMono: true,
      accent: P.weight,
      stroke: rgba(P.weight, 0.75),
      radius: 6,
    });

    var faintRows = [52, 101, 155, 208];
    ctx.font = fontMono(8.5, 600);
    ctx.fillStyle = P.faint;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (var fr = 0; fr < faintRows.length; fr++) {
      ctx.fillText(fr === 0 ? "row #0000 · · ·" : fr === 3 ? "· · · row #151935" : "⋮  词表其余行  ⋮", cabX + cabW * 0.5, faintRows[fr]);
    }

    // Row-index lookup beams from Token ID -> W_embed row index
    for (var li = 0; li < 3; li++) {
      if (alt && li !== 2) continue;
      var lk = keys[li];
      var beamU = alt ? 1 : easeOutCubic(subP(p, li * 0.16, li * 0.16 + 0.22));
      if (beamU > 0.02) {
        var toY = rowSlotYs[lk.rowSlot];
        var ex = lerp(148, cabX + 4, beamU);
        var ey = lerp(lk.y, toY, beamU);
        drawLaserBeam(ctx, 148, lk.y, ex, ey, alt ? P.accent : P.token, 2, t * 1.1 + li * 0.3);
        if (beamU > 0.85) {
          ctx.fillStyle = alt ? P.accent : P.token;
          ctx.beginPath();
          ctx.arc(cabX + 4, toY, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 3. Right Stage: Input Activation Matrix X [S × d]
    instrument(ctx, 560, 12, 288, 212, P, {
      header: "输入激活 X",
      headerRight: alt ? "Decode [1 × d]" : "[S × d] (示例 3×6)",
      headerRightMono: true,
      accent: alt ? P.accent : P.kv,
      stroke: alt ? P.accent : rgba(P.lineStrong, 0.75),
    });

    // Vectors enter from the left. Reserve the far side for the row labels
    // so they remain legible even when playback pauses during a transfer.
    var matLeft = 578;
    var matTop = 58;
    var cellW = 34;
    var cellH = 38;
    var cellGap = 4;
    var matW = 6 * cellW + 5 * cellGap;
    var matH = 3 * cellH + 2 * cellGap;
    drawMatrixBrackets(ctx, matLeft - 6, matTop - 5, matW + 12, matH + 10, alt ? P.accent : P.kv, 2);

    var rowNames = ["我", "喜欢", "猫"];
    var matRowYs = [matTop + 19, matTop + 61, matTop + 103];

    // 3 Sliding Row Vectors extracted from W_embed -> assembled into X [S × d]
    for (var dr = 0; dr < 3; dr++) {
      var seqIdx = rowDataMap[dr]; // 0, 2, 1
      var isAltTarget = alt && seqIdx === 2;
      var dimRow = alt && seqIdx !== 2;
      var pullU = alt ? (isAltTarget ? 1 : 0) : easeOutBack(subP(p, seqIdx * 0.16 + 0.12, seqIdx * 0.16 + 0.44));
      var flyU = alt ? (isAltTarget ? 1 : 0) : easeInOutCubic(subP(p, seqIdx * 0.15 + 0.36, seqIdx * 0.15 + 0.66));
      var slideDx = clamp(pullU, 0, 1.04) * 55;
      var dy = rowSlotYs[dr] - 15;
      var dx = cabX + 10 + slideDx;
      var dw = 186;
      var dh = 30;

      ctx.save();
      if (dimRow) ctx.globalAlpha = 0.28;

      // Matrix row slot recess
      roundRectPath(ctx, cabX + 10, dy, dw, dh, 4);
      ctx.fillStyle = rgba(P.sunken, 0.95);
      ctx.fill();

      // 3D edge of extracted row vector
      roundRectPath(ctx, dx, dy + 4, dw, dh, 4);
      ctx.fillStyle = rgba(isAltTarget ? P.accent : P.weight, 0.35);
      ctx.fill();

      // Extracted row vector bar
      roundRectPath(ctx, dx, dy, dw, dh, 4);
      ctx.fillStyle = pullU > 0.1 ? (isAltTarget ? P.accentSoft : P.weightSoft) : rgba(P.elevated, 0.9);
      ctx.fill();
      ctx.strokeStyle = pullU > 0.1 ? (isAltTarget ? P.accent : P.weight) : P.lineStrong;
      ctx.lineWidth = isAltTarget ? 1.8 : 1.5;
      ctx.stroke();

      // Index handle indicator on right end of row vector
      roundRectPath(ctx, dx + dw - 6, dy + 8, 9, 14, 3);
      ctx.fillStyle = isAltTarget ? P.accent : P.weight;
      ctx.fill();

      // Row index tag
      ctx.font = fontMono(9.5, 700);
      ctx.fillStyle = isAltTarget ? P.accent : P.weightInk;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(rowSlotIds[dr], dx + 6, dy + dh * 0.5 + 0.5);

      var vec = ACT1_X[seqIdx];
      var destRowY = matRowYs[seqIdx];

      // Row label in Matrix X
      ctx.font = fontCn(11.5, 800);
      ctx.fillStyle = flyU > 0.5 ? P.ink : P.faint;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(rowNames[seqIdx], matLeft + matW + 25, destRowY + 0.5);

      for (var c = 0; c < 6; c++) {
        var srcX = dx + 48 + c * 21;
        var srcY = dy + 5;
        var dstX = matLeft + c * (cellW + cellGap);
        var dstY = matTop + seqIdx * (cellH + cellGap);

        roundRectPath(ctx, srcX, srcY, 18, 20, 3);
        ctx.fillStyle = rgba(cellPalette[c], 0.25);
        ctx.fill();
        ctx.strokeStyle = rgba(cellPalette[c], 0.55);
        ctx.lineWidth = 0.8;
        ctx.stroke();

        // The rightmost cell leads. Trailing values keep their order as the row widens.
        var stagger = clamp((flyU - (5 - c) * 0.026) / 0.87, 0, 1);
        var arcLift = Math.sin(stagger * Math.PI) * (seqIdx === 2 ? 12 : -12);
        var curX = lerp(srcX, dstX, stagger);
        var curY = lerp(srcY, dstY, stagger) + arcLift;
        var curW = lerp(18, cellW, stagger);
        var curH = lerp(20, cellH, stagger);

        ctx.save();
        roundRectPath(ctx, curX, curY, curW, curH, 4);
        var col = cellPalette[c];
        var val = vec[c];
        ctx.fillStyle = rgba(col, stagger > 0.7 ? 0.22 + Math.abs(val) * 0.36 : 0.72);
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = stagger > 0.7 ? 1.3 : 1.1;
        ctx.stroke();

        if (stagger > 0.91) {
          ctx.globalAlpha = clamp((stagger - 0.91) / 0.09, 0, 1) * (dimRow ? 0.28 : 1);
          ctx.font = fontMono(9.5, 700);
          ctx.fillStyle = P.ink;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText((val >= 0 ? "+" : "") + val.toFixed(1), curX + curW * 0.5, curY + curH * 0.5 + 0.5);
        }
        ctx.restore();
      }
      ctx.restore();
    }

    drawPill(ctx, 704, 204, "单请求常规解码每步查 1 行 [1 × d]", P, {
      size: 10,
      h: 21,
      padX: 10,
      fill: alt ? P.accent : P.kvSoft,
      stroke: alt ? false : rgba(P.kv, 0.55),
      color: alt ? P.onSignal : P.kvInk,
    });
  }

  // Act 1 · Phase 2: 线性层批量矩阵乘 (GEMM)
  function drawAct1Phase2(ctx, P, p, t, alt) {
    var schedule = [
      [0, 0], [0, 1], [0, 3],
      [1, 0], [1, 2], [2, 3],
    ];
    var totalSteps = schedule.length;
    var exact = p * totalSteps;
    var stepIdx = Math.min(totalSteps - 1, Math.floor(exact));
    var u = clamp(exact - stepIdx, 0, 1);
    var activeR = schedule[stepIdx][0];
    var activeC = schedule[stepIdx][1];
    var rowNames = ["我", "喜欢", "猫"];

    // Sub-phases within each dot-product MAC cycle:
    // 0.00 -> 0.40: Row vector lifts from X & aligns vertically alongside W column
    // 0.40 -> 0.70: Elementwise products (x_ik * w_kj) flash at paired positions
    // 0.64 -> 0.96: Summed dot product Σ flows into Y[r, c]
    var rotU = easeInOutCubic(subP(u, 0.0, 0.40));
    var hitU = subP(u, 0.40, 0.70);
    var funnelU = easeInOutCubic(subP(u, 0.64, 0.96));

    // 1. Left Card: Input Activation X [S × d_in]
    instrument(ctx, 12, 12, 210, 190, P, {
      header: "输入激活 X",
      headerRight: "[S × d_in]",
      headerRightMono: true,
      accent: P.kv,
    });

    var xLeft = 48;
    var xTop = 64;
    var xCell = 24;
    var xGap = 3;
    var xW = 6 * xCell + 5 * xGap;
    var xH = 3 * xCell + 2 * xGap;
    drawMatrixBrackets(ctx, xLeft - 5, xTop - 5, xW + 10, xH + 10, P.kv, 1.8);

    for (var r = 0; r < 3; r++) {
      var isAct = r === activeR;
      var ry = xTop + r * (xCell + xGap);
      if (isAct) {
        roundRectPath(ctx, xLeft - 3, ry - 2, xW + 6, xCell + 4, 4);
        ctx.fillStyle = rgba(P.kv, 0.16);
        ctx.fill();
        ctx.strokeStyle = P.kv;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.font = fontCn(10.5, isAct ? 800 : 600);
      ctx.fillStyle = isAct ? P.kvInk : P.muted;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(rowNames[r], xLeft - 9, ry + xCell * 0.5 + 0.5);

      for (var k = 0; k < 6; k++) {
        var cx = xLeft + k * (xCell + xGap);
        var val = ACT1_X[r][k];
        roundRectPath(ctx, cx, ry, xCell, xCell, 3);
        ctx.fillStyle = rgba(P.kv, (0.14 + Math.abs(val) * 0.4) * (isAct ? 1.2 : 0.55));
        ctx.fill();
        ctx.strokeStyle = isAct ? P.kv : P.line;
        ctx.lineWidth = isAct ? 1.1 : 0.7;
        ctx.stroke();

        ctx.font = fontMono(8, 700);
        ctx.fillStyle = isAct ? P.ink : P.muted;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(val.toFixed(1), cx + xCell * 0.5, ry + xCell * 0.5 + 0.5);
      }
    }

    drawPill(ctx, 117, 180, "行 X[" + activeR + ",:] 对齐权重列", P, {
      mono: true,
      size: 9.5,
      h: 20,
      fill: P.kvSoft,
      stroke: rgba(P.kv, 0.6),
      color: P.kvInk,
    });

    // 2. Center Card: Weight Matrix W [d_in × d_out]
    instrument(ctx, 304, 12, 174, 190, P, {
      header: "权重矩阵 W",
      headerRight: "[d_in × d_out]",
      headerRightMono: true,
      accent: P.weight,
    });

    var wLeft = 330;
    var wTop = 44;
    var wCellW = 28;
    var wCellH = 21;
    var wGap = 3;
    var wW = 4 * wCellW + 3 * wGap;
    var wH = 6 * wCellH + 5 * wGap;
    drawMatrixBrackets(ctx, wLeft - 5, wTop - 4, wW + 10, wH + 8, P.weight, 1.8);

    var activeColX = wLeft + activeC * (wCellW + wGap);
    roundRectPath(ctx, activeColX - 2, wTop - 2, wCellW + 4, wH + 4, 4);
    ctx.fillStyle = rgba(P.weight, 0.18);
    ctx.fill();
    ctx.strokeStyle = P.weight;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    for (var wr = 0; wr < 6; wr++) {
      for (var wc = 0; wc < 4; wc++) {
        var wx = wLeft + wc * (wCellW + wGap);
        var wy = wTop + wr * (wCellH + wGap);
        var wv = ACT1_W[wr][wc];
        var isCol = wc === activeC;
        roundRectPath(ctx, wx, wy, wCellW, wCellH, 3);
        ctx.fillStyle = rgba(P.weight, (0.14 + Math.abs(wv) * 0.42) * (isCol ? 1.25 : 0.5));
        ctx.fill();
        ctx.strokeStyle = isCol ? P.weight : P.line;
        ctx.lineWidth = isCol ? 1.2 : 0.7;
        ctx.stroke();

        ctx.font = fontMono(8.2, 700);
        ctx.fillStyle = isCol ? P.ink : P.muted;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(wv.toFixed(1), wx + wCellW * 0.5, wy + wCellH * 0.5 + 0.5);
      }
    }

    // 3. Flying + 90° Clockwise Rotating Row Vector from X -> Flush Left of W Active Column
    var startCenterX = xLeft + xW * 0.5;
    var startCenterY = xTop + activeR * (xCell + xGap) + xCell * 0.5;
    // Rotate X in the empty slot between the two instruments. The four
    // weight columns remain legible throughout all six dot products.
    var snapCenterX = 264;
    var snapCenterY = wTop + wH * 0.5;
    var flyCenterX = lerp(startCenterX, snapCenterX, rotU);
    var flyCenterY = lerp(startCenterY, snapCenterY, Math.min(rotU * 2, 1));
    var angle = rotU * (Math.PI * 0.5);
    var cellPitch = lerp(xCell + xGap, wCellH + wGap, rotU);
    var flyAlpha = subP(u, 0, 0.08) * (1 - subP(u, 0.88, 1.0));
    ctx.save();
    ctx.strokeStyle = P.lineStrong;
    ctx.lineWidth = 1;
    roundRectPath(ctx, snapCenterX - 17, wTop - 6, 34, wH + 12, 2);
    ctx.fillStyle = P.sunken;
    ctx.fill();
    ctx.stroke();
    for (var contact = 0; contact < 6; contact++) {
      var pinY = wTop + contact * (wCellH + wGap) + wCellH * 0.5;
      ctx.fillStyle = P.lineStrong;
      ctx.fillRect(snapCenterX - 14, pinY - 1, 28, 2);
      ctx.strokeStyle = P.lineStrong;
      ctx.beginPath();
      ctx.moveTo(snapCenterX + 17, pinY);
      ctx.lineTo(303, pinY);
      ctx.stroke();
      if (hitU > 0 && hitU < 1) {
        ctx.fillStyle = P.kv;
        ctx.fillRect(snapCenterX + 17 + 18 * hitU, pinY - 1.5, 4, 3);
      }
    }
    ctx.font = fontMono(11, 800);
    ctx.fillStyle = P.kvInk;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillText("×", 292, 115);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = clamp(flyAlpha, 0, 1);
    ctx.translate(flyCenterX, flyCenterY);
    ctx.rotate(angle);

    var stripLen = 5 * cellPitch + 24;
    roundRectPath(ctx, -stripLen * 0.5 - 3, -14, stripLen + 6, 28, 6);
    ctx.fillStyle = P.kvSoft;
    ctx.fill();
    ctx.strokeStyle = P.kv;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    for (var fk = 0; fk < 6; fk++) {
      var lx = (fk - 2.5) * cellPitch;
      var fv = ACT1_X[activeR][fk];
      roundRectPath(ctx, lx - 11, -11, 22, 22, 3);
      ctx.fillStyle = P.kv;
      ctx.fill();
      ctx.save();
      ctx.translate(lx, 0);
      ctx.rotate(-angle);
      ctx.globalAlpha *= subP(rotU, 0.7, 0.98);
      ctx.font = fontMono(8, 700);
      ctx.fillStyle = P.onSignal;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(fv.toFixed(1), 0, 0.5);
      ctx.restore();
    }
    ctx.restore();

    // 4. Simultaneous 6-Pair Multiply-Accumulate Flashes
    if (hitU > 0.02 && hitU < 0.98) {
      var flash = Math.sin(hitU * Math.PI);
      for (var hk = 0; hk < 6; hk++) {
        var sy = wTop + hk * (wCellH + wGap) + wCellH * 0.5;
        var sx = activeColX - 2;
        ctx.save();
        ctx.fillStyle = rgba(P.accent, 0.35 * flash);
        ctx.beginPath();
        ctx.arc(sx, sy, 10 * flash, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.arc(sx, sy, 3.2 * flash, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 5. Right Card: Output Activation Y [S × d_out]
    instrument(ctx, 598, 12, 250, 190, P, {
      header: "输出激活 Y",
      headerRight: "[S × d_out]",
      headerRightMono: true,
      accent: P.token,
    });

    var yLeft = 648;
    var yTop = 58;
    var yCellW = 38;
    var yCellH = 28;
    var yGap = 5;
    var yW = 4 * yCellW + 3 * yGap;
    var yH = 3 * yCellH + 2 * yGap;
    drawMatrixBrackets(ctx, yLeft - 6, yTop - 5, yW + 12, yH + 10, P.token, 1.8);

    // Summation Accumulator (Σ) between W and Y
    var funnelX = 540;
    var funnelY = 114;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(492, 50);
    ctx.lineTo(funnelX + 26, funnelY - 12);
    ctx.lineTo(funnelX + 26, funnelY + 12);
    ctx.lineTo(492, 178);
    ctx.closePath();
    ctx.fillStyle = rgba(P.token, 0.08 + 0.12 * funnelU);
    ctx.fill();
    ctx.strokeStyle = rgba(P.token, 0.45 + 0.45 * funnelU);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.font = fontMono(16, 800);
    ctx.fillStyle = P.tokenInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Σ", funnelX - 6, funnelY);
    ctx.restore();

    var targetYCellX = yLeft + activeC * (yCellW + yGap) + yCellW * 0.5;
    var targetYCellY = yTop + activeR * (yCellH + yGap) + yCellH * 0.5;
    if (hitU > 0.25 || funnelU > 0) {
      var rayAlpha = clamp(hitU * 1.4, 0, 1) * (1 - subP(funnelU, 0.7, 1));
      if (rayAlpha > 0.02) {
        for (var rk = 0; rk < 6; rk++) {
          var ry0 = wTop + rk * (wCellH + wGap) + wCellH * 0.5;
          ctx.save();
          ctx.strokeStyle = rgba(P.accent, 0.6 * rayAlpha);
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(activeColX + wCellW, ry0);
          ctx.lineTo(activeColX + wCellW + 3, ry0 + 10);
          ctx.lineTo(wLeft + wW + 8, ry0 + 10);
          ctx.lineTo(funnelX + 22, funnelY);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    for (var yr = 0; yr < 3; yr++) {
      var yry = yTop + yr * (yCellH + yGap);
      ctx.font = fontCn(11, yr === activeR ? 800 : 600);
      ctx.fillStyle = yr === activeR ? P.tokenInk : P.muted;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(rowNames[yr] + "'", yLeft - 11, yry + yCellH * 0.5 + 0.5);

      for (var yc = 0; yc < 4; yc++) {
        var ycx = yLeft + yc * (yCellW + yGap);
        var isCurr = yr === activeR && yc === activeC;
        var flatOrder = yr * 4 + yc;
        var curFlat = activeR * 4 + activeC;
        var filled = flatOrder < curFlat || (isCurr && funnelU > 0.72);
        var yv = ACT1_Y[yr][yc];

        roundRectPath(ctx, ycx, yry, yCellW, yCellH, 4);
        if (isCurr && funnelU > 0.65) {
          ctx.fillStyle = rgba(P.accent, 0.28);
          ctx.fill();
          ctx.strokeStyle = P.accent;
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (filled) {
          ctx.fillStyle = rgba(P.token, 0.16 + Math.min(0.38, Math.abs(yv) * 0.34));
          ctx.fill();
          ctx.strokeStyle = rgba(P.token, 0.75);
          ctx.lineWidth = 1.1;
          ctx.stroke();
        } else {
          ctx.fillStyle = rgba(P.sunken, 0.75);
          ctx.fill();
          ctx.strokeStyle = P.line;
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }

        if (filled) {
          ctx.font = fontMono(9.5, 800);
          ctx.fillStyle = isCurr ? P.accent : P.ink;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText((yv >= 0 ? "+" : "") + yv.toFixed(2), ycx + yCellW * 0.5, yry + yCellH * 0.5 + 0.5);
        }
      }
    }

    if (funnelU > 0.05 && funnelU < 0.94) {
      var orbX = lerp(funnelX + 20, targetYCellX, funnelU);
      var orbY = lerp(funnelY, targetYCellY, funnelU) - Math.sin(funnelU * Math.PI) * 18;
      ctx.save();
      ctx.fillStyle = rgba(P.accent, 0.32);
      ctx.beginPath();
      ctx.arc(orbX, orbY, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = P.accent;
      ctx.beginPath();
      ctx.arc(orbX, orbY, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    var liveVal = ACT1_Y[activeR][activeC];
    drawPill(ctx, 723, 180, "Y[" + activeR + "," + activeC + "] = " + (liveVal >= 0 ? "+" : "") + liveVal.toFixed(2), P, {
      mono: true,
      size: 10.5,
      h: 21,
      fill: P.tokenSoft,
      stroke: P.token,
      color: P.tokenInk,
    });

    // Bottom full-width tensor shape transformation bar
    drawPill(ctx, 430, 218, "张量形状变换：X [S × d_in] × W [d_in × d_out] → Y [S × d_out]", P, {
      mono: true,
      size: 10.5,
      h: 22,
      padX: 16,
      fill: alt ? P.weight : rgba(P.surface, 0.92),
      stroke: alt ? false : rgba(P.weight, 0.72),
      color: alt ? P.onSignal : P.ink,
    });
  }

  /* ========================================================================
     ACT 2: 《RoPE 注意力打分、GQA V Cache 汇聚与 MoE 稀疏路由》
     ======================================================================== */
  var ACT2_PHASES = [
    {
      title: "RoPE 旋转位置编码与 Q·Kᵀ 打分",
      label: "位置编码",
      caption: "旋转查询和键向量，让注意力打分也能反映词元之间的距离。",
      subtitle: "按位置旋转查询和键。固定两者的内容向量时，位置对点积的影响只取决于位置差。图中用一个头的示例分数，已除以头维度的平方根，再做 Softmax。",
    },
    {
      title: "GQA 分组共享与 V Cache 加权汇聚",
      label: "分组共享",
      caption: "多组查询头共用较少的键和值，让缓存占用更少的显存。",
      subtitle: "示例用 32 个查询头分为 8 组，每组 4 个头共用一份 K、V。与 32 个 KV 头、头维和精度相同的多头注意力相比，未复制时的 KV 数据量是 1/4。每个查询头独立算权重，图中展示其中一个头。",
    },
    {
      title: "MoE Top-k 稀疏门控路由与残差流",
      label: "专家路由",
      caption: "路由器为每个词元挑选专家，再合并它们的计算结果。",
      subtitle: "这是独立的 MoE 玩具模型。路由器给 6 个候选专家打分，本词元只交给专家 2 和 5。将两者输出按 0.61、0.39 加权求和，再与残差相加。跨卡专家并行可用 All-to-All 等方式分发和回收。",
    },
  ];

  function renderAct2(ctx, stageBox, phaseIdx, p, t, theme, pal, experimentAlt) {
    var P = beginStage(ctx, stageBox, theme, pal);
    p = clamp(Number.isFinite(p) ? p : 0, 0, 1);
    t = Number.isFinite(t) ? t : 0;
    phaseIdx = clamp(phaseIdx | 0, 0, 2);
    var alt = !!experimentAlt;
    if (phaseIdx === 0) drawAct2Phase0(ctx, P, p, t, alt);
    else if (phaseIdx === 1) drawAct2Phase1(ctx, P, p, t, alt);
    else drawAct2Phase2(ctx, P, p, t, alt);
    ctx.restore();
  }

  // Use a shared scale for the illustrated Q/K dot products.
  const scoreAngles = attentionScores.map(score => Math.acos(score / 3.6));

  // Act 2 · Phase 0: RoPE 旋转位置编码与 Q·Kᵀ 打分
  function drawAct2Phase0(ctx, P, p, t, alt) {
    var qAng = -Math.PI * 0.35 + Math.sin(t * 1.1) * 0.08;
    var keys = [
      { id: "K₁", pos: "n=1", word: "「我」", x: 96, y: 58, ang: qAng + scoreAngles[0], score: attentionScores[0] },
      { id: "K₂", pos: "n=2", word: "「喜欢」", x: 248, y: 52, ang: qAng + scoreAngles[1], score: attentionScores[1], peak: true },
      { id: "K₃", pos: "n=3", word: "「小」", x: 400, y: 52, ang: qAng - scoreAngles[2], score: attentionScores[2] },
      { id: "K₄", pos: "n=4", word: "「猫」", x: 552, y: 58, ang: qAng + scoreAngles[3], score: attentionScores[3] },
    ];

    var emitterX = 324;
    var emitterY = 186;

    var sweepTargetX;
    if (p < 0.72) {
      sweepTargetX = lerp(70, 580, easeInOutCubic(p / 0.72));
    } else {
      sweepTargetX = lerp(580, keys[1].x, easeOutCubic((p - 0.72) / 0.28));
    }
    var beamCenterAng = Math.atan2(54 - emitterY, sweepTargetX - emitterX);
    var beamHalfSpread = 0.21;

    // 1. Upward Q·Kᵀ Scan Fan Cone from Q4
    ctx.save();
    // Layer flat tints for the scan. The first use of a canvas gradient
    // stalls GPU rendering on some Chrome drivers, even on short pulses.
    ctx.fillStyle = rgba(P.accent, 0.08);
    for (let radius = 270; radius > 0; radius -= 54) {
      ctx.beginPath();
      ctx.moveTo(emitterX, emitterY);
      ctx.arc(emitterX, emitterY, radius, beamCenterAng - beamHalfSpread, beamCenterAng + beamHalfSpread);
      ctx.closePath();
      ctx.fill();
    }

    ctx.strokeStyle = rgba(P.accent, 0.75);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(emitterX, emitterY);
    ctx.lineTo(emitterX + Math.cos(beamCenterAng) * 230, emitterY + Math.sin(beamCenterAng) * 230);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // 2. Render K1 ~ K4 Stations + 2D RoPE Subspace Phase Dials + Match Pulses
    for (var i = 0; i < 4; i++) {
      var k = keys[i];
      var kAngToEmitter = Math.atan2(k.y - emitterY, k.x - emitterX);
      var angDiff = Math.abs(kAngToEmitter - beamCenterAng);
      var hitIntensity = clamp(1 - angDiff / 0.24, 0, 1);
      var lockedPeak = k.peak && p > 0.76;
      var glow = Math.max(hitIntensity, lockedPeak ? 0.95 : 0);

      if (glow > 0.15) {
        var maxRing = (k.peak ? 62 : 34) * (k.score / attentionScores[1]) + 14;
        var rings = k.peak ? 3 : 2;
        for (var rg = 0; rg < rings; rg++) {
          var phaseR = ((t * 1.4 + rg / rings) % 1);
          var rr = lerp(16, maxRing, phaseR);
          ctx.save();
          ctx.strokeStyle = rgba(k.peak ? P.token : P.accent, (1 - phaseR) * glow * (k.peak ? 0.85 : 0.45));
          ctx.lineWidth = k.peak ? 2.6 : 1.5;
          ctx.beginPath();
          ctx.arc(k.x, k.y, rr, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      var cardW = 136;
      var cardH = 74;
      instrument(ctx, k.x - cardW * 0.5, k.y - cardH * 0.5, cardW, cardH, P, {
        radius: 8,
        fillAlpha: 0.9,
        stroke: glow > 0.35 ? (k.peak ? P.token : P.accent) : P.lineStrong,
        lineWidth: glow > 0.35 ? 1.8 : 1,
      });

      var dialAngle = k.ang + t * 0.35;
      var refQ = qAng + t * 0.35;
      drawPhaseDial(ctx, k.x - 36, k.y, 22, dialAngle, k.peak ? P.token : P.kv, P, {
        refAngle: glow > 0.2 ? refQ : undefined,
        ringColor: k.peak && glow > 0.3 ? P.token : undefined,
      });

      ctx.font = fontMono(10, 800);
      ctx.fillStyle = k.peak ? P.tokenInk : P.kvInk;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(k.id + " (" + k.pos + ")", k.x - 8, k.y - 14);

      ctx.font = fontCn(13.5, 800);
      ctx.fillStyle = P.ink;
      ctx.fillText(k.word, k.x - 10, k.y + 8);

      if (glow > 0.25 || p > 0.2 + i * 0.16) {
        drawPill(ctx, k.x, k.y + 44, (k.peak ? "★ 得分 " : "得分 ") + k.score.toFixed(1), P, {
          mono: true,
          size: 9.5,
          h: 18,
          padX: 7,
          fill: k.peak ? P.token : rgba(P.elevated, 0.92),
          stroke: k.peak ? false : P.lineStrong,
          color: k.peak ? P.onSignal : P.muted,
        });
      }
    }

    // 3. Bottom Q4 Query Node ("猫" m=4 + 2D RoPE Phase Dial)
    instrument(ctx, emitterX - 134, emitterY - 30, 268, 62, P, {
      radius: 12,
      fillAlpha: 0.92,
      stroke: P.accent,
      lineWidth: 1.8,
    });
    drawPhaseDial(ctx, emitterX - 96, emitterY + 1, 21, qAng + t * 0.35, P.accent, P, {
      ringWidth: 1.8,
    });
    ctx.font = fontCn(12.5, 800);
    ctx.fillStyle = P.ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("当前 Query Q₄ (m=4 ·「猫」)", emitterX - 66, emitterY - 9);
    ctx.font = fontMono(10, 700);
    ctx.fillStyle = P.accent;
    ctx.fillText("R(mθ)·q · R(nθ)·k = f(q, k, m-n)", emitterX - 66, emitterY + 11);

    // 4. Right Side: Q·Kᵀ Dot-Product Score & RoPE Invariance Card
    instrument(ctx, 648, 12, 200, 212, P, {
      header: "Q·Kᵀ / √dₕ",
      headerRight: "RoPE",
      headerRightMono: true,
      accent: P.token,
      stroke: alt ? P.token : rgba(P.lineStrong, 0.75),
      lineWidth: alt ? 1.8 : 1,
    });

    for (var ri = 0; ri < 4; ri++) {
      var rk = keys[ri];
      var ry = 52 + ri * 29;
      var shown = p > 0.12 + ri * 0.15;
      var barW = shown ? Math.round(108 * rk.score / attentionScores[1]) : 8;

      ctx.font = fontCn(10.5, rk.peak ? 800 : 600);
      ctx.fillStyle = rk.peak ? P.tokenInk : P.ink2;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(rk.id + " " + rk.word, 658, ry - 7);

      roundRectPath(ctx, 658, ry + 2, 178, 9, 4.5);
      ctx.fillStyle = rgba(P.sunken, 0.9);
      ctx.fill();

      roundRectPath(ctx, 658, ry + 2, Math.max(8, barW * 1.55), 9, 4.5);
      ctx.fillStyle = rk.peak ? P.token : rgba(P.kv, 0.55);
      ctx.fill();

      ctx.font = fontMono(9.5, 700);
      ctx.fillStyle = rk.peak ? P.tokenInk : P.muted;
      ctx.textAlign = "right";
      ctx.fillText(shown ? rk.score.toFixed(1) : "--", 836, ry - 7);
    }

    // RoPE relative-position mechanism callout box
    roundRectPath(ctx, 656, 162, 184, 52, 6);
    ctx.fillStyle = rgba(P.tokenSoft, 0.85);
    ctx.fill();
    ctx.strokeStyle = rgba(P.token, 0.55);
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = fontCn(9.3, 700);
    ctx.fillStyle = P.tokenInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("固定内容，按位置旋转 Q 和 K", 748, 179);
    ctx.font = fontCn(9.3, 800);
    ctx.fillStyle = P.ink;
    ctx.fillText("点积的位置项取决于 m − n", 748, 199);
  }

  // Act 2 · Phase 1: GQA 分组共享与 V Cache 加权汇聚
  function drawAct2Phase1(ctx, P, p, t, alt) {
    var items = [
      { word: "「我」", frac: attentionWeights[0], vId: "V₁", col: P.kv },
      { word: "「喜欢」", frac: attentionWeights[1], vId: "V₂", col: P.token, peak: true },
      { word: "「小」", frac: attentionWeights[2], vId: "V₃", col: P.weight },
      { word: "「猫」", frac: attentionWeights[3], vId: "V₄", col: P.comm },
    ];
    var riseU = easeOutCubic(subP(p, 0.02, 0.36));
    var flowU = easeOutCubic(subP(p, 0.22, 0.72));

    // 1. Left Card: Softmax attention weights from the preceding frame
    instrument(ctx, 12, 10, 232, 180, P, {
      header: "Softmax 注意力权重",
      headerRight: "Σαᵢ=1",
      headerRightMono: true,
      accent: P.token,
    });

    var baseY = 162;
    var maxH = 90;
    ctx.strokeStyle = P.lineStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(24, baseY + 0.5);
    ctx.lineTo(232, baseY + 0.5);
    ctx.stroke();

    for (var i = 0; i < 4; i++) {
      var it = items[i];
      var bx = 32 + i * 50;
      var bw = 34;
      var bh = Math.max(8, (it.frac / 0.68) * maxH * riseU);
      var by = baseY - bh;

      roundRectPath(ctx, bx, by, bw, bh, 5);
      ctx.fillStyle = it.peak ? P.token : rgba(P.token, 0.35);
      ctx.fill();
      ctx.strokeStyle = P.token;
      ctx.lineWidth = it.peak ? 1.8 : 1;
      ctx.stroke();

      ctx.font = fontMono(10, 800);
      ctx.fillStyle = it.peak ? P.tokenInk : P.muted;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(Math.round(it.frac * 100) + "%", bx + bw * 0.5, by - 3);

      ctx.font = fontCn(9.8, it.peak ? 800 : 600);
      ctx.fillStyle = it.peak ? P.ink : P.muted;
      ctx.textBaseline = "top";
      ctx.fillText(it.word.replace(/[「」]/g, ""), bx + bw * 0.5, baseY + 5);
    }

    // 2. Center Card: Read-Only Historical V Cache (GQA Shared KV Heads)
    instrument(ctx, 272, 10, 248, 180, P, {
      header: "历史 V Cache (只读不变)",
      accent: P.kv,
      stroke: alt ? P.kv : rgba(P.kv, 0.75),
      lineWidth: alt ? 2 : 1.2,
    });
    drawPadlock(ctx, 504, 21, 11, P.kv, true);

    var rowYs = [54, 88, 122, 156];
    var fuseX = 682;
    var fuseY = 104;

    for (var vi = 0; vi < 4; vi++) {
      var vit = items[vi];
      var ry = rowYs[vi];

      ctx.save();
      ctx.strokeStyle = rgba(P.token, vit.peak ? 0.85 : 0.35);
      ctx.lineWidth = vit.peak ? 2.5 : 1.1;
      ctx.beginPath();
      ctx.moveTo(244, ry);
      ctx.lineTo(272, ry);
      ctx.stroke();
      ctx.restore();

      roundRectPath(ctx, 284, ry - 13, 224, 26, 5);
      ctx.fillStyle = rgba(P.kvSoft, 0.92);
      ctx.fill();
      ctx.strokeStyle = vit.peak ? P.kv : rgba(P.kv, 0.55);
      ctx.lineWidth = vit.peak ? 1.8 : 1;
      ctx.stroke();

      drawPadlock(ctx, 296, ry, 8.5, P.kvInk, true);

      ctx.font = fontMono(10, 800);
      ctx.fillStyle = P.kvInk;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(vit.vId, 307, ry + 0.5);

      ctx.font = fontCn(10, 700);
      ctx.fillStyle = P.ink;
      ctx.fillText(vit.word, 329, ry + 0.5);

      for (var c = 0; c < 5; c++) {
        var cx = 382 + c * 23;
        var intensity = 0.25 + ((vi * 3 + c * 7) % 5) * 0.13;
        roundRectPath(ctx, cx, ry - 8, 19, 16, 3);
        ctx.fillStyle = rgba(P.kv, intensity);
        ctx.fill();
        ctx.strokeStyle = rgba(P.kv, 0.5);
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }

      if (flowU > 0.04) {
        var pipeW = vit.peak ? 16 * flowU : (2.6 + vit.frac * 11) * flowU;
        var pipeColor = vit.peak ? P.token : P.kv;
        var ctrlX = 608;
        var ctrlY = lerp(ry, fuseY, 0.35);
        drawQuadBezierFlow(ctx, 520, ry, ctrlX, ctrlY, fuseX, fuseY, pipeColor, pipeW, t + vi * 0.19, vit.peak ? 1.15 : 0.65);

        if (vit.peak && flowU > 0.45) {
          drawPill(ctx, 600, ry - 15, "α₂ ≈ " + Math.round(attentionWeights[1] * 100) + "%", P, {
            mono: true,
            size: 9.5,
            h: 18,
            padX: 7,
            fill: P.token,
            stroke: false,
            color: P.onSignal,
          });
        }
      }
    }

    // GQA 4:1 group-sharing pill over conduit zone when alt mode is highlighted
    drawPill(ctx, 600, 152, "GQA: 32 Q → 8 KV (4×)", P, {
      mono: true,
      size: 9,
      h: 19,
      padX: 7,
      fill: alt ? P.kv : rgba(P.kvSoft, 0.94),
      stroke: alt ? false : rgba(P.kv, 0.65),
      color: alt ? P.onSignal : P.kvInk,
    });

    // 3. Right Card: Weighted Aggregation Output O = Σ α_i V_i
    instrument(ctx, 682, 10, 166, 180, P, {
      header: "加权汇聚输出",
      headerRight: "ΣαᵢVᵢ",
      headerRightMono: true,
      accent: P.token,
      stroke: rgba(P.token, 0.75),
    });

    var pulseR = 24 + Math.sin(t * 4) * 3;
    ctx.save();
    ctx.fillStyle = rgba(P.kv, 0.13 * flowU);
    ctx.beginPath();
    ctx.arc(765, 104, pulseR * 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgba(P.token, 0.22 * flowU);
    ctx.beginPath();
    ctx.arc(765, 104, pulseR * 0.96, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    var segCols = [P.token, P.kv, P.token, P.comm, P.token, P.weight];
    var barX = 700;
    var barY = 82;
    drawMatrixBrackets(ctx, barX - 5, barY - 4, 140, 42, P.token, 1.8);
    for (var s = 0; s < 6; s++) {
      roundRectPath(ctx, barX + s * 22, barY, 19, 34, 4);
      ctx.fillStyle = rgba(segCols[s], 0.25 + 0.65 * flowU);
      ctx.fill();
      ctx.strokeStyle = segCols[s];
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    drawPill(ctx, 765, 156, "单头输出 Σ αᵢVᵢ", P, {
      mono: true,
      size: 10,
      h: 22,
      fill: P.tokenSoft,
      stroke: P.token,
      color: P.tokenInk,
    });

    // 4. Bottom Full-Width GQA Core Mechanism Banner
    instrument(ctx, 12, 196, 836, 30, P, {
      radius: 7,
      fill: alt ? rgba(P.kvSoft, 0.96) : rgba(P.surface, 0.9),
      stroke: alt ? P.kv : rgba(P.kv, 0.55),
      lineWidth: alt ? 1.8 : 1,
      shadow: false,
    });
    ctx.font = fontCn(10.5, 700);
    ctx.fillStyle = alt ? P.kvInk : P.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      "32 个 Q 头分为 8 组，同组共用 K、V。头维与精度相同时，KV 数据量为 32 个 KV 头的 1/4。",
      430,
      211.5
    );
  }

  // Act 2 · Phase 2: MoE Top-k 稀疏门控路由与残差流
  function drawAct2Phase2(ctx, P, p, t, alt) {
    var routeU = easeOutCubic(subP(p, 0.05, 0.35));
    var fireU = easeOutCubic(subP(p, 0.28, 0.60));
    var mergeU = easeOutCubic(subP(p, 0.56, 0.90));

    // 1. Top Arched Residual Stream ("Residual Add (+)")
    var resX0 = 76;
    var resY0 = 72;
    var resX1 = 764;
    var resY1 = 104;
    ctx.save();
    ctx.strokeStyle = rgba(P.token, 0.24);
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(resX0, resY0);
    ctx.bezierCurveTo(160, 12, 680, 12, resX1, resY1);
    ctx.stroke();

    ctx.strokeStyle = P.token;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 4]);
    ctx.lineDashOffset = -t * 28;
    ctx.beginPath();
    ctx.moveTo(resX0, resY0);
    ctx.bezierCurveTo(160, 12, 680, 12, resX1, resY1);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    drawPill(ctx, 430, 18, "Residual Add (+)", P, {
      mono: true,
      size: 10,
      h: 20,
      fill: P.tokenSoft,
      stroke: P.token,
      color: P.tokenInk,
    });

    // 2. Left Attention Output Input Card
    instrument(ctx, 12, 72, 128, 86, P, {
      radius: 9,
      stroke: P.token,
      lineWidth: 1.5,
    });
    ctx.font = fontCn(11, 800);
    ctx.fillStyle = P.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("残差流 h", 76, 100);
    for (var b = 0; b < 5; b++) {
      roundRectPath(ctx, 26 + b * 20, 120, 16, 22, 3);
      ctx.fillStyle = rgba(b % 2 === 0 ? P.token : P.kv, 0.72);
      ctx.fill();
    }

    drawLaserBeam(ctx, 140, 115, 188, 115, P.comm, 2.6, t * 0.9);

    // 3. Router Top-k Gating Unit
    instrument(ctx, 188, 62, 134, 108, P, {
      header: "Router Top-k Gating",
      headerSize: 9.8,
      accent: P.comm,
      stroke: P.comm,
      lineWidth: 1.8,
    });

    var swX = 224;
    var swY = 122;
    var angTop = lerp(0, -0.52, routeU);
    var angBot = lerp(0, 0.56, routeU);
    ctx.save();
    ctx.strokeStyle = P.comm;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(swX, swY);
    ctx.lineTo(swX + Math.cos(angTop) * 58, swY + Math.sin(angTop) * 58);
    ctx.moveTo(swX, swY);
    ctx.lineTo(swX + Math.cos(angBot) * 58, swY + Math.sin(angBot) * 58);
    ctx.stroke();

    ctx.fillStyle = P.elevated;
    ctx.strokeStyle = P.comm;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(swX, swY, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    drawPill(ctx, 255, 154, "Top-k = 2 稀疏激活", P, {
      mono: true,
      size: 9,
      h: 17,
      padX: 6,
      fill: P.commSoft,
      stroke: rgba(P.comm, 0.6),
      color: P.commInk,
    });

    // Bottom-left Mechanism Notice (Sparse zero-FLOP + Multi-GPU EP All-to-All)
    instrument(ctx, 12, 182, 376, 44, P, {
      radius: 7,
      fill: alt ? rgba(P.commSoft, 0.94) : rgba(P.surface, 0.9),
      stroke: alt ? P.comm : rgba(P.comm, 0.55),
      lineWidth: alt ? 1.8 : 1,
      shadow: false,
    });
    ctx.font = fontCn(9.5, 700);
    ctx.fillStyle = P.ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("路由器给全部候选打分，选两位专家计算", 22, 196);
    ctx.fillStyle = alt ? P.commInk : P.muted;
    ctx.font = fontCn(9.5, alt ? 800 : 700);
    ctx.fillText("跨卡时可用 All-to-All 分发与回收", 22, 214);

    // 4. 6 Vertical Expert Slots (Expert 1 ~ Expert 6) with Interlocking Gears
    var experts = [
      { idx: 1, active: false },
      { idx: 2, active: true, w: "0.61" },
      { idx: 3, active: false },
      { idx: 4, active: false },
      { idx: 5, active: true, w: "0.39" },
      { idx: 6, active: false },
    ];
    var expX = 408;
    var expW = 224;
    var expH = 26;
    var expGap = 5;
    var expTop = 38;
    var activeYs = [];

    for (var ei = 0; ei < 6; ei++) {
      var ex = experts[ei];
      var ey = expTop + ei * (expH + expGap);
      var midY = ey + expH * 0.5;
      if (ex.active) activeYs.push(midY);

      var activeState = ex.active && fireU > 0.15;
      var dimScale = ex.active ? 1 : lerp(1, 0.93, fireU);
      var dimAlpha = ex.active ? 1 : lerp(0.85, 0.34, fireU);

      if (ex.active && fireU > 0.04) {
        var lx2 = lerp(322, expX, fireU);
        var ly2 = lerp(122, midY, fireU);
        drawLaserBeam(ctx, 322, 122, lx2, ly2, P.weight, ex.idx === 2 ? 4.4 : 3.2, t * 1.2 + ei * 0.2);
      }

      ctx.save();
      ctx.globalAlpha = dimAlpha;
      var cx = expX + expW * 0.5;
      ctx.translate(cx, midY);
      ctx.scale(dimScale, dimScale);
      ctx.translate(-cx, -midY);

      roundRectPath(ctx, expX, ey, expW, expH, 6);
      ctx.fillStyle = activeState ? P.weightSoft : rgba(P.sunken, 0.8);
      ctx.fill();
      ctx.strokeStyle = activeState ? P.weight : P.line;
      ctx.lineWidth = activeState ? 1.8 : 1;
      ctx.stroke();

      var gearRot = activeState ? t * (ex.idx === 2 ? 5.5 : 4.2) : 0.2 * ei;
      drawGear(ctx, expX + 22, midY, 9.5, 7, gearRot, activeState ? P.weight : P.faint, activeState ? P.weightSoft : P.sunken);
      drawGear(ctx, expX + 37, midY + 1, 7.5, 6, -gearRot * 1.15 + 0.4, activeState ? P.accent : P.faint, activeState ? P.weightSoft : P.sunken);

      ctx.font = fontMono(10.5, activeState ? 800 : 600);
      ctx.fillStyle = activeState ? P.ink : P.muted;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("Expert " + ex.idx, expX + 50, midY + 0.5);

      if (activeState) {
        drawPill(ctx, expX + expW - 8, midY, "g=" + ex.w, P, {
          align: "right",
          mono: true,
          size: 9.5,
          h: 18,
          padX: 7,
          fill: P.weight,
          stroke: false,
          color: P.onSignal,
        });
      } else {
        ctx.font = fontCn(9, 600);
        ctx.fillStyle = P.faint;
        ctx.textAlign = "right";
        ctx.fillText("本词元未选中", expX + expW - 8, midY + 0.5);
      }
      ctx.restore();
    }

    if (alt) {
      drawPill(ctx, 365, 118, "All-to-All", P, {
        mono: true,
        size: 8.5,
        h: 17,
        padX: 5,
        fill: P.comm,
        stroke: false,
        color: P.onSignal,
      });
    }

    // 5. Right Merge Hub + Residual Add (+) + Final Output
    var sumX = 764;
    var sumY = 129;

    if (mergeU > 0.05) {
      for (var ai = 0; ai < activeYs.length; ai++) {
        var ay = activeYs[ai];
        var mx = lerp(expX + expW, 704, mergeU);
        var my = lerp(ay, sumY, mergeU);
        drawLaserBeam(ctx, expX + expW, ay, mx, my, P.weight, ai === 0 ? 3.8 : 2.8, t * 1.1 + ai * 0.35);
      }
      if (mergeU > 0.45) {
        drawLaserBeam(ctx, 704, sumY, sumX - 18, sumY, P.weight, 3.6, t * 1.1);
      }
    }

    // Weighted Expert Summation Node (Σ)
    ctx.save();
    ctx.beginPath();
    ctx.arc(704, sumY, 10, 0, Math.PI * 2);
    ctx.fillStyle = rgba(P.weightSoft, 0.95);
    ctx.fill();
    ctx.strokeStyle = P.weight;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.font = fontMono(11, 800);
    ctx.fillStyle = P.weightInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Σ", 704, sumY + 0.5);
    ctx.restore();

    // Residual Add (+) Node
    ctx.save();
    ctx.beginPath();
    ctx.arc(sumX, sumY, 18, 0, Math.PI * 2);
    ctx.fillStyle = rgba(P.tokenSoft, 0.95);
    ctx.fill();
    ctx.strokeStyle = P.token;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.font = fontMono(18, 800);
    ctx.fillStyle = P.tokenInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("+", sumX, sumY + 1);
    ctx.restore();

    // Final Layer Output Card
    instrument(ctx, 792, 86, 58, 86, P, {
      radius: 8,
      stroke: P.token,
      lineWidth: 1.6,
    });
    for (var fb = 0; fb < 4; fb++) {
      roundRectPath(ctx, 802, 98 + fb * 15, 38, 11, 3);
      ctx.fillStyle = rgba(fb % 2 === 0 ? P.token : P.weight, 0.35 + 0.5 * mergeU);
      ctx.fill();
    }
    ctx.font = fontCn(9.5, 800);
    ctx.fillStyle = P.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("本层输出", 821, 188);
  }

  /* ========================================================================
     ACT 3: 《末位切片投影、温度缩放与 Top-p 核采样》
     ======================================================================== */
  var ACT3_PHASES = [
    {
      title: "末位隐藏态切片与 lm_head 词表投影",
      label: "取末行",
      caption: "预测下一个词元时，只取最后一行隐藏状态来计算词表分数。",
      subtitle: "单条请求只预测下一个词元时，可用末行归一化后的隐藏状态投影到词表。矩阵尺寸参考 Qwen3-8B。右侧与后两步改用 8 个词元的教学词表，分数和编号均为示例。",
    },
    {
      title: "Temperature 温度缩放与 Softmax 归一化",
      label: "温度",
      caption: "调低温度，概率更集中。调高温度，低分词元被选中的概率会增大。",
      alternate: "用同一组分数对比两种温度。低温更偏向句号，高温时其他候选词的概率更高。",
      subtitle: "沿用上一幅的 8 个分数。T 大于 0 时，将每个分数除以 T 再做 Softmax。低温更偏向高分词元，高温使分布趋于均匀。画面中的百分比经过四舍五入。",
    },
    {
      title: "Top-p (Nucleus) 核截断与重归一化采样",
      label: "采样",
      caption: "从高到低保留累计概率达到阈值的候选词，重新分配概率后再抽样。",
      subtitle: "温度回到 1。按概率从高到低，取累计值首次达到 0.90 的最短前缀。本例前三项合计约 90.45%，除以这个实际总和得到新概率。转盘演示一次抽中句号的结果，实际也可能抽到其他保留项。",
    },
  ];


  function renderAct3(ctx, stageBox, phaseIdx, p, t, theme, pal, experimentAlt) {
    var P = beginStage(ctx, stageBox, theme, pal);
    p = clamp(Number.isFinite(p) ? p : 0, 0, 1);
    t = Number.isFinite(t) ? t : 0;
    phaseIdx = clamp(phaseIdx | 0, 0, 2);
    var alt = !!experimentAlt;
    if (phaseIdx === 0) drawAct3Phase0(ctx, P, p, t, alt);
    else if (phaseIdx === 1) drawAct3Phase1(ctx, P, p, t, alt);
    else drawAct3Phase2(ctx, P, p, t, alt);
    ctx.restore();
  }

  // Act 3 · Phase 0: 末位隐藏态切片与 lm_head 词表投影
  function drawAct3Phase0(ctx, P, p, t, alt) {
    var sliceU = easeInOutCubic(subP(p, 0.05, 0.40));
    var pushU = easeOutCubic(subP(p, 0.34, 0.66));
    var projU = easeOutCubic(subP(p, 0.50, 0.88));

    // 1. Left Card: Hidden States Matrix H [S × 4096]
    instrument(ctx, 12, 12, 232, 212, P, {
      header: "隐藏状态 H",
      headerRight: "[S × 4096]",
      headerRightMono: true,
      accent: P.kv,
    });

    var rows = ["我", "喜欢", "小", "猫"];
    var baseRowY = 56;
    var rowPitch = 30;

    // First S-1 rows fade cleanly (skipped from lm_head projection)
    for (var i = 0; i < 3; i++) {
      var ry = baseRowY + i * rowPitch;
      var dimA = lerp(0.92, 0.28, sliceU);
      ctx.save();
      ctx.globalAlpha = dimA;
      roundRectPath(ctx, 24, ry - 11, 208, 22, 4);
      ctx.fillStyle = rgba(P.sunken, 0.9);
      ctx.fill();
      ctx.strokeStyle = P.line;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = fontMono(8.5, 600);
      ctx.fillStyle = P.muted;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("h[" + i + "] " + rows[i], 30, ry + 0.5);

      for (var c = 0; c < 5; c++) {
        roundRectPath(ctx, 94 + c * 26, ry - 6, 21, 12, 2.5);
        ctx.fillStyle = rgba(P.kv, 0.28);
        ctx.fill();
      }
      ctx.restore();
    }

    if (sliceU > 0.35) {
      drawPill(ctx, 128, 86, "前 S-1 行跳过词表投影", P, {
        size: 9,
        h: 18,
        padX: 8,
        fill: rgba(P.surface, 0.92),
        stroke: P.lineStrong,
        color: P.muted,
      });
    }

    // Precision Tensor Slice Frame isolating last row hidden_states[-1] [1 × 4096]
    var lastRowY = lerp(152, 168, sliceU);
    var detachX = lerp(24, 32, pushU);
    var sliceW = 204;
    var sliceH = 30;

    // Animated slice bracket pulse around hidden_states[-1]
    ctx.save();
    var padB = lerp(8, 3, sliceU);
    roundRectPath(ctx, detachX - padB, lastRowY - sliceH * 0.5 - padB, sliceW + padB * 2, sliceH + padB * 2, 7);
    ctx.strokeStyle = rgba(P.accent, 0.35 + 0.5 * sliceU);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    roundRectPath(ctx, detachX, lastRowY - sliceH * 0.5, sliceW, sliceH, 5);
    ctx.fillStyle = P.accentSoft;
    ctx.fill();
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.font = fontMono(9.2, 800);
    ctx.fillStyle = P.accent;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("hidden_states[-1]", detachX + 6, lastRowY - 5);
    ctx.font = fontMono(8.2, 700);
    ctx.fillStyle = P.ink2;
    ctx.fillText("[1 × 4096]", detachX + 6, lastRowY + 7);

    for (var hc = 0; hc < 4; hc++) {
      roundRectPath(ctx, detachX + 114 + hc * 21, lastRowY - 8, 17, 16, 3);
      ctx.fillStyle = rgba(P.accent, 0.34 + hc * 0.14);
      ctx.fill();
    }

    // Precision slice tag [-1]
    drawPill(ctx, detachX + sliceW - 14, lastRowY - 19, "slice[-1]", P, {
      mono: true,
      size: 8.5,
      h: 15,
      padX: 5,
      fill: P.accent,
      stroke: false,
      color: P.onSignal,
    });

    drawPill(ctx, 128, 206, "省去前 S-1 行的冗余大词表投影计算", P, {
      size: 9.2,
      h: 19,
      padX: 8,
      fill: P.accentSoft,
      stroke: rgba(P.accent, 0.65),
      color: P.accent,
    });

    // 2. Center Linear Projection Block: W_lm_head [4096 × 151936]
    var projLeft = 282;
    var projRight = 434;
    var projCy = 122;
    if (pushU > 0.04) {
      var bx2 = lerp(detachX + sliceW, projLeft + 2, pushU);
      var by2 = lerp(lastRowY, projCy, pushU);
      drawLaserBeam(ctx, detachX + sliceW, lastRowY, bx2, by2, P.accent, 3.0, t * 1.3);
    }

    // Expanding trapezoid representing linear projection 4096 -> 151936
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(projLeft, projCy - 28);
    ctx.lineTo(projRight, projCy - 72);
    ctx.lineTo(projRight, projCy + 72);
    ctx.lineTo(projLeft, projCy + 28);
    ctx.closePath();
    ctx.fillStyle = rgba(P.weight, P.isDark ? 0.24 : 0.14);
    ctx.fill();
    ctx.strokeStyle = P.weight;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Subtle internal matrix grid lines inside W_lm_head
    ctx.strokeStyle = rgba(P.weight, 0.22);
    ctx.lineWidth = 0.9;
    for (var gi = 1; gi <= 3; gi++) {
      var gx = lerp(projLeft, projRight, gi / 4);
      var gh = lerp(28, 72, gi / 4);
      ctx.beginPath();
      ctx.moveTo(gx, projCy - gh);
      ctx.lineTo(gx, projCy + gh);
      ctx.stroke();
    }

    ctx.font = fontMono(11.5, 800);
    ctx.fillStyle = P.weightInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("W_lm_head", (projLeft + projRight) * 0.5 + 4, projCy - 12);

    ctx.font = fontMono(9.5, 700);
    ctx.fillStyle = P.ink;
    ctx.fillText("[4096 × 151936]", (projLeft + projRight) * 0.5 + 4, projCy + 6);

    ctx.font = fontCn(9.2, 600);
    ctx.fillStyle = P.muted;
    ctx.fillText("词表线性投影", (projLeft + projRight) * 0.5 + 4, projCy + 24);
    ctx.restore();

    // 3. Right Card: Full Vocabulary Logits (Top-8 Preview)
    instrument(ctx, 468, 12, 380, 212, P, {
      header: "示例 Logits",
      headerRight: "教学词表 · 8 项",
      headerRightMono: true,
      accent: P.token,
    });

    var baseY = 188;
    var maxBarH = 122;
    var spectrum = [P.token, P.token, P.kv, P.kv, P.weight, P.weight, P.comm, P.muted];

    ctx.strokeStyle = P.lineStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(482, baseY + 0.5);
    ctx.lineTo(836, baseY + 0.5);
    ctx.stroke();

    for (var ci = 0; ci < 8; ci++) {
      var cand = ACT3_CANDS[ci];
      var colX = 492 + ci * 43;
      var colW = 30;
      var normH = clamp(cand.logit / ACT3_TEMP_LOGITS[0], 0, 1);
      var hNow = normH * maxBarH * projU;
      var barY = baseY - hNow;

      if (projU > 0.04) {
        ctx.save();
        var rayStartY = lerp(projCy - 60, projCy + 60, ci / 7);
        ctx.strokeStyle = rgba(spectrum[ci], (ci === 0 ? 0.65 : 0.30) * projU);
        ctx.lineWidth = ci === 0 ? 2.0 : 1.1;
        ctx.beginPath();
        ctx.moveTo(projRight, rayStartY);
        ctx.lineTo(lerp(projRight, colX + colW * 0.5, projU), lerp(rayStartY, barY + 6, projU));
        ctx.stroke();
        ctx.restore();
      }

      roundRectPath(ctx, colX, barY, colW, Math.max(4, hNow), 4);
      ctx.fillStyle = ci === 0 ? P.token : rgba(spectrum[ci], P.isDark ? 0.52 : 0.38);
      ctx.fill();
      ctx.strokeStyle = spectrum[ci];
      ctx.lineWidth = ci === 0 ? 1.8 : 1;
      ctx.stroke();

      if (projU > 0.35) {
        ctx.font = fontMono(8.5, 700);
        ctx.fillStyle = ci === 0 ? P.tokenInk : P.muted;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(cand.logit.toFixed(1), colX + colW * 0.5, barY - 3);
      }

      ctx.font = fontCn(11, ci === 0 ? 800 : 600);
      ctx.fillStyle = ci === 0 ? P.ink : P.muted;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(cand.word, colX + colW * 0.5, baseY + 6);
    }
  }

  const temperatureTracks = new WeakMap();
  const coldDistribution = computeTempSoftmax(ACT3_TEMP_LOGITS, 0.2);
  const hotDistribution = computeTempSoftmax(ACT3_TEMP_LOGITS, 1.3);

  function drawTempComparePanel(ctx, x, y, w, h, probs, title, subtitle, color, P) {
    instrument(ctx, x, y, w, h, P, {
      header: title,
      headerRight: subtitle,
      headerRightColor: color,
      accent: color,
      stroke: rgba(color, 0.78),
      lineWidth: 1.6,
    });

    var baseY = y + h - 26;
    var topY = y + 40;
    var maxH = baseY - topY;
    var leftPad = x + 36;
    var plotW = w - 48;
    var step = plotW / 8;
    var barW = Math.floor(step * 0.64);

    // 50% & 90% guide hairlines
    ctx.save();
    ctx.strokeStyle = rgba(P.lineStrong, 0.42);
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 0.9;
    var y90 = baseY - maxH * 0.9;
    var y50 = baseY - maxH * 0.5;
    ctx.beginPath();
    ctx.moveTo(leftPad - 4, y90); ctx.lineTo(x + w - 10, y90);
    ctx.moveTo(leftPad - 4, y50); ctx.lineTo(x + w - 10, y50);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = fontMono(8, 600);
    ctx.fillStyle = P.faint;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText("90%", leftPad - 6, y90);
    ctx.fillText("50%", leftPad - 6, y50);

    // Baseline
    ctx.strokeStyle = P.lineStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(leftPad - 4, baseY + 0.5);
    ctx.lineTo(x + w - 10, baseY + 0.5);
    ctx.stroke();
    ctx.restore();

    for (var i = 0; i < 8; i++) {
      var pr = probs[i];
      var bh = pr * maxH;
      var bx = leftPad + i * step + (step - barW) * 0.5;
      var by = baseY - bh;

      roundRectPath(ctx, bx, by, barW, bh, 4);
      ctx.fillStyle = i === 0 ? rgba(color, 0.85) : rgba(color, 0.36);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = i === 0 ? 1.5 : 0.9;
      ctx.stroke();

      var pctNum = pr < 0.005 ? "<1" : Math.round(pr * 100);
      ctx.font = fontMono(i === 0 ? 9.5 : 8.5, 800);
      ctx.fillStyle = i === 0 ? color : P.ink2;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(pctNum + "%", bx + barW * 0.5, by - 2);

      ctx.font = fontCn(10.5, i === 0 ? 800 : 600);
      ctx.fillStyle = i === 0 ? P.ink : P.muted;
      ctx.textBaseline = "top";
      ctx.fillText(ACT3_CANDS[i].word, bx + barW * 0.5, baseY + 5);
    }
  }

  // Act 3 · Phase 1: Temperature 温度缩放与 Softmax 归一化
  function drawAct3Phase1(ctx, P, p, t, alt) {
    // Experiment Alt Mode: Lock side-by-side comparison of T=0.2 vs T=1.3!
    if (alt) {
      instrument(ctx, 12, 10, 836, 36, P, {
        radius: 8,
        fillAlpha: 0.9,
        stroke: rgba(P.kv, 0.65),
        shadow: false,
      });
      ctx.font = fontMono(11, 800);
      ctx.fillStyle = P.ink;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("P_i = Softmax(z_i / T) = exp(z_i / T) / Σ exp(z_j / T)", 26, 28.5);

      drawPill(ctx, 834, 28, "定格对比：低温 T=0.2 vs 高温 T=1.3", P, {
        align: "right",
        size: 10,
        h: 22,
        padX: 10,
        fill: P.kv,
        stroke: false,
        color: P.onSignal,
      });

      drawTempComparePanel(
        ctx, 12, 54, 410, 172, coldDistribution,
        "低温 T = 0.2",
        "分布尖锐 · 确定性高",
        P.ice, P
      );
      drawTempComparePanel(
        ctx, 438, 54, 410, 172, hotDistribution,
        "高温 T = 1.3",
        "分布平坦 · 多样性高",
        P.accent, P
      );
      return;
    }

    // Default Mode: Smooth automated sweep between T=0.20 and T=1.30
    var hotU = 0.5 - 0.5 * Math.cos(p * Math.PI * 2);
    var temp = Math.round(lerp(20, 130, hotU)) / 100;
    var probs = computeTempSoftmax(ACT3_TEMP_LOGITS, temp);
    var curColor = mixHex(P.ice, P.accent, hotU);

    // 1. Top Temperature Parameter Control Bar
    instrument(ctx, 12, 10, 836, 48, P, {
      radius: 10,
      fillAlpha: 0.88,
      stroke: rgba(curColor, 0.7),
      lineWidth: 1.4,
    });

    drawPill(ctx, 118, 34, "低温 T=0.2 (尖锐·确定性高)", P, {
      size: 10,
      h: 24,
      padX: 10,
      fill: rgba(P.iceSoft, 0.92),
      stroke: P.ice,
      color: P.ice,
    });

    drawPill(ctx, 740, 34, "高温 T=1.3 (平坦·多样性高)", P, {
      size: 10,
      h: 24,
      padX: 10,
      fill: rgba(P.accentSoft, 0.92),
      stroke: P.accent,
      color: P.accent,
    });

    var trackX = 232;
    var trackW = 394;
    var trackY = 34;
    let ticks = temperatureTracks.get(P);
    if (!ticks) {
      ticks = Array.from({ length: 33 }, (_, i) => i < 16
        ? mixHex(P.ice, P.weight, i / 16)
        : mixHex(P.weight, P.accent, (i - 16) / 16));
      temperatureTracks.set(P, ticks);
    }
    for (let i = 0; i < ticks.length; i++) {
      ctx.fillStyle = ticks[i];
      ctx.fillRect(trackX + i * 12, trackY - 5, 10, 10);
    }

    var knobX = lerp(trackX + 8, trackX + trackW - 8, hotU);
    ctx.save();
    ctx.fillStyle = rgba(curColor, 0.28);
    ctx.beginPath();
    ctx.arc(knobX, trackY, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = P.elevated;
    ctx.strokeStyle = curColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(knobX, trackY, 9.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    drawPill(ctx, knobX, trackY - 17, "T = " + temp.toFixed(2), P, {
      mono: true,
      size: 9.8,
      h: 17,
      padX: 7,
      fill: curColor,
      stroke: false,
      color: P.onSignal,
    });

    // 2. Main Probability Distribution Panel: P_i = Softmax(z_i / T)
    instrument(ctx, 12, 66, 836, 158, P, {
      radius: 10,
      fillAlpha: 0.86,
      stroke: rgba(curColor, 0.48),
    });

    var baseY = 194;
    var tubeTop = 84;
    var tubeH = baseY - tubeTop;
    // Reserve label space above 100%. Bars and ticks share one linear scale.
    const plotHeight = tubeH - 12;

    ctx.save();
    ctx.strokeStyle = rgba(P.lineStrong, 0.45);
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    var y90 = baseY - 1 - plotHeight * 0.9;
    var y50 = baseY - 1 - plotHeight * 0.5;
    ctx.beginPath();
    ctx.moveTo(46, y90); ctx.lineTo(824, y90);
    ctx.moveTo(46, y50); ctx.lineTo(824, y50);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = fontMono(8.5, 600);
    ctx.fillStyle = P.faint;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText("90%", 42, y90);
    ctx.fillText("50%", 42, y50);
    ctx.restore();

    var barTint = mixHex(P.ice, P.weight, hotU);
    for (var bi = 0; bi < 8; bi++) {
      var bx = 66 + bi * 96;
      var bw = 58;
      var pr = probs[bi];
      var colH = pr * plotHeight;
      var colY = baseY - 1 - colH;

      roundRectPath(ctx, bx, tubeTop, bw, tubeH, 6);
      ctx.fillStyle = rgba(P.sunken, 0.55);
      ctx.fill();
      ctx.strokeStyle = rgba(P.lineStrong, 0.65);
      ctx.lineWidth = 1;
      ctx.stroke();

      // The inset bar and its bright cap share the actual probability
      // height, even for the very small tails at low temperatures.
      var barCol = bi === 0 ? curColor : barTint;
      ctx.fillStyle = rgba(barCol, 0.56);
      ctx.fillRect(bx + 1, colY, bw - 2, colH);
      ctx.fillStyle = barCol;
      ctx.fillRect(bx + 1, colY, bw - 2, Math.min(3, colH));

      var pctNum = pr < 0.005 ? "<1" : Math.round(pr * 100);
      ctx.font = fontMono(bi === 0 ? 11.5 : 10, 800);
      ctx.fillStyle = bi === 0 ? curColor : P.ink2;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(pctNum + "%", bx + bw * 0.5, colY - 3);

      ctx.font = fontCn(12, bi === 0 ? 800 : 700);
      ctx.fillStyle = bi === 0 ? P.ink : P.muted;
      ctx.textBaseline = "top";
      ctx.fillText("「" + ACT3_CANDS[bi].word + "」", bx + bw * 0.5, baseY + 6);
    }

    drawPill(ctx, 430, 80, "P_i = Softmax(z_i / T)", P, {
      mono: true,
      size: 10,
      h: 20,
      padX: 10,
      fill: rgba(P.elevated, 0.92),
      stroke: rgba(curColor, 0.7),
      color: P.ink,
    });

    drawPill(ctx, 738, 92, hotU < 0.45 ? "低温：分布尖锐 · 确定性高" : "高温：分布平坦 · 多样性高", P, {
      size: 9.8,
      h: 21,
      padX: 9,
      fill: rgba(curColor, 0.16),
      stroke: curColor,
      color: P.ink,
    });
  }

  // Act 3 · Phase 2: Top-p (Nucleus) 核截断与重归一化采样
  function drawAct3Phase2(ctx, P, p, t, alt) {
    var dropU = easeOutCubic(subP(p, 0.04, 0.36));
    var fallU = subP(p, 0.30, 0.68);
    var spinU = easeOutQuart(subP(p, 0.38, 0.88));
    var lockU = easeOutBack(subP(p, 0.84, 1.0));

    // 1. Left Card: 8 Sorted Candidate Bars + Cumulative Threshold Top-p = 0.90
    instrument(ctx, 12, 12, 560, 212, P, {
      header: "Top-p (Nucleus) 核截断",
      headerRight: "T = 1 · 保留概率和 " + (100 * keptMass).toFixed(2) + "%",
      accent: P.accent,
    });

    var baseY = 188;
    var maxH = 114;
    ctx.strokeStyle = P.lineStrong;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(26, baseY + 0.5);
    ctx.lineTo(558, baseY + 0.5);
    ctx.stroke();

    // Nucleus retained region highlight behind top-3 bars
    if (dropU > 0.2) {
      roundRectPath(ctx, 32, 56, 14 + 64 * nucleus.length, 132, 7);
      ctx.fillStyle = rgba(P.token, (P.isDark ? 0.14 : 0.10) * dropU);
      ctx.fill();
      ctx.strokeStyle = rgba(P.token, 0.45 * dropU);
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    var cutLineY = lerp(68, baseY - 22, dropU);
    var divX = 52 + 64 * nucleus.length;

    for (var i = 0; i < 8; i++) {
      var c = ACT3_CANDS[i];
      var bx = 42 + i * 64;
      var bw = 46;
      var bh = c.probability * 2 * maxH;
      var by = baseY - bh;

      if (c.keep) {
        roundRectPath(ctx, bx, by, bw, bh, 5);
        ctx.fillStyle = i === 0 && lockU > 0.1 ? P.token : rgba(P.token, 0.52);
        ctx.fill();
        ctx.strokeStyle = P.token;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.font = fontMono(10, 800);
        ctx.fillStyle = P.tokenInk;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(c.pctBase + "%", bx + bw * 0.5, by - 3);

        ctx.font = fontCn(11.5, 800);
        ctx.fillStyle = P.ink;
        ctx.textBaseline = "top";
        ctx.fillText("「" + c.word + "」", bx + bw * 0.5, baseY + 6);
      } else {
        // 5 Long-Tail Candidates truncated & zeroed out
        var staggerFall = clamp((fallU - (i - nucleus.length) * 0.06) / 0.72, 0, 1);
        var dropDist = staggerFall * staggerFall * 72;
        var tilt = staggerFall * (i % 2 === 0 ? 0.38 : -0.32);
        var fade = clamp(1 - staggerFall * 1.15, 0, 1);

        if (fade > 0.02) {
          ctx.save();
          ctx.globalAlpha = fade;
          ctx.translate(bx + bw * 0.5, by + bh * 0.5 + dropDist);
          ctx.rotate(tilt);
          roundRectPath(ctx, -bw * 0.5, -bh * 0.5, bw, bh, 4);
          ctx.fillStyle = rgba(P.accent, 0.32);
          ctx.fill();
          ctx.strokeStyle = rgba(P.accent, 0.75);
          ctx.lineWidth = 1.2;
          ctx.stroke();

          ctx.font = fontMono(8.8, 700);
          ctx.fillStyle = P.accent;
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(c.pctBase + "%", 0, -bh * 0.5 - 2);
          ctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = lerp(0.85, 0.22, staggerFall);
        ctx.font = fontCn(10.5, 600);
        ctx.fillStyle = P.faint;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText("「" + c.word + "」", bx + bw * 0.5, baseY + 6);
        ctx.restore();
      }
    }

    // Cumulative Probability Cutoff Boundary + Horizontal Threshold Line
    ctx.save();
    ctx.strokeStyle = rgba(P.accent, 0.28);
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(divX, 46);
    ctx.lineTo(divX, baseY);
    ctx.stroke();

    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(divX, 46);
    ctx.lineTo(divX, baseY);
    ctx.stroke();
    ctx.setLineDash([]);

    drawLaserBeam(ctx, divX, cutLineY, 558, cutLineY, P.accent, 2.6, t * 1.8);
    roundRectPath(ctx, divX - 6, cutLineY - 5, 12, 10, 3);
    ctx.fillStyle = P.accent;
    ctx.fill();
    ctx.restore();

    drawPill(ctx, 402, cutLineY - 16, "累积概率阈值 Top-p = " + topP.toFixed(2), P, {
      size: 9.8,
      h: 19,
      padX: 8,
      fill: P.accent,
      stroke: false,
      color: P.onSignal,
    });

    if (fallU > 0.35) {
      drawPill(ctx, 402, 118, "长尾截断置零 (P_tail → 0)", P, {
        mono: true,
        size: 9.5,
        h: 20,
        padX: 8,
        fill: rgba(P.accentSoft, 0.92),
        stroke: rgba(P.accent, 0.65),
        color: P.accent,
      });
    }

    // 2. Right Card: Renormalized Multinomial Sampling over Nucleus Set
    instrument(ctx, 590, 12, 258, 212, P, {
      header: "重新归一化并抽样",
      headerRight: "ΣP'=1.0",
      headerRightMono: true,
      accent: P.token,
      stroke: rgba(P.token, 0.72),
    });

    var wx = 719;
    var wy = 114;
    var wr = 56;
    var sectorColors = [P.token, P.kv, P.weight];

    drawLaserBeam(ctx, 572, 114, 594, 114, P.token, 2.2, t * 1.2);

    var startA = -Math.PI * 0.5;
    for (var si = 0; si < nucleus.length; si++) {
      var sc = nucleus[si];
      var sweep = sc.frac * Math.PI * 2;
      var endA = startA + sweep;
      var winner = si === 0 && lockU > 0.1;

      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.arc(wx, wy, wr + (winner ? 3 * clamp(lockU, 0, 1) : 0), startA, endA);
      ctx.closePath();
      ctx.fillStyle = rgba(sectorColors[si], winner ? 0.58 : 0.28);
      ctx.fill();
      ctx.strokeStyle = winner ? sectorColors[si] : rgba(sectorColors[si], 0.8);
      ctx.lineWidth = winner ? 2.2 : 1.2;
      ctx.stroke();

      var midA = startA + sweep * 0.5;
      ctx.font = fontCn(10, 800);
      ctx.fillStyle = P.ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(sc.short, wx + Math.cos(midA) * (wr * 0.60), wy + Math.sin(midA) * (wr * 0.60));
      startA = endA;
    }

    var targetAng = -Math.PI * 0.05;
    var pointerAng = lerp(targetAng - Math.PI * 6, targetAng, spinU);
    ctx.save();
    ctx.translate(wx, wy);
    ctx.rotate(pointerAng);
    ctx.fillStyle = P.accent;
    ctx.beginPath();
    ctx.moveTo(wr - 6, 0);
    ctx.lineTo(-10, -5);
    ctx.lineTo(-10, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = P.elevated;
    ctx.strokeStyle = P.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(wx, wy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    drawPill(ctx, wx, 198, lockU > 0.15 ? "示例输出「。」(#1773)" : "按新概率抽样中…", P, {
      mono: false,
      size: 10.5,
      h: 24,
      padX: 11,
      fill: lockU > 0.15 ? P.token : rgba(P.sunken, 0.9),
      stroke: lockU > 0.15 ? false : P.lineStrong,
      color: lockU > 0.15 ? P.onSignal : P.muted,
    });
  }

  /* ========================================================================
     ACT 4: 《Prefill 并行预填充、KV Cache 显存账本与 Decode 带宽瓶颈》
     Dual-Bay Hardware Contrast:
       Left Bay:  x=12,  y=10, w=400, h=216  Prefill 阶段 · Compute-Bound
       Right Bay: x=432, y=10, w=416, h=216  Decode 阶段 · Memory-Bandwidth Bound
     ======================================================================== */
  const promptTokens = ["我", "喜欢", "可爱的", "小"];
  const promptKV = promptTokens.map((token, i) => ({
    k: "K" + (i + 1) + " V" + (i + 1),
    w: "「" + token + "」",
  }));
  const outputs = ["猫", "咪", "。"];
  const tokenIds = ["#4081", "#2019", "#1773"];
  const stream = outputs.map((word, index) => {
    const previous = outputs.slice(0, index);
    const cached = promptTokens.concat(previous);
    return {
      word,
      id: tokenIds[index],
      from: index ? "「" + previous.at(-1) + "」" : "预填充",
      kv: cached.map((token, i) => "KV " + (i + 1) + " · " + token),
      text: cached.join(""),
    };
  });
  var ACT4_PHASES = [
    {
      title: "预填充、首词生成与客户端 TTFT",
      label: "预填充",
      caption: "模型并行处理提示词，直到采样出第一个词元。",
      subtitle: "预填充可并行处理多个输入位置，最后一个位置用于预测首词。这里按客户端从实际发出到收到首个有效输出片段计 TTFT，包含排队、计算和传输。仪表仅示意长提示词与小批量解码的典型差异。",
    },
    {
      title: "各层 KV Cache 写入与 HBM 驻留账本",
      label: "写入缓存",
      caption: "回看预填充。模型逐层保存键和值，后续解码就能直接复用。",
      subtitle: "以 Qwen3-8B 的 BF16 KV 为例，36 层 × 8 个 KV 头 × 128 维 × 2 份 × 2 字节 = 144 KiB / 词元。4096 个位置共 576 MiB，按整模型计算，不含分块余量和多卡复制。",
    },
    {
      title: "小批量解码、增量反分词与流式输出",
      label: "流式输出",
      caption: "首词来自预填充。之后每送回一个新词元，模型就补一份 KV，再预测下一个。",
      subtitle: "这里按单请求、常规解码、每个词元单独成帧演示。小批量时权重复用少，读权重和历史 KV 可能占主要耗时。实际 SSE 帧可能合并多个词元，也可能要等字节凑齐才显示。",
    },
  ];

  function renderAct4(ctx, stageBox, phaseIdx, p, t, theme, pal, experimentAlt) {
    var P = beginStage(ctx, stageBox, theme, pal);
    p = clamp(Number.isFinite(p) ? p : 0, 0, 1);
    t = Number.isFinite(t) ? t : 0;
    phaseIdx = clamp(phaseIdx | 0, 0, 2);
    var alt = !!experimentAlt;
    if (phaseIdx === 0) drawAct4Phase0(ctx, P, p, t, alt);
    else if (phaseIdx === 1) drawAct4Phase1(ctx, P, p, t, alt);
    else drawAct4Phase2(ctx, P, p, t, alt);
    ctx.restore();
  }

  function drawDualBays(ctx, P, leftActive, rightActive) {
    // Left Bay: 400px wide
    instrument(ctx, 12, 10, 400, 216, P, {
      header: "Prefill · 多位置并行",
      headerRight: "长输入常受算力限制",
      accent: P.weight,
      stroke: leftActive ? P.weight : rgba(P.lineStrong, 0.75),
      lineWidth: leftActive ? 1.6 : 1,
    });
    // Right Bay: 416px wide
    instrument(ctx, 432, 10, 416, 216, P, {
      header: "Decode · 逐词生成",
      headerRight: "小批量常受带宽限制",
      accent: P.kv,
      stroke: rightActive ? P.kv : rgba(P.lineStrong, 0.75),
      lineWidth: rightActive ? 1.6 : 1,
    });
  }

  function drawComputeArray(ctx, x, y, w, h, activeIntensity, t, P) {
    roundRectPath(ctx, x, y, w, h, 7);
    ctx.fillStyle = rgba(P.weightSoft, 0.92);
    ctx.fill();
    ctx.strokeStyle = P.weight;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    var cols = 4;
    var rows = 4;
    var pad = 6;
    var gap = 3;
    var cw = (w - pad * 2 - gap * (cols - 1)) / cols;
    var ch = (h - pad * 2 - 14 - gap * (rows - 1)) / rows;

    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        var pulse = 0.5 + 0.5 * Math.sin(t * 9 + r * 1.1 + c * 0.9);
        var fillA = 0.18 + activeIntensity * (0.35 + 0.45 * pulse);
        roundRectPath(ctx, x + pad + c * (cw + gap), y + pad + r * (ch + gap), cw, ch, 2);
        ctx.fillStyle = rgba(P.weight, clamp(fillA, 0.12, 0.95));
        ctx.fill();
      }
    }
    ctx.font = fontMono(8.2, 800);
    ctx.fillStyle = P.weightInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText("Cube / GEMM", x + w * 0.5, y + h - 3);
  }

  // Act 4 · Phase 0: Prefill 并行预填充与首字延迟 TTFT
  function drawAct4Phase0(ctx, P, p, t, alt) {
    drawDualBays(ctx, P, true, false);

    var rushU = easeInOutCubic(subP(p, 0.04, 0.58));
    var stopU = easeOutBack(subP(p, 0.54, 0.85));
    var gaugeFrac = lerp(0.18, 0.96, easeOutCubic(subP(p, 0.08, 0.55)));

    // --- LEFT BAY: Prompt [S × d] Batched GEMM ---
    var lanes = promptTokens;
    var laneTop = 50;
    var lanePitch = 30;

    for (var i = 0; i < 4; i++) {
      var ly = laneTop + i * lanePitch;
      roundRectPath(ctx, 24, ly, 168, 22, 4);
      ctx.fillStyle = rgba(P.weightSoft, 0.5);
      ctx.fill();
      ctx.strokeStyle = rgba(P.weight, 0.35);
      ctx.lineWidth = 1;
      ctx.stroke();

      var blkX = lerp(26, 134, rushU);
      roundRectPath(ctx, blkX, ly + 2, 54, 18, 4);
      ctx.fillStyle = P.weight;
      ctx.fill();
      ctx.font = fontCn(10, 800);
      ctx.fillStyle = P.onSignal;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("「" + lanes[i] + "」", blkX + 27, ly + 11.5);

      if (rushU > 0.08 && rushU < 0.94) {
        ctx.strokeStyle = rgba(P.weight, 0.55);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(Math.max(26, blkX - 24), ly + 11);
        ctx.lineTo(blkX - 3, ly + 11);
        ctx.stroke();
      }
    }

    drawComputeArray(ctx, 198, 46, 94, 122, gaugeFrac, t, P);
    drawGauge(ctx, 352, 86, 30, gaugeFrac, P.weight, "算力负载示意", p < 0.4 ? "上升" : "较高", P);

    // Stopwatch + TTFT Badge outputting first token 「猫」
    var popScale = clamp(stopU, 0, 1.08);
    if (popScale > 0.02) {
      ctx.save();
      ctx.globalAlpha = clamp(popScale, 0, 1);
      var swX = 312;
      var swY = 166;
      ctx.beginPath();
      ctx.arc(swX, swY, 13, 0, Math.PI * 2);
      ctx.fillStyle = P.accentSoft;
      ctx.fill();
      ctx.strokeStyle = P.accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(swX, swY);
      ctx.lineTo(swX + 6, swY - 6);
      ctx.stroke();
      ctx.fillStyle = P.accent;
      ctx.fillRect(swX - 4, swY - 17, 8, 3);

      drawPill(ctx, 364, swY, "首 Token「猫」", P, {
        size: 9.8,
        h: 24,
        padX: 7,
        fill: P.token,
        stroke: false,
        color: P.onSignal,
      });

      drawPill(ctx, 212, 202, "客户端收到首个有效输出片段时，记录 TTFT", P, {
        size: 9.5,
        h: 22,
        padX: 10,
        fill: alt ? P.accent : P.accentSoft,
        stroke: alt ? false : P.accent,
        color: alt ? P.onSignal : P.accent,
      });
      ctx.restore();
    } else {
      drawPill(ctx, 212, 202, "同时处理多个提示词位置，共用一套权重", P, {
        size: 9.5,
        h: 22,
        padX: 10,
        fill: P.weightSoft,
        stroke: rgba(P.weight, 0.6),
        color: P.weightInk,
      });
    }

    // --- RIGHT BAY: Standby Decode Engine awaiting KV Cache & First Token ---
    drawLaserBeam(ctx, 412, 118, 434, 118, P.token, 2.2, t * 0.9);

    roundRectPath(ctx, 446, 94, 78, 30, 5);
    ctx.fillStyle = rgba(P.tokenSoft, 0.72);
    ctx.fill();
    ctx.strokeStyle = rgba(P.token, 0.6);
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = fontMono(9.2, 700);
    ctx.fillStyle = P.tokenInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("[1 × d] 入口", 485, 109);

    roundRectPath(ctx, 540, 50, 152, 118, 7);
    ctx.fillStyle = rgba(P.kvSoft, 0.42);
    ctx.fill();
    ctx.strokeStyle = rgba(P.kv, 0.55);
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = fontCn(10.5, 700);
    ctx.fillStyle = P.kvInk;
    ctx.fillText("HBM KV Cache 缓冲池", 616, 102);
    ctx.font = fontCn(9.2, 500);
    ctx.fillStyle = P.muted;
    ctx.fillText("预填充时逐层写入 K、V", 616, 122);

    drawGauge(ctx, 738, 86, 24, 0.04, P.accent, "HBM 带宽", "待机", P);
    drawGauge(ctx, 804, 86, 24, 0.04, P.weight, "算力", "待机", P);

    drawPill(ctx, 640, 202, "首 Token 采样后转入 Decode 逐 Token 自回归", P, {
      size: 9.8,
      h: 22,
      fill: P.kvSoft,
      stroke: rgba(P.kv, 0.55),
      color: P.kvInk,
    });
  }

  // Act 4 · Phase 1: 各层 KV Cache 写入与 HBM 驻留账本
  function drawAct4Phase1(ctx, P, p, t, alt) {
    drawDualBays(ctx, P, true, true);

    var lockU = easeOutBack(subP(p, 0.72, 0.96));

    // --- LEFT BAY UPPER: Prefill Cube Array + HBM Write Bus ---
    drawComputeArray(ctx, 24, 42, 102, 74, 0.52, t, P);

    // Cross-bay HBM write bus from Left Bay -> Right Bay HBM KV Cache Pool
    var railY = 74;
    ctx.save();
    ctx.strokeStyle = rgba(P.kv, 0.25);
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(132, railY);
    ctx.lineTo(506, railY);
    ctx.stroke();

    ctx.strokeStyle = P.kv;
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.lineDashOffset = -t * 36;
    ctx.beginPath();
    ctx.moveTo(132, railY);
    ctx.lineTo(506, railY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    drawPill(ctx, 290, 52, "各层 K, V 写入 HBM 缓存池 →", P, {
      size: 9.8,
      h: 20,
      padX: 9,
      fill: P.kvSoft,
      stroke: P.kv,
      color: P.kvInk,
    });

    // --- LEFT BAY LOWER: Quantitative HBM Residency Ledger (Qwen3-8B BF16) ---
    roundRectPath(ctx, 24, 124, 376, 92, 8);
    ctx.fillStyle = alt ? rgba(P.kvSoft, 0.96) : rgba(P.sunken, 0.85);
    ctx.fill();
    ctx.strokeStyle = alt ? P.kv : rgba(P.kv, 0.65);
    ctx.lineWidth = alt ? 2.2 : 1.2;
    ctx.stroke();

    ctx.font = fontCn(10, 800);
    ctx.fillStyle = P.kvInk;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("HBM 驻留定量账本 · Qwen3-8B (BF16)", 34, 141);

    ctx.font = fontMono(9.8, 700);
    ctx.fillStyle = P.ink;
    ctx.fillText("36层 × 8 KV头 × 128维 × 2(K/V) × 2B", 34, 165);

    drawPill(ctx, 114, 195, "= 144 KiB / token", P, {
      mono: true,
      size: 11,
      h: 24,
      padX: 10,
      fill: P.kv,
      stroke: false,
      color: P.onSignal,
    });

    ctx.font = fontMono(9.2, 700);
    ctx.fillStyle = P.muted;
    ctx.textAlign = "right";
    ctx.fillText("4096 个位置 = 576 MiB", 390, 195);

    // --- RIGHT BAY: HBM KV Cache Pool receiving K1V1 ~ K4V4 ---
    var kvEntries = promptKV;
    var poolX = 504;
    var poolW = 204;
    var rowH = 26;
    var poolBottom = 166;

    roundRectPath(ctx, poolX - 6, 46, poolW + 12, 128, 8);
    ctx.fillStyle = rgba(P.kvSoft, 0.68);
    ctx.fill();
    ctx.strokeStyle = lockU > 0.2 ? P.kv : rgba(P.kv, 0.55);
    ctx.lineWidth = lockU > 0.2 ? 2.2 : 1.2;
    ctx.stroke();

    for (var bi = 0; bi < 4; bi++) {
      var bU = easeInOutCubic(subP(p, bi * 0.14, bi * 0.14 + 0.34));
      var targetY = poolBottom - (bi + 1) * (rowH + 3);
      var srcX = 340 - bi * 65;
      var srcY = 84;
      var curX = lerp(srcX, poolX, bU);
      var curY = lerp(srcY, targetY, bU) - Math.sin(bU * Math.PI) * 12;
      var curW = lerp(54, poolW, bU);

      ctx.save();
      roundRectPath(ctx, curX, curY + 2, curW, rowH, 4);
      ctx.fillStyle = rgba(P.kvInk, 0.32);
      ctx.fill();

      roundRectPath(ctx, curX, curY, curW, rowH, 4);
      ctx.fillStyle = P.kv;
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = fontMono(10, 800);
      ctx.fillStyle = P.onSignal;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(kvEntries[bi].k, curX + 10, curY + rowH * 0.5 + 0.5);

      if (bU > 0.55) {
        ctx.font = fontCn(10.5, 700);
        ctx.textAlign = "right";
        ctx.fillText(kvEntries[bi].w, curX + curW - 10, curY + rowH * 0.5 + 0.5);
      }
      ctx.restore();
    }

    // HBM Resident Lock Indicator
    if (lockU > 0.04) {
      var lScale = clamp(lockU, 0, 1.1);
      var lockCx = poolX + poolW + 64;
      var lockCy = 104;

      var ringU = subP(p, 0.76, 0.98);
      if (ringU > 0 && ringU < 1) {
        ctx.save();
        ctx.strokeStyle = rgba(P.kv, (1 - ringU) * 0.85);
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(lockCx, lockCy, lerp(14, 46, ringU), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(lockCx, lockCy);
      ctx.scale(lScale, lScale);
      ctx.beginPath();
      ctx.arc(0, 0, 23, 0, Math.PI * 2);
      ctx.fillStyle = P.kvSoft;
      ctx.fill();
      ctx.strokeStyle = P.kv;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      drawPadlock(ctx, 0, 2, 21, P.kv, true);
      ctx.restore();

      ctx.font = fontCn(10, 800);
      ctx.fillStyle = P.kvInk;
      ctx.textAlign = "center";
      ctx.fillText("HBM 驻留就绪", lockCx, lockCy + 35);
    }

    drawPill(ctx, 640, 200, "各层 K, V 驻留 HBM，后续 Decode 直接复用免重算", P, {
      size: 10,
      h: 23,
      padX: 11,
      fill: P.kv,
      stroke: false,
      color: P.onSignal,
    });
  }

  // Act 4 · Phase 2: Decode 访存带宽受限、TPOT 与增量反分词 SSE
  function drawAct4Phase2(ctx, P, p, t, alt) {
    drawDualBays(ctx, P, false, true);
    const streamStep = Math.min(stream.length - 1, Math.floor(p * stream.length));
    const event = stream[streamStep];

    // --- LEFT BAY UPPER: Live Compact Prefill Reference ---
    var loopU = (t * 0.55) % 1;
    for (var li = 0; li < 4; li++) {
      var ly = 44 + li * 20;
      roundRectPath(ctx, 24, ly, 128, 14, 3);
      ctx.fillStyle = rgba(P.weightSoft, 0.6);
      ctx.fill();
      var bx = lerp(26, 114, loopU);
      roundRectPath(ctx, bx, ly + 2, 36, 10, 2.5);
      ctx.fillStyle = P.weight;
      ctx.fill();
    }
    drawComputeArray(ctx, 160, 42, 86, 82, 0.94, t, P);
    drawGauge(ctx, 326, 76, 26, 0.96, P.weight, "算力负载示意", "较高", P);

    // --- LEFT BAY LOWER: Arithmetic Intensity (Roofline) Bottleneck Ledger ---
    roundRectPath(ctx, 22, 134, 380, 82, 7);
    ctx.fillStyle = alt ? rgba(P.accentSoft, 0.92) : rgba(P.sunken, 0.78);
    ctx.fill();
    ctx.strokeStyle = alt ? P.accent : rgba(P.accent, 0.5);
    ctx.lineWidth = alt ? 2 : 1;
    ctx.stroke();

    // Row 1: Prefill Compute-Bound
    ctx.font = fontMono(9.2, 800);
    ctx.fillStyle = P.weightInk;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("Prefill [S×d]", 32, 151);
    for (var pb = 0; pb < 4; pb++) {
      roundRectPath(ctx, 124 + pb * 38, 144, 34, 14, 3);
      ctx.fillStyle = P.weight;
      ctx.fill();
    }
    ctx.font = fontMono(9, 700);
    ctx.fillStyle = P.weightInk;
    ctx.textAlign = "right";
    ctx.fillText("复用权重", 392, 151);

    // Row 2: Decode Memory-Bandwidth Bound
    ctx.font = fontMono(9.2, 800);
    ctx.fillStyle = P.kvInk;
    ctx.textAlign = "left";
    ctx.fillText("Decode  [1×d]", 32, 175);
    roundRectPath(ctx, 124, 168, 22, 14, 3);
    ctx.fillStyle = P.token;
    ctx.fill();
    roundRectPath(ctx, 152, 168, 240, 14, 3);
    ctx.fillStyle = rgba(P.kv, 0.30);
    ctx.fill();
    ctx.strokeStyle = P.kv;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = fontCn(8.6, 700);
    ctx.fillStyle = P.kvInk;
    ctx.textAlign = "center";
    ctx.fillText("读本步所需权重和历史 KV", 272, 175.5);

    ctx.font = fontCn(9.2, 800);
    ctx.fillStyle = P.accent;
    ctx.textAlign = "center";
    ctx.fillText("单请求 BF16 矩阵向量乘只计权重读取，约 1 FLOP / 字节", 212, 200);

    // Each output sees the KV of its inputs, not of the token just sampled.
    var vecX = 442;
    var vecY = 82;
    roundRectPath(ctx, vecX, vecY - 16, 52, 32, 5);
    ctx.fillStyle = P.token;
    ctx.fill();
    ctx.font = fontMono(8.5, 800);
    ctx.fillStyle = P.onSignal;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(streamStep ? "[1 × d]" : "首词来自", vecX + 26, vecY - 5);
    ctx.font = fontCn(9.5, 800);
    ctx.fillText(event.from, vecX + 26, vecY + 7);

    // HBM reads for this step.
    var hbmX = 526;
    var hbmY = 38;
    var hbmW = 158;
    var hbmH = 92;
    var sweepFrac = (t * 0.95) % 1;
    var beamY = lerp(hbmY + 8, hbmY + hbmH - 6, sweepFrac);

    ctx.save();
    ctx.fillStyle = rgba(P.kv, 0.49);
    ctx.beginPath();
    ctx.moveTo(vecX + 52, vecY);
    ctx.lineTo(hbmX, hbmY);
    ctx.lineTo(hbmX, hbmY + hbmH);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = beamY < hbmY + 24 ? P.weight : P.kv;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(vecX + 52, vecY);
    ctx.lineTo(hbmX + hbmW, beamY);
    ctx.stroke();
    ctx.restore();

    roundRectPath(ctx, hbmX, hbmY, hbmW, hbmH, 6);
    ctx.fillStyle = rgba(P.kvSoft, 0.92);
    ctx.fill();
    ctx.strokeStyle = alt ? P.accent : P.kv;
    ctx.lineWidth = alt ? 1.8 : 1.5;
    ctx.stroke();

    // Weight reads.
    var hitW = beamY < hbmY + 24;
    roundRectPath(ctx, hbmX + 5, hbmY + 4, hbmW - 10, 18, 3);
    ctx.fillStyle = hitW ? P.weight : P.weightSoft;
    ctx.fill();
    ctx.font = fontCn(8.6, 800);
    ctx.fillStyle = hitW ? P.onSignal : P.weightInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("本步所需权重", hbmX + hbmW * 0.5, hbmY + 13.5);

    const pitch = 65 / event.kv.length;
    for (var ki = 0; ki < event.kv.length; ki++) {
      var ky = hbmY + 25 + ki * pitch;
      var hit = Math.abs(ky + pitch / 2 - beamY) < pitch / 2;
      roundRectPath(ctx, hbmX + 5, ky, hbmW - 10, pitch - 1.5, 2.5);
      ctx.fillStyle = hit ? P.kv : P.kvSoft;
      ctx.fill();
      ctx.font = fontMono(8.2, 700);
      ctx.fillStyle = hit ? P.onSignal : P.kvInk;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(event.kv[ki], hbmX + hbmW * 0.5, ky + (pitch - 1) / 2);
    }
    drawPadlock(ctx, hbmX + hbmW - 10, hbmY + 34, 8.5, P.kvInk, true);

    // Qualitative comparison for a small decode batch, not a hardware trace.
    drawGauge(ctx, 730, 72, 24, 0.94, P.accent, "带宽负载示意", "较高", P);
    drawGauge(ctx, 802, 72, 24, 0.14, P.weight, "算力负载示意", "较低", P);

    drawPill(ctx, 766, 121, "带宽可能限制解码速度", P, {
      size: 8.6,
      h: 16,
      padX: 6,
      fill: P.accentSoft,
      stroke: rgba(P.accent, 0.55),
      color: P.accent,
    });

    // --- RIGHT BAY LOWER: Token ID -> Incremental Detokenizer -> SSE -> Stream Output ---
    var pipeY = 163;

    drawPill(ctx, 468, pipeY, event.id, P, {
      mono: true,
      size: 9.5,
      h: 22,
      padX: 6,
      fill: P.tokenSoft,
      stroke: P.token,
      color: P.tokenInk,
    });

    // Incremental Detokenizer Module (standard engineering block)
    roundRectPath(ctx, 502, pipeY - 16, 80, 32, 5);
    ctx.fillStyle = rgba(P.tokenSoft, 0.92);
    ctx.fill();
    ctx.strokeStyle = P.token;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.font = fontMono(8.2, 800);
    ctx.fillStyle = P.tokenInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Incremental", 542, pipeY - 5);
    ctx.fillText("Detokenizer", 542, pipeY + 6);

    // Dashed SSE Stream Arc + Streaming Token Chunk
    ctx.save();
    ctx.strokeStyle = rgba(P.token, 0.65);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(582, pipeY);
    ctx.quadraticCurveTo(614, pipeY - 20, 646, pipeY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    var hopU = clamp((p * stream.length - streamStep) * 1.4, 0, 1);
    var hopX = lerp(586, 640, hopU);
    var hopY = pipeY - Math.sin(hopU * Math.PI) * 16;
    ctx.save();
    ctx.beginPath();
    ctx.arc(hopX, hopY, 9.5, 0, Math.PI * 2);
    ctx.fillStyle = P.token;
    ctx.fill();
    ctx.font = fontCn(9.8, 800);
    ctx.fillStyle = P.onSignal;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(event.word, hopX, hopY + 0.5);
    ctx.restore();

    ctx.font = fontMono(8.5, 800);
    ctx.fillStyle = P.tokenInk;
    ctx.textAlign = "center";
    ctx.fillText("SSE", 614, pipeY + 13);

    // Streaming Output Box with newly generated trailing 「。」
    roundRectPath(ctx, 648, 139, 188, 46, 8);
    ctx.fillStyle = rgba(P.elevated, 0.94);
    ctx.fill();
    ctx.strokeStyle = P.token;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = fontCn(8.6, 700);
    ctx.fillStyle = P.muted;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText("客户端 · 提示词和流式回复", 656, 150);

    ctx.font = fontCn(13, 800);
    ctx.fillStyle = P.ink;
    ctx.fillText(event.text, 656, 170);
    const nextX = 660 + event.text.length * 13;

    var blinkOn = Math.floor(t * 3.5) % 2 === 0;
    ctx.save();
    roundRectPath(ctx, nextX, 158, 22, 22, 4);
    ctx.fillStyle = blinkOn ? P.accentSoft : P.tokenSoft;
    ctx.fill();
    ctx.strokeStyle = blinkOn ? P.accent : P.token;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 2]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = fontCn(13, 800);
    ctx.fillStyle = blinkOn ? P.accent : P.tokenInk;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (hopU >= 1) ctx.fillText(event.word, nextX + 11, 170);
    ctx.restore();

    // Crucial strict engineering note spanning Right Bay bottom
    drawPill(ctx, 640, 206, "当前缓存有 " + event.kv.length + " 个位置。刚生成的「" + event.word + "」尚未作为输入，没有自己的 KV。", P, {
      size: 9.0,
      h: 20,
      padX: 9,
      fill: P.accentSoft,
      stroke: rgba(P.accent, 0.65),
      color: P.accent,
    });
  }

  /* ------------------------------------------------------------------------
     Mount to PJ.SkyCinema1To4 (Classic IIFE)
     ------------------------------------------------------------------------ */
  
  // The optional workshop lessons share the exact stage and type system of Act I.
  PJ.CinemaDrawing = { beginStage, fontCn, fontMono };
  PJ.SkyCinema1To4 = {
    1: { phases: ACT1_PHASES, toggleLabel: "交互对比：高亮 Decode 单行查表 [1×d]", render: renderAct1 },
    2: { phases: ACT2_PHASES, toggleLabel: "交互对比：高亮 GQA 4× 压缩与 EP 通信", render: renderAct2 },
    3: { phases: ACT3_PHASES, toggleLabel: "固定对比 T=0.2 vs T=1.3", render: renderAct3 },
    4: { phases: ACT4_PHASES, toggleLabel: "高亮算存比瓶颈账本", render: renderAct4 },
  };
}
