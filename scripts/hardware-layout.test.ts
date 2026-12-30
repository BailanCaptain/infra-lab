import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  type InstancedMesh,
  LineDashedMaterial,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Quaternion,
  Triangle,
  Vector3,
} from "three";
import { expect, it } from "vitest";
import { decodeGlbPrimitive, getNodeDracoModule, parseGlbChunks } from "./testing/glbNodeDecoder";
import { islands } from "./testing/hardwareGeometry";

async function model(file: string) {
  const { json, bin } = parseGlbChunks(readFileSync(`public/experiences/whole/assets/${file}.glb`));
  const draco = await getNodeDracoModule();
  const nodes = json.nodes!;
  const transforms = new Map<number, Matrix4>();
  function visit(i: number, parent: Matrix4) {
    const node = nodes[i];
    const transform = parent
      .clone()
      .multiply(
        new Matrix4().compose(
          new Vector3(...(node.translation ?? [0, 0, 0])),
          new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
          new Vector3(1, 1, 1),
        ),
      );
    transforms.set(i, transform);
    for (const child of node.children ?? []) visit(child, transform);
  }
  const root = json.scenes![0].nodes![0];
  visit(root, new Matrix4());
  const by = (kind: string) => nodes.filter((n) => n.extras?.kind === kind);
  const positions = (kind: string) =>
    by(kind).map((node) => ({
      node,
      at: new Vector3().setFromMatrixPosition(transforms.get(nodes.indexOf(node))!),
    }));
  // Use the shipped Draco data, including projecting handles and connectors.
  const dimensions = () => {
    const box = new Box3();
    for (const [i, transform] of transforms) {
      const mesh = nodes[i].mesh;
      if (mesh === undefined) continue;
      for (const p of json.meshes![mesh].primitives) {
        const { positions } = decodeGlbPrimitive(draco, json, bin, p);
        box.union(new Box3().setFromArray(positions).applyMatrix4(transform));
      }
    }
    return box.getSize(new Vector3()).multiplyScalar(100);
  };
  // A hose's overall bounding box can enclose the entire tray. Test individual
  // triangles against the solid parts it needs to clear, excluding its sockets.
  const checkRouting = (kind: string, material: string, obstacles: Box3[]) => {
    const tri = new Triangle();
    let count = 0;
    for (const n of kind === "root" ? [nodes[root]] : by(kind)) {
      for (const i of n.children ?? []) {
        const mesh = nodes[i].mesh;
        if (mesh === undefined) continue;
        for (const p of json.meshes![mesh].primitives) {
          if (!json.materials?.[p.material!]?.name?.includes(material)) continue;
          const { positions, indices } = decodeGlbPrimitive(draco, json, bin, p);
          const vertex = (v: Vector3, k: number) =>
            v.fromArray(positions, indices[k] * 3).applyMatrix4(transforms.get(i)!);
          for (let j = 0; j < indices.length; j += 3) {
            vertex(tri.a, j);
            vertex(tri.b, j + 1);
            vertex(tri.c, j + 2);
            count++;
            if (obstacles.some((b) => b.intersectsTriangle(tri))) {
              throw new Error(`${file} ${kind} / ${material} 与障碍物相交 @ ${tri.a.toArray()}`);
            }
          }
        }
      }
    }
    expect(count).toBeGreaterThan(0);
    expect(obstacles.length).toBeGreaterThan(0);
  };
  const pieces = (kind: string, material: string) =>
    by(kind).flatMap((n) =>
      (n.children ?? []).flatMap((i) => {
        const mesh = nodes[i].mesh;
        if (mesh === undefined) return [];
        return json.meshes![mesh].primitives.flatMap((p) => {
          if (!json.materials?.[p.material!]?.name?.includes(material)) return [];
          const { positions, indices } = decodeGlbPrimitive(draco, json, bin, p);
          return islands(positions, indices, transforms.get(i)!);
        });
      }),
    );
  const drives = () =>
    pieces("drives", "moss").filter(
      ({ size: s }) => near(s.x, 0.018) && near(s.y, 0.014) && near(s.z, 0.012),
    );
  const ports = () =>
    pieces("network", "Recess").filter(({ size: s }) => near(s.z, 0.016) && s.y > 0.04 && s.y < 0.1);
  const fans = () => {
    const bladesAndHubs = pieces("fans", "Lid / sage");
    const depth = Math.max(...bladesAndHubs.map((c) => c.size.z));
    const hubs = bladesAndHubs.filter((c) => near(c.size.z, depth));
    expect(bladesAndHubs.length).toBe(hubs.length * 8);
    return hubs;
  };
  const pins = (kind: string, name: string) =>
    by(kind).flatMap((n) => {
      const points = n.extras?.[name] as [number, number, number][] | undefined;
      return (points ?? []).map((xyz) => new Vector3(...xyz).applyMatrix4(transforms.get(nodes.indexOf(n))!));
    });
  // Use the real parent transforms. Drawer poses, cable endpoints and local
  // disassembly all depend on the full hierarchy rather than node names.
  function hierarchy(withGeometry = false) {
    function build(i: number) {
      const node = nodes[i],
        object = new Object3D();
      object.userData = structuredClone(node.extras ?? {});
      object.name = node.name ?? "";
      object.position.fromArray(node.translation ?? [0, 0, 0]);
      object.quaternion.fromArray(node.rotation ?? [0, 0, 0, 1]);
      for (const index of node.children ?? []) {
        const mesh = nodes[index].mesh;
        if (mesh === undefined) object.add(build(index));
        else if (withGeometry) {
          for (const p of json.meshes![mesh].primitives) {
            const { positions } = decodeGlbPrimitive(draco, json, bin, p);
            const geo = new BufferGeometry().setAttribute("position", new BufferAttribute(positions, 3));
            const material = new MeshBasicMaterial();
            material.name = json.materials?.[p.material!]?.name ?? "";
            object.add(new Mesh(geo, material));
          }
        }
      }
      return object;
    }
    return build(root);
  }
  return {
    nodes,
    by,
    pieces,
    ports,
    fans,
    drives,
    pins,
    positions,
    dimensions,
    checkRouting,
    hierarchy,
    root: nodes[root],
  };
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.001;
function rows(parts: { center: Vector3 }[], axis: "x" | "y" = "y") {
  const bins = new Map<string, number>();
  for (const { center } of parts) {
    const key = center[axis].toFixed(2);
    bins.set(key, (bins.get(key) ?? 0) + 1);
  }
  return [...bins.entries()].sort((a, b) => Number(b[0]) - Number(a[0])).map(([, n]) => n);
}

it("800T A2 俯视，网卡朝后，CPU 和 NPU 的实物编号分别对齐图 4-21、4-19 和 4-20", async () => {
  const a = await model("atlas-800t-a2");
  const top = (kind: string) => a.positions(kind).sort((a, b) => a.at.z - b.at.z || a.at.x - b.at.x);
  expect(top("cpu").map(({ node }) => node.extras?.label)).toEqual(["CPU 2", "CPU 1", "CPU 3", "CPU 4"]);
  const npus = top("npu");
  expect(npus.map(({ node }) => node.extras?.label)).toEqual(
    [8, 7, 6, 5, 4, 3, 2, 1].map((i) => `NPU 模组 ${i}`),
  );
  for (const { node } of npus) {
    const physical = Number(String(node.extras?.label).split(" ").at(-1));
    expect(node.name).toMatch(new RegExp(`_npu${physical - 1}$`));
    expect(node.extras?.description).toContain(`npu-smi ID ${physical - 1}`);
  }
});

it("鲲鹏双路基础板从前向后看右侧为首颗 CPU，K 抽屉上 1/2、下 3/4", async () => {
  const a3 = await model("atlas-800i-a3");
  const server = await model("atlas-800-3000");
  for (const m of [a3, server]) {
    const cpus = m.positions("cpu").sort((a, b) => b.at.y - a.at.y || b.at.x - a.at.x);
    expect(cpus.map(({ node }) => node.extras?.label)).toEqual(
      m === a3 ? ["CPU 1", "CPU 2", "CPU 3", "CPU 4"] : ["CPU 1", "CPU 2"],
    );
  }
});

it("A2 正面 5 盘 + 3 风扇 + 5 盘，下排 5 风扇，背面右上电源、下部四张双口卡", async () => {
  const a = await model("atlas-800t-a2");
  const fans = a.fans(),
    drives = a.drives();
  expect(rows(fans)).toEqual([3, 5]);
  expect(drives).toHaveLength(10);
  for (const side of [-1, 1])
    expect(
      drives.filter((d) => d.center.x * side > 1.2 && d.center.y > 1 && d.center.z > 3.7 && d.box.max.y > 1),
    ).toHaveLength(5);
  // User guide §2.7, table 2-9: the six covers do not represent six usable expansion slots.
  const covers = a.pieces("io", "Silver").filter(({ size }) => size.x > 0.7 && near(size.y, 0.099));
  expect(rows(covers, "x")).toEqual([3, 3]);
  // Figs. 2-4 and 2-10 to 2-12. Two card connectors and three Slimline
  // connectors on each riser. Which slots can actually be used depends on the disks.
  const inside = a.pieces("io", "Porcelain");
  expect(
    rows(
      inside.filter((p) => near(p.size.z, 0.892)),
      "x",
    ),
  ).toEqual([2, 2]);
  expect(
    rows(
      inside.filter((p) => near(p.size.z, 0.209)),
      "x",
    ),
  ).toEqual([3, 3]);
  const rj45 = a.pieces("io", "Recess").filter((p) => near(p.size.x, 0.115) && near(p.size.y, 0.098));
  expect(rj45).toHaveLength(6);
  expect(rj45.filter((p) => p.center.x > 0.8)).toHaveLength(2);
  const usb = a.pieces("io", "Recess").filter((p) => near(p.size.x, 0.133) && near(p.size.y, 0.047));
  expect(rows(usb, "x")).toEqual([2]);
  expect(a.by("drives")[0].extras?.description).toContain("4 SATA + 6 NVMe");
  expect(a.by("io")[0].extras?.description).toContain("Slot 1 和 Slot 2");
  const ports = a.ports().sort((a, b) => a.center.x - b.center.x);
  expect(ports).toHaveLength(8);
  for (const [i, p] of ports.entries()) {
    expect(p.center.y).toBeLessThan(0.5);
    expect(p.center.z).toBeLessThan(-3.8);
    if (i % 2) expect(p.center.x - ports[i - 1].center.x).toBeLessThan(0.4);
    else if (i) expect(p.center.x - ports[i - 1].center.x).toBeGreaterThan(0.5);
  }
  for (const s of a.pieces("psu", "Silver")) {
    expect(s.center.y).toBeGreaterThan(0.85);
    expect(s.center.x).toBeLessThan(-0.25);
  }
});

it("A3 从前面板接入总线与参数面，背部 A2/K/A1 三个抽屉各有五个风扇", async () => {
  const a = await model("atlas-800i-a3");
  const fans = a.fans(),
    ports = a.ports();
  expect(rows(fans)).toEqual([5, 5, 5]);
  expect(fans.every((f) => f.center.z < -3.6)).toBe(true);
  expect(rows(ports, "x")).toEqual([16, 16, 16, 16]);
  expect(ports.every((p) => p.center.z > 4.3)).toBe(true);
  expect(rows(a.drives())).toEqual([2, 2, 2, 2, 2]);
  expect(a.by("drawer")).toHaveLength(3);
  expect(a.by("cooling")).toHaveLength(2);
  expect(a.by("host")).toHaveLength(2);
  for (const board of a.by("board")) {
    const npus = board.children!.map((i) => a.nodes[i]).filter((n) => n.extras?.kind === "npu");
    expect(npus).toHaveLength(4);
    expect(npus.filter((n) => Math.abs(n.rotation?.[2] ?? 0) === 1)).toHaveLength(2);
  }
  expect(a.by("board")).toHaveLength(2);
  expect(a.pieces("memory", "Charcoal")).toHaveLength(64);
  expect(a.pieces("memory", "PCB")).toHaveLength(32);
  const roce = a.pins("network", "ports");
  const ub = a.pins("network", "fabricPorts");
  expect(roce).toHaveLength(8);
  expect(ub).toHaveLength(56);
  const fourth = Math.max(...ports.map((p) => p.center.x));
  expect(roce.every((p) => near(p.x, fourth) && p.y > 2.19)).toBe(true);
  for (const pin of [...roce, ...ub]) {
    expect(
      ports.filter(
        (p) => near(pin.x, p.center.x) && near(pin.y, p.center.y) && Math.abs(pin.z - p.center.z) < 0.024,
      ),
    ).toHaveLength(1);
  }
  expect(a.pins("psu", "inlets")).toHaveLength(12);
  const plates = a.pieces("cooling", "Copper");
  expect(plates).toHaveLength(4);
  for (const plate of plates) {
    const pair = a
      .pieces("ihs", "Silver")
      .filter((p) => near(p.center.x, plate.center.x) && Math.abs(p.center.y - plate.center.y) < 0.2);
    expect(pair).toHaveLength(2);
    expect(pair.map((p) => Math.sign(p.center.y - plate.center.y)).sort()).toEqual([-1, 1]);
  }
  for (const drawer of a.by("drawer")) {
    const tag = drawer.extras?.drawer;
    if (tag === "K") continue;
    const group = drawer.children!.map((i) => a.nodes[i]).find((n) => n.extras?.kind === "board")!;
    const slots = group
      .children!.map((i) => a.nodes[i])
      .filter((n) => n.extras?.kind === "npu")
      .sort((a, b) => Number(a.extras?.slot) - Number(b.extras?.slot));
    expect(slots.map((n) => n.name?.split("_").at(-1))).toEqual(
      tag === "A1" ? ["npu2", "npu3", "npu6", "npu7"] : ["npu0", "npu1", "npu4", "npu5"],
    );
  }
});

it("3000 采用 12 个横置大盘托，950DT 教学载体不把芯片 UB 端口映射成机箱光笼", async () => {
  expect(rows((await model("atlas-800-3000")).drives())).toEqual([4, 4, 4]);
  expect((await model("ascend-950dt")).ports()).toHaveLength(0);
});

it("3000 后视图中双电源在右下，灵活 IO 在两组 Duo 下方，转接板与网卡板留有间隙", async () => {
  const m = await model("atlas-800-3000");
  const risers = m.pieces("board", "PCB");
  const nics = m.pieces("network", "PCB").filter((p) => p.size.z > 0.5);
  expect(risers).toHaveLength(2);
  expect(nics.length).toBeGreaterThan(0);
  for (const riser of risers) {
    for (const card of nics) expect(riser.box.min.y).toBeGreaterThan(card.box.max.y);
  }
  const psu = m.pieces("psu", "Silver").filter((p) => p.size.z > 1);
  expect(psu).toHaveLength(2);
  expect(psu.every((p) => p.center.x < -0.8 && p.center.y < 0.32)).toBe(true);
  const slots = m.positions("npu").sort((a, b) => b.at.x - a.at.x || b.at.y - a.at.y);
  expect(slots.map(({ node }) => node.extras?.slot)).toEqual([1, 2, 4, 5]);
  expect(m.pins("network", "ports").every((p) => p.y < slots[0].at.y)).toBe(true);
});

it.each([
  ["atlas-800i-a3", 920],
  ["dgx-h100", 897.1],
  ["dgx-b200", 897.1],
] as const)("%s 含把手的最大外深 %i mm", async (name, depth) => {
  const m = await model(name);
  const size = m.dimensions();
  expect(size.z).toBeCloseTo(depth, 1);
  if (name.startsWith("dgx")) expect(size.x).toBeLessThanOrEqual(482.35);
  else expect(m.root.extras?.depth).toBe(9);
});

it.each(["dgx-h100", "dgx-b200"])("%s 后部百叶框避开管理面板，线束不穿 CX7 载板", async (key) => {
  const m = await model(key);
  const panels = m.pieces("io", "Silver");
  const face = panels.find((p) => p.size.x > 4)!;
  const upper = panels.filter((p) => p.size.x > 1.3 && p !== face);
  expect(upper.length).toBeGreaterThanOrEqual(4);
  expect(upper.every((p) => p.box.min.y > face.box.max.y)).toBe(true);
  const sweep = m.pieces("nic", "PCB").map((p) => p.box.clone());
  const dy = (m.by("nic")[0].extras!.travel as number[])[1];
  for (const b of sweep) b.max.y += dy;
  m.checkRouting("host", "Coolant", sweep);
});

it.each([
  ["dgx-h100", [4, 4, 4]],
  ["dgx-b200", [5, 5, 5, 5]],
] as const)("%s 前置风扇墙、8 个盘托和后置 4 个双路 OSFP", async (name, layout) => {
  const dgx = await model(name);
  expect(rows(dgx.fans())).toEqual(layout);
  expect(rows(dgx.drives())).toEqual([4, 4]);
  const ports = dgx.ports();
  expect(ports).toHaveLength(4);
  expect(ports.every((p) => Math.abs(p.center.x) < 0.6 && p.center.z < -4.3)).toBe(true);
  expect(rows(ports)).toEqual([4]);
  expect(dgx.pins("psu", "inlets")).toHaveLength(6);
  const sidePorts = dgx
    .pieces("io", "Recess")
    .filter((p) => near(p.size.z, 0.016) && p.size.x > 0.15 && p.size.y > 0.05);
  expect(rows(sidePorts)).toEqual([2, 4]);
  const remote = dgx.pieces("io", "Recess").filter((p) => near(p.size.x, 0.142) && near(p.size.y, 0.102));
  expect(remote).toHaveLength(name === "dgx-b200" ? 2 : 0);
  // M.2 boot devices sit on the right-hand riser's upper carrier at rest.
  const drives = dgx.pieces("boot", "PCB");
  const mounts = dgx.pieces("io", "brass").filter((p) => near(p.size.y, 0.026));
  expect(drives).toHaveLength(2);
  expect(mounts).toHaveLength(2);
  const boards = dgx.pieces("io", "PCB");
  for (const disk of drives) {
    const post = mounts.find((m) => near(m.center.x, disk.center.x));
    expect(post).toBeDefined();
    expect(post!.box.max.y).toBeCloseTo(disk.box.min.y, 3);
    expect(
      boards.some(
        (b) =>
          b.center.x < 0 &&
          b.box.containsPoint(new Vector3(post!.center.x, b.center.y, post!.center.z)) &&
          near(b.box.max.y, post!.box.min.y),
      ),
    ).toBe(true);
  }
  const switches = dgx.pieces("nvswitch", "PCB");
  expect(switches).toHaveLength(name === "dgx-b200" ? 2 : 4);
  const gpuZ = dgx.pieces("gpu", "PCB").map((p) => p.center.z);
  expect(
    switches.every((p) =>
      name === "dgx-b200"
        ? p.center.z > Math.min(...gpuZ) && p.center.z < Math.max(...gpuZ)
        : p.center.z < Math.min(...gpuZ),
    ),
  ).toBe(true);
});

it("封装层的显存标注、读取起点和实物分区按 SKU 对齐", async () => {
  const { getDieFlowSpec } = await import(
    pathToFileURL(resolve("experiences/hardware/hardware-specs.js")).href
  );
  const { describeModel, viewerDeployment } = await import(
    pathToFileURL(resolve("experiences/hardware/model-catalog.js")).href
  );
  const legacy = { cardId: "950pr-128g", targetModel: "ascend-950dt", cardGiB: 119.21 };
  const dt = { ...legacy, cardId: "950dt-128g", cardGiB: 144 };
  const { getMemoryKindForModel, resolveDeviceCapacityGiB } = await import(
    pathToFileURL(resolve("experiences/hardware/device-anchors.js")).href
  );
  const single = viewerDeployment({ ...legacy, mode: "single", pool: legacy });
  expect(single.targetModel).toBe("ascend-950pr");
  expect(single.pool.targetModel).toBe(single.targetModel);
  expect(resolveDeviceCapacityGiB({ targetModel: single.targetModel })).toBe(119.21);
  const split = viewerDeployment({ ...legacy, mode: "pd", prefill: legacy, decode: dt });
  expect(split.targetModel).toBe(split.prefill.targetModel);
  expect(getMemoryKindForModel(split.prefill.targetModel)).toBe("高速内存");
  expect(getMemoryKindForModel(split.decode.targetModel)).toBe("高速内存");
  expect(split.prefill.targetModel).toBe("ascend-950pr");
  expect(split.decode.targetModel).toBe("ascend-950dt");
  expect(legacy.targetModel).toBe("ascend-950dt");
  for (const [key, count, label] of [
    ["ascend-950dt", 4, "4 TB/s"],
    ["ascend-950pr", 8, "1.6 TB/s"],
    ["dgx-h100", 2, "5 个有效"],
    ["h100-nvl-pcie", 6, "94 GB"],
  ] as const) {
    const data = await model(key);
    const kind = key.startsWith("ascend") ? "npu" : "gpu";
    const spec = describeModel(key, data.root.extras, key === "ascend-950pr" ? split.prefill : null);
    const flow = getDieFlowSpec(key, "decode", spec.memory);
    const text = JSON.stringify([spec, flow.stages]);
    expect(text).toContain(label);
    if (key === "ascend-950pr") expect(text).not.toMatch(/950DT|144 GB|144 \/ 96|4 TB\/s|四个高速内存/);
    const reads = flow.tracks.filter((t: { stage: number }) => t.stage === 0);
    expect(reads).toHaveLength(count);
    expect(new Set(reads.map((t: { from: number[] }) => t.from.join(","))).size).toBe(count);
    const regions = data.pieces(kind, "Silicon").filter((p) => p.size.x < 0.1);
    const devices = data.positions(kind);
    expect(regions).toHaveLength(count * devices.length);
    for (const { at } of devices) {
      for (const { from } of reads) {
        const x = at.x + from[0],
          y = at.y + from[1],
          z = at.z + from[2];
        // Stacked NVL cards share X/Z. Each track starts above its own die.
        expect(
          regions.filter(
            (p) => near(p.center.x, x) && near(p.center.z, z) && y > p.box.max.y && y - p.box.max.y < 0.012,
          ),
        ).toHaveLength(1);
      }
    }
  }
});

it("GB200 供回水管避开四张 CX-7 的散热片与盖板，线束绕开两侧支架", async () => {
  const gb = await model("gb200-nvl72");
  const heatsinks = [...gb.pieces("nic", "Silver"), ...gb.pieces("nic", "Champagne")];
  expect(heatsinks.filter((p) => p.size.x > 0.4)).toHaveLength(4);
  for (const mat of ["vermilion", "Coolant"]) {
    gb.checkRouting(
      "cooling",
      mat,
      heatsinks.map((p) => p.box),
    );
    expect(Math.max(...gb.pieces("cooling", mat).map((p) => p.box.max.y))).toBeLessThan(0.405);
  }
  const posts = gb.pieces("io", "Silver").filter((p) => p.size.z > 2);
  expect(posts).toHaveLength(4);
  gb.checkRouting(
    "root",
    "Charcoal",
    posts.map((p) => p.box),
  );
  const sockets = gb.pieces("nic", "Recess").filter((p) => near(p.size.x, 0.107));
  expect(sockets).toHaveLength(4);
  const bodies = gb.pieces("nic", "Charcoal");
  for (const socket of sockets) {
    const controller = bodies.find((p) => near(p.center.x, socket.center.x))!;
    expect(socket.box.min.z).toBeCloseTo(controller.box.max.z, 3);
  }
  const cardSweep = gb.pieces("nic", "PCB").map((p) => p.box.clone());
  for (const b of cardSweep) b.max.y += Number((gb.by("nic")[0].extras!.travel as number[])[1]);
  gb.checkRouting("root", "Charcoal", cardSweep);
});

it("GB200 计算托盘正面 4 块 E1.S，启动盘独立，电源在机柜电源架", async () => {
  const gb = await model("gb200-nvl72");
  expect(gb.drives()).toHaveLength(4);
  expect(gb.by("boot")).toHaveLength(1);
  const boot = gb.pieces("boot", "PCB")[0];
  expect(boot.box.min.z).toBeGreaterThan(Math.max(...gb.pieces("board", "PCB").map((p) => p.box.max.z)));
  expect(boot.box.max.z).toBeLessThan(Math.min(...gb.pieces("fans", "Charcoal").map((p) => p.box.min.z)));
  expect(gb.by("psu")).toHaveLength(0);
  expect(gb.ports()).toHaveLength(4);
  const host = gb.by("cpu");
  expect(host).toHaveLength(2);
  expect(gb.by("gpu")).toHaveLength(4);
  const controllers = gb.pieces("nic", "Charcoal");
  expect(controllers).toHaveLength(4);
  expect(controllers.every((p) => p.center.z < Math.min(...gb.fans().map((f) => f.center.z)))).toBe(true);
  const rack = await model("cabinet-48u");
  const units = rack.root.extras?.computeUnits as number[];
  expect(units).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37]);
  expect(units.length * gb.by("gpu").length).toBe(72);
  const slots = (kind: string) =>
    rack
      .by(kind)
      .map((n) => Number(n.extras?.unit))
      .sort((a, b) => a - b);
  expect(slots("powerShelf")).toEqual([6, 7, 8, 9, 39, 40, 41, 42]);
  expect(slots("switchTray")).toEqual([19, 20, 21, 22, 23, 24, 25, 26, 27]);
  expect(rack.pieces("powerShelf", "moss")).toHaveLength(48);
  for (const n of [...rack.by("powerShelf"), ...rack.by("switchTray")]) {
    expect(n.translation?.[1]).toBeCloseTo(0.55 + (Number(n.extras?.unit) - 0.5) * 0.4445, 4);
  }
});

it.each([
  ["atlas-800-3000", "npu"],
  ["h100-nvl-pcie", "gpu"],
])("%s 的四张卡在挡板一端插入转接板，x16 缺口朝向一致", async (file, kind) => {
  const m = await model(file);
  const fingers = m.pieces(kind, "brass").filter((p) => near(p.size.x, 0.066) && near(p.size.z, 0.006));
  expect(fingers).toHaveLength(4 * 164);
  const sockets = m.pieces("board", "Charcoal").filter((p) => near(p.size.z, 0.892));
  expect(sockets).toHaveLength(4);
  for (const socket of sockets) {
    const pins = fingers.filter((f) => socket.box.intersectsBox(f.box));
    expect(pins).toHaveLength(164);
    const z = [...new Set(pins.map((p) => p.center.z))].sort((a, b) => a - b);
    expect(z).toHaveLength(82);
    expect(z[11] - z[10]).toBeCloseTo(0.03, 3);
    expect((z[11] + z[10]) / 2 - socket.center.z).toBeCloseTo(-0.3, 3);
  }
});

it.each([
  ["atlas-800-3000", "npu"],
  ["h100-nvl-pcie", "gpu"],
])("%s 的板边标注和互联动画落在实际的 PCIe 或 NVLink 触点上", async (file, kind) => {
  const { describeModel } = await import(
    pathToFileURL(resolve("experiences/hardware/model-catalog.js")).href
  );
  const { getDieFlowSpec } = await import(
    pathToFileURL(resolve("experiences/hardware/hardware-specs.js")).href
  );
  const m = await model(file);
  const spec = describeModel(file, m.root.extras);
  const { tracks } = getDieFlowSpec(file, "interconnect", spec.memory);
  const pcie = spec.dieCallouts.find((item: { title: string }) => item.title.startsWith("PCIe")).pos;
  expect(tracks[0].from).toEqual(pcie);
  const points: number[][] = [pcie];
  if (file === "h100-nvl-pcie") {
    const tabs = tracks.filter((t: { stage: number }) => t.stage === 1).map((t: { to: number[] }) => t.to);
    expect(new Set(tabs.map((p: number[]) => p[2])).size).toBe(3);
    const bridge = spec.dieCallouts.find((item: { title: string }) => item.title.includes("NVLink")).pos;
    expect(tabs).toContainEqual(bridge);
    expect(tracks.at(-1).from).toEqual(bridge);
    points.push(...tabs);
  }
  const brass = m.pieces(kind, "brass");
  const cards = m.positions(kind);
  expect(cards).toHaveLength(4);
  for (const { at } of cards) {
    for (const point of points) {
      const location = new Vector3().fromArray(point).add(at);
      // Allow 0.01 mm for quantization on the exposed surface.
      expect(brass.filter(({ box }) => box.distanceToPoint(location) < 0.0001)).toHaveLength(1);
    }
  }
});

it("每对 H100 NVL 有 3 只独立桥，每只两端均接触对应的金手指", async () => {
  const a = await model("h100-nvl-pcie");
  const fingers = a.pieces("gpu", "brass").filter((p) => near(p.size.x, 0.056) && near(p.size.z, 0.016));
  const contacts = a.pieces("bridge", "brass");
  expect(fingers).toHaveLength(84);
  expect(contacts).toHaveLength(12);
  for (const f of fingers) expect(contacts.filter((c) => c.box.intersectsBox(f.box))).toHaveLength(1);
  for (const c of contacts)
    expect(
      contacts.filter(
        (p) =>
          near(p.center.x, c.center.x) &&
          near(p.center.z, c.center.z) &&
          near(Math.abs(p.center.y - c.center.y), 0.4064),
      ),
    ).toHaveLength(1);
});

it.each([42, 48])("%iU 柜四根立柱每 U 三孔，组内和跨组间距不同", async (n) => {
  const rack = await model(`cabinet-${n}u`);
  const holes = rack
    .pieces("rack", "Recess")
    .filter((p) => near(p.size.x, 0.095) && near(p.size.y, 0.095) && near(p.size.z, 0.012));
  expect(holes).toHaveLength(4 * n * 3);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const column = holes
        .filter((h) => h.center.x * sx > 0 && h.center.z * sz > 0)
        .sort((a, b) => a.center.y - b.center.y);
      expect(column).toHaveLength(n * 3);
      for (let i = 1; i < column.length; i++)
        expect(column[i].center.y - column[i - 1].center.y).toBeCloseTo(i % 3 === 0 ? 0.127 : 0.15875, 3);
    }
});

it("独立 GLB 的部件镜头和线束跟随接口所在面，950 只校验来源模组", async () => {
  const { mountPosition, panelSide, ports, rackKey, rackLeads } = await import(
    pathToFileURL(resolve("experiences/hardware/assembly-layout.js")).href
  );
  const { MODELS } = await import(pathToFileURL(resolve("experiences/hardware/model-catalog.js")).href);
  const rack42 = await model("cabinet-42u"),
    rack48 = await model("cabinet-48u");
  for (const key of Object.keys(MODELS)) {
    const data = await model(key);
    const gb = key === "gb200-nvl72";
    const front = gb || key === "atlas-800i-a3";
    expect(rackKey(key)).toBe(gb ? "cabinet-48u" : "cabinet");
    const rack = { userData: (gb ? rack48 : rack42).root.extras! };
    const shell = data.hierarchy();
    shell.traverse((part) => {
      const { kind, label, exterior } = part.userData;
      const side = panelSide(part);
      const info = `${key}: ${label}`;
      if (kind === "network") expect(side, info).toBe(front ? 1 : -1);
      if (kind === "psu") expect(side, info).toBe(-1);
      if (kind === "fans") expect(side, info).toBe(key === "atlas-800i-a3" ? -1 : 1);
      if (kind === "drives") expect(side, info).toBe(1);
      if (kind === "io" && exterior) expect(side, info).toBe(front ? 1 : -1);
      if (gb && ["nvswitch", "bus", "cooling"].includes(kind)) expect(side, info).toBe(-1);
      if (["npu", "gpu", "board", "drawer", "cpu"].includes(kind)) expect(side, info).toBe(0);
    });
    const { network, power, schematic } = ports(shell) as {
      network: Vector3[];
      power: Vector3[];
      schematic?: Vector3;
    };
    expect(network).toEqual(data.pins("network", "ports"));
    expect(power).toEqual(data.pins("psu", "inlets"));
    if (key === "ascend-950dt" || key === "ascend-950pr") {
      expect(schematic?.z).toBeLessThan(0);
      expect(network).toHaveLength(0);
      // Both GLBs donate parts only. The physical mounts and deployment
      // surfaces are tested against all four pairs on the 1OU blade below.
      continue;
    } else {
      expect(network.length).toBeGreaterThan(0);
      for (const point of network) expect(Math.sign(point.z)).toBe(front ? 1 : -1);
    }
    const { height, rackUnits, depth } = shell.userData;
    const placement: Vector3[] = [];
    for (let i = 0; i < MODELS[key].slots; i++) {
      const at = mountPosition(rack, shell, i);
      const unit = gb ? (rack.userData.computeUnits as number[])[i] - 1 : rackUnits * i;
      expect(at.y + height / 2).toBeCloseTo(
        Number(rack.userData.slotBase) + (unit + rackUnits / 2) * 0.4445,
        5,
      );
      expect(at.z + depth / 2).toBeCloseTo(Number(rack.userData.mountZ), 5);
      if (i) expect(at.y - placement[i - 1].y).toBeGreaterThanOrEqual(height - 0.0001);
      placement.push(at);
    }
    const leads = rackLeads(rack, shell, placement);
    expect(leads).toHaveLength(gb ? 0 : placement.length * (network.length ? 4 : 2));
    for (const lead of leads) {
      const [start, control] = lead.points;
      const terminals = lead.power ? power : network;
      expect(start.x).toBeCloseTo((lead.sign < 0 ? Math.min : Math.max)(...terminals.map((p) => p.x)), 5);
      expect(
        placement.some((at) => terminals.some((p) => at.clone().add(p).distanceTo(start) < 0.0001)),
      ).toBe(true);
      expect(Math.sign(control.z - start.z)).toBe(!lead.power && front ? 1 : -1);
    }
  }
});

it("两套液冷 SuperPoD 的柜型、节点槽位和供电区对照同型号资料", async () => {
  const { SUPERPODS, cabinetRow, rackDevices } = await import(
    pathToFileURL(resolve("experiences/hardware/superpod-catalog.js")).href
  );
  for (const [name, count, unit, depth, pitch] of [
    ["atlas-900-a3", 12, 47, 1150, 44.45],
    ["atlas-950", 16, 44, 1400, 48],
  ] as const) {
    const spec = SUPERPODS[name];
    expect([spec.height, spec.width, spec.depth, spec.units, spec.pitch]).toEqual([
      2250,
      600,
      depth,
      unit,
      pitch,
    ]);
    const row = cabinetRow(spec);
    expect(row.map((rack: { type: string }) => rack.type)).toEqual([
      ...Array(count / 2).fill("compute"),
      ...Array(4).fill("fabric"),
      ...Array(count / 2).fill("compute"),
    ]);
    for (let i = 0; i < row.length; i++) {
      expect(row[i].x).toBe((i - (row.length - 1) / 2) * 600);
    }
    for (const type of ["compute", "fabric"]) {
      const occupied = spec[type].flatMap(({ at, size }: { at: number; size: number }) =>
        Array.from({ length: size }, (_, i) => at + i),
      );
      expect(occupied.sort((a: number, b: number) => a - b)).toEqual(
        Array.from({ length: unit }, (_, i) => i + 1),
      );
    }
  }
  const a3 = SUPERPODS["atlas-900-a3"];
  const a5 = SUPERPODS["atlas-950"];
  type Slot = { part: string; at: number; size: number };
  const starts = (slots: Slot[], part: string, size: number) =>
    slots.filter((slot) => slot.part === part && slot.size === size).map((slot) => slot.at);
  expect(starts(a3.compute, "node", 8)).toEqual([5, 15, 23, 33]);
  expect(starts(a3.compute, "ge", 1)).toEqual([31]);
  expect(starts(a3.compute, "power", 3)).toEqual([42, 45]);
  expect(starts(a3.fabric, "lingqu", 2)).toEqual([10, 13, 15, 18, 20, 23, 25, 28, 30, 33, 35, 38, 40, 43]);
  expect(starts(a3.fabric, "power", 3)).toEqual([45]);
  expect(starts(a3.fabric, "ge", 1)).toEqual([3]);
  expect(starts(a5.compute, "cpu", 1)).toEqual([14, 15, 16, 17, 28, 29, 30, 31]);
  expect(starts(a5.compute, "npu", 1)).toEqual([18, 19, 20, 21, 23, 24, 25, 26]);
  expect(starts(a5.compute, "io", 1)).toEqual([13, 27]);
  expect(starts(a5.compute, "power", 2)).toEqual([39, 41, 43]);
  expect(starts(a5.fabric, "link", 5)).toEqual([11, 16, 21, 26]);
  expect(starts(a5.fabric, "power", 2)).toEqual([43]);
  expect(rackDevices(a3, "fabric")).toHaveLength(14);
  expect(rackDevices(a5, "fabric")).toHaveLength(4);
  expect(rackDevices(a5, "compute").map(({ slots }: { slots: Slot[] }) => slots.map(({ at }) => at))).toEqual(
    [
      [14, 18, 13],
      [15, 19, 13],
      [16, 20, 13],
      [17, 21, 13],
      [28, 23, 27],
      [29, 24, 27],
      [30, 25, 27],
      [31, 26, 27],
    ],
  );
});

// Inspect the instances that are actually drawn. At the rear, viewer-right is negative world X.
function positions(root: Object3D, finish: string, shape = "box") {
  const inst = root.getObjectByName(`cabinet-${finish}-${shape}`) as InstancedMesh;
  return Array.from({ length: inst.count }, (_, i) => {
    const mat = new Matrix4();
    inst.getMatrixAt(i, mat);
    return new Vector3().setFromMatrixPosition(mat);
  });
}

it("950 互联柜从前面维护风扇和假面板，背面每台 128 口，液冷接口在左", async () => {
  const { SUPERPODS, slotCenter } = await import(
    pathToFileURL(resolve("experiences/hardware/superpod-catalog.js")).href
  );
  const { buildBank } = await import(pathToFileURL(resolve("experiences/hardware/cabinet-bank.js")).href);
  const spec = SUPERPODS["atlas-950"];
  const { root } = buildBank(spec, { unitBox: new BoxGeometry() }, { type: "fabric", index: 0 });
  const handles = positions(root, "grip");
  expect(handles).toHaveLength(2 * (4 + 4));
  expect(handles.every((p) => p.z > 0)).toBe(true);
  // Select the rear port plane, excluding the two full-height cabinet rails.
  // WP 01 table 11-11 gives a depth of 1085 mm, mounted 50 mm behind the front.
  const rearFace = spec.depth / 2 - 50 - 1085;
  const ports = positions(root, "void").filter((p) => p.z <= rearFace && p.z >= rearFace - 6);
  expect(ports).toHaveLength(4 * 128);
  const water = positions(root, "nickel", "disk").filter((p) => p.z < 0);
  const fans = positions(root, "latch");
  for (const slot of spec.fabric) {
    if (slot.part !== "link") continue;
    const cy = slotCenter(spec, slot);
    const inDevice = (p: Vector3) => Math.abs(p.y - cy) < 119;
    const bank = ports.filter(inDevice);
    expect(bank).toHaveLength(128);
    expect(new Set(bank.map((p) => p.x)).size).toBe(16);
    expect(new Set(bank.map((p) => p.y)).size).toBe(8);
    expect(fans.filter(inDevice)).toHaveLength(6);
    const leftEdge = Math.max(...bank.map((p) => p.x));
    expect(water.filter(inDevice)).toHaveLength(2);
    expect(water.filter(inDevice).every((p) => p.x > leftEdge)).toBe(true);
  }
});

it("900 A3 计算节点的 8 个参数面口集中于背面右上方 PIC8，其余 56 口属于灵衢", async () => {
  const { SUPERPODS, slotCenter } = await import(
    pathToFileURL(resolve("experiences/hardware/superpod-catalog.js")).href
  );
  const { buildBank } = await import(pathToFileURL(resolve("experiences/hardware/cabinet-bank.js")).href);
  const spec = SUPERPODS["atlas-900-a3"];
  const { root } = buildBank(spec, { unitBox: new BoxGeometry() }, { type: "compute", index: 0 });
  const sockets = positions(root, "nickel").filter((p) => p.z < 0);
  const parameter = positions(root, "ferrule").filter((p) => p.z < 0);
  expect(sockets).toHaveLength(4 * 64);
  expect(parameter).toHaveLength(4 * 8);
  for (const slot of spec.compute) {
    if (slot.part !== "node") continue;
    const cy = slotCenter(spec, slot);
    const inNode = (p: Vector3) => Math.abs(p.y - cy) < 176.4;
    const rear = sockets.filter(inNode);
    const right = Math.min(...rear.map((p) => p.x));
    const pic8 = rear.filter((p) => p.x === right && p.y > cy);
    const xy = (p: Vector3) => [p.x, p.y];
    expect(pic8).toHaveLength(8);
    expect(rear.length - pic8.length).toBe(56);
    expect(parameter.filter(inNode).map(xy)).toEqual(pic8.map(xy));
  }
});

it("A3 384 超节点的每台服务器独占 56 个灵衢光口，每个平面 8 台设备各接收 48 路", async () => {
  const { a3FabricLayout } = await import(
    pathToFileURL(resolve("experiences/hardware/a3-supernode.js")).href
  );
  const server = await model("atlas-800i-a3");
  const layout = a3FabricLayout(server.hierarchy(), (await model("cabinet-42u")).hierarchy());
  expect(layout.nodes).toHaveLength(48);
  expect(layout.nodes.length * server.by("npu").length).toBe(384);
  expect(layout.switches).toHaveLength(56);
  expect(layout.sockets).toHaveLength(48);
  // Logical interconnect planes must not become floating towers of switches.
  expect(new Set(layout.nodes.map((v: Vector3) => v.x)).size).toBe(16);
  expect(new Set(layout.switches.map((v: Vector3) => v.x)).size).toBe(4);
  for (const v of [...layout.nodes, ...layout.switches]) {
    expect(v.y).toBeGreaterThan(0);
    expect(v.y).toBeLessThan(20);
  }
  // White paper 07, figs. 1-3 and 4-2. One row over two close rows,
  // with both power modules stacked on the same side behind the panel.
  const rows = layout.sockets.filter((p: Vector3) => near(p.x, layout.sockets[0].x));
  expect(rows).toHaveLength(3);
  expect(rows[0].y - rows[1].y).toBeGreaterThan(rows[1].y - rows[2].y);
  expect(layout.switchRear.fans).toHaveLength(4);
  const [top, bottom] = layout.switchRear.power;
  expect(top.x).toBe(bottom.x);
  expect(top.y).toBeGreaterThan(bottom.y);
  expect(top.x).toBeLessThan(layout.switchRear.fans[0].x);
  expect(layout.switchRear.management.x).toBeGreaterThan(layout.switchRear.fans[3].x);
  expect(layout.fabric).toEqual(server.pins("network", "fabricPorts"));
  const key = (p: Vector3) =>
    p
      .toArray()
      .map((x) => x.toFixed(5))
      .join(",");
  const fabric = new Set(layout.fabric.map(key));
  const destinations = new Set<string>();
  for (const p of layout.roce) expect(fabric.has(key(p))).toBe(false);
  for (const [i, node] of layout.nodes.entries()) {
    const sources = new Set<string>();
    for (let plane = 0; plane < 7; plane++) {
      const links = layout.links(i, plane);
      expect(links).toHaveLength(8);
      for (const [j, { start, end }] of links.entries()) {
        sources.add(key(start.clone().sub(node)));
        const device = layout.switches[plane * 8 + j];
        expect(key(end.clone().sub(device))).toBe(key(layout.sockets[i]));
        destinations.add(key(end));
      }
    }
    expect(sources).toEqual(fabric);
  }
  expect(destinations.size).toBe(48 * 56);
});

it("共用冷板从部署摊平状态还原，选中一对上下对开，另一对和源模型不动", async () => {
  const { buildPlateFocus } = await import(pathToFileURL(resolve("experiences/hardware/part-focus.js")).href);
  const { configure, restorePart } = await import(
    pathToFileURL(resolve("experiences/hardware/level-builders.js")).href
  );
  const { unfoldDrawers } = await import(
    pathToFileURL(resolve("experiences/hardware/assembly-layout.js")).href
  );
  const server = (await model("atlas-800i-a3")).hierarchy(true);
  configure(server);
  unfoldDrawers(server, false, 0.65);
  const poses = () => {
    const list: number[][] = [];
    server.updateMatrixWorld(true);
    server.traverse((o) => list.push(o.matrixWorld.toArray()));
    return list;
  };
  const initial = poses();
  for (const [drawer, expected] of [
    [
      "A1",
      [
        [3, 4],
        [7, 8],
      ],
    ],
    [
      "A2",
      [
        [1, 2],
        [5, 6],
      ],
    ],
  ] as const) {
    const d = server.children.find((o) => o.userData.drawer === drawer)!;
    const cooler = d.children.find((o) => o.userData.kind === "cooling")!;
    const board = d.children.find((o) => o.userData.kind === "board")!;
    const lower = board.children.find((o) => o.userData.acu === expected[1][1])!;
    const focus = cooler.clone();
    focus.position.set(0, 0, 0);
    const state = buildPlateFocus(cooler, focus, lower, restorePart, new LineDashedMaterial());
    expect(state.source).toBe(lower);
    for (const i of [1, 0]) {
      state.choose(i);
      const [up, down] = state.selected.members;
      expect([up.source.userData.acu, down.source.userData.acu]).toEqual(expected[i]);
      const other = state.pairs[1 - i].members;
      state.position(0);
      // A cloned drawer still has its old matrixWorld until the scene is updated.
      focus.updateWorldMatrix(true, true);
      const top = new Box3().setFromObject(up.module).min.y;
      const bottom = new Box3().setFromObject(down.module).max.y;
      const thickness = cooler.userData.plateSize[1];
      expect(top).toBeCloseTo(thickness / 2, 2);
      expect(bottom).toBeCloseTo(-thickness / 2, 2);
      expect(Math.abs(up.module.quaternion.z)).toBeCloseTo(1);
      expect(down.module.quaternion.z).toBe(0);
      state.position(1);
      expect(up.module.position.y - up.home.y).toBeGreaterThan(0.5);
      expect(up.module.position.y - up.home.y).toBeCloseTo(down.home.y - down.module.position.y, 6);
      for (const member of other) expect(member.module.position).toEqual(member.home);
      state.choose(-1);
      state.position(1);
      for (const member of [...other, up, down]) expect(member.module.visible).toBe(false);
    }
  }
  expect(poses()).toEqual(initial);
});

it("盘托和受挡的后置部件沿导轨平移，分层前 PCIe 卡与桥先退离插座", async () => {
  const { offsetPart } = await import(pathToFileURL(resolve("experiences/hardware/level-builders.js")).href);
  const cases = [
    ["atlas-800t-a2", "drives", "network"],
    ["atlas-800-3000", "psu"],
    ["ascend-950pr", "drives"],
    ["ascend-950dt", "drives"],
    ["dgx-b200", "drives"],
    ["h100-nvl-pcie", "drives", "psu"],
  ];
  for (const [name, ...kinds] of cases) {
    const data = await model(name);
    for (const kind of kinds) {
      const position = new Vector3();
      offsetPart({ userData: data.by(kind)[0].extras, position }, 0.5);
      expect(position.y, name).toBe(0);
      expect(Math.sign(position.z)).toBe(kind === "drives" ? 1 : -1);
    }
    if (name !== "atlas-800-3000" && name !== "h100-nvl-pcie") continue;
    const parts = [...data.by("npu"), ...data.by("gpu"), ...data.by("bridge")];
    expect(parts.length).toBe(name === "h100-nvl-pcie" ? 6 : 4);
    for (const part of parts) {
      const position = new Vector3();
      offsetPart({ userData: part.extras, position }, 0.2);
      // The deepest card contact is 3.63 mm inside a side-facing socket.
      expect(position.x).toBeGreaterThan(part.extras?.kind === "bridge" ? 0.2 : 0.037);
      expect(position.y).toBe(0);
      const end = new Vector3();
      offsetPart({ userData: part.extras, position: end }, 1);
      expect(end.x).toBe(position.x);
      expect(end.y).toBeGreaterThan(0.3);
    }
  }
});

it.each([
  ["h100-nvl-pcie", "gpu"],
  ["atlas-800-3000", "npu"],
])("%s 的板长与板高包含 PCIe 插接边，NVL 的 12V-2x6 位于卡尾", async (key, kind) => {
  const data = await model(key);
  const boards = data.pieces(kind, "PCB");
  for (const { at } of data.positions(kind)) {
    const outline = new Box3();
    for (const island of boards) {
      if (Math.abs(island.center.x - at.x) < 0.7 && Math.abs(island.center.y - at.y) < 0.09)
        outline.union(island.box);
    }
    const mm = outline.getSize(new Vector3()).multiplyScalar(100);
    expect(mm.z).toBeCloseTo(266.7, 1);
    expect(mm.x).toBeCloseTo(111.15, 1);
  }
  if (key === "h100-nvl-pcie") {
    const pins = data.pieces(kind, "brass").filter((p) => p.center.z > -1.5 && p.size.z < 0.02);
    expect(pins).toHaveLength(4 * 16);
    const h100 = await model("dgx-h100");
    expect(h100.dimensions().y).toBeCloseTo(14 * 25.4, 1);
  }
});

it("A3 的 7 个总线交换芯片、4 个 CDR 与 3 个转接模组对应 07 版白皮书 6.6、6.7", async () => {
  const a = await model("atlas-800i-a3");
  expect(a.pieces("network", "Copper")).toHaveLength(7);
  const cdr = a.pieces("network", "Charcoal").filter((p) => near(p.size.z, 0.42) && near(p.size.y, 0.51));
  expect(cdr).toHaveLength(4);
  expect(cdr.every((p) => p.center.y > 2.19 && p.center.x > -0.2)).toBe(true);
  const frames = a.by("riser").sort((l, r) => l.translation![1] - r.translation![1]);
  expect(frames.map((r) => r.extras?.activeSlots)).toEqual([[1, 2], [3, 4], [5]]);
  expect(a.pieces("riser", "PCB")).toHaveLength(3);
  expect(a.pieces("riser", "Porcelain")).toHaveLength(6);
  const io = a.pieces("io", "Recess");
  expect(io.filter((p) => near(p.size.x, 0.115))).toHaveLength(4);
  expect(io.filter((p) => near(p.size.x, 0.135))).toHaveLength(2);
});

it("800I 组网沿用 42U 原机柜与单柜装机变换，48 台服务器的外部网格都取自同一 GLB", async () => {
  const { a3FabricLayout, populateA3Row } = await import(
    pathToFileURL(resolve("experiences/hardware/a3-supernode.js")).href
  );
  const { populateRack } = await import(
    pathToFileURL(resolve("experiences/hardware/assembly-layout.js")).href
  );
  const server = (await model("atlas-800i-a3")).hierarchy(true);
  const rack = (await model("cabinet-42u")).hierarchy(true);
  const layout = a3FabricLayout(server, rack);
  const row = populateA3Row(rack, server, layout);
  const one = populateRack(rack, server, 3);
  const frames = row.getObjectByName("42U cabinets")!;
  const trays = row.getObjectByName("10U servers")!;
  expect(frames.children.length).toBeGreaterThan(0);
  expect(trays.children).toHaveLength(one.group.children.length);
  for (const frame of frames.children as InstancedMesh[]) {
    expect(frame.count).toBe(20);
    expect(rack.children.some((c) => c instanceof Mesh && c.geometry === frame.geometry)).toBe(true);
  }
  const single = new Matrix4(),
    whole = new Matrix4();
  for (const [id, tray] of (trays.children as InstancedMesh[]).entries()) {
    const original = one.group.children[id] as InstancedMesh;
    expect(tray.geometry).toBe(original.geometry);
    expect(tray.material).toBe(original.material);
    expect(tray.count).toBe(48);
    for (let i = 0; i < 48; i++) {
      original.getMatrixAt(i % 3, single);
      tray.getMatrixAt(i, whole);
      single.elements[12] += layout.nodes[i].x;
      if (single.elements.some((x, index) => Math.abs(x - whole.elements[index]) > 0.00001))
        throw Error(`未对齐的服务器 ${i + 1}`);
    }
  }
});

function allParts(root: Object3D, kind: string) {
  const result: Object3D[] = [];
  root.traverse((o) => {
    if (o.userData.kind === kind) result.push(o);
  });
  return result;
}

// Compare the actual drawn instances, not just the BOM. The two systems
// use mm inside a rack and dm on the service bench.
function panelInstances(root: Object3D, scale: number, offset: Vector3) {
  root.updateMatrixWorld(true);
  const values = new Set<string>();
  root.traverse((o) => {
    if (!o.name.startsWith("cabinet-")) return;
    const mesh = o as InstancedMesh;
    const local = new Matrix4();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, local);
      local.premultiply(mesh.matrixWorld);
      const p = new Vector3().setFromMatrixPosition(local).multiplyScalar(scale).add(offset);
      const size = new Vector3().setFromMatrixScale(local).multiplyScalar(scale);
      values.add(
        `${mesh.name} ${[...p.toArray(), ...size.toArray()].map((n) => Math.round(n * 1000)).join(" ")}`,
      );
    }
  });
  return values;
}

for (const [asset, variant] of [
  ["ascend-950dt", "950dt"],
  ["ascend-950pr", "950pr"],
] as const) {
  it(`${variant} 的八个 Rank 锚点逐一跟随 1OU 刀片的 IHS 中心，不抬高单独一组`, async () => {
    const hardware = (file: string) => import(pathToFileURL(resolve("experiences/hardware", file)).href);
    const { buildPodComputer } = await hardware("pod-computer.js");
    const { SUPERPODS } = await hardware("superpod-catalog.js");
    const { configure, createLevelBuilders } = await hardware("level-builders.js");
    const { resolveDeviceAnchor } = await hardware("device-anchors.js");
    const spec = { ...SUPERPODS["atlas-950"], componentModel: asset };
    const resources = { unitBox: new BoxGeometry() };
    const blade = configure(buildPodComputer(spec, (await model(asset)).hierarchy(true), resources));
    expect(blade.userData).toMatchObject({
      height: 0.465,
      width: 5.3,
      depth: 7.8,
      powerDepth: 9.65,
      rackUnits: 1,
    });
    const modules = allParts(blade, "npu");
    expect(modules.map((o) => o.userData.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const ctx = {
      server: blade,
      level: 2,
      opts: {},
      resources,
      currentModel: asset,
      parts: modules,
      isDeployOverlayActive: () => true,
      runtime: { isolateBoard: () => {}, overlayBoard: () => modules[0].parent },
    };
    const builders = createLevelBuilders(ctx);
    for (const ratio of [0, 0.45, 1, 0]) {
      builders.positionServer(ratio);
      blade.updateMatrixWorld(true);
      expect(allParts(blade, "cooler").filter((o) => o.visible)).toHaveLength(0);
      const centers = new Set<string>();
      for (const [slot, unit] of modules.entries()) {
        expect(unit.userData.variant).toBe(variant);
        const ihs = allParts(unit, "ihs")[0];
        const top = new Box3().setFromObject(ihs).max.y - unit.getWorldPosition(new Vector3()).y;
        const anchor = resolveDeviceAnchor(asset, slot, 0, top, { ihs: ihs.position });
        const world = unit.localToWorld(new Vector3(...anchor.allocationSurface.center));
        const cover = ihs.getWorldPosition(new Vector3());
        expect(world.x).toBeCloseTo(cover.x, 6);
        expect(world.z).toBeCloseTo(cover.z, 6);
        expect(world.y).toBeCloseTo(unit.getWorldPosition(new Vector3()).y + top + 0.016, 6);
        expect(unit.parent!.position.y).toBeCloseTo(0.14 + (slot < 4 ? 0.74 : 0.44) * ratio, 6);
        centers.add(world.toArray().join(","));
      }
      expect(centers.size).toBe(8);
    }
  });
}

it.each([
  ["atlas-900-a3", "lingqu", 48, 4],
  ["atlas-950", "link", 128, 6],
] as const)(
  "%s 柜内与独立交换机逐实例同面板，端口、主板、散热与供电独立拆解",
  async (key, kind, count, fans) => {
    const hardware = (file: string) => import(pathToFileURL(resolve("experiences/hardware", file)).href);
    const { SUPERPODS, slotCenter } = await hardware("superpod-catalog.js");
    const { buildBank, faceDepth, envelopes } = await hardware("cabinet-bank.js");
    const { buildPodFabric, fabricCallouts } = await hardware("pod-fabric.js");
    const spec = SUPERPODS[key];
    const resources = { unitBox: new BoxGeometry() };
    const rack = buildBank(spec, resources, { type: "fabric", index: 3 });
    const device = buildPodFabric(
      spec,
      (await model(spec.componentModel)).hierarchy(true),
      resources,
    ) as Object3D;
    expect(device.userData).toMatchObject({
      bladeType: kind,
      switchCount: 2,
      portCount: count,
      fanCount: fans,
    });
    const [height, width, depth] = envelopes[kind];
    expect([device.userData.height, device.userData.width, device.userData.depth]).toEqual([
      height / 100,
      width / 100,
      depth / 100,
    ]);
    const shell = panelInstances(rack.root, 1, new Vector3());
    for (const slot of spec.fabric.filter((s: { part: string }) => s.part === kind)) {
      const origin = new Vector3(0, slotCenter(spec, slot) - height / 2, faceDepth(spec) - depth / 2);
      const installed = panelInstances(device, 100, origin);
      expect(installed.size).toBeGreaterThan(count * 3);
      expect([...installed].filter((x) => !shell.has(x))).toEqual([]);
    }
    const ports = allParts(device, "network")[0].userData.ports as number[][];
    expect(ports).toHaveLength(count);
    expect(new Set(ports.map(([x]) => x)).size).toBe(16);
    expect(new Set(ports.map(([, y]) => y)).size).toBe(count / 16);
    const kinds = ["board", "bus", "cooling", "fans", "management", "network", "power", "switch"];
    const pins = fabricCallouts(device.children) as { anchor: Object3D; jump: { part: Object3D } }[];
    expect(pins.map((p) => p.anchor.userData.kind).sort()).toEqual(kinds);
    for (const pin of pins) {
      expect(pin.jump.part).toBe(pin.anchor);
      expect(pin.anchor.userData.travel.some(Boolean)).toBe(true);
    }
  },
);

for (const [key, asset, variant, part] of [
  ["atlas-900-a3", "atlas-800i-a3", "a3_dual", "node"],
  ["atlas-950", "ascend-950dt", "950dt", "npu"],
] as const) {
  it(`${key} 抽出设备与柜位同尺寸同面板，原模组几何复用到芯片，独立机型保持不变`, async () => {
    const { buildPodComputer } = await import(
      pathToFileURL(resolve("experiences/hardware/pod-computer.js")).href
    );
    const { buildBank, faceDepth, envelopes } = await import(
      pathToFileURL(resolve("experiences/hardware/cabinet-bank.js")).href
    );
    const { SUPERPODS, slotCenter } = await import(
      pathToFileURL(resolve("experiences/hardware/superpod-catalog.js")).href
    );
    const { configure } = await import(pathToFileURL(resolve("experiences/hardware/level-builders.js")).href);
    const spec = SUPERPODS[key];
    expect(spec.componentModel).toBe(asset);
    const donor = (await model(asset)).hierarchy(true);
    const source = allParts(donor, "npu");
    const before = source.map((o) => [
      o.name,
      o.position.toArray(),
      o.quaternion.toArray(),
      o.children.length,
      JSON.stringify(o.userData),
    ]);
    const resources = { unitBox: new BoxGeometry() };
    const computer = configure(buildPodComputer(spec, donor, resources)) as Object3D;
    const { root } = buildBank(spec, resources, { type: "compute", index: 0 });
    const shell = panelInstances(root, 1, new Vector3());
    const [height, width, depth] = envelopes[part];
    expect([height, width, depth]).toEqual(part === "node" ? [352.8, 536, 900] : [46.5, 530, 780]);
    const slots = spec.compute.filter((s: { part: string }) => s.part === part);
    const size = new Box3().setFromObject(computer).getSize(new Vector3()).multiplyScalar(100);
    expect(size.x).toBeCloseTo(width, 1);
    expect(size.y).toBeCloseTo(height, 1);
    for (const slot of slots) {
      const delta = new Vector3(0, slotCenter(spec, slot) - height / 2, faceDepth(spec) - depth / 2);
      const surfaces = panelInstances(computer, 100, delta);
      expect(surfaces.size).toBeGreaterThan(part === "node" ? 500 : 30);
      expect([...surfaces].filter((entry) => !shell.has(entry))).toEqual([]);
    }
    const modules = allParts(computer, "npu");
    expect(modules).toHaveLength(8);
    expect(slots.length * spec.wings * 2 * modules.length).toBe(part === "node" ? 384 : 1024);
    for (const unit of modules) {
      const id = unit.userData.module;
      const original = source.find((o) => o.name.endsWith(`_npu${id - 1}`))!;
      expect(unit.userData.variant).toBe(variant);
      expect(unit).not.toBe(original);
      expect(unit.scale.toArray()).toEqual([1, 1, 1]);
      for (const mesh of unit.children.filter((o): o is Mesh => o instanceof Mesh)) {
        expect(
          original.children.some(
            (c) => c instanceof Mesh && c.geometry === mesh.geometry && c.material === mesh.material,
          ),
        ).toBe(true);
      }
      expect(allParts(unit, "cooler")).toHaveLength(0);
      expect(allParts(unit, "ihs")).toHaveLength(1);
    }
    if (part === "node") {
      const byDrawer = allParts(computer, "drawer").sort((a, b) => b.position.y - a.position.y);
      expect(byDrawer.map((o) => o.userData.drawer)).toEqual(["A2", "A1", "K"]);
      expect(allParts(computer, "cpu")).toHaveLength(4);
      expect(allParts(computer, "host")).toHaveLength(2);
      expect(allParts(computer, "cooling")).toHaveLength(2);
      for (const [j, drawer] of byDrawer.slice(0, 2).entries()) {
        const set = allParts(drawer, "npu").sort((a, b) => a.userData.slot - b.userData.slot);
        expect(set.map((o) => o.userData.acu)).toEqual(j === 0 ? [1, 2, 5, 6] : [3, 4, 7, 8]);
        for (const [slot, o] of set.entries()) {
          expect(Math.sign(o.position.x)).toBe(slot < 2 ? 1 : -1);
          expect(Math.sign(o.position.y)).toBe(slot % 2 ? -1 : 1);
          const face = new Vector3(0, 1, 0).applyQuaternion(o.quaternion);
          expect(face.y).toBe(slot % 2 ? 1 : -1);
          const ihs = new Box3().setFromObject(allParts(o, "ihs")[0]);
          const clearance = slot % 2 ? drawer.position.y - ihs.max.y : ihs.min.y - drawer.position.y;
          expect(clearance).toBeCloseTo(0.071, 2);
        }
      }
    } else {
      expect(modules.map((o) => o.userData.slot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect(allParts(computer, "cpu")).toHaveLength(0);
      expect(allParts(computer, "management")).toHaveLength(1);
      expect(computer.userData.powerDepth).toBe(9.65);
      expect(size.z).toBeGreaterThanOrEqual(965);
      const groups = allParts(computer, "board");
      expect(groups).toHaveLength(4);
      for (const group of groups) {
        const plate = allParts(group, "cooler");
        expect(plate).toHaveLength(1);
        expect(allParts(group, "npu")).toHaveLength(2);
        const bounds = new Box3().setFromObject(plate[0]);
        for (const ihs of allParts(group, "ihs")) {
          const chip = new Box3().setFromObject(ihs);
          expect(chip.max.x).toBeLessThan(bounds.max.x);
          expect(chip.min.x).toBeGreaterThan(bounds.min.x);
          expect(bounds.min.y - chip.max.y).toBeCloseTo(0, 2);
        }
      }
    }
    expect(
      source.map((o) => [
        o.name,
        o.position.toArray(),
        o.quaternion.toArray(),
        o.children.length,
        JSON.stringify(o.userData),
      ]),
    ).toEqual(before);
  });
}

it("950 CPU 刀片用独立的双路鲲鹏基础板，复用封装，所有 8 个柜位都能对上前面板", async () => {
  const { buildPodComputer } = await import(
    pathToFileURL(resolve("experiences/hardware/pod-computer.js")).href
  );
  const { buildBank, faceDepth, envelopes } = await import(
    pathToFileURL(resolve("experiences/hardware/cabinet-bank.js")).href
  );
  const { SUPERPODS, slotCenter } = await import(
    pathToFileURL(resolve("experiences/hardware/superpod-catalog.js")).href
  );
  const spec = SUPERPODS["atlas-950"];
  const template = (await model("ascend-950dt")).hierarchy(true);
  const resources = { unitBox: new BoxGeometry() };
  const cpu = buildPodComputer(spec, template, resources, "cpu") as Object3D;
  const chips = allParts(cpu, "cpu");
  expect(chips.map((c) => c.userData.label)).toEqual(["CPU0 · 鲲鹏 950", "CPU1 · 鲲鹏 950"]);
  expect(allParts(cpu, "npu")).toHaveLength(0);
  expect(allParts(cpu, "cooler")).toHaveLength(0);
  expect(allParts(cpu, "host")).toHaveLength(1);
  expect(allParts(cpu, "cooling")).toHaveLength(1);
  expect(allParts(cpu, "dimm")).toHaveLength(2);
  expect(cpu.userData).toMatchObject({
    rackUnits: 1,
    dimmSlots: 24,
    driveCount: 4,
    fanCount: 6,
    acceleratorCount: 0,
  });
  const original = allParts(template, "cpu");
  expect(original).toHaveLength(4);
  for (const [i, unit] of chips.entries()) {
    const mesh = unit.children.find((o): o is Mesh => o instanceof Mesh)!;
    expect(original[i].children.some((c) => c instanceof Mesh && c.geometry === mesh.geometry)).toBe(true);
    expect(allParts(original[i], "cooler")).toHaveLength(1);
  }
  const bounds = new Box3().setFromObject(cpu).getSize(new Vector3()).multiplyScalar(100);
  expect(bounds.x).toBeCloseTo(530, 1);
  expect(bounds.y).toBeCloseTo(46.5, 1);
  const { root } = buildBank(spec, resources, { type: "compute", index: 15 });
  const panels = panelInstances(root, 1, new Vector3());
  const [height, , depth] = envelopes.cpu;
  const slots = spec.compute.filter((s: { part: string }) => s.part === "cpu");
  expect(slots).toHaveLength(8);
  for (const slot of slots) {
    const delta = new Vector3(0, slotCenter(spec, slot) - height / 2, faceDepth(spec) - depth / 2);
    const surfaces = panelInstances(cpu, 100, delta);
    expect(surfaces.size).toBeGreaterThan(70);
    expect([...surfaces].filter((e) => !panels.has(e))).toEqual([]);
  }
});

it("从原柜位抽出机框时只移走目标，按原位置起步，先越过柜面再横移", async () => {
  const { beginExtraction } = await import(
    pathToFileURL(resolve("experiences/hardware/pod-extraction.js")).href
  );
  const { buildSuperpod } = await import(pathToFileURL(resolve("experiences/hardware/superpod.js")).href);
  const { buildPodComputer } = await import(
    pathToFileURL(resolve("experiences/hardware/pod-computer.js")).href
  );
  const { SUPERPODS } = await import(pathToFileURL(resolve("experiences/hardware/superpod-catalog.js")).href);
  const { faceDepth } = await import(pathToFileURL(resolve("experiences/hardware/cabinet-bank.js")).href);
  const resources = { unitBox: new BoxGeometry() };
  for (const [key, blade, index] of [
    ["atlas-900-a3", "node", 2],
    ["atlas-950", "cpu", 4],
    ["atlas-950", "npu", 4],
  ] as const) {
    const spec = SUPERPODS[key];
    const template = (await model(spec.componentModel)).hierarchy(true);
    const server = buildPodComputer(spec, template, resources, blade) as Object3D;
    server.position.y = 0.23;
    const host = new Object3D();
    host.add(server);
    const pod = buildSuperpod(spec, resources, { type: "compute", index: 1 });
    const before = panelInstances(pod.root, 1 / 0.007, new Vector3());
    const motion = beginExtraction(pod, index, server, 26);
    motion.pose(host, 0);
    host.updateMatrixWorld(true);
    const surfaces = panelInstances(server, 1 / 0.007, new Vector3());
    const others = panelInstances(pod.root, 1 / 0.007, new Vector3());
    expect([...surfaces].filter((k) => !before.has(k) || others.has(k))).toEqual([]);
    expect([...before].filter((k) => !surfaces.has(k) && !others.has(k))).toHaveLength(1);
    motion.pose(host, 0.56);
    host.updateMatrixWorld(true);
    const back = new Box3().setFromObject(server).min.z;
    const front = pod.root.localToWorld(new Vector3(0, 0, faceDepth(spec))).z;
    expect(back).toBeGreaterThan(front);
    expect(pod.root.position.x).toBe(0);
    motion.pose(host, 1);
    expect(host.scale.toArray()).toEqual([1, 1, 1]);
    expect(host.position.length()).toBe(0);
    expect(server.position.toArray()).toEqual([0, 0.23, 0]);
    motion.dispose();
    expect(pod.root.children).toHaveLength(0);
  }
});

it.each([
  ["atlas-800i-a3", "lingqu", 14],
  ["atlas-900-a3", "lingqu", 14],
  ["atlas-950", "link", 4],
] as const)("%s 总线柜逐槽正背面均可直接抽出，复核链接精确定位末柜末台", async (key, blade, count) => {
  const { SUPERPODS, A3_EXAMPLE, podLocation } = await import(
    pathToFileURL(resolve("experiences/hardware/superpod-catalog.js")).href
  );
  const { buildSuperpod } = await import(pathToFileURL(resolve("experiences/hardware/superpod.js")).href);
  const spec = SUPERPODS[key] ?? A3_EXAMPLE;
  const selected = { type: "fabric", index: 3 };
  const pod = buildSuperpod(spec, { unitBox: new BoxGeometry() }, selected);
  expect(pod.devices).toHaveLength(count);
  for (let i = 0; i < 2 * count; i++) {
    const hit = pod.pick({ object: pod.pickTargets[0], instanceId: i });
    expect(hit).toMatchObject({ device: Math.floor(i / 2), blade, extract: true });
  }
  const params = new URLSearchParams(`rackView=fabric&rack=4&device=${count}&level=2`);
  expect(podLocation(key, params)).toMatchObject({ selected, index: count - 1, blade, level: 2 });
});

it("超节点单柜代理体按真实安装深度拾取：950 斜视上缘不串刀片、背面识别竖插互联刀片、900 A3 背面可直接抽出节点", async () => {
  const { Raycaster } = await import("three");
  const { buildSuperpod } = await import(pathToFileURL(resolve("experiences/hardware/superpod.js")).href);
  const { SUPERPODS, slotCenter } = await import(
    pathToFileURL(resolve("experiences/hardware/superpod-catalog.js")).href
  );
  const { faceDepth, rearDepth } = await import(
    pathToFileURL(resolve("experiences/hardware/cabinet-bank.js")).href
  );
  const resources = { unitBox: new BoxGeometry(), deployMats: { weight: new MeshBasicMaterial() } };

  // 1. Atlas 950 oblique ray aimed at upper edge of 23 OU (Logical Node 5 NPU blade, index 4)
  const spec950 = SUPERPODS["atlas-950"];
  const pod950 = buildSuperpod(spec950, resources, { type: "compute", index: 15 });
  pod950.root.updateMatrixWorld(true);
  const slot23 = { part: "npu", at: 23, size: 1 };
  const target23Upper = pod950.root.localToWorld(
    new Vector3(0, slotCenter(spec950, slot23) + spec950.pitch * 0.36, faceDepth(spec950)),
  );
  const camFrontOblique = pod950.root.localToWorld(new Vector3(680, 2550, 3200));
  const ray = new Raycaster(camFrontOblique, target23Upper.clone().sub(camFrontOblique).normalize());
  const hit950Front = ray.intersectObjects(pod950.pickTargets, false)[0];
  const pick950Front = pod950.pick(hit950Front);
  expect(pick950Front).toMatchObject({ device: 4, blade: "npu", extract: true });

  // 2. Atlas 950 rear ray hits vertical rear LingQu interconnect blade rather than front horizontal blades
  const target950Rear = pod950.root.localToWorld(
    new Vector3(-45, spec950.height / 2, rearDepth(spec950, "compute", "npu")),
  );
  const camRear = pod950.root.localToWorld(new Vector3(-200, spec950.height / 2 + 180, -3400));
  ray.set(camRear, target950Rear.clone().sub(camRear).normalize());
  const pick950Rear = pod950.pick(ray.intersectObjects(pod950.pickTargets, false)[0]);
  expect(pick950Rear?.rearInterconnect).toBe(2);

  // 3. Atlas 900 A3 rear ray onto 33–40 U PIC panel picks Compute Node 4 (index 3) with extract:true
  const spec900 = SUPERPODS["atlas-900-a3"];
  const pod900 = buildSuperpod(spec900, resources, { type: "compute", index: 11 });
  pod900.root.updateMatrixWorld(true);
  const slot33 = { part: "node", at: 33, size: 8 };
  const target900Rear = pod900.root.localToWorld(
    new Vector3(0, slotCenter(spec900, slot33), rearDepth(spec900, "compute", "node")),
  );
  const cam900Rear = pod900.root.localToWorld(new Vector3(-240, 1800, -3200));
  ray.set(cam900Rear, target900Rear.clone().sub(cam900Rear).normalize());
  const pick900Rear = pod900.pick(ray.intersectObjects(pod900.pickTargets, false)[0]);
  expect(pick900Rear).toMatchObject({ device: 3, blade: "node", extract: true });

  // 4. Negative occlusion probes + steep-overhead 24 OU handle probe:
  // solid side cabinet plate, 22 OU cable guide, and rear rail never falsely pick NPU blades;
  // hitting 24 OU's protruding front handle from steep overhead picks 24 OU (device 5) rather than 23 OU!
  const pickWithOcclusion = (pod: ReturnType<typeof buildSuperpod>) => {
    const firstOpaque = ray.intersectObjects(pod.opaqueTargets ?? [], false)[0];
    if (firstOpaque) {
      const direct = pod.pickOpaquePoint?.(firstOpaque.point);
      if (direct?.blocked) return null;
      if (direct) return direct;
    }
    const maxDist = firstOpaque ? firstOpaque.distance + (pod.opaqueOcclusionPadding ?? 0.26) : Infinity;
    for (const hit of ray.intersectObjects(pod.pickTargets, false)) {
      if (hit.distance > maxDist) break;
      const picked = pod.pick(hit);
      if (picked) return picked;
    }
    return null;
  };
  const camSteepHandle = pod950.root.localToWorld(new Vector3(500, 4400, 2950));
  const handle24Pt = pod950.root.localToWorld(new Vector3(50, 1192, 676.5));
  ray.set(camSteepHandle, handle24Pt.clone().sub(camSteepHandle).normalize());
  expect(pickWithOcclusion(pod950)).toMatchObject({ device: 5, blade: "npu", extract: true });

  const camIso = pod950.root.localToWorld(new Vector3(950, 1450, 3100));
  // Solid right cabinet wall at [300, 1245, 400]
  const rightWallPt = pod950.root.localToWorld(new Vector3(300, 1245, 400));
  ray.set(camIso, rightWallPt.clone().sub(camIso).normalize());
  expect(pickWithOcclusion(pod950)).toBeNull();
  // 22 OU horizontal cable guide front face
  const guide22Pt = pod950.root.localToWorld(
    new Vector3(0, slotCenter(spec950, { part: "guide", at: 22, size: 1 }), faceDepth(spec950) + 6),
  );
  ray.set(camIso, guide22Pt.clone().sub(camIso).normalize());
  expect(pickWithOcclusion(pod950)).toBeNull();
  // Rear structural rail at [283, 1245, -674]
  const rearRailPt = pod950.root.localToWorld(new Vector3(283, 1245, -674));
  ray.set(camRear, rearRailPt.clone().sub(camRear).normalize());
  expect(pickWithOcclusion(pod950)).toBeNull();

  // 5. 800I A3 · 384 SuperPoD row & single 42U cabinet: all 48 server centers and all 56 switch centers win,
  // while oblique rays hitting solid cabinet side walls do not X-ray into interior servers!
  const { a3FabricLayout, buildA3Cabinet, buildA3Supernode } = await import(
    pathToFileURL(resolve("experiences/hardware/a3-supernode.js")).href
  );
  const serverA3 = (await model("atlas-800i-a3")).hierarchy(true);
  const rack42 = (await model("cabinet-42u")).hierarchy(true);
  const layoutA3 = a3FabricLayout(serverA3, rack42);
  const a3Res = {
    unitBox: new BoxGeometry(),
    rackMats: {
      dark: new MeshBasicMaterial(),
      steel: new MeshBasicMaterial(),
      copper: new MeshBasicMaterial(),
      slate: new MeshBasicMaterial(),
    },
    deployMats: { weight: new MeshBasicMaterial(), dpArc: new MeshBasicMaterial() },
  };
  const podA3 = buildA3Supernode(serverA3, rack42, a3Res);
  podA3.root.updateMatrixWorld(true);
  interface PodPickResult {
    blocked?: boolean;
    node?: number;
    plane?: number;
    extract?: boolean;
    cabinetIndex?: number;
  }
  interface PodPickable {
    targets: Object3D[];
    pickTargets?: Object3D[];
    fallbackPickTargets?: Object3D[];
    opaqueTargets?: Object3D[];
    allowFallbackBehindOpaque?: boolean;
    pickOpaquePoint?: (pt: Vector3) => PodPickResult | null;
    pick: (hit: unknown) => PodPickResult | null;
  }
  const pickPodRuntime = (pod: PodPickable): PodPickResult | null => {
    const targets = pod.pickTargets ?? pod.targets;
    const primaryHits = ray.intersectObjects(targets, false);
    const firstPrimary = primaryHits[0];
    let blockedPrimary = false;
    if (pod.opaqueTargets?.length) {
      const firstOpaque = ray.intersectObjects(pod.opaqueTargets, false)[0];
      if (firstOpaque && (!firstPrimary || firstOpaque.distance <= firstPrimary.distance + 0.02)) {
        const direct = pod.pickOpaquePoint?.(firstOpaque.point);
        if (direct?.blocked) blockedPrimary = true;
        else if (direct) return direct;
      }
    }
    if (!blockedPrimary) {
      for (const hit of primaryHits) {
        const picked = pod.pick(hit);
        if (picked) return picked;
      }
    }
    if (pod.fallbackPickTargets?.length && (!blockedPrimary || pod.allowFallbackBehindOpaque)) {
      for (const hit of ray.intersectObjects(pod.fallbackPickTargets, false)) {
        const picked = pod.pick(hit);
        if (picked) return picked;
      }
    }
    return null;
  };
  const camA3 = new Vector3(-8, 7.5, 26);
  for (let i = 0; i < layoutA3.nodes.length; i++) {
    const p = layoutA3.nodes[i];
    const target = podA3.root.localToWorld(
      new Vector3(p.x, p.y + layoutA3.height / 2, p.z + layoutA3.depth / 2),
    );
    ray.set(camA3, target.clone().sub(camA3).normalize());
    expect(pickPodRuntime(podA3)?.node).toBe(i);
  }
  for (let i = 0; i < layoutA3.switches.length; i++) {
    const sw = layoutA3.switches[i];
    const target = podA3.root.localToWorld(new Vector3(sw.x, sw.y, sw.z + 3));
    ray.set(camA3, target.clone().sub(camA3).normalize());
    expect(pickPodRuntime(podA3)?.plane).toBe(Math.floor(i / 8));
  }

  // Single 42U A3 cabinet: front ray extracts server 1, oblique side-wall ray at x=+3.04 is blocked
  const cabA3 = buildA3Cabinet(serverA3, rack42, a3Res, { node: 0, plane: 0 }, { type: "compute", index: 0 });
  cabA3.root.updateMatrixWorld(true);
  const cabFrontServer = cabA3.root.localToWorld(new Vector3(0, 6.5, 4.4));
  const camCabFront = new Vector3(0, 8, 24);
  ray.set(camCabFront, cabFrontServer.clone().sub(camCabFront).normalize());
  expect(pickPodRuntime(cabA3)?.extract).toBe(true);
  const cabSideWall = cabA3.root.localToWorld(new Vector3(3.04, 8.0, 0.5));
  const camCabSide = new Vector3(14, 9, 8);
  ray.set(camCabSide, cabSideWall.clone().sub(camCabSide).normalize());
  expect(pickPodRuntime(cabA3)).toBeNull();

  // Row rightmost cabinet outer side wall: blocks X-ray into nodeMesh, falls back to cabinetIndex 15
  const rightRackX = layoutA3.row[layoutA3.row.length - 1].x / 100;
  const rowOuterWall = podA3.root.localToWorld(new Vector3(rightRackX + 3.04, 8.0, 0));
  const camRowRight = podA3.root.localToWorld(new Vector3(rightRackX + 20, 9.0, 5));
  ray.set(camRowRight, rowOuterWall.clone().sub(camRowRight).normalize());
  expect(pickPodRuntime(podA3)).toMatchObject({ cabinetIndex: 15 });
});
