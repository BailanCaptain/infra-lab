import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerSkyCinema1To4 } from "../films/sky-cinema-1to4.js";
import { registerSkyCinema5To8 } from "../films/sky-cinema-5to8.js";

class MockPath2D {
  rect() {}
  moveTo() {}
  lineTo() {}
  arc() {}
  closePath() {}
}

let prevPath2D: unknown;
beforeAll(() => {
  prevPath2D = (globalThis as { Path2D?: unknown }).Path2D;
  if (typeof prevPath2D === "undefined") {
    (globalThis as { Path2D?: unknown }).Path2D = MockPath2D;
  }
});
afterAll(() => {
  if (typeof prevPath2D === "undefined") {
    delete (globalThis as { Path2D?: unknown }).Path2D;
  } else {
    (globalThis as { Path2D?: unknown }).Path2D = prevPath2D;
  }
});

interface CinemaFilm {
  readonly phases: readonly { readonly title?: string; readonly label?: string }[];
  render(
    ctx: CanvasRenderingContext2D,
    box: { width: number; height: number },
    phase: number,
    progress: number,
    seconds: number,
    theme: "porcelain" | "basalt",
  ): void;
}

function createCanvasMock() {
  const texts: string[] = [];
  const gradient = { addColorStop: () => {} };
  const target: Record<string | symbol, unknown> = {
    fillText: (text: unknown) => {
      texts.push(String(text));
    },
    strokeText: (text: unknown) => {
      texts.push(String(text));
    },
    measureText: (text: unknown) => ({ width: String(text).length * 7 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    getLineDash: () => [],
  };
  const noop = () => {};
  const ctx = new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      return noop;
    },
    set(obj, prop, value) {
      obj[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, texts };
}

describe("2D 原理画卷全幕渲染与时间轴对齐回归", () => {
  const registry: Record<string, Record<number, CinemaFilm>> = {};
  registerSkyCinema1To4(registry);
  registerSkyCinema5To8(registry);
  const films: Record<number, CinemaFilm> = {
    ...registry.SkyCinema1To4,
    ...registry.SkyCinema5To8,
  };

  it("八幕全部 31 步在昼夜双主题及全进度采样下零 ReferenceError / 运行时异常", () => {
    const box = { width: 860, height: 236 };
    let rendered = 0;
    for (let act = 1; act <= 8; act++) {
      const film = films[act];
      expect(film, `Act ${act} film`).toBeDefined();
      for (let phase = 0; phase < film!.phases.length; phase++) {
        for (const theme of ["porcelain", "basalt"] as const) {
          for (const p of [0, 0.25, 0.5, 0.72, 0.99]) {
            const { ctx } = createCanvasMock();
            expect(
              () => film!.render(ctx, box, phase, p, p * 5.2, theme),
              `Act ${act} phase ${phase} p=${p} theme=${theme}`,
            ).not.toThrow();
            rendered++;
          }
        }
      }
    }
    expect(rendered).toBeGreaterThan(250);
  });

  it("Act 5 Phase 1 前缀复用 (p>=0.5) 与 P#5 分配 (p>=0.69) 与 3D 舞台精确同步且无 allocNewP 异常", () => {
    const box = { width: 860, height: 236 };
    const renderAt = (p: number) => {
      const { ctx, texts } = createCanvasMock();
      films[5]!.render(ctx, box, 1, p, p * 5.2, "porcelain");
      return texts.join("\n");
    };

    const early = renderAt(0.25);
    expect(early).not.toContain("ref: 1→2");
    expect(early).not.toContain("Req B · Q_B");

    const mid = renderAt(0.55);
    expect(mid).toContain("ref: 1→2");
    expect(mid).not.toContain("Req B · Q_B");

    const late = renderAt(0.75);
    expect(late).toContain("ref: 1→2");
    expect(late).toContain("Req B · Q_B");
  });

  it("Act 3 Phase 1 温度单调扫描 0.20 → 1.30 (P1-02) 与 Act 8 Phase 2 从 p=0 起稳定在 u=0.85 (P1-03)", () => {
    const box = { width: 860, height: 236 };
    const act3Start = createCanvasMock();
    films[3]!.render(act3Start.ctx, box, 1, 0, 0, "porcelain");
    expect(act3Start.texts.join("\n")).toContain("0.20");

    const act3End = createCanvasMock();
    films[3]!.render(act3End.ctx, box, 1, 1, 5.2, "porcelain");
    expect(act3End.texts.join("\n")).toContain("1.30");

    const act8RetryStart = createCanvasMock();
    films[8]!.render(act8RetryStart.ctx, box, 2, 0, 0, "basalt");
    expect(act8RetryStart.texts.join("\n")).toContain("0.85");
  });
});
