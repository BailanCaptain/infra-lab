import { expect, it } from "vitest";
import { sizePools } from "./pdCapacity";

const shape = { p: 1, d: 1, pNodes: 1, dNodes: 1, transferMiB: 512 };
const load = { input: 8192, output: 256, qps: 4, reserve: 20, budget: 3 };

it("shows pressure relief and the crossover ratio without inventing a service rate", () => {
  const r = sizePools(shape, load);
  expect(r.current).toMatchObject({ nodes: 2, qps: null, inputRate: 40960, outputRate: 1280 });
  expect(r.candidates[1]).toMatchObject({ inputRate: 20480, outputRate: 1280 });
  expect(r.candidates[2]).toMatchObject({ inputRate: 40960, outputRate: 640 });
  expect(r.ratio).toBe(32);
  expect(r.transferRateGiB).toBe(2.5);
  expect(r.best).toBeNull();
});
it("can recommend either side, both, or neither at a fixed mix", () => {
  const p = sizePools(shape, load, { inputPerSecond: 20480, outputPerSecond: 1280 });
  expect(p.best).toMatchObject({ p: 2, d: 1, meets: true });
  expect(p.current.limiting).toEqual(["Prefill"]);
  const d = sizePools(shape, load, { inputPerSecond: 40960, outputPerSecond: 640 });
  expect(d.best).toMatchObject({ p: 1, d: 2, meets: true });
  expect(d.current.limiting).toEqual(["Decode"]);
  const both = sizePools(shape, { ...load, budget: 4 }, { inputPerSecond: 20480, outputPerSecond: 640 });
  expect(both.current.limiting).toEqual(["Prefill", "Decode"]);
  expect(both.best).toMatchObject({ p: 2, d: 2, qps: 4 });
  expect(both.candidates).toHaveLength(4);
  const link = sizePools(shape, load, {
    inputPerSecond: 40960,
    outputPerSecond: 1280,
    payloadGiBPerSecond: 1,
  });
  expect(link.current.limiting).toEqual(["跨池链路"]);
  expect(link.best).toEqual(link.current);
  expect(link.linkFits).toBe(false);
  expect(link.current.qps).toBeCloseTo(1.6);
  const over = sizePools({ ...shape, pNodes: 4 }, load, { inputPerSecond: 40960, outputPerSecond: 1280 });
  expect(over.best).toBeNull();
  expect(over.current.fits).toBe(false);
});
it("does not round an exact boundary up or manufacture capacity when a rate is invalid", () => {
  expect(
    sizePools(
      shape,
      { ...load, input: 3, output: 1, qps: 0.1, reserve: 0 },
      { inputPerSecond: 0.3, outputPerSecond: 0.1 },
    ).target?.nodes,
  ).toBe(2);
  expect(() => sizePools(shape, load, { inputPerSecond: 0, outputPerSecond: 0 })).toThrow();
  expect(() => sizePools({ ...shape, d: 0 }, load)).toThrow();
  expect(() => sizePools(shape, { ...load, reserve: 100 })).toThrow();
  expect(
    sizePools({ ...shape, p: 256 }, { ...load, budget: 600 }, { inputPerSecond: 1, outputPerSecond: 640 })
      .best?.p,
  ).toBe(256);
});
it("matches brute force even when a replica needs several nodes or the link saturates", () => {
  for (const pNodes of [1, 2, 4])
    for (const dNodes of [1, 3])
      for (const p of [1, 2])
        for (const d of [1, 3])
          for (const budget of [3, 10, 15])
            for (const link of [0.8, 1.8, 2.5, 60])
              for (const rate of [10800, 22222, 88000]) {
                const r = sizePools(
                  { pNodes, dNodes, p, d, transferMiB: 512 },
                  { ...load, budget },
                  { inputPerSecond: rate, outputPerSecond: 470, payloadGiBPerSecond: link },
                );
                const all = [];
                for (let a = p; a <= budget; a++)
                  for (let b = d; b <= budget; b++) {
                    const n = a * pNodes + b * dNodes;
                    if (n <= budget)
                      all.push({
                        n,
                        score: Math.min(4, 0.8 * Math.min((a * rate) / 8192, (b * 470) / 256, link * 2)),
                      });
                  }
                const oracle = all.sort((a, b) => b.score - a.score || a.n - b.n)[0];
                expect(r.best?.nodes).toBe(oracle?.n);
                if (oracle) expect(Math.min(4, r.best!.qps!)).toBeCloseTo(oracle.score, 9);
              }
});
