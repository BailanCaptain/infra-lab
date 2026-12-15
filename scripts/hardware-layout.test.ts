import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Matrix4, Object3D, Quaternion, Vector3 } from "three";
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
  return { nodes, by, pieces, ports, fans, drives, pins, root: nodes[root] };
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

it("所有机型按 U 位装入机柜，部件镜头和线束跟随接口所在面", async () => {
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
    const shell = new Object3D();
    // Rebuild the hierarchy so a misplaced transform on a drawer or tray
    // is observable even when the connector's local coordinates are correct.
    const populate = (o: Object3D, node: typeof data.root) => {
      o.userData = node.extras ?? {};
      o.position.fromArray(node.translation ?? [0, 0, 0]);
      o.quaternion.fromArray(node.rotation ?? [0, 0, 0, 1]);
      for (const i of node.children ?? []) {
        const child = data.nodes[i];
        if (child.mesh !== undefined) continue;
        const object = new Object3D();
        o.add(object);
        populate(object, child);
      }
    };
    populate(shell, data.root);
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
    if (key === "ascend-950dt") {
      expect(schematic?.z).toBeLessThan(0);
      expect(network).toHaveLength(0);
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
      expect(
        placement.some((at) => terminals.some((p) => at.clone().add(p).distanceTo(start) < 0.0001)),
      ).toBe(true);
      expect(Math.sign(control.z - start.z)).toBe(!lead.power && front ? 1 : -1);
    }
  }
});
