import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildStackLayerPlan,
  layoutQwenModel,
  STACK_SHOWN_SLABS,
  stackSlabIndexForLayer,
  // @ts-expect-error Pure ESM experience module exercised directly for deterministic playback verification
} from "../../../experiences/qwen-flow/qwen-layout.js";
import {
  QWEN_MODELS,
  QWEN_SEGMENTS,
  resolveTimelineAt,
  segBeats,
  segDuration,
  timelineOffsetFor,
  totalDurationFor,
  // @ts-expect-error Pure ESM experience module exercised directly for deterministic playback verification
} from "../../../experiences/qwen-flow/qwen-spec.js";
import {
  getStepVisual,
  SUM_REVEAL_U,
  sampledSweepWord,
  sampledSweepWordAndHead,
  // @ts-expect-error Pure ESM experience module exercised directly for deterministic playback verification
} from "../../../experiences/qwen-flow/qwen-trace.js";

describe("Qwen 3D playback sync, anti-flicker, and folded layer stack semantics (#1)", () => {
  it("models right-hand L01..L(N-1) as neutral folded layer containers, strictly distinct from SwiGLU green data matrices", () => {
    for (const variant of ["8b", "30b-a3b"] as const) {
      const model = layoutQwenModel(variant);
      const numL = QWEN_MODELS[variant].numLayers;
      const plan = buildStackLayerPlan(numL, STACK_SHOWN_SLABS);

      expect(plan).toHaveLength(12);
      expect(plan[0]?.layerStart).toBe(1);
      expect(plan[0]?.layerEnd).toBe(1);
      expect(plan[11]?.layerStart).toBe(numL - 1);
      expect(plan[11]?.layerEnd).toBe(numL - 1);

      // Contiguous monotonic partition covering every homogeneous layer 1..numL-1 with zero gaps or overlaps
      for (let i = 1; i < plan.length; i++) {
        expect(plan[i]!.layerStart).toBe(plan[i - 1]!.layerEnd + 1);
        expect(plan[i]!.layerEnd).toBeGreaterThanOrEqual(plan[i]!.layerStart);
      }
      for (let l = 1; l <= numL - 1; l++) {
        const idx = stackSlabIndexForLayer(l, numL, STACK_SHOWN_SLABS);
        expect(l).toBeGreaterThanOrEqual(plan[idx]!.layerStart);
        expect(l).toBeLessThanOrEqual(plan[idx]!.layerEnd);
      }

      const stackBlocks = model.blocks.filter((b: { group: string }) => b.group === "stack");
      expect(stackBlocks).toHaveLength(12);
      for (const sb of stackBlocks) {
        expect(sb.comp).toBe("layer");
        expect(sb.kind).toBe("layer");
        expect(sb.orient).toBe("layer");
        expect(sb.div).toEqual([1, 1, 1]);
        expect(sb.comp).not.toBe("dense");
        expect(sb.comp).not.toBe("expert");
        expect(sb.kind).not.toBe("data");
      }

      if (variant === "8b") {
        // L00 internal SwiGLU blocks retain dense green semantics
        expect(model.B.h_ffn.comp).toBe("dense");
        expect(model.B.W_gate.comp).toBe("dense");
      }
    }
  });

  it("aligns Seg 14 displayed layer numbers and sequential handoff stems with the 12 folded layer containers", () => {
    for (const variant of ["8b", "30b-a3b"] as const) {
      const spec = QWEN_MODELS[variant];
      const plan = buildStackLayerPlan(spec.numLayers, STACK_SHOWN_SLABS);
      const seg14 = QWEN_SEGMENTS[13]!;
      const beats = segBeats(seg14, variant);

      for (let bi = 0; bi < beats.length; bi++) {
        for (let k = 0; k <= 20; k++) {
          const vis = getStepVisual(14, bi, k / 20, spec);
          const slabIdx = vis.activeStackSlab;
          const slot = plan[slabIdx]!;
          expect(vis.stems.o.id).toBe(slot.id);
          expect(vis.tray.curL).toBeGreaterThanOrEqual(slot.layerStart);
          expect(vis.tray.curL).toBeLessThanOrEqual(slot.layerEnd);
          if (slabIdx === 0) {
            expect(vis.stems.x.id).toBe("residual_out");
          } else {
            expect(vis.stems.x.id).toBe(plan[slabIdx - 1]!.id);
          }
        }
      }
    }
  });

  it("caps sweep slice switching across all 16 segments so numbers remain human-readable (eliminating 39-67 Hz flicker)", () => {
    expect(sampledSweepWord(0.99, true)).toBe(4);
    expect(sampledSweepWordAndHead(0, 32, true)).toEqual([0, 0]);
    expect(sampledSweepWordAndHead(0.99, 32, true)).toEqual([4, 31]);

    for (const variant of ["8b", "30b-a3b"] as const) {
      const spec = QWEN_MODELS[variant];
      for (const seg of QWEN_SEGMENTS) {
        const beats = segBeats(seg, variant);
        for (let bi = 0; bi < beats.length; bi++) {
          const dur = beats[bi]?.dur ?? 3.5;
          let transitions = 0;
          let prevKey = "";
          const samples = 120;
          for (let s = 0; s < samples; s++) {
            const vis = getStepVisual(seg.n, bi, s / samples, spec);
            const key = `${vis.focusWord ?? -1}:${vis.focusHead ?? -1}:${vis.tray?.curL ?? -1}`;
            if (s > 0 && key !== prevKey) transitions += 1;
            prevKey = key;
          }
          // Even with a place -> 5-step sweep beat, transitions stay <= 6 (~1.5-2.1 Hz, never 39-67 Hz)
          expect(transitions).toBeLessThanOrEqual(6);
          expect(transitions / dur).toBeLessThanOrEqual(2.6);
        }
      }
    }
  });

  it("preserves landed word 5 during place -> sweep transitions and aligns Seg 2 Beat 4 left-to-right handoff", () => {
    const spec8 = QWEN_MODELS["8b"];
    const placeThenSweepChecks: Array<[number, number, string, "keepCol" | "keepRow"]> = [
      [2, 3, "embed_out", "keepCol"],
      [3, 5, "x_attn", "keepCol"],
      [4, 2, "Q", "keepCol"],
      [4, 4, "K", "keepCol"],
      [4, 6, "V", "keepCol"],
      [5, 2, "Q_norm", "keepCol"],
      [5, 4, "K_norm", "keepCol"],
      [6, 2, "Q_rope", "keepCol"],
      [6, 4, "K_rope", "keepCol"],
      [7, 3, "kv_cache", "keepCol"],
      [9, 4, "attn_pv", "keepCol"],
      [10, 2, "attn_out", "keepCol"],
      [10, 4, "residual_mid", "keepCol"],
      [11, 5, "x_ffn", "keepCol"],
      [12, 1, "gate_ffn", "keepRow"],
      [12, 3, "up_ffn", "keepRow"],
      [12, 5, "h_ffn", "keepRow"],
      [12, 7, "ffn_out", "keepCol"],
      [13, 3, "residual_out", "keepCol"],
      [15, 2, "final_norm", "keepCol"],
    ];

    for (const [segN, beatIdx, blockId, keepProp] of placeThenSweepChecks) {
      const vis = getStepVisual(segN, beatIdx, 0.55, spec8);
      const entry = vis.front.find((e: { id: string }) => e.id === blockId);
      expect(entry, `seg ${segN} beat ${beatIdx} ${blockId}`).toBeDefined();
      expect(entry.mode).toBe("sweep");
      expect(entry[keepProp]).toBe(5);
      expect(vis.focusWord).toBeLessThan(5);
    }

    // Seg 2 Beat 4: residual_in grows left-to-right 0..5 and reticle/stems track j = 0 -> 5 in lockstep
    const s2Start = getStepVisual(2, 4, 0.4, spec8);
    const s2End = getStepVisual(2, 4, 0.96, spec8);
    expect(s2Start.focusWord).toBe(0);
    expect(s2Start.stems.o.col).toBe(0);
    expect(s2End.focusWord).toBe(5);
    expect(s2End.stems.o.col).toBe(5);
  });

  it("enforces Seg 8 causal lower-triangle fill, Seg 8/9/15 xFirst pill order, Seg 12 MoE phase decoupling, and stage invariants", () => {
    const spec8 = QWEN_MODELS["8b"];
    const spec30 = QWEN_MODELS["30b-a3b"];

    // Seg 8 Beat 3 preserves Head 0 Row 5 while computing Q'_1 on KV Head 0
    const s8b3 = getStepVisual(8, 3, 0.6, spec8);
    expect(s8b3.front[0].preserve).toEqual([{ row: 5, colStart: 0, colEnd: 5, head: 0 }]);

    // Seg 8 Beat 4 & Beat 5 use lower-triangle 'causal' mode (never full-matrix sweep) and keep upper triangle null
    for (const [bi, frac] of [
      [4, 0.5],
      [5, 0.5],
    ] as const) {
      const vis = getStepVisual(8, bi, frac, spec8);
      expect(vis.front[0].mode).toBe("causal");
      for (let r = 0; r < 6; r++) {
        for (let c = r + 1; c < 6; c++) {
          expect(vis.tray.matrix[r][c]).toBeNull();
        }
      }
    }

    // Seg 8, Seg 9 Beat 3 (PV), and Seg 15 Beat 1 (scale) mark pill.xFirst = true
    expect(getStepVisual(8, 1, 0.7, spec8).pill.xFirst).toBe(true);
    expect(getStepVisual(9, 3, 0.7, spec8).pill.xFirst).toBe(true);
    expect(getStepVisual(15, 1, 0.8, spec8).pill.xFirst).toBe(true);

    // Seg 12 (30B-A3B MoE) Beat 4 and Beat 7 run full pull -> mul -> sum on Top-1 expert without scrambling focusHead
    const b4Heads = new Set([0.1, 0.5, 0.85].map((u) => getStepVisual(12, 4, u, spec30).focusHead));
    const b7Heads = new Set([0.1, 0.5, 0.85].map((u) => getStepVisual(12, 7, u, spec30).focusHead));
    expect(b4Heads.size).toBe(1);
    expect(b7Heads.size).toBe(1);

    // Stage threshold parity and removal of % 1 runner wrap & unconditional hideLensOverlay
    expect(SUM_REVEAL_U).toBe(0.72);
    const stageSrc = readFileSync("experiences/qwen-flow/qwen-stage.js", "utf8");
    expect(stageSrc).not.toContain("pu >= 0.42");
    expect(stageSrc).not.toContain("(vis.phaseU * 1.4) % 1");
    expect(stageSrc).not.toContain("(vis.phaseU * 6) % 1");
    expect(stageSrc).toContain("完整同构层容器");
    expect(stageSrc).toContain("segOrderByBlock.get(b.id)");
  });

  it("enforces continuous bijective full-timeline scrubbing forward/backward and segment boundaries for 8b & 30b-a3b", () => {
    for (const variant of ["8b", "30b-a3b"] as const) {
      const spec = QWEN_MODELS[variant];
      const total = totalDurationFor(variant);
      expect(total).toBeGreaterThan(300);

      // Forward 0 -> 1 across 800 fine scrubbing samples is strictly monotonic in (segN, beatIdx, beatFrac)
      const samples = 800;
      const forwardHits = [];
      let prevOrder = -1;
      for (let i = 0; i <= samples; i++) {
        const hit = resolveTimelineAt((i / samples) * total, variant);
        const order = hit.segN * 10_000 + hit.beatIdx * 100 + hit.beatFrac;
        expect(order).toBeGreaterThanOrEqual(prevOrder - 1e-9);
        prevOrder = order;
        forwardHits.push({
          hit,
          vis: getStepVisual(hit.segN, hit.beatIdx, hit.beatFrac, spec),
        });
      }
      expect(forwardHits[0]!.hit.segN).toBe(1);
      expect(forwardHits[samples]!.hit.segN).toBe(16);

      // Backward 1 -> 0 reproduces the exact same (segN, beatIdx, beatFrac) and deterministic visual state
      for (let i = samples; i >= 0; i--) {
        const backHit = resolveTimelineAt((i / samples) * total, variant);
        const backVis = getStepVisual(backHit.segN, backHit.beatIdx, backHit.beatFrac, spec);
        expect(backHit).toEqual(forwardHits[i]!.hit);
        expect(backVis).toEqual(forwardHits[i]!.vis);
      }

      // Exact segment and beat interior bijection: timelineOffsetFor -> resolveTimelineAt round-trips 1:1
      let acc = 0;
      for (const seg of QWEN_SEGMENTS) {
        const sd = segDuration(seg, variant);
        const atStart = resolveTimelineAt(acc + 1e-6, variant);
        const atEnd = resolveTimelineAt(acc + sd - 1e-6, variant);
        expect(atStart.segN).toBe(seg.n);
        expect(atStart.beatIdx).toBe(0);
        expect(atEnd.segN).toBe(seg.n);
        const bs = segBeats(seg, variant);
        expect(atEnd.beatIdx).toBe(bs.length - 1);
        for (let bi = 0; bi < bs.length; bi++) {
          for (const bf of [0.05, 0.5, 0.92]) {
            const t = timelineOffsetFor(seg.n, bi, bf, variant);
            const rt = resolveTimelineAt(t, variant);
            expect(rt.segN).toBe(seg.n);
            expect(rt.beatIdx).toBe(bi);
            expect(rt.beatFrac).toBeCloseTo(bf, 6);
          }
        }
        acc += sd;
      }
    }
  });

  it("enforces arrival-before-reveal, >=420ms 60fps readout dwell, monotonic Seg 1/7/8/9 handoffs, and zero DOM thrash in index.js", () => {
    for (const variant of ["8b", "30b-a3b"] as const) {
      const spec = QWEN_MODELS[variant];

      for (const seg of QWEN_SEGMENTS) {
        const beats = segBeats(seg, variant);
        let t = 0;
        let lastKey: string | null = null;
        let lastT = 0;

        for (let bi = 0; bi < beats.length; bi++) {
          const dur = beats[bi]?.dur ?? 3.5;
          const frames = Math.max(1, Math.round(dur * 60));
          for (let f = 0; f < frames; f++) {
            const bf = f / frames;
            const vis = getStepVisual(seg.n, bi, bf, spec);

            // Never reveal final formula pill or sumVal before sum reaches SUM_REVEAL_U
            const preReveal =
              vis.phase === "pick" ||
              vis.phase === "pull" ||
              vis.phase === "mul" ||
              (vis.phase === "sum" && vis.phaseU < SUM_REVEAL_U);
            if (preReveal) {
              expect(vis.pill?.val, `seg ${seg.n} b${bi} bf=${bf}`).toBe("?");
              if (vis.tray?.sumVal !== undefined) {
                expect(vis.tray.sumVal, `seg ${seg.n} b${bi} sumVal`).toBe("?");
              }
            }

            // Never leak computed remainder sums in tray.ellipsis while inputs are still sliding in ('pick'/'pull')
            if ((vis.phase === "pick" || vis.phase === "pull") && typeof vis.tray?.ellipsis === "string") {
              expect(vis.tray.ellipsis).not.toContain("乘加和 =");
              expect(vis.tray.ellipsis).not.toContain("总点积");
              expect(vis.tray.ellipsis).not.toContain("总 mean(x²) =");
              expect(vis.tray.ellipsis).not.toContain("加权和 =");
            }

            // Every 60fps readout switch dwells >= 420ms (eliminates 113-367ms numeric strobing)
            const key = `${vis.focusWord ?? -1}|${vis.focusHead ?? -1}|${vis.title}|${vis.stems?.o?.dropText ?? ""}`;
            const nowT = t + bf * dur;
            if (lastKey !== null && key !== lastKey) {
              expect(nowT - lastT, `dwell seg ${seg.n} b${bi} (${vis.title})`).toBeGreaterThanOrEqual(0.42);
              lastT = nowT;
            }
            lastKey = key;
          }
          t += dur;
        }
      }

      // Seg 1 Beat 2 & Beat 3 never wrap phaseU / front.frac to 0 at f=1, and tray.upto climbs monotonically -1..5
      expect(getStepVisual(1, 2, 1, spec).phaseU).toBeCloseTo(1, 6);
      expect(getStepVisual(1, 3, 1, spec).front[0].frac).toBeCloseTo(1, 6);
      let prevUpto = -1;
      for (let bi = 0; bi < 5; bi++) {
        for (const bf of [0, 0.35, 0.7, 0.99]) {
          const upto = getStepVisual(1, bi, bf, spec).tray.upto;
          expect(upto).toBeGreaterThanOrEqual(prevUpto);
          prevUpto = upto;
        }
      }

      // Seg 8 Beat 3 leaves Head 1 cell unlit (frac === 0) until sum >= SUM_REVEAL_U; Seg 9 Beat 0 shows raw score S= on stem
      expect(getStepVisual(8, 3, 0.2, spec).front[0].frac).toBe(0);
      expect(getStepVisual(8, 3, 0.7, spec).front[0].frac).toBe(0);
      expect(getStepVisual(8, 3, 0.96, spec).front[0].frac).toBeGreaterThan(0.5);
      expect(getStepVisual(9, 0, 0.3, spec).stems.x.valText).toMatch(/^S=/);
      expect(getStepVisual(9, 2, 0.5, spec).stems.x.valText).toMatch(/^p=/);
    }

    const indexSrc = readFileSync("experiences/qwen-flow/index.js", "utf8");
    expect(indexSrc).toContain("#scroll{position:relative;flex:1;overflow-y:auto;");
    expect(indexSrc).not.toContain(
      "#scroll{flex:1;overflow-y:auto;padding:16px 18px 36px;scroll-behavior:smooth}",
    );
    expect(indexSrc).not.toContain("barNow.innerHTML");
    expect(indexSrc).toContain("locateTime(frac * totalDuration, true, 'auto')");
    expect(indexSrc).toContain("experience:step-change");
    expect(indexSrc).toContain("setStep(nextStep)");
    expect(indexSrc).toContain(".l.bl{transform:translate(0,0)}");
    expect(indexSrc).toContain(".l.br{transform:translate(-100%,0)}");
  });

  it("keeps Seg 16 bar count invariant across beats, Seg 6 rot2D ASCII glyph clean, and stage orbit-reset/wire invariants intact", () => {
    for (const variant of ["8b", "30b-a3b"] as const) {
      const spec = QWEN_MODELS[variant];
      expect(getStepVisual(6, 2, 0.5, spec).pill.pre).toContain("rot2D(");
      expect(getStepVisual(6, 2, 0.5, spec).pill.pre).not.toContain("rot₂D");
      for (let bi = 0; bi < 5; bi++) {
        for (const bf of [0.1, 0.5, 0.9]) {
          expect(getStepVisual(16, bi, bf, spec).tray.bars).toHaveLength(5);
        }
      }
    }
    const stageSrc = readFileSync("experiences/qwen-flow/qwen-stage.js", "utf8");
    expect(stageSrc).toContain("key === 'reset' && lastSegN > 0 && activeFocusBlocks.length > 0");
    expect(stageSrc).toContain(
      "const hasOut = vis.phase === 'place' || vis.phase === 'sweep' || vis.phase === 'done'",
    );
    expect(stageSrc).toContain("corridorObstacles");
  });
});
