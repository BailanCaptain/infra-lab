import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Matrix4, Quaternion, Vector3 } from "three";
import { expect, it } from "vitest";
import {
  decodeGlbPrimitive,
  type GltfRoot,
  getNodeDracoModule,
  type NodeDracoModule,
  parseGlbChunks,
} from "./testing/glbNodeDecoder";
import { islands } from "./testing/hardwareGeometry";

it("已彻底清剿重复 Three.js、重复字体包与 manifest，全站唯一共享 three 且零 iframe 外壳", () => {
  const pubRoot = "public/experiences";
  expect(existsSync(join(pubRoot, "vendor"))).toBe(false);
  expect(existsSync(join(pubRoot, "fonts"))).toBe(false);
  expect(existsSync(join(pubRoot, "manifest.json"))).toBe(false);
  expect(existsSync(join(pubRoot, "typography.css"))).toBe(false);
  expect(existsSync(join(pubRoot, "font-families.css"))).toBe(false);
  expect(existsSync(join(pubRoot, "reader-palette.css"))).toBe(false);
  expect(existsSync(join(pubRoot, "index.html"))).toBe(false);
  expect(existsSync(join(pubRoot, "assets/atlas-a2-study.glb"))).toBe(false);
  expect(existsSync(join(pubRoot, "glm-flow/legacy"))).toBe(false);
  expect(existsSync("scripts/sync-experiences.mjs")).toBe(false);
  expect(existsSync("scripts/experience-performance.mjs")).toBe(false);
  expect(existsSync("scripts/model-release.mjs")).toBe(false);

  // 确认 public/experiences/ 下零重复 .woff2 字体与零重复 three.module.js
  const remainingPublicFiles = readdirSync(pubRoot, { recursive: true }).map((p) =>
    String(p).replace(/\\/g, "/"),
  );
  expect(remainingPublicFiles.filter((p) => p.endsWith(".woff2"))).toEqual([]);
  expect(remainingPublicFiles.filter((p) => /three\.module/i.test(p))).toEqual([]);

  // 共享设计令牌已迁入 src/design/ 并被 tokens.css 直接引入
  expect(existsSync("src/design/font-families.css")).toBe(true);
  expect(existsSync("src/design/reader-palette.css")).toBe(true);
  const tokensCss = readFileSync("src/design/tokens.css", "utf8");
  expect(tokensCss).toContain('@import "./font-families.css";');
  expect(tokensCss).toContain('@import "./reader-palette.css";');
  expect(tokensCss).not.toContain("public/experiences/");

  // 主站唯一共享 three 依赖，ExperiencePage.tsx 零 <iframe>
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
    dependencies: Record<string, string>;
  };
  expect(pkg.dependencies.three).toBeDefined();
  expect(pkg.dependencies["@fontsource/noto-sans-sc"]).toBeDefined();
  expect(pkg.dependencies["@fontsource-variable/inter"]).toBeDefined();
  expect(pkg.dependencies["@fontsource/jetbrains-mono"]).toBeDefined();

  const expPage = readFileSync("src/app/pages/ExperiencePage.tsx", "utf8");
  expect(expPage).not.toMatch(/<iframe\b/i);
  expect(expPage).toContain('import("../../../experiences/hardware/index.js")');
  expect(expPage).toContain('import("../../../experiences/qwen-flow/index.js")');
  expect(expPage).toContain('import("../../../experiences/glm-flow/index.js")');

  // 连续权重数据与官方模型配置仍完整保留
  expect(existsSync(join(pubRoot, "glm-flow/reference/official-config.json"))).toBe(true);
  for (const file of ["l00.bin", "l03.bin", "l04.bin", "ends.bin", "chain.json"]) {
    expect(existsSync(join(pubRoot, "glm-flow/master/demo/continuous", file)), file).toBe(true);
  }
});

it("三维模型直接启用精修定稿，对齐 MTP 末列输入、MLA 低秩缓存说明与全段播放契约", async () => {
  const glmDir = "experiences/glm-flow";
  const flowLook = readFileSync(join(glmDir, "flow-look.js"), "utf8");
  expect(flowLook).toContain("addArrowBatch");
  expect(flowLook).toContain("setRecv");
  expect(flowLook).toMatch(/from\s+["']three["']/);
  expect(flowLook).not.toContain("vendor/build/three");
  const playJs = readFileSync(join(glmDir, "play.js"), "utf8");
  expect(playJs).toContain("op.token !== undefined");
  expect(playJs).toContain("B[bid + '/0']");
  expect(playJs).toContain("...beat.op.lesson.reads, ...beat.op.lesson.params");
  const cfg = JSON.parse(
    readFileSync("public/experiences/glm-flow/reference/official-config.json", "utf8"),
  ).text_config;
  const [{ modelSpec }, { layoutModel }, { layerSpec }] = await Promise.all([
    import(pathToFileURL(resolve(glmDir, "model-spec.js")).href),
    import(pathToFileURL(resolve(glmDir, "model-layout.js")).href),
    import(pathToFileURL(resolve(glmDir, "truth-spec.js")).href),
  ]);
  const layout = layoutModel(modelSpec(cfg, 6));
  const em = layout.B.e_mtp;
  const colW = (em.x1 - em.x0) / 6;
  const arrow = layout.arrows.find(
    (a: { from: string; to: string }) => a.from === "next_id" && a.to === "e_mtp",
  )!;
  expect(arrow.pts.at(-1)[0]).toBeCloseTo(em.x1 - colW / 2, 5);
  const mlaSpec = layerSpec(cfg, 6, 3);
  const kvStep = mlaSpec.steps.find((s: { id: string }) => s.id === "proj_kv_b")!;
  expect(kvStep.merged).toContain("只缓存 512 维低秩 c_kv");
  expect(kvStep.merged).toContain("1/64");
  expect(kvStep.merged).not.toContain("省 64 倍显存");
});

it("全部十套硬件三维 GLB 资产完整保留，具备合法二进制头与分层语义节点", () => {
  const root = "public/experiences";
  const expected: [string, string, number][] = [
    ["whole/assets/cabinet-42u.glb", "rack", 1],
    ["whole/assets/cabinet-48u.glb", "rack", 1],
    ["whole/assets/atlas-800t-a2.glb", "npu", 8],
    ["whole/assets/atlas-800i-a3.glb", "npu", 8],
    ["whole/assets/atlas-800-3000.glb", "npu", 4],
    ["whole/assets/ascend-950dt.glb", "npu", 8],
    ["whole/assets/dgx-h100.glb", "gpu", 8],
    ["whole/assets/dgx-b200.glb", "gpu", 8],
    ["whole/assets/gb200-nvl72.glb", "gpu", 4],
    ["whole/assets/h100-nvl-pcie.glb", "gpu", 4],
  ];
  for (const [relPath, accelKind, accelCount] of expected) {
    expect(existsSync(join(root, relPath)), relPath).toBe(true);
    const buf = readFileSync(join(root, relPath));
    expect(buf.readUInt32LE(0), relPath).toBe(0x46546c67);
    expect(buf.readUInt32LE(4), relPath).toBe(2);
    expect(buf.readUInt32LE(8), relPath).toBe(buf.length);
    const jsonLen = buf.readUInt32LE(12);
    expect(buf.readUInt32LE(16), relPath).toBe(0x4e4f534a);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8")) as {
      nodes: { extras?: { kind?: string } }[];
    };
    const matching = gltf.nodes.filter((n) => n.extras?.kind === accelKind);
    expect(matching.length, `${relPath} ${accelKind}`).toBe(accelCount);
    if (accelKind !== "rack") {
      expect(gltf.nodes.filter((n) => n.extras?.kind === "ihs").length, `${relPath} ihs`).toBe(accelCount);
    }
    const totalPrimitives =
      (gltf as { meshes?: { primitives: unknown[] }[] }).meshes?.reduce(
        (sum, m) => sum + m.primitives.length,
        0,
      ) ?? 0;
    expect(totalPrimitives, `${relPath} batched draw-call primitives <= 250`).toBeLessThanOrEqual(250);
  }
});

it("所有整机风扇墙笼架采用镂空蜂巢框架，不以实心平板遮挡或共面闪烁扇叶孔径", async () => {
  const root = "public/experiences";
  const draco = await getNodeDracoModule();
  const serverGlbs = readdirSync(join(root, "whole/assets")).filter(
    (name) => name.endsWith(".glb") && !name.startsWith("cabinet-"),
  );
  expect(serverGlbs).toHaveLength(8);
  for (const name of serverGlbs) {
    const relPath = join("whole/assets", name);
    const buf = readFileSync(join(root, relPath));
    const { json: gltf, bin } = parseGlbChunks(buf);
    const walls = gltf.nodes!.filter((n) => n.extras?.kind === "fans");
    expect(walls.length, relPath).toBeGreaterThan(0);
    for (const fansNode of walls) {
      // Decode every fan hub in local coordinates, including the three separate
      // drawer banks in A3. Fixed probe locations may no longer hit a fan.
      const rotors = (fansNode.children ?? []).flatMap((i) => {
        const mesh = gltf.nodes![i]!.mesh;
        return mesh === undefined
          ? []
          : gltf.meshes![mesh]!.primitives.flatMap((p) => {
              if (gltf.materials![p.material!]!.name !== "Lid / sage grey") return [];
              const { positions, indices } = decodeGlbPrimitive(draco, gltf, bin, p);
              return islands(positions, indices, new Matrix4());
            });
      });
      const maxDepth = Math.max(...rotors.map((p) => p.size.z));
      const fanCenters = rotors
        .filter((p) => maxDepth - p.size.z < 0.001)
        .map((p) => [p.center.x, p.center.y]);
      expect(fanCenters.length, relPath).toBeGreaterThan(0);
      // Inspect Silver / warm satin cage frame mesh inside fans node
      for (const childIdx of fansNode!.children ?? []) {
        const child = gltf.nodes?.[childIdx];
        if (!child || child.mesh === undefined) continue;
        for (const prim of gltf.meshes?.[child.mesh]?.primitives ?? []) {
          if (
            prim.material === undefined ||
            gltf.materials?.[prim.material]?.name !== "Silver / warm satin"
          ) {
            continue;
          }
          const { positions, indices } = decodeGlbPrimitive(draco, gltf, bin, prim);

          // Check if any large silver slab spans > 0.25 width across a fan bore center (fx, fy)
          for (const [fx, fy] of fanCenters) {
            let slabHits = 0;
            for (let t = 0; t < indices.length; t += 3) {
              const ia = indices[t]! * 3;
              const ib = indices[t + 1]! * 3;
              const ic = indices[t + 2]! * 3;
              const ax = positions[ia]!;
              const ay = positions[ia + 1]!;
              const bx = positions[ib]!;
              const by = positions[ib + 1]!;
              const cx = positions[ic]!;
              const cy = positions[ic + 1]!;
              const spanX = Math.max(ax, bx, cx) - Math.min(ax, bx, cx);
              const spanY = Math.max(ay, by, cy) - Math.min(ay, by, cy);
              // Ignore thin 0.012-unit finger-guard wires; detect solid wall slabs covering the bore!
              if (spanX < 0.05 || spanY < 0.05) continue;
              const d1 = (fx - bx) * (ay - by) - (ax - bx) * (fy - by);
              const d2 = (fx - cx) * (by - cy) - (bx - cx) * (fy - cy);
              const d3 = (fx - ax) * (cy - ay) - (cx - ax) * (fy - ay);
              const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
              const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
              if (!(hasNeg && hasPos)) slabHits++;
            }
            expect(slabHits, `${relPath} fan bore (${fx}, ${fy}) occluded by solid silver slab`).toBe(0);
          }
        }
      }
    }
  }
});

it("十套硬件 GLB 在闭合与展开态（65% / 100%）无子部件穿模、机箱壁卡死或异材质共面闪烁", async () => {
  const root = "public/experiences/whole/assets";
  const draco = await getNodeDracoModule();
  const files = [
    "cabinet-42u.glb",
    "cabinet-48u.glb",
    "atlas-800t-a2.glb",
    "atlas-800i-a3.glb",
    "atlas-800-3000.glb",
    "ascend-950dt.glb",
    "dgx-h100.glb",
    "dgx-b200.glb",
    "gb200-nvl72.glb",
    "h100-nvl-pcie.glb",
  ];

  type MeshWorldItem = {
    nodePath: string;
    mat: string;
    pos: Float32Array;
    nrm: Float32Array;
    idx: Uint32Array;
  };

  function loadWorldItems(
    dracoMod: NodeDracoModule,
    bin: Uint8Array,
    gltf: GltfRoot,
    mode: "closed" | "exploded",
    spread = 1,
  ): MeshWorldItem[] {
    const items: MeshWorldItem[] = [];

    function visit(nodeIdx: number, parent: Matrix4, prefix: string) {
      const n = gltf.nodes?.[nodeIdx];
      if (!n) return;
      if (mode === "exploded" && n.extras?.kind === "lid") return;
      const travel = n.extras?.travel as number[] | undefined;
      const offset = new Vector3(...(n.translation ?? [0, 0, 0]));
      if (mode === "exploded" && travel) offset.addScaledVector(new Vector3(...travel), spread);
      const world = parent
        .clone()
        .multiply(
          new Matrix4().compose(
            offset,
            new Quaternion(...(n.rotation ?? [0, 0, 0, 1])),
            new Vector3(1, 1, 1),
          ),
        );
      const curPath =
        n.mesh !== undefined ? prefix : prefix ? `${prefix}/${n.name ?? nodeIdx}` : `${n.name ?? nodeIdx}`;
      if (n.mesh !== undefined) {
        for (const prim of gltf.meshes?.[n.mesh]?.primitives ?? []) {
          const decoded = decodeGlbPrimitive(dracoMod, gltf, bin, prim);
          const pos = new Float32Array(decoded.positions.length);
          const nrm = new Float32Array(decoded.positions.length);
          const p = new Vector3();
          for (let v = 0; v < decoded.positions.length; v += 3) {
            p.fromArray(decoded.positions, v).applyMatrix4(world).toArray(pos, v);
            if (decoded.normals) p.fromArray(decoded.normals, v).transformDirection(world).toArray(nrm, v);
          }
          items.push({
            nodePath: curPath,
            mat:
              prim.material !== undefined
                ? (gltf.materials?.[prim.material]?.name ?? String(prim.material))
                : "default",
            pos,
            nrm,
            idx: decoded.indices,
          });
        }
      }
      for (const ch of n.children ?? []) visit(ch, world, curPath);
    }

    for (const r of gltf.scenes?.[0]?.nodes ?? []) visit(r, new Matrix4(), "");
    return items;
  }

  function findCoplanarZFighting(items: MeshWorldItem[], eps = 0.0045): string[] {
    const dirs: [string, number, number, number, number, number, number][] = [
      ["+X", 1, 0, 0, 0, 1, 2],
      ["-X", -1, 0, 0, 0, 1, 2],
      ["+Y", 0, 1, 0, 1, 0, 2],
      ["-Y", 0, -1, 0, 1, 0, 2],
      ["+Z", 0, 0, 1, 2, 0, 1],
      ["-Z", 0, 0, -1, 2, 0, 1],
    ];
    const hits = new Set<string>();
    for (const [dName, dx, dy, dz, ax, uAx, vAx] of dirs) {
      const tris: { c: number; u0: number; u1: number; v0: number; v1: number; mat: string; node: string }[] =
        [];
      for (const it of items) {
        const { pos, nrm, idx, mat, nodePath } = it;
        for (let t = 0; t < idx.length; t += 3) {
          const i0 = idx[t]! * 3;
          const i1 = idx[t + 1]! * 3;
          const i2 = idx[t + 2]! * 3;
          const nx = (nrm[i0]! + nrm[i1]! + nrm[i2]!) / 3;
          const ny = (nrm[i0 + 1]! + nrm[i1 + 1]! + nrm[i2 + 1]!) / 3;
          const nz = (nrm[i0 + 2]! + nrm[i1 + 2]! + nrm[i2 + 2]!) / 3;
          if (nx * dx + ny * dy + nz * dz <= 0.985) continue;
          const u0 = Math.min(pos[i0 + uAx]!, pos[i1 + uAx]!, pos[i2 + uAx]!);
          const u1 = Math.max(pos[i0 + uAx]!, pos[i1 + uAx]!, pos[i2 + uAx]!);
          const v0 = Math.min(pos[i0 + vAx]!, pos[i1 + vAx]!, pos[i2 + vAx]!);
          const v1 = Math.max(pos[i0 + vAx]!, pos[i1 + vAx]!, pos[i2 + vAx]!);
          if (u1 - u0 <= 0.004 || v1 - v0 <= 0.004) continue;
          const c = (pos[i0 + ax]! + pos[i1 + ax]! + pos[i2 + ax]!) / 3;
          tris.push({ c, u0, u1, v0, v1, mat, node: nodePath });
        }
      }
      tris.sort((a, b) => a.c - b.c);
      for (let i = 0; i < tris.length; i++) {
        const ti = tris[i]!;
        for (let j = i + 1; j < tris.length && tris[j]!.c - ti.c <= eps; j++) {
          const tj = tris[j]!;
          if (ti.mat === tj.mat && ti.node === tj.node) continue;
          const ovU = Math.min(ti.u1, tj.u1) - Math.max(ti.u0, tj.u0);
          const ovV = Math.min(ti.v1, tj.v1) - Math.max(ti.v0, tj.v0);
          if (ovU > 0.004 && ovV > 0.004) {
            const pair = [
              `${ti.node.replace(/\d+/g, "#")}[${ti.mat}]`,
              `${tj.node.replace(/\d+/g, "#")}[${tj.mat}]`,
            ].sort();
            hits.add(`${dName} dc=${Math.abs(tj.c - ti.c).toFixed(4)}: ${pair[0]} <-> ${pair[1]}`);
          }
        }
      }
    }
    return [...hits].sort();
  }

  function findExplodedCollisions(items: MeshWorldItem[]): string[] {
    const boxes = new Map<string, [number, number, number, number, number, number]>();
    for (const it of items) {
      const parts = it.nodePath.split("/");
      const key = parts.length >= 2 ? parts[1]! : "__CHASSIS__";
      let b = boxes.get(key);
      if (!b) {
        b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        boxes.set(key, b);
      }
      for (let v = 0; v < it.pos.length; v += 3) {
        const x = it.pos[v]!;
        const y = it.pos[v + 1]!;
        const z = it.pos[v + 2]!;
        if (x < b[0]) b[0] = x;
        if (y < b[1]) b[1] = y;
        if (z < b[2]) b[2] = z;
        if (x > b[3]) b[3] = x;
        if (y > b[4]) b[4] = y;
        if (z > b[5]) b[5] = z;
      }
    }
    const issues: string[] = [];
    const keys = [...boxes.keys()].filter((k) => k !== "__CHASSIS__").sort();
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const a = boxes.get(keys[i]!)!;
        const b = boxes.get(keys[j]!)!;
        const ox = Math.min(a[3], b[3]) - Math.max(a[0], b[0]);
        const oy = Math.min(a[4], b[4]) - Math.max(a[1], b[1]);
        const oz = Math.min(a[5], b[5]) - Math.max(a[2], b[2]);
        if (ox > 0.03 && oy > 0.03 && oz > 0.03) {
          issues.push(
            `SUB-SUB ${keys[i]} vs ${keys[j]} (${ox.toFixed(2)}x${oy.toFixed(2)}x${oz.toFixed(2)})`,
          );
        }
      }
    }
    const ch = boxes.get("__CHASSIS__");
    if (ch) {
      const fz = ch[5];
      const rz = ch[2];
      const ty = ch[4];
      for (const k of keys) {
        const b = boxes.get(k)!;
        if (
          (k.includes("fans") || k.includes("drives")) &&
          b[2] < fz + 0.02 &&
          b[5] > fz - 0.16 &&
          b[1] < ty
        ) {
          issues.push(
            `WALL-CLIP FRONT ${k} z=[${b[2].toFixed(2)},${b[5].toFixed(2)}] vs fz=${fz.toFixed(2)}`,
          );
        }
        if (
          (k.includes("power") || k.includes("network")) &&
          b[5] > rz - 0.02 &&
          b[2] < rz + 0.16 &&
          b[1] < ty
        ) {
          issues.push(`WALL-CLIP REAR ${k} z=[${b[2].toFixed(2)},${b[5].toFixed(2)}] vs rz=${rz.toFixed(2)}`);
        }
      }
    }
    return issues;
  }

  const allFailures: string[] = [];
  for (const file of files) {
    const buf = readFileSync(join(root, file));
    const { json: gltf, bin } = parseGlbChunks(buf);

    const closedZf = findCoplanarZFighting(loadWorldItems(draco, bin, gltf, "closed"));
    for (const h of closedZf) allFailures.push(`${file} [closed] ${h}`);

    if (!file.startsWith("cabinet-")) {
      const items100 = loadWorldItems(draco, bin, gltf, "exploded", 1.0);
      for (const h of findCoplanarZFighting(items100)) {
        if (!closedZf.includes(h)) allFailures.push(`${file} [exploded-100%] ${h}`);
      }
      for (const sp of [0.65, 1.0]) {
        const itemsSp = sp === 1.0 ? items100 : loadWorldItems(draco, bin, gltf, "exploded", sp);
        for (const c of findExplodedCollisions(itemsSp)) {
          allFailures.push(`${file} [spread=${Math.round(sp * 100)}%] ${c}`);
        }
      }
    }
  }
  expect(allFailures).toEqual([]);
});

it("Draco 解码器已去重（零 asm.js 冗余且与 three gltf WASM 字节一致），Node 双模解码器可解真实 Draco GLB", async () => {
  expect(existsSync("public/draco/draco_decoder.js")).toBe(false);
  expect(existsSync("public/draco/README.md")).toBe(false);
  const pubWasm = readFileSync("public/draco/draco_decoder.wasm");
  const threeWasm = readFileSync("node_modules/three/examples/jsm/libs/draco/gltf/draco_decoder.wasm");
  const pubWrapper = readFileSync("public/draco/draco_wasm_wrapper.js");
  const threeWrapper = readFileSync("node_modules/three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js");
  expect(pubWasm.equals(threeWasm)).toBe(true);
  expect(pubWrapper.equals(threeWrapper)).toBe(true);

  // Verify live KHR_draco_mesh_compression decoding in Node against real public/models/compute-city.glb
  const draco = await getNodeDracoModule();
  const cityBuf = readFileSync("public/models/compute-city.glb");
  const { json: cityGltf, bin: cityBin } = parseGlbChunks(cityBuf);
  expect(cityGltf.extensionsUsed).toContain("KHR_draco_mesh_compression");
  const firstDracoPrim = cityGltf.meshes
    ?.flatMap((m) => m.primitives)
    .find((p) => Boolean(p.extensions?.KHR_draco_mesh_compression));
  expect(firstDracoPrim).toBeDefined();
  const decoded = decodeGlbPrimitive(draco, cityGltf, cityBin, firstDracoPrim!);
  expect(decoded.positions.length).toBeGreaterThan(0);
  expect(decoded.indices.length).toBeGreaterThan(0);
  expect(decoded.indices.length % 3).toBe(0);
});

it("三维矿物色盘与二维架构令牌 1:1 对齐，激活/权重保持严格明度极性且镜头颜色跟随输出张量", async () => {
  const paletteCss = readFileSync("src/design/reader-palette.css", "utf8");
  const { ACCENTS, PALETTES } = (await import(
    pathToFileURL(resolve("experiences/glm-flow/flow-colors.js")).href
  )) as {
    ACCENTS: Record<string, string>;
    PALETTES: { user: Record<string, [string, string]> };
  };
  const srgbToLum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  for (const key of ["embed", "resid", "norm", "kda", "attn", "dense", "router", "expert", "mtp"]) {
    const m = paletteCss.match(new RegExp(`--arch-${key}:\\s*(#[0-9a-fA-F]{6})`));
    expect(m?.[1]?.toLowerCase(), key).toBe(ACCENTS[key]?.toLowerCase());
  }
  for (const [key, [act, wt]] of Object.entries(PALETTES.user)) {
    expect(srgbToLum(act), `${key} activation fuller than weight`).toBeLessThan(srgbToLum(wt) - 0.08);
  }
  const playJs = readFileSync("experiences/glm-flow/play.js", "utf8");
  expect(playJs).not.toContain("bNow.lesson.comp");
  expect(playJs).toContain("activeComp = outId ? B[id(s, outId)]?.comp : null;");
  expect(playJs).toContain("wName: p0.X.t.name, xName: p0.W.t.name");
});

it("全套八款硬件演示的延伸阅读 Wiki 路由均真实存在，杜绝 404 断链", async () => {
  const { MODELS } = await import(pathToFileURL(resolve("experiences/hardware/model-catalog.js")).href);
  const wikiFiles = readdirSync("wiki", { recursive: true })
    .map((p) => String(p).replace(/\\/g, "/"))
    .filter((p) => p.endsWith(".md") && !p.startsWith("_drafts/") && !p.startsWith("raw/"));
  const validSlugs = new Set(wikiFiles.map((p) => p.split("/").pop()!.replace(/\.md$/, "")));

  const models = Object.keys(MODELS);
  expect(models).toHaveLength(8);
  const missing: string[] = [];
  for (const model of models) {
    const links = MODELS[model].wiki;
    expect(links.length).toBeGreaterThan(0);
    for (const [slug, title] of links) {
      expect(title?.trim().length).toBeGreaterThan(0);
      if (!validSlugs.has(slug)) missing.push(`${model}/${slug}`);
    }
  }
  expect(missing).toEqual([]);
});

it("Qwen3-8B 与 Qwen3-30B-A3B 四视图原生模块满足规格、无重叠几何与零调试残留契约", async () => {
  const qwenDir = "experiences/qwen-flow";
  const stageJs = readFileSync(join(qwenDir, "qwen-stage.js"), "utf8");
  expect(stageJs).toMatch(/from\s+["']three["']/);
  expect(stageJs).not.toMatch(/tunebar|tunepop|input\[type="color"\]|pal=|heads=/i);

  const [{ QWEN_MODELS, QWEN_SEGMENTS }, { layoutQwenLayer, layoutQwenModel }] = await Promise.all([
    import(pathToFileURL(resolve(qwenDir, "qwen-spec.js")).href),
    import(pathToFileURL(resolve(qwenDir, "qwen-layout.js")).href),
  ]);

  expect(QWEN_MODELS["8b"]).toMatchObject({
    numLayers: 36,
    hidden: 4096,
    intermediate: 12288,
    numHeads: 32,
    numKvHeads: 8,
    headDim: 128,
    qkNorm: true,
    ropeTheta: 1_000_000,
    vocab: 151_936,
    tieWordEmbeddings: false,
    kvKiBPerTokenTotal: 144,
  });
  expect(QWEN_MODELS["30b-a3b"]).toMatchObject({
    numLayers: 48,
    hidden: 2048,
    intermediate: 768,
    numHeads: 32,
    numKvHeads: 4,
    numExperts: 128,
    topK: 8,
    numSharedExperts: 0,
    normTopkProb: true,
    kvKiBPerTokenTotal: 96,
  });
  expect(QWEN_SEGMENTS.length).toBeGreaterThanOrEqual(12);
  expect(QWEN_SEGMENTS.length).toBeLessThanOrEqual(16);

  for (const variant of ["8b", "30b-a3b"] as const) {
    const layer = layoutQwenLayer(variant);
    const model = layoutQwenModel(variant);
    expect(layer.blocks.length).toBeGreaterThanOrEqual(18);
    expect(model.blocks.length).toBeGreaterThan(layer.blocks.length);
    expect(model.arrows.length).toBeGreaterThan(layer.arrows.length);
    for (const b of model.blocks) {
      expect(Number.isFinite(b.x0) && b.x1 > b.x0, `${variant}:${b.id} x`).toBe(true);
      expect(Number.isFinite(b.y0) && b.y1 > b.y0, `${variant}:${b.id} y`).toBe(true);
      expect(Number.isFinite(b.z0) && b.z1 > b.z0, `${variant}:${b.id} z`).toBe(true);
    }
    // Verify no 3D overlap between any pair of blocks in the model layout
    for (let i = 0; i < model.blocks.length; i++) {
      for (let j = i + 1; j < model.blocks.length; j++) {
        const a = model.blocks[i]!;
        const b = model.blocks[j]!;
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
        expect(ox > 0.05 && oy > 0.05 && oz > 0.05, `${variant} overlap ${a.id} vs ${b.id}`).toBe(false);
      }
    }
  }
});

it("D.1–D.4: Qwen3 QK-Norm/MoE 数学连线、共享 three 与原生 WebGL 资源释放契约", async () => {
  const qwenDir = "experiences/qwen-flow";
  const stageJs = readFileSync(join(qwenDir, "qwen-stage.js"), "utf8");
  const viewerJs = readFileSync("experiences/hardware/viewer.js", "utf8");

  // D.2: Exact mathematical dataflow edges in layoutQwenLayer
  const { layoutQwenLayer } = await import(pathToFileURL(resolve(qwenDir, "qwen-layout.js")).href);
  const dense = layoutQwenLayer("8b");
  const moe = layoutQwenLayer("30b-a3b");

  for (const lay of [dense, moe]) {
    const incomingTo = (id: string) =>
      lay.arrows.filter((a: { to: string }) => a.to === id).map((a: { from: string }) => a.from);
    expect(incomingTo("Q_norm").sort()).toEqual(["Q", "q_norm"]);
    expect(incomingTo("K_norm").sort()).toEqual(["K", "k_norm"]);
    // Weight blocks q_norm / k_norm must NOT receive data arrows from Q / K
    expect(incomingTo("q_norm")).toEqual([]);
    expect(incomingTo("k_norm")).toEqual([]);
  }

  const moeBlockIds = moe.blocks.map((b: { id: string }) => b.id);
  const moeEdges = moe.arrows.map((a: { from: string; to: string }) => `${a.from}->${a.to}`);
  expect(moeBlockIds).toContain("topk_idx");
  expect(moeEdges).toContain("x_ffn->moe_gu");
  expect(moeEdges).toContain("router_logits->topk_idx");
  expect(moeEdges).toContain("topk_idx->moe_gu");
  expect(moeEdges).toContain("router_logits->topk_prob");
  expect(moeEdges).toContain("topk_prob->ffn_out");
  expect(moeEdges).not.toContain("topk_prob->moe_gu");

  // D.4: WebGL disposal & shared `three` in experiences/qwen-flow/qwen-stage.js & experiences/hardware/viewer.js
  expect(stageJs).toMatch(/\.dispose\?\.\(\)/);
  expect(stageJs).toMatch(/forceContextLoss\?\.\(\)/);
  expect(viewerJs).toMatch(/from\s+["']three["']/);
  expect(viewerJs).toMatch(/await Promise\.all[\s\S]{0,120}viewerDisposed/);
  expect(viewerJs).toMatch(/isInstancedMesh[\s\S]{0,60}\.dispose\?\.\(\)/);
  expect(viewerJs).toMatch(/envRT[\s\S]*dispose\(\)/);
});
