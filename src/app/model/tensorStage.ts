import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { getTheme, subscribeTheme } from "../../design/theme";
import { resolveCatalogLayerSpec } from "../../sim/modelspec/draftWeights";
import { applyUnifiedToneMapping } from "../three/stageCalibration";
import {
  convexHull2D,
  isWriteFraction,
  type LayerTrace,
  motionAt,
  type Point2D,
  pointAtArcLength,
  type SampledPath2D,
  sampleRoundedPolyline,
  trimPolylineToSubHulls,
  wireEdgeState,
} from "./layerFlow";
import { opNumber } from "./layerIdentity";
import {
  attachPrismAttributes,
  createMatrixPrismMaterial,
  MONOGRAPH_EDGE_INK,
  MONOGRAPH_PRISM_METALNESS,
  MONOGRAPH_PRISM_ROUGHNESS,
  type PrismInstanceAttributes,
  type PrismVisualState,
  syncMatrixPrismTheme,
} from "./matrixPrismLook";
import { inks, layerParts, modelParts, type Part, type Pick, type SceneData } from "./tensorGeometry";

const PLAYHEAD_VERMILION = { porcelain: "#D9381E", basalt: "#F05D43" } as const;

const svg = "http://www.w3.org/2000/svg";
type Assembled = ReturnType<typeof modelParts> | ReturnType<typeof layerParts>;
const UNIT_CORNERS: ReadonlyArray<readonly [number, number, number]> = [
  [-0.5, -0.5, -0.5],
  [-0.5, -0.5, 0.5],
  [-0.5, 0.5, -0.5],
  [-0.5, 0.5, 0.5],
  [0.5, -0.5, -0.5],
  [0.5, -0.5, 0.5],
  [0.5, 0.5, -0.5],
  [0.5, 0.5, 0.5],
];

export function createStage(host: HTMLDivElement, canvas: HTMLCanvasElement) {
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
  });
  renderer.outputColorSpace = T.SRGBColorSpace;

  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-7, 7, 5, -5, 0.1, 120);
  const controls = new OrbitControls(camera, canvas);
  // Preserve vertical page scrolling when the model fills a narrow screen.
  canvas.style.touchAction = "pan-y pinch-zoom";
  controls.enableZoom = false;
  controls.enablePan = false;

  // Calibrated V2 Gallery Lighting Rig (§7.5: soft frontal key + neutral fill/rim for ceramic plinths)
  const keyLight = new T.DirectionalLight(0xfffdf9, 1.65);
  keyLight.position.set(-5, 9, 7);
  const fillLight = new T.DirectionalLight(0xeef2f7, 0.55);
  fillLight.position.set(6, 2, 5);
  const rimLight = new T.DirectionalLight(0xf4f7fb, 0.36);
  rimLight.position.set(3, 6, -6);
  const hemiLight = new T.HemisphereLight(0xffffff, 0xe8e6e0, 0.85);
  scene.add(keyLight, fillLight, rimLight, hemiLight);

  // Continuous Matrix Prism Shader + Ceramic Plinth PBR + Local Contact-AO Wafer
  const initialDark = getTheme() === "basalt";
  const prismMat = createMatrixPrismMaterial(1, initialDark);
  const clayMat = new T.MeshStandardMaterial({
    roughness: MONOGRAPH_PRISM_ROUGHNESS,
    metalness: MONOGRAPH_PRISM_METALNESS,
  });
  const satinMat = new T.MeshStandardMaterial({ roughness: 0.52, metalness: 0.06 });
  const shadowMat = new T.MeshBasicMaterial({
    transparent: true,
    opacity: 0.075,
    depthWrite: false,
  });
  const cursorMat = new T.MeshBasicMaterial({ toneMapped: false });

  const block = new T.BoxGeometry(1, 1, 1);
  const rounded = new RoundedBoxGeometry(1, 1, 1, 3, 0.065);

  // Moving 3D packets & scan bar share the exact arc-length sampled rounded route paths.
  const cursors = new T.InstancedMesh(rounded, cursorMat, 64);
  cursors.frustumCulled = false;
  cursors.count = 0;
  cursors.renderOrder = 3;
  scene.add(cursors);

  const links = document.createElementNS(svg, "svg");
  links.setAttribute("aria-hidden", "true");
  links.classList.add("mx-wires");
  const wireGroup = document.createElementNS(svg, "g");
  wireGroup.classList.add("mx-wire-paths");
  const packetGroup = document.createElementNS(svg, "g");
  packetGroup.classList.add("mx-packets");
  links.append(wireGroup, packetGroup);
  const pins = document.createElementNS(svg, "svg");
  pins.setAttribute("aria-hidden", "true");
  pins.classList.add("mx-pins");
  const overlay = document.createElement("div");
  overlay.className = "mx-annotations";
  const tip = document.createElement("div");
  tip.className = "mx-hover";
  tip.hidden = true;
  host.append(links, pins, overlay, tip);

  // Separate pickable `pool` from non-pickable `decorPool` so plinths/shadows never occlude raycasts.
  const pool = new Map<T.InstancedMesh, Part[]>();
  const decorPool = new Map<T.InstancedMesh, Part[]>();
  const prismAttrs = new Map<T.InstancedMesh, PrismInstanceAttributes>();
  const sampledRoutes = new Map<string, { trace: LayerTrace; sampled: SampledPath2D }>();
  let guidePaths: SVGPathElement[] = [];
  let routeEls: Array<{ wire: SVGPathElement; arrow: SVGPathElement; trace: LayerTrace }> = [];
  let pinEls: Array<{ line: SVGPathElement; dot: SVGCircleElement; up: boolean }> = [];
  const packetPool: Array<{ g: SVGGElement; pill: SVGRectElement; core: SVGPathElement }> = [];
  let captionSizes: Array<{ w: number; wDone: number; h: number; hDone: number }> = [];
  let resetSize = { w: 44, h: 44 };
  let opTensorParts: Part[][] = [];
  const glyphPoseQ = new T.Quaternion().setFromEuler(new T.Euler(0.38, 0.1, 0, "XYZ"));
  const scratchPt = new T.Vector3();
  const ray = new T.Raycaster();
  const pointer = new T.Vector2();
  const events = new AbortController();
  let data: SceneData | undefined, shapes: Assembled | undefined;
  let time: number | undefined;
  let width = 0,
    height = 0,
    unit = 0,
    vertical = 1,
    horizontal = 1;
  let hover: Pick | null = null;
  let dark = getTheme() === "basalt";
  let colors = inks(dark);

  function syncLighting(isDark: boolean) {
    applyUnifiedToneMapping(renderer, "model-tensor", isDark ? "basalt" : "porcelain");
    keyLight.color.setHex(isDark ? 0xeaf0fa : 0xfffdf9);
    keyLight.intensity = isDark ? 1.45 : 1.65;
    fillLight.color.setHex(isDark ? 0xc3d2e9 : 0xeef2f7);
    fillLight.intensity = isDark ? 0.52 : 0.55;
    rimLight.color.setHex(isDark ? 0xc6d6ef : 0xf4f7fb);
    rimLight.intensity = isDark ? 0.55 : 0.36;
    hemiLight.color.setHex(isDark ? 0xdbe4f5 : 0xffffff);
    hemiLight.groundColor.setHex(isDark ? 0x141923 : 0xe8e6e0);
    hemiLight.intensity = isDark ? 0.72 : 0.85;
    clayMat.roughness = MONOGRAPH_PRISM_ROUGHNESS;
    clayMat.metalness = MONOGRAPH_PRISM_METALNESS;
    shadowMat.opacity = isDark ? 0.18 : 0.075;
    syncMatrixPrismTheme(prismMat, isDark);
  }
  syncLighting(dark);

  const project = (p: T.Vector3): Point2D => {
    const v = p.clone().project(camera);
    return [((1 + v.x) * width) / 2, ((1 - v.y) * height) / 2];
  };
  const plane = ([x, z]: readonly [number, number]) => {
    const colWorld = 3.7 * horizontal;
    const corrHalf = Math.max(0.45, colWorld - 1.12);
    const wx = Math.abs(x) >= 3.69 ? Math.sign(x) * colWorld : x * (corrHalf / 2.58);
    return new T.Vector3(wx, -z * vertical, 0);
  };

  function partWorldOffset(b: Part): readonly [dx: number, dy: number] {
    const flow = shapes?.flow;
    if (!flow) return [0, 0];
    const opId = b.pick?.type === "op" ? b.pick.id : b.flowOp;
    if (opId !== undefined) {
      const [x, z] = flow.centers[opId]!;
      const lift = b.pick?.type === "op" && opId === data?.selected && unit > 0 ? 2 / Math.max(unit, 14) : 0;
      return [x * (horizontal - 1), -z * (vertical - 1) + lift];
    }
    return [0, 0];
  }

  function opSubSilhouettes(opIdx: number): Point2D[][] {
    const parts = opTensorParts[opIdx];
    if (!parts || !parts.length) return [];
    const hulls: Point2D[][] = [];
    for (const b of parts) {
      const [dx, dy] = partWorldOffset(b);
      const projected: Point2D[] = [];
      for (const [cx, cy, cz] of UNIT_CORNERS) {
        scratchPt.set(cx, cy, cz).applyMatrix4(b.matrix);
        scratchPt.x += dx;
        scratchPt.y += dy;
        projected.push(project(scratchPt));
      }
      const hull = convexHull2D(projected);
      if (hull.length >= 3) hulls.push(hull);
    }
    return hulls;
  }

  function opSilhouette(opIdx: number): Point2D[] {
    const subs = opSubSilhouettes(opIdx);
    return subs.length <= 1 ? (subs[0] ?? []) : convexHull2D(subs.flat());
  }

  /** Batch-measure all caption & reset button sizes in one contiguous init pass (zero orbit/step thrash, [P3-B]). */
  function measureCaptionCache() {
    if (!shapes) return;
    if (!shapes.flow) {
      const sideCap = `${Math.max(44, Math.floor(width * 0.45))}px`;
      for (const [i, t] of shapes.labels.entries()) {
        if (t.side !== "middle" && t.key !== "op") {
          (overlay.children[i] as HTMLElement).style.maxWidth = sideCap;
        }
      }
    }
    const resetEl = host.querySelector<HTMLElement>(".mx-reset");
    resetSize = {
      w: (resetEl?.offsetWidth || 30) + 14,
      h: (resetEl?.offsetHeight || 30) + 14,
    };
    const base = shapes.labels.map((_, i) => {
      const el = overlay.children[i] as HTMLElement | undefined;
      return { w: el?.offsetWidth || 40, h: el?.offsetHeight || 22 };
    });
    if (shapes.flow) {
      host.dataset.measureDone = "1";
      const done = shapes.labels.map((t, i) => {
        if (t.key !== "op") return base[i]!;
        const el = overlay.children[i] as HTMLElement | undefined;
        return {
          w: el?.offsetWidth || base[i]!.w,
          h: el?.offsetHeight || base[i]!.h,
        };
      });
      delete host.dataset.measureDone;
      captionSizes = base.map((b, i) => ({
        w: b.w,
        wDone: Math.max(b.w, done[i]!.w),
        h: b.h,
        hDone: Math.max(b.h, done[i]!.h),
      }));
    } else {
      captionSizes = base.map((b) => ({ w: b.w, wDone: b.w, h: b.h, hDone: b.h }));
    }
  }

  function projectDiagram() {
    if (!shapes || !data || !unit) return;
    if (captionSizes.length !== shapes.labels.length) measureCaptionCache();
    camera.updateMatrixWorld();
    sampledRoutes.clear();

    for (const [i, guide] of shapes.guides.entries()) {
      const path = guidePaths[i];
      if (!path) continue;
      const p = guide.points.map(project);
      path.setAttribute("d", `M${p.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join(" L")}`);
    }
    if (shapes.flow) {
      const subSilhouettes = shapes.flow.centers.map((_, idx) => opSubSilhouettes(idx));
      const cornerRadius = T.MathUtils.clamp(unit * 0.22, 4.5, 9.5);
      const a = T.MathUtils.clamp(unit * 0.135, 2.8, 4.2);
      for (const { wire, arrow, trace } of routeEls) {
        const raw2D = trace.points.map((p) => project(plane(p)));
        const trimmed = trimPolylineToSubHulls(
          raw2D,
          subSilhouettes[trace.from]!,
          subSilhouettes[trace.to]!,
          0.5,
          0.45,
        );
        const sampled = sampleRoundedPolyline(trimmed, cornerRadius, 8);
        sampledRoutes.set(`${trace.from}->${trace.to}`, { trace, sampled });
        wire.setAttribute("d", sampled.d);

        if (sampled.totalLength < 2.2) {
          arrow.setAttribute("visibility", "hidden");
          continue;
        }
        arrow.removeAttribute("visibility");
        const { x: u, y: v, dx, dy } = pointAtArcLength(sampled, 1);
        arrow.setAttribute(
          "d",
          `M${(u - dx * a * 1.15 - dy * a * 0.82).toFixed(2)},${(v - dy * a * 1.15 + dx * a * 0.82).toFixed(2)} L${u.toFixed(2)},${v.toFixed(2)} L${(u - dx * a * 1.15 + dy * a * 0.82).toFixed(2)},${(v - dy * a * 1.15 - dx * a * 0.82).toFixed(2)}`,
        );
      }
    }

    const chart = shapes.flow ? null : shapes;
    const projection = (box: readonly T.Vector3[]) => {
      const points = box.map(project);
      return { top: Math.min(...points.map(([, v]) => v)), bottom: Math.max(...points.map(([, v]) => v)) };
    };
    const tower = chart ? projection(chart.bounds.head) : null;
    const upper = chart ? projection(chart.bounds.feed) : null;
    const lower = chart ? projection(chart.bounds.attn) : null;
    const owner = chart?.labels.find((t) => t.key === "owner");
    const banks = chart?.labels.filter((t) => t.key === "bank") ?? [];
    const origins = banks.map((t) => project(t.at));
    const first = origins[0]?.[0] ?? 0,
      last = origins.at(-1)?.[0] ?? 0;

    // Use cached bank caption widths so >=12px buttons never collide on 320px viewports (zero DOM read)
    const bankIndices = banks.map((b) => shapes!.labels.indexOf(b));
    const bankWidths = bankIndices.map((idx) => captionSizes[idx]?.w || 34);
    const bankGap = width < 380 ? 3 : 5;
    const minSpanTotal = bankWidths.reduce((s, w) => s + w, 0) + Math.max(0, banks.length - 1) * bankGap;
    const naturalSpan = Math.max(0, last - first);
    const useSequential = minSpanTotal >= naturalSpan * 0.85 || width < 480;
    const bankCenters: number[] = [];
    if (banks.length > 0) {
      if (useSequential) {
        const totalW = Math.min(width - 10, minSpanTotal);
        const midCenter = (first + last) / 2;
        let leftCursor = T.MathUtils.clamp(midCenter - totalW / 2, 5, Math.max(5, width - 5 - totalW));
        for (const bw of bankWidths) {
          bankCenters.push(leftCursor + bw / 2);
          leftCursor += bw + bankGap;
        }
      } else {
        const pitch = banks.length > 1 ? Math.max(38, naturalSpan / (banks.length - 1)) : 0;
        const start = T.MathUtils.clamp(
          (first + last - pitch * (banks.length - 1)) / 2,
          22,
          Math.max(22, width - 22 - pitch * (banks.length - 1)),
        );
        for (let bi = 0; bi < banks.length; bi++) bankCenters.push(start + pitch * bi);
      }
    }

    const bankY = lower ? Math.min(height - 72, lower.bottom + 22) : 0;
    const stacked = !!owner && (width < 560 || unit < 38);
    const updatePin = (
      slotIdx: number,
      origin: readonly [number, number],
      x: number,
      y: number,
      up: boolean,
    ) => {
      const pin = pinEls[slotIdx];
      if (!pin) return;
      const lift = up ? -1 : 1;
      const top = origin[1],
        end = y - lift * 11;
      const elbow = up ? Math.max(end, top - 16) : bankY - 20;
      pin.line.setAttribute(
        "d",
        `M${origin[0].toFixed(2)},${top.toFixed(2)} L${origin[0].toFixed(2)},${elbow.toFixed(2)} L${x.toFixed(2)},${end.toFixed(2)}`,
      );
      pin.dot.setAttribute("cx", origin[0].toFixed(2));
      pin.dot.setAttribute("cy", origin[1].toFixed(2));
    };

    const resetLeft = width - resetSize.w - 4;
    const resetBottom = resetSize.h + 2;
    const coords: Array<{ x: number; y: number }> = [];

    for (const [i, t] of shapes.labels.entries()) {
      const pos = t.at.clone();
      if (shapes.flow) {
        pos.y *= vertical;
        pos.x += shapes.flow.centers[i]![0] * (horizontal - 1);
      }
      let [x, y] = project(pos);
      if (chart && tower && upper && lower) {
        switch (t.key) {
          case "bank": {
            const at = banks.indexOf(t);
            x = bankCenters[at] ?? x;
            y = bankY;
            break;
          }
          case "owner": {
            const feed = chart.labels.find((l) => l.key === "feed")!;
            const center = project(feed.at)[0];
            x = T.MathUtils.clamp(center + (stacked ? 0 : Math.min(114, unit * 1.98)), 58, width - 62);
            y = upper.top - (stacked ? 16 : 33);
            break;
          }
          case "feed":
            x = T.MathUtils.clamp(x - (owner && !stacked ? 64 : 0), 74, width - 76);
            y = upper.top - (stacked ? 62 : 34);
            break;
          case "attn":
            x = T.MathUtils.clamp(x, 72, width - 74);
            y = bankY + 44;
            break;
          case "head":
            x = T.MathUtils.clamp(x, 64, width - 74);
            y = tower.top - 32;
            break;
          case "embedding": {
            const firstBankLeft = (bankCenters[0] ?? width) - (bankWidths[0] ?? 32) / 2;
            x = T.MathUtils.clamp(x, 64, width - 74);
            y = Math.max(tower.bottom + 32, firstBankLeft < x + 92 ? bankY + 44 : 0);
            break;
          }
        }
      }
      coords.push({ x, y });
    }

    highlight();

    const activeCaptionDim = (i: number) => {
      const sz = captionSizes[i] ?? { w: 40, wDone: 40, h: 22, hDone: 22 };
      const el = overlay.children[i] as HTMLElement | undefined;
      const isDone = el?.dataset.state === "done";
      return { w: isDone ? sz.wDone : sz.w, h: isDone ? sz.hDone : sz.h };
    };

    const clampCaption = (i: number) => {
      const t = shapes!.labels[i]!;
      const { w, h } = activeCaptionDim(i);
      let { x, y } = coords[i]!;
      const edgePad = 4;
      const leftOf = (cx: number) => (t.side === "left" ? cx - w : t.side === "right" ? cx : cx - w / 2);
      if (leftOf(x) < edgePad) x += edgePad - leftOf(x);
      if (leftOf(x) + w > width - edgePad) x -= leftOf(x) + w - (width - edgePad);
      y = T.MathUtils.clamp(y, 3 + h / 2, Math.max(3 + h / 2, height - 3 - h / 2));
      if (leftOf(x) + w > resetLeft && y - h / 2 < resetBottom) {
        if (
          chart &&
          (t.key === "owner" || t.key === "feed") &&
          leftOf(x) - (leftOf(x) + w - resetLeft) >= 6
        ) {
          x -= leftOf(x) + w - resetLeft + 3;
        } else {
          y = Math.min(Math.max(3 + h / 2, height - 3 - h / 2), resetBottom + h / 2 + 3);
        }
      }
      coords[i] = { x, y };
    };

    for (let i = 0; i < shapes.labels.length; i++) clampCaption(i);

    if (shapes.flow) {
      for (const side of ["left", "right"] as const) {
        const idxs = shapes.labels
          .map((t, idx) => ({ t, idx }))
          .filter((item) => item.t.key === "op" && item.t.side === side)
          .sort((a, b) => coords[a.idx]!.y - coords[b.idx]!.y)
          .map((item) => item.idx);
        for (let k = 1; k < idxs.length; k++) {
          const prev = idxs[k - 1]!,
            cur = idxs[k]!;
          const hPrev = activeCaptionDim(prev).h || 28;
          const hCur = activeCaptionDim(cur).h || 28;
          const minY = coords[prev]!.y + (hPrev + hCur) / 2 + 3;
          if (coords[cur]!.y < minY) coords[cur]!.y = minY;
        }
        for (let k = idxs.length - 1; k >= 0; k--) {
          const cur = idxs[k]!;
          const hCur = activeCaptionDim(cur).h || 28;
          const maxY =
            k === idxs.length - 1
              ? height - 3 - hCur / 2
              : coords[idxs[k + 1]!]!.y - ((activeCaptionDim(idxs[k + 1]!).h || 28) + hCur) / 2 - 3;
          if (coords[cur]!.y > maxY) coords[cur]!.y = Math.max(3 + hCur / 2, maxY);
        }
      }
    } else if (chart) {
      const idxOf = (key: string) => chart.labels.findIndex((l) => l.key === key);
      const sepPair = (aIdx: number, bIdx: number) => {
        if (aIdx < 0 || bIdx < 0) return;
        const { w: wA, h: hA } = activeCaptionDim(aIdx);
        const { w: wB, h: hB } = activeCaptionDim(bIdx);
        const ix =
          Math.min(coords[aIdx]!.x + wA / 2, coords[bIdx]!.x + wB / 2) -
          Math.max(coords[aIdx]!.x - wA / 2, coords[bIdx]!.x - wB / 2);
        const iy =
          Math.min(coords[aIdx]!.y + hA / 2, coords[bIdx]!.y + hB / 2) -
          Math.max(coords[aIdx]!.y - hA / 2, coords[bIdx]!.y - hB / 2);
        if (ix > 0 && iy > 0) {
          coords[aIdx]!.y = Math.max(3 + hA / 2, coords[bIdx]!.y - (hA + hB) / 2 - 4);
          clampCaption(aIdx);
        }
      };
      sepPair(idxOf("feed"), idxOf("owner"));
      sepPair(idxOf("attn"), idxOf("embedding"));
      banks.forEach((b, at) => {
        const bi = chart.labels.indexOf(b);
        updatePin(at, origins[at]!, coords[bi]!.x, coords[bi]!.y, false);
      });
      const ownerIdx = idxOf("owner");
      if (owner && ownerIdx >= 0) {
        updatePin(banks.length, project(owner.at), coords[ownerIdx]!.x, coords[ownerIdx]!.y, true);
      }
    }

    for (let i = 0; i < shapes.labels.length; i++) {
      const el = overlay.children[i] as HTMLElement;
      el.style.left = `${coords[i]!.x}px`;
      el.style.top = `${coords[i]!.y}px`;
      el.dataset.h = String(activeCaptionDim(i).h);
    }
  }

  function highlight() {
    if (!data) return;
    const active = data.selected;
    const activeOp = data.graph.ops[active]!;
    const showOut = time === undefined || isWriteFraction(time);

    for (const { wire, arrow, trace } of routeEls) {
      const st = wireEdgeState(trace.from, trace.to, active, time);
      wire.dataset.state = st;
      arrow.dataset.state = st;
    }
    for (const el of Array.from(overlay.children) as HTMLElement[]) {
      if (el.dataset.key !== "op") continue;
      const id = Number(el.dataset.id);
      const src = data.graph.ops[id]!;
      el.setAttribute("aria-pressed", String(active === id));
      el.dataset.state =
        id === active
          ? "selected"
          : activeOp.inputs.includes(src.id)
            ? "input"
            : showOut && src.inputs.includes(activeOp.id)
              ? "output"
              : time !== undefined && id < active
                ? "done"
                : "idle";
    }
  }

  function applyPrismState(
    attrs: PrismInstanceAttributes | undefined,
    idx: number,
    b: Part,
    rimCol: T.Color,
    stateFlag: PrismVisualState,
  ) {
    if (!attrs) return;
    const maj = b.major ?? [0, 0, 0];
    attrs.rimAttr.setXYZ(idx, rimCol.r, rimCol.g, rimCol.b);
    attrs.majorAttr.setXYZW(idx, maj[0], maj[1], maj[2], stateFlag);
  }

  function paintDecor() {
    if (!shapes) return;
    const defaultRim = new T.Color(colors.rim);
    for (const [mesh, parts] of decorPool) {
      const attrs = prismAttrs.get(mesh);
      parts.forEach((b, i) => {
        mesh.setColorAt(i, b.tint);
        applyPrismState(attrs, i, b, b.rimTint ?? defaultRim, b.role === "container" ? 3 : 0);
      });
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (attrs) {
        attrs.rimAttr.needsUpdate = true;
        attrs.majorAttr.needsUpdate = true;
      }
    }
  }

  function paint() {
    if (!shapes || !data) return;
    const active = data.selected;
    const activeOp = data.graph.ops[active]!;
    const isScrubOrPlay = time !== undefined;
    const showOut = !isScrubOrPlay || isWriteFraction(time);
    const defaultRim = new T.Color(colors.rim);
    const neutralFocusRim = new T.Color(dark ? MONOGRAPH_EDGE_INK.basalt : MONOGRAPH_EDGE_INK.porcelain);
    const playheadRim = new T.Color(dark ? PLAYHEAD_VERMILION.basalt : PLAYHEAD_VERMILION.porcelain);

    for (const [mesh, parts] of pool) {
      const attrs = prismAttrs.get(mesh);
      parts.forEach((b, i) => {
        const p = b.pick;
        const isFlowOp = p?.type === "op" && Boolean(shapes?.flow);
        const opObj = isFlowOp ? data!.graph.ops[p.id] : undefined;
        const isSelected = isFlowOp && p.id === active;
        const isInput = isFlowOp && Boolean(opObj && activeOp.inputs.includes(opObj.id));
        const isReceiver = isFlowOp && showOut && Boolean(opObj && opObj.inputs.includes(activeOp.id));
        const isDone = isScrubOrPlay && isFlowOp && p.id < active;
        const pointed = Boolean(p && hover?.type === p.type && hover.id === p.id);

        // Preserve calibrated orthogonal Monograph compute-role fill on every state (never overwrite base role color!)
        const baseCol = b.tint;
        let rimCol = b.rimTint ?? defaultRim;
        let stateFlag: PrismVisualState = b.role === "container" ? 3 : 0;

        if (isFlowOp) {
          if (isSelected) {
            // Static selection uses neutral ink rim; Signal Vermilion is reserved strictly for active scrubbing/playback
            rimCol = isScrubOrPlay ? playheadRim : neutralFocusRim;
            stateFlag = 1;
          } else if (isInput) {
            rimCol = b.rimTint ?? new T.Color(colors.inputRim);
            stateFlag = 2;
          } else if (isReceiver) {
            rimCol = b.rimTint ?? new T.Color(colors.outputRim);
            stateFlag = 2;
          } else if (isDone) {
            // Closed architectural corner frame keeps base role fill intact
            rimCol = b.rimTint ?? new T.Color(colors.doneRim);
            stateFlag = 5;
          }
          if (pointed && !isSelected) {
            rimCol = neutralFocusRim;
            stateFlag = 4;
          }
        } else if (pointed) {
          const alreadyActive =
            (p?.type === "layer" && p.id === data!.graph.index) ||
            (p?.type === "expert" && p.id === data!.expert);
          if (!alreadyActive) {
            rimCol = neutralFocusRim;
            stateFlag = 4;
          }
        }

        mesh.setColorAt(i, baseCol);
        applyPrismState(attrs, i, b, rimCol, stateFlag);
      });
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (attrs) {
        attrs.rimAttr.needsUpdate = true;
        attrs.majorAttr.needsUpdate = true;
      }
    }
  }

  function acquirePacket(idx: number) {
    let slot = packetPool[idx];
    if (!slot) {
      const g = document.createElementNS(svg, "g");
      g.classList.add("mx-packet");
      const pill = document.createElementNS(svg, "rect");
      pill.classList.add("mx-packet-pill");
      const core = document.createElementNS(svg, "path");
      core.classList.add("mx-packet-core");
      g.append(pill, core);
      packetGroup.append(g);
      slot = { g, pill, core };
      packetPool.push(slot);
    }
    return slot;
  }

  function setTime(progress: number | undefined) {
    const modeChanged = (time === undefined) !== (progress === undefined);
    const writeCrossed = isWriteFraction(time) !== isWriteFraction(progress);
    time = progress;
    if (modeChanged || writeCrossed) {
      paint();
      if (modeChanged && shapes?.flow) projectDiagram();
      else highlight();
    }
    cursors.count = 0;
    let activePackets = 0;
    if (!data || !shapes || !unit) {
      for (const p of packetPool) p.g.setAttribute("display", "none");
      return;
    }
    const flow = shapes.flow;
    if (flow && progress !== undefined) {
      const { selected } = data;
      const motion = motionAt(progress);
      const pillLen = T.MathUtils.clamp(unit * 0.28, 10.6, 13.4);
      const pillH = T.MathUtils.clamp(unit * 0.15, 5.8, 6.8);

      const spawnPacket = (sx: number, sy: number, dx: number, dy: number, kind: "in" | "out") => {
        const slot = acquirePacket(activePackets++);
        const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
        slot.g.dataset.kind = kind;
        slot.g.removeAttribute("display");
        slot.g.setAttribute(
          "transform",
          `translate(${sx.toFixed(2)},${sy.toFixed(2)}) rotate(${deg.toFixed(1)})`,
        );
        slot.pill.setAttribute("x", (-pillLen * 0.5).toFixed(2));
        slot.pill.setAttribute("y", (-pillH * 0.5).toFixed(2));
        slot.pill.setAttribute("width", pillLen.toFixed(2));
        slot.pill.setAttribute("height", pillH.toFixed(2));
        slot.pill.setAttribute("rx", (pillH * 0.5).toFixed(2));
        slot.core.setAttribute(
          "d",
          kind === "in" ? "M-1.5,-1.45 L1.5,0 L-1.5,1.45" : "M-2.2,0 L1.8,0 M0.1,-1.45 L1.9,0 L0.1,1.45",
        );
      };

      if (progress < 0.5) {
        const ratio = motion.read;
        const incoming = flow.traces.filter((r) => r.to === selected);
        for (const tr of incoming) {
          const entry = sampledRoutes.get(`${tr.from}->${tr.to}`);
          if (!entry || entry.sampled.totalLength < 1) continue;
          const pt = pointAtArcLength(entry.sampled, ratio);
          spawnPacket(pt.x, pt.y, pt.dx, pt.dy, "in");
        }
        if (!incoming.length) {
          const hull = opSilhouette(selected);
          const cx = hull.length
            ? (Math.min(...hull.map((p) => p[0])) + Math.max(...hull.map((p) => p[0]))) * 0.5
            : project(plane(flow.centers[selected]!))[0];
          const topY = hull.length
            ? Math.min(...hull.map((p) => p[1]))
            : project(plane(flow.centers[selected]!))[1] - 8;
          const sy = topY - 2 - (1 - ratio) * Math.max(15, unit * 0.48);
          spawnPacket(cx, sy, 0, 1, "in");
        }
      } else if (progress < 0.8) {
        // Signal Vermilion scan bar reserved strictly for active playback/scrubbing
        const opCenter = plane(flow.centers[selected]!);
        opCenter.y += 2 / Math.max(unit, 14);
        const sx = (motion.process - 0.5) * 1.72;
        const localOffset = new T.Vector3(sx, 0.145, 0).applyQuaternion(glyphPoseQ).add(opCenter);
        cursors.setMatrixAt(
          0,
          new T.Matrix4().compose(localOffset, glyphPoseQ, new T.Vector3(0.075, 0.068, 0.72)),
        );
        cursors.setColorAt(0, new T.Color(dark ? PLAYHEAD_VERMILION.basalt : PLAYHEAD_VERMILION.porcelain));
        cursors.count = 1;
        cursors.instanceMatrix.needsUpdate = true;
        if (cursors.instanceColor) cursors.instanceColor.needsUpdate = true;
      } else if (progress < 0.955) {
        // Short launch pulse along rounded outgoing routes during active write phase (§7.7, covers .88)
        const outgoing = flow.traces.filter((r) => r.from === selected);
        for (const tr of outgoing) {
          const entry = sampledRoutes.get(`${tr.from}->${tr.to}`);
          if (!entry || entry.sampled.totalLength < 1) continue;
          const pt = pointAtArcLength(entry.sampled, Math.min(0.32, motion.write * 0.34));
          spawnPacket(pt.x, pt.y, pt.dx, pt.dy, "out");
        }
      }
    }
    for (let k = activePackets; k < packetPool.length; k++) {
      packetPool[k]!.g.setAttribute("display", "none");
    }
    renderer.render(scene, camera);
  }

  /** Batch-write caption compact text & maxWidth, then read cached dimensions in one pass ([P2-07]). */
  function labelRoom(flow: NonNullable<Assembled["flow"]>, gutter: number) {
    const slim = width < 640;
    const limit =
      width < 380
        ? Math.max(74, Math.floor(width * 0.292))
        : slim
          ? Math.max(92, Math.floor(width * 0.29))
          : Math.min(184, Math.floor(width * 0.24));
    const compact = (s: string) =>
      s
        .replace(/ *(×|·|\/) */g, "$1")
        .replace(/ +(?=个|路由|输出|注意力|投影|残差|查表|块索引|递推)/g, "")
        .replace(/^(.*·.*)注意力$/, "$1");
    for (const [i, t] of shapes!.labels.entries()) {
      const el = overlay.children[i] as HTMLElement;
      if (el.dataset.compact !== String(slim)) {
        el.dataset.compact = String(slim);
        el.querySelector("b")!.textContent = slim ? compact(t.label) : t.label;
        if (t.sub) el.querySelector("small")!.textContent = slim ? compact(t.sub) : t.sub;
      }
      el.style.maxWidth = `${limit}px`;
    }
    measureCaptionCache();
    const labelWidth = Math.max(...captionSizes.map((s) => Math.max(s.w, s.wDone)));
    const rowHeight = Math.max(...captionSizes.map((s) => Math.max(s.h, s.hDone)));
    const rows = Math.max(flow.split, flow.centers.length - flow.split);
    const minRowPitch = Math.max(rowHeight + (slim ? 7 : 10), slim ? 44 : 50);
    const need = Math.ceil((rows - 1) * minRowPitch) + gutter + 24;
    host.style.setProperty("--mx-label-min", `${need}px`);
    return { labelWidth, rows };
  }

  function applyFlowTransform(targetPool: Map<T.InstancedMesh, Part[]>, flow: Assembled["flow"]) {
    const activeLift = flow && unit > 0 ? 2 / Math.max(unit, 14) : 0;
    for (const [mesh, parts] of targetPool) {
      for (const [i, b] of parts.entries()) {
        const matrix = b.matrix.clone();
        if (flow) {
          const opId = b.pick?.type === "op" ? b.pick.id : b.flowOp;
          if (opId !== undefined) {
            const [x, z] = flow.centers[opId]!;
            matrix.elements[12] += x * (horizontal - 1);
            matrix.elements[13] -= z * (vertical - 1);
            if (b.pick?.type === "op" && opId === data?.selected) {
              matrix.elements[13] += activeLift;
            }
          } else if (b.flowDeck !== undefined) {
            matrix.elements[12] += b.flowDeck * 3.7 * (horizontal - 1);
            matrix.elements[5] *= vertical;
          }
        }
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  function syncRendererSize(w: number, h: number) {
    if (w === width && h === height) return;
    width = w;
    height = h;
    const dpr = T.MathUtils.clamp(
      devicePixelRatio,
      Math.min(1.6, Math.sqrt(1_800_000 / (width * height))),
      2,
    );
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    prismMat.uniforms.uPixelRatio.value = dpr;
  }

  function layout() {
    if (!data || !shapes) return;
    const w0 = host.clientWidth,
      h0 = host.clientHeight;
    if (!w0 || !h0) return;
    syncRendererSize(w0, h0);
    const flow = shapes.flow;
    const tight = width >= 492 && !!flow && height < 2 * flow.half * 21 + 100;
    host.toggleAttribute("data-tight", tight);
    const gutter = tight ? 68 : 94;

    if (flow) {
      // Decoupled V2.1 Spatial Solver (§7.1 & [P3-03]): glyphWidth 100–120px, corridor 135–175px desktop
      const { labelWidth, rows } = labelRoom(flow, gutter);
      const w1 = host.clientWidth,
        h1 = host.clientHeight;
      if (w1 && h1) syncRendererSize(w1, h1);
      const rowPitchPx = rows > 1 ? (height - gutter) / (rows - 1) : height - gutter;
      const margin = width < 400 ? 5 : width < 680 ? 12 : 22;
      const labelGap = width < 440 ? 7 : 13;
      const corridorTarget =
        width < 400
          ? Math.max(46, width * 0.175)
          : width < 680
            ? Math.max(82, width * 0.185)
            : T.MathUtils.clamp(width * 0.185, 142, 166);
      const rawGlyphPx = (width - 2 * margin - 2 * labelWidth - 2 * labelGap - corridorTarget) / 2;
      const desiredGlyphPx = T.MathUtils.clamp(rawGlyphPx, width < 400 ? 34 : 48, 114);

      const tensorWorldW = 2.08;
      const maxUnitByPitch = Math.max(11, (rowPitchPx - 16) / 0.54);
      const maxUnitByWidth = Math.max(
        10,
        (width / 2 - labelWidth - margin - labelGap) / (3.7 * 0.52 + tensorWorldW * 0.5 + 0.32),
      );
      unit = T.MathUtils.clamp(
        Math.min(desiredGlyphPx / tensorWorldW, maxUnitByPitch, maxUnitByWidth),
        9,
        54,
      );

      const tensorPx = tensorWorldW * unit;
      const desiredCenterPx = corridorTarget * 0.5 + tensorPx * 0.5;
      const maxCenterPx = Math.max(
        tensorPx * 0.5 + 22,
        width / 2 - labelWidth - labelGap - margin - tensorPx * 0.5,
      );
      const chosenCenterPx = Math.min(desiredCenterPx, maxCenterPx);
      vertical = (height - gutter) / (2 * flow.half * unit);
      horizontal = T.MathUtils.clamp(chosenCenterPx / (3.7 * unit), 0.52, 1.45);
    } else {
      unit = Math.min((width - (width < 480 ? 67 : 42)) / 12.88, (height - 156) / 6.95);
      vertical = 1;
      horizontal = 1;
      measureCaptionCache();
    }

    camera.left = -width / (2 * unit);
    camera.right = -camera.left;
    const dy = flow ? (tight ? -4 : -6) : 0;
    camera.top = (height / 2 + dy) / unit;
    camera.bottom = (-height / 2 + dy) / unit;
    camera.updateProjectionMatrix();

    applyFlowTransform(decorPool, flow);
    applyFlowTransform(pool, flow);

    projectDiagram();
    setTime(time);
  }

  function redraw() {
    if (!unit) return;
    projectDiagram();
    setTime(time);
  }
  function home() {
    if (!data) return;
    const angle = data.overview ? 0.235 : 0.135;
    controls.minAzimuthAngle = -angle;
    controls.maxAzimuthAngle = angle;
    controls.minPolarAngle = Math.PI / 2 - angle * 0.65;
    controls.maxPolarAngle = Math.PI / 2 + angle * 0.66;
    camera.position.set(0, 0, 42);
    controls.target.set(0, 0, 0);
    controls.update();
    layout();
  }
  function release() {
    for (const targetPool of [pool, decorPool]) {
      for (const mesh of targetPool.keys()) {
        scene.remove(mesh);
        if (prismAttrs.has(mesh)) mesh.geometry.dispose();
        mesh.dispose();
      }
      targetPool.clear();
    }
    prismAttrs.clear();
  }
  function materialFor(surface: Part["surface"]) {
    return surface === "shadow"
      ? shadowMat
      : surface === "clay"
        ? clayMat
        : surface === "prism"
          ? prismMat
          : satinMat;
  }
  function rebuild(skipLayout = false) {
    if (!data) return;
    release();
    hover = null;
    tip.hidden = true;
    shapes = data.overview ? modelParts(data, dark) : layerParts(data, dark);
    opTensorParts = data.overview
      ? []
      : data.graph.ops.map((_, opIdx) =>
          shapes!.parts.filter(
            (p) =>
              (p.pick?.type === "op" && p.pick.id === opIdx) || (p.surface === "prism" && p.flowOp === opIdx),
          ),
        );

    for (const pickable of [false, true]) {
      const targetMap = pickable ? pool : decorPool;
      for (const surface of ["shadow", "clay", "satin", "prism"] as const) {
        for (const bevel of [false, true]) {
          const rows = shapes.parts.filter(
            (p) => Boolean(p.pick) === pickable && p.surface === surface && p.bevel === bevel,
          );
          if (!rows.length) continue;
          const isPrism = surface === "prism";
          const geo = isPrism ? block.clone() : bevel ? rounded : block;
          if (isPrism) {
            const attrs = attachPrismAttributes(geo, rows.length);
            rows.forEach((b, idx) => {
              const g = b.grid ?? [1, 1, 1];
              attrs.gridAttr.setXYZ(idx, g[0], g[1], g[2]);
            });
            attrs.gridAttr.needsUpdate = true;
            const mesh = new T.InstancedMesh(geo, prismMat, rows.length);
            mesh.frustumCulled = false;
            scene.add(mesh);
            targetMap.set(mesh, rows);
            prismAttrs.set(mesh, attrs);
          } else {
            const mesh = new T.InstancedMesh(geo, materialFor(surface), rows.length);
            mesh.frustumCulled = false;
            if (surface === "shadow") mesh.renderOrder = -1;
            scene.add(mesh);
            targetMap.set(mesh, rows);
          }
        }
      }
    }

    guidePaths = shapes.guides.map((guide) => {
      const path = document.createElementNS(svg, "path");
      path.classList.add("mx-wire", guide.kind);
      return path;
    });
    routeEls = (shapes.flow?.traces ?? []).map((trace) => {
      const wire = document.createElementNS(svg, "path");
      wire.classList.add("mx-wire", "route");
      wire.dataset.from = String(trace.from);
      wire.dataset.to = String(trace.to);
      const arrow = document.createElementNS(svg, "path");
      arrow.classList.add("mx-wire", "direction");
      arrow.dataset.from = String(trace.from);
      arrow.dataset.to = String(trace.to);
      return { wire, arrow, trace };
    });
    wireGroup.replaceChildren(...guidePaths, ...routeEls.flatMap((r) => [r.wire, r.arrow]));
    for (const p of packetPool) p.g.setAttribute("display", "none");

    const bankCount = shapes.flow ? 0 : shapes.labels.filter((l) => l.key === "bank").length;
    const hasOwner = !shapes.flow && shapes.labels.some((l) => l.key === "owner");
    pinEls = [];
    for (let bi = 0; bi < bankCount; bi++) {
      const line = document.createElementNS(svg, "path");
      line.classList.add("mx-bank-pin");
      const dot = document.createElementNS(svg, "circle");
      dot.setAttribute("r", "2.35");
      pinEls.push({ line, dot, up: false });
    }
    if (hasOwner) {
      const line = document.createElementNS(svg, "path");
      line.classList.add("mx-owner-pin");
      const dot = document.createElementNS(svg, "circle");
      dot.setAttribute("r", "3.4");
      dot.classList.add("mx-pin-owner");
      pinEls.push({ line, dot, up: true });
    }
    pins.replaceChildren(...pinEls.flatMap((p) => [p.line, p.dot]));

    captionSizes = [];
    overlay.replaceChildren(
      ...shapes.labels.map((label) => {
        const el = document.createElement(label.pick ? "button" : "div");
        el.dataset.side = label.side;
        el.dataset.key = label.key;
        if (label.key === "op" && label.pick) el.dataset.ordinal = opNumber(label.pick.id);
        el.className = "mx-caption";
        if (label.pick) {
          const target = label.pick;
          el.setAttribute("type", "button");
          el.setAttribute("aria-label", label.label);
          el.dataset.id = String(target.id);
          el.onclick = () => data?.pick(target.type, target.id);
          if (data?.overview) {
            const op = data.graph.ops[target.id];
            el.title = op ? `${op.name} · ${op.output} · 在单层结构中查看` : "在单层结构中查看";
            if (label.key === "bank") el.setAttribute("aria-label", `展开 ${op?.name ?? label.label}`);
          }
        }
        const title = document.createElement("b");
        title.textContent = label.label;
        el.append(title);
        if (label.sub) {
          const sub = document.createElement("small");
          sub.textContent = label.sub;
          el.append(sub);
        }
        return el;
      }),
    );
    paintDecor();
    paint();
    if (!skipLayout) layout();
  }

  function update(next: SceneData) {
    const reset = !data || next.overview !== data.overview;
    const changed =
      !data ||
      reset ||
      next.graph !== data.graph ||
      next.spec !== data.spec ||
      (next.overview &&
        (next.rank !== data.rank ||
          next.expert !== data.expert ||
          next.range?.start !== data.range?.start ||
          next.range?.end !== data.range?.end));
    const step = data?.selected !== next.selected;
    const nextProgress = next.progress;
    data = next;
    if (changed) {
      time = nextProgress;
      if (reset) unit = 0;
      rebuild(reset);
      if (reset) home();
    } else if (step) {
      const modeChanged = (time === undefined) !== (nextProgress === undefined);
      time = nextProgress;
      if (shapes?.flow) applyFlowTransform(pool, shapes.flow);
      paint();
      projectDiagram();
      if (modeChanged) highlight();
      setTime(nextProgress);
    } else if (nextProgress !== time) {
      setTime(nextProgress);
    }
  }

  let cachedCanvasRect: DOMRect | null = null;
  let cachedTipWidth = 120;
  let hoverRafId = 0;
  let pendingPointer: { clientX: number; clientY: number } | null = null;

  const refreshCanvasRect = () => {
    cachedCanvasRect = canvas.getBoundingClientRect();
  };
  const getCanvasRect = () => {
    if (!cachedCanvasRect) {
      cachedCanvasRect = canvas.getBoundingClientRect();
    }
    return cachedCanvasRect;
  };

  function hitAt(clientX: number, clientY: number): Pick | null {
    if (!data || !width) return null;
    const rect = getCanvasRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
    ray.setFromCamera(pointer, camera);
    for (const hitItem of ray.intersectObjects([...pool.keys()], false)) {
      if (hitItem.instanceId === undefined) continue;
      const picked = pool.get(hitItem.object as T.InstancedMesh)?.[hitItem.instanceId]?.pick;
      if (picked) return picked;
    }
    return null;
  }

  let down: T.Vector2 | null = null;
  const bind = (kind: keyof HTMLElementEventMap, listener: EventListener) =>
    canvas.addEventListener(kind, listener, { signal: events.signal });
  const cancelPendingHover = () => {
    if (hoverRafId !== 0) {
      cancelAnimationFrame(hoverRafId);
      hoverRafId = 0;
    }
    pendingPointer = null;
  };
  const clear = () => {
    cancelPendingHover();
    if (!hover) return;
    hover = null;
    tip.hidden = true;
    canvas.style.cursor = "";
    paint();
    renderer.render(scene, camera);
  };
  const flushHover = () => {
    hoverRafId = 0;
    const pt = pendingPointer;
    pendingPointer = null;
    if (!pt || !data) return;
    const target = hitAt(pt.clientX, pt.clientY);
    if (!target) {
      clear();
      return;
    }
    const { type, id } = target;
    let tipChanged = false;
    if (hover?.type !== type || hover.id !== id) {
      hover = target;
      canvas.style.cursor = "pointer";
      const resolved = resolveCatalogLayerSpec(data.spec, id);
      const l = resolved?.layer;
      tip.textContent =
        type === "expert"
          ? "专家 E" +
            id +
            (data.range && id >= data.range.start && id <= data.range.end ? " · 当前 Rank" : "")
          : type === "layer"
            ? `L${id}${resolved?.tag ? ` · ${resolved.tag}` : ""} · ${l?.mlp.kind === "moe" ? "MoE" : "Dense"}`
            : (data.graph.ops[id]?.name ?? "");
      tip.hidden = type === "op" && !data.overview;
      tipChanged = true;
      paint();
      renderer.render(scene, camera);
    }
    const rect = getCanvasRect();
    if (tipChanged && !tip.hidden) {
      cachedTipWidth = tip.offsetWidth || cachedTipWidth;
    }
    tip.style.left = `${Math.max(5, Math.min(width - cachedTipWidth - 6, pt.clientX - rect.left + 12))}px`;
    tip.style.top = `${Math.max(4, pt.clientY - rect.top - 33)}px`;
  };
  bind("pointerenter", refreshCanvasRect);
  bind("pointerdown", (e) => {
    const p = e as PointerEvent;
    refreshCanvasRect();
    down = new T.Vector2(p.clientX, p.clientY);
    clear();
  });
  bind("pointerup", (e) => {
    const p = e as PointerEvent;
    if (down && down.distanceTo(new T.Vector2(p.clientX, p.clientY)) < 5) {
      const target = hitAt(p.clientX, p.clientY);
      if (target) data?.pick(target.type, target.id);
    }
    down = null;
  });
  bind("pointercancel", () => {
    down = null;
    clear();
  });
  bind("pointerleave", clear);
  bind("pointermove", (e) => {
    const p = e as PointerEvent;
    if (p.buttons || p.pointerType === "touch" || !data) return;
    pendingPointer = { clientX: p.clientX, clientY: p.clientY };
    if (hoverRafId === 0) {
      hoverRafId = requestAnimationFrame(flushHover);
    }
  });

  const resize = new ResizeObserver(() => {
    layout();
    cachedCanvasRect = null;
  });
  resize.observe(host);
  controls.addEventListener("change", redraw);
  const off = subscribeTheme(() => {
    dark = getTheme() === "basalt";
    colors = inks(dark);
    syncLighting(dark);
    rebuild();
  });
  return {
    home,
    update,
    setTime,
    dispose() {
      cancelPendingHover();
      off();
      resize.disconnect();
      events.abort();
      controls.removeEventListener("change", redraw);
      controls.dispose();
      release();
      block.dispose();
      rounded.dispose();
      prismMat.dispose();
      clayMat.dispose();
      satinMat.dispose();
      shadowMat.dispose();
      cursorMat.dispose();
      cursors.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      overlay.remove();
      tip.remove();
      links.remove();
      pins.remove();
    },
  };
}
