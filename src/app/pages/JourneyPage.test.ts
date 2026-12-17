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
  it("完整注册 8 幕 40 篇主线数据、8 大等距工位与 31 段机制推演", async () => {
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
      expect(lesson?.phases).toHaveLength([3, 3, 3, 4, 4, 4, 6, 4][act - 1]!);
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
    const url = pathToFileURL(resolve("experiences/pixel-journey/modules/workshop-lessons.js")).href;
    const { LESSONS } = await import(url);
    const { defaults } = await import(new URL("workshop-sample.js", url).href);
    const reading = new Set<string>();
    for (const [id, count] of Object.entries({ request: 3, network: 3, hardware: 4, benchmark: 6 })) {
      const lesson = LESSONS[id]!;
      const settings = defaults[id];
      const sample = lesson.calculate(settings);
      const { key, target } = lesson.preset;
      const variant = typeof target === "function" ? target(settings[key]) : target;
      const compared = lesson.calculate({ ...settings, [key]: variant });
      expect(lesson.metric(compared)).not.toEqual(lesson.metric(sample));
      for (const field of lesson.controls) expect(settings[field.key]).toBeDefined();
      expect(lesson.phases).toHaveLength(count);
      expect(lesson.scenes).toHaveLength(count);
      for (const [i, phase] of lesson.phases.entries()) {
        expect(typeof lesson.scenes[i]).toBe("function");
        for (const copy of [
          phase.label,
          phase.caption(sample),
          phase.caption(compared),
          phase.subtitle,
          phase.practice,
        ])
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

  it("采样、回送和流式显示共用一组词元，混排对照仅更换目标间隔", async () => {
    const url = pathToFileURL(resolve("experiences/pixel-journey/modules/cinema-examples.js")).href;
    const {
      candidates,
      promptTokens,
      generatedTokens,
      generatedIds,
      processedTokens,
      shortIntervals,
      mixedIntervals,
    } = await import(url);
    expect(generatedTokens[0]).toBe(candidates[0].word);
    expect(generatedIds).toHaveLength(generatedTokens.length);
    expect(processedTokens).toEqual([...promptTokens, ...generatedTokens.slice(0, -1)]);
    expect(processedTokens).toHaveLength(7);
    expect(
      generatedTokens.reduce((count: number, _word: string, i: number) => count + promptTokens.length + i, 0),
    ).toBe(22);
    expect(mixedIntervals[5] - shortIntervals[5]).toBe(61);
    expect(mixedIntervals.filter((ms: number, i: number) => ms !== shortIntervals[i])).toHaveLength(1);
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
    const { defaults, latency, measure, memoryBudget, concurrencyAt, WINDOW_MS } = await import(url);
    const TIMED = measure(defaults.benchmark);
    const CLOSED = measure({ ...defaults.benchmark, closed: true });
    const CACHED = latency({ ...defaults.request, hit: 50 });
    const MEMORY = [16, 8].map((bits) => memoryBudget({ ...defaults.hardware, bits }));
    const CLIENT_LIMIT = defaults.benchmark.limit;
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

  it("每轮从上一轮的快照传值，归约后每卡仅有一个完整分片，收集后所有卡结果一致", async () => {
    const url = pathToFileURL(resolve("experiences/pixel-journey/modules/workshop-sample.js")).href;
    const { ring, defaults } = await import(url);
    expect(ring({ ranks: 4, payload: 10, rate: 25 }).totalMs).toBe(4.8);
    expect(ring({ ranks: 8, payload: 10, rate: 800 }).totalMs).toBe(0.175);
    for (const ranks of [2, 4, 8]) {
      const { frames, rounds, chunk, volume, totalMs } = ring({ ...defaults.network, ranks });
      expect(rounds).toBe(2 * (ranks - 1));
      expect(frames).toHaveLength(rounds + 1);
      expect(chunk * ranks).toBe(50);
      expect(volume).toBe((100 * (ranks - 1)) / ranks);
      expect(totalMs).toBe((volume * 8) / 200);
      const expected = Array.from({ length: ranks }, (_, j) =>
        frames[0].reduce((sum: number, row: number[]) => sum + row[j]!, 0),
      );
      for (const [step, grid] of frames.entries()) {
        for (const [rank, row] of grid.entries()) {
          expect(row.filter((v: number | null) => v !== null)).toHaveLength(1 + Math.abs(step - ranks + 1));
          if (step === ranks - 1) expect(row[rank]).toBe(expected[rank]);
        }
      }
      for (const row of frames.at(-1)) expect(row).toEqual(expected);
      expect(ring({ ...defaults.network, ranks, rate: 100 }).totalMs).toBe(totalMs * 2);
    }
  });

  it("超预算、零排队、客户端限流与窗内没有完成请求时，读数仍按实际边界计算", async () => {
    const url = pathToFileURL(resolve("experiences/pixel-journey/modules/workshop-sample.js")).href;
    const { defaults, latency, measure, memoryBudget, WINDOW_MS } = await import(url);
    expect(latency({ wait: 0, input: 4, hit: 75 })).toMatchObject({
      cached: 3,
      ttft: 30,
      saved: 90,
      reduction: 75,
    });
    expect(latency({ ...defaults.request, wait: 800, hit: 50 })).toMatchObject({ ttft: 920, saved: 120 });
    expect(memoryBudget({ ...defaults.hardware, size: 32 })).toMatchObject({
      deficit: 12,
      kv: 0,
      capacity: 0,
    });
    expect(memoryBudget({ ...defaults.hardware, context: 65536 })).toMatchObject({
      deficit: 0,
      kv: 8,
      capacity: 0,
    });
    for (const closed of [true, false]) {
      const blocked = measure({ limit: 1, rate: 6, input: 64, output: 16, closed });
      expect(blocked).toMatchObject({
        peak: 1,
        average: 1,
        issued: 0.5,
        qps: 0,
        goodput: 0,
        totalRate: 0,
        p50: null,
        p95: null,
      });
      expect(blocked.sent).toHaveLength(1);
      expect(blocked.rows[1].sent).toBeGreaterThan(WINDOW_MS);
      // At the exact right edge count a completion, but not the new admission.
      const edge = measure({ limit: 1, rate: 6, input: 64, output: 2, closed });
      expect(edge.rows[0].end).toBe(WINDOW_MS);
      expect(edge.rows[1].sent).toBe(WINDOW_MS);
      expect(edge.done).toHaveLength(1);
      expect(edge.sent).toHaveLength(1);
      const full = measure({ ...defaults.benchmark, limit: 1, closed });
      expect(full.done).toHaveLength(3);
      expect(full.sent).toHaveLength(4);
      expect(full.rows[1].sent).toBe(full.rows[0].end);
    }
  });

  it("昼夜两套图集能容纳所有精灵，双倍密度的设备在楼下只存一份", async () => {
    type Table = Record<string, [number, number, number, number, number, number, number?]>;
    const folder = resolve("experiences/pixel-journey");
    const { roomSprites, aisleSprites } = (await import(
      pathToFileURL(resolve(folder, "modules/workshop-sprites.js")).href
    )) as { roomSprites: Table; aisleSprites: Table };
    for (const name of ["crt", "network", "hardware", "spool"]) {
      expect(roomSprites[name]?.[6], name).toBe(2);
      expect(aisleSprites).not.toHaveProperty(name);
    }

    for (const [prefix, sprites, limit] of [
      ["", roomSprites, 300],
      ["under-", aisleSprites, 16],
    ] as const) {
      for (const theme of ["porcelain", "basalt"]) {
        const file = readFileSync(resolve(folder, "art", `${prefix}${theme}.webp`));
        expect(file.length).toBeLessThan(limit * 1024);
        // Lossless WebP packs the two 14-bit dimensions after the VP8L signature.
        expect(file.toString("ascii", 12, 16)).toBe("VP8L");
        const packed = file.readUInt32LE(21);
        const width = 1 + (packed & 0x3fff);
        const height = 1 + ((packed >>> 14) & 0x3fff);
        expect(Math.max(width, height)).toBeLessThanOrEqual(2048);
        for (const [id, [sx, sy, w, h, , , density = 1]] of Object.entries(sprites)) {
          expect(sx + w * density, id).toBeLessThan(width);
          expect(sy + h * density, id).toBeLessThan(height);
        }
      }
    }
  });

  it("仅分发必要的轻量化精灵图资产且零绝对路径/旧印章残留", () => {
    const repoRoot = resolve(process.cwd());
    // Vite copies every file under public, including unreferenced character sheets.
    const publicArt = resolve(repoRoot, "public/experiences/pixel-journey");
    expect(readdirSync(publicArt)).toEqual(["technician.png"]);
    const sprite = resolve(publicArt, "technician.png");
    expect(statSync(sprite).size).toBeLessThan(80 * 1024);
    const file = readFileSync(sprite);
    expect([file.readUInt32BE(16), file.readUInt32BE(20)]).toEqual([20 * 42, 2 * 8 * 60]);

    const entrySrc = readFileSync(resolve(repoRoot, "experiences/pixel-journey/index.js"), "utf8");
    expect(entrySrc).not.toMatch(/C:[\\/]+Users[\\/]/i);
    expect(entrySrc).not.toContain("云隐");
    expect(entrySrc).not.toContain("../../index.html");
  });
});
