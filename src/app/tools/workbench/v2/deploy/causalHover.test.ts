import { describe, expect, it } from "vitest";
import {
  HBM_CAUSAL_SEGMENT_META,
  HBM_CAUSAL_SEGMENTS,
  toHbmCausalSegment,
  toRulerSegmentKind,
} from "./causalHover";

describe("causalHover cross-stage mapping", () => {
  it("normalizes canonical and alias HBM segment keys cleanly", () => {
    expect(toHbmCausalSegment("weight")).toBe("weight");
    expect(toHbmCausalSegment("weights")).toBe("weight");
    expect(toHbmCausalSegment("kv")).toBe("kv");
    expect(toHbmCausalSegment("runtime")).toBe("activation");
    expect(toHbmCausalSegment("activation")).toBe("activation");
    expect(toHbmCausalSegment("reserve")).toBe("reserve");
    expect(toHbmCausalSegment("unknown")).toBeNull();
    expect(toHbmCausalSegment(null)).toBeNull();
  });

  it("maps canonical causal keys back to ruler/scene material keys", () => {
    expect(toRulerSegmentKind("weight")).toBe("weight");
    expect(toRulerSegmentKind("kv")).toBe("kv");
    expect(toRulerSegmentKind("activation")).toBe("runtime");
    expect(toRulerSegmentKind("reserve")).toBe("reserve");
    expect(toRulerSegmentKind(null)).toBeNull();
  });

  it("provides complete metadata for all 4 canonical HBM segments", () => {
    for (const seg of HBM_CAUSAL_SEGMENTS) {
      const meta = HBM_CAUSAL_SEGMENT_META[seg];
      expect(meta.shortLabel.length).toBeGreaterThan(0);
      expect(meta.fullLabel.length).toBeGreaterThan(0);
      expect(meta.deployFormula.length).toBeGreaterThan(0);
      expect(meta.runtimeLink.length).toBeGreaterThan(0);
    }
  });
});
