import { existsSync, readFileSync, statSync } from "node:fs";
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
      findPath: (x: number, y: number, x1: number, y1: number, from: string, to: string) => Point[];
      isWalkablePoint: (x: number, y: number, floor: string) => boolean;
    };
    expect(map.DISCOVERIES.map(({ id }) => id)).toEqual(["request", "network", "hardware", "benchmark"]);
    expect(map.isWalkablePoint(414, 454, "stairs")).toBe(true);
    expect(map.isWalkablePoint(414, 454, "lower")).toBe(true);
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
    const stops = [map.SPAWN_POINT, ...map.ZONES.map(({ watchX: x, watchY: y, floor }) => ({ x, y, floor }))];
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
    let hero = map.FOOT;
    for (let i = 0; i < 160 && hero.floor !== "upper"; i++) hero = map.move(hero, 3, -3);
    expect(hero).toEqual(map.LANDING);
    for (let i = 0; i < 160 && hero.floor !== "lower"; i++) hero = map.move(hero, -3, 3);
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

  it("测量示例区分并发上限、实际在途、窗内完成和延迟达标，首词与逐词时钟一致", async () => {
    const url = pathToFileURL(resolve("experiences/pixel-journey/modules/workshop-sample.js")).href;
    const { TIMED, CLOSED, CACHED, concurrencyAt, MEMORY } = await import(url);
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
    expect(existsSync(resolve(repoRoot, "public/experiences/pixel-journey/jensen_iso8_sheet.png"))).toBe(
      true,
    );
    expect(existsSync(resolve(repoRoot, "public/experiences/pixel-journey/jensen_portrait_48.png"))).toBe(
      true,
    );

    const entrySrc = readFileSync(resolve(repoRoot, "experiences/pixel-journey/index.js"), "utf8");
    expect(entrySrc).not.toMatch(/C:[\\/]+Users[\\/]/i);
    expect(entrySrc).not.toContain("云隐");
    expect(entrySrc).not.toContain("../../index.html");
  });
});
