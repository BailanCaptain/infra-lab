import * as T from "three";
import type { Line2 } from "three/addons/lines/Line2.js";
import type { MatrixCellMaterial, MatrixRole, MonographPalette } from "./scene-engine/monographPalette";
import {
  DP_INPUT,
  DP_KIND,
  DP_OUTPUT,
  DP_PRESETS,
  DP_REQUESTS,
  type DpExperiment,
  dpMotion,
  EP_EXPERT_OUTPUTS,
  EP_EXPERTS,
  EP_HIDDEN,
  EP_LOGITS_PREVIEW,
  EP_OUTPUT,
  EP_ROUTED,
  EP_ROUTED_ROWS,
  EP_SCORES,
  EP_SHARED,
  EP_SOURCE,
  EP_WEIGHTS,
  epAccumulation,
  epMotion,
  SAMPLE_TOKENS,
  TP_CARDS,
  TP_DEFAULT_FOCUS_CELL,
  TP_KIND,
  TP_PARTIALS,
  TP_SUM,
  type TpCellSelection,
  tpCellContribution,
  tpInputSlice,
  tpMotion,
  tpWeightSlice,
} from "./scene-parallel-strategy";

type Cells = T.Mesh<T.BoxGeometry, MatrixCellMaterial>[];
export type StrategyGrid = {
  group: T.Group;
  cells: Cells;
  numbers: HTMLElement[];
  title: HTMLElement;
  outlines: Line2[];
  role: MatrixRole;
  rows: number;
  cols: number;
  pitch: number;
  cellWidth: number;
};
type GridOptions = {
  role?: MatrixRole;
  wide?: number;
  rows?: number;
  cols?: number;
  rowNames?: readonly string[];
  axis?: string | false;
  focusRow?: number;
  hideNumbers?: boolean;
  onCellClick?: (row: number, col: number) => void;
};
/** The PP renderer's own parts, handed over so every parallel scene shares one visual language. */
export type StrategyKit = {
  root: T.Group;
  ports: T.Vector3[];
  palette: { data: string; result: string };
  getMonograph: () => MonographPalette;
  cardColors: string[];
  label: (
    text: string,
    parent: T.Object3D,
    point: T.Vector3,
    kind?: string,
    visible?: () => boolean,
  ) => HTMLElement;
  line: (color: string, dashed?: boolean, width?: number) => Line2;
  connect: (l: Line2, points: T.Vector3[]) => void;
  socket: (parent: T.Object3D, point: T.Vector3, count?: number, size?: number) => T.LineSegments;
  grid: (name: string, point: T.Vector3, color: string, o?: GridOptions) => StrategyGrid;
  paintGrid: (
    t: StrategyGrid,
    values: readonly (readonly (number | string)[])[],
    color: string | ((row: number, column: number) => string),
    amount?: number,
    unfold?: number,
    focus?: number,
    selectedCell?: TpCellSelection | null,
  ) => void;
  matrixSlot: (point: T.Vector3, scale?: number, cols?: number, rows?: number) => T.LineSegments;
  header: HTMLElement;
  footer: HTMLElement;
  payloads: T.InstancedMesh[];
  chips?: T.Mesh<T.BoxGeometry, T.MeshStandardMaterial>[];
  hardwareGroup: T.Group;
  boardCenters: number[];
  pick?: (object: T.Object3D, action: () => void) => void;
  seek?: (progress: number) => void;
  onTpFocusChange?: ((cell: TpCellSelection) => void) | undefined;
  initialTpFocus?: TpCellSelection | undefined;
  initialDpExperiment?: DpExperiment | undefined;
};
export type StrategyContent = {
  animate(p: number): void;
  glow(card: number, p: number): boolean;
  glowColor?: (card: number, p: number) => string | undefined;
  readonly result: string;
  readonly assignments?: string;
  camera: { half: number; targetY: number; footerY: number };
  setTpFocus?: (cell: TpCellSelection) => void;
  setDpExperiment?: (exp: DpExperiment) => void;
};

const v = (x: number, y: number, z = 0) => new T.Vector3(x, y, z);
// Project the three rows above each EP tray in the same plane. A chip-local offset
// would shift the card numbers into the server or expert row as the camera tilts.
const epHeaderY = { server: 5.87, card: 5.33, expert: 4.78 };
export const epHeaderPoint = (x: number, row: keyof typeof epHeaderY) => v(x, epHeaderY[row], 0.35);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const SUB = "₀₁₂₃";

/** Same-direction S route between two matrix centres, drawn behind the matrices it joins. */
const sRoute = (a: T.Vector3, b: T.Vector3, bend = 0.5) => {
  const d = Math.abs(a.y - b.y) * bend;
  const dir = b.y < a.y ? -1 : 1;
  return new T.CubicBezierCurve3(
    a.clone().setZ(0.1),
    v(a.x, a.y + dir * d, 0.1),
    v(b.x, b.y - dir * d, 0.1),
    b.clone().setZ(0.1),
  );
};

/** A fixed transfer aisle with rounded corners and exact matrix-slot endpoints. */
export function epTransferPath(a: T.Vector3, b: T.Vector3, laneX: number): T.Curve<T.Vector3> {
  if (a.y === b.y) return new T.LineCurve3(a.clone(), b.clone());
  const points = [a, v(laneX, a.y, a.z), v(laneX, b.y, b.z), b].filter(
    (p, i, all) => i === 0 || p.distanceTo(all[i - 1]!) > 1e-6,
  );
  const path = new T.CurvePath<T.Vector3>();
  let cursor = a;
  for (let i = 1; i < points.length - 1; i++) {
    const corner = points[i]!;
    const before = points[i - 1]!.clone().sub(corner);
    const after = points[i + 1]!.clone().sub(corner);
    const radius = Math.min(0.22, before.length() / 2, after.length() / 2);
    const entry = corner.clone().add(before.normalize().multiplyScalar(radius));
    const exit = corner.clone().add(after.normalize().multiplyScalar(radius));
    path.add(new T.LineCurve3(cursor, entry));
    path.add(new T.QuadraticBezierCurve3(entry, corner, exit));
    cursor = exit;
  }
  path.add(new T.LineCurve3(cursor, b));
  return path;
}

/**
 * TP / DP / EP in the PP language: whole matrices with named rows travel between the
 * card they belong to and the expanded work area, land, compute, then return to a card.
 */
export function mountStrategyContent(kit: StrategyKit, kind: number): StrategyContent {
  if (kind === TP_KIND) return tensorParallel(kit);
  if (kind === DP_KIND) return dataParallel(kit);
  return expertParallel(kit);
}

/** Labels are shown by the renderer's caption pass; a flag keeps them under the scene's control. */
const flagged = (kit: StrategyKit) => (text: string, parent: T.Object3D, point: T.Vector3, kind?: string) => {
  const el: HTMLElement = kit.label(text, parent, point, kind, () => el.dataset.off !== "1");
  return el;
};
const setOn = (el: HTMLElement, on: boolean) => {
  el.dataset.off = on ? "0" : "1";
};

const shared = (kit: StrategyKit) => ({
  show: (t: { group: T.Group }, visible: boolean) => {
    t.group.visible = visible;
  },
  move: (t: StrategyGrid, point: T.Vector3, scale = 1) => {
    t.group.position.copy(point);
    t.group.scale.setScalar(scale);
  },
  solid: (color: string) => kit.line(color, false, 2.8),
  dashed: (color: string) => kit.line(color, true),
  operator: (text: string, point: T.Vector3) => flagged(kit)(text, kit.root, point, "operator"),
  /** Travel along a route, drawing it only while the matrix is on the way. */
  travel: (t: StrategyGrid, route: Line2, curve: T.Curve<T.Vector3>, k: number, from: number, to: number) => {
    if (!t.group.visible) {
      route.visible = false;
      return;
    }
    t.group.position.copy(curve.getPoint(k));
    t.group.scale.setScalar(lerp(from, to, k));
    route.visible = k > 0 && k < 1;
    if (route.visible) {
      kit.connect(route, curve.getPoints(32));
    }
  },
});

/**
 * The card's own payload cubes fly from a whole logical object below the hardware to their
 * resident slots, as PP's layers do; at t = 1 every instance is back at its exact home matrix.
 */
const payloadFlight = (kit: StrategyKit) => {
  const g = kit.hardwareGroup;
  g.updateMatrixWorld(true);
  const m = new T.Matrix4(),
    w = new T.Vector3(),
    q = new T.Quaternion(),
    s = new T.Vector3();
  const homes = kit.payloads.map((p) => {
    p.frustumCulled = false;
    return Array.from({ length: p.count }, (_, i) => {
      p.getMatrixAt(i, m);
      return new T.Vector3().setFromMatrixPosition(m);
    });
  });
  // Facing the reader while laid out; tilted with the board once seated.
  const upright = new T.Quaternion().setFromEuler(new T.Euler(-g.rotation.x, 0, 0));
  const seated = new T.Quaternion();
  const settled = kit.payloads.map(() => false);
  const moved = kit.payloads.map(() => false);
  return {
    fly(card: number, i: number, from: T.Vector3, t: number, size = 1, lift = 2.4) {
      if (t >= 1 && settled[card]) return;
      const payload = kit.payloads[card]!,
        home = homes[card]![i]!;
      if (t >= 1) m.makeTranslation(home.x, home.y, home.z);
      else {
        w.copy(from).lerp(g.localToWorld(home.clone()), t);
        w.z += Math.sin(t * Math.PI) * lift;
        g.worldToLocal(w);
        q.copy(upright).slerp(seated, t);
        m.compose(w, q, s.setScalar(size));
      }
      payload.setMatrixAt(i, m);
      moved[card] = true;
    },
    sync(card: number, allLanded: boolean) {
      if (!moved[card]) return;
      const payload = kit.payloads[card]!;
      payload.instanceMatrix.needsUpdate = true;
      payload.computeBoundingSphere();
      moved[card] = false;
      settled[card] = allLanded;
    },
  };
};

function tensorParallel(kit: StrategyKit): StrategyContent {
  const { ports, grid, paintGrid, matrixSlot, header, footer } = kit;
  const label = flagged(kit);
  const { show, move, solid, dashed, operator, travel } = shared(kit);
  let selectedCell: TpCellSelection = kit.initialTpFocus
    ? { ...kit.initialTpFocus }
    : { ...TP_DEFAULT_FOCUS_CELL };
  const selectCell = (row: number, col: number) => {
    selectedCell = { row, col };
    kit.onTpFocusChange?.(selectedCell);
  };
  const xs = ports.map((p) => p.x);
  const miniY = -0.26;
  const mini = (g: number) => v(xs[g]!, miniY, 0.3);
  const wLanded = (g: number) => ports[g]!.clone().add(v(0, -0.28, 0));
  kit.payloads.forEach((p) => {
    p.visible = false;
  });
  const tpPayloadColor = new T.Color();
  const tpPaperColor = new T.Color();
  let lastTpPayloadKey = "";
  let lastTpThemeBasalt: boolean | null = null;
  if (kit.pick && kit.seek) {
    kit.chips?.forEach((chip) => {
      kit.pick!(chip, () => kit.seek!(0.13));
    });
    kit.payloads.forEach((payload) => {
      kit.pick!(payload, () => kit.seek!(0.13));
    });
  }
  const initMono = kit.getMonograph();
  // Full logical X (Rose input) and W (Amber weight) assembled from four card slices.
  const X0 = v(-3.2, -2.55, 0.5),
    W0 = v(2.85, -2.75, 0.5);
  const xCenter = (g: number, open: number) => X0.x + (g - 1.5) * (0.82 + 0.44 * open);
  const wCenter = (g: number, open: number) => W0.y + (1.5 - g) * (1.06 + 0.32 * open);
  const xSlices = Array.from({ length: TP_CARDS }, (_, g) =>
    grid("", X0, "input", { role: "input", cols: 2, rowNames: g === 0 ? SAMPLE_TOKENS : [], axis: false }),
  );
  const wSlices = Array.from({ length: TP_CARDS }, (_, g) =>
    grid("", W0, "weight", {
      role: "weight",
      rows: 2,
      cols: 4,
      rowNames: [`通道${2 * g}`, `通道${2 * g + 1}`],
      axis: false,
      focusRow: -1,
    }),
  );
  const xTitle = label("输入 X · 4 行 × 8 输入通道", kit.root, v(X0.x, X0.y + 1.8, 0.4), "name");
  const wTitle = label("权重 W · 8 输入通道 × 4 输出通道", kit.root, v(W0.x, W0.y + 2.75, 0.4), "name");
  const xAxis = label("8 个输入通道 →", kit.root, v(X0.x, X0.y - 1.48, 0.4), "note");
  const xCuts = [0, 1, 2].map(() => dashed(initMono.focus));
  const wCuts = [0, 1, 2].map(() => dashed(initMono.focus));
  // Bind shard tags directly to moving X_g and W_g slice groups so card ownership survives split-flight (P1-03).
  const tags = wSlices.map((slice, g) =>
    label(`W${SUB[g]} · 卡${g}`, slice.group, v(1.38, 0, 0.35), "name small"),
  );
  const xSliceTags = xSlices.map((slice, g) =>
    label(`X${SUB[g]} · 卡${g}`, slice.group, v(0, 1.24, 0.35), "note"),
  );
  const minis = {
    x: Array.from({ length: TP_CARDS }, (_, g) =>
      grid("", mini(g), "input", { role: "input", cols: 2, rowNames: [], axis: false, hideNumbers: true }),
    ),
    p: Array.from({ length: TP_CARDS }, (_, g) =>
      grid("", mini(g), "partial", {
        role: "partial",
        cols: 4,
        rowNames: [],
        axis: false,
        hideNumbers: true,
      }),
    ),
    y: Array.from({ length: TP_CARDS }, (_, g) =>
      grid("", mini(g), "output", {
        role: "output",
        cols: 4,
        rowNames: [],
        axis: false,
        focusRow: -1,
        hideNumbers: true,
      }),
    ),
  };
  const miniTagPoints = xs.map((x) => v(x, miniY + 0.56, 0.4));
  const miniTags = miniTagPoints.map((point) => label("", kit.root, point, "name small"));
  // Phase 1: Card 0 expanded; W_0 remains resident on Card 0 while its expanded view computes P_0.
  const bigHome = [v(-4.85, -2.5, 0.5), v(-1.1, -2.5, 0.5), v(3.15, -2.5, 0.5)];
  const bigX = grid("卡0 输入 X₀ · 4×2", bigHome[0]!, "input", {
    role: "input",
    cols: 2,
    axis: "通道0、1",
  });
  const bigW = grid("卡0 权重 W₀ · 2×4", bigHome[1]!, "weight", {
    role: "weight",
    rows: 2,
    cols: 4,
    rowNames: ["通道0", "通道1"],
    axis: "4 个输出通道 →",
    focusRow: -1,
  });
  const bigP = grid("部分和 P₀ · 4×4", bigHome[2]!, "partial", {
    role: "partial",
    cols: 4,
    axis: "仅累加本卡 2 通道",
    onCellClick: selectCell,
  });
  const ops1 = [operator("×", v(-3.55, -2.5, 0.5)), operator("=", v(0.95, -2.5, 0.5))];
  const extract = dashed(initMono.structLine);
  const expandRoutes = [solid(initMono.roles.input.ink), solid(initMono.roles.weight.ink)];
  // Phase 2: four graphite partial sums (segmented inner frame) reduce into optical teal Y (closed frame).
  const sumXs = [-5.4, -3.1, -0.8, 1.5];
  const sumY = -2.5,
    totalHome = v(4.85, sumY, 0.5);
  const gathered = Array.from({ length: TP_CARDS }, (_, g) =>
    grid("", v(sumXs[g]!, sumY, 0.5), "partial", {
      role: "partial",
      cols: 4,
      rowNames: g === 0 ? SAMPLE_TOKENS : [],
      axis: false,
      onCellClick: selectCell,
    }),
  );
  const total = grid("Y = P₀ + P₁ + P₂ + P₃", totalHome, "output", {
    role: "output",
    cols: 4,
    axis: "点选格追踪四卡求和 →",
    focusRow: -1,
    onCellClick: selectCell,
  });
  const plus = [0, 1, 2].map((g) => operator("+", v((sumXs[g]! + sumXs[g + 1]!) / 2, sumY, 0.5)));
  const equals = operator("=", v(3.15, sumY, 0.5));
  const gatherRoutes = Array.from({ length: TP_CARDS }, () => solid(initMono.comm));
  const sumSlot = matrixSlot(totalHome, 1, 4);
  const broadcastRoutes = Array.from({ length: TP_CARDS }, () => solid(initMono.comm));
  const miniSlots = xs.map((x) => matrixSlot(v(x, miniY, 0.3), 0.4, 4));

  return {
    glow: (i, p) => i < TP_CARDS && tpMotion(p).phase >= 1,
    glowColor: (_i, p) => {
      const mono = kit.getMonograph();
      const ph = tpMotion(p).phase;
      if (ph === 3) return mono.roles.output.ink;
      if (ph === 2) return mono.comm;
      return mono.roles.weight.ink;
    },
    result: TP_SUM.map((r) => r.join(",")).join(";"),
    camera: { half: 6.9, targetY: -0.55, footerY: -6.05 },
    setTpFocus(cell: TpCellSelection) {
      selectedCell = { ...cell };
    },
    animate(p) {
      const m = tpMotion(p);
      const mono = kit.getMonograph();
      const { split: open, land } = m;
      const cellTrace = tpCellContribution(selectedCell.row, selectedCell.col);

      // Sync theme-aware line colors only when theme changes.
      if (lastTpThemeBasalt !== mono.isBasalt) {
        lastTpThemeBasalt = mono.isBasalt;
        for (const c of xCuts) c.material.color.set(mono.focus);
        for (const c of wCuts) c.material.color.set(mono.focus);
        extract.material.color.set(mono.structLine);
        expandRoutes[0]!.material.color.set(mono.roles.input.ink);
        expandRoutes[1]!.material.color.set(mono.roles.weight.ink);
        for (const r of gatherRoutes) r.material.color.set(mono.comm);
        for (const r of broadcastRoutes) r.material.color.set(mono.comm);
        (sumSlot.material as T.LineBasicMaterial).color.set(mono.emptySlot);
        for (const s of miniSlots) (s.material as T.LineBasicMaterial).color.set(mono.emptySlot);
      }

      // Show 3D amber resident weight shard plinths on Cards 0–3 once W_0..W_3 land:
      // full-contrast highlight in Phase 0 landing, subdued 0.55 weight tint in Phases 1–3 so bottom math stays focal.
      const payloadsVisible = m.phase > 0 || land > 0.4;
      const payloadSubdued = m.phase > 0;
      const payloadKey = `${payloadsVisible ? 1 : 0}:${payloadSubdued ? 1 : 0}:${mono.isBasalt ? 1 : 0}`;
      if (lastTpPayloadKey !== payloadKey) {
        lastTpPayloadKey = payloadKey;
        tpPayloadColor.set(mono.roles.weight.ink);
        if (payloadSubdued) {
          tpPaperColor.set(mono.paper);
          tpPayloadColor.lerp(tpPaperColor, 0.45);
        }
        kit.payloads.forEach((payload) => {
          payload.visible = payloadsVisible;
          if (!payloadsVisible) return;
          for (let j = 0; j < payload.count; j++) {
            payload.setColorAt(j, tpPayloadColor);
          }
          if (payload.instanceColor) payload.instanceColor.needsUpdate = true;
        });
      }

      header.textContent = [
        land === 0 ? "TP · 一次 down 投影按输入通道切给 4 张卡" : "TP · 权重片落卡常驻显存",
        "四卡并行算部分和 P₀–P₃ · 展开卡0",
        "All-Reduce · 同位置四卡部分和逐格相加",
        m.broadcast === 0
          ? "All-Reduce 相加完成 · 准备写回完整 Y"
          : m.broadcast < 1
            ? "All-Reduce 分发 · 完整 Y 写回每张卡"
            : "All-Reduce 完成 · 每卡均持完整 Y",
      ][m.phase]!;
      footer.textContent = [
        "逻辑全貌：X 同号列与 W 同号行归属同一张卡（颜色表计算角色，位置与编号表卡归属）",
        `卡0 展开运算，卡1–3 同步在上方产出各自部分和 · 选中「${cellTrace.token}」通道${cellTrace.col}`,
        m.sum > 0.15
          ? `追踪 ${cellTrace.equation}（点选任意格可切换）`
          : `待归约「${cellTrace.token}」通道${cellTrace.col}：四份部分和就位对齐后逐格相加`,
        `归约终值 ${cellTrace.equation} · 常驻权重 W₀–W₃ 始终未搬动`,
      ][m.phase]!;

      // Phase 0: whole X and W, split along input channels, then land on the 4 cards.
      const setup = m.phase === 0;
      xSlices.forEach((t, g) => {
        show(t, setup);
        if (!setup) return;
        const from = v(xCenter(g, open), X0.y, 0.5);
        t.group.position.copy(from).lerp(mini(g), land);
        t.group.position.z += Math.sin(land * Math.PI) * 2.1;
        t.group.scale.setScalar(lerp(1, 0.4, land));
        paintGrid(t, tpInputSlice(g), "input", 1, m.reveal, -1);
        t.outlines.forEach((o) => {
          o.visible = open > 0.5 || g === 0;
        });
      });
      // Resident weights stay anchored on the 4 cards after Phase 0 landing!
      wSlices.forEach((t, g) => {
        show(t, true);
        const from = v(W0.x, wCenter(g, open), 0.5);
        t.group.position.copy(from).lerp(wLanded(g), land);
        t.group.position.z += Math.sin(land * Math.PI) * 2.1;
        t.group.scale.setScalar(lerp(1, 0.3, land));
        paintGrid(t, tpWeightSlice(g), "weight", 1, m.reveal, -1);
        t.outlines.forEach((o) => {
          o.visible = open > 0.5;
        });
      });
      [xTitle, wTitle, xAxis].forEach((el) => {
        setOn(el, setup && land === 0);
      });
      xCuts.forEach((c, i) => {
        c.visible = setup && open > 0 && land === 0;
        if (!c.visible) return;
        const x = (xCenter(i, open) + xCenter(i + 1, open)) / 2;
        kit.connect(c, [v(x, X0.y + 1.15, 0.8), v(x, X0.y - 1.15, 0.8)]);
      });
      wCuts.forEach((c, i) => {
        c.visible = setup && open > 0 && land === 0;
        if (!c.visible) return;
        const y = (wCenter(i, open) + wCenter(i + 1, open)) / 2;
        kit.connect(c, [v(W0.x - 1.45, y, 0.8), v(W0.x + 1.1, y, 0.8)]);
      });
      tags.forEach((el) => {
        setOn(el, setup && open > 0.45 && land < 0.92);
      });
      xSliceTags.forEach((el) => {
        setOn(el, setup && open > 0.45 && land < 0.92);
      });

      // Card-side minis: X_g after landing, P_g while computing, then the shared Y.
      minis.x.forEach((t, g) => {
        show(t, (setup && land === 1) || (m.phase === 1 && m.partial === 0));
        move(t, mini(g), 0.4);
        paintGrid(t, tpInputSlice(g), "input", 1, 1, -1);
      });
      minis.p.forEach((t, g) => {
        show(t, (m.phase === 1 && m.partial > 0) || (m.phase === 2 && m.gather === 0));
        move(t, mini(g), 0.4);
        paintGrid(t, TP_PARTIALS[g]!, "partial", m.partial, 1, -1);
      });
      miniTags.forEach((el, g) => {
        el.textContent =
          (setup && land === 1) || (m.phase === 1 && m.partial === 0)
            ? `X${SUB[g]}`
            : (m.phase === 1 && m.partial > 0) || (m.phase === 2 && m.gather === 0)
              ? `P${SUB[g]}`
              : m.phase === 3 && m.broadcast === 1
                ? "Y"
                : "";
      });
      miniSlots.forEach((s) => {
        s.visible = m.phase === 3 && m.broadcast < 0.95;
      });

      // Phase 1: Card 0's slices expand into the work area while original W_0 stays on Card 0.
      const p1 = m.phase === 1;
      [bigX, bigW, bigP].forEach((t) => {
        show(t, p1);
      });
      ops1.forEach((o) => {
        setOn(o, p1 && m.expand === 1);
      });
      extract.visible = p1;
      if (p1) {
        // The miniatures retain their IDs throughout the move. Place the full captions
        // with the multiplication signs once the expanded copies reach the work area.
        bigX.title.style.visibility = m.expand === 1 ? "" : "hidden";
        bigW.title.style.visibility = bigX.title.style.visibility;
        kit.connect(extract, [
          ports[0]!,
          v(-6.35, ports[0]!.y, 0.9),
          v(-6.35, -0.75, 0.9),
          v(-4.1, -0.75, 0.5),
        ]);
        travel(bigX, expandRoutes[0]!, sRoute(mini(0), bigHome[0]!, 0.5), m.expand, 0.4, 1);
        travel(bigW, expandRoutes[1]!, sRoute(wLanded(0), bigHome[1]!, 0.5), m.expand, 0.3, 1);
        paintGrid(bigX, tpInputSlice(0), "input", 1, 1, selectedCell.row);
        paintGrid(bigW, tpWeightSlice(0), "weight", 1, 1, -1);
        paintGrid(bigP, TP_PARTIALS[0]!, "partial", m.partial, 1, -1, m.partial > 0.85 ? selectedCell : null);
      } else {
        expandRoutes[0]!.visible = false;
        expandRoutes[1]!.visible = false;
      }

      // Phase 2 & 3: four partial sums line up and reduce cell-by-cell with interactive vermilion focus ring!
      const p2 = m.phase === 2;
      const highlightFocus = (p2 && m.gather === 1) || m.phase === 3 ? selectedCell : null;
      gathered.forEach((t, g) => {
        show(t, m.phase >= 2);
        if (m.phase < 2) {
          gatherRoutes[g]!.visible = false;
          return;
        }
        travel(t, gatherRoutes[g]!, sRoute(mini(g), v(sumXs[g]!, sumY, 0.5), 0.5), m.gather, 0.4, 1);
        t.title.textContent = m.gather === 1 ? `P${SUB[g]} · 卡${g}` : "";
        paintGrid(t, TP_PARTIALS[g]!, "partial", 1, 1, -1, highlightFocus);
      });
      show(total, (p2 && m.gather === 1) || m.phase === 3);
      if (total.group.visible) {
        paintGrid(total, TP_SUM, "output", m.sum, 1, -1, m.sum > 0.1 ? highlightFocus : null);
      }
      sumSlot.visible = p2 && m.gather > 0.6 && m.sum === 0;
      plus.forEach((o) => {
        setOn(o, (p2 && m.gather === 1) || m.phase === 3);
      });
      setOn(equals, (p2 && m.gather === 1) || m.phase === 3);

      // Phase 3: reduced Y broadcasts back to all 4 cards along amethyst communication paths.
      minis.y.forEach((t, g) => {
        show(t, m.phase === 3 && m.broadcast > 0);
        if (!t.group.visible) {
          broadcastRoutes[g]!.visible = false;
          return;
        }
        travel(t, broadcastRoutes[g]!, sRoute(totalHome, mini(g), 0.5), m.broadcast, 1, 0.4);
        paintGrid(t, TP_SUM, "output", 1, 1, -1);
      });
    },
  };
}

function dataParallel(kit: StrategyKit): StrategyContent {
  const { ports, grid, paintGrid, matrixSlot, header, footer } = kit;
  const label = flagged(kit);
  const { show, solid, dashed, travel } = shared(kit);
  const initMono = kit.getMonograph();
  let experiment: DpExperiment = kit.initialDpExperiment ?? DP_PRESETS.A;

  const centers = kit.boardCenters.map((x) => kit.hardwareGroup.localToWorld(v(x, 0, 0)).x);
  const miniY = Math.min(...ports.map((p) => p.y)) - 1.5;
  const groupMini = (g: number) => v(centers[g]!, miniY, 0.3);

  const assignOf = (reqIdx: 0 | 1) => experiment.assignments.find((x) => x.requestIndex === reqIdx)!;
  const arrivalIndexOf = (reqIdx: 0 | 1) =>
    experiment.assignments.findIndex((x) => x.requestIndex === reqIdx);
  const isSameGroup = () => experiment.assignments[0].groupId === experiment.assignments[1].groupId;
  const slotPosFor = (reqIdx: 0 | 1) => {
    const g = assignOf(reqIdx).groupId;
    const base = groupMini(g);
    if (!isSameGroup()) return base;
    return base.clone().add(v(reqIdx === 0 ? -0.95 : 0.95, 0, 0));
  };
  const workHomeFor = (reqIdx: 0 | 1) => {
    // Keep one row below the two matrices for the replies and their delivery paths.
    const column = isSameGroup() ? reqIdx : assignOf(reqIdx).groupId;
    return v(column === 0 ? -3.65 : 3.65, -2.05, 0.5);
  };

  const cubeColor = new T.Color();
  let lastCubeBasalt: boolean | null = null;
  const recolorCubes = (mono: MonographPalette) => {
    if (lastCubeBasalt === mono.isBasalt) return;
    lastCubeBasalt = mono.isBasalt;
    kit.payloads.forEach((payload, card) => {
      for (let i = 0; i < payload.count; i++) {
        cubeColor.set(
          i < 12
            ? mono.roles.weight.ink
            : i < 16
              ? mono.roles.partial.ink
              : card < 8
                ? mono.roles.kv.ink
                : mono.comm,
        );
        payload.setColorAt(i, cubeColor);
      }
      if (payload.instanceColor) payload.instanceColor.needsUpdate = true;
    });
  };
  recolorCubes(initMono);

  kit.boardCenters.forEach((x, b) => {
    label(`DP${b} · 服务器${b} · 卡${b * 8}–${b * 8 + 7}`, kit.hardwareGroup, v(x, 0.5, -2.65), "name");
  });
  const residency = kit.boardCenters.map((x, b) =>
    label(
      b
        ? "TP8 可切稠密 + 727.5 MiB 逐卡复制 + 144 专家 (E144–E287)"
        : "TP8 可切稠密 + 727.5 MiB 逐卡复制 + 144 专家 (E0–E143)",
      kit.hardwareGroup,
      v(x, -0.35, 2.75),
      "note",
    ),
  );
  const frontEnd = label(
    "API 前端（历史单前端 4W+R）· 分词、打分、选组",
    kit.root,
    v(0, miniY - 0.55, 0.4),
    "name",
  );
  const scoreLabels = [0, 1].map((g) =>
    label("", kit.root, v(g ? 2.85 : -2.85, miniY - 1.28, 0.4), "equation"),
  );
  const userPoints = [v(-5.9, -5.85, 0.4), v(5.9, -5.85, 0.4)];
  const users = DP_REQUESTS.map((r, idx) => label(`用户${r.user}`, kit.root, userPoints[idx]!, "name"));
  const requestHome = v(0, -4.05, 0.5);
  const requests = DP_REQUESTS.map((r) =>
    grid(`请求 ${r.name}`, requestHome, "input", { role: "input", rowNames: r.tokens, focusRow: -1 }),
  );
  const results = DP_REQUESTS.map((r, idx) =>
    grid("", workHomeFor(idx as 0 | 1), "output", { role: "output", rowNames: r.tokens, focusRow: -1 }),
  );
  const routes = [0, 1].map(() => solid(initMono.roles.input.ink));
  const expandRoutes = [0, 1].map(() => solid(initMono.roles.input.ink));
  const slots = [0, 1].map((idx) => matrixSlot(slotPosFor(idx as 0 | 1), 0.4));
  const extracts = [0, 1].map(() => dashed(initMono.structLine));
  const replies = DP_REQUESTS.map(() =>
    grid("", v(0, 0, 0.6), "output", {
      role: "output",
      rows: 1,
      cols: 1,
      rowNames: [],
      axis: false,
      focusRow: 0,
    }),
  );
  const replyRoutes = [0, 1].map(() => solid(initMono.roles.output.ink));
  const moeLink = dashed(initMono.comm);
  const moeNote = label(
    "MoE 层：请求与 KV 留原组 · 跨机对齐 {0,8}..{7,15}（max=4 ≤ 128 走 MC2，>128 切 AllGather）",
    kit.root,
    v(0, miniY - 0.45, 0.4),
    "note",
  );
  const replyFrom = (reqIdx: 0 | 1) => {
    const wh = workHomeFor(reqIdx);
    return v(wh.x, wh.y - 2.46, 0.6);
  };
  // Phase 0: one dense copy and one expert set below the boards → copy → cut → land.
  const { fly, sync: syncPayloadBounds } = payloadFlight(kit);
  const pitch = 0.18,
    denseY = -1.95,
    expertY = -4.35;
  const denseSlice = 4 * pitch,
    expertGroup = 3 * pitch;
  const denseX = (g: number, slice: number, copy: number, cut: number) =>
    lerp(0, centers[g]!, copy) + (slice - 3.5) * (denseSlice + 0.12 * cut);
  const expertX = (card: number, cut: number) => {
    const g = card < 8 ? 0 : 1,
      k = card % 8;
    return (
      (g ? 1 : -1) * lerp(4 * expertGroup, Math.abs(centers[g]!), cut) + (k - 3.5) * (expertGroup + 0.1 * cut)
    );
  };
  const source = (card: number, i: number, m: ReturnType<typeof dpMotion>) => {
    const g = card < 8 ? 0 : 1;
    if (i < 16)
      return v(
        denseX(g, card % 8, m.copy, m.cut) + ((i % 4) - 1.5) * pitch,
        denseY + (1.5 - Math.floor(i / 4)) * pitch,
        0.4 - (g ? 0.3 * (1 - m.copy) : 0),
      );
    const j = i - 16;
    return v(expertX(card, m.cut) + ((j % 3) - 1) * pitch, expertY + (2.5 - Math.floor(j / 3)) * pitch, 0.4);
  };
  const denseTitlePoints = [0, 1].map(() => v(0, denseY + 0.62, 0.4));
  const denseTitles = denseTitlePoints.map((point) => label("", kit.root, point, "name"));
  const expertTitlePoints = [0, 1, 2].map(() => v(0, expertY + 0.82, 0.4));
  const expertTitles = expertTitlePoints.map((point) => label("", kit.root, point, "name"));
  const denseCuts = Array.from({ length: 14 }, () => dashed(initMono.focus));
  const expertCut = dashed(initMono.comm);

  return {
    setDpExperiment(next: DpExperiment) {
      experiment = next;
    },
    glow: (i, p) => {
      const m = dpMotion(p, experiment);
      const server = i < 8 ? 0 : 1;
      const first = experiment.assignments[0];
      const second = experiment.assignments[1];
      if (m.phase === 3) return first.groupId === server || second.groupId === server;
      const hasFirst = m.phase >= 1 && m.phase < 3 && m.route[0]! === 1 && first.groupId === server;
      const hasSecond = m.phase >= 2 && m.phase < 3 && m.route[1]! === 1 && second.groupId === server;
      return hasFirst || hasSecond;
    },
    glowColor: (i, p) => {
      const mono = kit.getMonograph();
      const m = dpMotion(p, experiment);
      if (m.phase === 4) return mono.roles.output.ink;
      return i < 8 ? mono.roles.kv.ink : mono.comm;
    },
    get result() {
      return DP_REQUESTS.map((r) => `${r.name}:${r.reply}`).join(",");
    },
    get assignments() {
      return DP_REQUESTS.map((r, idx) => `${r.name}@DP${assignOf(idx as 0 | 1).groupId}`).join(",");
    },
    camera: { half: 7.4, targetY: -0.6, footerY: -6.7 },
    animate(p) {
      const m = dpMotion(p, experiment);
      const mono = kit.getMonograph();
      const first = experiment.assignments[0];
      const second = experiment.assignments[1];
      const a = assignOf(0);
      const b = assignOf(1);
      const sameGroup = a.groupId === b.groupId;

      recolorCubes(mono);
      for (const l of routes) l.material.color.set(mono.roles.input.ink);
      for (const l of expandRoutes) l.material.color.set(mono.roles.input.ink);
      for (const l of extracts) l.material.color.set(mono.structLine);
      for (const l of replyRoutes) l.material.color.set(mono.roles.output.ink);
      for (const l of denseCuts) l.material.color.set(mono.focus);
      expertCut.material.color.set(mono.comm);
      moeLink.material.color.set(mono.comm);
      for (const s of slots) (s.material as T.LineBasicMaterial).color.set(mono.emptySlot);

      header.textContent = [
        m.copy === 0
          ? "DP · 历史双机算例·单前端 · 先看权重全貌"
          : m.land === 0
            ? "部署模型 · 可切稠密 TP8 + 复制项 727.5 MiB/卡，专家分 16 份"
            : m.land < 0.96
              ? "权重正分落两台机器 16 张卡…"
              : "权重落卡 · 两台机器各是一个执行组",
        `请求 ${first.requestId} 到达 · 前端选定 DP${first.groupId}`,
        `请求 ${second.requestId} 到达 · 前端选定 DP${second.groupId}`,
        sameGroup
          ? `A、B 均在 DP${a.groupId} 计算 · MoE 层跨机访对侧专家`
          : "两组算各自请求 · MoE 层 token 临时跨机访专家",
        "回复送回各自的用户",
      ][m.phase]!;
      footer.textContent =
        m.phase === 0
          ? m.land < 0.96
            ? "琥珀/石墨格：TP8 可切稠密与 727.5 MiB 复制项 · 钴蓝/紫晶格：288 位专家（每机 144、每卡 18）"
            : "每卡：TP8 可切稠密 1/8 + 727.5 MiB 逐卡复制 + 18 位专家（每机 144）"
          : m.phase < 3
            ? `${experiment.label} · 历史单前端 4W+R：A → DP${a.groupId}，B → DP${b.groupId}`
            : `A 留 DP${a.groupId}、B 留 DP${b.groupId}；到 MoE 层时 token 仍跨机访问对侧 144 位专家`;
      residency.forEach((el) => {
        setOn(el, m.phase === 0 && m.land >= 0.96);
      });
      kit.payloads.forEach((payload, card) => {
        let allLanded = true;
        for (let i = 0; i < payload.count; i++) {
          const stagger = (card % 8) * 0.025 + (i < 16 ? 0 : 0.06);
          const t = m.phase > 0 ? 1 : clamp01((m.land - stagger) / 0.72);
          if (t < 1) allLanded = false;
          fly(card, i, source(card, i, m), t, m.reveal);
        }
        syncPayloadBounds(card, allLanded);
      });
      const laying = m.phase === 0 && m.land === 0;
      denseTitles.forEach((el, g) => {
        setOn(el, laying && (g === 0 || m.copy > 0.5));
        denseTitlePoints[g]!.set(lerp(0, centers[g]!, m.copy), denseY + 0.62, 0.4);
        el.textContent =
          m.copy < 0.5
            ? "非专家权重（可切稠密 + 逐卡复制项）"
            : m.cut === 0
              ? `DP${g} 的非专家权重`
              : `DP${g} · 可切项 TP8 切 1/8 + 727.5 MiB 逐卡复制`;
      });
      expertTitles.forEach((el, k) => {
        const halves = m.cut > 0;
        setOn(el, laying && m.reveal > 0.5 && (k === 2 ? !halves : halves));
        expertTitlePoints[k]!.set(
          k === 2 ? 0 : expertX(k ? 12 : 4, m.cut) - (expertGroup + 0.1 * m.cut) / 2,
          expertY + 0.82,
          0.4,
        );
        el.textContent = [
          "E0–E143 → 服务器0 · 144 位（每卡 18 位）",
          "E144–E287 → 服务器1 · 144 位（每卡 18 位）",
          "路由专家 E0–E287 · 全集群一套（每机 144、每卡 18）",
        ][k]!;
      });
      denseCuts.forEach((c, k) => {
        const g = k < 7 ? 0 : 1,
          s = k % 7;
        c.visible = laying && m.cut > 0;
        const x = (denseX(g, s, m.copy, m.cut) + denseX(g, s + 1, m.copy, m.cut)) / 2;
        kit.connect(c, [v(x, denseY + 0.45, 0.8), v(x, denseY - 0.45, 0.8)]);
      });
      expertCut.visible = laying && m.cut > 0;
      const mid = (expertX(7, m.cut) + expertX(8, m.cut)) / 2;
      kit.connect(expertCut, [v(mid, expertY + 0.65, 0.8), v(mid, expertY - 0.65, 0.8)]);
      const choosing = m.phase === 1 || m.phase === 2;
      setOn(frontEnd, choosing);
      scoreLabels.forEach((el, g) => {
        setOn(el, choosing);
        const reqIdx = (m.phase - 1) as 0 | 1;
        const activeAssign = experiment.assignments[reqIdx];
        const decided = choosing && m.score[reqIdx]! === 1;
        const booked = reqIdx === 0 ? m.aBooked : m.bBooked;
        const snap = m.snapshots[g]!;
        const sc = m.scores[g]!;
        const isChosen = Boolean(decided && activeAssign && activeAssign.groupId === g);
        const suffix = isChosen ? (booked ? " ← 已预记 +4" : " ← 选中（待预记）") : "";
        el.textContent = `DP${g}：等待${snap.waiting}×4 + 运行${snap.running} = ${sc}${suffix}`;
        el.style.fontWeight = isChosen ? "700" : "500";
      });
      users.forEach((el) => {
        setOn(el, m.phase !== 0);
      });
      // Request flight strictly derived from arrivalOrder & experiment.assignments (P2-03)!
      requests.forEach((t, idx) => {
        const reqIdx = idx as 0 | 1;
        const arrivalSlot = arrivalIndexOf(reqIdx);
        const own = arrivalSlot + 1;
        const dest = slotPosFor(reqIdx);
        slots[reqIdx]!.position.copy(dest);
        show(t, m.phase >= own && m.phase < 3);
        const flightProgress = m.route[arrivalSlot]!;
        const flightCurve = sRoute(requestHome, dest, 0.45);
        t.group.position.copy(flightCurve.getPoint(flightProgress));
        t.group.position.z = 0.5;
        t.group.scale.setScalar(lerp(1, 0.4, flightProgress));
        routes[reqIdx]!.visible = t.group.visible && flightProgress > 0 && flightProgress < 1;
        if (routes[reqIdx]!.visible) {
          const wireCurve = sRoute(
            requestHome.clone().add(v(0, 1.16, 0)),
            dest.clone().add(v(0, -0.44, 0)),
            0.45,
          );
          kit.connect(routes[reqIdx]!, wireCurve.getPoints(32));
        }
        t.title.textContent =
          flightProgress > 0.1
            ? ""
            : `请求 ${DP_REQUESTS[reqIdx]!.name} · 用户${DP_REQUESTS[reqIdx]!.user}：4 行 × 8 通道`;
        paintGrid(t, DP_INPUT[reqIdx]!, "input", 1, m.arrive[arrivalSlot]!, -1);
        slots[reqIdx]!.visible = m.phase === own && m.score[arrivalSlot]! === 1 && flightProgress < 1;
      });
      const work = m.phase >= 3;
      results.forEach((t, idx) => {
        const reqIdx = idx as 0 | 1;
        const targetG = assignOf(reqIdx).groupId;
        const slotP = slotPosFor(reqIdx);
        const wh = workHomeFor(reqIdx);
        show(t, work);
        travel(t, expandRoutes[reqIdx]!, sRoute(slotP, wh, 0.45), work ? m.expand : 0, 0.4, 1);
        t.title.textContent =
          m.expand === 1 ? `DP${targetG} 用本机 8 卡算请求 ${DP_REQUESTS[reqIdx]!.name}` : "";
        if (m.compute === 0) paintGrid(t, DP_INPUT[reqIdx]!, "input", 1, 1, -1);
        else paintGrid(t, DP_OUTPUT[reqIdx]!, "output", m.compute, 1, 3);
        extracts[reqIdx]!.visible = work && m.expand === 1;
        kit.connect(extracts[reqIdx]!, [slotP.clone().add(v(0, 0.1, 0.4)), v(wh.x, wh.y + 1.55, 0.6)]);
      });
      setOn(moeNote, m.phase === 3);
      moeLink.visible = m.phase === 3;
      kit.connect(moeLink, [
        v(centers[0]! + 1.6, miniY + 0.15, 0.6),
        v(centers[1]! - 1.6, miniY + 0.15, 0.6),
      ]);
      replies.forEach((t, idx) => {
        const reqIdx = idx as 0 | 1;
        show(t, m.phase === 4 && m.reply > 0);
        const to = userPoints[reqIdx]!.clone().add(v(reqIdx ? -1.3 : 1.3, 0, 0.2));
        travel(t, replyRoutes[reqIdx]!, sRoute(replyFrom(reqIdx), to, 0.5), m.deliver, 1, 1);
        t.title.textContent = `回复 ${DP_REQUESTS[reqIdx]!.name.toLowerCase()}：“${DP_REQUESTS[reqIdx]!.reply}”`;
        paintGrid(t, [[""]], "output", m.reply, 1, 0);
      });
    },
  };
}

function expertParallel(kit: StrategyKit): StrategyContent {
  const { ports, grid, paintGrid, header, footer } = kit;
  const initMono = kit.getMonograph();
  const dataRole = "input";
  // Scalar routing scores / combination weights w_i omit resident parameter W's top anchor bar (P2-06).
  const weightRole = "scalar";
  const resultRole = "output";
  const sharedRole = "partial";
  const padRole = "pad";
  const lineData = initMono.roles.input.ink;
  const lineWeight = initMono.roles.weight.ink;
  const lineResult = initMono.roles.output.ink;
  const crossArcColor = initMono.comm;
  const intraArcColor = initMono.roles.kv.ink;
  const linePad = initMono.roles.pad.ink;
  const slateTones = ["#687382", "#7E8997", "#5A6574", "#8D97A5"];
  const winnerIndexByExpert = new Map(EP_EXPERTS.map((e, idx) => [e.expert, idx]));
  const dieColor = new T.Color();
  const label = flagged(kit);
  const { show, move, solid, dashed, operator, travel } = shared(kit);
  kit.boardCenters.forEach((x, b) => {
    const centerX = kit.hardwareGroup.localToWorld(v(x, 0)).x;
    label(`服务器${b} · 卡${b * 8}–${b * 8 + 7}`, kit.root, epHeaderPoint(centerX, "server"), "name");
  });
  const above = (card: number, dx = 0) => ports[card]!.clone().add(v(dx, 0.42, 0.2));
  const slotX = (expert: number) => (expert % 18 === 1 ? 0.3 : -0.3);
  const H0 = v(-4.55, -2.75, 0.5);
  const hidden = grid("DP0 每卡同持 hidden · [4,4]", H0, dataRole, {
    role: dataRole,
    cols: 4,
    axis: "4 个通道（实际 4096）→",
    focusRow: 0,
  });
  const L0 = v(1.45, -2.75, 0.5);
  const routerProjOp = operator("→ router →", v(-1.6, -2.75, 0.5));
  // Signed decimal scores need more space than the single-digit input cells.
  const logitWidth = 2.4;
  const logitsGrid = grid("每卡先算 router logits · [4,288] FP32", L0, weightRole, {
    role: weightRole,
    rows: 4,
    cols: 3,
    wide: logitWidth,
    rowNames: [],
    axis: "288 位专家打分（示意前 3 项）→",
    focusRow: 0,
  });
  const rowCuts = [0, 1, 2].map(() => dashed(lineWeight));
  const logitsCuts = [0, 1, 2].map(() => dashed(lineWeight));
  const rowsOut = SAMPLE_TOKENS.map((name) =>
    grid("", H0, dataRole, { role: dataRole, rows: 1, cols: 4, rowNames: [name], axis: false, focusRow: 0 }),
  );
  const rowRoutes = SAMPLE_TOKENS.map(() => solid(lineData));
  const logitsOut = SAMPLE_TOKENS.map(() =>
    grid("", L0, weightRole, {
      role: weightRole,
      rows: 1,
      cols: 3,
      wide: logitWidth,
      rowNames: [],
      axis: false,
      focusRow: 0,
    }),
  );
  const logitRoutes = SAMPLE_TOKENS.map(() => solid(lineWeight));
  const padTags = [4, 5, 6, 7].map((i) => label("补位 (pad)", kit.root, v(ports[i]!.x, 1.62, 0.35), "note"));
  // The focused source row, then the router's score / weight per selected expert.
  const focusHome = v(-5.45, 0.02, 0.5);
  const focus = grid("卡0 · 今天 ([1,4] & [1,288])", focusHome, dataRole, {
    role: dataRole,
    rows: 1,
    cols: 4,
    rowNames: [],
    axis: false,
    focusRow: 0,
    wide: 1.3,
  });
  const routerHome = v(-2.55, -3.1, 0.5);
  const router = grid("本卡 [1,288] 切片 · 准备 top-8", routerHome, weightRole, {
    role: weightRole,
    rows: 8,
    cols: 2,
    wide: 1.85,
    rowNames: EP_EXPERTS.map((e) => `E${e.expert} · 卡${e.rank}`),
    axis: "原 sigmoid 分 · 原分÷5×2.5（偏置选 ID）",
    focusRow: -1,
  });
  const biasContrastNote = label(
    "偏置只改排序：如 E2(0.69−0.35=0.34) 落选，E252(0.40+0.18=0.58) 入选，权重仍按 0.40 算",
    kit.root,
    v(3.9, -4.55, 0.5),
    "note",
  );
  biasContrastNote.style.maxWidth = "min(40%, 30em)";
  const marks = EP_EXPERTS.map((e, i) => {
    const firstOnCard = EP_EXPERTS.findIndex((other) => other.rank === e.rank) === i;
    const isLower = e.rank % 8 >= 4;
    const isRemote = e.rank >= 8;
    const point = above(e.rank, slotX(e.expert)).add(v(0, -0.62, 0));
    const mark = kit.socket(kit.root, point, 1, 0.32);
    const tagPoint = isLower ? v(ports[e.rank]!.x, 1.56, 0.35) : epHeaderPoint(ports[e.rank]!.x, "expert");
    const tag = label(
      EP_EXPERTS.filter((other) => other.rank === e.rank)
        .map((other) => `E${other.expert}`)
        .join(" · "),
      kit.root,
      tagPoint,
      isRemote ? "expert-pill remote" : "expert-pill",
    );
    const stem = firstOnCard ? dashed(isRemote ? crossArcColor : intraArcColor) : null;
    if (stem) {
      stem.visible = false;
      const cardEdge = isLower
        ? v(ports[e.rank]!.x, 2.34, 0.25)
        : ports[e.rank]!.clone().add(v(0, 0.04, 0.2));
      const pillEdge = tagPoint.clone().add(v(0, isLower ? 0.26 : -0.24));
      kit.connect(stem, [pillEdge, cardEdge]);
    }
    return { mark, tag, stem, firstOnCard, rank: e.rank };
  });
  // Physical card-to-card HCCS (low solid arc, inner port) vs cross-server RDMA (high dashed arc, outer port) (P2-05).
  const remoteRanks = [...new Set(EP_EXPERTS.map((e) => e.rank).filter((r) => r !== EP_SOURCE))];
  const hwArcs = new Map(
    remoteRanks.map((rank) => {
      const isCross = rank >= 8;
      const portDx = isCross ? 0.22 : -0.18;
      const from = ports[EP_SOURCE]!.clone().add(v(portDx, -0.46, 0.35));
      const to = ports[rank]!.clone().add(v(portDx, -0.46, 0.35));
      const mid = from.clone().lerp(to, 0.5);
      const avgY = (from.y + to.y) * 0.5;
      mid.y = isCross
        ? avgY + (rank === 8 ? 1.65 : rank === 11 ? 1.98 : 1.42)
        : rank === 5
          ? avgY - 0.52
          : avgY + 0.92;
      mid.z = isCross ? 1.68 : 0.85;
      const curve = new T.QuadraticBezierCurve3(from, mid, to);
      const wire = kit.line(isCross ? crossArcColor : intraArcColor, isCross, isCross ? 2.5 : 2.1);
      if (isCross) {
        wire.material.dashSize = 0.22;
        wire.material.gapSize = 0.14;
      }
      wire.visible = false;
      kit.connect(wire, curve.getPoints(28));
      return [rank, { rank, isCross, curve, wire }] as const;
    }),
  );
  const bridgeBadge = label("", kit.root, v(0, 1.62, 0.4), "bridge-pill");
  setOn(bridgeBadge, false);
  const bankHome = v(3.6, -3.1, 0.5);
  const bankRow = (i: number) => v(bankHome.x, bankHome.y + (3.5 - i) * 0.5, bankHome.z);
  const bank = grid("专家接收区 · 同一行的 8 份副本", bankHome, dataRole, {
    role: dataRole,
    rows: 8,
    cols: 4,
    wide: 1.3,
    rowNames: [],
    axis: false,
    focusRow: -1,
  });
  const bankTags = EP_EXPERTS.map((e, i) =>
    label(`E${e.expert} · 卡${e.rank}`, kit.root, bankRow(i).add(v(2.05, 0, 0)), "note"),
  );
  const bankOwner = dashed(lineResult);
  const copies = EP_EXPERTS.map(() =>
    grid("", focusHome, dataRole, {
      role: dataRole,
      rows: 1,
      cols: 4,
      wide: 1.3,
      rowNames: [],
      axis: false,
      focusRow: 0,
    }),
  );
  const copyRoutes = EP_EXPERTS.map(() => solid(lineData));
  const dispatchPaths = EP_EXPERTS.map((_, i) => epTransferPath(focusHome, bankRow(i), 1.15));
  // Phase 3 expands one remote expert, as PP and TP expand the working card.
  const FOCUS = 2;
  const focusExpert = EP_EXPERTS[FOCUS]!;
  const expertInHome = v(-3.6, -1.6, 0.5),
    expertOutHome = v(-3.6, -4.4, 0.5);
  const expertIn = grid(`到达卡${focusExpert.rank} 的“今天”`, expertInHome, dataRole, {
    role: dataRole,
    rows: 1,
    cols: 4,
    rowNames: [],
    axis: false,
    focusRow: 0,
    wide: 1.3,
  });
  const expertOut = grid(`E${focusExpert.expert} 的输出`, expertOutHome, resultRole, {
    role: resultRole,
    rows: 1,
    cols: 4,
    rowNames: [],
    axis: false,
    focusRow: 0,
    wide: 1.3,
  });
  const expertOp = operator(`↓ E${focusExpert.expert} ↓`, v(-3.6, -2.65, 0.5));
  const expertNote = label("gate / up → 门控相乘 → down", kit.root, v(-3.6, -3.3, 0.4), "note");
  const expertRoutes = [solid(lineData), solid(lineResult)];
  const expertPaths = [
    epTransferPath(bankRow(FOCUS), expertInHome, 0.3),
    epTransferPath(expertOutHome, bankRow(FOCUS), 0.3),
  ];
  const outputsHome = v(-0.6, -3.1, 0.5);
  const weights = grid("组合权重 wᵢ", v(-3.6, -3.1, 0.5), weightRole, {
    role: weightRole,
    rows: 8,
    cols: 1,
    wide: 1.85,
    rowNames: EP_EXPERTS.map((e) => `E${e.expert}`),
    axis: false,
    focusRow: -1,
  });
  const outputs = grid("专家输出 yᵢ", outputsHome, resultRole, {
    role: resultRole,
    rows: 8,
    cols: 4,
    rowNames: [],
    wide: 1.3,
    axis: "4 个通道 →",
    focusRow: -1,
  });
  const backRows = EP_EXPERTS.map(() =>
    grid("", above(0), resultRole, {
      role: resultRole,
      rows: 1,
      cols: 4,
      wide: 1.3,
      rowNames: [],
      axis: false,
      focusRow: 0,
    }),
  );
  const backRoutes = EP_EXPERTS.map(() => solid(lineResult));
  const backPaths = EP_EXPERTS.map((_, i) =>
    epTransferPath(bankRow(i), v(outputsHome.x, bankRow(i).y, 0.5), 0.3),
  );
  const routedHome = v(4.6, -3.1, 0.5);
  const routed = grid("路由部分 = Σ wᵢ × yᵢ", routedHome, resultRole, {
    role: resultRole,
    rows: 1,
    cols: 4,
    wide: 2.2,
    rowNames: [],
    axis: false,
    focusRow: 0,
  });
  const weighOp = operator("Σ →", v(2.1, -3.1, 0.5));
  const times = EP_EXPERTS.map((_, i) => label("×", kit.root, v(-2.3, -3.1 + (3.5 - i) * 0.5, 0.5), "note"));
  const weightedNote = label("", kit.root, v(3.5, -4.25, 0.5), "equation");
  const extract = dashed(lineResult);
  const combineExtract = dashed(lineResult);
  const routedRoute = solid(lineResult);
  // Finalize: TP8 All-Gather 8 slots ([8,4] -> crop 4 pad -> [4,4]), shared TP8 All-Reduce, add, retain on Cards 0–7.
  const finalY = -2.25;
  const padY = -4.45;
  const gatheredX = -5.4;
  const sharedX = 0.1;
  const outputX = 5.4;
  const gathered = grid("TP8 All-Gather · 8 槽 [8,4]", v(gatheredX, finalY, 0.5), resultRole, {
    role: resultRole,
    cols: 4,
    wide: 2.2,
    axis: false,
    focusRow: 0,
  });
  const gatheredPad = grid("", v(gatheredX, padY, 0.5), padRole, {
    role: padRole,
    cols: 4,
    wide: 2.2,
    rowNames: ["补4", "补5", "补6", "补7"],
    axis: false,
    focusRow: -1,
  });
  const padTailNote = label("尾部 4 行补位（卡4–7）· 裁剪丢弃", gatheredPad.group, v(0, -1.36, 0), "note");
  const cropLine = dashed(lineWeight);
  const sharedOut = grid("共享专家 [4,4] · TP8 All-Reduce", v(sharedX, finalY, 0.5), sharedRole, {
    role: sharedRole,
    cols: 4,
    wide: 2.2,
    rowNames: [],
    axis: false,
    focusRow: -1,
  });
  const sharedReduceBus = solid(lineResult);
  const sharedReduceDrop = solid(lineResult);
  const sharedPartials = grid("", v((ports[0]!.x + ports[3]!.x) / 2, -0.18, 0.45), sharedRole, {
    role: sharedRole,
    rows: 1,
    cols: 4,
    wide: 2.2,
    rowNames: [],
    axis: false,
    focusRow: -1,
  });
  const sharedPartialRoute = solid(lineResult);
  const sharedPartialPath = epTransferPath(
    v((ports[0]!.x + ports[3]!.x) / 2, -0.18, 0.45),
    v(sharedX, finalY + 0.72, 0.5),
    sharedX,
  );
  const sharedReduceNote = label(
    "TP8 All-Reduce · 合齐 8 卡共享部分和",
    kit.root,
    v(3.65, -0.55, 0.5),
    "note",
  );
  const output = grid("本层 MoE 输出 [4,4]", v(outputX, finalY, 0.5), resultRole, {
    role: resultRole,
    cols: 4,
    wide: 2.2,
    rowNames: [],
    axis: false,
    focusRow: 0,
  });
  const finalOps = [operator("+", v(-2.65, finalY, 0.5)), operator("=", v(2.75, finalY, 0.5))];
  const gatherRows = [1, 2, 3].map(() =>
    grid("", above(1), resultRole, {
      role: resultRole,
      rows: 1,
      cols: 4,
      rowNames: [],
      axis: false,
      focusRow: 0,
      wide: 2.2,
    }),
  );
  const gatherRoutes = [1, 2, 3].map(() => solid(lineResult));
  const gatherPaths = [1, 2, 3].map((r) =>
    epTransferPath(above(r).setZ(0.5), v(gatheredX, finalY + (1.5 - r) * 0.5, 0.5), 0.3),
  );
  const padGatherRows = [4, 5, 6, 7].map(() =>
    grid("", above(4), padRole, {
      role: padRole,
      rows: 1,
      cols: 4,
      rowNames: [],
      axis: false,
      focusRow: -1,
      wide: 2.2,
    }),
  );
  const padGatherRoutes = [4, 5, 6, 7].map(() => dashed(linePad));
  const padGatherPaths = [4, 5, 6, 7].map((r, idx) =>
    epTransferPath(above(r).setZ(0.5), v(gatheredX, padY + (1.5 - idx) * 0.5, 0.5), 0.75),
  );
  const routedGatherPath = epTransferPath(routedHome, v(gatheredX, finalY + 0.75, 0.5), 0.3);
  const returnedCards = Array.from({ length: 8 }, () =>
    grid("", v(outputX, finalY, 0.5), resultRole, {
      role: resultRole,
      cols: 4,
      wide: 2.2,
      rowNames: [],
      axis: false,
      focusRow: 0,
    }),
  );
  const returnRoutes = Array.from({ length: 8 }, () => solid(lineResult));
  const retained = label("DP0 · 卡0–7 每卡均保留完整 [4,4] 输出", kit.root, v(-3.5, 0.15, 0.5), "name");
  const blankRow = ["", "", "", ""];
  const sharedWithEmptyFirstRow = [blankRow, ...EP_SHARED.slice(1)];
  const padRow = ["—", "—", "—", "—"];
  const { fly, sync: syncPayloadBounds } = payloadFlight(kit);
  const brickPitchX = 0.2,
    brickPitchY = 0.27;
  const deployGroupCenter = (card: number, cut: number) => {
    const row = card < 8 ? 0 : 1,
      col = card % 8;
    const gy = lerp(-2.72 + (0.5 - row) * 0.88, row === 0 ? -1.62 : -3.82, cut);
    return v((col - 3.5) * lerp(1.24, 1.66, cut), gy, 0.42);
  };
  const deployBrickSource = (card: number, j: number, cut: number) => {
    const c = deployGroupCenter(card, cut);
    return v(c.x + ((j % 6) - 2.5) * brickPitchX, c.y + (1 - Math.floor(j / 6)) * brickPitchY, c.z);
  };
  const deployBanner = label("", kit.root, v(0, -0.82, 0.45), "name");
  const deployServerSplit = dashed(crossArcColor);
  const deployColCuts = Array.from({ length: 7 }, () => dashed(lineWeight));
  const deployTagPoints = Array.from({ length: 16 }, (_, card) =>
    deployGroupCenter(card, 1).add(v(0, card % 2 === 0 ? -0.52 : -0.9, 0)),
  );
  const deployTags = deployTagPoints.map((pt, card) =>
    label(`卡${card} · E${card * 18}–${card * 18 + 17}`, kit.root, pt, "note"),
  );
  if (kit.pick && kit.seek) {
    const dispatchMid = (i: number) => 0.4 + ((i + 0.5) / 8) * 0.14;
    const seekCard: Record<number, number> = {
      0: 0.34,
      1: 0.22,
      2: 0.6,
      3: 0.22,
      5: dispatchMid(3), // 0.46125 -> E90 on Card 5
      8: dispatchMid(4), // 0.47875 -> E144 on Card 8
      11: dispatchMid(6), // 0.51375 -> E198 on Card 11
      14: dispatchMid(7), // 0.53125 -> E252 on Card 14
    };
    kit.chips?.forEach((chip, rank) => {
      kit.pick!(chip, () => kit.seek!(seekCard[rank] ?? 0.08));
    });
    kit.payloads.forEach((payload, rank) => {
      kit.pick!(payload, () => kit.seek!(seekCard[rank] ?? 0.08));
    });
    kit.pick(hidden.group, () => kit.seek!(0.2));
    kit.pick(logitsGrid.group, () => kit.seek!(0.2));
    kit.pick(focus.group, () => kit.seek!(0.32));
    kit.pick(router.group, () => kit.seek!(0.36));
    kit.pick(bank.group, () => kit.seek!(0.48));
    kit.pick(expertIn.group, () => kit.seek!(0.6));
    kit.pick(expertOut.group, () => kit.seek!(0.6));
    kit.pick(weights.group, () => kit.seek!(0.78));
    kit.pick(outputs.group, () => kit.seek!(0.78));
    kit.pick(routed.group, () => kit.seek!(0.81));
    kit.pick(gathered.group, () => kit.seek!(0.88));
    kit.pick(sharedOut.group, () => kit.seek!(0.92));
    kit.pick(output.group, () => kit.seek!(0.96));
  }
  return {
    glow: (i, p) => {
      const m = epMotion(p);
      if (m.phase === 0) return m.land > 0.35 + i * 0.025;
      if (m.phase === 1 || m.phase === 6) return i < 8;
      if (m.phase === 2) return i === EP_SOURCE;
      if (m.phase === 4) return EP_EXPERTS.some((e) => e.rank === i);
      const active =
        m.phase === 3 ? Math.min(7, Math.floor(m.local * 8)) : Math.min(7, Math.floor((m.local / 0.42) * 8));
      if (m.weigh === 0) return i === EP_SOURCE || i === EP_EXPERTS[active]!.rank;
      return i === EP_SOURCE || EP_EXPERTS.some((e) => e.rank === i);
    },
    glowColor: (i, p) => {
      const m = epMotion(p);
      const mono = kit.getMonograph();
      if (m.phase === 0) return i >= 8 ? mono.comm : mono.roles.kv.ink;
      if (m.phase === 1) return mono.roles.kv.ink;
      if (m.phase === 2) return mono.roles.weight.ink;
      if (m.phase === 6) return mono.roles.output.ink;
      if (i === EP_SOURCE) return m.phase >= 5 ? mono.roles.output.ink : mono.roles.kv.ink;
      return i >= 8 ? mono.comm : mono.roles.kv.ink;
    },
    result: `routed=${EP_ROUTED.join(",")};out=${EP_OUTPUT[0]!.join(",")}`,
    camera: { half: 7.4, targetY: -0.6, footerY: -6.75 },
    animate(p) {
      const m = epMotion(p);
      const mono = kit.getMonograph();
      for (const l of rowCuts) l.material.color.set(mono.roles.weight.ink);
      for (const l of logitsCuts) l.material.color.set(mono.roles.weight.ink);
      for (const l of rowRoutes) l.material.color.set(mono.roles.input.ink);
      for (const l of logitRoutes) l.material.color.set(mono.roles.weight.ink);
      for (const { mark, stem, rank } of marks) {
        (mark.material as T.LineBasicMaterial).color.set(mono.emptySlot);
        if (stem) stem.material.color.set(rank >= 8 ? mono.comm : mono.roles.kv.ink);
      }
      bankOwner.material.color.set(mono.roles.output.ink);
      for (const l of copyRoutes) l.material.color.set(mono.roles.input.ink);
      expertRoutes[0]!.material.color.set(mono.roles.input.ink);
      expertRoutes[1]!.material.color.set(mono.roles.output.ink);
      for (const l of backRoutes) l.material.color.set(mono.roles.output.ink);
      extract.material.color.set(mono.roles.output.ink);
      combineExtract.material.color.set(mono.roles.output.ink);
      routedRoute.material.color.set(mono.roles.output.ink);
      cropLine.material.color.set(mono.roles.weight.ink);
      sharedReduceBus.material.color.set(mono.roles.output.ink);
      sharedReduceDrop.material.color.set(mono.roles.output.ink);
      sharedPartialRoute.material.color.set(mono.roles.output.ink);
      for (const l of gatherRoutes) l.material.color.set(mono.roles.output.ink);
      for (const l of padGatherRoutes) l.material.color.set(mono.roles.pad.ink);
      for (const l of returnRoutes) l.material.color.set(mono.roles.output.ink);
      deployServerSplit.material.color.set(mono.comm);
      for (const l of deployColCuts) l.material.color.set(mono.roles.weight.ink);
      const accumulation = epAccumulation(m.weigh);
      const gather = [0, 1, 2, 3].map((r) => clamp01(m.gather * 4 - r));
      const padGather = [0, 1, 2, 3].map((r) => clamp01(m.gather * 4 - r));
      const pickedCount =
        m.phase > 2 ? 8 : m.phase === 2 ? EP_EXPERTS.filter((_, i) => m.pick > (i + 0.5) / 8).length : 0;
      const ch6Stage = m.crop < 1 ? 0 : m.add === 0 ? 1 : m.writeback === 0 ? 2 : 3;
      header.textContent = [
        m.cut === 0
          ? "EP · 先看本层 288 位路由专家权重全貌"
          : m.land === 0
            ? "按 ⌊E ÷ 18⌋ 切成 16 份 · 每卡分得 18 位完整专家"
            : m.land < 0.96
              ? "288 位专家正分落 16 张卡显存…"
              : "288 位专家已落卡常驻 · 后续推理不再搬动",
        m.project === 0
          ? "DP0 每卡同持 [4,4] hidden"
          : m.split === 0
            ? "每卡先算 [4,288] FP32 router logits"
            : "MC2 prepare · 把 hidden 与 logits 一起补齐切给 8 卡",
        pickedCount === 0
          ? "源卡0 对本地 [1,288] 切片做 sigmoid + 偏置排序"
          : pickedCount < 8
            ? `源卡0 本地 top-8 · 已选出 ${pickedCount}/8 位专家`
            : "源卡0 本地 top-8 完成 · 选中 8 位专家（权和 2.5）",
        "dispatch · 这一行去找 8 位专家",
        "专家在各自的卡上原位计算",
        m.weigh === 0 ? "combine · 8 份结果回到源卡" : "combine · 乘组合权重再相加",
        ch6Stage === 0
          ? m.gather < 1
            ? "TP8 All-Gather · 8 槽 [1,4] 拼成 [8,4]"
            : "裁去卡4–7 的 4 行补位 · 恢复 [4,4]"
          : ch6Stage === 1
            ? "共享专家 · TP8 All-Reduce 合齐完整 [4,4]"
            : ch6Stage === 2
              ? "加上共享专家，得到本层输出"
              : m.writeback < 1
                ? "完整 [4,4] 同步保留到 DP0 全部 8 卡"
                : "本层完成 · DP0 卡0–7 均持有完整 [4,4]",
      ][m.phase]!;
      footer.textContent =
        m.phase === 0
          ? m.land < 0.96
            ? "深钛灰晶粒为本层 288 位路由专家权重（每块一位完整专家）；上排归服务器0，下排归服务器1"
            : "每卡 18 位专家权重已落入显存常驻；后续推理权重一步不动，仅被唤醒的 8 位点亮"
          : m.phase === 1
            ? m.split === 0
              ? "固定路径中，每张 TP 卡先算出全部 4 行的 [4,288] FP32 router logits，再进入 MC2 prepare"
              : "MC2 prepare 本地补齐 8 槽（卡0–3 有效，卡4–7 补位）并切分 [hidden, logits]，零集合通信"
            : m.phase === 2
              ? pickedCount < 8
                ? `偏置校正分决定选哪 8 位，原始 sigmoid 分归一化×2.5 作权重（已点亮 ${pickedCount}/8 颗）`
                : "卡1–3 同时为自己的行做同样的事；288 颗常驻专家中本行已点亮选中的 8 颗"
              : m.phase === 3
                ? "下方展开各卡接收行 · 靛蓝弧为机内 HCCS，梅紫弧为跨机 RDMA · 虚线连向当前持有卡"
                : m.phase <= 5
                  ? "卡1–3 同时为自己的行做同样的事；288 颗常驻专家中本行仅点亮选中的 8 颗"
                  : "TP8 All-Gather 裁剪 4 行补位 + 共享专家 TP8 All-Reduce，最终 DP0 全部 8 卡均留完整输出";
      const isRouting = m.phase >= 2 && m.phase <= 5;
      const activeWinner =
        m.phase === 3
          ? Math.min(7, Math.floor(m.local * 8))
          : m.phase === 4
            ? FOCUS
            : m.phase === 5
              ? m.weigh > 0
                ? accumulation.completed < 8
                  ? accumulation.active
                  : -1
                : Math.min(7, Math.floor((m.local / 0.42) * 8))
              : -1;
      kit.payloads.forEach((payload, card) => {
        let allLanded = true;
        for (let j = 0; j < payload.count; j++) {
          const stagger = card * 0.022 + Math.floor(j / 6) * 0.015;
          const t = m.phase > 0 ? 1 : clamp01((m.land - stagger) / 0.6);
          if (t < 1) allLanded = false;
          fly(card, j, deployBrickSource(card, j, m.cut), t, m.reveal, 2.05);
          const wIdx = winnerIndexByExpert.get(card * 18 + j);
          const picked = wIdx !== undefined && isRouting && (m.phase > 2 || m.pick > (wIdx + 0.5) / 8);
          const step = ((j % 6) + Math.floor(j / 6) + card) % 4;
          const mono = kit.getMonograph();
          dieColor.set(
            picked ? (wIdx === activeWinner ? mono.focus : mono.roles.weight.ink) : slateTones[step]!,
          );
          payload.setColorAt(j, dieColor);
        }
        syncPayloadBounds(card, allLanded);
        if (payload.instanceColor) payload.instanceColor.needsUpdate = true;
      });
      const laying = m.phase === 0 && m.land < 0.12;
      setOn(deployBanner, laying && m.reveal > 0.35);
      deployBanner.textContent =
        m.cut < 0.25
          ? "本层 288 位路由专家权重（E0–E287 · 全集群只存一套，不复制）"
          : "按编号连续切成 16 份 · 上排归服务器0（卡0–7），下排归服务器1（卡8–15）";
      deployServerSplit.visible = laying && m.cut > 0.12;
      kit.connect(deployServerSplit, [v(-6.6, -2.86, 0.55), v(6.6, -2.86, 0.55)]);
      deployColCuts.forEach((wire, k) => {
        wire.visible = laying && m.cut > 0.12;
        const x = (k - 3) * lerp(1.24, 1.66, m.cut);
        kit.connect(wire, [v(x, -1.2, 0.55), v(x, -4.22, 0.55)]);
      });
      deployTags.forEach((el, card) => {
        setOn(el, laying && m.cut > 0.55);
        const c = deployGroupCenter(card, m.cut);
        deployTagPoints[card]!.set(c.x, c.y + (card % 2 === 0 ? -0.52 : -0.9), 0.45);
      });
      // Phase 1: every TP card first projects [4,288] FP32 router logits, then MC2 prepare pads (8 slots)
      // and slices [hidden, logits] together to [1,H] & [1,288] per card (Cards 0–3 valid, Cards 4–7 pad).
      show(hidden, m.phase === 1);
      paintGrid(hidden, EP_HIDDEN, dataRole, 1, m.show, 0);
      hidden.title.textContent = m.split <= 0.05 ? "DP0 每卡同持 hidden · [4,4]" : "";
      setOn(routerProjOp, m.phase === 1 && m.project > 0 && m.split <= 0.05);
      show(logitsGrid, m.phase === 1 && m.project > 0);
      paintGrid(logitsGrid, EP_LOGITS_PREVIEW, weightRole, m.project, m.project, 0);
      logitsGrid.title.textContent = m.split <= 0.05 ? "每卡先算 router logits · [4,288] FP32" : "";
      rowCuts.forEach((c, i) => {
        c.visible = m.phase === 1 && m.split > 0 && m.split < 0.4;
        const y = H0.y + (1 - i) * 0.5;
        kit.connect(c, [v(H0.x - 1.25, y, 0.8), v(H0.x + 1.0, y, 0.8)]);
      });
      logitsCuts.forEach((c, i) => {
        c.visible = m.phase === 1 && m.split > 0 && m.split < 0.4;
        const y = L0.y + (1 - i) * 0.5;
        const extent = (logitsGrid.cols * logitsGrid.pitch) / 2 + 0.25;
        kit.connect(c, [v(L0.x - extent, y, 0.8), v(L0.x + extent, y, 0.8)]);
      });
      rowsOut.forEach((t, r) => {
        show(t, (m.phase === 1 && m.split > 0) || (m.phase >= 2 && m.phase <= 5));
        const from = v(H0.x, H0.y + (1.5 - r) * 0.5, 0.5);
        travel(t, rowRoutes[r]!, sRoute(from, above(r), 0.45), m.phase === 1 ? m.split : 1, 1, 0.3);
        paintGrid(t, [EP_HIDDEN[r]!], dataRole, 1, 1, 0);
      });
      logitsOut.forEach((t, r) => {
        show(t, m.phase === 1 && m.split > 0 && m.split < 1);
        const from = v(L0.x, L0.y + (1.5 - r) * 0.5, 0.5);
        travel(t, logitRoutes[r]!, sRoute(from, above(r).add(v(0, -0.26, 0)), 0.45), m.split, 1, 0.28);
        paintGrid(t, [EP_LOGITS_PREVIEW[r]!], weightRole, 1, 1, 0);
      });
      padTags.forEach((el) => {
        setOn(el, !!((m.phase === 1 && m.split >= 0.7) || (m.phase === 2 && m.pick === 0)));
      });
      // Phase 2: local top-8 on Card 0's [1,288] slice (bias-adjusted scores pick IDs; raw sigmoid ×2.5 = weights).
      const routing = m.phase >= 2 && m.phase <= 5;
      show(focus, m.phase === 2 || m.phase === 3);
      paintGrid(focus, [EP_HIDDEN[0]!], dataRole, 1, m.phase === 2 ? clamp01(m.local / 0.12) : 1, 0);
      extract.visible = m.phase >= 2 && m.phase <= 3;
      kit.connect(extract, [
        ports[0]!,
        v(-7.2, ports[0]!.y, 0.5),
        v(-7.2, focusHome.y, 0.5),
        v(-6.68, focusHome.y, 0.5),
      ]);
      show(router, m.phase === 2 || m.phase === 3);
      router.title.textContent =
        pickedCount === 0
          ? m.score === 0
            ? "本卡 [1,288] 切片 · 准备 top-8 打分"
            : "sigmoid + 偏置排序 · 筛选候选专家"
          : pickedCount < 8
            ? `已选出 ${pickedCount}/8 位 · 原分归一化×2.5`
            : "已选出 8 位专家 · 原分 ÷ 5 × 2.5";
      paintGrid(
        router,
        EP_EXPERTS.map((_, i) => [
          EP_SCORES[i]!,
          m.phase > 2 || m.pick > (i + 0.5) / 8 ? EP_WEIGHTS[i]! : "",
        ]),
        weightRole,
        m.phase === 2 ? m.score : 1,
        1,
        -1,
      );
      setOn(biasContrastNote, m.phase === 2 && m.score > 0.45);
      marks.forEach(({ mark, tag, stem, firstOnCard, rank }) => {
        const pickedOnCard = EP_EXPERTS.filter(
          (other, idx) => other.rank === rank && (m.phase > 2 || m.pick > (idx + 0.5) / 8),
        );
        const on = routing && firstOnCard && pickedOnCard.length > 0;
        mark.visible = false;
        if (firstOnCard) {
          tag.textContent = pickedOnCard.map((other) => `E${other.expert}`).join(" · ");
        }
        setOn(tag, on);
        if (stem) stem.visible = on;
      });
      // The same eight slots receive, compute and hand back their rows; only one route is active.
      const p3 = m.phase === 4;
      const k = p3 ? m.local : 0;
      const expand = clamp01(k / 0.2),
        written = clamp01((k - 0.3) / 0.38),
        back = clamp01((k - 0.76) / 0.22);
      const bankVisible = m.phase === 3 || p3 || (m.phase === 5 && m.weigh === 0);
      const activeExpert =
        m.phase === 3
          ? Math.min(7, Math.floor(m.local * 8))
          : p3
            ? FOCUS
            : Math.min(7, Math.floor((m.local / 0.42) * 8));
      const bankValues = EP_EXPERTS.map((_, i) => {
        if (m.phase === 3) return m.dispatch[i] === 1 ? EP_HIDDEN[0]! : blankRow;
        if (p3 && i === FOCUS) return k === 0 ? EP_HIDDEN[0]! : back === 1 ? EP_EXPERT_OUTPUTS[i]! : blankRow;
        if (p3) return m.compute > (i + 0.5) / 9 ? EP_EXPERT_OUTPUTS[i]! : EP_HIDDEN[0]!;
        return m.combine[i] === 0 ? EP_EXPERT_OUTPUTS[i]! : blankRow;
      });
      show(bank, bankVisible);
      bank.title.textContent =
        m.phase === 3
          ? "专家接收区 · 同一行的 8 份副本"
          : p3
            ? "各卡上的专家 · 原位计算"
            : "专家输出 · 按原行回收";
      paintGrid(
        bank,
        bankValues,
        (r) => (bankValues[r] === EP_EXPERT_OUTPUTS[r] ? resultRole : dataRole),
        1,
        1,
        activeExpert,
      );
      bankTags.forEach((el, i) => {
        setOn(el, bankVisible);
        el.style.opacity = i === activeExpert ? "1" : "0.52";
        el.style.fontWeight = i === activeExpert ? "700" : "500";
      });
      const activeRank = EP_EXPERTS[activeExpert]!.rank;
      bankOwner.visible = bankVisible;
      const ownerPort = ports[activeRank]!;
      const isLowerOwner = activeRank % 8 >= 4;
      const ownerStart = isLowerOwner ? v(ownerPort.x, 1.34, 0.25) : v(ownerPort.x, 4.82, 0.25);
      const corridorY = isLowerOwner ? 1.04 : 5.02;
      kit.connect(bankOwner, [
        ownerStart,
        v(ownerStart.x, corridorY, 0.2),
        v(7.12, corridorY, 0.2),
        v(7.12, bankRow(activeExpert).y, 0.2),
        v(6.58, bankRow(activeExpert).y, 0.2),
      ]);
      // Animate 3D HCCS / RDMA hardware arcs (zero sci-fi glowing orbs!).
      const showBridge = m.phase >= 3 && m.phase <= 5;
      setOn(bridgeBadge, showBridge);
      if (showBridge) {
        bridgeBadge.textContent =
          m.phase === 3
            ? "本卡直取 2 份 · 机内 HCCS 2 份 · 跨机 RDMA 4 份"
            : p3
              ? "6 张命中卡并行跑 SwiGLU · 专家权重常驻不搬动"
              : m.weigh === 0
                ? "远端 6 份输出沿 HCCS / RDMA 返回源卡 0"
                : "源卡 0 本地按组合权重 wᵢ 加权求和";
      }
      const liveMono = kit.getMonograph();
      hwArcs.forEach(({ rank, isCross, wire }) => {
        wire.material.color.set(isCross ? liveMono.comm : liveMono.roles.kv.ink);
        const dispatched = EP_EXPERTS.some((e, i) => e.rank === rank && m.dispatch[i]! > 0);
        const visible = (m.phase === 3 && dispatched) || p3 || (m.phase === 5 && m.weigh === 0);
        wire.visible = visible;
        if (!visible) return;
        const isCurrent = rank === activeRank && (m.phase === 3 || p3 || (m.phase === 5 && m.weigh === 0));
        wire.material.opacity = isCurrent ? 0.95 : p3 ? 0.36 : 0.42;
        wire.material.linewidth = isCurrent ? 3.1 : isCross ? 2.1 : 1.9;
      });
      copies.forEach((t, i) => {
        const d = m.dispatch[i]!;
        show(t, m.phase === 3 && d > 0 && d < 1);
        travel(t, copyRoutes[i]!, dispatchPaths[i]!, d, 1, 1);
        paintGrid(t, [EP_HIDDEN[0]!], dataRole, 1, 1, 0);
        if (d < 0.16 || d > 0.9)
          t.numbers.forEach((el) => {
            el.textContent = "";
          });
      });
      // Expand one expert's calculation, then land its output back in the same slot.
      show(expertIn, p3 && back === 0);
      travel(expertIn, expertRoutes[0]!, expertPaths[0]!, expand, 1, 1);
      paintGrid(expertIn, [EP_HIDDEN[0]!], dataRole, 1, 1, 0);
      expertIn.title.textContent = expand === 1 ? `卡${focusExpert.rank} · 输入“今天”` : "";
      show(expertOut, p3 && written > 0 && back < 1);
      travel(expertOut, expertRoutes[1]!, expertPaths[1]!, back, 1, 1);
      paintGrid(expertOut, [EP_EXPERT_OUTPUTS[FOCUS]!], resultRole, written, 1, 0);
      expertOut.title.textContent = back === 0 ? `E${focusExpert.expert} · 输出` : "";
      setOn(expertOp, p3 && expand === 1 && back === 0);
      setOn(expertNote, p3 && expand === 1 && back === 0);
      // Phase 5: results come back to the source card, stack, then weigh and add.
      combineExtract.visible = m.phase === 5;
      kit.connect(combineExtract, [
        ports[0]!,
        v(-6.6, ports[0]!.y, 0.2),
        v(-6.6, -0.42, 0.2),
        v(-0.6, -0.42, 0.2),
      ]);
      show(weights, m.phase === 5);
      paintGrid(
        weights,
        EP_WEIGHTS.map((w) => [w]),
        weightRole,
        1,
        1,
        accumulation.active,
      );
      times.forEach((el, i) => {
        setOn(el, m.phase === 5 && m.weigh > 0);
        el.style.opacity = i === accumulation.active ? "1" : "0.25";
      });
      show(outputs, m.phase === 5);
      paintGrid(
        outputs,
        EP_EXPERT_OUTPUTS.map((row, i) => (m.combine[i]! === 1 ? row : blankRow)),
        resultRole,
        1,
        1,
        m.weigh > 0 ? accumulation.active : -1,
      );
      backRows.forEach((t, i) => {
        const c = m.combine[i]!;
        show(t, m.phase === 5 && c > 0 && c < 1);
        travel(t, backRoutes[i]!, backPaths[i]!, c, 1, 1);
        paintGrid(t, [EP_EXPERT_OUTPUTS[i]!], resultRole, 1, 1, 0);
        if (c < 0.14 || c > 0.9)
          t.numbers.forEach((el) => {
            el.textContent = "";
          });
      });
      show(routed, (m.phase === 5 && m.weigh > 0) || (m.phase === 6 && gather[0]! < 1));
      move(routed, routedHome);
      paintGrid(routed, [accumulation.total], resultRole, 1, 1, 0);
      routed.title.textContent = m.phase === 5 ? `已累加 ${accumulation.completed}/8 份贡献` : "";
      travel(routed, routedRoute, routedGatherPath, m.phase === 6 ? gather[0]! : 0, 1, 1);
      setOn(weighOp, !!(m.phase === 5 && m.weigh > 0));
      setOn(weightedNote, m.phase === 5 && m.weigh > 0);
      const active = accumulation.active;
      weightedNote.textContent =
        accumulation.completed === 8
          ? "8 份贡献已合齐 · 四个通道分别相加"
          : `第 0 通道：${EP_WEIGHTS[active]} × ${EP_EXPERT_OUTPUTS[active]![0]} = ${+(EP_WEIGHTS[active]! * EP_EXPERT_OUTPUTS[active]![0]!).toFixed(3)}`;
      // Phase 6: TP8 All-Gather 8 slots ([8,4]) -> crop 4 pad rows ([4,4]) -> shared TP8 All-Reduce -> add -> retain on Cards 0–7.
      const p5 = m.phase === 6;
      show(gathered, p5);
      gathered.title.textContent =
        m.crop === 0
          ? "TP8 All-Gather · 8 槽 [8,4]"
          : m.crop < 1
            ? "裁去 4 行补位 → [4,4]"
            : "路由合并 [4,4] · 已裁补位";
      paintGrid(
        gathered,
        EP_ROUTED_ROWS.map((row, r) => (gather[r] === 1 ? row : blankRow)),
        resultRole,
        1,
        1,
        0,
      );
      show(gatheredPad, p5 && m.crop < 1);
      move(gatheredPad, v(gatheredX, padY - 0.45 * m.crop, 0.5));
      paintGrid(
        gatheredPad,
        [0, 1, 2, 3].map((r) => (padGather[r] === 1 ? padRow : blankRow)),
        padRole,
        1,
        1,
        -1,
      );
      setOn(padTailNote, p5 && m.gather > 0.25 && m.crop < 0.9);
      cropLine.visible = p5 && m.crop > 0 && m.crop < 1;
      kit.connect(cropLine, [v(gatheredX - 1.8, -3.35, 0.8), v(gatheredX + 1.8, -3.35, 0.8)]);
      gatherRows.forEach((t, k) => {
        const r = k + 1;
        show(t, p5 && gather[r]! < 1);
        travel(t, gatherRoutes[k]!, gatherPaths[k]!, gather[r]!, 0.3, 1);
        paintGrid(t, [EP_ROUTED_ROWS[r]!], resultRole, 1, 1, 0);
      });
      padGatherRows.forEach((t, k) => {
        show(t, p5 && padGather[k]! > 0 && padGather[k]! < 1);
        travel(t, padGatherRoutes[k]!, padGatherPaths[k]!, padGather[k]!, 0.26, 1);
        paintGrid(t, [padRow], padRole, 1, 1, -1);
      });
      const sharedActive = p5 && m.shared > 0;
      sharedReduceBus.visible = sharedActive && m.add === 0;
      sharedReduceDrop.visible = sharedActive && m.add === 0;
      kit.connect(sharedReduceBus, [v(ports[0]!.x, -0.18, 0.35), v(ports[3]!.x, -0.18, 0.35)]);
      kit.connect(sharedReduceDrop, [
        v((ports[0]!.x + ports[3]!.x) / 2, -0.18, 0.35),
        v(sharedX, -0.18, 0.35),
        v(sharedX, finalY + 1.15, 0.5),
      ]);
      setOn(sharedReduceNote, sharedActive && m.add === 0);
      show(sharedPartials, sharedActive && m.shared < 1);
      travel(sharedPartials, sharedPartialRoute, sharedPartialPath, m.shared, 0.55, 1);
      paintGrid(sharedPartials, [EP_SHARED[0]!], sharedRole, 1, 1, -1);
      show(sharedOut, sharedActive && m.shared > 0.35);
      // Row 0 is carried from the hardware. Keep its destination empty until it lands.
      sharedOut.title.textContent = m.shared === 1 ? "共享专家 [4,4] · TP8 All-Reduce" : "";
      const sharedRows = m.shared === 1 ? EP_SHARED : sharedWithEmptyFirstRow;
      paintGrid(sharedOut, sharedRows, sharedRole, clamp01((m.shared - 0.35) / 0.65), 1, -1);
      show(output, p5 && m.add > 0);
      paintGrid(output, EP_OUTPUT, resultRole, m.add, 1, 0);
      setOn(finalOps[0]!, !!(p5 && m.shared === 1));
      setOn(finalOps[1]!, !!(p5 && m.add > 0));
      returnedCards.forEach((t, card) => {
        show(t, p5 && m.writeback > 0);
        travel(
          t,
          returnRoutes[card]!,
          sRoute(v(outputX, finalY, 0.5), above(card), 0.38),
          m.writeback,
          1,
          0.22,
        );
        paintGrid(t, EP_OUTPUT, resultRole, 1, 1, 0);
      });
      setOn(retained, p5 && m.writeback === 1);
    },
  };
}
