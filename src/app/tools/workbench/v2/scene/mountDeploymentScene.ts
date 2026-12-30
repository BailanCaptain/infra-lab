import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { applyUnifiedToneMapping } from "@/app/three/stageCalibration";
import { disposeThreeTree } from "@/app/wiki/scene-engine/rendererLifecycle";
import type { DeploymentDie, DeploymentPlanSnapshot } from "@/sim/pareto/a3/workbenchSnapshots";
import { type Point, projectToOverlay } from "@/viz2d/workbench/v2/leaderLayout";
import { ridgeLabels } from "@/viz2d/workbench/v2/ridgeLabels";
import type { HbmCausalSegment } from "../deploy/causalHover";
import { buildCutawayChassis } from "./buildCutawayChassis";
import { BLADE_HEIGHT, buildNpuBlades, type DieTarget, selectionFrame } from "./buildNpuBlades";
import { contactShadow, environment, lightStage } from "./sceneLighting";
import { ChassisParts, sceneMaterials } from "./sceneMaterials";

interface SceneOptions {
  onPick: (die: DeploymentDie) => void;
  onFrame: (anchor: Point) => void;
  onContext: (ready: boolean) => void;
}
export interface DeploymentScene {
  update: (plan: DeploymentPlanSnapshot, night: boolean) => void;
  select: (key: string) => void;
  highlightSegment?: (segment: HbmCausalSegment | null) => void;
  flush: () => void;
  reset: () => void;
  dispose: () => void;
}

interface HostView {
  root: T.Group;
  targets: DieTarget[];
  center: Point;
  scale: number;
}

function computeGeometryKey(snapshot: DeploymentPlanSnapshot): string {
  const hostsSig = snapshot.hosts
    .map(
      (h) =>
        `${h.id}:${h.dies
          .map(
            (d) =>
              `${d.key}@${Math.round(d.capacity.hbm)}:${Math.round(d.capacity.budget)}:${Math.round(d.capacity.weight)}:${Math.round(d.capacity.runtime)}:${Math.round(d.capacity.kv)}:${Math.round(d.capacity.physicalOverflow)}`,
          )
          .join(",")}`,
    )
    .join("|");
  const linksSig = snapshot.links.map((l) => `${l.from}->${l.to}`).join(",");
  return `${hostsSig}#${linksSig}`;
}

/** One orthographic stage. Each host keeps its layout cell while the common camera orbits. */
export function mountDeploymentScene(canvas: HTMLCanvasElement, options: SceneOptions): DeploymentScene {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance",
  });
  function recordResources() {
    canvas.dataset.geometries = String(renderer.info.memory.geometries);
    canvas.dataset.textures = String(renderer.info.memory.textures);
    canvas.dataset.disposed = String(disposed);
  }
  const stage = canvas.closest<HTMLElement>(".wb2-hardware") ?? canvas.parentElement!;
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 8000);
  const dampingAt60Hz = 0.13;
  let lastOrbit = 0;
  let pixelRatio = 1;
  let controls!: OrbitControls;
  let env!: ReturnType<typeof environment>;
  try {
    controls = new OrbitControls(camera, canvas);
    controls.enablePan = false;
    controls.enableDamping = !matchMedia("(prefers-reduced-motion: reduce)").matches;
    controls.dampingFactor = dampingAt60Hz;
    controls.minZoom = 0.83;
    controls.maxZoom = 1.28;
    controls.rotateSpeed = 0.52;
    controls.zoomSpeed = 0.55;
    env = environment(renderer);
  } catch (error) {
    env?.dispose();
    controls?.dispose();
    renderer.dispose();
    if (typeof renderer.forceContextLoss === "function") renderer.forceContextLoss();
    throw error;
  }
  let scene = new T.Scene();
  let material: ReturnType<typeof sceneMaterials> | undefined;
  let plan: DeploymentPlanSnapshot | undefined;
  let lastGeometryKey = "";
  let night = false;
  let lowBack = false;
  let views: HostView[] = [];
  let links: { a: HostView; b: HostView; pipe: T.Mesh; offset: number }[] = [];
  let cachedObstacles: { left: number; right: number; top: number; bottom: number }[] = [];
  let cachedHostCells = new Map<string, { left: number; right: number; top: number; bottom: number }>();
  let cachedLabelSizes = new WeakMap<HTMLElement, { width: number; height: number }>();
  let cachedDieLabelSizes = new WeakMap<HTMLElement, { compact: boolean; width: number; height: number }>();
  let selected = "",
    hovered = "";
  let activeCausalSegment: HbmCausalSegment | null = null;
  let baselineMatLook:
    | {
        readonly weightColor: T.Color;
        readonly kvColor: T.Color;
        readonly runtimeColor: T.Color;
        readonly weightEmissive: T.Color;
        readonly kvEmissive: T.Color;
        readonly runtimeEmissive: T.Color;
        readonly glassOpacity: number;
        readonly edgeOpacity: number;
      }
    | undefined;
  let focus: T.Group | undefined, hover: T.Group | undefined;
  let frame = 0,
    disposed = false,
    lost = false,
    visible = true,
    contextReady = false,
    needsFlushOnVisible = false;
  let width = 1,
    height = 1,
    appliedWidth = 0,
    appliedHeight = 0,
    appliedPixelRatio = 0,
    lastLayoutSig = "";
  const ray = new T.Raycaster();
  const pointer = new T.Vector2();
  const origin = new T.Vector3(),
    axis = new T.Vector3(0, 1, 0);
  const project = (pos: T.Vector3, root: T.Group, rect: DOMRect, relative: DOMRect) => {
    const point = root.localToWorld(pos.clone()).project(camera);
    return projectToOverlay(point, rect, relative);
  };

  function invalidate() {
    if (!frame && !disposed && !lost && visible && !document.hidden) frame = requestAnimationFrame(draw);
  }
  function flush() {
    if (disposed || lost) return;
    if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    if (!visible || document.hidden) return;
    draw(performance.now());
  }
  function reset(schedule = true) {
    const single = views.length === 1;
    const azimuth = lowBack ? 0 : single ? -0.052 : -0.69;
    // Drop residual orbit inertia before restoring the canonical pose.
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;
    const elevation = lowBack ? 0.13 : single ? 0.29 : 0.36;
    const limit = T.MathUtils.degToRad(25);
    controls.minAzimuthAngle = azimuth - limit;
    controls.maxAzimuthAngle = azimuth + limit;
    controls.minPolarAngle = Math.PI / 2 - elevation - 0.225;
    controls.maxPolarAngle = Math.PI / 2 - elevation + (single ? 0.12 : 0.15);
    camera.position.setFromSphericalCoords(3500, Math.PI / 2 - elevation, azimuth);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, 0);
    controls.update();
    if (schedule) invalidate();
  }
  function syncLayout(): boolean {
    if (disposed) return false;
    const nextWidth = Math.max(1, canvas.clientWidth);
    const nextHeight = Math.max(1, canvas.clientHeight);
    const nextPixelRatio = Math.min(devicePixelRatio || 1, 2.5);
    const bufferChanged =
      nextWidth !== appliedWidth || nextHeight !== appliedHeight || nextPixelRatio !== appliedPixelRatio;
    width = nextWidth;
    height = nextHeight;
    pixelRatio = nextPixelRatio;
    if (bufferChanged) {
      appliedWidth = nextWidth;
      appliedHeight = nextHeight;
      appliedPixelRatio = nextPixelRatio;
      if (typeof renderer.setDrawingBufferSize === "function") {
        renderer.setDrawingBufferSize(nextWidth, nextHeight, nextPixelRatio);
      } else {
        if (renderer.getPixelRatio() !== nextPixelRatio) renderer.setPixelRatio(nextPixelRatio);
        renderer.setSize(nextWidth, nextHeight, false);
      }
    }
    camera.left = -width / 2;
    camera.right = width / 2;
    camera.top = height / 2;
    camera.bottom = -height / 2;
    camera.updateProjectionMatrix();
    const stageRect = canvas.getBoundingClientRect();
    const sigParts: string[] = [`${width}x${height}@${pixelRatio}`];
    for (const view of views) {
      const slot = stage.querySelector<HTMLElement>(`[data-host="${view.root.name}"]`);
      if (!slot) continue;
      const box = slot.getBoundingClientRect();
      const maxOverflow = Math.max(
        0,
        ...view.targets.map(({ die }) => (die.capacity.physicalOverflow / die.capacity.hbm) * BLADE_HEIGHT),
      );
      const single = views.length === 1;
      const lead = slot.closest('[data-size="3"] .wb2-slot:first-child');
      const bodyHeight = (lowBack ? 4.5 : single ? 5.38 : lead ? 6.7 : 7.2) + maxOverflow;
      const scale = Math.min(
        box.width / (single ? 11.25 : 13.25),
        (box.height - (single ? 12 : 6)) / bodyHeight,
      );
      view.scale = Math.max(0.01, scale);
      view.center = {
        x: box.left - stageRect.left + (box.width - width) / 2,
        y:
          height / 2 -
          (box.top - stageRect.top + box.height / 2) -
          ((lowBack ? 1.64 : 1.52) + maxOverflow / 2) * scale,
      };
      sigParts.push(
        `${view.root.name}:${view.scale.toFixed(3)}:${view.center.x.toFixed(2)}:${view.center.y.toFixed(2)}`,
      );
    }
    const cRect = canvas.getBoundingClientRect();
    cachedObstacles = [...stage.querySelectorAll(".wb2-host-title,.wb2-host-group h3,.wb2-interconnect")].map(
      (n) => {
        const r = n.getBoundingClientRect();
        const item = {
          left: r.left - cRect.left,
          right: r.right - cRect.left,
          top: r.top - cRect.top,
          bottom: r.bottom - cRect.top,
        };
        sigParts.push(
          `o:${item.left.toFixed(1)},${item.top.toFixed(1)},${item.right.toFixed(1)},${item.bottom.toFixed(1)}`,
        );
        return item;
      },
    );
    cachedHostCells = new Map();
    for (const view of views) {
      const cellEl = stage.querySelector<HTMLElement>(`[data-host="${view.root.name}"]`);
      if (cellEl) {
        const r = cellEl.getBoundingClientRect();
        cachedHostCells.set(view.root.name, {
          left: r.left - cRect.left,
          right: r.right - cRect.left,
          top: r.top - cRect.top,
          bottom: r.bottom - cRect.top,
        });
      }
    }
    const nextSig = sigParts.join("|");
    const layoutChanged = nextSig !== lastLayoutSig;
    if (layoutChanged) {
      lastLayoutSig = nextSig;
      cachedLabelSizes = new WeakMap();
      cachedDieLabelSizes = new WeakMap();
    }
    const changed = bufferChanged || layoutChanged;
    if (changed && (!visible || document.hidden)) {
      needsFlushOnVisible = true;
    }
    return changed;
  }
  function resize() {
    if (disposed) return;
    if (syncLayout()) {
      // Repaint synchronously when ResizeObserver modifies buffer or slot layout so a wiped canvas never flashes blank.
      if (views.length > 0 && visible && !document.hidden) flush();
      else invalidate();
    }
  }
  function draw(now: number) {
    frame = 0;
    if (disposed || lost || !visible || document.hidden) return;
    // OrbitControls applies damping per update. Integrate elapsed time so a slow
    // device doesn't have to draw dozens of nearly identical settling frames.
    const elapsed = lastOrbit ? now - lastOrbit : 1000 / 60;
    controls.dampingFactor = 1 - (1 - dampingAt60Hz) ** ((elapsed * 60) / 1000);
    const moving = controls.update();
    controls.dampingFactor = dampingAt60Hz;
    lastOrbit = moving && controls.enableDamping ? now : 0;
    if (renderer.getPixelRatio() !== pixelRatio) renderer.setPixelRatio(pixelRatio);
    camera.updateMatrixWorld();

    // Phase 1 (Read & 3D Transform): read container rects once before any DOM mutation.
    const rect = canvas.getBoundingClientRect();
    const area = stage.closest(".wb2-deploy")!.getBoundingClientRect();
    let leader: Point | undefined;
    let anchorWorldJson: string | undefined;
    let viewProjectionJson: string | undefined;
    const obstacles = cachedObstacles;
    const single = views.length === 1;

    interface PreparedDieEntry {
      readonly element: HTMLElement;
      readonly screenWidth: number;
      readonly x: number;
      readonly y: number;
      readonly priority: number;
    }
    interface PreparedCardEntry {
      readonly element: HTMLElement;
      readonly card: number;
      readonly x: number;
      readonly y: number;
      readonly priority: number;
    }
    interface PreparedHostPlan {
      readonly label: HTMLElement;
      readonly show: boolean;
      readonly cell: { left: number; right: number; top: number; bottom: number };
      readonly cardEntries: PreparedCardEntry[];
      readonly allCardEls: HTMLElement[];
      readonly dieEntries: PreparedDieEntry[];
      readonly orphanDieEls: HTMLElement[];
      readonly useCompactDies: boolean;
    }

    const hostPlans: PreparedHostPlan[] = [];
    for (const view of views) {
      const { root, scale, center, targets } = view;
      root.scale.setScalar(scale);
      root.position.set(center.x / camera.zoom, center.y / camera.zoom, 0).applyQuaternion(camera.quaternion);
      root.updateMatrixWorld(true);
      const active = targets.find((t) => t.die.key === selected);
      const hot = targets.find((t) => t.die.key === hovered);
      for (const [frameGroup, target] of [
        [focus, active],
        [hover, hot],
      ] as const) {
        if (!frameGroup || !target) continue;
        if (frameGroup.parent !== root) root.add(frameGroup);
        frameGroup.position.copy(target.proxy.position);
        if (!single) frameGroup.position.z = 0;
        frameGroup.visible = true;
      }
      if (active) {
        leader = project(active.anchor, root, rect, area);
        // Independent reprojection in browser tests, in CSS coordinates.
        anchorWorldJson = JSON.stringify(root.localToWorld(active.anchor.clone()).toArray());
        viewProjectionJson = JSON.stringify(
          new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements,
        );
      }
      const label = stage.querySelector<HTMLElement>(`[data-card-labels="${root.name}"]`);
      if (!label) continue;
      const show = Boolean(active || hot);
      if (!show) {
        hostPlans.push({
          label,
          show: false,
          cell: { left: 0, right: rect.width, top: 0, bottom: rect.height },
          cardEntries: [],
          allCardEls: [],
          dieEntries: [],
          orphanDieEls: [],
          useCompactDies: false,
        });
        continue;
      }
      const allCardEls = [...label.querySelectorAll<HTMLElement>("[data-card]")];
      const cell = cachedHostCells.get(root.name) ?? {
        left: 0,
        right: rect.width,
        top: 0,
        bottom: rect.height,
      };
      const cardEntries: PreparedCardEntry[] = [];
      for (const element of allCardEls) {
        const card = Number(element.dataset.card);
        const member = targets.find((t) => t.die.cardIndex === card);
        if (!member) continue;
        const p = project(member.top, root, rect, rect);
        cardEntries.push({
          element,
          card,
          x: p.x,
          y: p.y - (single ? 5 : 4),
          priority: card === active?.die.cardIndex ? 2 : card === hot?.die.cardIndex ? 1 : 0,
        });
      }
      const dieEls = [...label.querySelectorAll<HTMLElement>("[data-die-key]")];
      const dieEntries: PreparedDieEntry[] = [];
      const orphanDieEls: HTMLElement[] = [];
      let minScreenBlade = Number.POSITIVE_INFINITY;
      for (const element of dieEls) {
        const t = targets.find((item) => item.die.key === element.dataset.dieKey);
        if (!t) {
          orphanDieEls.push(element);
          continue;
        }
        const screenWidth = t.width * scale * camera.zoom;
        if (screenWidth < minScreenBlade) minScreenBlade = screenWidth;
        const pos = t.anchor.clone();
        pos.y = 1.57;
        const p = project(pos, root, rect, rect);
        const priority = t.die.key === selected ? 2 : t.die.key === hovered ? 1 : 0;
        dieEntries.push({ element, screenWidth, x: p.x, y: p.y, priority });
      }
      // Use compact D0/D1 badges whenever blades are narrow (4+ dual-die cards) so adjacent dies never collide.
      const useCompactDies = dieEntries.length >= 6 || minScreenBlade < 36;
      hostPlans.push({
        label,
        show: true,
        cell,
        cardEntries,
        allCardEls,
        dieEntries,
        orphanDieEls,
        useCompactDies,
      });
    }

    // Phase 2 (Cold-only batched measurement): measure only labels not yet in WeakMap cache.
    // On steady-state orbit/hover frames this block performs 0 DOM reads (zero forced reflow).
    const uncachedContainers = new Set<HTMLElement>();
    const uncachedCardEls: HTMLElement[] = [];
    const uncachedDieEls: { element: HTMLElement; compact: boolean }[] = [];
    for (const hp of hostPlans) {
      if (!hp.show) continue;
      for (const entry of hp.cardEntries) {
        const sz = cachedLabelSizes.get(entry.element);
        if (!sz || sz.width === 0) {
          uncachedCardEls.push(entry.element);
          uncachedContainers.add(hp.label);
        }
      }
      for (const entry of hp.dieEntries) {
        const sz = cachedDieLabelSizes.get(entry.element);
        if (!sz || sz.width === 0 || sz.compact !== hp.useCompactDies) {
          uncachedDieEls.push({ element: entry.element, compact: hp.useCompactDies });
          uncachedContainers.add(hp.label);
        }
      }
    }
    if (uncachedCardEls.length > 0 || uncachedDieEls.length > 0) {
      const hiddenRestore: HTMLElement[] = [];
      for (const container of uncachedContainers) {
        if (container.hidden) {
          container.style.visibility = "hidden";
          container.hidden = false;
          hiddenRestore.push(container);
        }
      }
      for (const el of uncachedCardEls) {
        if (el.hidden) el.hidden = false;
      }
      for (const item of uncachedDieEls) {
        const compactStr = item.compact ? "true" : "false";
        if (item.element.dataset.compact !== compactStr) item.element.dataset.compact = compactStr;
        if (item.element.hidden) item.element.hidden = false;
      }
      // Single batched read pass after the cold write batch above.
      for (const el of uncachedCardEls) {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        if (w > 0) cachedLabelSizes.set(el, { width: w, height: h });
      }
      for (const item of uncachedDieEls) {
        const w = item.element.offsetWidth;
        const h = item.element.offsetHeight;
        if (w > 0) cachedDieLabelSizes.set(item.element, { compact: item.compact, width: w, height: h });
      }
      for (const container of hiddenRestore) {
        container.style.visibility = "";
      }
    }

    // Phase 3 (Pure JS Project & Collision): compute card & die placements with zero DOM access.
    const computedLayouts = hostPlans.map((hp) => {
      if (!hp.show) {
        return {
          hp,
          placedCards: null as Map<number, { x: number; y: number }> | null,
          visibleDies: null as Set<HTMLElement> | null,
        };
      }
      const cardItems = hp.cardEntries.map((entry) => {
        const sz = cachedLabelSizes.get(entry.element) ?? { width: 0, height: 0 };
        return {
          card: entry.card,
          x: entry.x,
          y: entry.y,
          width: sz.width,
          height: sz.height,
          priority: entry.priority,
        };
      });
      const placedCards = ridgeLabels(cardItems, obstacles, hp.cell, single);
      // Deterministic pairwise X-collision guard (selected/hovered dies win priority; guarantees 0 overlaps).
      const placedDies: { left: number; right: number; top: number; bottom: number }[] = [];
      const visibleDies = new Set<HTMLElement>();
      const sortedDies = [...hp.dieEntries].sort((a, b) => b.priority - a.priority || a.x - b.x);
      for (const entry of sortedDies) {
        if (entry.screenWidth < 11) continue;
        const cached = cachedDieLabelSizes.get(entry.element);
        const estW = Math.max(cached?.width || (hp.useCompactDies ? 16 : 24), hp.useCompactDies ? 15 : 22);
        const estH = Math.max(cached?.height || (hp.useCompactDies ? 14 : 26), 12);
        const padX = hp.useCompactDies ? 1 : 2;
        const box = {
          left: entry.x - estW / 2 - padX,
          right: entry.x + estW / 2 + padX,
          top: entry.y - estH / 2 - 1,
          bottom: entry.y + estH / 2 + 1,
        };
        const collides = placedDies.some(
          (other) =>
            box.left < other.right &&
            box.right > other.left &&
            box.top < other.bottom &&
            box.bottom > other.top,
        );
        if (!collides) {
          visibleDies.add(entry.element);
          placedDies.push(box);
        }
      }
      return { hp, placedCards, visibleDies };
    });

    // Phase 4 (Batched DOM Write): apply all visibility, compact mode, and transforms without any read.
    if (anchorWorldJson !== undefined) canvas.dataset.anchorWorld = anchorWorldJson;
    if (viewProjectionJson !== undefined) canvas.dataset.viewProjection = viewProjectionJson;
    for (const { hp, placedCards, visibleDies } of computedLayouts) {
      if (hp.label.hidden !== !hp.show) hp.label.hidden = !hp.show;
      if (!hp.show || !placedCards || !visibleDies) continue;
      for (const element of hp.allCardEls) {
        const pos = placedCards.get(Number(element.dataset.card));
        const shouldHide = !pos;
        if (element.hidden !== shouldHide) element.hidden = shouldHide;
        if (pos) element.style.transform = `translate(${pos.x}px,${pos.y}px) translate(-50%,-100%)`;
      }
      for (const orphan of hp.orphanDieEls) {
        if (!orphan.hidden) orphan.hidden = true;
      }
      const compactStr = hp.useCompactDies ? "true" : "false";
      for (const entry of hp.dieEntries) {
        const shouldHide = !visibleDies.has(entry.element);
        if (entry.element.dataset.compact !== compactStr) entry.element.dataset.compact = compactStr;
        if (!shouldHide) {
          entry.element.style.transform = `translate(${entry.x}px,${entry.y}px) translate(-50%,-50%)`;
        }
        if (entry.element.hidden !== shouldHide) entry.element.hidden = shouldHide;
      }
    }
    // Project the centre ports on a common plane behind the two cutaways.
    const bridges = links.map(({ a, b, pipe, offset }) => {
      const x = (a.center.x + b.center.x) / 2 + offset;
      const port = (v: HostView) =>
        new T.Vector3(
          x / camera.zoom,
          (v.center.y + 1.5 * v.scale) / camera.zoom,
          -v.scale * 6,
        ).applyQuaternion(camera.quaternion);
      const from = port(a),
        to = port(b);
      pipe.position.lerpVectors(from, to, 0.5);
      pipe.scale.set(a.scale, from.distanceTo(to), a.scale);
      pipe.quaternion.setFromUnitVectors(axis, origin.subVectors(to, from).normalize());
      return [from, to].map((p) => projectToOverlay(p.project(camera), rect, rect));
    });
    canvas.dataset.bridges = JSON.stringify(bridges);
    renderer.render(scene, camera);
    needsFlushOnVisible = false;
    recordResources();
    canvas.dataset.triangles = String(renderer.info.render.triangles);
    canvas.dataset.cages = String(
      views.reduce(
        (total, v) =>
          total +
          v.root.children.filter(
            (c) => c instanceof T.LineSegments && c.material instanceof T.LineDashedMaterial,
          ).length,
        0,
      ),
    );
    canvas.dataset.night = String(night);
    canvas.dataset.azimuth = String(controls.getAzimuthalAngle());
    canvas.dataset.zoom = String(camera.zoom);
    canvas.dataset.calls = String(renderer.info.render.calls);
    canvas.dataset.frame = String(renderer.info.render.frame);
    canvas.dataset.renderer = "webgl";
    if (leader) options.onFrame(leader);
    if (!contextReady) {
      contextReady = true;
      options.onContext(true);
    }
    if (moving && controls.enableDamping) invalidate();
  }
  function applyCausalSegmentHighlight(seg: HbmCausalSegment | null) {
    canvas.dataset.causalSegment = seg ?? "";
    if (!material || !baselineMatLook) return;
    const base = baselineMatLook;
    // Opaque Clay/Stone Desaturation Protocol (G5): keep all InstancedMesh HBM strata
    // 100% opaque to eliminate orbit depth-sorting / rear-blade bleed while shifting
    // non-focused strata toward calm architectural clay (Porcelain) or basalt slate.
    const mutedClay = new T.Color(night ? "#262d3a" : "#e3dfd7");
    const runtimeBoost = new T.Color(night ? "#c2cfe3" : "#252e3c");

    material.weight.color.copy(base.weightColor);
    material.kv.color.copy(base.kvColor);
    material.runtime.color.copy(base.runtimeColor);
    material.weight.emissive.copy(base.weightEmissive);
    material.kv.emissive.copy(base.kvEmissive);
    material.runtime.emissive.copy(base.runtimeEmissive);
    material.weight.opacity = 1;
    material.weight.transparent = false;
    material.kv.opacity = 1;
    material.kv.transparent = false;
    material.runtime.opacity = 1;
    material.runtime.transparent = false;
    material.glass.opacity = base.glassOpacity;
    material.edge.opacity = base.edgeOpacity;

    if (seg === "weight") {
      material.weight.emissive.copy(base.weightColor).multiplyScalar(night ? 0.24 : 0.16);
      material.kv.color.copy(base.kvColor).lerp(mutedClay, 0.84);
      material.runtime.color.copy(base.runtimeColor).lerp(mutedClay, 0.78);
      material.kv.emissive.setRGB(0, 0, 0);
      material.runtime.emissive.setRGB(0, 0, 0);
    } else if (seg === "kv") {
      material.kv.emissive.copy(base.kvColor).multiplyScalar(night ? 0.28 : 0.18);
      material.weight.color.copy(base.weightColor).lerp(mutedClay, 0.84);
      material.runtime.color.copy(base.runtimeColor).lerp(mutedClay, 0.78);
      material.weight.emissive.setRGB(0, 0, 0);
      material.runtime.emissive.setRGB(0, 0, 0);
    } else if (seg === "activation") {
      material.runtime.color.copy(runtimeBoost);
      material.runtime.emissive.copy(runtimeBoost).multiplyScalar(night ? 0.26 : 0.14);
      material.weight.color.copy(base.weightColor).lerp(mutedClay, 0.86);
      material.kv.color.copy(base.kvColor).lerp(mutedClay, 0.86);
      material.weight.emissive.setRGB(0, 0, 0);
      material.kv.emissive.setRGB(0, 0, 0);
    } else if (seg === "reserve") {
      material.weight.color.copy(base.weightColor).lerp(mutedClay, 0.78);
      material.kv.color.copy(base.kvColor).lerp(mutedClay, 0.78);
      material.runtime.color.copy(base.runtimeColor).lerp(mutedClay, 0.72);
      material.weight.emissive.setRGB(0, 0, 0);
      material.kv.emissive.setRGB(0, 0, 0);
      material.runtime.emissive.setRGB(0, 0, 0);
      material.glass.opacity = night ? 0.34 : 0.26;
      material.edge.opacity = 0.92;
    }
    material.weight.needsUpdate = true;
    material.kv.needsUpdate = true;
    material.runtime.needsUpdate = true;
    material.glass.needsUpdate = true;
    material.edge.needsUpdate = true;
  }

  function clearScene() {
    if (focus && !focus.parent) scene.add(focus);
    if (hover && !hover.parent) scene.add(hover);
    disposeThreeTree([scene], { extraResources: material ? Object.values(material) : [] });
    material = undefined;
    views = [];
    links = [];
    focus = undefined;
    hover = undefined;
    baselineMatLook = undefined;
    cachedLabelSizes = new WeakMap();
    cachedDieLabelSizes = new WeakMap();
  }
  function update(next: DeploymentPlanSnapshot, dark: boolean) {
    const nextGeomKey = computeGeometryKey(next);
    const recenter = lastGeometryKey !== nextGeomKey;
    if (!recenter && night === dark && material) {
      plan = next;
      return;
    }
    clearScene();
    plan = next;
    lastGeometryKey = nextGeomKey;
    night = dark;
    scene = new T.Scene();
    scene.environment = env.texture;
    // Unified Monograph AgX calibration token for workbench stage.
    applyUnifiedToneMapping(renderer, "workbench", night ? "basalt" : "porcelain");
    lightStage(scene, night);
    const mat = sceneMaterials(canvas, night);
    lowBack = next.hosts.length === 1 && next.hosts[0]!.dies.some((d) => d.capacity.physicalOverflow > 0);
    material = mat;
    baselineMatLook = {
      weightColor: mat.weight.color.clone(),
      kvColor: mat.kv.color.clone(),
      runtimeColor: mat.runtime.color.clone(),
      weightEmissive: mat.weight.emissive.clone(),
      kvEmissive: mat.kv.emissive.clone(),
      runtimeEmissive: mat.runtime.emissive.clone(),
      glassOpacity: mat.glass.opacity,
      edgeOpacity: mat.edge.opacity,
    };
    applyCausalSegmentHighlight(activeCausalSegment);
    for (const host of next.hosts) {
      const root = new T.Group();
      root.name = host.id;
      const parts = new ChassisParts(root, mat);
      root.add(contactShadow(night));
      const stepped = next.hosts.length > 1;
      buildCutawayChassis(parts, stepped, lowBack);
      const targets = buildNpuBlades(parts, host, stepped);
      parts.finish();
      scene.add(root);
      views.push({ root, targets, scale: 1, center: { x: 0, y: 0 } });
    }
    const bladeWidth = views[0]?.targets[0]?.width ?? 0.39;
    focus = selectionFrame(bladeWidth, mat.selection, views.length > 1);
    hover = selectionFrame(bladeWidth, mat.comm, views.length > 1);
    hovered = "";
    hover.visible = false;
    for (const link of next.links) {
      const a = views.find((v) => v.root.name === link.from)!;
      const b = views.find((v) => v.root.name === link.to)!;
      for (const offset of [-4, 4]) {
        const pipe = new T.Mesh(new T.CylinderGeometry(0.061, 0.061, 1, 10), mat.comm);
        scene.add(pipe);
        links.push({ a, b, pipe, offset });
      }
    }
    if (recenter) reset(false);
    syncLayout();
    invalidate();
  }
  function pick(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((e.clientY - rect.top) / rect.height) * 2,
    );
    ray.setFromCamera(pointer, camera);
    const targets = views.flatMap((v) => v.targets);
    const hit = ray.intersectObjects(
      targets.map((t) => t.proxy),
      false,
    )[0];
    return targets.find((t) => t.proxy === hit?.object)?.die;
  }
  let down: Point | undefined;
  const onDown = (e: PointerEvent) => {
    down = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: PointerEvent) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) {
      const die = pick(e);
      if (die) options.onPick(die);
    }
    down = undefined;
  };
  function setHover(key: string) {
    if (key === hovered) return;
    hovered = key;
    if (hover) hover.visible = !!key;
    canvas.style.cursor = key ? "pointer" : "grab";
    invalidate();
  }
  const onMove = (e: PointerEvent) => setHover(e.buttons ? "" : (pick(e)?.key ?? ""));
  const onLeave = () => setHover("");
  const onLost = (e: Event) => {
    e.preventDefault();
    lost = true;
    contextReady = false;
    canvas.dataset.renderer = "lost";
    options.onContext(false);
  };
  const onRestore = () => {
    if (disposed || !plan) return;
    lost = false;
    appliedWidth = 0;
    appliedHeight = 0;
    appliedPixelRatio = 0;
    lastLayoutSig = "";
    env.dispose();
    env = environment(renderer);
    const previous = plan;
    plan = undefined;
    lastGeometryKey = "";
    material = undefined;
    update(previous, night);
    flush();
  };
  const abort = new AbortController();
  const listeners = { signal: abort.signal };
  let size: ResizeObserver | null = null;
  let intersection: IntersectionObserver | null = null;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    abort.abort();
    size?.disconnect();
    intersection?.disconnect();
    controls.removeEventListener("change", invalidate);
    controls.dispose();
    cancelAnimationFrame(frame);
    clearScene();
    env.dispose();
    renderer.dispose();
    recordResources();
    if (!lost) renderer.forceContextLoss();
  };
  try {
    canvas.addEventListener("pointerdown", onDown, listeners);
    canvas.addEventListener("pointerup", onUp, listeners);
    canvas.addEventListener("pointermove", onMove, listeners);
    canvas.addEventListener("pointerleave", onLeave, listeners);
    canvas.addEventListener("webglcontextlost", onLost, listeners);
    canvas.addEventListener("webglcontextrestored", onRestore, listeners);
    const onScroll = (e: Event) => {
      const target = e.target;
      if (target instanceof Element && target.closest(".wb25-drawer, .wb2-drawer, dialog")) {
        return;
      }
      invalidate();
    };
    const handleVisibilityRestore = () => {
      if (disposed || lost || !visible || document.hidden) return;
      if (needsFlushOnVisible && views.length > 0) flush();
      else invalidate();
    };
    document.addEventListener("visibilitychange", handleVisibilityRestore, listeners);
    window.addEventListener("scroll", onScroll, { ...listeners, capture: true });
    controls.addEventListener("change", invalidate);
    if (typeof ResizeObserver === "function") {
      size = new ResizeObserver(resize);
      size.observe(canvas);
      const deployRoot = stage.closest(".wb2-deploy");
      if (deployRoot) size.observe(deployRoot);
    }
    if (typeof IntersectionObserver === "function") {
      intersection = new IntersectionObserver((entries) => {
        visible = !!entries[0]?.isIntersecting;
        if (visible) handleVisibilityRestore();
      });
      intersection.observe(canvas);
    }
    if (typeof document !== "undefined" && "fonts" in document && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (disposed) return;
        cachedLabelSizes = new WeakMap();
        cachedDieLabelSizes = new WeakMap();
        invalidate();
      });
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    update,
    select(key) {
      selected = key;
      setHover("");
      invalidate();
    },
    highlightSegment(segment) {
      if (activeCausalSegment === segment) return;
      activeCausalSegment = segment;
      applyCausalSegmentHighlight(segment);
      invalidate();
    },
    flush,
    reset: () => reset(true),
    dispose,
  };
}
