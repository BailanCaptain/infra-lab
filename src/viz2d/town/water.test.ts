import * as T from "three";
import { expect, it, vi } from "vitest";
import { dinghies } from "../../sim/town/wharf";
import { cos, sin } from "../../sim/town/world";
import { uniforms } from "./lighting";
import { TEXELS_PER_METRE } from "./texels";
import { waters } from "./water";
import { waterGrid } from "./waterGrid";

function slope() {
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute([-3, -3, -4, -3, 9, 6, 4, 1, -4], 3));
  return geometry;
}

it("格图沿 38 纹素世界格移动，覆盖负坐标与所有水位，双视口和滚轮缩放共用一次分配", () => {
  const dims = new T.Vector2(2560, 1384);
  const bed = slope();
  const flow = new T.DataTexture();
  const cells = waterGrid(uniforms(), flow, dims, [bed], true);
  const rt = cells.reserve(4096);
  const pass = vi.fn();
  const allocate = vi.spyOn(rt, "setSize");
  const { gridOrigin, useGrid } = cells.uniforms;
  try {
    expect(rt.depthBuffer).toBe(false);
    expect(rt.texture.type).toBe(T.FloatType);
    expect(rt.texture.minFilter).toBe(T.NearestFilter);
    expect(rt.texture.magFilter).toBe(T.NearestFilter);
    const mask = cells.grid.uniforms.waterMask!.value as T.DataTexture;
    const start = cells.grid.uniforms.maskOrigin!.value as T.Vector2;
    const marked = (x: number, z: number) =>
      (mask.image.data as Uint8Array)[
        (Math.floor(z * 2) - start.y) * mask.image.width + Math.floor(x * 2) - start.x
      ];
    expect(marked(-3 - 0.5 / TEXELS_PER_METRE, -4)).toBe(255);
    expect(marked(0, 0)).toBe(255);
    expect(marked(4 + 0.5 / TEXELS_PER_METRE, -4)).toBe(255);
    for (const w of [16.65, 29.2, 38.5]) {
      const h = (w * dims.y) / dims.x;
      for (const [x, z] of [
        [-33.107, -17.538],
        [22.438, 36.53],
      ] as const) {
        cells.prepare(x, z, w, h, pass, 4096);
        expect(useGrid.value).toBe(true);
        const origin = gridOrigin.value;
        const size = rt.viewport;
        expect(size.z).toBeLessThanOrEqual(Math.ceil(w * TEXELS_PER_METRE) + 3);
        for (const u of [-w / 2, w / 2])
          for (const v of [-h / 2, h / 2])
            for (const y of [-3.009, 9.009]) {
              const i = Math.floor((x + u) * TEXELS_PER_METRE) - origin.x;
              const j = Math.floor((z + (v + y * cos) / sin) * TEXELS_PER_METRE) - origin.y;
              expect(Number.isInteger(i) && i >= 0 && i < size.z).toBe(true);
              expect(Number.isInteger(j) && j >= 0 && j < size.w).toBe(true);
            }
      }
    }
    expect(pass).toHaveBeenCalledTimes(6);
    expect(pass).toHaveBeenLastCalledWith(rt, cells.grid);
    expect(allocate).not.toHaveBeenCalled();
    // At the same physical resolution the 1.6 px threshold is below 48 m.
    cells.prepare(0, 0, 48, (48 * dims.y) / dims.x, pass, 4096);
    expect(useGrid.value).toBe(false);
    dims.set(3840, 2160);
    cells.prepare(0, 0, 48, 27, pass, 4096);
    expect(useGrid.value).toBe(true);
    cells.prepare(0, 0, 48.1, 27, pass, 4096);
    expect(useGrid.value).toBe(false);
    cells.prepare(0, 0, 16.65, 9, pass, 512);
    expect(useGrid.value).toBe(false);
    expect(pass).toHaveBeenCalledTimes(7);
  } finally {
    cells.dispose();
    bed.dispose();
    flow.dispose();
  }
});

it("近景每帧更新格图，岸边保持逐像素折射与深度写入，鸟瞰依然按环境时间更新船头", () => {
  const dims = new T.Vector2(1440, 856);
  const env = uniforms();
  const background = new T.WebGLRenderTarget();
  const water = waters(env, background, dims, [slope()], true);
  const rt = water.reserve(4096);
  const surface = (water.scene.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>).material;
  const flow = surface.uniforms.flow!.value as T.DataTexture;
  const mask = water.grid.uniforms.waterMask!.value as T.DataTexture;
  const disposed = vi.fn();
  for (const resource of [water.grid, rt, flow, mask]) resource.addEventListener("dispose", disposed);
  const pass = vi.fn();
  try {
    expect(surface.depthWrite).toBe(true);
    expect(flow.magFilter).toBe(T.LinearFilter);
    expect(flow.minFilter).toBe(T.NearestFilter);
    expect(water.grid.uniforms.t).toBe(env.t);
    expect(water.grid.uniforms.flow!.value).toBe(flow);
    const shader = surface.fragmentShader;
    expect(shader).not.toContain("discard");
    const dry = shader.indexOf("if(depth<=.002)");
    expect(shader.slice(0, dry)).toContain("texture2D(flow,flowUV(p.xz))");
    expect(shader.slice(0, dry)).toContain("texture2D(flow,flowUV(cell))");
    expect(shader.slice(dry)).toMatch(/gl_FragColor=vec4\(direct.rgb,1.\);\s*return;/);
    expect(shader.slice(dry)).toContain("bend=driftWaves(p.xz,dir,phases,blend)");
    expect(shader.slice(dry)).toContain("texelFetch(waveGrid,index,0)");
    const reallocate = vi.spyOn(rt, "setSize");
    for (const [t, w] of [
      [1, 29.2],
      [2, 16.65],
      [3, 18],
      [4, 128],
    ] as const) {
      env.t.value = t;
      water.prepare(0, 0, w, (w * dims.y) / dims.x, pass, 4096);
      const axes = surface.uniforms.hullAxes!.value as Float32Array;
      for (const [i, boat] of dinghies.entries()) {
        const angle = boat.yaw + 0.024 * Math.cos(0.56 * (1.368 * t + boat.z));
        expect(axes[2 * i]).toBeCloseTo(Math.cos(angle), 6);
        expect(axes[2 * i + 1]).toBeCloseTo(-Math.sin(angle), 6);
      }
    }
    expect(pass).toHaveBeenCalledTimes(2);
    expect(reallocate).not.toHaveBeenCalled();
    expect(surface.uniforms.useGrid!.value).toBe(false);
  } finally {
    water.dispose();
    background.dispose();
  }
  expect(disposed).toHaveBeenCalledTimes(4);
});

it("缺少浮点颜色附件时不提交格图，仍可使用内联水波", () => {
  const flow = new T.DataTexture();
  const cells = waterGrid(uniforms(), flow, new T.Vector2(2560, 1384), [], false);
  const pass = vi.fn();
  cells.prepare(0, 0, 16.65, 9, pass, 4096);
  expect(pass).not.toHaveBeenCalled();
  expect(cells.uniforms.useGrid.value).toBe(false);
  expect(cells.uniforms.waveGrid.value).toBeNull();
  cells.dispose();
  flow.dispose();
});
