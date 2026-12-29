import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { getTheme, subscribeTheme, type ThemeMode } from "../../design/theme";
import { createConfiguredGLTFLoader, preloadDracoDecoder } from "../three/gltfLoader";
import { applyUnifiedToneMapping } from "../three/stageCalibration";
import { isFusedOnDemand, probeGpuTier, recommendedDpr } from "../wiki/scene-engine/gpuFuse";
import city from "./city.json";
import {
  buildLandmarkVolumes,
  computeLandmarkCameraPose,
  type LandmarkProjection,
  type LandmarkVolume,
  parseCssColorToThree,
  pickLandmark,
  projectLandmarkAnchor,
  stepCriticallyDampedVec3,
} from "./cityLandmarks";

export type { LandmarkProjection };

export interface CityScene {
  reset: () => void;
  tour: (enabled: boolean) => boolean;
  suspend: (paused: boolean) => void;
  focusLandmark: (id: string | null) => void;
  dispose: () => void;
}

export interface CitySceneCallbacks {
  readonly onLoad: () => void;
  readonly onProgress: (percent: number) => void;
  readonly onError: () => void;
  readonly onInteract: () => void;
  readonly onLandmarkSelect?: (id: string | null) => void;
  readonly onLandmarkProject?: (projection: LandmarkProjection | null) => void;
}

const FALLBACK_CANVAS: Readonly<Record<ThemeMode, string>> = {
  porcelain: "#f7f6f2",
  basalt: "#0f1117",
};

function readCanvasColor(mode: ThemeMode): THREE.Color {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--color-canvas");
  return parseCssColorToThree(raw, FALLBACK_CANVAS[mode]);
}

/**
 * Procedural Studio PMREM Dual-Softbox Environment (0 network fetches, instant GPU bake).
 * Gives metallic viaduct rails, dark glass facades, water, and concrete towers subtle gallery depth.
 */
function buildStudioPmrem(renderer: THREE.WebGLRenderer, mode: ThemeMode): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const isDark = mode === "basalt";
  envScene.background = new THREE.Color(isDark ? 0x0f1117 : 0xf4f1ea);

  const addPanel = (
    color: number,
    intensity: number,
    w: number,
    h: number,
    pos: readonly [number, number, number],
    look: readonly [number, number, number],
  ) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(look[0], look[1], look[2]);
    envScene.add(mesh);
  };

  if (isDark) {
    // Velvet-indigo twilight zenith + sapphire architectural key + warm tungsten city bounce
    addPanel(0x283c66, 2.2, 24, 24, [0, 14, 0], [0, 0, 0]);
    addPanel(0x7ca2e0, 2.6, 16, 10, [-14, 8, 10], [0, 0, 0]);
    addPanel(0xe8a454, 1.85, 18, 8, [14, 5, -10], [0, 0, 0]);
    addPanel(0x161a23, 0.95, 30, 30, [0, -10, 0], [0, 0, 0]);
  } else {
    // Gallery warm-alabaster overhead softbox + crisp cool-sky side fill + linen floor bounce
    addPanel(0xfffdf6, 2.4, 26, 26, [0, 14, 0], [0, 0, 0]);
    addPanel(0xfff1d6, 2.2, 18, 11, [-14, 9, 10], [0, 0, 0]);
    addPanel(0xdbe7f7, 1.65, 16, 10, [14, 7, -10], [0, 0, 0]);
    addPanel(0xe7e1d6, 1.15, 30, 30, [0, -10, 0], [0, 0, 0]);
  }

  const target = pmrem.fromScene(envScene, 0.04);
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();
  return target;
}

/** Soft multi-stop radial Contact AO plane beneath the city terrace & towers. */
function makeCityContactAOTexture(rgb: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(128, 128, 18, 128, 128, 122);
    g.addColorStop(0, `rgba(${rgb}, 0.92)`);
    g.addColorStop(0.45, `rgba(${rgb}, 0.44)`);
    g.addColorStop(0.76, `rgba(${rgb}, 0.12)`);
    g.addColorStop(1, `rgba(${rgb}, 0.0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

interface TrackedCityMaterials {
  readonly light: Set<THREE.MeshStandardMaterial>;
  readonly rack: Set<THREE.MeshStandardMaterial>;
  readonly signal: Set<THREE.MeshStandardMaterial>;
  readonly dark: Set<THREE.MeshStandardMaterial>;
  readonly metal: Set<THREE.MeshStandardMaterial>;
  readonly water: Set<THREE.MeshStandardMaterial>;
  readonly stone: Set<THREE.MeshStandardMaterial>;
  readonly originals: Map<
    THREE.MeshStandardMaterial,
    { readonly color: THREE.Color; readonly emissive: THREE.Color; readonly emissiveIntensity: number }
  >;
}

/**
 * Haute art-direction 3D Inference City viewer (`compute-city.glb`):
 * - Dual-theme Studio PMREM IBL + AgX tone mapping + 2048px PCFShadowMap + 2x Retina DPR
 * - Soft Contact AO + seamless paper-mist / velvet-night horizon dissolve (0.00 seam)
 * - Direct 3D landmark ray-picking, critically damped camera focus, and 0 rAF idle/offscreen freeze
 */
export function createCityScene(host: HTMLDivElement, callbacks: CitySceneCallbacks): CityScene {
  const scene = new THREE.Scene();
  let currentMode: ThemeMode = getTheme();
  const initialBg = readCanvasColor(currentMode);
  const fog = new THREE.Fog(initialBg, 58, 148);
  scene.background = initialBg.clone();
  scene.fog = fog;

  const gpuTier = probeGpuTier();
  const softwareRasterizer = isFusedOnDemand(gpuTier);
  host.dataset.softwareRasterizer = softwareRasterizer ? "true" : "false";

  const renderer = new THREE.WebGLRenderer({
    antialias: !softwareRasterizer,
    powerPreference: "high-performance",
  });
  renderer.shadowMap.enabled = !softwareRasterizer;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.setAttribute("role", "img");
  renderer.domElement.setAttribute("aria-label", "推理之旅算力之城三维沙盘，拖动旋转视角，点选地标查看展签");
  host.replaceChildren(renderer.domElement);

  const pmremTargets: Partial<Record<ThemeMode, THREE.WebGLRenderTarget>> = {};
  const ensurePmrem = (mode: ThemeMode): THREE.Texture | null => {
    if (softwareRasterizer) return null;
    let target = pmremTargets[mode];
    if (!target) {
      target = buildStudioPmrem(renderer, mode);
      pmremTargets[mode] = target;
    }
    return target.texture;
  };
  // Apply PMREM IBL selectively to reflective architectural materials (dark glass, metal, fan, water)
  // rather than globally to matte concrete/asphalt, preserving 100% specular sheen at ~4x lower fragment cost.

  const camera = new THREE.PerspectiveCamera(42, 1, 0.2, 260);
  const controlsConnectedRoot = renderer.domElement.getRootNode();
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.22;
  controls.enablePan = false;
  controls.enableZoom = false;
  // Allow vertical page scroll into the directory below while dragging horizontally orbits the city.
  renderer.domElement.style.touchAction = "pan-y";
  controls.minDistance = 16;
  controls.maxDistance = 140;
  controls.minPolarAngle = Math.PI * 0.16;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.autoRotateSpeed = 0.24;

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const reducedMotion = () => motion.matches || new URLSearchParams(location.search).has("nofx");

  const homeTarget = new THREE.Vector3(...city.camera.target);
  const homePosition = new THREE.Vector3();
  const landmarks = buildLandmarkVolumes(city.landmarks);
  const landmarksById = new Map<string, LandmarkVolume>(landmarks.map((lm) => [lm.id, lm]));

  // Lazy per-theme multi-stop radial ground Contact AO shadow beneath the city platform
  // (matches ensurePmrem: only builds active theme synchronously before frame 1; builds opposite theme on toggle).
  const aoTextures: Partial<Record<ThemeMode, THREE.CanvasTexture>> = {};
  const ensureAoTexture = (mode: ThemeMode): THREE.CanvasTexture => {
    let tex = aoTextures[mode];
    if (!tex) {
      tex = makeCityContactAOTexture(mode === "basalt" ? "5, 7, 11" : "20, 22, 26");
      aoTextures[mode] = tex;
    }
    return tex;
  };
  const aoMat = new THREE.MeshBasicMaterial({
    map: ensureAoTexture(currentMode),
    transparent: true,
    opacity: currentMode === "basalt" ? 0.54 : 0.22,
    depthWrite: false,
  });
  const aoPlane = new THREE.Mesh(new THREE.PlaneGeometry(112, 112), aoMat);
  aoPlane.rotation.x = -Math.PI / 2;
  aoPlane.position.set(6, -0.22, -4);
  scene.add(aoPlane);

  // 3-Point Gallery Studio Lighting Rig (Golden-hour sun + cool sky hemisphere + warm sculptural rim)
  const hemi = new THREE.HemisphereLight(0xf6f9ff, 0x8a867c, 1.45);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff1d6, 2.75);
  sun.position.set(-36, 44, 24);
  sun.target.position.set(2, 0, -10);
  sun.castShadow = !softwareRasterizer;
  if (!softwareRasterizer) {
    sun.shadow.mapSize.set(2048, 2048);
  }
  Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 2, far: 135 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.05;
  sun.shadow.bias = -0.00018;
  scene.add(sun, sun.target);

  const rim = new THREE.DirectionalLight(0xfff5e4, 0.92);
  rim.position.set(34, 24, -22);
  rim.target.position.set(4, 6, -4);
  scene.add(rim, rim.target);

  // Subtle luminous data-stream pulses gliding along the elevated inference viaduct corridors
  // Instanced into 1 draw call (keeps total city draw calls <= 22 even with 9 live pulses).
  const pulseGeo = new THREE.BoxGeometry(0.26, 0.12, 1.15);
  const pulseMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.9,
  });
  const viaductCurves = [
    // Scheduler -> Cache -> Engine main viaduct spine
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(9.5, 6.8, -24),
      new THREE.Vector3(9.5, 6.4, -10),
      new THREE.Vector3(9.8, 6.0, 4),
      new THREE.Vector3(16.8, 5.8, 12),
    ]),
    // GPU <-> Cache <-> NPU cross-cluster tensor bridge
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.5, 7.2, -12),
      new THREE.Vector3(5.0, 6.6, -7),
      new THREE.Vector3(12.2, 6.4, -8),
      new THREE.Vector3(19.2, 7.0, -11),
    ]),
    // Fabric -> GPU -> Scheduler peripheral link
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(-11.5, 5.4, 4),
      new THREE.Vector3(-6.2, 6.0, -4),
      new THREE.Vector3(-1.5, 6.5, -12),
      new THREE.Vector3(8.0, 6.8, -23),
    ]),
  ];
  const PULSE_COUNT = 9;
  const pulseInstanced = new THREE.InstancedMesh(pulseGeo, pulseMat, PULSE_COUNT);
  pulseInstanced.frustumCulled = false;
  const pulseCyanColor = new THREE.Color(0x4ec4ff);
  const pulseAmberColor = new THREE.Color(0xffc86b);
  const viaductPulses: Array<{
    readonly index: number;
    readonly curve: THREE.CatmullRomCurve3;
    phase: number;
    readonly speed: number;
  }> = [];
  const pulseDummy = new THREE.Object3D();
  const pulseTmpPos = new THREE.Vector3();
  const pulseTmpNext = new THREE.Vector3();
  for (let i = 0; i < PULSE_COUNT; i++) {
    const curve = viaductCurves[i % viaductCurves.length];
    if (!curve) continue;
    pulseInstanced.setColorAt(i, i % 3 === 0 ? pulseAmberColor : pulseCyanColor);
    viaductPulses.push({
      index: i,
      curve,
      phase: (i * 0.13 + (i % 3) * 0.27) % 1,
      speed: 0.085 + (i % 3) * 0.018,
    });
  }
  if (pulseInstanced.instanceColor) pulseInstanced.instanceColor.needsUpdate = true;
  scene.add(pulseInstanced);

  const tracked: TrackedCityMaterials = {
    light: new Set(),
    rack: new Set(),
    signal: new Set(),
    dark: new Set(),
    metal: new Set(),
    water: new Set(),
    stone: new Set(),
    originals: new Map(),
  };

  let activeLandmark: LandmarkVolume | null = null;
  let lastProjectionKey = "";
  let transitionActive = false;
  let dampingActive = false;
  let dampingEndTime = 0;
  let pointerDragging = false;
  const goalPosition = new THREE.Vector3();
  const goalTarget = new THREE.Vector3();
  const posVelocity = new THREE.Vector3();
  const targetVelocity = new THREE.Vector3();
  const prevCamPos = new THREE.Vector3();

  let disposed = false;
  let suspended = false;
  let offscreen = false;
  let frame: number | null = null;
  let inFrame = false;
  let dirty = true;
  let lastFrame = 0;
  let lastTourFrame = 0;
  const tourInterval = softwareRasterizer ? 1000 / 12 : 1000 / 30;
  let renderCount = 0;
  let width = 1;
  let height = 1;
  let lastWidth = 0;
  let lastHeight = 0;
  let lastDpr = 0;
  let initialized = false;
  let userMoved = false;

  const warmSkyTint = new THREE.Color(0xfffdf6);
  const dayRackEmissive = new THREE.Color(0xffe9c2);
  const nightTungstenColor = new THREE.Color(0xffbd5c);
  const nightRackColor = new THREE.Color(0xffc97a);
  const daySignalColor = new THREE.Color(0x3a84d6);
  const nightSignalColor = new THREE.Color(0x4ec4ff);

  function updatePulses(dt: number) {
    for (const p of viaductPulses) {
      if (dt > 0 && !reducedMotion()) {
        p.phase = (p.phase + dt * p.speed) % 1;
      }
      p.curve.getPointAt(p.phase, pulseTmpPos);
      p.curve.getPointAt((p.phase + 0.015) % 1, pulseTmpNext);
      pulseDummy.position.copy(pulseTmpPos);
      pulseDummy.lookAt(pulseTmpNext);
      const edgeFade = Math.sin(p.phase * Math.PI);
      pulseDummy.scale.set(0.85, 0.85, 0.7 + edgeFade * 0.75);
      pulseDummy.updateMatrix();
      pulseInstanced.setMatrixAt(p.index, pulseDummy.matrix);
    }
    pulseInstanced.instanceMatrix.needsUpdate = true;
  }

  function applyTheme() {
    currentMode = getTheme();
    applyUnifiedToneMapping(renderer, "city", currentMode);
    const isDark = currentMode === "basalt";
    const canvasColor = readCanvasColor(currentMode);
    if (scene.background instanceof THREE.Color) {
      scene.background.copy(canvasColor);
    } else {
      scene.background = canvasColor.clone();
    }
    fog.color.copy(canvasColor);
    const envTex = ensurePmrem(currentMode);
    const nextAoTex = ensureAoTexture(currentMode);
    const prevHadAoMap = Boolean(aoMat.map);
    aoMat.map = nextAoTex;
    aoMat.opacity = isDark ? 0.54 : 0.22;
    if (prevHadAoMap !== Boolean(nextAoTex)) {
      aoMat.needsUpdate = true;
    }

    const assignEnvMap = (mat: THREE.MeshStandardMaterial) => {
      const prevHadEnv = Boolean(mat.envMap);
      mat.envMap = envTex;
      if (prevHadEnv !== Boolean(envTex)) {
        mat.needsUpdate = true;
      }
    };

    if (isDark) {
      fog.near = 52;
      fog.far = 138;
      hemi.color.setHex(0x5274ab);
      hemi.groundColor.setHex(0x0f1117);
      hemi.intensity = 1.28;
      sun.color.setHex(0x94baf0);
      sun.intensity = 1.12;
      rim.color.setHex(0xffbe78);
      rim.intensity = 1.48;
      pulseInstanced.visible = true;
      pulseMat.opacity = 0.9;
      for (const mat of tracked.light) {
        mat.emissive.copy(nightTungstenColor);
        mat.emissiveIntensity = 1.68;
      }
      for (const mat of tracked.rack) {
        mat.emissive.copy(nightRackColor);
        mat.emissiveIntensity = 1.32;
      }
      for (const mat of tracked.signal) {
        mat.color.copy(nightSignalColor);
        mat.emissive.copy(nightSignalColor);
        mat.emissiveIntensity = 1.28;
      }
      for (const mat of tracked.dark) {
        assignEnvMap(mat);
        mat.roughness = 0.24;
        mat.metalness = 0.3;
        mat.envMapIntensity = 1.3;
      }
    } else {
      fog.near = 60;
      fog.far = 152;
      hemi.color.copy(canvasColor).lerp(warmSkyTint, 0.55);
      hemi.groundColor.setHex(0x908b80);
      hemi.intensity = 1.95;
      sun.color.setHex(0xfff1d6);
      sun.intensity = 2.95;
      rim.color.setHex(0xfff6e8);
      rim.intensity = 1.05;
      pulseInstanced.visible = true;
      pulseMat.opacity = 0.28;
      for (const mat of tracked.light) {
        const orig = tracked.originals.get(mat);
        mat.emissive.copy(orig?.emissive ?? dayRackEmissive);
        mat.emissiveIntensity = 0.28;
      }
      for (const mat of tracked.rack) {
        mat.emissive.copy(dayRackEmissive);
        mat.emissiveIntensity = 0.34;
      }
      for (const mat of tracked.signal) {
        mat.color.copy(daySignalColor);
        mat.emissive.copy(daySignalColor);
        mat.emissiveIntensity = 0.45;
      }
      for (const mat of tracked.dark) {
        assignEnvMap(mat);
        mat.roughness = 0.3;
        mat.metalness = 0.22;
        mat.envMapIntensity = 1.1;
      }
    }

    for (const mat of tracked.metal) {
      assignEnvMap(mat);
      mat.metalness = 0.56;
      mat.roughness = 0.32;
      mat.envMapIntensity = isDark ? 1.4 : 1.2;
    }
    for (const mat of tracked.water) {
      assignEnvMap(mat);
      mat.roughness = 0.14;
      mat.metalness = 0.22;
      mat.envMapIntensity = 1.4;
    }

    host.dataset.themeMode = currentMode;
    invalidate();
  }

  function emitProjection(projection: LandmarkProjection | null) {
    if (!callbacks.onLandmarkProject) return;
    const key = projection
      ? `${projection.id}:${projection.x}:${projection.y}:${projection.visible ? 1 : 0}`
      : "null";
    if (key === lastProjectionKey) return;
    lastProjectionKey = key;
    callbacks.onLandmarkProject(projection);
  }

  function stopTransition() {
    transitionActive = false;
    posVelocity.set(0, 0, 0);
    targetVelocity.set(0, 0, 0);
  }

  function isHostVisible(): boolean {
    const rect = host.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const visibleTop = Math.max(44, rect.top);
    const visibleBottom = Math.min(vh, rect.bottom);
    return Math.max(0, visibleBottom - visibleTop) >= Math.min(rect.height * 0.12, 48);
  }

  function cancelFrame() {
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  }

  function invalidate() {
    dirty = true;
    if (!disposed && !suspended && !offscreen && !document.hidden && !inFrame && frame === null) {
      frame = requestAnimationFrame(draw);
    }
  }

  function draw(now: number) {
    frame = null;
    if (disposed || suspended || offscreen || document.hidden) return;
    if (width <= 0 || height <= 0) return;

    const activeAnimation = controls.autoRotate || transitionActive || dampingActive || pointerDragging;
    if (controls.autoRotate && !transitionActive && !dampingActive && !pointerDragging && !dirty) {
      if (now - lastTourFrame < tourInterval) {
        frame = requestAnimationFrame(draw);
        return;
      }
      lastTourFrame = now - ((now - lastTourFrame) % tourInterval);
    }

    inFrame = true;
    const delta = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 0;
    lastFrame = now;

    if (transitionActive) {
      const stepDt = delta > 0 ? delta : 1 / 60;
      const posDone = stepCriticallyDampedVec3(camera.position, posVelocity, goalPosition, stepDt);
      const targetDone = stepCriticallyDampedVec3(controls.target, targetVelocity, goalTarget, stepDt);
      dirty = true;
      if (posDone && targetDone) {
        stopTransition();
      }
    }

    if (controls.autoRotate || dampingActive || pointerDragging) {
      prevCamPos.copy(camera.position);
      if (dampingActive && !pointerDragging && !controls.autoRotate && now >= dampingEndTime) {
        // Hard wall-clock cap on inertia coast so low-FPS/headless environments settle cleanly (< 360ms).
        const prevDamp = controls.enableDamping;
        controls.enableDamping = false;
        controls.update();
        controls.enableDamping = prevDamp;
        dampingActive = false;
        dirty = true;
      } else {
        controls.update(delta);
        const movedSq = camera.position.distanceToSquared(prevCamPos);
        if (movedSq > 1e-3) {
          dirty = true;
        } else if (dampingActive && !pointerDragging && !controls.autoRotate) {
          dampingActive = false;
        }
      }
    } else if (transitionActive) {
      const prevDamp = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = prevDamp;
    }

    if (controls.autoRotate || transitionActive) {
      updatePulses(delta > 0 ? delta : 1 / 60);
      dirty = true;
    }

    if (dirty) {
      renderer.render(scene, camera);
      host.dataset.renderCount = String(++renderCount);
      host.dataset.drawCalls = String(renderer.info.render.calls);
      host.dataset.triangles = String(renderer.info.render.triangles);
      host.dataset.cameraPosition = `${camera.position.x.toFixed(2)},${camera.position.y.toFixed(2)},${camera.position.z.toFixed(2)}`;
      if (activeLandmark) {
        emitProjection(projectLandmarkAnchor(activeLandmark, camera, width, height));
      }
      dirty = false;
    }
    inFrame = false;

    if (activeAnimation && (controls.autoRotate || transitionActive || dampingActive || pointerDragging)) {
      frame = requestAnimationFrame(draw);
    }
  }

  function focusLandmark(id: string | null) {
    if (disposed) return;
    if (id === null) {
      activeLandmark = null;
      emitProjection(null);
      if (
        camera.position.distanceToSquared(homePosition) < 1e-4 &&
        controls.target.distanceToSquared(homeTarget) < 1e-4
      ) {
        stopTransition();
        return;
      }
      if (reducedMotion() || softwareRasterizer) {
        stopTransition();
        camera.position.copy(homePosition);
        controls.target.copy(homeTarget);
        const prevDamp = controls.enableDamping;
        controls.enableDamping = false;
        controls.update();
        controls.enableDamping = prevDamp;
        invalidate();
        return;
      }
      goalPosition.copy(homePosition);
      goalTarget.copy(homeTarget);
      transitionActive = true;
      lastFrame = 0;
      invalidate();
      return;
    }
    const landmark = landmarksById.get(id);
    if (!landmark) return;
    controls.autoRotate = false;
    dampingActive = false;
    activeLandmark = landmark;
    const pose = computeLandmarkCameraPose(
      landmark,
      homeTarget,
      homePosition,
      controls.minPolarAngle,
      controls.maxPolarAngle,
    );
    if (reducedMotion() || softwareRasterizer) {
      stopTransition();
      camera.position.copy(pose.position);
      controls.target.copy(pose.target);
      const prevDamp = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = prevDamp;
      invalidate();
      return;
    }
    goalPosition.copy(pose.position);
    goalTarget.copy(pose.target);
    transitionActive = true;
    lastFrame = 0;
    invalidate();
  }

  function reset() {
    userMoved = false;
    controls.autoRotate = false;
    dampingActive = false;
    pointerDragging = false;
    activeLandmark = null;
    stopTransition();
    emitProjection(null);
    // Flush any pending OrbitControls sphericalDelta before snapping to exact homePosition
    const prevDamp = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    camera.position.copy(homePosition);
    controls.target.copy(homeTarget);
    controls.update();
    controls.enableDamping = prevDamp;
    callbacks.onInteract();
    invalidate();
  }

  let cachedCanvasRect: DOMRect | null = null;
  let hoverFrame: number | null = null;
  let pendingHoverX = 0;
  let pendingHoverY = 0;

  const resize = () => {
    if (disposed) return;
    const bounds = host.getBoundingClientRect();
    const nextWidth = Math.max(1, bounds.width);
    const nextHeight = Math.max(1, bounds.height);
    const nextDpr = recommendedDpr(gpuTier);
    cachedCanvasRect = bounds;
    if (initialized && nextWidth === lastWidth && nextHeight === lastHeight && nextDpr === lastDpr) {
      return;
    }
    width = nextWidth;
    height = nextHeight;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    // Guard setPixelRatio/setSize strictly on exact (w, h, dpr) deltas (preserves Retina DPR <= 2, avoids buffer reallocation).
    if (nextDpr !== lastDpr) {
      renderer.setPixelRatio(nextDpr);
    }
    renderer.setSize(width, height, false);
    lastWidth = nextWidth;
    lastHeight = nextHeight;
    lastDpr = nextDpr;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    const aspectScale =
      camera.aspect < 0.9
        ? Math.max(1, 0.9 / camera.aspect)
        : !softwareRasterizer && camera.aspect > 1.55
          ? Math.max(0.85, 1 - (camera.aspect - 1.55) * 0.45)
          : 1;
    homePosition.copy(homeTarget).add(new THREE.Vector3(...city.camera.offset).multiplyScalar(aspectScale));
    if (!initialized || (!userMoved && !controls.autoRotate && !activeLandmark && !transitionActive)) {
      camera.position.copy(homePosition);
      controls.target.copy(homeTarget);
      const prevDamp = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = prevDamp;
      initialized = true;
    }
    invalidate();
  };

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  updatePulses(0);
  resize();
  applyTheme();

  // Direct 3D landmark ray-AABB picking (click < 5px travel) + pointer hover cue
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let downX = 0;
  let downY = 0;
  let downTime = 0;

  const hitLandmarkAt = (clientX: number, clientY: number): LandmarkVolume | null => {
    if (!cachedCanvasRect) {
      cachedCanvasRect = renderer.domElement.getBoundingClientRect();
    }
    const rect = cachedCanvasRect;
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointerNdc, camera);
    return pickLandmark(raycaster.ray, landmarks);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    downX = e.clientX;
    downY = e.clientY;
    downTime = performance.now();
    pointerDragging = true;
  };
  const onPointerMove = (e: PointerEvent) => {
    if (pointerDragging) return;
    pendingHoverX = e.clientX;
    pendingHoverY = e.clientY;
    if (hoverFrame !== null) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = null;
      if (disposed || pointerDragging) return;
      const hit = hitLandmarkAt(pendingHoverX, pendingHoverY);
      renderer.domElement.style.cursor = hit ? "pointer" : "grab";
    });
  };
  const onPointerUp = (e: PointerEvent) => {
    const wasDragging = pointerDragging;
    pointerDragging = false;
    if (!wasDragging) return;
    const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
    if (dist <= 5 && performance.now() - downTime < 450) {
      const hit = hitLandmarkAt(e.clientX, e.clientY);
      if (hit) {
        callbacks.onLandmarkSelect?.(hit.id);
      } else if (activeLandmark) {
        callbacks.onLandmarkSelect?.(null);
      }
    }
  };
  const onPointerCancel = () => {
    pointerDragging = false;
  };

  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerup", onPointerUp);
  renderer.domElement.addEventListener("pointercancel", onPointerCancel);

  // Shared GLTF + Draco loader (BASE_URL-safe singleton pool with idle worker reclamation)
  void preloadDracoDecoder().catch(() => {});
  const manager = new THREE.LoadingManager();
  const gltfHandle = createConfiguredGLTFLoader({ manager });

  function disposeModel(object: THREE.Object3D) {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    object.traverse((item) => {
      if (!(item instanceof THREE.Mesh)) return;
      geometries.add(item.geometry);
      for (const material of Array.isArray(item.material) ? item.material : [item.material]) {
        materials.add(material);
      }
    });
    for (const geo of geometries) geo.dispose();
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
      material.dispose();
    }
    for (const texture of textures) {
      texture.dispose();
      if (typeof ImageBitmap !== "undefined" && texture.image instanceof ImageBitmap) {
        texture.image.close();
      }
    }
  }

  gltfHandle.load(
    `${import.meta.env.BASE_URL}models/${city.model}`,
    (gltf) => {
      if (disposed) {
        disposeModel(gltf.scene);
        return;
      }
      const model = gltf.scene;
      model.traverse((item) => {
        if (!(item instanceof THREE.Mesh)) return;
        const meshName = item.name.toLowerCase();
        // Distant horizon hills/skyline and flat ground strips skip unnecessary shadow casting
        const isDistant = meshName.includes("mountain") || meshName.includes("distant");
        const isFlatGround =
          meshName.includes("paving") ||
          meshName.includes("asphalt") ||
          meshName.includes("water") ||
          meshName.includes("signal") ||
          meshName.includes("light");
        item.castShadow = !softwareRasterizer && !isDistant && !isFlatGround;
        item.receiveShadow = !softwareRasterizer && !isDistant;
        const mats = Array.isArray(item.material) ? item.material : [item.material];
        for (const mat of mats) {
          if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
          const matName = mat.name.toLowerCase();
          if (!tracked.originals.has(mat)) {
            tracked.originals.set(mat, {
              color: mat.color.clone(),
              emissive: mat.emissive.clone(),
              emissiveIntensity: mat.emissiveIntensity,
            });
          }
          if (meshName.includes("light") || matName === "light") {
            tracked.light.add(mat);
          } else if (meshName.includes("rack") || matName === "rack") {
            tracked.rack.add(mat);
          } else if (meshName.includes("signal") || matName === "signal") {
            tracked.signal.add(mat);
          } else if (matName === "dark") {
            tracked.dark.add(mat);
          } else if (matName === "metal" || matName === "fan") {
            tracked.metal.add(mat);
          } else if (matName === "water") {
            tracked.water.add(mat);
          } else if (matName === "concrete" || matName === "paving" || matName === "edge") {
            tracked.stone.add(mat);
          }
        }
      });
      scene.add(model);
      applyTheme();
      if (!softwareRasterizer) {
        renderer.shadowMap.needsUpdate = true;
      }
      host.dataset.sceneReady = "true";
      callbacks.onLoad();
      invalidate();
    },
    (event) => {
      if (!disposed && event.total) callbacks.onProgress(Math.round((event.loaded / event.total) * 100));
    },
    () => {
      if (!disposed) callbacks.onError();
    },
  );

  const interact = () => {
    userMoved = true;
    controls.autoRotate = false;
    dampingActive = true;
    dampingEndTime = performance.now() + 340;
    stopTransition();
    callbacks.onInteract();
    invalidate();
  };
  const onControlsEnd = () => {
    if (!disposed && userMoved) {
      dampingActive = true;
      dampingEndTime = performance.now() + 340;
      invalidate();
    }
  };
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (document.querySelector('[role="dialog"], dialog[open], [aria-modal="true"]')) return;
    const hadLandmark = activeLandmark !== null;
    reset();
    if (hadLandmark) callbacks.onLandmarkSelect?.(null);
  };
  const setOffscreenState = (nextOffscreen: boolean) => {
    if (disposed || nextOffscreen === offscreen) return;
    offscreen = nextOffscreen;
    if (offscreen) cancelFrame();
    else if (!suspended && !document.hidden) {
      lastFrame = 0;
      invalidate();
    }
  };
  const onWindowScroll = () => {
    cachedCanvasRect = null;
    if (!intersectionObserver) {
      setOffscreenState(!isHostVisible());
    }
  };
  const visibility = () => {
    if (document.hidden) {
      cancelFrame();
    } else {
      lastFrame = 0;
      invalidate();
    }
  };
  const motionChange = () => {
    if (reducedMotion()) {
      controls.autoRotate = false;
      dampingActive = false;
      if (transitionActive) {
        stopTransition();
        camera.position.copy(goalPosition);
        controls.target.copy(goalTarget);
        const prevDamp = controls.enableDamping;
        controls.enableDamping = false;
        controls.update();
        controls.enableDamping = prevDamp;
      }
      callbacks.onInteract();
      invalidate();
    }
  };
  const lost = (event: Event) => {
    event.preventDefault();
    controls.autoRotate = false;
    dampingActive = false;
    stopTransition();
    callbacks.onError();
  };

  const unsubTheme = subscribeTheme(() => {
    if (!disposed) applyTheme();
  });
  const intersectionObserver =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries) => {
            cachedCanvasRect = null;
            const entry = entries[entries.length - 1];
            if (entry) setOffscreenState(!entry.isIntersecting);
          },
          { rootMargin: "-44px 0px 0px 0px", threshold: [0, 0.12] },
        )
      : null;
  intersectionObserver?.observe(host);
  window.addEventListener("scroll", onWindowScroll, { passive: true });
  controls.addEventListener("start", interact);
  controls.addEventListener("end", onControlsEnd);
  controls.addEventListener("change", invalidate);
  renderer.domElement.addEventListener("webglcontextlost", lost);
  window.addEventListener("keydown", key);
  document.addEventListener("visibilitychange", visibility);
  motion.addEventListener("change", motionChange);

  return {
    reset,
    focusLandmark,
    suspend: (paused) => {
      suspended = paused;
      if (paused) {
        cancelFrame();
      } else {
        lastFrame = 0;
        invalidate();
      }
    },
    tour: (enabled) => {
      if (enabled) {
        reset();
        lastTourFrame = performance.now();
      }
      controls.autoRotate = enabled && !reducedMotion();
      invalidate();
      return controls.autoRotate;
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      cancelFrame();
      if (hoverFrame !== null) {
        cancelAnimationFrame(hoverFrame);
        hoverFrame = null;
      }
      unsubTheme();
      intersectionObserver?.disconnect();
      resizeObserver.disconnect();
      window.removeEventListener("scroll", onWindowScroll);
      controls.removeEventListener("start", interact);
      controls.removeEventListener("end", onControlsEnd);
      controls.removeEventListener("change", invalidate);
      controls.dispose();
      const orbitPriv = controls as OrbitControls & {
        _interceptControlDown?: EventListener;
        _interceptControlUp?: EventListener;
      };
      if (orbitPriv._interceptControlDown) {
        controlsConnectedRoot.removeEventListener("keydown", orbitPriv._interceptControlDown, {
          capture: true,
        });
        renderer.domElement.ownerDocument?.removeEventListener("keydown", orbitPriv._interceptControlDown, {
          capture: true,
        });
      }
      if (orbitPriv._interceptControlUp) {
        controlsConnectedRoot.removeEventListener("keyup", orbitPriv._interceptControlUp, { capture: true });
        renderer.domElement.ownerDocument?.removeEventListener("keyup", orbitPriv._interceptControlUp, {
          capture: true,
        });
      }
      manager.abort();
      gltfHandle.release();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerCancel);
      renderer.domElement.removeEventListener("webglcontextlost", lost);
      window.removeEventListener("keydown", key);
      document.removeEventListener("visibilitychange", visibility);
      motion.removeEventListener("change", motionChange);
      for (const mat of [...tracked.dark, ...tracked.metal, ...tracked.water]) {
        mat.envMap = null;
      }
      tracked.light.clear();
      tracked.rack.clear();
      tracked.signal.clear();
      tracked.dark.clear();
      tracked.metal.clear();
      tracked.water.clear();
      tracked.stone.clear();
      tracked.originals.clear();
      scene.environment = null;
      for (const rt of Object.values(pmremTargets)) {
        rt?.dispose();
      }
      for (const tex of Object.values(aoTextures)) {
        tex?.dispose();
      }
      pulseInstanced.dispose();
      disposeModel(scene);
      sun.shadow.dispose();
      renderer.dispose();
      try {
        renderer.forceContextLoss();
      } catch {}
      renderer.domElement.remove();
      delete host.dataset.sceneReady;
      delete host.dataset.cameraPosition;
      delete host.dataset.themeMode;
      delete host.dataset.softwareRasterizer;
    },
  };
}
