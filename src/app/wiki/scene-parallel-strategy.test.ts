import fs from "node:fs";
import path from "node:path";
import * as T from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { describe, expect, it } from "vitest";
import {
  decodeGlbPrimitive,
  getNodeDracoModule,
  parseGlbChunks,
} from "../../../scripts/testing/glbNodeDecoder";
import {
  CLAY_SPECS,
  classifyGlbClayPart,
  createMatrixCellMaterial,
  formatMathNumber,
  getMonographPalette,
} from "./scene-engine/monographPalette";
import { splitSiliconDieAndHbm } from "./scene-parallel-hardware";
import { mechanismSeconds, PP_SETUP } from "./scene-parallel-mechanisms";
import {
  buildDpExperiment,
  DP_KIND,
  DP_PRESETS,
  dpMotion,
  EP_KIND,
  STRATEGY_BOUNDARIES,
  strategyCue,
  strategySeconds,
  strategySemanticKey,
  strategyTeaching,
  TP_KIND,
  TP_PARTIALS,
  TP_SUM,
  tpCellContribution,
  tpMotion,
} from "./scene-parallel-strategy";
import { setWidePolylinePoints } from "./scene-polyline";
import { modelTeaching } from "./scene-teaching";
import { mountStrategyContent, type StrategyGrid, type StrategyKit } from "./wiki-parallel-strategy-renderer";

describe("Monograph 4D visual encoding & Architectural Clay mapping", () => {
  it("formats negative numbers with U+2212 minus sign and preserves explicit zero", () => {
    expect(formatMathNumber(-4)).toBe("−4");
    expect(formatMathNumber(-0)).toBe("0");
    expect(formatMathNumber(0)).toBe("0");
    expect(formatMathNumber(3)).toBe("3");
    expect(formatMathNumber("-1")).toBe("−1");
  });

  it("maps Atlas GLB materials onto the 8-part Architectural Clay table without misclassifying Charcoal as HBM", () => {
    expect(classifyGlbClayPart("PCB / jade enamel")).toBe("pcb");
    expect(classifyGlbClayPart("Substrate / olive")).toBe("substrate");
    expect(classifyGlbClayPart("Silicon / mirror die")).toBe("die");
    expect(classifyGlbClayPart("Charcoal / soft enamel")).toBe("recess");
    expect(classifyGlbClayPart("Copper / brushed heatpipe", "Atlas_800T_A2_accelerator_board_npu0")).toBe(
      "hbm",
    );
    expect(classifyGlbClayPart("Contacts / antique brass")).toBe("contacts");
    expect(classifyGlbClayPart("Silver / warm satin")).toBe("heatsink");
    expect(classifyGlbClayPart("Recess / warm shadow")).toBe("recess");
  });

  it("geometrically splits the real atlas-800t-a2.glb Silicon mesh into central SoC die and flanking HBM regions", async () => {
    const glbPath = path.resolve(process.cwd(), "public/experiences/whole/assets/atlas-800t-a2.glb");
    const buf = fs.readFileSync(glbPath);
    const { json, bin } = parseGlbChunks(buf);
    const draco = await getNodeDracoModule();
    const npu = json.nodes?.find((n) => n.extras?.kind === "npu");
    expect(npu).toBeDefined();
    const siliconNodeIdx = (npu?.children ?? []).find((ci) => {
      const node = json.nodes?.[ci];
      if (node?.mesh === undefined) return false;
      const prim = json.meshes?.[node.mesh]?.primitives[0];
      if (!prim || prim.material === undefined) return false;
      return json.materials?.[prim.material]?.name === "Silicon / mirror die";
    });
    expect(siliconNodeIdx).toBeDefined();
    const siliconMeshIdx = json.nodes?.[siliconNodeIdx!]?.mesh;
    const prim = siliconMeshIdx !== undefined ? json.meshes?.[siliconMeshIdx]?.primitives[0] : undefined;
    expect(prim).toBeDefined();

    const { positions, indices } = decodeGlbPrimitive(draco, json, bin, prim!);

    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.BufferAttribute(positions, 3));
    geo.setIndex(new T.BufferAttribute(indices, 1));
    const split = splitSiliconDieAndHbm(geo);
    expect(split.dieTriangles).toBeGreaterThan(0);
    expect(split.hbmTriangles).toBeGreaterThan(0);
    expect(split.dieTriangles + split.hbmTriangles).toBe(indices.length / 3);
    split.die?.dispose();
    split.hbm?.dispose();
    geo.dispose();
  });

  it("keeps distinct calibrated role hexes for Porcelain and Basalt themes", () => {
    const day = getMonographPalette(false);
    const night = getMonographPalette(true);
    expect(day.roles.input.fill).toBe("#F8E8EE");
    expect(day.roles.weight.fill).toBe("#FBF0D9");
    expect(day.roles.partial.fill).toBe("#F0F1F3");
    expect(day.roles.output.fill).toBe("#DDF3ED");
    expect(night.roles.input.fill).toBe("#37212D");
    expect(night.roles.output.fill).toBe("#103731");
  });
});

describe("TP (#14) exact partial-sum cell tracing & playback semantic keys", () => {
  it("traces '好' row channel 0: 1 + 2 + 3 + (−2) = 4", () => {
    const trace = tpCellContribution(3, 0);
    expect(trace.token).toBe("好");
    expect(trace.parts).toEqual([1, 2, 3, -2]);
    expect(trace.sum).toBe(4);
    expect(trace.equation).toBe("「好」通道0：1 + 2 + 3 + (−2) = 4");
  });

  it("traces '好' row channel 2 stress-test column: 0 + (−1) + 3 + (−4) = −2", () => {
    const trace = tpCellContribution(3, 2);
    expect(trace.parts).toEqual([0, -1, 3, -4]);
    expect(trace.sum).toBe(-2);
    expect(trace.equation).toBe("「好」通道2：0 + (−1) + 3 + (−4) = −2");
    expect(TP_SUM[3]).toEqual([4, 7, -2, 3]);
    expect(TP_PARTIALS.map((p) => p[3]![2])).toEqual([0, -1, 3, -4]);
  });

  it("updates Phase 1 local-compute narration when a non-'好' row is selected (P2-04)", () => {
    const cueRow0 = strategyCue(TP_KIND, 0.42, { tpFocus: { row: 0, col: 0 } });
    expect(cueRow0.detail).toContain("「今天」行");
    const cueRow3 = strategyCue(TP_KIND, 0.42, { tpFocus: { row: 3, col: 2 } });
    expect(cueRow3.detail).toContain("「好」行");
  });

  it("emits distinct semantic keys whenever cue or teaching equation changes across full 48s timelines (R2-01)", () => {
    const scenarios = [
      { kind: TP_KIND, opts: { tpFocus: { row: 3, col: 2 } } },
      { kind: DP_KIND, opts: { dpExperiment: DP_PRESETS.A } },
      { kind: DP_KIND, opts: { dpExperiment: DP_PRESETS.C } },
      { kind: EP_KIND, opts: {} },
    ];
    for (const { kind, opts } of scenarios) {
      let prevSig = "";
      let prevKey = "";
      for (let i = 0; i <= 480; i++) {
        const p = i / 480;
        const cue = strategyCue(kind, p, opts);
        const frame = strategyTeaching(kind, p, opts);
        const sig = `${cue.chapter}|${cue.title}|${cue.detail}|${frame.equation}`;
        const key = strategySemanticKey(kind, p, opts);
        if (i > 0 && sig !== prevSig) {
          expect(key).not.toBe(prevKey);
        }
        prevSig = sig;
        prevKey = key;
      }
    }
    // Verify exact windows flagged in Round 2 review: TP 29.67-32.18s & EP 16.90-17.17s / 18.63-19.20s / 42.33-43.10s
    expect(strategySemanticKey(TP_KIND, 29.0 / 48, { tpFocus: { row: 3, col: 2 } })).not.toBe(
      strategySemanticKey(TP_KIND, 30.5 / 48, { tpFocus: { row: 3, col: 2 } }),
    );
    expect(strategySemanticKey(EP_KIND, 16.5 / 48)).not.toBe(strategySemanticKey(EP_KIND, 17.0 / 48));
    expect(strategySemanticKey(EP_KIND, 18.0 / 48)).not.toBe(strategySemanticKey(EP_KIND, 18.9 / 48));
    expect(strategySemanticKey(EP_KIND, 42.0 / 48)).not.toBe(strategySemanticKey(EP_KIND, 42.8 / 48));
  });

  it("tracks within-phase mHC (#3) teaching equation transitions (R2-06)", () => {
    const eqBefore = modelTeaching(3, 3.0 / 32).equation;
    const eqMix = modelTeaching(3, 3.6 / 32).equation;
    const eqDist = modelTeaching(3, 5.4 / 32).equation;
    const eqOut = modelTeaching(3, 7.2 / 32).equation;
    expect(eqBefore).not.toBe(eqMix);
    expect(eqMix).not.toBe(eqDist);
    expect(eqDist).not.toBe(eqOut);
  });

  it("keeps default strategyCue and strategyTeaching unified on (0,0) when tpFocus is omitted", () => {
    expect(strategyTeaching(TP_KIND, 0.72).equation).toContain("= 2");
    expect(strategyCue(TP_KIND, 0.72).detail).toContain("= 2");
  });

  it("enforces 4A timeline pacing (TP 36s / Phase 0 <= 5.5s, PP 34s / Phase 0 <= 5.5s, DP 38s, EP 40s) and high-contrast 8-part clay luminance", () => {
    expect(strategySeconds(TP_KIND)).toBe(36);
    expect(strategySeconds(DP_KIND)).toBe(38);
    expect(strategySeconds(EP_KIND)).toBe(40);
    expect(mechanismSeconds(0)).toBe(34);

    const tpPhase0Seconds = strategySeconds(TP_KIND) * STRATEGY_BOUNDARIES[TP_KIND]![1]!;
    const ppPhase0Seconds = mechanismSeconds(0) * PP_SETUP;
    expect(tpPhase0Seconds).toBeCloseTo(5.4, 6);
    expect(tpPhase0Seconds).toBeLessThanOrEqual(5.5);
    expect(ppPhase0Seconds).toBeCloseTo(5.44, 6);
    expect(ppPhase0Seconds).toBeLessThanOrEqual(5.5);
    // Split starts immediately (< 0.5s after play) while keeping first-frame reveal >= 0.72
    expect(tpMotion(0).reveal).toBeGreaterThanOrEqual(0.72);
    expect(tpMotion(0.5 / strategySeconds(TP_KIND)).split).toBeGreaterThan(0);

    // Porcelain 8-part clay spans bright chassis (#F2F0EA) down to deep satin die (#46505D)
    const lum = (hex: string) => {
      const c = new T.Color(hex);
      return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    };
    const lStar = (y: number) => (y > 0.008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y);
    const porcelainSpread = lStar(lum(CLAY_SPECS.chassis.porcelain)) - lStar(lum(CLAY_SPECS.die.porcelain));
    const basaltSpread = lStar(lum(CLAY_SPECS.die.basalt)) - lStar(lum(CLAY_SPECS.chassis.basalt));
    expect(porcelainSpread).toBeGreaterThanOrEqual(40);
    expect(basaltSpread).toBeGreaterThanOrEqual(38);
  });
});

describe("DP (#15) decoupled DpExperiment state machine & arrivalOrder", () => {
  it("preserves default Case A: (0/0) vs (0/0) -> A→DP0, B→DP1", () => {
    const exp = DP_PRESETS.A;
    expect(exp.assignments[0].groupId).toBe(0);
    expect(exp.assignments[0].scoresBefore).toEqual([0, 0]);
    expect(exp.assignments[0].scoresAfter).toEqual([4, 0]);
    expect(exp.assignments[1].groupId).toBe(1);
    expect(exp.assignments[1].scoresBefore).toEqual([4, 0]);
    expect(exp.assignments[1].scoresAfter).toEqual([4, 4]);
  });

  it("handles Case B prebooking flip: (1/24=28) vs (4/14=30) -> A→DP0 (32), B→DP1 (34)", () => {
    const exp = DP_PRESETS.B;
    expect(exp.assignments[0].scoresBefore).toEqual([28, 30]);
    expect(exp.assignments[0].groupId).toBe(0);
    expect(exp.assignments[0].scoresAfter).toEqual([32, 30]);
    expect(exp.assignments[1].groupId).toBe(1);
    expect(exp.assignments[1].scoresAfter).toEqual([32, 34]);
  });

  it("handles Case C anti-hardcoding counterfactual: both A and B route to DP0", () => {
    const exp = DP_PRESETS.C;
    expect(exp.assignments[0].scoresBefore).toEqual([1, 20]);
    expect(exp.assignments[0].groupId).toBe(0);
    expect(exp.assignments[0].scoresAfter).toEqual([5, 20]);
    expect(exp.assignments[1].groupId).toBe(0);
    expect(exp.assignments[1].scoresAfter).toEqual([9, 20]);

    const mid = dpMotion(0.55, exp);
    expect(mid.scores).toEqual([9, 20]);
    expect(mid.snapshots).toEqual([
      { waiting: 2, running: 1 },
      { waiting: 3, running: 8 },
    ]);
    const cue = strategyCue(DP_KIND, 0.56, { dpExperiment: exp });
    expect(cue.title).toContain("DP0");
  });

  it("handles Case C mirror symmetrically: both A and B route to DP1", () => {
    const exp = DP_PRESETS.C_MIRROR;
    expect(exp.assignments[0].groupId).toBe(1);
    expect(exp.assignments[1].groupId).toBe(1);
    expect(exp.assignments[1].scoresAfter).toEqual([20, 9]);
  });

  it("decouples arrivalOrder so B arriving before A on empty queues routes B→DP0 and A→DP1 (P2-03)", () => {
    const reverse = buildDpExperiment(
      "A",
      "reverse",
      "B arrives before A",
      [
        { waiting: 0, running: 0 },
        { waiting: 0, running: 0 },
      ],
      [1, 0],
    );
    expect(reverse.assignments[0].requestId).toBe("B");
    expect(reverse.assignments[0].groupId).toBe(0);
    expect(reverse.assignments[1].requestId).toBe("A");
    expect(reverse.assignments[1].groupId).toBe(1);
    const cue1 = strategyCue(DP_KIND, 0.22, { dpExperiment: reverse });
    expect(cue1.title).toContain("请求 B");
    const cue2 = strategyCue(DP_KIND, 0.42, { dpExperiment: reverse });
    expect(cue2.title).toContain("请求 A");
    // R2-02: strategyTeaching equations must match arrivalOrder for dispatch AND requestId A/B for compute/deliver
    expect(strategyTeaching(DP_KIND, 0.33, { dpExperiment: reverse }).equation).toContain("派发 B → DP0");
    expect(strategyTeaching(DP_KIND, 0.53, { dpExperiment: reverse }).equation).toContain("派发 A → DP1");
    expect(strategyTeaching(DP_KIND, 0.73, { dpExperiment: reverse }).equation).toContain(
      "A 与 KV 留 DP1 · B 与 KV 留 DP0",
    );
    expect(strategyTeaching(DP_KIND, 1.0, { dpExperiment: reverse }).equation).toContain("A → DP1 → “好的”");
    expect(strategyTeaching(DP_KIND, 1.0, { dpExperiment: reverse }).equation).toContain("B → DP0 → “缓存”");
  });
});

function mockHtmlElement(text = ""): HTMLElement {
  return {
    textContent: text,
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
  } as unknown as HTMLElement;
}

function createMockStrategyHarness(kind: number, initialBasalt: boolean) {
  let isBasalt = initialBasalt;
  const root = new T.Group();
  const hardwareGroup = new T.Group();
  root.add(hardwareGroup);
  const cardCount = kind === TP_KIND ? 4 : 16;
  const ports = Array.from(
    { length: cardCount },
    (_, i) => new T.Vector3(((i % 8) - 3.5) * 1.6, i >= 8 ? 1.8 : 3.9, 0.2),
  );
  const lines: Line2[] = [];
  const grids: StrategyGrid[] = [];
  const payloads = Array.from({ length: cardCount }, () => {
    const inst = new T.InstancedMesh(new T.BoxGeometry(0.1, 0.1, 0.1), new T.MeshBasicMaterial(), 18);
    return inst;
  });
  const kit: StrategyKit = {
    root,
    ports,
    palette: { data: "#F8E8EE", result: "#DDF3ED" },
    getMonograph: () => getMonographPalette(isBasalt),
    cardColors: [],
    label: (text) => mockHtmlElement(text),
    line: (color, dashed = false, linewidth = 1.5) => {
      const l = new Line2(
        new LineGeometry().setPositions([0, 0, 0, 1, 0, 0]),
        new LineMaterial({ color, dashed, linewidth }),
      );
      root.add(l);
      lines.push(l);
      return l;
    },
    connect: (l, points) => {
      if (!l.visible && l.userData.linePointsSig !== undefined) return;
      let sig = `${points.length}:`;
      for (let i = 0; i < points.length; i++) {
        const pt = points[i]!;
        sig += `${Math.round(pt.x * 200)},${Math.round(pt.y * 200)},${Math.round(pt.z * 200)};`;
      }
      if (l.userData.linePointsSig === sig) return;
      l.userData.linePointsSig = sig;
      setWidePolylinePoints(l, points);
    },
    socket: (parent, point) => {
      const seg = new T.LineSegments(
        new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3(1, 0, 0)]),
        new T.LineBasicMaterial({ color: getMonographPalette(isBasalt).emptySlot }),
      );
      seg.position.copy(point);
      parent.add(seg);
      return seg;
    },
    grid: (name, point, _color, o = {}) => {
      const role = o.role ?? "input";
      const rows = o.rows ?? 4;
      const cols = o.cols ?? 8;
      const group = new T.Group();
      group.position.copy(point);
      root.add(group);
      const wire = new Line2(
        new LineGeometry().setPositions([0, 0, 0, 1, 0, 0]),
        new LineMaterial({ color: getMonographPalette(isBasalt).roles[role].ink }),
      );
      group.add(wire);
      const cells = Array.from({ length: rows * cols }, () => {
        const m = new T.Mesh(new T.BoxGeometry(0.3, 0.3, 0.1), createMatrixCellMaterial(role, isBasalt));
        group.add(m);
        return m;
      });
      const numbers = cells.map(() => mockHtmlElement());
      const title = mockHtmlElement(name);
      const g: StrategyGrid = {
        group,
        cells,
        numbers,
        title,
        outlines: [wire],
        role,
        rows,
        cols,
        pitch: 0.4,
        cellWidth: 0.36,
      };
      grids.push(g);
      return g;
    },
    paintGrid: (t, _values, color, _amount = 1, unfold = 1) => {
      const mono = getMonographPalette(isBasalt);
      const role =
        typeof color === "string" && color in mono.roles ? (color as keyof typeof mono.roles) : "output";
      t.outlines.forEach((wire, idx) => {
        wire.material.color.set(mono.roles[role].ink);
        wire.visible = unfold > 0.05 && (idx === 0 || role === "input");
      });
    },
    matrixSlot: (point) => kit.socket(root, point),
    header: mockHtmlElement(),
    footer: mockHtmlElement(),
    payloads,
    hardwareGroup,
    boardCenters: kind === TP_KIND ? [0] : [-3.5, 3.5],
  };
  const content = mountStrategyContent(kit, kind);
  return {
    content,
    lines,
    grids,
    setBasalt: (next: boolean) => {
      isBasalt = next;
    },
  };
}

describe("TP / DP / EP hot-switch theme parity & EP end-frame outline idempotence (P2-09 & P2-10)", () => {
  for (const [label, kind, p] of [
    ["TP (#14)", TP_KIND, 0.5],
    ["DP (#15)", DP_KIND, 0.5],
    ["EP (#16)", EP_KIND, 0.5],
  ] as const) {
    it(`${label} Day→Night hot-switch matches cold-start Basalt wire and chip glow colors 1:1`, () => {
      const cold = createMockStrategyHarness(kind, true);
      cold.content.animate(p);
      const hot = createMockStrategyHarness(kind, false);
      hot.content.animate(p);
      hot.setBasalt(true);
      hot.content.animate(p);

      const cardCount = kind === TP_KIND ? 4 : 16;
      for (let i = 0; i < cardCount; i++) {
        expect(hot.content.glowColor?.(i, p)).toBe(cold.content.glowColor?.(i, p));
      }
      const coldWireHexes = cold.lines.map((l) => `${l.visible}:${l.material.color.getHexString()}`);
      const hotWireHexes = hot.lines.map((l) => `${l.visible}:${l.material.color.getHexString()}`);
      expect(hotWireHexes).toEqual(coldWireHexes);
    });
  }

  it("EP (#16) keeps all 8 writeback outlines visible across repeated animate(1) and theme switches", () => {
    const ep = createMockStrategyHarness(EP_KIND, false);
    ep.content.animate(0.9);
    ep.content.animate(1);
    const countWritebackOutlines = () =>
      ep.grids.filter(
        (g) => g.group.visible && Math.abs(g.group.scale.x - 0.22) < 1e-3 && g.outlines[0]?.visible,
      ).length;
    expect(countWritebackOutlines()).toBe(8);
    ep.content.animate(1);
    expect(countWritebackOutlines()).toBe(8);
    ep.setBasalt(true);
    ep.content.animate(1);
    expect(countWritebackOutlines()).toBe(8);
  });

  it("EP (#16) populates pre-built HCCS/RDMA arc geometries even when initialized hidden (connect first-call guard)", () => {
    const ep = createMockStrategyHarness(EP_KIND, false);
    // At p = 24/40 = 0.6 (Phase 4 compute), pre-built hwArcs toggle visible without re-calling connect
    ep.content.animate(24 / 40);
    const visibleArcs = ep.lines.filter(
      (l) => l.visible && l.geometry.attributes.instanceStart !== undefined,
    );
    const populatedArcs = visibleArcs.filter((l) => {
      const start = l.geometry.attributes.instanceStart;
      const end = l.geometry.attributes.instanceEnd;
      if (!start || !end || start.count < 20) return false;
      const dx = end.getX(end.count - 1) - start.getX(0);
      const dy = end.getY(end.count - 1) - start.getY(0);
      return Math.hypot(dx, dy) > 0.5;
    });
    expect(populatedArcs.length).toBeGreaterThanOrEqual(4);
  });
});
