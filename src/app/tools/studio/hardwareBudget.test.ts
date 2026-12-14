import { expect, it } from "vitest";
import { catalog, getCatalogModel } from "../../../sim/modelspec/catalog";
import { GIB } from "../../../sim/modelspec/deployCalculator";
import { parseHardwareDeployOverlayV2 } from "../../model/hardwareDeployOverlay";
import { hardwareDeployment } from "./hardware";
import { allocation, solve, starter } from "./plan";

const m = catalog.find((c) => c.name.includes("397B"))!;
const defaults = starter(m);
it("carries the visible logical device total and distinguishes post-KV work without shrinking the KV pool twice", () => {
  const s = { ...defaults, totalDeviceGiB: 61.34 };
  const out = solve(m, s);
  const plan = out.plans[0]!;
  const href = hardwareDeployment(m, s, out, 0)!.params;
  const pool = parseHardwareDeployOverlayV2(href.get("deploy"))!.pool!;
  const a = allocation(plan, 0);
  expect(pool.cardGiB).toBe(64);
  expect(pool.totalDeviceGiB).toBe(61.34);
  expect(pool.postKvGiB).toBeCloseTo(plan.stages[6].pointEstimateBytes / GIB, 3);
  expect(pool.runtimeGiB - pool.postKvGiB!).toBeCloseTo(a.runtime, 2);
  expect(pool.kvGiB).toBeCloseTo(a.kv, 3);
  expect(pool.weightGiB + pool.runtimeGiB + pool.kvGiB - pool.postKvGiB!).toBeCloseTo(a.budget, 2);
  expect(pool.ppStageBars![0]!.kvGiB).toBeCloseTo(a.kv, 3);
});

it("retains the runtime floor if BF16 weights alone already exceed the HBM budget", () => {
  const plan = solve(m, { ...defaults, weightPrecision: "bf16" }).plans[0]!;
  const a = allocation(plan, 0);
  expect(a.kv).toBe(0);
  const base = (plan.stages[3].pointEstimateBytes + plan.stages[4].pointEstimateBytes) / GIB;
  expect(base).toBeGreaterThan(1);
  expect(a.runtime).toBeCloseTo(base, 8);
  expect(a.over).toBeCloseTo(a.weight + base - a.budget, 8);
});

it("round-trips different visible capacities and PP budgets for both pools", () => {
  const small = getCatalogModel("qwen3-8b")!;
  const start = starter(small);
  const s = {
    ...start,
    split: true,
    ppSize: 2,
    totalDeviceGiB: 61.28,
    decode: { ...start.decode, ppSize: 2, totalDeviceGiB: 60.96 },
  };
  const out = solve(small, s);
  const href = hardwareDeployment(small, s, out, 1)!.params;
  const both = parseHardwareDeployOverlayV2(href.get("deploy"))!;
  for (const [i, pool] of [both.prefill!, both.decode!].entries()) {
    const plan = out.plans[i]!;
    expect(pool.totalDeviceGiB).toBe(i ? 60.96 : 61.28);
    for (const bar of pool.ppStageBars!) {
      const a = allocation(plan, bar.stage * pool.tp);
      expect(bar.wGiB).toBeCloseTo(a.weight, 3);
      expect(bar.kvGiB).toBeCloseTo(a.kv, 3);
      expect((bar.rtGiB ?? pool.runtimeGiB) - pool.postKvGiB!).toBeCloseTo(a.runtime, 2);
    }
  }
});

it("rejects impossible visible totals and post-KV costs without changing the nominal SKU", () => {
  const s = { ...defaults, totalDeviceGiB: 61.34 };
  const encoded = hardwareDeployment(m, s, solve(m, s), 0)!.params.get("deploy")!;
  const wire = JSON.parse(Buffer.from(encoded, "base64url").toString());
  const encode = (pl: object) => Buffer.from(JSON.stringify({ ...wire, pl })).toString("base64url");
  const legacy = { ...wire.pl, vg: undefined, pk: undefined };
  expect(parseHardwareDeployOverlayV2(encode(legacy))?.pool?.cardGiB).toBe(64);
  for (const patch of [
    { vg: 0 },
    { vg: 65 },
    { vg: "61" },
    { pk: 51 },
    { pk: -1 },
    { sb: [{ ...wire.pl.sb[0], rt: 0 }] },
    { sb: [{ ...wire.pl.sb[0], oom: "invalid" }] },
  ]) {
    expect(parseHardwareDeployOverlayV2(encode({ ...wire.pl, ...patch }))).toBeNull();
  }
});

it("keeps per-stage 310P workspace and separates the graph allowance", () => {
  const small = getCatalogModel("qwen3-8b")!;
  const a = { ...starter(small), cardId: "310p-24g" as const, ppSize: 3, tpSize: 2 };
  const result = solve(small, a);
  const href = hardwareDeployment(small, a, result, 0)!.params;
  const pool = parseHardwareDeployOverlayV2(href.get("deploy"))!.pool!;
  const stages = pool.ppStageBars!;
  expect(stages.length).toBe(3);
  expect(stages.some((bar) => bar.rtGiB !== undefined)).toBe(true);
  for (const bar of stages) {
    const x = allocation(result.plans[0]!, bar.stage * a.tpSize);
    expect((bar.rtGiB ?? pool.runtimeGiB) - pool.postKvGiB!).toBeCloseTo(x.runtime, 2);
    expect(x.weight + x.runtime + x.kv).toBeCloseTo(x.budget, 6);
  }
});
