import * as T from "three";
import { getCatalogDraftLayerCount, resolveCatalogLayerSpec } from "../../sim/modelspec/draftWeights";
import type { LayerGraph, Operator } from "../../sim/modelspec/graph";
import type { ModelSpec } from "../../sim/modelspec/types";
import { layerFlow } from "./layerFlow";
import {
  attentionFamily,
  convTapGrouping,
  operatorGroup,
  overviewConvGrouping,
  routerSlots,
  routeSlotGrouping,
  type SlotGrouping,
} from "./layerIdentity";

export { convTapGrouping, overviewConvGrouping };

export type Target = "layer" | "expert" | "op";
export interface SceneData {
  spec: ModelSpec;
  graph: LayerGraph;
  overview: boolean;
  selected: number;
  expert: number | null;
  rank?: number | undefined;
  range: { start: number; end: number } | null;
  progress?: number | undefined;
  pick: (type: Target, id: number) => void;
}
export type Point = readonly [number, number, number];
export type Pick = { type: Target; id: number };
export type PartSurface = "prism" | "clay" | "satin" | "shadow";
export type PartRole = "act" | "weight" | "container";

export interface Part {
  matrix: T.Matrix4;
  tint: T.Color;
  rimTint?: T.Color | undefined;
  grid?: readonly [number, number, number] | undefined;
  major?: readonly [number, number, number] | undefined;
  role?: PartRole | undefined;
  bevel: boolean;
  pick: Pick | null;
  surface: PartSurface;
  flowOp?: number | undefined;
  flowDeck?: -1 | 1 | undefined;
  grouping?: SlotGrouping | undefined;
}
export interface Guide {
  points: T.Vector3[];
  kind: "frame" | "expand" | "label";
}
export interface Caption {
  at: T.Vector3;
  label: string;
  sub: string;
  side: "left" | "right" | "middle";
  pick: Pick | null;
  key: string;
}

/**
 * Pure #RRGGBB V2 Optical Precision + Flagship Mineral Watercolour palette (Three.js safe).
 * - Single-layer / Walkthrough states strictly follow V2 §6.2 & §7.4 (Neutral Slate-Graphite active,
 *   Mineral Green input, Slate Blue output, Quiet Sage-Silver done, zero Vermilion on 3D tensors).
 * - Whole-model overview (`整个模型`) uses flagship `flow-colors.js` paired mineral washes.
 */
export function inks(dark: boolean) {
  return dark
    ? {
        text: "#e6e8ec",
        tray: "#222b38",
        trayRim: "#2f3b4c",
        plinth: "#222b38",
        shadow: "#05070b",
        board: "#333e4d",
        base: "#2f3947",
        rim: "#5d6c80",
        idle: "#384352",
        done: "#4e6b65",
        doneRim: "#75968d",
        signal: "#84c4b0",
        inputRim: "#a4dec9",
        selected: "#c2d4e6",
        selectedRim: "#dce9f7",
        writeSignal: "#627da6",
        outputRim: "#8faad4",
        hoverRim: "#c5d6e8",
        attention: "#5b749e",
        attnWt: "#465b7d",
        attnAcc: "#a0b6db",
        kda: "#4d8274",
        kdaWt: "#3b665b",
        kdaAcc: "#8cc2b1",
        linear: "#7b6888",
        residWt: "#5e4f69",
        residAcc: "#c3aecc",
        norm: "#787365",
        normWt: "#5c584d",
        normAcc: "#cec8b7",
        shared: "#5e7a58",
        denseWt: "#485f43",
        denseAcc: "#a5c19c",
        router: "#94625c",
        routerWt: "#734b47",
        routerAcc: "#daa29b",
        expert: "#8c7450",
        expertWt: "#6e5a3d",
        expertAcc: "#d2b68d",
        embed: "#58798e",
        embedWt: "#445e70",
        embedAcc: "#99bcd1",
        layerFold: "#3b4554",
        layerFoldWt: "#2f3846",
        layerFoldAcc: "#8492a6",
        amber: "#8c7450",
        residual: "#7b6888",
        light: "#465b7d",
      }
    : {
        text: "#111315",
        tray: "#e8eaeb",
        trayRim: "#cbd0d4",
        plinth: "#e8eaeb",
        shadow: "#19232d",
        board: "#bcc4ca",
        base: "#e4e7ea",
        rim: "#919ba3",
        idle: "#d8dde0",
        done: "#aebfb9",
        doneRim: "#5d7a72",
        signal: "#6e9e8f",
        inputRim: "#2f6152",
        selected: "#566a7e",
        selectedRim: "#384858",
        writeSignal: "#92a8c7",
        outputRim: "#425675",
        hoverRim: "#5a6d80",
        attention: "#8fa9d3",
        attnWt: "#b2c4e2",
        attnAcc: "#425675",
        kda: "#7db6a4",
        kdaWt: "#aad0c3",
        kdaAcc: "#2f6152",
        linear: "#b79fc2",
        residWt: "#cfc0d6",
        residAcc: "#64536b",
        norm: "#c3bcab",
        normWt: "#d6d2c6",
        normAcc: "#6d6757",
        shared: "#96b58c",
        denseWt: "#b8cdb2",
        denseAcc: "#4b6344",
        router: "#d1938b",
        routerWt: "#e4bab4",
        routerAcc: "#804c46",
        expert: "#c7a87b",
        expertWt: "#d8c2a3",
        expertAcc: "#6e5838",
        embed: "#8ab0c7",
        embedWt: "#b0cad9",
        embedAcc: "#435d6e",
        layerFold: "#a6b0ba",
        layerFoldWt: "#b8c0c9",
        layerFoldAcc: "#465360",
        amber: "#c7a87b",
        residual: "#b79fc2",
        light: "#b2c4e2",
      };
}
type Ink = ReturnType<typeof inks>;
export function opColor(op: Operator, t: Ink) {
  return t[operatorGroup(op)];
}

function kit(dark: boolean) {
  const parts: Part[] = [],
    guides: Guide[] = [],
    labels: Caption[] = [];
  const t = inks(dark);
  function anchor(
    origin: Point,
    pitch: number,
    yaw: number,
    owner: Pick | null = null,
    flowOp?: number,
    flowDeck?: -1 | 1,
  ) {
    const q = new T.Quaternion().setFromEuler(new T.Euler(pitch, yaw, 0, "XYZ"));
    const point = (x: number, y: number, z: number) =>
      new T.Vector3(x, y, z).applyQuaternion(q).add(new T.Vector3(...origin));
    function box(
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      tint: string,
      bevel = false,
      pick: Pick | null = owner,
      surface: PartSurface = pick ? "prism" : "clay",
      opAnchor = flowOp,
      deckAnchor = flowDeck,
    ) {
      parts.push({
        matrix: new T.Matrix4().compose(point(x, y, z), q, new T.Vector3(w, h, d)),
        tint: new T.Color(tint),
        rimTint: new T.Color(t.rim),
        grid: [1, 1, 1],
        major: [0, 0, 0],
        role: pick ? "act" : "container",
        bevel,
        pick,
        surface,
        flowOp: opAnchor,
        flowDeck: deckAnchor,
      });
    }
    function prism(
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      color: string,
      cols = 8,
      rows = 4,
      strata = 1,
      opts?: {
        pick?: Pick | null;
        rim?: string;
        major?: readonly [number, number, number];
        role?: PartRole;
        opAnchor?: number | undefined;
        deckAnchor?: -1 | 1 | undefined;
        grouping?: SlotGrouping | undefined;
      },
    ) {
      parts.push({
        matrix: new T.Matrix4().compose(point(x, y, z), q, new T.Vector3(w, h, d)),
        tint: new T.Color(color),
        rimTint: new T.Color(opts?.rim ?? t.rim),
        grid: [Math.max(1, cols), Math.max(1, strata), Math.max(1, rows)],
        major: opts?.major ?? [cols >= 8 ? 4 : 0, 0, rows >= 4 ? 2 : 0],
        role: opts?.role ?? "act",
        bevel: false,
        pick: opts?.pick !== undefined ? opts.pick : owner,
        surface: "prism",
        flowOp: opts?.opAnchor ?? flowOp,
        flowDeck: opts?.deckAnchor ?? flowDeck,
        grouping: opts?.grouping,
      });
    }
    return { point, box, prism };
  }
  function label(
    at: T.Vector3,
    name: string,
    sub = "",
    side: Caption["side"] = "middle",
    pick: Pick | null = null,
    key = "",
  ) {
    labels.push({ at, label: name, sub, side, pick, key });
  }
  return { parts, t, guides, labels, anchor, label };
}
type Kit = ReturnType<typeof kit>;

function projectionWidths(op: Operator) {
  return op.shape?.segments?.map((s) => s.width) ?? (op.shape?.dims[0] === 2 ? [1, 1] : [1]);
}

export function layerTopKSlots(data: { readonly spec: ModelSpec; readonly graph: LayerGraph }): number {
  const router = data.graph.ops.find((o) => o.kind === "router");
  if (router) {
    const r = routerSlots(router);
    if (r > 0) return r;
  }
  const expertOp = data.graph.ops.find((o) => o.kind === "expert");
  const expertK = expertOp?.shape?.dims[1];
  if (typeof expertK === "number" && expertK > 0) return Math.trunc(expertK);
  const mlp = resolveCatalogLayerSpec(data.spec, data.graph.index)?.layer.mlp;
  return mlp?.kind === "moe" && mlp.topK > 0 ? Math.trunc(mlp.topK) : 6;
}

/**
 * Renders a continuous or remainder-notched grouped matrix prism ([P1-A] V2.3):
 * - Unaggregated (`1..exactCap`): single prism with `[semanticCount, strata, 1]` -> exact `semanticCount` top-face cells.
 * - Uniformly grouped (`remainder === 0`): single prism with `[fullGroups, strata, groupSpan]` -> `fullGroups * groupSpan === semanticCount`.
 * - Non-divisible (`remainder > 0`, e.g. `17 = 8×2 + 1`): `fullGroups` prefix prism + partial final column prism
 *   scaled to `remainder / groupSpan` depth (`[1, strata, remainder]`) + recessed empty-slot plinth notch,
 *   so active top-face cells sum strictly to `semanticCount` and `renderDigest(K) !== renderDigest(K + 1)`.
 */
function renderGroupedPrism(
  pose: ReturnType<Kit["anchor"]>,
  t: Ink,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: string,
  rim: string,
  strata: number,
  grp: SlotGrouping,
  pick: Pick | null,
  role: PartRole,
) {
  if (!grp.aggregated || grp.remainder === 0) {
    const cols = Math.max(1, grp.visualGroups);
    const rows = grp.aggregated ? Math.max(1, grp.groupSpan) : 1;
    pose.prism(x, y, z, w, h, d, color, cols, rows, strata, {
      pick,
      rim,
      major: [1, 0, grp.aggregated ? 1 : 0],
      role,
      grouping: grp,
    });
    return;
  }
  const totalCols = Math.max(1, grp.fullGroups + 1);
  const colW = w / totalCols;
  const gap = Math.min(0.024, colW * 0.14);
  if (grp.fullGroups > 0) {
    const fullW = colW * grp.fullGroups;
    const fullX = x - w * 0.5 + fullW * 0.5;
    pose.prism(
      fullX,
      y,
      z,
      Math.max(0.04, fullW - gap * 0.5),
      h,
      d,
      color,
      grp.fullGroups,
      grp.groupSpan,
      strata,
      {
        pick,
        rim,
        major: [1, 0, 1],
        role,
        grouping: grp,
      },
    );
  }
  const remX = x + w * 0.5 - colW * 0.5;
  const remW = Math.max(0.04, colW - gap * 0.5);
  const remRatio = grp.remainder / Math.max(1, grp.groupSpan);
  const remD = Math.max(0.04, d * remRatio);
  const remZ = z - d * 0.5 + remD * 0.5;
  pose.prism(remX, y, remZ, remW, h, remD, color, 1, grp.remainder, strata, {
    pick,
    rim,
    major: [1, 0, 1],
    role,
    grouping: grp,
  });
  const emptyD = d - remD;
  if (emptyD > 0.02) {
    const emptyZ = z + d * 0.5 - emptyD * 0.5;
    pose.box(
      remX,
      y - h * 0.36,
      emptyZ,
      remW * 0.94,
      h * 0.24,
      Math.max(0.02, emptyD - 0.015),
      t.plinth,
      false,
      null,
      "clay",
    );
  }
}

interface GlyphContext {
  topK: SlotGrouping;
  conv: SlotGrouping;
}

function glyph(k: Kit, op: Operator, i: number, origin: Point, ctx: GlyphContext) {
  const { t } = k;
  const owner: Pick = { type: "op", id: i };
  const side: -1 | 1 = origin[0] < 0 ? -1 : 1;
  // Unified non-mirrored orthographic pose (V2 §7.5: pitch 0.38 rad, uniform yaw 0.10 rad)
  const pose = k.anchor(origin, 0.38, 0.1, owner, i, side);
  const { box, prism } = pose;

  // Individual local contact-AO shadow + thin ceramic plinth (~2px thickness, +5% margin; V2 §7.1–7.2).
  // Compact Z-depth yields 24–28px visible glyph height on desktop with 18–24px clean inter-row air gap.
  box(0.02, -0.132, 0.025, 2.18, 0.014, 0.8, t.shadow, false, null, "shadow", i, side);
  box(0, -0.102, 0, 2.14, 0.038, 0.76, t.plinth, true, null, "clay", i, side);

  const streams = op.shape?.dims[1];
  if (
    (op.kind === "input" || op.kind === "add") &&
    op.shape?.dims.length === 3 &&
    typeof streams === "number" &&
    streams > 1
  ) {
    // 4-Stream mHC Residual Manifold: 4 separated continuous parallel stream prisms
    const count = Math.min(streams, 8);
    box(0, -0.068, 0, 2.0, 0.028, 0.68, t.base, false, null, "clay", i, side);
    for (let r = 0; r < count; r++) {
      const stride = 1.98 / count;
      const sx = stride * (r - (count - 1) * 0.5);
      prism(sx, 0.03, 0, stride - 0.06, 0.19, 0.68, r % 2 === 1 ? t.base : t.idle, 3, 5, 1, {
        role: r % 2 === 1 ? "weight" : "act",
      });
    }
    return;
  }

  switch (op.kind) {
    case "input":
      if (op.weights.length > 0) {
        prism(0, -0.042, -0.02, 2.02, 0.068, 0.66, t.base, 16, 4, 1, { role: "weight" });
        prism(0, 0.052, 0.02, 1.98, 0.135, 0.62, t.idle, 12, 4, 1, { role: "act" });
      } else {
        prism(0, 0.012, 0, 1.98, 0.17, 0.65, t.idle, 12, 4, 1, { role: "act" });
      }
      break;
    case "norm":
      // Thin single-layer continuous wafer with fine channel ticks (V2 §7.3)
      prism(0, -0.034, 0, 2.02, 0.092, 0.64, t.idle, 16, 1, 1, {
        major: [4, 0, 0],
        role: "act",
      });
      break;
    case "projection": {
      // Proportional split continuous matrix prisms (preserves exact segment width ratios & h > 0.2)
      const widths = projectionWidths(op);
      const sum = widths.reduce((n, w) => n + w, 0);
      const gap = 0.065,
        available = 2.04 - gap * (widths.length - 1);
      let cursor = -1.02;
      for (const [r, w] of widths.entries()) {
        const segW = (available * w) / sum;
        const cx = cursor + segW * 0.5;
        prism(
          cx,
          0.026,
          0,
          segW,
          0.22,
          0.68,
          r % 2 === 1 ? t.base : t.idle,
          Math.max(2, Math.round(7 * segW)),
          4,
          2,
          { role: r % 2 === 1 ? "weight" : "act" },
        );
        cursor += segW + gap;
      }
      break;
    }
    case "gate":
      for (const [idx, v] of ([-1, 1] as const).entries()) {
        prism(0.51 * v, 0.02, 0, 0.94, 0.185, 0.66, idx === 0 ? t.base : t.idle, 6, 4, 1, {
          role: idx === 0 ? "weight" : "act",
        });
      }
      break;
    case "memory":
      if (op.id.endsWith(".engram")) {
        // Engram / PLE conditional memory: front multi-head hash key index bar + rear dense N-gram lookup dictionary
        const tableStrata = typeof streams === "number" && streams > 1 ? Math.min(streams, 4) : 2;
        prism(0, 0.018, -0.08, 2.02, 0.2, 0.44, t.base, 16, 6, tableStrata, {
          major: [4, 0, 3],
          role: "weight",
        });
        prism(0, 0.052, 0.22, 1.94, 0.086, 0.18, t.idle, 8, 1, 1, {
          major: [2, 0, 0],
          role: "act",
        });
      } else if (op.id.endsWith(".linear_attn.conv")) {
        // ShortConv: compact rolling-window state buffer + exact or explicitly grouped stepped causal tap bars ([P1-A])
        const convGrp = ctx.conv;
        const taps = Math.max(1, convGrp.visualGroups);
        prism(0, -0.044, 0.02, 1.98, 0.064, 0.58, t.base, 12, taps, 1, {
          major: [4, 0, 1],
          role: "weight",
          grouping: convGrp,
        });
        const tapStride = 1.92 / taps;
        const tapGap = taps >= 10 ? 0.036 : 0.06;
        const tapW = Math.min(0.84, Math.max(0.08, tapStride - tapGap));
        for (let tap = 0; tap < taps; tap++) {
          const tapH = taps === 1 ? 0.132 : 0.072 + (tap / (taps - 1)) * 0.076;
          const isCurrentTap = tap === taps - 1;
          const subCols = convGrp.groupCounts[tap] ?? 1;
          const isPartialLast = convGrp.aggregated && convGrp.remainder > 0 && isCurrentTap;
          const tapDepth = isPartialLast
            ? 0.48 * (0.45 + 0.55 * (convGrp.remainder / convGrp.groupSpan))
            : 0.48;
          prism(
            (tap - (taps - 1) * 0.5) * tapStride,
            -0.012 + tapH * 0.5,
            0.01 - (0.48 - tapDepth) * 0.5,
            tapW,
            tapH,
            tapDepth,
            isCurrentTap ? t.idle : t.base,
            subCols,
            1,
            1,
            {
              major: convGrp.aggregated ? [1, 0, 0] : [0, 0, 0],
              role: isCurrentTap ? "act" : "weight",
              grouping: convGrp,
            },
          );
        }
      } else {
        // KV Cache: 2-tier persistent rear K/V history cache banks + front active token write-append slice
        prism(-0.04, -0.032, -0.075, 1.92, 0.088, 0.45, t.base, 12, 4, 1, { role: "weight" });
        prism(-0.04, 0.062, -0.075, 1.92, 0.086, 0.45, t.base, 12, 4, 1, { role: "weight" });
        prism(0.05, 0.018, 0.215, 1.9, 0.182, 0.165, t.idle, 12, 1, 2, {
          major: [4, 0, 0],
          role: "act",
        });
      }
      break;
    case "index":
      // Sparse Indexer: full candidate block plane + elevated Top-K index bar
      prism(0, -0.035, 0.02, 2.0, 0.095, 0.66, t.base, 12, 4, 1, { role: "weight" });
      prism(0, 0.068, -0.15, 2.0, 0.1, 0.24, t.idle, 12, 1, 1, { role: "act" });
      break;
    case "router": {
      // Router: non-pickable selector path bed + exact (<=16) or explicitly grouped (>16) Top-K channel prisms ([P1-A])
      const rawK = routerSlots(op) || ctx.topK.semanticCount;
      const grp = rawK === ctx.topK.semanticCount ? ctx.topK : routeSlotGrouping(rawK);
      const n = Math.max(1, grp.visualGroups);
      const columns = n > 12 ? Math.ceil(n / 2) : n;
      const rows = Math.max(1, Math.ceil(n / columns));
      prism(0, -0.06, 0, 2.02, 0.042, 0.66, t.base, Math.max(6, columns * 2), 2, 1, {
        pick: null,
        role: "container",
        opAnchor: i,
        deckAnchor: side,
        grouping: grp,
      });
      for (let r = 0; r < n; r++) {
        const dx = 1.94 / columns,
          dz = 0.62 / rows;
        const subCols = grp.groupCounts[r] ?? 1;
        const isPartialLast = grp.aggregated && grp.remainder > 0 && r === n - 1;
        const blockD = dz * 0.82 * (isPartialLast ? 0.45 + 0.55 * (grp.remainder / grp.groupSpan) : 1);
        const cz = dz * (Math.floor(r / columns) - (rows - 1) / 2) - (dz * 0.82 - blockD) * 0.5;
        prism(
          dx * ((r % columns) - (columns - 1) / 2),
          0.055,
          cz,
          Math.min(0.84, dx * 0.8),
          0.18,
          blockD,
          t.idle,
          subCols,
          1,
          1,
          {
            major: grp.aggregated ? [1, 0, 0] : [0, 0, 0],
            role: "act",
            grouping: grp,
          },
        );
      }
      break;
    }
    case "attention":
      // Explicit row/column score matrix plane + aggregated multi-head output prism (V2 §7.3)
      prism(0, -0.032, 0.015, 1.98, 0.096, 0.68, t.base, 8, 6, 1, {
        major: [4, 0, 3],
        role: "weight",
      });
      prism(0, 0.078, -0.015, 1.9, 0.125, 0.62, t.idle, 12, 4, 2, {
        major: [4, 0, 2],
        role: "act",
      });
      break;
    case "expert": {
      // Grouped MoE expert banks (background routed pool) + exact or remainder-notched active Top-K expert prism ([P1-A])
      const grp = ctx.topK;
      for (let b = 0; b < 3; b++) {
        prism((b - 1) * 0.67, -0.015, -0.14, 0.61, 0.15, 0.38, t.base, 4, 3, 2, {
          major: [0, 0, 0],
          role: "weight",
        });
      }
      renderGroupedPrism(pose, t, 0, 0.04, 0.17, 1.98, 0.19, 0.3, t.idle, t.rim, 2, grp, owner, "act");
      break;
    }
    case "mlp":
      // 3 continuous SwiGLU matrix prisms (Gate · Up · Down)
      for (let r = 0; r < 3; r++) {
        prism((r - 1) * 0.67, 0.026, 0, 0.6, 0.21, 0.68, r === 2 ? t.idle : t.base, 4, 5, 2, {
          role: r === 2 ? "act" : "weight",
        });
      }
      break;
    case "add":
      prism(0, -0.042, -0.16, 1.94, 0.078, 0.28, t.base, 12, 1, 1, { role: "weight" });
      prism(0, 0.032, 0.09, 1.98, 0.165, 0.42, t.idle, 12, 3, 1, { role: "act" });
      break;
    case "combine": {
      // Multi-branch Top-K routed collector (exact or remainder-notched) converging into continuous output matrix ([P1-A])
      renderGroupedPrism(
        pose,
        t,
        0,
        -0.035,
        -0.16,
        2.0,
        0.088,
        0.3,
        t.base,
        t.rim,
        1,
        ctx.topK,
        owner,
        "weight",
      );
      prism(0, 0.042, 0.1, 2.0, 0.175, 0.44, t.idle, 12, 3, 1, { role: "act" });
      break;
    }
  }
}

function opAggregationSub(op: Operator, ctx: GlyphContext): string {
  if (
    ctx.topK.aggregated &&
    ctx.topK.groupLabel &&
    (op.kind === "router" || op.kind === "expert" || op.kind === "combine")
  ) {
    return `${op.output} · ${ctx.topK.semanticCount} 路 · ${ctx.topK.groupLabel}`;
  }
  if (ctx.conv.aggregated && ctx.conv.groupLabel && op.id.endsWith(".linear_attn.conv")) {
    return `${op.output} · ${ctx.conv.semanticCount} 阶 · ${ctx.conv.groupLabel}`;
  }
  return op.output;
}

export function layerParts(data: SceneData, dark: boolean) {
  const flow = layerFlow(data.graph);
  const k = kit(dark);
  const topK = routeSlotGrouping(layerTopKSlots(data));
  const resolvedLayer = resolveCatalogLayerSpec(data.spec, data.graph.index)?.layer;
  const conv = convTapGrouping(resolvedLayer?.attention.linearConvKernelDim ?? 4);
  const ctx: GlyphContext = { topK, conv };

  for (const [i, op] of data.graph.ops.entries()) {
    const [x, z] = flow.centers[i]!;
    const left = i < flow.split;
    glyph(k, op, i, [x, -z, 0], ctx);
    k.label(
      new T.Vector3(x + (left ? -1.38 : 1.38), -z, 0),
      op.name,
      opAggregationSub(op, ctx),
      left ? "left" : "right",
      { type: "op", id: i },
      "op",
    );
  }
  return { ...k, flow, topKGrouping: topK, convGrouping: conv };
}

function overviewFamilyTone(family: ReturnType<typeof attentionFamily>, t: Ink) {
  switch (family) {
    case "linear":
      return { fill: t.kda, rim: t.kdaAcc };
    case "sparse":
      return { fill: t.embed, rim: t.embedAcc };
    case "reuse":
      return { fill: t.attnWt, rim: t.attnAcc };
    case "window":
      return { fill: t.expert, rim: t.expertAcc };
    default:
      return { fill: t.attention, rim: t.attnAcc };
  }
}

function attentionDeck(k: Kit, deck: ReturnType<Kit["anchor"]>, data: SceneData, w: number, depth: number) {
  const { graph, spec } = data;
  const attn = resolveCatalogLayerSpec(spec, graph.index)!.layer.attention;
  const banks = graph.ops.flatMap((op, id) => {
    const key = op.id.slice(("layers." + graph.index + ".").length);
    return /^(?:self_attn|linear_attn|attn)\./.test(key) ? [{ key, op, id }] : [];
  });
  const span = (w - 0.24) / banks.length;
  const { t } = k;
  const d = depth - 0.42;
  for (const [slot, { op, id, key }] of banks.entries()) {
    const loc: Pick = { type: "op", id };
    const x = span * (slot + 0.5) - (w - 0.24) / 2;
    const size = span - 0.105;
    deck.box(x, 0.022, 0, size + 0.02, 0.04, d + 0.04, t.plinth, true, null, "clay");
    const cells = (values: number[], primary: string, secondary: string, rim: string) => {
      const sum = values.reduce((a, b) => a + b, 0);
      const usable = size - (values.length - 1) * 0.048;
      let cursor = x - size / 2;
      for (const [i, v] of values.entries()) {
        const half = (usable * (v / sum)) / 2;
        deck.prism(
          cursor + half,
          0.22,
          0,
          half * 2,
          0.34,
          d,
          i % 2 === 1 ? secondary : primary,
          Math.max(2, Math.round(half * 10)),
          8,
          2,
          { pick: loc, rim },
        );
        cursor += half * 2 + 0.048;
      }
    };
    let name: string;
    let sub = "";
    switch (key) {
      case "linear_attn.qkv":
        name = "QKV";
        cells(projectionWidths(op), t.kda, t.kdaWt, t.kdaAcc);
        break;
      case "self_attn.kv": {
        const separate = op.shape?.dims[0] === 2;
        name = separate ? "K/V" : attn.kvLoraRank ? "压缩" : "共享";
        cells(projectionWidths(op), t.attention, t.attnWt, t.attnAcc);
        break;
      }
      case "self_attn.cache":
      case "linear_attn.state": {
        const isLinear = key === "linear_attn.state";
        name = isLinear ? "递推" : op.name === "跨层 KV" ? "跨层" : op.name === "滑窗 KV" ? "滑窗" : "缓存";
        deck.prism(x, 0.14, -0.02, size, 0.17, d, isLinear ? t.kdaWt : t.attnWt, 6, 6, 2, {
          pick: loc,
          rim: isLinear ? t.kdaAcc : t.attnAcc,
        });
        deck.prism(x, 0.33, 0.02, size * 0.96, 0.12, d * 0.94, isLinear ? t.kda : t.embed, 6, 4, 1, {
          pick: loc,
          rim: isLinear ? t.kdaAcc : t.embedAcc,
        });
        break;
      }
      case "linear_attn.conv": {
        const convGrp = overviewConvGrouping(attn.linearConvKernelDim ?? 4);
        const compactGrp = convGrp.groupLabel?.replace(/ *组 *× */g, "×").replace(/ *\+ */g, "+") ?? "";
        name = convGrp.aggregated ? `卷积·${convGrp.semanticCount}` : "卷积";
        sub = convGrp.aggregated ? compactGrp : "";
        renderGroupedPrism(
          deck,
          t,
          x,
          0.165,
          0,
          size,
          0.25,
          d,
          t.residWt,
          t.residAcc,
          1,
          convGrp,
          loc,
          "act",
        );
        break;
      }
      case "self_attn.index":
        name = op.name === "复用索引" ? "复用" : "索引";
        deck.prism(x, 0.135, 0, size, 0.18, d, t.normWt, 6, 6, 1, { pick: loc, rim: t.normAcc });
        deck.prism(x, 0.295, -0.18, size, 0.115, 0.32, t.router, 6, 1, 1, {
          pick: loc,
          rim: t.routerAcc,
        });
        break;
      case "self_attn.gate":
      case "linear_attn.gate":
        name = "门控";
        deck.prism(x, 0.155, 0, size, 0.23, d, t.norm, 4, 7, 1, { pick: loc, rim: t.normAcc });
        break;
      case "self_attn.attend":
        name = "聚合";
        deck.prism(x, 0.17, 0, size, 0.26, d, t.kda, 6, 7, 2, { pick: loc, rim: t.kdaAcc });
        break;
      case "attn.o_proj":
        name = "输出";
        deck.prism(x, 0.185, 0, size, 0.3, d, t.attention, Math.max(3, Math.round(size * 5)), 8, 2, {
          pick: loc,
          rim: t.attnAcc,
        });
        break;
      default:
        name = key === "self_attn.q_a" ? "Q↓" : key === "self_attn.q" ? "Q" : op.name;
        cells([1], t.attention, t.attnWt, t.attnAcc);
    }
    k.label(deck.point(x, -0.12, depth / 2), name, sub, "middle", loc, "bank");
  }
  const primary = banks.find(({ op }) => op.kind === "attention");
  return primary ? ({ type: "op", id: primary.id } as const) : null;
}

export function modelParts(data: SceneData, dark: boolean) {
  const { spec, graph, range, expert } = data;
  const k = kit(dark);
  const { anchor, t, label, guides } = k;
  const resolvedLayer = resolveCatalogLayerSpec(spec, graph.index)!;
  const layer = resolvedLayer.layer;
  const { mlp } = layer;
  const draftCount = getCatalogDraftLayerCount(spec);
  const pitch = Math.min(0.38, 5.33 / spec.numLayers);
  const draftPitch = Math.max(0.14, Math.min(0.24, pitch * 1.15));
  const half = (pitch * spec.numLayers) / 2;
  const stack = anchor([-4.18, 0, 0], 0.41, -0.54);
  const at = (i: number) =>
    i < spec.numLayers ? (i + 0.5) * pitch - half : half + 0.56 + (i - spec.numLayers + 0.5) * draftPitch;

  // Grounding contact-AO shadow wafer underneath the whole-model layer tower
  stack.box(0, -half - 0.31, 0.06, 3.12, 0.02, 2.04, t.shadow, false, null, "shadow");

  for (const l of spec.layers) {
    const active = l.index === graph.index;
    const loc: Pick = { type: "layer", id: l.index };
    const y = at(l.index);
    const dx = active ? 0.32 : 0,
      z = active ? 0.29 : 0;
    const fam = overviewFamilyTone(attentionFamily(l.attention), t);
    const ffnFill = l.mlp.kind === "moe" ? t.layerFold : t.shared;
    const ffnRim = l.mlp.kind === "moe" ? t.layerFoldAcc : t.denseAcc;
    stack.prism(dx - 0.93, y, z, 0.97, pitch * 0.81, 1.76, active ? t.selected : fam.fill, 1, 1, 1, {
      pick: loc,
      rim: active ? t.selectedRim : fam.rim,
      role: "container",
    });
    stack.prism(dx + 0.5, y, z, 1.81, pitch * 0.81, 1.76, active ? t.selected : ffnFill, 1, 1, 1, {
      pick: loc,
      rim: active ? t.selectedRim : ffnRim,
      role: "container",
    });
    stack.box(
      dx - 0.414,
      y,
      z,
      0.04,
      pitch * 0.75,
      1.63,
      active ? t.selectedRim : t.trayRim,
      false,
      loc,
      "clay",
    );
    if (active) {
      stack.prism(dx, y + 0.46 * pitch, z, 2.83, 0.1 * pitch, 1.79, t.selectedRim, 1, 1, 1, {
        pick: loc,
        rim: t.selectedRim,
        role: "container",
      });
    }
  }
  for (const v of [-1, 1]) {
    const y = v * (half + 0.16);
    stack.box(0, y, 0, 2.94, 0.13, 1.9, t.plinth, true, null, "clay");
    stack.prism(0, y + v * 0.112, 0, 2.86, 0.072, 1.83, v > 0 ? t.embedWt : t.embed, 14, 6, 1, {
      pick: null,
      rim: t.embedAcc,
      role: "container",
    });
  }
  for (let dIdx = 0; dIdx < draftCount; dIdx++) {
    const draftLayerIndex = spec.numLayers + dIdx;
    const draftResolved = resolveCatalogLayerSpec(spec, draftLayerIndex);
    if (!draftResolved) continue;
    const active = draftLayerIndex === graph.index;
    const loc: Pick = { type: "layer", id: draftLayerIndex };
    const y = half + 0.56 + (dIdx + 0.5) * draftPitch;
    const dx = active ? 0.32 : 0;
    const z = active ? 0.29 : 0;
    const fam = overviewFamilyTone(attentionFamily(draftResolved.layer.attention), t);
    const ffnFill = draftResolved.layer.mlp.kind === "moe" ? t.router : t.shared;
    const ffnRim = draftResolved.layer.mlp.kind === "moe" ? t.routerAcc : t.denseAcc;
    stack.prism(dx - 0.93, y, z, 0.97, draftPitch * 0.78, 1.76, active ? t.selected : fam.fill, 1, 1, 1, {
      pick: loc,
      rim: active ? t.selectedRim : fam.rim,
      role: "container",
    });
    stack.prism(dx + 0.5, y, z, 1.81, draftPitch * 0.78, 1.76, active ? t.selected : ffnFill, 1, 1, 1, {
      pick: loc,
      rim: active ? t.selectedRim : ffnRim,
      role: "container",
    });
    if (active) {
      stack.prism(dx, y + 0.44 * draftPitch, z, 2.83, 0.1 * draftPitch, 1.79, t.selectedRim, 1, 1, 1, {
        pick: loc,
        rim: t.selectedRim,
        role: "container",
      });
    }
  }
  const topLabelY = draftCount > 0 ? half + 0.65 + draftCount * draftPitch + 0.62 : half + 1.24;
  label(
    new T.Vector3(-4.18, topLabelY, 0),
    draftCount > 0
      ? `${spec.bundledDspark ? "DSpark" : "MTP"} 草稿 ×${draftCount}`
      : spec.tieWordEmbeddings
        ? "共享词表"
        : "LM Head",
    draftCount > 0
      ? `L${spec.numLayers}${draftCount > 1 ? `–L${spec.numLayers + draftCount - 1}` : ""} · 投机草稿`
      : "Norm · 输出",
    "middle",
    draftCount > 0 ? { type: "layer", id: spec.numLayers } : null,
    "head",
  );
  label(
    new T.Vector3(-4.18, -half - 1.27, 0),
    "Embedding",
    spec.vocab.toLocaleString("en-US") + " × " + spec.hidden,
    "middle",
    null,
    "embedding",
  );
  const x = 2.16;
  const level = (y: number) => anchor([x, y, 0], 0.52, -0.26);
  const top = level(1.67);
  const bottom = level(-1.67);
  const w = 6.56,
    depth = 2.45;
  const lower = level(-0.04);
  const layerOp = (key: string): Pick | null => {
    const id = graph.ops.findIndex((op) => op.id.endsWith(key));
    return id < 0 ? null : { type: "op", id };
  };
  for (const deck of [top, bottom]) {
    deck.box(0, -0.17, 0.04, w + 0.12, 0.016, depth + 0.12, t.shadow, false, null, "shadow");
    deck.box(0, -0.068, 0, w, 0.115, depth, t.plinth, true, null, "clay");
    deck.box(0, -0.13, 0, w - 0.06, 0.022, depth - 0.06, t.trayRim, false, null, "clay");
  }
  if (mlp.kind === "moe") {
    const n = mlp.numExperts;
    const count = Math.min(n, 1024);
    const start = Math.floor((expert ?? range?.start ?? 0) / count) * count;
    const cols = Math.ceil(Math.sqrt(count * 2));
    const rows = Math.ceil(count / cols);
    const room = w - (mlp.numSharedExperts ? 0.64 : 0.22);
    const step = room / cols;
    const d = (depth - 0.24) / rows;
    const tile = Math.min(0.083, 0.28 * Math.min(step, d));
    const annotated =
      expert ?? (range ? Math.floor((range.start + Math.min(start + count - 1, range.end)) / 2) : null);
    for (let id = start; id < Math.min(n, start + count); id++) {
      const i = id - start;
      const owns = range && id >= range.start && id <= range.end;
      const active = expert === id;
      const u = ((i % cols) + 0.5) * step - w / 2 + 0.12;
      const v = (Math.floor(i / cols) + 0.5) * d - depth / 2 + 0.12;
      const loc: Pick = { type: "expert", id };
      const color = active ? t.selected : owns ? t.kda : t.expertWt;
      const rim = active ? t.selectedRim : owns ? t.kdaAcc : t.expertAcc;
      const lift = active ? 0.3 : owns ? 0.075 : 0;
      if (id === annotated) {
        const rangeLabel =
          range && range.start !== range.end ? "E" + range.start + "–" + range.end : "E" + id;
        label(
          top.point(u, lift + 0.04 + tile * 3, v),
          expert !== null ? "E" + expert : rangeLabel,
          range ? "Rank " + (data.rank ?? 0) : "选中专家",
          "middle",
          null,
          "owner",
        );
      }
      for (let j = 0; j < 3; j++) {
        top.prism(
          u,
          lift + 0.027 + (j + 0.5) * tile,
          v,
          Math.min(0.84, step * 0.86),
          tile * 0.83,
          Math.min(d * 0.84, 0.87),
          color,
          1,
          1,
          1,
          { pick: loc, rim, role: "container" },
        );
      }
      if (active) {
        top.box(
          u,
          0.15,
          v,
          Math.min(0.88, step * 0.94),
          0.26,
          Math.min(d * 0.94, 0.9),
          t.selectedRim,
          false,
          null,
          "clay",
        );
      }
    }
    if (mlp.numSharedExperts) {
      top.prism(
        w * 0.5 - 0.28,
        0.17,
        0,
        0.36,
        0.3,
        depth - 0.28,
        t.shared,
        2,
        Math.min(mlp.numSharedExperts, 16),
        2,
        { pick: layerOp(".mlp.shared"), rim: t.denseAcc },
      );
    }
    const rGrp = routeSlotGrouping(mlp.topK);
    const rSlots = Math.max(1, rGrp.visualGroups);
    const routerPick = layerOp(".mlp.router");
    lower.box(0, -0.05, 0, 5.5, 0.04, 0.48, t.plinth, true, null, "clay");
    const rStride = 5.42 / rSlots;
    for (let r = 0; r < rSlots; r++) {
      const subCols = rGrp.groupCounts[r] ?? 1;
      const isPartialLast = rGrp.aggregated && rGrp.remainder > 0 && r === rSlots - 1;
      const barD = 0.42 * (isPartialLast ? 0.45 + 0.55 * (rGrp.remainder / rGrp.groupSpan) : 1);
      lower.prism(
        (r - (rSlots - 1) / 2) * rStride,
        0.03,
        -(0.42 - barD) * 0.5,
        Math.min(1.6, rStride * 0.84),
        0.13,
        barD,
        t.router,
        subCols,
        1,
        1,
        {
          pick: routerPick,
          rim: t.routerAcc,
          major: rGrp.aggregated ? [1, 0, 0] : [0, 0, 0],
          grouping: rGrp,
        },
      );
    }
    const routeHeadline = layer.attention.v4?.hashVocab
      ? "哈希路由"
      : rGrp.aggregated && rGrp.groupLabel
        ? `Top ${mlp.topK} · ${rGrp.groupLabel}`
        : `Top ${mlp.topK}`;
    label(
      new T.Vector3(x, 3.53, 0),
      "MoE · " + n + " 专家",
      routeHeadline + (mlp.numSharedExperts ? " · " + mlp.numSharedExperts + " 共享" : ""),
      "middle",
      layerOp(".mlp.experts"),
      "feed",
    );
  } else {
    for (let i = 0; i < 3; i++) {
      const u = (i - 1) * 2.09;
      top.prism(
        u,
        0.18,
        0,
        1.95,
        0.33,
        depth - 0.34,
        i === 2 ? t.shared : t.denseWt,
        i === 2 ? 6 : 9,
        i === 2 ? 9 : 6,
        2,
        { pick: layerOp(i === 2 ? ".mlp.down" : ".mlp.up"), rim: t.denseAcc },
      );
    }
    lower.prism(0, 0, 0, 5.43, 0.14, 0.45, t.norm, 18, 1, 1, {
      pick: layerOp(".mlp.act"),
      rim: t.normAcc,
      major: [6, 0, 0],
    });
    label(
      new T.Vector3(x, 3.53, 0),
      "Dense · " + mlp.intermediate + " 通道",
      "Gate · Up · Down",
      "middle",
      layerOp(".mlp.up"),
      "feed",
    );
  }
  const primary = attentionDeck(k, bottom, data, w, depth);
  label(
    new T.Vector3(x, -3.45, 0),
    graph.attention,
    layer.attention.kind === "linear_kda" ? "线性递推" : "注意力",
    "middle",
    primary,
    "attn",
  );
  const f = stack.point(1.725, at(graph.index), -0.59);
  const fork = f.clone().add(new T.Vector3(0.26, 0, 0));
  for (const deck of [top, bottom]) {
    guides.push({ kind: "expand", points: [f, fork, deck.point(-w / 2, -0.12, depth / 2)] });
  }
  for (const u of [-1, 1])
    for (const v of [-1, 1])
      guides.push({
        kind: "frame",
        points: [
          bottom.point(u * (w / 2 - 0.08), 0, v * (depth / 2 - 0.08)),
          top.point(u * (w / 2 - 0.08), -0.146, v * (depth / 2 - 0.08)),
        ],
      });
  const activeLayerLabel = resolvedLayer.isDraft
    ? `L${graph.index} · ${resolvedLayer.draftKind === "dspark" ? "DSpark" : "MTP"}`
    : "L" + graph.index;
  label(stack.point(-1.12, at(graph.index), 1.19), activeLayerLabel, "", "left", null, "index");
  function hull(deck: ReturnType<typeof anchor>, hw: number, low: number, high: number, hd: number) {
    return [-hw, hw].flatMap((u) => [low, high].flatMap((h) => [-hd, hd].map((z) => deck.point(u, h, z))));
  }
  const towerTop = draftCount > 0 ? half + 0.65 + draftCount * draftPitch + 0.3 : half + 0.3;
  const tower = hull(stack, 1.46, -half - 0.3, towerTop, 0.94);
  return {
    ...k,
    flow: null,
    bounds: {
      head: tower,
      embedding: tower,
      feed: hull(top, 3.28, -0.15, mlp.kind === "moe" ? (expert !== null ? 0.61 : 0.38) : 0.39, 1.23),
      attn: hull(bottom, 3.28, -0.15, 0.52, 1.23),
    },
  };
}
