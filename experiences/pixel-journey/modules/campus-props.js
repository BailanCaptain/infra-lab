/**
 * 《大模型推理之旅》· 2:1 等距硅基推理与昇腾硬件地标绘制模块 (v6)
 * 挂载入口：PJ.CampusProps
 * - 100% 原生 2:1 等距立体棱柱与实时动态微动画，零静态贴图拼凑、零纸质书本、零穿模
 * - 严格对齐 docs/DESIGN.md Porcelain / Basalt 双主题语义色
 */
export function registerCampusProps(PJ) {
var FONT_MONO = '"JetBrains Mono", "Consolas", monospace';

  function isoPt(cx, cy, u, v, z) {
    return {
      x: cx + (u - v),
      y: cy + (u + v) * 0.5 - (z || 0)
    };
  }

  function poly(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
  }

  function fillStrokePoly(ctx, pts, fillCol, strokeCol, lineW) {
    poly(ctx, pts);
    if (fillCol) {
      ctx.fillStyle = fillCol;
      ctx.fill();
    }
    if (strokeCol) {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = lineW || 1.0;
      ctx.stroke();
    }
  }

  // 标准 2:1 等距长方体：u 沿东南(+1,+0.5)，v 沿西南(-1,+0.5)，z 垂直向上
  function drawPrism(ctx, cx, cy, u0, u1, v0, v1, z0, z1, cTop, cLeft, cRight, cStroke, lw) {
    var lineW = lw || 1.05;
    var pLeft = [
      isoPt(cx, cy, u0, v1, z1),
      isoPt(cx, cy, u1, v1, z1),
      isoPt(cx, cy, u1, v1, z0),
      isoPt(cx, cy, u0, v1, z0)
    ];
    var pRight = [
      isoPt(cx, cy, u1, v0, z1),
      isoPt(cx, cy, u1, v1, z1),
      isoPt(cx, cy, u1, v1, z0),
      isoPt(cx, cy, u1, v0, z0)
    ];
    var pTop = [
      isoPt(cx, cy, u0, v0, z1),
      isoPt(cx, cy, u1, v0, z1),
      isoPt(cx, cy, u1, v1, z1),
      isoPt(cx, cy, u0, v1, z1)
    ];

    fillStrokePoly(ctx, pLeft, cLeft, cStroke, lineW);
    fillStrokePoly(ctx, pRight, cRight, cStroke, lineW);
    fillStrokePoly(ctx, pTop, cTop, cStroke, lineW);
  }

  // 接地柔影（2:1 等距菱形投影）
  function drawIsoShadow(ctx, cx, cy, u0, u1, v0, v1, alpha) {
    var pts = [
      isoPt(cx, cy, u0 - 4, v0 - 2, 0),
      isoPt(cx, cy, u1 + 6, v0 - 2, 0),
      isoPt(cx, cy, u1 + 6, v1 + 6, 0),
      isoPt(cx, cy, u0 - 4, v1 + 6, 0)
    ];
    ctx.save();
    poly(ctx, pts);
    ctx.fillStyle = "rgba(10, 14, 22, " + (alpha || 0.16) + ")";
    ctx.fill();
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Act 1: UTF-8 / BPE 激光切分传送带 + [151,936 × d] Embedding 权重矩阵墙
  // --------------------------------------------------------------------------
  function drawAct1TokenizerFoundry(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -54, 56, -26, 20, P.shadowAlpha);

    // 后排三座 [151,936 × d] Safetensors 词表权重矩阵柜
    for (var rk = 0; rk < 3; rk++) {
      var ru = -36 + rk * 26;
      drawPrism(ctx, x, y, ru - 10, ru + 10, -28, -14, 0, 52, P.rackTop, P.rackL, P.rackR, P.outline);
      drawPrism(ctx, x, y, ru - 8, ru + 8, -26, -16, 52, 55, P.tealLight, P.tealFrame, P.tealDark, P.outline, 0.8);
      for (var row = 0; row < 4; row++) {
        var lz = 10 + row * 10;
        var p0 = isoPt(x, y, ru - 7, -13.8, lz + 4);
        var p1 = isoPt(x, y, ru + 7, -13.8, lz + 4);
        var p2 = isoPt(x, y, ru + 7, -13.8, lz);
        var p3 = isoPt(x, y, ru - 7, -13.8, lz);
        var lit = ((row + rk + Math.floor(t * 2.4)) % 3) === 0;
        fillStrokePoly(ctx, [p0, p1, p2, p3], lit ? P.semGlow.token : P.sem.token, null);
      }
    }

    // 主传送带支架与轨道（沿 u 轴 -54..+54）
    drawPrism(ctx, x, y, -54, 54, -8, 12, 0, 6, P.metalTop, P.metalL, P.metalR, P.outline);
    drawPrism(ctx, x, y, -52, 52, -6, 10, 6, 14, P.rackTop, P.rackL, P.rackR, P.outline);

    // 4 枚实时沿轨道滑行的青色 Token 晶体块
    for (var tk = 0; tk < 4; tk++) {
      var prog = (t * 0.32 + tk * 0.25) % 1;
      var tu = -46 + prog * 92;
      var cut = tu > -8;
      var sz = cut ? 4.8 : 6.2;
      drawPrism(
        ctx, x, y, tu - sz, tu + sz, -3.5, 6.5, 14, cut ? 24 : 26,
        cut ? P.semGlow.token : P.semGlow.weight,
        cut ? P.sem.token : P.sem.weight,
        cut ? P.tealDark : "#8F5908",
        P.outline, 0.9
      );
    }

    // 中央 BPE 激光切分龙门架
    drawPrism(ctx, x, y, -16, -2, -10, -6, 14, 44, P.metalTop, P.metalL, P.metalR, P.outline);
    drawPrism(ctx, x, y, -16, -2, 8, 12, 14, 44, P.metalTop, P.metalL, P.metalR, P.outline);
    drawPrism(ctx, x, y, -17, -1, -10, 12, 42, 48, P.brassTop, P.brassL, P.brassR, P.outline);

    // 激光切分脉冲光束
    var beamA = isoPt(x, y, -9, 1, 42);
    var beamB = isoPt(x, y, -9, 1, 15);
    ctx.strokeStyle = P.sem.alert;
    ctx.globalAlpha = 0.55 + 0.35 * Math.sin(t * 9);
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(beamA.x, beamA.y);
    ctx.lineTo(beamB.x, beamB.y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Act 2: 半弧形 8 专家 MoE 路由刀片机柜阵列 (E0..E7) + Q·K·V/RoPE 光学矩阵台
  // --------------------------------------------------------------------------
  function drawAct2MoeExpertBlades(ctx, cx, cy, P, t) {
    var topA = Math.floor(t * 0.95) % 8;
    var topB = (topA + 3) % 8;
    ctx.save();
    for (var i = 0; i < 8; i++) {
      var ang = -Math.PI * 0.92 + (i / 7) * Math.PI * 0.84;
      var bx = cx + Math.cos(ang) * 78;
      var by = cy - 16 + Math.sin(ang) * 32;
      var active = (i === topA || i === topB);

      drawPrism(
        ctx, bx, by, -8, 8, -7, 7, 0, 44,
        active ? P.semGlow.weight : P.rackTop,
        P.rackL,
        P.rackR,
        P.outline
      );

      var led = isoPt(bx, by, 0, 7.2, 32);
      ctx.fillStyle = active ? P.semGlow.weight : P.sem.hccl;
      ctx.fillRect(Math.round(led.x - 4), Math.round(led.y - 2), 8, 4);
      var led2 = isoPt(bx, by, 0, 7.2, 20);
      ctx.fillStyle = active ? "#FFFFFF" : "rgba(140,160,185,0.35)";
      ctx.fillRect(Math.round(led2.x - 3), Math.round(led2.y - 1), 6, 3);

      if (active) {
        var fromP = isoPt(bx, by, 0, 0, 36);
        var toP = isoPt(cx, cy, 0, 0, 22);
        ctx.strokeStyle = P.semGlow.hccl;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(fromP.x, fromP.y);
        ctx.lineTo(toP.x, toP.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawAct2AttentionCore(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -32, 32, -24, 24, P.shadowAlpha);
    // 八角光学矩阵台座 + RoPE 相位盘
    drawPrism(ctx, x, y, -28, 28, -20, 20, 0, 12, P.metalTop, P.metalL, P.metalR, P.outline);
    drawPrism(ctx, x, y, -22, 22, -16, 16, 12, 18, P.rackTop, P.rackL, P.rackR, P.outline);

    // 旋转 RoPE 相位光环
    var ringC = isoPt(x, y, 0, 0, 19);
    ctx.strokeStyle = P.semGlow.hccl;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(ringC.x, ringC.y, 24, 12, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Q / K / V 三色立体张量柱
    drawPrism(ctx, x, y, -14, -6, -6, 2, 18, 36, P.semGlow.token, P.sem.token, P.tealDark, P.outline, 0.9);
    drawPrism(ctx, x, y, -3, 5, -9, -1, 18, 42, P.semGlow.hccl, P.sem.hccl, "#5B2178", P.outline, 0.9);
    drawPrism(ctx, x, y, 7, 15, -4, 4, 18, 34, P.semGlow.weight, P.sem.weight, "#8F5908", P.outline, 0.9);

    var ang = t * 2.1;
    var rx = ringC.x + Math.cos(ang) * 24;
    var ry = ringC.y + Math.sin(ang) * 12;
    ctx.fillStyle = "#FFFFFF";
    ctx.beginPath();
    ctx.arc(rx, ry, 3.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Act 3: lm_head [d → 151,936] Logits 频谱柱与 Top-k / Top-p 采样过滤穹顶
  // --------------------------------------------------------------------------
  function drawAct3LogitsObservatory(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -30, 30, -24, 24, P.shadowAlpha);
    drawPrism(ctx, x, y, -28, 28, -20, 20, 0, 14, P.metalTop, P.metalL, P.metalR, P.outline);
    drawPrism(ctx, x, y, -20, 20, -14, 14, 14, 22, P.tealLight, P.tealFrame, P.tealDark, P.outline);

    var heights = [
      34 + 9 * Math.sin(t * 2.6),
      25 + 7 * Math.cos(t * 2.2),
      18 + 5 * Math.sin(t * 3.0 + 1),
      9,
      6
    ];
    for (var i = 0; i < 5; i++) {
      var u0 = -16 + i * 6.8;
      var keep = i < 3;
      drawPrism(
        ctx, x, y, u0, u0 + 4.8, -3.5, 3.5, 22, 22 + heights[i],
        keep ? P.semGlow.token : P.metalTop,
        keep ? P.sem.token : P.metalL,
        keep ? P.tealDark : P.metalR,
        P.outline, 0.9
      );
    }

    // Top-p = 0.90 激光截断环
    var ringCenter = isoPt(x, y, 0, 0, 42);
    ctx.strokeStyle = P.sem.alert;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(ringCenter.x, ringCenter.y, 28, 13, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 半透明观测穹顶轮廓弧
    var domeBase = isoPt(x, y, 0, 0, 22);
    ctx.strokeStyle = P.glassStroke;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(domeBase.x, domeBase.y, 32, 15, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(domeBase.x, domeBase.y, 32, Math.PI, 0, false);
    ctx.fillStyle = P.glassFill;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Act 4: Prefill / Decode 双阶段流式网关驿站 + TTFT / TPOT 双仪表立柱
  // --------------------------------------------------------------------------
  function drawAct4StreamingGateway(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -46, 46, -24, 24, P.shadowAlpha);

    // 双并行轨底座（上轨 Prefill 批量矩阵轨，下轨 Decode 单流 SSE 轨）
    drawPrism(ctx, x, y, -44, 42, -18, -4, 0, 12, P.rackTop, P.rackL, P.rackR, P.outline);
    drawPrism(ctx, x, y, -44, 42, 4, 18, 0, 12, P.rackTop, P.rackL, P.rackR, P.outline);

    // 入口门控龙门
    drawPrism(ctx, x, y, -42, -30, -19, 19, 12, 32, P.metalTop, P.metalL, P.metalR, P.outline);

    // Prefill 批量光块（密集矩阵块）
    var pProg = (t * 0.48) % 1;
    var pu = -24 + pProg * 58;
    drawPrism(ctx, x, y, pu - 9, pu + 9, -15, -7, 12, 20, P.semGlow.weight, P.sem.weight, "#8F5908", P.outline, 0.85);

    // Decode 流式单 Token 光珠（稳定节奏吐词）
    for (var dk = 0; dk < 3; dk++) {
      var dProg = (t * 0.55 + dk * 0.33) % 1;
      var du = -24 + dProg * 62;
      drawPrism(ctx, x, y, du - 3.5, du + 3.5, 8, 14, 12, 19, P.semGlow.token, P.sem.token, P.tealDark, P.outline, 0.8);
    }

    // 侧立式 TTFT / TPOT 双延迟监测图腾柱
    var tx = x - 56;
    var ty = y - 14;
    drawPrism(ctx, tx, ty, -10, 10, -10, 10, 0, 52, P.rackTop, P.rackL, P.rackR, P.outline);
    var g1 = isoPt(tx, ty, 0, 10.2, 38);
    var g2 = isoPt(tx, ty, 0, 10.2, 22);
    ctx.fillStyle = P.semGlow.weight;
    ctx.fillRect(Math.round(g1.x - 6), Math.round(g1.y - 3), 12, 5);
    ctx.fillStyle = P.semGlow.token;
    ctx.fillRect(Math.round(g2.x - 6), Math.round(g2.y - 3), 12, 5);
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Act 5: 6 座 2:1 等距 HBM3E 物理 KV 块存储阵列 + 中央 Block Table 交叉开关台
  // --------------------------------------------------------------------------
  function drawHbmKvBankStatic(ctx, cx, cy, bankIdx, P, t) {
    ctx.save();
    drawIsoShadow(ctx, cx, cy, -28, 28, -11, 11, P.shadowAlpha);
    drawPrism(ctx, cx, cy, -28, 28, -11, 11, 0, 48, P.rackTop, P.rackL, P.rackR, P.outline);
    drawPrism(ctx, cx, cy, -26, 26, -8, 8, 48, 52, P.brassTop, P.brassL, P.brassR, P.outline);

    var slotCols = [P.sem.token, P.sem.kv, P.semGlow.kv, P.sem.token, P.sem.kv, "rgba(110,125,148,0.35)"];
    var pulseSlot = t ? Math.floor(t * 2.5 + bankIdx) % 6 : -1;
    for (var row = 0; row < 3; row++) {
      var zBase = 8 + row * 12;
      for (var col = 0; col < 6; col++) {
        var uStart = -22 + col * 7.8;
        var cPick = (col === pulseSlot && row === 2) ? "#FFFFFF" : slotCols[(col + row + bankIdx) % slotCols.length];
        var p0 = isoPt(cx, cy, uStart, 11.2, zBase + 8);
        var p1 = isoPt(cx, cy, uStart + 5.6, 11.2, zBase + 8);
        var p2 = isoPt(cx, cy, uStart + 5.6, 11.2, zBase);
        var p3 = isoPt(cx, cy, uStart, 11.2, zBase);
        fillStrokePoly(ctx, [p0, p1, p2, p3], cPick, null);
      }
    }
    ctx.restore();
  }

  function drawAct5BlockTableSwitch(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -32, 32, -20, 20, P.shadowAlpha);
    drawPrism(ctx, x, y, -30, 30, -18, 18, 0, 20, P.metalTop, P.tealFrame, P.tealDark, P.outline);
    drawPrism(ctx, x, y, -24, 24, -13, 13, 20, 26, P.rackTop, P.rackL, P.rackR, P.outline);

    for (var r = -1; r <= 1; r++) {
      for (var c = -2; c <= 2; c++) {
        var active = ((c + r + Math.floor(t * 3.2)) & 3) === 0;
        var mp = isoPt(x, y, c * 7.5, r * 4.5, 26.5);
        ctx.fillStyle = active ? P.semGlow.token : P.sem.kv;
        ctx.fillRect(Math.round(mp.x - 2.5), Math.round(mp.y - 1.5), 5, 3);
      }
    }
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Act 6: 昇腾达芬奇 AI Core 开盖芯片熔炉（16×16×16 Cube 黄金阵列 + Vector + UB）
  // --------------------------------------------------------------------------
  function drawAct6DaVinciCoreLab(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -46, 46, -34, 34, P.shadowAlpha);
    // 封装基板台座 + 翠绿硅中介层 (Interposer)
    drawPrism(ctx, x, y, -44, 44, -32, 32, 0, 16, P.rackTop, P.rackL, P.rackR, P.outline);
    drawPrism(ctx, x, y, -38, 38, -26, 26, 16, 21, "#1B5E56", "#13453F", "#0E332E", P.outline);

    // 16×16×16 Cube 脉动黄金矩阵核（3×3 高亮金砖脉冲）
    var pulse = Math.floor(t * 3.8) % 3;
    for (var cu = 0; cu < 3; cu++) {
      for (var cv = 0; cv < 3; cv++) {
        var hot = (cu === pulse) || (cv === (pulse + 1) % 3);
        var u0 = -29 + cu * 10;
        var v0 = -17 + cv * 10;
        drawPrism(
          ctx, x, y, u0, u0 + 8, v0, v0 + 8, 21, hot ? 38 : 32,
          hot ? "#FFE498" : P.sem.weight,
          "#C88214",
          "#8F5908",
          P.outline, 0.9
        );
      }
    }

    // Vector 向量流水线（青色）与 Unified Buffer（钴蓝片上缓存）
    drawPrism(ctx, x, y, 7, 32, -18, -2, 21, 30, P.semGlow.token, P.sem.token, P.tealDark, P.outline, 0.9);
    drawPrism(ctx, x, y, 7, 32, 2, 18, 21, 30, P.semGlow.kv, P.sem.kv, "#233B96", P.outline, 0.9);

    // 开盖石英防护罩边框 + 顶部散热掀盖
    drawPrism(ctx, x, y, -42, 42, -33, -27, 21, 52, P.metalTop, P.metalL, P.metalR, P.outline);
    var g0 = isoPt(x, y, -38, -26, 44);
    var g1 = isoPt(x, y, 38, -26, 44);
    var g2 = isoPt(x, y, 38, 26, 44);
    var g3 = isoPt(x, y, -38, 26, 44);
    fillStrokePoly(ctx, [g0, g1, g2, g3], P.glassFill, P.tealLight, 1.3);

    // 柔和黄金核心呼吸光晕
    var coreC = isoPt(x, y, -12, -2, 34);
    var glowR = 46 + Math.sin(t * 3.0) * 6;
    var grad = ctx.createRadialGradient(coreC.x, coreC.y, 4, coreC.x, coreC.y, glowR);
    grad.addColorStop(0, "rgba(255, 214, 110, 0.28)");
    grad.addColorStop(1, "rgba(255, 195, 70, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(coreC.x, coreC.y, glowR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Act 7: PD 分离超算机房（Global Proxy + 液冷 P/D 双机柜 + UCM 塔 + 架空 RDMA 桥）
  // --------------------------------------------------------------------------
  function drawGlobalProxyPillar(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -16, 16, -16, 16, P.shadowAlpha);
    drawPrism(ctx, x, y, -14, 14, -14, 14, 0, 48, P.tealLight, P.tealFrame, P.tealDark, P.outline);
    var orb = isoPt(x, y, 0, 0, 56 + Math.sin(t * 3.1) * 2.5);
    ctx.fillStyle = P.semGlow.hccl;
    ctx.beginPath();
    ctx.arc(orb.x, orb.y, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = P.outline;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  function drawPdLiquidRack(ctx, x, y, mode, P, t) {
    // mode: "prefill" (琥珀) | "decode" (青色)
    ctx.save();
    drawIsoShadow(ctx, x, y, -26, 26, -15, 15, P.shadowAlpha);
    var ledCol = mode === "prefill" ? P.semGlow.weight : P.semGlow.token;
    var accentCol = mode === "prefill" ? P.sem.weight : P.sem.token;
    for (var s = 0; s < 2; s++) {
      var uOff = s === 0 ? -13 : 13;
      drawPrism(ctx, x, y, uOff - 10, uOff + 10, -12, 12, 0, 58, P.rackTop, P.rackL, P.rackR, P.outline);
      drawPrism(ctx, x, y, uOff - 7, uOff + 7, -8, 8, 58, 63, P.metalTop, P.metalL, P.metalR, P.outline, 0.9);
      for (var row = 0; row < 5; row++) {
        var lz = 10 + row * 9;
        var lit = ((row + s + Math.floor(t * 3)) % 3) !== 0;
        var p0 = isoPt(x, y, uOff - 6, 12.2, lz + 3.5);
        var p1 = isoPt(x, y, uOff + 6, 12.2, lz + 3.5);
        var p2 = isoPt(x, y, uOff + 6, 12.2, lz);
        var p3 = isoPt(x, y, uOff - 6, 12.2, lz);
        fillStrokePoly(ctx, [p0, p1, p2, p3], lit ? ledCol : accentCol, null);
      }
    }
    ctx.restore();
  }

  function drawUcmStorageTower(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -24, 24, -20, 20, P.shadowAlpha);
    // L3 SSD/UCM -> L2 DRAM -> L1 HBM 三级层叠存储塔
    drawPrism(ctx, x, y, -22, 22, -18, 18, 0, 18, P.rackTop, P.rackL, P.rackR, P.outline);
    drawPrism(ctx, x, y, -17, 17, -14, 14, 18, 36, P.tealLight, P.tealFrame, P.tealDark, P.outline);
    drawPrism(ctx, x, y, -12, 12, -10, 10, 36, 52, P.semGlow.kv, P.sem.kv, "#233B96", P.outline);
    var topGlow = isoPt(x, y, 0, 0, 54);
    ctx.fillStyle = ((Math.floor(t * 2.5) % 2) === 0) ? P.semGlow.hccl : P.semGlow.token;
    ctx.beginPath();
    ctx.ellipse(topGlow.x, topGlow.y, 7, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawRdmaOverheadTray(ctx, pUnit, ucmUnit, dUnit, P, t) {
    ctx.save();
    var yLift = 72;
    var pA = { x: pUnit.x, y: pUnit.y - yLift };
    var pB = { x: ucmUnit.x, y: ucmUnit.y - yLift + 6 };
    var pC = { x: dUnit.x, y: dUnit.y - yLift };

    ctx.strokeStyle = P.outline;
    ctx.lineWidth = 7.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y);
    ctx.lineTo(pB.x, pB.y);
    ctx.lineTo(pC.x, pC.y);
    ctx.stroke();

    ctx.strokeStyle = "#F2B830";
    ctx.lineWidth = 4.6;
    ctx.beginPath();
    ctx.moveTo(pA.x, pA.y);
    ctx.lineTo(pB.x, pB.y);
    ctx.lineTo(pC.x, pC.y);
    ctx.stroke();

    for (var k = 0; k < 3; k++) {
      var prog = (t * 0.62 + k / 3) % 1;
      var gx, gy;
      if (prog < 0.5) {
        var u = prog * 2;
        gx = pA.x + (pB.x - pA.x) * u;
        gy = pA.y + (pB.y - pA.y) * u;
      } else {
        var v = (prog - 0.5) * 2;
        gx = pB.x + (pC.x - pB.x) * v;
        gy = pB.y + (pC.y - pB.y) * v;
      }
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(Math.round(gx - 3), Math.round(gy - 3), 6, 6);
    }
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // Act 8: 60.96 GiB 四段显存液位塔 + 四联屏 NOC 排障台 + Rank 0..7 心跳监控墙
  // --------------------------------------------------------------------------
  function drawAct8VramTower(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -16, 16, -16, 16, P.shadowAlpha);
    drawPrism(ctx, x, y, -14, 14, -14, 14, 0, 10, P.metalTop, P.metalL, P.metalR, P.outline);
    drawPrism(ctx, x, y, -11, 11, -11, 11, 10, 19, "#6E7888", "#505866", "#3A404C", P.outline);
    drawPrism(ctx, x, y, -11, 11, -11, 11, 19, 36, P.semGlow.weight, P.sem.weight, "#8F5908", P.outline);
    drawPrism(ctx, x, y, -11, 11, -11, 11, 36, 44, P.semGlow.hccl, P.sem.hccl, "#622482", P.outline);
    var kvTop = 44 + 17 + Math.sin(t * 2.2) * 1.8;
    drawPrism(ctx, x, y, -11, 11, -11, 11, 44, kvTop, P.semGlow.kv, P.sem.kv, "#233B96", P.outline);
    drawPrism(ctx, x, y, -13, 13, -13, 13, 64, 68, P.sem.alert, "#B83214", "#8A220A", P.outline);

    var topPt = isoPt(x, y, 0, 0, 91);
    var capPt = isoPt(x, y, 0, 0, 72);
    var labelText = "60.96 GiB";
    ctx.font = "700 11px " + FONT_MONO;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    var badgeW = Math.ceil(ctx.measureText(labelText).width + 18);
    var badgeH = 18;
    var bx = topPt.x - badgeW * 0.5;
    var by = topPt.y - badgeH * 0.5;

    ctx.strokeStyle = P.sem.alert;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(topPt.x, by + badgeH);
    ctx.lineTo(capPt.x, capPt.y);
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.shadowColor = P.pillShadow;
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = P.pillBg;
    ctx.strokeStyle = P.sem.alert;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, badgeW, badgeH, 6);
    else ctx.rect(bx, by, badgeW, badgeH);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.stroke();

    ctx.fillStyle = P.sem.alert;
    ctx.beginPath();
    ctx.arc(bx + 7, topPt.y, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = P.ink;
    ctx.fillText(labelText, topPt.x + 3.5, topPt.y + 0.5);
    ctx.restore();
  }

  function drawAct8NocConsole(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -40, 40, -18, 18, P.shadowAlpha);
    // 控制台底座与桌面
    drawPrism(ctx, x, y, -38, 38, -14, 14, 0, 18, P.metalTop, P.tealFrame, P.tealDark, P.outline);
    drawPrism(ctx, x, y, -36, 36, -12, 12, 18, 22, P.rackTop, P.rackL, P.rackR, P.outline);

    // 4 块 mspti 波形与显存遥测屏幕
    var scrCols = [P.semGlow.token, P.semGlow.weight, P.semGlow.kv, P.sem.alert];
    for (var s = 0; s < 4; s++) {
      var u0 = -30 + s * 16;
      drawPrism(ctx, x, y, u0, u0 + 12, -10, -5, 22, 38, P.rackTop, P.rackL, P.rackR, P.outline, 0.9);
      var p0 = isoPt(x, y, u0 + 1.5, -4.8, 35);
      var p1 = isoPt(x, y, u0 + 10.5, -4.8, 35);
      var p2 = isoPt(x, y, u0 + 10.5, -4.8, 25);
      var p3 = isoPt(x, y, u0 + 1.5, -4.8, 25);
      fillStrokePoly(ctx, [p0, p1, p2, p3], "#111824", null);

      var waveY = 29 + Math.sin(t * 3.5 + s) * 2;
      var w0 = isoPt(x, y, u0 + 2.5, -4.7, waveY);
      var w1 = isoPt(x, y, u0 + 9.5, -4.7, 30 - Math.cos(t * 3.5 + s) * 2);
      ctx.strokeStyle = scrCols[s];
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(w0.x, w0.y);
      ctx.lineTo(w1.x, w1.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawAct8RankMatrixBoard(ctx, x, y, P, t) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -26, 26, -8, 8, P.shadowAlpha);
    drawPrism(ctx, x, y, -24, 24, -6, 6, 0, 40, P.rackTop, P.rackL, P.rackR, P.outline);
    var blink = Math.floor(t * 2.2) % 2 === 0;
    for (var r = 0; r < 2; r++) {
      for (var c = 0; c < 4; c++) {
        var idx = r * 4 + c;
        var p = isoPt(x, y, -16 + c * 10, 6.2, 14 + r * 12);
        ctx.fillStyle = (idx === 5 && blink) ? P.sem.alert : P.semGlow.token;
        ctx.fillRect(Math.round(p.x - 3), Math.round(p.y - 3), 6, 6);
      }
    }
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 室内中庭绿植花坛（纯原生 2:1 等距立体结构，严禁出现纸质书本！）
  // --------------------------------------------------------------------------
  function drawAtriumTreePlanter(ctx, x, y, P) {
    ctx.save();
    // 接地投影
    ctx.fillStyle = "rgba(10, 14, 22, " + (P.shadowAlpha || 0.16) + ")";
    ctx.beginPath();
    ctx.ellipse(x + 4, y + 4, 42, 21, 0, 0, Math.PI * 2);
    ctx.fill();

    // 圆形木饰座环 + 石材花池
    ctx.fillStyle = P.woodEdge;
    ctx.strokeStyle = P.outline;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(x, y + 3, 38, 19, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = P.woodTop;
    ctx.beginPath();
    ctx.ellipse(x, y - 3, 38, 19, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = P.planterRim;
    ctx.beginPath();
    ctx.ellipse(x, y - 7, 27, 13.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = P.moss;
    ctx.beginPath();
    ctx.ellipse(x, y - 7, 21, 10.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // 树干
    ctx.fillStyle = P.trunk;
    ctx.strokeStyle = P.outline;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x - 6, y - 8);
    ctx.lineTo(x - 4, y - 48);
    ctx.lineTo(x + 4, y - 48);
    ctx.lineTo(x + 6, y - 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 层次分明的绿植树冠球簇
    var puffs = [
      { dx: -18, dy: -58, r: 19, col: P.leafDark },
      { dx: 18,  dy: -56, r: 18, col: P.leafDark },
      { dx: 0,   dy: -48, r: 20, col: P.leafMid },
      { dx: -14, dy: -70, r: 18, col: P.leafMid },
      { dx: 14,  dy: -68, r: 17, col: P.leafMid },
      { dx: 0,   dy: -78, r: 21, col: P.leafLight },
      { dx: -8,  dy: -84, r: 14, col: P.leafHi }
    ];
    for (var i = 0; i < puffs.length; i++) {
      var pf = puffs[i];
      ctx.fillStyle = pf.col;
      ctx.beginPath();
      ctx.arc(x + pf.dx, y + pf.dy, pf.r, 0, Math.PI * 2);
      ctx.fill();
      if (i < 6) {
        ctx.strokeStyle = P.leafStroke;
        ctx.lineWidth = 1.0;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 室外重型算力设施（800kW CDU 液冷机组 / HVDC 48V 供电舱 / 庭院灌木）
  // --------------------------------------------------------------------------
  function drawExteriorCduChiller(ctx, x, y, P) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -34, 34, -20, 20, P.shadowAlpha);
    drawPrism(ctx, x, y, -32, 32, -18, 18, 0, 34, P.metalTop, P.metalL, P.metalR, P.outline);
    drawPrism(ctx, x, y, -30, 30, -16, 16, 34, 37, P.tealLight, P.tealFrame, P.tealDark, P.outline, 0.85);
    // 侧面散热百叶栅格与液冷状态灯
    for (var lv = 0; lv < 3; lv++) {
      var lz = 8 + lv * 7;
      var l0 = isoPt(x, y, -24, 18.2, lz + 3);
      var l1 = isoPt(x, y, 14, 18.2, lz + 3);
      var l2 = isoPt(x, y, 14, 18.2, lz);
      var l3 = isoPt(x, y, -24, 18.2, lz);
      fillStrokePoly(ctx, [l0, l1, l2, l3], P.rackR, null);
    }
    var led = isoPt(x, y, 22, 18.2, 24);
    ctx.fillStyle = P.semGlow.token;
    ctx.fillRect(Math.round(led.x - 2.5), Math.round(led.y - 2), 5, 4);
    // 顶部双散热风扇口与十字扇叶
    for (var uOff = -15; uOff <= 15; uOff += 30) {
      var fc = isoPt(x, y, uOff, 0, 37.4);
      ctx.fillStyle = P.rackR;
      ctx.beginPath();
      ctx.ellipse(fc.x, fc.y, 11.5, 5.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = P.tealLight;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.strokeStyle = P.metalTop;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(fc.x - 8, fc.y);
      ctx.lineTo(fc.x + 8, fc.y);
      ctx.moveTo(fc.x, fc.y - 4);
      ctx.lineTo(fc.x, fc.y + 4);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawExteriorHvdcSkid(ctx, x, y, P) {
    ctx.save();
    drawIsoShadow(ctx, x, y, -28, 28, -18, 18, P.shadowAlpha);
    drawPrism(ctx, x, y, -26, 26, -16, 16, 0, 30, P.rackTop, P.rackL, P.rackR, P.outline);
    drawPrism(ctx, x, y, -22, 22, -4, 4, 30, 36, P.brassTop, P.brassL, P.brassR, P.outline);
    // 高压母线柜面板缝与警示琥珀灯条
    for (var b = 0; b < 3; b++) {
      var bu = -18 + b * 14;
      var p0 = isoPt(x, y, bu, 16.2, 24);
      var p1 = isoPt(x, y, bu + 9, 16.2, 24);
      var p2 = isoPt(x, y, bu + 9, 16.2, 20);
      var p3 = isoPt(x, y, bu, 16.2, 20);
      fillStrokePoly(ctx, [p0, p1, p2, p3], b === 1 ? P.semGlow.weight : P.sem.weight, null);
    }
    ctx.restore();
  }

  function drawExteriorBush(ctx, x, y, r, P) {
    ctx.save();
    ctx.fillStyle = "rgba(10, 14, 22, 0.14)";
    ctx.beginPath();
    ctx.ellipse(x + 3, y + 3, r * 1.15, r * 0.58, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = P.leafDark;
    ctx.beginPath();
    ctx.arc(x - r * 0.35, y - r * 0.3, r * 0.72, 0, Math.PI * 2);
    ctx.arc(x + r * 0.35, y - r * 0.25, r * 0.68, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = P.leafLight;
    ctx.beginPath();
    ctx.arc(x, y - r * 0.52, r * 0.72, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = P.leafStroke;
    ctx.lineWidth = 1.0;
    ctx.stroke();
    ctx.restore();
  }

  
  PJ.CampusProps = {
    isoPt: isoPt,
    poly: poly,
    fillStrokePoly: fillStrokePoly,
    drawPrism: drawPrism,
    drawIsoShadow: drawIsoShadow,
    drawAct1TokenizerFoundry: drawAct1TokenizerFoundry,
    drawAct2MoeExpertBlades: drawAct2MoeExpertBlades,
    drawAct2AttentionCore: drawAct2AttentionCore,
    drawAct3LogitsObservatory: drawAct3LogitsObservatory,
    drawAct4StreamingGateway: drawAct4StreamingGateway,
    drawHbmKvBankStatic: drawHbmKvBankStatic,
    drawAct5BlockTableSwitch: drawAct5BlockTableSwitch,
    drawAct6DaVinciCoreLab: drawAct6DaVinciCoreLab,
    drawGlobalProxyPillar: drawGlobalProxyPillar,
    drawPdLiquidRack: drawPdLiquidRack,
    drawUcmStorageTower: drawUcmStorageTower,
    drawRdmaOverheadTray: drawRdmaOverheadTray,
    drawAct8VramTower: drawAct8VramTower,
    drawAct8NocConsole: drawAct8NocConsole,
    drawAct8RankMatrixBoard: drawAct8RankMatrixBoard,
    drawAtriumTreePlanter: drawAtriumTreePlanter,
    drawExteriorCduChiller: drawExteriorCduChiller,
    drawExteriorHvdcSkid: drawExteriorHvdcSkid,
    drawExteriorBush: drawExteriorBush
  };
}
