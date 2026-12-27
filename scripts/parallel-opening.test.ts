import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  mechanismChapters,
  mechanismFrame,
  mechanismSeconds,
  PP_SETUP,
  pcpMotion,
} from "../src/app/wiki/scene-parallel-mechanisms";

describe("parallel opening precedes partition and calculation", () => {
  it("leaves time to recognize the complete object before it splits", () => {
    for (const kind of [0, 1, 2, 3]) {
      const first = mechanismFrame(kind, 2.4 / mechanismSeconds(kind));
      expect(first.reveal).toBe(1);
      expect(first.split).toBe(0);
      if (kind === 0) {
        expect(mechanismChapters(kind)[1]!.start).toBeGreaterThanOrEqual(5.4);
      } else if (kind !== 3) {
        expect(mechanismChapters(kind)[1]!.start).toBeGreaterThanOrEqual(8);
      }
      for (let i = 0; i <= 1000; i += 1) {
        const sample = mechanismFrame(kind, i / 1000);
        if (sample.split > 0) {
          expect(sample.reveal).toBe(1);
        }
      }
    }
    const pcpAfter24s = mechanismFrame(2, 2.448 / mechanismSeconds(2));
    expect(pcpAfter24s.reveal).toBe(1);
  });
  it("PP finishes placing layers before the request enters and computing starts", () => {
    const end = mechanismFrame(0, PP_SETUP * 0.84);
    expect(end.split).toBe(1);
    expect(end.setup).toBe(true);
    expect(end.first).toBe(0);
    expect(mechanismFrame(0, PP_SETUP).receive).toBe(0);
  });
  it("CP derives local Q/K/V only after whole input rows land, before attention", () => {
    for (let i = 0; i <= 1000; i++) {
      const p = i / 1000;
      const pcp = pcpMotion(p);
      if (pcp.localKV > 0) expect(pcp.assign).toBe(1);
    }
  });

  it("P3-6: Qwen player initializes camera from current playhead when seeking before stage readiness", async () => {
    const qwenSpec = (await import(
      pathToFileURL(join(process.cwd(), "experiences/qwen-flow/qwen-spec.js")).href
    )) as {
      QWEN_SEGMENTS: ReadonlyArray<{ n: number; beats: ReadonlyArray<{ dur: number }> }>;
      TOTAL_DURATION: number;
    };

    for (const variant of ["8b", "30b-a3b"] as const) {
      let resolveStage!: (v: { mountQwenStage: (opts: unknown) => unknown }) => void;
      const stagePromise = new Promise<{ mountQwenStage: (opts: unknown) => unknown }>((res) => {
        resolveStage = res;
      });
      const focusCalls: Array<{ segN: number; beat: number; beatFrac: number }> = [];
      let wholeCalls = 0;

      const elements = new Map<string, Record<string, unknown>>();
      const makeEl = (id: string) => {
        const listeners = new Map<string, Set<(ev: unknown) => void>>();
        const attrs = new Map<string, string>();
        const el: Record<string, unknown> = {
          id,
          className: "",
          classList: {
            add: () => {},
            remove: () => {},
            toggle: () => {},
            contains: () => false,
          },
          style: {},
          innerHTML: "",
          textContent: "",
          dataset: {},
          setAttribute: (k: string, v: string) => {
            attrs.set(k, String(v));
          },
          getAttribute: (k: string) => attrs.get(k) ?? null,
          append: () => {},
          remove: () => {},
          addEventListener: (k: string, fn: (ev: unknown) => void) => {
            let set = listeners.get(k);
            if (!set) {
              set = new Set();
              listeners.set(k, set);
            }
            set.add(fn);
          },
          removeEventListener: (k: string, fn: (ev: unknown) => void) => {
            listeners.get(k)?.delete(fn);
          },
          trigger: (k: string, ev: unknown) => {
            for (const fn of listeners.get(k) ?? []) fn(ev);
          },
          getBoundingClientRect: () => ({ left: 0, width: 1000 }),
        };
        return el;
      };
      const getEl = (id: string) => {
        if (!elements.has(id)) elements.set(id, makeEl(id));
        return elements.get(id)!;
      };

      const shadow = {
        innerHTML: "",
        append: () => {},
        getElementById: (id: string) => getEl(id),
        querySelectorAll: () => [],
      };
      const host = {
        shadowRoot: null as unknown,
        attachShadow: () => {
          host.shadowRoot = shadow;
          return shadow;
        },
        dispatchEvent: () => true,
      };

      vi.resetModules();
      vi.doMock("../experiences/qwen-flow/qwen-stage.js", () => stagePromise);
      vi.stubGlobal("document", {
        createElement: (tag: string) => makeEl(tag),
      });
      vi.stubGlobal("requestAnimationFrame", () => 1);
      vi.stubGlobal("cancelAnimationFrame", () => {});

      try {
        const { mountQwenExperience } = await import("../experiences/qwen-flow/index.js");
        const mounted = await mountQwenExperience(host as unknown as HTMLElement, {
          viewId: "play",
          params: new URLSearchParams(`variant=${variant}`),
          theme: "porcelain",
          baseUrl: "/",
        });

        // Seek to 20% of the first beat BEFORE stage finishes loading
        const firstBeatDur = qwenSpec.QWEN_SEGMENTS[0]!.beats[0]!.dur;
        const targetTime = 0.2 * firstBeatDur;
        const progFrac = targetTime / qwenSpec.TOTAL_DURATION;
        const progEl = getEl("prog") as { trigger: (k: string, ev: unknown) => void };
        progEl.trigger("click", {
          clientX: progFrac * 1000,
          currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 1000 }) },
        });

        resolveStage({
          mountQwenStage: () => ({
            focusSegment: (seg: { n: number }, beat: number, beatFrac: number) => {
              focusCalls.push({ segN: seg.n, beat, beatFrac });
            },
            showWhole: () => {
              wholeCalls += 1;
            },
            setTheme: () => {},
            dispose: () => {},
          }),
        });
        await vi.waitFor(
          () => {
            expect(focusCalls).toHaveLength(1);
          },
          { timeout: 5_000 },
        );

        expect(wholeCalls).toBe(0);
        expect(focusCalls[0]!.segN).toBe(1);
        expect(focusCalls[0]!.beat).toBe(0);
        expect(focusCalls[0]!.beatFrac).toBeCloseTo(0.2, 6);
        mounted.dispose();
      } finally {
        vi.unstubAllGlobals();
        vi.doUnmock("../experiences/qwen-flow/qwen-stage.js");
      }
    }
  });

  it("P3-7 & P3-8: GLM chapter resets playback state on whole-model overview and replays pre-ready speed on ready", async () => {
    const segmentsMod = (await import(
      pathToFileURL(join(process.cwd(), "experiences/glm-flow/segments.js")).href
    )) as {
      SEGMENTS: ReadonlyArray<{ n: number }>;
    };
    const officialCfg = JSON.parse(
      readFileSync(join(process.cwd(), "public/experiences/glm-flow/reference/official-config.json"), "utf8"),
    );

    const sentToStage: Array<Record<string, unknown>> = [];
    let capturedOnPlayerEvent: ((ev: Record<string, unknown>) => void) | null = null;
    const dispatchedStates: Array<number | null> = [];

    const mkClassList = (initialOn = false) => {
      const set = new Set<string>(initialOn ? ["on"] : []);
      return {
        toggle: (cls: string, force?: boolean) => {
          const next = force === undefined ? !set.has(cls) : Boolean(force);
          if (next) set.add(cls);
          else set.delete(cls);
          return next;
        },
        contains: (cls: string) => set.has(cls),
        add: (...cls: string[]) => {
          for (const c of cls) set.add(c);
        },
        remove: (...cls: string[]) => {
          for (const c of cls) set.delete(c);
        },
      };
    };

    const mkMockNode = (sel: string, initialOn = false) => {
      const listeners = new Map<string, Set<(ev: unknown) => void>>();
      const node: Record<string, unknown> = {
        sel,
        className: "",
        style: {},
        innerHTML: "",
        textContent: "",
        dataset: {} as Record<string, string>,
        classList: mkClassList(initialOn),
        addEventListener: (k: string, fn: (ev: unknown) => void) => {
          let set = listeners.get(k);
          if (!set) {
            set = new Set();
            listeners.set(k, set);
          }
          set.add(fn);
        },
        removeEventListener: (k: string, fn: (ev: unknown) => void) => {
          listeners.get(k)?.delete(fn);
        },
        trigger: (k: string, ev: unknown = {}) => {
          for (const fn of listeners.get(k) ?? []) fn({ currentTarget: node, ...((ev as object) || {}) });
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        append: () => {},
        remove: () => {},
        scrollTo: () => {},
        getBoundingClientRect: () => ({ left: 0, width: 800, height: 600 }),
      };
      return node;
    };

    const speedBtns = [0.5, 1, 2].map((v) => {
      const btn = mkMockNode(`.speed[data-v="${v}"]`, v === 1);
      (btn.dataset as Record<string, string>).v = String(v);
      return btn;
    });

    const bySel = new Map<string, Record<string, unknown>>();
    const getSel = (sel: string) => {
      if (!bySel.has(sel)) {
        const node = mkMockNode(sel, sel === "#follow");
        if (sel === "#bar") {
          node.querySelectorAll = (q: string) => (q === ".speed" ? speedBtns : []);
        }
        bySel.set(sel, node);
      }
      return bySel.get(sel)!;
    };

    const rootEl = mkMockNode(".glm-root");
    rootEl.querySelector = (sel: string) => (/^#s\d/.test(sel) ? null : getSel(sel));
    rootEl.querySelectorAll = () => [];

    const shadow = {
      innerHTML: "",
      append: () => {},
    };
    const host = {
      isConnected: true,
      shadowRoot: null as unknown,
      attachShadow: () => {
        host.shadowRoot = shadow;
        return shadow;
      },
      dispatchEvent: (ev: CustomEvent<{ segment?: number | null }>) => {
        if (ev?.type === "experience:state") dispatchedStates.push(ev.detail?.segment ?? null);
        return true;
      },
    };

    vi.resetModules();
    vi.doMock("../experiences/glm-flow/stage-model.js", () => ({
      mountGlmModelStage: (opts: { onPlayerEvent: (ev: Record<string, unknown>) => void }) => {
        capturedOnPlayerEvent = opts.onPlayerEvent;
        return {
          sendCommand: (m: Record<string, unknown>) => {
            sentToStage.push(m);
          },
          setTheme: () => {},
          dispose: () => {},
        };
      },
    }));
    vi.stubGlobal("fetch", async () => ({
      ok: true,
      status: 200,
      json: async () => officialCfg,
    }));
    vi.stubGlobal("document", {
      createElement: (tag: string) => (tag === "div" ? rootEl : mkMockNode(tag)),
    });
    vi.stubGlobal("window", {
      location: { href: "http://localhost/" },
      addEventListener: () => {},
      removeEventListener: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
    });
    vi.stubGlobal("HTMLElement", class {});

    try {
      const { mountGlmExperience } = await import("../experiences/glm-flow/index.js");
      const mounted = await mountGlmExperience(host as unknown as HTMLElement, {
        viewId: "play",
        params: new URLSearchParams(),
        theme: "porcelain",
        baseUrl: "/",
      });
      await vi.waitFor(
        () => {
          expect(capturedOnPlayerEvent).not.toBeNull();
        },
        { timeout: 5_000 },
      );

      // P3-8: Click 2x BEFORE stage emits `ready`
      (speedBtns[2]!.trigger as (k: string) => void)("click");
      expect(sentToStage.some((m) => m.cmd === "speed")).toBe(false);

      // Stage becomes ready -> replays speed=2
      capturedOnPlayerEvent!({ ev: "ready" });
      expect(sentToStage).toContainEqual({ cmd: "speed", v: 2 });

      // P3-7: Start playing first built segment via scroll click, then click `看整个模型` (#whole)
      const firstBuiltSeg = segmentsMod.SEGMENTS[0]!.n;
      const playTriggerTarget = {
        dataset: { play: String(firstBuiltSeg) },
        matches: () => false,
        closest: () => playTriggerTarget,
      };
      (getSel("#scroll").trigger as (k: string, ev: unknown) => void)("click", {
        target: playTriggerTarget,
      });
      expect(getSel("#play").textContent).toBe("⏸ 暂停");
      expect(dispatchedStates.at(-1)).toBe(firstBuiltSeg);
      expect(sentToStage.at(-1)).toEqual({ cmd: "play", n: firstBuiltSeg, restart: true });

      (getSel("#whole").trigger as (k: string) => void)("click");
      expect(getSel("#play").textContent).toBe("▶ 播放");
      expect(dispatchedStates.at(-1)).toBeNull();
      expect(sentToStage.at(-1)).toEqual({ cmd: "whole" });

      mounted.dispose();
    } finally {
      vi.unstubAllGlobals();
      vi.doUnmock("../experiences/glm-flow/stage-model.js");
    }
  });
});
