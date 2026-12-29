import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ACL_CAPTURE_MODES,
  AclGraphModeInteractive,
  ASCEND_910B3_STARTUP_FREE_GIB,
  ASCEND_910B3_VISIBLE_GIB,
  computeAclGraphSandboxState,
  computeAclSafeCeilingUtilization,
  snapUtilizationWithMagneticDetent,
} from "./AclGraphModeInteractive";

describe("AclGraphModeInteractive 预算口径、来源分层与标尺交互", () => {
  it("仅在已归档 910B3 实测点标记“实测”，其余档位与拆算模式严格标记“教学估算”或“无捕获”", () => {
    const qwen8bMeasured = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.85, "qwen3-8b");
    expect(qwen8bMeasured.basisTag).toBe("实测");
    expect(qwen8bMeasured.steadyBasisTag).toBe("实测");
    expect(qwen8bMeasured.demandBasisTag).toBe("实测");
    expect(qwen8bMeasured.budgetGiB).toBe(51.81);
    expect(qwen8bMeasured.nonKvFixedGiB).toBe(15.52);
    expect(qwen8bMeasured.kvPoolGiB).toBe(36.29);
    expect(qwen8bMeasured.headroomGiB).toBe(8.76);
    expect(qwen8bMeasured.steadyGraphGiB).toBe(2.59);
    expect(qwen8bMeasured.isCaptureOom).toBe(false);
    expect(qwen8bMeasured.note).toContain("DEBUG");
    expect(qwen8bMeasured.note).toContain("rank 0");
    expect(qwen8bMeasured.note).toContain("28 s");
    expect(qwen8bMeasured.note).toContain("2.93/3.10/3.21");

    const qwen8bExtrapolated = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.89, "qwen3-8b");
    expect(qwen8bExtrapolated.basisTag).toBe("教学估算");
    expect(qwen8bExtrapolated.steadyBasisTag).toBe("u=0.85实测");

    const qwen8bHighU = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.97, "qwen3-8b");
    expect(qwen8bHighU.basisTag).toBe("教学估算");
    expect(qwen8bHighU.steadyBasisTag).toBe("u=0.85实测");

    for (const estMode of ["PIECEWISE", "FULL_DECODE_ONLY"] as const) {
      const st = computeAclGraphSandboxState(estMode, 0.85, "qwen3-8b");
      expect(st.basisTag).toBe("教学估算");
      expect(st.steadyBasisTag).toBe("教学估算");
    }

    for (const profileId of ["qwen3-8b", "qwen3-0.6b-oom"] as const) {
      const noneState = computeAclGraphSandboxState("NONE", 0.9, profileId);
      expect(noneState.basisTag).toBe("无捕获");
      expect(noneState.steadyBasisTag).toBe("无捕获");
      expect(noneState.captureDemandGiB).toBe(0);
      expect(noneState.isCaptureOom).toBe(false);
    }
  });

  it("910B3 录图余量统一以启动初始空闲 F=60.57 GiB 为顶（而非总容量 T=60.96 GiB），精确复现 0.6B u=0.90 OOM 与 u=0.82 通过", () => {
    expect(ASCEND_910B3_VISIBLE_GIB).toBe(60.96);
    expect(ASCEND_910B3_STARTUP_FREE_GIB).toBe(60.57);

    const oom = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.9, "qwen3-0.6b-oom");
    expect(oom.basisTag).toBe("实测");
    expect(oom.steadyBasisTag).toBe("u=0.82实测");
    expect(oom.startupBaseGiB).toBe(0.39);
    expect(oom.budgetGiB).toBe(54.86);
    expect(oom.nonKvFixedGiB).toBe(1.39);
    expect(oom.kvPoolGiB).toBe(53.47);
    expect(oom.headroomGiB).toBe(5.71);
    expect(oom.steadyGraphGiB).toBe(3.9);
    expect(oom.transientOverheadGiB).toBe(2.08);
    expect(oom.captureDemandGiB).toBe(5.98);
    expect(oom.marginGiB).toBe(-0.27);
    expect(oom.isCaptureOom).toBe(true);
    expect(oom.remediation.maxSafeUtilization).toBe(0.82);

    const pass = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.82, "qwen3-0.6b-oom");
    expect(pass.basisTag).toBe("实测");
    expect(pass.steadyBasisTag).toBe("实测");
    expect(pass.demandBasisTag).toBe("实测稳态+估算尖峰");
    expect(pass.budgetGiB).toBe(49.98);
    expect(pass.kvPoolGiB).toBe(48.59);
    expect(pass.headroomGiB).toBe(10.59);
    expect(pass.isCaptureOom).toBe(false);

    const safeCeiling = computeAclSafeCeilingUtilization("FULL_AND_PIECEWISE", "qwen3-0.6b-oom");
    expect(safeCeiling).toBe(0.89);
    const extrapolated = computeAclGraphSandboxState("FULL_AND_PIECEWISE", 0.89, "qwen3-0.6b-oom");
    expect(extrapolated.basisTag).toBe("教学估算");
    expect(extrapolated.isCaptureOom).toBe(false);
  });

  it("磁吸吸附仅作用于拖动区间，且 handleRulerPointerDown 不在未拖动时改写当前 u=0.90 OOM 现场", () => {
    const safeCeiling = computeAclSafeCeilingUtilization("FULL_AND_PIECEWISE", "qwen3-0.6b-oom");
    expect(safeCeiling).toBe(0.89);
    expect(snapUtilizationWithMagneticDetent(0.893, safeCeiling, 0.82, 0.97)).toEqual({
      utilization: 0.89,
      snapped: true,
    });
    expect(snapUtilizationWithMagneticDetent(0.92, safeCeiling, 0.82, 0.97)).toEqual({
      utilization: 0.92,
      snapped: false,
    });

    const src = readFileSync(
      resolve(process.cwd(), "src", "content", "wiki", "AclGraphModeInteractive.tsx"),
      "utf8",
    );
    const pointerDownMatch = src.match(/const handleRulerPointerDown =[\s\S]*?^\s{2}\};/m);
    expect(pointerDownMatch).not.toBeNull();
    expect(pointerDownMatch![0]).not.toContain("applyDraggedU");
    expect(pointerDownMatch![0]).toContain("moved: false");
  });

  it("SSR 渲染 u=0.90 OOM 与 u=0.82 通过时明确区分实测稳态与教学估算瞬时尖峰", () => {
    const baseProps = {
      id: "acl-graph-fig-mode-budget",
      safeSvg: "<svg></svg>",
      caption: "",
      scrollRef: { current: null },
      scrollable: false,
      onScroll: () => {},
      initialMode: "sandbox" as const,
      initialProfile: "qwen3-0.6b-oom" as const,
      initialCaptureMode: "FULL_AND_PIECEWISE" as const,
    };

    const htmlOom = renderToStaticMarkup(
      createElement(AclGraphModeInteractive, { ...baseProps, initialUtilization: 0.9 }),
    );
    expect(htmlOom).toContain("60.57");
    expect(htmlOom).toContain("5.71");
    expect(htmlOom).toContain("53.47");
    expect(htmlOom).toContain("实测缺口");
    expect(htmlOom).toContain("教学估算");

    const htmlSafe = renderToStaticMarkup(
      createElement(AclGraphModeInteractive, { ...baseProps, initialUtilization: 0.82 }),
    );
    expect(htmlSafe).toContain("真机实测通过");
    expect(htmlSafe).toContain("3.90 GiB");
    expect(htmlSafe).toContain("估算总峰值");
    expect(htmlSafe).toContain("估算富余");
    expect(htmlSafe).not.toContain("5.98 GiB 录图需求（实测");
    expect(ACL_CAPTURE_MODES).toEqual(["NONE", "PIECEWISE", "FULL_DECODE_ONLY", "FULL_AND_PIECEWISE"]);
  });
});
