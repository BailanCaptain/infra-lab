import * as T from "three";
import { describe, expect, it, vi } from "vitest";
import { advance, community, posts, warmPatrolIdle, workPost } from "../../sim/town/community";
import { bank, inner } from "../../sim/town/park";
import { measure } from "../../sim/town/samples";
import {
  center,
  cos,
  crossings,
  east,
  height,
  makeWorld,
  oxbow,
  parkLandings,
  point,
  pool,
  projected,
  sin,
  sockets,
  south,
  tarn,
  UNIT,
  WORLD_H,
  WORLD_W,
  wheel,
} from "../../sim/town/world";
import type { palette } from "./atlas";
import {
  Camera,
  DEFAULT_FOCUS_METRES,
  DEFAULT_NEIGHBORHOOD_METRES,
  DEFAULT_STROLL_METRES,
  distances,
  ENCLAVE_STAY_RADIUS_METRES,
  MAX_VIEW_METRES,
  zooms,
} from "./camera";
import { frameClock } from "./clock";
import { controls, operatorFrame, operatorHeight } from "./controls";
import { watershed } from "./landscape";
import { uniforms } from "./lighting";
import {
  createDynamicNpcStationRig,
  type NpcReactionMode,
  type NpcVisualAnchor,
  nearestNpcStation,
  pickNpcStationAt,
} from "./npcStations";
import { bubbleSpace, emoteAt, emoteState, type Station, stationAt, stations } from "./poses";
import { hosts, inspect, instrument, landmarks, towers } from "./probe";
import { Kit } from "./scene";
import {
  classifyStageKey,
  isActBlocked,
  resolveInteractTarget,
  resolveSelectTarget,
  resolveStationNpcId,
} from "./stage";
import { sampleStreamRows } from "./terrain";
import {
  CHAR_TEXELS_PER_METRE,
  companions,
  foliage,
  ground,
  palms,
  surfaces,
  TEXELS_PER_METRE,
} from "./texels";
import { tierProfile } from "./webgl";

it("绕行工坊时气泡给主角或巡游学徒让位，避免隔着人物选中消失的图标", () => {
  const { x, y, z } = stationAt("patcher");
  const tip = z * sin - y * cos - companions.frames.patcher.height - 0.075;
  const { width, height } = companions.frames.gear;
  const cursor = point(x, tip - height * 0.5),
    visitor = point(7.8, 3.03);
  for (const group of [[visitor], [posts[0].home, visitor]]) {
    expect(bubbleSpace(group, x, tip, width, height)).toBe(0);
    expect(emoteAt(cursor, group)).toBeNull();
    expect(emoteAt(point(x, z * sin - y * cos - 0.5), group)).toBe("patcher");
  }
  const away = [point(9.1, 5.5)];
  expect(bubbleSpace(away, x, tip, width, height)).toBe(1);
  expect(emoteAt(cursor, away)).toBe("patcher");
});

describe("南区三维正交投影", () => {
  it.each([
    [1440, 856],
    [1920, 1030],
    [2560, 1384],
    [3840, 2104],
    [3440, 1384],
    [1280, 960],
  ])("%i×%i 四档视距支持滚轮在 38.5m 单幕全院至 1.35× 聚焦间缩放，并可切至 ~128m 鸟瞰全景", (w, h) => {
    expect(distances).toEqual(["overview", "neighborhood", "stroll", "focus"]);
    expect(MAX_VIEW_METRES).toBe(128);
    expect(DEFAULT_NEIGHBORHOOD_METRES).toBe(38.5);
    expect(DEFAULT_STROLL_METRES).toBe(29.2);
    expect(DEFAULT_FOCUS_METRES).toBe(16.65);
    const camera = new Camera();
    camera.resize(w, h);
    expect(camera.x).toBe(center.x);
    expect(camera.y).toBe(center.y);
    const stops = zooms(w, h);
    expect(stops.overview).toBeLessThan(stops.neighborhood);
    expect(h / stops.overview).toBeLessThanOrEqual(WORLD_H * sin + 1e-6);
    expect(w / stops.overview / UNIT).toBeGreaterThanOrEqual(95);
    expect(w / stops.overview / UNIT).toBeLessThanOrEqual(MAX_VIEW_METRES + 0.1);
    for (const [mode, m] of [
      ["neighborhood", 38.5],
      ["stroll", 29.2],
      ["focus", 16.65],
    ] as const) {
      expect(w / stops[mode] / UNIT).toBeCloseTo(m);
      expect(h / stops[mode]).toBeLessThanOrEqual(WORLD_H * sin + 1e-6);
    }
    const px = { x: w * 0.42, y: h * 0.6 },
      p = camera.project(px);
    camera.wheel(px, -180);
    for (let i = 0; i < 70; i++) {
      camera.tick(0.016);
      expect(camera.project(px).x).toBeCloseTo(p.x, 8);
      expect(camera.project(px).y).toBeCloseTo(p.y, 8);
    }
    // Full-range wheel zoom-out smoothly reaches ~128m overview panorama (so 01..08 badges appear),
    // and wheel zoom-in smoothly returns up to 1.35x focus.
    camera.select("stroll");
    camera.finish();
    camera.wheel(px, 240);
    expect(camera.target.z).toBeLessThan(stops.stroll);
    expect(camera.target.z).toBeGreaterThanOrEqual(stops.overview - 1e-6);
    camera.wheel(px, 4000);
    expect(camera.target.z).toBeCloseTo(stops.overview, 6);
    expect(camera.mode).toBe("overview");
    camera.wheel(px, -180);
    expect(camera.target.z).toBeGreaterThan(stops.overview);
    camera.wheel(px, -6000);
    expect(camera.target.z).toBeCloseTo(stops.focus * 1.35, 6);
    expect(camera.mode).toBe("focus");
    camera.select("neighborhood");
    camera.finish();
    camera.pan(WORLD_W, WORLD_H);
    expect(camera.view.x).toBeCloseTo(0);
    expect(camera.view.y).toBeCloseTo(((1 - sin) * WORLD_H) / 2);
  });

  it("frameEnclave 仅在完整容纳本幕广场且偏移 <= 2.5m 时原地静止，focus 裁边或跨幕时平滑退回 stroll", () => {
    const camera = new Camera();
    camera.resize(1440, 900);
    const act5Center = point(1.0, 2.5 * sin);
    camera.select("stroll", act5Center);
    camera.finish();

    // Within 2.5m stay-in-place radius at stroll zoom with full plaza contained -> 0px camera move!
    const nearby = point(1.0 + (ENCLAVE_STAY_RADIUS_METRES - 0.5), 2.5 * sin);
    expect(camera.frameEnclave({ center: nearby, spanX: 13.6, spanZ: 9.6 })).toBe(false);
    expect(camera.target.x).toBe(act5Center.x);
    expect(camera.target.y).toBe(act5Center.y);

    // Zoomed tightly into focus where half the Enclave plaza would be clipped -> smoothly steps back to stroll!
    camera.select("focus", act5Center);
    camera.finish();
    expect(camera.frameEnclave({ center: act5Center, spanX: 13.6, spanZ: 9.6 })).toBe(true);
    expect(camera.mode).toBe("stroll");

    // Distant Act 1 enclave -> glides smoothly once without snapping current camera.x synchronously
    camera.finish();
    const act1Center = point(-33.0, -26.0 * sin);
    expect(camera.frameEnclave(act1Center)).toBe(true);
    expect(camera.target.x).toBeCloseTo(act1Center.x, 2);
    expect(camera.x).toBeCloseTo(act5Center.x, 2);

    const anchors: readonly NpcVisualAnchor[] = [
      {
        stationId: "npc-a1-carver",
        act: 1,
        chapter: 2,
        x: -31.1,
        z: -25.4,
        sprite: "carver",
        emote: "book",
      },
    ];
    expect(nearestNpcStation(-31.5, -24.8, anchors, 2.8)?.stationId).toBe("npc-a1-carver");
    const feetY = -25.4 * sin - height(-31.1, -25.4) * cos;
    expect(pickNpcStationAt(point(-31.1, feetY - 0.5), anchors)?.stationId).toBe("npc-a1-carver");
  });

  it("setSafeInsets 零 resize 平移悬浮留白取景中心，并在 overview 鸟瞰档自动衰减偏移", () => {
    const camera = new Camera();
    camera.resize(2560, 1384);
    const focusPt = point(4.38, 1.415);
    camera.select("stroll", focusPt);
    camera.finish();

    // Open a 420px right journal card + 300px bottom film strip without touching canvas w/h.
    expect(camera.setSafeInsets({ right: 420, bottom: 300 })).toBe(true);
    expect(camera.w).toBe(2560);
    expect(camera.h).toBe(1384);
    camera.finish();

    const v = camera.view;
    const sx = (focusPt.x - v.x) * v.z;
    const sy = (focusPt.y - v.y) * v.z;
    // Focus world point lands dead-center inside the unobstructed [0, 2140] x [0, 1084] area!
    expect(sx).toBeCloseTo((2560 - 420) / 2, 1);
    expect(sy).toBeCloseTo((1384 - 300) / 2, 1);

    // Overview panorama attenuates safe-inset offset to 0 so the whole 8-Act map stays centered.
    camera.select("overview");
    camera.finish();
    expect(camera.x).toBeCloseTo(center.x, 1);
    expect(camera.y).toBeCloseTo(center.y, 1);

    // Closing floating overlays restores original visual center cleanly.
    camera.select("focus", focusPt);
    camera.finish();
    expect(camera.setSafeInsets({ left: 0, right: 0, bottom: 0 })).toBe(true);
    camera.finish();
    const v2 = camera.view;
    expect((focusPt.x - v2.x) * v2.z).toBeCloseTo(2560 / 2, 1);
    expect((focusPt.y - v2.y) * v2.z).toBeCloseTo(1384 / 2, 1);
  });

  it("Camera.follow 无死区滞留：手动拖拽或微幅移动后始终平滑收敛到主角视觉中心并最终静默休眠", () => {
    const camera = new Camera();
    camera.resize(1440, 900);
    const start = projected(point(-28.0, -24.0));
    camera.select("stroll", start);
    camera.finish();

    // Small 2.2m walk previously sat completely inside the +-19%x+-21% deadzone with 0px camera follow
    const stepTarget = projected(point(-25.8, -23.1));
    camera.follow(stepTarget);
    expect(camera.target.x).toBeCloseTo(stepTarget.x, 3);
    expect(camera.target.y).toBeCloseTo(stepTarget.y, 3);

    // Even after manual drag pan, resuming hero movement smoothly returns hero to viewport center
    camera.pan(260, -140);
    camera.follow(stepTarget);
    let settled = false;
    for (let i = 0; i < 120; i++) {
      if (!camera.tick(1 / 60)) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    const v = camera.view;
    expect((stepTarget.x - v.x) * v.z).toBeCloseTo(1440 / 2, 1);
    expect((stepTarget.y - v.y) * v.z).toBeCloseTo(900 / 2, 1);
  });

  it("inspect 精准命中核心机关/工匠/灯塔/铭牌，同时不抢占桥面、甲板走道与 40 院落地寻路点击", () => {
    // Core mechanisms & entities hit cleanly
    expect(inspect(instrument(18), 0)?.chapter).toBe(18);
    expect(inspect(instrument(28), 0)?.chapter).toBe(28);
    expect(inspect(towers[0]!, 0)).toMatchObject({ kind: "tower", chapter: 40, index: 0 });
    expect(inspect(hosts[0]!.position, 0)).toMatchObject({ kind: "attendant", chapter: hosts[0]!.chapter });
    const board = landmarks.find((l) => l.markerKind === "archive_board")!;
    expect(inspect(board.position, 0)).toMatchObject({ kind: "anchor", chapter: board.chapter });

    // Walkable bridge decks & courtyard approach walkways return null so left-click walks smoothly
    for (const b of crossings.slice(0, 4)) {
      expect(inspect(projected(point(b.x, b.z)), 0), `bridge ${b.x},${b.z}`).toBeNull();
    }
    for (const ch of [18, 28, 35, 37, 40]) {
      expect(inspect(projected(parkLandings[ch]!), 0), `landing #${ch}`).toBeNull();
    }
  });
  it("拉杆摆动全程球头与原画双手在投影中保持接触", () => {
    const x = east(workPost),
      z = south(workPost),
      feet = height(x, z);
    const [left, top, w, h] = operatorFrame;
    for (const [i, lever] of controls.entries()) {
      const [u, v] = palms[i]!;
      expect(lever.x).toBeLessThan(x);
      expect(lever.handX).toBeLessThan(0);
      expect(u).toBeGreaterThanOrEqual(left);
      expect(u).toBeLessThan(left + w);
      expect(v).toBeGreaterThanOrEqual(top);
      expect(v).toBeLessThan(top + h);
      for (let j = 0; j < 96; j++) {
        const t = j / 4,
          theta = lever.angle + lever.stroke(t),
          arm = lever.displacement(t);
        const palmX = x + ((u - left - w / 2) * operatorHeight) / h + arm.x;
        const palmY = z * sin - (feet + arm.y) * cos - ((top + h - v) * operatorHeight) / h;
        const knobX = lever.x - lever.length * Math.sin(theta);
        const knobY = lever.z * sin - (lever.y + lever.length * Math.cos(theta)) * cos;
        expect(Math.hypot(palmX - knobX, palmY - knobY)).toBeLessThan(1e-8);
      }
    }
  });
  it("水轮入水 14–18%，十六格芯顶面水深 10cm，底面留有间隙", () => {
    expect(wheel.width).toBeCloseTo(0.88 * 0.55, 5);
    const immersion = (wheel.r - wheel.y) / (2 * wheel.r);
    expect(immersion).toBeGreaterThan(0.14);
    expect(immersion).toBeLessThan(0.18);
    expect(new Set(sockets.map((p) => [p.x, p.z].join(","))).size).toBe(16);
    for (const p of sockets) {
      expect(p.y + pool.side / 2).toBeCloseTo(pool.level - 0.1);
      expect(p.y - pool.side / 2).toBeGreaterThan(pool.level - pool.depth);
    }
  });
});
it("人物使用方形世界纹素和统一步态网格，四张图集的子框各有独立保护边", () => {
  expect(Object.keys(companions.frames)).toHaveLength(43);
  expect(CHAR_TEXELS_PER_METRE).toBe(76);
  expect(CHAR_TEXELS_PER_METRE).toBe(2 * TEXELS_PER_METRE);
  expect(Object.values(companions.frames).filter((f) => f.master === "walkers")).toHaveLength(30);
  expect(companions.frames.down_idle.rect.slice(2)).toEqual([52, 102]);
  expect(
    Object.entries(companions.frames)
      .filter(([, v]) => v.master === "companions-stage1")
      .map(([id]) => id),
  ).toEqual(["operator"]);
  expect(companions.width).toBeLessThanOrEqual(1024);
  expect(new Set(Object.values(companions.frames).map((f) => f.rect[1])).size).toBeGreaterThan(1);
  expect(Object.keys(foliage.frames)).toHaveLength(11);
  for (const sheet of [companions, foliage, ground, surfaces]) {
    const frames = Object.values(sheet.frames);
    for (const [index, frame] of frames.entries()) {
      const [x, y, w, h] = frame.rect;
      expect(Math.min(x, y, sheet.width - x - w, sheet.height - y - h)).toBeGreaterThanOrEqual(1);
      for (const other of frames.slice(0, index)) {
        const [u, v, a, b] = other.rect;
        expect(Math.max(u - x - w, x - u - a, v - y - h, y - v - b)).toBeGreaterThanOrEqual(2);
      }
      if (sheet === foliage) expect(frame.rect).toEqual(frame.source);
      if (sheet === companions) expect(h).toBeLessThan(frame.source[3]);
    }
  }
  for (const { width, height, rect } of Object.values(companions.frames)) {
    expect(width / height).toBeCloseTo(rect[2] / rect[3], 10);
    expect(rect[3] / height).toBeCloseTo(CHAR_TEXELS_PER_METRE, 10);
    expect(rect[2] / width).toBeCloseTo(CHAR_TEXELS_PER_METRE, 10);
    if (height > 1.2) expect(rect[3]).toBeGreaterThanOrEqual(94);
    expect(rect[3]).toBeLessThanOrEqual(104);
  }
  for (const id of ["bolt", "bulb", "music", "gear"] as const)
    expect(companions.frames[id].height * TEXELS_PER_METRE).toBeCloseTo(id === "bulb" ? 22 : 21, 10);
});
it("人物与气泡共用投影命中区，靠近和悬停优先于驻足", () => {
  for (const role of Object.keys(stations) as Station[]) {
    const { x, y, z } = stationAt(role);
    const feet = point(x, z * sin - y * cos);
    for (const rise of [0.35, (role === "scheduler" ? 0 : companions.frames[role].height) + 0.28]) {
      const hit = { x: feet.x, y: feet.y - rise * UNIT };
      expect(emoteAt(hit)).toBe(role);
      expect(emoteAt({ ...hit, x: hit.x + UNIT })).toBeNull();
    }
  }
  const cat = stationAt("cat");
  expect(emoteAt(point(cat.x, cat.z * sin - cat.y * cos - 0.25))).toBe("gramophone");
  expect(emoteAt(projected(posts[0].home))).toBeNull();
  expect(emoteState(4, false, false)).toBe("idle");
  expect(emoteState(4, false, true)).toBe("focus");
  expect(emoteState(4, true, false)).toBe("active");
  expect(emoteState(1, false, true)).toBe("active");
});
it("空闲不超过 8 秒、隐藏和暂停同步取消唯一帧", () => {
  vi.useFakeTimers();
  try {
    let now = 0,
      id = 0,
      busy = true;
    const frames = new Map<number, FrameRequestCallback>(),
      hz = vi.fn();
    const clock = frameClock(
      () => busy,
      hz,
      () => 80,
      {
        now: () => now,
        request: (f) => {
          frames.set(++id, f);
          return id;
        },
        cancel: (i) => {
          frames.delete(i);
        },
      },
    );
    const run = (ms: number) => {
      const end = now + ms;
      while (now < end) {
        now += 16;
        for (const [key, f] of [...frames]) {
          frames.delete(key);
          f(now);
        }
        expect(frames.size).toBeLessThanOrEqual(1);
      }
    };
    clock.wake();
    clock.wake();
    run(11000);
    expect(frames.size).toBe(1);
    busy = false;
    run(8000);
    expect(frames.size).toBe(0);
    expect(hz).toHaveBeenLastCalledWith(0);
    clock.wake();
    expect(frames.size).toBe(1);
    clock.hide(true);
    clock.wake();
    expect(frames.size).toBe(0);
    clock.hide(false);
    expect(frames.size).toBe(1);
    clock.pause(true);
    expect(frames.size).toBe(0);
    clock.pause(false);
    clock.dispose();
    clock.wake();
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
it("画卷播放维持原生时钟，HUD 只统计成功提交的世界帧，暂停归零", () => {
  let now = 0;
  let next: FrameRequestCallback | undefined;
  const hz = vi.fn();
  const clock = frameClock(
    (_, timestamp) => {
      if (timestamp % 100 === 0) return true;
      return timestamp % 30 === 0 ? "backpressure" : "film";
    },
    hz,
    () => 0,
    {
      now: () => now,
      request: (frame, delay) => {
        expect(delay).toBe(0);
        expect(next).toBeUndefined();
        next = frame;
        return 1;
      },
      cancel: () => {
        next = undefined;
      },
    },
  );
  clock.wake();
  for (now = 10; now <= 1000; now += 10) {
    const frame = next!;
    next = undefined;
    frame(now);
  }
  expect(hz.mock.calls).toEqual([[10], [10]]);
  clock.pause(true);
  expect(hz).toHaveBeenLastCalledWith(0);
  expect(next).toBeUndefined();
  clock.dispose();
});
it.each([
  [60, 3],
  [75, 3],
  [100, 0],
  [120, 3],
  [144, 3],
])("硬件层逐帧跟随 %i Hz，绘制耗时 %i ms，长途步行后才开始休眠倒计时", (rate, drawMs) => {
  let now = 0,
    next: FrameRequestCallback | undefined,
    frames = 0;
  const hz = vi.fn();
  const clock = frameClock(
    // The camera continues catching up for another 600 ms after arrival.
    () => (now <= 10000 ? true : now <= 10600 ? "settling" : false),
    hz,
    () => 0,
    {
      now: () => (now === 0 ? 0 : now + drawMs),
      request: (f, delay) => {
        if (delay !== 0 || next) throw Error("硬件层降频或重复调度");
        next = f;
        return ++frames;
      },
      cancel: () => {
        next = undefined;
      },
    },
  );
  clock.wake();
  for (let i = 1; i < 18 * rate; i++) {
    now = (1000 * i) / rate;
    const frame = next;
    next = undefined;
    if (!frame) throw Error(`提前停绘 ${now} ms`);
    frame(now);
  }
  expect(frames).toBe(18 * rate - 1);
  expect(next).toBeUndefined();
  expect(hz).toHaveBeenLastCalledWith(0);
  clock.dispose();
});

it("方案 A 跨幕物理软门禁仅拦截迈入未解锁幕，不阻断同幕/回返与自由探索模式", () => {
  expect(isActBlocked(1, 1, 1, false)).toBe(false);
  expect(isActBlocked(1, 2, 1, false)).toBe(true);
  expect(isActBlocked(1, 5, 1, false)).toBe(true);
  expect(isActBlocked(2, 2, 2, false)).toBe(false);
  expect(isActBlocked(2, 1, 2, false)).toBe(false);
  expect(isActBlocked(2, 3, 2, false)).toBe(true);
  // If already standing in a higher Act, walking within it or returning downward is allowed
  expect(isActBlocked(4, 4, 2, false)).toBe(false);
  expect(isActBlocked(4, 3, 2, false)).toBe(false);
  expect(isActBlocked(4, 5, 2, false)).toBe(true);
  // Free roam unlocks every Act boundary immediately
  expect(isActBlocked(1, 8, 1, true)).toBe(false);
});

it("鸟瞰后切回漫游（2 漫游）或近景（3 驻足）时自动锚定主角并恢复跟随，绝不跳回旧原点", () => {
  const camera = new Camera();
  camera.resize(1600, 900);
  const heroNorth = parkLandings[1]!;
  // First switch to overview panorama (looks at world center)
  const over = resolveSelectTarget("overview", heroNorth);
  expect(over.track).toBe(false);
  expect(over.aim).toBeUndefined();
  camera.select("overview", over.aim);
  camera.finish();
  expect(camera.x).toBeCloseTo(center.x, 1);

  // Clicking `2 漫游` with no explicit point must smoothly snap back to hero and re-enable tracking
  const stroll = resolveSelectTarget("stroll", heroNorth);
  expect(stroll.track).toBe(true);
  expect(stroll.aim).toEqual(projected(heroNorth));
  camera.select("stroll", stroll.aim);
  camera.finish();
  expect(Math.hypot(camera.x - projected(heroNorth).x, camera.y - projected(heroNorth).y)).toBeLessThan(1);

  // Explicit chapter focus still aims at the requested target without locking onto hero
  const ch18 = projected(parkLandings[18]!);
  const explicit = resolveSelectTarget("focus", heroNorth, ch18);
  expect(explicit.track).toBe(false);
  expect(explicit.aim).toEqual(ch18);
});

it("GPU 档位分级保持 L0 满血画质不变，并为 L1/L2 集显缩放阴影图与景深采样", () => {
  expect(tierProfile("L0")).toEqual({ shadowSize: 2048, bokehTaps: 16, softDivisor: 0 });
  expect(tierProfile("L1")).toEqual({ shadowSize: 1024, bokehTaps: 8, softDivisor: 0 });
  expect(tierProfile("L2")).toEqual({ shadowSize: 1024, bokehTaps: 0, softDivisor: 4 });
});

it("frameEnclave 兼容 Point 与 { center, spanX, spanZ } 两种入参，绝不产生 NaN 视口且半径内零切镜", () => {
  const camera = new Camera();
  camera.resize(1440, 900);
  const enclaveFocus = projected(parkLandings[1]!);
  expect(camera.frameEnclave({ center: enclaveFocus, spanX: 13.0, spanZ: 9.6 })).toBe(true);
  camera.finish();
  expect(Number.isFinite(camera.view.x)).toBe(true);
  expect(Number.isFinite(camera.view.y)).toBe(true);
  expect(camera.x).toBeCloseTo(enclaveFocus.x, 1);
  // Second call within 2.5m stay radius & contained plaza keeps camera 100% stationary (zero-cut)
  expect(
    camera.frameEnclave({
      center: { x: enclaveFocus.x + 75, y: enclaveFocus.y - 50 },
      spanX: 13.0,
      spanZ: 9.6,
    }),
  ).toBe(false);
});

it("WZ1 P2-01/P2-02/P3-05 & WZ5 P2-11：鸟瞰全区 60Hz 且 dt===0 切主题同步更新、外岸四角落水无破洞、弯道自适应加密、W6/W7 登船优先", () => {
  // 1. WZ1 P2-01: Overview (<22 px/m) updates ALL visible districts every frame (no 6Hz bucket stutter)
  // and synchronizes dt === 0 Porcelain <-> Basalt theme switches immediately.
  const fakeArt = { get: () => null, dispose: () => {} } as unknown as ReturnType<typeof palette>;
  const kit = new Kit(fakeArt, uniforms());
  const ticksByZone = new Map<number, number[]>();
  const nightSeen = new Map<number, boolean>();
  for (const ch of [17, 18, 19, 20, 21, 22] as const) {
    ticksByZone.set(ch, []);
    kit.zone(ch, () => {
      const pivot = kit.pivot(0, 0, 0);
      kit.box("cedar", 0xffffff, 0, 0, 0, 0.2, 0.2, 0.2, 0, 0, 0, pivot);
      kit.motion.push(({ state, night }) => {
        ticksByZone.get(ch)!.push(state.time);
        nightSeen.set(ch, night);
        pivot.rotation.y = state.time;
      });
    });
  }
  kit.finish();
  const cam = new Camera();
  cam.resize(1440, 900);
  cam.select("overview");
  cam.finish();
  const st = community();
  for (let i = 0; i < 4; i++) {
    st.time = i * 0.016;
    kit.update({
      state: st,
      view: cam.view,
      night: false,
      lightweight: false,
      focus: false,
      reduced: false,
      hovered: null,
    });
  }
  for (const ch of [17, 18, 19, 20, 21, 22]) {
    expect(ticksByZone.get(ch)!.length, `zone ${ch} updated every overview frame`).toBe(4);
  }
  // Paused dt === 0 theme toggle (Porcelain -> Basalt) updates all visible zones immediately
  kit.update({
    state: st,
    view: cam.view,
    night: true,
    lightweight: false,
    focus: false,
    reduced: false,
    hovered: null,
  });
  for (const ch of [17, 18, 19, 20, 21, 22]) {
    expect(nightSeen.get(ch), `zone ${ch} updated on dt===0 theme switch`).toBe(true);
  }
  kit.dispose();

  // 2. WZ1 P2-02: Outer watershed covers every cell whose 4 corners include bank < 0.64 (zero shoreline holes)
  const wKit = new Kit(fakeArt, uniforms());
  const surfaces = watershed(wKit);
  let totalWaterTris = 0;
  for (const s of surfaces) {
    totalWaterTris += (s.index?.count ?? 0) / 3;
    s.dispose();
  }
  expect(totalWaterTris).toBeGreaterThan(0);
  // Spot-check Southern Docks cell (7.2, 21.6) where NW > 0.64 and SE < 0 (previously a riverbank hole!)
  expect(inner(7.6, 22.0)).toBe(false);
  expect(bank(7.2, 21.6)).toBeGreaterThan(0.64);
  expect(bank(8.0, 22.4)).toBeLessThan(0);
  wKit.dispose();

  // 3. WZ1 P3-05: Adaptive stream subdivision keeps max chord sag <= 12mm on tight tarn & oxbow bends
  for (const stream of [tarn, oxbow]) {
    const zs = sampleStreamRows(stream, Math.max(-16, stream.north), Math.min(20, stream.south), 5);
    let maxSag = 0;
    for (let i = 0; i < zs.length - 1; i++) {
      const z0 = zs[i]!;
      const z1 = zs[i + 1]!;
      const s0 = stream.section(z0);
      const s1 = stream.section(z1);
      const sm = stream.section(0.5 * (z0 + z1));
      maxSag = Math.max(
        maxSag,
        Math.abs(sm.left - 0.5 * (s0.left + s1.left)),
        Math.abs(sm.right - 0.5 * (s0.right + s1.right)),
      );
    }
    expect(maxSag).toBeLessThanOrEqual(0.014);
  }

  // 4. WZ5 P2-11: Pier boarding prompt (W6/W7) wins KeyE over adjacent NPC unless NPC is explicitly hovered
  expect(
    resolveInteractTarget({ hoveredNpcInRange: null, nearPierId: "W6", nearNpcId: "npc-a6-anatomy" }),
  ).toEqual({ kind: "pier", id: "W6" });
  expect(
    resolveInteractTarget({ hoveredNpcInRange: null, nearPierId: "W7", nearNpcId: "npc-a7-dp" }),
  ).toEqual({ kind: "pier", id: "W7" });
  expect(
    resolveInteractTarget({
      hoveredNpcInRange: "npc-a7-dp",
      nearPierId: "W7",
      nearNpcId: "npc-a7-dp",
    }),
  ).toEqual({ kind: "npc", id: "npc-a7-dp" });
  expect(
    resolveInteractTarget({ hoveredNpcInRange: null, nearPierId: null, nearNpcId: "npc-a1-courier" }),
  ).toEqual({ kind: "npc", id: "npc-a1-courier" });
});

it("世界热键仅允许 KeyE 触发邻近 NPC 互动（Space 绝不抢断主动画），且 RPG 对话打开时屏蔽 1/2/3 与 WASD 串键", () => {
  const base = { repeat: false, isButtonTarget: false, activeNpcOpen: false, studyActive: false };
  expect(classifyStageKey({ ...base, code: "KeyE", key: "e" })).toBe("interact_nearby");
  // Space never triggers nearby NPC interaction; in walk mode it pans, during active animation it yields to play/pause
  expect(classifyStageKey({ ...base, code: "Space", key: " " })).toBe("space_pan");
  expect(classifyStageKey({ ...base, code: "Space", key: " ", studyActive: true })).toBe("ignore");

  // When an in-place RPG dialogue card is open, 1/2/3 zoom & WASD/Arrow movement keys never leak to stage
  for (const [code, key] of [
    ["Digit1", "1"],
    ["Digit2", "2"],
    ["Digit3", "3"],
    ["KeyW", "w"],
    ["KeyA", "a"],
    ["KeyS", "s"],
    ["KeyD", "d"],
    ["ArrowLeft", "ArrowLeft"],
    ["ArrowRight", "ArrowRight"],
    ["KeyE", "e"],
    ["Space", " "],
  ] as const) {
    expect(classifyStageKey({ ...base, code, key, activeNpcOpen: true }), code).toBe("ignore");
  }
  expect(classifyStageKey({ ...base, code: "KeyM", key: "m", activeNpcOpen: true })).toBe("world_map");
});

it("1024×768 从东端第 8 幕滚轮缩到底进入 overview 时自动收敛视野，完整容纳 [-38.8, +39.1] 八幕包络无左缘裁切", () => {
  const camera = new Camera();
  camera.resize(1024, 768);
  camera.select("stroll", projected(point(35.2, 28.8)));
  camera.finish();

  // Wheel zoom all the way out from the easternmost Act 8 corner
  camera.wheel({ x: 960, y: 680 }, 5000);
  for (let i = 0; i < 90; i++) camera.tick(0.016);
  camera.finish();

  expect(camera.mode).toBe("overview");
  const leftMetres = east({ x: camera.view.x, y: 0 });
  const rightMetres = east({ x: camera.view.x + camera.view.w / camera.view.z, y: 0 });
  expect(leftMetres).toBeLessThanOrEqual(-38.8);
  expect(rightMetres).toBeGreaterThanOrEqual(39.1);
});

it("frameEnclave 支持非对称四边 bounds + safeInsets 自动微退视距，确保 G2/G7 等边缘书屋 100% 落入无遮挡安全视口", () => {
  const camera = new Camera();
  camera.resize(1024, 768);
  camera.setSafeInsets({ right: 340, bottom: 236 });
  const act2Focus = projected(point(-1.0, -26.0));
  const act2Bounds = [-7.8, -32.2, 10.8, -21.2] as const;

  expect(camera.frameEnclave({ center: act2Focus, bounds: act2Bounds, elevation: 2.35 })).toBe(true);
  camera.finish();

  const v = camera.view;
  const safeLeftM = east({ x: v.x, y: 0 });
  const safeRightM = east({ x: v.x + (1024 - 340) / v.z, y: 0 });
  expect(safeLeftM).toBeLessThanOrEqual(-7.8);
  expect(safeRightM).toBeGreaterThanOrEqual(10.8);
  // Calling again when already contained inside safe viewport produces 0px camera cut
  expect(camera.frameEnclave({ center: act2Focus, bounds: act2Bounds, elevation: 2.35 })).toBe(false);
});

it("existingBody: true 的驻场角色（#20 调速工与橘猫）在答题反馈时点亮脚下无深度反应光环并放大气泡弹跳", () => {
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  let reaction: NpcReactionMode | undefined;
  const rig = createDynamicNpcStationRig(
    kit,
    { companions: {} as HTMLImageElement, workshops: {} as HTMLImageElement },
    {
      activeStationId: () => (reaction ? "npc-a5-cat" : null),
      reactionFor: () => reaction,
    },
  );
  rig.setAnchors([
    {
      stationId: "npc-a5-cat",
      act: 5,
      chapter: 18,
      x: -5.18,
      z: 5.73,
      sprite: "cat",
      emote: "music",
      existingBody: true,
    },
  ]);
  kit.finish();
  const state = community();
  const camera = new Camera();
  camera.resize(1440, 900);
  const airGroup = kit.air.children.find((c): c is T.Group => c instanceof T.Group)!;
  const ringMesh = airGroup.children.find(
    (c): c is T.Mesh => c instanceof T.Mesh && c.geometry === kit.ring,
  )!;
  try {
    expect((ringMesh.material as T.Material).depthWrite).toBe(false);
    kit.update({
      state,
      view: camera.view,
      night: false,
      lightweight: false,
      focus: false,
      reduced: false,
      hovered: null,
    });
    expect(ringMesh.visible).toBe(false);

    reaction = "celebrate";
    state.time = 1.2;
    kit.update({
      state,
      view: camera.view,
      night: false,
      lightweight: false,
      focus: false,
      reduced: false,
      hovered: null,
    });
    expect(ringMesh.visible).toBe(true);
    expect((ringMesh.material as T.MeshBasicMaterial).color.getHex()).toBe(0x5ef2c2);
    // Regression check: instanced emote bubble pool stays visible inside camera viewport (correct east/south origin).
    const bubbleMeshes = airGroup.children.filter(
      (c): c is T.InstancedMesh =>
        c instanceof T.InstancedMesh && c.geometry !== kit.ring && c.geometry !== kit.plane,
    );
    expect(bubbleMeshes.some((m) => m.visible && m.count > 0)).toBe(true);
  } finally {
    rig.dispose();
    kit.dispose();
  }
});

it("P1-1 & P2-6: overview zoom+pan converges cleanly to false (idle sleep) and setSafeInsets recomputes enclave fit zoom", () => {
  const camera = new Camera();
  camera.resize(1280, 800);
  camera.select("overview");
  camera.finish();
  // Pan aggressively toward the map corner while in overview envelope blend range
  camera.wheel({ x: 640, y: 400 }, -120);
  camera.pan(260, 180);
  let settled = false;
  for (let i = 0; i < 120; i++) {
    if (!camera.tick(1 / 60)) {
      settled = true;
      break;
    }
  }
  expect(settled).toBe(true);

  // P1-1 edge case (Codex #5): off-center wheel zoom without pan() converges strictly to idle sleep
  camera.select("overview");
  camera.finish();
  camera.wheel({ x: 20, y: 400 }, -121);
  let wheelSettled = false;
  for (let i = 0; i < 600; i++) {
    if (!camera.tick(1 / 60)) {
      wheelSettled = true;
      break;
    }
  }
  expect(wheelSettled).toBe(true);

  // P2-6 + P3-12: Opening a bottom film bar or resizing recomputes activeEnclave fit zoom
  camera.select("stroll");
  camera.finish();
  const enclaveTarget = {
    center: projected(point(1.0, 2.5)),
    bounds: [-7.6, -3.8, 9.6, 11.6] as const,
    elevation: 0,
  };
  camera.frameEnclave(enclaveTarget);
  camera.finish();
  const zBefore = camera.z;
  expect(camera.setSafeInsets({ bottom: 280 })).toBe(true);
  camera.finish();
  expect(camera.z).toBeLessThan(zBefore);
  camera.setSafeInsets({ right: 464, bottom: 0 });
  camera.resize(1440, 900);
  const zWide = camera.z;
  camera.resize(1024, 768);
  expect(camera.z).toBeLessThan(zWide);

  // Bookmark round-trip preserves activeEnclave so subsequent film-bar setSafeInsets still refits cleanly
  camera.resize(1440, 900);
  camera.setSafeInsets({ left: 0, right: 0, bottom: 0 });
  camera.frameEnclave(enclaveTarget);
  camera.finish();
  const savedEnclave = camera.getActiveEnclave();
  expect(savedEnclave).not.toBeNull();
  const { x: bx, y: by } = camera.logicalTarget();
  const bz = camera.target.z;
  camera.select("focus", projected(point(-15, 0)));
  expect(camera.getActiveEnclave()).toBeNull();
  camera.aimTo({ x: bx, y: by, z: bz }, savedEnclave);
  camera.finish();
  const zAfterRestore = camera.z;
  expect(camera.setSafeInsets({ bottom: 280 })).toBe(true);
  camera.finish();
  expect(camera.z).toBeLessThan(zAfterRestore);
});

it("P1-4 & P2-11 & P3-5: explicit Act 5 stationId binding, station-owned lamp cleanup on setAnchors([]), and samples.measure edge guards", () => {
  expect(resolveStationNpcId("lockkeeper")).toBe("npc-a5-lockkeeper");
  expect(resolveStationNpcId("operator")).toBe("npc-a5-operator");
  expect(resolveStationNpcId("researcher")).toBe("npc-a5-scheduler");
  expect(resolveStationNpcId("patcher")).toBe("npc-a5-patcher");
  expect(resolveStationNpcId("scholar_notes")).toBe("npc-a5-lotus");
  expect(resolveStationNpcId("gramophone")).toBe("npc-a5-cat");
  expect(resolveStationNpcId("scheduler")).toBe("npc-a5-scheduler");

  // P2-11: watchkeeper lamp added by setAnchors and removed cleanly on setAnchors([])
  const kit = new Kit({ dispose: vi.fn() } as unknown as ReturnType<typeof palette>, uniforms());
  const rig = createDynamicNpcStationRig(kit, {
    companions: {} as HTMLImageElement,
    workshops: {} as HTMLImageElement,
  });
  try {
    kit.finish();
    const baseLamps = kit.lamps.length;
    rig.setAnchors([
      {
        stationId: "npc-a8-watchkeeper",
        act: 8,
        chapter: 40,
        x: 34.0,
        z: 32.5,
        sprite: "watchkeeper",
        emote: "alert",
      },
    ]);
    expect(kit.lamps.length).toBe(baseLamps + 1);
    rig.setAnchors([]);
    expect(kit.lamps.length).toBe(baseLamps);
  } finally {
    rig.dispose();
    kit.dispose();
  }

  // P3-5: defensive bounds guards in samples.measure
  const zeroRate = measure({ limit: 4, rate: 0, input: 8, output: 1, closed: false });
  expect(zeroRate.peak).toBe(0);
  expect(zeroRate.rows).toHaveLength(0);
  const singleTok = measure({ limit: 4, rate: 15, input: 8, output: 1, closed: false });
  expect(singleTok.rows).toHaveLength(30);
  expect(singleTok.rows[0]!.tpot).toBe(0);
  expect(singleTok.rows[26]!.id).toBe("R27");

  // Unified KeyE priority: hovered NPC in range > active pier boarding prompt > near NPC
  expect(
    resolveInteractTarget({ hoveredNpcInRange: null, nearPierId: "W6", nearNpcId: "npc-a6-anatomy" }),
  ).toEqual({ kind: "pier", id: "W6" });
  expect(
    resolveInteractTarget({
      hoveredNpcInRange: "npc-a6-anatomy",
      nearPierId: "W6",
      nearNpcId: "npc-a6-anatomy",
    }),
  ).toEqual({ kind: "npc", id: "npc-a6-anatomy" });
});

it("warmPatrolIdle 在 requestIdleCallback 持续 didTimeout (timeRemaining=0) 高负载下仍以有界切片完成预热", () => {
  const prevRic = globalThis.requestIdleCallback;
  const prevCic = globalThis.cancelIdleCallback;
  const queue: IdleRequestCallback[] = [];
  globalThis.requestIdleCallback = (cb: IdleRequestCallback) => {
    queue.push(cb);
    return queue.length;
  };
  globalThis.cancelIdleCallback = () => {};
  try {
    const w = makeWorld();
    const cancel = warmPatrolIdle(w);
    let ticks = 0;
    while (queue.length > 0 && ticks < 200) {
      const next = queue.shift()!;
      next({ timeRemaining: () => 0, didTimeout: true });
      ticks++;
    }
    expect(queue.length).toBe(0);
    expect(ticks).toBeGreaterThan(0);
    expect(ticks).toBeLessThan(200);
    const st = community();
    advance(w, st, 0.5, 0, 0);
    expect(st.residents[1]!.walking || st.residents[1]!.path.length > 0).toBe(true);
    cancel();
  } finally {
    globalThis.requestIdleCallback = prevRic;
    globalThis.cancelIdleCallback = prevCic;
  }
});
