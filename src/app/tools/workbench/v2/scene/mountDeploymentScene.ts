import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { disposeThreeTree } from "@/app/wiki/scene-engine/rendererLifecycle";
import type { DeploymentDie, DeploymentPlanSnapshot } from "@/sim/pareto/a3/workbenchSnapshots";
import { type Point, projectToOverlay } from "@/viz2d/workbench/v2/leaderLayout";
import { ridgeLabels } from "@/viz2d/workbench/v2/ridgeLabels";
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
  reset: () => void;
  dispose: () => void;
}

interface HostView {
  root: T.Group;
  targets: DieTarget[];
  center: Point;
  scale: number;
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
  const stage = canvas.parentElement!;
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 8000);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dampingAt60Hz = 0.13;
  controls.dampingFactor = dampingAt60Hz;
  let lastOrbit = 0;
  let pixelRatio = 1;
  controls.minZoom = 0.83;
  controls.maxZoom = 1.28;
  controls.rotateSpeed = 0.52;
  controls.zoomSpeed = 0.55;
  let env = environment(renderer);
  let scene = new T.Scene();
  let material: ReturnType<typeof sceneMaterials> | undefined;
  let plan: DeploymentPlanSnapshot | undefined;
  let night = false;
  let lowBack = false;
  let views: HostView[] = [];
  let links: { a: HostView; b: HostView; pipe: T.Mesh; offset: number }[] = [];
  let selected = "",
    hovered = "";
  let focus: T.Group | undefined, hover: T.Group | undefined;
  let frame = 0,
    disposed = false,
    lost = false,
    visible = true;
  let width = 1,
    height = 1;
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
  function reset() {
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
    invalidate();
  }
  function resize() {
    if (disposed) return;
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    pixelRatio = Math.min(devicePixelRatio || 1, 2.5);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    camera.left = -width / 2;
    camera.right = width / 2;
    camera.top = height / 2;
    camera.bottom = -height / 2;
    camera.updateProjectionMatrix();
    const stageRect = canvas.getBoundingClientRect();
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
    }
    invalidate();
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
    const rect = canvas.getBoundingClientRect();
    const area = stage.closest(".wb2-deploy")!.getBoundingClientRect();
    let leader: Point | undefined;
    const obstacles = [...stage.querySelectorAll(".wb2-host-title,.wb2-host-group h3,.wb2-interconnect")].map(
      (n) => {
        const r = n.getBoundingClientRect();
        return {
          left: r.left - rect.left,
          right: r.right - rect.left,
          top: r.top - rect.top,
          bottom: r.bottom - rect.top,
        };
      },
    );
    const single = views.length === 1;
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
        canvas.dataset.anchorWorld = JSON.stringify(root.localToWorld(active.anchor.clone()).toArray());
        canvas.dataset.viewProjection = JSON.stringify(
          new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements,
        );
      }
      const label = stage.querySelector<HTMLElement>(`[data-card-labels="${root.name}"]`);
      if (!label) continue;
      label.hidden = !active && !hot;
      if (label.hidden) continue;
      const labels = [...label.querySelectorAll<HTMLElement>("[data-card]")];
      const cell = stage.querySelector<HTMLElement>(`[data-host="${root.name}"]`)!.getBoundingClientRect();
      const items = labels.flatMap((element) => {
        const card = Number(element.dataset.card);
        const member = targets.find((t) => t.die.cardIndex === card);
        if (!member) return [];
        element.hidden = false;
        const p = project(member.top, root, rect, rect);
        return [
          {
            card,
            x: p.x,
            y: p.y - (single ? 5 : 4),
            width: element.offsetWidth,
            height: element.offsetHeight,
            priority: card === active?.die.cardIndex ? 2 : card === hot?.die.cardIndex ? 1 : 0,
          },
        ];
      });
      const placed = ridgeLabels(
        items,
        obstacles,
        {
          left: cell.left - rect.left,
          right: cell.right - rect.left,
          top: cell.top - rect.top,
          bottom: cell.bottom - rect.top,
        },
        single,
      );
      for (const element of labels) {
        const pos = placed.get(Number(element.dataset.card));
        element.hidden = !pos;
        if (pos) element.style.transform = `translate(${pos.x}px,${pos.y}px) translate(-50%,-100%)`;
      }
      for (const element of label.querySelectorAll<HTMLElement>("[data-die-key]")) {
        const t = targets.find((t) => t.die.key === element.dataset.dieKey);
        if (!t) continue;
        const pos = t.anchor.clone();
        pos.y = 1.57;
        const p = project(pos, root, rect, rect);
        element.style.transform = `translate(${p.x}px,${p.y}px) translate(-50%,-50%)`;
        element.hidden = t.width * scale * camera.zoom < 13;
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
    if (moving && controls.enableDamping) invalidate();
  }
  function clearScene() {
    if (focus && !focus.parent) scene.add(focus);
    if (hover && !hover.parent) scene.add(hover);
    disposeThreeTree([scene], { extraResources: material ? Object.values(material) : [] });
    views = [];
    links = [];
    focus = undefined;
    hover = undefined;
  }
  function update(next: DeploymentPlanSnapshot, dark: boolean) {
    const recenter = plan?.key !== next.key;
    if (!recenter && night === dark && material) return;
    clearScene();
    plan = next;
    night = dark;
    scene = new T.Scene();
    scene.environment = env.texture;
    // Keep porcelain highlights in gamut and preserve the Basalt metal grain.
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = night ? 0.8 : 0.92;
    lightStage(scene, night);
    const mat = sceneMaterials(canvas, night);
    lowBack = next.hosts.length === 1 && next.hosts[0]!.dies.some((d) => d.capacity.physicalOverflow > 0);
    material = mat;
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
    if (recenter) reset();
    resize();
    options.onContext(true);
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
    canvas.dataset.renderer = "lost";
    options.onContext(false);
  };
  const onRestore = () => {
    if (disposed || !plan) return;
    lost = false;
    env.dispose();
    env = environment(renderer);
    const previous = plan;
    plan = undefined;
    update(previous, night);
  };
  const abort = new AbortController();
  const listeners = { signal: abort.signal };
  canvas.addEventListener("pointerdown", onDown, listeners);
  canvas.addEventListener("pointerup", onUp, listeners);
  canvas.addEventListener("pointermove", onMove, listeners);
  canvas.addEventListener("pointerleave", onLeave, listeners);
  canvas.addEventListener("webglcontextlost", onLost, listeners);
  canvas.addEventListener("webglcontextrestored", onRestore, listeners);
  document.addEventListener("visibilitychange", invalidate, listeners);
  window.addEventListener("scroll", invalidate, { ...listeners, capture: true });
  controls.addEventListener("change", invalidate);
  const size = new ResizeObserver(resize);
  size.observe(canvas);
  size.observe(stage.closest(".wb2-deploy")!);
  const intersection = new IntersectionObserver((entries) => {
    visible = !!entries[0]?.isIntersecting;
    invalidate();
  });
  intersection.observe(canvas);
  return {
    update,
    select(key) {
      selected = key;
      setHover("");
      invalidate();
    },
    reset,
    dispose() {
      disposed = true;
      abort.abort();
      size.disconnect();
      intersection.disconnect();
      controls.removeEventListener("change", invalidate);
      controls.dispose();
      cancelAnimationFrame(frame);
      clearScene();
      env.dispose();
      renderer.dispose();
      recordResources();
      if (!lost) renderer.forceContextLoss();
    },
  };
}
