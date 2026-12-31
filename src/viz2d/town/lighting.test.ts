import * as T from "three";
import { expect, it } from "vitest";
import { trails } from "../../sim/town/trails";
import type { palette } from "./atlas";
import { lambertLamps } from "./lanterns";
import { type Kind, makePaint, steadyPCF, uniforms } from "./lighting";

function compilePaint(kind: Kind) {
  const texture = new T.Texture();
  const art = { get: () => texture } as unknown as ReturnType<typeof palette>;
  const mat = makePaint(kind, art, uniforms());
  const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms;
  try {
    mat.onBeforeCompile(shader, {} as T.WebGLRenderer);
    return shader;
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
  expect(steadyPCF).toContain("dot(geometryNormal,directLight.direction)<=0. ? 1. : townShadow(");
  const skip = lambertLamps.indexOf("if(dot(geometryNormal,directLight.direction)<=0.)continue;");
  expect(skip).toBeGreaterThan(lambertLamps.indexOf("directLight.direction=mat3(viewMatrix)*delta"));
  expect(skip).toBeLessThan(lambertLamps.indexOf("vec4 light=texelFetchOffset"));
  expect(lambertLamps).toContain("mix(.30,1.,lampNight)");
});

it("地形在分支前求导，铺地复用预先计算的边缘权重，分支内仅按 LOD 0 采样", () => {
  for (const kind of ["meadow", "upland", "rock"] as const) {
    const fs = compilePaint(kind).fragmentShader;
    const body = fs.slice(fs.indexOf("void main()"), fs.indexOf("#include <color_fragment>"));
    const branch = body.indexOf("if(");
    expect(branch).toBeGreaterThan(0);
    expect(body.lastIndexOf("snappedUv(")).toBeLessThan(branch);
    expect(body.slice(branch)).not.toMatch(/\b(?:fwidth|edgeWeight|tileAt)\(/);
    expect(body.slice(branch)).toContain("textureLod(");
    if (kind === "upland") {
      const paving = body.slice(body.indexOf("if(apron.x"));
      expect(paving).not.toContain("splat(");
      expect(paving).toContain("splatWeighted(");
      expect(paving).toContain("if(laid>0.)");
    }
  }
});
