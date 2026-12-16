import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { PRIMARY_READING_PATH } from "../../content/wiki/reading-paths";

type ModuleRegistry = Record<string, unknown>;
type RegisterFn = (pj: ModuleRegistry) => void;

async function loadRegister(relPath: string, exportName: string): Promise<RegisterFn> {
  const url = pathToFileURL(resolve(process.cwd(), relPath)).href;
  const mod = (await import(url)) as Record<string, unknown>;
  const fn = mod[exportName];
  if (typeof fn !== "function") {
    throw new Error(`Expected export ${exportName} in ${relPath}`);
  }
  return fn as RegisterFn;
}

describe("pixel-journey 硅基算力工坊体验契约", () => {
  it("完整注册 8 幕 40 篇主线数据、8 大等距工位与 24 段机制推演", async () => {
    const pj: ModuleRegistry = {};
    const registerSpine40 = await loadRegister(
      "experiences/pixel-journey/modules/spine40-data.js",
      "registerSpine40",
    );
    const registerCampusProps = await loadRegister(
      "experiences/pixel-journey/modules/campus-props.js",
      "registerCampusProps",
    );
    const registerCampusMap = await loadRegister(
      "experiences/pixel-journey/modules/campus-map.js",
      "registerCampusMap",
    );
    const registerSkyCinema1To4 = await loadRegister(
      "experiences/pixel-journey/modules/sky-cinema-1to4.js",
      "registerSkyCinema1To4",
    );
    const registerSkyCinema5To8 = await loadRegister(
      "experiences/pixel-journey/modules/sky-cinema-5to8.js",
      "registerSkyCinema5To8",
    );

    registerSpine40(pj);
    registerCampusProps(pj);
    registerCampusMap(pj);
    registerSkyCinema1To4(pj);
    registerSkyCinema5To8(pj);

    const spine = pj.Spine40 as {
      ACTS_DATA: Array<{ act: number; phaseChapters: number[][]; stops: Array<{ id: string; num: number }> }>;
    };
    const map = pj.CampusMap as {
      ZONES: Array<{ act: number; watchX: number; watchY: number }>;
      findPath: (sx: number, sy: number, ex: number, ey: number) => Array<{ x: number; y: number }>;
      isWalkablePoint: (x: number, y: number) => boolean;
    };
    type Lessons = Record<number, { phases: { label: string; caption: string; subtitle: string }[] }>;
    const sky14 = pj.SkyCinema1To4 as Lessons;
    const sky58 = pj.SkyCinema5To8 as Lessons;

    expect(spine.ACTS_DATA).toHaveLength(8);
    const totalStops = spine.ACTS_DATA.reduce((sum, a) => sum + a.stops.length, 0);
    expect(totalStops).toBe(40);

    expect(map.ZONES).toHaveLength(8);
    for (const z of map.ZONES) {
      expect(map.isWalkablePoint(z.watchX, z.watchY)).toBe(true);
    }

    for (let i = 0; i < map.ZONES.length - 1; i++) {
      const a = map.ZONES[i]!;
      const b = map.ZONES[i + 1]!;
      const path = map.findPath(a.watchX, a.watchY, b.watchX, b.watchY);
      expect(path.length).toBeGreaterThan(0);
    }

    for (let act = 1; act <= 8; act++) {
      const lesson = act <= 4 ? sky14[act] : sky58[act];
      expect(lesson?.phases).toHaveLength(3);
      const { phaseChapters, stops } = spine.ACTS_DATA[act - 1]!;
      expect(stops.map((s) => s.id)).toEqual(PRIMARY_READING_PATH.acts[act - 1]!.stops.map((s) => s.id));
      expect(phaseChapters).toHaveLength(lesson!.phases.length);
      for (const chapters of phaseChapters) expect(chapters.length).toBeGreaterThan(0);
      expect(new Set(phaseChapters.flat())).toEqual(new Set(stops.map((stop) => stop.num)));
      for (const phase of lesson!.phases) {
        expect(phase.label).toBeTruthy();
        expect(phase.caption).toBeTruthy();
        expect(phase.subtitle).toBeTruthy();
      }
    }
  });

  it("楼梯和楼下的同一投影点不能穿层，所有工位都能从楼下沿有效路径抵达", async () => {
    const pj: ModuleRegistry = {};
    const register = await loadRegister(
      "experiences/pixel-journey/modules/campus-map.js",
      "registerCampusMap",
    );
    register(pj);
    type Point = { x: number; y: number; floor: string };
    type Stop = { watchX: number; watchY: number; floor: string };
    const map = pj.CampusMap as {
      ZONES: Stop[];
      DISCOVERIES: (Stop & { id: string })[];
      SPAWN_POINT: Point;
      FOOT: Point;
      LANDING: Point;
      move: (pt: Point, dx: number, dy: number) => Point;
      belowDeck: (pt: Point, open: boolean) => boolean;
      destination: (x: number, y: number, inside: boolean, hero: Point) => Point;
      targetAt: (x: number, y: number, inside: boolean) => { id?: string; act?: number } | undefined;
      findPath: (x: number, y: number, x1: number, y1: number, from: string, to: string) => Point[];
      isWalkablePoint: (x: number, y: number, floor: string) => boolean;
    };
    expect(map.DISCOVERIES.map(({ id }) => id)).toEqual(["request", "network", "hardware", "benchmark"]);
    expect(map.isWalkablePoint(414, 454, "stairs")).toBe(true);
    expect(map.isWalkablePoint(414, 454, "lower")).toBe(true);
    // The same aim point hits a stair in overview and the terminal in the cutaway.
    expect(map.targetAt(584, 304, false)).toBeUndefined();
    expect(map.targetAt(584, 304, true)?.id).toBe("request");
    expect(map.targetAt(628, 380, false)?.id).toBe("request");
    expect(map.targetAt(790, 413, false)?.id).toBe("network");
    expect(map.targetAt(1146, 591, false)?.id).toBe("hardware");
    expect(map.targetAt(950, 608, false)?.id).toBe("benchmark");
    // A click at the seam must resolve to an accessible point. The back of
    // the eighth cabinet can be reached via the service aisle from either side.
    expect(map.isWalkablePoint(446, 496, "lower")).toBe(false);
    const seam = map.destination(446, 496, true, map.FOOT);
    const cabinet = { x: 1332, y: 742, floor: "lower" };
    for (const target of [seam, cabinet]) {
      const { x, y, floor } = map.FOOT;
      expect(map.findPath(x, y, target.x, target.y, floor, target.floor).at(-1)).toEqual(target);
      expect(map.findPath(target.x, target.y, x, y, target.floor, floor).at(-1)).toEqual(map.FOOT);
    }
    const descent = map.findPath(414, 454, 414, 454, "stairs", "lower");
    expect(descent.some((pt) => pt.y > 540)).toBe(true);
    for (const nook of map.DISCOVERIES) {
      for (const stop of map.ZONES) {
        const path = map.findPath(nook.watchX, nook.watchY, stop.watchX, stop.watchY, nook.floor, stop.floor);
        expect(path.at(-1)).toMatchObject({ x: stop.watchX, y: stop.watchY, floor: stop.floor });
        for (const pt of path) expect(map.isWalkablePoint(pt.x, pt.y, pt.floor)).toBe(true);
        expect(path.some((pt) => pt.floor === "stairs")).toBe(stop.floor === "upper");
      }
    }

    // Inspect the feet between bends as well as at the waypoints. Taking
    // a shortcut through the back aisle would trigger the optional download.
    const stops = [
      map.SPAWN_POINT,
      map.FOOT,
      ...map.ZONES.map(({ watchX: x, watchY: y, floor }) => ({ x, y, floor })),
    ];
    const all = [...stops, ...map.DISCOVERIES.map(({ watchX: x, watchY: y, floor }) => ({ x, y, floor }))];
    for (const start of all) {
      for (const end of all) {
        const route = map.findPath(start.x, start.y, end.x, end.y, start.floor, end.floor);
        expect(route.at(-1)).toEqual(end);
        const main = stops.includes(start) && stops.includes(end);
        let prev = start;
        for (const next of route) {
          const dx = next.x - prev.x;
          const dy = next.y - prev.y;
          const n = Math.ceil(Math.hypot(dx, dy) / 3);
          const floor = prev.floor === next.floor ? next.floor : "stairs";
          for (let i = 1; i < n; i++) {
            const x = prev.x + (dx * i) / n;
            const y = prev.y + (dy * i) / n;
            if (!map.isWalkablePoint(x, y, floor) || (main && map.belowDeck({ x, y, floor }, false))) {
              throw new Error(
                `Invalid segment on ${floor} at (${x}, ${y}) from ${JSON.stringify(start)} to ${JSON.stringify(end)}`,
              );
            }
          }
          prev = next;
        }
      }
    }
    let hero = map.SPAWN_POINT;
    for (let i = 0; i < 500 && hero.floor !== "lower"; i++) hero = map.move(hero, 0, 3);
    expect(hero).toEqual(map.FOOT);
    // North is the gallery, even immediately after finishing the descent.
    for (let i = 0; i < 110; i++) hero = map.move(hero, 0, -3);
    const request = map.DISCOVERIES[0]!;
    expect(hero).toEqual({ x: request.watchX, y: request.watchY, floor: "lower" });
    hero = map.FOOT;
    for (let i = 0; i < 265 && hero.floor !== "upper"; i++) hero = map.move(hero, -3, 0);
    expect(hero).toEqual(map.LANDING);
    for (let i = 0; i < 265 && hero.floor !== "lower"; i++) hero = map.move(hero, 0, 3);
    expect(hero).toEqual(map.FOOT);
    expect(map.move({ x: 414, y: 454, floor: "lower" }, 3, -3).floor).toBe("lower");
  });

  it("楼下四台设备的 16 段推演都有动画、对照实验和可读的知识库正文", async () => {
    type Lesson = {
      phases: { label: string; caption: string; alternate: string; subtitle: string; practice: string }[];
      scenes: unknown[];
      links: [string, string][];
      compare: string;
    };
    const url = pathToFileURL(resolve("experiences/pixel-journey/modules/workshop-lessons.js")).href;
    const { LESSONS } = (await import(url)) as { LESSONS: Record<string, Lesson> };
    const reading = new Set<string>();
    for (const [id, count] of Object.entries({ request: 3, network: 3, hardware: 4, benchmark: 6 })) {
      const lesson = LESSONS[id]!;
      expect(lesson.compare).toBeTruthy();
      expect(lesson.phases).toHaveLength(count);
      expect(lesson.scenes).toHaveLength(count);
      for (const [i, phase] of lesson.phases.entries()) {
        expect(typeof lesson.scenes[i]).toBe("function");
        for (const copy of [phase.label, phase.caption, phase.alternate, phase.subtitle, phase.practice])
          expect(copy).toBeTruthy();
      }
      for (const [slug] of lesson.links) {
        expect(readFileSync(resolve("wiki/concepts", `${slug}.md`), "utf8")).toContain(`id: ${slug}`);
        reading.add(slug);
      }
    }
    expect(reading.size).toBe(17);
  });

  it("注意力与采样使用各自的分数，Top-p 在累计达到阈值后截断并重新归一化", async () => {
    const url = pathToFileURL(resolve("experiences/pixel-journey/modules/cinema-examples.js")).href;
    const { attentionScores, attentionWeights, candidates, keptMass, nucleus, topP, softmax } = await import(
      url
    );
    expect(attentionScores).toEqual([1.8, 3.5, 1.6, 2.0]);
    expect(attentionWeights.map((p: number) => Math.round(100 * p))).toEqual([12, 64, 10, 14]);
    expect(softmax([1000, 1000])).toEqual([0.5, 0.5]);
    expect(softmax([1, 0], 0.5)[0]).toBeCloseTo(1 / (1 + Math.exp(-2)), 8);
    expect(topP).toBe(0.9);
    expect(candidates[0].probability + candidates[1].probability).toBeLessThan(topP);
    expect(keptMass).toBeCloseTo(0.90446396, 7);
    expect(nucleus.map((item: { short: string }) => item.short)).toEqual(["。51%", "呀28%", "粮21%"]);
    expect(nucleus.reduce((sum: number, item: { frac: number }) => sum + item.frac, 0)).toBeCloseTo(1, 9);
  });

  it("区分矩阵乘与算子片段加速，逐卡校验冷启动示例的 KV 池和图内存余量", async () => {
    const url = pathToFileURL(resolve("experiences/pixel-journey/modules/cinema-examples.js")).href;
    const { operatorTiming, startup, retry } = await import(url);
    expect(operatorTiming.baseUs).toBeCloseTo(320.19, 2);
    expect(operatorTiming.quantUs).toBeCloseTo(292.44, 2);
    expect(operatorTiming.matmulSpeedup).toBeCloseTo(1.312, 3);
    expect(operatorTiming.segmentSpeedup).toBeCloseTo(1.095, 3);
    for (const trial of [startup, retry]) {
      expect(trial.kv + trial.nonKV + trial.margin).toBeCloseTo(60.96, 2);
    }
    expect(startup.kv).toBeCloseTo(9.48, 2);
    expect(startup.margin).toBeCloseTo(4.88, 2);
    expect(startup.fits).toEqual([true, true, true, false]);
    expect(retry.kv).toBeCloseTo(5.22, 2);
    expect(retry.margin).toBeCloseTo(9.14, 2);
    expect(retry.fits).toEqual([true, true, true, true]);
  });

  it("测量示例区分并发上限、实际在途、窗内完成和延迟达标，首词与逐词时钟一致", async () => {
    const url = pathToFileURL(resolve("experiences/pixel-journey/modules/workshop-sample.js")).href;
    const { TIMED, CLOSED, CACHED, concurrencyAt, MEMORY, WINDOW_MS, CLIENT_LIMIT } = await import(url);
    // Independently integrate the trace instead of reusing the sample's event-based accounting.
    for (const sample of [TIMED, CLOSED]) {
      const inflight = new Uint8Array(WINDOW_MS);
      const running = new Uint8Array(WINDOW_MS);
      for (const row of sample.rows) {
        const last = row.tokens.at(-1);
        expect(row.ttft).toBe(row.tokens[0] - row.sent);
        expect(row.tpot).toBe((last - row.tokens[0]) / (row.tokens.length - 1));
        expect(row.e2e).toBe(last - row.sent);
        for (let ms = row.sent; ms < Math.min(last, WINDOW_MS); ms++) {
          inflight[ms] = inflight[ms]! + 1;
          if (ms >= row.start) running[ms] = running[ms]! + 1;
        }
      }
      expect(Math.max(...running)).toBe(2);
      expect(Math.max(...inflight)).toBe(sample.peak);
      expect(sample.peak).toBeLessThanOrEqual(CLIENT_LIMIT);
      expect(inflight.reduce((sum, n) => sum + n, 0) / WINDOW_MS).toBe(sample.average);
    }
    expect(concurrencyAt(TIMED.rows, 500)).toEqual({ running: 2, waiting: 1, inflight: 3 });
    expect(concurrencyAt(CLOSED.rows, 500)).toEqual({ running: 2, waiting: 2, inflight: 4 });
    // A and B completed at the very instant E and F were admitted.
    expect(concurrencyAt(CLOSED.rows, 600)).toEqual({ running: 2, waiting: 2, inflight: 4 });
    expect(TIMED.rows[2]).toMatchObject({
      sent: 400,
      start: 600,
      first: 840,
      tokens: [840, 920, 1080, 1200],
      ttft: 440,
      tpot: 120,
      e2e: 800,
    });
    expect(CLOSED.rows[2]).toMatchObject({ sent: 0, wait: 600, ttft: 840, tpot: 120, e2e: 1200 });
    expect(CACHED).toMatchObject({ wait: 200, prefill: 120, ttft: 320 });
    expect(TIMED.rows[5].end).toBe(2050);
    expect(TIMED.done).toHaveLength(5);
    expect(TIMED).toMatchObject({
      peak: 3,
      average: 2.125,
      issued: 3,
      qps: 2.5,
      outputRate: 10,
      totalRate: 30,
      p50: 440,
      p95: 540,
      goodput: 2,
    });
    expect(CLOSED).toMatchObject({
      peak: 4,
      average: 3,
      issued: 3,
      qps: 3,
      outputRate: 12,
      totalRate: 36,
      p50: 840,
      p95: 840,
      goodput: 1,
    });
    expect(MEMORY).toMatchObject([
      { kv: 8, capacity: 2, transferMs: 20, lowerBoundMs: 20 },
      { kv: 14, capacity: 3, transferMs: 10, lowerBoundMs: 12 },
    ]);
  });

  it("仅分发必要的轻量化精灵图资产且零绝对路径/旧印章残留", () => {
    const repoRoot = resolve(process.cwd());
    for (const name of ["porcelain", "basalt", "under-porcelain", "under-basalt"]) {
      const asset = resolve(repoRoot, "experiences/pixel-journey/art", `${name}.webp`);
      expect(statSync(asset).size).toBeLessThan(300 * 1024);
    }
    // Vite copies every file under public, including unreferenced character sheets.
    const publicArt = resolve(repoRoot, "public/experiences/pixel-journey");
    expect(readdirSync(publicArt)).toEqual(["technician.png"]);
    const sprite = resolve(publicArt, "technician.png");
    expect(statSync(sprite).size).toBeLessThan(80 * 1024);
    const file = readFileSync(sprite);
    expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([20 * 42, 2 * 8 * 60]);
    for (const name of ["under-porcelain", "under-basalt"]) {
      expect(statSync(resolve(repoRoot, "experiences/pixel-journey/art", `${name}.webp`)).size).toBeLessThan(
        16 * 1024,
      );
    }

    const entrySrc = readFileSync(resolve(repoRoot, "experiences/pixel-journey/index.js"), "utf8");
    expect(entrySrc).not.toMatch(/C:[\\/]+Users[\\/]/i);
    expect(entrySrc).not.toContain("云隐");
    expect(entrySrc).not.toContain("../../index.html");
  });
});
