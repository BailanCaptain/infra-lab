import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LoadCurves, type LoadPoint } from "./LoadCurves";

const samplePoints: LoadPoint[] = [
  { concurrency: 1, first: 420, next: 18.2, rate: 48 },
  { concurrency: 4, first: 980, next: 24.5, rate: 162 },
  { concurrency: 8, first: 1650, next: 34.1, rate: 274 },
  { concurrency: 16, first: 2231, next: 48.0, rate: 412 },
];

const qwenLikePoints: LoadPoint[] = [
  { concurrency: 1, first: 920, next: 29.4, rate: 34 },
  { concurrency: 8, first: 2410, next: 42.8, rate: 156.36 },
  { concurrency: 16, first: 4850, next: 54.6, rate: 268.4 },
  { concurrency: 64, first: 14200, next: 92.4, rate: 410.0 },
];

describe("LoadCurves Area 4 visual encoding and off-scale targets", () => {
  it("preserves .lc-line(3), .lc-limit(2) when limits are in-scale, and encodes published source", () => {
    const html = renderToStaticMarkup(
      <LoadCurves
        points={qwenLikePoints}
        perCard={4}
        first={6000}
        next={60}
        selected={8}
        choose={() => {}}
        statistic="P95"
        perReplica
      />,
    );
    expect(html.match(/class="lc-line"/g)?.length).toBe(3);
    expect(html.match(/class="lc-limit"/g)?.length).toBe(2);
    expect(html).not.toContain("lc-limit-offscale");
    expect(html).toContain('data-testid="load-curves"');
    expect(html).toContain("公开实测");
    expect(html).not.toContain('stroke-dasharray="6 4"');
    expect(html).toContain("linearGradient");
    expect(html).toContain('aria-label="查看 64 并发"');
    expect(html).toContain("lc-over-flag");
    expect(html).toContain(
      "公开实测 · 单副本并发档位等距排列 · 各纵轴独立，从 0 起算 · 吞吐按每物理卡输出计算",
    );
  });

  it("renders exclusive .lc-limit-offscale badge when target exceeds computed top and never mixes .lc-limit", () => {
    const html = renderToStaticMarkup(
      <LoadCurves
        points={samplePoints}
        perCard={4}
        first={6000}
        next={120}
        selected={8}
        choose={() => {}}
        statistic="P95"
      />,
    );
    expect(html.match(/class="lc-line"/g)?.length).toBe(3);
    expect(html.match(/class="lc-limit"/g)?.length ?? 0).toBe(0);
    expect(html.match(/class="lc-limit-offscale"/g)?.length).toBe(2);
    expect(html).toContain("↑ 上限 6 s · 图外");
    expect(html).toContain("↑ 上限 120 ms · 图外");
    expect(html).toContain("目标上限 6 秒，高于当前纵轴上界");
    expect(html).toContain("目标上限 120 毫秒，高于当前纵轴上界");
  });

  it("keeps .lc-limit (never offscale) when limit equals computed axis top exactly", () => {
    // Max first = 2.231 s -> scale top = 2.4 s; max next = 48 ms -> scale top = 50 ms
    const html = renderToStaticMarkup(
      <LoadCurves
        points={samplePoints}
        perCard={4}
        first={2400}
        next={50}
        selected={8}
        choose={() => {}}
        statistic="P95"
      />,
    );
    expect(html.match(/class="lc-limit"/g)?.length).toBe(2);
    expect(html).not.toContain("lc-limit-offscale");
  });

  it("separates simulated scan curves (dashed 6 4, no area wash, diamond markers) and handles null perCard", () => {
    const html = renderToStaticMarkup(
      <LoadCurves
        points={samplePoints}
        perCard={null}
        first={1800}
        next={40}
        selected={8}
        choose={() => {}}
        statistic="P95"
        scan
      />,
    );
    expect(html).toContain('data-testid="scan-curves"');
    expect(html).toContain('data-scan="true"');
    expect(html).toContain("无卡模拟 · 实验值");
    expect(html.match(/stroke-dasharray="6 4"/g)?.length).toBe(3);
    expect(html).not.toContain("linearGradient");
    expect(html).toContain("服务总输出 · 原记录未提供可核对的物理卡数");
    expect(html).toContain('aria-label="查看模拟 8 并发"');
  });

  it("omits TPOT panel cleanly for single-token output (next === null)", () => {
    const oneTok: LoadPoint[] = [
      { concurrency: 1, first: 420, next: null, rate: 2 },
      { concurrency: 8, first: 1100, next: null, rate: 12 },
    ];
    const html = renderToStaticMarkup(
      <LoadCurves
        points={oneTok}
        perCard={4}
        first={1000}
        next={60}
        selected={8}
        choose={() => {}}
        statistic="P95"
      />,
    );
    expect(html.match(/class="lc-line"/g)?.length).toBe(2);
    expect(html.match(/class="lc-limit"/g)?.length).toBe(1);
    expect(html).not.toContain("TPOT");
  });
});
