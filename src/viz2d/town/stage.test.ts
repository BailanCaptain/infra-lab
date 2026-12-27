import { describe, expect, it, vi } from "vitest";
import { posts, workPost } from "../../sim/town/community";
import {
  center,
  cos,
  crossings,
  east,
  height,
  parkLandings,
  point,
  pool,
  projected,
  sin,
  sockets,
  south,
  UNIT,
  WORLD_H,
  WORLD_W,
  wheel,
} from "../../sim/town/world";
import { Camera, distances, MAX_VIEW_METRES, zooms } from "./camera";
import { frameClock } from "./clock";
import { controls, operatorFrame, operatorHeight } from "./controls";
import { bubbleSpace, emoteAt, emoteState, type Station, stationAt, stations } from "./poses";
import { hosts, inspect, instrument, landmarks, towers } from "./probe";
import { isActBlocked, resolveSelectTarget } from "./stage";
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
  ])("%i×%i 四档视距支持滚轮在 35.5m 单幕全院至 1.35× 聚焦间缩放，并可切至 ~128m 鸟瞰全景", (w, h) => {
    expect(distances).toEqual(["overview", "neighborhood", "stroll", "focus"]);
    expect(MAX_VIEW_METRES).toBe(128);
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
      ["neighborhood", 35.5],
      ["stroll", 24.2],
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
    // Wheel zoom-out clamps at neighborhood (~35.5m single-act view) so 01..40 badges never vanish;
    // explicit select("overview") reaches 128m full panorama, and wheel zoom-in returns smoothly.
    camera.select("stroll");
    camera.finish();
    camera.wheel(px, 240);
    expect(camera.target.z).toBeLessThan(stops.stroll);
    expect(camera.target.z).toBeGreaterThanOrEqual(stops.neighborhood - 1e-6);
    camera.wheel(px, 4000);
    expect(camera.target.z).toBeCloseTo(stops.neighborhood, 6);
    expect(camera.mode).toBe("neighborhood");
    camera.select("overview");
    camera.finish();
    expect(camera.target.z).toBeCloseTo(stops.overview, 6);
    expect(camera.mode).toBe("overview");
    camera.wheel(px, -180);
    expect(camera.target.z).toBeGreaterThanOrEqual(stops.neighborhood - 1e-6);
    camera.wheel(px, -6000);
    expect(camera.target.z).toBeCloseTo(stops.focus * 1.35, 6);
    expect(camera.mode).toBe("focus");
    camera.select("neighborhood");
    camera.finish();
    camera.pan(WORLD_W, WORLD_H);
    expect(camera.view.x).toBeCloseTo(0);
    expect(camera.view.y).toBeCloseTo(((1 - sin) * WORLD_H) / 2);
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
