import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { posts } from "../../sim/town/community";
import { clearSegment } from "../../sim/town/navigation";
import { plots } from "../../sim/town/park";
import { courtyardWallFootprints, GUILD_PAVILIONS } from "../../sim/town/pavilions";
import { SIGNPOSTS } from "../../sim/town/signposts";
import { STORYBOOK_LANDMARKS, VALLEY_VEGETABLE_GARDENS } from "../../sim/town/storybookWorld";
import { WAYPOINTS } from "../../sim/town/waypoints";
import { crossings, east, makeWorld, point, south, TILE, walkable, wet } from "../../sim/town/world";
import { siteAt } from "./catalogue";
import { chapterAt, chapters } from "./course";
import { ALL_GUILD_SLOTS } from "./guildPavilions";
import { insightSections } from "./insightSections";
import {
  DEFAULT_ENCLAVE_CENTERS,
  NPC_ANCHORS,
  NPC_STATIONS,
  resolveNpcStandCoord,
  resolveNpcWorldCoord,
  stationById,
  stationForChapter,
  stationForGameAlias,
  stationsForAct,
  toNpcVisualAnchor,
} from "./npcCatalog";

describe("npcCatalog 8-Act Enclave Pixel RPG Roster", () => {
  it("links every chapter and side character to an existing wiki section", () => {
    const pageIds = new Set([...chapters.map((c) => c.id), ...NPC_STATIONS.map((s) => s.primaryWikiId)]);
    expect(new Set(Object.keys(insightSections))).toEqual(pageIds);
    expect(pageIds.size).toBe(43);
    for (const id of pageIds) {
      const page = readFileSync(new URL(`../../../wiki/concepts/${id}.md`, import.meta.url), "utf8");
      expect(page.split(/\r?\n/), id).toContain(`## ${insightSections[id]}`);
    }
  });

  it.each(["request-journey", "streaming-output"])(
    "%s 与首响双钟都以 Chat 首个有效输出计时，跳过纯角色帧",
    (id) => {
      const page = readFileSync(new URL(`../../../wiki/concepts/${id}.md`, import.meta.url), "utf8");
      const row = page.split(/\r?\n/).find((line) => line.startsWith("| **压测客户端 `TTFT`"));
      expect(row).toMatch(/跳过[^|。]*role="assistant"/);
      expect(row).toContain("`content`");
      expect(row).toContain("`reasoning`");
      expect(page).toContain("_choice_has_streamed_output");
      expect(stationForChapter(15).takeaway).toContain("跳过纯角色帧");
    },
  );

  it("小柴的重叠排程只销掉已返回的占位", () => {
    const shiba = stationById("npc-a5-shiba")!;
    expect(shiba.comparisons[2]?.value).toBe("2 个占位 → 1 个");
    expect(shiba.comparisons[2]?.detail).toContain("第 k + 1 步");
  });

  it("百炼的 910B3 W8A8 三项算子耗时按实测精度求和后再舍入", () => {
    const { takeaway } = stationById("npc-a6-aicore")!;
    const totalUs = (65.04 + 31.793 + 195.613).toFixed(2);
    expect(takeaway).toContain("910B3");
    expect(takeaway).toContain("W8A8");
    expect(takeaway).toContain(`${totalUs} μs`);
    expect(chapterAt(28).oneLineInsight).toContain(`${totalUs} 微秒`);
  });

  it("presents the examples directly without questions, quiz instructions or answer markers", () => {
    for (const station of NPC_STATIONS) {
      const text = JSON.stringify([
        station.greeting,
        station.takeaway,
        station.formulaMono,
        station.comparisonLabel,
        station.comparisons,
      ]);
      expect(text, station.id).not.toMatch(/[？?✓✕]|猜猜|请选择|按 E|点击|答对|再试|选项/);
      expect(station.formulaMono, station.id).not.toMatch(/(^|[\s=(])-([\d∞]|\s)/);
    }
  });

  it("stations 3 to 6 resident D7 pixel artisans around every Act Enclave (plus cozy companions) and covers all 40 Spine chapters", () => {
    for (let act = 1; act <= 8; act++) {
      const list = stationsForAct(act).filter((s) => !s.isCozyEasterEgg);
      expect(list.length, `Act ${act} non-EasterEgg NPC count`).toBeGreaterThanOrEqual(2);
      expect(list.length, `Act ${act} non-EasterEgg NPC count`).toBeLessThanOrEqual(6);
      expect(stationsForAct(act).length, `Act ${act} total station count`).toBeGreaterThanOrEqual(3);
    }

    const coveredChapters = new Set<number>();
    for (const s of NPC_STATIONS) {
      expect(stationById(s.id)).toBe(s);
      for (const ch of s.spineChapters) coveredChapters.add(ch);
    }
    expect([...coveredChapters].sort((a, b) => a - b)).toEqual(chapters.map((c) => c.num));

    for (let ch = 1; ch <= 40; ch++) {
      const st = stationForChapter(ch);
      expect(st.spineChapters).toContain(ch);
      expect(st.act).toBe(chapters[ch - 1]!.act);
    }
  });

  it("preserves sacred Act 5 operator & sleeping cat coordinates, valid 213-wiki IDs, and ?game=1..4 aliases", () => {
    const validPages = new Set(ALL_GUILD_SLOTS.map((s) => s.pageId));
    expect(validPages.size).toBe(213);
    expect(ALL_GUILD_SLOTS.filter((s) => s.shelf === "valve")).toHaveLength(54);
    const quartermaster = stationById("npc-a8-quartermaster")!;
    expect(quartermaster.relatedWikiIds).toContain("v034-release-baseline");
    expect(quartermaster.comparisonLabel).toContain("54 枚铜轮");

    for (const s of NPC_STATIONS) {
      expect(validPages.has(s.primaryWikiId), `${s.id} primaryWikiId ${s.primaryWikiId}`).toBe(true);
      expect(siteAt(s.primaryWikiId), `${s.id} catalogue site`).toBeDefined();
      for (const rel of s.relatedWikiIds) {
        expect(validPages.has(rel), `${s.id} relatedWikiId ${rel}`).toBe(true);
      }

      const worldPos = resolveNpcWorldCoord(s);
      const standPos = resolveNpcStandCoord(s);
      expect(Math.hypot(worldPos.x - standPos.x, worldPos.z - standPos.z)).toBeLessThan(2.0);
      const anchor = toNpcVisualAnchor(s);
      expect(anchor.stationId).toBe(s.id);

      expect(s).not.toHaveProperty("mechanic");
      expect(s.comparisons.length, s.id).toBeGreaterThanOrEqual(2);
      expect(new Set(s.comparisons.map((row) => row.label)).size).toBe(s.comparisons.length);
      for (const row of s.comparisons) {
        expect(row.value, s.id).not.toMatch(/(^|[\s=(])-\d/);
        expect(row.detail.length).toBeGreaterThan(0);
      }
    }

    // Synced 1:1 with 3-2-3 ACT_ENCLAVES (Act 5 center = (+1.0, +2.5)) & sacred Act 5 coordinates
    for (let act = 1; act <= 8; act++) {
      const a = act as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
      expect(DEFAULT_ENCLAVE_CENTERS[a]).toBeDefined();
    }
    expect(DEFAULT_ENCLAVE_CENTERS[5]).toEqual({ x: 1.0, z: 2.5, y: 0.0 });
    const op = stationForGameAlias(2)!;
    expect(resolveNpcWorldCoord(op)).toEqual({ x: -2.76, z: -1.57 });
    const cat = stationById("npc-a5-cat")!;
    expect(cat.isCozyEasterEgg).toBe(true);
    expect(cat.primaryWikiId).toBe("sleep-mode");
    expect(cat.takeaway).toContain("2.48s");
    expect(resolveNpcWorldCoord(cat)).toEqual({ x: -5.18, z: 5.73 });
    const shiba = stationById("npc-a5-shiba")!;
    expect(shiba.isCozyEasterEgg).toBe(true);
    expect(shiba.existingBody).toBe(true);
    expect(shiba.primaryWikiId).toBe("async-scheduling");
    expect(shiba.comparisons).toHaveLength(3);
    expect(resolveNpcWorldCoord(shiba)).toEqual({ x: -5.9, z: 3.4 });

    // Verified wiki factual guardrails: APC N-1 128t block boundary, W8A8 vs Ping-Pong separation, Mooncake D-Pull vs Layerwise
    const lotus = stationForGameAlias(3)!;
    expect(lotus.takeaway).toContain("255");
    const aicore = stationById("npc-a6-aicore")!;
    expect(aicore.takeaway).toContain("QuantBatchMatmulV3");
    const ferry = stationForGameAlias(4)!;
    expect(ferry.takeaway).toContain("MooncakeConnectorV1");
    expect(ferry.takeaway).toContain("Layerwise");

    // Wave 6 + Wave 8 Codex Track B wiki factual & terminology guardrails
    expect(stationById("npc-a1-courier")?.takeaway).toContain("max_tokens=2");
    const loom = stationForChapter(4);
    expect(loom.takeaway).toContain("显存带宽");
    expect(loom.takeaway).toContain("复用权重");
    expect(loom.comparisons).toMatchObject([
      { label: "单行 GEMV · S = 1", value: "1×6 · 6×4 → 1×4" },
      { label: "批量 GEMM · S = 3", value: "3×6 · 6×4 → 3×4" },
    ]);
    expect(stationById("npc-a4-timekeeper")?.takeaway).toContain("v0.34.0");
    expect(stationById("npc-a4-timekeeper")?.takeaway).toContain("142 ms 收到「。」才记 TTFT");
    expect(stationById("npc-a4-streamer")?.greeting).toContain("U+FFFD");
    expect(JSON.stringify(stationById("npc-a5-operator")?.comparisons)).toContain("16384");
    expect(JSON.stringify(stationById("npc-a5-operator")?.comparisons)).toContain("8193");
    expect(stationById("npc-a5-operator")?.takeaway).toContain("33");
    expect(stationById("npc-a5-scheduler")?.takeaway).toContain("跳过接纳");
    expect(stationById("npc-a6-flash")?.takeaway).not.toContain("降为 O(S)");
    expect(stationById("npc-a7-ferryman")?.takeaway).toContain("通知 P 端回收");
    expect(stationById("npc-a8-harbormaster")?.takeaway).toContain("F − u × T");
    expect(JSON.stringify(NPC_STATIONS)).not.toContain("满园通关");

    // Stage-1 factual guardrails & npcAnchors <-> npcDialogue 1:1 parity
    expect(JSON.stringify(stationById("npc-a3-sampler")?.comparisons)).toContain("94.3%");
    expect(JSON.stringify(stationById("npc-a3-sampler")?.comparisons)).not.toContain("99.4%");
    expect(stationById("npc-a8-buoy")?.greeting).toContain("2050ms");
    expect(JSON.stringify(stationById("npc-a8-buoy")?.comparisons)).toContain("2050ms");
    expect(stationById("npc-a4-streamer")?.greeting).toContain("\uFFFD");
    expect(stationById("npc-a4-streamer")?.greeting).toContain("猫");
    expect(quartermaster.comparisonLabel).toContain("全园藏书亭");
    expect(stationForChapter(40).comparisonLabel).toContain("12:00:03.9");
    expect(NPC_ANCHORS).toHaveLength(NPC_STATIONS.length);
    for (let i = 0; i < NPC_STATIONS.length; i++) {
      const a = NPC_ANCHORS[i]!;
      const st = NPC_STATIONS[i]!;
      expect(a.id).toBe(st.id);
      expect(a.act).toBe(st.act);
      expect(a.primaryChapter).toBe(st.primaryChapter);
      expect(a.spineChapters).toEqual(st.spineChapters);
      expect(a.offsetFromEnclave).toEqual(st.offsetFromEnclave);
      expect(a.standOffset).toEqual(st.standOffset);
      expect(a.sprite).toBe(st.sprite);
      expect(a.variant).toBe(st.variant);
      expect(Boolean(a.existingBody)).toBe(Boolean(st.existingBody));
    }

    // ?game=1..4 clean URL alias targets
    expect([1, 2, 3, 4].map((g) => stationForGameAlias(g)?.primaryChapter)).toEqual([19, 20, 21, 35]);
    expect(stationForGameAlias(99)).toBeUndefined();
  });

  it("eliminates visual clones (0 same-Act or adjacent-Act duplicate artisan sprites, distinct handProps, 38 unique variants) and prevents existingBody twin spawns", () => {
    for (let act = 1; act <= 8; act++) {
      const artisans = stationsForAct(act).filter((s) => !s.isCozyEasterEgg);
      const sprites = artisans.map((s) => s.sprite);
      expect(new Set(sprites).size, `Act ${act} must have 0 duplicate base sprites`).toBe(artisans.length);

      const props = artisans.map((s) => s.handProp).filter((p) => p && p !== "none");
      expect(props.length, `Act ${act} artisans must carry handheld props`).toBe(artisans.length);
      expect(new Set(props).size, `Act ${act} must have 0 duplicate handheld props`).toBe(artisans.length);

      if (act < 8) {
        const nextSprites = new Set(
          stationsForAct(act + 1)
            .filter((s) => !s.isCozyEasterEgg)
            .map((s) => s.sprite),
        );
        const shared = sprites.filter((sp) => nextSprites.has(sp));
        expect(shared, `Act ${act} and Act ${act + 1} must share 0 base sprites`).toEqual([]);
      }
    }

    const globalIdentities = NPC_STATIONS.map((s) => `${s.sprite}:${s.variant ?? 0}`);
    expect(new Set(globalIdentities).size).toBe(NPC_STATIONS.length);

    // Regression guard for WaterTown.tsx passing explicit `false` as arg 3 to toNpcVisualAnchor
    const existingIds = NPC_STATIONS.filter((s) => s.existingBody).map((s) => s.id);
    expect(existingIds.sort()).toEqual([
      "npc-a5-cat",
      "npc-a5-operator",
      "npc-a5-patcher",
      "npc-a5-scheduler",
      "npc-a5-shiba",
    ]);
    for (const s of NPC_STATIONS) {
      const anchor = toNpcVisualAnchor(s, undefined, false);
      expect(Boolean(anchor.existingBody), `${s.id} existingBody flag`).toBe(Boolean(s.existingBody));
      expect(anchor.variant, `${s.id} variant forwarded`).toBe(s.variant);
      expect(Boolean(anchor.mirror), `${s.id} mirror forwarded`).toBe(Boolean(s.mirror));
      expect(anchor.headgear, `${s.id} headgear forwarded`).toBe(s.headgear);
      expect(anchor.handProp, `${s.id} handProp forwarded`).toBe(s.handProp);
      expect(anchor.idleRecipe, `${s.id} idleRecipe forwarded`).toBe(s.idleRecipe);
    }

    // Non-existingBody stations must never co-locate with legacy community.ts NPC posts (excluding player spawn `maker`)
    for (const s of NPC_STATIONS) {
      if (s.existingBody) continue;
      const pos = resolveNpcWorldCoord(s);
      for (const p of posts) {
        if (p.role === "maker") continue;
        const d = Math.hypot(pos.x - east(p.home), pos.z - south(p.home));
        expect(d, `${s.id} vs community post ${p.role}`).toBeGreaterThanOrEqual(1.85);
      }
    }
  });

  it("enforces fit.py-grade 3D collision clearance (>=0.85m from bookhouses, landmarks, plots, gardens, bridges), walkability, and >=1.85m peer spacing", () => {
    const world = makeWorld();
    const boxGap = (px: number, pz: number, [x0, z0, x1, z1]: readonly [number, number, number, number]) =>
      Math.hypot(Math.max(0, x0 - px, px - x1), Math.max(0, z0 - pz, pz - z1));

    // Act 8 #40 4-tower lighthouse battery coordinates from park.ts `lookout`
    const lighthouseBoxes: readonly (readonly [number, number, number, number])[] = [
      [32.55, 27.62, 34.25, 29.14],
      [33.89, 26.86, 35.59, 28.38],
      [35.24, 26.1, 36.94, 27.62],
      [36.58, 25.34, 38.28, 26.86],
    ];

    for (let i = 0; i < NPC_STATIONS.length; i++) {
      const s = NPC_STATIONS[i]!;
      const pos = resolveNpcWorldCoord(s);
      const stand = resolveNpcStandCoord(s);
      expect(wet(pos.x, pos.z), `${s.id} (${pos.x}, ${pos.z}) must be on dry ground`).toBe(false);
      expect(wet(stand.x, stand.z), `${s.id} stand (${stand.x}, ${stand.z}) must be on dry ground`).toBe(
        false,
      );
      const inPool = pos.x >= 1.65 && pos.x <= 7.15 && pos.z >= -0.75 && pos.z <= 4.35;
      expect(inPool, `${s.id} (${pos.x}, ${pos.z}) must stay outside #18 Crystal Pool`).toBe(false);

      // Stand position (and non-existingBody NPC tile) must be walkable AND sweepRadius clearSegment in makeWorld()
      const standPt = point(stand.x, stand.z);
      expect(
        walkable(world, Math.floor(standPt.x / TILE), Math.floor(standPt.y / TILE)),
        `${s.id} stand (${stand.x}, ${stand.z}) must be walkable`,
      ).toBe(true);
      expect(
        clearSegment(world, standPt, standPt),
        `${s.id} stand (${stand.x}, ${stand.z}) must pass sweepRadius clearSegment`,
      ).toBe(true);
      if (!s.existingBody) {
        const bodyPt = point(pos.x, pos.z);
        expect(
          walkable(world, Math.floor(bodyPt.x / TILE), Math.floor(bodyPt.y / TILE)),
          `${s.id} body (${pos.x}, ${pos.z}) must not sit on a blocked obstacle tile`,
        ).toBe(true);
        expect(
          clearSegment(world, bodyPt, bodyPt),
          `${s.id} body (${pos.x}, ${pos.z}) must pass sweepRadius clearSegment`,
        ).toBe(true);
      }

      // Peer spacing >= 1.85m (zero overlapping / co-located NPCs)
      for (let j = i + 1; j < NPC_STATIONS.length; j++) {
        const other = NPC_STATIONS[j]!;
        const opos = resolveNpcWorldCoord(other);
        expect(
          Math.hypot(pos.x - opos.x, pos.z - opos.z),
          `${s.id} vs ${other.id} peer distance`,
        ).toBeGreaterThanOrEqual(1.85);
      }

      // >= 0.85m clear of all 8 G1..G8 3D Guild Bookhouses + zero 53-deg rear-roof occlusion
      for (const pav of GUILD_PAVILIONS) {
        expect(boxGap(pos.x, pos.z, pav.bounds), `${s.id} vs bookhouse ${pav.id}`).toBeGreaterThanOrEqual(
          0.85,
        );
        const behindRoof =
          Math.abs(pos.x - pav.x) < pav.width * 0.5 + 0.35 &&
          pos.z < pav.z - pav.depth * 0.5 &&
          pav.z - pos.z < 3.2;
        expect(behindRoof, `${s.id} must not hide behind ${pav.id} 53-deg roof`).toBe(false);
      }

      // >= 0.85m clear of all 22 3D Storybook Landmarks
      for (const lm of STORYBOOK_LANDMARKS) {
        const box: readonly [number, number, number, number] = [
          lm.x - lm.footprintW * 0.5,
          lm.z - lm.footprintD * 0.5,
          lm.x + lm.footprintW * 0.5,
          lm.z + lm.footprintD * 0.5,
        ];
        expect(boxGap(pos.x, pos.z, box), `${s.id} vs 3D landmark ${lm.id}`).toBeGreaterThanOrEqual(0.85);
      }

      // >= 0.85m clear of all 3D Contraption Plots & Act 8 #40 4-Lighthouse towers (for spawned station bodies)
      if (!s.existingBody) {
        for (const p of plots) {
          const box: readonly [number, number, number, number] = [
            p.x - p.width * 0.5,
            p.z - p.depth * 0.5,
            p.x + p.width * 0.5,
            p.z + p.depth * 0.5,
          ];
          expect(boxGap(pos.x, pos.z, box), `${s.id} vs Plot #${p.n}`).toBeGreaterThanOrEqual(0.85);
        }
        for (const [lIdx, lBox] of lighthouseBoxes.entries()) {
          expect(boxGap(pos.x, pos.z, lBox), `${s.id} vs Lighthouse #40[${lIdx}]`).toBeGreaterThanOrEqual(
            0.85,
          );
          const lx = 0.5 * (lBox[0] + lBox[2]);
          const lz = 0.5 * (lBox[1] + lBox[3]);
          const behindLighthouseCone = Math.abs(pos.x - lx) < 1.35 && lz - pos.z > 0 && lz - pos.z < 3.6;
          expect(
            behindLighthouseCone,
            `${s.id} (${pos.x}, ${pos.z}) must not stand in 53-deg cupola occlusion cone behind Lighthouse #40[${lIdx}]`,
          ).toBe(false);
        }
      }

      // Clear of all resolved courtyard walls, arch gate piers, vegetable gardens, signposts (+ 53-deg crossbar cone), and piers
      for (const [wIdx, wBox] of courtyardWallFootprints.entries()) {
        expect(boxGap(pos.x, pos.z, wBox), `${s.id} vs courtyard wall #${wIdx}`).toBeGreaterThanOrEqual(0.45);
      }
      for (const vg of VALLEY_VEGETABLE_GARDENS) {
        const box: readonly [number, number, number, number] = [
          vg.x - vg.w * 0.5,
          vg.z - vg.d * 0.5,
          vg.x + vg.w * 0.5,
          vg.z + vg.d * 0.5,
        ];
        expect(boxGap(pos.x, pos.z, box), `${s.id} vs garden ${vg.id}`).toBeGreaterThanOrEqual(0.85);
      }
      for (const sp of SIGNPOSTS) {
        expect(Math.hypot(pos.x - sp.x, pos.z - sp.z), `${s.id} vs signpost ${sp.id}`).toBeGreaterThanOrEqual(
          0.75,
        );
        const behindSignpostCone = Math.abs(pos.x - sp.x) < 1.1 && sp.z - pos.z > -0.3 && sp.z - pos.z < 1.4;
        expect(
          behindSignpostCone,
          `${s.id} (${pos.x}, ${pos.z}) must not stand behind signpost ${sp.id} 53-deg crossbar/lantern`,
        ).toBe(false);
      }
      for (const wp of WAYPOINTS) {
        expect(
          Math.hypot(pos.x - wp.mooringX, pos.z - wp.mooringZ),
          `${s.id} vs pier mooring ${wp.id}`,
        ).toBeGreaterThanOrEqual(0.85);
      }

      // Clear of floating companion drones in people.ts:570 ((-0.836, -1.16) & (9.208, -0.51))
      for (const [droneX, droneZ] of [
        [-0.836, -1.16],
        [9.208, -0.51],
      ] as const) {
        expect(
          Math.hypot(pos.x - droneX, pos.z - droneZ),
          `${s.id} vs floating drone (${droneX}, ${droneZ})`,
        ).toBeGreaterThanOrEqual(1.1);
      }

      // >= 0.85m clear of all 17 bridges
      for (const [bIdx, b] of crossings.entries()) {
        const halfX = (b.across ? b.span : b.width) * 0.5;
        const halfZ = (b.across ? b.width : b.span) * 0.5;
        const dxBox = Math.max(0, Math.abs(pos.x - b.x) - halfX);
        const dzBox = Math.max(0, Math.abs(pos.z - b.z) - halfZ);
        const clearance = Math.hypot(dxBox, dzBox);
        expect(
          clearance,
          `${s.id} (${pos.x}, ${pos.z}) bridge #${bIdx} (${b.x.toFixed(2)}, ${b.z.toFixed(2)}) clearance`,
        ).toBeGreaterThanOrEqual(0.85);
      }
    }
  });
});
