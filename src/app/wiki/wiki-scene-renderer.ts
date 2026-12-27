import * as T from "three";
import {
  computeWindow,
  FFN,
  formatComputeProduct,
  swigluFocus,
  swigluGateState,
  swigluTimeline,
} from "./scene-compute-data";
import { cellSurfacePoint, pointAlongComputePath } from "./scene-compute-motion";
import { formatMathNumber, getMonographPalette, type MatrixRole } from "./scene-engine/monographPalette";
import {
  createManagedSceneRenderer,
  createOrbitCamera,
  disposeThreeTree,
} from "./scene-engine/rendererLifecycle";
import { type LabelRect, placeSceneLabel } from "./scene-label-layout";
import {
  SWIGLU_START,
  SWIGLU_STRUCTURE,
  type SwiCell,
  type SwiNode,
  swigluCellPoint,
  swigluStructureState,
  swigluTensorPort,
  swigluTransfer,
} from "./scene-swiglu-structure";

type Cell = {
  mesh: T.Mesh<T.BoxGeometry, T.MeshBasicMaterial>;
  edgeMat?: T.LineBasicMaterial;
  edgeSeg?: T.LineSegments;
  bracketMat?: T.LineBasicMaterial;
  bracketSeg?: T.LineSegments;
  value: number;
  point: T.Vector3;
  role: MatrixRole;
};
type Caption = {
  node: HTMLElement;
  strong: HTMLElement;
  small: HTMLElement;
  point: T.Vector3;
  isMatrixNumber: boolean;
  isEmptySlot?: boolean;
  group?: T.Object3D;
  face?: Cell["mesh"];
  measurement?: { text: string; viewport: number; width: number; height: number };
};
const v = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
const fmt = (n: number) => formatMathNumber(n);
const fmtEq = (s: string) => s.replace(/-(?=\d)/g, "−");

function swigluNodeRole(id: SwiNode): MatrixRole {
  if (id === "n") return "input";
  if (id.startsWith("W_")) return "weight";
  if (id === "h" || id === "delta") return "output";
  return "partial";
}

/** Depth exposes the contracted input dimension in XW and separates paired SwiGLU branches. */
export async function mountWikiModel(
  host: HTMLDivElement,
  signal: AbortSignal,
  readingHost: HTMLDivElement,
  seekProgress: (p: number) => void,
) {
  if (signal.aborted) return null;
  const managed = createManagedSceneRenderer(host, {
    clearPaper: true,
    envIntensity: [0.36, 0.45],
    lights: {
      hemi: { sky: [0xffffff, 0xdbe6e3], ground: [0xc6c5b5, 0x1b2421], intensity: [1.8, 1.55] },
      key: { color: [0xffffff, 0xf2f7f5], intensity: [1.5, 1.5], position: [-8, 12, 20] },
    },
  });
  const { scene, renderer } = managed;
  let mono = getMonographPalette(managed.getPalette().isBasalt);
  const themeVars = [
    "--scene-paper",
    "--scene-ink",
    "--scene-muted",
    "--scene-line",
    "--scene-result",
    "--scene-weight",
    "--scene-data",
  ] as const;
  const savedHostVars = new Map<string, string>(themeVars.map((k) => [k, host.style.getPropertyValue(k)]));
  const syncThemeTokens = () => {
    scene.background = new T.Color(mono.paper);
    renderer.setClearColor(mono.paper, 1);
    host.style.setProperty("--scene-paper", mono.paper);
    host.style.setProperty("--scene-ink", mono.ink);
    host.style.setProperty("--scene-muted", mono.secondary);
    host.style.setProperty("--scene-line", mono.structLine);
    host.style.setProperty("--scene-result", mono.roles.output.ink);
    host.style.setProperty("--scene-weight", mono.roles.weight.ink);
    host.style.setProperty("--scene-data", mono.roles.input.ink);
  };
  syncThemeTokens();
  const stage = document.createElement("div"),
    overlay = document.createElement("div"),
    inspector = document.createElement("div");
  const savedHostHeight = host.style.height;
  host.style.height = "760px";
  stage.className = "wiki-compute-stage";
  // Lock constant stage height upfront so mount/resize/playback never jumps 460 -> 850 -> 1260px.
  stage.style.height = "760px";
  overlay.className = "wiki-compute-labels";
  inspector.className = "wiki-compute-inspector";
  const leaders = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    leaderPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  leaders.classList.add("wiki-compute-leaders");
  leaders.style.stroke = mono.outlineInk;
  leaders.style.opacity = "0.72";
  leaders.setAttribute("aria-hidden", "true");
  leaders.append(leaderPath);
  host.dataset.compute = "spatial";
  host.dataset.step = "2";
  host.dataset.layout = "wide";
  stage.append(renderer.domElement, leaders, overlay);
  host.append(stage);
  readingHost.append(inspector);
  const { camera, controls } = createOrbitCamera(renderer.domElement, {
    frustum: [10, 8, 200],
    polar: [0.35, Math.PI * 0.75],
    rotateSpeed: 0.45,
  });
  const content = new T.Group();
  scene.add(content);
  const box = new T.BoxGeometry(1, 1, 1),
    edges = new T.EdgesGeometry(box),
    bracketGeo = new T.BufferGeometry().setFromPoints([
      v(-0.48, 0.24, 0.52),
      v(-0.48, 0.48, 0.52),
      v(-0.48, 0.48, 0.52),
      v(-0.26, 0.48, 0.52),
      v(0.26, 0.48, 0.52),
      v(0.48, 0.48, 0.52),
      v(0.48, 0.48, 0.52),
      v(0.48, 0.24, 0.52),
      v(-0.48, -0.24, 0.52),
      v(-0.48, -0.48, 0.52),
      v(-0.48, -0.48, 0.52),
      v(-0.26, -0.48, 0.52),
      v(0.26, -0.48, 0.52),
      v(0.48, -0.48, 0.52),
      v(0.48, -0.48, 0.52),
      v(0.48, -0.24, 0.52),
    ]);
  const sharedGeometries = new Set<T.BufferGeometry>([box, edges, bracketGeo]);
  const captions: Caption[] = [],
    pickable: T.Object3D[] = [],
    animations: ((p: number) => void)[] = [],
    frameMaterials: { mat: T.LineBasicMaterial | T.LineDashedMaterial; role?: MatrixRole }[] = [],
    routeMaterials: { mat: T.LineBasicMaterial; role?: MatrixRole; isAccent?: boolean }[] = [],
    legendSwatches: { el: HTMLElement; role: MatrixRole }[] = [];
  let width = 1,
    height = 1,
    initialized = false,
    progress = 0,
    column = 0,
    downColumn = 0;
  const colPitch = 2.04;
  // Switch to zoomed close-up + compact structure overview whenever side-by-side projected cell pitch < 48px.
  const wideProjectedPitchPx = () => {
    const aspect = width / Math.max(1, height - 90);
    const half = Math.max(12.2, 14.8 / aspect);
    return (width * colPitch) / Math.max(1, 2 * half * aspect);
  };
  const isStacked = () => width > 0 && wideProjectedPitchPx() < 48;
  let description: HTMLElement, formula: HTMLElement, values: HTMLElement, colSelect: HTMLSelectElement;
  let lastReadout = "";

  // Unlit exact-hex material guarantees WCAG AAA digit contrast (>=10.61:1 Basalt, >=15.75:1 Porcelain).
  const cell = (value: number, point: T.Vector3, size: T.Vector3, role: MatrixRole = "output"): Cell => {
    const material = new T.MeshBasicMaterial({
      color: mono.roles[role].fill,
      transparent: true,
      toneMapped: false,
    });
    const mesh = new T.Mesh(box, material);
    mesh.position.copy(point);
    mesh.scale.copy(size);
    content.add(mesh);
    return { mesh, value, point: point.clone(), role };
  };
  const colorCell = (c: Cell, active: boolean, amount = 1, role: MatrixRole = c.role) => {
    c.role = role;
    const rc = mono.roles[role];
    const empty = amount < 0.1;
    c.mesh.material.color.set(empty ? mono.paper : rc.fill);
    c.mesh.material.opacity = empty ? 0.9 : 0.35 + 0.65 * amount;
    if (c.edgeSeg) c.edgeSeg.visible = !empty;
    if (c.edgeMat) {
      c.edgeMat.color.set(active ? mono.focus : rc.ink);
      c.edgeMat.opacity = active ? 1 : 0.76;
    }
    if (c.bracketSeg && c.bracketMat) {
      c.bracketSeg.visible = empty;
      c.bracketMat.color.set(active ? mono.focus : mono.emptySlot);
      c.bracketMat.opacity = active ? 1 : 0.85;
    }
  };
  const frame = (point: T.Vector3, size: T.Vector3, color = mono.structLine, role?: MatrixRole) => {
    const dashed = role === "partial";
    const material = dashed
      ? new T.LineDashedMaterial({
          color,
          dashSize: 0.32,
          gapSize: 0.22,
          transparent: true,
          opacity: 0.88,
          toneMapped: false,
        })
      : new T.LineBasicMaterial({ color, transparent: true, opacity: 0.82, toneMapped: false });
    frameMaterials.push({ mat: material, ...(role ? { role } : {}) });
    const item = new T.LineSegments(edges, material);
    item.position.copy(point);
    item.scale.copy(size);
    if (dashed) item.computeLineDistances();
    content.add(item);
    return item;
  };
  const caption = (title: string, sub: string, point: T.Vector3, kind: string) => {
    const node = document.createElement("span"),
      strong = document.createElement("strong"),
      small = document.createElement("small");
    node.className = `wiki-compute-label ${kind}`;
    const isMatrixNumber = kind.includes("ffn-matrix-number");
    if (isMatrixNumber) {
      node.style.opacity = "1";
      strong.style.color = mono.ink;
      strong.style.fontSize = "14px";
    } else if (kind.includes("ffn-structure-label")) {
      small.style.fontSize = "12px";
    }
    strong.textContent = title;
    small.textContent = sub;
    node.append(strong, small);
    overlay.append(node);
    captions.push({ node, strong, small, point, isMatrixNumber });
    return node;
  };
  const line = (points: T.Vector3[], color: string, role?: MatrixRole, isAccent = false) => {
    const geometry = new T.BufferGeometry().setFromPoints(points),
      material = new T.LineBasicMaterial({ color, toneMapped: false });
    routeMaterials.push({ mat: material, ...(role ? { role } : {}), isAccent });
    const item = new T.Line(geometry, material);
    content.add(item);
    return item;
  };
  const inputLabel = (text: string, count: number, update: (n: number) => void) => {
    const label = document.createElement("label"),
      select = document.createElement("select");
    label.textContent = text;
    select.setAttribute("aria-label", text);
    for (let i = 0; i < count; i++) select.add(new Option(String(i + 1), String(i)));
    select.addEventListener("change", () => {
      update(Number(select.value));
      animate(progress);
    });
    label.append(select);
    return { label, select };
  };
  const buildInspector = () => {
    inspector.replaceChildren();
    const choices = document.createElement("div");
    choices.className = "wiki-compute-choices";
    const title = document.createElement("strong");
    title.className = "wiki-compute-choice-title";
    title.textContent = "追踪一个中间通道";
    choices.append(title);
    const select = inputLabel("中间通道", FFN.gate.length, (n) => {
      column = n;
    });
    colSelect = select.select;
    choices.append(select.label);
    description = document.createElement("p");
    description.className = "wiki-compute-description";
    formula = document.createElement("strong");
    values = document.createElement("div");
    formula.className = "wiki-compute-formula";
    values.className = "wiki-compute-values";
    inspector.append(description, formula, values, choices);
    const stack = document.createElement("div"),
      active = document.createElement("div"),
      sizing = document.createElement("div");
    stack.className = sizing.className = "wiki-scene-stable-stack";
    sizing.setAttribute("aria-hidden", "true");
    sizing.inert = true;
    active.append(description, formula, values);
    const current = { description, formula, values, column, downColumn };
    // Measure text-only alternatives once; no extra 3D scenes or per-frame layout reads.
    for (const p of [0.19, 0.39, 0.54, 0.74, 0.98, 1]) {
      for (const channel of FFN.gate.keys()) {
        const sample = document.createElement("div");
        description = current.description.cloneNode(false) as HTMLElement;
        formula = current.formula.cloneNode(false) as HTMLElement;
        formula.className = "wiki-compute-subformula";
        formula.style.cssText =
          "display:block;font:600 var(--text-compact)/1.7 var(--font-mono);min-height:46px;overflow-wrap:anywhere;";
        values = current.values.cloneNode(false) as HTMLElement;
        column = channel;
        downColumn = channel % FFN.output.length;
        lastReadout = "";
        updateReadout(p);
        sample.append(description, formula, values);
        sizing.append(sample);
      }
    }
    ({ description, formula, values, column, downColumn } = current);
    lastReadout = "";
    stack.append(active, sizing);
    inspector.prepend(stack);
  };
  const buildSwiGLU = () => {
    const heading = document.createElement("div");
    heading.className = "wiki-swiglu-focus-title";
    const headingTitle = document.createElement("strong"),
      hint = document.createElement("span");
    heading.append(headingTitle, hint);
    overlay.append(heading);
    const key = document.createElement("div");
    key.className = "wiki-swiglu-key";
    key.style.position = "static";
    key.style.flexWrap = "wrap";
    key.style.gap = "4px 12px";
    key.style.marginTop = "2px";
    for (const [role, text] of [
      ["input", "输入 n"],
      ["weight", "权重 W"],
      ["partial", "中间量 g,u,s"],
      ["output", "门控与输出 h,Δ"],
    ] as const) {
      const item = document.createElement("span");
      item.style.setProperty("--scene-weight", mono.roles[role].ink);
      item.textContent = text;
      key.append(item);
      legendSwatches.push({ el: item, role });
    }
    heading.append(key);
    const choice = inputLabel("down 输出", FFN.output.length, (n) => {
      downColumn = n;
    });
    const operationLabel = document.createElement("label"),
      operationSelect = document.createElement("select");
    operationLabel.textContent = "查看计算";
    operationSelect.setAttribute("aria-label", "查看计算");
    for (const [id, text] of [
      ["gate", "gate 投影"],
      ["up", "up 投影"],
      ["silu", "SiLU"],
      ["multiply", "逐通道门控"],
      ["down", "down 投影"],
    ])
      operationSelect.add(new Option(text, id));
    operationSelect.addEventListener("change", () =>
      seekProgress(SWIGLU_START[operationSelect.value as keyof typeof SWIGLU_START]),
    );
    operationLabel.append(operationSelect);
    inspector.querySelector(".wiki-compute-choices")!.append(choice.label, operationLabel);
    const group = (draw: () => void) => {
      const from = content.children.length,
        firstLabel = captions.length;
      draw();
      const mesh = new T.Group();
      for (const child of content.children.slice(from)) mesh.add(child);
      content.add(mesh);
      const labels = captions.slice(firstLabel);
      for (const c of labels) c.group = mesh;
      return { mesh, labels };
    };
    const setText = (node: HTMLElement, text: string, sub = "") => {
      if (node.firstElementChild!.textContent !== text) node.firstElementChild!.textContent = text;
      if (node.lastElementChild!.textContent !== sub) node.lastElementChild!.textContent = sub;
    };
    const modelCells = new Map<string, Cell>(),
      modelLabels = new Map<SwiNode, HTMLElement>();
    const cellKey = (c: SwiCell) => `${c.node}/${c.row}/${c.col}`;
    const structure = group(() => {
      // Keep the complete structure visible, with no backing panels behind the tensors.
      for (const id of Object.keys(SWIGLU_STRUCTURE) as SwiNode[]) {
        const node = SWIGLU_STRUCTURE[id],
          rows = node.values.length,
          cols = node.values[0]!.length,
          role = swigluNodeRole(id);
        frame(
          v(node.at[0]!, node.at[1]!, 0),
          v(cols * 0.62 - 0.04, rows * 0.62 - 0.04, 0.28),
          mono.roles[role].ink,
          role,
        );
        node.values.forEach((rr, row) => {
          rr.forEach((value, col) => {
            const ref = { node: id, row, col },
              at = v(...swigluCellPoint(ref));
            const c = cell(value, at, v(0.54, 0.54, 0.4), role);
            const edgeMat = new T.LineBasicMaterial({
              color: mono.roles[role].ink,
              transparent: true,
              opacity: 0.72,
              toneMapped: false,
            });
            const edgeSeg = new T.LineSegments(edges, edgeMat);
            c.edgeMat = edgeMat;
            c.edgeSeg = edgeSeg;
            c.mesh.add(edgeSeg);
            const bracketMat = new T.LineBasicMaterial({
              color: mono.emptySlot,
              transparent: true,
              opacity: 0.82,
              toneMapped: false,
            });
            const bracketSeg = new T.LineSegments(bracketGeo, bracketMat);
            bracketSeg.visible = false;
            c.bracketMat = bracketMat;
            c.bracketSeg = bracketSeg;
            c.mesh.add(bracketSeg);
            modelCells.set(cellKey(ref), c);
            const op = (
              {
                W_gate: "gate",
                W_up: "up",
                g: "silu",
                s: "multiply",
                u: "multiply",
                h: "down",
                W_down: "down",
                delta: "down",
              } as Record<string, keyof typeof SWIGLU_START>
            )[id];
            if (op) {
              c.mesh.userData.operation = op;
              c.mesh.userData.channel = id === "W_down" || id === "delta" ? undefined : col;
              c.mesh.userData.downColumn = id === "W_down" || id === "delta" ? col : undefined;
              pickable.push(c.mesh);
            }
          });
        });
        const label = caption(
          node.title,
          `${rows} × ${cols}`,
          id === "W_down"
            ? v(-2.85, node.at[1]!, 0)
            : id === "h"
              ? v(-3.35, node.at[1]!, 0)
              : id === "u"
                ? v(-3.35, node.at[1]! - 1.05, 0)
                : id === "g"
                  ? v(4.95, node.at[1]! + 0.15, 0)
                  : id === "s"
                    ? v(4.95, node.at[1]! - 0.15, 0)
                    : id === "delta"
                      ? v(0, node.at[1]! - 1.25, 0)
                      : v(
                          node.at[0]!,
                          node.at[1]! + (id === "n" ? 1.35 : rows * 0.31 + (rows > 1 ? 0.88 : 0.56)),
                          0,
                        ),
          "ffn-structure-label",
        );
        label.dataset.structureNode = id;
        modelLabels.set(id, label);
      }
      // These are the same tensor ports used by the moving copies, not a second diagram of buttons.
      const port = (node: SwiNode, side: "left" | "right" | "top" | "bottom") =>
        v(...swigluTensorPort(node, side));
      const routes = [
        [port("n", "bottom"), v(0, 7.85, 0), v(-4.6, 7.85, 0), v(-4.6, 4.5, 0), port("W_up", "left")],
        [port("n", "bottom"), v(0, 7.85, 0), v(4.6, 7.85, 0), v(4.6, 4.5, 0), port("W_gate", "right")],
        [port("W_up", "bottom"), port("u", "top")],
        [port("W_gate", "bottom"), port("g", "top")],
        [port("g", "bottom"), port("s", "top")],
        [port("u", "left"), v(-4.6, 2.3, 0), v(-4.6, -1.3, 0), port("h", "left")],
        [port("s", "bottom"), v(2.4, -1.3, 0), port("h", "right")],
        [port("h", "bottom"), v(0, -2.4, 0), v(3.9, -2.4, 0), v(3.9, -4.7, 0), port("W_down", "right")],
        [port("W_down", "bottom"), port("delta", "top")],
      ];
      routes.forEach((points) => {
        line(points, mono.roles.output.ink, undefined, true);
        const end = points.at(-1)!,
          direction = end.clone().sub(points.at(-2)!).normalize();
        const side = v(-direction.y, direction.x, 0).multiplyScalar(0.13);
        line(
          [
            end.clone().addScaledVector(direction, -0.24).add(side),
            end,
            end.clone().addScaledVector(direction, -0.24).sub(side),
          ],
          mono.roles.output.ink,
          undefined,
          true,
        );
      });
    });
    const source = (ref: SwiCell, targetGroup: T.Group) => {
      const world = structure.mesh.localToWorld(v(...swigluCellPoint(ref)));
      return targetGroup.worldToLocal(world);
    };
    const slab = (value: number, at: T.Vector3, size: T.Vector3, role: MatrixRole = "output") => {
      const c = cell(value, at, size, role);
      const material = new T.LineBasicMaterial({
        color: mono.gridInk,
        transparent: true,
        opacity: 0.78,
        toneMapped: false,
      });
      const edgeSeg = new T.LineSegments(edges, material);
      c.edgeMat = material;
      c.edgeSeg = edgeSeg;
      c.mesh.add(edgeSeg);
      const bracketMat = new T.LineBasicMaterial({
        color: mono.emptySlot,
        transparent: true,
        opacity: 0.9,
        toneMapped: false,
      });
      const bracketSeg = new T.LineSegments(bracketGeo, bracketMat);
      bracketSeg.visible = false;
      c.bracketMat = bracketMat;
      c.bracketSeg = bracketSeg;
      c.mesh.add(bracketSeg);
      return c;
    };
    // The copied cell and its connector share the exact same endpoints throughout extraction and return.
    const transfer = (
      c: Cell,
      ref: SwiCell,
      target: T.Vector3,
      size: T.Vector3,
      amount: number,
      g: T.Group,
      rotation: "x" | "y" | null = null,
    ) => {
      c.mesh.position.copy(source(ref, g)).lerp(target, amount);
      const originSize = structure.mesh.getWorldScale(v(1, 1, 1)).divide(g.getWorldScale(v(1, 1, 1)));
      c.mesh.scale.copy(originSize.multiply(v(0.54, 0.54, 0.4))).lerp(size, amount);
      c.mesh.rotation.set(0, 0, 0);
      c.mesh.rotation.y = (structure.mesh.rotation.y - g.rotation.y) * (1 - amount);
      if (rotation) c.mesh.rotation[rotation] += (Math.PI / 2) * amount;
    };
    const views: { mesh: T.Group; labels: Caption[] }[] = [];
    const dotViews: ((p: number) => void)[] = [];
    for (const down of [false, true]) {
      const count = down ? FFN.product.length : FFN.input.length,
        columns = down ? FFN.output.length : FFN.gate.length,
        inputRole: MatrixRole = down ? "output" : "input",
        outputRole: MatrixRole = down ? "output" : "partial";
      let update: (p: number) => void;
      const view = group(() => {
        const outlines: T.LineSegments[] = [];
        // Keep the tensor's rows and columns intact; numbers belong to its cell faces.
        const rowPitch = down ? 1.06 : 1.18,
          cellH = down ? 0.98 : 1.1,
          cellW = colPitch - 0.12;
        const matrix = (name: string, rows: number, cols: number, at: T.Vector3, role: MatrixRole) => {
          outlines.push(
            frame(at, v(cols * colPitch + 0.08, rows * rowPitch + 0.08, 0.44), mono.roles[role].ink, role),
          );
          return Array.from({ length: rows * cols }, (_, i) => {
            const row = Math.floor(i / cols),
              col = i % cols,
              point = at
                .clone()
                .add(v((col - (cols - 1) / 2) * colPitch, ((rows - 1) / 2 - row) * rowPitch, 0));
            const c = slab(0, point, v(cellW, cellH, 0.42), role);
            const label = caption("", "", point, "ffn-matrix-number");
            label.dataset.matrix = name;
            label.dataset.row = String(row);
            label.dataset.col = String(col);
            captions.at(-1)!.face = c.mesh;
            return { cell: c, label, row, col };
          });
        };
        const inputY = down ? 8.1 : 9.4,
          weightY = down ? 2.2 : 3.4,
          termY = down ? -2.8 : -2.6,
          outputY = down ? -5.8 : -5.9;
        const inputs = matrix("input", 1, count, v(0, inputY, 0), inputRole),
          weights = matrix("weight", count, columns, v(0, weightY, 0), "weight"),
          terms = matrix("product", 1, count, v(0, termY, 0.7), "partial"),
          outputs = matrix("output", 1, columns, v(0, outputY, 0.7), outputRole);
        const inputTitle = caption("", "", v(0, down ? 9.35 : 10.75, 0), "ffn-axis"),
          weightTitle = caption("", "", v(0, weightY + (count * rowPitch) / 2 + 0.76, 0), "ffn-axis"),
          productTitle = caption("", "", v(0, down ? -1.35 : -1.0, 0.7), "ffn-axis"),
          outputTitle = caption("", "", v(0, down ? -7.25 : -7.4, 0.7), "ffn-axis");
        const sum = line(
          Array.from({ length: 4 }, () => v(0, 0, 0)),
          mono.roles[outputRole].ink,
          outputRole,
        );
        const contribution = slab(0, v(0, 0, 0), v(1.72, 1.2, 0.42), "partial");
        const originLines = [
          line([v(0, 0, 0), v(1, 0, 0)], mono.roles[inputRole].ink, inputRole),
          line([v(0, 0, 0), v(1, 0, 0)], mono.roles.weight.ink, "weight"),
        ];
        const returnLine = line([v(0, 0, 0), v(1, 0, 0)], mono.roles[outputRole].ink, outputRole);
        const paint = (
          c: Cell,
          role: MatrixRole,
          current: boolean,
          selected = true,
          empty = false,
          labelEl?: HTMLElement,
        ) => {
          c.role = role;
          c.mesh.material.color.set(empty ? mono.paper : mono.roles[role].fill);
          c.mesh.material.opacity = empty ? 0.92 : 1;
          if (c.edgeSeg) c.edgeSeg.visible = !empty;
          if (c.edgeMat) {
            c.edgeMat.color.set(current ? mono.focus : selected ? mono.roles[role].ink : mono.gridInk);
            c.edgeMat.opacity = current ? 1 : selected ? 0.86 : 0.45;
          }
          if (c.bracketSeg && c.bracketMat) {
            c.bracketSeg.visible = empty;
            c.bracketMat.color.set(current ? mono.focus : selected ? mono.roles[role].ink : mono.emptySlot);
            c.bracketMat.opacity = current ? 1 : 0.88;
          }
          if (labelEl) {
            (labelEl.firstElementChild as HTMLElement).style.color = empty ? mono.emptySlot : mono.ink;
            const cap = captions.find((item) => item.node === labelEl);
            if (cap) cap.isEmptySlot = empty;
          }
        };
        update = (p) => {
          const f = swigluFocus(p, column, downColumn),
            t = swigluTransfer(p, column, downColumn);
          const expanded = t.extract === 1,
            returning = t.returning > 0,
            adding = f.calculation === "sum",
            multiplying = f.calculation === "multiply",
            active = f.active,
            weightNode: SwiNode = down ? "W_down" : f.operation === "up" ? "W_up" : "W_gate",
            outputName = down ? "Δ" : f.operation === "up" ? "u" : "g";
          view.labels.forEach(({ node }) => {
            node.style.visibility = expanded && !returning ? "visible" : "hidden";
          });
          outlines.forEach((outline) => {
            outline.visible = expanded && !returning;
          });
          setText(inputTitle, `输入 ${down ? "h" : "n"} · 1 × ${count}`);
          setText(weightTitle, `W_${f.operation} · ${count} × ${columns}`);
          setText(
            productTitle,
            f.calculation === "complete"
              ? `${outputName}[${f.column + 1}] = ${fmt(f.sum)}`
              : fmtEq(f.equation),
            adding
              ? `加入第 ${active + 1} 项 · 已完成 ${f.added}/${count}`
              : multiplying
                ? `第 ${active + 1} 项 · 输入与权重同亮`
                : f.calculation === "complete"
                  ? `${count} 项相加完成，即将写回`
                  : "保持输入顺序，接着逐项相加",
          );
          setText(outputTitle, `${outputName} · 1 × ${columns}`, `只写入第 ${f.column + 1} 格`);
          inputs.forEach((item, k) => {
            transfer(item.cell, t.inputs[k]!, item.cell.point, v(cellW, cellH, 0.42), t.unfold, view.mesh);
            item.cell.mesh.visible = t.unfold > 0;
            paint(item.cell, inputRole, multiplying && k === active, true, false, item.label);
            setText(item.label, fmt(f.input[k]!));
            item.label.dataset.current = String(multiplying && k === active);
          });
          weights.forEach((item) => {
            const selected = item.col === f.column,
              current = multiplying && selected && item.row === active;
            // The selected column protrudes from the complete grid without losing its row alignment.
            const target = item.cell.point.clone().add(v(0, 0, selected ? 0.32 : 0));
            transfer(
              item.cell,
              { node: weightNode, row: item.row, col: item.col },
              target,
              v(cellW, cellH, selected ? 0.7 : 0.42),
              t.unfold,
              view.mesh,
            );
            item.cell.mesh.visible = t.unfold > 0;
            paint(item.cell, "weight", current, selected, false, item.label);
            setText(item.label, fmt(f.weights[item.row]![item.col]!));
            item.label.dataset.current = String(current);
            item.label.dataset.selected = String(selected);
          });
          terms.forEach((term, k) => {
            const amount = f.arrivals[k]!;
            term.cell.mesh.visible = expanded && !returning;
            paint(
              term.cell,
              "partial",
              (multiplying || adding) && k === active,
              amount === 1,
              amount < 1,
              term.label,
            );
            setText(term.label, amount === 1 ? fmt(f.products[k]!) : "");
            term.label.dataset.current = String((multiplying || adding) && k === active);
            term.label.dataset.term = String(k);
            term.label.dataset.product = fmt(f.products[k]!);
          });
          const output = outputs[f.column]!;
          outputs.forEach((item, j) => {
            const selected = j === f.column,
              hasValue = selected && (adding || f.added > 0);
            item.cell.mesh.visible = expanded && (!returning || (selected && t.returning < 1));
            if (selected)
              transfer(
                item.cell,
                t.outputs[0]!,
                item.cell.point,
                v(cellW, cellH, 0.42),
                1 - t.returning,
                view.mesh,
              );
            else {
              item.cell.mesh.position.copy(item.cell.point);
              item.cell.mesh.rotation.set(0, 0, 0);
              item.cell.mesh.scale.set(cellW, cellH, 0.42);
            }
            paint(item.cell, outputRole, selected && f.added > 0, selected, !hasValue, item.label);
            setText(item.label, hasValue ? fmt(f.sum) : "");
            item.label.dataset.current = String(selected);
            item.label.dataset.outputColumn = String(j);
          });
          // The product row stays readable while one contribution folds into the selected output slot.
          const term = terms[active]!,
            reduction = f.reductions[active]!,
            start = cellSurfacePoint(term.cell.mesh, term.cell.point.clone().add(v(0, -1, 0))),
            end = cellSurfacePoint(output.cell.mesh, output.cell.point.clone().add(v(0, 1, 0)));
          const midY = (termY + outputY) / 2;
          const path = [start, v(start.x, midY, start.z), v(end.x, midY, end.z), end];
          sum.geometry.setFromPoints(path);
          sum.geometry.computeBoundingSphere();
          sum.visible = expanded && adding && f.added < count && !returning;
          contribution.mesh.visible = sum.visible && reduction > 0 && reduction < 1;
          contribution.mesh.position.copy(pointAlongComputePath(path, reduction));
          contribution.mesh.scale.set(1.05 * (1 - reduction * 0.25), 0.44, 0.3);
          colorCell(contribution, true, 0.85, "partial");
          [t.inputs[0]!, { node: weightNode, row: 0, col: 0 }].forEach((ref, i) => {
            originLines[i]!.geometry.setFromPoints([
              source(ref as SwiCell, view.mesh),
              i === 0 ? inputs[0]!.cell.mesh.position : weights[0]!.cell.mesh.position,
            ]);
            originLines[i]!.visible = t.extract > 0 && t.extract < 1;
          });
          returnLine.geometry.setFromPoints([output.cell.point, source(t.outputs[0]!, view.mesh)]);
          returnLine.visible = returning && t.returning < 1;
        };
      });
      views.push(view);
      dotViews.push((p) => update(p));
    }
    let gateUpdate: (p: number) => void;
    const gateView = group(() => {
      const gateCellW = colPitch - 0.12;
      const rowFrames = [
        frame(
          v(0, 8.2, 0),
          v(FFN.gate.length * colPitch + 0.08, 1.24, 0.44),
          mono.roles.partial.ink,
          "partial",
        ),
        frame(
          v(0, 4.4, 0),
          v(FFN.gate.length * colPitch + 0.08, 1.24, 0.44),
          mono.roles.scalar.ink,
          "scalar",
        ),
        frame(v(0, -1.4, 0), v(FFN.gate.length * colPitch + 0.08, 1.24, 0.06), mono.structLine),
      ];
      const firstTitle = caption("", "", v(0, 9.75, 0), "ffn-axis"),
        secondTitle = caption("", "", v(0, 5.95, 0), "ffn-axis"),
        resultTitle = caption("", "", v(0, 2.35, 0), "ffn-axis"),
        zeroTitle = caption(
          "0 面",
          "",
          v(FFN.gate.length * (colPitch / 2) + 0.7, -2.1, 0),
          "ffn-gate-effect",
        ),
        explanation = caption("", "", v(0, -7.1, 0), "ffn-axis ffn-gate-explanation");
      const channels = Array.from({ length: FFN.gate.length }, (_, j) => {
        const x = (j - (FFN.gate.length - 1) / 2) * colPitch;
        const input = slab(0, v(x, 8.2, 0), v(gateCellW, 1.16, 0.42), "partial"),
          factor = slab(0, v(x, 4.4, 0), v(gateCellW, 1.16, 0.42), "scalar"),
          result = slab(0, v(x, -1.4, 0), v(gateCellW, 1.16, 0.42), "output");
        // Project result-row numbers from a shared constant-Z reading plane (z = 0.2142, matching input/factor faces)
        // so 3D Z-extrusion remains visually clear without parallax-shifting adjacent columns under orbit rotation.
        const labels = [input, factor, result].map((c, i) => {
          const anchorPoint = i === 2 ? v(x, -1.4, 0.2142) : c.point;
          const label = caption("", "", anchorPoint, "ffn-matrix-number ffn-gate-number");
          label.dataset.gateRole = ["before", "factor", "after"][i]!;
          label.dataset.channel = String(j);
          if (i < 2) captions.at(-1)!.face = c.mesh;
          return label;
        });
        const ghost = frame(v(x, -1.4, 0), v(gateCellW, 1.16, 1), mono.structLine);
        const zero = line(
          [v(x - gateCellW / 2, -2.1, 0), v(x + gateCellW / 2, -2.1, 0)],
          mono.roles.weight.ink,
          "weight",
        );
        const effect = caption("", "", v(x, -4.9, 0), "ffn-gate-effect");
        const origins = [
          line([v(0, 0, 0), v(1, 0, 0)], mono.structLine),
          line([v(0, 0, 0), v(1, 0, 0)], mono.structLine),
        ];
        const back = line([v(0, 0, 0), v(1, 0, 0)], mono.roles.output.ink, "output");
        return { input, factor, result, labels, ghost, zero, effect, origins, back };
      });
      gateUpdate = (p) => {
        const t = swigluTransfer(p, column, downColumn),
          g = swigluGateState(p),
          expanded = t.extract === 1,
          returning = t.returning > 0,
          collapse = computeWindow(t.local, 0.82, 0.9),
          visible = expanded && !returning,
          factorRole: MatrixRole = g.silu ? "scalar" : "partial",
          resultRole: MatrixRole = g.silu ? "partial" : "output";
        gateView.labels.forEach(({ node }) => {
          node.style.visibility = visible ? "visible" : "hidden";
        });
        rowFrames.forEach((f) => {
          f.visible = visible;
        });
        zeroTitle.style.visibility = visible && collapse === 0 ? "visible" : "hidden";
        setText(firstTitle, g.silu ? "gate 输出 g · 1 × 6" : "内容 u · 1 × 6");
        setText(secondTitle, g.silu ? "× 每格自己的 sigmoid(g)" : "× 门控系数 s · 1 × 6");
        setText(
          resultTitle,
          g.silu ? "SiLU 结果 s · 1 × 6" : "门控结果 h · 1 × 6",
          "同一列相乘，通道之间不相加",
        );
        const selected = g.channels[column]!;
        setText(
          explanation,
          `通道 ${column + 1} · ${selected.effect}${g.complete ? "" : "中"}`,
          `${formatComputeProduct(selected.before, selected.factor, 3)} ${g.complete ? `≈ ${fmt(selected.result)}` : "= …"}`,
        );
        channels.forEach((lane, j) => {
          const c = g.channels[j]!,
            active = j === column;
          transfer(
            lane.input,
            t.inputs[j]!,
            lane.input.point,
            v(gateCellW, 1.16, 0.42),
            t.unfold,
            gateView.mesh,
          );
          lane.input.mesh.visible = t.unfold > 0;
          if (g.silu) {
            lane.factor.mesh.position.copy(lane.factor.point);
            lane.factor.mesh.rotation.set(0, 0, 0);
            lane.factor.mesh.scale.set(gateCellW, 1.16, 0.42);
            lane.factor.mesh.visible = expanded && !returning;
          } else {
            transfer(
              lane.factor,
              t.weights[j]!,
              lane.factor.point,
              v(gateCellW, 1.16, 0.42),
              t.unfold,
              gateView.mesh,
            );
            lane.factor.mesh.visible = t.unfold > 0;
          }
          // All channel volumes share the same zero face and scale. Ghosts preserve the original value.
          const depth = c.shapeValue * 1.3;
          lane.result.mesh.position.copy(lane.result.point).add(v(0, 0, depth / 2));
          lane.result.mesh.scale.set(gateCellW, 1.16, Math.max(0.015, Math.abs(depth)));
          lane.result.mesh.rotation.set(0, 0, 0);
          lane.ghost.position.copy(lane.result.point).add(v(0, 0, (c.before * 1.3) / 2));
          lane.ghost.scale.set(gateCellW, 1.16, Math.abs(c.before) * 1.3);
          (lane.ghost.material as T.LineBasicMaterial).opacity = active ? 0.65 : 0.28;
          lane.ghost.visible = lane.zero.visible = visible && collapse === 0;
          lane.result.mesh.position.lerp(lane.result.point, collapse);
          lane.result.mesh.scale.lerp(v(gateCellW, 1.16, 0.42), collapse);
          if (returning)
            transfer(
              lane.result,
              t.outputs[j]!,
              lane.result.point,
              v(gateCellW, 1.16, 0.42),
              1 - t.returning,
              gateView.mesh,
            );
          lane.result.mesh.visible = expanded && t.returning < 1;
          const roles: [MatrixRole, MatrixRole, MatrixRole] = ["partial", factorRole, resultRole];
          [lane.input, lane.factor, lane.result].forEach((cellItem, i) => {
            const role = roles[i]!;
            const isEmpty = i === 2 && c.displayValue === null;
            cellItem.role = role;
            cellItem.mesh.material.color.set(mono.roles[role].fill);
            cellItem.mesh.material.opacity = 1;
            if (cellItem.edgeMat) {
              cellItem.edgeMat.color.set(active ? mono.focus : mono.roles[role].ink);
              cellItem.edgeMat.opacity = active ? 1 : 0.76;
            }
            const labelEl = lane.labels[i]!;
            (labelEl.firstElementChild as HTMLElement).style.color = isEmpty ? mono.emptySlot : mono.ink;
            const cap = captions.find((item) => item.node === labelEl);
            if (cap) cap.isEmptySlot = isEmpty;
          });
          setText(lane.labels[0]!, fmt(c.before));
          setText(lane.labels[1]!, formatMathNumber(c.factor.toString()));
          setText(lane.labels[2]!, c.displayValue === null ? "…" : fmt(c.displayValue));
          lane.labels.forEach((label) => {
            label.dataset.current = String(active);
          });
          lane.labels[2]!.dataset.before = String(c.before);
          lane.labels[2]!.dataset.after = String(c.result);
          lane.labels[2]!.dataset.complete = String(g.complete);
          setText(lane.effect, `${j + 1} ${c.factor < 0 ? "变号" : c.effect}`);
          lane.effect.dataset.current = String(active);
          lane.origins.forEach((wire, i) => {
            const ref = i === 0 ? t.inputs[j]! : t.weights[j];
            const mesh = i === 0 ? lane.input.mesh : lane.factor.mesh;
            wire.visible = Boolean(ref) && t.extract > 0 && t.extract < 1 && active;
            if (ref) wire.geometry.setFromPoints([source(ref, gateView.mesh), mesh.position]);
          });
          lane.back.geometry.setFromPoints([lane.result.point, source(t.outputs[j]!, gateView.mesh)]);
          lane.back.visible = returning && t.returning < 1 && active;
        });
        host.dataset.gateComplete = String(g.complete);
      };
    });
    views.push(gateView);
    animations.push((p) => {
      const t = swigluTransfer(p, column, downColumn),
        dot = t.phase === 0 || t.phase === 3;
      const stacked = isStacked();
      host.dataset.layout = stacked ? "stack" : "wide";
      structure.mesh.position.set(stacked ? 0 : -8.0, stacked ? 11.4 : 0.55, 0);
      structure.mesh.scale.setScalar(stacked ? 0.44 : 1.0);
      structure.mesh.rotation.y = 0;
      views.forEach((g, i) => {
        g.mesh.position.set(stacked ? 0 : 5.4, stacked ? -3.3 : 0.1, 0);
        g.mesh.rotation.y = 0.04;
        const visible = dot ? i === (t.phase === 3 ? 1 : 0) : i === 2;
        g.mesh.visible = visible;
        g.labels.forEach(({ node }) => {
          node.style.visibility = "hidden";
        });
      });
      content.updateMatrixWorld(true);
      const section = t.phase === 0 ? 0 : t.phase === 3 ? 2 : 1;
      const selected = new Set([...t.inputs, ...t.weights, ...t.outputs].map(cellKey));
      for (const [id, c] of modelCells) {
        const node = id.split("/")[0] as SwiNode,
          ready = swigluStructureState(p, node),
          active = selected.has(id),
          role = swigluNodeRole(node);
        if (node.startsWith("W_") || node === "n") {
          colorCell(c, active, active ? 1 : 0.78, role);
        } else {
          colorCell(c, active, ready ? 1 : 0.04, role);
        }
        // Resident parameters W and active structural nodes stay visible in place while working copies unfold (§3.2).
        c.mesh.visible = true;
      }
      for (const [id, label] of modelLabels) {
        const active = [...t.inputs, ...t.weights, ...t.outputs].some((ref) => ref.node === id),
          node = SWIGLU_STRUCTURE[id];
        label.dataset.active = String(active);
        label.dataset.ready = String(swigluStructureState(p, id));
        const compactName: Record<SwiNode, string> = {
          n: "n (1×4)",
          W_up: "W_up",
          W_gate: "W_gate",
          u: "u",
          g: "g",
          s: "s",
          h: "h",
          W_down: "W_down",
          delta: "Δ",
        };
        const strongEl = label.querySelector("strong");
        if (strongEl) strongEl.style.fontSize = stacked ? "12.5px" : "";
        if (stacked) {
          if (id === t.outputs[0]!.node && t.outputs.length === 1) {
            const col = t.outputs[0]!.col;
            setText(label, `Δ[${col + 1}]${t.returning === 1 ? `=${fmt(node.values[0]![col]!)}` : ""}`, "");
          } else {
            setText(label, compactName[id], "");
          }
        } else if (id === t.outputs[0]!.node && t.outputs.length === 1) {
          const col = t.outputs[0]!.col;
          setText(
            label,
            `${node.title}[${col + 1}]${t.returning === 1 ? ` = ${fmt(node.values[0]![col]!)}` : ""}`,
            "",
          );
        } else if (id === "n" || id === "delta") {
          setText(label, `${node.title} · 1 × ${node.values[0]!.length}`);
        } else
          setText(
            label,
            id === "s" ? "缩放系数 s" : id === "h" ? "逐通道乘积 h" : node.title,
            ["g", "u", "s", "h"].includes(id)
              ? ""
              : `${id === "W_gate" || id === "W_up" ? `${id} · ` : ""}${node.values.length} × ${node.values[0]!.length}`,
          );
      }
      if (dot) dotViews[t.phase === 3 ? 1 : 0]!(p);
      else gateUpdate(p);
      const target = SWIGLU_STRUCTURE[t.outputs[0]!.node].title,
        col = t.outputs[0]!.col + 1;
      const name = {
        gate: "gate 投影",
        up: "up 投影",
        silu: "SiLU",
        multiply: "逐通道门控",
        down: "down 投影",
      }[t.operation];
      const calculation = dot ? swigluFocus(p, column, downColumn).calculation : null;
      headingTitle.textContent = `${["双路投影", "门控汇合", "输出投影"][section]} / ${name} · ${t.returning > 0 ? "收回原位" : t.extract < 1 ? "从结构展开" : calculation === "multiply" ? "逐项相乘" : calculation === "sum" ? "逐项相加" : calculation === "complete" ? "结果就绪" : "计算"}`;
      hint.textContent =
        t.returning > 0
          ? t.outputs.length === 1
            ? `结果回到 ${target} 的第 ${col} 格；随后其他格按同样规则补齐。`
            : `六个结果按通道编号，写回 ${target} 的六个原位。`
          : dot
            ? `输入行 × 权重第 ${col} 列：同亮的两格相乘，逐项填入乘积行，再相加写回输出第 ${col} 格。`
            : t.operation === "silu"
              ? "六列各算自己的 g × sigmoid(g)。系数在 0 到 1 之间，只压小幅度、保留符号；轮廓保留原值。"
              : "六列独立相乘。轮廓保留原值，实体深度表示大小；负系数让结果越过零面、改变符号。";
      host.dataset.operation = t.operation;
      host.dataset.calculation = calculation ?? "gate";
      host.dataset.transfer = t.returning > 0 ? "return" : t.extract < 1 ? "extract" : "compute";
      host.dataset.structureVisible = "true";
      host.dataset.outputReady = String(swigluStructureState(p, "delta"));
      host.dataset.spatialMeaning = "structure-extraction-compute-writeback";
      host.dataset.structureCells = String(modelCells.size);
      host.dataset.unfold = t.unfold.toFixed(3);
      operationSelect.value = t.operation;
      choice.select.value = String(downColumn);
    });
  };

  const updateReadout = (readProgress = progress) => {
    const swiglu = swigluTimeline(readProgress),
      phase = swiglu.phase,
      focus = swigluFocus(readProgress, column, downColumn),
      downReady = swigluStructureState(readProgress, "delta"),
      key = `${phase}/${column}/${downColumn}/${swiglu.operation}/${focus.calculation}/${swiglu.active}/${swiglu.made}/${swiglu.added}/${swiglu.silu === 1}/${swiglu.pair === 1}/${downReady}`;
    if (key === lastReadout) return;
    lastReadout = key;
    colSelect.value = String(column);
    const f = focus,
      dot = phase === 0 || phase === 3;
    const symbol = phase === 3 ? "Δ" : f.operation === "up" ? "u" : "g";
    if (dot) {
      description.textContent = `${phase === 3 ? "门控后的 h" : "同一份输入 n"}的第 k 项，与 W_${f.operation} 第 ${f.column + 1} 列的第 k 行相乘。${f.input.length} 个乘积按输入顺序排成一行，相加后只写入 ${symbol}[${f.column + 1}] 这一格。其余输出列按相同规则计算。`;
      formula.textContent = `${f.calculation === "multiply" ? `第 ${f.active + 1} 项` : `${symbol}[${f.column + 1}]`}：${fmtEq(f.equation)}`;
      values.replaceChildren(
        ...f.products.map((n, k) => {
          const item = document.createElement("div"),
            name = document.createElement("span"),
            equation = document.createElement("strong");
          item.className = "wiki-compute-term-row";
          item.dataset.active = String(
            (f.calculation === "multiply" || f.calculation === "sum") && k === f.active,
          );
          item.dataset.done = String(k < f.added);
          name.textContent = `输入维 ${k + 1}`;
          equation.textContent = `${fmtEq(formatComputeProduct(f.input[k]!, f.weights[k]![f.column]!))} = ${k < f.made ? fmt(n) : "…"}`;
          item.append(name, equation);
          return item;
        }),
      );
      const p = document.createElement("p");
      p.textContent =
        phase === 3
          ? downReady
            ? `down 的每一列都读取全部六个 h；四列全部写回得到 [${FFN.output.map(fmt).join(", ")}]。这里还没有加残差。`
            : f.calculation === "complete"
              ? `down 的每一列都读取全部六个 h；当前第 ${f.column + 1} 列已算出 Δ[${f.column + 1}] = ${fmt(f.sum)}，正写回完整结构 Δ，其余列按同样规则补齐。这里还没有加残差。`
              : `down 的每一列都读取全部六个 h；当前正计算第 ${f.column + 1} 列（Δ 其余格待写回）。这里还没有加残差。`
          : "两路使用同一份 n，但各自读取不同权重。完整 3D 结构始终保留，放大部分从高亮格取出，结果返回原格。";
      values.append(p);
    } else {
      const j = column,
        gate = swigluGateState(readProgress),
        silu = gate.silu,
        selected = gate.channels[j]!;
      description.textContent = silu
        ? "六个 g 各自生成 sigmoid(g)，逐格相乘得到 SiLU(g)。上排是 g，中排是乘数，下排是结果；同一列配对。sigmoid(g) 在 0 到 1 之间，压小幅度、保留正负号。"
        : "六个通道各自相乘，没有跨通道相加。通道 1 的乘数大于 1，会放大；通道 2 的负乘数接近 0，压小并翻转。其余通道也由各自乘数独立决定。";
      formula.textContent = `${gate.complete ? "结果" : "计算中"} ${silu ? "s" : "h"}[${j + 1}]：${fmtEq(formatComputeProduct(selected.before, selected.factor, 3))} ${gate.complete ? `≈ ${fmt(selected.result)}` : "= …"}`;
      const table = document.createElement("table");
      table.className = "wiki-swiglu-values";
      table.setAttribute("aria-label", "门控前后逐通道对照");
      const head = table.createTHead().insertRow();
      ["通道", silu ? "g" : "原值 u", silu ? "sigmoid" : "乘数", "结果"].forEach((text) => {
        const th = document.createElement("th");
        th.textContent = text;
        head.append(th);
      });
      gate.channels.forEach((channel, j) => {
        const rr = table.insertRow();
        rr.dataset.active = String(j === column);
        [
          String(j + 1),
          formatMathNumber(channel.before),
          formatMathNumber(channel.factor.toString()),
          gate.complete ? formatMathNumber(channel.result) : "…",
        ].forEach((n) => {
          rr.insertCell().textContent = n;
        });
      });
      const p = document.createElement("p");
      p.textContent =
        "轮廓保留门控前的深度，实体显示门控后的大小，负号 − 直接标示正负；结果格在形变完成后显示数值。示意数逐步取两位小数。";
      values.replaceChildren(table, p);
    }
    host.dataset.selection = `0,${column}`;
  };
  const getHeaderHeight = () => (width > 0 && width < 580 ? 116 : 90);
  const render = () => {
    const header = getHeaderHeight(),
      plotHeight = Math.max(1, height - header);
    renderer.setViewport(0, 0, width, plotHeight);
    renderer.render(scene, camera);
    const project = (point: T.Vector3) => {
      point.project(camera);
      return { x: ((point.x + 1) * width) / 2, y: header + ((1 - point.y) * plotHeight) / 2 };
    };
    const occupied: LabelRect[] = [];
    const tensorRects = new Map<SwiNode, LabelRect>();
    // Reserve the actual projected tensor faces, including the outlines left during unfolding.
    for (const item of captions) {
      const id = item.node.dataset.structureNode as SwiNode | undefined;
      if (!id || !item.group) continue;
      const tensor = SWIGLU_STRUCTURE[id];
      const halfX = tensor.values[0]!.length * 0.31;
      const halfY = tensor.values.length * 0.31;
      const corners = [-1, 1].flatMap((x) =>
        [-1, 1].map((y) =>
          project(
            v(tensor.at[0]! + x * halfX, tensor.at[1]! + y * halfY, 0.3).applyMatrix4(
              item.group!.matrixWorld,
            ),
          ),
        ),
      );
      const left = Math.min(...corners.map((p) => p.x)),
        top = Math.min(...corners.map((p) => p.y));
      const rect: LabelRect = {
        x: left - 4,
        y: top - 4,
        width: Math.max(...corners.map((p) => p.x)) - left + 8,
        height: Math.max(...corners.map((p) => p.y)) - top + 8,
      };
      occupied.push(rect);
      tensorRects.set(id, {
        x: left,
        y: top,
        width: rect.width - 8,
        height: rect.height - 8,
      });
    }
    const links: string[] = [];
    leaders.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const stacked = isStacked();
    const dividerX = stacked ? width - 10 : project(v(-0.75, 0, 0)).x;
    const structureBottomY = stacked ? project(v(0, 7.1, 0)).y : height - 16;
    const bounds: LabelRect = {
      x: 10,
      y: header + 10,
      width: stacked ? Math.max(120, width - 20) : Math.max(160, Math.min(width - 20, dividerX - 14)),
      height: Math.max(96, Math.min(plotHeight - 28, structureBottomY - (header + 14))),
    };
    const segHitsRect = (x1: number, y1: number, x2: number, y2: number, r: LabelRect) => {
      const pad = 2;
      const rx0 = r.x - pad,
        ry0 = r.y - pad,
        rx1 = r.x + r.width + pad,
        ry1 = r.y + r.height + pad;
      for (let step = 1; step < 12; step++) {
        const t = step / 12;
        const px = x1 + (x2 - x1) * t,
          py = y1 + (y2 - y1) * t;
        if (px > rx0 && px < rx1 && py > ry0 && py < ry1) return true;
      }
      return false;
    };
    const measure = (item: Caption) => {
      // Cache text measurements; playback must not force layout for every label on every frame.
      const text = item.node.textContent ?? "";
      if (item.measurement?.text !== text || item.measurement.viewport !== width) {
        item.measurement = {
          text,
          viewport: width,
          width: item.node.offsetWidth,
          height: item.node.offsetHeight,
        };
      }
      return item.measurement;
    };
    for (const item of captions) {
      const { node, point, group } = item;
      const p = item.face
        ? v(0, 0, 0.51).applyMatrix4(item.face.matrixWorld)
        : point.clone().applyMatrix4((group ?? content).matrixWorld);
      const anchor = project(p);
      let x = anchor.x,
        y = anchor.y;
      const structId = node.dataset.structureNode as SwiNode | undefined;
      if (structId && !item.face && !node.hidden && node.style.visibility !== "hidden") {
        const size = measure(item);
        const placed = placeSceneLabel(
          { x: x - size.width / 2, y: y - size.height / 2, width: size.width, height: size.height },
          occupied,
          bounds,
        );
        occupied.push(placed);
        x = placed.x + placed.width / 2;
        y = placed.y + placed.height / 2;
        const tRect = tensorRects.get(structId);
        const fromX = tRect ? Math.max(tRect.x, Math.min(x, tRect.x + tRect.width)) : anchor.x;
        const fromY = tRect ? Math.max(tRect.y, Math.min(y, tRect.y + tRect.height)) : anchor.y;
        const endX = Math.max(placed.x, Math.min(fromX, placed.x + placed.width)),
          endY = Math.max(placed.y, Math.min(fromY, placed.y + placed.height));
        if (Math.hypot(endX - fromX, endY - fromY) > 6) {
          const obstacles = [...tensorRects.entries()].filter(([k]) => k !== structId).map(([, r]) => r);
          const blocked = (ax: number, ay: number, bx: number, by: number) =>
            obstacles.some((r) => segHitsRect(ax, ay, bx, by, r));
          if (!blocked(fromX, fromY, endX, endY)) {
            links.push(`M${fromX.toFixed(1)},${fromY.toFixed(1)}L${endX.toFixed(1)},${endY.toFixed(1)}`);
          } else if (!blocked(fromX, fromY, endX, fromY) && !blocked(endX, fromY, endX, endY)) {
            links.push(
              `M${fromX.toFixed(1)},${fromY.toFixed(1)}L${endX.toFixed(1)},${fromY.toFixed(1)}L${endX.toFixed(1)},${endY.toFixed(1)}`,
            );
          } else if (!blocked(fromX, fromY, fromX, endY) && !blocked(fromX, endY, endX, endY)) {
            links.push(
              `M${fromX.toFixed(1)},${fromY.toFixed(1)}L${fromX.toFixed(1)},${endY.toFixed(1)}L${endX.toFixed(1)},${endY.toFixed(1)}`,
            );
          } else {
            const railX = endX < fromX ? bounds.x + 2 : bounds.x + bounds.width - 2;
            links.push(
              `M${fromX.toFixed(1)},${fromY.toFixed(1)}L${railX.toFixed(1)},${fromY.toFixed(1)}L${railX.toFixed(1)},${endY.toFixed(1)}L${endX.toFixed(1)},${endY.toFixed(1)}`,
            );
          }
        }
      }
      node.style.left = `${x}px`;
      node.style.top = `${y}px`;
    }
    leaderPath.setAttribute("d", links.join(""));
    host.dataset.drawCalls = String(renderer.info.render.calls);
  };
  const reset = () => {
    content.rotation.z = 0;
    content.updateMatrixWorld(true);
    const stacked = isStacked();
    const target = v(stacked ? 0 : -1.0, stacked ? 1.85 : 0.65, 0);
    controls.target.copy(target);
    // ~10.3 deg vertical reading-plane tilt (within 8–12 deg Monograph spec; orbit clamped <= 16.5 deg).
    camera.position.copy(target).add(v(1.05, 5.1, 28));
    camera.lookAt(target);
    const aspect = width / Math.max(1, height - getHeaderHeight()),
      half = stacked ? Math.max(14.8, 6.5 / aspect) : Math.max(12.2, 14.8 / aspect);
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    camera.updateProjectionMatrix();
    controls.update();
    render();
  };
  const animate = (p: number) => {
    progress = p;
    if (!initialized) return;
    for (const fn of animations) fn(p);
    host.dataset.phase = String(swigluTimeline(p).phase);
    host.dataset.progress = p.toFixed(3);
    updateReadout();
    render();
  };
  const clear = () => {
    disposeThreeTree(content, { skipGeometries: sharedGeometries });
    content.clear();
    captions.length = pickable.length = animations.length = 0;
    frameMaterials.length = routeMaterials.length = legendSwatches.length = 0;
    overlay.replaceChildren();
  };
  managed.setResizeHandler((nextWidth, nextHeight) => {
    width = nextWidth;
    height = nextHeight;
    renderer.setSize(width, height);
    if (initialized) {
      reset();
      animate(progress);
    }
  }, stage);
  managed.onTheme((nextPalette) => {
    mono = getMonographPalette(nextPalette.isBasalt);
    syncThemeTokens();
    leaders.style.stroke = mono.outlineInk;
    for (const fm of frameMaterials) {
      fm.mat.color.set(fm.role ? mono.roles[fm.role].ink : mono.structLine);
    }
    for (const rm of routeMaterials) {
      rm.mat.color.set(
        rm.isAccent ? mono.roles.output.ink : rm.role ? mono.roles[rm.role].ink : mono.structLine,
      );
    }
    for (const sw of legendSwatches) sw.el.style.setProperty("--scene-weight", mono.roles[sw.role].ink);
    for (const cap of captions) {
      if (cap.isMatrixNumber) {
        cap.strong.style.color = cap.isEmptySlot ? mono.emptySlot : mono.ink;
      }
    }
    if (initialized) animate(progress);
    else render();
  });
  const raycaster = new T.Raycaster();
  let downX = 0,
    downY = 0;
  const pointerDown = (e: PointerEvent) => {
    downX = e.clientX;
    downY = e.clientY;
  };
  const pointerUp = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const header = getHeaderHeight();
    if (e.clientY - rect.top < header) return;
    raycaster.setFromCamera(
      new T.Vector2(
        ((e.clientX - rect.left) / width) * 2 - 1,
        1 - ((e.clientY - rect.top - header) / (height - header)) * 2,
      ),
      camera,
    );
    const hit = raycaster.intersectObjects(pickable.filter((object) => object.parent?.visible !== false))[0];
    if (hit) {
      if (hit.object.userData.operation) {
        const data = hit.object.userData;
        if (data.channel !== undefined) column = data.channel;
        if (data.downColumn !== undefined) downColumn = data.downColumn;
        seekProgress(SWIGLU_START[data.operation as keyof typeof SWIGLU_START]);
        return;
      }
      if (hit.object.userData.down) downColumn = hit.object.userData.output[1];
      else column = hit.object.userData.output[1];
      animate(progress);
    }
  };
  renderer.domElement.addEventListener("pointerdown", pointerDown);
  renderer.domElement.addEventListener("pointerup", pointerUp);
  controls.addEventListener("change", render);
  managed.syncSize();
  return {
    update() {
      if (initialized) return;
      initialized = true;
      controls.minPolarAngle = 1.32;
      controls.maxPolarAngle = 1.54;
      controls.minAzimuthAngle = -0.14;
      controls.maxAzimuthAngle = 0.14;
      host.dataset.step = "2";
      buildInspector();
      buildSwiGLU();
      reset();
      animate(progress);
    },
    animate,
    reset,
    setGpuTier: managed.setGpuTier,
    dispose() {
      renderer.domElement.removeEventListener("pointerdown", pointerDown);
      renderer.domElement.removeEventListener("pointerup", pointerUp);
      clear();
      managed.dispose({ controls, extraResources: [box, edges, bracketGeo], removeCanvas: false });
      stage.remove();
      inspector.remove();
      delete host.dataset.compute;
      host.style.height = savedHostHeight;
      for (const [k, prev] of savedHostVars) {
        if (prev) host.style.setProperty(k, prev);
        else host.style.removeProperty(k);
      }
    },
  };
}
