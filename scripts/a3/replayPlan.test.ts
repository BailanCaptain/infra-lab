import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { unpack } from "../../src/app/tools/studio/archive";
import { weightCatalog } from "../../src/sim/modelspec/modelslim";

function run(...args: string[]) {
  const r = spawnSync(
    process.execPath,
    ["--import", "tsx", "--import", "./scripts/a3/supportCsv.mjs", "scripts/a3/replayPlan.ts", ...args],
    { encoding: "utf8", timeout: 25000, maxBuffer: 4 * 1024 * 1024 },
  );
  if (r.error) throw r.error;
  return r;
}
it("uses the same model, module map and immutable weight revision as the workbench", () => {
  const id = "qwen3.5-397b-a17b";
  const args = ["--model", id];
  const list = run(...args, "--list-weights", "--json");
  expect(list.status, list.stderr).toBe(0);
  const q = weightCatalog.find((x) => x.model === id && x.label.startsWith("W4"))!;
  expect(JSON.parse(list.stdout)).toContainEqual(
    expect.objectContaining({
      revision: q.revision,
      descriptionSha256: q.descriptionSha256,
      available: true,
    }),
  );
  const plan = run(...args, "--weights", q.revision, "--plan");
  expect(plan.status, plan.stderr).toBe(0);
  const { m, s } = unpack(plan.stdout);
  expect(m.quant?.revision).toBe(q.revision);
  expect(m.source.quantPrecisionMap?.layers[0]?.expertLayout).toEqual({ span: 512, complete: true });
  expect(s.weightPrecision).toBe("w4a8");
}, 60000);
it("cannot overwrite an archive or select a quarantined duplicate", () => {
  const q = weightCatalog.find((x) => x.duplicateKeys?.length)!;
  const file = run("ignored.json", "--weights", q.revision);
  expect(file.status).toBe(1);
  expect(file.stderr).toContain("不能覆盖已有方案");
  const dup = run("--model", q.model, "--weights", q.revision, "--plan");
  expect(dup.status).toBe(1);
  expect(dup.stderr).toContain("同名权重");
}, 60000);

it("surfaces unbound static w8a8 MoE assumption once in text and in --json across normal, --size and --candidates for mixed and P/D", async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { pack } = await import("../../src/app/tools/studio/archive");
  const { defaultLoad } = await import("../../src/app/tools/studio/performance");
  const { starter } = await import("../../src/app/tools/studio/plan");
  const { getCatalogModel } = await import("../../src/sim/modelspec/catalog");
  const { UNBOUND_STATIC_W8A8_MOE_ASSUMPTION } = await import("../../src/sim/pareto/a3/operatorClock");

  const count = (text: string) => text.split(UNBOUND_STATIC_W8A8_MOE_ASSUMPTION).length - 1;
  const dir = mkdtempSync(join(tmpdir(), "a3-replay-w8a8-"));
  try {
    const m = getCatalogModel("qwen3.5-35b-a3b")!;
    const baseMoe = {
      ...starter(m),
      weightPrecision: "w8a8" as const,
      tpSize: 2,
      dpSize: 1,
      enableEp: false,
    };
    const w = { ...defaultLoad, concurrency: 2, input: 64, output: 2, budget: 2 };
    const mixedPath = join(dir, "mixed.json");
    const pdPath = join(dir, "pd.json");
    writeFileSync(mixedPath, pack({ m, s: baseMoe, w }, "w8a8-mixed"), "utf8");
    writeFileSync(
      pdPath,
      pack(
        {
          m,
          s: {
            ...baseMoe,
            split: true,
            connector: "MooncakeConnectorV1" as const,
            decode: {
              ...baseMoe.decode,
              weightPrecision: "w8a8" as const,
              tpSize: 2,
              dpSize: 1,
              enableEp: false,
            },
          },
          w,
        },
        "w8a8-pd",
      ),
      "utf8",
    );

    // 1. Normal replay (mixed & pd)
    for (const [file, extra] of [
      [mixedPath, ["--requests", "2"]],
      [pdPath, ["--requests", "2", "--link-gibps", "4"]],
    ] as const) {
      const textRun = run(file, ...extra);
      expect(textRun.status, textRun.stderr).toBe(0);
      expect(count(textRun.stdout)).toBe(1);

      const jsonRun = run(file, ...extra, "--json");
      expect(jsonRun.status, jsonRun.stderr).toBe(0);
      const parsed = JSON.parse(jsonRun.stdout);
      expect(parsed.info.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
    }

    // 2. --size (mixed & pd)
    for (const [file, extra] of [
      [mixedPath, ["--size", "--requests", "2", "--layout-limit", "3"]],
      [pdPath, ["--size", "--requests", "2", "--layout-limit", "3", "--link-gibps", "4"]],
    ] as const) {
      const textRun = run(file, ...extra);
      expect(textRun.status, textRun.stderr).toBe(0);
      expect(count(textRun.stdout)).toBe(1);

      const jsonRun = run(file, ...extra, "--json");
      expect(jsonRun.status, jsonRun.stderr).toBe(0);
      const parsed = JSON.parse(jsonRun.stdout);
      expect(parsed.info.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
      expect(parsed.result.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
    }

    // 3. --candidates (mixed & pd)
    for (const [file, extra] of [
      [mixedPath, ["--candidates", "--requests", "2", "--link-gibps", "4"]],
      [pdPath, ["--candidates", "--requests", "2", "--link-gibps", "4"]],
    ] as const) {
      const textRun = run(file, ...extra);
      expect(textRun.status, textRun.stderr).toBe(0);
      expect(count(textRun.stdout)).toBe(1);

      const jsonRun = run(file, ...extra, "--json");
      expect(jsonRun.status, jsonRun.stderr).toBe(0);
      const parsed = JSON.parse(jsonRun.stdout);
      expect(parsed.info.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
      expect(parsed.current.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120000);

it("rejects compensated multi-ULP concurrent overlaps and accepts exact zero-overlap abutments in --bench --json", async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { pack } = await import("../../src/app/tools/studio/archive");
  const { benchmarkCommand, readMeasurement } = await import("../../src/app/tools/studio/measurement");
  const { defaultLoad } = await import("../../src/app/tools/studio/performance");
  const { starter } = await import("../../src/app/tools/studio/plan");
  const { getCatalogModel } = await import("../../src/sim/modelspec/catalog");

  const dir = mkdtempSync(join(tmpdir(), "a3-replay-bench-ulp-"));
  try {
    const m = getCatalogModel("qwen3-8b")!;
    const s = starter(m);
    const w = { ...defaultLoad, concurrency: 1, input: 128, output: 4 };
    const cfg = { m, s, w };
    const { tag } = await benchmarkCommand(cfg);
    const planPath = join(dir, "plan.json");
    writeFileSync(planPath, pack(cfg, "qwen3-8b-c1"), "utf8");

    const buildBenchJson = (starts: readonly number[], latencies: readonly number[], duration = 2.5) =>
      JSON.stringify({
        num_prompts: starts.length,
        completed: starts.length,
        failed: 0,
        max_concurrency: 1,
        request_rate: "inf",
        duration,
        input_lens: starts.map(() => 128),
        output_lens: starts.map(() => 4),
        ttfts: latencies.map((l) => l * 0.5),
        latencies: [...latencies],
        start_times: [...starts],
        total_input_tokens: starts.length * 128,
        total_output_tokens: starts.length * 4,
        output_throughput: (starts.length * 4) / duration,
        infra_plan: tag,
        infra_cards: "1",
      });

    const E = 1734091234;
    const U = 2 ** -22;
    const P = 2 ** 31;
    const u = 2 ** -52;
    for (const [starts, lats, ok, dur] of [
      [[E, E + 0.3], [0.3, 0.3], true, 0.65],
      [[E, E + 1 - 3 * U], [1, 1], false, 2.5],
      [[E, E + 1 - 2 * U], [1, 1], false, 2.5],
      [[E, E + U], [4 * U, 4 * U], false, 1],
      [[E, E + U], [2 * U, 2 * U], false, 1],
      [[E, E + U], [0.5e-6, 0.5e-6], false, 1],
      [[0, U], [4 * U, 4 * U], false, 1],
      [[0, 1 - 2 ** -21], [1, 1], false, 2.5],
      [[P - 1, P - 2 * U], [1, 1], false, 2.5],
      [[0.125 + u / 2, 1.25 + u, 1.75 + 2 * u], [0.125, 0.5 + 3 * u, 0.25], false, 2.5],
      [[0.125 + u / 2, 1.25 + 2 * u, 1.25 + 3 * u], [0.125, u, u], true, 2.5],
      [[0, 1 - 2 ** -52], [1, 1], false, 2.5],
      [[1.1, 1.4], [0.3, 0.3], true, 1],
    ] as const) {
      for (const [st, lt] of [
        [starts, lats],
        [[...starts].reverse(), [...lats].reverse()],
      ] as const) {
        const raw = buildBenchJson(st, lt, dur);
        if (ok) expect(readMeasurement(raw).peakConcurrency).toBe(1);
        else expect(() => readMeasurement(raw)).toThrow(/并发/);
      }
    }

    // End-to-end CLI subprocess verification on all 3 counterexamples (forward & reversed):
    let idx = 0;
    for (const [starts, lats, ok] of [
      [[P - 1, P - 2 * U], [1, 1], false],
      [[0.125 + u / 2, 1.25 + u, 1.75 + 2 * u], [0.125, 0.5 + 3 * u, 0.25], false],
      [[0.125 + u / 2, 1.25 + 2 * u, 1.25 + 3 * u], [0.125, u, u], true],
    ] as const) {
      for (const [st, lt] of [
        [starts, lats],
        [[...starts].reverse(), [...lats].reverse()],
      ] as const) {
        const benchPath = join(dir, `bench-${idx++}.json`);
        writeFileSync(benchPath, buildBenchJson(st, lt), "utf8");
        const cli = run(planPath, "--bench", benchPath, "--json");
        if (ok) {
          expect(cli.status, cli.stderr).toBe(0);
          const parsed = JSON.parse(cli.stdout);
          expect(parsed.comparison.tier).toBe("matched");
          expect(parsed.comparison.accuracyEligible).toBe(true);
        } else {
          expect(cli.status).toBe(1);
          expect(cli.stderr).toContain("并发");
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120000);

it("P2-A7: --candidates --json omits browser-only timing buffers but keeps scores", async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { pack } = await import("../../src/app/tools/studio/archive");
  const { defaultLoad } = await import("../../src/app/tools/studio/performance");
  const { starter } = await import("../../src/app/tools/studio/plan");
  const { getCatalogModel } = await import("../../src/sim/modelspec/catalog");

  const dir = mkdtempSync(join(tmpdir(), "a3-replay-cand-json-"));
  try {
    const m = getCatalogModel("qwen3-8b")!;
    const file = join(dir, "plan.json");
    const w = { ...defaultLoad, concurrency: 4, input: 128, output: 4, budget: 2 };
    writeFileSync(file, pack({ m, s: starter(m), w }, "qwen3-8b-cand"), "utf8");
    const cli = run(file, "--candidates", "--requests", "16", "--json");
    expect(cli.status, cli.stderr).toBe(0);
    expect(cli.stdout).not.toMatch(/"profile"|"timings"/);
    const parsed = JSON.parse(cli.stdout);
    expect(Array.isArray(parsed.info.clockAssumptions)).toBe(true);
    const evaluated = [parsed.current, ...parsed.rows].filter((t) => t.values.length > 0);
    expect(evaluated.length).toBeGreaterThan(0);
    for (const t of evaluated)
      for (const v of t.values) {
        expect(v.profile).toBeUndefined();
        expect(typeof v.score.goodQps).toBe("number");
        expect(typeof v.outputPerCard).toBe("number");
        expect(typeof v.passes).toBe("boolean");
      }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 120000);
