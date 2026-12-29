import * as T from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { createContactShadowPlate } from "./scene-engine/assetPool";
import {
  CLAY_SPECS,
  formatMathNumber,
  getMonographPalette,
  type MonographPalette,
  type RoleColors,
} from "./scene-engine/monographPalette";
import {
  bindPointerPick,
  createManagedSceneRenderer,
  createOrbitCamera,
  createShadedBoxGeometry,
  type PointerPickTarget,
  type ScenePalette,
  syncOrthoFrustum,
} from "./scene-engine/rendererLifecycle";
import { numberText } from "./scene-inference";
import { parallelHardware } from "./scene-parallel-hardware";
import { setWidePolylinePoints } from "./scene-polyline";
import { epTransferPath } from "./wiki-parallel-strategy-renderer";

export const V = (x: number, y: number, z = 0) => new T.Vector3(x, y, z);
// Calibrated Monograph 4D structural role tokens (zero candy pastels).
export const INK = {
  blue: "#3658D8",
  gold: "#965600",
  green: "#08786F",
  violet: "#8036A7",
  amethyst: "#8036A7",
  rose: "#A63860",
  slate: "#596577",
  outline: "#646B70",
  muted: "#777F89",
  bracket: "#505A66",
  empty: "#ECEAE4",
};

function resolveMonographRole(token: string, mono: MonographPalette): RoleColors {
  const lower = token.toLowerCase();
  if (lower === INK.blue.toLowerCase() || lower === "kv") return mono.roles.kv;
  if (lower === INK.gold.toLowerCase() || lower === "weight") return mono.roles.weight;
  if (lower === INK.green.toLowerCase() || lower === "output") return mono.roles.output;
  if (lower === INK.rose.toLowerCase() || lower === "input") return mono.roles.input;
  if (lower === INK.violet.toLowerCase() || lower === "comm") {
    return { ink: mono.comm, fill: mono.isBasalt ? "#2A1E36" : "#F3ECF8" };
  }
  if (lower === INK.muted.toLowerCase() || lower === "pad") return mono.roles.pad;
  if (lower === INK.outline.toLowerCase() || lower === INK.bracket.toLowerCase()) {
    return { ink: mono.outlineInk, fill: mono.roles.partial.fill };
  }
  return mono.roles.partial;
}

export const crispEdgeColor = (src: T.Color | string) => new T.Color(src);
export const wireTone = (src: T.Color | string) => new T.Color(src);
export type Values = readonly (readonly (number | string)[])[];

/** Shared drawing primitives; each lesson owns its spatial layout and timeline. */
export async function inferenceSceneKit(
  host: HTMLDivElement,
  kind: number,
  signal: AbortSignal,
  hardwareKind = kind === 2 ? 10 : kind === 0 ? 8 : 9,
) {
  const hardware = await parallelHardware(hardwareKind, signal);
  if (!hardware) return null;
  const spatialCache = kind === 1;
  const spatialCollective = hardwareKind === 5;
  const hostVarNames = [
    "--scene-paper",
    "--scene-ink",
    "--scene-muted",
    "--scene-line",
    "--scene-signal",
  ] as const;
  const savedHostVars = new Map<string, string>(hostVarNames.map((k) => [k, host.style.getPropertyValue(k)]));
  let managed: ReturnType<typeof createManagedSceneRenderer> | undefined;
  let contactShadow: ReturnType<typeof createContactShadowPlate> | undefined;
  let overlay: HTMLDivElement | undefined;
  let controls: ReturnType<typeof createOrbitCamera>["controls"] | undefined;
  let controlsConnectedRoot: Node | undefined;
  let unbindPick: (() => void) | undefined;
  let geometry: T.BoxGeometry | undefined;
  let tileGeometry: T.BoxGeometry | undefined;
  let cellEdges: T.EdgesGeometry | undefined;
  const unbindOrbitControlKeys = (ctrl: ReturnType<typeof createOrbitCamera>["controls"] | undefined) => {
    if (!ctrl) return;
    const orbitPriv = ctrl as typeof ctrl & {
      _interceptControlDown?: EventListener;
      _interceptControlUp?: EventListener;
    };
    if (orbitPriv._interceptControlDown) {
      controlsConnectedRoot?.removeEventListener("keydown", orbitPriv._interceptControlDown, {
        capture: true,
      });
      ctrl.domElement?.ownerDocument?.removeEventListener("keydown", orbitPriv._interceptControlDown, {
        capture: true,
      });
    }
    if (orbitPriv._interceptControlUp) {
      controlsConnectedRoot?.removeEventListener("keyup", orbitPriv._interceptControlUp, { capture: true });
      ctrl.domElement?.ownerDocument?.removeEventListener("keyup", orbitPriv._interceptControlUp, {
        capture: true,
      });
    }
  };
  try {
    managed = createManagedSceneRenderer(host, {
      syncHostBackground: true,
      envIntensity: [0.4, 0.48],
      lights: {
        hemi: { sky: [0xfffcf5, 0xdbe6e3], ground: [0xb8b4a8, 0x1a2421], intensity: [1.85, 1.55] },
        key: { color: [0xfffdf8, 0xf2f7f5], intensity: [1.85, 1.6], position: [-5, 9, 18] },
      },
    });
    const activeManaged = managed;
    const { scene, renderer } = activeManaged;
    let palette = activeManaged.getPalette();
    let mono = getMonographPalette(palette.isBasalt);
    const syncHostVars = () => {
      scene.background = new T.Color(mono.paper);
      renderer.setClearColor(mono.paper, 1);
      host.style.setProperty("--scene-paper", mono.paper);
      host.style.setProperty("--scene-ink", mono.ink);
      host.style.setProperty("--scene-muted", mono.secondary);
      host.style.setProperty("--scene-line", mono.structLine);
      host.style.setProperty("--scene-signal", mono.focus);
    };
    syncHostVars();
    const paperColor = new T.Color(mono.paper);
    const emptyCellColor = new T.Color(mono.paper);
    const emptyMemColor = new T.Color(mono.isBasalt ? CLAY_SPECS.recess.basalt : CLAY_SPECS.pcb.porcelain);
    const root = new T.Group();
    hardware.group.position.set(0, hardwareKind === 9 ? 3.2 : hardwareKind === 5 ? 5.35 : 4.5, -1.5);
    hardware.group.scale.setScalar(hardwareKind === 9 ? 3.2 : kind === 2 ? 0.78 : 0.85);
    if (spatialCollective) {
      hardware.group.rotation.set(0.46, 0, 0);
      hardware.group.scale.setScalar(2.0);
      hardware.group.position.set(0, 3.55, -4.8);
    } else if (spatialCache) {
      hardware.group.rotation.set(0, 0, 0);
      hardware.group.scale.setScalar(6.8);
      hardware.group.position.set(0, -2.7 - hardware.chips[0]!.position.y * 6.8, 0);
    }
    // Teaching scenes replace generic resident cubes with their own actual tensor contents.
    hardware.payloads.forEach((payload) => {
      payload.visible = false;
    });
    root.add(hardware.group);
    const activeContactShadow = createContactShadowPlate(
      hardware.boards === 2 ? 17.5 : 9.4,
      6.2,
      palette.theme,
    );
    contactShadow = activeContactShadow;
    activeContactShadow.mesh.position.set(0, -0.04, 0);
    hardware.group.add(activeContactShadow.mesh);
    scene.add(root);
    const activeOverlay = document.createElement("div");
    overlay = activeOverlay;
    activeOverlay.className = "wiki-inference-labels";
    host.append(renderer.domElement, activeOverlay);
    controlsConnectedRoot = renderer.domElement.getRootNode();
    const orbit = createOrbitCamera(renderer.domElement, {
      frustum: [8, 8],
      polar: [spatialCache ? 0.96 : 1.24, spatialCache ? 1.16 : 1.48],
      azimuth: [spatialCache ? -0.08 : -0.09, spatialCache ? 0.18 : 0.12],
      rotateSpeed: 0.24,
    });
    const camera = orbit.camera;
    const activeControls = orbit.controls;
    controls = activeControls;
    const activeGeometry = new T.BoxGeometry(1, 1, 1);
    geometry = activeGeometry;
    const activeTileGeometry = createShadedBoxGeometry(1, 1, 1, (nx, ny, nz) =>
      nz > 0.5 ? 1.0 : ny > 0.5 ? 0.89 : Math.abs(nx) > 0.5 ? 0.8 : 0.73,
    );
    tileGeometry = activeTileGeometry;
    const activeCellEdges = new T.EdgesGeometry(activeGeometry);
    cellEdges = activeCellEdges;
    const pickTargets: PointerPickTarget[] = [];
    const labels: {
      el: HTMLSpanElement;
      parent: T.Object3D;
      point: T.Vector3;
      w?: number | undefined;
      h?: number | undefined;
      textCache?: string | undefined;
      anchor?: string | undefined;
      lastTransform?: string | undefined;
      themeKey?: string | undefined;
    }[] = [];
    const lines: Line2[] = [];
    const memoryViews: (() => void)[] = [];
    const matrixRefreshers: (() => void)[] = [];
    let width = 1,
      height = 1;
    const syncLabelTheme = (item: (typeof labels)[number]) => {
      const { el } = item;
      const key = `${palette.theme}:${el.dataset.zero ?? ""}:${el.dataset.free ?? ""}:${el.dataset.highlight ?? ""}:${el.classList.contains("muted") ? "1" : "0"}`;
      if (item.themeKey === key) return;
      item.themeKey = key;
      const halo = `0 0 6px ${mono.paper}, 0 0 3px ${mono.paper}`;
      if (el.classList.contains("value")) {
        el.style.background = "transparent";
        el.style.border = "0";
        el.style.boxShadow = "none";
        el.style.fontFamily = "var(--font-mono), var(--font-sans)";
        el.style.fontSize = "14px";
        el.style.color = mono.ink;
        el.style.opacity = el.classList.contains("muted") ? "0.78" : "1";
        return;
      }
      if (el.classList.contains("equation")) {
        el.style.background = `color-mix(in srgb, ${mono.paper} 88%, transparent)`;
        el.style.border = "0";
        el.style.borderLeft = `2px solid ${mono.focus}`;
        el.style.borderRadius = "0";
        el.style.boxShadow = "none";
        el.style.fontFamily = "var(--font-mono), var(--font-sans)";
        el.style.fontSize = "13px";
        el.style.color = mono.ink;
        return;
      }
      // Zero white sticker soup: direct unboxed typography with clean paper halo and >=12px JetBrains Mono indices.
      el.style.background = "transparent";
      el.style.border = "0";
      el.style.boxShadow = "none";
      el.style.textShadow = halo;
      if (
        el.classList.contains("row") ||
        el.classList.contains("status") ||
        el.classList.contains("subhead") ||
        el.classList.contains("rank-pill")
      ) {
        el.style.fontFamily = "var(--font-mono), var(--font-sans)";
        el.style.fontSize = el.classList.contains("subhead") ? "12px" : "12.5px";
      }
      if (el.dataset.highlight === "true") {
        el.style.borderBottom = `2px solid ${mono.focus}`;
        el.style.borderRadius = "0";
        el.style.fontWeight = "700";
        el.style.color = mono.ink;
        return;
      }
      if (el.classList.contains("status") && el.dataset.free === "true") {
        el.style.color = mono.secondary;
        return;
      }
      el.style.color = el.classList.contains("subhead") ? mono.secondary : mono.ink;
    };
    const label = (text: string, point: T.Vector3, type = "name", parent: T.Object3D = root) => {
      const el = document.createElement("span");
      el.className = `wiki-inference-label ${type}`;
      el.textContent = text;
      el.style.left = "0px";
      el.style.top = "0px";
      activeOverlay.append(el);
      const entry = { el, point, parent };
      syncLabelTheme(entry);
      labels.push(entry);
      return el;
    };
    const box = (point: T.Vector3, size: T.Vector3, color: string, parent: T.Object3D = root) => {
      const material = new T.MeshStandardMaterial({
        color,
        roughness: CLAY_SPECS.chassis.roughness,
        metalness: CLAY_SPECS.chassis.metalness,
        transparent: true,
      });
      const mesh = new T.Mesh(activeGeometry, material);
      mesh.position.copy(point);
      mesh.scale.copy(size);
      parent.add(mesh);
      return mesh;
    };
    const tileBox = (point: T.Vector3, size: T.Vector3, color: string, parent: T.Object3D = root) => {
      const rc = resolveMonographRole(color, mono);
      const material = new T.MeshBasicMaterial({
        color: rc.fill,
        vertexColors: true,
        transparent: true,
        toneMapped: false,
      });
      const edgeMat = new T.LineBasicMaterial({
        color: rc.ink,
        transparent: true,
        opacity: 0.78,
        toneMapped: false,
      });
      const mesh = new T.Mesh(activeTileGeometry, material);
      mesh.position.copy(point);
      mesh.scale.copy(size);
      const edges = new T.LineSegments(activeCellEdges, edgeMat);
      edges.raycast = () => {};
      mesh.add(edges);
      mesh.userData.edgeMat = edgeMat;
      mesh.userData.roleToken = color;
      parent.add(mesh);
      return mesh;
    };
    const wire = (
      points: T.Vector3[],
      color = INK.blue,
      dashed = false,
      parent: T.Object3D = root,
      linewidth = dashed ? 1.8 : 2.8,
    ) => {
      const rc = resolveMonographRole(color, mono);
      const g = new LineGeometry(),
        m = new LineMaterial({
          color: rc.ink,
          linewidth,
          dashed,
          dashSize: 0.14,
          gapSize: 0.12,
          transparent: true,
          opacity: dashed ? 0.62 : 0.92,
          depthWrite: false,
          toneMapped: false,
        });
      const line = new Line2(g, m);
      line.userData.roleToken = color;
      m.resolution.set(width, height);
      parent.add(line);
      lines.push(line);
      setWidePolylinePoints(line, points);
      return line;
    };
    const matrix = (
      name: string,
      values: Values,
      point: T.Vector3,
      color = INK.blue,
      pitch = 0.65,
      rowNames: string[] = [],
      columnWidths?: number[],
      withBrackets = true,
    ) => {
      const group = new T.Group();
      group.position.copy(point);
      root.add(group);
      const cols = values[0]!.length,
        rows = values.length;
      const widths = columnWidths ?? Array<number>(cols).fill(pitch);
      const fullWidth = widths.reduce((a, b) => a + b, 0);
      const cells: T.Mesh<T.BoxGeometry, T.MeshBasicMaterial>[] = [],
        numbers: HTMLSpanElement[] = [];
      const titlePoint = V(0, (rows * pitch) / 2 + 0.3, 0.2);
      const title = label(name, titlePoint, "name", group);
      const names = rowNames.map((s, r) =>
        label(s, V(-fullWidth / 2 - 0.22, ((rows - 1) / 2 - r) * pitch, 0.2), "row", group),
      );
      values.forEach((row, r) => {
        row.forEach((value, c) => {
          const cell = tileBox(
            V(
              -fullWidth / 2 + widths.slice(0, c).reduce((a, b) => a + b, 0) + widths[c]! / 2,
              ((rows - 1) / 2 - r) * pitch,
              0,
            ),
            V(widths[c]! * 0.89, pitch * 0.84, 0.22),
            color,
            group,
          );
          cells.push(cell);
          const number = label(
            value === "" ? "" : formatMathNumber(numberText(value)),
            V(0, 0, spatialCache ? 0.2 : 0.52),
            "value",
            cell,
          );
          number.dataset.tensor = name;
          numbers.push(number);
        });
      });
      const leftBracket = wire([V(0, 0), V(0, 0)], INK.bracket, false, group, 1.95);
      const rightBracket = wire([V(0, 0), V(0, 0)], INK.bracket, false, group, 1.95);
      leftBracket.material.opacity = rightBracket.material.opacity = 0.88;
      const syncBrackets = () => {
        let minR = Infinity,
          maxR = -Infinity;
        cells.forEach((cell, index) => {
          if (!cell.visible) return;
          const r = Math.floor(index / cols);
          if (r < minR) minR = r;
          if (r > maxR) maxR = r;
        });
        const show = withBrackets && minR <= maxR;
        leftBracket.visible = rightBracket.visible = show;
        if (!show) return;
        const top = ((rows - 1) / 2 - minR) * pitch + pitch * 0.45;
        const bottom = ((rows - 1) / 2 - maxR) * pitch - pitch * 0.45;
        const hx = fullWidth / 2 + 0.035;
        const tick = Math.min(0.12, fullWidth * 0.18);
        setWidePolylinePoints(leftBracket, [
          V(-hx + tick, top, 0.13),
          V(-hx, top, 0.13),
          V(-hx, bottom, 0.13),
          V(-hx + tick, bottom, 0.13),
        ]);
        setWidePolylinePoints(rightBracket, [
          V(hx - tick, top, 0.13),
          V(hx, top, 0.13),
          V(hx, bottom, 0.13),
          V(hx - tick, bottom, 0.13),
        ]);
      };
      type WriteOptions = {
        color?: string | undefined;
        focus?: number | undefined;
        focusCell?: number | undefined;
        focusCells?: readonly number[] | undefined;
        highlightCells?: readonly number[] | undefined;
        empty?: boolean | undefined;
        colors?: readonly string[] | undefined;
        cellColors?: readonly string[] | undefined;
        receivingCells?: readonly number[] | undefined;
      };
      let lastValues: Values = values;
      let lastOptions: WriteOptions = {};
      const write = (next: Values, options: WriteOptions = {}) => {
        lastValues = next;
        lastOptions = options;
        const hasFocus =
          options.focusCells !== undefined || options.focusCell !== undefined || options.focus !== undefined;
        cells.forEach((cell, index) => {
          const r = Math.floor(index / cols),
            value = next[r]?.[index % cols] ?? "";
          const empty = options.empty || value === "";
          const isRecv = empty && !!options.receivingCells?.includes(index);
          const baseToken = options.cellColors?.[index] ?? options.colors?.[r] ?? options.color ?? color;
          const rc = resolveMonographRole(baseToken, mono);
          const muted = options.focusCells
            ? !options.focusCells.includes(index)
            : options.focusCell !== undefined
              ? options.focusCell !== index
              : options.focus !== undefined && options.focus !== r;
          const isFocused = (hasFocus && !muted) || Boolean(options.highlightCells?.includes(index));
          const edgeMat = cell.userData.edgeMat as T.LineBasicMaterial;
          cell.userData.roleToken = baseToken;
          if (isRecv) {
            cell.material.color.set(mono.paper);
            cell.material.opacity = 0.96;
            cell.scale.z = 0.14;
            edgeMat.color.set(mono.focus);
            edgeMat.opacity = 0.96;
          } else if (empty) {
            cell.material.color.copy(emptyCellColor);
            cell.material.opacity = 0.92;
            cell.scale.z = 0.08;
            edgeMat.color.set(mono.emptySlot);
            edgeMat.opacity = 0.58;
          } else {
            cell.material.color.set(rc.fill);
            cell.material.opacity = 0.99;
            cell.scale.z = isFocused ? 0.25 : 0.21;
            edgeMat.color.set(isFocused ? mono.focus : muted ? mono.gridInk : rc.ink);
            edgeMat.opacity = isFocused ? 1 : muted ? 0.52 : 0.84;
          }
          const numEl = numbers[index]!;
          numEl.textContent = empty ? "" : formatMathNumber(numberText(value));
          numEl.dataset.zero = value === 0 ? "true" : "false";
          numEl.classList.toggle("muted", !empty && muted);
        });
        syncBrackets();
      };
      write(values);
      matrixRefreshers.push(() => write(lastValues, lastOptions));
      const rowPoint = (r: number, side = 0) =>
        group.localToWorld(V((side * fullWidth) / 2, ((rows - 1) / 2 - r) * pitch, 0.3));
      return {
        group,
        title,
        titlePoint,
        names,
        cells,
        numbers,
        write,
        syncBrackets,
        rowPoint,
        width: fullWidth,
        height: rows * pitch,
        rows,
        cols,
      };
    };
    const port = (index: number) => {
      root.updateMatrixWorld(true);
      return hardware.group.localToWorld(
        (index === -1 ? hardware.hostPoint! : hardware.points[index]!).clone(),
      );
    };
    const ownership = (index: number, target: T.Vector3, text: string) => {
      const a = port(index);
      const line = wire([a, V(a.x, target.y + 0.55, 0.1), target], INK.outline, true);
      const caption = label(text, V(a.x, a.y + 0.65, a.z), "hardware");
      return { line, caption };
    };
    // A magnified matrix and its on-device miniature are two views of the same cells.
    type MatrixView = ReturnType<typeof matrix>;
    const memory = (
      index: number,
      matrices: (MatrixView | { source: MatrixView; rows: readonly number[] })[],
    ) => {
      const point = (index === -1 ? hardware.hostPoint! : hardware.points[index]!).clone();
      point.y -= index === -1 ? 0 : 0.5;
      const columns = Math.ceil(Math.sqrt(matrices.length)),
        rows = Math.ceil(matrices.length / columns);
      const slotWidth = 1.08 / columns,
        slotDepth = 0.96 / rows;
      const views = matrices.map((binding, slot) => {
        const source = "source" in binding ? binding.source : binding;
        const rowIndices = "source" in binding ? binding.rows : undefined;
        // Cell coordinates already encode nonuniform column widths; normalize that same layout.
        const indices = source.cells.flatMap((_, i) =>
          !rowIndices || rowIndices.includes(Math.floor(i / source.cols)) ? [i] : [],
        );
        const material = new T.MeshBasicMaterial({
          color: "white",
          vertexColors: true,
          toneMapped: false,
        });
        const mesh = new T.InstancedMesh(activeTileGeometry, material, indices.length);
        mesh.position
          .copy(point)
          .add(
            V(
              ((slot % columns) - (columns - 1) / 2) * slotWidth,
              0,
              (Math.floor(slot / columns) - (rows - 1) / 2) * slotDepth,
            ),
          );
        hardware.group.add(mesh);
        const transform = new T.Matrix4(),
          position = new T.Vector3(),
          scale = new T.Vector3(),
          rotation = new T.Quaternion();
        return () => {
          mesh.visible = rowIndices !== undefined || source.group.visible;
          indices.forEach((i, instance) => {
            const cell = source.cells[i]!;
            const filled = !!source.numbers[i]!.textContent;
            const row = Math.floor(i / source.cols),
              count = rowIndices?.length ?? source.rows;
            const depth = ((rowIndices ? rowIndices.indexOf(row) : row) - (count - 1) / 2) / count;
            position.set(
              (cell.position.x / source.width) * slotWidth * 0.85,
              filled ? 0.045 : 0.005,
              depth * slotDepth * 0.85,
            );
            scale.set(
              (cell.scale.x / source.width) * slotWidth * 0.85,
              filled ? 0.09 : 0.01,
              (cell.scale.y / source.height) * slotDepth * 0.85,
            );
            if (!cell.visible) scale.setScalar(0);
            mesh.setMatrixAt(instance, transform.compose(position, rotation, scale));
            mesh.setColorAt(instance, filled ? cell.material.color : emptyMemColor);
          });
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        };
      });
      memoryViews.push(...views);
    };
    const compute = (index: number, active: boolean, color = INK.green) => {
      const chip = hardware.chips[index];
      if (!chip) return;
      const rc = resolveMonographRole(color, mono);
      chip.material.color.set(active ? rc.ink : mono.outlineInk);
      chip.material.emissive.set(active ? rc.ink : "#000000");
      chip.material.opacity = active ? 0.18 : 0.04;
    };
    const pick = (object: T.Object3D, action: () => void) => {
      pickTargets.push({ object, action });
    };
    const activeUnbindPick = bindPointerPick({
      domElement: renderer.domElement,
      camera,
      targets: pickTargets,
      isDisposed: activeManaged.isDisposed,
    });
    unbindPick = activeUnbindPick;
    const hardwareTransfer = () => {
      const line = wire([V(0, 0), V(0, 0)], INK.blue);
      const packet = box(V(0, 0), V(0.16, 0.16, 0.16), INK.blue);
      return (from: number, to: number, progress: number, active: boolean, color = INK.blue) => {
        const visible = active && from !== to;
        line.visible = visible;
        packet.visible = visible && progress > 0 && progress < 1;
        if (!visible) return;
        const rc = resolveMonographRole(color, mono);
        const a = port(from),
          b = port(to);
        a.y -= 0.35;
        b.y -= 0.35;
        const height = Math.max(a.y, b.y) + 0.45;
        const route = new T.CubicBezierCurve3(a, V(a.x, height, a.z), V(b.x, height, b.z), b);
        setWidePolylinePoints(line, route.getPoints(40));
        line.userData.roleToken = color;
        line.material.color.set(rc.ink);
        packet.material.color.set(rc.ink);
        packet.position.copy(route.getPoint(progress));
      };
    };
    const plane = (name: string, point: T.Vector3, size: T.Vector3) => {
      const mesh = box(point, size, mono.isBasalt ? CLAY_SPECS.chassis.basalt : CLAY_SPECS.chassis.porcelain);
      mesh.material.opacity = mono.isBasalt ? 0.56 : 0.44;
      label(name, point.clone().add(V(0, size.y / 2 - 0.24, 0.25)), "region");
      return mesh;
    };
    // A bounded cubic keeps the packet and its visible route on the same path.
    const path = (a: T.Vector3, b: T.Vector3) =>
      new T.CubicBezierCurve3(a, V(a.x, (a.y + b.y) / 2, 0.7), V(b.x, (a.y + b.y) / 2, 0.7), b);
    const transfer = (values: Values, color = INK.blue, pitch = 0.65) => {
      const packet = matrix("", values, V(0, 0), color, pitch);
      const line = wire([V(0, 0), V(0, 0)], color);
      return (
        a: T.Vector3,
        b: T.Vector3,
        progress: number,
        active: boolean,
        next: Values = values,
        laneX?: number,
      ) => {
        packet.group.visible = active && progress > 0 && progress < 1;
        line.visible = active;
        if (!active) return;
        const route = laneX === undefined ? path(a, b) : epTransferPath(a, b, laneX);
        setWidePolylinePoints(line, route.getPoints(32));
        line.material.opacity = progress === 1 ? 0.35 : 0.9;
        packet.group.position.copy(route.getPoint(progress));
        packet.write(next);
        const delta = packet.group.position.clone().sub(a);
        const clear = Math.abs(delta.x) > packet.width + 0.12 || Math.abs(delta.y) > packet.height + 0.12;
        packet.numbers.forEach((number) => {
          number.style.visibility = clear ? "visible" : "hidden";
        });
      };
    };
    const projected = new T.Vector3();
    const render = () => {
      if (activeManaged.isDisposed()) return;
      const started = performance.now();
      memoryViews.forEach((update) => {
        update();
      });
      scene.updateMatrixWorld(true);
      camera.updateMatrixWorld();
      renderer.render(scene, camera);
      const shown: typeof labels = [];
      for (const item of labels) {
        let visible = true;
        for (let p: T.Object3D | null = item.parent; p; p = p.parent) visible &&= p.visible;
        if (item.el.hidden !== !visible) item.el.hidden = !visible;
        if (visible && item.el.textContent) shown.push(item);
      }
      // Pass 1: pure DOM read batch (only measure non-value labels whose text or viewport changed)
      for (const item of shown) {
        if (item.anchor === undefined) {
          const inlineTransform = item.el.style.transform;
          item.anchor = inlineTransform.startsWith("translate(0")
            ? "translate(0, -50%)"
            : item.el.classList.contains("row")
              ? "translate(-100%, -50%)"
              : "translate(-50%, -50%)";
        }
        if (item.el.classList.contains("value")) continue;
        const text = item.el.textContent ?? "";
        if (item.w === undefined || item.textCache !== text) {
          item.textCache = text;
          item.w = item.el.offsetWidth;
          item.h = item.el.offsetHeight;
        }
      }
      // Pass 2: pure GPU compositor writes via translate3d (0 layout reflow)
      for (const item of shown) {
        syncLabelTheme(item);
        projected.copy(item.point);
        item.parent.localToWorld(projected).project(camera);
        let x = ((projected.x + 1) * width) / 2;
        let y = ((1 - projected.y) * height) / 2;
        const anchor = item.anchor ?? "translate(-50%, -50%)";
        if (
          !item.el.classList.contains("value") &&
          (x < 140 || x > width - 140 || y < 38 || y > height - 38)
        ) {
          const w = item.w ?? 0;
          const h = item.h ?? 0;
          if (w > 0 && h > 0) {
            const pad = 4;
            if (anchor.startsWith("translate(0")) {
              x = Math.max(pad, Math.min(Math.max(pad, width - w - pad), x));
            } else if (item.el.classList.contains("row")) {
              x = Math.max(w + pad, Math.min(width - pad, x));
            } else {
              x = Math.max(w / 2 + pad, Math.min(Math.max(w / 2 + pad, width - w / 2 - pad), x));
            }
            y = Math.max(h / 2 + pad, Math.min(Math.max(h / 2 + pad, height - h / 2 - pad), y));
          }
        }
        const nextTransform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) ${anchor}`;
        if (item.lastTransform !== nextTransform) {
          item.lastTransform = nextTransform;
          item.el.style.transform = nextTransform;
        }
      }
      host.dataset.drawCalls = String(renderer.info.render.calls);
      host.dataset.triangles = String(renderer.info.render.triangles);
      host.dataset.renderMs = (performance.now() - started).toFixed(2);
    };
    const reset = () => {
      camera.position.copy(
        spatialCache ? V(1.6, 13.85, 24) : spatialCollective ? V(0.55, 4.1, 28) : V(1.4, 5, 30),
      );
      activeControls.target.set(0, spatialCache ? 0.45 : spatialCollective ? 0.25 : -0.15, 0);
      activeControls.update();
      render();
    };
    activeManaged.setResizeHandler((nextWidth, nextHeight) => {
      width = nextWidth;
      height = nextHeight;
      const half = spatialCollective
        ? Math.max(6.85, (7.95 * height) / width)
        : Math.max(8.8, (8.4 * height) / width);
      syncOrthoFrustum(camera, width, height, half);
      renderer.setSize(width, height);
      lines.forEach((l) => {
        l.material.resolution.set(width, height);
      });
      for (const item of labels) item.w = undefined;
      render();
    });
    const themeHooks: ((next: ScenePalette) => void)[] = [];
    activeManaged.onTheme((nextPalette) => {
      palette = nextPalette;
      mono = getMonographPalette(palette.isBasalt);
      syncHostVars();
      paperColor.set(mono.paper);
      emptyCellColor.set(mono.paper);
      emptyMemColor.set(mono.isBasalt ? CLAY_SPECS.recess.basalt : CLAY_SPECS.pcb.porcelain);
      hardware.updateTheme(mono.isBasalt);
      activeContactShadow.updateTheme(palette.theme);
      for (const lineItem of lines) {
        const token = lineItem.userData.roleToken as string | undefined;
        if (token) lineItem.material.color.set(resolveMonographRole(token, mono).ink);
      }
      for (const refreshMatrix of matrixRefreshers) refreshMatrix();
      for (const item of labels) {
        item.themeKey = undefined;
        syncLabelTheme(item);
      }
      for (const hook of themeHooks) hook(palette);
      render();
    });
    activeControls.addEventListener("change", render);
    reset();
    activeManaged.syncSize();
    return {
      root,
      port,
      matrix,
      box,
      wire,
      label,
      ownership,
      memory,
      compute,
      pick,
      hardwareTransfer,
      plane,
      transfer,
      getPalette: activeManaged.getPalette,
      setGpuTier: activeManaged.setGpuTier,
      onTheme(fn: (next: ScenePalette) => void) {
        themeHooks.push(fn);
      },
      render,
      reset,
      dispose() {
        themeHooks.length = 0;
        activeUnbindPick();
        activeContactShadow.mesh.removeFromParent();
        activeContactShadow.dispose();
        hardware.group.removeFromParent();
        hardware.dispose();
        activeManaged.dispose({
          controls: activeControls,
          extraResources: [activeGeometry, activeTileGeometry, activeCellEdges],
        });
        unbindOrbitControlKeys(activeControls);
        activeOverlay.remove();
        for (const [k, prev] of savedHostVars) {
          if (prev) host.style.setProperty(k, prev);
          else host.style.removeProperty(k);
        }
      },
    };
  } catch (err) {
    unbindPick?.();
    contactShadow?.mesh.removeFromParent();
    contactShadow?.dispose();
    hardware.group.removeFromParent();
    hardware.dispose();
    const extraResources: { dispose(): void }[] = [];
    if (geometry) extraResources.push(geometry);
    if (tileGeometry) extraResources.push(tileGeometry);
    if (cellEdges) extraResources.push(cellEdges);
    managed?.dispose({
      controls,
      extraResources,
    });
    unbindOrbitControlKeys(controls);
    overlay?.remove();
    for (const [k, prev] of savedHostVars) {
      if (prev) host.style.setProperty(k, prev);
      else host.style.removeProperty(k);
    }
    throw err;
  }
}
export type InferenceKit = NonNullable<Awaited<ReturnType<typeof inferenceSceneKit>>>;
