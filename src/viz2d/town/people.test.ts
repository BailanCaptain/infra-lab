import * as T from "three";
import { expect, it, vi } from "vitest";
import { community, posts } from "../../sim/town/community";
import { move, walker, walkSpeed } from "../../sim/town/navigation";
import {
  cos,
  deckTop,
  east,
  height,
  makeWorld,
  point,
  sin,
  sockets,
  south,
  supportHeight,
  UNIT,
  viewpoints,
} from "../../sim/town/world";
import type { palette } from "./atlas";
import { Camera } from "./camera";
import type { Frame } from "./canvas2d";
import { uniforms } from "./lighting";
import { addresses, boat, gateLift } from "./mechanisms";
import { people } from "./people";
import { beatDistance, bootOffset, footPlant, gait, objects, plantBeats } from "./poses";
import { Kit } from "./scene";
import { CHAR_TEXELS_PER_METRE, companions, walkCycles } from "./texels";

function actors() {
  // Character cards only need the keyed texture. No DOM or GL renderer.
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  people(kit, {} as HTMLImageElement);
  kit.finish();
  const camera = new Camera();
  camera.resize(2560, 1384);
  const frame: Frame = {
    view: camera.view,
    night: false,
    lightweight: false,
    state: community(),
    focus: false,
    hovered: null,
    reduced: false,
  };
  const mesh = (name: string) =>
    [...kit.solid.children, ...kit.air.children].find(
      (m) => m instanceof T.InstancedMesh && m.geometry.name === name,
    ) as T.InstancedMesh;
  return { kit, frame, mesh, camera };
}
it("猫、留声机和驻守工匠有真实纵深，正交投影保持 76 纹素每米，最低点紧贴支撑面", () => {
  const { kit, mesh, frame, camera } = actors();
  try {
    camera.select("neighborhood", viewpoints.cafe);
    camera.finish();
    frame.view = camera.view;
    kit.update(frame);
    for (const name of [
      "cat",
      "gramophone",
      "researcher",
      "lockkeeper",
      "patcher",
      "scholar_notes",
    ] as const) {
      const card = mesh(name);
      const p = card.geometry.getAttribute("position");
      const { height: rows } = companions.frames[name];
      const anchor = new T.Matrix4(),
        v = new T.Vector3();
      card.getMatrixAt(0, anchor);
      const base =
        name === "cat" || name === "gramophone"
          ? objects[name].y
          : height(anchor.elements[12], anchor.elements[14]);
      anchor.setPosition(0, anchor.elements[13] - base, 0);
      let min = Infinity,
        max = -Infinity,
        foot = Infinity,
        error = 0;
      for (let j = 0; j < p.count; j++) {
        const row = p.getY(j) * rows,
          depth = p.getZ(j);
        const { y, z } = v.fromBufferAttribute(p, j).applyMatrix4(anchor);
        min = Math.min(min, depth);
        max = Math.max(max, depth);
        foot = Math.min(foot, y);
        error = Math.max(error, Math.abs((y * cos - z * sin - row) * CHAR_TEXELS_PER_METRE));
      }
      expect(max - min, name).toBeGreaterThan(0.1);
      expect(foot, name).toBeCloseTo(0, 6);
      expect(error, name).toBeLessThan(0.0001);
      expect(card.customDepthMaterial).toBeInstanceOf(T.MeshDepthMaterial);
    }
  } finally {
    kit.dispose();
  }
});
it("两人四向五姿态，行进时四相交替，支撑靴不抬高，深度与位置取真实几何", () => {
  const { kit, mesh, frame } = actors();
  try {
    for (const i of [0, 1] as const) {
      const p = frame.state.residents[i]!,
        role = posts[i].role,
        card = mesh(role);
      const position = card.geometry.getAttribute("position"),
        original = position.array.slice();
      expect(card.geometry.hasAttribute("soleDepth")).toBe(false);
      expect(card.customDepthMaterial).toBeInstanceOf(T.MeshDepthMaterial);
      expect(card.customDepthMaterial!.alphaTest).toBe((card.material as T.Material).alphaTest);
      const m = new T.Matrix4();
      for (const face of ["up", "down", "left", "right"] as const) {
        const seen = new Set<string>();
        const expected = walkCycles[role][face === "left" || face === "right" ? "side" : face];
        expect(new Set(expected).size).toBe(5);
        expect((beatDistance(role) * 2 * CHAR_TEXELS_PER_METRE) / UNIT).toBeCloseTo(i ? 28 : 30);
        for (let n = -1; n < 8; n++) {
          Object.assign(p, { face, walking: n >= 0, stride: beatDistance(role) * (n + 0.1) });
          kit.update(frame);
          const { id, mirror, lift } = gait(role, p);
          expect(id).toBe(expected[n < 0 ? 0 : 1 + (n % 4)]);
          expect(lift).toBe(n >= 0 && n % 2 === 1 ? 2 / CHAR_TEXELS_PER_METRE : 0);
          expect(mirror).toBe(face === "left");
          const f = companions.frames[id],
            [x, y, w] = f.rect,
            uv = card.geometry.getAttribute("uv");
          expect(uv.getX(0)).toBeCloseTo((x + (mirror ? w : 0)) / companions.width, 6);
          expect(uv.getY(0)).toBeCloseTo(1 - y / companions.height, 6);
          seen.add([uv.getX(0), uv.getY(0), uv.getX(1)].join());
          expect(position.array).toEqual(original);
          card.getMatrixAt(0, m);
          const foot = new T.Vector3(0, 0, 0).applyMatrix4(m);
          expect(foot.x).toBeCloseTo(east(p), 5);
          expect(foot.y).toBeCloseTo(supportHeight(east(p), south(p)), 5);
          expect(foot.z).toBeCloseTo(south(p), 5);
          const axis = new T.Vector3().setFromMatrixColumn(m, 1);
          expect(axis.y * cos - axis.z * sin).toBeCloseTo(f.height, 6);
          expect(Math.abs(axis.z)).toBeLessThan(0.34);
          expect(f.height - lift).toBeCloseTo(companions.frames[expected[0]].height, 6);
        }
        expect(seen.size).toBe(5);
        p.walking = false;
        kit.update(frame);
        expect(gait(role, p).id).toBe(expected[0]);
      }
    }
  } finally {
    kit.dispose();
  }
});
it("75 Hz 实际移速下两人按真实行程换脚，每个支撑期接地点锁在同一块地面", () => {
  const w = makeWorld();
  expect(walkSpeed / UNIT).toBeCloseTo(1.7, 10);
  for (const role of ["maker", "scholar"] as const)
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [0.6, 0.8],
      [-0.8, 0.6],
      [0.8, -0.6],
    ] as const) {
      const p = walker(point(16.5, 3.5));
      const distance = beatDistance(role);
      const plant = footPlant(role);
      plant(p);
      let steps = 0,
        last = -1;
      for (let frame = 1; frame <= 64; frame++) {
        move(w, p, 1 / 75, dx, dy, role === "maker" ? walkSpeed : 57);
        const sole = plant(p);
        const dir = gait(role, p);
        const progress = (sole.x - 16.5) * dx + (sole.z - 3.5) * dy;
        if (sole.landed) {
          const side = p.face === "left" || p.face === "right";
          const offset = side ? 0 : (steps % 2 ? 1 : -1) * bootOffset;
          const travel = ((steps * 2 + (side ? 1 : plantBeats * 0.5)) * distance) / UNIT;
          expect(sole.x).toBeCloseTo(16.5 + dx * travel + offset, 7);
          expect(sole.z).toBeCloseTo(3.5 + dy * travel, 7);
          steps++;
          last = progress;
        }
        expect(progress).toEqual(last);
        if (frame === 1)
          expect(dir.id).toBe(walkCycles[role][p.face === "left" || p.face === "right" ? "side" : p.face][1]);
        expect(dir.id).not.toContain("idle");
      }
      expect(steps).toBeGreaterThan(2);
      move(w, p, 1 / 75);
      expect(plant(p).weight).toBe(0);
      expect(gait(role, p).id).toContain("idle");
    }
});
it("接触暗影顺着坡面和拱桥倾斜，踏上水平木板即恢复水平", () => {
  const { kit, frame } = actors();
  try {
    const contact = kit.air.children.find(
      (m) => m instanceof T.InstancedMesh && m.material instanceof T.ShaderMaterial && m.count === 4,
    ) as T.InstancedMesh;
    const m = new T.Matrix4();
    for (const [x, z, flat] of [
      [6.76, -3.25, false],
      [-3.68, 3.21, false],
      [8.1, -2.1, true],
    ] as const) {
      Object.assign(frame.state.residents[0]!, point(x, z));
      kit.update(frame);
      contact.getMatrixAt(0, m);
      const tilt = Math.hypot(m.elements[1], m.elements[5]);
      if (flat) {
        expect(height(x, z)).toBe(deckTop);
        expect(tilt).toBeLessThan(1e-7);
        expect(m.elements[13]).toBeGreaterThan(deckTop);
      } else {
        expect(tilt).toBeGreaterThan(0.01);
      }
    }
  } finally {
    kit.dispose();
  }
});
it("离屏分区停止上传，重返时立即同步，露台没有坐席人物", () => {
  const { kit, frame, mesh, camera } = actors();
  try {
    const lock = mesh("lockkeeper"),
      music = mesh("gramophone:music");
    expect(mesh("reader")).toBeUndefined();
    expect(mesh("gramophone")).toBeDefined();
    expect(mesh("cat")).toBeDefined();
    for (const id of [17, 22, 22, 17] as const) {
      camera.select("focus", viewpoints[id]);
      camera.finish();
      frame.view = camera.view;
      frame.state.time++;
      const v = lock.instanceMatrix.version;
      kit.update(frame);
      expect(lock.visible).toBe(id === 17);
      expect(lock.instanceMatrix.version - v).toBe(Number(id === 17));
      expect(music.visible).toBe(false);
    }
    camera.select("focus", viewpoints.cafe);
    camera.finish();
    frame.view = camera.view;
    kit.update(frame);
    expect(music.visible).toBe(true);
    const before = music.instanceMatrix.array[0]!;
    frame.hovered = "gramophone";
    kit.update(frame);
    expect(music.instanceMatrix.array[0]).toBeGreaterThan(before);
  } finally {
    kit.dispose();
  }
});
it("驻足水车时画面下沿不露出半枚音符，回到橘猫露台完整显示", () => {
  const { kit, frame, mesh, camera } = actors();
  const music = mesh("gramophone:music");
  try {
    for (const id of [20, "cafe", 20] as const) {
      camera.select("focus", viewpoints[id]);
      camera.finish();
      kit.update({ ...frame, view: camera.view, focus: true, reduced: true });
      expect((music.material as T.Material).opacity).toBe(id === "cafe" ? 1 : 0);
    }
  } finally {
    kit.dispose();
  }
});
it("双槽连续补位，四行连接四个不同地址，三闸独立升降", () => {
  expect(new Set(addresses).size).toBe(4);
  expect(new Set(addresses.map((i) => sockets[i]!.gold)).size).toBe(2);
  for (let lane = 0; lane < 2; lane++) {
    const boats = [0, 1, 2].map((n) => boat(lane, n, 0));
    expect(new Set(boats.map((b) => b.cargo)).size).toBe(3);
    for (let i = 0; i < 100; i++) {
      const positions = [0, 1, 2].map((n) => boat(lane, n, i * 0.2).z).sort((a, b) => a - b);
      expect(positions[2]! - positions[0]!).toBeCloseTo(5.24);
    }
  }
  for (const i of [0, 1, 2])
    expect(new Set(Array.from({ length: 8 }, (_, j) => gateLift(i, 0.78 * j + 0.43))).size).toBeGreaterThan(
      1,
    );
});
