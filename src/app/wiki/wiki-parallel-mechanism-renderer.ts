import * as T from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import {
  createMatrixCellMaterial,
  formatMathNumber,
  getMonographPalette,
  type MatrixCellMaterial,
  type MatrixRole,
  syncMatrixCellMaterial,
} from "./scene-engine/monographPalette";
import {
  bindPointerPick,
  createManagedSceneRenderer,
  createOrbitCamera,
  createShadedBoxGeometry,
  type PointerPickTarget,
  syncOrthoFrustum,
} from "./scene-engine/rendererLifecycle";
import { parallelHardware } from "./scene-parallel-hardware";
import {
  gridWriteProgress,
  mechanismFrame,
  PARTITIONS,
  PCP_QUERIES,
  PP_SETUP,
  ppActivations,
  SP_TOKENS,
  span,
} from "./scene-parallel-mechanisms";
import {
  type DpExperiment,
  EP_KIND,
  isStrategyKind,
  TP_KIND,
  type TpCellSelection,
} from "./scene-parallel-strategy";
import { setWidePolylinePoints } from "./scene-polyline";
import { epHeaderPoint, mountStrategyContent, type StrategyContent } from "./wiki-parallel-strategy-renderer";

const v = (x: number, y: number, z = 0) => new T.Vector3(x, y, z);
// Calibrated Monograph structural colors (zero candy pastels).
const WIRE = { cobalt: "#3658D8", coral: "#965600", jade: "#08786F", iris: "#8036A7" };
const rowColors = ["#A63860", "#965600", "#596577", "#08786F"];
const rowWires = ["#A63860", "#965600", "#596577", "#08786F"];
type Caption = {
  el: HTMLElement;
  parent: T.Object3D;
  point: T.Vector3;
  visible: () => boolean;
  isValue: boolean;
  textCache?: string;
  halfWidth?: number | undefined;
  lastTransform?: string | undefined;
};

export interface ParallelMechanismMountOptions {
  readonly onTpFocusChange?: ((cell: TpCellSelection) => void) | undefined;
  readonly initialTpFocus?: TpCellSelection | undefined;
  readonly initialDpExperiment?: DpExperiment | undefined;
}

/** Hardware ownership stays in view; the actual row objects expand, land and retain their result. */
export async function mountParallelMechanism(
  host: HTMLDivElement,
  kind: number,
  signal: AbortSignal,
  onSeek?: (progress: number) => void,
  options: ParallelMechanismMountOptions = {},
) {
  if (signal.aborted) return null;
  const hardware = await parallelHardware(kind, signal);
  if (!hardware) return null;
  let managed: ReturnType<typeof createManagedSceneRenderer>;
  try {
    managed = createManagedSceneRenderer(host, {
      minHardwareDpr: 1.5,
      envIntensity: [0.42, 0.48],
      lights: {
        hemi: { sky: [0xfffdf8, 0xdbe6e3], ground: [0x8d897f, 0x0d1017], intensity: [0.78, 0.88] },
        key: { color: [0xfffcf5, 0xf2f7f5], intensity: [2.15, 1.95], position: [-11, 16, 9] },
        rim: { color: [0xe6eef8, 0x9bb8c4], intensity: [0.58, 0.68], position: [9, 5, -8] },
      },
    });
  } catch (err) {
    hardware.dispose();
    throw err;
  }
  const { scene, renderer } = managed;
  let rawPalette = managed.getPalette();
  let mono = getMonographPalette(rawPalette.isBasalt);
  scene.background = new T.Color(mono.paper);
  renderer.setClearColor(mono.paper, 1);
  const palette = {
      ...rawPalette,
      data: mono.roles.input.fill,
      weight: mono.roles.weight.fill,
      result: mono.roles.output.fill,
    },
    root = new T.Group();
  root.add(hardware.group);
  scene.add(root);
  const overlay = document.createElement("div");
  overlay.className = "wiki-mechanism-labels";
  host.append(renderer.domElement, overlay);
  // Keep matrix reading surface within 8–12 deg default tilt and <=16.5 deg composite orbit clamp (<18 deg spec).
  const { camera, controls } = createOrbitCamera(renderer.domElement, {
    frustum: [8, 6.4],
    polar: [1.32, 1.56],
    azimuth: [-0.14, 0.14],
    rotateSpeed: 0.26,
  });
  const epTileGeometry = createShadedBoxGeometry(1, 1, 1, (nx, ny, nz) =>
    nz > 0.5 ? 1.0 : ny > 0.5 ? 0.87 : Math.abs(nx) > 0.5 ? 0.78 : 0.72,
  );
  const socketGeometry = new T.BufferGeometry().setFromPoints([
    v(-0.38, 0.5, 0.5),
    v(-0.5, 0.5, 0.5),
    v(-0.5, 0.5, 0.5),
    v(-0.5, -0.5, 0.5),
    v(-0.5, -0.5, 0.5),
    v(-0.38, -0.5, 0.5),
    v(0.38, 0.5, 0.5),
    v(0.5, 0.5, 0.5),
    v(0.5, 0.5, 0.5),
    v(0.5, -0.5, 0.5),
    v(0.5, -0.5, 0.5),
    v(0.38, -0.5, 0.5),
  ]);
  const captions: Caption[] = [];
  const pickTargets: PointerPickTarget[] = [];
  const pick = (object: T.Object3D, action: () => void) => {
    pickTargets.push({ object, action });
  };
  let progress = 0,
    width = 1,
    height = 1;
  const material = (color: string, opacity = 1) =>
    new T.MeshBasicMaterial({
      color,
      vertexColors: true,
      transparent: true,
      opacity,
      toneMapped: false,
    });
  const isPP = kind === 0;
  const ppLabelHalo = () =>
    `0 1px 2px ${mono.paper}, 0 0 6px ${mono.paper}, 1px 0 2px ${mono.paper}, -1px 0 2px ${mono.paper}`;
  const label = (
    text: string,
    parent: T.Object3D,
    point: T.Vector3,
    labelKind = "name",
    visible = () => true,
  ) => {
    const el = document.createElement("span");
    el.className = `wiki-mechanism-label ${labelKind}`;
    el.textContent = text;
    el.style.left = "0px";
    el.style.top = "0px";
    const isValue = labelKind.split(" ").includes("value");
    if (isPP && !isValue) {
      el.style.background = "transparent";
      el.style.border = "0";
      el.style.boxShadow = "none";
      el.style.padding = "0 2px";
      el.style.textShadow = ppLabelHalo();
    }
    overlay.append(el);
    captions.push({ el, parent, point, visible, isValue });
    return el;
  };
  const cube = (parent: T.Object3D, point: T.Vector3, size: T.Vector3, color: string, opacity = 1) => {
    const mesh = new T.Mesh(epTileGeometry, material(color, opacity));
    mesh.position.copy(point);
    mesh.scale.copy(size);
    mesh.userData.shadedColor = new T.Color(color);
    parent.add(mesh);
    return mesh;
  };
  const line = (color: string, dashed = false, linewidth = dashed ? 1.8 : 1.35) => {
    const g = new LineGeometry().setPositions([0, 0, 0, 0, 0, 0]);
    const m = new LineMaterial({
      color,
      linewidth,
      dashed,
      transparent: true,
      opacity: dashed ? 0.68 : 0.95,
      dashSize: 0.16,
      gapSize: 0.12,
      depthWrite: false,
      toneMapped: false,
    });
    const item = new Line2(g, m);
    root.add(item);
    return item;
  };
  const connect = (l: Line2, points: T.Vector3[]) => {
    if (!l.visible && l.userData.linePointsSig !== undefined) return;
    let sig = `${points.length}:`;
    for (let i = 0; i < points.length; i++) {
      const pt = points[i]!;
      sig += `${Math.round(pt.x * 200)},${Math.round(pt.y * 200)},${Math.round(pt.z * 200)};`;
    }
    if (l.userData.linePointsSig === sig) return;
    l.userData.linePointsSig = sig;
    setWidePolylinePoints(l, points);
  };
  const socket = (parent: T.Object3D, point: T.Vector3, count = 2, size = 0.78) => {
    const m = new T.LineBasicMaterial({
      color: WIRE.jade,
      transparent: true,
      opacity: 0.55,
      toneMapped: false,
    });
    const frame = new T.LineSegments(socketGeometry, m);
    frame.position.copy(point);
    frame.scale.set(count * (size + 0.045) + 0.12, size * 0.68 + 0.14, 0.5);
    parent.add(frame);
    return frame;
  };
  // The bracket and its identity travel with the whole slice, not individual cells.
  const slice = (name: string, color: string) => {
    const group = new T.Group();
    root.add(group);
    const wire = line(color);
    group.add(wire);
    wire.material.opacity = 0.8;
    const tagPoint = v(0, 0, 0.4);
    label(name, group, tagPoint, "name");
    return { group, wire, tagPoint };
  };
  type Grid = {
    group: T.Group;
    cells: T.Mesh<T.BoxGeometry, MatrixCellMaterial>[];
    slice?: T.InstancedMesh<T.BoxGeometry, MatrixCellMaterial> | undefined;
    numbers: HTMLElement[];
    title: HTMLElement;
    color: string;
    outlines: Line2[];
    role: MatrixRole;
    rows: number;
    cols: number;
    half: number;
    top: number;
    pitch: number;
    cellWidth: number;
  };
  const ROLE_SET = new Set<string>(["input", "weight", "scalar", "partial", "output", "kv", "pad"]);
  const asRole = (val: string, fallback: MatrixRole): MatrixRole =>
    ROLE_SET.has(val) ? (val as MatrixRole) : fallback;
  const roleFrame = (role: MatrixRole, half: number, top: number): Line2[] => {
    const stroke = mono.roles[role].ink;
    const z = 0.24;
    if (role === "partial") {
      // Calibrated ~4 CSS px solid / ~3 CSS px gap segmented frame for partial sums P_r.
      const dash = new LineGeometry().setPositions([0, 0, 0, 0, 0, 0]);
      const mat = new LineMaterial({
        color: stroke,
        linewidth: 1.5,
        dashed: true,
        dashSize: 0.085,
        gapSize: 0.064,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        toneMapped: false,
      });
      const rect = new Line2(dash, mat);
      connect(rect, [
        v(-half, top, z),
        v(half, top, z),
        v(half, -top, z),
        v(-half, -top, z),
        v(-half, top, z),
      ]);
      return [rect];
    }
    const frameWidth = role === "output" ? 1.85 : 1.5;
    const rect = line(stroke, role === "pad", frameWidth);
    rect.material.opacity = role === "pad" ? 0.6 : 0.94;
    connect(rect, [v(-half, top, z), v(half, top, z), v(half, -top, z), v(-half, -top, z), v(-half, top, z)]);
    const lines: Line2[] = [rect];
    // Structural identity cues that survive pure grayscale inspection:
    // Input X: left vertical accent bracket; Resident Weight W: top anchor bar (scalars omit top cap).
    if (role === "input") {
      const leftBar = line(stroke, false, 2.4);
      connect(leftBar, [v(-half - 0.04, top, z + 0.01), v(-half - 0.04, -top, z + 0.01)]);
      lines.push(leftBar);
    } else if (role === "weight") {
      const topBar = line(stroke, false, 2.4);
      connect(topBar, [v(-half, top + 0.04, z + 0.01), v(half, top + 0.04, z + 0.01)]);
      lines.push(topBar);
    }
    return lines;
  };
  // Row names sit just left of the frame; longer names move further out instead of covering cells.
  const nameWidth = (text: string) =>
    [...text].reduce((w, ch) => w + (/[⺀-鿿＀-￯]/.test(ch) ? 0.26 : 0.14), 0);
  const gridMetrics = (cols = 8, rows = 4, wide = 1) => {
    const pitch = 0.4 * wide,
      cellWidth = Math.max(0.28, 0.375 * wide - (wide > 1.2 ? 0.045 : 0.018)),
      cellHeight = 0.42,
      cellDepth = 0.14;
    const half = ((cols - 1) / 2) * pitch + cellWidth / 2 + 0.075,
      top = ((rows - 1) / 2) * 0.48 + cellHeight / 2 + 0.075;
    return { pitch, cellWidth, cellHeight, cellDepth, half, top };
  };
  const defaultGridHalf = gridMetrics(8, 4, 1).half;
  // 4D Orthogonal Monograph matrix grid: role-coded face & border, crisp fwidth 1px gridlines, mono numbers.
  const grid = (
    name: string,
    point: T.Vector3,
    color: string,
    o: {
      role?: MatrixRole;
      rows?: number;
      cols?: number;
      rowNames?: readonly string[];
      axis?: string | false;
      focusRow?: number;
      wide?: number;
      hideNumbers?: boolean;
      onCellClick?: (row: number, col: number) => void;
    } = {},
  ): Grid => {
    const role: MatrixRole = o.role ?? asRole(color, "input");
    const rows = o.rows ?? 4,
      cols = o.cols ?? 8,
      names = o.rowNames ?? SP_TOKENS,
      focus = o.focusRow ?? 3,
      wide = o.wide ?? 1;
    const { pitch, cellWidth, cellHeight, cellDepth, half, top } = gridMetrics(cols, rows, wide);
    const group = new T.Group();
    group.position.copy(point);
    root.add(group);
    // In TP, X and W are complete slices. They unfold and travel as a unit.
    // Keep independently written or selectable cells (P and Y) as separate meshes.
    const slice =
      kind === TP_KIND && !o.onCellClick && (role === "input" || role === "weight")
        ? new T.InstancedMesh(
            epTileGeometry,
            createMatrixCellMaterial(role, rawPalette.isBasalt, renderer.getPixelRatio()),
            rows * cols,
          )
        : undefined;
    if (slice) group.add(slice);
    const cells: Grid["cells"] = [],
      numbers: HTMLElement[] = [];
    for (let r = 0; r < rows; r++) {
      const y = ((rows - 1) / 2 - r) * 0.48;
      if (names[r]) {
        const w = nameWidth(names[r]!);
        const x = w <= 0.55 ? -half - 0.32 : -half - 0.12 - w / 2;
        label(names[r]!, group, v(x, y, 0.3), "name small", () => group.scale.x > 0.85);
      }
      for (let c = 0; c < cols; c++) {
        const x = (c - (cols - 1) / 2) * pitch;
        const cell =
          slice ??
          new T.Mesh(
            epTileGeometry,
            createMatrixCellMaterial(role, rawPalette.isBasalt, renderer.getPixelRatio()),
          );
        const anchor = v(0, 0, 0.52);
        if (slice) {
          const transform = new T.Matrix4().makeScale(cellWidth, cellHeight, 0.16).setPosition(x, y, 0);
          slice.setMatrixAt(r * cols + c, transform);
          anchor.applyMatrix4(transform);
        } else {
          cell.position.set(x, y, 0);
          cell.scale.set(cellWidth, cellHeight, cellDepth);
          group.add(cell);
          cells.push(cell);
        }
        const numEl = label(
          "",
          cell,
          anchor,
          `value pp-number${r !== focus ? " pp-context-value" : ""}${o.onCellClick ? " is-interactive" : ""}`,
          () => group.scale.x > 0.82 && !o.hideNumbers,
        );
        if (o.onCellClick) {
          const onClick = o.onCellClick;
          numEl.addEventListener("click", (ev) => {
            ev.stopPropagation();
            onClick(r, c);
          });
          pick(cell, () => onClick(r, c));
        }
        numbers.push(numEl);
      }
    }
    const outlines = roleFrame(role, half, top);
    outlines.forEach((wire) => {
      group.add(wire);
    });
    const title = label(name, group, v(0, top + 0.3, 0.3), "name");
    const axis = o.axis === undefined ? "8 个隐藏通道 →" : o.axis;
    if (axis) label(axis, group, v(0, -top - 0.32, 0.3), "note", () => group.scale.x > 0.85);
    return {
      group,
      cells,
      slice,
      numbers,
      title,
      color,
      outlines,
      role,
      rows,
      cols,
      half,
      top,
      pitch,
      cellWidth,
    };
  };
  const fmt = (x: number | string) => (x === "" ? "" : formatMathNumber(x));
  const paintGrid = (
    t: Pick<Grid, "outlines" | "cells" | "slice" | "numbers" | "cols" | "pitch" | "cellWidth"> & {
      group?: T.Group;
      role?: MatrixRole;
    },
    values: readonly (readonly (number | string)[])[],
    color: string | ((row: number, column: number) => string),
    amount = 1,
    unfold = 1,
    focus = 3,
    selectedCell?: TpCellSelection | null,
    showOutline = true,
  ) => {
    if (t.group && !t.group.visible) return;
    const tint = typeof color === "string" ? () => color : color;
    const baseRole: MatrixRole =
      typeof color === "string" ? asRole(color, t.role ?? "input") : asRole(tint(0, 0), t.role ?? "input");
    const frameInk = mono.roles[baseRole].ink;
    const unfoldScale = 0.15 + 0.85 * unfold;
    t.outlines.forEach((wire, idx) => {
      wire.scale.x = unfoldScale;
      if (wire.userData.lastInk !== frameInk) {
        wire.userData.lastInk = frameInk;
        wire.material.color.set(frameInk);
      }
      wire.visible = showOutline && unfold > 0.05 && (idx === 0 || baseRole === "input");
    });
    const dpr = renderer.getPixelRatio();
    const themeBit = rawPalette.isBasalt ? 1 : 0;
    const dprQ = Math.round(dpr * 100);
    if (t.slice) t.slice.scale.x = unfoldScale;
    t.numbers.forEach((numEl, i) => {
      const cell = t.slice ?? t.cells[i]!;
      const r = Math.floor(i / t.cols),
        c = i % t.cols,
        value = values[r]?.[c] ?? "";
      const written = gridWriteProgress(amount, r, c, t.cols);
      const cellSpec = tint(r, c);
      const cellRole = asRole(cellSpec, baseRole);
      const isEmpty = value === "";
      const isFocused = Boolean(selectedCell && selectedCell.row === r && selectedCell.col === c);
      if (!t.slice) {
        cell.position.x = (c - (t.cols - 1) / 2) * t.pitch * unfoldScale;
        cell.position.z = 0.14 * Math.sin(written * Math.PI);
        cell.scale.x = t.cellWidth * unfoldScale;
        cell.scale.z = 0.08 + 0.08 * written + (isFocused ? 0.04 : 0);
      }

      const shaderMat = cell.material;
      if (shaderMat.userData?.isMatrixCellShader) {
        const useCustomColor = !ROLE_SET.has(cellSpec) && cellSpec.startsWith("#");
        const writtenQ = Math.round(written * 1000);
        const paintSig = `${cellRole}:${themeBit}:${writtenQ}:${written >= 0.08 ? 1 : 0}:${written >= 0.98 ? 1 : 0}:${isEmpty ? 1 : 0}:${isFocused ? 1 : 0}:${dprQ}:${useCustomColor ? cellSpec : ""}`;
        if (cell.userData.paintSig !== paintSig) {
          cell.userData.paintSig = paintSig;
          syncMatrixCellMaterial(shaderMat, cellRole, rawPalette.isBasalt, {
            written,
            opacity: isEmpty ? 0.92 : 0.25 + 0.75 * written,
            focused: isFocused,
            empty: isEmpty,
            pixelRatio: dpr,
            ...(useCustomColor
              ? {
                  customFill: rawPalette.isBasalt
                    ? new T.Color(cellSpec).lerp(new T.Color(mono.paper), 0.72).getStyle()
                    : new T.Color(cellSpec).lerp(new T.Color(mono.paper), 0.82).getStyle(),
                  customInk: cellSpec,
                }
              : {}),
          });
        }
      }
      const nextText = !isEmpty && written === 1 && unfold > 0.65 ? fmt(value) : "";
      if (numEl.textContent !== nextText) numEl.textContent = nextText;
      const nextZero = value === 0 ? "true" : "false";
      if (numEl.dataset.zero !== nextZero) numEl.dataset.zero = nextZero;
      const nextSel = isFocused ? "true" : "false";
      if (numEl.dataset.selected !== nextSel) numEl.dataset.selected = nextSel;
      if (r === focus && !selectedCell) {
        if (numEl.dataset.rowFocus !== "true") numEl.dataset.rowFocus = "true";
      } else if (numEl.dataset.rowFocus !== undefined) {
        delete numEl.dataset.rowFocus;
      }
    });
  };
  const matrixSlot = (point: T.Vector3, scale = 1, cols = 8, rows = 4, wide = 1) => {
    const frame = socket(root, point, cols, 0.34);
    const { half, top } = gridMetrics(cols, rows, wide);
    frame.scale.set((2 * half + 0.04) * scale, (2 * top + 0.06) * scale, 0.5);
    return frame;
  };
  // The travelling matrix's edge follows the line, so enlarging the matrix
  // cannot leave the old centre-to-centre connection drawn across its cells.
  const matrixTransfer = (
    a: T.Vector3,
    b: T.Vector3,
    side: number,
    fromScale: number,
    toScale: number,
    t: number,
    half = defaultGridHalf,
    detour = 6.35,
  ) => {
    const edge = (point: T.Vector3, scale: number) => point.clone().add(v(side * half * scale, 0));
    const start = edge(a, fromScale),
      end = edge(b, toScale),
      scale = fromScale + (toScale - fromScale) * t;
    const curve = new T.CatmullRomCurve3(
      [start, v(side * detour, a.y, 0.8), v(side * detour, b.y, 0.8), end],
      false,
      "catmullrom",
      0.1,
    );
    return { position: curve.getPoint(t).add(v(-side * half * scale, 0)), scale, curve };
  };
  const header = label("", root, v(0, 6), "heading");
  const footerPoint = v(0, -6.1);
  const footer = label("", root, footerPoint, "equation");
  root.updateMatrixWorld(true);
  const ports = hardware.points.map((point) => hardware.group.localToWorld(point.clone()));
  hardware.points.forEach((point, i) => {
    const slotTag = ports.length === 2 ? ` · 槽${i ? 3 : 0}` : ` · 槽${i}`;
    const names = isStrategyKind(kind)
      ? kind === TP_KIND
        ? [`TP 卡${i}${slotTag}`, `输入通道 ${2 * i}、${2 * i + 1}`]
        : [`卡${i}`, ""]
      : kind === 0
        ? [`卡${i}${slotTag}`, `第${2 * i}、${2 * i + 1}层`]
        : kind === 1
          ? [`SP 卡${i}${slotTag}`, `权重片 W${i}`]
          : kind === 2
            ? [`PCP 卡${i}${slotTag}`, `位置 ${PCP_QUERIES[i]!.join("、")}`]
            : [`DCP 卡${i}${slotTag}`, i === 0 ? "KV 0、2、4、6" : "KV 1、3、5、7"];
    if (hardware.boards === 2) {
      const isTopRow = i % 8 < 4;
      if (isTopRow && kind === EP_KIND) {
        label(names[0]!, root, epHeaderPoint(ports[i]!.x, "card"), "card-chip");
      } else {
        const offset = isTopRow ? v(0, 0.32, -1.24) : v(0, -0.58, 1.38);
        label(names[0]!, hardware.group, point.clone().add(offset), "card-chip");
      }
      label("", hardware.group, point, "note");
      return;
    }
    label(names[0]!, hardware.group, point.clone().add(v(0, 0.56, -0.1)), "name");
    label(names[1]!, hardware.group, point.clone().add(v(0, 0.14, -0.1)), "note");
  });
  const portFrames = ports.map((point) => socket(root, point, 1, 0.45));
  const extraction = ports.map((point, i) => {
    const wire = line(rowWires[i] ?? WIRE.cobalt, true);
    wire.renderOrder = 2;
    const expandedX = kind === 2 ? 3.8 : kind === 3 ? 3.5 : 3.7;
    const targetX = i ? expandedX : -expandedX;
    const end =
      kind === 0 ? v(point.x, 0.2, 0.3) : kind === 3 ? v(targetX, 0.05, 0.35) : v(targetX, -0.58, 0.4);
    connect(
      wire,
      kind === 0
        ? [point, v((point.x < 0 ? -1 : 1) * (5.3 + (i % 2) * 0.23), point.y, 1.2), end]
        : [point, v(point.x, 0.48, 0.55), v(targetX, 0.12, 0.45), end],
    );
    return wire;
  });
  label(
    ports.length === 2
      ? "8 卡主板选槽 0、3 作 2 卡组（组内卡0、卡1）"
      : `8 卡主板选前 ${ports.length} 槽（卡0–卡${ports.length - 1}）参与本例`,
    hardware.group,
    v(0, 0.3, 2.1),
    "note",
    () => !isStrategyKind(kind) && (kind !== 0 || mechanismFrame(0, progress).setup),
  );
  host.dataset.asset = "atlas-800t-a2.glb:npu×8";
  host.dataset.activeCards = String(ports.length);
  let animateContent: (p: number) => void;
  let strategy: StrategyContent | null = null;

  if (isStrategyKind(kind)) {
    strategy = mountStrategyContent(
      {
        root,
        ports,
        palette,
        getMonograph: () => mono,
        cardColors: rowColors,
        label,
        line,
        connect,
        socket,
        grid,
        paintGrid,
        matrixSlot,
        header,
        footer,
        payloads: hardware.payloads,
        chips: hardware.chips,
        hardwareGroup: hardware.group,
        boardCenters: hardware.boardCenters,
        pick,
        seek: (p: number) => onSeek?.(p),
        onTpFocusChange: options.onTpFocusChange,
        initialTpFocus: options.initialTpFocus,
        initialDpExperiment: options.initialDpExperiment,
      },
      kind,
    );
    animateContent = strategy.animate;
    footerPoint.y = strategy.camera.footerY;
  } else if (kind === 0) {
    const xs = ports.map((p) => p.x);
    const paint = (t: Grid, layer: number, role: MatrixRole, amount = 1, unfold = 1) =>
      paintGrid(t, ppActivations(layer), role, amount, unfold);
    hardware.payloads.forEach((payload) => {
      payload.visible = false;
    });
    const layerBaseGeo = new T.BoxGeometry(1.14, 0.78, 0.56);
    const layerOutlineGeo = new T.EdgesGeometry(layerBaseGeo);
    layerBaseGeo.dispose();
    const layerEdgeMats: T.LineBasicMaterial[] = [];
    const layers = Array.from({ length: 8 }, (_, i) => {
      const group = new T.Group();
      root.add(group);
      for (let depth = 0; depth < 2; depth++)
        for (let r = 0; r < 3; r++)
          for (let c = 0; c < 4; c++)
            cube(
              group,
              v((c - 1.5) * 0.28, (1 - r) * 0.25, -depth * 0.3),
              v(0.25, 0.22, 0.22),
              mono.roles.weight.fill,
            );
      const edgeMat = new T.LineBasicMaterial({
        color: mono.roles.weight.ink,
        transparent: true,
        opacity: 0.78,
        toneMapped: false,
      });
      layerEdgeMats.push(edgeMat);
      const rim = new T.LineSegments(layerOutlineGeo, edgeMat);
      rim.position.set(0, 0, -0.15);
      group.add(rim);
      label(
        `第${i}层`,
        group,
        v(0, -0.7, 0.2),
        "name",
        () => mechanismFrame(kind, progress).setup && mechanismFrame(kind, progress).split < 0.65,
      );
      label(
        `L${i}`,
        group,
        v(-0.92, 0, 0.2),
        "note",
        () => !mechanismFrame(kind, progress).setup || mechanismFrame(kind, progress).split >= 0.85,
      );
      return group;
    });
    const layerCuts = [1, 3, 5].map((i) => {
      const l = line(mono.focus, true);
      connect(l, [v((i - 3) * 1.38, -0.9, 0), v((i - 3) * 1.38, -2.65, 0)]);
      return l;
    });
    const layerSlices = PARTITIONS[0]!.groups.map((rows, g) =>
      slice(`第${rows[0]}–${rows[1]}层 → 卡${g}`, mono.roles.weight.ink),
    );
    const entryHome = v(0, -4.7, 0.5);
    const entryEnd = v(xs[0]!, 0.2, 0.3);
    const entry = grid("输入 X · 4 个 token × 8 个隐藏通道", entryHome, "input", {
      role: "input",
      axis: false,
    });
    const entryRoute = line(mono.roles.input.ink, false, 2.8);
    const entrySlot = matrixSlot(entryEnd, 0.4);
    const beforeFlow = new Set(root.children);
    const flowCaptionStart = captions.length;
    const stageResults = xs.map((x, i) =>
      grid(`卡${i}输出 · 4×8`, v(x, 0.2, 0.3), "output", { role: "output", axis: false }),
    );
    const stageSlots = xs.map((x) => matrixSlot(v(x, 0.2, 0.3), 0.4));
    const sourceHome = v(-4.5, -2.2, 0.5);
    const source = grid("本段输入 · 4×8", sourceHome, "input", { role: "input" });
    const sourceTitleCaption = captions.find((c) => c.el === source.title)!;
    const middle = grid("第一层输出 · 4×8", v(0, -2.2, 0.5), "partial", { role: "partial" });
    const result = grid("本段出口 · 4×8", v(4.5, -2.2, 0.5), "output", { role: "output" });
    const slot = matrixSlot(sourceHome);
    const extract = line(mono.outlineInk, true),
      routeA = line(mono.roles.partial.ink, false, 2.8),
      routeB = line(mono.roles.output.ink, false, 2.8),
      inputRoute = line(mono.roles.input.ink, false, 2.8),
      outputRoute = line(mono.roles.output.ink, false, 2.8);
    extract.material.opacity = 0.68;
    const routeStartA = -4.5 + defaultGridHalf,
      routeEndA = -defaultGridHalf,
      routeStartB = defaultGridHalf,
      routeEndB = 4.5 - defaultGridHalf;
    connect(routeA, [
      v(routeStartA, -2.2, 0.5),
      v(routeEndA, -2.2, 0.5),
      v(routeEndA - 0.18, -2.08, 0.5),
      v(routeEndA, -2.2, 0.5),
      v(routeEndA - 0.18, -2.32, 0.5),
    ]);
    connect(routeB, [
      v(routeStartB, -2.2, 0.5),
      v(routeEndB, -2.2, 0.5),
      v(routeEndB - 0.18, -2.08, 0.5),
      v(routeEndB, -2.2, 0.5),
      v(routeEndB - 0.18, -2.32, 0.5),
    ]);
    label("一行是一个 token 的向量 · 整张 4×8 矩阵一起传递", root, v(0, -4.3), "name");
    label("四行都显示当前数值；+1 只示意层间交接，真实层包含 attention / MLP", root, v(0, -5.0), "equation");
    const flowObjects = root.children.filter((o) => !beforeFlow.has(o));
    // Labels on root need the same visibility as their calculation objects.
    const flowLabels = captions.slice(flowCaptionStart).filter((c) => c.parent === root);
    animateContent = (p) => {
      const f = mechanismFrame(0, p);
      const intro = p / PP_SETUP;
      const entering = span(intro, 0.74, 1);
      const entryTransfer = matrixTransfer(entryHome, entryEnd, -1, 1, 0.4, entering);
      entry.group.visible = f.setup;
      entry.group.position.copy(entryTransfer.position);
      entry.group.scale.setScalar(entryTransfer.scale);
      if (f.setup) paint(entry, 0, "input", 1, f.reveal);
      entry.title.textContent = entering > 0 ? "输入 X · 4×8" : "输入 X · 4 个 token × 8 个隐藏通道";
      entrySlot.visible = f.setup && intro >= 0.72;
      (entrySlot.material as T.LineBasicMaterial).color.set(mono.emptySlot);
      entryRoute.visible = f.setup && entering > 0;
      entryRoute.material.color.set(mono.roles.input.ink);
      connect(entryRoute, entryTransfer.curve.getPoints(40));
      const open = span(f.split, 0, 0.28),
        land = span(f.split, 0.28, 1);
      const preSplitWeightFill = mono.isBasalt ? "#2C2518" : "#EFE6D5";
      const weightTargetColor = new T.Color(mono.roles.weight.fill);
      layers.forEach((layer, i) => {
        const sourcePos = v((i - 3.5) * 1.38 + (Math.floor(i / 2) - 1.5) * 0.32 * open, -1.7, 0.4);
        const destination = ports[Math.floor(i / 2)]!.clone().add(
          v(0, i % 2 === 0 ? -0.14 : -0.6, i % 2 === 0 ? 0.05 : 0.16),
        );
        layer.position.copy(sourcePos).lerp(destination, land);
        layer.position.z += Math.sin(land * Math.PI) * 3.2;
        layer.scale.setScalar(1 - 0.56 * land);
        layerEdgeMats[i]!.color.set(mono.roles.weight.ink);
        layer.children.forEach((child) => {
          if (child instanceof T.Mesh) {
            child.material.color.set(preSplitWeightFill).lerp(weightTargetColor, open);
          }
        });
      });
      layerSlices.forEach((s, g) => {
        s.group.visible = f.setup && f.split > 0;
        s.wire.material.color.set(mono.roles.weight.ink);
        const a = layers[g * 2]!.position,
          b = layers[g * 2 + 1]!.position;
        s.group.position.copy(a).lerp(b, 0.5);
        const half = (b.x - a.x) / 2 + 0.6 * (1 - 0.45 * land);
        connect(s.wire, [v(-half, -0.85, 0.2), v(-half, -1, 0.2), v(half, -1, 0.2), v(half, -0.85, 0.2)]);
        s.tagPoint.set(0, -1.38, 0.3);
      });
      layerCuts.forEach((c, g) => {
        c.material.color.set(mono.focus);
        const midpoint = (layers[g * 2 + 1]!.position.x + layers[g * 2 + 2]!.position.x) / 2;
        c.position.x = midpoint - (g * 2 - 2) * 1.38;
        c.visible = f.setup && f.split > 0 && land === 0;
      });
      flowObjects.forEach((o) => {
        o.visible = !f.setup;
      });
      flowLabels.forEach((c) => {
        c.visible = () => !mechanismFrame(0, progress).setup;
      });
      if (f.setup) {
        header.textContent =
          f.split === 0
            ? "先看全貌 · 一个请求怎样走完 8 层"
            : f.split < 1
              ? "部署模型 · 连续两层归一张卡"
              : "开始这条请求 · 卡0 接收整张输入矩阵";
        footer.textContent = "";
        return;
      }
      header.textContent =
        f.receive < 1
          ? `8 层完整结构 · 卡${f.stage} 正在接收${f.stage === 0 ? "输入矩阵 X" : `卡${f.stage - 1}的输出`}`
          : f.first < 1
            ? `8 层完整结构 · 卡${f.stage} 正在计算第${f.stage * 2}层`
            : f.second < 1
              ? `8 层完整结构 · 卡${f.stage} 正在计算第${f.stage * 2 + 1}层`
              : f.stage === 3
                ? "8 层完整结构 · 四段全部算完，输出最终 4×8 隐藏状态"
                : `8 层完整结构 · 卡${f.stage} 算完第${f.stage * 2}–${f.stage * 2 + 1}层，移交卡${f.stage + 1}`;
      footer.textContent =
        f.stage === 3 && f.second === 1
          ? "最终隐藏状态 4×8 → 出口归一化、词表打分与采样（未展开）"
          : "接收 → 第一层 → 第二层 → 下一段；同一请求依次计算";
      const previous = f.stage === 0 ? v(xs[0]!, 0.2, 0.3) : v(xs[f.stage - 1]!, 0.2, 0.3);
      const receiveTransfer = matrixTransfer(previous, sourceHome, -1, 0.4, 1, f.receive);
      source.group.position.copy(receiveTransfer.position);
      source.group.scale.setScalar(receiveTransfer.scale);
      const sourceRole: MatrixRole = f.stage === 0 ? "input" : "output";
      paint(source, f.stage * 2, sourceRole);
      if (source.outlines[1]) source.outlines[1].visible = f.stage === 0 && source.group.scale.x > 0.35;
      source.title.textContent =
        f.receive < 1 ? (f.stage === 0 ? "输入 X · 4×8" : `卡${f.stage - 1}的输出 · 4×8`) : "本段输入 · 4×8";
      sourceTitleCaption.point.x = (1 - f.receive) * 1.05;
      // The transfer crosses the earlier cards' outputs before it reaches the reading plane.
      // Keep the source identified in the heading and fade in its full caption below the tray.
      source.title.style.opacity = String(f.stage === 0 ? 1 : span(f.receive, 0.75, 0.95));
      for (const el of source.numbers) {
        el.style.opacity = String(f.stage === 0 ? 1 : span(f.receive, 0.25, 0.5));
      }
      paint(middle, f.stage * 2 + 1, "partial", f.first);
      middle.title.textContent = `第${f.stage * 2}层输出 · 各通道 +1`;
      const isFinalComplete = f.stage === 3 && f.second === 1;
      paint(result, f.stage * 2 + 2, "output", f.second);
      result.title.textContent = isFinalComplete
        ? "最终隐藏状态 · 第7层输出"
        : `第${f.stage * 2 + 1}层输出 · 各通道 +1`;
      result.group.visible = isFinalComplete || f.second !== 1 || f.local < 0.84;
      routeA.visible = f.receive === 1;
      routeA.material.color.set(mono.roles.partial.ink);
      routeA.material.opacity = f.first < 1 ? 0.95 : 0.45;
      routeB.visible = result.group.visible && f.first === 1;
      routeB.material.color.set(mono.roles.output.ink);
      routeB.material.opacity = f.second < 1 ? 0.95 : 0.45;
      slot.visible = f.receive < 1;
      (slot.material as T.LineBasicMaterial).color.set(mono.emptySlot);
      slot.material.opacity = 0.8;
      inputRoute.visible = f.receive > 0 && f.receive < 1;
      inputRoute.material.color.set(f.stage === 0 ? mono.roles.input.ink : mono.comm);
      connect(inputRoute, receiveTransfer.curve.getPoints(40));
      extract.material.color.set(mono.outlineInk);
      const currentPort = ports[f.stage]!,
        side = currentPort.x < 0 ? -5.5 : 5.5;
      connect(extract, [
        currentPort,
        v(side, currentPort.y, 1.2),
        v(side, -0.65, 1.2),
        v(0, -0.65, 0.5),
        v(0, -0.75, 0.5),
      ]);
      outputRoute.visible = f.second === 1 && f.local >= 0.84 && (isFinalComplete || f.local < 1);
      outputRoute.material.color.set(mono.roles.output.ink);
      outputRoute.material.opacity = isFinalComplete && f.local >= 0.99 ? 0.48 : 0.95;
      stageResults.forEach((t, i) => {
        t.group.visible = i < f.stage || (i === f.stage && f.second === 1 && f.local >= 0.84);
        t.title.style.visibility = i === f.stage - 1 && f.receive < 0.48 ? "hidden" : "";
        t.group.position.set(xs[i]!, 0.2, 0.3);
        t.group.scale.setScalar(0.4);
        if (t.group.visible) paint(t, i * 2 + 2, "output");
        if (i === f.stage && f.second === 1) {
          const land = span(f.local, 0.84, 1);
          const returning = matrixTransfer(result.group.position, v(xs[i]!, 0.2, 0.3), 1, 1, 0.4, land);
          t.group.position.copy(returning.position);
          t.group.scale.setScalar(returning.scale);
          connect(outputRoute, returning.curve.getPoints(40));
        }
        stageSlots[i]!.visible = i === f.stage && f.second === 1 && f.local >= 0.82;
        (stageSlots[i]!.material as T.LineBasicMaterial).color.set(mono.emptySlot);
        stageSlots[i]!.material.opacity = 0.7;
      });
    };
  } else {
    // SP (1), PCP (2), and DCP (3) are migrated to 2D DOM/SVG scenes in scenes-2d/.
    animateContent = () => {};
  }
  const projected = new T.Vector3();
  const render = () => {
    if (managed.isDisposed()) return;
    const started = performance.now();
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
    const shown: Caption[] = [];
    for (const caption of captions) {
      let visible = caption.visible();
      for (let p: T.Object3D | null = caption.parent; p; p = p.parent) visible &&= p.visible;
      if (caption.el.hidden !== !visible) caption.el.hidden = !visible;
      if (visible) shown.push(caption);
    }
    for (const caption of shown) {
      if (!caption.isValue && caption.el !== header && caption.el !== footer) {
        const text = caption.el.textContent ?? "";
        if (caption.halfWidth === undefined || caption.textCache !== text) {
          caption.textCache = text;
          caption.halfWidth = caption.el.offsetWidth / 2;
        }
      }
    }
    const nativeDpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const snapPx = (px: number) => (nativeDpr < 1.5 ? String(Math.round(px)) : px.toFixed(1));
    const applyTransform = (caption: Caption, xPx: number, yPx: number) => {
      const next = `translate3d(${snapPx(xPx)}px, ${snapPx(yPx)}px, 0) translate(-50%, -50%)`;
      if (caption.lastTransform !== next) {
        caption.lastTransform = next;
        caption.el.style.transform = next;
      }
    };
    for (const caption of shown) {
      if (caption.el === header) {
        // EP needs a separate row for the two server labels above the 16 card IDs.
        applyTransform(caption, width * 0.5, kind === EP_KIND ? 18 : 32);
        continue;
      }
      projected.copy(caption.point);
      caption.parent.localToWorld(projected);
      projected.project(camera);
      if (caption.el === footer) {
        applyTransform(caption, width * 0.5, Math.min(height - 34, ((1 - projected.y) * height) / 2));
        continue;
      }
      const rawLeft = ((projected.x + 1) * width) / 2;
      const pad = caption.isValue ? 0 : Math.min(width / 2, (caption.halfWidth ?? 0) + 8);
      const clampedLeft = caption.isValue ? rawLeft : Math.max(pad, Math.min(width - pad, rawLeft));
      applyTransform(caption, clampedLeft, ((1 - projected.y) * height) / 2);
    }
    host.dataset.drawCalls = String(renderer.info.render.calls);
    host.dataset.triangles = String(renderer.info.render.triangles);
    host.dataset.renderMs = (performance.now() - started).toFixed(2);
  };
  const animate = (p: number) => {
    progress = p;
    animateContent(p);
    const frame = mechanismFrame(kind, p);
    hardware.chips.forEach((chip, i) => {
      const lit = strategy ? strategy.glow(i, p) : !(kind === 0 && frame.stage !== i);
      const accentColor = strategy?.glowColor?.(i, p) ?? mono.roles.output.ink;
      const chipKey = `${lit ? 1 : 0}:${accentColor}:${rawPalette.isBasalt ? 1 : 0}`;
      if (chip.userData.chipKey !== chipKey) {
        chip.userData.chipKey = chipKey;
        chip.material.color.set(lit ? accentColor : mono.outlineInk);
        chip.material.emissive.set(lit ? accentColor : "#000000");
        chip.material.emissiveIntensity = lit ? 0.22 : 0;
        chip.material.opacity = lit ? 0.28 : 0.08;
      }
      portFrames[i]!.visible = !strategy && (kind !== 0 || (!frame.setup && frame.stage === i));
      portFrames[i]!.material.opacity = 0.5;
      extraction[i]!.visible = false;
    });
    host.dataset.step = String(kind);
    host.dataset.phase = String(mechanismFrame(kind, p).phase);
    host.dataset.progress = p.toFixed(3);
    host.dataset.result =
      p === 1 && strategy
        ? strategy.result
        : p === 1 && kind === 0
          ? ppActivations(8)[3]!.slice(0, 2).join(",")
          : "pending";
    if (strategy?.assignments !== undefined) {
      host.dataset.assignments = strategy.assignments;
    }
    render();
  };
  const reset = () => {
    // 10 deg off face-on (within Round 2 8–12 deg matrix reading envelope).
    const targetY = strategy ? strategy.camera.targetY : kind === 0 ? 0 : -0.7;
    camera.position.set(1.05, targetY + (kind === 0 ? 4.4 : 4.35), 25);
    controls.target.set(0, targetY, 0);
    controls.update();
    render();
  };
  managed.setResizeHandler((nextWidth, nextHeight) => {
    width = nextWidth;
    height = nextHeight;
    for (const caption of captions) {
      caption.halfWidth = undefined;
      caption.lastTransform = undefined;
    }
    const base = strategy ? strategy.camera.half : kind === 0 ? 6.1 : 7.6;
    syncOrthoFrustum(camera, width, height, Math.max(base, (8 * height) / width));
    renderer.setSize(width, height);
    animate(progress);
  });
  managed.onTheme((nextPalette) => {
    rawPalette = nextPalette;
    mono = getMonographPalette(rawPalette.isBasalt);
    scene.background = new T.Color(mono.paper);
    renderer.setClearColor(mono.paper, 1);
    palette.data = mono.roles.input.fill;
    palette.weight = mono.roles.weight.fill;
    palette.result = mono.roles.output.fill;
    hardware.updateTheme(rawPalette.isBasalt);
    for (const pf of portFrames) (pf.material as T.LineBasicMaterial).color.set(mono.emptySlot);
    if (isPP) {
      const halo = ppLabelHalo();
      for (const cap of captions) {
        if (!cap.isValue) cap.el.style.textShadow = halo;
      }
    }
    animate(progress);
  });
  controls.addEventListener("change", render);
  const unbindPick = bindPointerPick({
    domElement: renderer.domElement,
    camera,
    targets: pickTargets,
    isDisposed: managed.isDisposed,
    idleCursor: "grab",
  });
  host.dataset.mechanism = ["PP", "SP", "PCP", "DCP", undefined, "TP", "DP", "EP"][kind]!;
  reset();
  managed.syncSize();
  return {
    update() {},
    animate,
    reset,
    setGpuTier: managed.setGpuTier,
    setTpFocus(cell: TpCellSelection) {
      strategy?.setTpFocus?.(cell);
      animate(progress);
    },
    setDpExperiment(exp: DpExperiment) {
      strategy?.setDpExperiment?.(exp);
      animate(progress);
    },
    dispose() {
      unbindPick();
      hardware.group.removeFromParent();
      hardware.dispose();
      managed.dispose({
        controls,
        extraResources: [epTileGeometry, socketGeometry],
      });
      overlay.remove();
    },
  };
}
