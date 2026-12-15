import { existsSync, readFileSync } from "node:fs";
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

  it("仅分发必要的轻量化精灵图资产且零绝对路径/旧印章残留", () => {
    const repoRoot = resolve(process.cwd());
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
