/* ==========================================================================
   《大模型推理之旅》第 5～8 幕 · 天空全息剧场高清动态推演渲染器 (Ascend Pro)
   Design System: Silicon Monograph × Optical Precision Instrument
   100% 真实权威 vLLM / vLLM-Ascend / CANN 工程术语 · 零隐喻伪术语
   Loading Mode: Classic IIFE (zero ES Module import/export)
   Exported to: PJ.SkyCinema5To8
   Logical Canvas Stage: 860 × 236 (auto-scales to stageBox)
   ========================================================================== */
export function registerSkyCinema5To8(PJ) {
var W = 860;
  var H = 236;

  var FONT_ZH = '"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
  var FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

  var DEFAULT_PAL = {
    porcelain: {
      canvas: "#F7F6F2",
      surface: "#FCFBF9",
      elevated: "#FFFFFF",
      sunken: "#EFECE6",
      ink: "#111315",
      ink2: "#2C3137",
      muted: "#4E555E",
      faint: "#848C96",
      line: "#D6D3C9",
      lineStrong: "#B8B4A8",
      token: "#0B877D",
      weight: "#C07A10",
      kv: "#3658D8",
      comm: "#8F3AB8",
      accent: "#E04F26",
    },
    basalt: {
      canvas: "#0F1117",
      surface: "#161A23",
      elevated: "#1C212C",
      sunken: "#0B0D11",
      ink: "#E6E8EC",
      ink2: "#C3C9D2",
      muted: "#939BA8",
      faint: "#666F7D",
      line: "#2B3342",
      lineStrong: "#3C465A",
      token: "#38D6C4",
      weight: "#F0B24A",
      kv: "#7293FF",
      comm: "#CC7AFF",
      accent: "#FF6842",
    },
  };

  function isDarkTheme(theme) {
    return theme === "basalt" || theme === "dark";
  }

  function resolvePal(theme, pal) {
    var dark = isDarkTheme(theme);
    var base = dark ? DEFAULT_PAL.basalt : DEFAULT_PAL.porcelain;
    var out = { isDark: dark };
    var k;
    for (k in base) {
      if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
    }
    if (pal && typeof pal === "object") {
      for (k in pal) {
        if (Object.prototype.hasOwnProperty.call(pal, k) && pal[k]) out[k] = pal[k];
      }
    }
    return out;
  }

  function resolveExpAlt(opts, stageBox, palIn) {
    if (typeof opts === "boolean") return opts;
    if (opts && typeof opts === "object" && opts.experimentAlt) return true;
    if (stageBox && typeof stageBox === "object" && stageBox.experimentAlt) return true;
    if (palIn && typeof palIn === "object" && palIn.experimentAlt) return true;
    return false;
  }

  function rgba(color, a) {
    var alpha = a < 0 ? 0 : a > 1 ? 1 : a;
    if (!color || typeof color !== "string") return "rgba(128,128,128," + alpha.toFixed(3) + ")";
    var c = color.trim();
    if (c[0] === "#") {
      var h = c.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      var n = parseInt(h.slice(0, 6), 16);
      if (isNaN(n)) return "rgba(128,128,128," + alpha.toFixed(3) + ")";
      return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alpha.toFixed(3) + ")";
    }
    var m = c.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
    if (m) return "rgba(" + m[1] + "," + m[2] + "," + m[3] + "," + alpha.toFixed(3) + ")";
    return c;
  }

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  function lerp(a, b, u) {
    return a + (b - a) * u;
  }

  function seg(p, a, b) {
    if (b <= a) return p >= a ? 1 : 0;
    return clamp01((p - a) / (b - a));
  }

  function easeOutCubic(x) {
    var u = clamp01(x);
    return 1 - Math.pow(1 - u, 3);
  }

  function easeInOutCubic(x) {
    var u = clamp01(x);
    return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  }

  function easeOutBack(x) {
    var u = clamp01(x);
    var c1 = 1.45;
    return 1 + (c1 + 1) * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
  }

  function fontZh(size, weight) {
    return (weight || 600) + " " + Math.max(8.6, size || 11) + "px " + FONT_ZH;
  }

  function fontMono(size, weight) {
    return (weight || 600) + " " + Math.max(8.6, size || 10.5) + "px " + FONT_MONO;
  }

  // ==========================================================================
  // 光学精密图元（适配白昼/暗夜高透玻璃融合）
  // ==========================================================================
  function roundRectPath(ctx, x, y, w, h, r) {
    var rad = Math.max(0, Math.min(r || 0, Math.min(w, h) * 0.5));
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.arcTo(x + w, y, x + w, y + rad, rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
    ctx.lineTo(x + rad, y + h);
    ctx.arcTo(x, y + h, x, y + h - rad, rad);
    ctx.lineTo(x, y + rad);
    ctx.arcTo(x, y, x + rad, y, rad);
    ctx.closePath();
  }

  function beginStage(ctx, stageBox, theme, palIn) {
    var box = stageBox || { x: 0, y: 0, w: W, h: H };
    var pal = resolvePal(theme, palIn);
    ctx.save();
    ctx.translate(box.x || 0, box.y || 0);
    ctx.scale((box.w || W) / W, (box.h || H) / H);
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();

    // 微细光学校准点阵
    ctx.fillStyle = rgba(pal.ink, pal.isDark ? 0.08 : 0.075);
    for (var gx = 24; gx < W; gx += 24) {
      for (var gy = 24; gy < H; gy += 24) {
        ctx.fillRect(gx - 0.5, gy - 0.5, 1.1, 1.1);
      }
    }
    // 四角微细光学准星
    ctx.strokeStyle = rgba(pal.lineStrong, pal.isDark ? 0.45 : 0.55);
    ctx.lineWidth = 1;
    var m = 6, L = 8;
    ctx.beginPath();
    ctx.moveTo(m, m + L); ctx.lineTo(m, m); ctx.lineTo(m + L, m);
    ctx.moveTo(W - m - L, m); ctx.lineTo(W - m, m); ctx.lineTo(W - m, m + L);
    ctx.moveTo(m, H - m - L); ctx.lineTo(m, H - m); ctx.lineTo(m + L, H - m);
    ctx.moveTo(W - m - L, H - m); ctx.lineTo(W - m, H - m); ctx.lineTo(W - m, H - m - L);
    ctx.stroke();

    return pal;
  }

  function drawGlassPanel(ctx, x, y, w, h, pal, opts) {
    var o = opts || {};
    var r = o.r != null ? o.r : 8;
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = o.fill || rgba(pal.surface, pal.isDark ? 0.58 : 0.66);
    ctx.fill();
    // 顶部玻璃微光边
    ctx.beginPath();
    ctx.moveTo(x + r, y + 0.8);
    ctx.lineTo(x + w - r, y + 0.8);
    ctx.strokeStyle = pal.isDark ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1;
    ctx.stroke();
    // 边框
    roundRectPath(ctx, x, y, w, h, r);
    ctx.strokeStyle = o.stroke || rgba(pal.line, pal.isDark ? 0.85 : 0.9);
    ctx.lineWidth = o.lw || 1.1;
    if (o.dash) ctx.setLineDash(o.dash);
    ctx.stroke();
    ctx.restore();
  }

  function drawBox(ctx, x, y, w, h, opts) {
    var o = opts || {};
    ctx.save();
    roundRectPath(ctx, x, y, w, h, o.r != null ? o.r : 5);
    if (o.fill) {
      ctx.fillStyle = o.fill;
      ctx.fill();
    }
    if (o.stroke) {
      if (o.dash) ctx.setLineDash(o.dash);
      if (o.dashOffset) ctx.lineDashOffset = o.dashOffset;
      ctx.strokeStyle = o.stroke;
      ctx.lineWidth = o.lw || 1.15;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawHatchRect(ctx, x, y, w, h, bg, stripe, border, r, sp) {
    var step = sp || 6.5;
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r != null ? r : 3);
    if (bg) {
      ctx.fillStyle = bg;
      ctx.fill();
    }
    ctx.clip();
    ctx.strokeStyle = stripe;
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    for (var d = -h; d < w + h; d += step) {
      ctx.moveTo(x + d, y + h);
      ctx.lineTo(x + d + h, y);
    }
    ctx.stroke();
    ctx.restore();
    if (border) {
      drawBox(ctx, x, y, w, h, { stroke: border, lw: 1.05, r: r != null ? r : 3 });
    }
  }

  function drawText(ctx, text, x, y, opts) {
    var o = opts || {};
    ctx.save();
    ctx.font = o.mono ? fontMono(o.size || 10.5, o.weight) : fontZh(o.size || 11, o.weight);
    ctx.fillStyle = o.color || "#111";
    ctx.textAlign = o.align || "left";
    ctx.textBaseline = o.baseline || "middle";
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function drawPill(ctx, text, cx, cy, opts) {
    var o = opts || {};
    ctx.save();
    ctx.font = o.mono ? fontMono(o.size || 9.5, o.weight || 700) : fontZh(o.size || 9.5, o.weight || 700);
    var tw = ctx.measureText(text).width;
    var px = o.px != null ? o.px : 7;
    var h = o.h || 17;
    var w = o.w || tw + px * 2;
    var x = o.align === "left" ? cx : o.align === "right" ? cx - w : cx - w / 2;
    var y = cy - h / 2;
    drawBox(ctx, x, y, w, h, {
      fill: o.fill,
      stroke: o.stroke,
      lw: o.lw || 1.05,
      r: o.r != null ? o.r : h / 2,
      dash: o.dash,
    });
    ctx.fillStyle = o.color || "#111";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + w / 2, cy + 0.5);
    ctx.restore();
    return { x: x, y: y, w: w, h: h };
  }

  function drawArrowHead(ctx, x, y, angle, size, color) {
    var sz = size || 5.2;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-sz, -sz * 0.56);
    ctx.lineTo(-sz * 0.72, 0);
    ctx.lineTo(-sz, sz * 0.56);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function cubicPoint(p0, c1, c2, p3, u) {
    var m = 1 - u;
    return [
      m * m * m * p0[0] + 3 * m * m * u * c1[0] + 3 * m * u * u * c2[0] + u * u * u * p3[0],
      m * m * m * p0[1] + 3 * m * m * u * c1[1] + 3 * m * u * u * c2[1] + u * u * u * p3[1],
    ];
  }

  function drawBezierGuide(ctx, p0, c1, c2, p3, color, opts) {
    var o = opts || {};
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p0[0], p0[1]);
    ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p3[0], p3[1]);
    ctx.strokeStyle = rgba(color, o.glowAlpha != null ? o.glowAlpha : 0.2);
    ctx.lineWidth = (o.lw || 1.8) + 3.6;
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(p0[0], p0[1]);
    ctx.bezierCurveTo(c1[0], c1[1], c2[0], c2[1], p3[0], p3[1]);
    if (o.dash) {
      ctx.setLineDash(o.dash);
      if (o.dashOffset) ctx.lineDashOffset = o.dashOffset;
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = o.lw || 1.7;
    ctx.stroke();
    ctx.setLineDash([]);

    if (o.arrow !== false) {
      var ang = Math.atan2(p3[1] - c2[1], p3[0] - c2[0]);
      drawArrowHead(ctx, p3[0], p3[1], ang, o.arrowSize || 5.5, color);
    }

    if (o.packetT != null && o.packetT >= 0 && o.packetT <= 1) {
      var pt = cubicPoint(p0, c1, c2, p3, o.packetT);
      ctx.fillStyle = o.packetColor || color;
      ctx.beginPath();
      ctx.arc(pt[0], pt[1], o.packetR || 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = rgba(o.packetColor || color, 0.36);
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawLineArrow(ctx, x0, y0, x1, y1, color, opts) {
    var o = opts || {};
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    if (o.dash) {
      ctx.setLineDash(o.dash);
      if (o.dashOffset) ctx.lineDashOffset = o.dashOffset;
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = o.lw || 1.6;
    ctx.stroke();
    ctx.setLineDash([]);
    if (o.arrow !== false) {
      var ang = Math.atan2(y1 - y0, x1 - x0);
      drawArrowHead(ctx, x1, y1, ang, o.arrowSize || 5.2, color);
    }
    if (o.packetT != null && o.packetT >= 0 && o.packetT <= 1) {
      var px = lerp(x0, x1, o.packetT);
      var py = lerp(y0, y1, o.packetT);
      ctx.fillStyle = o.packetColor || color;
      ctx.beginPath();
      ctx.arc(px, py, o.packetR || 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawShockwave(ctx, cx, cy, maxR, prog, color) {
    if (prog <= 0 || prog >= 1) return;
    ctx.save();
    for (var k = 0; k < 2; k++) {
      var u = clamp01(prog * 1.25 - k * 0.22);
      if (u <= 0 || u >= 1) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, 4 + maxR * easeOutCubic(u), 0, Math.PI * 2);
      ctx.strokeStyle = rgba(color, (1 - u) * 0.82);
      ctx.lineWidth = 2.4 * (1 - u) + 0.6;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSparks(ctx, cx, cy, seed, color, count, radius) {
    ctx.save();
    for (var i = 0; i < count; i++) {
      var ang = (i / count) * Math.PI * 2 + seed * 1.9;
      var dist = (0.3 + 0.7 * ((Math.sin(seed * 7 + i * 2.3) + 1) * 0.5)) * radius;
      var sx = cx + Math.cos(ang) * dist;
      var sy = cy + Math.sin(ang) * dist;
      ctx.strokeStyle = rgba(color, 0.85);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * dist * 0.45, cy + Math.sin(ang) * dist * 0.45);
      ctx.lineTo(sx, sy);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ==========================================================================
  // 第五幕：分页显存、本地 Prefix Caching 与连续批处理调度
  // ==========================================================================
  var ACT5_PHASES = [
    {
      title: "连续显存分配碎片与假性 OOM",
      label: "显存碎片",
      caption: "即使空闲总量足够，请求也可能找不到一段足够大的连续空间。",
      subtitle: "按 max_model_len 连续预留产生内部预留浪费与外部地址空隙：空闲总量达 14 槽但无连续 7 槽区间，新请求分配失败触发假性 OOM",
    },
    {
      title: "PagedAttention 块表与本地 Prefix Caching 零拷贝共享",
      label: "分页共享",
      caption: "块表把逻辑位置映射到物理块，相同前缀可以复用已经算好的块。",
      subtitle: "昇腾默认 block_size = 128 tokens；Req B 经链式 block_hash 命中 Req A 已写满前缀物理块，ref_count 1→2 零拷贝共享 HBM，仅后缀新分配",
    },
    {
      title: "Continuous Batching 迭代级调度与混部干扰",
      label: "连续批处理",
      caption: "每步都能补入新请求。长提示词的计算也可能让解码变慢。",
      subtitle: "Scheduler.schedule() 每步回收 EOS 块并接纳新请求；单池混部下长提示词 Chunked Prefill 混入仍会拉长同批 Decode 单步耗时、产生 ITL 毛刺",
    },
  ];

  function renderAct5(ctx, stageBox, phaseIdx, p, t, theme, palIn, opts) {
    var pal = beginStage(ctx, stageBox, theme, palIn);
    var phase = Math.max(0, Math.min(2, phaseIdx || 0));
    var prog = clamp01(p || 0);
    var time = t || 0;
    var expAlt = resolveExpAlt(opts, stageBox, palIn);
    if (phase === 0) drawAct5Phase0(ctx, pal, prog, time);
    else if (phase === 1) drawAct5Phase1(ctx, pal, prog, time);
    else drawAct5Phase2(ctx, pal, prog, time, expAlt);
    ctx.restore();
  }

  function drawAct5Phase0(ctx, pal, p, t) {
    var dark = pal.isDark;
    drawGlassPanel(ctx, 16, 12, 828, 102, pal, { r: 9 });
    drawText(ctx, "连续地址显存池（20 槽位 · 按 max_model_len 连续预留）", 30, 26, { size: 11, weight: 800, color: pal.ink });
    drawPill(ctx, "空闲总量 = 5 + 5 + 4 = 14 槽 · 最大连续区间 = 5", 832, 26, {
      align: "right",
      size: 9.5,
      h: 18,
      px: 9,
      fill: rgba(pal.token, dark ? 0.2 : 0.12),
      stroke: pal.token,
      color: pal.token,
    });

    // 20 槽：0..2 Req A 实占(3), 3..7 Req A 内部预留浪费(5), 8..10 Req B 实占(3), 11..15 Req B 内部预留浪费(5), 16..19 外部空闲(4)
    var startX = 28;
    var slotY = 40;
    var slotW = 38;
    var gap = 2;
    var step = slotW + gap;
    var slotH = 40;
    var pulse = 0.5 + 0.5 * Math.sin(t * 5.5);

    for (var i = 0; i < 20; i++) {
      var sx = startX + i * step;
      if (i <= 2) {
        drawBox(ctx, sx, slotY, slotW, slotH, {
          fill: rgba(pal.token, dark ? 0.42 : 0.25),
          stroke: pal.token,
          lw: 1.3,
          r: 4,
        });
        drawText(ctx, "A" + i, sx + slotW / 2, slotY + 16, { mono: true, size: 10.5, weight: 800, color: pal.token, align: "center" });
      } else if (i <= 7) {
        drawHatchRect(
          ctx, sx, slotY, slotW, slotH,
          rgba(pal.accent, dark ? 0.15 + 0.05 * pulse : 0.08 + 0.04 * pulse),
          rgba(pal.accent, dark ? 0.45 : 0.34),
          rgba(pal.accent, 0.72),
          4, 6
        );
      } else if (i <= 10) {
        drawBox(ctx, sx, slotY, slotW, slotH, {
          fill: rgba(pal.kv, dark ? 0.42 : 0.25),
          stroke: pal.kv,
          lw: 1.3,
          r: 4,
        });
        drawText(ctx, "B" + (i - 8), sx + slotW / 2, slotY + 16, { mono: true, size: 10.5, weight: 800, color: pal.kv, align: "center" });
      } else if (i <= 15) {
        drawHatchRect(
          ctx, sx, slotY, slotW, slotH,
          rgba(pal.accent, dark ? 0.15 + 0.05 * pulse : 0.08 + 0.04 * pulse),
          rgba(pal.accent, dark ? 0.45 : 0.34),
          rgba(pal.accent, 0.72),
          4, 6
        );
      } else {
        drawBox(ctx, sx, slotY, slotW, slotH, {
          fill: rgba(pal.surface, dark ? 0.35 : 0.55),
          stroke: rgba(pal.muted, 0.65),
          dash: [3, 2],
          lw: 1.1,
          r: 4,
        });
      }
      drawText(ctx, String(i), sx + slotW / 2, slotY + 32, {
        mono: true,
        size: 8,
        color: rgba(pal.muted, 0.85),
        align: "center",
      });
    }

    drawPill(ctx, "内部预留浪费 (5)", startX + 5.5 * step - 1, slotY + 15, {
      size: 9.5,
      h: 17,
      px: 7,
      r: 3,
      fill: rgba(pal.surface, dark ? 0.92 : 0.96),
      stroke: pal.accent,
      color: pal.accent,
    });
    drawPill(ctx, "内部预留浪费 (5)", startX + 13.5 * step - 1, slotY + 15, {
      size: 9.5,
      h: 17,
      px: 7,
      r: 3,
      fill: rgba(pal.surface, dark ? 0.92 : 0.96),
      stroke: pal.accent,
      color: pal.accent,
    });
    drawText(ctx, "外部空隙 (4)", startX + 18 * step - 1, slotY + 15, {
      size: 9.5,
      weight: 700,
      color: pal.muted,
      align: "center",
    });

    // 连续地址硬边界
    var walls = [startX + 8 * step - 1, startX + 16 * step - 1, startX + 20 * step - 1];
    ctx.save();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2.4;
    for (var wi = 0; wi < walls.length; wi++) {
      ctx.beginPath();
      ctx.moveTo(walls[wi], slotY - 3);
      ctx.lineTo(walls[wi], slotY + slotH + 3);
      ctx.stroke();
    }
    ctx.restore();

    var drawSpan = function (a, b, label, col) {
      var x0 = startX + a * step + 2;
      var x1 = startX + b * step + slotW - 2;
      ctx.save();
      ctx.strokeStyle = rgba(col, 0.72);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x0, 86); ctx.lineTo(x0, 91); ctx.lineTo(x1, 91); ctx.lineTo(x1, 86);
      ctx.stroke();
      ctx.restore();
      drawText(ctx, label, (x0 + x1) / 2, 102, { size: 9.5, weight: 700, color: col, align: "center" });
    };
    drawSpan(0, 7, "Req A：已用 3 / 按 max_model_len 预留 8", pal.token);
    drawSpan(8, 15, "Req B：已用 3 / 按 max_model_len 预留 8", pal.kv);
    drawSpan(16, 19, "外部剩余连续区：4 槽", pal.muted);

    // 下半区：新请求 Req C 申请连续 7 槽张量区间
    var barW = 7 * step - gap;
    var barH = 36;
    var leftTryX = startX + 2.5 * step;
    var rightTryX = startX + 13.5 * step;
    var baseY = 172;
    var hitY = 92;

    var bx = leftTryX;
    var by = baseY;
    var shakeX = 0;
    var impact1 = 0;
    var impact2 = 0;
    var showOom = 0;

    if (p < 0.14) {
      bx = lerp(34, leftTryX, easeOutCubic(seg(p, 0.0, 0.14)));
    } else if (p < 0.28) {
      var u1 = seg(p, 0.14, 0.28);
      by = lerp(baseY, hitY, u1 * u1);
    } else if (p < 0.44) {
      var u2 = seg(p, 0.28, 0.44);
      impact1 = u2;
      by = lerp(hitY, baseY, easeOutBack(u2));
      shakeX = Math.sin(u2 * Math.PI * 6) * (1 - u2) * 6;
    } else if (p < 0.58) {
      bx = lerp(leftTryX, rightTryX, easeInOutCubic(seg(p, 0.44, 0.58)));
    } else if (p < 0.72) {
      var u4 = seg(p, 0.58, 0.72);
      bx = rightTryX;
      by = lerp(baseY, hitY, u4 * u4);
    } else {
      var u5 = seg(p, 0.72, 1.0);
      impact2 = clamp01(u5 * 1.45);
      showOom = easeOutBack(seg(p, 0.72, 0.86));
      bx = rightTryX;
      by = lerp(hitY, baseY + 5, easeOutBack(clamp01(u5 * 1.5)));
      shakeX = Math.sin(u5 * Math.PI * 8) * Math.max(0, 1 - u5 * 1.6) * 8;
    }

    // 连续地址试探对齐线
    ctx.save();
    ctx.strokeStyle = rgba(pal.comm, 0.45);
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(bx + shakeX + 4, by);
    ctx.lineTo(bx + shakeX + 4, slotY + slotH + 2);
    ctx.moveTo(bx + shakeX + barW - 4, by);
    ctx.lineTo(bx + shakeX + barW - 4, slotY + slotH + 2);
    ctx.stroke();
    ctx.restore();

    var drawBarX = bx + shakeX;
    var isHitGlow = (impact1 > 0 && impact1 < 0.75) || (impact2 > 0 && impact2 < 0.85);
    drawBox(ctx, drawBarX - 3, by - 3, barW + 6, barH + 6, {
      fill: rgba(isHitGlow ? pal.accent : pal.comm, dark ? 0.22 : 0.13),
      stroke: isHitGlow ? pal.accent : pal.comm,
      lw: isHitGlow ? 2 : 1.5,
      r: 7,
    });
    for (var k = 0; k < 7; k++) {
      var kx = drawBarX + k * step;
      drawBox(ctx, kx, by, slotW, barH, {
        fill: rgba(pal.comm, dark ? 0.48 : 0.28),
        stroke: pal.comm,
        lw: 1.05,
        r: 4,
      });
      drawText(ctx, "C" + k, kx + slotW / 2, by + barH / 2 + 0.5, {
        mono: true,
        size: 10,
        weight: 800,
        color: pal.ink,
        align: "center",
      });
    }
    drawPill(ctx, "新请求 Req C · 申请连续 7 槽 KV 区间", drawBarX + barW / 2, by + barH + 14, {
      size: 9.5,
      h: 17,
      px: 9,
      fill: rgba(pal.comm, dark ? 0.22 : 0.13),
      stroke: pal.comm,
      color: pal.comm,
    });

    if (impact1 > 0 && impact1 < 1) {
      drawShockwave(ctx, startX + 8 * step - 1, hitY - 4, 42, impact1, pal.accent);
      drawSparks(ctx, startX + 8 * step - 1, hitY - 4, t, pal.accent, 7, 20);
      drawPill(ctx, "× 区间仅 5 槽 · 地址边界冲突", startX + 5.5 * step, 134, {
        size: 9.5,
        h: 19,
        px: 8,
        fill: rgba(pal.accent, dark ? 0.26 : 0.14),
        stroke: pal.accent,
        color: pal.accent,
      });
    }

    if (impact2 > 0) {
      var hitPtX = startX + 16 * step - 1;
      drawShockwave(ctx, hitPtX, hitY - 4, 54, impact2, pal.accent);
      drawShockwave(ctx, startX + 20 * step - 1, hitY - 4, 40, impact2, pal.accent);
      if (impact2 < 0.85) {
        drawSparks(ctx, hitPtX, hitY - 4, t * 1.4, pal.accent, 9, 24);
      }
    }

    if (showOom > 0.02) {
      ctx.save();
      ctx.translate(274, 168);
      ctx.scale(showOom, showOom);
      drawBox(ctx, -186, -24, 372, 48, {
        fill: rgba(pal.accent, dark ? 0.92 : 0.94),
        stroke: "#ffffff",
        lw: 1.5,
        r: 8,
      });
      drawText(ctx, "ALLOC_FAIL · 无连续 7 槽 → 假性 OOM", 0, -6, {
        mono: true,
        size: 11.5,
        weight: 800,
        color: "#ffffff",
        align: "center",
      });
      drawText(ctx, "空闲总槽位 14 ≥ 7，但内部预留与外部碎片割裂地址空间", 0, 11, {
        size: 9.5,
        weight: 600,
        color: "rgba(255,255,255,0.92)",
        align: "center",
      });
      ctx.restore();
    }
  }

  function drawAct5Phase1(ctx, pal, p, t) {
    var dark = pal.isDark;
    var reqBIn = easeOutCubic(seg(p, 0.04, 0.24));
    var hashHitP = easeOutCubic(seg(p, 0.22, 0.56));
    var allocNewP = easeInOutCubic(seg(p, 0.52, 0.86));
    var pktLoop = (t * 0.68) % 1;

    // 1. 左侧：逻辑块与链式 block_hash 校验 (x: 14..304, y: 12..224)
    drawGlassPanel(ctx, 14, 12, 290, 212, pal, { r: 9 });
    drawText(ctx, "逻辑块与链式 block_hash", 26, 27, { size: 11, weight: 800, color: pal.ink });
    drawPill(ctx, "block_size = 128t", 294, 27, {
      align: "right",
      mono: true,
      size: 9,
      h: 16,
      px: 6,
      fill: rgba(pal.weight, dark ? 0.2 : 0.12),
      stroke: pal.weight,
      color: pal.weight,
    });

    // Request A (已在运行，拥有已写满前缀 H0, H1 + 独享后缀)
    drawBox(ctx, 24, 42, 270, 74, {
      fill: rgba(pal.token, dark ? 0.1 : 0.06),
      stroke: rgba(pal.token, 0.55),
      lw: 1.2,
      r: 6,
    });
    drawText(ctx, "Req A · 系统提示词(256t) + 问题 A(96t)", 32, 54, { size: 9.5, weight: 700, color: pal.token });

    var blkW = 78;
    var blkGap = 10;
    var reqABlks = [
      { id: "L#0", hash: "H0(满)", sub: "Sys 0..127", col: pal.token, full: true },
      { id: "L#1", hash: "H1←H0", sub: "Sys 128..255", col: pal.token, full: true },
      { id: "L#2", hash: "未满96t", sub: "Q_A 后缀", col: pal.kv, full: false },
    ];
    for (var a = 0; a < 3; a++) {
      var ax = 32 + a * (blkW + blkGap);
      var ab = reqABlks[a];
      drawBox(ctx, ax, 64, blkW, 44, {
        fill: rgba(ab.col, dark ? 0.28 : 0.15),
        stroke: ab.col,
        dash: ab.full ? null : [3, 2],
        lw: 1.2,
        r: 4,
      });
      drawText(ctx, ab.id + " · " + ab.hash, ax + blkW / 2, 77, { mono: true, size: 8.5, weight: 800, color: pal.ink, align: "center" });
      drawText(ctx, ab.sub, ax + blkW / 2, 95, { size: 8.5, weight: 600, color: ab.col, align: "center" });
    }
    // 链式哈希指针 H0 -> H1
    drawLineArrow(ctx, 110, 77, 120, 77, pal.weight, { lw: 1.4, arrowSize: 4.5 });

    // Request B (相同前缀触发本地 HBM APC 命中!)
    ctx.save();
    ctx.globalAlpha = 0.25 + 0.75 * reqBIn;
    var bOffY = lerp(14, 0, reqBIn);
    drawBox(ctx, 24, 126 + bOffY, 270, 88, {
      fill: rgba(pal.comm, dark ? 0.1 : 0.06),
      stroke: hashHitP > 0.3 ? pal.token : pal.comm,
      lw: 1.3,
      r: 6,
    });
    drawText(ctx, "Req B · 同前缀(256t) + 新问题 B(64t)", 32, 139 + bOffY, { size: 9.5, weight: 700, color: pal.comm });

    var reqBBlks = [
      { id: "L#0", hash: "H0 命中", sub: "APC HIT ✓", col: pal.token, hit: true },
      { id: "L#1", hash: "H1 命中", sub: "APC HIT ✓", col: pal.token, hit: true },
      { id: "L#2", hash: "新后缀", sub: "MISS → 新块", col: pal.comm, hit: false },
    ];
    for (var b = 0; b < 3; b++) {
      var bx = 32 + b * (blkW + blkGap);
      var bb = reqBBlks[b];
      var litHit = bb.hit && hashHitP > 0.35 + b * 0.12;
      var colB = bb.hit ? (litHit ? pal.token : pal.muted) : pal.comm;
      drawBox(ctx, bx, 150 + bOffY, blkW, 44, {
        fill: rgba(colB, dark ? (litHit ? 0.38 : 0.2) : (litHit ? 0.22 : 0.11)),
        stroke: colB,
        lw: litHit ? 1.6 : 1.1,
        r: 4,
      });
      drawText(ctx, bb.id + " · " + (litHit || !bb.hit ? bb.hash : "比对中"), bx + blkW / 2, 163 + bOffY, {
        mono: true,
        size: 8.5,
        weight: 800,
        color: pal.ink,
        align: "center",
      });
      drawText(ctx, litHit || !bb.hit ? bb.sub : "查 Hash 表", bx + blkW / 2, 181 + bOffY, {
        size: 8.5,
        weight: 700,
        color: colB,
        align: "center",
      });
    }
    drawLineArrow(ctx, 110, 163 + bOffY, 120, 163 + bOffY, pal.weight, { lw: 1.4, arrowSize: 4.5 });
    if (hashHitP > 0.5) {
      drawText(ctx, "仅满 128t 物理块入 Prefix Cache 索引，零拷贝复用", 159, 204 + bOffY, {
        size: 8.5,
        weight: 700,
        color: pal.token,
        align: "center",
      });
    }
    ctx.restore();

    // 2. 中央：Block Table 映射表 (x: 326..528, y: 12..224)
    drawGlassPanel(ctx, 326, 12, 202, 212, pal, {
      r: 9,
      fill: rgba(pal.weight, dark ? 0.1 : 0.06),
      stroke: pal.weight,
      lw: 1.5,
    });
    drawText(ctx, "Block Table 逻辑→物理映射", 427, 27, { size: 10.5, weight: 800, color: pal.weight, align: "center" });

    // Req A 表项
    drawBox(ctx, 336, 40, 182, 74, {
      fill: rgba(pal.surface, dark ? 0.65 : 0.8),
      stroke: rgba(pal.token, 0.55),
      lw: 1.1,
      r: 6,
    });
    drawText(ctx, "Req A Block Table", 344, 52, { mono: true, size: 9, weight: 800, color: pal.token });
    var rowsA = [
      { l: "L#0 (H0)", p: "P#4", tag: "共享" },
      { l: "L#1 (H1)", p: "P#1", tag: "共享" },
      { l: "L#2", p: "P#3", tag: "独享" },
    ];
    for (var ra = 0; ra < 3; ra++) {
      var ray = 66 + ra * 17;
      drawText(ctx, rowsA[ra].l + "  →  " + rowsA[ra].p, 346, ray, { mono: true, size: 9.5, weight: 700, color: pal.ink });
      drawText(ctx, rowsA[ra].tag, 510, ray, { size: 8.5, weight: 700, color: ra < 2 ? pal.token : pal.kv, align: "right" });
    }

    // Req B 表项
    drawBox(ctx, 336, 122, 182, 74, {
      fill: rgba(pal.surface, dark ? 0.65 : 0.8),
      stroke: hashHitP > 0.35 ? pal.token : pal.comm,
      lw: 1.25,
      r: 6,
    });
    drawText(ctx, "Req B Block Table", 344, 134, { mono: true, size: 9, weight: 800, color: pal.comm });
    var rowsB = [
      { l: "L#0 (H0)", p: hashHitP > 0.35 ? "P#4" : "...", tag: hashHitP > 0.35 ? "零拷贝" : "查表", col: pal.token },
      { l: "L#1 (H1)", p: hashHitP > 0.48 ? "P#1" : "...", tag: hashHitP > 0.48 ? "零拷贝" : "查表", col: pal.token },
      { l: "L#2", p: allocNewP > 0.55 ? "P#5" : "分配中", tag: allocNewP > 0.55 ? "新分配" : "待分配", col: pal.comm },
    ];
    for (var rb = 0; rb < 3; rb++) {
      var rby = 148 + rb * 17;
      drawText(ctx, rowsB[rb].l + "  →  " + rowsB[rb].p, 346, rby, { mono: true, size: 9.5, weight: 700, color: pal.ink });
      drawText(ctx, rowsB[rb].tag, 510, rby, { size: 8.5, weight: 800, color: rowsB[rb].col, align: "right" });
    }

    drawPill(ctx, "外部碎片 = 0 · 本地 APC 零拷贝", 427, 210, {
      size: 9,
      h: 17,
      px: 8,
      fill: rgba(pal.token, dark ? 0.24 : 0.14),
      stroke: pal.token,
      color: pal.token,
    });

    // 3. 右侧：昇腾本地 HBM 物理块池 (x: 556..846, y: 12..224)
    drawGlassPanel(ctx, 556, 12, 290, 212, pal, { r: 9 });
    drawText(ctx, "本地 HBM 物理块池 (128t / 块)", 568, 27, { size: 11, weight: 800, color: pal.ink });

    var sharedHit0 = hashHitP > 0.42;
    var sharedHit1 = hashHitP > 0.55;
    var p5Allocated = allocNewP > 0.72;

    var phys = [
      { id: "P#0", desc: "其他请求 KV", col: pal.muted, ref: 1, shared: false, active: true },
      { id: "P#1", desc: "Sys[128..255] · H1", col: pal.token, ref: sharedHit1 ? 2 : 1, shared: sharedHit1, active: true },
      { id: "P#2", desc: "空闲物理块", col: pal.muted, ref: 0, shared: false, active: false },
      { id: "P#3", desc: "Req A · Q_A (96t)", col: pal.kv, ref: 1, shared: false, active: true },
      { id: "P#4", desc: "Sys[0..127] · H0", col: pal.token, ref: sharedHit0 ? 2 : 1, shared: sharedHit0, active: true },
      { id: "P#5", desc: p5Allocated ? "Req B · Q_B (64t)" : "空闲物理块", col: p5Allocated ? pal.comm : pal.muted, ref: p5Allocated ? 1 : 0, shared: false, active: p5Allocated },
    ];
    var pCenters = [];
    for (var pi = 0; pi < 6; pi++) {
      var pg = phys[pi];
      var py = 41 + pi * 29.5;
      pCenters.push(py + 12.5);
      drawBox(ctx, 566, py, 270, 25, {
        fill: pg.shared
          ? rgba(pal.token, dark ? 0.28 : 0.16)
          : pg.active
            ? rgba(pg.col, dark ? 0.16 : 0.09)
            : rgba(pal.surface, dark ? 0.32 : 0.55),
        stroke: pg.shared ? pal.token : pg.active ? pg.col : rgba(pal.muted, 0.5),
        dash: pg.active ? null : [3, 2],
        lw: pg.shared || (pi === 5 && p5Allocated) ? 1.7 : 1.05,
        r: 5,
      });
      drawText(ctx, pg.id, 582, py + 12.8, { mono: true, size: 10, weight: 800, color: pg.active ? pg.col : pal.muted, align: "center" });
      drawText(ctx, pg.desc, 604, py + 12.8, { size: 9.5, weight: 700, color: pg.active ? pal.ink : pal.muted });

      var refTxt = pg.shared ? "ref: 1→2" : "ref=" + pg.ref;
      drawPill(ctx, refTxt, 830, py + 12.5, {
        align: "right",
        mono: true,
        size: 8.5,
        h: 16,
        px: 6,
        r: 4,
        fill: pg.shared ? pal.weight : rgba(pg.active ? pg.col : pal.muted, dark ? 0.22 : 0.12),
        stroke: pg.shared ? pal.weight : rgba(pg.active ? pg.col : pal.muted, 0.6),
        color: pg.shared ? "#111315" : (pg.active ? pg.col : pal.muted),
      });
    }

    // 映射导轨：左侧逻辑块 → Block Table → 右侧 HBM 物理块
    drawBezierGuide(ctx, [304, 80], [314, 80], [316, 76], [334, 76], pal.token, { lw: 1.5, arrowSize: 4.5, packetT: pktLoop });
    drawBezierGuide(ctx, [304, 166], [314, 166], [316, 158], [334, 158], pal.comm, { lw: 1.5, arrowSize: 4.5, packetT: (pktLoop + 0.45) % 1 });

    // Block Table → 共享物理块 P#4 & P#1
    if (hashHitP > 0.2) {
      drawBezierGuide(ctx, [518, 148], [540, 148], [536, pCenters[4]], [564, pCenters[4]], pal.token, {
        lw: 1.9,
        packetT: hashHitP < 0.98 ? hashHitP : pktLoop,
        packetColor: pal.weight,
      });
      drawBezierGuide(ctx, [518, 165], [544, 165], [532, pCenters[1]], [564, pCenters[1]], pal.token, {
        lw: 1.9,
        packetT: hashHitP < 0.98 ? hashHitP : (pktLoop + 0.5) % 1,
        packetColor: pal.weight,
      });
    }
    // Block Table → 新分配后缀物理块 P#5
    if (allocNewP > 0.08) {
      drawBezierGuide(ctx, [518, 182], [542, 182], [542, pCenters[5]], [564, pCenters[5]], pal.comm, {
        lw: 1.8,
        packetT: allocNewP < 0.98 ? allocNewP : (pktLoop + 0.25) % 1,
        packetColor: pal.comm,
      });
    }
  }

  function drawAct5Phase2(ctx, pal, p, t, expAlt) {
    var dark = pal.isDark;
    var eosP = seg(p, 0.04, 0.22);
    var releaseP = easeInOutCubic(seg(p, 0.18, 0.44));
    var admitP = easeOutCubic(seg(p, 0.36, 0.64));
    var spikePhase = expAlt || p > 0.52;
    var pulse = 0.5 + 0.5 * Math.sin(t * 7);

    // 上半区：Scheduler.schedule() 迭代级调度 (y: 12..126)
    // 1) Waiting Queue (x: 14..186)
    drawGlassPanel(ctx, 14, 12, 172, 114, pal, {
      r: 8,
      stroke: spikePhase ? pal.accent : pal.line,
      lw: spikePhase ? 1.5 : 1.1,
    });
    drawText(ctx, "Waiting Queue", 24, 26, { mono: true, size: 10, weight: 800, color: pal.ink });

    // 待接纳请求：长提示词 Req L (8K Prefill) 或 Req D
    var longY = lerp(40, 40, admitP);
    drawBox(ctx, 24, longY, 152, 36, {
      fill: rgba(spikePhase ? pal.accent : pal.weight, dark ? 0.22 : 0.12),
      stroke: spikePhase ? pal.accent : pal.weight,
      lw: 1.35,
      r: 5,
    });
    drawText(ctx, spikePhase ? "Req L · 8K 长提示词" : "Req D · 新请求", 100, longY + 12, {
      size: 9.5,
      weight: 800,
      color: spikePhase ? pal.accent : pal.weight,
      align: "center",
    });
    drawText(ctx, spikePhase ? "Chunked Prefill 512t/步" : "等待接纳 (Iteration)", 100, longY + 26, {
      mono: true,
      size: 8.5,
      color: pal.ink,
      align: "center",
    });

    drawBox(ctx, 24, 84, 152, 32, {
      fill: rgba(pal.surface, dark ? 0.45 : 0.7),
      stroke: pal.lineStrong,
      r: 5,
    });
    drawText(ctx, "Req E · 排队待命", 100, 100, { size: 9.5, weight: 600, color: pal.muted, align: "center" });

    // 2) 中区：Scheduler.schedule() Running Batch (4 Slots) (x: 200..666)
    drawGlassPanel(ctx, 200, 12, 466, 114, pal, {
      r: 8,
      stroke: spikePhase ? pal.accent : pal.token,
      lw: 1.4,
    });
    drawText(ctx, "Scheduler.schedule() · Running Batch (单池混部)", 212, 26, { mono: true, size: 10, weight: 800, color: pal.ink });
    drawPill(ctx, spikePhase ? "Chunked Prefill 混入中!" : "Iteration-Level 迭代级调度", 656, 26, {
      align: "right",
      size: 9,
      h: 16,
      px: 7,
      fill: rgba(spikePhase ? pal.accent : pal.token, dark ? 0.24 : 0.13),
      stroke: spikePhase ? pal.accent : pal.token,
      color: spikePhase ? pal.accent : pal.token,
    });

    var slotW = 104;
    var slotGap = 9;
    var sStartX = 212;
    var sY = 40;
    var sH = 76;

    var slots = [
      { name: "Req A", role: "Decode", blocks: "P#0·P#3", col: pal.token },
      { name: "Req B", role: "EOS", blocks: "P#2·P#5", col: pal.accent },
      { name: "Req C", role: "Decode", blocks: "P#1·P#4", col: pal.kv },
      { name: "Req F", role: "Decode", blocks: "P#6·P#7", col: pal.comm },
    ];

    for (var s = 0; s < 4; s++) {
      var sx = sStartX + s * (slotW + slotGap);
      var sl = slots[s];
      var isSlot1 = s === 1;

      if (!isSlot1) {
        drawBox(ctx, sx, sY, slotW, sH, {
          fill: rgba(sl.col, dark ? 0.18 : 0.1),
          stroke: spikePhase ? rgba(pal.accent, 0.75) : sl.col,
          lw: 1.3,
          r: 6,
        });
        drawText(ctx, sl.name, sx + slotW / 2, sY + 14, { mono: true, size: 10.5, weight: 800, color: sl.col, align: "center" });
        drawText(ctx, sl.blocks, sx + slotW / 2, sY + 28, { mono: true, size: 8.5, color: pal.muted, align: "center" });

        // Decode token 生成进度条（混入 Chunked Prefill 时速度明显变慢并标红）
        var tokSpeed = spikePhase ? 0.35 : 1.35;
        var progBar = (t * tokSpeed + s * 0.27) % 1;
        drawBox(ctx, sx + 10, sY + 42, slotW - 20, 10, { fill: rgba(pal.sunken, 0.7), stroke: pal.line, r: 3 });
        drawBox(ctx, sx + 10, sY + 42, Math.max(6, (slotW - 20) * progBar), 10, {
          fill: spikePhase ? pal.accent : sl.col,
          r: 3,
        });
        drawText(ctx, spikePhase ? "ITL 被拉长!" : "Decode 正常", sx + slotW / 2, sY + 64, {
          size: 8.5,
          weight: 700,
          color: spikePhase ? pal.accent : sl.col,
          align: "center",
        });
      } else {
        // Slot 1: EOS 回收 -> 接纳新请求 / Chunked Prefill 混入
        var replaced = admitP > 0.55;
        var s1Col = replaced ? (spikePhase ? pal.accent : pal.weight) : pal.accent;
        drawBox(ctx, sx, sY, slotW, sH, {
          fill: rgba(s1Col, dark ? 0.24 : 0.13),
          stroke: s1Col,
          lw: 1.5,
          r: 6,
        });
        if (!replaced) {
          drawText(ctx, "Req B", sx + slotW / 2, sY + 14, { mono: true, size: 10.5, weight: 800, color: pal.accent, align: "center" });
          drawPill(ctx, eosP > 0.2 ? "EOS 回收" : "末 Token", sx + slotW / 2, sY + 38, {
            mono: true,
            size: 8.5,
            h: 17,
            px: 6,
            fill: pal.accent,
            color: "#fff",
          });
          drawText(ctx, "释放 P#2·P#5", sx + slotW / 2, sY + 63, { mono: true, size: 8.5, color: pal.kv, align: "center" });
        } else {
          drawText(ctx, spikePhase ? "Req L (Prefill)" : "Req D", sx + slotW / 2, sY + 14, {
            mono: true,
            size: 9.5,
            weight: 800,
            color: s1Col,
            align: "center",
          });
          drawPill(ctx, spikePhase ? "Chunk 512t" : "即刻接纳 ✓", sx + slotW / 2, sY + 38, {
            mono: true,
            size: 8.5,
            h: 17,
            px: 6,
            fill: rgba(s1Col, dark ? 0.35 : 0.2),
            stroke: s1Col,
            color: s1Col,
          });
          drawText(ctx, spikePhase ? "抢占 Cube 算力" : "复用 P#2·P#5", sx + slotW / 2, sY + 63, {
            size: 8.5,
            weight: 700,
            color: s1Col,
            align: "center",
          });
        }
      }
    }

    // 3) 右区：HBM Free Block Pool (x: 680..846)
    drawGlassPanel(ctx, 680, 12, 166, 114, pal, { r: 8, stroke: rgba(pal.kv, 0.65) });
    drawText(ctx, "Free Block Pool", 763, 26, { mono: true, size: 10, weight: 800, color: pal.kv, align: "center" });
    var recycledInPool = releaseP > 0.6 && admitP < 0.55;
    drawBox(ctx, 696, 40, 134, 24, {
      fill: recycledInPool ? rgba(pal.kv, dark ? 0.3 : 0.16) : rgba(pal.surface, 0.35),
      stroke: recycledInPool ? pal.kv : rgba(pal.muted, 0.45),
      dash: recycledInPool ? null : [3, 2],
      r: 4,
    });
    drawText(ctx, recycledInPool ? "已回收: P#2, P#5" : "即释即借 · 复用完毕", 763, 52, {
      mono: recycledInPool,
      size: 9,
      weight: 700,
      color: recycledInPool ? pal.kv : pal.muted,
      align: "center",
    });
    drawBox(ctx, 696, 72, 134, 42, {
      fill: rgba(pal.token, dark ? 0.14 : 0.08),
      stroke: rgba(pal.token, 0.5),
      r: 5,
    });
    drawText(ctx, "迭代级回收", 763, 86, { size: 9.5, weight: 800, color: pal.token, align: "center" });
    drawText(ctx, "无需等待全批结束", 763, 102, { size: 8.5, color: pal.muted, align: "center" });

    // 释放/借块飞线
    if (releaseP > 0.05 && releaseP < 0.95) {
      var rp = cubicPoint([376, 62], [510, 16], [620, 16], [710, 52], releaseP);
      drawPill(ctx, "P#2·5", rp[0], rp[1], { mono: true, size: 8.5, h: 15, px: 5, fill: pal.kv, color: "#fff" });
    }

    // 下半区：单池混部 ITL 实时波形示波器 (x: 14..846, y: 134..226)
    drawGlassPanel(ctx, 14, 134, 832, 92, pal, {
      r: 8,
      stroke: expAlt ? pal.accent : pal.lineStrong,
      lw: expAlt ? 1.7 : 1.1,
    });
    drawText(ctx, "同批在线 Decode 请求单步耗时波形 (ITL · ms)", 26, 148, { size: 10, weight: 800, color: pal.ink });
    if (expAlt) {
      drawPill(ctx, "对比高亮：Chunked Prefill 混部尖刺 (引出第 7 幕 PD 分离)", 836, 148, {
        align: "right",
        size: 9,
        h: 16,
        px: 8,
        fill: pal.accent,
        color: "#fff",
      });
    } else {
      drawPill(ctx, "长提示词切块混入 → 拖慢同批 Decode ITL", 836, 148, {
        align: "right",
        size: 9,
        h: 16,
        px: 8,
        fill: rgba(pal.accent, dark ? 0.2 : 0.12),
        stroke: pal.accent,
        color: pal.accent,
      });
    }

    // 坐标轴与 SLA 线
    var gx = 54, gy = 160, gw = 772, gh = 54;
    var slaY = gy + gh * 0.62;
    ctx.save();
    ctx.strokeStyle = rgba(pal.lineStrong, 0.65);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(gx, gy); ctx.lineTo(gx, gy + gh); ctx.lineTo(gx + gw, gy + gh);
    ctx.stroke();

    ctx.strokeStyle = rgba(pal.token, 0.55);
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(gx, slaY); ctx.lineTo(gx + gw, slaY);
    ctx.stroke();
    ctx.restore();

    drawText(ctx, "80ms", gx - 6, gy + 5, { mono: true, size: 8, color: pal.accent, align: "right" });
    drawText(ctx, "25ms", gx - 6, slaY, { mono: true, size: 8, color: pal.token, align: "right" });
    drawText(ctx, "0", gx - 6, gy + gh, { mono: true, size: 8, color: pal.muted, align: "right" });

    // 生成连续滚动波形（正常 Decode ~16ms，长提示词 Chunked Prefill 混入处产生 68~82ms 毛刺）
    var scrollSteps = t * 18;
    ctx.save();
    ctx.beginPath();
    ctx.rect(gx + 1, gy - 2, gw - 2, gh + 4);
    ctx.clip();

    // 高亮尖刺区域底纹
    var numPts = 96;
    var dx = gw / (numPts - 1);
    var spikeCenters = [26, 56, 82];

    for (var sc = 0; sc < spikeCenters.length; sc++) {
      var sPos = ((spikeCenters[sc] - (scrollSteps % numPts)) + numPts) % numPts;
      var sx0 = gx + sPos * dx;
      var activeSpike = expAlt || sPos > 34;
      if (activeSpike) {
        drawBox(ctx, sx0 - 16, gy, 32, gh, {
          fill: rgba(pal.accent, expAlt ? (0.18 + 0.08 * pulse) : 0.11),
          r: 2,
        });
      }
    }

    ctx.beginPath();
    for (var ni = 0; ni < numPts; ni++) {
      var px = gx + ni * dx;
      var worldX = ni + scrollSteps;
      var valMs = 16 + Math.sin(worldX * 0.7) * 2.1;
      for (var k2 = 0; k2 < spikeCenters.length; k2++) {
        var modDist = Math.abs((((worldX - spikeCenters[k2]) % numPts) + numPts + numPts * 0.5) % numPts - numPts * 0.5);
        if (modDist < 3.4) {
          var peakFactor = Math.cos((modDist / 3.4) * Math.PI * 0.5);
          valMs += peakFactor * peakFactor * (expAlt ? 64 : (spikePhase ? 56 : 22));
        }
      }
      var py = gy + gh - (valMs / 86) * gh;
      if (ni === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = spikePhase ? pal.accent : pal.token;
    ctx.lineWidth = expAlt ? 2.4 : 1.9;
    ctx.stroke();
    ctx.restore();
  }

  // ==========================================================================
  // 第六幕：低比特量化、Roofline 算存比与昇腾 AI Core 双缓冲流水
  // ==========================================================================
  var ACT6_PHASES = [
    {
      title: "低比特量化 (W8A8 / W4A8) 与 Roofline 算存比迁移",
      label: "权重量化",
      caption: "用更少的位数表示权重，减少从显存搬到芯片的数据量。",
      subtitle: "权重由 BF16 量化为 W8A8 / W4A8 (INT4 + Scale)，HBM 访存字节数缩减至 1/2~1/4；Roofline 图中 Decode 点沿带宽斜坡向右推高有效吞吐",
    },
    {
      title: "昇腾达芬奇 AI Core 存储层级与串行停顿 (Stall)",
      label: "片上计算",
      caption: "从显存搬入数据，再送入矩阵核计算。串行执行时，计算核会等数据。",
      subtitle: "片外 HBM → MTE2 搬运单元 → L1 / L0A·L0B 片上缓存 → Cube 16×16 矩阵核 → Vector 向量核 → MTE3 写回；串行未掩盖导致严重流水线气泡",
    },
    {
      title: "Ping-Pong 双缓冲流水掩盖与阿姆达尔瓶颈",
      label: "双缓冲",
      caption: "一边计算当前批次，一边搬入下一批数据，减少等待时间。",
      subtitle: "L0A/L0B 双缓冲交替读写使 MTE2(N+1)、Cube(N)、Vector(N-1) 三轨并行；当 T_MTE2 > T_Cube 时总耗时由访存锁定，且未加速 Vector 稀释端到端提速",
    },
  ];

  function renderAct6(ctx, stageBox, phaseIdx, p, t, theme, palIn, opts) {
    var pal = beginStage(ctx, stageBox, theme, palIn);
    var phase = Math.max(0, Math.min(2, phaseIdx || 0));
    var prog = clamp01(p || 0);
    var time = t || 0;
    var expAlt = resolveExpAlt(opts, stageBox, palIn);
    if (phase === 0) drawAct6Phase0(ctx, pal, prog, time);
    else if (phase === 1) {
      if (expAlt) drawAct6Phase2(ctx, pal, prog, time, false, true);
      else drawAct6Phase1(ctx, pal, prog, time);
    } else {
      drawAct6Phase2(ctx, pal, prog, time, expAlt, false);
    }
    ctx.restore();
  }

  function drawAct6Phase0(ctx, pal, p, t) {
    var dark = pal.isDark;
    var shiftP = easeInOutCubic(seg(p, 0.12, 0.85));

    // 左半屏：BF16 vs W8A8 vs W4A8 权重 HBM 访存字节数对比 (x: 14..424, y: 12..224)
    drawGlassPanel(ctx, 14, 12, 410, 212, pal, { r: 9 });
    drawText(ctx, "权重访存字节数对比 (HBM → AI Core)", 26, 27, { size: 11, weight: 800, color: pal.ink });

    var lanes = [
      {
        name: "BF16",
        meta: "16-bit · 2.0 B/param",
        col: pal.kv,
        blkW: 84,
        pitch: 94,
        speed: 36,
        ratio: "1.0× 基准",
        hasScale: false,
      },
      {
        name: "W8A8",
        meta: "INT8 + Scale · ~1.0 B",
        col: pal.weight,
        blkW: 42,
        pitch: 50,
        speed: 72,
        ratio: "2.0× 缩减",
        hasScale: true,
      },
      {
        name: "W4A8",
        meta: "INT4 + Group Scale · 0.55 B",
        col: pal.token,
        blkW: 22,
        pitch: 28,
        speed: 124,
        ratio: "3.6× 缩减",
        hasScale: true,
      },
    ];

    for (var li = 0; li < 3; li++) {
      var ln = lanes[li];
      var ly = 42 + li * 52;
      drawText(ctx, ln.name, 26, ly + 11, { mono: true, size: 11, weight: 800, color: ln.col });
      drawText(ctx, ln.meta, 26, ly + 28, { mono: true, size: 8, color: pal.muted });

      var busX = 148, busW = 192, busH = 38;
      drawBox(ctx, busX, ly, busW, busH, {
        fill: rgba(pal.sunken, dark ? 0.6 : 0.55),
        stroke: rgba(ln.col, 0.55),
        lw: 1.15,
        r: 5,
      });

      ctx.save();
      roundRectPath(ctx, busX + 2, ly + 2, busW - 4, busH - 4, 4);
      ctx.clip();
      var off = (t * ln.speed) % ln.pitch;
      var cnt = Math.ceil(busW / ln.pitch) + 2;
      for (var bi = -1; bi < cnt; bi++) {
        var bx = busX + bi * ln.pitch + off;
        drawBox(ctx, bx, ly + (ln.hasScale ? 11 : 6), ln.blkW, ln.hasScale ? 22 : 26, {
          fill: rgba(ln.col, dark ? 0.48 : 0.28),
          stroke: ln.col,
          lw: 1.1,
          r: 3,
        });
        drawText(ctx, li === 0 ? "BF16" : li === 1 ? "I8" : "I4", bx + ln.blkW / 2, ly + (ln.hasScale ? 22 : 19), {
          mono: true,
          size: li === 2 ? 7.5 : 8.5,
          weight: 800,
          color: pal.ink,
          align: "center",
        });
        if (ln.hasScale) {
          drawBox(ctx, bx + 2, ly + 4, Math.max(12, ln.blkW - 4), 5.5, {
            fill: pal.weight,
            r: 1.5,
          });
        }
      }
      ctx.restore();

      drawPill(ctx, ln.ratio, 382, ly + 19, {
        mono: true,
        size: 9,
        h: 20,
        px: 6,
        r: 4,
        fill: rgba(ln.col, dark ? 0.22 : 0.12),
        stroke: ln.col,
        color: ln.col,
      });
    }

    drawBox(ctx, 26, 198, 386, 18, {
      fill: rgba(pal.sunken, dark ? 0.65 : 0.55),
      stroke: pal.line,
      r: 4,
    });
    drawText(ctx, "Decode 算术强度 I = FLOPs / Weight_Bytes · 量化等比降低访存字节", 219, 207.5, {
      mono: true,
      size: 8.5,
      weight: 700,
      color: pal.ink2,
      align: "center",
    });

    // 右半屏：动态 Roofline 性能屋顶图 (x: 436..846, y: 12..224)
    drawGlassPanel(ctx, 436, 12, 410, 212, pal, { r: 9 });
    drawText(ctx, "昇腾 NPU 动态 Roofline 性能屋顶模型", 450, 27, { size: 11, weight: 800, color: pal.ink });

    var ox = 486, oy = 194, xEnd = 828, yTop = 44;
    var ridgeX = 688, roofY = 62;

    // 带宽受限区与算力受限区底色
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ridgeX, roofY);
    ctx.lineTo(ridgeX, oy);
    ctx.closePath();
    ctx.fillStyle = rgba(pal.kv, dark ? 0.14 : 0.08);
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(ridgeX, roofY);
    ctx.lineTo(xEnd - 8, roofY);
    ctx.lineTo(xEnd - 8, oy);
    ctx.lineTo(ridgeX, oy);
    ctx.closePath();
    ctx.fillStyle = rgba(pal.weight, dark ? 0.13 : 0.07);
    ctx.fill();
    ctx.restore();

    // 坐标轴
    ctx.save();
    ctx.strokeStyle = pal.lineStrong;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(ox, yTop); ctx.lineTo(ox, oy); ctx.lineTo(xEnd, oy);
    ctx.stroke();
    drawArrowHead(ctx, ox, yTop, -Math.PI / 2, 5, pal.lineStrong);
    drawArrowHead(ctx, xEnd, oy, 0, 5, pal.lineStrong);

    // 脊点虚线
    ctx.strokeStyle = rgba(pal.weight, 0.72);
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(ridgeX, roofY);
    ctx.lineTo(ridgeX, oy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Roofline 主折线（斜坡 + 平顶）
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ridgeX, roofY);
    ctx.lineTo(xEnd - 8, roofY);
    ctx.stroke();
    ctx.restore();

    // 轴与区域标注
    drawText(ctx, "有效算力", 460, 54, { size: 8.5, weight: 700, color: pal.muted, align: "center" });
    drawText(ctx, "TFLOPS", 460, 66, { mono: true, size: 8, color: pal.muted, align: "center" });
    drawText(ctx, "算术强度 Arithmetic Intensity (FLOP / Byte)", (ox + xEnd) / 2, 211, {
      mono: true,
      size: 8.5,
      weight: 700,
      color: pal.muted,
      align: "center",
    });

    drawText(ctx, "带宽受限区 (Memory-Bound)", 584, 178, { size: 8.5, weight: 700, color: pal.kv, align: "center" });
    drawText(ctx, "算力受限区 (Compute-Bound)", 758, 178, { size: 8.5, weight: 700, color: pal.weight, align: "center" });
    drawText(ctx, "硬件脊点", ridgeX, 49, { size: 9, weight: 800, color: pal.weight, align: "center" });

    // Prefill 算力屋顶工作点
    var pfX = 766, pfY = roofY;
    ctx.save();
    ctx.fillStyle = pal.weight;
    ctx.beginPath();
    ctx.arc(pfX, pfY, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawText(ctx, "Prefill (算力顶)", pfX, pfY + 14, { size: 8.5, weight: 700, color: pal.weight, align: "center" });

    // Decode 沿带宽斜坡迁移：BF16 -> W8A8 -> W4A8
    var ptOnSlope = function (u) {
      return [lerp(ox, ridgeX, u), lerp(oy, roofY, u)];
    };
    var pBF16 = ptOnSlope(0.24);
    var pW8 = ptOnSlope(0.50);
    var pW4 = ptOnSlope(0.78);
    var curU = lerp(0.24, 0.78, shiftP);
    var pCur = ptOnSlope(curU);

    // 静态参考点 BF16 & W8A8
    ctx.save();
    ctx.fillStyle = pal.kv;
    ctx.beginPath(); ctx.arc(pBF16[0], pBF16[1], 4.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = pal.weight;
    ctx.beginPath(); ctx.arc(pW8[0], pW8[1], 3.8, 0, Math.PI * 2); ctx.fill();

    // 迁移发光轨迹
    ctx.strokeStyle = pal.token;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(pBF16[0], pBF16[1]);
    ctx.lineTo(pCur[0], pCur[1]);
    ctx.stroke();

    // 当前动态点
    ctx.fillStyle = pal.token;
    ctx.beginPath(); ctx.arc(pCur[0], pCur[1], 5.8, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = rgba(pal.token, 0.45);
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();

    drawText(ctx, "Decode BF16", pBF16[0] + 10, pBF16[1] + 10, { mono: true, size: 8.5, weight: 700, color: pal.kv });
    drawText(ctx, "W8A8", pW8[0] - 26, pW8[1] - 9, { mono: true, size: 8.5, weight: 800, color: pal.weight });
    if (shiftP > 0.55) {
      drawPill(ctx, "W4A8 · 有效吞吐 ↑", pW4[0] - 8, pW4[1] - 18, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: rgba(pal.token, dark ? 0.28 : 0.16),
        stroke: pal.token,
        color: pal.token,
      });
    }
  }

  function drawAct6Phase1(ctx, pal, p, t) {
    var dark = pal.isDark;
    // 串行四拍循环：0=MTE2(0..0.38), 1=Cube(0.38..0.64), 2=Vector(0.64..0.84), 3=MTE3(0.84..1.0)
    var stage = p < 0.38 ? 0 : p < 0.64 ? 1 : p < 0.84 ? 2 : 3;
    var stageU = stage === 0 ? p / 0.38 : stage === 1 ? (p - 0.38) / 0.26 : stage === 2 ? (p - 0.64) / 0.20 : (p - 0.84) / 0.16;

    // 上半区：昇腾达芬奇 AI Core 真实存储层级与执行单元 (y: 12..144)
    // 1) 片外 HBM (x: 14..102)
    drawGlassPanel(ctx, 14, 12, 88, 132, pal, {
      r: 8,
      stroke: stage === 0 || stage === 3 ? pal.kv : pal.line,
      lw: stage === 0 || stage === 3 ? 1.6 : 1.05,
    });
    drawText(ctx, "片外 HBM", 58, 28, { size: 10.5, weight: 800, color: pal.kv, align: "center" });
    drawText(ctx, "Global Mem", 58, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    for (var s = 0; s < 4; s++) {
      drawBox(ctx, 24, 54 + s * 20, 68, 14, {
        fill: rgba(pal.kv, stage === 0 ? (dark ? 0.42 : 0.24) : 0.1),
        stroke: rgba(pal.kv, stage === 0 ? 0.9 : 0.4),
        r: 3,
      });
    }

    // 2) MTE2 搬运单元 (x: 114..228)
    var mte2On = stage === 0;
    drawGlassPanel(ctx, 114, 12, 114, 132, pal, {
      r: 8,
      stroke: mte2On ? pal.comm : pal.line,
      lw: mte2On ? 1.8 : 1.05,
    });
    drawText(ctx, "MTE2 搬运单元", 171, 28, { size: 10.5, weight: 800, color: mte2On ? pal.comm : pal.muted, align: "center" });
    drawText(ctx, "HBM → L1 / UB", 171, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    if (mte2On) {
      drawBox(ctx, 124, 58, 94, 42, { fill: rgba(pal.comm, dark ? 0.2 : 0.12), stroke: pal.comm, r: 5 });
      var dmaX = lerp(128, 186, stageU);
      drawBox(ctx, dmaX, 68, 28, 22, { fill: pal.comm, stroke: "#fff", lw: 1, r: 3 });
      drawText(ctx, "Tile", dmaX + 14, 79, { mono: true, size: 8.5, weight: 800, color: "#fff", align: "center" });
      drawPill(ctx, "DMA 搬运中", 171, 122, { size: 8.5, h: 16, px: 6, fill: rgba(pal.comm, 0.2), stroke: pal.comm, color: pal.comm });
    } else {
      drawHatchRect(ctx, 124, 58, 94, 42, rgba(pal.accent, 0.08), rgba(pal.accent, 0.32), rgba(pal.accent, 0.65), 5, 6);
      drawText(ctx, "Pipeline Stall", 171, 79, { mono: true, size: 9, weight: 800, color: pal.accent, align: "center" });
      drawPill(ctx, "空闲停顿", 171, 122, { size: 8.5, h: 16, px: 6, fill: rgba(pal.accent, 0.16), stroke: pal.accent, color: pal.accent });
    }

    // 3) L1 / L0A·L0B 片上缓存 (x: 240..366)
    var cacheOn = stage === 0 || stage === 1;
    drawGlassPanel(ctx, 240, 12, 126, 132, pal, {
      r: 8,
      stroke: cacheOn ? pal.kv : pal.line,
      lw: cacheOn ? 1.5 : 1.05,
    });
    drawText(ctx, "片上缓存层级", 303, 28, { size: 10.5, weight: 800, color: pal.ink, align: "center" });
    drawBox(ctx, 252, 42, 102, 28, {
      fill: rgba(pal.kv, stage === 0 ? (dark ? 0.34 : 0.2) : 0.08),
      stroke: rgba(pal.kv, stage === 0 ? 0.9 : 0.4),
      r: 4,
    });
    drawText(ctx, "L1 Buffer", 303, 56, { mono: true, size: 9.5, weight: 800, color: pal.kv, align: "center" });
    drawBox(ctx, 252, 76, 48, 28, {
      fill: rgba(pal.weight, stage === 1 ? (dark ? 0.34 : 0.2) : 0.08),
      stroke: rgba(pal.weight, stage === 1 ? 0.9 : 0.4),
      r: 4,
    });
    drawText(ctx, "L0A", 276, 90, { mono: true, size: 9.5, weight: 800, color: pal.ink, align: "center" });
    drawBox(ctx, 306, 76, 48, 28, {
      fill: rgba(pal.weight, stage === 1 ? (dark ? 0.34 : 0.2) : 0.08),
      stroke: rgba(pal.weight, stage === 1 ? 0.9 : 0.4),
      r: 4,
    });
    drawText(ctx, "L0B", 330, 90, { mono: true, size: 9.5, weight: 800, color: pal.ink, align: "center" });
    drawBox(ctx, 252, 110, 102, 24, {
      fill: rgba(pal.token, stage === 1 || stage === 2 ? (dark ? 0.24 : 0.14) : 0.06),
      stroke: rgba(pal.token, stage === 1 || stage === 2 ? 0.8 : 0.35),
      r: 4,
    });
    drawText(ctx, "L0C / Unified Buf", 303, 122, { mono: true, size: 8.5, weight: 700, color: pal.ink, align: "center" });

    // 4) Cube 16×16 矩阵核 (x: 378..524)
    var cubeOn = stage === 1;
    drawGlassPanel(ctx, 378, 12, 146, 132, pal, {
      r: 8,
      stroke: cubeOn ? pal.weight : pal.line,
      lw: cubeOn ? 1.8 : 1.05,
    });
    drawText(ctx, "Cube 16×16 矩阵核", 451, 28, { size: 10.5, weight: 800, color: cubeOn ? pal.weight : pal.muted, align: "center" });
    drawText(ctx, "GEMM / MatMul", 451, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    if (cubeOn) {
      // 4×4 脉动矩阵阵列激活
      for (var r = 0; r < 4; r++) {
        for (var c = 0; c < 4; c++) {
          var wave = 0.45 + 0.55 * Math.sin(t * 10 - (r + c) * 0.7);
          drawBox(ctx, 413 + c * 19, 52 + r * 14, 15, 11, {
            fill: rgba(pal.weight, 0.25 + 0.55 * wave),
            stroke: pal.weight,
            lw: 0.9,
            r: 2,
          });
        }
      }
      drawPill(ctx, "矩阵乘加中", 451, 122, { size: 8.5, h: 16, px: 6, fill: rgba(pal.weight, 0.22), stroke: pal.weight, color: pal.weight });
    } else {
      drawHatchRect(ctx, 392, 54, 118, 52, rgba(pal.accent, 0.08), rgba(pal.accent, 0.32), rgba(pal.accent, 0.65), 5, 6);
      drawText(ctx, "Pipeline Stall", 451, 80, { mono: true, size: 9.5, weight: 800, color: pal.accent, align: "center" });
      drawPill(ctx, "等待 L0 数据", 451, 122, { size: 8.5, h: 16, px: 6, fill: rgba(pal.accent, 0.16), stroke: pal.accent, color: pal.accent });
    }

    // 5) Vector 向量核 (x: 536..682)
    var vecOn = stage === 2;
    drawGlassPanel(ctx, 536, 12, 146, 132, pal, {
      r: 8,
      stroke: vecOn ? pal.token : pal.line,
      lw: vecOn ? 1.8 : 1.05,
    });
    drawText(ctx, "Vector 向量核", 609, 28, { size: 10.5, weight: 800, color: vecOn ? pal.token : pal.muted, align: "center" });
    drawText(ctx, "RMSNorm / Softmax", 609, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    if (vecOn) {
      drawBox(ctx, 550, 54, 118, 52, { fill: rgba(pal.token, dark ? 0.22 : 0.12), stroke: pal.token, r: 5 });
      ctx.save();
      ctx.strokeStyle = pal.token;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      for (var vx = 0; vx <= 104; vx += 6) {
        var vy = 80 + Math.sin(vx * 0.15 - t * 11) * 10;
        if (vx === 0) ctx.moveTo(557 + vx, vy);
        else ctx.lineTo(557 + vx, vy);
      }
      ctx.stroke();
      ctx.restore();
      drawPill(ctx, "逐元素归约中", 609, 122, { size: 8.5, h: 16, px: 6, fill: rgba(pal.token, 0.22), stroke: pal.token, color: pal.token });
    } else {
      drawHatchRect(ctx, 550, 54, 118, 52, rgba(pal.accent, 0.08), rgba(pal.accent, 0.32), rgba(pal.accent, 0.65), 5, 6);
      drawText(ctx, "Pipeline Stall", 609, 80, { mono: true, size: 9.5, weight: 800, color: pal.accent, align: "center" });
      drawPill(ctx, "等待 Cube 输出", 609, 122, { size: 8.5, h: 16, px: 6, fill: rgba(pal.accent, 0.16), stroke: pal.accent, color: pal.accent });
    }

    // 6) MTE3 写回单元 (x: 694..846)
    var mte3On = stage === 3;
    drawGlassPanel(ctx, 694, 12, 152, 132, pal, {
      r: 8,
      stroke: mte3On ? pal.kv : pal.line,
      lw: mte3On ? 1.8 : 1.05,
    });
    drawText(ctx, "MTE3 写回单元", 770, 28, { size: 10.5, weight: 800, color: mte3On ? pal.kv : pal.muted, align: "center" });
    drawText(ctx, "UB → 片外 HBM", 770, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    if (mte3On) {
      drawBox(ctx, 708, 54, 124, 52, { fill: rgba(pal.kv, dark ? 0.25 : 0.14), stroke: pal.kv, r: 5 });
      var wbX = lerp(714, 796, stageU);
      drawBox(ctx, wbX, 68, 28, 22, { fill: pal.kv, stroke: "#fff", lw: 1, r: 3 });
      drawText(ctx, "Out", wbX + 14, 79, { mono: true, size: 8.5, weight: 800, color: "#fff", align: "center" });
      drawPill(ctx, "写回 HBM 中", 770, 122, { size: 8.5, h: 16, px: 6, fill: rgba(pal.kv, 0.22), stroke: pal.kv, color: pal.kv });
    } else {
      drawHatchRect(ctx, 708, 54, 124, 52, rgba(pal.accent, 0.08), rgba(pal.accent, 0.32), rgba(pal.accent, 0.65), 5, 6);
      drawText(ctx, "Pipeline Stall", 770, 80, { mono: true, size: 9.5, weight: 800, color: pal.accent, align: "center" });
      drawPill(ctx, "空闲停顿", 770, 122, { size: 8.5, h: 16, px: 6, fill: rgba(pal.accent, 0.16), stroke: pal.accent, color: pal.accent });
    }

    // 模块间连接箭头
    drawLineArrow(ctx, 102, 78, 114, 78, mte2On ? pal.comm : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });
    drawLineArrow(ctx, 228, 78, 240, 78, mte2On ? pal.comm : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });
    drawLineArrow(ctx, 366, 78, 378, 78, cubeOn ? pal.weight : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });
    drawLineArrow(ctx, 524, 78, 536, 78, vecOn ? pal.token : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });
    drawLineArrow(ctx, 682, 78, 694, 78, mte3On ? pal.kv : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });

    // 下半区：串行甘特时序图 (x: 14..846, y: 152..226)
    drawGlassPanel(ctx, 14, 152, 832, 74, pal, { r: 8 });
    var gStartX = 96, gW = 524;
    var gLanes = [
      { lbl: "MTE2", col: pal.comm, x0: 0, w: 0.38 },
      { lbl: "Cube", col: pal.weight, x0: 0.38, w: 0.26 },
      { lbl: "Vector", col: pal.token, x0: 0.64, w: 0.20 },
      { lbl: "MTE3", col: pal.kv, x0: 0.84, w: 0.16 },
    ];
    for (var gl = 0; gl < 4; gl++) {
      var g = gLanes[gl];
      var gly = 160 + gl * 15;
      drawText(ctx, g.lbl, 26, gly + 6, { mono: true, size: 9, weight: 800, color: g.col });
      drawHatchRect(ctx, gStartX, gly, gW, 11, rgba(pal.accent, 0.07), rgba(pal.accent, 0.25), rgba(pal.line, 0.7), 2.5, 6);
      drawBox(ctx, gStartX + g.x0 * gW, gly, g.w * gW, 11, {
        fill: rgba(g.col, dark ? 0.6 : 0.4),
        stroke: g.col,
        lw: 1,
        r: 2.5,
      });
    }
    // 扫描时间指针
    var curX = gStartX + p * gW;
    ctx.save();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(curX, 156); ctx.lineTo(curX, 222);
    ctx.stroke();
    ctx.restore();

    // 右侧串行统计结论
    drawBox(ctx, 634, 160, 200, 58, {
      fill: rgba(pal.accent, dark ? 0.14 : 0.08),
      stroke: pal.accent,
      lw: 1.25,
      r: 6,
    });
    drawText(ctx, "串行未重叠 · 大量流水线气泡", 734, 177, { size: 9.5, weight: 800, color: pal.accent, align: "center" });
    drawText(ctx, "T_total = T_MTE2 + T_Cube + T_Vec", 734, 195, { mono: true, size: 8.5, weight: 700, color: pal.ink, align: "center" });
    drawText(ctx, "单核单元利用率长期 < 35%", 734, 210, { size: 8.5, color: pal.muted, align: "center" });
  }

  function drawAct6Phase2(ctx, pal, p, t, showSerialCompare, fromPhase1Toggle) {
    var dark = pal.isDark;
    var beatCycle = (t * 0.88) % 2;
    var isPing = beatCycle < 1;
    var beatU = isPing ? beatCycle : beatCycle - 1;

    // 上半区：L0A/L0B Ping-Pong 双缓冲三轨并行引擎 (y: 12..118)
    // 1) HBM -> MTE2 预取轨 (x: 14..186)
    drawGlassPanel(ctx, 14, 12, 172, 104, pal, { r: 8, stroke: pal.comm, lw: 1.5 });
    drawText(ctx, "HBM → MTE2 预取轨", 100, 27, { size: 10, weight: 800, color: pal.comm, align: "center" });
    drawBox(ctx, 26, 42, 148, 34, { fill: rgba(pal.sunken, dark ? 0.65 : 0.55), stroke: pal.comm, r: 5 });
    ctx.save();
    roundRectPath(ctx, 28, 44, 144, 30, 4);
    ctx.clip();
    var mOff = (t * 72) % 52;
    for (var m = -1; m < 4; m++) {
      var mx = 28 + m * 52 + mOff;
      drawBox(ctx, mx, 49, 40, 20, { fill: rgba(pal.comm, dark ? 0.52 : 0.32), stroke: pal.comm, r: 3 });
      drawText(ctx, isPing ? "N+1" : "N+2", mx + 20, 59.5, { mono: true, size: 8.5, weight: 800, color: pal.ink, align: "center" });
    }
    ctx.restore();
    drawText(ctx, "持续预取下一块 Tile", 100, 96, { size: 9, weight: 700, color: pal.comm, align: "center" });

    // 2) L0A / L0B Ping-Pong 双缓冲 (x: 202..454)
    drawGlassPanel(ctx, 202, 12, 252, 104, pal, { r: 8, stroke: pal.kv, lw: 1.35 });
    drawText(ctx, "L0A / L0B Ping-Pong 双缓冲", 328, 25, { mono: true, size: 9.5, weight: 800, color: pal.ink, align: "center" });

    var drawBank = function (y, name, isWrite, tileLbl) {
      var col = isWrite ? pal.comm : pal.weight;
      drawBox(ctx, 214, y, 228, 34, {
        fill: rgba(col, dark ? 0.2 : 0.11),
        stroke: col,
        lw: 1.4,
        r: 5,
      });
      drawText(ctx, name, 222, y + 12, { mono: true, size: 9, weight: 800, color: pal.ink });
      drawPill(ctx, isWrite ? "MTE2 写入 " + tileLbl : "Cube 读取 " + tileLbl, 436, y + 12, {
        align: "right",
        mono: true,
        size: 8,
        h: 14,
        px: 5,
        fill: rgba(col, dark ? 0.3 : 0.16),
        stroke: col,
        color: col,
      });
      var barP = isWrite ? beatU : 1 - beatU;
      drawBox(ctx, 222, y + 22, 212, 7, { fill: rgba(pal.sunken, 0.7), stroke: pal.line, r: 2.5 });
      drawBox(ctx, 222, y + 22, Math.max(8, 212 * barP), 7, { fill: col, r: 2.5 });
    };
    drawBank(36, "Buffer Ping (A)", isPing, isPing ? "Tile N+1" : "Tile N+1");
    drawBank(76, "Buffer Pong (B)", !isPing, isPing ? "Tile N" : "Tile N+2");

    // 交替写入与读取连线
    var writeY = isPing ? 53 : 93;
    var readY = isPing ? 93 : 53;
    drawBezierGuide(ctx, [186, 59], [194, 59], [196, writeY], [212, writeY], pal.comm, { lw: 1.8, arrowSize: 4.5, packetT: (t * 1.6) % 1 });
    drawBezierGuide(ctx, [444, readY], [456, readY], [458, 64], [470, 64], pal.weight, { lw: 1.8, arrowSize: 4.5, packetT: (t * 1.6) % 1 });

    // 3) Cube 16×16 矩阵核 (x: 472..648)
    drawGlassPanel(ctx, 472, 12, 176, 104, pal, { r: 8, stroke: pal.weight, lw: 1.5 });
    drawText(ctx, "Cube 16×16 计算轨", 560, 27, { size: 10, weight: 800, color: pal.weight, align: "center" });
    for (var cr = 0; cr < 3; cr++) {
      for (var cc = 0; cc < 6; cc++) {
        var cw = 0.4 + 0.6 * Math.sin(t * 9 - (cr + cc) * 0.65);
        drawBox(ctx, 492 + cc * 23, 40 + cr * 15, 19, 11, {
          fill: rgba(pal.weight, 0.22 + 0.55 * cw),
          stroke: pal.weight,
          lw: 0.85,
          r: 2,
        });
      }
    }
    drawText(ctx, isPing ? "GEMM 计算 Tile N" : "GEMM 计算 Tile N+1", 560, 99, { mono: true, size: 9, weight: 800, color: pal.ink, align: "center" });

    // 4) Vector 向量核 (x: 664..846)
    drawLineArrow(ctx, 648, 64, 664, 64, pal.token, { lw: 1.8, arrowSize: 4.5, packetT: (t * 1.6) % 1 });
    drawGlassPanel(ctx, 664, 12, 182, 104, pal, { r: 8, stroke: pal.token, lw: 1.5 });
    drawText(ctx, "Vector + MTE3 轨", 755, 27, { size: 10, weight: 800, color: pal.token, align: "center" });
    drawBox(ctx, 678, 40, 154, 44, { fill: rgba(pal.token, dark ? 0.2 : 0.11), stroke: pal.token, r: 5 });
    ctx.save();
    ctx.strokeStyle = pal.token;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (var vx = 0; vx <= 140; vx += 6) {
      var vy = 62 + Math.sin(vx * 0.14 - t * 11) * 9;
      if (vx === 0) ctx.moveTo(685 + vx, vy);
      else ctx.lineTo(685 + vx, vy);
    }
    ctx.stroke();
    ctx.restore();
    drawText(ctx, isPing ? "RMSNorm / Softmax N-1" : "RMSNorm / Softmax N", 755, 99, { mono: true, size: 8.5, weight: 800, color: pal.ink, align: "center" });

    if (fromPhase1Toggle) {
      drawPill(ctx, "对比模式：已切换 Ping-Pong 双缓冲", 842, 22, {
        align: "right",
        size: 8.5,
        h: 16,
        px: 6,
        fill: pal.token,
        color: "#fff",
      });
    }

    // 下半区左：三轨甘特泳道 (x: 14..528, y: 124..226)
    drawGlassPanel(ctx, 14, 124, 514, 102, pal, {
      r: 8,
      stroke: showSerialCompare ? pal.accent : pal.line,
      lw: showSerialCompare ? 1.5 : 1.1,
    });
    drawText(ctx, showSerialCompare ? "对比：串行未重叠 (含大量 Stall 气泡)" : "三轨流水线甘特泳道 (T_MTE2 > T_Cube)", 26, 138, {
      size: 9.5,
      weight: 800,
      color: showSerialCompare ? pal.accent : pal.ink,
    });

    var tlX = 96, tlW = 420;
    var gLanes = [
      { name: "MTE2 访存", col: pal.comm, w: 112 },
      { name: "Cube 计算", col: pal.weight, w: 68 },
      { name: "Vector", col: pal.token, w: 50 },
    ];
    var pitch = showSerialCompare ? 236 : 118;
    var scrollX = (t * 44) % pitch;

    for (var l = 0; l < 3; l++) {
      var ly = 150 + l * 19;
      drawText(ctx, gLanes[l].name, 26, ly + 7, { size: 9, weight: 700, color: gLanes[l].col });
      drawBox(ctx, tlX, ly, tlW, 14, { fill: rgba(pal.sunken, 0.65), stroke: rgba(pal.line, 0.7), r: 3 });
      ctx.save();
      roundRectPath(ctx, tlX + 1, ly + 1, tlW - 2, 12, 2);
      ctx.clip();
      for (var k = -1; k < 5; k++) {
        var stagger = showSerialCompare ? (l === 0 ? 0 : l === 1 ? 114 : 184) : l * 28;
        var bx = tlX + k * pitch + stagger - scrollX;
        drawBox(ctx, bx, ly + 1, gLanes[l].w, 12, {
          fill: rgba(gLanes[l].col, dark ? 0.56 : 0.36),
          stroke: gLanes[l].col,
          lw: 1,
          r: 2.5,
        });
        drawText(ctx, "T" + ((k + 5) % 4), bx + gLanes[l].w / 2, ly + 7.5, {
          mono: true,
          size: 8,
          weight: 800,
          color: pal.ink,
          align: "center",
        });
      }
      ctx.restore();
    }

    drawText(ctx, showSerialCompare ? "串行总周期 = T_MTE2 + T_Cube + T_Vec (多出 58% 空等)" : "当 T_MTE2 > T_Cube 时，总耗时由最慢访存轨决定 (Memory-Bound)", 271, 215, {
      size: 9,
      weight: 800,
      color: pal.accent,
      align: "center",
    });

    // 下半区右：阿姆达尔定律端到端提速稀释 (x: 540..846, y: 124..226)
    drawGlassPanel(ctx, 540, 124, 306, 102, pal, { r: 8 });
    drawText(ctx, "Amdahl 定律 · 未加速 Vector 稀释提速", 552, 138, { size: 9.5, weight: 800, color: pal.ink });

    // Baseline 条 (100% = 228px)
    var barX = 604, fullW = 228;
    drawText(ctx, "基线 100%", 552, 160, { mono: true, size: 8.5, weight: 700, color: pal.muted });
    drawBox(ctx, barX, 152, fullW * 0.42, 15, { fill: rgba(pal.weight, dark ? 0.55 : 0.35), stroke: pal.weight, r: 2.5 });
    drawText(ctx, "GEMM 42%", barX + fullW * 0.21, 160, { mono: true, size: 8, weight: 800, color: pal.ink, align: "center" });
    drawBox(ctx, barX + fullW * 0.42 + 2, 152, fullW * 0.58 - 2, 15, { fill: rgba(pal.token, dark ? 0.35 : 0.22), stroke: pal.token, r: 2.5 });
    drawText(ctx, "Vector / Attn / Comm 58%", barX + fullW * 0.71, 160, { mono: true, size: 7.8, weight: 700, color: pal.ink, align: "center" });

    // 优化后条 (GEMM 1.31x -> 32%, 其余 58% 不变 -> 总 90% => 1.09~1.11x)
    drawText(ctx, "优化 91.7%", 552, 184, { mono: true, size: 8.5, weight: 700, color: pal.token });
    var gemmNewW = fullW * 0.32;
    drawBox(ctx, barX, 176, gemmNewW, 15, { fill: rgba(pal.weight, dark ? 0.7 : 0.48), stroke: pal.weight, r: 2.5 });
    drawText(ctx, "32%", barX + gemmNewW / 2, 184, { mono: true, size: 8, weight: 800, color: pal.ink, align: "center" });
    drawBox(ctx, barX + gemmNewW + 2, 176, fullW * 0.58 - 2, 15, { fill: rgba(pal.token, dark ? 0.35 : 0.22), stroke: pal.token, r: 2.5 });
    drawText(ctx, "未加速占比 58% 不变", barX + gemmNewW + fullW * 0.29, 184, { size: 7.8, weight: 700, color: pal.ink, align: "center" });

    drawPill(ctx, "纯 GEMM 快 1.31×  →  端到端仅快 1.09×", 693, 211, {
      mono: true,
      size: 9,
      h: 18,
      px: 9,
      fill: rgba(pal.weight, dark ? 0.22 : 0.13),
      stroke: pal.weight,
      color: pal.weight,
    });
  }

  // ==========================================================================
  // 第七幕：【重点王牌重塑】PD 分离生产集群、全局调度与三级 Prefix Cache 全链路
  // ==========================================================================
  var ACT7_PHASES = [
    {
      title: "全局路由网关与三级 Prefix Cache 存储体系 (HBM / DRAM / UCM)",
      label: "前缀路由",
      caption: "把请求送到已有相同前缀的节点，可以少算一段提示词。",
      subtitle: "Global Proxy 前缀亲和调度至 P 集群；P1 前缀写入 L3 UCM(3FS/NFS)，P2 拉回 HBM 跳过 80% Prefill，保底留末位 1 token 前向产出首词状态",
    },
    {
      title: "P/D 异构实例工作流与 MooncakeConnectorV1 六步 Pull 交接",
      label: "缓存交接",
      caption: "预填充节点保留缓存块，等解码节点拉取并确认后再释放。",
      subtitle: "P(kv_producer) 算完押块并返回 kv_transfer_params；D(kv_consumer) 置 WAITING_FOR_REMOTE_KVS 排 0 token 不阻塞在跑请求，后台 RDMA Pull 拉取后发 ACK 释块",
    },
    {
      title: "D 池 ACLGraph 稳态解码、HCCL 环网协同与拆池收益边界",
      label: "分离解码",
      caption: "分池能减轻预填充对解码的干扰，跨节点传输也会增加开销。",
      subtitle: "D 池以 ACLGraph FULL_DECODE_ONLY + HCCL Ring All-Reduce 保持平稳 ITL；同时严守工程收益边界：短输入、误配 eager、小规模硬拆均会反蚀收益",
    },
  ];

  function renderAct7(ctx, stageBox, phaseIdx, p, t, theme, palIn, opts) {
    var pal = beginStage(ctx, stageBox, theme, palIn);
    var phase = Math.max(0, Math.min(2, phaseIdx || 0));
    var prog = clamp01(p || 0);
    var time = t || 0;
    var expAlt = resolveExpAlt(opts, stageBox, palIn);
    if (phase === 0) drawAct7Phase0(ctx, pal, prog, time);
    else if (phase === 1) drawAct7Phase1(ctx, pal, prog, time);
    else drawAct7Phase2(ctx, pal, prog, time, expAlt);
    ctx.restore();
  }

  function drawAct7Phase0(ctx, pal, p, t) {
    var dark = pal.isDark;
    var writeUcmP = easeInOutCubic(seg(p, 0.04, 0.36));
    var routeP = easeInOutCubic(seg(p, 0.28, 0.56));
    var pullUcmP = easeInOutCubic(seg(p, 0.44, 0.78));
    var tailTokP = easeOutCubic(seg(p, 0.72, 0.96));
    var loopP = (t * 0.6) % 1;

    // 1. 左侧：客户端请求流 -> Global Proxy (x: 14..186, y: 12..224)
    drawGlassPanel(ctx, 14, 12, 172, 212, pal, { r: 9 });
    drawText(ctx, "接入与全局路由层", 100, 26, { size: 10.5, weight: 800, color: pal.ink, align: "center" });

    // 客户端请求流
    drawBox(ctx, 24, 38, 152, 48, {
      fill: rgba(pal.kv, dark ? 0.16 : 0.09),
      stroke: pal.kv,
      lw: 1.2,
      r: 6,
    });
    drawText(ctx, "客户端请求流", 100, 52, { size: 10, weight: 800, color: pal.kv, align: "center" });
    drawText(ctx, "Sys + RAG (8K) + Query", 100, 70, { mono: true, size: 8.5, color: pal.ink, align: "center" });

    drawLineArrow(ctx, 100, 86, 100, 104, pal.comm, { lw: 1.8, packetT: (t * 1.1) % 1 });

    // Global Proxy
    drawBox(ctx, 24, 106, 152, 68, {
      fill: rgba(pal.comm, dark ? 0.2 : 0.11),
      stroke: pal.comm,
      lw: 1.5,
      r: 7,
    });
    drawText(ctx, "Global Proxy", 100, 122, { mono: true, size: 11, weight: 800, color: pal.comm, align: "center" });
    drawText(ctx, "前缀亲和哈希路由", 100, 141, { size: 9, weight: 700, color: pal.ink, align: "center" });
    drawText(ctx, "负载均衡派发 P 集群", 100, 158, { size: 8.5, color: pal.muted, align: "center" });

    // 保底规则徽章
    drawBox(ctx, 24, 184, 152, 30, {
      fill: rgba(pal.weight, dark ? 0.18 : 0.11),
      stroke: pal.weight,
      lw: 1.2,
      r: 5,
    });
    drawText(ctx, "硬性保底：留末位 1 token", 100, 199.5, { size: 9, weight: 800, color: pal.weight, align: "center" });

    // 2. 中间：P 集群 (Prefill 实例组 P1 & P2) (x: 204..440, y: 12..224)
    drawGlassPanel(ctx, 204, 12, 236, 212, pal, { r: 9, stroke: rgba(pal.weight, 0.65) });
    drawText(ctx, "P 集群 (Prefill 实例组)", 322, 26, { size: 10.5, weight: 800, color: pal.weight, align: "center" });

    // P1 实例 (已算过长前缀，写回 L3 UCM)
    drawBox(ctx, 216, 40, 212, 74, {
      fill: rgba(pal.token, dark ? 0.12 : 0.07),
      stroke: pal.token,
      lw: 1.25,
      r: 6,
    });
    drawText(ctx, "P1 实例 (DP0 · 先前命中)", 226, 54, { size: 9.5, weight: 800, color: pal.token });
    for (var b1 = 0; b1 < 4; b1++) {
      drawBox(ctx, 226 + b1 * 48, 66, 42, 20, {
        fill: rgba(pal.token, dark ? 0.45 : 0.25),
        stroke: pal.token,
        r: 3,
      });
      drawText(ctx, "H" + b1, 247 + b1 * 48, 76, { mono: true, size: 8.5, weight: 800, color: pal.ink, align: "center" });
    }
    drawText(ctx, "前缀 KV 异步写入 L3 UCM →", 322, 100, { size: 8.5, weight: 700, color: pal.comm, align: "center" });

    // P2 实例 (新请求落点，从 UCM 拉回 80% 前缀，仅算末位 1 token)
    var p2Active = routeP > 0.45;
    drawBox(ctx, 216, 124, 212, 90, {
      fill: rgba(p2Active ? pal.kv : pal.surface, dark ? 0.18 : 0.1),
      stroke: tailTokP > 0.3 ? pal.weight : (p2Active ? pal.kv : pal.lineStrong),
      lw: p2Active ? 1.5 : 1.1,
      r: 6,
    });
    drawText(ctx, "P2 实例 (DP1 · 新请求落点)", 226, 138, { size: 9.5, weight: 800, color: pal.ink });

    // P2 前缀跳过 80% + 末位 1 token 必算条
    var barX = 226, barY = 152, barW = 192;
    var reuseFill = barW * 0.78 * pullUcmP;
    drawBox(ctx, barX, barY, barW * 0.78, 26, {
      fill: rgba(pal.sunken, 0.7),
      stroke: pal.token,
      dash: pullUcmP > 0.8 ? null : [3, 2],
      r: 4,
    });
    if (reuseFill > 4) {
      drawBox(ctx, barX + 1, barY + 1, reuseFill - 2, 24, {
        fill: rgba(pal.token, dark ? 0.45 : 0.26),
        r: 3,
      });
    }
    drawText(ctx, pullUcmP > 0.5 ? "UCM 拉回 · 跳过 80% Prefill" : "等待 UCM 回填...", barX + barW * 0.39, barY + 13.5, {
      size: 8.5,
      weight: 800,
      color: pal.ink,
      align: "center",
    });

    // 末位 1 token 必算格
    drawBox(ctx, barX + barW * 0.80, barY, barW * 0.20, 26, {
      fill: rgba(pal.weight, tailTokP > 0.2 ? (dark ? 0.65 : 0.42) : 0.14),
      stroke: pal.weight,
      lw: tailTokP > 0.2 ? 1.7 : 1.1,
      r: 4,
    });
    drawText(ctx, "末1t", barX + barW * 0.90, barY + 13.5, { mono: true, size: 8.5, weight: 800, color: pal.ink, align: "center" });

    drawText(ctx, tailTokP > 0.35 ? "仅末位 1 token 过前向 → 产出首词状态 ✓" : "跨节点复用前缀，避免重复算力浪费", 322, 198, {
      size: 8.5,
      weight: 700,
      color: tailTokP > 0.35 ? pal.weight : pal.muted,
      align: "center",
    });

    // Proxy -> P2 路由导轨
    drawBezierGuide(ctx, [176, 140], [192, 140], [198, 162], [214, 162], pal.comm, {
      lw: 1.8,
      packetT: routeP < 0.98 ? routeP : loopP,
    });

    // 3. 右侧：三级 Prefix Cache 存储金字塔 (x: 468..846, y: 12..224)
    drawGlassPanel(ctx, 468, 12, 378, 212, pal, { r: 9 });
    drawText(ctx, "三级 Prefix Cache 存储体系 (HBM / DRAM / UCM)", 657, 26, { size: 10.5, weight: 800, color: pal.ink, align: "center" });

    var tiers = [
      {
        y: 40,
        h: 50,
        tag: "L1 · 本地 HBM 块池",
        lat: "~μs · 最快",
        desc: "128-token 链式 block_hash · 单实例零拷贝命中",
        col: pal.token,
        active: true,
      },
      {
        y: 98,
        h: 50,
        tag: "L2 · 宿主机内存池 (Host DRAM / DramPool)",
        lat: "~0.1ms · 换入",
        desc: "本地 HBM 淘汰冷块暂存 · 经 PCIe / HCCS 换回",
        col: pal.kv,
        active: true,
      },
      {
        y: 156,
        h: 58,
        tag: "L3 · 跨实例共享存储 (UCMConnector → 3FS / NFS)",
        lat: "跨 P / 多 DP",
        desc: "全局共享系统提示词与 RAG 前缀 · 跨节点拉回 HBM",
        col: pal.comm,
        active: writeUcmP > 0.25 || pullUcmP > 0.1,
      },
    ];

    for (var ti = 0; ti < 3; ti++) {
      var tr = tiers[ti];
      drawBox(ctx, 480, tr.y, 354, tr.h, {
        fill: rgba(tr.col, dark ? (tr.active ? 0.18 : 0.1) : (tr.active ? 0.1 : 0.06)),
        stroke: tr.col,
        lw: ti === 2 && tr.active ? 1.8 : 1.2,
        r: 6,
      });
      drawText(ctx, tr.tag, 490, tr.y + 15, { size: 9.5, weight: 800, color: tr.col });
      drawPill(ctx, tr.lat, 826, tr.y + 15, {
        align: "right",
        mono: true,
        size: 8.5,
        h: 15,
        px: 6,
        fill: rgba(tr.col, dark ? 0.26 : 0.14),
        stroke: tr.col,
        color: tr.col,
      });
      drawText(ctx, tr.desc, 490, tr.y + 36, { size: 8.5, weight: 600, color: pal.ink2 });
    }

    // 双向数据回填弧线：P1 -> L3 UCM (写入)，L3 UCM -> P2 (拉回跳过 80% Prefill)
    drawBezierGuide(ctx, [428, 76], [462, 76], [446, 176], [478, 176], pal.comm, {
      lw: 2,
      packetT: writeUcmP < 0.98 ? writeUcmP : loopP,
      packetColor: pal.comm,
      packetR: 4,
    });
    if (pullUcmP > 0.04) {
      drawBezierGuide(ctx, [478, 194], [452, 194], [454, 166], [430, 166], pal.token, {
        lw: 2.1,
        packetT: pullUcmP < 0.98 ? pullUcmP : (loopP + 0.5) % 1,
        packetColor: pal.token,
        packetR: 4.2,
      });
    }
  }

  function drawAct7Phase1(ctx, pal, p, t) {
    var dark = pal.isDark;
    // 六步严格时序:
    // ① 0.00..0.20 P 接收 max_tokens=1 算完并押块 P#7, P#12 (Leased)
    // ② 0.18..0.38 P 返回 kv_transfer_params -> Proxy -> D
    // ③ 0.34..0.52 D 预借本地块 D#3, D#5，置 WAITING_FOR_REMOTE_KVS (排 0 token)
    // ④ 0.46..0.76 D 后台线程主动发起 RDMA Batch Pull 直读 P 显存
    // ⑤ 0.72..0.88 D 发完成 ACK -> P 释放押块 P#7, P#12
    // ⑥ 0.82..1.00 D 补算末位(纯 Attn 退 1 格 / 混合状态续算)汇入稳态解码批
    var s1 = seg(p, 0.0, 0.20);
    var s2 = easeInOutCubic(seg(p, 0.16, 0.38));
    var s3 = seg(p, 0.34, 0.50);
    var s4 = easeInOutCubic(seg(p, 0.46, 0.76));
    var s5 = easeInOutCubic(seg(p, 0.72, 0.88));
    var s6 = seg(p, 0.82, 1.0);
    var ackDone = s5 > 0.82;

    // 1. 左侧：P 实例集群 (kv_producer) (x: 14..260, y: 12..224)
    drawGlassPanel(ctx, 14, 12, 246, 212, pal, { r: 9, stroke: pal.weight, lw: 1.5 });
    drawText(ctx, "P 实例 (kv_producer)", 24, 27, { size: 10.5, weight: 800, color: pal.weight });
    drawPill(ctx, "高 TP/CP · 算力导向", 250, 27, {
      align: "right",
      size: 8.5,
      h: 16,
      px: 6,
      fill: rgba(pal.weight, dark ? 0.2 : 0.12),
      stroke: pal.weight,
      color: pal.weight,
    });

    // Step ① Prefill 计算框
    drawBox(ctx, 24, 42, 226, 48, {
      fill: rgba(pal.weight, dark ? 0.15 : 0.08),
      stroke: s1 > 0.1 ? pal.weight : pal.line,
      lw: 1.25,
      r: 6,
    });
    drawText(ctx, "① max_tokens=1 (屏蔽 EOS)", 32, 55, { mono: true, size: 9, weight: 800, color: pal.ink });
    drawText(ctx, "Cube 满载算完后缀写入源 KV 块", 32, 74, { size: 8.5, color: pal.muted });

    // P 端源物理块池 (押块延迟归还 -> ACK 后释放)
    var leaseCol = ackDone ? pal.token : pal.weight;
    drawBox(ctx, 24, 98, 226, 68, {
      fill: rgba(leaseCol, dark ? 0.14 : 0.08),
      stroke: leaseCol,
      lw: 1.4,
      r: 6,
    });
    drawText(ctx, "P 本地物理块池 (独立编号)", 32, 111, { size: 9, weight: 700, color: pal.ink });
    drawBox(ctx, 32, 122, 66, 20, { fill: rgba(leaseCol, dark ? 0.45 : 0.25), stroke: leaseCol, r: 4 });
    drawText(ctx, "P#7", 65, 132.5, { mono: true, size: 9.5, weight: 800, color: pal.ink, align: "center" });
    drawBox(ctx, 106, 122, 66, 20, { fill: rgba(leaseCol, dark ? 0.45 : 0.25), stroke: leaseCol, r: 4 });
    drawText(ctx, "P#12", 139, 132.5, { mono: true, size: 9.5, weight: 800, color: pal.ink, align: "center" });
    drawPill(ctx, ackDone ? "已释放 ✓" : "押块 Leased", 242, 132, {
      align: "right",
      mono: true,
      size: 8.5,
      h: 17,
      px: 6,
      fill: ackDone ? rgba(pal.token, 0.25) : pal.weight,
      stroke: leaseCol,
      color: ackDone ? pal.token : "#111315",
    });
    drawText(ctx, ackDone ? "收到 D 端 ACK，物理块归还空闲池" : "延迟归还，确保 RDMA Pull 期间有效", 32, 155, {
      size: 8.5,
      color: ackDone ? pal.token : pal.muted,
    });

    // Step ② 返回 kv_transfer_params
    drawBox(ctx, 24, 174, 226, 40, {
      fill: rgba(pal.comm, dark ? 0.14 : 0.08),
      stroke: s2 > 0.05 ? pal.comm : pal.line,
      r: 5,
    });
    drawText(ctx, "② 返回 kv_transfer_params", 32, 188, { mono: true, size: 9, weight: 800, color: pal.comm });
    drawText(ctx, "源块号 [P#7, P#12] + RDMA 地址簿", 32, 203, { mono: true, size: 8, color: pal.muted });

    // 2. 中央：Global Proxy + RoCEv2 / ADXL 无损 RDMA 网络 (x: 274..544, y: 12..224)
    drawGlassPanel(ctx, 274, 12, 270, 212, pal, { r: 9 });

    // 控制面：Global Proxy
    drawBox(ctx, 286, 24, 246, 56, {
      fill: rgba(pal.comm, dark ? 0.16 : 0.09),
      stroke: pal.comm,
      lw: 1.4,
      r: 6,
    });
    drawText(ctx, "Global Proxy · 控制面交接", 409, 39, { size: 9.5, weight: 800, color: pal.comm, align: "center" });
    drawText(ctx, "转发完整输入 + kv_transfer_params → D", 409, 57, { mono: true, size: 8.2, color: pal.ink, align: "center" });
    drawText(ctx, "不搬运 KV 载荷，仅透传元数据", 409, 70, { size: 8, color: pal.muted, align: "center" });

    // 控制面箭头 P -> Proxy -> D
    drawLineArrow(ctx, 260, 52, 286, 52, pal.comm, { lw: 1.7, packetT: s2 > 0 && s2 < 0.5 ? s2 * 2 : null });
    drawLineArrow(ctx, 532, 52, 558, 52, pal.comm, { lw: 1.7, packetT: s2 >= 0.5 ? (s2 - 0.5) * 2 : null });

    // 数据面：RoCEv2 / ADXL 无损 RDMA 网络
    drawBox(ctx, 286, 92, 246, 84, {
      fill: rgba(pal.kv, dark ? 0.16 : 0.09),
      stroke: s4 > 0.05 ? pal.kv : pal.lineStrong,
      lw: s4 > 0.05 ? 1.8 : 1.2,
      r: 7,
    });
    drawText(ctx, "RoCEv2 / ADXL 无损 RDMA 网络", 409, 106, { mono: true, size: 9.5, weight: 800, color: pal.kv, align: "center" });
    drawPill(ctx, "Mooncake V1: D 主动 Batch Pull", 409, 124, {
      mono: true,
      size: 8.5,
      h: 16,
      px: 7,
      fill: rgba(pal.kv, dark ? 0.3 : 0.18),
      stroke: pal.kv,
      color: pal.kv,
    });

    // D 发起 Pull 读请求 (右→左虚线) + RDMA KV 载荷直读入 D (左→右实线)
    drawLineArrow(ctx, 556, 142, 262, 142, pal.comm, {
      lw: 1.3,
      dash: [4, 3],
      dashOffset: t * 40,
      arrowSize: 4.5,
    });
    drawLineArrow(ctx, 262, 156, 556, 156, pal.kv, {
      lw: 2.2,
      packetT: s4 > 0.02 && s4 < 0.98 ? s4 : null,
      packetColor: pal.kv,
      packetR: 4.5,
    });
    if (s4 > 0.05 && s4 < 0.96) {
      var kx = lerp(272, 520, s4);
      drawBox(ctx, kx, 148, 34, 15, { fill: pal.kv, stroke: "#fff", lw: 1, r: 3 });
      drawText(ctx, "KV", kx + 17, 155.8, { mono: true, size: 8, weight: 800, color: "#fff", align: "center" });
    }
    drawText(ctx, "两侧物理块号各自独立：P#7,12 ↦ D#3,5", 409, 169, { mono: true, size: 8, weight: 700, color: pal.ink2, align: "center" });

    // Step ⑤ ACK 释放归还通路
    drawBox(ctx, 286, 184, 246, 30, {
      fill: rgba(pal.token, dark ? 0.14 : 0.08),
      stroke: s5 > 0.05 ? pal.token : pal.line,
      lw: s5 > 0.05 ? 1.5 : 1,
      r: 5,
    });
    drawLineArrow(ctx, 556, 199, 262, 199, pal.token, {
      lw: 1.8,
      packetT: s5 > 0.02 && s5 < 0.98 ? s5 : null,
      packetColor: pal.token,
      packetR: 4,
    });
    drawPill(ctx, "⑤ 拉取完成 ACK → 释放 P 端押块", 409, 199, {
      size: 8.5,
      h: 16,
      px: 7,
      fill: rgba(pal.surface, dark ? 0.9 : 0.95),
      stroke: pal.token,
      color: pal.token,
    });

    // 3. 右侧：D 实例集群 (kv_consumer) (x: 558..846, y: 12..224)
    drawGlassPanel(ctx, 558, 12, 288, 212, pal, { r: 9, stroke: pal.token, lw: 1.5 });
    drawText(ctx, "D 实例 (kv_consumer)", 568, 27, { size: 10.5, weight: 800, color: pal.token });
    drawPill(ctx, "大 DP/EP · 带宽/并发", 836, 27, {
      align: "right",
      size: 8.5,
      h: 16,
      px: 6,
      fill: rgba(pal.token, dark ? 0.2 : 0.12),
      stroke: pal.token,
      color: pal.token,
    });

    // D 端正在稳态 Decode 的其他并发请求（零阻塞！）
    drawBox(ctx, 568, 42, 268, 48, {
      fill: rgba(pal.token, dark ? 0.16 : 0.09),
      stroke: pal.token,
      lw: 1.25,
      r: 6,
    });
    drawText(ctx, "在线并发解码批 (Req 1, Req 2)", 576, 55, { size: 9, weight: 800, color: pal.token });
    drawPill(ctx, "0 阻塞流畅解码", 828, 55, {
      align: "right",
      size: 8,
      h: 15,
      px: 5,
      fill: rgba(pal.token, dark ? 0.3 : 0.16),
      stroke: pal.token,
      color: pal.token,
    });
    // 匀速 Decode 脉冲块
    ctx.save();
    roundRectPath(ctx, 576, 66, 252, 18, 3);
    ctx.clip();
    var dOff = (t * 58) % 42;
    for (var dt = -1; dt < 7; dt++) {
      var dtx = 576 + dt * 42 + dOff;
      drawBox(ctx, dtx, 68, 30, 14, { fill: rgba(pal.token, dark ? 0.5 : 0.3), stroke: pal.token, r: 3 });
      drawText(ctx, "tok", dtx + 15, 75.5, { mono: true, size: 7.5, weight: 800, color: pal.ink, align: "center" });
    }
    ctx.restore();

    // Step ③ & ④ D 端独立预借目的块 + WAITING_FOR_REMOTE_KVS (排 0 token)
    var dReady = s4 > 0.85;
    drawBox(ctx, 568, 98, 268, 68, {
      fill: rgba(dReady ? pal.token : pal.kv, dark ? 0.15 : 0.08),
      stroke: s3 > 0.1 ? (dReady ? pal.token : pal.kv) : pal.line,
      lw: 1.4,
      r: 6,
    });
    drawText(ctx, "③ 预借目的块 D#3, D#5", 576, 111, { mono: true, size: 9, weight: 800, color: pal.ink });
    drawPill(ctx, s6 > 0.2 ? "RUNNING" : "WAITING_FOR_REMOTE_KVS", 828, 111, {
      align: "right",
      mono: true,
      size: 7.6,
      h: 15,
      px: 5,
      fill: rgba(s6 > 0.2 ? pal.token : pal.weight, dark ? 0.28 : 0.16),
      stroke: s6 > 0.2 ? pal.token : pal.weight,
      color: s6 > 0.2 ? pal.token : pal.weight,
    });

    // D#3, D#5 填充进度
    var dFill = clamp01(s4);
    drawBox(ctx, 576, 124, 72, 18, { fill: rgba(pal.sunken, 0.7), stroke: pal.kv, r: 3.5 });
    if (dFill > 0.02) drawBox(ctx, 577, 125, 70 * dFill, 16, { fill: rgba(pal.kv, dark ? 0.55 : 0.34), r: 3 });
    drawText(ctx, "D#3", 612, 133.5, { mono: true, size: 8.5, weight: 800, color: pal.ink, align: "center" });

    drawBox(ctx, 656, 124, 72, 18, { fill: rgba(pal.sunken, 0.7), stroke: pal.kv, r: 3.5 });
    if (dFill > 0.02) drawBox(ctx, 657, 125, 70 * dFill, 16, { fill: rgba(pal.kv, dark ? 0.55 : 0.34), r: 3 });
    drawText(ctx, "D#5", 692, 133.5, { mono: true, size: 8.5, weight: 800, color: pal.ink, align: "center" });

    drawText(ctx, "本步排 0 token", 782, 133.5, { mono: true, size: 8.5, weight: 800, color: pal.weight, align: "center" });
    drawText(ctx, "④ 后台线程异步 RDMA Batch Pull 直写 D#3, D#5", 576, 155, { size: 8.5, color: pal.kv, weight: 700 });

    // Step ⑥ 末位补算并汇入解码批
    drawBox(ctx, 568, 174, 268, 40, {
      fill: rgba(pal.token, s6 > 0.2 ? (dark ? 0.24 : 0.14) : 0.06),
      stroke: s6 > 0.2 ? pal.token : pal.line,
      lw: s6 > 0.2 ? 1.5 : 1,
      r: 5,
    });
    drawText(ctx, "⑥ 补算末位并汇入稳态解码批", 576, 188, { size: 9, weight: 800, color: s6 > 0.2 ? pal.token : pal.muted });
    drawText(ctx, "纯 Attn 退 1 格 / 线性混合状态直接续算", 576, 203, { size: 8.2, color: pal.ink2 });
  }

  function drawMiniRing4(ctx, cx, cy, rx, ry, t, pal) {
    var dark = pal.isDark;
    var pts = [
      [cx - rx, cy - ry],
      [cx + rx, cy - ry],
      [cx + rx, cy + ry],
      [cx - rx, cy + ry],
    ];
    ctx.save();
    ctx.strokeStyle = rgba(pal.comm, 0.55);
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.lineDashOffset = -t * 36;
    roundRectPath(ctx, cx - rx, cy - ry, rx * 2, ry * 2, 10);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // 环上 2 颗通信分组粒子
    var hop = (t * 1.4) % 4;
    for (var k = 0; k < 2; k++) {
      var u = (hop + k * 2) % 4;
      var si = Math.floor(u);
      var f = u - si;
      var a = pts[si];
      var b = pts[(si + 1) % 4];
      var px = lerp(a[0], b[0], f);
      var py = lerp(a[1], b[1], f);
      ctx.save();
      ctx.fillStyle = k === 0 ? pal.comm : pal.weight;
      ctx.beginPath();
      ctx.arc(px, py, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (var i = 0; i < 4; i++) {
      drawBox(ctx, pts[i][0] - 18, pts[i][1] - 8, 36, 16, {
        fill: rgba(pal.surface, dark ? 0.92 : 0.96),
        stroke: pal.comm,
        lw: 1.1,
        r: 4,
      });
      drawText(ctx, "N" + i, pts[i][0], pts[i][1] + 0.5, { mono: true, size: 8, weight: 800, color: pal.ink, align: "center" });
    }
  }

  function drawAct7Phase2(ctx, pal, p, t, expAlt) {
    var dark = pal.isDark;
    var pulse = 0.5 + 0.5 * Math.sin(t * 6);

    // 左半屏：混部 ITL 尖刺 vs PD 分离 D 池稳态波形 + ACLGraph & HCCL Ring (x: 14..482, y: 12..224)
    drawGlassPanel(ctx, 14, 12, 468, 212, pal, {
      r: 9,
      stroke: expAlt ? pal.accent : pal.token,
      lw: 1.45,
    });
    drawText(ctx, "单池混部尖刺 vs PD 分离 D 池稳态 (ITL)", 26, 27, { size: 10.5, weight: 800, color: pal.ink });
    drawPill(ctx, expAlt ? "聚焦：单池混部尖刺" : "聚焦：PD 分离稳态", 472, 27, {
      align: "right",
      size: 8.5,
      h: 16,
      px: 7,
      fill: rgba(expAlt ? pal.accent : pal.token, dark ? 0.24 : 0.14),
      stroke: expAlt ? pal.accent : pal.token,
      color: expAlt ? pal.accent : pal.token,
    });

    // 波形示波器区 (x: 48..468, y: 42..140)
    var gx = 52, gy = 44, gw = 416, gh = 92;
    drawBox(ctx, gx, gy, gw, gh, { fill: rgba(pal.sunken, dark ? 0.55 : 0.45), stroke: pal.line, r: 5 });
    drawText(ctx, "80ms", gx - 5, gy + 8, { mono: true, size: 8, color: pal.accent, align: "right" });
    drawText(ctx, "15ms", gx - 5, gy + gh - 16, { mono: true, size: 8, color: pal.token, align: "right" });

    ctx.save();
    roundRectPath(ctx, gx + 1, gy + 1, gw - 2, gh - 2, 4);
    ctx.clip();

    var numPts = 80;
    var dx = gw / (numPts - 1);
    var scroll = t * 14;
    var spikes = [18, 46, 70];

    // 曲线 1：传统混部 (红)
    ctx.beginPath();
    for (var i = 0; i < numPts; i++) {
      var x1 = gx + i * dx;
      var wx = i + scroll;
      var ms = 19 + Math.sin(wx * 0.6) * 2.2;
      for (var s = 0; s < spikes.length; s++) {
        var d = Math.abs((((wx - spikes[s]) % numPts) + numPts + numPts * 0.5) % numPts - numPts * 0.5);
        if (d < 3.6) {
          var f = Math.cos((d / 3.6) * Math.PI * 0.5);
          ms += f * f * 62;
        }
      }
      var y1 = gy + gh - (ms / 90) * gh;
      if (i === 0) ctx.moveTo(x1, y1);
      else ctx.lineTo(x1, y1);
    }
    ctx.strokeStyle = expAlt ? pal.accent : rgba(pal.accent, 0.55);
    ctx.lineWidth = expAlt ? 2.4 : 1.3;
    if (!expAlt) ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 曲线 2：PD 分离后 D 池 (青稳态直线)
    ctx.beginPath();
    for (var j = 0; j < numPts; j++) {
      var x2 = gx + j * dx;
      var ms2 = 14.8 + Math.sin((j + scroll) * 0.5) * 0.9;
      var y2 = gy + gh - (ms2 / 90) * gh;
      if (j === 0) ctx.moveTo(x2, y2);
      else ctx.lineTo(x2, y2);
    }
    ctx.strokeStyle = expAlt ? rgba(pal.token, 0.5) : pal.token;
    ctx.lineWidth = expAlt ? 1.5 : 2.5;
    ctx.stroke();
    ctx.restore();

    // 图例条
    drawBox(ctx, 60, 50, 10, 3, { fill: pal.accent, r: 1 });
    drawText(ctx, "单池混部：长请求插入致 ITL 飙升 5×", 75, 51.5, { size: 8.5, weight: 700, color: pal.accent });
    drawBox(ctx, 272, 50, 10, 3, { fill: pal.token, r: 1 });
    drawText(ctx, "PD 分离 D 池：TPOT/ITL 稳态 ~15ms", 287, 51.5, { size: 8.5, weight: 700, color: pal.token });

    // 底部 D 池稳态引擎：ACLGraph + HCCL Ring All-Reduce
    drawBox(ctx, 26, 146, 206, 68, {
      fill: rgba(pal.token, dark ? 0.14 : 0.08),
      stroke: pal.token,
      lw: 1.25,
      r: 6,
    });
    drawText(ctx, "ACLGraph 静态图回放", 36, 161, { size: 9.5, weight: 800, color: pal.token });
    drawPill(ctx, "FULL_DECODE_ONLY", 36, 181, {
      align: "left",
      mono: true,
      size: 8.5,
      h: 16,
      px: 6,
      fill: rgba(pal.token, dark ? 0.25 : 0.15),
      stroke: pal.token,
      color: pal.token,
    });
    drawText(ctx, "整步单次下发 · 消除宿主调度抖动", 36, 202, { size: 8.2, color: pal.muted });

    drawBox(ctx, 244, 146, 224, 68, {
      fill: rgba(pal.comm, dark ? 0.13 : 0.07),
      stroke: pal.comm,
      lw: 1.25,
      r: 6,
    });
    drawText(ctx, "HCCL Ring All-Reduce", 254, 161, { mono: true, size: 9, weight: 800, color: pal.comm });
    drawText(ctx, "Reduce-Scatter", 254, 181, { mono: true, size: 8.2, color: pal.ink });
    drawText(ctx, "+ All-Gather", 254, 198, { mono: true, size: 8.2, color: pal.weight });
    drawMiniRing4(ctx, 412, 180, 34, 17, t, pal);

    // 右半屏：真实昇腾 PD 分离工程收益边界判据卡 (x: 494..846, y: 12..224)
    drawGlassPanel(ctx, 494, 12, 352, 212, pal, { r: 9 });
    drawText(ctx, "昇腾 PD 分离 · 工程收益边界判据", 508, 27, { size: 10.5, weight: 800, color: pal.ink });
    drawPill(ctx, "避免盲目拆池", 836, 27, {
      align: "right",
      size: 8.5,
      h: 16,
      px: 6,
      fill: rgba(pal.weight, dark ? 0.22 : 0.12),
      stroke: pal.weight,
      color: pal.weight,
    });

    var activeCard = p < 0.34 ? 0 : p < 0.67 ? 1 : 2;
    var cards = [
      {
        title: "① 短输入无混部尖刺场景",
        line1: "P 池易长期空转，利用率反降",
        line2: "额外付出双边押块 + RDMA 两跳开销",
        col: pal.weight,
      },
      {
        title: "② D 端误配 --enforce-eager",
        line1: "关闭 ACLGraph 静态图捕获回放",
        line2: "每步 Decode 宿主下发延迟持续劣化",
        col: pal.accent,
      },
      {
        title: "③ 小规模双机硬拆 1P1D",
        line1: "MoE 专家并行被迫 EP16 → EP8 缩水",
        line2: "丢失 MC2 通信计算融合，吞吐反蚀",
        col: pal.comm,
      },
    ];

    for (var ci = 0; ci < 3; ci++) {
      var cd = cards[ci];
      var cy = 44 + ci * 58;
      var hi = ci === activeCard;
      drawBox(ctx, 506, cy, 328, 50, {
        fill: rgba(cd.col, dark ? (hi ? 0.2 + 0.04 * pulse : 0.1) : (hi ? 0.12 + 0.03 * pulse : 0.06)),
        stroke: hi ? cd.col : rgba(cd.col, 0.5),
        lw: hi ? 1.7 : 1.05,
        r: 6,
      });
      drawText(ctx, cd.title, 518, cy + 14, { size: 9.5, weight: 800, color: cd.col });
      drawText(ctx, cd.line1, 518, cy + 29, { size: 8.5, weight: 600, color: pal.ink });
      drawText(ctx, cd.line2, 518, cy + 42, { size: 8.2, color: pal.muted });
    }
  }

  // ==========================================================================
  // 第八幕：NPUWorker 冷启动显存账本、录图首错 OOM 与级联排障
  // ==========================================================================
  var ACT8_PHASES = [
    {
      title: "NPUWorker 冷启动显存画像 (可见 60.96 GiB)",
      label: "显存预算",
      caption: "从可用预算里扣除权重和运行时等开销，剩余空间才能分给缓存。",
      subtitle: "标称 64 GiB NPU 进程可见 60.96 GiB：依次计入 CANN/HCCL 运行时、模型权重、Profile Run 预热激活峰值，再按 (60.96×u - 非KV峰值) 切分物理 KV 块池",
    },
    {
      title: "ACLGraph 图捕获首错 EZ9999 与全组 EI0002 级联超时",
      label: "定位首错",
      caption: "先看最早出错的卡。其他卡的通信超时可能是它引起的连锁反应。",
      subtitle: "ACLGraph 静态图捕获额外申请显存：Rank 3 余量不足触发首错 CANN EZ9999 中止，集合通信环断联致 Rank 0~2 在 All-Reduce 同步点刷屏次生超时 EI0002",
    },
    {
      title: "按最后正常点定位首错 Rank 与安全水位调优",
      label: "恢复服务",
      caption: "在这个案例中，调低显存利用率上限，为图捕获留出额外空间。",
      subtitle: "按最早报错时间戳锁定 Rank 3 录图阶段首错，回调 --gpu-memory-utilization 0.92→0.85（或收敛捕获档位）为 ACLGraph 留足预算，四卡恢复稳态服务",
    },
  ];

  function renderAct8(ctx, stageBox, phaseIdx, p, t, theme, palIn, opts) {
    var pal = beginStage(ctx, stageBox, theme, palIn);
    var phase = Math.max(0, Math.min(2, phaseIdx || 0));
    var prog = clamp01(p || 0);
    var time = t || 0;
    var expAlt = resolveExpAlt(opts, stageBox, palIn);
    if (phase === 0) drawAct8Phase0(ctx, pal, prog, time, expAlt);
    else if (phase === 1) drawAct8Phase1(ctx, pal, prog, time, expAlt);
    else drawAct8Phase2(ctx, pal, prog, time, expAlt);
    ctx.restore();
  }

  function drawAct8Phase0(ctx, pal, p, t, expAlt) {
    var dark = pal.isDark;
    var util = expAlt ? 0.85 : 0.92;
    var barX = 158, barY = 26, barW = 248, barH = 190; // 0..64 GiB
    var pxPerGiB = barH / 64;
    var yOf = function (g) { return barY + barH - g * pxPerGiB; };

    // 左侧：NPUWorker HBM 地址账本柱状图 (x: 16..442, y: 12..224)
    drawGlassPanel(ctx, 16, 12, 426, 212, pal, { r: 9 });

    var ticks = [
      { g: 64, lbl: "标称 64 GiB", col: pal.muted },
      { g: 60.96, lbl: "可见 60.96", col: pal.accent },
      { g: 40, lbl: "40 GiB", col: pal.muted },
      { g: 20, lbl: "20 GiB", col: pal.muted },
      { g: 0, lbl: "0 GiB", col: pal.muted },
    ];
    for (var ti = 0; ti < ticks.length; ti++) {
      var tk = ticks[ti];
      var ty = yOf(tk.g);
      ctx.save();
      ctx.strokeStyle = tk.col;
      ctx.lineWidth = tk.g === 60.96 ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(barX - 9, ty); ctx.lineTo(barX, ty);
      ctx.stroke();
      ctx.restore();
      drawText(ctx, tk.lbl, barX - 13, ty + (tk.g === 64 ? -4 : tk.g === 60.96 ? 4 : 0), {
        mono: tk.g !== 64,
        size: tk.g === 60.96 ? 9.5 : 8.5,
        weight: tk.g === 60.96 ? 800 : 600,
        color: tk.col,
        align: "right",
      });
    }

    drawBox(ctx, barX, barY, barW, barH, {
      fill: rgba(pal.sunken, dark ? 0.55 : 0.45),
      stroke: pal.lineStrong,
      lw: 1.5,
      r: 6,
    });

    // 顶部不可见系统保留区 (60.96..64)
    var ceilY = yOf(60.96);
    drawHatchRect(ctx, barX + 2, barY + 2, barW - 4, ceilY - barY - 2, rgba(pal.muted, 0.14), rgba(pal.muted, 0.35), null, 4, 5);

    // 冷启动四阶段显存演化
    var f1 = easeOutCubic(seg(p, 0.0, 0.18));
    var f2 = easeOutCubic(seg(p, 0.16, 0.40));
    var profUp = easeOutCubic(seg(p, 0.38, 0.54));
    var profDown = easeInOutCubic(seg(p, 0.54, 0.68));
    var f4 = easeOutCubic(seg(p, 0.62, 0.94));

    var g1 = 5.2 * (0.35 + 0.65 * f1); // CANN/HCCL 运行时
    var g2 = 28.0 * f2;                // 模型权重常驻
    var g3 = 13.4 * profUp - 9.0 * profDown; // Profile Run 探峰 13.4 -> 回落 4.4
    var targetTotal = 60.96 * util;
    var kvTarget = Math.max(8, targetTotal - (5.2 + 28.0 + 4.4));
    var g4 = kvTarget * f4;

    var drawSeg = function (gStart, gSpan, col, label) {
      if (gSpan <= 0.3) return;
      var yTop = yOf(gStart + gSpan);
      var yBot = yOf(gStart);
      var h = yBot - yTop;
      drawBox(ctx, barX + 3, yTop, barW - 6, h, {
        fill: rgba(col, dark ? 0.52 : 0.32),
        stroke: col,
        lw: 1.15,
        r: 3,
      });
      if (h >= 12) {
        drawText(ctx, label, barX + barW / 2, yTop + h / 2 + 0.5, {
          size: 9.5,
          weight: 800,
          color: pal.ink,
          align: "center",
        });
      }
    };

    var curTotal = g1 + g2 + g3 + g4;
    drawSeg(0, g1, pal.muted, "① CANN / HCCL 运行时");
    drawSeg(g1, g2, pal.weight, "② 模型权重常驻 (28.0 GiB)");
    drawSeg(g1 + g2, g3, pal.comm, profDown < 0.3 ? "③ Profile Run 激活峰值" : "③ 非KV常驻开销");
    drawSeg(g1 + g2 + g3, g4, pal.kv, "④ 物理 KV Cache 块池 (u=" + util.toFixed(2) + ")");

    // Profile Run 实测峰值虚线标记
    if (profUp > 0.35) {
      var peakY = yOf(5.2 + 28.0 + 13.4);
      ctx.save();
      ctx.strokeStyle = pal.comm;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(barX + 2, peakY); ctx.lineTo(barX + barW - 2, peakY);
      ctx.stroke();
      ctx.restore();
    }

    // 60.96 GiB 红线
    ctx.save();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(barX - 5, ceilY); ctx.lineTo(barX + barW + 8, ceilY);
    ctx.stroke();
    ctx.restore();

    // 余量指示标尺
    if (f4 > 0.7) {
      var remGiB = Math.max(0, 60.96 - curTotal);
      var remTop = ceilY + 2;
      var remBot = yOf(curTotal) - 2;
      if (remBot > remTop + 6) {
        drawText(ctx, "余量 " + remGiB.toFixed(1) + " GiB", barX + barW / 2, (remTop + remBot) / 2, {
          mono: true,
          size: 8.5,
          weight: 800,
          color: expAlt ? pal.token : pal.accent,
          align: "center",
        });
      }
    }

    // 右侧：显存反算公式与阶段账本 (x: 456..846, y: 12..224)
    drawGlassPanel(ctx, 456, 12, 390, 212, pal, { r: 9 });
    drawText(ctx, "NPUWorker 显存账本 (进程可见 60.96 GiB)", 470, 28, { size: 10.5, weight: 800, color: pal.ink });

    var warnHigh = !expAlt && f4 > 0.65;
    drawBox(ctx, 470, 42, 362, 52, {
      fill: rgba(warnHigh ? pal.accent : (expAlt ? pal.token : pal.kv), dark ? 0.16 : 0.09),
      stroke: warnHigh ? pal.accent : (expAlt ? pal.token : pal.kv),
      lw: 1.45,
      r: 7,
    });
    drawText(ctx, curTotal.toFixed(1) + " / 60.96 GiB  (u=" + util.toFixed(2) + ")", 651, 61, {
      mono: true,
      size: 16,
      weight: 800,
      color: warnHigh ? pal.accent : (expAlt ? pal.token : pal.ink),
      align: "center",
    });
    drawText(ctx, warnHigh ? "⚠ u=0.92 仅剩极窄余量，ACLGraph 捕获易 OOM" : expAlt ? "✓ u=0.85 为 ACLGraph 预留充足安全预算" : "冷启动逐阶段实测与切分 KV 池...", 651, 82, {
      size: 9,
      weight: 700,
      color: warnHigh ? pal.accent : (expAlt ? pal.token : pal.muted),
      align: "center",
    });

    // 反算公式条
    drawBox(ctx, 470, 102, 362, 26, {
      fill: rgba(pal.sunken, dark ? 0.68 : 0.6),
      stroke: pal.lineStrong,
      r: 5,
    });
    drawText(ctx, "KV_Pool = 60.96 × utilization − NonKV_Peak", 651, 115.5, {
      mono: true,
      size: 9.5,
      weight: 800,
      color: pal.kv,
      align: "center",
    });

    // 2×2 冷启动阶段卡
    var steps = [
      { t: "① CANN / HCCL 运行时", c: pal.muted, on: f1 > 0.05, x: 470, y: 138 },
      { t: "② 模型权重常驻", c: pal.weight, on: f2 > 0.05, x: 656, y: 138 },
      { t: "③ Profile Run 实测峰值", c: pal.comm, on: profUp > 0.05, x: 470, y: 180 },
      { t: "④ 反算物理 KV 块池", c: pal.kv, on: f4 > 0.05, x: 656, y: 180 },
    ];
    for (var si = 0; si < steps.length; si++) {
      var st = steps[si];
      drawBox(ctx, st.x, st.y, 176, 34, {
        fill: st.on ? rgba(st.c, dark ? 0.2 : 0.11) : rgba(pal.surface, 0.3),
        stroke: st.on ? st.c : pal.line,
        lw: st.on ? 1.4 : 1,
        r: 5,
      });
      drawBox(ctx, st.x + 10, st.y + 11, 10, 10, { fill: st.c, r: 2.5 });
      drawText(ctx, st.t, st.x + 26, st.y + 17.5, { size: 9.5, weight: 700, color: st.on ? pal.ink : pal.muted });
    }
  }

  function drawAct8Phase1(ctx, pal, p, t, expAlt) {
    var dark = pal.isDark;
    var dropP = easeInOutCubic(seg(p, 0.02, 0.30));
    var oomP = seg(p, 0.28, 0.60);
    var breakP = seg(p, 0.42, 0.70);
    var timeoutP = seg(p, 0.56, 0.88);
    var pulse = 0.5 + 0.5 * Math.sin(t * 8);

    var cardW = 190, cardGap = 16, startX = 24, cardY = 56, cardH = 166, busY = 28;
    var safeMode = expAlt;

    // 顶部 HCCL 集合通信环总线
    ctx.save();
    ctx.strokeStyle = safeMode ? pal.token : (timeoutP > 0.2 ? pal.weight : pal.comm);
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(startX + cardW / 2, cardY);
    ctx.lineTo(startX + cardW / 2, busY);
    if (safeMode || breakP <= 0.1) {
      ctx.lineTo(startX + 3 * (cardW + cardGap) + cardW / 2, busY);
      ctx.lineTo(startX + 3 * (cardW + cardGap) + cardW / 2, cardY);
    } else {
      ctx.lineTo(startX + 2 * (cardW + cardGap) + cardW / 2 + 54, busY);
    }
    ctx.moveTo(startX + 1 * (cardW + cardGap) + cardW / 2, cardY);
    ctx.lineTo(startX + 1 * (cardW + cardGap) + cardW / 2, busY);
    ctx.moveTo(startX + 2 * (cardW + cardGap) + cardW / 2, cardY);
    ctx.lineTo(startX + 2 * (cardW + cardGap) + cardW / 2, busY);
    ctx.stroke();

    if (!safeMode && breakP > 0.1) {
      var snapX = startX + 3 * (cardW + cardGap) - 8;
      ctx.strokeStyle = pal.accent;
      ctx.beginPath();
      ctx.moveTo(snapX + 14, busY);
      ctx.lineTo(startX + 3 * (cardW + cardGap) + cardW / 2, busY);
      ctx.lineTo(startX + 3 * (cardW + cardGap) + cardW / 2, cardY);
      ctx.stroke();
      ctx.restore();
      drawSparks(ctx, snapX + 5, busY, t * 4.5, pal.accent, 8, 16);
      drawPill(ctx, "× Rank 3 集合通信断联", snapX - 6, 14, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: pal.accent,
        color: "#fff",
      });
    } else {
      ctx.restore();
      drawText(ctx, safeMode ? "HCCL All-Reduce 集合通信环 · u=0.85 全部正常同步 ✓" : "HCCL All-Reduce 集合通信同步链路", 430, 15, {
        size: 10,
        weight: 800,
        color: safeMode ? pal.token : pal.comm,
        align: "center",
      });
    }

    // 4 卡 Rank 0 ~ Rank 3
    for (var r = 0; r < 4; r++) {
      var rx = startX + r * (cardW + cardGap);
      var isR3 = r === 3;
      var oom = !safeMode && isR3 && oomP > 0.05;
      var stalled = !safeMode && !isR3 && timeoutP > 0.15;

      var borderCol = safeMode ? pal.token : (oom ? pal.accent : stalled ? pal.weight : pal.lineStrong);
      drawGlassPanel(ctx, rx, cardY, cardW, cardH, pal, {
        r: 9,
        fill: oom
          ? rgba(pal.accent, dark ? 0.18 + 0.06 * pulse : 0.1 + 0.04 * pulse)
          : stalled
            ? rgba(pal.weight, dark ? 0.13 : 0.07)
            : safeMode
              ? rgba(pal.token, dark ? 0.12 : 0.06)
              : rgba(pal.surface, dark ? 0.62 : 0.68),
        stroke: borderCol,
        lw: oom ? 2 : 1.35,
      });

      drawText(ctx, "Rank " + r, rx + 12, cardY + 15, { mono: true, size: 11.5, weight: 800, color: pal.ink });
      drawText(ctx, safeMode ? "u=0.85" : "u=0.92", rx + cardW - 12, cardY + 15, {
        mono: true,
        size: 9,
        weight: 700,
        color: safeMode ? pal.token : pal.muted,
        align: "right",
      });

      // HBM 显存柱
      var mx = rx + 16, my = cardY + 28, mw = cardW - 32, mh = 76;
      drawBox(ctx, mx, my, mw, mh, { fill: rgba(pal.sunken, dark ? 0.55 : 0.45), stroke: pal.lineStrong, lw: 1.1, r: 4 });

      // 已有占用 (权重 + KV Pool)
      var usedH = safeMode ? 44 : 58;
      var usedTop = my + mh - 2 - usedH;
      drawBox(ctx, mx + 2, usedTop, mw - 4, usedH, {
        fill: rgba(pal.kv, dark ? 0.42 : 0.25),
        stroke: pal.kv,
        r: 3,
      });
      drawText(ctx, safeMode ? "权重 + KV (0.85)" : "权重 + KV (0.92)", mx + mw / 2, usedTop + usedH / 2, {
        size: 8.5,
        weight: 700,
        color: pal.ink,
        align: "center",
      });

      // ACLGraph 静态图捕获申请块
      var graphH = isR3 && !safeMode ? 22 : 14;
      var gy = lerp(my - 22, usedTop - graphH - 1, dropP);
      drawBox(ctx, mx + 4, gy, mw - 8, graphH, {
        fill: rgba(oom ? pal.accent : (safeMode ? pal.token : pal.comm), dark ? 0.72 : 0.48),
        stroke: oom ? pal.accent : (safeMode ? pal.token : pal.comm),
        lw: 1.25,
        r: 3,
      });
      drawText(ctx, "ACLGraph 捕获", mx + mw / 2, gy + graphH / 2 + 0.5, {
        size: 8.5,
        weight: 800,
        color: "#ffffff",
        align: "center",
      });

      // 60.96 GiB 上限线
      ctx.save();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(mx - 4, my + 2); ctx.lineTo(mx + mw + 4, my + 2);
      ctx.stroke();
      ctx.restore();

      // 底部诊断状态
      if (safeMode) {
        drawPill(ctx, "● 录图完成 · 同步通过 ✓", rx + cardW / 2, cardY + 138, {
          size: 9,
          h: 22,
          px: 8,
          r: 5,
          fill: rgba(pal.token, dark ? 0.24 : 0.14),
          stroke: pal.token,
          color: pal.token,
        });
      } else if (oom) {
        drawShockwave(ctx, mx + mw / 2, my + 2, 42, oomP, pal.accent);
        drawPill(ctx, "首错根因: CANN EZ9999", rx + cardW / 2, cardY + 128, {
          mono: true,
          size: 8.8,
          h: 21,
          px: 7,
          r: 5,
          fill: pal.accent,
          color: "#fff",
        });
        drawText(ctx, "T+0.00s · 显存耗尽进程中止", rx + cardW / 2, cardY + 150, {
          mono: true,
          size: 8,
          weight: 700,
          color: pal.accent,
          align: "center",
        });
      } else {
        var spX = rx + 26, spY = cardY + 132;
        var spinAng = stalled ? 0.8 : t * 6.5;
        ctx.save();
        ctx.strokeStyle = stalled ? pal.weight : pal.token;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(spX, spY, 8, spinAng, spinAng + Math.PI * 1.4);
        ctx.stroke();
        ctx.restore();

        if (stalled) {
          drawPill(ctx, "次生表象: EI0002 超时", rx + 112, cardY + 128, {
            mono: true,
            size: 8.4,
            h: 20,
            px: 6,
            r: 4,
            fill: rgba(pal.weight, dark ? 0.26 : 0.15),
            stroke: pal.weight,
            color: pal.weight,
          });
          drawText(ctx, "T+120s · All-Reduce 苦等", rx + 112, cardY + 150, {
            mono: true,
            size: 7.8,
            color: pal.muted,
            align: "center",
          });
        } else {
          drawText(ctx, "All-Reduce 同步等待...", rx + 46, cardY + 132, { size: 9, color: pal.muted });
        }
      }
    }
  }

  function drawAct8Phase2(ctx, pal, p, t, expAlt) {
    var dark = pal.isDark;
    var lockP = easeInOutCubic(seg(p, 0.0, 0.34));
    var dialP = expAlt ? 1 : easeInOutCubic(seg(p, 0.30, 0.78));
    var readyP = expAlt ? 1 : seg(p, 0.76, 1.0);
    var pulse = 0.5 + 0.5 * Math.sin(t * 5.5);

    // 左侧：日志时间戳溯源 + 四卡安全水位收敛 (x: 14..574, y: 12..224)
    drawGlassPanel(ctx, 14, 12, 560, 212, pal, { r: 9 });

    // 顶部最早报错时间戳溯源轴
    drawBox(ctx, 26, 22, 536, 30, {
      fill: rgba(pal.sunken, dark ? 0.62 : 0.55),
      stroke: pal.line,
      r: 5,
    });
    drawText(ctx, "日志溯源:", 36, 37, { size: 9, weight: 800, color: pal.ink });
    drawPill(ctx, "T+0.00s Rank 3 · EZ9999 (首错)", 174, 37, {
      mono: true,
      size: 8.3,
      h: 18,
      px: 6,
      fill: rgba(pal.accent, dark ? 0.26 : 0.14),
      stroke: pal.accent,
      color: pal.accent,
    });
    drawLineArrow(ctx, 266, 37, 306, 37, pal.muted, { lw: 1.4, arrowSize: 4.5 });
    drawPill(ctx, "T+120s Rank 0~2 · EI0002 (次生)", 424, 37, {
      mono: true,
      size: 8.3,
      h: 18,
      px: 6,
      fill: rgba(pal.weight, dark ? 0.2 : 0.12),
      stroke: pal.weight,
      color: pal.weight,
    });

    // 4 卡水位回调至安全预算
    var cW = 124, cGap = 13, cStartX = 26, cY = 62, cH = 152;
    var healed = dialP > 0.55;

    for (var r = 0; r < 4; r++) {
      var rx = cStartX + r * (cW + cGap);
      var isReady = readyP > 0.1;
      drawBox(ctx, rx, cY, cW, cH, {
        fill: isReady
          ? rgba(pal.token, dark ? 0.15 + 0.04 * pulse : 0.08 + 0.03 * pulse)
          : rgba(pal.surface, dark ? 0.55 : 0.72),
        stroke: isReady ? pal.token : (r === 3 && !healed ? pal.accent : pal.lineStrong),
        lw: isReady ? 1.7 : 1.15,
        r: 7,
      });
      drawText(ctx, "Rank " + r, rx + 10, cY + 14, { mono: true, size: 10.5, weight: 800, color: pal.ink });

      ctx.save();
      ctx.fillStyle = isReady ? pal.token : (r === 3 && !healed ? pal.accent : pal.weight);
      ctx.beginPath();
      ctx.arc(rx + cW - 13, cY + 14, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // HBM 分配条
      var mx = rx + 14, my = cY + 26, mw = cW - 28, mh = 86;
      drawBox(ctx, mx, my, mw, mh, { fill: rgba(pal.sunken, dark ? 0.55 : 0.45), stroke: pal.lineStrong, lw: 1.1, r: 4 });

      var kvH = lerp(60, 42, dialP);
      var kvTop = my + mh - 2 - kvH;
      drawBox(ctx, mx + 2, kvTop, mw - 4, kvH, {
        fill: rgba(pal.kv, dark ? 0.44 : 0.25),
        stroke: pal.kv,
        r: 2.5,
      });

      var gH = 15;
      var gTop = kvTop - gH - 2;
      drawBox(ctx, mx + 3, gTop, mw - 6, gH, {
        fill: rgba(healed ? pal.token : pal.comm, dark ? 0.58 : 0.36),
        stroke: healed ? pal.token : pal.comm,
        r: 2.5,
      });
      drawText(ctx, "ACLGraph", mx + mw / 2, gTop + gH / 2 + 0.5, { mono: true, size: 8, weight: 800, color: pal.ink, align: "center" });

      // 60.96 红线
      ctx.save();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(mx - 3, my + 3); ctx.lineTo(mx + mw + 3, my + 3);
      ctx.stroke();
      ctx.restore();

      if (healed) {
        drawText(ctx, "安全余量 ✓", mx + mw / 2, my + 14, { size: 8.2, weight: 700, color: pal.token, align: "center" });
      }

      drawPill(ctx, isReady ? "● 稳态服务" : "调整预算...", rx + cW / 2, cY + 134, {
        size: 9,
        h: 18,
        px: 7,
        r: 4,
        fill: rgba(isReady ? pal.token : pal.muted, dark ? 0.22 : 0.12),
        stroke: isReady ? pal.token : pal.line,
        color: isReady ? pal.token : pal.muted,
      });
    }

    // 定位首错 Rank 3 的光学准星 (p < 0.5)
    if (!expAlt && p < 0.52) {
      var retX = lerp(cStartX + cW / 2, cStartX + 3 * (cW + cGap) + cW / 2, lockP);
      var retY = lerp(cY + 10, cY + 38, lockP);
      ctx.save();
      ctx.globalAlpha = p < 0.38 ? 1 : 1 - seg(p, 0.38, 0.52);
      ctx.translate(retX, retY);
      ctx.rotate(t * 1.3);
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.moveTo(-24, 0); ctx.lineTo(-11, 0);
      ctx.moveTo(11, 0); ctx.lineTo(24, 0);
      ctx.moveTo(0, -24); ctx.lineTo(0, -11);
      ctx.moveTo(0, 11); ctx.lineTo(0, 24);
      ctx.stroke();
      ctx.restore();
    }

    // 右侧：--gpu-memory-utilization 安全水位仪表 (x: 586..846, y: 12..224)
    drawGlassPanel(ctx, 586, 12, 260, 212, pal, {
      r: 9,
      stroke: dialP > 0.6 ? pal.token : pal.accent,
      lw: 1.5,
    });
    drawText(ctx, "--gpu-memory-utilization", 716, 28, { mono: true, size: 10, weight: 800, color: pal.ink, align: "center" });

    var kx = 716, ky = 108, kR = 50;
    ctx.save();
    ctx.lineWidth = 7.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(kx, ky, kR + 9, Math.PI * 0.82, Math.PI * 1.68);
    ctx.strokeStyle = rgba(pal.token, dark ? 0.55 : 0.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(kx, ky, kR + 9, Math.PI * 1.72, Math.PI * 2.18);
    ctx.strokeStyle = rgba(pal.accent, dark ? 0.78 : 0.65);
    ctx.stroke();
    ctx.restore();

    drawText(ctx, "0.85", kx - 46, ky - 44, { mono: true, size: 10, weight: 800, color: pal.token, align: "center" });
    drawText(ctx, "0.92", kx + 52, ky - 26, { mono: true, size: 10, weight: 800, color: pal.accent, align: "center" });

    var curVal = lerp(0.92, 0.85, dialP);
    var ptrAng = lerp(-0.28, -1.92, dialP);

    ctx.save();
    var dialGrad = ctx.createRadialGradient(kx - 12, ky - 12, 4, kx, ky, kR);
    dialGrad.addColorStop(0, dark ? "#434f66" : "#ffffff");
    dialGrad.addColorStop(0.65, dark ? "#232a38" : "#d8d5cc");
    dialGrad.addColorStop(1, dark ? "#141822" : "#b4b0a4");
    ctx.fillStyle = dialGrad;
    ctx.beginPath();
    ctx.arc(kx, ky, kR - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = dialP > 0.6 ? pal.token : pal.accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.strokeStyle = dialP > 0.6 ? pal.token : pal.accent;
    ctx.lineWidth = 3.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(kx + Math.cos(ptrAng) * 14, ky + Math.sin(ptrAng) * 14);
    ctx.lineTo(kx + Math.cos(ptrAng) * (kR - 10), ky + Math.sin(ptrAng) * (kR - 10));
    ctx.stroke();
    ctx.restore();

    drawText(ctx, curVal.toFixed(2), kx, ky + 1, {
      mono: true,
      size: 15,
      weight: 800,
      color: dialP > 0.6 ? pal.token : pal.accent,
      align: "center",
    });

    drawText(ctx, "或收敛 ACLGraph 捕获 batch 档位", kx, 178, { size: 8.5, color: pal.muted, align: "center" });
    drawPill(ctx, dialP > 0.75 ? "0.85 安全水位 · 四卡稳态就绪 ✓" : "回调水位 0.92 → 0.85", kx, 202, {
      size: 9.5,
      weight: 800,
      h: 21,
      px: 9,
      fill: rgba(dialP > 0.75 ? pal.token : pal.weight, dark ? 0.24 : 0.14),
      stroke: dialP > 0.75 ? pal.token : pal.weight,
      color: dialP > 0.75 ? pal.token : pal.weight,
    });
  }

  // ==========================================================================
  // 挂载至全局命名空间 PJ.SkyCinema5To8
  // ==========================================================================
  
  PJ.SkyCinema5To8 = {
    5: {
      phases: ACT5_PHASES,
      toggleLabel: "对比：混部 Chunked Prefill 毛刺",
      render: renderAct5,
    },
    6: {
      phases: ACT6_PHASES,
      toggleLabel: "切换：串行气泡 vs 双缓冲重叠",
      render: renderAct6,
    },
    7: {
      phases: ACT7_PHASES,
      toggleLabel: "对比：单池混部尖刺 vs PD分离稳态",
      render: renderAct7,
    },
    8: {
      phases: ACT8_PHASES,
      toggleLabel: "实验：u=0.92 爆仓 vs u=0.85 稳态",
      render: renderAct8,
    },
  };
}
