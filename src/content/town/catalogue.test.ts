import { describe, expect, it } from "vitest";
import { UNIFIED_ASCEND_CATALOG } from "../../sim/catalog/unifiedAscendCatalog";
import { markers } from "../../sim/town/markers";
import { pavilionById } from "../../sim/town/pavilions";
import { defaults } from "../../sim/town/samples";
import { experts, inspect, instrument, mills, probePoint } from "../../viz2d/town/probe";
import { pavilionProjectedCenter, pickGuildPavilionAt } from "../../viz2d/town/villageProps";
import { PRIMARY_READING_STOP_IDS } from "../wiki/reading-paths";
import registryJson from "../wiki/registry.json";
import { registrySchema } from "../wiki/schema";
import { buildToc, CURATED_PAGE_IDS } from "../wiki/toc";
import { catalogue, matches, siteAt, siteOf, sites } from "./catalogue";
import { chapterAt } from "./course";
import { guildSlotForPage } from "./guildPavilions";
import { experiment } from "./lessons";
import { inspectReading } from "./probes";

const { pages } = registrySchema.parse(registryJson);
const index = catalogue(pages);

describe("八幕知识索引", () => {
  it("压测浮标钉住后引线跟随首词水位升降，回拨仍命中原请求", () => {
    const pin = { kind: "buoy", chapter: 39, index: 0, position: instrument(39) } as const;
    const study = { chapter: 39, phase: 3, progress: 0, act: 8 };
    const start = probePoint(pin, 0, study);
    const end = { ...study, progress: 1 };
    const cap = probePoint(pin, 0, end);
    expect(cap.y).toBeLessThan(start.y);
    expect(inspect(cap, 0, end)).toMatchObject({ kind: "buoy", index: 0 });
    expect(probePoint(pin, 2, study)).toEqual(start);
    expect(inspect(start, 0, study)).toMatchObject({ kind: "buoy", index: 0 });
  });
  it("六个专家和两只计算轮各自命中同章，探针按当前推演时刻解释分流和停等", () => {
    expect(experts).toHaveLength(6);
    const selected: number[] = [];
    for (const [index, point] of experts.entries()) {
      const hit = inspect(point, 0)!;
      expect(hit).toMatchObject({ chapter: 10, index, kind: "expert" });
      const card = inspectReading(hit, 0, { chapter: 10, act: 2, phase: 2, progress: 0.73 });
      if (card.label.includes("合并输出")) selected.push(index + 1);
    }
    expect(selected).toEqual([2, 5]);
    expect(mills).toHaveLength(2);
    for (const [index, point] of mills.entries()) {
      const hit = inspect(point, 0)!;
      expect(hit).toMatchObject({ chapter: 25, index, kind: "mill" });
      const state = (progress: number) =>
        inspectReading(hit, 0, { chapter: 25, act: 6, phase: 0, progress }).label;
      expect(state(0.31)).toContain(index ? "搬运与计算" : "等访存");
      expect(state(0.7)).toContain(index ? "等计算" : "完成");
      expect(state(1)).toContain("完成");
    }
  });
  it("54 枚参数阀与 173 枚路旁锚点逐一对应，全量探针读数均回传专属 source 且无重复", () => {
    const valves = sites.filter((site) => site.kind === "param_valve");
    const ids = UNIFIED_ASCEND_CATALOG.flatMap((entry) =>
      entry.wikiParamPageId ? [entry.wikiParamPageId] : [],
    );
    expect(new Set(ids).size).toBe(54);
    expect(valves.map((site) => site.id).sort()).toEqual(ids.sort());
    expect(valves.every((site) => CURATED_PAGE_IDS.has(site.id))).toBe(true);
    const valveFacts = new Set<string>();
    for (const site of valves) {
      expect(markers[site.probe.index]).toBeDefined();
      const reading = inspectReading(site.probe, 0);
      expect(reading.source).toBe(site.id);
      valveFacts.add(reading.fact);
    }
    expect(valveFacts.size).toBe(54);

    // P1-04 regression: clicking centerpiece #02 during Act 1 Step 3 (#04 GEMM) or #30 during Act 7 Step 4 (#33 DP)
    // must NEVER splice another step's formula onto the centerpiece chapter's source citation!
    const act1Center = inspectReading(siteAt("token")!.probe, 0, {
      act: 1,
      chapter: 2,
      phase: 2,
      progress: 0.5,
    });
    expect(act1Center.source).toBe("token");
    expect(act1Center.value).not.toContain("1.32");
    expect(act1Center.value).toContain("#1516");

    const act7Center = inspectReading(siteAt("collective-communication")!.probe, 0, {
      act: 7,
      chapter: 30,
      phase: 3,
      progress: 0.5,
    });
    expect(act7Center.source).toBe("collective-communication");
    expect(act7Center.formula).not.toContain("数据并行");

    // P1-03 regression: free-roam #40 Rank 3 outage shows u=0.92 (4.88 GiB < 6 GiB OOM), not contradictory 9.14 GiB
    const tower3 = inspectReading({ kind: "tower", chapter: 40, index: 3, position: instrument(40) }, 0);
    expect(tower3.label).toContain("Rank 3 · 熄灭");
    expect(tower3.value).toContain("6 GiB");
    expect(tower3.value).toContain("4.88 GiB");

    // Lesson buoy probe at progress=0 must follow live lesson progress instead of ambient districtPhase(8, time)
    const benchLesson = experiment("benchmark", defaults);
    const buoyStart = inspectReading({ kind: "buoy", chapter: 39, index: 0, position: instrument(39) }, 3.5, {
      act: 8,
      chapter: 39,
      phase: 0,
      progress: 0,
      lesson: { key: "benchmark", sample: benchLesson.sample },
    });
    const buoyLate = inspectReading({ kind: "buoy", chapter: 39, index: 0, position: instrument(39) }, 3.5, {
      act: 8,
      chapter: 39,
      phase: 0,
      progress: 0.95,
      lesson: { key: "benchmark", sample: benchLesson.sample },
    });
    expect(buoyStart.value).toContain("等待首词");
    expect(buoyLate.value).toContain("首词");
    expect(buoyLate.value).not.toContain("等待首词");
  });
  it("目录与四类实体严格双射，阅读路径逐章对齐", () => {
    const ids = buildToc(pages).flatMap((p) => p.sections.flatMap((s) => s.pages.map((p) => p.id)));
    expect(ids).toHaveLength(213);
    expect(new Set(ids).size).toBe(213);
    const bindings = sites.map((s) => s.id);
    expect(bindings).toHaveLength(ids.length);
    expect(bindings.slice().sort()).toEqual(ids.slice().sort());
    expect(index.map((i) => i.page.id)).toEqual(bindings);
    expect(sites.filter((s) => s.kind === "court").map((s) => s.id)).toEqual(PRIMARY_READING_STOP_IDS);
    const counts = Object.fromEntries(
      ["court", "wiki_lectern", "param_valve", "archive_board"].map((k) => [
        k,
        sites.filter((s) => s.kind === k).length,
      ]),
    );
    expect(counts).toEqual({ court: 40, wiki_lectern: 117, param_valve: 54, archive_board: 2 });
  });
  it("40 主院与 2 档案屏实景命中，171 路旁木台/参数阀收编入八幕行会藏书亭且草地零幽灵命中", () => {
    for (const site of sites) {
      expect(siteAt(site.id)).toBe(site);
      expect(chapterAt(site.chapter)).toBeDefined();
      const slot = guildSlotForPage(site.id);
      expect(slot, site.id).toBeDefined();
      const pav = pavilionById(slot!.pavilionId);
      expect(pickGuildPavilionAt(pavilionProjectedCenter(pav))?.id).toBe(pav.id);

      if (site.kind === "court" || site.kind === "archive_board") {
        for (const seconds of [0, 0.74, 2, 5, 13]) {
          const hit = inspect(site.probe.position, seconds);
          expect(hit, site.id).not.toBeNull();
          expect(siteOf(hit!).id).toBe(site.id);
        }
      } else {
        const ghost = inspect(site.probe.position, 0);
        expect(ghost?.kind === "anchor" ? siteOf(ghost).id : null).not.toBe(site.id);
      }
    }
    expect(new Set(sites.map((s) => JSON.stringify(s.probe.position))).size).toBe(213);
  });
  it("搜索覆盖原名、别名、参数显示名与旧标识", () => {
    for (const { tokens, page, title } of index) {
      for (const query of [title, page.title, ...page.aliases, ...(page.legacyIds ?? [])])
        expect(matches(query, tokens), `${page.id} ${query}`).toBe(true);
    }
    expect(siteAt("unknown")).toBeUndefined();
    expect(index.some((s) => s.site.kind === "param_valve" && matches("mlapo", s.tokens))).toBe(true);
  });
});
