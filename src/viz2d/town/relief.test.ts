import * as T from "three";
import { expect, it, vi } from "vitest";
import { embedding, maskedAttention, percentages } from "../../sim/town/chain";
import { community } from "../../sim/town/community";
import type { Study } from "../../sim/town/demonstration";
import { candidates, logits } from "../../sim/town/examples";
import type { Bounds } from "../../sim/town/fixtures";
import { attendants, plotAt } from "../../sim/town/park";
import { defaults, latency } from "../../sim/town/samples";
import { beds } from "../../sim/town/trails";
import { cos, deck, parkViews, sin } from "../../sim/town/world";
import type { palette } from "./atlas";
import { Camera } from "./camera";
import { workshopArt } from "./crafts";
import { Device } from "./device";
import { uniforms } from "./lighting";
import {
  bellSwing,
  dieHeight,
  hatchLoad,
  hatchTilt,
  manifestHeight,
  orrery,
  pipeLevels,
  pipeStroke,
  pressStroke,
  samplingDial,
  sheetRatio,
} from "./mechanisms";
import { opticsBench } from "./mirrors";
import { focalPoint, keys, keyWeight, mirrorAngle, prismRow, spectralRod, spectrum } from "./opticalBench";
import { deckBoards, edging, joints } from "./planters";
import { attachment, hammerPitch, hangers, hoist, ramStroke, workshopMesh } from "./relief";
import { Kit } from "./scene";
import { type Craft, CHAR_TEXELS_PER_METRE as density, workshops } from "./texels";

const equipment = (Object.keys(workshops.frames) as Craft[]).filter(
  (key) => workshops.frames[key].master !== "artisans-acts",
);

it("露台木板、嵌边和草床在转角严密拼合，嵌边不占绿地也不越过平台", () => {
  const floor: Bounds = [-9.2, -2.53, 8.55, 9.38];
  const boards = deckBoards(floor);
  const pieces = [...beds, ...joints, ...edging, ...boards];
  const area = ([a, b, c, d]: Bounds) => (c - a) * (d - b);
  let total = 0;
  for (const [i, piece] of pieces.entries()) {
    const [a, b, c, d] = piece;
    expect(area(piece)).toBeGreaterThan(0);
    total += area(piece);
    for (let j = 0; j < i; j++) {
      const [w, n, e, s] = pieces[j]!;
      if (a < e && b < s && c > w && d > n) throw Error(`overlap: ${j}, ${i}`);
    }
  }
  expect(total).toBeCloseTo(area(floor), 9);
  for (const [a, b, c, d] of [...joints, ...edging])
    for (const x of [a, c]) for (const z of [b, d]) expect(deck(x, z)).toBeGreaterThan(0);
});

it("水琴只接五根可见管，跨院同屏和温度扫动仍按全部八个候选计算", () => {
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  workshopArt(kit, {} as HTMLImageElement);
  kit.finish();
  const camera = new Camera();
  camera.resize(1440, 844);
  const state = community();
  const resting = candidates.map((token) => token.probability);
  expect(resting).toHaveLength(8);
  try {
    expect(pipeLevels()).toEqual(resting.slice(0, 5));
    expect(samplingDial(0.75).mass).toEqual(resting);
    for (const phase of [1, 2]) {
      let previous = -1;
      for (let i = 0; i <= 32; i++) {
        const p = i / 32;
        const study = { act: 3, chapter: 12, phase, progress: p };
        const dial = samplingDial(p, study);
        expect(dial.mass).toHaveLength(8);
        expect(dial.mass.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
        expect(dial.drawing).toBe(phase === 2);
        if (dial.drawing) {
          expect(dial.angle).toBeGreaterThanOrEqual(previous);
          previous = dial.angle;
        } else expect(dial.mass.slice(0, 5)).toEqual(pipeLevels(study));
      }
    }
    for (const [chapter, phase] of [
      [10, 2],
      [11, 0],
      [12, 1],
      [12, 2],
    ] as const) {
      const study = { act: chapter === 10 ? 2 : 3, chapter, phase, progress: 0.9 };
      const values =
        chapter === 10 ? resting : phase === 0 ? logits.map((x) => x / logits[0]!) : percentages(study);
      expect(pipeLevels(study)).toEqual(values.slice(0, 5));
      camera.select("focus", parkViews[chapter]!);
      camera.finish();
      kit.update({
        state,
        view: camera.view,
        night: false,
        lightweight: false,
        focus: true,
        hovered: null,
        reduced: true,
        study,
      });
    }
  } finally {
    kit.dispose();
  }
});

it("分光器六路光束对齐三行示例，镜台逐查询收光，因果挡板不透过未来键", () => {
  const study = { act: 2, chapter: 5, phase: 1, progress: 0 };
  expect(spectrum).toHaveLength(6);
  for (const [row, values] of embedding.entries()) {
    const p = (row + 0.95) / embedding.length;
    expect(prismRow(p)).toBe(row);
    for (const [i, ray] of spectrum.entries()) {
      expect(ray.edge.y).toBeGreaterThan(0);
      expect(Math.sign(ray.edge.x)).toBe(Math.sign(ray.x));
      const rod = spectralRod(i, p);
      expect(rod.reach).toBe(1);
      expect(rod.scale).toBeCloseTo(0.586 + 1.103 * Math.abs(values[i]!));
    }
  }
  expect(prismRow(1)).toBe(2);
  expect(focalPoint.y).toBeGreaterThan(0);
  const angles = new Set<number>();
  expect(keys).toHaveLength(4);
  for (const [row, weights] of maskedAttention.entries()) {
    const p = row === 3 ? 1 : (row + 0.2) / 4;
    angles.add(mirrorAngle(p, study));
    const beams = keys.map((_, i) => keyWeight(i, p, study));
    expect(beams).toEqual([...weights, ...Array(3 - row).fill(0)]);
    expect(beams.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  }
  expect(angles.size).toBe(4);
});
it("高低画质共用锻台负载、辊隙和南湾卡闸行程，回拖无累积偏移", () => {
  for (const i of [0, 1, 2]) {
    const ratio = 1 / 2 ** i;
    expect(manifestHeight(1, undefined, i)).toBeCloseTo(ratio);
    expect(sheetRatio((i + 0.5) / 3)).toBe(ratio);
  }
  expect(sheetRatio(1)).toBe(0.25);
  const strikes = Array.from({ length: 181 }, (_, i) => pressStroke(i / 180));
  expect(Math.max(...strikes)).toBeGreaterThan(0.9);
  expect((ramStroke(1) * cos) / hammerPitch).toBeCloseTo(22);
  expect(Math.abs(dieHeight(0) - dieHeight(1) - ramStroke(1))).toBeLessThan(0.002);
  for (const [i, strike] of strikes.entries()) {
    expect(pressStroke(i / 180)).toBe(strike);
    expect(dieHeight(strike)).toBeGreaterThan(0.47);
  }
  expect(hatchTilt(0, false)).toBe(0);
  expect(hatchTilt(1, true)).toBeLessThan(hatchTilt(1, false));
  expect(hatchLoad(1, true)).toBe(0);
  expect(hatchLoad(1, false)).toBe(1);
  expect(hatchLoad(0.35, false)).toBe(0);
});
it("水琴与原片同步选末行、进料、投影，回拨到投影前清空全部水柱", () => {
  const at = (progress: number): Study => ({ act: 3, chapter: 11, phase: 0, progress });
  expect(pipeStroke(at(0.05))).toEqual({ select: 0, feed: 0, fill: 0 });
  expect(pipeStroke(at(0.225)).select).toBeCloseTo(0.5);
  expect(pipeStroke(at(0.5)).feed).toBeCloseTo(0.875);
  expect(pipeStroke(at(0.69)).fill).toBeCloseTo(0.875);
  expect(pipeStroke(at(0.88))).toEqual({ select: 1, feed: 1, fill: 1 });
  expect(pipeLevels(at(0.69))[2]).toBeCloseTo((0.875 * 3.7) / 4.6);
  expect(pipeLevels(at(0.5))).toEqual([0, 0, 0, 0, 0]);
});

it("工匠以立体像素精灵投影，非人物装置/灯塔/渡船全量转真 3D 构件且 relief 几何配准母版", () => {
  const kit = new Kit(
    { get: () => new T.MeshLambertMaterial(), dispose: vi.fn() } as unknown as ReturnType<typeof palette>,
    uniforms(),
  );
  const put = workshopArt(kit, {} as HTMLImageElement);
  for (const name of equipment) put(name, 0, 0, 0);
  put("bells", 0, 0, 0, 1, undefined, "firstBell");
  put("bells", 0, 0, 0, 1, undefined, "secondBell");
  put("press", 0, 0, 0, 1, undefined, "ram");
  kit.finish();
  try {
    // All 8 attendant artisans remain grounded 2D pixel sprites with cutout shadow depth
    for (const [, role] of attendants) {
      const mesh = kit.solid.children.find(
        (o): o is T.InstancedMesh => o instanceof T.InstancedMesh && o.geometry.name === role,
      )!;
      expect(mesh, role).toBeDefined();
      expect(mesh.castShadow && mesh.receiveShadow).toBe(true);
      expect(mesh.customDepthMaterial).toBeInstanceOf(T.MeshDepthMaterial);
    }
    // Zero 2D paper relief meshes are emitted for non-character equipment
    for (const name of equipment) {
      const paperMesh = kit.solid.children.find(
        (o): o is T.InstancedMesh => o instanceof T.InstancedMesh && o.geometry.name === name,
      );
      expect(paperMesh, `${name} should be built as pure 3D Kit geometry`).toBeUndefined();
    }
    // Mathematical 53-deg registration invariant on relief.ts workshopMesh remains intact
    const flat: string[] = [],
      buried: string[] = [];
    for (const name of [
      ...equipment,
      ...attendants.map((a) => a[1]),
      "firstBell",
      "secondBell",
      "ram",
    ] as const) {
      const base = name === "firstBell" || name === "secondBell" ? "bells" : name === "ram" ? "press" : name;
      const mode = name === "firstBell" || name === "secondBell" || name === "ram" ? name : "default";
      const g = workshopMesh(base, mode);
      const {
        rect: [x, y, w, h],
      } = workshops.frames[base];
      const uv = g.getAttribute("uv"),
        pos = g.getAttribute("position");
      const v = new T.Vector3(),
        bounds = new T.Box3();
      let error = 0;
      const points: T.Vector3[] = [];
      for (const i of new Set(g.getIndex()!.array)) {
        v.fromBufferAttribute(pos, i);
        const col = uv.getX(i) * workshops.width - x - w / 2;
        const row = y + h - (1 - uv.getY(i)) * workshops.height;
        error = Math.max(
          error,
          Math.abs(v.x * density - col),
          Math.abs((v.y * cos - v.z * sin) * density - row),
        );
        bounds.expandByPoint(v);
        points.push(v.clone());
      }
      expect(error, name).toBeLessThan(0.0001);
      const plane = new T.Plane().setFromCoplanarPoints(points[0]!, points[1]!, points.at(-1)!);
      expect(plane.normal.length(), name).toBeCloseTo(1);
      const depth = Math.max(...points.map((p) => Math.abs(plane.distanceToPoint(p))));
      if (depth < 1 / density) flat.push(name);
      if (bounds.min.y < -0.0001) buried.push(name);
      g.dispose();
    }
    expect(flat).toEqual([]);
    expect(buried).toEqual([]);
  } finally {
    kit.dispose();
  }
});

it("双钟分别按到达、入队及首响时刻摆动，专题更改排队时间后回拖能复现相同姿态", () => {
  const sample = latency(defaults.request);
  const s: Study = { act: 4, phase: 2, chapter: 15, progress: 0, lesson: { key: "request", sample } };
  expect(bellSwing(0, 0.028)).toBeLessThan(-0.08);
  expect(bellSwing(1, 0.028)).toBe(0);
  expect(bellSwing(1, 0.213)).toBeGreaterThan(0.08);
  expect(bellSwing(1, 0.213, s)).toBe(0);
  const admit = sample.wait / sample.baseline + 0.026;
  const first = bellSwing(1, admit, s);
  expect(first).toBeGreaterThan(0.08);
  expect(bellSwing(0, sample.ttft / sample.baseline + 0.026, s)).toBeLessThan(-0.08);
  expect(Math.abs(bellSwing(1, 1, s))).toBeLessThan(0.001);
  expect(bellSwing(1, admit, s)).toBe(first);
  for (const [col, row] of Object.values(hangers)) {
    const { y, z } = attachment("bells", col, row);
    expect((cos * y - sin * z) * density).toBeCloseTo(row, 10);
  }
});

it("灯塔熄灯只改变灯火和烟雾，石基、塔身与透镜的深度不随姿态改变", () => {
  for (let row = 0; row <= 180; row += 4)
    for (let col = 0; col <= 84; col += 4) {
      expect(attachment("outage", col, row)).toEqual(attachment("lighthouse", col, row));
    }
});

it("倾斜铜环转满一圈时不碰外拱和两颗内星，内轨分别走完三圈、两圈", () => {
  const kit = new Kit(
    { get: () => null, dispose: vi.fn() } as unknown as ReturnType<typeof palette>,
    uniforms(),
  );
  const clock = new Device(kit, plotAt(6)!, vi.fn());
  opticsBench(clock);
  kit.finish();
  try {
    const camera = new Camera();
    camera.resize(2560, 1384);
    camera.select("focus", parkViews[6]!);
    camera.finish();
    const state = community(),
      mat = new T.Matrix4();
    const parts = [...kit.solid.children, ...kit.air.children].filter(
      (o): o is T.InstancedMesh => o instanceof T.InstancedMesh,
    );
    const stars = parts.find((m) => m.material === kit.glass)!;
    const ring = parts.find(
      (m) => m.geometry instanceof T.TorusGeometry && m.geometry.parameters.radius === orrery.rim,
    )!;
    const guide = parts.find(
      (m) => m.geometry instanceof T.TorusGeometry && m.geometry.parameters.radius === orrery.arch,
    )!;
    const centre = new T.Vector3(clock.x, clock.y + orrery.height, clock.z);
    const point = new T.Vector3();
    const tube = (guide.geometry as T.TorusGeometry).parameters.tube;
    // Include the thickness of the brass ferrules and the fiducial.
    expect(orrery.rim + 0.103).toBeLessThan(orrery.arch - tube);
    let error = 0,
      outermost = 0;
    for (let frame = 0; frame <= 72; frame++) {
      const progress = frame / 72;
      kit.update({
        state,
        view: camera.view,
        night: frame % 2 === 0,
        lightweight: false,
        focus: true,
        hovered: null,
        reduced: true,
        study: { act: 2, chapter: 6, phase: 0, progress },
      });
      if (!frame) {
        for (const m of parts) expect(m.instanceMatrix.array.every(Number.isFinite)).toBe(true);
        expect(kit.lamps.every((l) => l.position.toArray().every(Number.isFinite))).toBe(true);
      }
      ring.getMatrixAt(0, mat);
      point.setFromMatrixPosition(mat);
      error = Math.max(
        error,
        point.distanceTo(centre),
        Math.abs(mat.elements[0] - Math.cos(progress * 2 * Math.PI)),
      );
      for (const [i, { r, y, turns }] of orrery.tracks.entries()) {
        stars.getMatrixAt(i, mat);
        point.setFromMatrixPosition(mat).sub(centre);
        const a = progress * turns * 2 * Math.PI;
        error = Math.max(
          error,
          Math.abs(point.x - r * Math.cos(a)),
          Math.abs(point.z - r * Math.sin(a)),
          Math.abs(point.y + orrery.height - y),
        );
        outermost = Math.max(outermost, point.length() + 0.5 * mat.getMaxScaleOnAxis());
      }
    }
    expect(error).toBeLessThan(1e-5);
    expect(outermost).toBeLessThan(orrery.rim - 0.073);
  } finally {
    kit.dispose();
  }
});

it("吊桶从左槽到右槽全程保持正绳长，挂绳与原画顶行同高", () => {
  const { rail, scale, tip } = hoist;
  const top = (workshops.frames.bucket.rect[3] * scale) / density;
  for (let i = 0; i <= 64; i++) {
    const { lift, x } = hoist.at(i / 64);
    expect(rail - lift - tip.y).toBeGreaterThan(0.13);
    expect(lift).toBeGreaterThan(0.402);
    expect((tip.y + lift) * cos - tip.z * sin).toBeCloseTo(top + lift * cos, 10);
    if (i === 0 || i === 64) expect(Math.abs(x)).toBeCloseTo(0.798);
  }
});
