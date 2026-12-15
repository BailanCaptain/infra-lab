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
  CP_FOCUS,
  CP_TOKENS,
  cpReadFrame,
  DCP_EXAMPLE,
  DCP_QUERY,
  dcpChannels,
  dcpKeyVector,
  dcpMergeFrame,
  dcpValueVector,
  gridWriteProgress,
  mechanismFrame,
  PARTITIONS,
  PCP_EXAMPLE,
  PCP_QUERIES,
  PP_SETUP,
  pcpMotion,
  ppActivations,
  SP_NORMALIZED,
  SP_PARTIALS,
  SP_PROJECTED,
  SP_RMS,
  SP_SUM,
  SP_TOKENS,
  SP_WEIGHT_COLUMNS,
  span,
  spNormalization,
  spProjection,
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
const MINERAL = { cobalt: "#3658D8", coral: "#965600", jade: "#08786F", iris: "#8036A7" };
const WIRE = { cobalt: "#3658D8", coral: "#965600", jade: "#08786F", iris: "#8036A7" };
const rowColors = ["#A63860", "#965600", "#596577", "#08786F"];
const rowWires = ["#A63860", "#965600", "#596577", "#08786F"];
const SUB = "₀₁₂₃";
type Tensor = {
  group: T.Group;
  cells: T.Mesh<T.BoxGeometry, T.MeshBasicMaterial>[];
  numbers: HTMLElement[];
  title: HTMLElement;
  color: string;
};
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
  const tensor = (
    name: string,
    values: (number | string)[],
    point: T.Vector3,
    color: string,
    size = 0.78,
  ): Tensor => {
    const group = new T.Group();
    group.position.copy(point);
    root.add(group);
    const cells: Tensor["cells"] = [],
      numbers: HTMLElement[] = [];
    values.forEach((value, i) => {
      const cell = cube(
        group,
        v((i - (values.length - 1) / 2) * (size + 0.045), 0),
        v(size * 0.93, size * 0.64, 0.18),
        color,
      );
      cells.push(cell);
      numbers.push(
        label(
          String(value),
          cell,
          v(0, 0, 0.515),
          size < 0.5 ? "value small" : "value",
          () => group.visible && cell.material.opacity > 0.5,
        ),
      );
    });
    const title = label(
      name,
      group,
      v(0, size * 0.5 + 0.23, 0.22),
      size < 0.5 ? "name small" : "name",
      () => group.visible,
    );
    const out: Tensor = { group, cells, numbers, title, color };
    set(out, values, color, 1);
    return out;
  };
  const rowTitle = (t: Tensor) => {
    const c = captions.find((c) => c.el === t.title)!;
    c.point.set(-t.cells.length * 0.42 - 0.55, 0, 0.3);
  };
  const paper = new T.Color(rawPalette.paper);
  const pulseAnchor = new T.Color(WIRE.jade);
  const pulseCell = (cell: T.Mesh<T.BoxGeometry, T.MeshBasicMaterial>, active = false, opacity?: number) => {
    if (opacity !== undefined) cell.material.opacity = opacity;
    const shaded = cell.userData.shadedColor as T.Color | undefined;
    if (shaded) {
      cell.material.color.copy(shaded);
      if (active) cell.material.color.lerp(pulseAnchor, 0.22);
    }
    cell.scale.z = active ? 0.24 : 0.16;
  };
  const set = (t: Tensor, values: (number | string)[], color?: string, opacity = 1) => {
    if (color) t.color = color;
    const baseFill = new T.Color(t.color).lerp(paper, rawPalette.isBasalt ? 0.72 : 0.84);
    t.cells.forEach((cell, i) => {
      const val = values[i] ?? "";
      if (val === "") cell.material.color.set(mono.paper);
      else if (val === "遮蔽") cell.material.color.set(mono.roles.pad.fill);
      else cell.material.color.copy(baseFill);
      cell.userData.shadedColor = cell.material.color.clone();
      cell.material.opacity = opacity;
      const numEl = t.numbers[i]!;
      numEl.textContent = val === "" ? "" : formatMathNumber(val);
      numEl.dataset.zero = val === 0 || val === "遮蔽" ? "true" : "false";
    });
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
  const outsideRoute = (a: T.Vector3, b: T.Vector3, side: number) =>
    new T.CatmullRomCurve3(
      [a, v(side * 6.1, a.y, 0.8), v(side * 6.1, b.y, 0.8), b],
      false,
      "catmullrom",
      0.1,
    );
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
  const bracketLines: Line2[] = [];
  const bracketColor = () => (rawPalette.isBasalt ? "#869a92" : "#2c3836");
  // A shallow open bracket preserves the matrix boundary without a backplate hiding cells.
  const bracket = (x: number, top: number, bottom: number, halfWidth: number, _color: string) => {
    const stroke = bracketColor();
    const width = 2.05;
    const tick = 0.21;
    const left = line(stroke, false, width),
      right = line(stroke, false, width);
    bracketLines.push(left, right);
    connect(left, [
      v(x - halfWidth + tick, top, 0.22),
      v(x - halfWidth, top, 0.22),
      v(x - halfWidth, bottom, 0.22),
      v(x - halfWidth + tick, bottom, 0.22),
    ]);
    connect(right, [
      v(x + halfWidth - tick, top, 0.22),
      v(x + halfWidth, top, 0.22),
      v(x + halfWidth, bottom, 0.22),
      v(x + halfWidth - tick, bottom, 0.22),
    ]);
    return [left, right];
  };
  const cut = (x: number, y: number, halfWidth: number) => {
    const l = line(WIRE.coral, true);
    connect(l, [
      v(x - halfWidth, y, -0.12),
      v(x + halfWidth, y, -0.12),
      v(x + halfWidth, y, 0.7),
      v(x - halfWidth, y, 0.7),
      v(x - halfWidth, y, -0.12),
    ]);
    return l;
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
  const cardStates = hardware.points.map((point, i) => {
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
      return label("", hardware.group, point, "note");
    }
    label(names[0]!, hardware.group, point.clone().add(v(0, 0.56, -0.1)), "name");
    return label(names[1]!, hardware.group, point.clone().add(v(0, 0.14, -0.1)), "note");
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
    const layerOutlineGeo = new T.EdgesGeometry(new T.BoxGeometry(1.14, 0.78, 0.56));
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
  } else if (kind === 1) {
    const xs = [-3.7, 3.7];
    const rowStretch = 1.25;
    const projectionY = -5.55;
    const emptyRow = () => Array(PARTITIONS[1]!.columns).fill("");
    const channelIndices = [0, 1, 2, 3];
    const rowName = (r: number) => `${SP_TOKENS[r]} t${r}`;
    const sequence = SP_TOKENS.map((token, r) => {
      const t = tensor(token, ["·", "·", "·", "·"], v(0, -0.95 - r * 0.7, 0.35), palette.data);
      rowTitle(t);
      t.group.scale.x = rowStretch;
      return t;
    });
    label("完整序列 · 4 行 × 4 通道", root, v(0, -0.25, 0.4), "name", () => {
      const f = mechanismFrame(kind, progress);
      return f.phase === 0 && f.local < 0.4;
    });
    const matrixNames = xs.map((x, i) => label(`卡${i} · 部分和 [4,4]`, root, v(x, -0.25, 0.4), "name"));
    const shapeLabels = xs.map((x) =>
      label(
        "H=4 通道 →",
        root,
        v(x, -3.9, 0.4),
        "note",
        () => ![1, 4].includes(mechanismFrame(kind, progress).phase),
      ),
    );
    const cuts = xs.map((x) => cut(x, -2.05, 2.2));
    const frames = xs.map((x) => bracket(x, -0.65, -4, 2.2, "#2c3836"));
    const rowSlices = xs.map(() => [0, 1].map((g) => slice(`卡${g}负责`, rowWires[g]!)));
    const cardActivations = ports.map((port, g) => {
      const mini = grid("", v(port.x, 0.44, 0.36), rowColors[g]!, {
        rows: 4,
        cols: 4,
        rowNames: [],
        axis: false,
        focusRow: -1,
      });
      mini.group.scale.setScalar(0.38);
      return mini;
    });
    const pos = (g: number, r: number) => {
      const f = mechanismFrame(kind, progress);
      const compact = f.phase === 2 ? span(f.local, 0, 0.2) : f.phase === 3 ? 1 - span(f.local, 0, 0.15) : 0;
      const gap =
        f.phase === 0
          ? f.split * 0.55
          : f.phase === 1
            ? 0.55
            : f.phase === 4
              ? 0.55 * (1 - span(f.local, 0, 0.08))
              : 0.55 * (1 - compact);
      return v(
        xs[g]! - (f.phase === 4 ? 0.85 * span(f.local, 0, 0.08) : 0),
        -0.95 - r * 0.7 + (Math.floor(r / 2) === g ? g * 1.4 * compact : 0) - (r >= 2 ? gap : 0),
        0.35,
      );
    };
    const rows = xs.map((_, g) =>
      SP_PARTIALS[g]!.map((values, r) =>
        tensor(rowName(r), values, pos(g, r), rowColors[Math.floor(r / 2)]!),
      ),
    );
    rows.flat().forEach((t) => {
      rowTitle(t);
      t.group.scale.x = rowStretch;
    });
    const slots = xs.map((_, g) => SP_PARTIALS[g]!.map((_, r) => socket(root, pos(g, r), 4)));
    slots.flat().forEach((slot) => {
      slot.scale.x *= rowStretch;
    });
    const routes = Array.from({ length: 4 }, (_, r) => line(rowWires[Math.floor(r / 2)]!, false, 2.8));
    const arriving = SP_SUM.map((_, r) =>
      tensor(
        `t${r} · 接收`,
        SP_PARTIALS[1 - Math.floor(r / 2)]![r]!,
        pos(1 - Math.floor(r / 2), r),
        rowColors[Math.floor(r / 2)]!,
      ),
    );
    const norms = xs.map((x, g) => {
      const input = tensor("", emptyRow(), v(x, -3.2, 0.7), rowColors[g]!);
      const result = tensor("", emptyRow(), v(x, -4.8, 0.7), MINERAL.jade);
      [input, result].forEach((t) => {
        t.group.scale.x = rowStretch;
      });
      captions.find((c) => c.el === result.title)!.point.set(0, -0.62, 0.3);
      const divisor = label("", root, v(x, -4.02, 0.7), "operator", () => {
        const n = spNormalization(progress);
        return n.enabled && n.landed === 1 && n.written[n.rows[g]!]! < 1;
      });
      const take = line(rowWires[g]!, true),
        write = line(WIRE.jade, false, 2.8);
      const channels = channelIndices.map(() => line(rowWires[g]!, false, 2.8));
      return { input, result, divisor, take, write, channels };
    });
    const sum = tensor("逐通道相加", emptyRow(), v(4.8, -5.15, 0.6), palette.result);
    sum.group.scale.x = rowStretch;
    arriving.forEach((tensor) => {
      tensor.group.scale.x = rowStretch;
    });
    const operandsLanded = () => {
      const frame = mechanismFrame(kind, progress);
      const rowProgress = (frame.local * 4) % 1;
      return frame.phase === 1 && rowProgress >= 0.45 && rowProgress < 0.85;
    };
    label("+", root, v(-2.4, -5.15, 0.6), "operator", operandsLanded);
    label("=", root, v(2.4, -5.15, 0.6), "operator", operandsLanded);
    const sumRoute = line(WIRE.jade, false, 2.8);
    const projections = xs.map((x, g) => {
      const weight = tensor(
        `权重列 ${g}`,
        SP_WEIGHT_COLUMNS[g]!,
        v(x - 1.45, projectionY, 0.5),
        palette.weight,
        0.56,
      );
      const products = tensor("逐项乘积", emptyRow(), v(x, projectionY, 1.1), rowColors[g]!, 0.56);
      // Leave room for decimal values without shrinking the label font.
      [weight, products].forEach((t) => {
        t.group.scale.x = 1.35;
      });
      [weight, products].forEach((t) => {
        t.cells.forEach((cell, c) => {
          cell.position.set(0, 1.02 - c * 0.68, 0);
        });
        captions.find((c) => c.el === t.title)!.point.set(0, -1.65, 0.35);
      });
      const output = Array.from({ length: 4 }, (_, r) =>
        tensor("", [""], v(x + 1.8, pos(g, r).y, 0.4), rowColors[Math.floor(r / 2)]!, 0.8),
      );
      const name = label(
        `输出列 ${g}`,
        root,
        v(x + 1.8, -0.25),
        "note",
        () => spProjection(progress).enabled,
      );
      const slots = output.map((t) => socket(root, t.group.position, 1, 0.8));
      const inputRoute = line(rowWires[g]!, false, 2.8),
        writeRoute = line(WIRE.jade, false, 2.8);
      const result = tensor("", [""], v(x + 1.8, projectionY, 0.5), palette.result, 0.8);
      channelIndices.forEach((c) => {
        label(
          "×",
          root,
          v(x - 0.72, projectionY + 1.02 - c * 0.68, 0.5),
          "operator",
          () =>
            spProjection(progress).enabled &&
            spProjection(progress).landed === 1 &&
            spProjection(progress).multiplied < 1,
        );
      });
      label(
        "+",
        root,
        v(x + 0.95, projectionY, 1.5),
        "operator",
        () =>
          spProjection(progress).enabled &&
          spProjection(progress).multiplied === 1 &&
          spProjection(progress).written[spProjection(progress).row]! < 1,
      );
      const sumLines = channelIndices.map(() => line(WIRE.jade, false, 2.8));
      const extraction = line(WIRE.coral, true);
      connect(extraction, [
        ports[g]!,
        v(g ? 6.8 : -6.8, ports[g]!.y, 1.4),
        v(g ? 6.8 : -6.8, projectionY + 1.45, 1.4),
        v(x - 1.45, projectionY + 1.45, 0.5),
        v(x - 1.45, projectionY + 1.22, 0.5),
      ]);
      return { weight, products, output, name, slots, inputRoute, writeRoute, result, extraction, sumLines };
    });
    const finalOutput = SP_PROJECTED.map((row, r) => {
      const out = tensor(
        SP_TOKENS[r]!,
        row.map((n) => +n.toFixed(2)),
        v(0, -1.15 - r * 0.7, 0.6),
        palette.result,
        0.8,
      );
      rowTitle(out);
      return out;
    });
    label("输出对照：4 行 × 2 通道", root, v(0, -0.35, 0.6), "name", () => progress >= 0.963);
    animateContent = (p) => {
      const f = mechanismFrame(kind, p),
        phase = f.phase;
      const local = phase === 3 ? Math.max(0, (f.local - 0.18) / 0.82) : f.local;
      const norm = spNormalization(p);
      const introducing = phase === 0 && f.local < 0.4;
      const unfold = phase === 0 ? span(f.local, 0.4, 0.62) : 1;
      const intro = 1;
      sequence.forEach((t, r) => {
        t.group.visible = introducing;
        t.cells.forEach((cell, c) => {
          const written = gridWriteProgress(intro, r, c, t.cells.length);
          pulseCell(cell, false, 0.15 + 0.85 * written);
          cell.position.z = 0.2 * Math.sin(written * Math.PI);
        });
      });
      cuts.forEach((c) => {
        c.visible = phase <= 1 && unfold === 1;
        c.material.opacity = phase === 0 ? 0.2 + f.split * 0.7 : 0.4;
      });
      const allGathered = phase > 3 || (phase === 3 && f.local >= 0.18 && local * 4 >= 3.65);
      const gatheredOnCard = (g: number) =>
        2 +
        [0, 1, 2, 3].filter((r) => Math.floor(r / 2) !== g && f.local >= 0.18 && local * 4 >= r + 0.65)
          .length;
      matrixNames.forEach((name, g) => {
        name.style.visibility = introducing || unfold < 0.5 ? "hidden" : "";
        const slotNum = g ? 3 : 0;
        const held = gatheredOnCard(g);
        name.textContent = `卡${g}（槽${slotNum}）· ${
          phase < 2
            ? "同四行的不同贡献 [4,4]"
            : phase === 2
              ? "本卡仅存 [2,4] 激活（省 1/2）"
              : phase === 3
                ? f.local < 0.18
                  ? "本卡 [2,4] · 留出待收空槽"
                  : held < 4
                    ? `All-Gather 补齐中（${held}/4 行）`
                    : "已收齐归一化激活 [4,4]"
                : "输入 [4,4]"
        }`;
      });
      cardActivations.forEach((mini, g) => {
        mini.group.visible = !introducing && unfold > 0.5 && p < 0.963;
        const cardRows = [0, 1, 2, 3].map((r) => {
          const own = Math.floor(r / 2) === g;
          if (phase === 0) return SP_PARTIALS[g]![r]!;
          if (phase === 1) return local * 4 >= r + 1 ? (own ? SP_SUM[r]! : emptyRow()) : SP_PARTIALS[g]![r]!;
          if (phase === 2) return own ? (norm.written[r] === 1 ? SP_NORMALIZED[r]! : SP_SUM[r]!) : emptyRow();
          if (phase === 3)
            return own || (f.local >= 0.18 && local * 4 >= r + 0.65) ? SP_NORMALIZED[r]! : emptyRow();
          return SP_NORMALIZED[r]!;
        });
        paintGrid(mini, cardRows, (r) => rowColors[Math.floor(r / 2)]!, 1, 1, -1);
        cardStates[g]!.textContent =
          phase < 2
            ? `权重 W${g} · 暂存部分和 4×4`
            : phase === 2
              ? `权重 W${g} · 本卡激活 2×4（省 1/2）`
              : phase === 3
                ? `权重 W${g} · 激活 ${gatheredOnCard(g)}/4 行`
                : `权重 W${g} · 输入 4×4`;
      });
      rowSlices.forEach((slices, card) => {
        slices.forEach((s, g) => {
          s.group.visible = (phase <= 1 && unfold === 1) || (phase === 2 && card === g);
          const a = pos(card, g * 2),
            b = pos(card, g * 2 + 1);
          s.group.position.copy(a).lerp(b, 0.5);
          const half = (a.y - b.y) / 2 + 0.29;
          connect(s.wire, [v(2.08, half, 0.3), v(2.25, half, 0.3), v(2.25, -half, 0.3), v(2.08, -half, 0.3)]);
          if (phase === 2) s.tagPoint.set(0, -half - 0.32, 0.35);
          else s.tagPoint.set(2.74, 0, 0.3);
        });
      });
      frames.forEach((pair, g) => {
        pair.forEach((l) => {
          l.visible = !introducing && unfold === 1;
          l.scale.y =
            phase === 2
              ? 1 - span(f.local, 0, 0.2) * 0.48
              : phase === 3
                ? 0.52 + span(f.local, 0, 0.15) * 0.48
                : 1;
          l.position.y = -0.65 * (1 - l.scale.y);
          l.position.x = phase === 4 ? -0.85 * span(f.local, 0, 0.08) : 0;
          l.material.color.set(phase === 2 ? rowWires[g]! : bracketColor());
        });
      });
      shapeLabels.forEach((l) => {
        l.textContent = phase === 2 ? "仅存本卡两行 × 四通道" : "一行一个 token · 四列是四个通道 →";
        captions.find((c) => c.el === l)!.point.y = -4.3;
        l.style.visibility = introducing || unfold < 1 || phase === 2 || phase === 3 ? "hidden" : "";
      });
      sum.group.visible = false;
      sumRoute.visible = false;
      const gatherRowIdx = Math.min(3, Math.floor(local * 4));
      header.textContent = [
        introducing ? "完整序列：每个 token 对应一整行激活" : "TP 产生两份贡献 · SP 再按行相加并分工",
        "Reduce-Scatter · 同位置相加，每卡只留自己的两行",
        "本地 RMSNorm · 每卡只保留并计算 2×4（省 1/2 激活）",
        f.local < 0.18
          ? "All-Gather 准备 · 亮出待接收空槽（当前每卡仍存 2×4）"
          : allGathered
            ? "All-Gather 完成 · 两卡均已收齐 4×4 归一化激活"
            : `All-Gather 进行中 · 复制“${SP_TOKENS[gatherRowIdx]}”到另一卡，不做相加`,
        "同一份输入 × 本卡权重列 · 输出各占一列",
      ][phase]!;
      footer.textContent = [
        "示意分词：今天 / 天气 / 很 / 好 · 切在行间，每个 token 的四个通道一起保留",
        "先接收另一份部分和，再相加；非本卡负责的临时位置随即释放",
        "γ=1，忽略 ε 与残差；这一段零跨卡通信，每卡只占 1/2 激活显存",
        f.local < 0.18
          ? "准备跨卡复制：本卡保留自己的 2 行，等待接收对方 2 行"
          : allGathered
            ? "每卡重新持有完整 4 行 → 交给下一列并行投影"
            : "逐行复制补齐缺行，尚未收齐全部 4 行",
        p >= 0.999
          ? "两列并排对照 · 仍分别存于卡0、卡1，未额外通信"
          : "输入行不改变；两卡的输出列一起组成下一份激活，不再相加",
      ][phase]!;
      captions.find((c) => c.el === footer)!.point.y = phase === 4 ? -8.15 : -6.1;
      for (let r = 0; r < 4; r++) {
        const owner = Math.floor(r / 2),
          other = 1 - owner;
        const localRow = Math.max(0, Math.min(1, local * 4 - r));
        const travel = span(localRow, phase === 1 ? 0.12 : 0, phase === 1 ? 0.45 : 0.65);
        const destination = phase === 1 ? owner : other;
        const origin = phase === 1 ? other : owner;
        const a = pos(origin, r),
          b = phase === 1 ? v(0, -5.15, 0.6) : pos(destination, r);
        const packet = arriving[r]!;
        packet.group.visible =
          (phase === 1 || phase === 3) && local * 4 >= r && local * 4 < r + (phase === 1 ? 0.85 : 1);
        if (phase === 3 && f.local < 0.18) packet.group.visible = false;
        const curve = phase === 1 ? outsideRoute(a, b, origin === 0 ? -1 : 1) : new T.LineCurve3(a, b);
        packet.group.position.copy(curve.getPoint(travel));
        if (phase === 3 && travel === 1) packet.group.visible = false;
        set(packet, phase === 1 ? SP_PARTIALS[other]![r]! : SP_NORMALIZED[r]!);
        // AllGather copies a retained row: keep names at its ports, not across the source cells.
        packet.title.textContent = phase === 1 && travel > 0.06 ? `卡${other} · ${rowName(r)}` : "";
        packet.numbers.forEach((el) => {
          el.style.opacity = String(phase === 3 ? span(travel, 0.44, 0.5) : 1);
        });
        const packetCaption = captions.find((c) => c.el === packet.title)!;
        packetCaption.point.set(-2.5, 0, 0.3);
        if (phase === 1) packetCaption.point.lerp(v(0, 0.65, 0.3), travel);
        const l = routes[r]!;
        l.visible = packet.group.visible && travel < 1;
        connect(l, curve.getPoints(32));
        for (let g = 0; g < 2; g++) {
          const t = rows[g]![r]!;
          t.group.position.copy(pos(g, r));
          // These are different TP contributions, not two copies of the completed activation.
          // Reveal them in separate lanes so their numeric rows never pass through one another.
          if (phase === 0) t.group.position.x *= 0.86 + 0.14 * unfold;
          rowTitle(t);
          // During copying, keep card 1's row names outside the communication corridor.
          captions.find((c) => c.el === t.title)!.point.x = phase === 3 && g === 1 ? 2.45 : -2.45;
          t.group.visible = !introducing;
          t.title.textContent =
            (phase === 0 && unfold < 0.5) || (phase === 2 && g !== owner) ? "" : rowName(r);
          if (phase === 2 && g !== owner) t.group.visible = false;
          if (phase === 3 && f.local < 0.15 && g !== owner) t.group.visible = false;
          let vals: (number | string)[] = SP_PARTIALS[g]![r]!,
            opacity = phase === 0 ? unfold : 1;
          if (phase === 1) {
            if (local * 4 >= r + 1) vals = g === owner ? SP_SUM[r]! : emptyRow();
            if (g === other && local * 4 >= r) {
              vals = emptyRow();
              opacity = 0.15;
              t.title.textContent = "";
            }
            if (g === owner && local * 4 >= r && local * 4 < r + 1) {
              t.title.textContent = `卡${owner} · ${rowName(r)}`;
              captions.find((c) => c.el === t.title)!.point.lerp(v(0, 0.65, 0.3), span(localRow, 0, 0.18));
              t.group.position.copy(
                outsideRoute(pos(g, r), v(-4.8, -5.15, 0.6), g === 0 ? -1 : 1).getPoint(
                  span(localRow, 0, 0.18),
                ),
              );
              t.group.visible = localRow < 0.85;
              sum.group.visible = localRow >= 0.62;
              const returnRoute = outsideRoute(pos(owner, r), v(4.8, -5.15, 0.6), owner === 0 ? -1 : 1);
              sum.group.position.copy(returnRoute.getPoint(1 - span(localRow, 0.85, 1)));
              set(sum, SP_SUM[r]!, rowColors[Math.floor(r / 2)]!);
              sum.title.textContent = localRow < 0.85 ? `合齐 → 卡${owner}` : "";
              rowTitle(sum);
              captions
                .find((c) => c.el === sum.title)!
                .point.copy(v(0, 0.65, 0.3))
                .lerp(v(-2.5, 0, 0.3), span(localRow, 0.85, 1));
              sumRoute.visible = localRow >= 0.85;
              connect(sumRoute, returnRoute.getPoints(36));
            }
          }
          if (phase >= 2) {
            if (g === owner) {
              vals = norm.written[r] === 1 ? SP_NORMALIZED[r]! : SP_SUM[r]!;
              if (norm.enabled && norm.rows[g] === r && norm.local >= 0.04 && norm.written[r]! < 1)
                opacity = 0.18;
            } else {
              vals = phase > 3 || (phase === 3 && local * 4 >= r + 0.65) ? SP_NORMALIZED[r]! : emptyRow();
              opacity = vals[0] === "" ? 0.13 : 1;
              if (vals[0] === "") {
                t.title.textContent =
                  phase === 3 && f.local >= 0.18 && local * 4 >= r && local * 4 < r + 1 ? rowName(r) : "";
              }
            }
          }
          set(t, vals, undefined, opacity);
          slots[g]![r]!.material.opacity =
            g === destination && (phase === 1 || phase === 3) && local * 4 >= r && local * 4 < r + 1
              ? 0.95
              : 0.16;
          slots[g]![r]!.position.copy(pos(g, r));
          slots[g]![r]!.visible =
            g === destination &&
            (phase === 1 || (phase === 3 && f.local >= 0.18)) &&
            local * 4 >= r &&
            local * 4 < r + 1;
          if (norm.enabled && norm.rows[g] === r && norm.written[r]! < 1) {
            slots[g]![r]!.visible = true;
            slots[g]![r]!.material.opacity = 0.85;
          }
        }
      }
      norms.forEach((n, g) => {
        const r = norm.rows[g]!,
          live = norm.enabled && norm.local >= 0.04 && norm.written[r]! < 1;
        const home = pos(g, r),
          bench = v(xs[g]!, -3.2, 0.7);
        const route = new T.CubicBezierCurve3(
          home,
          v(xs[g]! + (g ? 2.6 : -2.6), home.y, 1.1),
          v(xs[g]! + (g ? 2.6 : -2.6), -3.2, 1.1),
          bench,
        );
        n.input.group.visible = live;
        n.input.group.position.copy(route.getPoint(norm.landed));
        n.input.title.textContent = norm.landed === 1 && norm.written[r] === 0 ? `${rowName(r)} · 原值` : "";
        n.input.numbers.forEach((el) => {
          el.style.opacity = String(span(norm.landed, 0.1, 0.3));
        });
        set(n.input, SP_SUM[r]!);
        n.take.visible = live;
        connect(n.take, route.getPoints(32));
        n.divisor.textContent = `÷ RMS ${SP_RMS[r]}`;
        const resultHome = v(xs[g]!, -4.8, 0.7),
          written = norm.written[r]!;
        const back = new T.CubicBezierCurve3(
          resultHome,
          v(xs[g]! + (g ? 2.6 : -2.6), -4.8, 1.1),
          v(xs[g]! + (g ? 2.6 : -2.6), home.y, 1.1),
          home,
        );
        n.result.group.visible = live && norm.divided === 1;
        n.result.group.position.copy(back.getPoint(written));
        n.result.title.textContent = written === 0 ? `${rowName(r)} · 归一化后` : "";
        set(n.result, SP_NORMALIZED[r]!);
        n.write.visible = n.result.group.visible && written > 0;
        connect(n.write, back.getPoints(32));
        n.channels.forEach((l, c) => {
          l.visible = live && norm.landed === 1 && written === 0;
          const x = xs[g]! + (c - 1.5) * 0.825 * rowStretch;
          connect(l, [v(x, -3.5, 0.7), v(x, -4.5, 0.7)]);
        });
      });
      const projection = spProjection(p);
      const reveal = phase === 4 ? span(f.local, 0.78, 0.98) : 0;
      finalOutput.forEach((out, r) => {
        out.group.visible = reveal > 0;
        out.cells.forEach((cell, g) => {
          const from = projections[g]!.output[r]!.group.position.clone().sub(out.group.position);
          cell.position.copy(from).lerp(v((g - 0.5) * 0.845, 0, 0), reveal);
        });
        out.title.textContent = reveal === 1 ? SP_TOKENS[r]! : "";
      });
      projections.forEach((item, g) => {
        const { row, local, landed, multiplied, written, enabled } = projection;
        [item.weight.group, item.products.group, item.extraction].forEach((o) => {
          o.visible = enabled && written[row]! < 1;
        });
        item.output.forEach((out, r) => {
          out.group.position.y = pos(g, r).y;
          item.slots[r]!.position.copy(out.group.position);
          out.group.visible = enabled && written[r] === 1 && reveal === 0;
          set(out, [+SP_PROJECTED[r]![g]!.toFixed(2)]);
          item.slots[r]!.visible = enabled && row === r && written[r]! < 1;
          item.slots[r]!.material.opacity = 0.8;
        });
        rows[g]!.forEach((t, r) => {
          t.cells.forEach((c) => {
            pulseCell(c, enabled && r === row);
          });
        });
        const start = pos(g, row),
          end = v(xs[g]!, projectionY, 1.1);
        const path = new T.CubicBezierCurve3(
          start,
          v(xs[g]! + 4.2, start.y, 1.1),
          v(xs[g]! + 4.2, projectionY, 1.1),
          end,
        );
        item.products.group.position.copy(path.getPoint(landed));
        item.products.group.visible = enabled && local >= 0.1 && written[row]! < 1;
        // Keep the copy's labels off the retained matrix until it clears the source row.
        item.products.numbers.forEach((el) => {
          el.style.opacity = String(span(landed, 0.55, 0.75));
        });
        const fold = span(landed, 0.75, 1);
        item.products.cells.forEach((cell, c) => {
          cell.position.set((c - 1.5) * 0.825 * (1 - fold), (1.02 - c * 0.68) * fold, 0);
        });
        set(
          item.products,
          SP_NORMALIZED[row]!.map(
            (n, c) => +(multiplied === 1 ? n * SP_WEIGHT_COLUMNS[g]![c]! : n).toFixed(2),
          ),
          rowColors[Math.floor(row / 2)]!,
        );
        item.inputRoute.material.color.set(rowWires[Math.floor(row / 2)]!);
        item.products.title.textContent = landed === 1 ? (multiplied === 1 ? "乘积" : "输入") : "";
        item.sumLines.forEach((l, c) => {
          l.visible = enabled && multiplied === 1 && local < 0.7;
          connect(l, [
            v(xs[g]! + 0.28, projectionY + 1.02 - c * 0.68, 1.1),
            v(xs[g]! + 1, projectionY, 0.8),
            v(xs[g]! + 1.4, projectionY, 0.5),
          ]);
        });
        item.inputRoute.visible = enabled && local >= 0.1 && landed < 1;
        connect(item.inputRoute, path.getPoints(32));
        const outHome = item.output[row]!.group.position;
        const resultPath = new T.QuadraticBezierCurve3(
          v(xs[g]! + 1.8, projectionY, 0.5),
          v(xs[g]! + 2.55, projectionY + 0.15, 1.1),
          outHome,
        );
        item.result.group.visible = enabled && local >= 0.65 && written[row]! < 1;
        item.result.group.position.copy(resultPath.getPoint(written[row]!));
        set(item.result, [+SP_PROJECTED[row]![g]!.toFixed(2)], rowColors[Math.floor(row / 2)]!);
        item.writeRoute.visible = item.result.group.visible && written[row]! > 0;
        connect(item.writeRoute, resultPath.getPoints(32));
      });
      if (reveal > 0) {
        rows.flat().forEach((t) => {
          t.group.visible = false;
        });
        frames.flat().forEach((l) => {
          l.visible = false;
        });
        rowSlices.flat().forEach((s) => {
          s.group.visible = false;
        });
        matrixNames.forEach((n) => {
          n.style.visibility = "hidden";
        });
        shapeLabels.forEach((n) => {
          n.style.visibility = "hidden";
        });
        projections.forEach((item) => {
          item.name.style.visibility = "hidden";
        });
        header.textContent = "保留四个 token 行 · 输出宽度从四通道变为两通道";
        footer.textContent = "左列归卡0，右列归卡1 · 并列展开供对照，不表示额外收集通信";
        captions.find((c) => c.el === footer)!.point.y = -4.3;
      } else
        projections.forEach((item) => {
          item.name.style.visibility = "";
        });
    };
  } else if (kind === 2) {
    const xs = [-3.8, 3.8];
    const landedRotation = hardware.group.quaternion
      .clone()
      .multiply(new T.Quaternion().setFromEuler(new T.Euler(-Math.PI / 2, 0, 0)));
    ports.forEach((point, g) => {
      // The expanded row plane lands on the actual payload plane, not above its label port.
      point.add(v(0, -0.5, 0).multiply(hardware.group.scale).applyQuaternion(hardware.group.quaternion));
      portFrames[g]!.position.copy(point);
      portFrames[g]!.quaternion.copy(landedRotation);
      portFrames[g]!.scale.set(0.98, 0.9, 0.25);
      connect(extraction[g]!, [point, v(point.x, 0.32, 0.55), v(xs[g]!, -0.18, 0.45), v(xs[g]!, -0.68, 0.4)]);
    });
    const cardAnchors = ports.map((point, g) => {
      const mini = grid("", v(point.x, 0.42, 0.4), rowColors[g]!, {
        rows: 4,
        cols: 4,
        rowNames: [],
        axis: false,
        focusRow: -1,
      });
      mini.group.scale.setScalar(0.34);
      return mini;
    });
    const payloadMaterials = hardware.payloads.flatMap((t) =>
      Array.isArray(t.material) ? t.material : [t.material],
    );
    payloadMaterials.forEach((m) => {
      m.transparent = true;
    });
    const ownerOf = (q: number) => (PCP_QUERIES[0]!.includes(q) ? 0 : 1);
    const source = (q: number, gap = 0) => v(0, -0.8 - q * 0.49 - Math.floor(q / 2) * gap, 0.35);
    const target = (q: number) => {
      const slot = PCP_QUERIES[ownerOf(q)]!.indexOf(q);
      return v(xs[ownerOf(q)]!, -1.05 - slot * 0.49 - Math.floor(slot / 2) * 0.22, 0.4);
    };
    const kvPoint = (g: number, p: number) => v(g ? 1.15 : -1.15, -1.05 - p * 0.46, 0.5);
    const names = xs.map((x, i) =>
      label(`卡${i} · Q [4,4]`, root, v(x, -0.3), "name", () => pcpMotion(progress).assign > 0),
    );
    const fullName = label(
      "一句话的输入 X · 8 行 × 4 个通道",
      root,
      v(0, -0.12),
      "name",
      () => pcpMotion(progress).localKV === 0,
    );
    const outlines = bracket(0, -0.43, -4.7, 1.28, "#69867a");
    const cuts = [1, 3, 5].map((q) => cut(0, -0.8 - (q + 0.5) * 0.49, 1.3));
    label(
      "一行 = 一个 token 的隐藏向量 · 横向通道不切 →",
      root,
      v(0, -5.35),
      "name",
      () => mechanismFrame(kind, progress).phase === 0,
    );
    const balance = xs.map((x, g) =>
      label(
        `卡${g}`,
        root,
        v(x, -4.65),
        "name",
        () => pcpMotion(progress).phase === 0 && pcpMotion(progress).local >= 0.25,
      ),
    );
    const querySlices = Array.from({ length: 4 }, (_, g) => slice(`段${g}`, rowWires[ownerOf(g * 2)]!));
    const frames = xs.map((x) => bracket(x, -0.7, -3.1, 1.28, "#2c3836"));
    const rows = Array.from({ length: 8 }, (_, q) =>
      tensor(`位置${q}`, PCP_EXAMPLE.queries[q]!, source(q), rowColors[ownerOf(q)]!, 0.52),
    );
    const outputs = rows.map((_, q) =>
      tensor(`输出${q}`, PCP_EXAMPLE.outputs[q]!, target(q), rowColors[ownerOf(q)]!, 0.52),
    );
    const ghosts = rows.map((_, q) =>
      tensor("", Array(4).fill(""), source(q, 0.22), rowColors[ownerOf(q)]!, 0.52),
    );
    [...rows, ...outputs].forEach((t, i) => {
      // Keep row identities outside both matrices, leaving the K/V read corridor clear.
      const side = ownerOf(i % rows.length) === 0 ? -1 : 1;
      captions.find((c) => c.el === t.title)!.point.set(side * 1.72, 0, 0.3);
    });
    const kvNames = [0, 1].map((g) =>
      label(
        "可读历史 K / V",
        root,
        v(g ? 1.15 : -1.15, -0.3),
        "note",
        () => pcpMotion(progress).localKV > 0.9 && pcpMotion(progress).phase < 3,
      ),
    );
    const kv = [0, 1].map((g) =>
      Array.from({ length: 8 }, (_, p) => {
        const t = tensor(`p${p}`, Array(8).fill(""), kvPoint(g, p), MINERAL.coral, 0.17);
        t.cells.forEach((cell, d) => {
          cell.position.x += d < 4 ? -0.07 : 0.07;
        });
        t.title.className = "wiki-mechanism-label name";
        captions.find((c) => c.el === t.title)!.point.set(-1.08, 0, 0.3);
        return t;
      }),
    );
    const kvSlots = [0, 1].map((g) =>
      Array.from({ length: 8 }, (_, p) => socket(root, kvPoint(g, p), 8, 0.17)),
    );
    const accesses = xs.map(() => line(WIRE.coral, false, 2.8));
    const valueReads = xs.map(() => line(WIRE.jade, false, 2.8));
    const valueSamples = xs.map((x) =>
      tensor("当前 V · 4 通道", ["", "", "", ""], v(x, -4.85, 0.65), MINERAL.jade, 0.62),
    );
    const sums = xs.map((x) =>
      tensor("取回的内容总和 · 4通道", [0, 0, 0, 0], v(x, -6.3, 0.65), MINERAL.jade, 0.62),
    );
    [...valueSamples, ...sums].forEach((t) => {
      t.numbers.forEach((el) => {
        el.className = "wiki-mechanism-label value pp-number";
      });
      t.title.className = "wiki-mechanism-label name";
    });
    const sumRoutes = xs.map((x) => {
      const l = line(WIRE.jade, false, 2.8);
      connect(l, [
        v(x + 1.31, -4.85, 0.65),
        v(x + 1.8, -4.85, 0.65),
        v(x + 1.8, -6.3, 0.65),
        v(x + 1.31, -6.3, 0.65),
      ]);
      return l;
    });
    const activeHistory = xs.map(() => socket(root, v(0, 0), 8, 0.17));
    const focusedQueries = CP_FOCUS.map((q) => socket(root, target(q), 4, 0.52));
    const counts = xs.map((x) =>
      label("", root, v(x, -7.15), "equation", () => pcpMotion(progress).phase === 2),
    );
    const completion = xs.map((x) =>
      label("", root, v(x, -5.05), "name", () => pcpMotion(progress).phase === 3),
    );
    const flightRows: Tensor[][] = [];
    const flight = xs.map((x, g) => {
      const group = new T.Group();
      root.add(group);
      flightRows[g] = PCP_QUERIES[g]!.map((q) => {
        const t = tensor(`o${q}`, PCP_EXAMPLE.outputs[q]!, v(0, 0), rowColors[g]!, 0.52);
        group.add(t.group);
        t.group.position.copy(target(q)).sub(v(x, -1.9, 0.4));
        const title = captions.find((c) => c.el === t.title)!;
        title.point.set(-1.48, 0, 0.3);
        title.visible = () => false;
        t.numbers.forEach((el) => {
          captions.find((c) => c.el === el)!.visible = () => false;
        });
        return t;
      });
      return group;
    });
    const writeRoutes = xs.map(() => line(WIRE.jade, false, 2.8));
    animateContent = (p) => {
      const f = pcpMotion(p),
        { phase, local, split } = f;
      balance.forEach((l, g) => {
        l.textContent = `卡${g}（槽${g ? 3 : 0}）：${local < 0.65 ? (g ? 26 : 10) : 18} 次评分`;
      });
      header.textContent = [
        local < 0.25 ? "先看输入 · 一句话的 8 个位置" : "再看分工 · 连续分不均衡，头尾配对来平衡",
        f.assign < 1
          ? "整行输入落到负责它的卡"
          : f.localKV < 1
            ? "各卡从本地输入生成 Q、K、V"
            : "Q 留在本卡 · 临时收齐本层 K/V",
        "各卡计算自己的查询 · 分别遵守因果范围",
        "attention 输出留在原卡 · 继续本层后续计算",
      ][phase]!;
      footer.textContent =
        phase === 0
          ? local < 0.25
            ? "示意分词：请 / 介绍 / 一下 / 并行 / 计算 / 的 / 工作 / 原理"
            : "位置越靠后，要读取的历史越多；分工不改变原顺序"
          : phase === 1
            ? f.assign < 1
              ? "相同颜色、相同位置、整行通道一起落卡"
              : f.localKV < 1
                ? "本地投影（未展开乘法）：X → Q、K、V；随后才计算 attention"
                : "临时 AllGather K/V；Q 留在本卡，不交换查询"
            : phase === 2
              ? ""
              : "本卡 attention 输出 → 输出投影等后续计算；位置归属不变";
      fullName.textContent = phase === 0 ? "一句话的输入 X · 8 行 × 4 个通道" : "原位置保留作对照";
      outlines.forEach((l) => {
        l.visible = phase < 2;
        l.material.opacity = 0.35 * (1 - f.localKV);
      });
      cuts.forEach((l, i) => {
        l.visible = phase === 0 && split > 0;
        l.position.y = -(i + 0.5) * 0.22 * split;
        l.material.opacity = 0.2 + split * 0.6;
      });
      frames.flat().forEach((l) => {
        l.visible = f.assign > 0;
        l.material.opacity = 0.35 + f.assign * 0.25;
      });
      names.forEach((n, g) => {
        const slotNum = g ? 3 : 0;
        n.textContent = `卡${g}（槽${slotNum}）· ${f.localKV === 0 ? "输入 X" : f.localKV < 1 ? "X → Q / K / V" : phase < 2 ? "查询 Q" : phase === 2 ? "查询 → 输出" : "输出"}`;
      });
      cardAnchors.forEach((mini, g) => {
        mini.group.visible = f.assign > 0.2;
        const cardRows = PCP_QUERIES[g]!.map((q) =>
          f.written[q]! === 1
            ? PCP_EXAMPLE.outputs[q]!
            : f.localKV > 0
              ? PCP_EXAMPLE.queries[q]!
              : [1, 1, 1, 1],
        );
        paintGrid(
          mini,
          cardRows,
          (r) => (f.written[PCP_QUERIES[g]![r]!]! === 1 ? MINERAL.jade : rowColors[g]!),
          1,
          1,
          -1,
        );
      });
      completion.forEach((n, g) => {
        n.textContent = `位置 ${PCP_QUERIES[g]!.join("、")} · 留在本卡`;
        cardStates[g]!.textContent =
          f.assign === 0
            ? "等待位置分工"
            : `${phase === 3 ? "输出" : f.localKV === 0 ? "输入位置" : "查询"} ${PCP_QUERIES[g]!.join("、")}`;
      });
      payloadMaterials.forEach((m) => {
        m.opacity = 0.2 + 0.8 * f.assign;
      });
      for (let q = 0; q < 8; q++) {
        const g = ownerOf(q),
          row = rows[q]!,
          out = outputs[q]!,
          ghost = ghosts[q]!,
          written = f.written[q]!;
        row.group.position.copy(source(q, 0.22 * split)).lerp(target(q), f.assign);
        row.group.visible = written < 1;
        const color = new T.Color(rowColors[Math.floor(q / 4)]!).lerp(
          new T.Color(rowColors[g]!),
          phase === 0 ? span(local, 0.42, 0.72) : 1,
        );
        if (phase === 0 && local < 0.25) color.set(palette.data);
        set(
          row,
          f.localKV === 0 ? Array(4).fill("") : PCP_EXAMPLE.queries[q]!,
          color.getStyle(),
          (0.15 + 0.85 * f.rows[q]!) * (1 - written) * (phase === 2 && q !== CP_FOCUS[g] ? 0.65 : 1),
        );
        row.title.textContent =
          written < 0.5 && f.rows[q]! > 0.5
            ? f.assign === 0
              ? `${q} · ${CP_TOKENS[q]}`
              : `${f.localKV > 0 ? "Q" : "位置"}${q}`
            : "";
        captions
          .find((c) => c.el === row.title)!
          .point.set((f.assign === 0 ? -1 : g ? 1 : -1) * 1.85, 0, 0.3);
        row.cells.forEach((c) => {
          pulseCell(c, phase === 2 && PCP_QUERIES[g]![f.active] === q);
        });
        row.cells.forEach((c, d) => {
          c.position.x = (d - 1.5) * 0.565;
          c.scale.x = 0.49;
        });
        ghost.group.visible = phase === 1 && f.localKV < 1;
        ghost.cells.forEach((c) => {
          pulseCell(c, false, 0.12 * (1 - f.localKV));
        });
        out.group.visible = written > 0;
        out.group.position.copy(target(q));
        out.group.position.z += Math.sin(written * Math.PI) * 0.35;
        set(out, PCP_EXAMPLE.outputs[q]!, undefined, written);
        out.title.textContent = written >= 0.5 ? `输出${q}` : "";
      }
      querySlices.forEach((s, g) => {
        s.group.visible = phase === 0 ? local >= 0.72 : phase === 1 && f.assign > 0;
        const a = rows[g * 2]!.group.position,
          b = rows[g * 2 + 1]!.group.position;
        s.group.position.copy(a).lerp(b, 0.5);
        const half = (a.y - b.y) / 2 + 0.22;
        const side = ownerOf(g * 2) === 0 ? -1 : 1;
        const x = 1.3 * side;
        connect(s.wire, [v(x * 0.9, half, 0.3), v(x, half, 0.3), v(x, -half, 0.3), v(x * 0.9, -half, 0.3)]);
        s.tagPoint.set(side * 2.65, 0, 0.3);
      });
      for (let g = 0; g < 2; g++) {
        const read = cpReadFrame(kind, p, g),
          activeQ = read.query;
        focusedQueries[g]!.visible = phase === 2 && f.written[activeQ]! < 1;
        focusedQueries[g]!.material.opacity = 0.95;
        names[g]!.textContent =
          phase === 2 ? `追踪 Q${activeQ} · ${CP_TOKENS[activeQ]}` : names[g]!.textContent;
        counts[g]!.textContent = read.total.z
          ? `内容 ${read.total.u} ÷ 份额 ${read.total.z} = 上下文 ${+(read.output ?? 0).toFixed(2)}`
          : `Q${activeQ} · 等待第一项`;
        [valueSamples[g]!.group, sums[g]!.group].forEach((o) => {
          o.visible = phase === 2;
        });
        valueSamples[g]!.title.textContent = `V${read.position} · 整行 4 通道`;
        sums[g]!.title.textContent = read.read.length
          ? `已加入 V${read.read[0]}${read.read.length > 1 ? `–V${read.read.at(-1)}` : ""} 的内容和`
          : "内容和 · 尚未加入";
        set(
          valueSamples[g]!,
          read.weighted || read.complete ? PCP_EXAMPLE.values[read.position]! : ["", "", "", ""],
          undefined,
          read.weighted || read.complete ? 1 : 0.25,
        );
        set(
          sums[g]!,
          [0, 1, 2, 3].map((d) =>
            read.read.reduce((sum, position) => sum + PCP_EXAMPLE.values[position]![d]!, 0),
          ),
        );
        sumRoutes[g]!.visible = phase === 2 && read.item >= 0.65 && !read.complete;
        activeHistory[g]!.visible = phase === 2 && !read.complete;
        activeHistory[g]!.position.copy(kvPoint(g, read.position));
        for (let k = 0; k < 8; k++) {
          const t = kv[g]![k]!,
            isLocal = ownerOf(k) === g;
          const ready = isLocal ? f.localKV : f.gather;
          t.group.visible = ready > 0 && (phase < 3 || f.handoff < 1);
          const a = isLocal ? ports[g]!.clone() : kvPoint(1 - g, k);
          const b = kvPoint(g, k);
          const move = new T.QuadraticBezierCurve3(
            a,
            isLocal
              ? a
                  .clone()
                  .lerp(b, 0.5)
                  .add(v(0, 0, 3))
              : a
                  .clone()
                  .lerp(b, 0.5)
                  .add(v(0, 0, g ? 1.2 : 2.2)),
            b,
          );
          t.group.position.copy(move.getPoint(ready));
          const opacity = phase === 3 ? 1 - f.handoff : phase === 2 && k > activeQ ? 0.12 : 1;
          t.title.textContent = ready === 1 && opacity > 0.5 ? `${k}` : "";
          t.cells.forEach((cell, d) => {
            const base = d < 4 ? MINERAL.coral : MINERAL.jade;
            cell.material.color.set(base).lerp(paper, isLocal ? 0.18 : 0.3);
            cell.userData.shadedColor = cell.material.color.clone();
            pulseCell(cell, phase === 2 && k === read.position && !read.complete, opacity);
          });
          kvSlots[g]![k]!.visible = phase === 1 && f.assign === 1 && ready < 1;
          kvSlots[g]![k]!.material.opacity = 0.45;
        }
        kvNames[g]!.style.opacity = String(f.localKV);
        const access = accesses[g]!;
        access.visible = phase === 2 && !read.complete;
        valueReads[g]!.visible = phase === 2 && read.weighted && !read.complete;
        if (phase === 2) {
          const qPoint = target(activeQ).add(v(g ? -1.2 : 1.2, 0, 0.4));
          const edgeX = g ? 2.25 : -2.25;
          connect(access, [
            qPoint,
            v(edgeX, qPoint.y, 0.8),
            v(edgeX, kvPoint(g, read.position).y, 0.8),
            kvPoint(g, read.position).add(v(g ? 0.95 : -0.95, 0, 0.3)),
          ]);
          const vp = kvPoint(g, read.position).add(v(0.1775, 0, 0.3));
          const aisle = g ? 2.55 : -2.55;
          connect(valueReads[g]!, [
            vp,
            v(vp.x, vp.y - 0.22, 0.8),
            v(aisle, vp.y - 0.22, 0.8),
            v(aisle, -4.5, 0.8),
            v(xs[g]!, -4.5, 0.8),
            v(xs[g]!, -4.6392, 0.8),
          ]);
        }
        writeRoutes[g]!.visible = phase === 3 && f.handoff > 0 && f.handoff < 1;
        const writeStart = v(xs[g]!, -1.9, 0.4),
          writeEnd = ports[g]!;
        const writeCurve = new T.QuadraticBezierCurve3(
          writeStart,
          writeStart
            .clone()
            .lerp(writeEnd, 0.5)
            .add(v(0, 0, 3.2)),
          writeEnd,
        );
        connect(writeRoutes[g]!, writeCurve.getPoints(32));
        flight[g]!.visible = phase === 3;
        flight[g]!.position.copy(writeCurve.getPoint(f.handoff));
        flight[g]!.scale.setScalar(1 - 0.62 * f.handoff);
        flight[g]!.quaternion.identity().slerp(landedRotation, f.handoff);
        flightRows[g]!.forEach((t) => {
          // Original output rows retain their labels; flying copies only show the same colored grid.
          t.cells.forEach((cell) => {
            pulseCell(cell, false, 0.25 + 0.75 * span(f.handoff, 0.25, 0.6));
          });
        });
        hardware.payloads[g]!.visible = true;
      }
    };
  } else {
    const xs = [-3.5, 3.5];
    const cacheNames = xs.map((x, i) =>
      label(
        `卡${i}（槽${i ? 3 : 0}）· K、V 各 [4,4]`,
        root,
        v(x, 0.25),
        "name",
        () => mechanismFrame(kind, progress).split > 0.8,
      ),
    );
    const sourceName = label(
      "历史缓存的全局位置（逻辑视图）",
      root,
      v(0, 0.35),
      "name",
      () => mechanismFrame(kind, progress).phase === 0,
    );
    const sourceFrames = [
      bracket(-1.6, -0.4, -4.55, 1.51, "#2c3836"),
      bracket(1.3, -0.4, -4.55, 1.25, "#2c3836"),
    ].flat();
    const cuts = Array.from({ length: 7 }, (_, r) => cut(0, -1 - r * 0.49, 2.8));
    const cache = xs.map((x, g) =>
      PARTITIONS[3]!.groups[g]!.map((position, r) => {
        const pair = slice(`位置${position}`, rowWires[g]!);
        pair.tagPoint.set(g ? 3.15 : -3.65, 0, 0.3);
        connect(pair.wire, [
          v(-3.05, 0.2, 0.25),
          v(-3.05, -0.27, 0.25),
          v(2.5, -0.27, 0.25),
          v(2.5, 0.2, 0.25),
        ]);
        const parts = [-1.6, 1.3].map((offset, part) => {
          const t = tensor(
            "",
            Array(PARTITIONS[3]!.columns).fill(""),
            v(x + offset, -0.75 - r * 0.56, 0.2),
            part === 0 ? MINERAL.coral : MINERAL.jade,
            0.56,
          );
          pair.group.add(t.group);
          t.group.position.set(offset, 0, 0);
          if (part === 0) {
            // Reserve space for the signed decimal in the active K channel, without smaller text.
            t.cells.forEach((cell, c) => {
              cell.position.x = [-0.9075, -0.0575, 0.5475, 1.1525][c]!;
              if (c === 0) cell.scale.x = 1.05;
            });
            t.numbers.forEach((n) => {
              n.className = "wiki-mechanism-label value pp-number";
            });
          }
          return t;
        });
        return { position, parts, pair };
      }),
    );
    label("K 键         V 值", root, v(0, -0.2), "name", () => mechanismFrame(kind, progress).split < 0.15);
    label(
      "同一位置的 K、V 为一对；每一行保留四个通道 →",
      root,
      v(0, -5.1),
      "name",
      () => mechanismFrame(kind, progress).phase === 0,
    );
    xs.forEach((x) => {
      for (const [dx, name] of [
        [-1.6, "K · 四通道"],
        [1.3, "V 内容"],
      ] as const)
        label(name, root, v(x + dx, -0.25), "note", () => mechanismFrame(kind, progress).split > 0.9);
      label(
        "4 个历史位置 × 4 通道",
        root,
        v(x, -3.45),
        "note",
        () => mechanismFrame(kind, progress).phase === 0 && mechanismFrame(kind, progress).split > 0.9,
      );
    });
    const queries = xs.map((x) => tensor("Q₇", DCP_QUERY, v(x, -3.15, 0.4), palette.data, 0.62));
    queries.forEach(rowTitle);
    const queryLines = xs.map((x, g) => {
      const l = line(WIRE.coral, false, 2.8);
      const aisle = x + (g ? -2.2 : 2.2);
      connect(l, [v(aisle, -1.75, 0.4), v(aisle, -3.1, 0.6), v(x, -3.1, 0.6)]);
      return l;
    });
    const readLines = xs.map(() => line(WIRE.jade, false, 2.8));
    const localO = xs.map((x, g) =>
      tensor(`O${g}`, dcpChannels(DCP_EXAMPLE.local[g]!), v(x - 0.3325, -4.28, 0.6), rowColors[g]!, 0.62),
    );
    const localZ = xs.map((x, g) =>
      tensor(`Z${g}`, [DCP_EXAMPLE.normalizers[g]!], v(x + 1.33, -4.28, 0.6), MINERAL.coral, 0.62),
    );
    xs.forEach((_x, g) => {
      localO[g]!.title.textContent = `局部 O${SUB[g]}`;
      localZ[g]!.title.textContent = `LSE${SUB[g]} (Z=${DCP_EXAMPLE.normalizers[g]})`;
    });
    const lseText = (card: number) => `ln ${DCP_EXAMPLE.normalizers[card]}`;
    const receive = xs.map((x, g) =>
      tensor(
        `收到 O${SUB[1 - g]} + LSE${SUB[1 - g]}`,
        [...dcpChannels(DCP_EXAMPLE.local[1 - g]!), lseText(1 - g)],
        v(x, -5.32, 0.6),
        rowColors[1 - g]!,
        0.62,
      ),
    );
    const slots = receive.map((t) => socket(root, t.group.position, 5, 0.62));
    receive.forEach((t) => {
      captions.find((c) => c.el === t.title)!.point.set(0, -0.58, 0.3);
      t.cells[4]!.position.x += 0.14;
    });
    const travel = receive.map((_, g) => {
      const pkt = tensor(
        `传 O${SUB[1 - g]} + LSE${SUB[1 - g]}`,
        [...dcpChannels(DCP_EXAMPLE.local[1 - g]!), lseText(1 - g)],
        v(xs[1 - g]!, -4.28, 0.6),
        rowColors[1 - g]!,
        0.62,
      );
      pkt.cells[4]!.position.x += 0.14;
      return pkt;
    });
    const routes = [line(rowWires[1]!, false, 2.8), line(rowWires[0]!, false, 2.8)];
    const contributions = xs.map((_, g) =>
      tensor(
        `卡${g}贡献 × ${g ? "¾" : "¼"}`,
        dcpChannels(DCP_EXAMPLE.local[g]!).map((n) => n * (g ? 0.75 : 0.25)),
        v(g === 0 ? -5.1 : 0, -5.78, 0.7),
        rowColors[g]!,
        0.78,
      ),
    );
    const result = tensor("合并 O · 4 通道", dcpChannels(25), v(5.1, -5.78, 0.7), palette.result, 0.78);
    result.group.scale.x = 1.35;
    captions.find((c) => c.el === footer)!.point.y = -6.82;
    const mergeRoutes = xs.map((_, g) => line(rowWires[g]!, false, 2.8));
    const mergeLanded = () => {
      const f = mechanismFrame(kind, progress);
      return f.phase === 3 && f.local >= 0.34;
    };
    label("+", root, v(-2.55, -5.78, 0.7), "operator", mergeLanded);
    label("=", root, v(2.55, -5.78, 0.7), "operator", mergeLanded);
    animateContent = (p) => {
      const { phase, local, split } = mechanismFrame(kind, p);
      const merge = dcpMergeFrame(p);
      header.textContent = [
        "DCP · K、V 沿历史位置交错分存",
        "各卡算局部输出 O 与对数统计 LSE（本卡 Z = exp(LSE)）",
        "跨卡交换局部 O 与 LSE（ln 2、ln 6），本卡算 Z = exp(LSE)",
        merge.complete
          ? "合并完成 · O = [25, 15, 12.5, 7.5]"
          : merge.weighted
            ? "两卡贡献已乘份额 · 接下来同列相加"
            : "同一个查询 · 先收齐，再按 2∶6 合并",
      ][phase]!;
      footer.textContent =
        phase === 0
          ? "K、V 每行四通道 · −0.69≈ln(0.5)，0.41≈ln(1.5)"
          : phase < 3
            ? "跨卡传局部 O 与 LSE（ln 2、ln 6）；接收卡本地算 Z = exp(LSE) = 2、6"
            : "同列相加：¼ O₀ + ¾ O₁ · 四通道共用分区权重";
      sourceName.textContent =
        split < 0.2 ? "历史缓存的全局位置（逻辑视图）" : "偶数位置归卡0 · 奇数位置归卡1";
      sourceFrames.forEach((l) => {
        l.visible = phase === 0;
        l.material.opacity = 0.5 * (1 - split);
      });
      cuts.forEach((l) => {
        l.visible = phase === 0 && split < 0.55;
        l.material.opacity = 0.6;
      });
      cacheNames.forEach((n) => {
        n.style.opacity = String(split);
      });
      queries.forEach((t) => {
        t.group.visible = phase > 0;
      });
      queryLines.forEach((l, g) => {
        l.visible = phase === 1 && !cpReadFrame(kind, p, g).complete;
      });
      readLines.forEach((l, g) => {
        const read = cpReadFrame(kind, p, g);
        l.visible = phase === 1 && read.weighted && !read.complete;
      });
      cache.forEach((rows, g) => {
        const read = cpReadFrame(kind, p, g);
        rows.forEach(({ position, parts, pair }, r) => {
          pair.group.position
            .copy(v(0, -0.75 - position * 0.49, 0.2))
            .lerp(v(xs[g]!, -0.75 - r * 0.56, 0.2), split);
          pair.group.position.z += Math.sin(split * Math.PI) * 0.5;
          parts.forEach((t, part) => {
            set(
              t,
              (part === 0 ? dcpKeyVector(position) : dcpValueVector(position)).map((n) => +n.toFixed(2)),
            );
            t.cells.forEach((c) => {
              const active = phase === 1 && read.index === r && !read.complete;
              pulseCell(c, active, phase === 1 && !active ? 0.65 : 1);
            });
          });
        });
        const row = read.index;
        const y = -0.75 - row * 0.56;
        const queryAisle = xs[g]! - 3.3;
        connect(queryLines[g]!, [
          v(xs[g]! - 1.3075, -3.15, 0.6),
          v(queryAisle, -3.15, 0.6),
          v(queryAisle, y, 0.6),
          v(xs[g]! - 3.0325, y, 0.6),
        ]);
        const returnX = xs[g]! + 2.8;
        connect(readLines[g]!, [
          v(xs[g]! + 2.4875, y, 0.6),
          v(returnX, y, 0.6),
          v(returnX, -3.92, 0.6),
          v(xs[g]! - 0.3325, -3.92, 0.6),
          v(xs[g]! - 0.3325, -4.06, 0.6),
        ]);
      });
      for (let g = 0; g < 2; g++) {
        const read = cpReadFrame(kind, p, g);
        localO[g]!.group.visible = localZ[g]!.group.visible = phase >= 1;
        set(
          localO[g]!,
          read.output === null ? DCP_QUERY.map(() => "") : dcpChannels(read.output).map((n) => +n.toFixed(2)),
          undefined,
          read.output === null ? 0.25 : 1,
        );
        localZ[g]!.title.textContent =
          read.total.z === DCP_EXAMPLE.normalizers[g]
            ? `Z${SUB[g]}=${DCP_EXAMPLE.normalizers[g]} (LSE${SUB[g]})`
            : `累计 Z${SUB[g]}`;
        set(localZ[g]!, [read.total.z], undefined, read.total.z === 0 ? 0.25 : 1);
        const transferTime = local * 2 - g;
        const u = span(transferTime, 0.1, 0.8);
        const a = v(xs[1 - g]!, -4.28, 0.6),
          b = receive[g]!.group.position;
        travel[g]!.group.visible = phase === 2 && transferTime >= 0 && u < 1;
        const curve = new T.CatmullRomCurve3([a, v(a.x, -5.32, 0.6), b], false, "centripetal");
        travel[g]!.group.position.copy(curve.getPoint(u));
        const departed = span(Math.abs(travel[g]!.group.position.y - a.y), 0.2, 0.78);
        travel[g]!.title.textContent =
          departed === 1 && u < 0.88 ? `传 O${SUB[1 - g]} + LSE${SUB[1 - g]}` : "";
        travel[g]!.cells.forEach((cell, idx) => {
          if (idx === 4) {
            cell.material.color.set(MINERAL.coral).lerp(paper, 0.22);
            cell.userData.shadedColor = cell.material.color.clone();
          }
          pulseCell(cell, false, departed);
        });
        travel[g]!.numbers.forEach((n) => {
          // Reveal the copy only after it has cleared the retained source row.
          n.style.visibility = departed === 1 ? "visible" : "hidden";
        });
        // Received copies have served their purpose; leave original answers visible above.
        receive[g]!.group.visible = (phase === 2 && u === 1) || (phase === 3 && local < 0.1);
        set(
          receive[g]!,
          [...dcpChannels(DCP_EXAMPLE.local[1 - g]!), lseText(1 - g)],
          undefined,
          phase === 3 ? 1 - span(local, 0, 0.1) : 1,
        );
        receive[g]!.cells[4]!.material.color.set(MINERAL.coral).lerp(paper, 0.22);
        receive[g]!.cells[4]!.userData.shadedColor = receive[g]!.cells[4]!.material.color.clone();
        pulseCell(receive[g]!.cells[4]!, false, phase === 3 ? 1 - span(local, 0, 0.1) : 1);
        slots[g]!.visible = phase === 2 && transferTime >= 0 && u < 1;
        slots[g]!.material.opacity = phase === 2 ? 0.8 : 0.25;
        routes[g]!.visible = phase === 2 && transferTime >= 0 && u < 1;
        connect(routes[g]!, curve.getPoints(32));
        const contribution = contributions[g]!;
        contribution.group.visible = phase === 3 && local >= 0.12;
        const land = merge.landed;
        const mergeCurve = new T.QuadraticBezierCurve3(
          localO[g]!.group.position,
          v(xs[g]!, -4.65, 0.9),
          v(g === 0 ? -5.1 : 0, -5.78, 0.7),
        );
        contribution.group.position.copy(mergeCurve.getPoint(land));
        contribution.group.scale.setScalar(0.72 + 0.28 * land);
        contribution.group.scale.x *= 1 + 0.35 * land;
        contribution.title.textContent =
          land === 1 ? `卡${g} ${merge.weighted ? `已乘 ${g ? "¾" : "¼"}` : `答案 × ${g ? "¾" : "¼"}`}` : "";
        set(
          contribution,
          dcpChannels(DCP_EXAMPLE.local[g]!).map((n) => n * (merge.weighted ? (g ? 0.75 : 0.25) : 1)),
          undefined,
          span(Math.abs(contribution.group.position.y - localO[g]!.group.position.y), 0.25, 0.85),
        );
        mergeRoutes[g]!.visible = phase === 3 && local >= 0.12 && land < 1;
        connect(mergeRoutes[g]!, mergeCurve.getPoints(24));
      }
      result.group.visible = phase === 3 && local >= 0.34;
      set(
        result,
        merge.complete ? dcpChannels(25) : DCP_QUERY.map(() => ""),
        undefined,
        merge.complete ? 1 : 0.2,
      );
    };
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
      extraction[i]!.visible =
        (kind === 1 && p < 0.963 && (frame.phase > 0 || frame.local >= 0.62)) ||
        (kind === 2 && pcpMotion(p).assign > 0.2) ||
        (kind === 3 && frame.split === 1);
      extraction[i]!.material.opacity = kind === 2 ? 0.28 + 0.42 * pcpMotion(p).assign : 0.68;
    });
    host.dataset.step = String(kind);
    host.dataset.phase = String(mechanismFrame(kind, p).phase);
    host.dataset.progress = p.toFixed(3);
    host.dataset.result =
      p === 1 && strategy
        ? strategy.result
        : p === 1
          ? [
              ppActivations(8)[3]!.slice(0, 2).join(","),
              SP_PROJECTED.map((row) => row.join(",")).join(";"),
              "o0,o1,o6,o7|o2,o3,o4,o5",
              dcpChannels(25).join(","),
            ][kind]!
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
    paper.set(mono.paper);
    hardware.updateTheme(rawPalette.isBasalt);
    const nextBracket = bracketColor();
    for (const l of bracketLines) l.material.color.set(nextBracket);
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
