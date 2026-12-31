import * as T from "three";
import { expect, it } from "vitest";
import { trails } from "../../sim/town/trails";
import { leafSampling, type palette } from "./atlas";
import { watershed } from "./landscape";
import { lambertLamps } from "./lanterns";
import { cutoutDepth, type Kind, type LeafField, makePaint, steadyPCF, uniforms } from "./lighting";
import type { Kit } from "./scene";
import { orderedSplat } from "./terrain";

function compilePaint(kind: Kind, leafField?: LeafField) {
  const texture = new T.Texture();
  const art = { get: () => texture } as unknown as ReturnType<typeof palette>;
  const mat = makePaint(kind, art, uniforms(), leafField);
  const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms;
  try {
    mat.onBeforeCompile(shader, {} as T.WebGLRenderer);
    return { ...shader, key: mat.customProgramCacheKey() };
  } finally {
    mat.dispose();
    texture.dispose();
  }
}

it("草地路径 SDF 的 101,500 个字节逐一等于全图逐段求最短距离再量化的结果", () => {
  const texture = compilePaint("meadow").uniforms.trailSdfMap!.value as T.DataTexture;
  const { width, height, data } = texture.image;
  if (!(data instanceof Uint8Array)) throw Error("Expected byte SDF");
  expect([width, height, data.length]).toEqual([350, 290, 101500]);
  const segments = trails.map(([ax, az, bx, bz, inset]) => {
    const dx = bx - ax;
    const dz = bz - az;
    return { ax, az, dx, dz, inset, len2: Math.max(1e-8, dx * dx + dz * dz) };
  });
  for (let y = 0; y < height; y++) {
    const pz = -58 + ((y + 0.5) / height) * 116;
    for (let x = 0; x < width; x++) {
      const px = -70 + ((x + 0.5) / width) * 140;
      let minD = 3;
      for (const { ax, az, dx, dz, len2, inset } of segments) {
        const ux = px - ax;
        const uz = pz - az;
        const t = Math.max(0, Math.min(1, (ux * dx + uz * dz) / len2));
        minD = Math.min(minD, inset + Math.hypot(ux - dx * t, uz - dz * t));
      }
      const expected = Math.max(0, Math.min(255, Math.round((minD / 3) * 255)));
      if (data[y * width + x] !== expected) throw Error(`SDF mismatch at ${x},${y}`);
    }
  }
});

const f = Math.fround;
// Replay a 16x16 patch about (1024,1024) of the shadow map. These depths
// cover both plateaus as well as the full 1 mm interval of the soft test.
const depths = Float32Array.from({ length: 256 }, (_, i) => 0.5 + (((i * 139) % 317) - 158) / 2 ** 24);
function phases(radius: number, axis: "x" | "y") {
  const trig = axis === "x" ? Math.cos : Math.sin;
  const offsets = Array.from({ length: 5 }, (_, i) => {
    const angle = f(i * f(2.39996323));
    const offset = f(f(Math.sqrt(f((i + 0.5) / 5))) * f(trig(angle)));
    return f(f(radius) * offset);
  });
  return Array.from({ length: 256 }, (_, phase) => {
    const xy = offsets.map((d) => f(1024 + phase / 256 + d) - 1016);
    const lo = xy.map(Math.floor);
    const base = lo[axis === "x" ? 4 : 2]!;
    const last = lo[3]!;
    if (base !== Math.min(...lo) || last !== Math.max(...lo)) throw Error("Unexpected PCF extrema");
    const base4 = Math.min(base, lo[axis === "x" ? 2 : 0]! - 1);
    return { lo, uv: xy.map((p) => p - Math.floor(p)), base, base4, span: last - base + 2 };
  });
}
type Phase = ReturnType<typeof phases>[number];
// Fixed 3x3 subwindows, one per tap, within the 4x4 depth window.
const anchorX = [1, 0, 1, 1, 0];
const anchorY = [1, 1, 0, 1, 0];
function windowTap(x: Phase, y: Phase, i: number, width: 3 | 4) {
  const ax = width === 4 ? anchorX[i]! : 0;
  const ay = width === 4 ? anchorY[i]! : 0;
  const kx = x.lo[i]! - (width === 4 ? x.base4 : x.base) - ax;
  const ky = y.lo[i]! - (width === 4 ? y.base4 : y.base) - ay;
  if ((kx !== 0 && kx !== 1) || (ky !== 0 && ky !== 1)) {
    throw Error(`Tap ${i} outside local 3x3 block at ${kx},${ky}`);
  }
  const row = ky === 0 ? ay : ay + 1;
  const column = kx === 0 ? ax : ax + 1;
  return row * width + column;
}
const compare = (z: number) => Math.max(0, Math.min(1, f(f((z - 0.5) * 77800) + 0.5)));
const mix = (a: number, b: number, w: number) => f(f(a * f(1 - w)) + f(b * w));

it("覆盖率饱和时，四角 Bayer 阈值与边缘插值逐位等于直接返回值", () => {
  const weighted = orderedSplat.slice(orderedSplat.indexOf("vec4 splatRanks"));
  const beforeRank = weighted.slice(0, weighted.indexOf("rankAt("));
  expect(beforeRank).toContain("if(c<=0.)return vec4(0.);");
  expect(beforeRank).toContain("if(c>=1.)return vec4(1.);");
  expect(weighted).toContain("return mix(mix(r.x,r.y,w.x),mix(r.z,r.w,w.x),w.y);");
  const ranks = orderedSplat
    .match(/float\[16\]\(([^)]+)\)/)![1]!
    .split(",")
    .map(Number);
  expect(ranks).toHaveLength(16);
  // The unsaturated interval retains each rank transition, including
  // the adjacent float32 values on either side of the threshold.
  for (const rank of ranks) {
    const threshold = (rank + 0.5) / 16;
    const check = (c: number) => {
      const value = f(f(3 * c) + threshold);
      const fast = c <= 0 ? 0 : c >= 1 ? 1 : f(Math.floor(value) / 3);
      const expected = f((Number(value >= 1) + Number(value >= 2) + Number(value >= 3)) / 3);
      if (fast !== expected) throw Error(`Bayer rank ${rank}, coverage ${c}`);
    };
    for (let i = 0; i <= 4096; i++) check(i / 4096);
    for (const level of [1, 2, 3]) {
      const edge = new Float32Array([(level - threshold) / 3]);
      const bits = new Uint32Array(edge.buffer);
      const centre = bits[0]!;
      for (const offset of [-1, 0, 1]) {
        bits[0] = centre + offset;
        check(edge[0]!);
      }
    }
  }
  for (const c of [-2, -0.01, 0, 1, 1.01, 4]) {
    const rank = (x: number, y: number) => {
      const threshold = (ranks[(x % 4) + (y % 4) * 4]! + 0.5) / 16;
      return f(Math.floor(Math.min(1, Math.max(0, c)) * 3 + threshold) / 3);
    };
    for (let i = 0; i < 16; i++) {
      const x = i % 4,
        y = i >> 2;
      for (let step = 0; step <= 255; step++) {
        const u = f(step / 255),
          v = f(((step * 13) % 256) / 255);
        const first = mix(rank(x, y), rank(x + 1, y), u);
        const last = mix(rank(x, y + 1), rank(x + 1, y + 1), u);
        if (!Object.is(mix(first, last, v), c <= 0 ? 0 : 1)) throw Error(`Splat mismatch at ${i},${step}`);
      }
    }
  }
});

it("叶片颜色与深度共用 1/2/4 点采样，在端点和滤波带逐位等同四点插值", () => {
  const paint = new T.MeshLambertMaterial({ alphaTest: 0.27 });
  const depth = cutoutDepth(paint, uniforms(), false);
  const shader = { ...T.ShaderLib.depth, uniforms: {} } as T.WebGLProgramParametersWithUniforms;
  depth.onBeforeCompile(shader, {} as T.WebGLRenderer);
  depth.dispose();
  paint.dispose();
  expect(shader.fragmentShader).toContain(leafSampling);
  expect(compilePaint("oak").fragmentShader).toContain(leafSampling);
  expect(leafSampling).toContain("vec2 w=edgeWeight(p);");
  expect(leafSampling.indexOf("edgeWeight(p)")).toBeLessThan(leafSampling.indexOf("if("));
  expect(leafSampling).toContain("w.y==0.||w.y==1.&&(exactHigh.y||lo.y==hi.y)");
  expect(leafSampling).toContain("w.x==0.||w.x==1.&&(exactHigh.x||lo.x==hi.x)");
  expect(f(0.75 + f(f(0.1) - 0.75))).not.toBe(f(0.1));
  const fetches = Array.from(leafSampling.matchAll(/texelFetch\(sheet,(.*?),0\)/g), ([, coord]) => coord);
  expect(fetches).toEqual([
    "ivec2(x,y)",
    "ivec2(x,lo.y)",
    "ivec2(x,hi.y)",
    "ivec2(lo.x,y)",
    "ivec2(hi.x,y)",
    "lo",
    "ivec2(hi.x,lo.y)",
    "ivec2(lo.x,hi.y)",
    "hi",
  ]);
  // Each component, including cutout alpha, follows this same f32 path.
  const weights = [0, 1, 2 ** -24, 1 - 2 ** -24, f(0.1), 0.5, f(0.918)];
  for (let i = 0; i < 256; i++) {
    const c = [i, (i * 197) % 256, 255 - i, (i * 71) % 256].map((v) => f(v / 255));
    for (const u of weights)
      for (const v of weights) {
        const ref = mix(mix(c[0]!, c[1]!, u), mix(c[2]!, c[3]!, u), v);
        const x = u === 0 ? 0 : 1,
          y = v === 0 ? 0 : 2;
        const readRow = (offset: number) =>
          u === 0 || u === 1 ? c[x + offset]! : mix(c[offset]!, c[offset + 1]!, u);
        const actual = v === 0 || v === 1 ? readRow(y) : mix(readRow(0), readRow(2), v);
        if (!Object.is(ref, actual)) throw Error(`Leaf mismatch at ${i},${u},${v}`);
      }
  }
});

function shadow(x: Phase, y: Phase, data: Float32Array, width: 3 | 4 | 16, corners: number[]) {
  let light = 0;
  // Direct taps compare each raw depth. Cached taps share the compared rows.
  const read = (j: number) => (width === 16 ? compare(data[j]!) : data[j]!);
  for (let i = 0; i < 5; i++) {
    const j = width === 16 ? y.lo[i]! * 16 + x.lo[i]! : windowTap(x, y, i, width);
    const a = mix(read(j + corners[0]!), read(j + corners[1]!), x.uv[i]!);
    const b = mix(read(j + corners[2]!), read(j + corners[3]!), x.uv[i]!);
    light = f(light + mix(a, b, y.uv[i]!));
  }
  return mix(1, f(light * f(0.2)), f(0.93));
}

it.each([3, 4] as const)("边长 %d 的全亮和全暗窗口保留原五点插值及阴影强度", (width) => {
  const radius = width === 3 ? 0.65 : 0.914;
  const xs = phases(radius, "x"),
    ys = phases(radius, "y");
  const rows = width === 3 ? "r2" : "min(r2,r3)";
  expect(steadyPCF).toContain(`min(min(r0,r1),${rows}),vec${width}(1.))))return 1.;`);
  expect(steadyPCF).toContain(
    `max(max(r0,r1),${rows.replace("min", "max")}),vec${width}(0.))))return mix(1.,0.,intensity);`,
  );
  const corners = [0, 1, 16, 17];
  for (const lit of [0, 1]) {
    const raw = new Float32Array(256).fill(lit);
    const result = lit ? 1 : mix(1, 0, f(0.93));
    for (const y of ys)
      for (const x of xs)
        if (shadow(x, y, raw, 16, corners) !== result)
          throw Error(`PCF plateau mismatch at ${x.uv[0]},${y.uv[0]}`);
  }
});

it("4×4 阴影窗口的五组固定行列与各自的 3×3 局部锚点对应", () => {
  expect(steadyPCF).toContain("base=min(base,ivec2(c.x,a.y)-1)");
  for (let i = 0; i < 5; i++) {
    const ax = anchorX[i]!;
    const ay = anchorY[i]!;
    const rows = [0, 1, 2].map((j) => `r${j + ay}.${ax ? "yzw" : "xyz"}`);
    const adjust = ax === ay ? (ax ? "-1" : "") : `-ivec2(${ax},${ay})`;
    expect(steadyPCF).toContain(`windowTap(${rows.join(",")},${"abcde"[i]}-base${adjust}),taps[${i}]`);
  }
});

it.each([
  // radius, 3x3 phases, 4x4 phases, direct phases
  [0.65, 65536, 0, 0],
  [0.72, 62976, 2560, 0],
  [0.914, 0, 65536, 0],
  [1.276, 0, 65536, 0],
  [1.48, 0, 55500, 10036],
  [2.058, 0, 0, 65536],
])("半径 %f 的五点 PCF 在 65,536 个子纹素相位均与原 20 次读取相同", (r, small, large, direct) => {
  // Read the generated GLSL rows in constructor order, including axis order.
  const fetches = Array.from(
    steadyPCF.matchAll(/texelFetchOffset\(depths,base,0,ivec2\((\d),(\d)\)\)/g),
    ([, x, y]) => Number(y) * 16 + Number(x),
  );
  expect(fetches).toHaveLength(9 + 16);
  const fallback = Array.from(
    steadyPCF.matchAll(/texelFetch(?:Offset)?\(depths,lo,0(?:,ivec2\((\d),(\d)\))?\)/g),
    ([, x, y]) => Number(y ?? 0) * 16 + Number(x ?? 0),
  );
  const original = [0, 1, 16, 17];
  expect(fallback).toEqual(original);
  const corners = { 3: [0, 1, 3, 4], 4: [0, 1, 4, 5] };
  const window = new Float32Array(16);
  const counts = [0, 0, 0];
  const xs = phases(r, "x");
  const ys = phases(r, "y");
  for (const y of ys) {
    for (const x of xs) {
      const span = Math.max(x.span, y.span);
      const span4 = Math.max(x.lo[3]! - x.base4, y.lo[3]! - y.base4) + 2;
      if (span <= 4 && span4 > 4) throw Error("Adjusted base lost a valid 4x4 window");
      const width = r <= 0.72 && span <= 3 ? 3 : r <= 1.48 && span4 <= 4 ? 4 : 0;
      const index = width === 3 ? 0 : width === 4 ? 1 : 2;
      counts[index] = counts[index]! + 1;
      const expected = shadow(x, y, depths, 16, original);
      const origin = width === 4 ? y.base4 * 16 + x.base4 : y.base * 16 + x.base;
      for (let i = 0; i < width * width; i++)
        window[i] = compare(depths[origin + fetches[i + (width === 3 ? 0 : 9)]!]!);
      const actual = width ? shadow(x, y, window, width, corners[width]) : shadow(x, y, depths, 16, fallback);
      if (actual !== expected) throw Error(`PCF mismatch at ${x.uv[0]},${y.uv[0]}`);
    }
  }
  expect(counts).toEqual([small, large, direct]);
});

it("背光使用最终 Lambert 法线，在阴影与灯笼颜色取样前判断，保留白天灯光", () => {
  expect(lambertLamps).not.toContain("lampEnabled");
  expect(steadyPCF).toContain("dot(geometryNormal,directLight.direction)<=0. ? 1. : townShadow(");
  const skip = lambertLamps.indexOf("if(dot(geometryNormal,directLight.direction)<=0.)continue;");
  expect(skip).toBeGreaterThan(lambertLamps.indexOf("directLight.direction=mat3(viewMatrix)*delta"));
  expect(skip).toBeLessThan(lambertLamps.indexOf("vec4 light=texelFetchOffset"));
  expect(lambertLamps).toContain("mix(.30,1.,lampNight)");
});

it("地形在分支前求导，铺地复用预先计算的边缘权重，分支内仅按 LOD 0 采样", () => {
  for (const kind of ["meadow", "upland", "upland-outer", "rock"] as const) {
    const fs = compilePaint(kind).fragmentShader;
    const body = fs.slice(fs.indexOf("void main()"), fs.indexOf("#include <color_fragment>"));
    const branch = body.indexOf("if(");
    expect(branch).toBeGreaterThan(0);
    expect(body.lastIndexOf("snappedUv(")).toBeLessThan(branch);
    expect(body.slice(branch)).not.toMatch(/\b(?:fwidth|edgeWeight|tileAt)\(/);
    expect(body.slice(branch)).not.toMatch(/\b(?:splat|texture2D)\(/);
    expect(body.slice(branch)).toContain("textureLod(");
    if (kind === "upland" || kind === "upland-outer") {
      const paving = body.slice(body.indexOf("if(apron.x"));
      expect(paving).not.toContain("splat(");
      expect(paving).toContain("splatWeighted(");
      expect(paving).toContain("if(laid>0.)");
    }
  }
});

it("外圈地面保留原铺地、沙滩和叶影，裁掉内圈、焦散与晶体光", () => {
  const inner = compilePaint("upland"),
    outer = compilePaint("upland-outer");
  expect(outer.key).not.toBe(inner.key);
  expect(inner.fragmentShader).toContain("if(seam<=2.735)");
  expect(inner.fragmentShader).toContain("if(innerShade>0.)moss=mix(");
  expect(outer.fragmentShader).not.toMatch(/innerShade|grove|otherUv|lattice\(|crystalLight\(|cells\[/);
  for (const code of [
    "beach=splatWeighted",
    "apron.x<.48",
    "apron.z+.24*speck",
    "vec3 leafShade",
    "groundAO",
  ])
    expect(outer.fragmentShader).toContain(code);
});

it("外圈三角形整体在过渡带之外，分界顶点沿用同一组法线", () => {
  const near = new Set<string>(),
    shared = new Set<string>();
  let outerTriangles = 0;
  const kit = {
    add(g: T.BufferGeometry, paint: Kind) {
      if (paint === "upland" || paint === "upland-outer") {
        const p = g.getAttribute("position"),
          normal = g.getAttribute("normal");
        const index = g.getIndex()!;
        for (let i = 0; i < index.count; i += 3) {
          let planes = 15;
          for (let j = 0; j < 3; j++) {
            const id = index.getX(i + j);
            const x = p.getX(id),
              z = p.getZ(id);
            planes &= (x < -26.74 ? 1 : 0) | (x > 26.74 ? 2 : 0) | (z < -18.74 ? 4 : 0) | (z > 22.74 ? 8 : 0);
            if (Math.max(Math.abs(x) - 24, -16 - z, z - 20) < 3.6) {
              const key = [x, p.getY(id), z, normal.getX(id), normal.getY(id), normal.getZ(id)].join(",");
              if (paint === "upland") near.add(key);
              else if (near.has(key)) shared.add(key);
            }
          }
          if (paint === "upland-outer") {
            if (!planes) throw Error(`Outer triangle touches inner band at index ${i}`);
            outerTriangles++;
          }
        }
      }
      g.dispose();
    },
  };
  for (const surface of watershed(kit as unknown as Kit)) surface.dispose();
  expect(outerTriangles).toBeGreaterThan(0);
  expect(shared.size).toBeGreaterThan(0);
});

it("按叶片包围盒分别编译水下焦散和晶体光，缓存键互不冲突", () => {
  const keys = new Set<string>();
  for (const mask of ["none", "water", "crystal", "both"] as const) {
    const { fragmentShader, key } = compilePaint("lily", mask);
    keys.add(key);
    expect(fragmentShader.includes("lattice(")).toBe(mask === "water" || mask === "both");
    expect(fragmentShader.includes("crystalLight(")).toBe(mask === "crystal" || mask === "both");
  }
  expect(keys.size).toBe(4);
});
