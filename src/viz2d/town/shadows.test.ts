import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { expect, it, vi } from "vitest";
import { community } from "../../sim/town/community";
import { cos, point, sin } from "../../sim/town/world";
import type { palette } from "./atlas";
import { Camera } from "./camera";
import { lanternGrid } from "./lanterns";
import { makePaint, paintProgramKey, uniforms } from "./lighting";
import { machines } from "./machines";
import { Kit, shadowFloor, sunOffset } from "./scene";
import { terrain } from "./terrain";
import { TEXELS_PER_METRE } from "./texels";
import { sunWindow } from "./webgl";

it("木块只提交唯一顶点，索引展开后仍逐位保留原有棱边、法线与贴图", () => {
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  const original = new RoundedBoxGeometry(1, 1, 1, 1, 0.047);
  try {
    expect(kit.blocks.getAttribute("position").count).toBeLessThan(100);
    const expanded = kit.blocks.toNonIndexed();
    for (const attr of ["position", "normal", "uv"])
      expect(expanded.getAttribute(attr).array).toEqual(original.getAttribute(attr).array);
    expanded.dispose();
  } finally {
    original.dispose();
    kit.dispose();
  }
});

it("跨院同材质静态与动态零件自动分离合批，视口往返后颜色、关节和阴影仍对应各自院落且静态零上传", () => {
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  const wood = new T.MeshLambertMaterial();
  // The 16.65 m focus window here must clear the middle district's ±14 m edges.
  const anchors = [-24, 0, 24];
  const tones = [0xd05c3a, 0x70a77e, 0x5b79b0];
  let lift = 0;
  for (const [i, id] of (["west", "middle", "east"] as const).entries())
    kit.zone(id, () => {
      const root = kit.pivot(anchors[i]!, 0, 0);
      kit.motion.push(() => {
        root.position.y = lift + i;
      });
      kit.box(wood, tones[i]!, 0, 0, 0, 1, 1, 1, 0, 0, 0, root);
      kit.box(wood, tones[i]!, anchors[i]!, 0, 2, 1, 1, 1);
    });
  kit.finish();
  const camera = new Camera();
  camera.resize(2560, 1384);
  const state = community();
  const draws = kit.solid.children.filter((o): o is T.InstancedMesh => o instanceof T.InstancedMesh);
  const released = vi.fn();
  for (const mesh of draws) mesh.addEventListener("dispose", released);
  try {
    // 1 static sharedDraw + 1 dynamic sharedDraw (never poison static pieces with DynamicDrawUsage)
    expect(draws).toHaveLength(2);
    const staticMesh = draws.find((m) => m.instanceMatrix.usage === T.StaticDrawUsage)!;
    const dynamicMesh = draws.find((m) => m.instanceMatrix.usage === T.DynamicDrawUsage)!;
    expect(staticMesh).toBeDefined();
    expect(dynamicMesh).toBeDefined();
    expect(staticMesh.castShadow && staticMesh.receiveShadow).toBe(true);
    expect(dynamicMesh.castShadow && dynamicMesh.receiveShadow).toBe(true);
    const matrix = new T.Matrix4(),
      color = new T.Color();
    function show(i?: number) {
      camera.select(
        i === undefined ? "overview" : "focus",
        i === undefined ? point(0, 0) : point(anchors[i]!, 0),
      );
      camera.finish();
      kit.update({
        state,
        view: camera.view,
        night: false,
        lightweight: false,
        focus: i !== undefined,
        reduced: false,
        hovered: null,
      });
      const shown = i === undefined ? [0, 1, 2] : [i];
      for (const mesh of [staticMesh, dynamicMesh]) {
        expect(mesh.visible).toBe(true);
        expect(mesh.count).toBe(shown.length);
        expect(mesh.userData.ranges).toEqual(
          ["west", "middle", "east"].map((zone, k) => ({
            zone,
            first: shown.includes(k) ? shown.indexOf(k) : -1,
            count: 1,
          })),
        );
      }
      for (const [j, k] of shown.entries()) {
        dynamicMesh.getMatrixAt(j, matrix);
        dynamicMesh.getColorAt(j, color);
        expect(color.getHex()).toBe(tones[k]);
        expect(matrix.elements.slice(12, 15)).toEqual([anchors[k], k + lift, 0]);

        staticMesh.getMatrixAt(j, matrix);
        staticMesh.getColorAt(j, color);
        expect(color.getHex()).toBe(tones[k]);
        expect(matrix.elements.slice(12, 15)).toEqual([anchors[k], 0, 2]);
      }
    }
    show();
    // Neighborhood view (±17.75m) culls the offscreen ±24m static shadow chunks down to 1 visible middle chunk.
    camera.select("neighborhood", point(0, 0));
    camera.finish();
    kit.update({
      state,
      view: camera.view,
      night: false,
      lightweight: false,
      focus: false,
      reduced: false,
      hovered: null,
    });
    expect(staticMesh.count).toBe(1);
    show(2);
    show(0);
    show(1);
    const dynColorVersion = dynamicMesh.instanceColor!.version;
    const staticMatVersion = staticMesh.instanceMatrix.version;
    const staticColVersion = staticMesh.instanceColor!.version;
    lift = 0.25;
    show(1);
    expect(dynamicMesh.instanceColor!.version).toBe(dynColorVersion);
    // Moving a dynamic joint must upload 0 bytes to the static sharedDraw!
    expect(staticMesh.instanceMatrix.version).toBe(staticMatVersion);
    expect(staticMesh.instanceColor!.version).toBe(staticColVersion);
    camera.select("focus", point(52, 0));
    camera.finish();
    kit.update({
      state,
      view: camera.view,
      night: false,
      lightweight: false,
      focus: true,
      reduced: false,
      hovered: null,
    });
    expect(staticMesh.visible).toBe(false);
    expect(staticMesh.count).toEqual(0);
    expect(dynamicMesh.visible).toBe(false);
    expect(dynamicMesh.count).toEqual(0);
    show();
  } finally {
    kit.dispose();
  }
  expect(released).toHaveBeenCalledTimes(2);
});

it("Overview 分帧仅在 v.z * UNIT < 22 时启用，近景档位保持 60Hz 全帧更新且 stampT 与环境时钟分离", () => {
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  let calls = 0;
  kit.zone("middle", () => {
    const root = kit.pivot(0, 0, 0);
    kit.motion.push(() => {
      calls++;
    });
    kit.box(new T.MeshLambertMaterial(), 0xd05c3a, 0, 0, 0, 1, 1, 1, 0, 0, 0, root);
  });
  kit.finish();
  const camera = new Camera();
  camera.resize(1440, 900);
  const state = community();
  try {
    for (const mode of ["neighborhood", "stroll", "focus"] as const) {
      camera.select(mode, point(0, 0));
      camera.finish();
      calls = 0;
      for (let i = 1; i <= 24; i++) {
        state.time = i * (1 / 60);
        kit.update({
          state,
          ambientTime: 10 + i * (1 / 60),
          view: camera.view,
          night: false,
          lightweight: false,
          focus: mode === "focus",
          reduced: false,
          hovered: null,
        });
      }
      expect(calls, `${mode} updates every frame`).toBe(24);
      expect(kit.env.stampT.value).toBeCloseTo(state.time, 6);
      expect(kit.env.t.value).toBeCloseTo(10 + state.time, 6);
    }
    // WZ1 P2-01: Overview keeps full 60Hz updates for visible districts (no 10-bucket 6Hz stutter)
    // and immediately propagates dt === 0 theme switches (Porcelain <-> Basalt).
    camera.select("overview", point(0, 0));
    camera.finish();
    calls = 0;
    for (let i = 1; i <= 24; i++) {
      state.time = 2 + i * (1 / 60);
      kit.update({
        state,
        ambientTime: 20 + i * (1 / 60),
        view: camera.view,
        night: false,
        lightweight: false,
        focus: false,
        reduced: false,
        hovered: null,
      });
    }
    expect(calls).toBe(24);
    calls = 0;
    kit.update({
      state,
      ambientTime: 20 + 24 * (1 / 60),
      view: camera.view,
      night: true,
      lightweight: false,
      focus: false,
      reduced: false,
      hovered: null,
    });
    expect(calls).toBe(1);

    // Codex #11: lanternGrid disposes old immutable WebGL2 texture storage before resizing image width
    const lamp1 = new T.PointLight(0xffb659, 1, 2, 1.33);
    lamp1.position.set(0, 1, 0);
    const lamp2 = new T.PointLight(0x47ecec, 1, 2, 1.33);
    lamp2.position.set(0.5, 1, 0);
    const grid = lanternGrid([lamp1]);
    const disposed = vi.fn();
    grid.map.addEventListener("dispose", disposed);
    grid.rebuild([lamp1, lamp2]);
    expect(disposed).toHaveBeenCalledTimes(1);
    grid.map.dispose();
  } finally {
    kit.dispose();
  }
});

it("paintProgramKey 仅对字节级完全一致的着色器合并缓存键，将 30 种材质归并至 18 个程序", () => {
  const kinds = [
    "sluice",
    "upland",
    "turf",
    "stone",
    "pebble",
    "meadow",
    "cedar",
    "cliffRock",
    "warmSandTrail",
    "flagstone",
    "forestMoss",
    "brassPlate",
    "harborSlate",
    "copperTile",
    "glassLattice",
    "bark",
    "fern",
    "grass",
    "lily",
    "petal",
    "oak",
    "lime",
    "bush",
    "cherry",
    "flower",
    "plain",
    "brass",
    "trim",
    "slate",
    "wetWood",
    "rock",
  ] as const;
  const fakeArt = { get: () => new T.Texture(), dispose: vi.fn() } as unknown as ReturnType<typeof palette>;
  const env = uniforms();
  const byKey = new Map<string, { vs: string; fs: string }>();
  for (const kind of kinds) {
    const mat = makePaint(kind, fakeArt, env);
    const shader = {
      vertexShader: "#include <begin_vertex>",
      fragmentShader: "#include <map_fragment>\n#include <normal_fragment_maps>\n#include <opaque_fragment>",
      uniforms: {},
    };
    mat.onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, {} as T.WebGLRenderer);
    const key = paintProgramKey(kind);
    expect(mat.customProgramCacheKey()).toBe(key);
    const prev = byKey.get(key);
    if (prev) {
      expect(shader.vertexShader, `${kind} vs matches ${key}`).toBe(prev.vs);
      expect(shader.fragmentShader, `${kind} fs matches ${key}`).toBe(prev.fs);
    } else {
      byKey.set(key, { vs: shader.vertexShader, fs: shader.fragmentShader });
    }
    mat.dispose();
  }
  expect(byKey.size).toBeLessThanOrEqual(10);
});

it("三档镜头平移时，溪床与树梢八个边角留在滤波范围内，光照坐标只移动整数纹素", () => {
  const sun = new T.DirectionalLight();
  sun.position.copy(sunOffset);
  sun.updateMatrixWorld();
  sun.shadow.mapSize.setScalar(2048);
  sun.shadow.camera.far = 78;
  const top = 9.5;
  const fitShadow = sunWindow(sun, top);
  const p = new T.Vector3();
  for (const w of [16.65, 25.8, 50]) {
    const h = (w * 1384) / (2560 * sin);
    let previous: T.Vector3 | undefined;
    for (let i = 0; i < 64; i++) {
      const x = -2 + i * 0.054,
        z = -1.6 + i * 0.037;
      fitShadow(x, z, w, h);
      sun.shadow.updateMatrices(sun);
      const c = sun.shadow.camera;
      const texel = Math.max(c.right - c.left, c.top - c.bottom) / 2048;
      // Include the PCF kernel's extra bilinear sample at the edge. The
      // footprint should stay near two painted cells even as the map widens.
      const footprint = (sun.shadow.radius + 1) * texel * TEXELS_PER_METRE;
      expect(footprint).toBeGreaterThan(1.5);
      expect(footprint).toBeLessThan(2.25);
      for (const a of [-w / 2, w / 2])
        for (const b of [-h / 2, h / 2])
          for (const y of [shadowFloor, top]) {
            p.set(x + a, y, z + b + (y * cos) / sin).applyMatrix4(sun.shadow.matrix);
            if (Math.min(p.x, p.y, p.z, 1 - p.x, 1 - p.y, 1 - p.z) * 2048 < 4)
              throw Error(`Shadow clipped at ${w}m, ${x}, ${y}, ${z}`);
          }
      p.set(0.1, 1.7, -0.23).applyMatrix4(sun.shadow.matrix).multiplyScalar(2048);
      if (previous)
        for (const d of [p.x - previous.x, p.y - previous.y]) expect(d).toBeCloseTo(Math.round(d), 9);
      previous = p.clone();
    }
  }
});

it("全园宽屏的南湾溪床和北林树梢在同一张阴影图内，四角不截断", () => {
  const sun = new T.DirectionalLight();
  sun.position.copy(sunOffset).multiplyScalar(2.7);
  sun.updateMatrixWorld();
  sun.shadow.mapSize.setScalar(2048);
  sun.shadow.camera.far = 217;
  const fitWindow = sunWindow(sun, 10);
  const p = new T.Vector3();
  for (const w of [190, 134, 122, 62, 25.8, 16.65]) {
    const h = Math.min((w * 1384) / 2560, 76) / sin;
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        const x = i * Math.max(0, 62 - w / 2);
        const z = j * Math.max(0, 48 - h / 2);
        fitWindow(x, z, w, h);
        sun.shadow.updateMatrices(sun);
        for (const a of [-0.5, 0.5])
          for (const b of [-0.5, 0.5])
            for (const y of [shadowFloor, 10]) {
              p.set(x + a * w, y, z + b * h + (y * cos) / sin).applyMatrix4(sun.shadow.matrix);
              expect(Math.min(p.x, p.y, p.z, 1 - p.x, 1 - p.y, 1 - p.z) * 2048).toBeGreaterThan(4);
            }
      }
  }
});

it("离屏树冠仍能投影进相邻院落，分区动画保持冻结，滤波采样不依赖屏幕位置", () => {
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  const mat = new T.MeshLambertMaterial();
  const motion = vi.fn();
  kit.zone("west", () => {
    kit.add(kit.plane, mat, 0xffffff, -13.1, 8, 0, 1, 2, 1);
    kit.motion.push(motion);
  });
  kit.finish();
  try {
    const camera = new Camera();
    camera.resize(2560, 1384);
    camera.select("focus");
    camera.finish();
    const frame = {
      view: camera.view,
      state: community(),
      night: false,
      lightweight: false,
      focus: true,
      reduced: false,
      hovered: null,
    };
    kit.update(frame);
    expect(kit.shadowTop).toBe(9);
    const crown = kit.solid.children.find((o) => o instanceof T.InstancedMesh && o.geometry === kit.plane);
    expect(crown?.visible).toBe(true);
    camera.pan(-1400, 0);
    kit.update({ ...frame, view: camera.view });
    expect(crown?.visible).toBe(false);
    expect(motion).not.toHaveBeenCalled();
    const shader = {
      vertexShader: "#include <project_vertex>",
      fragmentShader: "#include <shadowmap_pars_fragment>",
      uniforms: {},
    };
    mat.onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, {} as T.WebGLRenderer);
    expect(shader.fragmentShader).toContain("getShadow");
    expect(shader.fragmentShader).not.toContain("gl_FragCoord");
    expect(shader.fragmentShader).toContain("texelFetch");
    expect(shader.vertexShader).toContain("townOrigin");
  } finally {
    kit.dispose();
  }
});

it("先绘制遮挡物再绘制草坪和河床，同深度的地表仍让位于前景", () => {
  const art = { get: vi.fn(), dispose: vi.fn() } as unknown as ReturnType<typeof palette>;
  const kit = new Kit(art, uniforms());
  const ground = kit.material("meadow");
  const river = kit.material("pebble");
  const deck = kit.material("cedar");
  for (const mat of [ground, river, deck]) kit.box(mat, 0xffffff, 0, 0, 0, 1, 1, 1);
  kit.finish();
  try {
    const order = (mat: T.Material) =>
      kit.solid.children.find((obj) => obj instanceof T.Mesh && obj.material === mat)!.renderOrder;
    expect(order(deck)).toBeLessThan(order(ground));
    expect(order(ground)).toBeLessThan(order(river));
    expect(ground.depthFunc).toBe(T.LessDepth);
    expect(deck.depthFunc).toBe(T.LessEqualDepth);
  } finally {
    kit.dispose();
  }
});

it("前景、内外地形、溪床、裁切和透明物按深度开销分层，动态投影不入静态缓存", () => {
  const map = new T.Texture();
  const art = { get: () => map, dispose: vi.fn() } as unknown as ReturnType<typeof palette>;
  const kit = new Kit(art, uniforms());
  const deck = kit.material("cedar");
  const hill = kit.material("upland");
  const outer = kit.material("upland-outer");
  const river = kit.material("pebble");
  const crown = kit.material("oak");
  const pane = new T.MeshLambertMaterial({ transparent: true, opacity: 0.3, depthWrite: false });
  const sheet = new T.Mesh(kit.plane, crown);
  const halo = new T.Mesh(kit.plane, pane);
  kit.solid.add(sheet);
  kit.air.add(halo);
  for (const mat of [deck, hill, outer, river, crown, pane, kit.glass])
    kit.box(mat, 0xffffff, 0, 2, 0, 1, 1, 1);
  kit.box(deck, 0xffffff, 0, 0, 0, 1, 1, 1, 0, 0, 0, kit.pivot(0, 2, 0));
  kit.finish();
  try {
    expect(sheet.renderOrder).toBe(3);
    expect(halo.renderOrder).toBe(4);
    const meshes = [...kit.solid.children, ...kit.air.children].filter(
      (o): o is T.InstancedMesh => o instanceof T.InstancedMesh,
    );
    expect(meshes).toHaveLength(8);
    for (const mesh of meshes) {
      const m = mesh.material as T.Material;
      const order = m === deck ? 0 : m === hill || m === outer ? 1 : m === river ? 2 : m === crown ? 3 : 4;
      expect(mesh.renderOrder).toBe(order);
      if (order === 1) expect(m.depthFunc).toBe(T.LessEqualDepth);
      if (order === 4) expect(m.depthWrite).toBe(false);
      expect(kit.staticCasters.has(mesh)).toBe(order <= 1 && mesh.instanceMatrix.usage === T.StaticDrawUsage);
    }
  } finally {
    kit.dispose();
  }
});

it("草坪、外岸与晶格岸边的蕨叶各自保留原有的深度平局顺序", () => {
  const map = new T.Texture();
  const art = { get: () => map, dispose: vi.fn() } as unknown as ReturnType<typeof palette>;
  const kit = new Kit(art, uniforms());
  kit.add(kit.plane, "fern", 0xffffff, -2, 1, 0, 1, 1, 1);
  kit.zone("west", () => kit.add(kit.plane, "fern", 0xffffff, -28, 1, 0, 1, 1, 1));
  kit.zone("middle", () => kit.add(kit.plane, "fern", 0xffffff, 4, 0.25, 1, 0.2, 0.2, 1));
  kit.material("upland");
  kit.finish();
  try {
    const draws = kit.solid.children as T.InstancedMesh[];
    expect(draws).toHaveLength(3);
    for (const mesh of draws) {
      const paint = mesh.material as T.Material;
      expect(paint.depthFunc).toBe(mesh.userData.zone ? T.LessDepth : T.LessEqualDepth);
      expect(paint.customProgramCacheKey()).toBe(
        mesh.userData.zone === "middle" ? "town-pcf-leaf-all-crystal" : "town-pcf-leaf-all",
      );
    }
  } finally {
    kit.dispose();
  }
});

it("同材质远近两批切换灯光，移动物保留采样，重建灯阵后重新判断灯球与包围盒相交", () => {
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  const paint = new T.MeshLambertMaterial();
  const light = new T.PointLight(0xffb659, 1, 2);
  light.position.set(2.4, 0, 0);
  light.visible = false;
  kit.lamps.push(light);
  kit.add(kit.square, paint, 0xffffff, 0, 0, 0, 1, 1, 1);
  kit.add(kit.ball, paint, 0xffffff, 12, 0, 0, 1, 1, 1);
  kit.add(kit.peg, paint, 0xffffff, 0, 0, 0, 1, 1, 1, 0, 0, 0, kit.pivot(30, 0, 0));
  kit.finish();
  const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms;
  const renderer = { state: { useProgram: vi.fn() } } as unknown as T.WebGLRenderer;
  paint.onBeforeCompile(shader, renderer);
  function probe() {
    return kit.solid.children.map((obj) => {
      const mesh = obj as T.InstancedMesh;
      mesh.onBeforeRender(renderer, kit.solid, new T.Camera(), mesh.geometry, paint, new T.Group());
      return shader.uniforms.lampEnabled!.value;
    });
  }
  try {
    expect(shader.fragmentShader.indexOf("if(lampEnabled>.5)")).toBeGreaterThan(0);
    expect(shader.fragmentShader.indexOf("if(lampEnabled>.5)")).toBeLessThan(
      shader.fragmentShader.indexOf("texelFetch(townLamps"),
    );
    expect(probe()).toEqual([1, 0, 1]);
    light.position.set(12, 0, 0);
    kit.refreshLanterns();
    expect(probe()).toEqual([0, 1, 1]);
  } finally {
    kit.dispose();
  }
});

it("岸墙转角与晶格插座的水平青石顶面不争抢相同深度", () => {
  const art = { get: vi.fn(), dispose: vi.fn() } as unknown as ReturnType<typeof palette>;
  const kit = new Kit(art, uniforms());
  const box = vi.spyOn(kit, "box");
  terrain(kit);
  machines(kit);
  kit.finish();
  try {
    const courses = box.mock.calls.flatMap(([paint, , x, y, z, w, h, d, rx, ry, rz, parent]) =>
      paint === "slate" && !rx && !ry && !rz && !parent ? [{ x, z, w, d, top: y + h / 2 }] : [],
    );
    expect(courses.length).toBeGreaterThan(100);
    for (const [i, a] of courses.entries()) {
      for (let j = 0; j < i; j++) {
        const b = courses[j]!;
        if (Math.abs(a.top - b.top) > 1e-5) continue;
        const dx = (a.w + b.w) / 2 - Math.abs(a.x - b.x);
        const dz = (a.d + b.d) / 2 - Math.abs(a.z - b.z);
        if (Math.min(dx, dz) > 1e-5) throw Error(`重叠青石 (${a.x},${a.z}) / (${b.x},${b.z})`);
      }
    }
  } finally {
    box.mockRestore();
    kit.dispose();
  }
});

it("广域静态花丛共用深度材质，鸟瞰不切碎批次，驻足仍裁剪远处实例", () => {
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  const map = new T.Texture();
  const mat = new T.MeshLambertMaterial({ map, alphaTest: 0.27 });
  const camera = new Camera();
  camera.resize(2560, 1384);
  const state = community();
  for (let x = -56; x <= 56; x += 2)
    for (let z = -42; z <= 42; z += 2) kit.add(kit.plane, mat, 0xffffff, x, 0.29, z, 0.5, 0.54, 1);
  kit.finish();
  const batches = kit.solid.children.filter((o): o is T.InstancedMesh => o instanceof T.InstancedMesh);
  const visible = () => batches.reduce((sum, m) => sum + (m.visible ? m.count : 0), 0);
  const depth = batches[0]!.customDepthMaterial!;
  const dispose = vi.spyOn(depth, "dispose");
  try {
    expect(new Set(batches.map((m) => m.customDepthMaterial)).size).toBe(1);
    expect(batches.length).toBeLessThan(90);
    let neighborhoodVisible = 0;
    for (const mode of ["neighborhood", "focus"] as const) {
      camera.select(mode);
      camera.finish();
      kit.update({
        state,
        view: camera.view,
        night: false,
        lightweight: false,
        focus: mode === "focus",
        reduced: false,
        hovered: null,
      });
      if (mode === "neighborhood") {
        neighborhoodVisible = visible();
        expect(neighborhoodVisible).toBeGreaterThan(0);
        expect(neighborhoodVisible).toBeLessThan(57 * 43);
      } else {
        expect(visible()).toBeGreaterThan(0);
        expect(visible()).toBeLessThan(neighborhoodVisible);
      }
    }
  } finally {
    kit.dispose();
    map.dispose();
  }
  expect(dispose).toHaveBeenCalledTimes(1);
});

it("九处以上远距灯火同时着色，熄灭一塔只撤掉它在各地块的受光", () => {
  const lamps = Array.from({ length: 12 }, (_, i) => {
    const l = new T.PointLight(0xff9441, 0, 2.9, 1.33);
    l.position.set(i * 10 - 55, 2, i % 2 ? -32 : 32);
    return l;
  });
  const last = lamps[11]!;
  last.userData.switched = true;
  const grid = lanternGrid(lamps);
  const pixels = grid.map.image.data as Float32Array;
  const coverage = () => {
    const lit = new Map<number, number>();
    for (let i = 0; i < pixels.length; i += 8) {
      if (!pixels[i + 7]) continue;
      const x = pixels[i]!;
      lit.set(x, (lit.get(x) ?? 0) + 1);
    }
    return lit;
  };
  try {
    const all = coverage();
    expect(all.size).toBe(lamps.length);
    expect(Math.min(...all.values())).toBeGreaterThan(4);
    const version = grid.map.version;
    last.visible = false;
    grid.update();
    expect(coverage()).toEqual(new Map([...all].filter(([x]) => x !== last.position.x)));
    grid.update();
    expect(grid.map.version).toBe(version + 1);
    last.visible = true;
    grid.update();
    expect(coverage()).toEqual(all);
    expect(grid.map.version).toBe(version + 2);
  } finally {
    grid.map.dispose();
  }
});

it("同一分区内混合内外岸的 fern 静态批次自动按外岸边界拆分，保持各自深度平局规则", () => {
  const art = { get: vi.fn(() => new T.Texture()), dispose: vi.fn() } as unknown as ReturnType<
    typeof palette
  >;
  const kit = new Kit(art, uniforms());
  kit.add(kit.plane, "fern", 0xffffff, 10, 0.1, 10, 0.3, 0.3, 1);
  kit.add(kit.plane, "fern", 0xffffff, 30, 0.1, 10, 0.3, 0.3, 1);
  kit.material("upland");
  kit.finish();
  try {
    const fernMeshes = (kit.solid.children as T.InstancedMesh[]).filter(
      (m) => (m.material as T.Material).alphaTest > 0,
    );
    expect(fernMeshes).toHaveLength(2);
    const funcs = fernMeshes.map((m) => (m.material as T.Material).depthFunc).sort((a, b) => a - b);
    expect(funcs).toEqual([T.LessDepth, T.LessEqualDepth].sort((a, b) => a - b));
  } finally {
    kit.dispose();
  }
});
