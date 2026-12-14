import { describe, expect, it } from "vitest";
import { opacityAt, parseFade, parseKeys, pointAt, shownAt } from "./animTimeline";
import {
  advanceFlightClock,
  controlState,
  createBandFlight,
  ease,
  focusAfter,
  MAX_DIAGRAM_MEMORY_ENTRIES,
  parseRoute,
  pointAlong,
  resumeFrom,
  writeBoundedMemory,
} from "./DiagramPlayer";

describe("分镜播放器的路线", () => {
  it("读出渲染器写的 M / L 折线", () => {
    expect(parseRoute("M52 95 L100.5 95 L100.5 -20 L300 40")).toEqual([
      { x: 52, y: 95 },
      { x: 100.5, y: 95 },
      { x: 100.5, y: -20 },
      { x: 300, y: 40 },
    ]);
  });

  it("按总长度取点：起点是源块、终点是目的块，中途按长度比例落在对应的那一段上", () => {
    const route = parseRoute("M0 0 L100 0 L100 300");
    expect(pointAlong(route, 0)).toEqual({ x: 0, y: 0 });
    expect(pointAlong(route, 1)).toEqual({ x: 100, y: 300 });
    // 总长 400：走 1/8 是第一段中点，走一半已经拐进第二段 100
    expect(pointAlong(route, 0.125)).toEqual({ x: 50, y: 0 });
    expect(pointAlong(route, 0.5)).toEqual({ x: 100, y: 100 });
    expect(pointAlong(route, 2)).toEqual({ x: 100, y: 300 });
    expect(pointAlong([], 0.5)).toEqual({ x: 0, y: 0 });
  });

  it("缓动两头停稳、中间对称", () => {
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(0.5);
    expect(ease(0.25) + ease(0.75)).toBeCloseTo(1);
  });
});

describe("分镜播放器的关键帧（逐张卡演）", () => {
  it("data-keys 每个折点一个时刻，「-」是中间点；个数不对、头尾是「-」、时刻倒退都不认", () => {
    expect(parseKeys("0 - 0.5 0.8", 4)).toEqual([0, null, 0.5, 0.8]);
    expect(parseKeys("0 0.5", 3)).toBeNull();
    expect(parseKeys("- 0.5", 2)).toBeNull();
    expect(parseKeys("0 -", 2)).toBeNull();
    expect(parseKeys("0.5 0.2", 2)).toBeNull();
    expect(parseKeys(null, 2)).toBeNull();
  });

  it("两个关键点之间整段缓动，中间点按长度分；关键点之前停在起点、之后停在终点；两个关键点同一处就是停住", () => {
    const route = parseRoute("M0 0 L100 0 L100 300");
    const keys = [0.2, null, 0.6];
    expect(pointAt(route, keys, 0)).toEqual({ x: 0, y: 0 });
    expect(pointAt(route, keys, 0.2)).toEqual({ x: 0, y: 0 });
    // 窗口正中：缓动后走一半，总长 400 的一半落在第二段 100 处
    const mid = pointAt(route, keys, 0.4);
    expect(mid.x).toBeCloseTo(100);
    expect(mid.y).toBeCloseTo(100);
    expect(pointAt(route, keys, 0.9)).toEqual({ x: 100, y: 300 });
    const hold = parseRoute("M0 0 L10 0 L10 0 L10 10");
    const hk = [0, 0.5, 0.7, 1];
    expect(pointAt(hold, hk, 0.6)).toEqual({ x: 10, y: 0 });
    expect(pointAt(hold, hk, 0.85)).toEqual({ x: 10, y: 5 });
  });

  it("data-show / data-hide 决定这一刻看不看得见", () => {
    expect(shownAt(0.2, 0.5, 0.1)).toBe(false);
    expect(shownAt(0.2, 0.5, 0.2)).toBe(true);
    expect(shownAt(0.2, 0.5, 0.49)).toBe(true);
    expect(shownAt(0.2, 0.5, 0.5)).toBe(false);
    expect(shownAt(null, null, 0.7)).toBe(true);
  });

  it("data-fade 从 a 到 b 由不透明淡到透明（并进目的块时淡掉，不在那里摞成一叠）；看不见时总是 0", () => {
    expect(parseFade("0.4 0.5")).toEqual([0.4, 0.5]);
    expect(parseFade("0.5 0.4")).toBeNull();
    expect(parseFade("0.5")).toBeNull();
    expect(parseFade(null)).toBeNull();
    const fade: [number, number] = [0.4, 0.5];
    expect(opacityAt(0.1, 0.5, fade, 0.3)).toBe(1);
    expect(opacityAt(0.1, 0.5, fade, 0.45)).toBeCloseTo(0.5);
    expect(opacityAt(0.1, 0.5, fade, 0.5)).toBe(0);
    expect(opacityAt(0.1, 0.5, fade, 0.05)).toBe(0);
    expect(opacityAt(0.1, null, null, 0.9)).toBe(1);
  });
});

describe("分镜播放器的按钮与接着播", () => {
  it("飞行中「下一步」只标 aria-disabled 不真禁用，键盘焦点留在按钮上；走到最后一格才禁用", () => {
    expect(controlState(2, 6, true, false)).toMatchObject({ nextDisabled: false, nextBusy: true });
    expect(controlState(2, 6, false, false)).toMatchObject({
      nextDisabled: false,
      nextBusy: false,
      primary: "播放",
    });
    expect(controlState(6, 6, false, false)).toMatchObject({
      nextDisabled: true,
      nextBusy: false,
      primary: "从头播放",
    });
    expect(controlState(0, 6, false, true)).toMatchObject({ prevDisabled: true, primary: "暂停" });
  });

  it("按「下一步」走到最后一格、按「上一步」退到第一格时，焦点交给主按钮", () => {
    expect(focusAfter("next", 6, 6)).toBe("primary");
    expect(focusAfter("next", 3, 6)).toBeNull();
    expect(focusAfter("prev", 0, 6)).toBe("primary");
    expect(focusAfter("prev", 2, 6)).toBeNull();
    expect(focusAfter(null, 6, 6)).toBeNull();
  });

  it("重新挂载不到 1 秒接着上次（含没飞完的一步）；换页再回来、图的格数变了都从头", () => {
    const saved = { step: 3, playing: false, flying: true, bands: 7, leftAt: 1000 };
    expect(resumeFrom(saved, 7, 1005)).toEqual(saved);
    expect(resumeFrom(saved, 7, 5000)).toBeUndefined();
    expect(resumeFrom(saved, 5, 1005)).toBeUndefined();
    expect(resumeFrom(undefined, 7, 0)).toBeUndefined();
    expect(resumeFrom({ ...saved, leftAt: null }, 7, 99999)).toEqual({ ...saved, leftAt: null });
  });

  it("累加飞行时钟在后台隐藏或离屏任意时长恢复后首帧 dt 严格为 0，单帧卡顿受 64ms 封顶", () => {
    const clock = { elapsedMs: 0, lastNow: 0 };
    // 首帧建立基准时间，贡献 0 ms
    expect(advanceFlightClock(clock, 1000, true)).toBe(0);
    expect(advanceFlightClock(clock, 1016, true)).toBe(16);
    expect(advanceFlightClock(clock, 1032, true)).toBe(32);

    // 切后台/离屏挂起：清空 lastNow
    expect(advanceFlightClock(clock, 1048, false)).toBe(32);
    expect(clock.lastNow).toBe(0);

    // 10 秒后切回前台：首帧 dt 必须为 0（不跳变！）
    expect(advanceFlightClock(clock, 11048, true)).toBe(32);
    expect(clock.lastNow).toBe(11048);

    // 恢复后正常推进 16 ms；单帧大卡顿（500 ms）被封顶为 64 ms
    expect(advanceFlightClock(clock, 11064, true)).toBe(48);
    expect(advanceFlightClock(clock, 11564, true)).toBe(112);
  });

  it("模块级记忆 Map 采用有界 LRU 策略，超过上限时优先淘汰最久未访问的图 ID", () => {
    const store = new Map<string, number>();
    writeBoundedMemory(store, "a", 1, 2);
    writeBoundedMemory(store, "b", 2, 2);
    // 重新触碰 a，使 b 成为最旧条目
    writeBoundedMemory(store, "a", 10, 2);
    writeBoundedMemory(store, "c", 3, 2);
    expect([...store.entries()]).toEqual([
      ["a", 10],
      ["c", 3],
    ]);
    expect(MAX_DIAGRAM_MEMORY_ENTRIES).toBe(64);
  });

  it("飞行途中被 stop()/卸载打断时同步撤回 rAF、清理中间态 transform/opacity 并立即 settle 为 false", async () => {
    let nextId = 1;
    const scheduled = new Map<number, (now: number) => void>();
    const cancelled: number[] = [];
    const attrs = new Map<string, string>();
    let opacityVal: string | null = null;
    let settledCbCalled = 0;
    let visible = true;

    const flight = createBandFlight({
      movers: [
        {
          pay: {
            setAttribute: (name, value) => attrs.set(name, value),
            removeAttribute: (name) => attrs.delete(name),
          },
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
          keys: null,
          center: { x: 0, y: 0 },
        },
      ],
      timed: [
        {
          e: {
            style: {
              get opacity() {
                return opacityVal ?? "";
              },
              set opacity(v: string) {
                opacityVal = v;
              },
              removeProperty(name: string) {
                if (name === "opacity") opacityVal = null;
              },
            },
          },
          show: 0,
          hide: 1,
          fade: null,
        },
      ],
      hold: 0,
      flyMs: 100,
      land: 20,
      isCurrent: () => true,
      canAnimate: () => visible,
      onSettled: () => {
        settledCbCalled += 1;
      },
      requestFrame: (cb) => {
        const id = nextId++;
        scheduled.set(id, cb);
        return id;
      },
      cancelFrame: (id) => {
        cancelled.push(id);
        scheduled.delete(id);
      },
    });

    // 推进两帧到达飞行中段，确认 DOM 已写入中间态 transform / opacity
    const frame1 = scheduled.get(1)!;
    scheduled.delete(1);
    frame1(1000);
    const frame2 = scheduled.get(2)!;
    scheduled.delete(2);
    frame2(1050);
    expect(attrs.get("transform")).toBe("translate(50.0 0.0)");
    expect(opacityVal).toBe("1");
    expect(scheduled.has(3)).toBe(true);

    // 模拟隐藏切后台：rAF 撤回；再切回前台继续调度，且首帧 dt = 0
    visible = false;
    flight.syncVisibility();
    expect(cancelled).toContain(3);
    expect(scheduled.size).toBe(0);
    visible = true;
    flight.syncVisibility();
    expect(scheduled.has(4)).toBe(true);

    // 模拟 stop() / 卸载打断：必须同步取消帧 4、清除中间态 transform/opacity 并立即 resolve(false)
    flight.cancel();
    expect(cancelled).toContain(4);
    expect(attrs.has("transform")).toBe(false);
    expect(opacityVal).toBeNull();
    expect(settledCbCalled).toBe(1);
    await expect(flight.promise).resolves.toBe(false);
  });
});
