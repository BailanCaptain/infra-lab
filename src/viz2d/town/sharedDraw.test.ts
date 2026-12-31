import * as T from "three";
import { expect, it, vi } from "vitest";
import { community } from "../../sim/town/community";
import { point } from "../../sim/town/world";
import { mountStageActors } from "./actors/stageActors";
import type { palette } from "./atlas";
import { Camera } from "./camera";
import type { Frame } from "./canvas2d";
import { uniforms } from "./lighting";
import { people } from "./people";
import { Kit } from "./scene";
import type { InstanceRange } from "./sharedDraw";

function fixture(build: (kit: Kit, mat: T.MeshLambertMaterial) => void) {
  const kit = new Kit(
    { get: vi.fn(), dispose: vi.fn() } as unknown as ReturnType<typeof palette>,
    uniforms(),
  );
  const mat = new T.MeshLambertMaterial();
  build(kit, mat);
  kit.finish();
  const state = community();
  const camera = new Camera();
  camera.resize(2560, 1384);
  const mesh = kit.solid.children[0] as T.InstancedMesh;
  const renderer = { state: { useProgram: vi.fn() } } as unknown as T.WebGLRenderer;
  const cam = new T.OrthographicCamera();
  const group = new T.Group();
  const args = [renderer, kit.solid, cam, mesh.geometry, mat, group] as const;
  function show(x: number, study?: Frame["study"]) {
    camera.select("focus", point(x, 0));
    camera.finish();
    kit.update({
      state,
      ...(study ? { study } : {}),
      view: camera.view,
      night: false,
      lightweight: false,
      focus: true,
      reduced: false,
      hovered: null,
    });
  }
  function checkPasses(color: number[], shadowOnly: number[]) {
    const all = [...color, ...shadowOnly];
    expect(mesh.visible).toBe(all.length > 0);
    expect(mesh.count).toBe(all.length);
    mesh.onBeforeShadow(renderer, kit.solid, cam, cam, mesh.geometry, mat, group);
    expect(mesh.count).toBe(all.length);
    const matrix = new T.Matrix4();
    const tone = new T.Color();
    for (const [i, x] of all.entries()) {
      mesh.getMatrixAt(i, matrix);
      mesh.getColorAt(i, tone);
      expect(matrix.elements[12]).toBe(x);
      expect(tone.getHex()).toBe(0xabcdef + x);
    }
    mesh.onBeforeRender(...args);
    expect(mesh.count).toBe(color.length);
    mesh.onAfterRender(...args);
    expect(mesh.count).toBe(all.length);
  }
  return { kit, mesh, show, checkPasses };
}

it("教学场景尚无脚本时，所有预分配船只、印章、标牌和粒子都不提交实例", () => {
  const { kit, show } = fixture((kit) => {
    kit.zone("study", () => {
      mountStageActors(
        kit,
        (x, y, z, _color, _scale, parent) => kit.pivot(x, y, z, parent),
        () => undefined,
      );
    });
  });
  try {
    show(0, { act: 1 } as Frame["study"]);
    const draws = kit.solid.children.filter((o): o is T.InstancedMesh => o instanceof T.InstancedMesh);
    expect(draws.some((m) => m.castShadow)).toBe(true);
    expect(draws.some((m) => !m.castShadow)).toBe(true);
    for (const mesh of draws) {
      expect(mesh.instanceMatrix.count).toBeGreaterThan(0);
      expect(mesh.visible).toBe(false);
      expect(mesh.count).toBe(0);
    }
  } finally {
    kit.dispose();
  }
});

it("居民材质的程序键保留着色器内嵌的研究员贴图矩形", () => {
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  try {
    people(kit, {} as HTMLImageElement);
    const [paint] = kit.cutouts;
    const key = paint!.customProgramCacheKey();
    expect(key).toMatch(/^town-resident-v1:\d+,\d+,\d+,\d+$/);
    kit.finish();
    expect(paint!.customProgramCacheKey()).toContain(key);
    const shader = { ...T.ShaderLib.lambert, uniforms: {} };
    paint!.onBeforeCompile(shader as T.WebGLProgramParametersWithUniforms, {} as T.WebGLRenderer);
    const [x, y, w, h] = key.split(":")[1]!.split(",");
    expect(shader.fragmentShader).toContain(`vec2(${x}.,${y}.))/vec2(${w}.,${h}.)`);
  } finally {
    kit.dispose();
  }
});

it("舞台池从两次绘制中移除隐藏父子关节，单批槽位切换仍保留原色、拾取和离屏投影", () => {
  const study = { act: 1 } as Frame["study"];
  let root: T.Object3D;
  const children: T.Object3D[] = [];
  const { kit, mesh, show, checkPasses } = fixture((kit, mat) => {
    kit.zone("study", () => {
      root = kit.pivot(0, 0, 0);
      root.visible = false;
      for (const x of [1, 2, -12]) {
        const joint = kit.pivot(x, 0, 0, root);
        children.push(joint);
        kit.box(mat, 0xabcdef + x, 0, 0, 0, 1, 1, 1, 0, 0, 0, joint);
      }
    });
  });
  try {
    expect(mesh.castShadow).toBe(true);
    show(0, study);
    checkPasses([], []);
    root!.visible = true;
    children[0]!.visible = false;
    show(0, study);
    checkPasses([2, -12], []);
    const [span] = mesh.userData.ranges as InstanceRange[];
    expect(span).toMatchObject({ zone: "study", first: 0, count: 2 });
    expect(Array.from(span!.sourceIndices!.subarray(0, 2))).toEqual([1, 2]);
    const matrices = mesh.instanceMatrix;
    const colors = mesh.instanceColor!;
    const versions = [matrices.version, colors.version];
    show(0, study);
    expect([matrices.version, colors.version]).toEqual(versions);
    children[0]!.visible = true;
    children[1]!.visible = false;
    show(0, study);
    checkPasses([1, -12], []);
    expect(Array.from(span!.sourceIndices!.subarray(0, 2))).toEqual([0, 2]);
    matrices.clearUpdateRanges();
    const colorVersion = colors.version;
    children[2]!.position.y = 3;
    show(0, study);
    expect(matrices.array[16 + 13]).toBe(3);
    expect(matrices.updateRanges).toEqual([{ start: 16, count: 16 }]);
    expect(colors.version).toBe(colorVersion);
    root!.visible = false;
    show(0, study);
    checkPasses([], []);
    expect(span).toMatchObject({ first: -1, count: 0 });
    root!.visible = true;
    show(0, study);
    checkPasses([1, -12], []);
    show(0);
    checkPasses([], []);
  } finally {
    kit.dispose();
  }
});

it("复用跨区缓冲尾部，重新出现的舞台演员仍可拾取且不覆盖相邻地块", () => {
  const study = { act: 1 } as Frame["study"];
  let actor: T.Object3D;
  const { kit, mesh, show, checkPasses } = fixture((kit, mat) => {
    function place(x: number) {
      const joint = kit.pivot(x, 0, 0);
      kit.box(mat, 0xabcdef + x, 0, 0, 0, 1, 1, 1, 0, 0, 0, joint);
      return joint;
    }
    kit.zone("study", () => {
      place(1);
      actor = place(7);
      actor.visible = false;
    });
    kit.zone("middle", () => place(2));
  });
  try {
    const ray = new T.Raycaster(new T.Vector3(7, 0, 5), new T.Vector3(0, 0, -1));
    show(0, study);
    checkPasses([1, 2], []);
    expect(ray.intersectObject(mesh)).toHaveLength(0);
    for (let i = 0; i < 2; i++) {
      actor!.visible = true;
      show(0, study);
      checkPasses([1, 7, 2], []);
      expect(ray.intersectObject(mesh)[0]?.instanceId).toBe(1);
      actor!.visible = false;
      show(0, study);
      checkPasses([1, 2], []);
      expect(ray.intersectObject(mesh)).toHaveLength(0);
    }
    show(0);
    checkPasses([2], []);
  } finally {
    kit.dispose();
  }
});

it("跨区静态实例按可见前缀、离屏投影后缀稳定压紧，范围连续且颜色与矩阵只上传移动的槽", () => {
  const sourceOrder = [0, -10, 2, -13, -12, 3];
  const z = (x: number) => (x === -10 ? 6 : 0);
  const { kit, mesh, show, checkPasses } = fixture((kit, mat) => {
    const place = (x: number) => kit.box(mat, 0xabcdef + x, x, 4, z(x), 1, 8, 1);
    kit.zone("west", () => {
      for (const x of sourceOrder.slice(0, 4)) place(x);
    });
    kit.zone("middle", () => {
      for (const x of sourceOrder.slice(4)) place(x);
    });
  });
  try {
    checkPasses(sourceOrder, []);
    show(0);
    checkPasses([0, 2, 3], [-10, -13, -12]);
    // The center of Three's incremental bounding sphere determines sort order.
    const original = new T.InstancedMesh(mesh.geometry, mesh.material, sourceOrder.length);
    for (const [i, x] of sourceOrder.entries()) {
      original.setMatrixAt(i, new T.Matrix4().makeScale(1, 8, 1).setPosition(x, 4, z(x)));
    }
    original.computeBoundingSphere();
    expect(mesh.boundingSphere).toEqual(original.boundingSphere);
    original.dispose();
    const active = () => (mesh.userData.ranges as InstanceRange[]).filter((span) => span.first !== -1);
    expect(active()).toEqual([
      { zone: "west", first: 0, count: 2 },
      { zone: "middle", first: 2, count: 1 },
      { zone: "west", first: 3, count: 2 },
      { zone: "middle", first: 5, count: 1 },
    ]);
    const matrices = mesh.instanceMatrix;
    const colors = mesh.instanceColor!;
    matrices.clearUpdateRanges();
    colors.clearUpdateRanges();
    const versions = [matrices.version, colors.version];
    show(0.1);
    checkPasses([0, 2, 3], [-10, -13, -12]);
    expect([matrices.version, colors.version]).toEqual(versions);
    show(-2);
    checkPasses([0, -10, 2, 3], [-13, -12]);
    expect(matrices.updateRanges).toEqual([{ start: 16, count: 48 }]);
    expect(colors.updateRanges).toEqual([{ start: 3, count: 9 }]);
    show(52);
    checkPasses([], []);
    expect(active()).toHaveLength(0);
    show(0);
    checkPasses([0, 2, 3], [-10, -13, -12]);
  } finally {
    kit.dispose();
  }
});

it("大树冠在风摆可达屏幕的边缘仍绘制颜色，移远后只投影", () => {
  const { kit, show, checkPasses } = fixture((kit, leaf) => {
    leaf.map = new T.Texture();
    leaf.alphaTest = 0.27;
    kit.add(kit.plane, leaf, 0xabcdef - 12, -12, 4, 0, 6, 8, 1);
  });
  try {
    // The nearest edge lies 0.195 m out of view. Wind can move it 6 * 0.033 m.
    show(-0.48);
    checkPasses([-12], []);
    show(0);
    checkPasses([], [-12]);
  } finally {
    kit.dispose();
  }
});

it("独立塔楼即使整批只投影也保留阴影，贴近屏幕边缘的实例保持 0.18 米安全余量", () => {
  const { kit, show, checkPasses } = fixture((kit, mat) => {
    kit.box(mat, 0xabcdef - 9, -9, 6, 0, 1, 12, 1);
  });
  try {
    checkPasses([-9], []);
    show(0);
    checkPasses([-9], []);
    show(4);
    checkPasses([], [-9]);
    show(16);
    checkPasses([], []);
  } finally {
    kit.dispose();
  }
});
