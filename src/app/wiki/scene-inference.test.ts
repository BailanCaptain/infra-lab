import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { CacheReadout } from "./CacheReadout";
import { InferenceReadout } from "./InferenceReadout";
import { clampSwigluGate, clampSwigluUp } from "./scene-compute-data";
import { INFERENCE_LESSONS, inferenceTeaching } from "./scene-inference";
import { placeSceneLabel } from "./scene-label-layout";
import { mechanismFrame, mechanismTeaching, pcpMotion } from "./scene-parallel-mechanisms";
import { dpMotion, epMotion, strategyTeaching, TP_KIND, tpMotion } from "./scene-parallel-strategy";
import { requestBinding, requestState } from "./scene-request-data";

describe("KV cache and inference scene teaching contracts", () => {
  // KV 讲解按 GPT 11-11 连续版：写入阶段列 1–3 步，共享与释放阶段列 4–6 步。
  it("lists the writing steps first, then the sharing and release steps", () => {
    const stages = INFERENCE_LESSONS[1].stages;
    const startHtml = renderToStaticMarkup(createElement(CacheReadout, { progress: 0.02, onSeek: () => {} }));
    for (const stage of stages.slice(0, 3)) expect(startHtml).toContain(stage);
    expect(startHtml).not.toContain(stages[3]);
    expect(startHtml).toContain("一次生成任务是一条请求");
    expect(startHtml).toContain("块表记地址，显存块放数据");
    expect(startHtml).not.toMatch(/R[12]/);

    const releaseAHtml = renderToStaticMarkup(
      createElement(CacheReadout, { progress: 4.95 / 6, onSeek: () => {} }),
    );
    for (const stage of stages.slice(3)) expect(releaseAHtml).toContain(stage);
    expect(releaseAHtml).toContain("个请求正在用块 7");

    const releaseBHtml = renderToStaticMarkup(createElement(CacheReadout, { progress: 1, onSeek: () => {} }));
    expect(releaseBHtml).toContain("再分配");
  });

  it("gates Attention, SP, TP, and One-Request readouts behind operand arrival and handoff settlement", () => {
    // Attention phase 3: final [25, 15, 12.5, 7.5] only appears after all 8 weighted rows settle
    expect(inferenceTeaching(0, 0.76).detail).not.toContain("[25, 15, 12.5, 7.5]");
    expect(inferenceTeaching(0, 0.995).detail).toContain("[25, 15, 12.5, 7.5]");
    const earlyRowHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(InferenceReadout, { kind: 0, progress: 0.752, onSeek: () => {} }),
      ),
    );
    expect(earlyRowHtml).toContain("正在读取位置 0 的 V 与本行占比");
    expect(earlyRowHtml).not.toContain("完整八行结果");

    // SP & TP: sums only appear once operands align
    expect(mechanismTeaching(1, 0.21).equation).toContain("待相加");
    expect(mechanismTeaching(1, 0.25).equation).toContain("[1,7,7,1]");
    expect(strategyTeaching(TP_KIND, 0.58).equation).toContain("待汇齐相加");
    expect(strategyTeaching(TP_KIND, 0.72).equation).toContain("= 2");

    // One-Request section 3 phase 1: checked stays 0 while layers->sample handoff (work 0.22..0.30) is in flight,
    // and decoded stays false while sample->api handoff (work 0.62..0.70) is in flight.
    const inFlightVerify = requestState(3, 0.25 + (0.255 + 0.26 * 0.62) / 4);
    expect(requestBinding(inFlightVerify).mix).toBeLessThan(1);
    expect(inFlightVerify.stream?.generation?.checked).toBe(0);

    const inFlightApi = requestState(3, 0.25 + (0.255 + 0.66 * 0.62) / 4);
    expect(requestBinding(inFlightApi).mix).toBeLessThan(1);
    expect(inFlightApi.stream?.decoded).toBe(false);
  });

  it("keeps first-frame objects visibly present at progress=0 while unfolding smoothly without frozen openings", () => {
    expect(mechanismFrame(0, 0).reveal).toBeGreaterThanOrEqual(0.72);
    expect(mechanismFrame(1, 0).reveal).toBeGreaterThanOrEqual(0.72);
    for (const r of pcpMotion(0).rows) expect(r).toBeGreaterThanOrEqual(0.72);
    expect(tpMotion(0).reveal).toBeGreaterThanOrEqual(0.72);
    expect(dpMotion(0).reveal).toBeGreaterThanOrEqual(0.72);
    expect(epMotion(0).reveal).toBeGreaterThanOrEqual(0.72);

    expect(clampSwigluGate(14.5)).toBe(10);
    expect(clampSwigluGate(-6)).toBe(-6);
    expect(clampSwigluUp(12)).toBe(10);
    expect(clampSwigluUp(-12)).toBe(-10);

    const centered = placeSceneLabel({ x: 0, y: 0, width: 120, height: 24 }, [], {
      x: 10,
      y: 20,
      width: 80,
      height: 100,
    });
    expect(centered.x).toBe(10 + (80 - 120) / 2);
  });
});
