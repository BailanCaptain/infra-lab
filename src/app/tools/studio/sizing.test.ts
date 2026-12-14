import { expect, it } from "vitest";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { example, pairedQuota, planCapacity } from "../../../sim/pareto/a3/planning";
import { pack, unpack } from "./archive";
import { clientQuotas, defaultLoad, HISTORY_CONFLICT, historyConflict, requirements } from "./performance";
import { changePlan, solve, starter } from "./plan";
import { runSizing } from "./sizing";
import { sizingPlan } from "./sizingPlan";

const m = getCatalogModel("qwen3-8b")!;
const s = starter(m);
const w = { ...defaultLoad, input: 128, output: 16, concurrency: 7, budget: 4 };
const configuration = { m, s, w };

it("keeps paired reference arms separate and refuses extrapolation or a different hardware/load", () => {
  for (const model of ["qwen", "glm"] as const)
    for (const input of [8192, 131072]) {
      const goal = { ...example, model, input };
      const history = planCapacity(goal)!;
      expect(history.rows.length).toBeGreaterThan(2);
      for (const { concurrency, first, next, rate } of history.rows) {
        const ref = pairedQuota(goal, concurrency)!;
        expect(ref.kind).toBe("measured");
        expect(ref.value).toEqual({ concurrency, first, next, rate });
        expect(ref.nearby).toEqual([ref.value]);
      }
      expect(pairedQuota(goal, 65)).toMatchObject({ kind: "outside", value: null });
      expect(pairedQuota({ ...goal, output: 128 }, 2)).toBeNull();
      expect(pairedQuota({ ...goal, device: "950dt-128g" }, 2)).toBeNull();
    }
  const r = pairedQuota({ ...example, model: "qwen", input: 8192, percentile: "P95" }, 20)!;
  expect(r.kind).toBe("interpolated");
  expect(r.nearby.map((n) => n.concurrency)).toEqual([16, 32]);
  expect(r.value!.first).toBeGreaterThan(6000);
  expect(r.value!.next).toBeGreaterThan(60);
  expect((r.value!.rate * 3) / 256).toBeLessThan(4);
});

it("recomputes the placement after applying a sized candidate, including split pools", () => {
  for (const split of [false, true]) {
    const cfg = { m, s: { ...s, split, instanceCount: 2, decode: { ...s.decode, instanceCount: 2 } }, w };
    const { info, result, historical } = runSizing({
      configuration: cfg,
      requests: w.concurrency * 2,
      ...(split ? { payloadGiBps: 10 } : {}),
    });
    expect(info.workload.waves).toBe(2);
    expect(historical).toBeNull();
    expect(result.chosen).not.toBeNull();
    for (const row of result.rows.filter((r) => r.fits)) {
      const { patch, load } = sizingPlan(cfg, row);
      const next = changePlan(cfg.s, patch);
      const roundTrip = unpack(pack({ m, s: next, w: load }, "replay"));
      const out = solve(m, roundTrip.s, roundTrip.w.isolated);
      expect([out.cards, out.nodes]).toEqual([row.cards, row.nodes]);
      expect(roundTrip.w.concurrency).toBe(w.concurrency);
      if (row.mode === "pd")
        expect([roundTrip.s.instanceCount, roundTrip.s.decode.instanceCount]).toEqual([row.P, row.D]);
      else expect(roundTrip.s.instanceCount).toBe(row.instances);
    }
    const row = result.chosen!;
    expect(() => sizingPlan(cfg, { ...row, nodes: row.nodes + 10 })).toThrow();
    expect(() => sizingPlan(cfg, { ...row, cards: row.cards + 1 })).toThrow();
    expect(() => sizingPlan(cfg, { ...row, fits: false })).toThrow();
  }
});

it("keeps the edited service and alternative client cap separate and rejects a partial wave", () => {
  const r = runSizing({ configuration, varyConcurrency: true, maxLayouts: 12 });
  if (r.result.mode !== "mixed") throw Error();
  const pick = r.result.alternative!.chosen!;
  const { patch, load } = sizingPlan(configuration, pick);
  expect(load.concurrency).toBe(pick.perInstance * pick.instances);
  expect(w.concurrency).toBe(7);
  expect(patch).toEqual({ instanceCount: pick.instances });
  expect(() => runSizing({ configuration, requests: 8 })).toThrow(/轮次/);
  expect(() => runSizing({ configuration: { m, s, w: { ...w, input: 2 * s.maxModelLen } } })).toThrow(
    /上下文/,
  );
  expect(() => runSizing({ configuration: { m, s: { ...s, cardId: "a2-64g" }, w } })).toThrow();
});

it("reports the historical contrast even when no fixed-cap scenario sustains the target", () => {
  const q = getCatalogModel("qwen3.5-397b-a17b")!;
  const r = runSizing({ configuration: { m: q, s: starter(q), w: defaultLoad }, requests: 8 });
  expect(r.historical?.fixed?.trials.length).toBeGreaterThan(0);
  expect(r.historical?.best?.activeCards).toBe(20);
  expect(r.historical?.differences).toContain("EPLB");
});

it("splits clients round-robin per replica, never multiplying one total-concurrency curve", () => {
  expect(clientQuotas(60, 3)).toEqual([{ clients: 20, instances: 3 }]);
  expect(clientQuotas(62, 3)).toEqual([
    { clients: 21, instances: 2 },
    { clients: 20, instances: 1 },
  ]);
  expect(clientQuotas(2, 3)).toEqual([{ clients: 1, instances: 2 }]);
  expect(clientQuotas(8, 1)).toEqual([{ clients: 8, instances: 1 }]);
});

it("scales #22911 only for the published single-replica layout and surfaces a multi-replica conflict", () => {
  const q = getCatalogModel("qwen3.5-397b-a17b")!;
  const base = starter(q);
  const fleet = { ...base, instanceCount: 3 };
  const load = { ...defaultLoad, concurrency: 60 };
  const out = solve(q, fleet, false);
  expect(out.cards).toBe(12);
  const history = requirements(q, fleet, load, out)!.history!;
  expect(history.trials).toHaveLength(1);
  expect(history.trials[0]).toMatchObject({ clients: 20, instances: 3 });
  expect(history.trials[0]!.reference).toMatchObject({ kind: "interpolated", support: "miss" });
  expect(history.latencyRisk).toBe(true);
  expect(history.cards).toEqual({ throughput: 20, joint: 24 });
  expect(historyConflict(history, true)).toBe(history);
  expect(historyConflict(history, false)).toBeNull();
  expect(HISTORY_CONFLICT).toContain("同模型公开压测显示需要更多资源");
  const uneven = requirements(q, fleet, { ...load, concurrency: 62 }, out)!.history!;
  expect(uneven.trials.map((t) => [t.clients, t.instances])).toEqual([
    [21, 2],
    [20, 1],
  ]);
  const single = requirements(q, base, defaultLoad, solve(q, base, false))!;
  expect(single.peer?.concurrency).toBe(8);
  expect(single.history?.trials).toEqual([
    expect.objectContaining({
      clients: 8,
      instances: 1,
      reference: expect.objectContaining({ kind: "measured" }),
    }),
  ]);
  // Any per-replica layout change makes the published group incomparable.
  for (const change of [
    { tpSize: 8, dpSize: 1 },
    { weightPrecision: "w8a8_dynamic" as const },
    { enableEp: false },
    { numSpecTokens: 1 },
    { cardId: "a2-64g" as const },
    { split: true },
  ]) {
    const plan = changePlan(fleet, change);
    const other = solve(q, plan, false);
    expect(requirements(q, plan, load, other)!.history).toBeNull();
  }
  const regrouped = changePlan(fleet, { tpSize: 8, dpSize: 1 });
  const sized = runSizing({
    configuration: { m: q, s: regrouped, w: { ...load, concurrency: 6 } },
    requests: 6,
  });
  expect(sized.historical).toBeNull();
});

it("shows the KV-robust layout beside an unstable point choice for fixed and adjustable concurrency", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { SizingResults } = await import("./SizingResults");
  const render = (cfg: typeof configuration, report: ReturnType<typeof runSizing>) =>
    renderToStaticMarkup(
      createElement(SizingResults, {
        report,
        configuration: cfg,
        change: () => {},
        set: () => {},
        link: () => {},
      }),
    );
  const stable = "在预计 KV 容量区间内，模拟的调度结果不变";
  const none = "已评估的布局中，暂无同时满足目标且在预计 KV 容量区间内保持调度稳定的方案。";
  const expectChoice = (
    html: string,
    sweep: { chosen: { kvStable: boolean } | null; kvStableChoice: { kvStable: boolean } | null },
  ) => {
    if (!sweep.chosen) return;
    if (sweep.chosen.kvStable) expect(html).toContain(stable);
    else if (sweep.kvStableChoice) {
      expect(html).toContain("点估方案");
      expect(html).toContain("KV 稳健方案");
      expect(html).toContain('aria-label="试用 KV 稳健方案"');
    } else expect(html).toContain(none);
  };
  let seen = 0;
  for (const concurrency of [7, 24, 64]) {
    const cfg = { m, s, w: { ...w, concurrency } };
    const report = runSizing({ configuration: cfg, varyConcurrency: true, maxLayouts: 12 });
    if (report.result.mode !== "mixed") throw Error();
    const html = render(cfg, report);
    expectChoice(html, report.result);
    expectChoice(html, report.result.alternative!);
    seen += Number(!!report.result.chosen) + Number(!!report.result.alternative?.chosen);
    expect(html).toContain("达标 QPS 只计同时满足两项时延的请求");
  }
  expect(seen).toBeGreaterThan(0);
  const single = { m, s, w: { ...w, output: 1 } };
  const html = render(single, runSizing({ configuration: single }));
  expect(html).toContain("无 TPOT");
  expect(html).not.toContain("同时满足两项时延");

  // P3-02: Deterministic side-by-side KvChoice verification scoped separately to fixed & adjustable sections,
  // plus invoking both trial buttons to verify applied instanceCount and total concurrency.
  const { applySizedRow, KvChoice } = await import("./SizingResults");
  const baseReport = runSizing({ configuration, varyConcurrency: true, maxLayouts: 12 });
  if (baseReport.result.mode !== "mixed" || !baseReport.result.alternative)
    throw Error("expected mixed report");
  const fixedFit = baseReport.result.rows.filter((r) => r.fits);
  const altFit = baseReport.result.alternative.rows.filter((r) => r.fits);
  expect(fixedFit.length).toBeGreaterThanOrEqual(2);
  expect(altFit.length).toBeGreaterThanOrEqual(2);
  const fixedPoint = { ...fixedFit[0]!, kvStable: false };
  const fixedRobust = { ...fixedFit[1]!, kvStable: true };
  const altPoint = { ...altFit[0]!, kvStable: false };
  const altRobust = { ...altFit[1]!, kvStable: true };
  const deterministic: typeof baseReport = {
    ...baseReport,
    result: {
      ...baseReport.result,
      chosen: fixedPoint,
      kvStableChoice: fixedRobust,
      alternative: {
        ...baseReport.result.alternative,
        chosen: altPoint,
        kvStableChoice: altRobust,
      },
    },
  };
  const bothHtml = render(configuration, deterministic);
  const [fixedSection, altSection] = bothHtml.split('aria-label="调整并发后的模拟对照"');
  expect(fixedSection).toContain('aria-label="规模推算结果"');
  expect(altSection).toBeDefined();
  for (const section of [fixedSection!, altSection!]) {
    expect(section).toContain("点估方案");
    expect(section).toContain("KV 稳健方案");
    expect(section).toContain('aria-label="试用 KV 稳健方案"');
  }
  const clickTrial = (tree: unknown, label: string) => {
    const queue = [tree];
    while (queue.length) {
      const node = queue.shift();
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node)) {
        queue.push(...node);
        continue;
      }
      const props = (node as { props?: Record<string, unknown> }).props;
      if (props?.["aria-label"] === label && typeof props.onClick === "function") {
        (props.onClick as () => void)();
        return;
      }
      if (props?.children !== undefined) queue.push(props.children);
    }
    throw Error("button not found: " + label);
  };
  const baseRow = baseReport.result.base;
  for (const [chosenRow, robustRow] of [
    [fixedPoint, fixedRobust],
    [altPoint, altRobust],
  ] as const) {
    const captured: { patch: unknown; load: typeof configuration.w | null } = { patch: null, load: null };
    const kvTree = KvChoice({
      chosen: chosenRow,
      robust: robustRow,
      complete: true,
      base: baseRow,
      apply: (row) =>
        applySizedRow(
          configuration,
          row,
          (p) => {
            captured.patch = p;
          },
          (l) => {
            captured.load = l;
          },
        ),
    });
    if (`${chosenRow.instances}/${chosenRow.concurrency}` !== `${baseRow.instances}/${baseRow.concurrency}`) {
      clickTrial(kvTree, "试用 点估方案");
      expect(captured.patch).toEqual({ instanceCount: chosenRow.instances });
      expect(captured.load?.concurrency).toBe(chosenRow.concurrency);
    }
    clickTrial(kvTree, "试用 KV 稳健方案");
    expect(captured.patch).toEqual({ instanceCount: robustRow.instances });
    expect(captured.load?.concurrency).toBe(robustRow.concurrency);
  }
});

it("flags conservative joint-goodput shortfalls in sizing and discloses both 20-card C80 and 24-card C96 bounds on fixed concurrency", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { SizingResults } = await import("./SizingResults");
  const { referenceSettings } = await import("./performance");
  const q = getCatalogModel("qwen3.5-397b-a17b")!;
  const plan = changePlan(starter(q), { ...referenceSettings(q, defaultLoad), instanceCount: 5 });
  const load = { ...defaultLoad, concurrency: 80 };
  const cfg = { m: q, s: plan, w: load };
  const raw = runSizing({ configuration: cfg, requests: 80, maxLayouts: 6 });
  if (raw.result.mode !== "mixed" || !raw.historical?.fixed) throw Error("expected comparable mixed sizing");
  // Controlled passing candidate at 5 replicas x C16 = C80 (20 physical cards):
  const fiveReplicaRow = raw.result.rows.find((r) => r.instances === 5) ?? {
    ...raw.result.base,
    instances: 5,
    cards: 20,
    nodes: 3,
    concurrency: 80,
    perInstance: 16,
    quotas: [{ clients: 16, instances: 5 }],
  };
  const passingFive = { ...fiveReplicaRow, fits: true };
  // Re-evaluate via runSizing's historical contract when the 5-replica C80 candidate passes simulation:
  const { historyConflict } = await import("./performance");
  const fixedHistory = {
    ...raw.historical.fixed,
    ...(fiveReplicaRow === raw.result.chosen
      ? {}
      : requirements(q, plan, load, solve(q, plan, false))!.history!),
  };
  expect(fixedHistory.latencyRisk).toBe(false);
  expect(fixedHistory.rateRisk).toBe(false);
  expect(fixedHistory.jointRisk).toBe(true);
  const patched: typeof raw = {
    ...raw,
    result: { ...raw.result, chosen: passingFive },
    historical: {
      ...raw.historical,
      fixed: { ...fixedHistory, conflict: historyConflict(fixedHistory, passingFive.fits) !== null },
    },
  };
  expect(patched.historical!.fixed!.conflict).toBe(true);
  const html = renderToStaticMarkup(
    createElement(SizingResults, {
      report: patched,
      configuration: cfg,
      change: () => {},
      set: () => {},
      link: () => {},
    }),
  );
  expect(html).toContain("20 张物理卡");
  expect(html).toContain("总并发 80");
  expect(html).toContain("24 张物理卡");
  expect(html).toContain("总并发 96");
  expect(html).not.toContain("同模型公开压测显示需要更多资源");

  // Unpatched real runSizing end-to-end checks across fixed + adjustable paths and all 3 Batch 2.3.2 cross-cases:
  const singlePlan = changePlan(starter(q), referenceSettings(q, defaultLoad));
  const renderSizing = (c: { m: typeof q; s: typeof singlePlan; w: typeof defaultLoad }, rep: typeof raw) =>
    renderToStaticMarkup(
      createElement(SizingResults, {
        report: rep,
        configuration: c,
        change: () => {},
        set: () => {},
        link: () => {},
      }),
    );

  // (a) Real solver fixed + adjustable joint-unproven (1xC16, 0.72 QPS / 20% reserve -> 0.9 QPS required):
  const realJointCfg = {
    m: q,
    s: singlePlan,
    w: { ...defaultLoad, concurrency: 16, qps: 0.72, reserve: 20, budget: 2 },
  };
  const realJoint = runSizing({
    configuration: realJointCfg,
    requests: 16,
    varyConcurrency: true,
    maxLayouts: 6,
  });
  expect(realJoint.result.chosen?.cards).toBe(4);
  expect(realJoint.historical?.fixed?.conflict).toBe(true);
  expect(realJoint.historical?.fixed?.issue).toBe("joint-unproven");
  expect(realJoint.historical?.flexible?.conflict).toBe(true);
  const realJointHtml = renderSizing(realJointCfg, realJoint);
  expect(realJointHtml).toContain("4 张物理卡");
  expect(realJointHtml).toContain("8 张物理卡");

  // (b) P2-03 residual: Real solver C16 rounding tie (5963.06 / 58.46, 0.6 QPS / 20% reserve) + 5xC16=C80 tie:
  const c16TieCfg = {
    m: q,
    s: singlePlan,
    w: {
      ...defaultLoad,
      concurrency: 16,
      qps: 0.6,
      reserve: 20,
      first: 5963.06,
      next: 58.46,
      isolated: true,
      budget: 1,
    },
  };
  const realTie16 = runSizing({
    configuration: c16TieCfg,
    requests: 64,
    varyConcurrency: true,
    maxLayouts: 4,
  });
  expect(realTie16.historical?.fixed?.conflict).toBe(true);
  const tie16Html = renderSizing(c16TieCfg, realTie16);
  expect(tie16Html).toContain("舍入边界");
  expect(tie16Html).toContain("保守下界");
  expect(tie16Html).not.toMatch(/公开压测[^。]*时延[^。]*满足/);

  // P3-03: Unpatched real runSizing at C80 (maxLayouts: 3 samples 1, 5, 6 replicas -> selects 5 replicas, 20 cards, C80):
  const c80TieCfg = {
    m: q,
    s: plan,
    w: { ...load, first: 5963.06, next: 58.46 },
  };
  const realTie80 = runSizing({
    configuration: c80TieCfg,
    requests: 320,
    varyConcurrency: true,
    maxLayouts: 3,
  });
  if (realTie80.result.mode !== "mixed") throw Error("expected mixed C80 sizing");
  expect(realTie80.result.chosen).toMatchObject({ instances: 5, cards: 20, concurrency: 80 });
  expect(realTie80.historical?.fixed?.conflict).toBe(true);
  const tie80Html = renderSizing(c80TieCfg, realTie80);
  expect(tie80Html).toContain("舍入边界");
  expect(tie80Html).not.toMatch(/公开压测[^。]*时延[^。]*满足/);

  // (c) P2-06: Real solver C15 interpolated (0.72 QPS / 20% reserve, jointLowQps === null):
  const c15Cfg = {
    m: q,
    s: singlePlan,
    w: { ...defaultLoad, concurrency: 15, qps: 0.72, reserve: 20, isolated: true, budget: 1 },
  };
  const real15 = runSizing({ configuration: c15Cfg, requests: 60, varyConcurrency: true, maxLayouts: 4 });
  expect(real15.historical?.fixed?.conflict).toBe(true);
  expect(real15.historical?.fixed?.jointLowQps).toBeNull();
  const c15Html = renderSizing(c15Cfg, real15);
  expect(c15Html).toContain("档间插值");
  expect(c15Html).not.toContain("下界低于目标");
  expect(c15Html).not.toContain("下界不足");

  // (d) P2-07: Real solver C1 at 1049.77 / 60 ms (0.03 QPS / 20% reserve -> jointLowQps 0.042802 > 0.0375 meets, support unknown):
  const c1TieCfg = {
    m: q,
    s: singlePlan,
    w: {
      ...defaultLoad,
      concurrency: 1,
      qps: 0.03,
      reserve: 20,
      first: 1049.77,
      next: 60,
      isolated: true,
      budget: 1,
    },
  };
  const realTie1 = runSizing({ configuration: c1TieCfg, requests: 4, varyConcurrency: true, maxLayouts: 4 });
  expect(realTie1.historical?.fixed?.jointEvidence).toBe("meets");
  expect(realTie1.historical?.fixed?.jointRisk).toBe(false);
  expect(realTie1.historical?.fixed?.conflict).toBe(true);
  expect(realTie1.historical?.flexible?.conflict).toBe(true);
  const c1TieHtml = renderSizing(c1TieCfg, realTie1);
  const [c1FixedHtml, c1AltHtml] = c1TieHtml.split('aria-label="调整并发后的模拟对照"');
  for (const part of [c1FixedHtml!, c1AltHtml!]) {
    expect(part).toContain("舍入边界");
    expect(part).toContain("已覆盖");
    expect(part).not.toContain("下界不足");
    expect(part).not.toContain("下界低于目标");
    expect(part).not.toMatch(/公开压测[^。]*时延[^。]*满足/);
  }
});

it("interprets inferred bandwidth as an ideal lower bound and retains a feasible wider-link case", () => {
  const cfg = { m, s: { ...s, split: true }, w };
  const { result: r } = runSizing({ configuration: cfg, requests: 14 });
  if (r.mode !== "pd") throw Error();
  expect(r.assumed).toBe(true);
  expect(r.minimum).toBeCloseTo(r.payloadGiBps, 10);
  expect(r.fastest!.score.goodQps).toBeLessThan(r.required);
  expect(r.chosen).toBeNull();
  const doubled = r.bands.find((b) => b.ratio === 2)!;
  expect(doubled.chosen).not.toBeNull();
  const explicit = runSizing({ configuration: cfg, requests: 14, payloadGiBps: doubled.payloadGiBps });
  expect(explicit.result.chosen).toEqual(doubled.chosen);
});

it("applies the same whole-transfer curve to every split layout and scales its latency at each sensitivity", () => {
  const cfg = { m, s: { ...s, split: true }, w: { ...w, input: 1024 } };
  const input = { configuration: cfg, requests: 14 };
  const { result: r } = runSizing({ ...input, transferProfile: "memfabric-get" });
  if (r.mode !== "pd") throw Error();
  expect(r.assumed).toBe(false);
  expect(r.curve).toMatchObject({ exact: 0, interpolated: 14 });
  for (const band of r.bands) {
    const { result: fixed } = runSizing({ ...input, payloadGiBps: band.payloadGiBps });
    expect(fixed.rows.length).toBeGreaterThan(1);
    expect(band.rows).toHaveLength(fixed.rows.length);
    for (const [i, row] of band.rows.entries()) {
      expect(row.score.firstMs).toBeCloseTo(fixed.rows[i]!.score.firstMs, 8);
      expect(row.score.goodQps).toBeCloseTo(fixed.rows[i]!.score.goodQps, 8);
    }
  }
  expect(() => runSizing({ ...input, transferProfile: "hccl-p2d", overheadMs: 0 })).toThrow(/固定开销/);
  expect(() => runSizing({ ...input, configuration, transferProfile: "hccl-p2d" })).toThrow(/混部/);
});

it("links only exact public workload and precision, never copying the report into fixed-concurrency simulation", () => {
  const glm = getCatalogModel("glm-5.2")!;
  const plan = {
    ...starter(glm),
    cardId: "a3-die64g",
    weightPrecision: "w8a8_dynamic",
    tpSize: 8,
    dpSize: 2,
    split: false,
  } as const;
  const load = {
    ...defaultLoad,
    input: 4096,
    output: 1024,
    concurrency: 64,
    first: 150000,
    next: 200,
    qps: 1,
    budget: 4,
    percentile: "P95",
  } as const;
  const out = solve(glm, plan, false);
  const rows = requirements(glm, plan, load, out)!.observed;
  expect(rows.map((x) => x.value.series).sort()).toEqual(["glm52-baseline-4k", "glm52-matrix-4k"]);
  expect(rows.find((x) => x.value.series === "glm52-matrix-4k")!.value).toMatchObject({
    fixed: { rate: "miss" },
    conservative: { cards: 40 },
  });
  expect(rows.every((x) => x.unknown.includes("权重提交") && x.url.startsWith("https://"))).toBe(true);
  expect(requirements(glm, plan, { ...load, output: 1025 }, out)!.observed).toEqual([]);
  const other = { ...plan, weightPrecision: "w4a8" } as const;
  expect(requirements(glm, other, load, solve(glm, other, false))!.observed).toEqual([]);
});

it("propagates and renders unbound static w8a8 MoE assumptions in mixed and P/D sizing without changing layout scores", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { UNBOUND_STATIC_W8A8_MOE_ASSUMPTION } = await import("../../../sim/pareto/a3/operatorClock");
  const { SizingResults } = await import("./SizingResults");

  const qwenMoe = getCatalogModel("qwen3.5-35b-a3b")!;
  const baseMoe = {
    ...starter(qwenMoe),
    weightPrecision: "w8a8" as const,
    tpSize: 2,
    dpSize: 1,
    enableEp: false,
  };
  const load = { ...w, input: 64, output: 2, concurrency: 2, budget: 2 };

  const mixedCfg = { m: qwenMoe, s: baseMoe, w: load };
  const mixedReport = runSizing({ configuration: mixedCfg, requests: 4, varyConcurrency: true });
  expect(mixedReport.info.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(mixedReport.result.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  const mixedHtml = renderToStaticMarkup(
    createElement(SizingResults, {
      report: mixedReport,
      configuration: mixedCfg,
      change: () => {},
      set: () => {},
      link: () => {},
    }),
  );
  expect(mixedHtml).toContain(UNBOUND_STATIC_W8A8_MOE_ASSUMPTION);

  const pdCfg = {
    m: qwenMoe,
    s: {
      ...baseMoe,
      split: true,
      connector: "MooncakeConnectorV1" as const,
      decode: { ...baseMoe.decode, weightPrecision: "w8a8" as const, tpSize: 2, dpSize: 1, enableEp: false },
    },
    w: load,
  };
  const pdReport = runSizing({ configuration: pdCfg, requests: 4, payloadGiBps: 4 });
  expect(pdReport.info.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  expect(pdReport.result.clockAssumptions).toEqual([UNBOUND_STATIC_W8A8_MOE_ASSUMPTION]);
  const pdHtml = renderToStaticMarkup(
    createElement(SizingResults, {
      report: pdReport,
      configuration: pdCfg,
      change: () => {},
      set: () => {},
      link: () => {},
    }),
  );
  expect(pdHtml).toContain(UNBOUND_STATIC_W8A8_MOE_ASSUMPTION);
});
