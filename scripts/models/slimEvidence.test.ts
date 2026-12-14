import { expect, it } from "vitest";
import { getCatalogModel } from "../../src/sim/modelspec/catalog";
import { weightCatalog } from "../../src/sim/modelspec/modelslim";
import pins from "./modelslim-pins.json";
import type { TensorMeta } from "./safetensors";
import { verifySlimHeaders } from "./slimEvidence";

function fixture() {
  const spec = getCatalogModel("qwen3.5-397b-a17b")!.spec;
  const l = spec.layers[0]!;
  if (l.mlp.kind !== "moe") throw Error("expected a routed layer");
  const model = { ...spec, numLayers: 1, layers: [{ ...l, mlp: { ...l.mlp, numExperts: 1 } }] };
  const gate = "model.layers.0.mlp.experts.0.gate_proj.weight";
  const desc: Record<string, unknown> = {};
  const tensors = new Map<string, TensorMeta>();
  let size = 0;
  for (const [proj, shape] of [
    ["gate_proj", [512, 4096]],
    ["up_proj", [512, 4096]],
    ["down_proj", [2048, 1024]],
  ] as const) {
    const key = "model.layers.0.mlp.experts.0." + proj + ".weight";
    desc[key] = "W4A8_DYNAMIC";
    const end = size + shape[0] * shape[1];
    tensors.set(key, { dtype: "I8", shape: [...shape], data_offsets: [size, end] });
    size = end;
  }
  const scan: Parameters<typeof verifySlimHeaders>[2] = {
    tensors,
    files: 2,
    totalFiles: 2,
    sha256: "a".repeat(64),
    indexSha256: "b".repeat(64),
    indexBytes: size,
    conflicts: [],
  };
  const verify = () => verifySlimHeaders(model, desc, scan);
  return { gate, desc, scan, verify };
}
it("ties the offline ledger to each complete pin and the original model", () => {
  expect(weightCatalog).toHaveLength(pins.length);
  const keys = new Set<string>();
  for (const [index, e] of weightCatalog.entries()) {
    const pin = pins[index]!;
    expect(e).toMatchObject(pin);
    expect(e.baseRevision).toBe(getCatalogModel(e.model)?.origin.revision);
    for (const sha of [e.indexSha256, e.headerSha256, e.descriptionSha256, e.configSha256])
      expect(sha).toMatch(/^[0-9a-f]{64}$/);
    expect(e.duplicateKeys?.length || 0).toBe(e.extra?.kind === "engram" ? 6 : 0);
    expect(e.tensorBytes - e.indexBytes).toBe(e.extra?.bytes ?? 0);
    expect(e.tensors).toBeGreaterThanOrEqual(e.weights);
    keys.add(e.model + "@" + e.revision);
  }
  expect(keys.size).toEqual(pins.length);
});
it("rejects a transposed, missing, unlisted, or incorrectly typed INT4 projection", () => {
  const { gate, desc, scan, verify } = fixture();
  expect(verify()).toMatchObject({ files: 2, tensors: 3, weights: 3, tensorBytes: 3 * 2 ** 21 });
  const t = scan.tensors.get(gate)!;
  t.shape = [1024, 2048];
  expect(verify).toThrow(/维度/);
  t.shape = [512, 4096];
  t.dtype = "BF16";
  expect(verify).toThrow(/打包/);
  t.dtype = "I8";
  delete desc[gate];
  expect(verify).toThrow(/未声明/);
  scan.tensors.delete(gate);
  expect(verify).toThrow(/缺少路由专家/);
});
it("keeps duplicate ownership distinct from byte totals, rejects conflicting metadata", () => {
  const { gate, scan, verify } = fixture();
  const shadow = { ...scan.tensors.get(gate)! };
  scan.conflicts.push({ key: gate, owner: "index.safetensors", file: "dup.safetensors", shadow });
  expect(verify()).toMatchObject({ duplicateKeys: [gate], tensorBytes: scan.indexBytes });
  shadow.dtype = "U8";
  expect(verify).toThrow(/同名张量/);
});
it("requires a matching typed rotation matrix to explain extra bytes", () => {
  const { desc, scan, verify } = fixture();
  const start = scan.indexBytes!;
  scan.tensors.set("rot.weight", {
    dtype: "BF16",
    shape: [4096, 4096],
    data_offsets: [start, start + 2 ** 25],
  });
  expect(verify).toThrow(/旋转矩阵/);
  desc.is_rot_used = true;
  expect(verify().extra).toEqual({ kind: "rot", bytes: 2 ** 25 });
  scan.indexBytes = start - 1;
  expect(verify).toThrow(/差额/);
});
