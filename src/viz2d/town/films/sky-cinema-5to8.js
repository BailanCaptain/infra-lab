import { w8a8OpsUs, w8a8TotalUs } from "../operatorSample";
import { fontMono, fontCn as fontZh, instrument } from "./cinema-art.js";
import { operatorTiming, retry, startup } from "./cinema-examples.js";
import { makeFilm } from "./workshop-drawing.js";
import { parallel } from "./workshop-parallel.js";
import { batch, bottleneckIntro, verification } from "./workshop-story.js";

export function registerSkyCinema5To8(PJ) {
  function rgba(color, a) {
    const alpha = a < 0 ? 0 : a > 1 ? 1 : a;
    if (!color || typeof color !== "string") return `rgba(128,128,128,${alpha.toFixed(3)})`;
    const c = color.trim();
    if (c[0] === "#") {
      let h = c.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      const n = parseInt(h.slice(0, 6), 16);
      if (Number.isNaN(n)) return `rgba(128,128,128,${alpha.toFixed(3)})`;
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha.toFixed(3)})`;
    }
    const m = c.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
    if (m) return `rgba(${m[1]},${m[2]},${m[3]},${alpha.toFixed(3)})`;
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
    const u = clamp01(x);
    return 1 - (1 - u) ** 3;
  }

  function easeInOutCubic(x) {
    const u = clamp01(x);
    return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
  }

  function easeOutBack(x) {
    const u = clamp01(x);
    const c1 = 1.45;
    return 1 + (c1 + 1) * (u - 1) ** 3 + c1 * (u - 1) ** 2;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.max(0, Math.min(r || 0, 2.5, Math.min(w, h) * 0.5));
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

  function drawBox(ctx, x, y, w, h, opts) {
    const o = opts || {};
    ctx.save();
    roundRectPath(ctx, x, y, w, h, o.r != null ? o.r : 2.2);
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
    const step = sp || 6.5;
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
    for (let d = -h; d < w + h; d += step) {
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
    const o = opts || {};
    ctx.save();
    ctx.font = o.mono ? fontMono(o.size || 10.5, o.weight) : fontZh(o.size || 11, o.weight);
    ctx.fillStyle = o.color || "#111";
    ctx.textAlign = o.align || "left";
    ctx.textBaseline = o.baseline || "middle";
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function drawPill(ctx, text, cx, cy, opts) {
    const o = opts || {};
    ctx.save();
    ctx.font = o.mono ? fontMono(o.size || 9.5, o.weight || 700) : fontZh(o.size || 9.5, o.weight || 700);
    const tw = ctx.measureText(text).width;
    const px = o.px != null ? o.px : 7;
    const h = o.h || 17;
    const w = o.w || tw + px * 2;
    const x = o.align === "left" ? cx : o.align === "right" ? cx - w : cx - w / 2;
    const y = cy - h / 2;
    drawBox(ctx, x, y, w, h, {
      fill: o.fill,
      stroke: o.stroke,
      lw: o.lw || 1.05,
      r: o.r != null ? o.r : 2.1,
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
    const sz = size || 5.2;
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
    const m = 1 - u;
    return [
      m * m * m * p0[0] + 3 * m * m * u * c1[0] + 3 * m * u * u * c2[0] + u * u * u * p3[0],
      m * m * m * p0[1] + 3 * m * m * u * c1[1] + 3 * m * u * u * c2[1] + u * u * u * p3[1],
    ];
  }

  function drawBezierGuide(ctx, p0, c1, c2, p3, color, opts) {
    const o = opts || {};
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
      const ang = Math.atan2(p3[1] - c2[1], p3[0] - c2[0]);
      drawArrowHead(ctx, p3[0], p3[1], ang, o.arrowSize || 5.5, color);
    }

    if (o.packetT != null && o.packetT >= 0 && o.packetT <= 1) {
      const pt = cubicPoint(p0, c1, c2, p3, o.packetT);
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
    const o = opts || {};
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
      const ang = Math.atan2(y1 - y0, x1 - x0);
      drawArrowHead(ctx, x1, y1, ang, o.arrowSize || 5.2, color);
    }
    if (o.packetT != null && o.packetT >= 0 && o.packetT <= 1) {
      const px = lerp(x0, x1, o.packetT);
      const py = lerp(y0, y1, o.packetT);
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
    for (let k = 0; k < 2; k++) {
      const u = clamp01(prog * 1.25 - k * 0.22);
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
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + seed * 1.9;
      const dist = (0.3 + 0.7 * ((Math.sin(seed * 7 + i * 2.3) + 1) * 0.5)) * radius;
      const sx = cx + Math.cos(ang) * dist;
      const sy = cy + Math.sin(ang) * dist;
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
  const scheduler = makeFilm([
    {
      title: "连续分配碰上外部碎片",
      label: "显存碎片",
      caption: "即使空闲总量足够，请求也可能找不到一段足够大的连续空间。",
      subtitle:
        "对照用的连续分配器有 20 个槽位。A、B、D 占 6 个，把剩余空间隔成 5、5、4 三段。虽然总计有 14 个空槽，但没有一段能连续放下 7 个。分页方案可用块表连接不相邻的物理块。",
      draw: (d, p, t) => drawAct5Phase0(d.c, d.P, p, t),
    },
    {
      title: "PagedAttention 块表与本地 Prefix Caching 零拷贝共享",
      label: "分页共享",
      caption: "块表把逻辑位置映射到物理块，相同前缀可以复用已经算好的块。",
      subtitle:
        "示例块长为 128 个词元。两条请求在同一缓存池、相同模型和缓存条件下共享已算好的 256 个前缀词元。两块的引用计数各从 1 变为 2，后缀另分配。实际块长取决于平台与配置。",
      draw: (d, p, t) => drawAct5Phase1(d.c, d.P, p, t),
    },
    {
      title: "请求 B 刚结束，D 就能进来吗？",
      label: "连续批处理",
      caption: "调度器在每步之间重新看预算。B 退出后，D 补进空位，C 继续输出。",
      subtitle:
        "看另一批请求。B 结束，归还独占块。这里词元预算、并发上限和空闲 KV 块都允许接纳 D。实际只要有一项不足，新请求仍可能等待。右侧跟踪请求 C 连续两个输出词元之间的间隔。",
      draw: (d, p) => batch(d, p, false),
    },
    {
      title: "新来的是 8K 长输入，谁会多等？",
      label: "长输入干扰",
      caption: "换成长请求 L。即使这一步只算 256 个输入位置，同批的 C 仍可能多等一会。",
      subtitle:
        "从同一调度场景再看一次。L 的输入分成多步，最后一段才预测首词。这里用教学轨迹演示，同批解码的一个间隔从 19 毫秒延长到 80 毫秒。减小分块可能缓解干扰，也可能推迟 L 的首词。下一幕看每一步的时间花在了哪里。",
      draw: (d, p) => batch(d, p, true),
    },
  ]);

  function drawAct5Phase0(ctx, pal, p, t) {
    const dark = pal.isDark;
    instrument(ctx, 16, 12, 828, 102, pal, { r: 9 });
    drawText(ctx, "连续分配示例 · 20 个槽位，3 条在用请求", 30, 26, {
      size: 11,
      weight: 800,
      color: pal.ink,
    });
    drawPill(ctx, "空闲总量 = 5 + 5 + 4 = 14 槽 · 最大连续区间 = 5", 832, 26, {
      align: "right",
      size: 9.5,
      h: 18,
      px: 9,
      fill: rgba(pal.token, dark ? 0.2 : 0.12),
      stroke: pal.token,
      color: pal.token,
    });

    // Occupied cells separate three genuinely free runs of length 5, 5 and 4.
    const occupied = { 0: "A0", 1: "A1", 2: "A2", 8: "B0", 9: "B1", 15: "D0" };
    const startX = 28;
    const slotY = 40;
    const slotW = 38;
    const gap = 2;
    const step = slotW + gap;
    const slotH = 40;
    const pulse = 0.5 + 0.5 * Math.sin(t * 5.5);

    for (let i = 0; i < 20; i++) {
      const sx = startX + i * step;
      if (occupied[i]) {
        const color = i <= 2 ? pal.token : i === 15 ? pal.weight : pal.kv;
        drawBox(ctx, sx, slotY, slotW, slotH, {
          fill: rgba(color, dark ? 0.42 : 0.25),
          stroke: color,
          lw: 1.3,
          r: 4,
        });
        drawText(ctx, occupied[i], sx + slotW / 2, slotY + 16, {
          mono: true,
          size: 10.5,
          weight: 800,
          color,
          align: "center",
        });
      } else {
        drawHatchRect(
          ctx,
          sx,
          slotY,
          slotW,
          slotH,
          rgba(pal.accent, dark ? 0.15 + 0.05 * pulse : 0.08 + 0.04 * pulse),
          rgba(pal.accent, dark ? 0.45 : 0.34),
          rgba(pal.accent, 0.72),
          4,
          6,
        );
      }
      drawText(ctx, String(i), sx + slotW / 2, slotY + 32, {
        mono: true,
        size: 8,
        color: rgba(pal.muted, 0.85),
        align: "center",
      });
    }

    for (const [start, count] of [
      [3, 5],
      [10, 5],
      [16, 4],
    ]) {
      drawPill(ctx, `空闲 ${count} 槽`, startX + (start + count / 2) * step - 1, slotY + 15, {
        size: 9.5,
        h: 17,
        px: 7,
        r: 3,
        fill: rgba(pal.surface, dark ? 0.92 : 0.96),
        stroke: pal.accent,
        color: pal.accent,
      });
    }

    // 连续地址硬边界
    const walls = [startX + 8 * step - 1, startX + 15 * step - 1, startX + 20 * step - 1];
    ctx.save();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2.4;
    for (let wi = 0; wi < walls.length; wi++) {
      ctx.beginPath();
      ctx.moveTo(walls[wi], slotY - 3);
      ctx.lineTo(walls[wi], slotY + slotH + 3);
      ctx.stroke();
    }
    ctx.restore();

    const drawSpan = (a, b, label, col) => {
      const x0 = startX + a * step + 2;
      const x1 = startX + b * step + slotW - 2;
      ctx.save();
      ctx.strokeStyle = rgba(col, 0.72);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x0, 86);
      ctx.lineTo(x0, 91);
      ctx.lineTo(x1, 91);
      ctx.lineTo(x1, 86);
      ctx.stroke();
      ctx.restore();
      drawText(ctx, label, (x0 + x1) / 2, 102, { size: 9.5, weight: 700, color: col, align: "center" });
    };
    drawSpan(0, 2, "A 占 3 槽", pal.token);
    drawSpan(8, 9, "B 占 2 槽", pal.kv);
    drawSpan(15, 15, "D 占 1 槽", pal.weight);

    // 下半区：新请求 Req C 申请连续 7 槽张量区间
    const barW = 7 * step - gap;
    const barH = 36;
    const leftTryX = startX + 3 * step;
    const rightTryX = startX + 10 * step;
    const baseY = 161;
    const hitY = 117;

    let bx = leftTryX;
    let by = baseY;
    let shakeX = 0;
    let impact1 = 0;
    let impact2 = 0;
    let showOom = 0;

    if (p < 0.14) {
      bx = lerp(34, leftTryX, easeOutCubic(seg(p, 0.0, 0.14)));
    } else if (p < 0.28) {
      const u1 = seg(p, 0.14, 0.28);
      by = lerp(baseY, hitY, u1 * u1);
    } else if (p < 0.44) {
      const u2 = seg(p, 0.28, 0.44);
      impact1 = u2;
      by = lerp(hitY, baseY, easeOutBack(u2));
      shakeX = Math.sin(u2 * Math.PI * 6) * (1 - u2) * 6;
    } else if (p < 0.58) {
      bx = lerp(leftTryX, rightTryX, easeInOutCubic(seg(p, 0.44, 0.58)));
    } else if (p < 0.72) {
      const u4 = seg(p, 0.58, 0.72);
      bx = rightTryX;
      by = lerp(baseY, hitY, u4 * u4);
    } else {
      const u5 = seg(p, 0.72, 1.0);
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

    const drawBarX = bx + shakeX;
    const isHitGlow = (impact1 > 0 && impact1 < 0.75) || (impact2 > 0 && impact2 < 0.85);
    drawBox(ctx, drawBarX - 3, by - 3, barW + 6, barH + 6, {
      fill: rgba(isHitGlow ? pal.accent : pal.comm, dark ? 0.22 : 0.13),
      stroke: isHitGlow ? pal.accent : pal.comm,
      lw: isHitGlow ? 2 : 1.5,
      r: 7,
    });
    for (let k = 0; k < 7; k++) {
      const kx = drawBarX + k * step;
      drawBox(ctx, kx, by, slotW, barH, {
        fill: rgba(pal.comm, dark ? 0.48 : 0.28),
        stroke: pal.comm,
        lw: 1.05,
        r: 4,
      });
      drawText(ctx, `C${k}`, kx + slotW / 2, by + barH / 2 + 0.5, {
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
      drawPill(ctx, "× 区间仅 5 槽 · 地址边界冲突", startX + 12 * step, 139, {
        size: 9.5,
        h: 19,
        px: 8,
        fill: rgba(pal.accent, dark ? 0.26 : 0.14),
        stroke: pal.accent,
        color: pal.accent,
      });
    }

    if (impact2 > 0) {
      const hitPtX = startX + 15 * step - 1;
      drawShockwave(ctx, hitPtX, hitY - 4, 54, impact2, pal.accent);
      drawShockwave(ctx, hitPtX, hitY - 4, 40, impact2, pal.accent);
      if (impact2 < 0.85) {
        drawSparks(ctx, hitPtX, hitY - 4, t * 1.4, pal.accent, 9, 24);
      }
    }

    if (showOom > 0.02) {
      ctx.save();
      ctx.translate(220, 168 + (1 - showOom) * 9);
      ctx.globalAlpha = clamp01(showOom);
      drawBox(ctx, -186, -24, 372, 48, {
        fill: rgba(pal.accent, dark ? 0.92 : 0.94),
        stroke: "#ffffff",
        lw: 1.5,
        r: 8,
      });
      drawText(ctx, "连续分配失败 · 最大空闲段只有 5 槽", 0, -6, {
        mono: true,
        size: 11.5,
        weight: 800,
        color: pal.onSignal,
        align: "center",
      });
      drawText(ctx, "外部碎片把 14 个空槽隔开，找不到连续 7 槽", 0, 11, {
        size: 9.5,
        weight: 600,
        color: pal.onSignal,
        align: "center",
      });
      ctx.restore();
    }
  }

  function drawAct5Phase1(ctx, pal, p, t) {
    const dark = pal.isDark;
    const reqBIn = easeOutCubic(seg(p, 0.04, 0.24));
    const hashHitP = easeOutCubic(seg(p, 0.2, 0.5));
    const pktLoop = (t * 0.68) % 1;
    // Lock prefix-hit (ref: 1→2) to p >= 0.5 and suffix P#5 allocation to p >= 0.69
    // so 2D cinema, demonstration.ts referenceCount/fillPoolState, 3D crystals, and probes match 1:1.
    const sharedHit0 = p >= 0.5;
    const sharedHit1 = p >= 0.5;
    const p5Allocated = p >= 0.69;
    const allocNewP = easeInOutCubic(seg(p, 0.69, 0.92));

    // 1. 左侧：逻辑块与链式 block_hash 校验 (x: 14..304, y: 12..224)
    instrument(ctx, 14, 12, 290, 212, pal, { r: 9 });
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
    drawText(ctx, "Req A · 系统提示词(256t) + 问题 A(96t)", 32, 54, {
      size: 9.5,
      weight: 700,
      color: pal.token,
    });

    const blkW = 78;
    const blkGap = 10;
    const reqABlks = [
      { id: "L#0", hash: "H0(满)", sub: "Sys 0..127", col: pal.token, full: true },
      { id: "L#1", hash: "H1←H0", sub: "Sys 128..255", col: pal.token, full: true },
      { id: "L#2", hash: "未满96t", sub: "Q_A 后缀", col: pal.kv, full: false },
    ];
    for (let a = 0; a < 3; a++) {
      const ax = 32 + a * (blkW + blkGap);
      const ab = reqABlks[a];
      drawBox(ctx, ax, 64, blkW, 44, {
        fill: rgba(ab.col, dark ? 0.28 : 0.15),
        stroke: ab.col,
        dash: ab.full ? null : [3, 2],
        lw: 1.2,
        r: 4,
      });
      drawText(ctx, `${ab.id} · ${ab.hash}`, ax + blkW / 2, 77, {
        mono: true,
        size: 8.5,
        weight: 800,
        color: pal.ink,
        align: "center",
      });
      drawText(ctx, ab.sub, ax + blkW / 2, 95, { size: 8.5, weight: 600, color: ab.col, align: "center" });
    }
    // 链式哈希指针 H0 -> H1
    drawLineArrow(ctx, 110, 77, 120, 77, pal.weight, { lw: 1.4, arrowSize: 4.5 });

    // Request B (相同前缀触发本地 HBM APC 命中!)
    ctx.save();
    ctx.globalAlpha = 0.25 + 0.75 * reqBIn;
    const bOffY = lerp(14, 0, reqBIn);
    drawBox(ctx, 24, 126 + bOffY, 270, 88, {
      fill: rgba(pal.comm, dark ? 0.1 : 0.06),
      stroke: hashHitP > 0.3 ? pal.token : pal.comm,
      lw: 1.3,
      r: 6,
    });
    drawText(ctx, "Req B · 同前缀(256t) + 新问题 B(64t)", 32, 139 + bOffY, {
      size: 9.5,
      weight: 700,
      color: pal.comm,
    });

    const reqBBlks = [
      { id: "L#0", hash: "H0 命中", sub: "APC HIT ✓", col: pal.token, hit: true },
      { id: "L#1", hash: "H1 命中", sub: "APC HIT ✓", col: pal.token, hit: true },
      { id: "L#2", hash: "新后缀", sub: "MISS → 新块", col: pal.comm, hit: false },
    ];
    for (let b = 0; b < 3; b++) {
      const bx = 32 + b * (blkW + blkGap);
      const bb = reqBBlks[b];
      const litHit = b === 0 ? sharedHit0 : b === 1 && sharedHit1;
      const colB = bb.hit ? (litHit ? pal.token : pal.muted) : pal.comm;
      drawBox(ctx, bx, 150 + bOffY, blkW, 44, {
        fill: rgba(colB, dark ? (litHit ? 0.38 : 0.2) : litHit ? 0.22 : 0.11),
        stroke: colB,
        lw: litHit ? 1.6 : 1.1,
        r: 4,
      });
      drawText(ctx, `${bb.id} · ${litHit || !bb.hit ? bb.hash : "比对中"}`, bx + blkW / 2, 163 + bOffY, {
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
    if (sharedHit1) {
      drawText(ctx, "本例命中两个完整块，直接引用原来的 KV", 159, 204 + bOffY, {
        size: 8.5,
        weight: 700,
        color: pal.token,
        align: "center",
      });
    }
    ctx.restore();

    // 2. 中央：Block Table 映射表 (x: 326..528, y: 12..224)
    instrument(ctx, 326, 12, 202, 212, pal, {
      r: 9,
      fill: rgba(pal.weight, dark ? 0.1 : 0.06),
      stroke: pal.weight,
      lw: 1.5,
    });
    drawText(ctx, "Block Table 逻辑→物理映射", 427, 27, {
      size: 10.5,
      weight: 800,
      color: pal.weight,
      align: "center",
    });

    // Req A 表项
    drawBox(ctx, 336, 40, 182, 74, {
      fill: rgba(pal.surface, dark ? 0.65 : 0.8),
      stroke: rgba(pal.token, 0.55),
      lw: 1.1,
      r: 6,
    });
    drawText(ctx, "Req A Block Table", 344, 52, { mono: true, size: 9, weight: 800, color: pal.token });
    const rowsA = [
      { l: "L#0 (H0)", p: "P#4", tag: sharedHit0 ? "共享" : "独享" },
      { l: "L#1 (H1)", p: "P#1", tag: sharedHit1 ? "共享" : "独享" },
      { l: "L#2", p: "P#3", tag: "独享" },
    ];
    for (let ra = 0; ra < 3; ra++) {
      const ray = 66 + ra * 17;
      drawText(ctx, `${rowsA[ra].l}  →  ${rowsA[ra].p}`, 346, ray, {
        mono: true,
        size: 9.5,
        weight: 700,
        color: pal.ink,
      });
      drawText(ctx, rowsA[ra].tag, 510, ray, {
        size: 8.5,
        weight: 700,
        color: ra < 2 ? pal.token : pal.kv,
        align: "right",
      });
    }

    // Req B 表项
    drawBox(ctx, 336, 122, 182, 74, {
      fill: rgba(pal.surface, dark ? 0.65 : 0.8),
      stroke: hashHitP > 0.35 ? pal.token : pal.comm,
      lw: 1.25,
      r: 6,
    });
    drawText(ctx, "Req B Block Table", 344, 134, { mono: true, size: 9, weight: 800, color: pal.comm });
    const rowsB = [
      { l: "L#0 (H0)", p: sharedHit0 ? "P#4" : "...", tag: sharedHit0 ? "零拷贝" : "查表", col: pal.token },
      { l: "L#1 (H1)", p: sharedHit1 ? "P#1" : "...", tag: sharedHit1 ? "零拷贝" : "查表", col: pal.token },
      { l: "L#2", p: p5Allocated ? "P#5" : "分配中", tag: p5Allocated ? "新分配" : "待分配", col: pal.comm },
    ];
    for (let rb = 0; rb < 3; rb++) {
      const rby = 148 + rb * 17;
      drawText(ctx, `${rowsB[rb].l}  →  ${rowsB[rb].p}`, 346, rby, {
        mono: true,
        size: 9.5,
        weight: 700,
        color: pal.ink,
      });
      drawText(ctx, rowsB[rb].tag, 510, rby, {
        size: 8.5,
        weight: 800,
        color: rowsB[rb].col,
        align: "right",
      });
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
    instrument(ctx, 556, 12, 290, 212, pal, { r: 9 });
    drawText(ctx, "本地 HBM 物理块池 (128t / 块)", 568, 27, { size: 11, weight: 800, color: pal.ink });

    const phys = [
      { id: "P#0", desc: "其他请求 KV", col: pal.muted, ref: 1, shared: false, active: true },
      {
        id: "P#1",
        desc: "Sys[128..255] · H1",
        col: pal.token,
        ref: sharedHit1 ? 2 : 1,
        shared: sharedHit1,
        active: true,
      },
      { id: "P#2", desc: "空闲物理块", col: pal.muted, ref: 0, shared: false, active: false },
      { id: "P#3", desc: "Req A · Q_A (96t)", col: pal.kv, ref: 1, shared: false, active: true },
      {
        id: "P#4",
        desc: "Sys[0..127] · H0",
        col: pal.token,
        ref: sharedHit0 ? 2 : 1,
        shared: sharedHit0,
        active: true,
      },
      {
        id: "P#5",
        desc: p5Allocated ? "Req B · Q_B (64t)" : "空闲物理块",
        col: p5Allocated ? pal.comm : pal.muted,
        ref: p5Allocated ? 1 : 0,
        shared: false,
        active: p5Allocated,
      },
    ];
    const pCenters = [];
    for (let pi = 0; pi < 6; pi++) {
      const pg = phys[pi];
      const py = 41 + pi * 29.5;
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
      drawText(ctx, pg.id, 582, py + 12.8, {
        mono: true,
        size: 10,
        weight: 800,
        color: pg.active ? pg.col : pal.muted,
        align: "center",
      });
      drawText(ctx, pg.desc, 604, py + 12.8, {
        size: 9.5,
        weight: 700,
        color: pg.active ? pal.ink : pal.muted,
      });

      const refTxt = pg.shared ? "ref: 1→2" : `ref=${pg.ref}`;
      drawPill(ctx, refTxt, 830, py + 12.5, {
        align: "right",
        mono: true,
        size: 8.5,
        h: 16,
        px: 6,
        r: 4,
        fill: pg.shared ? pal.weight : rgba(pg.active ? pg.col : pal.muted, dark ? 0.22 : 0.12),
        stroke: pg.shared ? pal.weight : rgba(pg.active ? pg.col : pal.muted, 0.6),
        color: pg.shared ? "#111315" : pg.active ? pg.col : pal.muted,
      });
    }

    // 映射导轨：左侧逻辑块 → Block Table → 右侧 HBM 物理块
    drawBezierGuide(ctx, [304, 80], [314, 80], [316, 76], [334, 76], pal.token, {
      lw: 1.5,
      arrowSize: 4.5,
      packetT: pktLoop,
    });
    drawBezierGuide(ctx, [304, 166], [314, 166], [316, 158], [334, 158], pal.comm, {
      lw: 1.5,
      arrowSize: 4.5,
      packetT: (pktLoop + 0.45) % 1,
    });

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
    if (p5Allocated) {
      drawBezierGuide(ctx, [518, 182], [542, 182], [542, pCenters[5]], [564, pCenters[5]], pal.comm, {
        lw: 1.8,
        packetT: allocNewP < 0.98 ? allocNewP : (pktLoop + 0.25) % 1,
        packetColor: pal.comm,
      });
    }
  }

  // ==========================================================================
  // 第六幕：低比特量化、Roofline 算存比与昇腾 AI Core 双缓冲流水
  // ==========================================================================
  const chip = makeFilm([
    {
      title: "同样搬 1 GB，什么时候等数据，什么时候等计算？",
      label: "算力与带宽",
      caption: "同时算更多位置，可以复用同一批权重。数据量不变时，计算量越大，算力越容易成为瓶颈。",
      subtitle:
        "用理想化的两组负载隔离算术强度。每组访存 1 GB，按 500 GB/s 至少需要 2 毫秒。以 100 TFLOP/s 计算，100 和 400 GFLOP 分别至少要 1 和 4 毫秒。图中长条各自表示下界，真实访存量和重叠程度要测量。",
      draw: bottleneckIntro,
    },
    {
      title: "低比特量化 (W8A8 / W4A8) 与 Roofline 算存比迁移",
      label: "权重量化",
      caption: "用更少的位数表示权重，减少从显存搬到芯片的数据量。",
      subtitle:
        "W8A8、W4A8 分别使用 8 位或 4 位权重和 8 位激活。图中每个参数只算权重本体，不含缩放因子和对齐开销。Roofline 用总运算量除以所考察层级的实际流量，曲线给出上界。量化可能改变算子与计算峰值。",
      draw: (d, p, t) => drawAct6Phase0(d.c, d.P, p, t),
    },
    {
      title: "昇腾达芬奇 AI Core 存储层级与串行停顿 (Stall)",
      label: "片上计算",
      caption: "从显存搬入数据，再送入矩阵核计算。串行执行时，计算核会等数据。",
      subtitle:
        "按 910B 分离核的一条路径简化展示。MTE2 把数据从全局内存搬入 L1，MTE1 从 L1 装入 L0A 和 L0B。Cube 累加到 L0C，FixPipe 写回全局内存。向量侧再读到独立的 UB，处理后用 MTE3 写回。下面按四个阶段归并计时。",
      draw: (d, p, t) => drawAct6Phase1(d.c, d.P, p, t),
    },
    {
      title: "Ping-Pong 双缓冲流水掩盖与阿姆达尔瓶颈",
      label: "双缓冲",
      caption: "一边计算当前数据块，一边预取下一块，减少等待时间。",
      subtitle:
        "图中两块 L1 缓冲交替读写，同一数据块仍按依赖顺序处理。理想稳态下，最慢的阶段限制流水线吞吐。右下是另一组 910B3 算子实测，M=2048、K=N=4096，加入动态量化和归一化后，整段加速小于矩阵乘加速。",
      draw: (d, _p, t) => drawAct6Phase2(d.c, d.P, t),
    },
  ]);

  function drawAct6Phase0(ctx, pal, p, t) {
    const dark = pal.isDark;
    const shiftP = easeInOutCubic(seg(p, 0.12, 0.85));

    // 左半屏：BF16 vs W8A8 vs W4A8 权重 HBM 访存字节数对比 (x: 14..424, y: 12..224)
    instrument(ctx, 14, 12, 410, 212, pal, { r: 9 });
    drawText(ctx, "权重访存字节数对比 (HBM → AI Core)", 26, 27, { size: 11, weight: 800, color: pal.ink });

    const lanes = [
      {
        name: "BF16",
        meta: "16 bit · 2 B / 参数",
        col: pal.kv,
        blkW: 84,
        pitch: 94,
        speed: 36,
        ratio: "1.0× 基准",
      },
      {
        name: "W8A8",
        meta: "INT8 · 1 B / 参数",
        col: pal.weight,
        blkW: 42,
        pitch: 50,
        speed: 36,
        ratio: "基准的 1/2",
      },
      {
        name: "W4A8",
        meta: "INT4 · 0.5 B / 参数",
        col: pal.token,
        blkW: 21,
        pitch: 28,
        speed: 36,
        ratio: "基准的 1/4",
      },
    ];

    for (let li = 0; li < 3; li++) {
      const ln = lanes[li];
      const ly = 42 + li * 52;
      drawText(ctx, ln.name, 26, ly + 11, { mono: true, size: 11, weight: 800, color: ln.col });
      drawText(ctx, ln.meta, 26, ly + 28, { mono: true, size: 8, color: pal.muted });

      const busX = 178,
        busW = 162,
        busH = 38;
      drawBox(ctx, busX, ly, busW, busH, {
        fill: rgba(pal.sunken, dark ? 0.6 : 0.55),
        stroke: rgba(ln.col, 0.55),
        lw: 1.15,
        r: 5,
      });

      ctx.save();
      roundRectPath(ctx, busX + 2, ly + 2, busW - 4, busH - 4, 4);
      ctx.clip();
      const off = (t * ln.speed) % ln.pitch;
      const cnt = Math.ceil(busW / ln.pitch) + 2;
      for (let bi = -1; bi < cnt; bi++) {
        const bx = busX + bi * ln.pitch + off;
        drawBox(ctx, bx, ly + 6, ln.blkW, 26, {
          fill: rgba(ln.col, dark ? 0.48 : 0.28),
          stroke: ln.col,
          lw: 1.1,
          r: 3,
        });
        const center = bx + ln.blkW / 2;
        if (center > busX + (li ? 9 : 14) && center < busX + busW - (li ? 9 : 14)) {
          drawText(ctx, li === 0 ? "BF16" : li === 1 ? "I8" : "I4", center, ly + 19, {
            mono: true,
            size: li === 2 ? 7.5 : 8.5,
            weight: 800,
            color: pal.ink,
            align: "center",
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
    drawText(ctx, "只计权重本体，缩放因子、激活和 KV 流量另算", 219, 207.5, {
      mono: true,
      size: 8.5,
      weight: 700,
      color: pal.ink2,
      align: "center",
    });

    // 右半屏：动态 Roofline 性能屋顶图 (x: 436..846, y: 12..224)
    instrument(ctx, 436, 12, 410, 212, pal, { r: 9 });
    drawText(ctx, "Roofline 理想上界示意 · 固定峰值与带宽", 450, 27, {
      size: 11,
      weight: 800,
      color: pal.ink,
    });

    const ox = 486,
      oy = 194,
      xEnd = 828,
      yTop = 44;
    const ridgeX = 688,
      roofY = 62;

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
    ctx.moveTo(ox, yTop);
    ctx.lineTo(ox, oy);
    ctx.lineTo(xEnd, oy);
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

    drawText(ctx, "带宽受限区 (Memory-Bound)", 584, 178, {
      size: 8.5,
      weight: 700,
      color: pal.kv,
      align: "center",
    });
    drawText(ctx, "算力受限区 (Compute-Bound)", 758, 178, {
      size: 8.5,
      weight: 700,
      color: pal.weight,
      align: "center",
    });
    drawText(ctx, "硬件脊点", ridgeX, 49, { size: 9, weight: 800, color: pal.weight, align: "center" });

    // Prefill 算力屋顶工作点
    const pfX = 766,
      pfY = roofY;
    ctx.save();
    ctx.fillStyle = pal.weight;
    ctx.beginPath();
    ctx.arc(pfX, pfY, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawText(ctx, "长输入示例", pfX, pfY + 14, {
      size: 8.5,
      weight: 700,
      color: pal.weight,
      align: "center",
    });

    // Decode 沿带宽斜坡迁移：BF16 -> W8A8 -> W4A8
    const ptOnSlope = (u) => [lerp(ox, ridgeX, u), lerp(oy, roofY, u)];
    const pBF16 = ptOnSlope(0.2);
    const pW8 = ptOnSlope(0.4);
    const pW4 = ptOnSlope(0.8);
    const curU = lerp(0.2, 0.8, shiftP);
    const pCur = ptOnSlope(curU);

    // 静态参考点 BF16 & W8A8
    ctx.save();
    ctx.fillStyle = pal.kv;
    ctx.beginPath();
    ctx.arc(pBF16[0], pBF16[1], 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = pal.weight;
    ctx.beginPath();
    ctx.arc(pW8[0], pW8[1], 3.8, 0, Math.PI * 2);
    ctx.fill();

    // 迁移发光轨迹
    ctx.strokeStyle = pal.token;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(pBF16[0], pBF16[1]);
    ctx.lineTo(pCur[0], pCur[1]);
    ctx.stroke();

    // 当前动态点
    ctx.fillStyle = pal.token;
    ctx.beginPath();
    ctx.arc(pCur[0], pCur[1], 5.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = rgba(pal.token, 0.45);
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();

    drawText(ctx, "Decode BF16", pBF16[0] + 14, pBF16[1] - 1, {
      mono: true,
      size: 8.5,
      weight: 700,
      color: pal.kv,
    });
    drawText(ctx, "W8A8", pW8[0] - 26, pW8[1] - 9, { mono: true, size: 8.5, weight: 800, color: pal.weight });
    if (shiftP > 0.55) {
      drawPill(ctx, "W4A8 · 理想上界", pW4[0] - 39, pW4[1] - 18, {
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
    const dark = pal.isDark;
    // 串行四拍循环：0=MTE2(0..0.38), 1=Cube(0.38..0.64), 2=Vector(0.64..0.84), 3=MTE3(0.84..1.0)
    const stage = p < 0.38 ? 0 : p < 0.64 ? 1 : p < 0.84 ? 2 : 3;
    const stageU =
      stage === 0
        ? p / 0.38
        : stage === 1
          ? (p - 0.38) / 0.26
          : stage === 2
            ? (p - 0.64) / 0.2
            : (p - 0.84) / 0.16;

    // 上半区：昇腾达芬奇 AI Core 真实存储层级与执行单元 (y: 12..144)
    // 1) 片外 HBM (x: 14..102)
    instrument(ctx, 14, 12, 88, 132, pal, {
      r: 8,
      stroke: stage === 0 || stage === 3 ? pal.kv : pal.line,
      lw: stage === 0 || stage === 3 ? 1.6 : 1.05,
    });
    drawText(ctx, "片外 HBM", 58, 28, { size: 10.5, weight: 800, color: pal.kv, align: "center" });
    drawText(ctx, "Global Mem", 58, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    for (let s = 0; s < 4; s++) {
      drawBox(ctx, 24, 54 + s * 20, 68, 14, {
        fill: rgba(pal.kv, stage === 0 ? (dark ? 0.42 : 0.24) : 0.1),
        stroke: rgba(pal.kv, stage === 0 ? 0.9 : 0.4),
        r: 3,
      });
    }

    // 2) MTE2 搬运单元 (x: 114..228)
    const mte2On = stage === 0;
    instrument(ctx, 114, 12, 114, 132, pal, {
      r: 8,
      stroke: mte2On ? pal.comm : pal.line,
      lw: mte2On ? 1.8 : 1.05,
    });
    drawText(ctx, "MTE2 搬运单元", 171, 28, {
      size: 10.5,
      weight: 800,
      color: mte2On ? pal.comm : pal.muted,
      align: "center",
    });
    drawText(ctx, "GM → L1", 171, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    if (mte2On) {
      drawBox(ctx, 124, 58, 94, 42, { fill: rgba(pal.comm, dark ? 0.2 : 0.12), stroke: pal.comm, r: 5 });
      const dmaX = lerp(128, 186, stageU);
      drawBox(ctx, dmaX, 68, 28, 22, { fill: pal.comm, stroke: "#fff", lw: 1, r: 3 });
      drawText(ctx, "Tile", dmaX + 14, 79, {
        mono: true,
        size: 8.5,
        weight: 800,
        color: pal.onSignal,
        align: "center",
      });
      drawPill(ctx, "DMA 搬运中", 171, 122, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: rgba(pal.comm, 0.2),
        stroke: pal.comm,
        color: pal.comm,
      });
    } else {
      drawHatchRect(
        ctx,
        124,
        58,
        94,
        42,
        rgba(pal.accent, 0.08),
        rgba(pal.accent, 0.32),
        rgba(pal.accent, 0.65),
        5,
        6,
      );
      drawText(ctx, "Pipeline Stall", 171, 79, {
        mono: true,
        size: 9,
        weight: 800,
        color: pal.accent,
        align: "center",
      });
      drawPill(ctx, "空闲停顿", 171, 122, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: rgba(pal.accent, 0.16),
        stroke: pal.accent,
        color: pal.accent,
      });
    }

    // 3) L1 / L0A·L0B 片上缓存 (x: 240..366)
    const cacheOn = stage === 0 || stage === 1;
    instrument(ctx, 240, 12, 126, 132, pal, {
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
    drawText(ctx, "L1 Buffer", 303, 56, {
      mono: true,
      size: 9.5,
      weight: 800,
      color: pal.kv,
      align: "center",
    });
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
    drawText(ctx, "MTE1 · L1 → L0A/B", 303, 122, {
      mono: true,
      size: 8.5,
      weight: 700,
      color: pal.ink,
      align: "center",
    });

    // 4) Cube 16×16 矩阵核 (x: 378..524)
    const cubeOn = stage === 1;
    instrument(ctx, 378, 12, 146, 132, pal, {
      r: 8,
      stroke: cubeOn ? pal.weight : pal.line,
      lw: cubeOn ? 1.8 : 1.05,
    });
    drawText(ctx, "Cube 矩阵单元", 451, 28, {
      size: 10.5,
      weight: 800,
      color: cubeOn ? pal.weight : pal.muted,
      align: "center",
    });
    drawText(ctx, "L0C → FixPipe → GM", 451, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    if (cubeOn) {
      // 4×4 脉动矩阵阵列激活
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
          const wave = 0.45 + 0.55 * Math.sin(t * 10 - (r + c) * 0.7);
          drawBox(ctx, 413 + c * 19, 52 + r * 14, 15, 11, {
            fill: rgba(pal.weight, 0.25 + 0.55 * wave),
            stroke: pal.weight,
            lw: 0.9,
            r: 2,
          });
        }
      }
      drawPill(ctx, "矩阵乘加中", 451, 122, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: rgba(pal.weight, 0.22),
        stroke: pal.weight,
        color: pal.weight,
      });
    } else {
      drawHatchRect(
        ctx,
        392,
        54,
        118,
        52,
        rgba(pal.accent, 0.08),
        rgba(pal.accent, 0.32),
        rgba(pal.accent, 0.65),
        5,
        6,
      );
      drawText(ctx, "Pipeline Stall", 451, 80, {
        mono: true,
        size: 9.5,
        weight: 800,
        color: pal.accent,
        align: "center",
      });
      drawPill(ctx, "等待 L0 数据", 451, 122, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: rgba(pal.accent, 0.16),
        stroke: pal.accent,
        color: pal.accent,
      });
    }

    // 5) Vector 向量核 (x: 536..682)
    const vecOn = stage === 2;
    instrument(ctx, 536, 12, 146, 132, pal, {
      r: 8,
      stroke: vecOn ? pal.token : pal.line,
      lw: vecOn ? 1.8 : 1.05,
    });
    drawText(ctx, "Vector 向量核", 609, 28, {
      size: 10.5,
      weight: 800,
      color: vecOn ? pal.token : pal.muted,
      align: "center",
    });
    drawText(ctx, "GM → UB · 向量处理", 609, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    if (vecOn) {
      drawBox(ctx, 550, 54, 118, 52, { fill: rgba(pal.token, dark ? 0.22 : 0.12), stroke: pal.token, r: 5 });
      ctx.save();
      ctx.strokeStyle = pal.token;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      for (let vx = 0; vx <= 104; vx += 6) {
        const vy = 80 + Math.sin(vx * 0.15 - t * 11) * 10;
        if (vx === 0) ctx.moveTo(557 + vx, vy);
        else ctx.lineTo(557 + vx, vy);
      }
      ctx.stroke();
      ctx.restore();
      drawPill(ctx, "向量计算中", 609, 122, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: rgba(pal.token, 0.22),
        stroke: pal.token,
        color: pal.token,
      });
    } else {
      drawHatchRect(
        ctx,
        550,
        54,
        118,
        52,
        rgba(pal.accent, 0.08),
        rgba(pal.accent, 0.32),
        rgba(pal.accent, 0.65),
        5,
        6,
      );
      drawText(ctx, "Pipeline Stall", 609, 80, {
        mono: true,
        size: 9.5,
        weight: 800,
        color: pal.accent,
        align: "center",
      });
      drawPill(ctx, "等待 Cube 输出", 609, 122, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: rgba(pal.accent, 0.16),
        stroke: pal.accent,
        color: pal.accent,
      });
    }

    // 6) MTE3 写回单元 (x: 694..846)
    const mte3On = stage === 3;
    instrument(ctx, 694, 12, 152, 132, pal, {
      r: 8,
      stroke: mte3On ? pal.kv : pal.line,
      lw: mte3On ? 1.8 : 1.05,
    });
    drawText(ctx, "MTE3 写回单元", 770, 28, {
      size: 10.5,
      weight: 800,
      color: mte3On ? pal.kv : pal.muted,
      align: "center",
    });
    drawText(ctx, "UB → 片外 HBM", 770, 41, { mono: true, size: 8, color: pal.muted, align: "center" });
    if (mte3On) {
      drawBox(ctx, 708, 54, 124, 52, { fill: rgba(pal.kv, dark ? 0.25 : 0.14), stroke: pal.kv, r: 5 });
      const wbX = lerp(714, 796, stageU);
      drawBox(ctx, wbX, 68, 28, 22, { fill: pal.kv, stroke: "#fff", lw: 1, r: 3 });
      drawText(ctx, "Out", wbX + 14, 79, {
        mono: true,
        size: 8.5,
        weight: 800,
        color: pal.onSignal,
        align: "center",
      });
      drawPill(ctx, "写回 HBM 中", 770, 122, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: rgba(pal.kv, 0.22),
        stroke: pal.kv,
        color: pal.kv,
      });
    } else {
      drawHatchRect(
        ctx,
        708,
        54,
        124,
        52,
        rgba(pal.accent, 0.08),
        rgba(pal.accent, 0.32),
        rgba(pal.accent, 0.65),
        5,
        6,
      );
      drawText(ctx, "Pipeline Stall", 770, 80, {
        mono: true,
        size: 9.5,
        weight: 800,
        color: pal.accent,
        align: "center",
      });
      drawPill(ctx, "空闲停顿", 770, 122, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: rgba(pal.accent, 0.16),
        stroke: pal.accent,
        color: pal.accent,
      });
    }

    // 模块间连接箭头
    drawLineArrow(ctx, 102, 78, 114, 78, mte2On ? pal.comm : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });
    drawLineArrow(ctx, 228, 78, 240, 78, mte2On ? pal.comm : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });
    drawLineArrow(ctx, 366, 78, 378, 78, cubeOn ? pal.weight : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });
    drawLineArrow(ctx, 524, 78, 536, 78, vecOn ? pal.token : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });
    drawLineArrow(ctx, 682, 78, 694, 78, mte3On ? pal.kv : pal.lineStrong, { lw: 1.5, arrowSize: 4.5 });

    // 下半区：串行甘特时序图 (x: 14..846, y: 152..226)
    instrument(ctx, 14, 152, 832, 74, pal, { r: 8 });
    const gStartX = 96,
      gW = 524;
    const gLanes = [
      { lbl: "MTE2", col: pal.comm, x0: 0, w: 0.38 },
      { lbl: "Cube", col: pal.weight, x0: 0.38, w: 0.26 },
      { lbl: "Vector", col: pal.token, x0: 0.64, w: 0.2 },
      { lbl: "MTE3", col: pal.kv, x0: 0.84, w: 0.16 },
    ];
    for (let gl = 0; gl < 4; gl++) {
      const g = gLanes[gl];
      const gly = 160 + gl * 15;
      drawText(ctx, g.lbl, 26, gly + 6, { mono: true, size: 9, weight: 800, color: g.col });
      drawHatchRect(
        ctx,
        gStartX,
        gly,
        gW,
        11,
        rgba(pal.accent, 0.07),
        rgba(pal.accent, 0.25),
        rgba(pal.line, 0.7),
        2.5,
        6,
      );
      drawBox(ctx, gStartX + g.x0 * gW, gly, g.w * gW, 11, {
        fill: rgba(g.col, dark ? 0.6 : 0.4),
        stroke: g.col,
        lw: 1,
        r: 2.5,
      });
    }
    // 扫描时间指针
    const curX = gStartX + p * gW;
    ctx.save();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(curX, 156);
    ctx.lineTo(curX, 222);
    ctx.stroke();
    ctx.restore();

    // 右侧串行统计结论
    drawBox(ctx, 634, 160, 200, 58, {
      fill: rgba(pal.accent, dark ? 0.14 : 0.08),
      stroke: pal.accent,
      lw: 1.25,
      r: 6,
    });
    drawText(ctx, "串行未重叠 · 大量流水线气泡", 734, 177, {
      size: 9.5,
      weight: 800,
      color: pal.accent,
      align: "center",
    });
    drawText(ctx, "总时间 = 搬入 + 矩阵 + 向量 + 写回", 734, 195, {
      size: 8.5,
      weight: 700,
      color: pal.ink,
      align: "center",
    });
    drawText(ctx, "示例中四个阶段依次进行", 734, 210, { size: 8.5, color: pal.muted, align: "center" });
  }

  function drawAct6Phase2(ctx, pal, t) {
    const dark = pal.isDark;
    const beatCycle = (t * 0.88) % 2;
    const isPing = beatCycle < 1;
    const beatU = isPing ? beatCycle : beatCycle - 1;

    // 上半区：L1 Ping-Pong 双缓冲三轨并行引擎 (y: 12..118)
    // 1) HBM -> MTE2 预取轨 (x: 14..186)
    instrument(ctx, 14, 12, 172, 104, pal, { r: 8, stroke: pal.comm, lw: 1.5 });
    drawText(ctx, "HBM → MTE2 预取轨", 100, 27, { size: 10, weight: 800, color: pal.comm, align: "center" });
    drawBox(ctx, 26, 42, 148, 34, { fill: rgba(pal.sunken, dark ? 0.65 : 0.55), stroke: pal.comm, r: 5 });
    ctx.save();
    roundRectPath(ctx, 28, 44, 144, 30, 4);
    ctx.clip();
    const mOff = (t * 72) % 52;
    for (let m = -1; m < 4; m++) {
      const mx = 28 + m * 52 + mOff;
      drawBox(ctx, mx, 49, 40, 20, { fill: rgba(pal.comm, dark ? 0.52 : 0.32), stroke: pal.comm, r: 3 });
      const center = mx + 20;
      if (center > 39 && center < 161) {
        drawText(ctx, isPing ? "N+1" : "N+2", center, 59.5, {
          mono: true,
          size: 8.5,
          weight: 800,
          color: pal.ink,
          align: "center",
        });
      }
    }
    ctx.restore();
    drawText(ctx, "持续预取下一块 Tile", 100, 96, { size: 9, weight: 700, color: pal.comm, align: "center" });

    // 2) L1 Ping-Pong 双缓冲 (x: 202..454)
    instrument(ctx, 202, 12, 252, 104, pal, { r: 8, stroke: pal.kv, lw: 1.35 });
    drawText(ctx, "L1 · Ping-Pong 双缓冲", 328, 25, {
      mono: true,
      size: 9.5,
      weight: 800,
      color: pal.ink,
      align: "center",
    });

    const drawBank = (y, name, isWrite, tileLbl) => {
      const col = isWrite ? pal.comm : pal.weight;
      drawBox(ctx, 214, y, 228, 34, {
        fill: rgba(col, dark ? 0.2 : 0.11),
        stroke: col,
        lw: 1.4,
        r: 5,
      });
      drawText(ctx, name, 222, y + 12, { mono: true, size: 12, weight: 800, color: pal.ink });
      drawPill(ctx, isWrite ? `写 ${tileLbl}` : `读 ${tileLbl}`, 436, y + 12, {
        align: "right",
        mono: true,
        size: 12,
        h: 17,
        px: 6,
        fill: rgba(col, dark ? 0.3 : 0.16),
        stroke: col,
        color: col,
      });
      const barP = isWrite ? beatU : 1 - beatU;
      drawBox(ctx, 222, y + 24, 212, 6, { fill: rgba(pal.sunken, 0.7), stroke: pal.line, r: 2.5 });
      drawBox(ctx, 222, y + 24, Math.max(8, 212 * barP), 6, { fill: col, r: 2.5 });
    };
    drawBank(36, "Ping (A)", isPing, "Tile N+1");
    drawBank(76, "Pong (B)", !isPing, isPing ? "Tile N" : "Tile N+2");

    // 交替写入与读取连线
    const writeY = isPing ? 53 : 93;
    const readY = isPing ? 93 : 53;
    drawBezierGuide(ctx, [186, 59], [194, 59], [196, writeY], [212, writeY], pal.comm, {
      lw: 1.8,
      arrowSize: 4.5,
      packetT: (t * 1.6) % 1,
    });
    drawBezierGuide(ctx, [444, readY], [456, readY], [458, 64], [470, 64], pal.weight, {
      lw: 1.8,
      arrowSize: 4.5,
      packetT: (t * 1.6) % 1,
    });

    // 3) Cube 16×16 矩阵核 (x: 472..648)
    instrument(ctx, 472, 12, 176, 104, pal, { r: 8, stroke: pal.weight, lw: 1.5 });
    drawText(ctx, "L0A/B → Cube → L0C", 560, 27, {
      size: 10,
      weight: 800,
      color: pal.weight,
      align: "center",
    });
    for (let cr = 0; cr < 3; cr++) {
      for (let cc = 0; cc < 6; cc++) {
        const cw = 0.4 + 0.6 * Math.sin(t * 9 - (cr + cc) * 0.65);
        drawBox(ctx, 492 + cc * 23, 40 + cr * 15, 19, 11, {
          fill: rgba(pal.weight, 0.22 + 0.55 * cw),
          stroke: pal.weight,
          lw: 0.85,
          r: 2,
        });
      }
    }
    drawText(ctx, isPing ? "GEMM 计算 Tile N" : "GEMM 计算 Tile N+1", 560, 99, {
      mono: true,
      size: 9,
      weight: 800,
      color: pal.ink,
      align: "center",
    });

    // 4) Vector 向量核 (x: 664..846)
    drawLineArrow(ctx, 648, 64, 664, 64, pal.token, { lw: 1.8, arrowSize: 4.5, packetT: (t * 1.6) % 1 });
    instrument(ctx, 664, 12, 182, 104, pal, { r: 8, stroke: pal.token, lw: 1.5 });
    drawText(ctx, "Vector + MTE3 轨", 755, 27, { size: 10, weight: 800, color: pal.token, align: "center" });
    drawBox(ctx, 678, 40, 154, 44, { fill: rgba(pal.token, dark ? 0.2 : 0.11), stroke: pal.token, r: 5 });
    ctx.save();
    ctx.strokeStyle = pal.token;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let vx = 0; vx <= 140; vx += 6) {
      const vy = 62 + Math.sin(vx * 0.14 - t * 11) * 9;
      if (vx === 0) ctx.moveTo(685 + vx, vy);
      else ctx.lineTo(685 + vx, vy);
    }
    ctx.stroke();
    ctx.restore();
    drawText(ctx, isPing ? "处理 Tile N − 1" : "处理 Tile N", 755, 99, {
      mono: true,
      size: 8.5,
      weight: 800,
      color: pal.ink,
      align: "center",
    });

    // 下半区左：三轨甘特泳道 (x: 14..528, y: 124..226)
    instrument(ctx, 14, 124, 514, 102, pal, {
      r: 8,
      stroke: pal.line,
      lw: 1.1,
    });
    drawText(ctx, "双缓冲 · 不同块之间重叠", 26, 138, {
      size: 9.5,
      weight: 800,
      color: pal.ink,
    });

    const tlX = 96,
      tlW = 420;
    const gLanes = [
      { name: "MTE2 访存", col: pal.comm, w: 112 },
      { name: "Cube 计算", col: pal.weight, w: 68 },
      { name: "向量及写回", col: pal.token, w: 50 },
    ];
    const pitch = 118;
    const scrollX = (t * 44) % pitch;
    const tileNumber = Math.floor((t * 44) / pitch);

    for (let l = 0; l < 3; l++) {
      const ly = 150 + l * 19;
      drawText(ctx, gLanes[l].name, 26, ly + 7, { size: 9, weight: 700, color: gLanes[l].col });
      drawBox(ctx, tlX, ly, tlW, 14, { fill: rgba(pal.sunken, 0.65), stroke: rgba(pal.line, 0.7), r: 3 });
      ctx.save();
      roundRectPath(ctx, tlX + 1, ly + 1, tlW - 2, 12, 2);
      ctx.clip();
      for (let k = -2; k < 5; k++) {
        // Each tile must finish its own input and compute before its next
        // stage. Only the launch interval between different tiles changes.
        const stagger = l === 0 ? 0 : l === 1 ? 114 : 184;
        const bx = tlX + k * pitch + stagger - scrollX;
        drawBox(ctx, bx, ly + 1, gLanes[l].w, 12, {
          fill: rgba(gLanes[l].col, dark ? 0.56 : 0.36),
          stroke: gLanes[l].col,
          lw: 1,
          r: 2.5,
        });
        const center = bx + gLanes[l].w / 2;
        if (center > tlX + 8 && center < tlX + tlW - 8) {
          drawText(ctx, `T${tileNumber + k + 2}`, center, ly + 7.5, {
            mono: true,
            size: 8,
            weight: 800,
            color: pal.ink,
            align: "center",
          });
        }
      }
      ctx.restore();
    }

    drawText(ctx, "本例搬入耗时最长，限制稳态吞吐", 271, 215, {
      size: 9,
      weight: 800,
      color: pal.accent,
      align: "center",
    });

    // Operator sample from the knowledge base. Use the same time axis for
    // both bars, including the quantization step in the W8A8 measurement.
    instrument(ctx, 540, 124, 306, 102, pal, { r: 8 });
    drawText(ctx, "910B3 历史实测 (v0.30.0) · 矩阵乘与其余耗时 (μs)", 552, 138, {
      size: 9.5,
      weight: 800,
      color: pal.ink,
    });
    const { baseOps, baseUs } = operatorTiming;
    const matmulSpeedup = baseOps[1] / w8a8OpsUs[2];
    const segmentSpeedup = baseUs / w8a8TotalUs;
    function timeBar(label, y, duration, gemm) {
      drawText(ctx, label, 552, y, { mono: true, size: 12, weight: 700, color: pal.ink });
      const barX = 594;
      const unit = 182 / baseUs;
      const gemmWidth = gemm * unit;
      const other = duration - gemm;
      drawBox(ctx, barX, y - 9, gemmWidth, 18, {
        fill: rgba(pal.weight, dark ? 0.55 : 0.35),
        stroke: pal.weight,
        r: 2,
      });
      drawText(ctx, `GEMM ${gemm.toFixed(1)}`, barX + gemmWidth / 2, y + 0.5, {
        mono: true,
        size: 12,
        weight: 800,
        color: pal.ink,
        align: "center",
      });
      const otherW = other * unit - 1;
      drawBox(ctx, barX + 1 + gemmWidth, y - 9, otherW, 18, {
        fill: rgba(pal.token, dark ? 0.35 : 0.22),
        stroke: pal.token,
        r: 2,
      });
      drawText(ctx, other.toFixed(1), barX + 1 + gemmWidth + otherW / 2, y + 0.5, {
        mono: true,
        size: 12,
        weight: 700,
        color: pal.ink,
        align: "center",
      });
      drawText(ctx, duration.toFixed(2), 836, y + 0.5, {
        mono: true,
        size: 12,
        weight: 800,
        color: pal.ink,
        align: "right",
      });
    }
    timeBar("BF16", 160, baseUs, baseOps[1]);
    timeBar("W8A8", 184, w8a8TotalUs, w8a8OpsUs[2]);
    drawPill(ctx, `矩阵乘 ${matmulSpeedup.toFixed(3)}×    整段 ${segmentSpeedup.toFixed(3)}×`, 693, 211, {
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
  // 第八幕：NPUWorker 冷启动显存账本、录图首错 OOM 与级联排障
  // ==========================================================================
  const diagnosis = makeFilm([
    {
      title: "NPUWorker 冷启动预算 · 单卡教学案例",
      label: "显存预算",
      caption: "从可用预算里扣除权重和运行时等开销，剩余空间才能分给缓存。",
      subtitle:
        "以 910B3 的 60.96 GiB 可见容量为基数，其余数字为教学假设。运行时、权重和激活峰值分别占 5.2、28、13.4 GiB。图示按峰值预留，未计块对齐。假设未另扣图内存，图捕获要从预算外取得额外空间。",
      draw: (d, p) => drawAct8Phase0(d.c, d.P, p),
    },
    {
      title: "从图捕获分配失败查到其他卡的通信超时",
      label: "定位首错",
      caption: "先看最早出错的卡。其他卡的通信超时可能是它引起的连锁反应。",
      subtitle:
        "假设各卡的预算已占满，Rank 3 录图还要 6 GiB，其他卡各需 4 GiB。占比 0.92 时，每卡余量约 4.88 GiB。Rank 3 先出现显存分配失败日志，其余卡随后报 EI0002 通信超时。时间为示例，单看错误码无法确定根因。",
      draw: (d, p, t) => drawAct8Phase1(d.c, d.P, p, t),
    },
    {
      title: "调整启动预算，重启验证图捕获和 KV 容量",
      label: "恢复服务",
      caption: "在这个案例中，调低显存利用率上限，为图捕获留出额外空间。",
      subtitle:
        "对齐各卡时钟，结合最后正常点和分配失败日志确认首错。在本例中调低 --gpu-memory-utilization 后重启，KV 预算约从 9.48 GiB 降至 5.22 GiB。也可以减少图捕获档位。实际取值要用启动日志和目标负载验证。",
      draw: (d, p, t) => drawAct8Phase2(d.c, d.P, p, t),
    },
    {
      title: "四张卡都起来了，用户就能按时收到首词吗？",
      label: "负载复测",
      caption: "固定两秒窗口，完成五条，首词在 500 毫秒内的只有四条。达标吞吐为每秒两条。",
      subtitle:
        "启动检查之后，再独立回放配套「流式压测」专题实验的默认教学样本。A 到 F 都在窗内发出，E 的首词用时 540 毫秒，F 在窗外完成。计窗内完成的请求，吞吐 2.5 请求/秒，达标吞吐 2 请求/秒。样本用于说明统计口径，实际验收还需固定负载，预热并延长观测。",
      draw: verification,
    },
  ]);

  function drawAct8Phase0(ctx, pal, p) {
    const dark = pal.isDark;
    const ledger = startup;
    const util = ledger.utilization;
    const barX = 158,
      barY = 26,
      barW = 248,
      barH = 190;
    // Budget against the process-visible total, without inferring board capacity.
    const pxPerGiB = barH / ledger.visible;
    const yOf = (g) => barY + barH - g * pxPerGiB;

    // 左侧：NPUWorker HBM 地址账本柱状图 (x: 16..442, y: 12..224)
    instrument(ctx, 16, 12, 426, 212, pal, { r: 9 });

    const ticks = [
      { g: ledger.visible, lbl: `可见 ${ledger.visible} GiB`, col: pal.accent },
      { g: 40, lbl: "40 GiB", col: pal.muted },
      { g: 20, lbl: "20 GiB", col: pal.muted },
      { g: 0, lbl: "0 GiB", col: pal.muted },
    ];
    for (let ti = 0; ti < ticks.length; ti++) {
      const tk = ticks[ti];
      const ty = yOf(tk.g);
      ctx.save();
      ctx.strokeStyle = tk.col;
      ctx.lineWidth = tk.g === ledger.visible ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(barX - 9, ty);
      ctx.lineTo(barX, ty);
      ctx.stroke();
      ctx.restore();
      drawText(ctx, tk.lbl, barX - 13, ty, {
        mono: true,
        size: tk.g === ledger.visible ? 9.5 : 8.5,
        weight: tk.g === ledger.visible ? 800 : 600,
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

    // 冷启动四阶段显存演化
    const f1 = easeOutCubic(seg(p, 0.0, 0.18));
    const f2 = easeOutCubic(seg(p, 0.16, 0.4));
    const profUp = easeOutCubic(seg(p, 0.38, 0.54));
    const f4 = easeOutCubic(seg(p, 0.62, 0.94));

    // These heights show how the budget is assigned, not live allocations.
    const g1 = ledger.runtime * f1;
    const g2 = ledger.weights * f2;
    const g3 = ledger.activations * profUp;
    const g4 = ledger.kv * f4;

    const drawSeg = (gStart, gSpan, col, label) => {
      if (gSpan <= 0.3) return;
      const yTop = yOf(gStart + gSpan);
      const yBot = yOf(gStart);
      const h = yBot - yTop;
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

    const curTotal = g1 + g2 + g3 + g4;
    drawSeg(0, g1, pal.muted, `① 运行时 ${ledger.runtime} GiB`);
    drawSeg(g1, g2, pal.weight, `② 模型权重 ${ledger.weights} GiB`);
    drawSeg(g1 + g2, g3, pal.comm, `③ 按激活峰值预留 ${ledger.activations} GiB`);
    drawSeg(g1 + g2 + g3, g4, pal.kv, `④ KV 预算 ${ledger.kv.toFixed(2)} GiB`);

    // Peak non-KV budget.
    if (profUp > 0.35) {
      const peakY = yOf(ledger.nonKV);
      ctx.save();
      ctx.strokeStyle = pal.comm;
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(barX + 2, peakY);
      ctx.lineTo(barX + barW - 2, peakY);
      ctx.stroke();
      ctx.restore();
    }

    // 进程可见显存上限
    ctx.save();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(barX - 5, barY);
    ctx.lineTo(barX + barW + 8, barY);
    ctx.stroke();
    ctx.restore();

    // 余量指示标尺
    if (f4 > 0.7) {
      const remGiB = Math.max(0, ledger.visible - curTotal);
      const remTop = barY + 2;
      const remBot = yOf(curTotal) - 2;
      if (remBot > remTop + 6) {
        drawText(ctx, `余量 ${remGiB.toFixed(2)} GiB`, barX + barW / 2, (remTop + remBot) / 2, {
          mono: true,
          size: 8.5,
          weight: 800,
          color: pal.accent,
          align: "center",
        });
      }
    }

    // 右侧：显存反算公式与阶段账本 (x: 456..846, y: 12..224)
    instrument(ctx, 456, 12, 390, 212, pal, { r: 9 });
    drawText(ctx, `教学案例 · 单卡可见 ${ledger.visible} GiB`, 470, 28, {
      size: 10.5,
      weight: 800,
      color: pal.ink,
    });

    const warnHigh = !ledger.fits[3] && f4 >= 1;
    drawBox(ctx, 470, 42, 362, 52, {
      fill: rgba(warnHigh ? pal.accent : pal.kv, dark ? 0.16 : 0.09),
      stroke: warnHigh ? pal.accent : pal.kv,
      lw: 1.45,
      r: 7,
    });
    drawText(ctx, `${curTotal.toFixed(2)} / ${ledger.visible} GiB  (u=${util.toFixed(2)})`, 651, 61, {
      mono: true,
      size: 16,
      weight: 800,
      color: warnHigh ? pal.accent : pal.ink,
      align: "center",
    });
    drawText(
      ctx,
      f4 < 1
        ? "按试跑峰值预留，再分配 KV 预算"
        : warnHigh
          ? "余量不足 6 GiB，本例 Rank 3 捕获会失败"
          : "余量超过 6 GiB，可满足本例的捕获需求",
      651,
      82,
      {
        size: 9,
        weight: 700,
        color: warnHigh ? pal.accent : pal.muted,
        align: "center",
      },
    );

    // 反算公式条
    drawBox(ctx, 470, 102, 362, 26, {
      fill: rgba(pal.sunken, dark ? 0.68 : 0.6),
      stroke: pal.lineStrong,
      r: 5,
    });
    drawText(
      ctx,
      "KV 预算 ≈ " +
        ledger.budget.toFixed(2) +
        " − " +
        ledger.nonKV.toFixed(2) +
        " = " +
        ledger.kv.toFixed(2) +
        " GiB",
      651,
      115.5,
      {
        mono: true,
        size: 9.5,
        weight: 800,
        color: pal.kv,
        align: "center",
      },
    );

    // 2×2 冷启动阶段卡
    const steps = [
      { t: `① 运行时 ${ledger.runtime} GiB`, c: pal.muted, on: f1 > 0.05, x: 470, y: 138 },
      { t: `② 模型权重 ${ledger.weights} GiB`, c: pal.weight, on: f2 > 0.05, x: 656, y: 138 },
      { t: `③ 激活峰值 ${ledger.activations} GiB`, c: pal.comm, on: profUp > 0.05, x: 470, y: 180 },
      { t: `④ KV 预算 ${ledger.kv.toFixed(2)} GiB`, c: pal.kv, on: f4 > 0.05, x: 656, y: 180 },
    ];
    for (let si = 0; si < steps.length; si++) {
      const st = steps[si];
      drawBox(ctx, st.x, st.y, 176, 34, {
        fill: st.on ? rgba(st.c, dark ? 0.2 : 0.11) : rgba(pal.surface, 0.3),
        stroke: st.on ? st.c : pal.line,
        lw: st.on ? 1.4 : 1,
        r: 5,
      });
      drawBox(ctx, st.x + 10, st.y + 11, 10, 10, { fill: st.c, r: 2.5 });
      drawText(ctx, st.t, st.x + 26, st.y + 17.5, {
        size: 9.5,
        weight: 700,
        color: st.on ? pal.ink : pal.muted,
      });
    }
  }

  function drawAct8Phase1(ctx, pal, p, t) {
    const dark = pal.isDark;
    const dropP = easeInOutCubic(seg(p, 0.02, 0.3));
    const oomP = seg(p, 0.28, 0.6);
    const breakP = seg(p, 0.42, 0.7);
    const timeoutP = seg(p, 0.56, 0.88);
    const pulse = 0.5 + 0.5 * Math.sin(t * 8);

    const cardW = 190,
      cardGap = 16,
      startX = 24,
      cardY = 56,
      cardH = 166,
      busY = 28;
    const ledger = startup;

    // 顶部 HCCL 集合通信环总线
    ctx.save();
    ctx.strokeStyle = timeoutP > 0.2 ? pal.weight : pal.comm;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(startX + cardW / 2, cardY);
    ctx.lineTo(startX + cardW / 2, busY);
    if (breakP <= 0.1) {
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

    if (breakP > 0.1) {
      const snapX = startX + 3 * (cardW + cardGap) - 8;
      ctx.strokeStyle = pal.accent;
      ctx.beginPath();
      ctx.moveTo(snapX + 14, busY);
      ctx.lineTo(startX + 3 * (cardW + cardGap) + cardW / 2, busY);
      ctx.lineTo(startX + 3 * (cardW + cardGap) + cardW / 2, cardY);
      ctx.stroke();
      ctx.restore();
      drawSparks(ctx, snapX + 5, busY, t * 4.5, pal.accent, 8, 16);
      drawPill(ctx, "Rank 3 已中止", snapX + 84, 14, {
        size: 8.5,
        h: 16,
        px: 6,
        fill: pal.accent,
        color: pal.onSignal,
      });
    } else {
      ctx.restore();
    }
    drawText(
      ctx,
      `四卡教学案例 · 放大显存顶部 16 GiB · 每卡预算外余量 ${ledger.margin.toFixed(2)} GiB`,
      430,
      15,
      {
        size: 10,
        weight: 800,
        color: pal.comm,
        align: "center",
      },
    );

    // 4 卡 Rank 0 ~ Rank 3
    for (let r = 0; r < 4; r++) {
      const rx = startX + r * (cardW + cardGap);
      const oom = !ledger.fits[r] && dropP >= 1;
      const stalled = ledger.fits[r] && timeoutP > 0.15;

      const borderCol = oom ? pal.accent : stalled ? pal.weight : pal.lineStrong;
      instrument(ctx, rx, cardY, cardW, cardH, pal, {
        r: 9,
        fill: oom
          ? rgba(pal.accent, dark ? 0.18 + 0.06 * pulse : 0.1 + 0.04 * pulse)
          : stalled
            ? rgba(pal.weight, dark ? 0.13 : 0.07)
            : rgba(pal.surface, dark ? 0.62 : 0.68),
        stroke: borderCol,
        lw: oom ? 2 : 1.35,
      });

      drawText(ctx, `Rank ${r}`, rx + 12, cardY + 15, {
        mono: true,
        size: 11.5,
        weight: 800,
        color: pal.ink,
      });
      drawText(ctx, `u=${ledger.utilization.toFixed(2)}`, rx + cardW - 12, cardY + 15, {
        mono: true,
        size: 9,
        weight: 700,
        color: pal.muted,
        align: "right",
      });

      // HBM 显存柱
      const mx = rx + 16,
        my = cardY + 28,
        mw = cardW - 32,
        mh = 76;
      drawBox(ctx, mx, my, mw, mh, {
        fill: rgba(pal.sunken, dark ? 0.55 : 0.45),
        stroke: pal.lineStrong,
        lw: 1.1,
        r: 4,
      });

      const perGiB = (mh - 4) / 16;
      const usedH = (16 - ledger.margin) * perGiB;
      const usedTop = my + mh - 2 - usedH;
      drawBox(ctx, mx + 2, usedTop, mw - 4, usedH, {
        fill: rgba(pal.kv, dark ? 0.42 : 0.25),
        stroke: pal.kv,
        r: 3,
      });
      drawText(ctx, `预算 ${ledger.budget.toFixed(2)} GiB`, mx + mw / 2, usedTop + usedH / 2, {
        size: 8.5,
        weight: 700,
        color: pal.ink,
        align: "center",
      });

      // Grow the requested memory above the existing budget. Only the
      // failing allocation should ever cross the process-visible limit.
      const graphH = ledger.graph[r] * perGiB * dropP;
      const gy = usedTop - graphH;
      if (graphH > 0.5) {
        const color = oom ? pal.accent : pal.comm;
        drawBox(ctx, mx + 4, gy, mw - 8, graphH, { fill: color, stroke: color, lw: 1.25, r: 3 });
      }
      if (graphH >= 12) {
        drawText(ctx, `录图申请 ${ledger.graph[r]} GiB`, mx + mw / 2, gy + graphH / 2 + 0.5, {
          size: 8.5,
          weight: 800,
          color: pal.onSignal,
          align: "center",
        });
      }

      // 60.96 GiB 上限线
      ctx.save();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(mx - 4, my + 2);
      ctx.lineTo(mx + mw + 4, my + 2);
      ctx.stroke();
      ctx.restore();

      // 底部诊断状态
      if (dropP < 1) {
        drawPill(ctx, "申请录图显存", rx + cardW / 2, cardY + 138, {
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
        drawPill(ctx, "首错 · 录图显存申请失败", rx + cardW / 2, cardY + 128, {
          mono: true,
          size: 8.8,
          h: 21,
          px: 7,
          r: 5,
          fill: pal.accent,
          color: pal.onSignal,
        });
        drawText(ctx, "T+0s · 需要 6 GiB，余量不足", rx + cardW / 2, cardY + 150, {
          mono: true,
          size: 8,
          weight: 700,
          color: pal.accent,
          align: "center",
        });
      } else {
        const spX = rx + 26,
          spY = cardY + 132;
        const spinAng = stalled ? 0.8 : t * 6.5;
        ctx.save();
        ctx.strokeStyle = stalled ? pal.weight : pal.token;
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(spX, spY, 8, spinAng, spinAng + Math.PI * 1.4);
        ctx.stroke();
        ctx.restore();

        if (stalled) {
          drawPill(ctx, "后续 · EI0002 通信超时", rx + 112, cardY + 128, {
            mono: true,
            size: 8.4,
            h: 20,
            px: 6,
            r: 4,
            fill: rgba(pal.weight, dark ? 0.26 : 0.15),
            stroke: pal.weight,
            color: pal.weight,
          });
          drawText(ctx, "T+120s · 等待同步超时", rx + 112, cardY + 150, {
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

  function drawAct8Phase2(ctx, pal, p, t) {
    const dark = pal.isDark;
    const lockP = easeInOutCubic(seg(p, 0.0, 0.34));
    const readyP = seg(p, 0.28, 1.0);
    const pulse = 0.5 + 0.5 * Math.sin(t * 5.5);

    // 左侧：日志时间戳溯源 + 四卡安全水位收敛 (x: 14..574, y: 12..224)
    instrument(ctx, 14, 12, 560, 212, pal, { r: 9 });

    // 顶部最早报错时间戳溯源轴
    drawBox(ctx, 26, 22, 536, 30, {
      fill: rgba(pal.sunken, dark ? 0.62 : 0.55),
      stroke: pal.line,
      r: 5,
    });
    drawText(ctx, "示例日志", 36, 37, { size: 9, weight: 800, color: pal.ink });
    drawPill(ctx, "T+0s Rank 3 · 录图显存不足", 174, 37, {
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

    // Step 3 (Phase 2) starts directly on the remediated retry budget (u = 0.85, margin = 9.14 GiB)
    // matching equipment.ts reservoir(study), readings.ts, and #37/#40 probes from p = 0.
    const cW = 124,
      cGap = 13,
      cStartX = 26,
      cY = 62,
      cH = 152;
    const curVal = retry.utilization;
    const margin = startup.visible * (1 - curVal);
    const healed = margin >= startup.graph[3];

    for (let r = 0; r < 4; r++) {
      const rx = cStartX + r * (cW + cGap);
      const isReady = readyP > 0.1;
      drawBox(ctx, rx, cY, cW, cH, {
        fill: isReady
          ? rgba(pal.token, dark ? 0.15 + 0.04 * pulse : 0.08 + 0.03 * pulse)
          : rgba(pal.surface, dark ? 0.55 : 0.72),
        stroke: isReady ? pal.token : r === 3 && !healed ? pal.accent : pal.lineStrong,
        lw: isReady ? 1.7 : 1.15,
        r: 7,
      });
      drawText(ctx, `Rank ${r}`, rx + 10, cY + 14, { mono: true, size: 10.5, weight: 800, color: pal.ink });

      ctx.save();
      ctx.fillStyle = isReady ? pal.token : r === 3 && !healed ? pal.accent : pal.weight;
      ctx.beginPath();
      ctx.arc(rx + cW - 13, cY + 14, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // HBM 分配条
      const mx = rx + 14,
        my = cY + 26,
        mw = cW - 28,
        mh = 86;
      drawBox(ctx, mx, my, mw, mh, {
        fill: rgba(pal.sunken, dark ? 0.55 : 0.45),
        stroke: pal.lineStrong,
        lw: 1.1,
        r: 4,
      });

      const perGiB = (mh - 4) / 16;
      const kvH = (16 - margin) * perGiB;
      const kvTop = my + mh - 2 - kvH;
      drawBox(ctx, mx + 2, kvTop, mw - 4, kvH, {
        fill: rgba(pal.kv, dark ? 0.44 : 0.25),
        stroke: pal.kv,
        r: 2.5,
      });

      const gH = startup.graph[r] * perGiB;
      const spare = margin - startup.graph[r];
      const gTop = kvTop - gH;
      drawBox(ctx, mx + 3, gTop, mw - 6, gH, {
        fill: rgba(spare >= 0 ? pal.token : pal.accent, dark ? 0.58 : 0.36),
        stroke: spare >= 0 ? pal.token : pal.accent,
        r: 2.5,
      });
      drawText(ctx, `录图 ${startup.graph[r]} GiB`, mx + mw / 2, gTop + gH / 2 + 0.5, {
        mono: true,
        size: 8,
        weight: 800,
        color: pal.ink,
        align: "center",
      });

      // 60.96 红线
      ctx.save();
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(mx - 3, my + 3);
      ctx.lineTo(mx + mw + 3, my + 3);
      ctx.stroke();
      ctx.restore();

      drawText(
        ctx,
        `${(spare >= 0 ? "余量 " : "缺口 ") + Math.abs(spare).toFixed(2)} GiB`,
        mx + mw / 2,
        kvTop + kvH / 2,
        {
          mono: true,
          size: 8.2,
          weight: 700,
          color: spare >= 0 ? pal.ink : pal.accent,
          align: "center",
        },
      );

      drawPill(ctx, isReady ? "重启验证通过" : "试算新预算…", rx + cW / 2, cY + 134, {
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
    if (p < 0.52) {
      const retX = lerp(cStartX + cW / 2, cStartX + 3 * (cW + cGap) + cW / 2, lockP);
      const retY = lerp(cY + 10, cY + 38, lockP);
      ctx.save();
      ctx.globalAlpha = p < 0.38 ? 1 : 1 - seg(p, 0.38, 0.52);
      ctx.translate(retX, retY);
      ctx.rotate(t * 1.3);
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.moveTo(-24, 0);
      ctx.lineTo(-11, 0);
      ctx.moveTo(11, 0);
      ctx.lineTo(24, 0);
      ctx.moveTo(0, -24);
      ctx.lineTo(0, -11);
      ctx.moveTo(0, 11);
      ctx.lineTo(0, 24);
      ctx.stroke();
      ctx.restore();
    }

    // 右侧：--gpu-memory-utilization 安全水位仪表 (x: 586..846, y: 12..224)
    instrument(ctx, 586, 12, 260, 212, pal, {
      r: 9,
      stroke: healed ? pal.token : pal.accent,
      lw: 1.5,
    });
    drawText(ctx, "--gpu-memory-utilization", 716, 28, {
      mono: true,
      size: 10,
      weight: 800,
      color: pal.ink,
      align: "center",
    });

    const kx = 716,
      ky = 108,
      kR = 50;
    const angle = (value) =>
      lerp(-2.36, -0.46, (value - retry.utilization) / (startup.utilization - retry.utilization));
    const limit = angle(1 - startup.graph[3] / startup.visible);
    ctx.save();
    ctx.lineWidth = 7.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(kx, ky, kR + 9, -Math.PI * 1.18, limit - 0.065);
    ctx.strokeStyle = rgba(pal.token, dark ? 0.55 : 0.4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(kx, ky, kR + 9, limit + 0.065, Math.PI * 0.18);
    ctx.strokeStyle = rgba(pal.accent, dark ? 0.78 : 0.65);
    ctx.stroke();
    ctx.restore();

    drawText(ctx, "0.85", kx - 46, ky - 44, {
      mono: true,
      size: 10,
      weight: 800,
      color: pal.token,
      align: "center",
    });
    drawText(ctx, "0.92", kx + 52, ky - 26, {
      mono: true,
      size: 10,
      weight: 800,
      color: pal.accent,
      align: "center",
    });

    const ptrAng = angle(curVal);

    ctx.save();
    // Solid enamel and a raised rim avoid the first-use gradient stall.
    ctx.fillStyle = pal.side;
    ctx.beginPath();
    ctx.arc(kx, ky, kR - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = healed ? pal.token : pal.accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(kx, ky - 1, kR - 8, 0, Math.PI * 2);
    ctx.fillStyle = pal.elevated;
    ctx.fill();
    ctx.strokeStyle = pal.innerHighlight;
    ctx.beginPath();
    ctx.arc(kx, ky - 1, kR - 7, Math.PI * 1.08, Math.PI * 1.86);
    ctx.stroke();
    ctx.beginPath();
    for (let i = Math.round(retry.utilization * 100); i <= Math.round(startup.utilization * 100); i++) {
      const tick = angle(i / 100);
      const x = Math.cos(tick),
        y = Math.sin(tick);
      ctx.moveTo(kx + x * 35, ky + y * 35);
      ctx.lineTo(kx + x * 39, ky + y * 39);
    }
    ctx.strokeStyle = pal.lineStrong;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.strokeStyle = healed ? pal.token : pal.accent;
    ctx.lineWidth = 3.6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(kx + Math.cos(ptrAng) * 19, ky + Math.sin(ptrAng) * 19);
    ctx.lineTo(kx + Math.cos(ptrAng) * 38, ky + Math.sin(ptrAng) * 38);
    ctx.stroke();
    ctx.restore();

    drawText(ctx, curVal.toFixed(2), kx, ky + 1, {
      mono: true,
      size: 15,
      weight: 800,
      color: healed ? pal.token : pal.accent,
      align: "center",
    });

    drawText(ctx, "还可减少 ACLGraph 捕获档位", kx, 178, { size: 8.5, color: pal.muted, align: "center" });
    drawPill(ctx, readyP > 0.1 ? "本例 0.85 · 需复测并发容量" : "调整启动参数 0.92 → 0.85", kx, 202, {
      size: 9.5,
      weight: 800,
      h: 21,
      px: 9,
      fill: rgba(readyP > 0.1 ? pal.token : pal.weight, dark ? 0.24 : 0.14),
      stroke: readyP > 0.1 ? pal.token : pal.weight,
      color: readyP > 0.1 ? pal.token : pal.weight,
    });
  }

  PJ.SkyCinema5To8 = { 5: scheduler, 6: chip, 7: parallel, 8: diagnosis };
}
