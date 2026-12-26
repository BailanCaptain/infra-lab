import { ChevronRight, Heart, Pause, Play, RotateCcw, Volume2, VolumeX, X, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ARCADE_LEVELS, arcadeCourtNames, arcadeLevelMeta } from "../../content/town/arcadeLevels";
import {
  type ArcadeLevelId,
  type ArcadeState,
  applyWorkbenchAction,
  createWorkbenchGame,
  type G2BudgetGear,
  G3_PREFIX_META,
  type G5Rank,
  type StarCount,
  stepWorkbenchGame,
  WB_H,
  WB_W,
  type WorkbenchAction,
  type WorkbenchGameState,
} from "../../sim/town/arcade";
import type { View } from "../../viz2d/town/camera";
import { arcadeSfx } from "./arcadeSfx";
import "../../design/town/arcade.css";

// Stage D runs as a self-contained hand-drawn 2D pixel workbench cabinet.
// Keep live 3D arcade overlay getters returning null for zero-change WaterTown.tsx compatibility.
const liveArcadeListeners = new Set<(state: ArcadeState | null) => void>();

export function getLiveArcadeState(): ArcadeState | null {
  return null;
}

export function subscribeLiveArcadeState(fn: (state: ArcadeState | null) => void): () => void {
  liveArcadeListeners.add(fn);
  return () => {
    liveArcadeListeners.delete(fn);
  };
}

export interface ArcadeHudProps {
  levelId: ArcadeLevelId;
  view?: View;
  night?: boolean;
  autoStart?: boolean;
  onStateChange?: ((state: ArcadeState | null) => void) | undefined;
  onComplete?: (levelId: ArcadeLevelId, stars: StarCount, score: number) => void;
  onSelectLevel?: (levelId: ArcadeLevelId) => void;
  onExit?: () => void;
}

const INK = "#3A2516";

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function inkBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  r = 6,
  stroke = INK,
  lineWidth = 2,
) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawStorybookMeadow(ctx: CanvasRenderingContext2D, night: boolean, seed = 1) {
  const grad = ctx.createLinearGradient(0, 0, WB_W, WB_H);
  if (night) {
    grad.addColorStop(0, "#1E3328");
    grad.addColorStop(0.5, "#233C2D");
    grad.addColorStop(1, "#1A2C22");
  } else {
    grad.addColorStop(0, "#91BA56");
    grad.addColorStop(0.5, "#7FA849");
    grad.addColorStop(1, "#6C953C");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WB_W, WB_H);

  for (let i = 0; i < 14; i++) {
    const px = ((i * 107 + seed * 41) % 600) + 20;
    const py = ((i * 79 + seed * 29) % 380) + 20;
    const rx = 26 + (i % 4) * 14;
    const ry = 14 + (i % 3) * 8;
    ctx.fillStyle =
      i % 2 === 0
        ? night
          ? "rgba(56,96,64,0.34)"
          : "rgba(162,202,94,0.42)"
        : night
          ? "rgba(20,40,28,0.36)"
          : "rgba(86,126,46,0.32)";
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, (i % 5) * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 24; i++) {
    const gx = ((i * 67 + seed * 19) % 610) + 15;
    const gy = ((i * 53 + seed * 31) % 390) + 15;
    ctx.strokeStyle = night ? "#35593E" : "#4E742D";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(gx - 3, gy);
    ctx.lineTo(gx - 5, gy - 5);
    ctx.moveTo(gx, gy);
    ctx.lineTo(gx, gy - 6);
    ctx.moveTo(gx + 3, gy);
    ctx.lineTo(gx + 5, gy - 5);
    ctx.stroke();
    if (i % 4 === 0) {
      ctx.fillStyle = i % 8 === 0 ? "#FFF4C4" : "#F9B8C6";
      ctx.beginPath();
      ctx.arc(gx + 6, gy - 2, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawPineTree(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, night: boolean) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(s, s);
  ctx.fillStyle = "rgba(32,24,14,0.22)";
  ctx.beginPath();
  ctx.ellipse(2, 16, 16, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  inkBox(ctx, -4, 4, 8, 14, "#7B4F2B", 2, INK, 1.5);
  const tiers = [
    { y: 6, w: 18, h: 15, c: night ? "#234935" : "#446D2E" },
    { y: -4, w: 15, h: 14, c: night ? "#2B5A40" : "#568537" },
    { y: -13, w: 11, h: 13, c: night ? "#38704D" : "#6FA043" },
  ];
  for (const t of tiers) {
    ctx.beginPath();
    ctx.moveTo(0, t.y - t.h);
    ctx.lineTo(t.w, t.y);
    ctx.quadraticCurveTo(0, t.y + 4, -t.w, t.y);
    ctx.closePath();
    ctx.fillStyle = t.c;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.7;
    ctx.stroke();
  }
  ctx.restore();
}

function drawWaterRipples(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  t: number,
  night: boolean,
  flowDir: -1 | 1 = 1,
) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 9);
  ctx.clip();
  const grad = ctx.createLinearGradient(x, y, x, y + h);
  if (night) {
    grad.addColorStop(0, "#19435A");
    grad.addColorStop(0.5, "#245C75");
    grad.addColorStop(1, "#15394D");
  } else {
    grad.addColorStop(0, "#378B91");
    grad.addColorStop(0.5, "#5AB8B6");
    grad.addColorStop(1, "#35868D");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Separate top & bottom shore foam paths so no vertical lines connect them!
  ctx.fillStyle = night ? "rgba(185,238,248,0.28)" : "rgba(246,253,252,0.68)";
  ctx.fillRect(x, y, w, 4);
  ctx.fillRect(x, y + h - 4, w, 4);
  for (let fx = x + 8; fx < x + w; fx += 24) {
    const wob = Math.sin(t * 2.4 + fx * 0.08) * 1.4;
    ctx.beginPath();
    ctx.arc(fx, y + 4 + wob, 4.2, 0, Math.PI);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.arc(fx + 10, y + h - 4 - wob, 4.0, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = night ? "rgba(180,238,248,0.3)" : "rgba(246,253,252,0.52)";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  for (let row = 0; row < 3; row++) {
    const ry = y + 16 + row * ((h - 30) / 2);
    for (let i = 0; i < 6; i++) {
      const span = w + 84;
      const offset = (((i * 114 + row * 39 + t * 52 * flowDir) % span) + span) % span;
      const rx = x - 42 + offset;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.quadraticCurveTo(rx + 12, ry - 2.5, rx + 24, ry);
      ctx.stroke();
    }
  }
  ctx.restore();
  roundRectPath(ctx, x, y, w, h, 9);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.2;
  ctx.stroke();
}

function drawCrystal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  highlight = false,
) {
  inkBox(ctx, x, y, w, h, color, 6, highlight ? "#FFE066" : INK, highlight ? 2.6 : 1.9);
  ctx.fillStyle = "rgba(255,252,238,0.38)";
  ctx.beginPath();
  ctx.moveTo(x + 3, y + h - 5);
  ctx.lineTo(x + 3, y + 3);
  ctx.lineTo(x + w - 4, y + 3);
  ctx.lineTo(x + w - 9, y + 9);
  ctx.lineTo(x + 9, y + 9);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "#FFFDF8";
  ctx.fillRect(x + 6, y + 5, 3, 3);
}

function drawParticlesAndPopups(ctx: CanvasRenderingContext2D, s: WorkbenchGameState) {
  for (const p of s.particles) {
    const a = Math.max(0, 1 - p.age / p.ttl);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;

  // Render the latest active tactical toast in a dedicated zero-overlap slot per level
  // with an opaque solid parchment-backed capsule so underlying text never ghosts through.
  const pop = s.popups[s.popups.length - 1];
  if (!pop) return;
  const life = pop.age / pop.ttl;
  const a = life < 0.72 ? 1 : Math.max(0, (1 - life) / 0.28);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = "center";
  ctx.font = "800 11.5px var(--font-sans), sans-serif";
  const maxW = s.levelId === 1 ? 228 : s.levelId === 3 ? 212 : 264;
  const rawW = ctx.measureText(pop.text).width + 20;
  const tw = Math.min(maxW, Math.max(108, rawW));

  const anchors: Record<ArcadeLevelId, { x: number; y: number }> = {
    1: { x: 500, y: 309 },
    2: { x: 492, y: 285 },
    3: { x: 360, y: 242 },
    4: { x: 394, y: 338 },
    5: { x: 320, y: 311 },
  };
  const anchor = anchors[s.levelId];
  const px = Math.max(tw / 2 + 12, Math.min(WB_W - tw / 2 - 12, anchor.x));
  const py = anchor.y;
  const accent =
    pop.tone === "danger"
      ? "#C92A2A"
      : pop.tone === "gold"
        ? "#C07A10"
        : pop.tone === "plum"
          ? "#8E44AD"
          : "#0B877D";
  const fill = pop.tone === "danger" ? "#FDE7E4" : "#FAF3E1";

  // Crisp opaque shadow + warm parchment solid backing + colored status dot
  ctx.fillStyle = "rgba(32,20,10,0.28)";
  roundRectPath(ctx, px - tw / 2 + 2, py - 10, tw, 22, 11);
  ctx.fill();
  inkBox(ctx, px - tw / 2, py - 12, tw, 22, fill, 11, accent, 2.2);
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(px - tw / 2 + 10, py - 1, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pop.tone === "danger" ? "#9C1C1C" : INK;
  ctx.fillText(pop.text, px + 4, py + 3, tw - 22);
  ctx.restore();
}

// ============================================================================
// G1: #18 PagedAttention Dynamic KV Pool + CPU Swap + Baseline OOM Comparator
// ============================================================================
const G1_GRID_X = 180;
const G1_GRID_Y = 86;
const G1_CELL = 44;
const G1_GAP = 4;

function drawGame1(ctx: CanvasRenderingContext2D, s: WorkbenchGameState, night: boolean) {
  drawStorybookMeadow(ctx, night, 1);
  drawPineTree(ctx, 26, 392, 0.72, night);
  drawPineTree(ctx, 616, 392, 0.72, night);

  const g1 = s.g1;
  const free = g1.cells.filter((c) => c.seqId === null).length;
  const used = 24 - free;

  // Top Continuous Allocation Baseline vs PagedAttention Comparator Bar
  inkBox(ctx, 14, 10, 612, 42, night ? "#1F2E3E" : "#FAF1DA", 9, INK, 2.2);
  ctx.textAlign = "left";
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillStyle = night ? "#F4EBD6" : INK;
  ctx.fillText("传统连续分配基线", 24, 28);
  // 24 tiny baseline blocks showing fragmentation gaps
  for (let i = 0; i < 24; i++) {
    const bx = 136 + i * 11;
    const occ = g1.baselineBlocks[i] !== null;
    ctx.fillStyle = occ ? "#B87846" : night ? "#2D3F52" : "#E5D8B8";
    ctx.fillRect(bx, 18, 9, 14);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.strokeRect(bx, 18, 9, 14);
  }
  inkBox(ctx, 408, 16, 104, 24, "#D63A32", 6, INK, 1.5);
  ctx.fillStyle = "#FFFDF8";
  ctx.textAlign = "center";
  ctx.font = "800 11.5px var(--font-mono), monospace";
  ctx.fillText(`碎片 OOM ×${g1.baselineOomCount}`, 460, 32);

  inkBox(ctx, 518, 16, 100, 24, "#0F8E82", 6, INK, 1.5);
  ctx.fillStyle = "#FFFDF8";
  ctx.fillText(`Paged ${used}/24`, 568, 32);

  // Left: Incoming Prefill Queue
  inkBox(ctx, 14, 60, 146, 224, night ? "#223344" : "#F5E9CE", 10, INK, 2.2);
  ctx.textAlign = "center";
  ctx.fillStyle = night ? "#F4EBD6" : INK;
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText(`待接请求 (${g1.queue.length}/3)`, 87, 79);
  for (let i = 0; i < g1.queue.length; i++) {
    const q = g1.queue[i]!;
    const qy = 88 + i * 62;
    const urgent = q.patience < 4.5;
    inkBox(ctx, 22, qy, 130, 56, urgent ? "#FCE1DC" : "#FFFDF6", 8, urgent ? "#C92A2A" : INK, 1.8);
    ctx.fillStyle = q.color;
    ctx.fillRect(26, qy + 6, 8, 44);
    ctx.textAlign = "left";
    ctx.fillStyle = INK;
    ctx.font = "800 12px var(--font-sans), sans-serif";
    ctx.fillText(q.label, 40, qy + 22);
    ctx.font = "700 11px var(--font-mono), monospace";
    ctx.fillStyle = "#5B4330";
    ctx.fillText(`入${q.prefillPages}→终${q.targetPages}页`, 40, qy + 38);
    // Patience bar
    const pRatio = Math.max(0, q.patience / q.maxPatience);
    ctx.fillStyle = "#E4D7BC";
    ctx.fillRect(40, qy + 44, 104, 6);
    ctx.fillStyle = urgent ? "#D63A32" : "#159E8E";
    ctx.fillRect(40, qy + 44, 104 * pRatio, 6);
  }
  if (g1.queue.length === 0) {
    ctx.fillStyle = night ? "#9EB2C4" : "#7A6248";
    ctx.font = "600 12px var(--font-sans), sans-serif";
    ctx.fillText("队列清空 · 稳步解码中", 87, 175);
  }

  // Center: 6x4 Stone Creek HBM KV Pool
  inkBox(ctx, 170, 60, 304, 224, night ? "#1C3542" : "#5F8F96", 10, INK, 2.4);
  ctx.textAlign = "left";
  ctx.fillStyle = "#FFFDF6";
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText(`HBM KV 物理页池 · 空余 ${free} 页`, 182, 78);
  if (g1.deadlockSec > 0) {
    ctx.textAlign = "right";
    ctx.fillStyle = "#FFD166";
    ctx.fillText(`⚠️ 死锁 ${g1.deadlockSec.toFixed(1)}/${g1.deadlockLimit}s`, 464, 78);
  }

  for (const c of g1.cells) {
    const cx = G1_GRID_X + c.col * (G1_CELL + G1_GAP);
    const cy = G1_GRID_Y + c.row * (G1_CELL + G1_GAP);
    if (c.seqId === null) {
      inkBox(ctx, cx, cy, G1_CELL, G1_CELL, night ? "#234959" : "#75B9BC", 6, "rgba(58,37,22,0.55)", 1.4);
    } else {
      const sel = c.seqId === g1.selectedSeqId;
      drawCrystal(ctx, cx, cy, G1_CELL, G1_CELL, c.color, sel);
      ctx.textAlign = "center";
      ctx.fillStyle = "#FFFDF8";
      ctx.font = "800 11px var(--font-mono), monospace";
      ctx.fillText(`#${c.seqId}`, cx + G1_CELL / 2, cy + 20);
      ctx.font = "700 10.5px var(--font-sans), sans-serif";
      ctx.fillText(c.label, cx + G1_CELL / 2, cy + 35);
    }
  }

  // Right: 4-Slot CPU Swap Buffer Dock
  const swapUsed = g1.swapSlots.reduce((acc, sw) => acc + sw.pages, 0);
  inkBox(ctx, 484, 60, 142, 224, night ? "#2A2438" : "#EFE2F7", 10, INK, 2.2);
  ctx.textAlign = "center";
  ctx.fillStyle = night ? "#F4EBD6" : INK;
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText(`CPU 换出区 (${swapUsed}/4页)`, 555, 79);
  for (let i = 0; i < 4; i++) {
    const sx = 496 + (i % 2) * 60;
    const sy = 90 + Math.floor(i / 2) * 34;
    const filled = i < swapUsed;
    inkBox(ctx, sx, sy, 54, 28, filled ? "#9C52C9" : night ? "#39304C" : "#DFCFE9", 6, INK, 1.5);
    ctx.fillStyle = filled ? "#FFFDF8" : night ? "#A89BBF" : "#735F82";
    ctx.font = "700 11px var(--font-mono), monospace";
    ctx.fillText(filled ? "SWAP" : `槽${i + 1}`, sx + 27, sy + 18);
  }
  for (let i = 0; i < g1.swapSlots.length; i++) {
    const sw = g1.swapSlots[i]!;
    const sy = 166 + i * 52;
    inkBox(ctx, 492, sy, 126, 46, "#FFFDF6", 7, INK, 1.6);
    ctx.fillStyle = sw.color;
    ctx.fillRect(496, sy + 5, 7, 36);
    ctx.textAlign = "left";
    ctx.fillStyle = INK;
    ctx.font = "800 11.5px var(--font-sans), sans-serif";
    ctx.fillText(`#${sw.id} ${sw.label}`, 508, sy + 19);
    ctx.font = "700 11px var(--font-mono), monospace";
    ctx.fillStyle = "#6F3696";
    ctx.fillText(`占${sw.pages}页 [W]换回`, 508, sy + 36);
  }
  if (g1.swapSlots.length === 0) {
    ctx.fillStyle = night ? "#BCAED4" : "#6A567C";
    ctx.font = "600 11.5px var(--font-sans), sans-serif";
    ctx.fillText("空置 · 满池时 [S]换出", 555, 212);
  }

  // Bottom: Active Decoding Sequences Strip (Clickable cards + Growth Progress!)
  inkBox(ctx, 14, 294, 612, 114, night ? "#1F2E3E" : "#FAF1DA", 10, INK, 2.2);
  ctx.textAlign = "left";
  ctx.fillStyle = night ? "#F4EBD6" : INK;
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText("活跃解码序列 (每 ~2s 自动 +1 页 · 点选后按 [S]换出 或 [X]重算)", 24, 313);

  const visible = g1.active.slice(0, 6);
  for (let i = 0; i < visible.length; i++) {
    const seq = visible[i]!;
    const sx = 24 + i * 99;
    const sy = 322;
    const sel = seq.id === g1.selectedSeqId;
    inkBox(
      ctx,
      sx,
      sy,
      93,
      76,
      seq.starved ? "#FCE0DC" : sel ? "#FFF3C4" : "#FFFDF6",
      8,
      sel ? "#C07A10" : seq.starved ? "#C92A2A" : INK,
      sel ? 2.6 : 1.7,
    );
    ctx.fillStyle = seq.color;
    ctx.fillRect(sx + 6, sy + 6, 81, 6);
    ctx.textAlign = "center";
    ctx.fillStyle = INK;
    ctx.font = "800 11.5px var(--font-sans), sans-serif";
    ctx.fillText(`#${seq.id} ${seq.label.slice(0, 4)}`, sx + 46, sy + 27);
    ctx.font = "800 13px var(--font-mono), monospace";
    ctx.fillStyle = seq.pages >= seq.targetPages - 1 ? "#0B877D" : INK;
    ctx.fillText(`${seq.pages}/${seq.targetPages} 页`, sx + 46, sy + 46);
    // Growth progress bar
    const gRatio = Math.min(1, seq.growTimer / seq.growInterval);
    ctx.fillStyle = "#E5D8B8";
    ctx.fillRect(sx + 8, sy + 55, 77, 8);
    ctx.fillStyle = seq.starved ? "#D63A32" : "#159E8E";
    ctx.fillRect(sx + 8, sy + 55, 77 * gRatio, 8);
    ctx.font = "700 10px var(--font-sans), sans-serif";
    ctx.fillStyle = seq.starved ? "#C92A2A" : "#6D543D";
    ctx.fillText(
      seq.starved ? "缺页窒息!" : seq.pages === seq.targetPages ? "即将释页" : "+1页生长中",
      sx + 46,
      sy + 72,
    );
  }
}

// ============================================================================
// G2: #20 Chunked Prefill Budget Throttle (TTFT vs TPOT Redline)
// ============================================================================
const G2_GEARS: readonly G2BudgetGear[] = [256, 512, 1024, 2048];

function drawGame2(ctx: CanvasRenderingContext2D, s: WorkbenchGameState, night: boolean) {
  drawStorybookMeadow(ctx, night, 2);
  const g2 = s.g2;
  const overRedline = g2.stepLatencyMs > g2.tpotRedlineMs;

  // Top Dual-Gauge Telemetry Bar: Step Latency vs 50ms TPOT Redline + GPU MFU
  inkBox(ctx, 14, 10, 612, 66, night ? "#1F2E3E" : "#FAF1DA", 10, INK, 2.2);

  // Left Gauge: Step Latency ms vs 50ms Redline
  ctx.textAlign = "left";
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillStyle = overRedline ? "#D63A32" : night ? "#F4EBD6" : INK;
  ctx.fillText(`单步延迟: ${Math.round(g2.displayLatencyMs)}ms (红线 50ms)`, 24, 29);
  ctx.fillStyle = night ? "#2D3F52" : "#E5D8B8";
  ctx.fillRect(24, 36, 210, 14);
  const latRatio = Math.min(1, g2.displayLatencyMs / 130);
  ctx.fillStyle = overRedline ? "#E0483E" : g2.displayLatencyMs > 42 ? "#E5A024" : "#159E8E";
  ctx.fillRect(24, 36, 210 * latRatio, 14);
  // 50ms redline marker
  const redX = 24 + (50 / 130) * 210;
  ctx.strokeStyle = "#C92A2A";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(redX, 33);
  ctx.lineTo(redX, 53);
  ctx.stroke();
  // TPOT stress sub-bar
  ctx.font = "700 11px var(--font-mono), monospace";
  ctx.fillStyle = g2.tpotStress > 45 ? "#D63A32" : night ? "#B6C5D4" : "#6D543D";
  ctx.fillText(`TPOT 过载累积: ${Math.round(g2.tpotStress)}%`, 24, 66);

  // Right Gauge: GPU MFU + Wave Banner
  ctx.fillStyle = night ? "#F4EBD6" : INK;
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText(`NPU 算力利用率 MFU: ${g2.mfuPct}%`, 258, 29);
  ctx.fillStyle = night ? "#2D3F52" : "#E5D8B8";
  ctx.fillRect(258, 36, 150, 14);
  ctx.fillStyle = g2.mfuPct >= 55 ? "#159E8E" : "#D98A2B";
  ctx.fillRect(258, 36, 150 * (g2.mfuPct / 100), 14);

  inkBox(ctx, 420, 18, 196, 48, night ? "#293C50" : "#FFF6DD", 8, INK, 1.6);
  ctx.textAlign = "center";
  ctx.fillStyle = night ? "#FFD978" : "#8B4E12";
  ctx.font = "800 11.5px var(--font-sans), sans-serif";
  ctx.fillText(g2.waveTitle.slice(0, 16), 518, 36);
  ctx.fillStyle = night ? "#E5EEF6" : INK;
  ctx.font = "700 11px var(--font-sans), sans-serif";
  ctx.fillText(`并发解码 ${g2.activeDecodes} 路 · 预算 ${g2.budget}`, 518, 55);

  // Upper River: Prefill Timber Logs racing toward TTFT Redline
  drawWaterRipples(ctx, 14, 86, 612, 112, s.elapsedSec, night, 1);

  // Hand-drawn wooden riverbank fence posts along upper bank
  ctx.fillStyle = "#8A5A2F";
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.4;
  ctx.fillRect(18, 82, 604, 5);
  ctx.strokeRect(18, 82, 604, 5);
  for (let fx = 28; fx <= 610; fx += 44) {
    inkBox(ctx, fx, 79, 6, 11, "#6E4420", 1.5, INK, 1.3);
  }

  // Left-bank rotating cedar & brass waterwheel
  ctx.save();
  ctx.translate(44, 142);
  const wheelAngle = s.elapsedSec * (overRedline ? 0.5 : 2.4);
  ctx.rotate(wheelAngle);
  for (let sp = 0; sp < 8; sp++) {
    ctx.rotate(Math.PI / 4);
    inkBox(ctx, -3, -24, 6, 48, "#8C582B", 2, INK, 1.4);
    inkBox(ctx, -5, -26, 10, 6, "#C88C46", 1.5, INK, 1.3);
  }
  ctx.beginPath();
  ctx.arc(0, 0, 17, 0, Math.PI * 2);
  ctx.strokeStyle = "#C99442";
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = "#F0C96E";
  ctx.beginPath();
  ctx.arc(0, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // TTFT Finish/Timeout Redline Wall on right
  ctx.fillStyle = "rgba(214,58,50,0.22)";
  ctx.fillRect(546, 88, 78, 108);
  ctx.strokeStyle = "#E0483E";
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(546, 88);
  ctx.lineTo(546, 196);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.textAlign = "center";
  ctx.fillStyle = "#FFFDF6";
  ctx.font = "800 11.5px var(--font-sans), sans-serif";
  ctx.fillText("TTFT红线", 585, 144);

  // Emergency Gate visual sluice barrier
  if (g2.gateRemaining > 0) {
    inkBox(ctx, 64, 92, 26, 100, "#D9922B", 5, INK, 2);
    for (let gy = 100; gy < 184; gy += 14) {
      ctx.strokeStyle = "#5C3618";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(67, gy);
      ctx.lineTo(87, gy);
      ctx.stroke();
    }
    ctx.fillStyle = "#FFFDF8";
    ctx.font = "800 10.5px var(--font-mono), monospace";
    ctx.fillText("闸", 77, 134);
    ctx.fillText(`${g2.gateRemaining.toFixed(1)}`, 77, 152);
  }

  // Storybook bark-grained timber logs with tree-ring cross-section & golden chunk saw notches
  for (let i = 0; i < g2.rafts.length; i++) {
    const r = g2.rafts[i]!;
    const rx = Math.max(76, Math.min(426, r.x));
    const ry = 98 + (i % 2) * 46;
    const rw = 122;
    const rh = 38;
    const isPrio = r.id === g2.priorityRaftId;
    const pct = Math.min(1, r.tokensDone / r.tokensTotal);
    const ttftUrgent = r.ttftElapsed / r.ttftLimit > 0.72;

    // Water shadow beneath log
    ctx.fillStyle = "rgba(18,46,56,0.34)";
    ctx.beginPath();
    ctx.ellipse(rx + rw / 2, ry + rh + 2, rw * 0.48, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cylindrical bark body
    const bark = ctx.createLinearGradient(rx, ry, rx, ry + rh);
    if (ttftUrgent) {
      bark.addColorStop(0, "#E07A5F");
      bark.addColorStop(0.5, "#B84C35");
      bark.addColorStop(1, "#7F2E22");
    } else {
      bark.addColorStop(0, "#B87A40");
      bark.addColorStop(0.45, "#8E5728");
      bark.addColorStop(1, "#633B1A");
    }
    inkBox(ctx, rx, ry, rw - 10, rh, "#8E5728", 12, isPrio ? "#FFE066" : INK, isPrio ? 2.8 : 2);
    roundRectPath(ctx, rx + 2, ry + 2, rw - 14, rh - 4, 10);
    ctx.fillStyle = bark;
    ctx.fill();

    // Horizontal bark grain lines
    ctx.strokeStyle = "rgba(58,37,22,0.45)";
    ctx.lineWidth = 1.2;
    for (let g = 0; g < 3; g++) {
      const gy = ry + 9 + g * 10;
      ctx.beginPath();
      ctx.moveTo(rx + 10, gy);
      ctx.lineTo(rx + rw - 24, gy);
      ctx.stroke();
    }

    // Golden chunk saw-cut notches along log
    for (let n = 1; n <= 3; n++) {
      const nx = rx + (n * (rw - 18)) / 4;
      ctx.strokeStyle = "#FFD978";
      ctx.lineWidth = 1.8;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(nx, ry + 3);
      ctx.lineTo(nx, ry + rh - 12);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Right cut timber face with concentric growth rings
    ctx.fillStyle = "#EBD19B";
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(rx + rw - 10, ry + rh / 2, 9, rh / 2 - 1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = "#A4723B";
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(rx + rw - 10, ry + rh / 2, 5, rh / 3 - 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#7D4E24";
    ctx.beginPath();
    ctx.arc(rx + rw - 10, ry + rh / 2, 2, 0, Math.PI * 2);
    ctx.fill();

    // Chunk slice progress ribbon + crisp parchment label
    ctx.fillStyle = "#3A2516";
    ctx.fillRect(rx + 8, ry + 25, rw - 28, 7);
    ctx.fillStyle = "#22C5A9";
    ctx.fillRect(rx + 8, ry + 25, (rw - 28) * pct, 7);
    ctx.textAlign = "center";
    ctx.fillStyle = "#FFFDF6";
    ctx.font = "800 11px var(--font-sans), sans-serif";
    ctx.fillText(`${isPrio ? "★ " : ""}${r.label} ${Math.round(pct * 100)}%`, rx + (rw - 14) / 2, ry + 18);
  }

  // Middle Deck: 4-Gear Brass Budget Throttle + Emergency Gate Lever
  inkBox(ctx, 14, 206, 612, 56, night ? "#223344" : "#EFE0BE", 10, INK, 2.2);
  for (let i = 0; i < G2_GEARS.length; i++) {
    const gear = G2_GEARS[i]!;
    const gx = 24 + i * 108;
    const active = g2.budget === gear;
    inkBox(ctx, gx, 215, 98, 38, active ? "#0F8E82" : "#FFF8E6", 8, INK, active ? 2.4 : 1.8);
    ctx.textAlign = "center";
    ctx.fillStyle = active ? "#FFFDF8" : INK;
    ctx.font = "800 13px var(--font-mono), monospace";
    ctx.fillText(`[${i + 1}] ${gear}`, gx + 49, 239);
  }
  const gateReady = g2.gateCooldown <= 0;
  inkBox(
    ctx,
    460,
    215,
    156,
    38,
    g2.gateRemaining > 0 ? "#E5A024" : gateReady ? "#F4C24D" : "#C9BCA4",
    8,
    INK,
    2,
  );
  ctx.fillStyle = INK;
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText(
    g2.gateRemaining > 0
      ? `闸门生效 ${g2.gateRemaining.toFixed(1)}s`
      : gateReady
        ? "[Space] 紧急准入闸"
        : `准入闸冷却 ${g2.gateCooldown.toFixed(1)}s`,
    538,
    239,
  );

  // Lower River: Pointed Honey-Wood Decode Skiffs with Bow Lantern & White Foam Wake
  drawWaterRipples(ctx, 14, 270, 612, 138, s.elapsedSec, night, 1);
  ctx.textAlign = "left";
  ctx.fillStyle = "#FFFDF6";
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText(
    overRedline
      ? "⚠️ Decode 吐字河道严重卡顿！(单步 > 50ms)"
      : `Decode 丝滑吐字河道 · ${g2.activeDecodes} 艘木快艇并发出字中`,
    26,
    290,
  );
  for (const b of g2.boats) {
    const jx = b.jitter > 0 ? Math.sin(s.elapsedSec * 42 + b.id) * 4 * b.jitter : 0;
    const jy = b.jitter > 0 ? Math.cos(s.elapsedSec * 36 + b.id) * 3 * b.jitter : 0;
    const bx = b.x + jx;
    const by = b.y + 22 + jy;
    const lagging = b.jitter > 0.3;

    // Animated white V-shaped wake behind stern
    ctx.strokeStyle = "rgba(246,253,252,0.72)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bx - 28, by - 2);
    ctx.lineTo(bx - 46 - ((s.elapsedSec * 12) % 8), by - 10);
    ctx.moveTo(bx - 28, by + 2);
    ctx.lineTo(bx - 46 - ((s.elapsedSec * 12) % 8), by + 10);
    ctx.stroke();

    // Pointed honey-wood hull
    ctx.fillStyle = lagging ? "#D94C3F" : "#DDA250";
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bx - 28, by - 9);
    ctx.lineTo(bx + 14, by - 11);
    ctx.quadraticCurveTo(bx + 29, by - 6, bx + 34, by);
    ctx.quadraticCurveTo(bx + 29, by + 6, bx + 14, by + 11);
    ctx.lineTo(bx - 28, by + 9);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Recessed inner deck planks
    ctx.fillStyle = lagging ? "#A63228" : "#B57834";
    ctx.beginPath();
    ctx.moveTo(bx - 22, by - 5);
    ctx.lineTo(bx + 11, by - 6);
    ctx.lineTo(bx + 22, by);
    ctx.lineTo(bx + 11, by + 6);
    ctx.lineTo(bx - 22, by + 5);
    ctx.closePath();
    ctx.fill();

    // Glowing jade token crystal cargo inside boat
    drawCrystal(ctx, bx - 12, by - 6, 16, 12, lagging ? "#FF7B6B" : "#22C5B0", false);

    // Warm brass bow lantern at pointed prow
    ctx.fillStyle = lagging ? "#FF5D4D" : "#FFE066";
    ctx.beginPath();
    ctx.arc(bx + 24, by, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
}

// ============================================================================
// G3: #21 RadixAttention 4-Slot Pin Cache & Hot/Cold Eviction
// ============================================================================
function drawGame3(ctx: CanvasRenderingContext2D, s: WorkbenchGameState, night: boolean) {
  drawStorybookMeadow(ctx, night, 3);
  const g3 = s.g3;

  // Top 5-Request Forecast Ribbon
  inkBox(ctx, 14, 10, 612, 56, night ? "#1F2E3E" : "#FAF1DA", 10, INK, 2.2);
  ctx.textAlign = "left";
  ctx.fillStyle = night ? "#F4EBD6" : INK;
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText("未来 5 路预告", 24, 42);
  const preview = g3.forecast.slice(0, 5);
  for (let i = 0; i < 5; i++) {
    const req = preview[i];
    const px = 114 + i * 100;
    if (!req) {
      inkBox(ctx, px, 20, 92, 36, night ? "#28394B" : "#ECE0C4", 7, INK, 1.4);
      continue;
    }
    const meta = G3_PREFIX_META[req.prefix];
    inkBox(ctx, px, 20, 92, 36, meta.hot ? "#FFFDF6" : "#E6E8EC", 7, meta.color, 2);
    ctx.fillStyle = meta.color;
    ctx.fillRect(px + 4, 24, 6, 28);
    ctx.textAlign = "left";
    ctx.fillStyle = INK;
    ctx.font = "800 11px var(--font-sans), sans-serif";
    ctx.fillText(meta.short, px + 14, 36);
    ctx.font = "700 10px var(--font-mono), monospace";
    ctx.fillStyle = meta.hot ? "#0F8E82" : "#6A737D";
    ctx.fillText(meta.hot ? "热点前缀" : "一次性噪点", px + 14, 50);
  }

  // 4-Slot HBM Radix Prefix Cache
  for (let i = 0; i < 4; i++) {
    const sl = g3.slots[i]!;
    const sx = 14 + i * 119;
    const sy = 78;
    const occupied = sl.prefix !== null;
    const meta = sl.prefix ? G3_PREFIX_META[sl.prefix] : null;
    const isHitNow = occupied && g3.current !== null && g3.current.prefix === sl.prefix;
    inkBox(
      ctx,
      sx,
      sy,
      111,
      118,
      isHitNow ? "#D9F7EF" : night ? "#223446" : "#FFFBF0",
      10,
      isHitNow ? "#0B877D" : sl.pinned ? "#D49724" : INK,
      isHitNow || sl.pinned ? 2.8 : 2,
    );
    ctx.textAlign = "left";
    ctx.font = "800 11px var(--font-mono), monospace";
    ctx.fillStyle = night && !isHitNow ? "#B8C7D6" : "#6E5239";
    ctx.fillText(`SLOT #${i + 1}`, sx + 8, sy + 18);
    if (sl.pinned) {
      ctx.textAlign = "right";
      ctx.fillStyle = "#C07A10";
      ctx.fillText("🔒 PIN", sx + 103, sy + 18);
    }

    if (meta) {
      // Cedar wooden scroll roller caps on left & right of cached prefix scroll
      inkBox(ctx, sx + 5, sy + 24, 6, 52, "#8C582B", 3, INK, 1.4);
      inkBox(ctx, sx + 100, sy + 24, 6, 52, "#8C582B", 3, INK, 1.4);
      inkBox(ctx, sx + 10, sy + 27, 91, 46, meta.color, 5, INK, 1.6);
      ctx.fillStyle = "rgba(255,250,235,0.22)";
      ctx.fillRect(sx + 12, sy + 29, 87, 7);
      ctx.textAlign = "center";
      ctx.fillStyle = "#FFFDF8";
      ctx.font = "800 12px var(--font-sans), sans-serif";
      ctx.fillText(meta.short, sx + 55, sy + 47);
      ctx.font = "700 10.5px var(--font-mono), monospace";
      ctx.fillText(`命中 ×${sl.hitCount}`, sx + 55, sy + 64);

      // Clickable Pin & Evict mini buttons
      inkBox(ctx, sx + 8, sy + 82, 60, 26, sl.pinned ? "#F4C24D" : "#F1E3C4", 6, INK, 1.5);
      ctx.fillStyle = INK;
      ctx.font = "800 11px var(--font-sans), sans-serif";
      ctx.fillText(sl.pinned ? "解锁" : `[${i + 1}]Pin`, sx + 38, sy + 99);

      inkBox(ctx, sx + 73, sy + 82, 30, 26, "#FCE0DC", 6, INK, 1.5);
      ctx.fillStyle = "#C92A2A";
      ctx.fillText("×", sx + 88, sy + 99);
    } else {
      ctx.textAlign = "center";
      ctx.fillStyle = night ? "#7F93A6" : "#9E876D";
      ctx.font = "700 12px var(--font-sans), sans-serif";
      ctx.fillText("空闲 KV 槽", sx + 55, sy + 68);
    }
  }

  // Right: Prefill Compute Furnace + Live Hit Rate
  const hotTotal = g3.hits + g3.misses;
  const hitRate = hotTotal > 0 ? Math.round((g3.hits / hotTotal) * 100) : 100;
  inkBox(ctx, 496, 78, 130, 330, night ? "#282026" : "#F3E4CE", 10, INK, 2.4);
  ctx.textAlign = "center";
  ctx.fillStyle = night ? "#F4EBD6" : INK;
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText("Prefill 研磨炉", 561, 98);

  // Thermometer bar
  inkBox(ctx, 536, 110, 50, 168, night ? "#1C171B" : "#D9C7AB", 8, INK, 2);
  const heatH = Math.round(160 * (g3.furnaceHeat / 100));
  const heatColor = g3.furnaceHeat >= 80 ? "#E0483E" : g3.furnaceHeat >= 55 ? "#E59A28" : "#159E8E";
  ctx.fillStyle = heatColor;
  ctx.fillRect(540, 274 - heatH, 42, heatH);
  ctx.fillStyle = "#FFFDF8";
  ctx.font = "800 13px var(--font-mono), monospace";
  ctx.fillText(`${Math.round(g3.furnaceHeat)}%`, 561, 200);

  // Hit Rate & Saved Tokens Readout
  inkBox(ctx, 506, 290, 110, 52, hitRate >= 70 ? "#D9F7EF" : "#FCE1DC", 8, INK, 1.6);
  ctx.fillStyle = hitRate >= 70 ? "#0B877D" : "#C92A2A";
  ctx.font = "800 16px var(--font-mono), monospace";
  ctx.fillText(`${hitRate}%`, 561, 314);
  ctx.fillStyle = INK;
  ctx.font = "700 11px var(--font-sans), sans-serif";
  ctx.fillText("热前缀命中率", 561, 333);

  ctx.fillStyle = night ? "#FFD978" : "#7A4C10";
  ctx.font = "800 11.5px var(--font-mono), monospace";
  ctx.fillText(`已省 ${g3.tokensSavedK}K tok`, 561, 366);
  ctx.fillStyle = night ? "#B6C5D4" : "#6E5239";
  ctx.fillText(`旁路噪点 ×${g3.noiseBypassed}`, 561, 386);

  // Bottom-Left: Walnut Wood-Grain Desk & Current Request Scroll Gate
  inkBox(ctx, 14, 208, 472, 200, night ? "#232F3E" : "#EBD6B0", 10, INK, 2.2);
  ctx.strokeStyle = night ? "rgba(255,235,200,0.08)" : "rgba(107,68,35,0.16)";
  ctx.lineWidth = 1.4;
  for (let wy = 224; wy < 402; wy += 18) {
    ctx.beginPath();
    ctx.moveTo(18, wy);
    ctx.bezierCurveTo(160, wy - 3, 320, wy + 3, 482, wy);
    ctx.stroke();
  }
  const cur = g3.current;
  if (cur) {
    const meta = G3_PREFIX_META[cur.prefix];
    const isHit = cur.prefix !== "noise" && g3.slots.some((sl) => sl.prefix === cur.prefix);
    const isNoise = cur.prefix === "noise";
    // Cedar scroll roller handles flanking the active parchment scroll
    inkBox(ctx, 20, 216, 10, 114, "#8C582B", 4, INK, 1.8);
    inkBox(ctx, 22, 213, 6, 6, "#F0C96E", 2, INK, 1.3);
    inkBox(ctx, 22, 327, 6, 6, "#F0C96E", 2, INK, 1.3);
    inkBox(ctx, 470, 216, 10, 114, "#8C582B", 4, INK, 1.8);
    inkBox(ctx, 472, 213, 6, 6, "#F0C96E", 2, INK, 1.3);
    inkBox(ctx, 472, 327, 6, 6, "#F0C96E", 2, INK, 1.3);
    inkBox(
      ctx,
      29,
      220,
      442,
      106,
      isHit ? "#DDF7F0" : isNoise ? "#ECEEF2" : "#FFFDF6",
      7,
      isHit ? "#0B877D" : meta.color,
      2.4,
    );
    ctx.fillStyle = meta.color;
    ctx.fillRect(35, 228, 12, 90);
    ctx.textAlign = "left";
    ctx.fillStyle = INK;
    ctx.font = "800 16px var(--font-sans), sans-serif";
    ctx.fillText(`当前请求 #${cur.id}: ${cur.label}`, 56, 250);
    ctx.font = "700 12px var(--font-sans), sans-serif";
    ctx.fillStyle = isHit ? "#0B877D" : isNoise ? "#C92A2A" : "#8B5410";
    ctx.fillText(
      isHit
        ? "✅ 已命中 Radix 缓存！按 [Space] 极速直通省 90% 算力"
        : isNoise
          ? "⚠️ 一次性随机闲聊！切勿入槽污染 LRU，请按 [B] 旁路"
          : "📦 缓存未命中！看上方预告决定 [A] 入槽缓存 或 [B] 旁路",
      56,
      276,
    );
    // Decision timer bar
    const tRatio = Math.max(0, cur.timer / cur.maxTimer);
    ctx.fillStyle = "#E4D7BC";
    ctx.fillRect(56, 294, 404, 14);
    ctx.fillStyle = tRatio < 0.3 ? "#D63A32" : "#159E8E";
    ctx.fillRect(56, 294, 404 * tRatio, 14);
    ctx.textAlign = "right";
    ctx.fillStyle = INK;
    ctx.font = "700 11px var(--font-mono), monospace";
    ctx.fillText(`自动默认入槽倒计时 ${cur.timer.toFixed(1)}s`, 460, 290);

    // 3 Tactile Decision Buttons on Canvas
    inkBox(ctx, 26, 342, 144, 50, isHit ? "#0F8E82" : "#D9CFC0", 8, INK, 2);
    ctx.textAlign = "center";
    ctx.fillStyle = isHit ? "#FFFDF8" : "#6E5D4E";
    ctx.font = "800 12.5px var(--font-sans), sans-serif";
    ctx.fillText("[Space] 命中直通", 98, 366);
    ctx.font = "700 10.5px var(--font-mono), monospace";
    ctx.fillText("省90%算力 · +3%热", 98, 383);

    inkBox(ctx, 178, 342, 144, 50, !isHit && !isNoise ? "#F4C24D" : "#FFF8E6", 8, INK, 2);
    ctx.fillStyle = INK;
    ctx.font = "800 12.5px var(--font-sans), sans-serif";
    ctx.fillText("[A] 写入缓存入槽", 250, 366);
    ctx.font = "700 10.5px var(--font-mono), monospace";
    ctx.fillText(isNoise ? "⚠️会污染LRU!" : "存入4槽供复用", 250, 383);

    inkBox(ctx, 330, 342, 144, 50, isNoise ? "#0F8E82" : "#FFF8E6", 8, INK, 2);
    ctx.fillStyle = isNoise ? "#FFFDF8" : INK;
    ctx.font = "800 12.5px var(--font-sans), sans-serif";
    ctx.fillText("[B] 旁路不缓存", 402, 366);
    ctx.font = "700 10.5px var(--font-mono), monospace";
    ctx.fillText("保护热前缀槽位", 402, 383);
  }
}

// ============================================================================
// G4: #35 P/D Disaggregation xPyD Ratio & RDMA Backpressure
// ============================================================================
function drawGame4(ctx: CanvasRenderingContext2D, s: WorkbenchGameState, night: boolean) {
  drawStorybookMeadow(ctx, night, 4);
  const g4 = s.g4;
  const pCount = g4.nodes.filter((n) => n.role === "P").length;
  const dCount = 4 - pCount;

  // Top Traffic Regime Shift Banner
  inkBox(ctx, 14, 10, 612, 42, night ? "#1F2E3E" : "#FAF1DA", 10, INK, 2.2);
  ctx.textAlign = "left";
  ctx.fillStyle = night ? "#FFD978" : "#8B4E12";
  ctx.font = "800 13px var(--font-sans), sans-serif";
  ctx.fillText(g4.regimeTitle, 24, 36);
  inkBox(ctx, 494, 17, 122, 28, "#0F8E82", 7, INK, 1.6);
  ctx.textAlign = "center";
  ctx.fillStyle = "#FFFDF8";
  ctx.font = "800 12.5px var(--font-mono), monospace";
  ctx.fillText(`当前 ${pCount}P : ${dCount}D`, 555, 36);

  // Left: Upstream Prefill Queue
  inkBox(ctx, 14, 62, 138, 346, night ? "#223344" : "#F5E9CE", 10, INK, 2.2);
  ctx.textAlign = "center";
  ctx.fillStyle = night ? "#F4EBD6" : INK;
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText(`上游队列 (${g4.queue.length}/5)`, 83, 82);
  for (let i = 0; i < g4.queue.length; i++) {
    const q = g4.queue[i]!;
    const qy = 92 + i * 60;
    const urgent = q.patience < 4.5;
    inkBox(ctx, 22, qy, 122, 52, urgent ? "#FCE1DC" : "#FFFDF6", 7, urgent ? "#C92A2A" : INK, 1.7);
    ctx.textAlign = "left";
    ctx.fillStyle = INK;
    ctx.font = "800 11.5px var(--font-sans), sans-serif";
    ctx.fillText(q.label, 30, qy + 19);
    ctx.font = "700 10.5px var(--font-mono), monospace";
    ctx.fillStyle = "#6E5239";
    ctx.fillText(`P:${q.prefillSec.toFixed(1)}s D:${q.decodeSec.toFixed(1)}s`, 30, qy + 34);
    const pr = Math.max(0, q.patience / q.maxPatience);
    ctx.fillStyle = "#E5D8B8";
    ctx.fillRect(30, qy + 40, 106, 6);
    ctx.fillStyle = urgent ? "#D63A32" : "#E29534";
    ctx.fillRect(30, qy + 40, 106 * pr, 6);
  }
  if (g4.queue.length === 0) {
    inkBox(ctx, 24, 154, 118, 86, night ? "#1B2A38" : "#EFE3C6", 8, "rgba(58,37,22,0.45)", 1.5);
    ctx.textAlign = "center";
    ctx.fillStyle = night ? "#9EB2C4" : "#7A6248";
    ctx.font = "800 12px var(--font-sans), sans-serif";
    ctx.fillText("上游队列畅通", 83, 190);
    ctx.font = "700 11px var(--font-sans), sans-serif";
    ctx.fillText("静待下波潮汐到达", 83, 212);
  }

  // Animated Copper Pipe Conduits: Queue -> P Nodes & Nodes <-> Central RDMA Bus
  ctx.save();
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = "#B67D3A";
  ctx.beginPath();
  ctx.moveTo(152, 134);
  ctx.lineTo(164, 134);
  ctx.stroke();
  for (let i = 0; i < 4; i++) {
    const n = g4.nodes[i]!;
    const cx = 162 + i * 118 + 55;
    ctx.strokeStyle = n.stalled ? "#E0483E" : n.role === "P" ? "#D98A2B" : "#159E8E";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx, 206);
    ctx.lineTo(cx, 222);
    ctx.stroke();
    // Animated glowing data pulse bead on conduit
    const dir = n.role === "P" ? 1 : -1;
    const phase = (s.elapsedSec * 1.8 + i * 0.25) % 1;
    const py = dir > 0 ? 206 + phase * 16 : 222 - phase * 16;
    ctx.fillStyle = n.stalled ? "#FF7B6B" : "#FFE08A";
    ctx.beginPath();
    ctx.arc(cx, py, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Top-Right: 4 Reconfigurable NPU Node Buildings (Click to flip P <-> D)
  for (let i = 0; i < 4; i++) {
    const n = g4.nodes[i]!;
    const nx = 162 + i * 118;
    const ny = 62;
    const isP = n.role === "P";
    const bg = n.stalled ? "#FCE0DC" : n.drainingSec > 0 ? "#FFF1C9" : isP ? "#FCE8C8" : "#D8F4EE";
    inkBox(ctx, nx, ny, 110, 146, bg, 10, n.stalled ? "#C92A2A" : INK, n.stalled ? 2.8 : 2.2);
    // Storybook peaked workshop roof
    ctx.fillStyle = isP ? "#D97C26" : "#0F8E82";
    ctx.beginPath();
    ctx.moveTo(nx + 4, ny + 32);
    ctx.lineTo(nx + 55, ny + 6);
    ctx.lineTo(nx + 106, ny + 32);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = "#FFFDF8";
    ctx.font = "800 11.5px var(--font-mono), monospace";
    ctx.fillText(`[${i + 1}] NPU-${i + 1}`, nx + 55, ny + 27);

    // Role Emblem
    inkBox(ctx, nx + 20, ny + 42, 70, 28, isP ? "#E29534" : "#129B8D", 7, INK, 1.6);
    ctx.fillStyle = "#FFFDF8";
    ctx.font = "800 12.5px var(--font-sans), sans-serif";
    ctx.fillText(isP ? "P 预填充" : "D 解码", nx + 55, ny + 60);

    // Job / Draining / Stalled status
    if (n.drainingSec > 0) {
      ctx.fillStyle = "#9C5A08";
      ctx.font = "800 11px var(--font-sans), sans-serif";
      ctx.fillText(`排空切→${n.pendingRole} ${n.drainingSec.toFixed(1)}s`, nx + 55, ny + 92);
      const dr = 1 - n.drainingSec / 1.8;
      ctx.fillStyle = "#E5D8B8";
      ctx.fillRect(nx + 12, ny + 102, 86, 10);
      ctx.fillStyle = "#E5A024";
      ctx.fillRect(nx + 12, ny + 102, 86 * dr, 10);
    } else if (n.stalled) {
      ctx.fillStyle = "#C92A2A";
      ctx.font = "800 11.5px var(--font-sans), sans-serif";
      ctx.fillText("⚠️ 背压阻塞!", nx + 55, ny + 92);
      ctx.font = "700 10.5px var(--font-sans), sans-serif";
      ctx.fillText("RDMA 已满 4/4", nx + 55, ny + 110);
    } else if (n.busyJobId !== null) {
      ctx.fillStyle = INK;
      ctx.font = "700 11px var(--font-sans), sans-serif";
      ctx.fillText(n.busyLabel, nx + 55, ny + 90);
      const jr = Math.min(1, n.jobElapsed / Math.max(0.1, n.jobDuration));
      ctx.fillStyle = "#E5D8B8";
      ctx.fillRect(nx + 12, ny + 100, 86, 10);
      ctx.fillStyle = isP ? "#D97C26" : "#0F8E82";
      ctx.fillRect(nx + 12, ny + 100, 86 * jr, 10);
    } else {
      ctx.fillStyle = "#6E5239";
      ctx.font = "700 11px var(--font-sans), sans-serif";
      ctx.fillText("空闲待命", nx + 55, ny + 96);
    }
    ctx.fillStyle = "#5B4330";
    ctx.font = "700 10.5px var(--font-sans), sans-serif";
    ctx.fillText("点击翻转 P↔D", nx + 55, ny + 134);
  }

  // Central 4-Slot RoCE RDMA KV Bus
  inkBox(
    ctx,
    162,
    220,
    464,
    114,
    g4.backpressureActive ? "#4A1C1C" : night ? "#193040" : "#294658",
    10,
    g4.backpressureActive ? "#FF6854" : INK,
    2.4,
  );
  ctx.textAlign = "left";
  ctx.fillStyle = "#FFFDF6";
  ctx.font = "800 12px var(--font-sans), sans-serif";
  ctx.fillText(`RoCE RDMA KV 传输总线 (${g4.rdmaBus.length}/4 槽)`, 176, 240);
  if (g4.backpressureActive) {
    ctx.textAlign = "right";
    ctx.fillStyle = "#FFD166";
    ctx.fillText(
      `🚨 背压锁死 ${g4.backpressureSec.toFixed(1)}/${g4.backpressureLimit}s · 速增 D 节点!`,
      614,
      240,
    );
  } else if (g4.boostSec > 0) {
    ctx.textAlign = "right";
    ctx.fillStyle = "#5CF0D9";
    ctx.fillText(`⚡ QoS 清道提速中 ${g4.boostSec.toFixed(1)}s`, 614, 240);
  }

  for (let i = 0; i < 4; i++) {
    const sx = 174 + i * 112;
    const pkt = g4.rdmaBus[i];
    inkBox(ctx, sx, 252, 102, 68, pkt ? (pkt.ready ? "#159E8E" : "#D98A2B") : "#1F3545", 8, "#FFFDF6", 1.5);
    ctx.textAlign = "center";
    if (pkt) {
      ctx.fillStyle = "#FFFDF8";
      ctx.font = "800 11.5px var(--font-sans), sans-serif";
      ctx.fillText(pkt.label, sx + 51, 275);
      ctx.font = "700 10.5px var(--font-mono), monospace";
      ctx.fillText(pkt.ready ? "就绪 · 等 D 拉取" : `传输 ${Math.round(pkt.transit * 100)}%`, sx + 51, 294);
      ctx.fillText(`解码 ${pkt.decodeSec.toFixed(1)}s`, sx + 51, 310);
    } else {
      ctx.fillStyle = "#7EA0B5";
      ctx.font = "700 11px var(--font-mono), monospace";
      ctx.fillText(`KV槽 #${i + 1}`, sx + 51, 290);
    }
  }

  // Bottom-Right: RDMA Priority Flush Button on Canvas
  const flushReady = g4.flushCooldown <= 0;
  inkBox(ctx, 162, 346, 464, 62, flushReady ? "#F4C24D" : "#C9BCA4", 10, INK, 2.2);
  ctx.textAlign = "center";
  ctx.fillStyle = INK;
  ctx.font = "800 14px var(--font-sans), sans-serif";
  ctx.fillText(
    flushReady
      ? "[Space] 启动 RDMA QoS 极速清道 (D 节点 1.7× 解码提速 + 破背压)"
      : `RDMA QoS 极速清道冷却中 (${g4.flushCooldown.toFixed(1)}s)`,
    394,
    382,
  );
}

// ============================================================================
// G5: #40 8-Card HCCL Dual-Ring Probe Forensics & Engineering Prescription
// ============================================================================
function g5TowerPos(rank: G5Rank): { x: number; y: number } {
  const angle = -Math.PI / 2 + (rank * Math.PI * 2) / 8;
  return {
    x: 320 + Math.cos(angle) * 218,
    y: 186 + Math.sin(angle) * 80,
  };
}

function drawGame5(ctx: CanvasRenderingContext2D, s: WorkbenchGameState) {
  const g5 = s.g5;
  // Stormy basalt night sea backdrop
  const sea = ctx.createLinearGradient(0, 0, 0, WB_H);
  sea.addColorStop(0, "#101E2E");
  sea.addColorStop(0.55, "#173147");
  sea.addColorStop(1, "#0E2133");
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, WB_W, WB_H);

  // Subtle stormy sea swells
  ctx.strokeStyle = "rgba(130,200,235,0.18)";
  ctx.lineWidth = 1.6;
  for (let row = 0; row < 8; row++) {
    const wy = 70 + row * 34;
    for (let i = 0; i < 6; i++) {
      const wx = ((i * 124 + row * 47 + s.elapsedSec * 22) % (WB_W + 60)) - 30;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.quadraticCurveTo(wx + 14, wy - 3, wx + 28, wy);
      ctx.stroke();
    }
  }

  // Diagonal stormy rain streaks across the bay
  ctx.strokeStyle = "rgba(175,220,245,0.22)";
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 36; i++) {
    const rx = ((i * 53 + s.elapsedSec * 145) % (WB_W + 40)) - 20;
    const ry = 54 + ((i * 37 + s.elapsedSec * 260) % 268);
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.lineTo(rx - 7, ry + 16);
    ctx.stroke();
  }

  // Occasional Y-forked lightning flash in sky
  if (Math.sin(s.elapsedSec * 5.2) > 0.94) {
    ctx.strokeStyle = "rgba(255,244,196,0.72)";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(520, 52);
    ctx.lineTo(506, 86);
    ctx.lineTo(516, 110);
    ctx.moveTo(506, 86);
    ctx.lineTo(486, 108);
    ctx.stroke();
  }

  // Top Case Banner + Probes Left + Countdown
  inkBox(ctx, 14, 10, 612, 42, "#192A3D", 10, "#C99442", 2);
  ctx.textAlign = "left";
  ctx.fillStyle = "#FFE08A";
  ctx.font = "800 12.5px var(--font-sans), sans-serif";
  ctx.fillText(g5.incident.title, 24, 35);

  inkBox(ctx, 412, 17, 102, 28, g5.probesLeft > 0 ? "#0F8E82" : "#B83B35", 7, INK, 1.5);
  ctx.textAlign = "center";
  ctx.fillStyle = "#FFFDF8";
  ctx.font = "800 12px var(--font-mono), monospace";
  ctx.fillText(`🔍 探针 ${g5.probesLeft}/${g5.maxProbes}`, 463, 35);

  inkBox(ctx, 520, 17, 96, 28, g5.roundTimeLeft < 12 ? "#D63A32" : "#2D4258", 7, INK, 1.5);
  ctx.fillStyle = "#FFFDF8";
  ctx.fillText(`⏱ ${Math.ceil(g5.roundTimeLeft)}s`, 568, 35);

  // Dual-Ring HCCL Subsea Cables connecting R0..R7
  ctx.save();
  ctx.strokeStyle = g5.solvedFlash > 0 ? "#3BE0C8" : "rgba(235,175,85,0.48)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let r = 0; r < 8; r++) {
    const p = g5TowerPos(r as G5Rank);
    if (r === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.stroke();
  // Cross-rack dual ring dashed chords
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = "rgba(120,210,240,0.28)";
  ctx.lineWidth = 1.6;
  for (let r = 0; r < 4; r++) {
    const a = g5TowerPos(r as G5Rank);
    const b = g5TowerPos(((r + 4) % 8) as G5Rank);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();

  // Draw waiting-for directional arrows from probed victim ranks toward their next hop!
  for (const r of g5.probedRanks) {
    const tel = g5.incident.ranks[r]!;
    if (tel.isCulprit) continue;
    const from = g5TowerPos(r);
    const to = g5TowerPos(tel.waitTargetRank);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const sx = from.x + (dx / len) * 26;
    const sy = from.y + (dy / len) * 26;
    const ex = to.x - (dx / len) * 28;
    const ey = to.y - (dy / len) * 28;
    ctx.strokeStyle = "#FFD166";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    // Arrowhead
    const ang = Math.atan2(ey - sy, ex - sx);
    ctx.fillStyle = "#FFD166";
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - Math.cos(ang - 0.45) * 10, ey - Math.sin(ang - 0.45) * 10);
    ctx.lineTo(ex - Math.cos(ang + 0.45) * 10, ey - Math.sin(ang + 0.45) * 10);
    ctx.closePath();
    ctx.fill();
  }

  // Center Ring Hub Status Emblem
  inkBox(ctx, 224, 162, 192, 60, "rgba(18,32,48,0.88)", 10, "#C99442", 1.8);
  ctx.textAlign = "center";
  ctx.fillStyle = "#F4EBD6";
  ctx.font = "800 11.5px var(--font-sans), sans-serif";
  ctx.fillText("8-Rank HCCL Dual-Ring", 320, 184);
  ctx.fillStyle = g5.selectedRank !== null ? "#5CF0D9" : "#FFD166";
  ctx.font = "700 11px var(--font-mono), monospace";
  ctx.fillText(
    g5.selectedRank !== null ? `已选 R${g5.selectedRank} · 右侧下达处方` : "点灯塔 [1..8] 放探针溯源",
    320,
    206,
  );

  // Draw 8 Tall Red-and-White Striped Stone-Masonry Pixel Lighthouses (R0..R7)
  const pulse = 0.5 + 0.5 * Math.sin(s.elapsedSec * 7.5);
  for (let r = 0; r < 8; r++) {
    const rank = r as G5Rank;
    const pos = g5TowerPos(rank);
    const probed = g5.probedRanks.includes(rank);
    const selected = g5.selectedRank === rank;
    const tel = g5.incident.ranks[rank]!;

    const lampColor =
      g5.solvedFlash > 0
        ? "#38E4C8"
        : probed
          ? tel.isCulprit
            ? "#FF4338"
            : "#F0B442"
          : pulse > 0.5
            ? "#FF5D4D"
            : "#E09B32";

    // Subtle volumetric searchlight sweep cone from lantern room
    const sweep = s.elapsedSec * 1.4 + r * 0.9;
    ctx.save();
    ctx.translate(pos.x, pos.y - 16);
    ctx.fillStyle =
      g5.solvedFlash > 0
        ? "rgba(56,228,200,0.22)"
        : probed && tel.isCulprit
          ? "rgba(255,67,56,0.28)"
          : "rgba(255,218,120,0.15)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(sweep - 0.22) * 34, Math.sin(sweep - 0.22) * 34);
    ctx.lineTo(Math.cos(sweep + 0.22) * 34, Math.sin(sweep + 0.22) * 34);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Selection halo
    if (selected) {
      ctx.strokeStyle = "#5CF0D9";
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y - 2, 30, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Craggy layered basalt rock islet + foamy sea spray
    ctx.fillStyle = "rgba(180,232,248,0.25)";
    ctx.beginPath();
    ctx.ellipse(pos.x, pos.y + 18, 26, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#364656";
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(pos.x - 22, pos.y + 18);
    ctx.lineTo(pos.x - 16, pos.y + 9);
    ctx.lineTo(pos.x + 15, pos.y + 8);
    ctx.lineTo(pos.x + 22, pos.y + 18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tapered red-and-white striped stone-masonry lighthouse tower (~24x34px)
    const tx = pos.x;
    const baseY = pos.y + 12;
    const topY = pos.y - 12;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(tx - 12, baseY);
    ctx.lineTo(tx - 8, topY);
    ctx.lineTo(tx + 8, topY);
    ctx.lineTo(tx + 12, baseY);
    ctx.closePath();
    ctx.fillStyle = "#F4ECDC";
    ctx.fill();
    ctx.clip();
    // Classic red lighthouse stripes
    ctx.fillStyle = probed && tel.isCulprit ? "#D6332B" : "#C9483B";
    ctx.fillRect(tx - 14, baseY - 19, 28, 7);
    ctx.fillRect(tx - 14, baseY - 6, 28, 6);
    // Stone masonry joints & doorway
    ctx.strokeStyle = "rgba(58,37,22,0.3)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tx - 12, baseY - 12);
    ctx.lineTo(tx + 12, baseY - 12);
    ctx.stroke();
    ctx.fillStyle = "#4A2E1A";
    ctx.fillRect(tx - 2.5, baseY - 7, 5, 7);
    ctx.restore();
    // Crisp dark ink outline around tower
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(tx - 12, baseY);
    ctx.lineTo(tx - 8, topY);
    ctx.lineTo(tx + 8, topY);
    ctx.lineTo(tx + 12, baseY);
    ctx.closePath();
    ctx.stroke();

    // Iron gallery balcony + glass brass lantern room + conical copper cap
    inkBox(ctx, tx - 11, topY - 3, 22, 4, "#4A5A6B", 1.5, INK, 1.3);
    inkBox(ctx, tx - 7, topY - 11, 14, 9, lampColor, 2, INK, 1.5);
    ctx.fillStyle = "#FFFDF6";
    ctx.fillRect(tx - 3, topY - 9, 4, 4);
    ctx.fillStyle = "#7D4E24";
    ctx.beginPath();
    ctx.moveTo(tx - 9, topY - 11);
    ctx.lineTo(tx, topY - 18);
    ctx.lineTo(tx + 9, topY - 11);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Crisp Rank badge pill below rock base
    inkBox(
      ctx,
      pos.x - 24,
      pos.y + 13,
      48,
      19,
      probed ? (tel.isCulprit ? "#D63A32" : "#2A4359") : "#233648",
      5,
      selected ? "#5CF0D9" : "#C99442",
      1.5,
    );
    ctx.textAlign = "center";
    ctx.fillStyle = "#FFFDF8";
    ctx.font = "800 11px var(--font-mono), monospace";
    ctx.fillText(probed ? (tel.isCulprit ? `R${r}⚡` : `R${r}·`) : `R${r}?`, pos.x, pos.y + 26);
  }

  // Bottom Live Telemetry Inspector Box
  inkBox(ctx, 14, 322, 612, 86, "#162638", 10, "#C99442", 2);
  ctx.textAlign = "left";
  if (g5.selectedRank !== null && g5.probedRanks.includes(g5.selectedRank)) {
    const tel = g5.incident.ranks[g5.selectedRank]!;
    ctx.fillStyle = tel.isCulprit ? "#FF7B6B" : "#FFE08A";
    ctx.font = "800 13px var(--font-mono), monospace";
    ctx.fillText(`[Rank ${tel.rank} 探针报告] 首错时间: t=+${tel.firstErrMs}ms  |  ${tel.opCode}`, 26, 346);
    ctx.fillStyle = "#E8F1F8";
    ctx.font = "700 12px var(--font-mono), monospace";
    ctx.fillText(
      `HBM: ${tel.hbmPct}%   主频: ${tel.freqMhz}MHz   温度: ${tel.tempC}°C   RoCE丢包: ${tel.roceDropPct}%`,
      26,
      370,
    );
    ctx.fillStyle = tel.isCulprit ? "#5CF0D9" : "#FFD166";
    ctx.font = "800 12px var(--font-sans), sans-serif";
    ctx.fillText(`环网追踪: ${tel.waitHint}`, 26, 394);
  } else {
    ctx.fillStyle = "#FFE08A";
    ctx.font = "800 12.5px var(--font-sans), sans-serif";
    ctx.fillText(g5.incident.symptomBanner, 26, 352);
    ctx.fillStyle = "#B8CBE0";
    ctx.font = "600 12px var(--font-sans), sans-serif";
    ctx.fillText(
      "点击上方任意灯塔 (或按键盘 1..8) 释放探针查看毫秒级首错与硬件遥测，再从右侧选出唯一治本处方 A/B/C/D",
      26,
      382,
    );
  }
}

function drawWorkbenchCanvas(ctx: CanvasRenderingContext2D, s: WorkbenchGameState, night: boolean) {
  ctx.save();
  if (s.shake > 0) {
    const mag = s.shake * 14;
    ctx.translate(Math.sin(s.elapsedSec * 90) * mag, Math.cos(s.elapsedSec * 75) * mag * 0.6);
  }
  if (s.levelId === 1) drawGame1(ctx, s, night);
  else if (s.levelId === 2) drawGame2(ctx, s, night);
  else if (s.levelId === 3) drawGame3(ctx, s, night);
  else if (s.levelId === 4) drawGame4(ctx, s, night);
  else drawGame5(ctx, s);

  drawParticlesAndPopups(ctx, s);
  ctx.restore();
}

function dispatchCanvasHit(
  s: WorkbenchGameState,
  x: number,
  y: number,
  act: (action: WorkbenchAction) => void,
) {
  if (s.phase === "ready") {
    act({ type: "start" });
    return;
  }
  if (s.phase !== "running" || s.paused) return;

  if (s.levelId === 1) {
    // Queue cards
    for (let i = 0; i < s.g1.queue.length; i++) {
      const qy = 88 + i * 62;
      if (x >= 22 && x <= 152 && y >= qy && y <= qy + 56) {
        act({ type: "g1-admit", queueIndex: i });
        return;
      }
    }
    // 6x4 KV Pool cells
    if (
      x >= G1_GRID_X &&
      x <= G1_GRID_X + 6 * (G1_CELL + G1_GAP) &&
      y >= G1_GRID_Y &&
      y <= G1_GRID_Y + 4 * (G1_CELL + G1_GAP)
    ) {
      const col = Math.floor((x - G1_GRID_X) / (G1_CELL + G1_GAP));
      const row = Math.floor((y - G1_GRID_Y) / (G1_CELL + G1_GAP));
      const cell = s.g1.cells.find((c) => c.row === row && c.col === col);
      if (cell) {
        if (cell.seqId !== null) act({ type: "g1-select-seq", seqId: cell.seqId });
        else if (s.g1.queue.length > 0) act({ type: "g1-admit", queueIndex: 0 });
        return;
      }
    }
    // CPU Swap Dock -> Swap-In
    if (x >= 484 && x <= 626 && y >= 60 && y <= 284 && s.g1.swapSlots.length > 0) {
      act({ type: "g1-swap-in" });
      return;
    }
    // Bottom active sequence cards
    const vis = s.g1.active.slice(0, 6);
    for (let i = 0; i < vis.length; i++) {
      const sx = 24 + i * 99;
      if (x >= sx && x <= sx + 93 && y >= 322 && y <= 398) {
        act({ type: "g1-select-seq", seqId: vis[i]!.id });
        return;
      }
    }
    return;
  }

  if (s.levelId === 2) {
    // Raft priority click
    for (let i = 0; i < s.g2.rafts.length; i++) {
      const r = s.g2.rafts[i]!;
      const rx = Math.max(76, Math.min(426, r.x));
      const ry = 98 + (i % 2) * 46;
      if (x >= rx && x <= rx + 122 && y >= ry && y <= ry + 38) {
        act({ type: "g2-prioritize-raft", raftId: r.id });
        return;
      }
    }
    // 4 Brass Budget Gears
    if (y >= 215 && y <= 253) {
      for (let i = 0; i < G2_GEARS.length; i++) {
        const gx = 24 + i * 108;
        if (x >= gx && x <= gx + 98) {
          act({ type: "g2-set-budget", budget: G2_GEARS[i]! });
          return;
        }
      }
      if (x >= 460 && x <= 616) {
        act({ type: "g2-toggle-gate" });
      }
    }
    return;
  }

  if (s.levelId === 3) {
    for (let i = 0; i < 4; i++) {
      const sx = 14 + i * 119;
      const slotIndex = i as 0 | 1 | 2 | 3;
      if (x >= sx && x <= sx + 111 && y >= 78 && y <= 196) {
        if (y >= 160 && y <= 186 && x >= sx + 73 && x <= sx + 103) {
          act({ type: "g3-evict-slot", slotIndex });
          return;
        }
        if (y >= 160 && y <= 186 && x >= sx + 8 && x <= sx + 68) {
          act({ type: "g3-toggle-pin", slotIndex });
          return;
        }
        const sl = s.g3.slots[slotIndex];
        if (sl.prefix && s.g3.current && s.g3.current.prefix === sl.prefix) {
          act({ type: "g3-fast-hit" });
        } else if (sl.prefix) {
          act({ type: "g3-toggle-pin", slotIndex });
        }
        return;
      }
    }
    if (y >= 342 && y <= 392) {
      if (x >= 26 && x <= 170) act({ type: "g3-fast-hit" });
      else if (x >= 178 && x <= 322) act({ type: "g3-admit-cache" });
      else if (x >= 330 && x <= 474) act({ type: "g3-bypass" });
    }
    return;
  }

  if (s.levelId === 4) {
    for (let i = 0; i < 4; i++) {
      const nx = 162 + i * 118;
      if (x >= nx && x <= nx + 110 && y >= 62 && y <= 208) {
        act({ type: "g4-toggle-node", nodeId: i as 0 | 1 | 2 | 3 });
        return;
      }
    }
    if (x >= 162 && x <= 626 && y >= 346 && y <= 408) {
      act({ type: "g4-rdma-flush" });
    }
    return;
  }

  if (s.levelId === 5) {
    for (let r = 0; r < 8; r++) {
      const pos = g5TowerPos(r as G5Rank);
      if (Math.hypot(x - pos.x, y - pos.y) <= 32) {
        act({ type: "g5-probe-rank", rank: r as G5Rank });
        return;
      }
    }
  }
}

function SidebarControls({
  state,
  act,
}: {
  state: WorkbenchGameState;
  act: (action: WorkbenchAction) => void;
}) {
  const disabled = state.phase !== "running" || state.paused;

  if (state.levelId === 1) {
    const free = state.g1.cells.filter((c) => c.seqId === null).length;
    const swapUsed = state.g1.swapSlots.reduce((acc, sw) => acc + sw.pages, 0);
    const sel = state.g1.active.find((a) => a.id === state.g1.selectedSeqId);
    return (
      <div className="town-arcade-actions">
        <div className="town-arcade-telemetry">
          <span>
            HBM 空页: {free}/24 · CPU 换出: {swapUsed}/4
          </span>
          <span>
            选中序列: {sel ? `#${sel.id} ${sel.label} (${sel.pages}/${sel.targetPages}页)` : "自动选最短"}
          </span>
        </div>
        <button
          type="button"
          className="town-arcade-btn"
          data-primary="true"
          disabled={disabled || state.g1.queue.length === 0}
          onClick={() => act({ type: "g1-admit", queueIndex: 0 })}
        >
          <span>接单分页入池 ({state.g1.queue.length})</span>
          <kbd>Space</kbd>
        </button>
        <div className="town-arcade-btn-grid">
          <button
            type="button"
            className="town-arcade-btn"
            data-tone="gold"
            data-compact="true"
            disabled={disabled || state.g1.active.length === 0}
            onClick={() => act({ type: "g1-swap-out" })}
          >
            <span>换出CPU [S]</span>
          </button>
          <button
            type="button"
            className="town-arcade-btn"
            data-compact="true"
            disabled={disabled || state.g1.swapSlots.length === 0}
            onClick={() => act({ type: "g1-swap-in" })}
          >
            <span>换回HBM [W]</span>
          </button>
        </div>
        <button
          type="button"
          className="town-arcade-btn"
          data-tone={state.g1.deadlockSec > 0 ? "danger" : undefined}
          disabled={disabled || state.g1.active.length === 0}
          onClick={() => act({ type: "g1-recompute" })}
        >
          <span>Recompute 重算抢占</span>
          <kbd>X</kbd>
        </button>
        <p className="town-arcade-tip" data-warn={state.g1.deadlockSec > 0 ? "true" : undefined}>
          {state.g1.lastTip}
        </p>
      </div>
    );
  }

  if (state.levelId === 2) {
    const over = state.g2.stepLatencyMs > state.g2.tpotRedlineMs;
    return (
      <div className="town-arcade-actions">
        <div className="town-arcade-telemetry">
          <span>
            步长: {state.g2.stepLatencyMs}ms / 50ms · MFU: {state.g2.mfuPct}%
          </span>
          <span>
            解码并发: {state.g2.activeDecodes} 路 · 压力: {Math.round(state.g2.tpotStress)}%
          </span>
        </div>
        <div className="town-arcade-btn-grid" data-cols="4">
          {G2_GEARS.map((gear, idx) => (
            <button
              key={gear}
              type="button"
              className="town-arcade-btn"
              data-compact="true"
              aria-pressed={state.g2.budget === gear}
              disabled={disabled}
              onClick={() => act({ type: "g2-set-budget", budget: gear })}
            >
              <span>
                {idx + 1}:{gear}
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="town-arcade-btn"
          data-tone={state.g2.gateCooldown <= 0 ? "gold" : undefined}
          disabled={disabled || state.g2.gateCooldown > 0}
          onClick={() => act({ type: "g2-toggle-gate" })}
        >
          <span>
            {state.g2.gateRemaining > 0
              ? `紧急闸生效 (${state.g2.gateRemaining.toFixed(1)}s)`
              : state.g2.gateCooldown > 0
                ? `紧急准入闸冷却 (${state.g2.gateCooldown.toFixed(1)}s)`
                : "紧急准入闸 (保解码尾延迟)"}
          </span>
          <kbd>Space</kbd>
        </button>
        <p className="town-arcade-tip" data-warn={over ? "true" : undefined}>
          {over ? "⚠️ 单步延迟已冲破 50ms 红线！立刻降预算档位或拉准入闸！" : state.g2.lastTip}
        </p>
      </div>
    );
  }

  if (state.levelId === 3) {
    const cur = state.g3.current;
    const isHit = Boolean(
      cur && cur.prefix !== "noise" && state.g3.slots.some((sl) => sl.prefix === cur.prefix),
    );
    const isNoise = cur?.prefix === "noise";
    const hotTotal = state.g3.hits + state.g3.misses;
    const hitRate = hotTotal > 0 ? Math.round((state.g3.hits / hotTotal) * 100) : 100;
    return (
      <div className="town-arcade-actions">
        <div className="town-arcade-telemetry">
          <span>
            命中率: {hitRate}% · 研磨炉: {Math.round(state.g3.furnaceHeat)}%
          </span>
          <span>
            已省: {state.g3.tokensSavedK}K tok · 旁路噪点: ×{state.g3.noiseBypassed}
          </span>
        </div>
        <button
          type="button"
          className="town-arcade-btn"
          data-primary={isHit ? "true" : undefined}
          disabled={disabled || !cur}
          onClick={() => act({ type: "g3-fast-hit" })}
        >
          <span>极速命中直通 (省90%算力)</span>
          <kbd>Space</kbd>
        </button>
        <div className="town-arcade-btn-grid">
          <button
            type="button"
            className="town-arcade-btn"
            data-tone={!isHit && !isNoise ? "gold" : undefined}
            data-compact="true"
            disabled={disabled || !cur}
            onClick={() => act({ type: "g3-admit-cache" })}
          >
            <span>入槽缓存 [A]</span>
          </button>
          <button
            type="button"
            className="town-arcade-btn"
            data-primary={isNoise ? "true" : undefined}
            data-compact="true"
            disabled={disabled || !cur}
            onClick={() => act({ type: "g3-bypass" })}
          >
            <span>旁路闲聊 [B]</span>
          </button>
        </div>
        <div className="town-arcade-btn-grid" data-cols="4">
          {state.g3.slots.map((sl) => (
            <button
              key={sl.slotIndex}
              type="button"
              className="town-arcade-btn"
              data-compact="true"
              aria-pressed={sl.pinned}
              disabled={disabled || !sl.prefix}
              onClick={() => act({ type: "g3-toggle-pin", slotIndex: sl.slotIndex })}
            >
              <span>{sl.pinned ? `🔒${sl.slotIndex + 1}` : `Pin${sl.slotIndex + 1}`}</span>
            </button>
          ))}
        </div>
        <p className="town-arcade-tip" data-warn={state.g3.furnaceHeat >= 75 ? "true" : undefined}>
          {state.g3.lastTip}
        </p>
      </div>
    );
  }

  if (state.levelId === 4) {
    const pCount = state.g4.nodes.filter((n) => n.role === "P").length;
    return (
      <div className="town-arcade-actions">
        <div className="town-arcade-telemetry">
          <span>
            配比: {pCount}P : {4 - pCount}D · RDMA: {state.g4.rdmaBus.length}/4
          </span>
          <span>
            {state.g4.backpressureActive ? "🚨 RDMA 背压锁死告警中!" : `队列等待: ${state.g4.queue.length}/5`}
          </span>
        </div>
        <div className="town-arcade-btn-grid" data-cols="4">
          {state.g4.nodes.map((n) => (
            <button
              key={n.id}
              type="button"
              className="town-arcade-btn"
              data-compact="true"
              data-tone={n.role === "P" ? "gold" : undefined}
              aria-pressed={n.role === "D"}
              disabled={disabled || n.drainingSec > 0}
              onClick={() => act({ type: "g4-toggle-node", nodeId: n.id })}
            >
              <span>
                {n.id + 1}:{n.drainingSec > 0 ? "…" : n.role}
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className="town-arcade-btn"
          data-primary="true"
          disabled={disabled || state.g4.flushCooldown > 0}
          onClick={() => act({ type: "g4-rdma-flush" })}
        >
          <span>
            {state.g4.flushCooldown > 0
              ? `RDMA 清道冷却 (${state.g4.flushCooldown.toFixed(1)}s)`
              : "RDMA QoS 极速清道"}
          </span>
          <kbd>Space</kbd>
        </button>
        <p className="town-arcade-tip" data-warn={state.g4.backpressureActive ? "true" : undefined}>
          {state.g4.backpressureActive
            ? "🚨 RDMA 4/4 已满导致 P 节点背压停机！立刻把 P 节点切为 D (按 1..4) 并清道！"
            : state.g4.lastTip}
        </p>
      </div>
    );
  }

  // G5: 8-Card Probe + 4 Engineering Prescription Cards
  return (
    <div className="town-arcade-actions">
      <div className="town-arcade-telemetry">
        <span>
          案卷 {state.g5.caseIndex + 1}/3 · 🔍 探针 {state.g5.probesLeft}/4
        </span>
        <span>
          当前锁定: {state.g5.selectedRank !== null ? `Rank ${state.g5.selectedRank}` : "未选灯塔 (按 1..8)"}
        </span>
      </div>
      {state.g5.incident.options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          className="town-arcade-rx"
          disabled={disabled}
          onClick={() => act({ type: "g5-apply-prescription", optionId: opt.id })}
        >
          <kbd>{opt.id}</kbd>
          <span>{opt.label}</span>
        </button>
      ))}
      <p className="town-arcade-tip" data-warn={state.g5.lastFeedbackTone === "warn" ? "true" : undefined}>
        {state.g5.lastFeedback}
      </p>
    </div>
  );
}

export function ArcadeHud({
  levelId,
  night = false,
  autoStart = false,
  onStateChange,
  onComplete,
  onSelectLevel,
  onExit,
}: ArcadeHudProps) {
  const [state, setState] = useState<WorkbenchGameState>(() => createWorkbenchGame(levelId, autoStart));
  const [muted, setMuted] = useState<boolean>(() => arcadeSfx.isMuted());
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const lastEventSeq = useRef(0);
  const reportedVictory = useRef(false);
  const meta = useMemo(() => arcadeLevelMeta(levelId), [levelId]);

  useEffect(() => {
    onStateChange?.(null);
    return () => {
      onStateChange?.(null);
    };
  }, [onStateChange]);

  useEffect(() => {
    lastEventSeq.current = 0;
    reportedVictory.current = false;
    setState(createWorkbenchGame(levelId, autoStart));
  }, [levelId, autoStart]);

  const act = useCallback((action: WorkbenchAction) => {
    setState((prev) => applyWorkbenchAction(prev, action));
  }, []);

  // 60Hz real-time step & 2x HiDPI storybook Canvas2D draw loop
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const render = (now: number) => {
      const dt = Math.max(0, Math.min(0.08, (now - last) / 1000));
      last = now;
      if (stateRef.current.phase === "running" && !stateRef.current.paused && dt > 0) {
        setState((prev) => stepWorkbenchGame(prev, dt));
      }
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2.5, Math.max(2, window.devicePixelRatio || 1));
        const tw = Math.round(WB_W * dpr);
        const th = Math.round(WB_H * dpr);
        if (canvas.width !== tw || canvas.height !== th) {
          canvas.width = tw;
          canvas.height = th;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawWorkbenchCanvas(ctx, stateRef.current, night);
        }
      }
      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [night]);

  // SFX & victory callback
  useEffect(() => {
    for (const ev of state.events) {
      if (ev.seq > lastEventSeq.current) {
        lastEventSeq.current = ev.seq;
        arcadeSfx.play(ev.sfx);
      }
    }
    if (state.phase === "victory" && !reportedVictory.current) {
      reportedVictory.current = true;
      onComplete?.(state.levelId, state.stars, state.score);
    }
    if (state.phase === "running") reportedVictory.current = false;
  }, [state.events, state.phase, state.levelId, state.stars, state.score, onComplete]);

  // Keyboard shortcuts across all 5 tactical games
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (e.target instanceof HTMLElement && e.target.closest("input,textarea,select")) return;
      if (e.code === "KeyR") {
        e.preventDefault();
        act({ type: "restart" });
        return;
      }
      if (e.code === "Escape" && onExit) {
        e.preventDefault();
        onExit();
        return;
      }
      const cur = stateRef.current;
      if (cur.phase === "ready" && (e.code === "Space" || e.code === "Enter")) {
        e.preventDefault();
        act({ type: "start" });
        return;
      }
      if (cur.phase !== "running") return;
      if (e.code === "KeyP") {
        e.preventDefault();
        act({ type: "toggle-pause" });
        return;
      }

      if (cur.levelId === 1) {
        if (e.code === "Space" || e.code === "Enter") {
          e.preventDefault();
          act({ type: "g1-admit", queueIndex: 0 });
        } else if (e.code === "KeyS") {
          e.preventDefault();
          act({ type: "g1-swap-out" });
        } else if (e.code === "KeyW") {
          e.preventDefault();
          act({ type: "g1-swap-in" });
        } else if (e.code === "KeyX") {
          e.preventDefault();
          act({ type: "g1-recompute" });
        } else if (e.key >= "1" && e.key <= "6") {
          const seq = cur.g1.active[Number(e.key) - 1];
          if (seq) {
            e.preventDefault();
            act({ type: "g1-select-seq", seqId: seq.id });
          }
        }
      } else if (cur.levelId === 2) {
        if (e.key >= "1" && e.key <= "4") {
          e.preventDefault();
          act({ type: "g2-set-budget", budget: G2_GEARS[Number(e.key) - 1]! });
        } else if (e.code === "Space") {
          e.preventDefault();
          act({ type: "g2-toggle-gate" });
        }
      } else if (cur.levelId === 3) {
        if (e.code === "Space") {
          e.preventDefault();
          act({ type: "g3-fast-hit" });
        } else if (e.code === "KeyA") {
          e.preventDefault();
          act({ type: "g3-admit-cache" });
        } else if (e.code === "KeyB") {
          e.preventDefault();
          act({ type: "g3-bypass" });
        } else if (e.key >= "1" && e.key <= "4") {
          e.preventDefault();
          const slotIndex = (Number(e.key) - 1) as 0 | 1 | 2 | 3;
          act(e.shiftKey ? { type: "g3-evict-slot", slotIndex } : { type: "g3-toggle-pin", slotIndex });
        }
      } else if (cur.levelId === 4) {
        if (e.key >= "1" && e.key <= "4") {
          e.preventDefault();
          act({ type: "g4-toggle-node", nodeId: (Number(e.key) - 1) as 0 | 1 | 2 | 3 });
        } else if (e.code === "Space") {
          e.preventDefault();
          act({ type: "g4-rdma-flush" });
        }
      } else if (cur.levelId === 5) {
        if (e.key >= "1" && e.key <= "8") {
          e.preventDefault();
          act({ type: "g5-probe-rank", rank: (Number(e.key) - 1) as G5Rank });
        } else if (e.code === "KeyA" || e.code === "KeyB" || e.code === "KeyC" || e.code === "KeyD") {
          e.preventDefault();
          const optId = e.code.slice(3) as "A" | "B" | "C" | "D";
          act({ type: "g5-apply-prescription", optionId: optId });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [act, onExit]);

  const toLogical = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * WB_W,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * WB_H,
    };
  };

  return (
    <section
      className="town-arcade-layer"
      data-theme={night ? "basalt" : undefined}
      aria-label={`像素街机工作台 · ${meta.title}`}
    >
      <div className="town-arcade-cabinet">
        <header className="town-arcade-topbar">
          {onSelectLevel && (
            <nav className="town-arcade-tabs" aria-label="切换街机关卡">
              {ARCADE_LEVELS.map((lv) => (
                <button
                  key={lv.id}
                  type="button"
                  className="town-arcade-tab"
                  aria-pressed={lv.id === state.levelId}
                  title={lv.title}
                  onClick={() => onSelectLevel(lv.id)}
                >
                  G{lv.id}
                </button>
              ))}
            </nav>
          )}
          <span className="town-arcade-title">{meta.title}</span>
          <span className="town-arcade-pill">
            波次 {state.wave}/3 · {state.goalDone}/{state.goalTotal}
          </span>
          <output className="town-arcade-hearts" aria-label={`剩余生命 ${state.hearts}`}>
            {([1, 2, 3] as const).map((n) => (
              <Heart key={n} size={15} fill={n <= state.hearts ? "currentColor" : "none"} />
            ))}
          </output>
          <span className="town-arcade-combo">COMBO ×{Math.max(1, 1 + Math.floor(state.combo / 3))}</span>
          <span className="town-arcade-pill">{state.score} PTS</span>
          <button
            type="button"
            className="town-arcade-icon-btn"
            aria-label={state.paused ? "继续" : "暂停"}
            onClick={() => act({ type: "toggle-pause" })}
          >
            {state.paused ? <Play size={14} /> : <Pause size={14} />}
          </button>
          <button
            type="button"
            className="town-arcade-icon-btn"
            aria-label="秒重开 (R)"
            title="秒重开 (R)"
            onClick={() => act({ type: "restart" })}
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            className="town-arcade-icon-btn"
            aria-label={muted ? "开启音效" : "静音"}
            onClick={() => setMuted(arcadeSfx.toggleMute())}
          >
            {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
          {onExit && (
            <button type="button" className="town-arcade-icon-btn" aria-label="关闭工作台" onClick={onExit}>
              <X size={14} />
            </button>
          )}
        </header>

        <div className="town-arcade-body">
          <div className="town-arcade-stage-wrap">
            <canvas
              ref={canvasRef}
              className="town-arcade-canvas"
              width={WB_W}
              height={WB_H}
              onPointerDown={(e) => {
                const pt = toLogical(e);
                dispatchCanvasHit(stateRef.current, pt.x, pt.y, act);
              }}
            />

            {state.phase === "ready" && (
              <div className="town-arcade-overlay">
                <div className="town-arcade-modal">
                  <h2>{meta.title}</h2>
                  <p style={{ margin: 0 }}>{meta.quickHowTo}</p>
                  <ul className="town-arcade-rules">
                    {meta.rules.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                  <div className="town-arcade-modal-row">
                    <button
                      type="button"
                      className="town-arcade-btn"
                      data-primary="true"
                      onClick={() => act({ type: "start" })}
                    >
                      <Zap size={15} />
                      <span>立即开始实战</span>
                      <kbd>Space</kbd>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {(state.phase === "victory" || state.phase === "gameover") && (
              <div className="town-arcade-overlay">
                <div className="town-arcade-modal">
                  <h2>{state.phase === "victory" ? `通关成功 · ${meta.code}` : `调度熔断 · ${meta.code}`}</h2>
                  {state.phase === "victory" ? (
                    <output className="town-arcade-stars" aria-label={`获得 ${state.stars} 星`}>
                      {"★".repeat(state.stars)}
                      {"☆".repeat(3 - state.stars)}
                    </output>
                  ) : (
                    <p style={{ margin: 0, color: "var(--wb-danger)", fontWeight: 700 }}>
                      {state.failReason}
                    </p>
                  )}
                  <p style={{ margin: 0 }}>
                    得分 <strong>{state.score}</strong> · 最高连击 <strong>{state.bestCombo}</strong> · 进度{" "}
                    <strong>
                      {state.goalDone}/{state.goalTotal}
                    </strong>
                  </p>
                  <p className="town-arcade-debrief">{meta.vllmIntuitionSummary}</p>
                  <div className="town-arcade-modal-row">
                    <button
                      type="button"
                      className="town-arcade-btn"
                      data-primary="true"
                      onClick={() => act({ type: "restart" })}
                    >
                      <RotateCcw size={14} />
                      <span>再来一局</span>
                      <kbd>R</kbd>
                    </button>
                    {onSelectLevel && state.levelId < 5 && state.phase === "victory" && (
                      <button
                        type="button"
                        className="town-arcade-btn"
                        onClick={() => onSelectLevel((state.levelId + 1) as ArcadeLevelId)}
                      >
                        <span>下一关 G{state.levelId + 1}</span>
                        <ChevronRight size={15} />
                      </button>
                    )}
                    {onExit && (
                      <button type="button" className="town-arcade-btn" onClick={onExit}>
                        <span>返回小镇</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <aside className="town-arcade-sidebar">
            <div className="town-arcade-card">
              <h3>战术控制面板</h3>
              <SidebarControls state={state} act={act} />
            </div>

            <div className="town-arcade-card">
              <h3>核心机制 · {arcadeCourtNames(state.levelId)}</h3>
              <ul className="town-arcade-rules">
                {meta.rules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>

            <p className="town-arcade-hint">{meta.hotkeysHint}</p>
          </aside>
        </div>
      </div>
    </section>
  );
}
