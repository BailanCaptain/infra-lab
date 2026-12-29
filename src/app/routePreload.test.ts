import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  prewarmHomeRoute,
  prewarmInitialHashRoute,
  prewarmJourneyRoute,
  prewarmModelRoute,
  prewarmSiteNavTarget,
  resetRoutePreloadForTest,
} from "./routePreload";

describe("routePreload: P2-05 offscreen Home 3D guard & P3-06 resolveModelEdition + /journey prewarm", () => {
  afterEach(() => {
    resetRoutePreloadForTest();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("P2-05: skips compute-city.glb fetch on /#/wiki and /?section=toc while prewarming normal / hero", () => {
    vi.stubGlobal("window", { location: { href: "http://localhost/" } });
    vi.stubGlobal("navigator", { connection: { saveData: false } });
    const fetchedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        fetchedUrls.push(String(input));
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      }),
    );

    prewarmInitialHashRoute("#/wiki");
    prewarmInitialHashRoute("#/?section=toc");
    prewarmInitialHashRoute("#/home?section=toc&mode=spine-40");
    prewarmHomeRoute("?section=toc");
    prewarmSiteNavTarget("/?section=toc");
    prewarmSiteNavTarget("/wiki");

    expect(fetchedUrls.some((u) => u.includes("compute-city.glb"))).toBe(false);

    // Normal `/` Home Hero visit still preloads compute-city.glb
    prewarmInitialHashRoute("#/");
    expect(fetchedUrls.some((u) => u.endsWith("models/compute-city.glb"))).toBe(true);
  });

  it("P3-06: prewarmModelRoute delegates to resolveModelEdition so ?segment=0 and ?edition= do not pull glm-flow", () => {
    vi.stubGlobal("window", { location: { href: "http://localhost/" } });
    vi.stubGlobal("navigator", { connection: { saveData: false } });
    const fetchedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        fetchedUrls.push(String(input));
        return new Response("{}", { status: 200 });
      }),
    );

    // segment=0, segment=99, and deprecated edition=glm-5-3-flash resolve to qwen3-8b (0 glm JSON fetches)
    prewarmModelRoute("?segment=0");
    prewarmModelRoute("?segment=99");
    prewarmModelRoute("?edition=glm-5-3-flash");
    expect(fetchedUrls.some((u) => u.includes("glm-flow"))).toBe(false);

    // Valid legacy GLM segment (1..40) and experience=1 resolve to glm-5-3-flash
    prewarmModelRoute("?segment=12");
    expect(fetchedUrls.some((u) => u.endsWith("experiences/glm-flow/reference/official-config.json"))).toBe(
      true,
    );
    expect(
      fetchedUrls.some((u) => u.endsWith("experiences/glm-flow/master/demo/continuous/chain.json")),
    ).toBe(true);
  });

  it("P3-06: prewarmJourneyRoute & /journey hash/SiteNav prewarm run cleanly and honor Save-Data", () => {
    const siteNavSource = readFileSync(resolve(import.meta.dirname, "SiteNav.tsx"), "utf8");
    expect(siteNavSource).not.toContain('targetTo.startsWith("/journey")');

    vi.stubGlobal("window", { location: { href: "http://localhost/" } });
    vi.stubGlobal("navigator", { connection: { saveData: true } });

    // Under Save-Data, prewarmJourneyRoute and prewarmSiteNavTarget("/journey") are safe no-ops
    expect(() => prewarmJourneyRoute()).not.toThrow();
    expect(() => prewarmInitialHashRoute("#/journey?act=2")).not.toThrow();
    expect(() => prewarmSiteNavTarget("/journey")).not.toThrow();

    vi.stubGlobal("navigator", { connection: { saveData: false } });
    expect(() => prewarmInitialHashRoute("#/journey")).not.toThrow();
    expect(() => prewarmSiteNavTarget("/journey")).not.toThrow();
  });
});
