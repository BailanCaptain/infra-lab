import { describe, expect, it } from "vitest";
import { MXFP4_BYTES_PER_ELEM, MXFP8_BYTES_PER_ELEM } from "@/sim/modelspec/precisions";
import { compileStepLayerClock, type StepChargeInput } from "@/sim/pareto/a3/stepLayerClock";
import {
  buildLayerRooflineDataset,
  buildRooflineSvgLayout,
  ROOFLINE_BASIS_GLYPHS,
  ROOFLINE_BASIS_ORDER,
  resolveRooflineCeiling,
  rooflineCeilingAt,
  rooflineGlyphPath,
} from "./rooflineGeometry";

describe("rooflineGeometry — SKU ceilings, Ridge Point, micro-block scaling, 4 costBasis glyphs & HCCL separation", () => {
  it("computes exact SKU Ridge Points across 910B3, 910C/A3, 950DT, 950PR and active precisions", () => {
    const b3Bf16 = resolveRooflineCeiling("910b3", "bf16");
    expect(b3Bf16.cardId).toBe("a2-64g");
    expect(b3Bf16.peakTflops).toBe(320);
    expect(b3Bf16.hbmBandwidthGBs).toBe(1600);
    expect(b3Bf16.ridgePointFlopPerByte).toBeCloseTo(200, 6);
    expect(b3Bf16.interconnectBandwidthGBs).toBe(392);

    const a3W8 = resolveRooflineCeiling("910c", "w8a8_dynamic");
    expect(a3W8.cardId).toBe("a3-die64g");
    expect(a3W8.peakTflops).toBe(752);
    expect(a3W8.ridgePointFlopPerByte).toBeCloseTo(470, 6);
    expect(a3W8.secondaryPeakTflops).toBe(376);
    expect(a3W8.secondaryRidgePointFlopPerByte).toBeCloseTo(235, 6);

    const dtBf16 = resolveRooflineCeiling("950dt-128g", "bf16");
    expect(dtBf16.provenance).toBe("analytical");
    expect(dtBf16.peakTflops).toBe(486);
    expect(dtBf16.hbmBandwidthGBs).toBe(4000);
    expect(dtBf16.ridgePointFlopPerByte).toBeCloseTo(121.5, 6);
    expect(dtBf16.interconnectBandwidthGBs).toBe(800);

    const dtMxfp8 = resolveRooflineCeiling("950dt-128g", "mxfp8");
    expect(dtMxfp8.bytesPerElem).toBeCloseTo(MXFP8_BYTES_PER_ELEM, 8);
    expect(dtMxfp8.peakTflops).toBe(972);
    expect(dtMxfp8.ridgePointFlopPerByte).toBeCloseTo(243, 6);
    expect(dtMxfp8.microblockNote).toContain("33/32");

    const dtMxfp4 = resolveRooflineCeiling("950dt-128g", "mxfp4");
    expect(dtMxfp4.bytesPerElem).toBeCloseTo(MXFP4_BYTES_PER_ELEM, 8);
    expect(dtMxfp4.peakTflops).toBe(1946);
    expect(dtMxfp4.ridgePointFlopPerByte).toBeCloseTo(486.5, 6);
    expect(dtMxfp4.microblockNote).toContain("17/32");

    const prMxfp4 = resolveRooflineCeiling("950pr-128g", "mxfp4");
    expect(prMxfp4.provenance).toBe("analytical");
    expect(prMxfp4.peakTflops).toBe(1730);
    expect(prMxfp4.hbmBandwidthGBs).toBe(1600);
    expect(prMxfp4.ridgePointFlopPerByte).toBeCloseTo(1081.25, 6);

    expect(rooflineCeilingAt(b3Bf16, 100)).toBeCloseTo(160, 6);
    expect(rooflineCeilingAt(b3Bf16, 200)).toBeCloseTo(320, 6);
    expect(rooflineCeilingAt(b3Bf16, 1000)).toBeCloseTo(320, 6);
  });

  it("maps all 4 costBasis glyphs distinctively and separates HCCL collectives from HBM Roofline scatter", () => {
    const charges: StepChargeInput[] = [
      {
        stage: "norm",
        semanticOp: "rms_norm",
        operator: "RmsNorm",
        basis: "sample",
        us: 25,
        rows: 512,
        dims: [4096],
        count: 1,
        layers: [0],
      },
      {
        stage: "projection",
        semanticOp: "attention_linear",
        operator: "QuantBatchMatmulV3",
        basis: "interpolation",
        us: 180,
        rows: 512,
        dims: [4096, 4096],
        weightBytes: 1,
        count: 1,
        layers: [0],
      },
      {
        stage: "experts",
        semanticOp: "expert_gate_up",
        operator: "grouped_matmul_swiglu_quant",
        basis: "proxy",
        proxyReason: "代理维度查表",
        us: 260,
        rows: 1024,
        dims: [4096, 2048, 8],
        weightBytes: 1,
        count: 1,
        layers: [0],
      },
      {
        stage: "ffn",
        semanticOp: "ffn_down",
        operator: "W8A8 Linear",
        basis: "estimate",
        us: 140,
        rows: 512,
        dims: [4096, 4096],
        weightBytes: 1,
        count: 1,
        layers: [0],
      },
      {
        stage: "communication",
        semanticOp: "collective_all_reduce",
        operator: "hcom_allReduce_",
        basis: "sample",
        us: 220,
        rows: 8_388_608,
        dims: [8],
        payloadBytes: 8_388_608,
        commDomain: "tp",
        commPrimitive: "allReduce",
        participantRanks: 8,
        opPhase: "attn_out",
        count: 1,
        layers: [0],
      },
      {
        stage: "communication",
        semanticOp: "mc2_dispatch",
        operator: "MC2 dispatch",
        basis: "proxy",
        us: 310,
        rows: 512,
        dims: [16, 4096, 8],
        payloadBytes: 16_777_216,
        commDomain: "ep",
        commPrimitive: "mc2_dispatch",
        participantRanks: 16,
        opPhase: "moe_dispatch",
        count: 1,
        layers: [0],
      },
    ];

    const compiled = compileStepLayerClock(charges, 1, { tpSize: 8, dpSize: 2, enableEp: true });
    const ceiling = resolveRooflineCeiling("a3-die64g", "w8a8_dynamic");
    const dataset = buildLayerRooflineDataset({
      slice: compiled.layers[0]!,
      ceiling,
      phase: "prefill",
    });

    // 4 compute/vector ops on HBM Roofline; 2 HCCL ops strictly isolated into hcclBars
    expect(dataset.points).toHaveLength(4);
    expect(dataset.hcclBars).toHaveLength(2);
    expect(
      dataset.points.every(
        (p) => !p.semanticOp.startsWith("collective_") && !p.semanticOp.startsWith("mc2_"),
      ),
    ).toBe(true);

    // All 4 distinct costBasis glyphs present & geometrically distinct
    const glyphs = new Set(ROOFLINE_BASIS_ORDER.map((b) => ROOFLINE_BASIS_GLYPHS[b].glyph));
    expect(glyphs.size).toBe(4);
    expect(dataset.points.map((p) => p.basis).sort()).toEqual([
      "estimate",
      "interpolation",
      "proxy",
      "sample",
    ]);
    const paths = new Set(
      ROOFLINE_BASIS_ORDER.map((b) => rooflineGlyphPath(ROOFLINE_BASIS_GLYPHS[b].glyph, 50, 50, 6)),
    );
    expect(paths.size).toBe(4);

    // Physical regime ordering: RMSNorm is strictly memory-bound (< 5 FLOP/B); Prefill GEMM has much higher AI
    const norm = dataset.points.find((p) => p.semanticOp === "rms_norm")!;
    const gemm = dataset.points.find((p) => p.semanticOp === "attention_linear")!;
    expect(norm.regime).toBe("memory");
    expect(norm.arithmeticIntensity).toBeLessThan(5);
    expect(gemm.arithmeticIntensity).toBeGreaterThan(norm.arithmeticIntensity * 20);

    // HCCL effective bandwidth calculation: 8_388_608 B / 0.22 ms = 38.13 GB/s vs 392 GB/s HCCS link
    const ar = dataset.hcclBars.find((b) => b.primitive === "allReduce")!;
    expect(ar.effectiveBandwidthGBs).toBeCloseTo(8_388_608 / (0.22 * 1e6), 4);
    expect(ar.linkCeilingGBs).toBe(392);
    expect(ar.utilizationPct).toBeGreaterThan(0);
    expect(ar.utilizationPct).toBeLessThan(100);

    // Layout generates valid SVG ceiling, ridge point, secondary BF16 ceiling, reference 950DT overlay, and points
    const layout = buildRooflineSvgLayout(dataset, {
      width: 640,
      height: 240,
      referenceCardId: "950dt-128g",
    });
    expect(layout.ceilingPath.startsWith("M")).toBe(true);
    expect(layout.secondaryCeilingPath).not.toBeNull();
    expect(layout.referenceCeilingPath).not.toBeNull();
    expect(layout.points).toHaveLength(4);
    for (const pt of layout.points) {
      expect(pt.x).toBeGreaterThanOrEqual(layout.plot.x);
      expect(pt.x).toBeLessThanOrEqual(layout.plot.x + layout.plot.width);
      expect(pt.y).toBeGreaterThanOrEqual(layout.plot.y);
      expect(pt.y).toBeLessThanOrEqual(layout.plot.y + layout.plot.height);
    }
  });

  it("shifts arithmetic intensity from HBM-bound Decode to Cube-bound Prefill for identical projection dims", () => {
    const makeSlice = (rows: number) =>
      compileStepLayerClock(
        [
          {
            stage: "projection",
            semanticOp: "attention_linear",
            operator: "MatMulV2",
            basis: "sample",
            us: rows > 64 ? 420 : 48,
            rows,
            dims: [4096, 4096],
            weightBytes: 2,
            count: 1,
            layers: [0],
          },
        ],
        1,
      ).layers[0]!;

    const ceiling = resolveRooflineCeiling("a2-64g", "bf16"); // ridge = 200 FLOP/B
    const decodeDs = buildLayerRooflineDataset({ slice: makeSlice(8), ceiling, phase: "decode" });
    const prefillDs = buildLayerRooflineDataset({ slice: makeSlice(2048), ceiling, phase: "prefill" });
    expect(decodeDs.points[0]!.regime).toBe("memory");
    expect(decodeDs.points[0]!.arithmeticIntensity).toBeLessThan(20);
    expect(prefillDs.points[0]!.regime).toBe("compute");
    expect(prefillDs.points[0]!.arithmeticIntensity).toBeGreaterThan(ceiling.ridgePointFlopPerByte);
  });

  it("handles 310P FP16-only ceiling, A3 FP8 dequant fallback, and zero-HCCL TP1 layers cleanly", () => {
    const p310 = resolveRooflineCeiling("310p-24g", "bf16");
    expect(p310.peakTflops).toBe(70);
    expect(p310.hbmBandwidthGBs).toBe(204);
    expect(p310.ridgePointFlopPerByte).toBeCloseTo((70 * 1000) / 204, 4);
    expect(p310.interconnectBandwidthGBs).toBe(64);

    const a3Fp8 = resolveRooflineCeiling("a3-die64g", "fp8_block");
    expect(a3Fp8.peakTflops).toBe(376); // A3 lacks native FP8 -> falls back to BF16 Cube roof
    expect(a3Fp8.precisionLabel).toContain("BF16");

    const prHif8 = resolveRooflineCeiling("950pr-128g", "hif8");
    expect(prHif8.peakTflops).toBe(919);
    expect(prHif8.bytesPerElem).toBe(1);

    const singleCardSlice = compileStepLayerClock(
      [
        {
          stage: "ffn",
          semanticOp: "ffn_up",
          operator: "MatMulV2",
          basis: "sample",
          us: 110,
          rows: 64,
          dims: [4096, 8192],
          weightBytes: 2,
          count: 1,
          layers: [0],
        },
      ],
      1,
    ).layers[0]!;
    const ds = buildLayerRooflineDataset({ slice: singleCardSlice, ceiling: p310, phase: "mixed" });
    expect(ds.hcclBars).toHaveLength(0);
    expect(ds.totalHcclMs).toBe(0);
    expect(ds.points).toHaveLength(1);
  });

  it("resolves compound MXFP precision aliases, honors exact per-call FLOPs/HBM, and excludes FUSED_MC2 from HBM Roofline", () => {
    const prW4Mxfp = resolveRooflineCeiling("950pr-128g", "W4A8_MXFP");
    expect(prW4Mxfp.bytesPerElem).toBeCloseTo(MXFP4_BYTES_PER_ELEM, 8);
    expect(prW4Mxfp.peakTflops).toBe(1730);

    const prW8Mxfp = resolveRooflineCeiling("950pr-128g", "W8A8_MXFP");
    expect(prW8Mxfp.bytesPerElem).toBeCloseTo(MXFP8_BYTES_PER_ELEM, 8);

    const slice = compileStepLayerClock(
      [
        {
          stage: "experts",
          semanticOp: "expert_gate_up",
          operator: "grouped_matmul_swiglu_quant",
          basis: "sample",
          us: 100,
          rows: 64,
          dims: [4096, 1536, 8],
          weightBytes: 1,
          flopsPerCall: 12_000_000_000,
          hbmBytesPerCall: 60_000_000,
          count: 1,
          layers: [0],
        },
        {
          stage: "experts",
          semanticOp: "expert_fused",
          operator: "moe_distribute_dispatch_ffn_combine",
          basis: "proxy",
          us: 400,
          rows: 64,
          dims: [4096, 1536, 8],
          weightBytes: 1,
          count: 1,
          layers: [0],
        },
      ],
      1,
    ).layers[0]!;
    const ds = buildLayerRooflineDataset({ slice, ceiling: prW8Mxfp, phase: "decode" });
    // FUSED_MC2 (expert_fused) includes network transport and must be excluded from pure HBM Roofline scatter
    expect(ds.points).toHaveLength(1);
    expect(ds.points[0]!.semanticOp).toBe("expert_gate_up");
    expect(ds.points[0]!.arithmeticIntensity).toBeCloseTo(200, 4);
  });
});
